// 问 AI on the server: what a question about lectures is answered from, the pages for it where a lecture is too long to
// give the model all of it (the fast model picks them from a list of all pages, and the words of the question point to
// some; neither failing stops the answer), and the answer, streamed by the strong model.
import { z } from 'zod';
import type { ModelGatewayAdapter, StorageAdapter } from '../../shared/adapters';
import { OUTSIDE_TAG, type AskExcerpt, type AskScope } from '../../shared/ask';
import { getLanguage, type Language } from '../../shared/i18n';
import { cardOnPage, cardsOf, outlineOf, sectionsOf, type Outline, type OutlineCard, type OutlineNode } from '../../shared/outline';
import { extractAndValidateJson } from '../../shared/schemas';
import type { ChatImage, ChatMessage, ParsedParagraph, WorkspaceSnapshot } from '../../shared/types';
import { termsOf } from '../../shared/terms';
import { isCjk } from '../../shared/words';
import { ApiError } from '../http';
import { inLanguage } from './language';

/** A lecture of the question: its number in the course (null where one lecture is asked alone), its title, its chapters,
 * the titles of its cards. */
export interface AskLecture {
  documentId: string;
  number: number | null;
  title: string;
  sections: string[];
  cards: Map<string, string>;
}

export interface AskMaterial {
  lectures: AskLecture[];
  /** Everything the question may be answered from, in the order of the lectures. */
  excerpts: AskExcerpt[];
}

/** A question and its answer before this one, for a question that goes on from it. */
export interface Earlier {
  question: string;
  answer: string;
}

export interface AskInput {
  question: string;
  before?: Earlier[];
  /** What the answer is written in: by default the language of the settings (language.ts). */
  language?: Language;
  /** Files the student sent with it: the words of documents, and pictures. */
  sent?: Sent;
}

/** Files sent with a message of the chat, as the model is given them. */
export interface Sent {
  /** The words of the documents, each under its name, already cut to the limits; '' when there are none. */
  text: string;
  images: ChatImage[];
  /** One line saying what was sent, for a call that is not given the files themselves. */
  note: string;
}

export const SENT_RULE =
  'The student also sent files with the question (their words below, pictures attached). What you take from them is not from the lecture: write it after <outside>, unless an excerpt says the same.';

/** How much the model is given at most, in tokens as `sizeOf` counts them: all of the lectures, or what is picked. */
export interface AskLimits {
  whole: number;
  picked: number;
}
export const ASK_LIMITS: AskLimits = { whole: 16_000, picked: 9_000 };

const MAX_EXCERPT_CHARS = 400;
const MAX_PICKS = 12;
const INDEX_CHARS = 24_000;
const MAX_INDEX_LINES = 600;
/** Excerpts of a card without pages that are looked at as one. */
const MAX_UNIT_PIECES = 12;
/** Pages of a course whose beginnings can still be told apart in one list; more, and its lectures are looked for first. */
const MAX_COURSE_LINES = 240;
/** Lectures whose pages are looked through for a question about something; picked more, the question is about all of them. */
const MAX_LECTURES = 5;
/** Less room than this is full: no sliver of one page more. */
const MIN_ROOM = 100;
/** The number before an excerpt. */
const NUMBER_SIZE = 3;

type Read = Pick<StorageAdapter, 'getWorkspaceSnapshot' | 'getParsedDocument'>;

/** About how many tokens a text is: a Chinese character is one, four other letters are one. */
export function sizeOf(text: string): number {
  let cjk = 0;
  let all = 0;
  for (const letter of text) {
    all += 1;
    if (isCjk(letter)) cjk += 1;
  }
  return cjk + Math.ceil((all - cjk) / 4);
}

/** Where a piece may end: after a Chinese or Latin sentence, before the mark of a point of a list. */
const ENDS = /[。！？；][”’」』）)"']*|[.!?][”’)"']*(?=\s)|(?<=\s)(?=[•●▪◦‣■➢➤►✓])/g;
/** A full stop that ends no sentence. */
const ABBREVIATED = /(?:\b(?:e\.g|i\.e|figs?|eqs?|sec|ch|nos?|vs|al|cf|approx|resp|dr|mr|ms|prof)|\b[A-Z])\.$/i;
const lettersIn = (text: string) => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
/** A piece with fewer letters says nothing by itself: the number of a list, a mark. */
const MIN_PIECE_LETTERS = 4;

/** A paragraph a sentence, or a point of a list, at a time: an answer names the one it rests on, and only its lines are
 * lit. One without end is cut. */
