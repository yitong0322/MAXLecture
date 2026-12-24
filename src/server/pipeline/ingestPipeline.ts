// Two-stage AI ingest.
//   Before:  the pages of a PDF that are pictures of words (scans) are read, one after another (`scan_progress`).
//   Stage 1  (fast model): the framework with paragraph ranges → tree nodes and pending cards are stored at once and
//            sent as `skeleton_ready`.
//   Stage 2A (fast model, ≤3 in parallel): one sentence and the key points per card. The original text in a card is
//            never model output: it is the parsed paragraphs copied verbatim with their page numbers. A failing card
//            is marked status 'error' and the others continue.
//   Stage 2B: mark the 2–3 best candidates for an interactive diagram (interactiveSuggestion).
//   Stage 2C: links between the cards (findLinks). Without them the import is still complete.
// A file of questions (an exam, homework) goes another way: stage 1 takes it apart into its questions, which need nothing
// more written (examQuestions.ts), and its links lead to what each question tests in the lectures (examLinks.ts).
import { z } from 'zod';
import type { DocumentParserAdapter, ModelGatewayAdapter, StorageAdapter } from '../../shared/adapters';
import { withoutRepeats, written } from '../../shared/cardText';
import { createBox, newId } from '../../shared/factories';
import { getLanguage, type Language } from '../../shared/i18n';
import {
  FoldLevelsOutputSchema,
  SkeletonOutputSchema,
  type FoldLevelsOutput,
  type SkeletonNode,
} from '../../shared/schemas';
import type {
  CanvasBox,
  CardWriting,
  WorkspaceSnapshot,
  FoldBox,
  FoldLevelsText,
  FoldParagraph,
  ExamInfo,
  IngestSseEvent,
  InteractiveSuggestion,
  KnowledgeTreeNode,
  LibraryNode,
  ParsedDocument,
  ParsedParagraph,
} from '../../shared/types';
import { ApiError } from '../http';
import { linkPapers } from './examLinks';
import { examIn, questionsIn } from './examQuestions';
import { assignFigures } from './figures';
import { findLinks } from './findLinks';
import { generateJson } from './generateJson';
import { complaintAbout, inLanguage } from './language';
import { wordsByFigures } from './questionFigures';
import { readScans } from './readScans';

export interface PipelineDeps {
  storage: StorageAdapter;
  gateway: ModelGatewayAdapter;
  parser?: DocumentParserAdapter;
  /** The documents as the sidebar has them, for which course a paper and a lecture are of. */
  library?: () => Promise<LibraryNode[]>;
  /** Whether a document is being filled by an import; its questions are linked at the end of that. */
  isBusy?: (workspaceId: string) => boolean;
  /** Max parallel stage-2A generations. Default 3. */
  concurrency?: number;
}

export interface RunIngestParams {
  workspaceId: string;
  sourceId: string;
  onEvent: (ev: IngestSseEvent) => void;
  signal?: AbortSignal;
  /** What the AI writes in; by default the language of the settings when the import starts, kept to its end. */
  language?: Language;
  /**
   * Carry on an import of this source that stopped (the app was closed, or it is tried again): the framework it made
   * stays, and the cards still to be written are written (with `again`, those that failed as well; never one the user
   * wrote). `links`: look for links again. Without a framework made yet, it is an import from the start.
   */
  resume?: { again: boolean; links: boolean };
  /** Whether the file is a lecture or a paper of questions; `ask` has the model say it, once, when nothing was made of
   * the document yet. Without it: what the document is already. */
  kind?: 'ask' | 'exam' | 'lecture';
  /** Not yet: what a paper tests is in lectures that are still to be imported. It is linked when it is carried on. */
  paperLinksLater?: boolean;
}

export interface RegenerateParams {
  workspaceId: string;
  boxId: string;
  forceOverwrite?: boolean;
  /** What the AI writes in; by default the language of the settings. */
  language?: Language;
}

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

