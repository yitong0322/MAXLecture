// A file of questions (an exam, homework) instead of a lecture: whether a file is one, and its questions. The model says
// where each question is, never what it says: the words in a card are the parsed ones. A PDF often gives a question with
// all its parts as one paragraph, so the paragraphs are cut before every number first (piecesOf); pieces of one paragraph
// that come into one card are put together again.
import { z } from 'zod';
import type { ModelGatewayAdapter } from '../../shared/adapters';
import { createBox, newId } from '../../shared/factories';
import { getLanguage, t, textIn, type Language } from '../../shared/i18n';
import type { ExamInfo, ExamQuestion, FoldBox, FoldParagraph, KnowledgeTreeNode, ParsedDocument, ParsedParagraph } from '../../shared/types';
import { paperName } from '../../shared/exams';
import { ApiError } from '../http';
import { generateJson } from './generateJson';
import { inLanguage } from './language';
import { assignQuestionFigures, type PageWords } from './questionFigures';

export const KIND_SYSTEM_PROMPT = [
  'You are given the beginning of a file of a university course. Say whether it is a lecture or a paper of questions.',
  '"exam": an exam, a test, a quiz, homework, a problem sheet or an assignment: its body is questions to be answered',
  '(with or without their solutions). "lecture": anything that teaches: slides, notes, a chapter, also one that has some',
  'exercises in it, or that only speaks about an exam.',
  'Output ONLY one JSON object, no prose: {"kind": "exam" | "lecture", "year": string | null, "name": string | null}',
  'For an exam: year is the year it was held as the file says it ("2023"; "2022/23" when it names two), null when neither',
  'the text nor the file name says it. name is which paper it is, short and without the course and the year.',
].join('\n');

export const QUESTIONS_SYSTEM_PROMPT = [
  'You take an exam paper or a piece of homework apart into its questions.',
  'Input: the paper cut into numbered pieces "[index] (p.page) text".',
  'Output ONLY one JSON object, no prose:',
  '{"questions": [{"number": string, "title": string, "asks": string, "range": [firstIndex, lastIndex],',
  '  "parts": [ ...same shape, for (a), (b), (i)... ]}]}',
  'Rules:',
  '- Every question, in the order of the paper; a question with parts has every part in "parts", parts of parts too.',
  '- range is inclusive and uses the given indices. The range of a question covers its parts; the ranges of parts do not',
  '  overlap. What belongs to a question goes with it: its figures, tables, code, options of a multiple choice, a solution.',
  '- Instructions, the time allowed, a page number, "end of paper" belong to no question.',
  '- number: as printed, without the word Question and without a full stop: "3"; of a part only its own: "(a)".',
  '- title: what it is about, in 2 to 6 words, without LaTeX: a symbol is its own letter (σ). asks: one short sentence that says what the student has to do.',
  '- Only when the file holds several papers: give each question of the first level also "year" and "exam", the year and the',
  '  short name of the paper it is from.',
  'Formulas and symbols in asks are in LaTeX $...$.',
].join('\n');

/** What the papers are called, so that the same one is called the same in every file. */
const withNames = (system: string, language: Language = getLanguage()): string =>
  inLanguage(`${system}\nThe final, the midterm, a resit, quiz 2 and homework 3 are named: ${[textIn(language, '期末'), textIn(language, '期中'), textIn(language, '补考'), textIn(language, '测验 2'), textIn(language, '作业 3')].join(', ')}.`, language);

const KindSchema = z.object({ kind: z.enum(['exam', 'lecture']), year: z.union([z.string(), z.number()]).nullish(), name: z.string().nullish() });

interface Asked { number: string; title: string; asks: string; range: [number, number]; year?: string; exam?: string; parts: Asked[] }
const AskedSchema: z.ZodType<Asked> = z.lazy(() =>
  z.object({
    number: z.union([z.string(), z.number()]).transform(String),
    title: z.string().default(''),
    asks: z.string().default(''),
    range: z.tuple([z.number().int(), z.number().int()]),
    year: z.union([z.string(), z.number()]).nullish().transform((y) => (y === null || y === undefined ? undefined : String(y))),
    exam: z.string().nullish().transform((e) => e ?? undefined),
    parts: z.array(AskedSchema).nullish().transform((p) => p ?? []),
  }),
) as z.ZodType<Asked>;
const QuestionsSchema = z.object({ questions: z.array(AskedSchema) });