export function piecesOf(text: string): string[] {
  const cuts: number[] = [];
  let from = 0;
  for (const m of text.matchAll(ENDS)) {
    const at = m.index + m[0].length;
    const piece = text.slice(from, at);
    if (lettersIn(piece) < MIN_PIECE_LETTERS || lettersIn(text.slice(at)) < MIN_PIECE_LETTERS) continue;
    if (m[0].startsWith('.') && (ABBREVIATED.test(piece) || /^\s+\p{Ll}/u.test(text.slice(at, at + 8)))) continue;
    cuts.push(at);
    from = at;
  }
  return [0, ...cuts].flatMap((start, i) => {
    const piece = text.slice(start, cuts[i]).trim();
    return Array.from({ length: Math.ceil(piece.length / MAX_EXCERPT_CHARS) }, (_, k) => piece.slice(k * MAX_EXCERPT_CHARS, (k + 1) * MAX_EXCERPT_CHARS).trim());
  });
}

/** The cards under a section of the framework, or the card that stands as one; null when it is not there. */
function cardsUnder(outline: Outline, id: string): OutlineCard[] | null {
  const section = sectionsOf(outline).find((n) => n.id === id);
  const walk = (n: OutlineNode): OutlineCard[] => [...n.cards, ...n.kids.flatMap(walk)];
  if (section) return walk(section);
  const card = outline.loose.cards.find((c) => c.box.id === id);
  return card ? [card] : null;
}

/** Whether a paragraph of a file is one that some of `cards` were made from, or on a page they are for. */
function keptBy(cards: OutlineCard[]): (p: ParsedParagraph) => boolean {
  const indices = new Set(cards.flatMap((c) => c.box.payload.paragraphs.flatMap((p) => p.sourceParagraphIndex ?? [])));
  const pages = cards.filter((c) => c.pages && !c.box.payload.paragraphs.some((p) => p.sourceParagraphIndex !== null)).map((c) => c.pages!);
  return (p) => indices.has(p.index) || (p.pageNumber !== null && pages.some(([a, b]) => a <= p.pageNumber! && p.pageNumber! <= b));
}

async function lectureExcerpts(storage: Read, snapshot: WorkspaceSnapshot, sectionId: string | null, number: number | null): Promise<AskExcerpt[]> {
  const lecture = { documentId: snapshot.workspace.id, ...(number ? { lecture: number } : {}) };
  const outline = outlineOf(snapshot);
  const all = cardsOf(outline);
  const only = sectionId ? cardsUnder(outline, sectionId) : null;
  const out: AskExcerpt[] = [];
  let read = false;
  for (const source of snapshot.sources) {
    const parsed = await storage.getParsedDocument(source.id);
    if (!parsed) continue;
    read = true;
    const holder = new Map<number, string>();
    for (const c of all) {
      if (c.box.payload.sourceId !== source.id) continue;
      for (const p of c.box.payload.paragraphs) if (p.sourceParagraphIndex !== null && !holder.has(p.sourceParagraphIndex)) holder.set(p.sourceParagraphIndex, c.box.id);
    }
    const kept = only && keptBy(only.filter((c) => c.box.payload.sourceId === source.id));
    for (const p of parsed.paragraphs) {
      if (kept && !kept(p)) continue;
      const cardId = holder.get(p.index) ?? (p.pageNumber !== null ? cardOnPage(all, source.id, p.pageNumber)?.box.id : undefined);
      for (const text of piecesOf(p.text)) out.push({ ...lecture, sourceId: source.id, page: p.pageNumber, ...(cardId ? { cardId } : {}), text });
    }
  }
  if (read) return out;
  // nothing of a file was read: what the cards keep of it
  for (const c of only ?? all) {
    for (const p of c.box.payload.paragraphs) {
      for (const text of piecesOf(p.text)) out.push({ ...lecture, sourceId: c.box.payload.sourceId, page: p.pageNumber, cardId: c.box.id, text });
    }
  }
  return out;
}