export const SKELETON_SYSTEM_PROMPT = [
  'You turn a parsed study document into a knowledge tree: chapters, the sections in them, the sections in those.',
  'Input: numbered paragraphs "[index] (p.page) text". Headings are marked with #.',
  'Output ONLY one JSON object, no prose:',
  '{"title": string, "nodes": [{"title": string, "paragraphRange": [firstIndex, lastIndex],',
  '  "takeaway": string, "children": [ ...same shape... ]}]}',
  'Rules: paragraphRange is inclusive and uses the given indices; children lie inside their parent range;',
  'sibling ranges do not overlap and together cover the document in order; leaves should span about',
  '2–12 paragraphs (one study card each); titles are short.',
  'The top nodes are the chapters, not one node for the whole document.',
  'Depth follows the content: divide a section only where it really has parts, as deep as that goes; some',
  'chapters may be a single leaf while others are many levels deep. No node with a single child.',
  'takeaway: only for a node with children, one sentence with the point they make together.',
].join('\n');

export const FOLD_SYSTEM_PROMPT = [
  'You write the study card of one section of a document.',
  'Output ONLY one JSON object, no prose:',
  '{"takeaway": string, "key": string[], "interactiveSuggestion": {"reason": string, "prompt": string} | null}',
  '- takeaway: one short sentence with the single most important conclusion; the details are for key.',
  '- key: the points are read right under the takeaway, so each one says something it does not: the formula, a condition,',
  '  a reason, a step, a number, an example. Never say the takeaway again, neither in parts nor in other words.',
  '  At most 6, short; [] when there is nothing to add.',
  'Formulas and symbols are in LaTeX $...$.',
  '- interactiveSuggestion: only when the section is an abstract mechanism that an interactive diagram would',
  '  make much clearer (a derivation with parameters, a state machine, a physical or algorithmic process).',
  '  reason says why; prompt is a concrete instruction for building that interactive demo. Otherwise null.',
  'Use only facts from the given paragraphs.',
].join('\n');

export const SECTIONS_SYSTEM_PROMPT = [
  'Each numbered section of a study document holds smaller parts, given with the sentence written for each.',
  'For each section write one short sentence with the point its parts make together: not a list of them, and not one',
  'of their sentences again. Formulas and symbols are in LaTeX $...$. Use only what is given.',
  'Output ONLY one JSON object, no prose: {"sections": [{"index": number, "takeaway": string}]}',
].join('\n');

const SectionsOutputSchema = z.object({ sections: z.array(z.object({ index: z.number().int().nonnegative(), takeaway: z.string() })) });

export const SUGGESTION_PICK_SYSTEM_PROMPT = [
  'Several study cards were proposed for an interactive diagram. Pick the 2 or 3 where an interactive demo',
  'helps understanding the most. Output ONLY JSON: {"picks": [index, ...]} using the given indices.',
].join('\n');

const SuggestionPickSchema = z.object({ picks: z.array(z.number().int().nonnegative()).min(1) });

const MAX_SKELETON_CHARS = 60_000;
const MAX_FOLD_CHARS = 24_000;
const MAX_SUGGESTIONS = 3;

function skeletonUserPrompt(doc: ParsedDocument): string {
  const n = doc.paragraphs.length;
  let perPara = 240;
  while (perPara > 40 && n * (perPara + 16) > MAX_SKELETON_CHARS) perPara = Math.floor(perPara * 0.7);
  const lines = doc.paragraphs.map((p, i) => {
    const page = p.pageNumber != null ? ` (p.${p.pageNumber})` : '';
    const head = p.headingLevel ? `${'#'.repeat(p.headingLevel)} ` : '';
    const text = p.headingLevel ? p.text : p.text.length > perPara ? `${p.text.slice(0, perPara)}…` : p.text;
    return `[${i}]${page} ${head}${text}`;
  });
  return `Document title: ${doc.title}\nParagraph count: ${n} (indices 0–${n - 1})\n\n${lines.join('\n')}`;
}

function foldUserPrompt(docTitle: string, path: string[], paragraphs: FoldParagraph[]): string {
  let body = '';
  for (const p of paragraphs) {
    const page = p.pageNumber != null ? `(p.${p.pageNumber}) ` : '';
    const line = `${page}${p.text}\n\n`;
    if (body.length + line.length > MAX_FOLD_CHARS) {
      body += '[…remaining paragraphs omitted for length…]';
      break;
    }
    body += line;
  }
  return `Document: ${docTitle}\nSection path: ${path.join(' > ')}\n\nOriginal paragraphs:\n\n${body.trim()}`;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>, signal?: AbortSignal) {
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length && !signal?.aborted) {
      const i = next++;
      await fn(items[i]);
    }
  });
  await Promise.all(workers);
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

