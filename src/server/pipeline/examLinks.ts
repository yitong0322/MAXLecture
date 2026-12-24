// 「考过」: what the questions of past papers test in the lectures of their course. The model reads the questions and what the
// cards say, and links each question to the few cards one needs for it. The links are made at once, not suggested; the
// user changes them as any link between two documents. A paper is linked to all the lectures there are when it is
// imported, and a lecture that comes later to the papers there are then.
import { z } from 'zod';
import type { ModelGatewayAdapter, StorageAdapter } from '../../shared/adapters';
import { courseWorkspaceId, type FarLink } from '../../shared/course';
import { courseAround, papersAbout, questionLabel } from '../../shared/exams';
import { createEdge } from '../../shared/factories';
import { outlineOf, sectionsOf, type OutlineCard } from '../../shared/outline';
import type { LibraryNode, WorkspaceSnapshot } from '../../shared/types';
import { namedCards, saidBy, type Named } from './findLinks';
import { generateJson } from './generateJson';

export const TESTED_SYSTEM_PROMPT = [
  'You say what the questions of past exams and homework of a course test, so that a student sees at each point of the',
  'lectures how often it was asked.',
  'Input: the study cards of the lectures, "[index] chapter > section > title: what the card says", then the questions,',
  '"{index} where it is from: the question".',
  'Output ONLY one JSON object, no prose: {"links": [{"question": index, "card": index}]}',
  'Link a question to a card when a student needs what that card says to answer it: the card that explains the method, the',
  'definition or the result it asks about. The most specific cards, at most 3 for one question, the surest first; not',
  'those that only share a word with it, nor those that merely lead up to it. None for a question the cards do not help with.',
  'Nothing to link: {"links": []}.',
].join('\n');

const MAX_CHARS = 80_000;
const MAX_SAID = 400;
const MAX_ASKED = 700;
const MAX_PER_QUESTION = 3;

const AnswerSchema = z.object({ links: z.array(z.unknown()) });
const LinkSchema = z.object({ question: z.number().int().nonnegative(), card: z.number().int().nonnegative() });

interface Question { card: OutlineCard; document: string; text: string }

const wordsOf = ({ box }: OutlineCard) => box.payload.paragraphs.map((p) => p.text).join(' ').replace(/\s+/g, ' ').trim();

/** The questions of a paper that have no parts, each with the words of the question it is a part of before its own. */
export function questionsOf(paper: WorkspaceSnapshot): Question[] {
  const outline = outlineOf(paper);
  const sections = sectionsOf(outline);
  const parents = new Map(sections.flatMap((s) => s.kids.map((k) => [k.id, s] as const)));
  return sections.flatMap((s) => {
    const own = s.cards.filter((c) => c.box.payload.question);
    if (!own.length || s.kids.length) return [];
    const before: string[] = [];
    for (let p = parents.get(s.id); p; p = parents.get(p.id)) before.unshift(...p.cards.filter((c) => c.box.payload.question).map(wordsOf));
    return own.map((card) => ({ card, document: paper.workspace.id, text: [...before, wordsOf(card)].join(' ') }));
  });
}

interface Lecture { document: string; title: string; cards: Named[] }

function userPrompt(lectures: Lecture[], questions: Question[]): string {
  const cards = lectures.flatMap((l) => l.cards);
  const asked = questions.map((q, i) => `{${i}} ${questionLabel(q.card.box.payload.question!)}: ${q.text.length > MAX_ASKED ? `${q.text.slice(0, MAX_ASKED)}…` : q.text}`);
  const used = cards.reduce((n, c) => n + c.name.length + 10, 0) + asked.join('\n').length;
  const room = Math.min(MAX_SAID, Math.max(30, Math.floor((MAX_CHARS - used) / Math.max(1, cards.length))));
  let i = 0;
  const parts = lectures.map(({ title, cards: own }) => {
    const lines = own.map(({ card, name }) => {
      const said = saidBy(card);
      return `[${i++}] ${name}${said && ': '}${said.length > room ? `${said.slice(0, room)}…` : said}`;
    });
    return `Lecture: ${title}\n${lines.join('\n')}`;
  });
  return `Cards: ${cards.length} (indices 0–${cards.length - 1})\n\n${parts.join('\n\n')}\n\nQuestions: ${questions.length} (indices 0–${questions.length - 1})\n\n${asked.join('\n')}`;
}

/** Links a paper to the lectures of its course, or a lecture to the papers of it; returns what was linked. `sourceId`: of a
 * lecture, only the cards of that file. */
export async function linkPapers(
  { storage, gateway }: { storage: StorageAdapter; gateway: ModelGatewayAdapter },
  workspaceId: string,
  { tree, sourceId, isBusy = () => false, signal }: { tree: LibraryNode[]; sourceId?: string; isBusy?: (workspaceId: string) => boolean; signal?: AbortSignal },
): Promise<FarLink[]> {
  const around = courseAround(tree, workspaceId);
  if (!around) return [];
  const read = async (ids: string[]) => (await Promise.all(ids.map((id) => storage.getWorkspaceSnapshot(id)))).filter((s): s is WorkspaceSnapshot => s !== null);
  const isPaper = around.exams.includes(workspaceId);
  // a paper on its way is linked to every lecture at the end of its import, and is not linked twice
  const papers = await read(isPaper ? [workspaceId] : papersAbout(tree, workspaceId).filter((id) => !isBusy(id)));
  const questions = papers.flatMap(questionsOf);
  if (!questions.length) return [];
  const lectures = (await read(isPaper ? around.lectures : [workspaceId]))
    .map((s) => ({ document: s.workspace.id, title: s.workspace.title, cards: namedCards(s).filter(({ card }) => isPaper || !sourceId || card.box.payload.sourceId === sourceId) }))
    .filter((l) => l.cards.length);
  if (!lectures.length) return [];

  const { links } = await generateJson(gateway, { tier: 'strong', system: TESTED_SYSTEM_PROMPT, user: userPrompt(lectures, questions), schema: AnswerSchema, signal });
  if (signal?.aborted) return [];
  const cards = lectures.flatMap((l) => l.cards.map(({ card }) => ({ id: card.box.id, document: l.document })));
  const count = new Map<number, number>();
  const found: FarLink[] = [];
  for (const link of links) {
    const { data } = LinkSchema.safeParse(link);
    const [question, card] = data ? [questions[data.question], cards[data.card]] : [];
    if (!data || !question || !card || (count.get(data.question) ?? 0) >= MAX_PER_QUESTION) continue;
    if (found.some((l) => l.edge.sourceBoxId === question.card.box.id && l.edge.targetBoxId === card.id)) continue;
    count.set(data.question, (count.get(data.question) ?? 0) + 1);
    found.push({
      edge: createEdge({ workspaceId: courseWorkspaceId(around.folderId), sourceBoxId: question.card.box.id, targetBoxId: card.id, relationType: 'tested' }),
      from: question.document,
      to: card.document,
      state: 'link',
    });
  }
  return found.length ? storage.addFarLinks(found) : [];
}