/** What the lectures of a question say, each in its turn; a section narrows the lecture it is in. */
export async function askMaterial(storage: Read, scope: AskScope): Promise<AskMaterial> {
  const lectures: AskLecture[] = [];
  const excerpts: AskExcerpt[] = [];
  const counted = scope.lectures ?? (scope.documentIds.length > 1 ? scope.documentIds : []);
  for (const documentId of scope.documentIds) {
    const snapshot = await storage.getWorkspaceSnapshot(documentId);
    if (!snapshot) continue;
    const outline = outlineOf(snapshot);
    const number = counted.indexOf(documentId) + 1 || null;
    lectures.push({
      documentId,
      number,
      title: snapshot.workspace.title,
      sections: outline.chapters.map((c) => c.title),
      cards: new Map(cardsOf(outline).map((c) => [c.box.id, c.box.payload.title])),
    });
    excerpts.push(...(await lectureExcerpts(storage, snapshot, scope.sectionId, number)));
  }
  if (!lectures.length) throw new ApiError('NOT_FOUND', `Lecture ${scope.documentIds.join(', ')} not found`);
  return { lectures, excerpts };
}

// ---------------------------------------------------------------------------
// The pages for a question
// ---------------------------------------------------------------------------

/** Excerpts looked at together: those of one page, or a few of a card where there are no pages. */
interface Unit {
  members: number[];
  documentId: string;
  page: number | null;
  cardId?: string;
  text: string;
}

function unitsOf(excerpts: AskExcerpt[]): Unit[] {
  const units: Unit[] = [];
  let key = '';
  excerpts.forEach((e, n) => {
    const now = `${e.documentId} ${e.sourceId} ${e.page ?? `card ${e.cardId}`}`;
    const last = units.at(-1);
    if (last && now === key && (e.page !== null || last.members.length < MAX_UNIT_PIECES)) {
      last.members.push(n);
      last.text += `\n${e.text}`;
    } else {
      units.push({ members: [n], documentId: e.documentId, page: e.page, cardId: e.cardId, text: e.text });
    }
    key = now;
  });
  return units;
}

/** How well each unit holds the words of the question (BM25). */
function scoresOf(units: Unit[], query: string): number[] {
  const counts = units.map((u) => {
    const c = new Map<string, number>();
    for (const t of termsOf(u.text)) c.set(t, (c.get(t) ?? 0) + 1);
    return c;
  });
  const df = new Map<string, number>();
  for (const c of counts) for (const t of c.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const wanted = [...new Set(termsOf(query))];
  const n = units.length;
  return counts.map((c) =>
    wanted.reduce((score, t) => {
      const tf = c.get(t) ?? 0;
      const d = df.get(t) ?? 0;
      return tf ? score + Math.log(1 + (n - d + 0.5) / (d + 0.5)) * ((tf * 2.2) / (tf + 1.2)) : score;
    }, 0),
  );
}

export const PICK_SYSTEM_PROMPT = [
  'You find the pages of a lecture that answer a student\'s question.',
  'Input: the question, then an index of the lecture, one line per page: "#number label · section: how the page begins".',
  'Output ONLY one JSON object, no prose: {"pages": [number, ...]}, the numbers of the pages most likely to answer the',
  `question, the most useful first, at most ${MAX_PICKS}. Include pages that define what the question asks about. If no`,
  'page fits, {"pages": []}.',
].join('\n');

const PickSchema = z.object({ pages: z.array(z.number()) });

const labelOf = (lectures: AskLecture[], u: Pick<Unit, 'documentId' | 'page'>): string => {
  const lecture = lectures.find((l) => l.documentId === u.documentId);
  const where = u.page === null ? 'text' : `P.${u.page}`;
  return lecture?.number ? `Lecture ${lecture.number} ${where}` : where;
};
const titleOf = (lectures: AskLecture[], documentId: string, cardId?: string) => (cardId ? lectures.find((l) => l.documentId === documentId)?.cards.get(cardId) : undefined);
const oneLine = (text: string, room: number) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > room ? `${flat.slice(0, room)}…` : flat;
};

/** `among`: the units to pick from, by their places. */
async function modelPicks(gateway: ModelGatewayAdapter, lectures: AskLecture[], units: Unit[], among: number[], scores: number[], ask: AskInput, signal?: AbortSignal): Promise<number[]> {
  let shown = among;
  if (shown.length > MAX_INDEX_LINES) shown = [...shown].sort((a, b) => scores[b] - scores[a]).slice(0, MAX_INDEX_LINES).sort((a, b) => a - b);
  const room = Math.max(40, Math.min(200, Math.floor(INDEX_CHARS / shown.length) - 24));
  const lines = shown.map((i) => {
    const u = units[i];
    const title = titleOf(lectures, u.documentId, u.cardId);
    return `#${i + 1} ${labelOf(lectures, u)}${title ? ` · ${title}` : ''}: ${oneLine(u.text, room)}`;
  });
  const { pages } = extractAndValidateJson(await pickFrom(gateway, PICK_SYSTEM_PROMPT, ask, lines, signal), PickSchema);
  return placesOf(pages, units.length).slice(0, MAX_PICKS);
}

