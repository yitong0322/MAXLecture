// How the cards of a document belong together: the model reads what they say, all of them at once, and names the links.
import { z } from 'zod';
import type { ModelGatewayAdapter } from '../../shared/adapters';
import { createEdge } from '../../shared/factories';
import { addLinks } from '../../shared/framework';
import { outlineOf, sectionsOf, type OutlineCard } from '../../shared/outline';
import type { CanvasEdge, WorkspaceSnapshot } from '../../shared/types';
import { generateJson } from './generateJson';

/** A line that the user named has a meaning of its own; the model does not make any. */
const KINDS = ['derive', 'next', 'motivate', 'contrast', 'example'] as const;

export const LINKS_SYSTEM_PROMPT = [
  'You find how the study cards of one document belong together, so that a student sees the reasoning that runs',
  'through it.',
  'Input: the cards in the order of the document, "[index] chapter > section > title: what the card says".',
  'Output ONLY one JSON object, no prose: {"links": [{"from": index, "to": index, "kind": string}]}',
  'kind is read from "from" to "to" and is one of:',
  '- "derive": the second follows from the first (a result from its assumptions, one formula from another).',
  '- "next": the second is the step that comes after the first in one procedure or algorithm.',
  '- "motivate": the first leaves a question open or falls short, and the second answers that.',
  '- "contrast": two methods or ideas to be compared with each other.',
  '- "example": the second is an example or a use of the first.',
  'Only links that the cards state or clearly imply. That one card comes after another is no link by itself: most',
  'neighbours have none. Links across chapters are worth the most, since they are the easiest to miss.',
  'About one link for every two cards, fewer when there is less to say; at most 3 for one card, one for any two cards,',
  'none for a pair named as linked already; the surest first. Nothing to link: {"links": []}.',
].join('\n');

const MAX_CHARS = 60_000;
const MAX_SAID = 600;
const MAX_PER_CARD = 3;

const AnswerSchema = z.object({ links: z.array(z.unknown()) });
const LinkSchema = z.object({ from: z.number().int().nonnegative(), to: z.number().int().nonnegative(), kind: z.enum(KINDS) });

export interface Named { card: OutlineCard; name: string }

/** Every card in the order of the lecture, with the names of the sections it is in. */
export function namedCards(snapshot: WorkspaceSnapshot): Named[] {
  const outline = outlineOf(snapshot);
  const parents = new Map(sectionsOf(outline).flatMap((s) => s.kids.map((k) => [k.id, s] as const)));
  const inSections = sectionsOf(outline).flatMap((section) => {
    const path = [section.title];
    for (let s = parents.get(section.id); s; s = parents.get(s.id)) path.unshift(s.title);
    return section.cards.map((card) => ({ card, name: [...path, ...(card.box.payload.title === section.title ? [] : [card.box.payload.title])].join(' > ') }));
  });
  return [...inSections, ...outline.loose.cards.map((card) => ({ card, name: card.box.payload.title }))];
}

/** What a card says; one that was not written speaks with its original. */
export function saidBy({ box: { payload: { levels, paragraphs } } }: OutlineCard): string {
  const written = [levels.takeaway, ...levels.key].filter((x) => x.trim());
  return (written.length ? written : paragraphs.map((p) => p.text)).join(' | ').replace(/\s+/g, ' ').trim();
}

function userPrompt(title: string, cards: Named[], linked: Array<[number, number]>): string {
  const names = cards.reduce((n, c) => n + c.name.length + 10, 0);
  const room = Math.min(MAX_SAID, Math.max(40, Math.floor((MAX_CHARS - names) / cards.length)));
  const lines = cards.map(({ card, name }, i) => {
    const said = saidBy(card);
    return `[${i}] ${name}${said && ': '}${said.length > room ? `${said.slice(0, room)}…` : said}`;
  });
  const known = linked.length ? `\n\nLinked already: ${linked.map((pair) => pair.join('-')).join(', ')}` : '';
  return `Document: ${title}\nCards: ${cards.length} (indices 0–${cards.length - 1})\n\n${lines.join('\n')}${known}`;
}

/** New links between cards that have none, of one file or of all; the ones the document has stay as they are. */
export async function findLinks(gateway: ModelGatewayAdapter, snapshot: WorkspaceSnapshot, { sourceId, signal }: { sourceId?: string; signal?: AbortSignal } = {}): Promise<CanvasEdge[]> {
  const cards = namedCards(snapshot).filter(({ card }) => !sourceId || card.box.payload.sourceId === sourceId);
  if (cards.length < 2) return [];
  const at = new Map(cards.map(({ card }, i) => [card.box.id, i]));
  const linked = snapshot.edges.flatMap((e): Array<[number, number]> => {
    const [from, to] = [at.get(e.sourceBoxId), at.get(e.targetBoxId)];
    return from === undefined || to === undefined ? [] : [[from, to]];
  });
  const { links } = await generateJson(gateway, { tier: 'strong', system: LINKS_SYSTEM_PROMPT, user: userPrompt(snapshot.workspace.title, cards, linked), schema: AnswerSchema, signal });

  const count = new Map<string, number>();
  const linksOf = (id: string) => count.get(id) ?? 0;
  const add = (e: CanvasEdge) => [e.sourceBoxId, e.targetBoxId].forEach((id) => count.set(id, linksOf(id) + 1));
  snapshot.edges.forEach(add);
  let now = snapshot;
  for (const link of links) {
    const { data } = LinkSchema.safeParse(link);
    const [from, to] = data ? [cards[data.from], cards[data.to]].map((c) => c?.card.box.id) : [];
    if (!data || !from || !to || linksOf(from) >= MAX_PER_CARD || linksOf(to) >= MAX_PER_CARD) continue;
    const edge = createEdge({ workspaceId: snapshot.workspace.id, sourceBoxId: from, targetBoxId: to, relationType: data.kind });
    const then = addLinks(now, [edge]);
    if (then !== now) add(edge);
    now = then;
  }
  return now.edges.slice(snapshot.edges.length);
}
