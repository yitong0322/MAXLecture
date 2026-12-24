// What a later lecture of a course uses of an earlier one: the model reads the cards lecture by lecture and names links
// between two lectures. They are not made: they are kept as suggestions that the student takes or turns down.
import { z } from 'zod';
import type { ModelGatewayAdapter } from '../../shared/adapters';
import type { FarLink } from '../../shared/course';
import { createEdge } from '../../shared/factories';
import type { WorkspaceSnapshot } from '../../shared/types';
import { namedCards, saidBy, type Named } from './findLinks';
import { generateJson } from './generateJson';
import { inLanguage } from './language';

const KINDS = ['derive', 'next', 'motivate', 'contrast', 'example'] as const;

export const COURSE_LINKS_SYSTEM_PROMPT = [
  'You find where a lecture of a course uses what an earlier lecture taught, so that a student sees how the course',
  'builds up from one lecture to the next.',
  'Input: the lectures in order, each with its study cards: "[index] chapter > section > title: what the card says".',
  'Output ONLY one JSON object, no prose: {"links": [{"from": index, "to": index, "kind": string, "why": string}]}',
  '"from" is the card of the earlier lecture, "to" the card of the later one; kind is read from "from" to "to":',
  '- "derive": the later card follows from the earlier one, or is built on it.',
  '- "next": the later card is the next step of a procedure the earlier one began.',
  '- "motivate": the earlier card leaves a question open or falls short, and the later one answers that.',
  '- "contrast": two methods or ideas to be compared with each other.',
  '- "example": the later card is an example or a use of the earlier one.',
  'why: one short sentence that tells the student what the later card uses.',
  'Only links between two different lectures, and only those the cards state or clearly imply; the surest first.',
  'At most 2 for one card, one for any two cards, none for a pair named already. Nothing to link: {"links": []}.',
].join('\n');

const MAX_CHARS = 60_000;
const MAX_SAID = 400;
const MAX_PER_CARD = 2;

const AnswerSchema = z.object({ links: z.array(z.unknown()) });
const LinkSchema = z.object({ from: z.number().int().nonnegative(), to: z.number().int().nonnegative(), kind: z.enum(KINDS), why: z.string().optional() });

interface Lecture { snapshot: WorkspaceSnapshot; title: string }
type Card = Named & { lecture: number; document: string };

function userPrompt(course: string, lectures: Lecture[], cards: Card[], known: Array<[number, number]>): string {
  const names = cards.reduce((n, c) => n + c.name.length + 10, 0);
  const room = Math.min(MAX_SAID, Math.max(30, Math.floor((MAX_CHARS - names) / Math.max(1, cards.length))));
  const parts = lectures.map(({ title }, n) => {
    const lines = cards.flatMap((c, i) => {
      if (c.lecture !== n) return [];
      const said = saidBy(c.card);
      return [`[${i}] ${c.name}${said && ': '}${said.length > room ? `${said.slice(0, room)}…` : said}`];
    });
    return `Lecture ${n + 1}: ${title}\n${lines.join('\n')}`;
  });
  const named = known.length ? `\n\nNamed already: ${known.map((pair) => pair.join('-')).join(', ')}` : '';
  return `Course: ${course}\nCards: ${cards.length} (indices 0–${cards.length - 1})\n\n${parts.join('\n\n')}${named}`;
}

/** Suggestions for links between cards of two lectures, none for a pair in `known` (links and suggestions of any state).
 * `courseWorkspaceId`: what the links are made in. */
export async function suggestCourseLinks(
  gateway: ModelGatewayAdapter,
  { course, courseWorkspaceId, lectures, known, signal }: { course: string; courseWorkspaceId: string; lectures: Lecture[]; known: FarLink[]; signal?: AbortSignal },
): Promise<FarLink[]> {
  const cards: Card[] = lectures.flatMap(({ snapshot }, lecture) => namedCards(snapshot).map((c) => ({ ...c, lecture, document: snapshot.workspace.id })));
  if (lectures.length < 2 || new Set(cards.map((c) => c.lecture)).size < 2) return [];
  const at = new Map(cards.map(({ card }, i) => [card.box.id, i]));
  const pairs = new Set<string>();
  const pairOf = (a: string, b: string) => [a, b].sort().join(' ');
  const named = known.flatMap((l): Array<[number, number]> => {
    pairs.add(pairOf(l.edge.sourceBoxId, l.edge.targetBoxId));
    const [from, to] = [at.get(l.edge.sourceBoxId), at.get(l.edge.targetBoxId)];
    return from === undefined || to === undefined ? [] : [[from, to]];
  });
  const { links } = await generateJson(gateway, { tier: 'strong', system: inLanguage(COURSE_LINKS_SYSTEM_PROMPT), user: userPrompt(course, lectures, cards, named), schema: AnswerSchema, signal });

  const count = new Map<string, number>();
  const out: FarLink[] = [];
  for (const link of links) {
    const { data } = LinkSchema.safeParse(link);
    const [from, to] = data ? [cards[data.from], cards[data.to]] : [];
    if (!data || !from || !to || from.lecture === to.lecture) continue;
    const [a, b] = [from.card.box.id, to.card.box.id];
    if (pairs.has(pairOf(a, b)) || [a, b].some((id) => (count.get(id) ?? 0) >= MAX_PER_CARD)) continue;
    pairs.add(pairOf(a, b));
    [a, b].forEach((id) => count.set(id, (count.get(id) ?? 0) + 1));
    const why = data.why?.trim();
    out.push({
      edge: createEdge({ workspaceId: courseWorkspaceId, sourceBoxId: a, targetBoxId: b, relationType: data.kind }),
      from: from.document,
      to: to.document,
      state: 'open',
      ...(why ? { reason: why } : {}),
    });
  }
  return out;
}
