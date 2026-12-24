// What a view of the lecture is made of, and where each piece stands. The three layouts are pure: the outline and the
// measured sizes go in, rectangles come out. They are worked out again whenever one of those changes and never stored.
import type { OutlineCard, OutlineNode } from '../../shared/outline';
import type { ExtraBox, Size, XY } from '../../shared/types';

export interface Rect { x: number; y: number; w: number; h: number }

export type Piece =
  /** One page of the original. */
  | { kind: 'page'; sourceId: string; page: number }
  /** The original words of a card, in a document without pages; `repeats`: the paragraphs that are headings above it. */
  | { kind: 'text'; card: OutlineCard; repeats?: number[] }
  /** The name of a chapter above its first page; `part`: of a lecture in its course, or what stands beside the lectures. */
  | { kind: 'heading'; node: OutlineNode; part?: boolean }
  /** A section drawn as a dashed box around what is in it; `folds`: it can be folded to its name. */
  | { kind: 'frame'; node: OutlineNode; folds?: boolean }
  /** A card, and the section whose own card it is; `large`: on the one page of a course, to be read from afar. */
  | { kind: 'card'; card: OutlineCard; node: OutlineNode | null; large?: boolean }
  /** What the user added to a card (or to none). */
  | { kind: 'extra'; box: ExtraBox; card: OutlineCard | null }
  /** A section in a sentence, its own or those of the cards in it, with what the user marked and wrote there. */
  | { kind: 'gist'; node: OutlineNode; cards: OutlineCard[] }
  /** A section by its name alone. */
  | { kind: 'label'; node: OutlineNode }
  /** The lecture itself, where the tree starts. */
  | { kind: 'root'; title: string };

/** `parent`: what it moves along with, the box it is in, the name it hangs on in the tree, or the card it was added to.
 * `lecture`: in 通读 of a course which lecture it is in, by which its pages are called. */
export type Item = Rect & { id: string; parent?: string; lecture?: number } & Piece;

/** What the document calls it: the id of its box or of its section, ROOT_ID for the lecture itself; null for a page. */
export function idOf(item: Item): string | null {
  switch (item.kind) {
    case 'page':
      return null;
    case 'root':
      return ROOT_ID;
    case 'extra':
      return item.box.id;
    case 'card':
    case 'text':
      return item.card.box.id;
    default:
      return item.node.id;
  }
}

/** These pieces with all that is in them or under them. */
export function withAllIn(items: readonly Item[], ids: ReadonlySet<string>): Set<string> {
  const all = new Set<string>();
  for (const i of items) if (ids.has(i.id) || (i.parent !== undefined && all.has(i.parent))) all.add(i.id);
  return all;
}

/** Beside the pages a card speaks about runs a bar, the first one at `x`; cards that share a page have theirs side by side. */
export interface Cite { cardId: string; lane: number; x: number; top: number; bottom: number }

export interface ViewLayout {
  /** In the order they are drawn: what contains comes before what is in it. */
  items: Item[];
  bounds: Rect;
  cites?: Cite[];
  /** All of it is meant to be seen at once: the course by the names of its chapters. */
  onePage?: boolean;
  /** The lines of the tree itself. */
  trunk?: string[];
}

export interface LayoutInput {
  /** The size of a piece as it is drawn now, or a guess until it has been drawn. Its width only matters in the tree. */
  sizeOf(id: string): Size;
  /** How wide the name of the line from one card to the next one is, which needs room between them; 0 where there is none. */
  linked(fromCardId: string, toCardId: string): number;
}

export const frameId = (node: OutlineNode) => `frame:${node.id}`;
export const labelId = (node: OutlineNode) => `label:${node.id}`;
export const gistId = (node: OutlineNode) => `gist:${node.id}`;
export const headingId = (node: OutlineNode) => `heading:${node.id}`;
export const textId = (card: OutlineCard) => `text:${card.box.id}`;
export const pageId = (sourceId: string, page: number) => `page:${sourceId}:${page}`;
export const ROOT_ID = 'root';

/** A card outside the framework, as if it were a section of its own. */
export const asSection = (card: OutlineCard): OutlineNode => ({
  id: card.box.id, title: card.box.payload.title, takeaway: null, depth: 0, chapter: -1, color: 'gray', pages: card.pages, cards: [card], kids: [],
});

/** How far a point is from a piece; 0 on it. */
export const awayFrom = (r: Rect, { x, y }: XY): number => Math.hypot(Math.max(r.x - x, 0, x - r.x - r.w), Math.max(r.y - y, 0, y - r.y - r.h));

export function boundsOf(rects: readonly Rect[]): Rect {
  if (!rects.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}