interface Section {
  node: KnowledgeTreeNode;
  /** First and last paragraph. */
  range: [number, number];
  path: string[];
  kids: Section[];
}

/**
 * The sections of the model's framework, parents before children, with the paragraphs each has for a card of its own:
 * those of no section in it. A card is one unbroken piece of the document, so what stands after a section goes with it.
 * A heading alone makes no card: it goes with the first part below it.
 */
function sectionsOf(nodes: SkeletonNode[], paragraphs: ParsedParagraph[], workspaceId: string): Array<{ section: Section; own: number[] }> {
  const last = paragraphs.length - 1;
  const inside = (n: number) => Math.min(Math.max(0, n), last);
  const all: Section[] = [];
  const build = (s: SkeletonNode, order: number, parent: Section | null): Section => {
    const [from, to] = s.paragraphRange.map(inside).sort((a, b) => a - b);
    const node: KnowledgeTreeNode = { id: newId('tn'), workspaceId, parentId: parent?.node.id ?? null, title: s.title, order };
    const section: Section = { node, range: [from, to], path: [...(parent?.path ?? []), s.title], kids: [] };
    all.push(section);
    section.kids = (s.children ?? []).map((c, i) => build(c, i, section));
    if (section.kids.length && s.takeaway?.trim()) node.takeaway = s.takeaway.trim();
    return section;
  };
  const tops = nodes.map((n, i) => build(n, i, null));

  const ownerOf = (i: number): Section | null => {
    const around = (list: Section[]) => list.find((s) => s.range[0] <= i && i <= s.range[1]) ?? null;
    const deeper = (s: Section): Section | null => (s.kids.some((k) => k.range[1] < i) && !around(s.kids) ? null : ((k) => (k ? deeper(k) : s))(around(s.kids)));
    const top = around(tops);
    return top && deeper(top);
  };
  const own = new Map(all.map((s) => [s, [] as number[]]));
  let current = ownerOf(0);
  const before: number[] = [];
  for (let i = 0; i < paragraphs.length; i++) {
    current = ownerOf(i) ?? current;
    if (current) own.get(current)!.push(i);
    else before.push(i);
  }
  own.get(all.find((s) => own.get(s)!.length) ?? all[0])!.unshift(...before);

  const firstPartOf = (s: Section): Section | null => s.kids.reduce<Section | null>((found, k) => found ?? (own.get(k)!.length ? k : firstPartOf(k)), null);
  for (const s of [...all].reverse()) {
    const part = own.get(s)!.every((i) => paragraphs[i].headingLevel) && firstPartOf(s);
    if (part) own.get(part)!.unshift(...own.get(s)!.splice(0));
  }

  // One section around everything is the file itself. Its sections are the chapters, after what stands before them.
  const [file] = tops;
  if (tops.length === 1 && file.kids.length) {
    const starts = own.get(file)!.length > 0;
    if (!starts) all.splice(all.indexOf(file), 1);
    delete file.node.takeaway;
    file.kids.forEach((k, i) => Object.assign(k.node, { parentId: null, order: i + (starts ? 1 : 0) }));
  }
  return all.map((section) => ({ section, own: own.get(section)! }));
}

// ---------------------------------------------------------------------------
// Pipeline
// ---------------------------------------------------------------------------

/** The names of the sections a card is in, the outermost first (its own name when it is in none). */
function pathOf(snapshot: WorkspaceSnapshot, box: FoldBox): string[] {
  const path: string[] = [];
  let node = snapshot.treeNodes.find((n) => n.id === box.treeNodeId);
  while (node && path.length < 10) {
    path.unshift(node.title);
    const parentId = node.parentId;
    node = parentId ? snapshot.treeNodes.find((n) => n.id === parentId) : undefined;
  }
  return path.length ? path : [box.payload.title];
}