async function pickFrom(gateway: ModelGatewayAdapter, system: string, ask: AskInput, lines: string[], signal?: AbortSignal): Promise<string> {
  const earlier = (ask.before ?? []).slice(-3).map((b) => `Earlier question: ${b.question}`);
  const content = [...earlier, `Question: ${ask.question}`, '', 'Index:', ...lines].join('\n');
  return (await gateway.generateText({ tier: 'fast', system, messages: [{ role: 'user', content }], jsonMode: true, signal })).text;
}

/** Numbers counted from 1 as places in a list of `count`. */
const placesOf = (numbers: number[], count: number) => [...new Set(numbers.map((n) => n - 1).filter((i) => Number.isInteger(i) && i >= 0 && i < count))];

export const PICK_LECTURES_SYSTEM_PROMPT = [
  'You find the lectures of a course that answer a student\'s question.',
  'Input: the question, then the lectures, one per line: "#number title: its sections".',
  'Output ONLY one JSON object, no prose: {"lectures": [number, ...]}, the numbers of the lectures most likely to answer',
  `the question, the most useful first: one to ${MAX_LECTURES - 1}. Only for a question about the course as a whole, all of them.`,
].join('\n');

const PickLecturesSchema = z.object({ lectures: z.array(z.number()) });

async function modelLectures(gateway: ModelGatewayAdapter, lectures: AskLecture[], ask: AskInput, signal?: AbortSignal): Promise<string[]> {
  const room = Math.max(60, Math.min(600, Math.floor(INDEX_CHARS / lectures.length)));
  const lines = lectures.map((l, i) => `#${i + 1} ${oneLine(`${l.title}: ${l.sections.join('; ')}`, room)}`);
  const picked = extractAndValidateJson(await pickFrom(gateway, PICK_LECTURES_SYSTEM_PROMPT, ask, lines, signal), PickLecturesSchema);
  return placesOf(picked.lectures, lectures.length).map((i) => lectures[i].documentId);
}

/** Units of several lectures in turn, one of each lecture after another: the best of each first. */
function inTurn(units: Unit[], scores: number[], documentIds: string[]): number[] {
  const each = documentIds.map((id) => units.flatMap((u, i) => (u.documentId === id ? [i] : [])).sort((a, b) => scores[b] - scores[a]));
  return Array.from({ length: Math.max(0, ...each.map((e) => e.length)) }, (_, k) => each.flatMap((e) => e[k] ?? [])).flat();
}

/** The excerpts that fit, from the units in the order they are wanted; in the order of the lectures again. */
function fill(excerpts: AskExcerpt[], units: Unit[], order: number[], budget: number): AskExcerpt[] {
  const chosen = new Set<number>();
  let room = budget;
  for (const i of order) {
    if (room < MIN_ROOM) break;
    for (const n of units[i].members) {
      const size = sizeOf(excerpts[n].text) + NUMBER_SIZE;
      if (size > room) break;
      chosen.add(n);
      room -= size;
    }
  }
  return excerpts.filter((_, n) => chosen.has(n));
}

/** All excerpts where they fit; else those of the pages the fast model picks, then those with the words of the question,
 * then the pages beside those picked. Of a course with more pages than one list tells apart the fast model first picks
 * the lectures, and then pages of those; of all its lectures, something of each is taken. `picking` is called before the pages are looked for. */
