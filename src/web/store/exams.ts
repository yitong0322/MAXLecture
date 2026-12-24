// 往年考题 on the canvas: how often a card was asked (考过), by which questions, and what a question tests. Read off the
// 「考过」 links: in a course they are among its links; a lecture or a paper opened alone has them from the service
// (store/away.ts).
import { isCourseWorkspaceId } from '../../shared/course';
import { numberOf, courseAround, questionLabel } from '../../shared/exams';
import { t } from '../../shared/i18n';
import type { ExamQuestion, FoldBox, WorkspaceSnapshot } from '../../shared/types';
import { askAi, scopeIn } from './askAi';
import { goAway, useAway, type Away } from './away';
import { useLibraryStore } from './libraryStore';
import { pickBoxes, pickSection } from './picked';
import { findBox, useWorkspaceStore } from './workspaceStore';

/** The other end of a 「考过」 link, to go there. */
interface End {
  boxId: string;
  /** The document it is in, when that is not open. */
  away?: string;
}
/** A question that asked something, with those of its parts that did. */
export interface Asked extends End { name: string; title: string }
/** A card that a question tests. */
export interface Tests extends End { title: string }

export interface ExamLinks {
  /** By card: the questions that test it, each part by itself. */
  asked: Map<string, Array<End & { question: ExamQuestion; document: string; title: string }>>;
  /** By question. */
  tests: Map<string, Tests[]>;
}

const put = <T>(map: Map<string, T[]>, key: string, value: T) => void map.set(key, [...(map.get(key) ?? []), value]);

function linksIn(s: WorkspaceSnapshot | null, away: Away): ExamLinks {
  const out: ExamLinks = { asked: new Map(), tests: new Map() };
  if (!s) return out;
  const tested = s.edges.filter((e) => e.relationType === 'tested');
  if (tested.length) {
    const cards = new Map(s.boxes.flatMap((b) => (b.type === 'fold' ? [[b.id, b] as const] : [])));
    for (const e of tested) {
      const [from, to] = [cards.get(e.sourceBoxId), cards.get(e.targetBoxId)];
      if (!from?.payload.question || !to) continue;
      put(out.asked, to.id, { boxId: from.id, question: from.payload.question, document: from.workspaceId, title: from.payload.title });
      put(out.tests, from.id, { boxId: to.id, title: to.payload.title });
    }
  }
  if (away.forId !== s.workspace.id) return out;
  for (const { edge, card, other } of away.links) {
    if (edge.relationType !== 'tested') continue;
    const there = { boxId: other.boxId, away: other.workspaceId };
    if (other.question) put(out.asked, card, { ...there, question: other.question, document: other.workspaceId, title: other.title });
    else put(out.tests, card, { ...there, title: `${other.number === null ? other.document : t('第 {n} 讲', { n: other.number })} · ${other.title}` });
  }
  return out;
}

let last: { key: [unknown, unknown, unknown]; links: ExamLinks; said: string } | null = null;
/** The very same object as long as nothing about them changed, so that writing on a card draws no name again. */
function linksNow(s: WorkspaceSnapshot | null, away: Away): ExamLinks {
  const key: [unknown, unknown, unknown] = [s?.edges, s?.boxes, away];
  if (last && key.every((k, i) => k === last!.key[i])) return last.links;
  const links = linksIn(s, away);
  const said = JSON.stringify([[...links.asked], [...links.tests]]);
  last = { key, said, links: last?.said === said ? last.links : links };
  return last.links;
}

export function useExamLinks(): ExamLinks {
  const away = useAway();
  return useWorkspaceStore((st) => linksNow(st.snapshot, away));
}

/** Q3 of 3(a), Q2 of 2.1; a question not numbered by a figure is itself. */
const whole = (number: string) => /^\d+/.exec(number)?.[0] ?? number;

/** What a question is called, after the number its name begins with. */
const withoutNumber = (title: string, { number }: ExamQuestion): string => (title.startsWith(numberOf(number)) ? title.slice(numberOf(number).length).trim() : title);