const BEGINNING = 3000;
const MAX_CHARS = 60_000;

/** Whether the file is a paper, and which; null for a lecture. `known`: it is one, the user said so. */
export async function examIn(gateway: ModelGatewayAdapter, doc: ParsedDocument, fileName: string, { known = false, language, signal }: { known?: boolean; language?: Language; signal?: AbortSignal } = {}): Promise<ExamInfo | null> {
  let beginning = '';
  for (const p of doc.paragraphs) {
    if (beginning.length >= BEGINNING) break;
    beginning += `${p.pageNumber === null ? '' : `(p.${p.pageNumber}) `}${p.text.slice(0, 600)}\n`;
  }
  const user = `File name: ${fileName}\nPages: ${doc.pageCount ?? 'unknown'}${known ? '\nIt is a paper of questions ("exam"): say the year and the name.' : ''}\n\n${beginning.trim()}`;
  const { kind, year, name } = await generateJson(gateway, { system: withNames(KIND_SYSTEM_PROMPT, language), user, schema: KindSchema, signal });
  if (kind !== 'exam' && !known) return null;
  return { year: String(year ?? '').trim() || null, name: name?.trim() ?? '' };
}

/** A part of a paragraph. */
interface Piece { paragraph: ParsedParagraph; start: number; end: number }

/** Before a number that may begin a question or a part of one: 1. 2) (a) (ii) （一） 第3题 Question 2 Q4. Chinese lines
 * follow each other without a space, so it may also come right after a mark or, but for 一、, after a Chinese character. */
const PART = /(?<=^|[\s。．；;：:！？!?，,、）)】」”\p{Script=Han}])(?=\(?(?:[a-zA-Z]|[ivxIVX]{1,4}|\d{1,2})\)|（[^（）\s]{1,3}）|\d{1,2}\s?[.．、](?!\d)\s*\S|(?:Question|Problem|Exercise|QUESTION|PROBLEM)\s+\w|Q\.?\s?\d|第\s?[\d一二三四五六七八九十]{1,3}\s?[题問问])/u;
const CHAPTER = /(?<=^|[\s。．；;：:！？!?）)】」”])(?=[一二三四五六七八九十]{1,3}\s?[、．.])/u;
const NUMBER = new RegExp(`${PART.source}|${CHAPTER.source}`, 'gu');

export function piecesOf(paragraphs: readonly ParsedParagraph[]): Piece[] {
  return paragraphs.flatMap((paragraph) => {
    const cuts = [...new Set([0, ...[...paragraph.text.matchAll(NUMBER)].map((m) => m.index)])];
    return cuts.map((start, i) => ({ paragraph, start, end: cuts[i + 1] ?? paragraph.text.length }));
  });
}

const textOf = ({ paragraph, start, end }: Piece) => paragraph.text.slice(start, end).trim();

/** Pieces as the paragraphs of a card: those that follow each other in one paragraph are one again. */
function paragraphsFrom(pieces: Piece[]): FoldParagraph[] {
  const joined: Piece[] = [];
  for (const p of pieces) {
    const last = joined.at(-1);
    if (last && last.paragraph === p.paragraph && last.end === p.start) joined[joined.length - 1] = { ...last, end: p.end };
    else joined.push(p);
  }
  return joined.map((p) => ({ sourceParagraphIndex: p.paragraph.index, text: textOf(p), pageNumber: p.paragraph.pageNumber })).filter((p) => p.text);
}

/** "Question 3." → "3", "a)" → "(a)", "第 2 题" → "2". */
function numberFrom(said: string): string {
  const bare = said.trim().replace(/^(question|problem|exercise|q\.?(?=\s?\d)|第)\s*/i, '').replace(/\s*题$/, '').replace(/[.．、:：]$/, '').trim();
  return /^[a-z]{1,4}\)$/i.test(bare) ? `(${bare}` : bare;
}

/** The number of a part after that of its question: 3 and (a) → 3(a); 2 and 2.1 → 2.1. */
const numberIn = (parent: string, own: string) => (!parent || own.startsWith(parent) ? own : `${parent}${/^[(（.]/.test(own) ? '' : '.'}${own}`);

export interface SplitPaper { treeNodes: KnowledgeTreeNode[]; boxes: FoldBox[] }