const withWriting = (writing: CardWriting) => (box: CanvasBox): CanvasBox => (box.type === 'fold' ? { ...box, payload: written(box.payload, writing) } : box);

export function createIngestPipeline(deps: PipelineDeps) {
  const { storage, gateway } = deps;
  const concurrency = deps.concurrency ?? 3;

  async function loadParsed(workspaceId: string, sourceId: string, onEvent: (ev: IngestSseEvent) => void = () => {}, signal?: AbortSignal): Promise<ParsedDocument> {
    const source = await storage.getSourceDocument(sourceId);
    if (!source || source.workspaceId !== workspaceId) throw new ApiError('NOT_FOUND', `Source ${sourceId} not found`);
    let parsed = await storage.getParsedDocument(sourceId);
    if (!parsed && deps.parser) {
      if (source.storagePath) parsed = await deps.parser.parseFile(source.storagePath, source.mimeType);
      else if (source.url) parsed = await deps.parser.parseUrl(source.url);
      if (parsed) await storage.saveParsedDocument(sourceId, parsed);
    }
    if (!parsed) throw new ApiError('NOT_FOUND', `Source ${sourceId} has no parsed text`);
    // pages that are pictures of words are read first
    if (parsed.scanned?.length && deps.parser && source.storagePath) {
      parsed = await readScans({ storage, parser: deps.parser, sourceId, filePath: source.storagePath, doc: parsed, onEvent, signal });
      if (signal?.aborted) return parsed;
    }
    if (!parsed.paragraphs.some((p) => p.text.trim())) {
      throw new ApiError('EMPTY_OR_SCANNED_DOCUMENT', 'The document has no extractable text layer');
    }
    return parsed;
  }

  async function writeCard(docTitle: string, path: string[], paragraphs: FoldParagraph[], language: Language, signal?: AbortSignal): Promise<{ levels: FoldLevelsText; suggestion: FoldLevelsOutput['interactiveSuggestion'] }> {
    const [system, user] = [inLanguage(FOLD_SYSTEM_PROMPT, language), foldUserPrompt(docTitle, path, paragraphs)];
    const ask = (more?: string) => generateJson(gateway, { system, user: more ? `${user}\n\n${more}` : user, schema: FoldLevelsOutputSchema, signal });
    let card = await ask();
    // once more when it came back in the other language, or put the terms of the lecture into Chinese; what comes then is
    // kept, and the first answer when there is none
    const written = [card.takeaway, ...card.key, card.interactiveSuggestion?.reason, card.interactiveSuggestion?.prompt].filter(Boolean).join('\n');
    const complaint = complaintAbout(language, written, paragraphs.map((p) => p.text).join('\n'));
    if (complaint) card = await ask(complaint).catch(() => card);
    const { takeaway, key, interactiveSuggestion } = card;
    return { levels: withoutRepeats({ takeaway, key }), suggestion: interactiveSuggestion };
  }

  /** Whether the document is a paper, as it is stored or as the model says now. Not knowing is no reason to stop: then
   * it is a lecture, and the user can change it. */
  async function paperOf({ workspaceId, sourceId, kind, onEvent, signal }: RunIngestParams, doc: ParsedDocument, snapshot: WorkspaceSnapshot, language: Language): Promise<ExamInfo | null> {
    const { exam = null, title } = snapshot.workspace;
    const known = kind === 'exam' || exam !== null;
    if (kind === 'lecture' || exam?.name || (!known && (kind !== 'ask' || snapshot.boxes.some((b) => b.type === 'fold')))) return kind === 'lecture' ? null : exam;
    const fileName = (await storage.getSourceDocument(sourceId))?.fileName ?? doc.title;
    const said = await examIn(gateway, doc, fileName, { known, language, signal }).catch((err: unknown) => {
      if (signal?.aborted) throw err;
      return known ? { year: null, name: '' } : null;
    });
    if (signal?.aborted) return null;
    const now = said && { ...said, name: said.name || title };
    if (now) await storage.setExam(workspaceId, now);
    onEvent({ type: 'kind_known', workspaceId, exam: now });
    return now;
  }

  /**
   * The sentence of each section of this file that holds sections, written from what its cards say: the framework only
   * saw the beginnings of the paragraphs. `fresh`: the framework was just made, and what it said is replaced; carrying
   * an import on, only a section without one gets one. When the model fails, what is there stays.
   */
  async function writeSections({ workspaceId, sourceId, onEvent, signal }: RunIngestParams, language: Language, fresh: boolean): Promise<void> {
    const now = await storage.getWorkspaceSnapshot(workspaceId);
    if (!now) return;
    const kids = new Map<string | null, KnowledgeTreeNode[]>();
    for (const n of now.treeNodes) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n]);
    for (const list of kids.values()) list.sort((a, b) => a.order - b.order);
    const cardsOf = (id: string) => now.boxes.filter((b): b is FoldBox => b.type === 'fold' && b.treeNodeId === id);
    const mine = (n: KnowledgeTreeNode): boolean => cardsOf(n.id).some((c) => c.payload.sourceId === sourceId) || (kids.get(n.id) ?? []).some(mine);
    const wanted = now.treeNodes.filter((n) => kids.get(n.id)?.length && mine(n) && (fresh || !n.takeaway?.trim()));
    if (!wanted.length) return;
    const lines = (n: KnowledgeTreeNode, depth: number): string[] => [
      ...cardsOf(n.id).map((c) => `${'  '.repeat(depth)}- ${c.payload.title}: ${c.payload.levels.takeaway}`),
      ...(kids.get(n.id) ?? []).flatMap((k) => [`${'  '.repeat(depth)}- ${k.title}`, ...lines(k, depth + 1)]),
    ];
    const user = wanted.map((n, i) => [`[${i}] ${n.title}`, ...lines(n, 1)].join('\n')).join('\n\n');
    let said: z.infer<typeof SectionsOutputSchema>;
    try {
      said = await generateJson(gateway, { system: inLanguage(SECTIONS_SYSTEM_PROMPT, language), user, schema: SectionsOutputSchema, signal });
    } catch {
      return;
    }
    if (signal?.aborted) return;
    const sections = said.sections.flatMap(({ index, takeaway }) => {
      const n = wanted[index];
      return n && takeaway.trim() ? [{ nodeId: n.id, takeaway: takeaway.trim(), was: n.takeaway ?? null }] : [];
    });
    if (!sections.length) return;
    // into the framework as it is stored by now, where the section still says what it said
    const latest = (await storage.getWorkspaceSnapshot(workspaceId)) ?? now;
    const by = new Map(sections.map((x) => [x.nodeId, x]));
    const treeNodes = latest.treeNodes.map((n) => (by.has(n.id) && (n.takeaway ?? null) === by.get(n.id)!.was ? { ...n, takeaway: by.get(n.id)!.takeaway } : n));
    await storage.saveWorkspaceSnapshot({ ...latest, treeNodes });
    onEvent({ type: 'sections_written', sections });
  }

  /** Puts new sections and cards into the document, and says so. */
  async function keep({ workspaceId, onEvent }: RunIngestParams, snapshot: WorkspaceSnapshot, made: { treeNodes: KnowledgeTreeNode[]; boxes: FoldBox[] }): Promise<void> {
    const fresh = (await storage.getWorkspaceSnapshot(workspaceId)) ?? snapshot;
    // the chapters of a second file come after those that are there
    const after = fresh.treeNodes.filter((n) => n.parentId === null).length;
    const treeNodes = made.treeNodes.map((node) => (node.parentId === null ? { ...node, order: node.order + after } : node));
    const { boxes } = made;
    await storage.saveWorkspaceSnapshot({ ...fresh, treeNodes: [...fresh.treeNodes, ...treeNodes], boxes: [...fresh.boxes, ...boxes] });
    onEvent({ type: 'skeleton_ready', treeNodes: structuredClone(treeNodes), boxes: structuredClone(boxes), edges: [] });
  }

  /** Stage 1: the framework of a new source, stored with its cards still to be written, and sent (skeleton_ready). */
  async function makeFramework(params: RunIngestParams, doc: ParsedDocument, paragraphs: ParsedParagraph[], snapshot: WorkspaceSnapshot, language: Language) {
    const { workspaceId, sourceId, signal } = params;
    // ---- Stage 1: skeleton ------------------------------------------------
    const skeleton = await generateJson(gateway, { system: inLanguage(SKELETON_SYSTEM_PROMPT, language), user: skeletonUserPrompt({ ...doc, paragraphs }), schema: SkeletonOutputSchema, signal });
    const sections = sectionsOf(skeleton.nodes, paragraphs, workspaceId);
    const cards = sections
      .filter(({ own }) => own.length)
      .map(({ section, own }) => ({
        path: section.path,
        box: createBox({
          type: 'fold',
          workspaceId,
          treeNodeId: section.node.id,
          payload: {
            title: section.node.title,
            sourceId,
            status: 'pending',
            paragraphs: own.map((i) => ({ sourceParagraphIndex: paragraphs[i].index, text: paragraphs[i].text, pageNumber: paragraphs[i].pageNumber })),
          },
        }),
      }));
    assignFigures(doc.images, cards.map(({ box }) => box.payload.paragraphs)).forEach((figures, i) => {
      if (figures.length) cards[i].box.payload.figures = figures;
    });

    await keep(params, snapshot, { treeNodes: sections.map(({ section }) => section.node), boxes: cards.map(({ box }) => box) });
    return cards;
  }

  async function runDocumentIngest(params: RunIngestParams): Promise<void> {
    const { workspaceId, sourceId, onEvent, signal } = params;
    const language = params.language ?? getLanguage();
    const snapshot = await storage.getWorkspaceSnapshot(workspaceId);
    if (!snapshot) throw new ApiError('NOT_FOUND', `Workspace ${workspaceId} not found`);
    const doc = await loadParsed(workspaceId, sourceId, onEvent, signal);
    if (signal?.aborted) return;
    // skip empty paragraphs so every card and range refers to real text
    const paragraphs = doc.paragraphs.filter((p) => p.text.trim());
    onEvent({ type: 'parse_done', sourceId, paragraphCount: paragraphs.length, pageCount: doc.pageCount });

    // While the cards are written the user may be changing the framework already: only the writing is put into what is
    // there by then, and a card that was taken away stays away.
    const write = async (boxId: string, writing: CardWriting) => {
      await storage.updateBox(workspaceId, boxId, withWriting(writing));
      onEvent({ type: 'card_written', boxId, writing });
    };

    const made = params.resume ? snapshot.boxes.filter((b): b is FoldBox => b.type === 'fold' && b.payload.sourceId === sourceId) : [];
    // carrying on: the cards still to be written (and, tried again, those that failed, which say first that they are being written)
    const left = made.filter((b) => !b.payload.userEdited && (b.payload.status === 'pending' || (params.resume?.again && b.payload.status === 'error')));
    for (const box of left) if (box.payload.status === 'error') await write(box.id, { status: 'pending' });
    const exam = await paperOf(params, doc, snapshot, language);
    if (signal?.aborted) return;
    if (exam && !made.length) {
      const words = await wordsByFigures(await storage.getSourceDocument(sourceId), doc, deps.parser);
      await keep(params, snapshot, await questionsIn(gateway, doc, exam, { workspaceId, sourceId, words, language, signal }));
      await storage.saveParsedDocument(sourceId, { ...doc, figuresPlaced: true });
    }
    const cards = made.length ? left.map((box) => ({ box, path: pathOf(snapshot, box) })) : exam ? [] : await makeFramework(params, doc, paragraphs, snapshot, language);

    // ---- Stage 2A: the text of every card ---------------------------------
    const candidates: { box: FoldBox; takeaway: string; suggestion: InteractiveSuggestion; order: number }[] = [];
    await mapLimit(
      cards.map((c, order) => ({ ...c, order })),
      concurrency,
      async ({ box, path, order }) => {
        try {
          const { levels, suggestion } = await writeCard(doc.title, path, box.payload.paragraphs, language, signal);
          if (signal?.aborted) return; // whoever carries the import on writes it
          await write(box.id, { levels, status: 'ready' });
          if (suggestion) candidates.push({ box, takeaway: levels.takeaway, suggestion, order });
        } catch (err) {
          if (signal?.aborted) return;
          const writing: CardWriting = { status: 'error', errorMessage: errorMessage(err) };
          await storage.updateBox(workspaceId, box.id, withWriting(writing)).catch(() => null); // a storage failure for one card must not stop the others
          onEvent({ type: 'card_written', boxId: box.id, writing });
        }
      },
      signal,
    );
    if (signal?.aborted) return;

    // ---- Stage 2A': the sentence of every section that holds sections ----
    if (!exam) await writeSections(params, language, !made.length);
    if (signal?.aborted) return;

    // ---- Stage 2B: interactive-diagram suggestions ------------------------
    candidates.sort((a, b) => a.order - b.order);
    let picked = candidates;
    if (candidates.length > MAX_SUGGESTIONS) {
      try {
        const list = candidates
          .map((c, i) => `[${i}] ${c.box.payload.title}: ${c.takeaway}\n    why: ${c.suggestion.reason}`)
          .join('\n');
        const { picks } = await generateJson(gateway, { system: SUGGESTION_PICK_SYSTEM_PROMPT, user: list, schema: SuggestionPickSchema, signal });
        const chosen = [...new Set(picks)].filter((i) => i < candidates.length).slice(0, MAX_SUGGESTIONS);
        picked = chosen.length ? chosen.map((i) => candidates[i]) : candidates.slice(0, MAX_SUGGESTIONS);
      } catch {
        picked = candidates.slice(0, MAX_SUGGESTIONS);
      }
    }
    for (const { box, suggestion } of picked) await write(box.id, { interactiveSuggestion: suggestion });
    onEvent({ type: 'suggestions_ready', boxIds: picked.map((p) => p.box.id) });

    // ---- Stage 2C: links between the cards --------------------------------
    if ((params.resume && made.length && !params.resume.links) || (exam && params.paperLinksLater)) return void onEvent({ type: 'done', workspaceId });
    try {
      const now = await storage.getWorkspaceSnapshot(workspaceId);
      const found = now && !exam ? await findLinks(gateway, now, { sourceId, signal }) : [];
      if (signal?.aborted) return;
      const edges = found.length ? await storage.addLinks(workspaceId, found) : [];
      // what past papers tested of this lecture; of a paper, what it tests
      if (deps.library) await linkPapers({ storage, gateway }, workspaceId, { tree: await deps.library(), sourceId, isBusy: deps.isBusy, signal });
      if (signal?.aborted) return;
      onEvent({ type: 'links_ready', edges });
    } catch (err) {
      if (signal?.aborted) return;
      onEvent({ type: 'links_ready', edges: [], errorMessage: errorMessage(err) });
    }
    onEvent({ type: 'done', workspaceId });
  }

  async function regenerateFoldBox(params: RegenerateParams): Promise<CardWriting> {
    const snapshot = await storage.getWorkspaceSnapshot(params.workspaceId);
    if (!snapshot) throw new ApiError('NOT_FOUND', `Workspace ${params.workspaceId} not found`);
    const box = snapshot.boxes.find((b) => b.id === params.boxId);
    if (!box) throw new ApiError('NOT_FOUND', `Box ${params.boxId} not found`);
    if (box.type !== 'fold') throw new ApiError('BAD_REQUEST', 'Only FoldBoxes can be regenerated');
    if (box.payload.userEdited && !params.forceOverwrite) {
      throw new ApiError('USER_EDITED_PROTECTED', 'This card was edited by the user; confirm forceOverwrite to replace it');
    }
    if (!box.payload.paragraphs.some((p) => p.text.trim())) {
      throw new ApiError('BAD_REQUEST', 'This card has no original text to summarize');
    }
    const docTitle = snapshot.sources.find((s) => s.id === box.payload.sourceId)?.title ?? snapshot.workspace.title;
    const { levels } = await writeCard(docTitle, pathOf(snapshot, box), box.payload.paragraphs, params.language ?? getLanguage());
    const writing: CardWriting = { levels, status: 'ready', userEdited: false };
    if (!(await storage.updateBox(params.workspaceId, box.id, withWriting(writing)))) throw new ApiError('NOT_FOUND', `Box ${params.boxId} not found`);
    return writing;
  }

  return { runDocumentIngest, regenerateFoldBox };
}

export type IngestPipeline = ReturnType<typeof createIngestPipeline>;