/** The questions as one counts them: one whose parts ask for the same thing, or for several things here, was asked once. */
export function askedOf(links: ExamLinks, cardIds: readonly string[]): Asked[] {
  const questions = new Map<string, { first: Asked; from: ExamQuestion; numbers: string[] }>();
  const inOrder = cardIds.flatMap((id) => links.asked.get(id) ?? []).sort((a, b) => a.question.number.localeCompare(b.question.number, undefined, { numeric: true }));
  for (const { boxId, away, question, document, title } of inOrder) {
    const key = JSON.stringify([document, question.year, question.exam, whole(question.number)]);
    const there = questions.get(key);
    if (!there) questions.set(key, { first: { boxId, ...(away ? { away } : {}), name: '', title: withoutNumber(title, question) }, from: question, numbers: [question.number] });
    else if (!there.numbers.includes(question.number)) there.numbers.push(question.number);
  }
  return [...questions.values()]
    .map(({ first, from, numbers }) => {
      const root = whole(from.number);
      const parts = numbers.map((n) => n.slice(root.length)).filter(Boolean);
      const number = parts.every((p) => /^\([^()]*\)$/.test(p)) ? root + parts.join('') : parts.map((p) => root + p).join(', ');
      return { ...first, name: questionLabel({ ...from, number }), year: from.year ?? '' };
    })
    .sort((a, b) => b.year.localeCompare(a.year, undefined, { numeric: true }) || a.name.localeCompare(b.name, 'zh', { numeric: true }))
    .map(({ year: _year, ...q }) => q);
}

/** What these questions test, each card once. */
export function useTests(questionIds: readonly string[]): Tests[] {
  const { tests } = useExamLinks();
  const all = questionIds.flatMap((id) => tests.get(id) ?? []);
  return all.filter((x, i) => all.findIndex((y) => y.boxId === x.boxId) === i);
}

/** Goes to a question or to a card, in another document too. */
export function goToEnd({ boxId, away }: End): void {
  if (away) return void goAway(away, boxId);
  const st = useWorkspaceStore.getState();
  const section = findBox(st, boxId, 'fold')?.treeNodeId;
  if (section) pickSection(section);
  else pickBoxes([boxId]);
  st.focusBox(boxId);
}

/** The lectures of the course a paper is of, in the order of the sidebar; and how they are counted where one is now. */
function lecturesAbout(documentId: string): { documentIds: string[]; lectures: string[] } | null {
  const { snapshot } = useWorkspaceStore.getState();
  const documentIds = courseAround(useLibraryStore.getState().nodes, documentId)?.lectures ?? [];
  if (!snapshot || !documentIds.length) return null;
  const counted = isCourseWorkspaceId(snapshot.workspace.id) ? scopeIn(snapshot, null)?.lectures : undefined;
  return { documentIds, lectures: counted && documentIds.every((id) => counted.includes(id)) ? counted : documentIds };
}

/** Whether there are lectures to explain a question of this document by. */
export const canExplain = (documentId: string): boolean => lecturesAbout(documentId) !== null;

const wordsOf = (b: FoldBox) => b.payload.paragraphs.map((p) => p.text).join('\n').trim();

/** 按课件讲解: the question put to 问 AI, to be answered from the lectures of the course alone. A part is asked with the
 * question it is a part of, a question with its parts. */
export function explain(question: FoldBox): void {
  const { snapshot } = useWorkspaceStore.getState();
  const about = lecturesAbout(question.workspaceId);
  const from = question.payload.question;
  if (!snapshot || !about || !from) return;
  const cards = new Map(snapshot.boxes.flatMap((b) => (b.type === 'fold' && b.payload.question && b.treeNodeId ? [[b.treeNodeId, b] as const] : [])));
  const nodes = new Map(snapshot.treeNodes.map((n) => [n.id, n]));
  const over: FoldBox[] = [];
  for (let at = nodes.get(question.treeNodeId ?? '')?.parentId ?? null; at !== null; at = nodes.get(at)?.parentId ?? null) over.unshift(...[cards.get(at)].filter((b) => b !== undefined));
  const under = (id: string | null): FoldBox[] =>
    snapshot.treeNodes.filter((n) => id !== null && n.parentId === id).sort((a, b) => a.order - b.order).flatMap((n) => [...[cards.get(n.id)].filter((b) => b !== undefined), ...under(n.id)]);
  const words = [...over, question, ...under(question.treeNodeId)].map(wordsOf).filter(Boolean).join('\n');
  askAi(t('按课件讲解 {question}：\n{words}', { question: questionLabel(from), words }), { scope: { ...about, sectionId: null } });
}