export async function excerptsFor(
  { gateway }: { gateway: ModelGatewayAdapter },
  { lectures, excerpts }: AskMaterial,
  ask: AskInput,
  picking: () => void,
  limits: AskLimits = ASK_LIMITS,
  signal?: AbortSignal,
): Promise<AskExcerpt[]> {
  if (excerpts.reduce((n, e) => n + sizeOf(e.text) + NUMBER_SIZE, 0) <= limits.whole) return excerpts;
  picking();
  const units = unitsOf(excerpts);
  // the pages are found by the words of this question and the one or two before it, not of the whole conversation
  const scores = scoresOf(units, [ask.question, ...(ask.before ?? []).slice(-2).map((b) => b.question)].join('\n'));
  let among = units.map((_, i) => i);
  if (lectures.length > 1 && units.length > MAX_COURSE_LINES) {
    const picked = await modelLectures(gateway, lectures, ask, signal).catch(() => [] as string[]);
    if (picked.length > MAX_LECTURES) return fill(excerpts, units, inTurn(units, scores, picked), limits.picked);
    // beside those, the ones that have the words of the question
    const byWords = [...among].filter((i) => scores[i] > 0).sort((a, b) => scores[b] - scores[a]).map((i) => units[i].documentId);
    const wanted = new Set([...new Set([...picked, ...byWords])].slice(0, Math.max(picked.length + 1, MAX_LECTURES - 1)));
    if (wanted.size) among = among.filter((i) => wanted.has(units[i].documentId));
  }
  const picks = await modelPicks(gateway, lectures, units, among, scores, ask, signal).catch(() => [] as number[]);
  const order: number[] = [];
  const add = (i: number) => i >= 0 && i < units.length && !order.includes(i) && order.push(i);
  picks.forEach(add);
  scores.map((s, i) => [s, i] as const).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).forEach(([, i]) => add(i));
  picks.forEach((i) => (add(i - 1), add(i + 1)));
  if (!order.length) inTurn(units, scores, lectures.map((l) => l.documentId)).forEach(add);
  return fill(excerpts, units, order, limits.picked);
}

// ---------------------------------------------------------------------------
// The answer
// ---------------------------------------------------------------------------

/** What the answer is to be; the rules of the language chosen go after it (language.ts). */
export const ASK_SYSTEM_PROMPT = [
  'You answer a student\'s question about their lecture, or course, from the numbered excerpts of it you are given.',
  'Write short sentences, one per line, and end each with the numbers of the excerpts it rests on, like [3] or [3][12].',
  'An excerpt is a sentence or a line. Cite all that say what your sentence says, and no others. Never invent what the lecture says.',
  'First what the lecture says, briefly: 2 to 8 sentences, more only for a list or steps the question asks for.',
  'Where the excerpts do not answer the question, or only part of it, say so in one sentence without numbers.',
  `Then, only where it helps the student, a line with exactly ${OUTSIDE_TAG}, and after it, one per line and without`,
  'numbers, what you add from your own knowledge that the lecture does not say. Leave this part out when the excerpts',
  'answer the question.',
  'No headings, tables or code blocks. Formulas in LaTeX between $ signs.',
].join('\n');

/** The excerpts as the model reads them: numbered from 1, under the page (and section) they are on. */
export function excerptBlock(lectures: AskLecture[], excerpts: AskExcerpt[]): string {
  if (!excerpts.length) return '(There is no text in this part of the lecture.)';
  const named = lectures.some((l) => l.number);
  const lines: string[] = named ? [] : [`Lecture: "${lectures[0].title}"`];
  let lecture = '';
  let head = '';
  excerpts.forEach((e, i) => {
    if (named && e.documentId !== lecture) {
      lecture = e.documentId;
      const l = lectures.find((x) => x.documentId === e.documentId);
      lines.push(`=== Lecture ${l?.number ?? '?'}: "${l?.title ?? ''}" ===`);
      head = '';
    }
    const title = titleOf(lectures, e.documentId, e.cardId);
    const now = `--- ${labelOf([], e)}${title ? ` · ${title}` : ''} ---`;
    if (now !== head) lines.push((head = now));
    lines.push(`[${i + 1}] ${e.text}`);
  });
  return lines.join('\n');
}

/** Stream the strong model's answer from `excerpts`; the numbers it cites are places in that list, counted from 1. */
export async function streamAskAnswer(
  { gateway }: { gateway: ModelGatewayAdapter },
  excerpts: AskExcerpt[],
  lectures: AskLecture[],
  ask: AskInput,
  signal?: AbortSignal,
): Promise<AsyncIterable<string>> {
  const earlier = (ask.before ?? []).flatMap((b) => [`Question: ${b.question}`, `Answer: ${b.answer}`]);
  const sent = ask.sent;
  const files = sent?.text ? ['', 'Files the student sent:', sent.text] : [];
  const content = [excerptBlock(lectures, excerpts), ...(earlier.length ? ['', 'Earlier in this conversation:', ...earlier] : []), ...files, '', `Question: ${ask.question}`].join('\n');
  const system = [ASK_SYSTEM_PROMPT, ...(sent && (sent.text || sent.images.length) ? [SENT_RULE] : [])].join('\n');
  const messages: ChatMessage[] = [
    { role: 'system', content: inLanguage(system, ask.language ?? getLanguage()) },
    { role: 'user', content },
  ];
  return gateway.streamText({ tier: 'strong', messages, signal, ...(sent?.images.length ? { images: sent.images } : {}) });
}
