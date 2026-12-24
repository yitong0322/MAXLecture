// Where something that is carried along by the pointer goes when it is let go, and how that shows meanwhile. Carrying
// something elsewhere changes what it belongs to (a page, a card, a place in the framework); where it then stands is up
// to the view, as for everything else.
import { isOnPage, markedIn } from '../../shared/cardText';
import type { Where } from '../../shared/framework';
import { inWords } from '../../shared/outline';
import type { LectureView, PageSpot, Quote, XY } from '../../shared/types';
import { amongBoxes, amongNames } from './arrange';
import type { Shown } from './follow';
import { awayFrom, pageId, type Item, type Rect, type ViewLayout } from './layout';
import { wordsOn } from './places';
import { CARD_GAP, CARD_WIDTH, downThePage, GUTTER, isAfter, PAGE_WIDTH } from './readLayout';

/** A place beside a page. `others`: how far down the page the rest of what was made for it stands now, so that all of it
 * keeps its order. */
export interface BesidePage { spot: PageSpot; others: Record<string, number> }

export type Target = ({ to: 'page' } & BesidePage) | { to: 'card'; cardId: string } | { to: 'framework'; where: Where };

export interface Landing {
  target: Target;
  /** What it goes to is ringed, and where it comes in between a line is drawn. */
  into: Item | null;
  line: Rect | null;
}

/** A card the user made: it has no words of the original. */
const isOwn = (item: Item) => item.kind === 'card' && !item.card.box.payload.paragraphs.length;

/** Beside its pages what the lecture says stays where it is; elsewhere all of the framework can be moved. */
export function canCarry(view: LectureView, item: Item): boolean {
  switch (item.kind) {
    case 'extra':
      return true;
    case 'card':
      return view !== 'read' || isOwn(item);
    case 'frame':
      return true;
    case 'label':
      return view !== 'read';
    default:
      return false;
  }
}

type Block = Pick<Item, 'id' | 'parent' | 'h'>;
/** Something that is not on the canvas yet. */
const NEW: Block = { id: '', h: 0 };

/** Null where letting go changes nothing. `item` is null for what comes from outside, such as a page of the drawer. */
export function landingAt({ view, layout }: Shown, item: Item | null, at: XY): Landing | null {
  if (item && item.kind !== 'extra') return view === 'tree' ? amongNames(layout, item, at) : view === 'nested' ? amongBoxes(layout, item, at) : item.kind === 'card' ? cardToPage(layout, item, at) : null;
  const block: Block = item ?? NEW;
  const on = cardNear(layout, block, at, 0);
  const beside = on ? null : blockToPage(layout, block, at);
  if (beside) return beside;
  const card = on ?? cardNear(layout, block, at, REACH);
  return !card || card.id === block.parent ? null : { target: { to: 'card', cardId: card.id }, into: card, line: null };
}

/** Where there are no pages, what is let go this close to a card goes to it. */
const REACH = 80;

/** The card at a point, or the nearest one at most so far from it; what was added to a card counts as the card. */
function cardNear(layout: ViewLayout, carried: Block, at: XY, reach: number): Item | null {
  const near = layout.items
    .filter((i) => i.id !== carried.id && (i.kind === 'card' || (i.kind === 'extra' && i.parent !== undefined)))
    .map((i) => ({ i, far: awayFrom(i, at) }))
    .filter(({ far }) => far <= reach)
    .sort((a, b) => a.far - b.far)[0]?.i;
  return (near?.kind === 'extra' ? layout.items.find((i) => i.id === near.parent) : near) ?? null;
}

type Page = Extract<Item, { kind: 'page' }>;
/** The space between two pages still belongs to the one below it. */
const ABOVE_PAGE = 14;

/** What of the file is at a height: up to where the next page begins, since what stands beside one can reach past its end. */
function rowAt(layout: ViewLayout, y: number): Item | null {
  const rows = layout.items.filter((i) => i.kind === 'page' || i.kind === 'text' || i.kind === 'gist' || i.kind === 'label').sort((a, b) => a.y - b.y);
  return rows.filter((i) => i.y - ABOVE_PAGE <= y).pop() ?? rows[0] ?? null;
}
function pageAt(layout: ViewLayout, y: number): Page | null {
  const at = rowAt(layout, y);
  return at?.kind === 'page' ? at : null;
}
/** The card whose original words are at a height, in a file without pages. */
export function cardTextAt(layout: ViewLayout, y: number): string | null {
  const at = rowAt(layout, y);
  return at?.kind === 'text' ? at.card.box.id : null;
}