/** The questions of a paper as sections, each with a card of its own words; ready, since nothing else is written for them.
 * `words`: those on the pages with figures, which say what question a figure belongs to. */
export async function questionsIn(
  gateway: ModelGatewayAdapter,
  doc: ParsedDocument,
  exam: ExamInfo,
  { workspaceId, sourceId, words, language, signal }: { workspaceId: string; sourceId: string; words?: PageWords; language?: Language; signal?: AbortSignal },
): Promise<SplitPaper> {
  const pieces = piecesOf(doc.paragraphs.filter((p) => p.text.trim()));
  const room = Math.max(40, Math.floor(MAX_CHARS / Math.max(1, pieces.length)) - 16);
  const lines = pieces.map((p, i) => {
    const text = textOf(p);
    return `[${i}]${p.paragraph.pageNumber === null ? '' : ` (p.${p.paragraph.pageNumber})`} ${text.length > room ? `${text.slice(0, room)}…` : text}`;
  });
  const user = `Paper: ${paperName(exam) || doc.title}\nPieces: ${pieces.length} (indices 0–${pieces.length - 1})\n\n${lines.join('\n')}`;
  const { questions } = await generateJson(gateway, { system: withNames(QUESTIONS_SYSTEM_PROMPT, language), user, schema: QuestionsSchema, signal });

  const treeNodes: KnowledgeTreeNode[] = [];
  const boxes: FoldBox[] = [];
  const taken = new Set<number>();
  const add = (q: Asked, parentId: string | null, order: number, within: [number, number], before: string, from: Pick<ExamQuestion, 'year' | 'exam'>): boolean => {
    const [first, last] = [Math.max(within[0], Math.min(...q.range)), Math.min(within[1], Math.max(...q.range))];
    if (first > last) return false;
    const number = numberIn(before, numberFrom(q.number));
    const id = newId('tn');
    const label = /^\d/.test(number) ? `Q${number}` : number;
    const title = [label, q.title.trim()].filter(Boolean).join(' ');
    const at = treeNodes.push({ id, workspaceId, parentId, title, order }) - 1;
    const box = boxes.length;
    let kids = 0;
    for (const part of q.parts) if (add(part, id, kids, [first, last], number, from)) kids += 1;
    // what its parts did not take is its own: the words before them
    const own: Piece[] = [];
    for (let i = first; i <= last; i++) if (!taken.has(i)) own.push((taken.add(i), pieces[i]));
    // a question that could not be told apart from the one before it has the words they share, rather than not being there
    const paragraphs = paragraphsFrom(own.length || kids ? own : pieces.slice(first, last + 1));
    if (!paragraphs.length && !kids) {
      treeNodes.splice(at, 1);
      return false;
    }
    if (!paragraphs.length) {
      if (q.asks.trim()) treeNodes[at].takeaway = q.asks.trim();
      return true;
    }
    const payload = { title, sourceId, status: 'ready' as const, levels: { takeaway: q.asks.trim(), key: [] }, paragraphs, question: { ...from, number } };
    boxes.splice(box, 0, createBox({ type: 'fold', workspaceId, treeNodeId: id, payload }));
    return true;
  };

  const papers: Array<{ from: Pick<ExamQuestion, 'year' | 'exam'>; questions: Asked[] }> = [];
  for (const q of questions) {
    const from = { year: q.year?.trim() || exam.year, exam: q.exam?.trim() || exam.name };
    const same = papers.find((p) => p.from.year === from.year && p.from.exam === from.exam);
    if (same) same.questions.push(q);
    else papers.push({ from, questions: [q] });
  }
  papers.forEach(({ from, questions: asked }, n) => {
    let parentId: string | null = null;
    if (papers.length > 1) treeNodes.push({ id: (parentId = newId('tn')), workspaceId, parentId: null, title: paperName({ year: from.year, name: from.exam }) || doc.title, order: n });
    let order = 0;
    for (const q of asked) if (add(q, parentId, order, [0, pieces.length - 1], '', from)) order += 1;
  });
  if (!boxes.length) throw new ApiError('BAD_REQUEST', t('这份文件里没有找到题目。它要是课件，在侧栏里把它改成课件。'));
  assignQuestionFigures(doc.images, boxes.map((b) => b.payload.paragraphs), words).forEach((figures, i) => {
    if (figures.length) boxes[i].payload.figures = figures;
  });
  return { treeNodes, boxes };
}
