// Places of the lecture and where a view shows them: the same card is itself in one view, a row or a name in another.
// And the other way round: which place a window is on.
import { isOnPage } from '../../shared/cardText';
import { cardOnPage, cardsOf, sectionsOf, type Outline, type OutlineCard, type OutlineNode } from '../../shared/outline';
import type { LectureView, Quote } from '../../shared/types';
import type { Place } from '../store/workspaceStore';
import { boundsOf, frameId, gistId, headingId, idOf, labelId, pageId, type Item, type Rect, type ViewLayout } from './layout';
import type { WindowRect } from './stage';

const underOne = (n: OutlineNode): OutlineCard[] => [...n.cards, ...n.kids.flatMap(underOne)];

/** The piece that shows a place; null when the view has none (it is gone, or filtered out). */
export function placeIn(layout: ViewLayout, outline: Outline, place: Place): Item | null {
  const at = (id: string) => layout.items.find((i) => i.id === id);
  const ofCard = (id: string): Item | null =>
    at(id) ??
    layout.items.find((i) => i.kind === 'gist' && i.cards.some((c) => c.box.id === id)) ??
    layout.items.find((i) => (i.kind === 'label' || i.kind === 'heading') && i.node.cards.some((c) => c.box.id === id)) ??
    null;
  const ofPage = (sourceId: string, page: number): Item | null => {
    const card = cardOnPage(cardsOf(outline), sourceId, page);
    return at(pageId(sourceId, page)) ?? (card && ofCard(card.box.id));
  };
  const ofBox = (id: string): Item | null => {
    const all = cardsOf(outline);
    const marked = [...all.flatMap((c) => c.highlights), ...outline.loose.highlights].find((h) => h.id === id);
    if (marked) return ofWords(marked.payload.quote);
    const home = all.find((c) => c.extras.some((e) => e.id === id));
    return ofCard(id) ?? (home ? ofCard(home.box.id) : null);
  };
  const ofWords = (quote: Quote): Item | null => (isOnPage(quote) ? ofPage(quote.sourceId, quote.page) : (!quote.written && at(`text:${quote.boxId}`)) || ofBox(quote.boxId));
  if (place.kind === 'page') return ofPage(place.sourceId, place.page);
  if (place.kind === 'box') return ofBox(place.id);
  if (place.kind === 'words') return ofWords(place.quote);
  const node = sectionsOf(outline).find((n) => n.id === place.id);
  if (!node) return null;
  const first = underOne(node)[0];
  return [headingId, frameId, gistId, labelId].map((id) => at(id(node))).find(Boolean) ?? (first ? ofCard(first.box.id) : null);
}

/** Where words are on the canvas: on their page, when it is there and they were found on it. */
export function wordsOn(layout: ViewLayout, quote: Quote): Rect | null {
  const page = isOnPage(quote) && quote.rects.length && layout.items.find((i) => i.id === pageId(quote.sourceId, quote.page));
  if (!page) return null;
  const { x, y, w, h } = boundsOf(quote.rects);
  return { x: page.x + x * page.w, y: page.y + y * page.h, w: w * page.w, h: h * page.h };
}

/** The box around a section, or its name; with ROOT_ID the name of the lecture. */
export const sectionPiece = (layout: ViewLayout, id: string): Item | null =>
  layout.items.find((i) => (i.kind === 'frame' || i.kind === 'label' || i.kind === 'root') && idOf(i) === id) ?? null;

/** Where one starts to read a piece: a card at the top of the first page it is about, as long as `room` then still has
 * the beginning of the card in it; what begins a chapter, from the name of the
 * chapter, and the first chapter of a lecture in a course from that of the lecture. */
export function readingStart(layout: ViewLayout, item: Item, room: number): Rect {
  const sourceId = item.kind === 'card' && item.card.pages ? item.card.box.payload.sourceId : null;
  const page = item.kind === 'card' && sourceId && layout.items.find((i) => i.id === pageId(sourceId, item.card.pages![0]));
  const start = page && page.y < item.y && item.y + Math.min(item.h, CARD_START) - page.y <= room ? page : item;
  const nameOver = (y: number): number => {
    const name = layout.items.find((i) => i.kind === 'heading' && i.y < y && y - i.y - i.h <= UNDER_NAME);
    return name ? nameOver(name.y) : y;
  };
  const y = nameOver(start.y);
  return y < start.y ? { ...start, y, h: start.y + start.h - y } : start;
}
/** The title of a card and its first lines. */
const CARD_START = 120;
/** What stands closer than this under the name of a chapter begins it. */
const UNDER_NAME = 13;

/** The section a piece shows, or is in. */
export function sectionOf(item: Item): string | null {
  switch (item.kind) {
    case 'card':
      return item.node?.id ?? null;
    case 'extra':
    case 'text':
      return item.card?.box.treeNodeId ?? null;
    case 'page':
    case 'root':
      return null;
    default:
      return item.node.id;
  }
}

/** Whether some of a piece is in the window, under the buttons. */
export const isBeforeEyes = (r: Rect, win: WindowRect): boolean => r.y + r.h > win.line && r.y < win.y + win.h && r.x + r.w > win.x && r.x < win.x + win.w;

export interface Sight {
  page: { sourceId: string; page: number } | null;
  /** Null where no one section is what the window is on. */
  sectionId: string | null;
}

/** How far down the window the eye rests on a page, with what is said about it beside it. */
const EYE = 0.3;

/** What a window is on. Rows are read from the one at the top. */
export function sightOf(view: LectureView, layout: ViewLayout, win: WindowRect): Sight {
  const eye = { x: win.x + win.w / 3, y: win.y + win.h * EYE };
  if (view === 'tree') return { page: null, sectionId: null };
  if (view === 'nested') {
    const under = layout.items.filter((i) => i.x <= eye.x && eye.x <= i.x + i.w && i.y <= eye.y && eye.y <= i.y + i.h);
    return { page: null, sectionId: under.length ? sectionOf(under[under.length - 1]) : null };
  }
  let page: Sight['page'] = null;
  let most = 0;
  let reading: Item | null = null;
  let first: Item | null = null;
  for (const i of layout.items) {
    const seen = Math.min(i.y + i.h, win.y + win.h) - Math.max(i.y, win.y);
    if (i.kind === 'page' && seen > most + 1) {
      most = seen;
      page = { sourceId: i.sourceId, page: i.page };
    }
    const row = i.kind === 'gist' || i.kind === 'label';
    if (!row && i.kind !== 'card') continue;
    first ??= i;
    if (i.y <= (row ? win.line + 1 : eye.y) && (!reading || i.y >= reading.y)) reading = i;
  }
  reading ??= first;
  return { page, sectionId: reading && sectionOf(reading) };
}

/** The piece at the top of the window, `line` being where the content starts under the buttons: it keeps its place when
 * pieces above it grow. A page rather than the card beside it. */
export function topPiece(layout: ViewLayout, line: number): Item | null {
  const below = layout.items.filter((i) => i.kind !== 'frame' && i.y + i.h > line);
  const rank = (i: Item) => Math.max(i.y, line) + (i.kind === 'page' || i.kind === 'text' ? 0 : 0.5);
  return below.reduce<Item | null>((best, i) => (!best || rank(i) < rank(best) ? i : best), null);
}