interface Pile { item: Item; top: number; end: number }

/** What stands beside a page, from the top down: a card with all that was added to it, or a block of its own. */
function besideOf(layout: ViewLayout, page: Page, without?: string): Pile[] {
  const next = Math.min(...layout.items.filter((i) => i.kind === 'page' && i.y > page.y).map((i) => i.y));
  return layout.items
    .filter((i) => (i.kind === 'card' || i.kind === 'extra') && i.parent === undefined && i.id !== without && i.y >= page.y && i.y < next && i.x > page.x + page.w)
    .map((item) => ({ item, top: item.y, end: Math.max(...layout.items.filter((i) => i.id === item.id || i.parent === item.id).map((i) => i.y + i.h)) }))
    .sort((a, b) => a.top - b.top);
}

const placeBeside = (page: Page, piles: Pile[], down: number): BesidePage => ({
  spot: { sourceId: page.sourceId, page: page.page, y: down / page.h },
  others: Object.fromEntries(piles.flatMap(({ item }) => (item.kind === 'extra' && item.box.page ? [[item.id, (item.y - page.y) / page.h]] : []))),
});

/** The place beside the page at a height of the canvas; null where the view shows no page there. */
export function pageSpotAt(layout: ViewLayout, y: number, carried?: string): BesidePage | null {
  const page = pageAt(layout, y);
  if (!page) return null;
  const piles = besideOf(layout, page, carried);
  const lowest = Math.max(page.h, ...piles.map((p) => p.end - page.y));
  return placeBeside(page, piles, Math.max(-ABOVE_PAGE, Math.min(y - page.y, lowest)));
}

/** Parts of the height of a page that are too little to be seen. */
const HAIR = 0.001;

/** The place beside the page for what one writes about words on it: as high as they stand, and among what was written
 * about others in the order of the words. */
export function spotForWords(layout: ViewLayout, quote: Quote): BesidePage | null {
  const words = wordsOn(layout, quote);
  const beside = words && pageSpotAt(layout, words.y);
  if (!beside) return null;
  const { spot, others } = beside;
  const there = markedIn(layout.items.flatMap((i) => (i.kind === 'extra' && others[i.id] !== undefined ? [i.box] : [])));
  const about = there.filter((m) => isOnPage(m.quote) && m.quote.sourceId === spot.sourceId && m.quote.page === spot.page);
  const heights = (come: 'before' | 'after') => about.filter((m) => inWords(m.quote, quote) > 0 === (come === 'after')).map((m) => others[m.id]);
  const y = Math.max(Math.min(spot.y, ...heights('after').map((h) => h - HAIR)), ...heights('before'));
  return { spot: { ...spot, y }, others };
}

/** The place under all that stands beside a page already; null where the view does not show the page. */
export function underAll(layout: ViewLayout, sourceId: string, page: number): BesidePage | null {
  const at = layout.items.find((i): i is Page => i.kind === 'page' && pageId(i.sourceId, i.page) === pageId(sourceId, page));
  if (!at) return null;
  const piles = besideOf(layout, at);
  return placeBeside(at, piles, Math.max(0, ...piles.map((p) => p.end - at.y)));
}

function blockToPage(layout: ViewLayout, item: Block, at: XY): Landing | null {
  const page = pageAt(layout, at.y);
  const beside = pageSpotAt(layout, at.y, item.id);
  if (!page || !beside) return null;
  const asked = beside.spot.y * page.h;
  const piles = besideOf(layout, page, item.id);
  const next = piles.find(({ item: { kind }, top }) => (kind === 'card' ? isAfter(top, page.y + asked) : page.y + asked < top));
  const last = piles[(next ? piles.indexOf(next) : piles.length) - 1];
  const free = page.y + downThePage(asked, item.h, page.h);
  const y = Math.min(Math.max(free, last ? last.end + CARD_GAP / 2 : page.y), next ? next.top - CARD_GAP / 2 : Infinity);
  return { target: { to: 'page', ...beside }, into: page, line: { x: page.x + PAGE_WIDTH + GUTTER, y, w: CARD_WIDTH, h: 0 } };
}

function cardToPage(layout: ViewLayout, item: Extract<Item, { kind: 'card' }>, at: XY): Landing | null {
  const page = pageAt(layout, at.y);
  const { sourceId } = item.card.box.payload;
  if (!page || (page.sourceId === sourceId && page.page === item.card.pages?.[0])) return null;
  return { target: { to: 'page', spot: { sourceId: page.sourceId, page: page.page, y: 0 }, others: {} }, into: page, line: null };
}
