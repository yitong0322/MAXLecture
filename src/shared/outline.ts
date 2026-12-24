// The lecture as its framework orders it: chapters, the sections in them (to any depth), the cards of each, and with
// every card what the user added to it. All three views, the sidebar and the export are drawn from this; nothing of it
// is stored.
import { isOnPage } from './cardText';
import type { CanvasBox, ColorFamily, ExtraBox, FoldBox, HighlightBox, KnowledgeTreeNode, PageRange, Quote } from './types';

export type { PageRange };

export interface OutlineCard {
  box: FoldBox;
  /** The pages it speaks about; null where the original has none. */
  pages: PageRange | null;
  /** Notes, questions, interactive figures, links and cut-outs that stand with it. */
  extras: ExtraBox[];
  /** Words of it, or of the pages it speaks about, in the order they stand there. */
  highlights: HighlightBox[];
}

export interface OutlineNode {
  id: string;
  title: string;
  takeaway: string | null;
  /** 0 for a chapter. */
  depth: number;
  /** Which chapter it is in, counted from 0. */
  chapter: number;
  color: ColorFamily;
  pages: PageRange | null;
  /** Its own cards; they come before the sections in it. */
  cards: OutlineCard[];
  kids: OutlineNode[];
  /** In a tree whose branches can be folded: what is folded away under it, which it stands for meanwhile. */
  folded?: { sections: number; cards: OutlineCard[] };
}

export interface Outline {
  title: string;
  chapters: OutlineNode[];
  /** What has no place in the framework. */
  loose: { cards: OutlineCard[]; extras: ExtraBox[]; highlights: HighlightBox[] };
}

/** Whether it stands somewhere as a block of its own. */
export const isExtra = (box: CanvasBox): box is ExtraBox => box.type !== 'fold' && box.type !== 'highlight';

const CHAPTER_COLORS: readonly ColorFamily[] = ['blue', 'teal', 'purple', 'green', 'orange', 'pink'];

const span = (ranges: Array<PageRange | null>): PageRange | null => {
  const known = ranges.filter((r): r is PageRange => r !== null);
  return known.length ? [Math.min(...known.map((r) => r[0])), Math.max(...known.map((r) => r[1]))] : null;
};

function pagesOf(box: FoldBox): PageRange | null {
  const pages = box.payload.paragraphs.flatMap((p) => p.pageNumber ?? []);
  return pages.length ? [Math.min(...pages), Math.max(...pages)] : (box.payload.pages ?? null);
}

/** Where a card stands in the original, to put the cards of one section in order. */
const placeOf = (c: OutlineCard): number => c.pages?.[0] ?? c.box.payload.paragraphs[0]?.sourceParagraphIndex ?? Infinity;

/** Questions asked about a question come right after it. */
function threaded(extras: ExtraBox[]): ExtraBox[] {
  const parentOf = (e: ExtraBox) => (e.type === 'qa' && extras.some((o) => o.id === e.payload.parentQABoxId) ? e.payload.parentQABoxId : null);
  const out = new Set<ExtraBox>();
  const add = (e: ExtraBox) => {
    if (out.has(e)) return;
    out.add(e);
    extras.filter((o) => parentOf(o) === e.id).forEach(add);
  };
  extras.filter((e) => parentOf(e) === null).forEach(add);
  extras.forEach(add);
  return [...out];
}

/** What is only with a card comes first, then what was made for its pages, from the first one down. */
const downThePages = (a: ExtraBox, b: ExtraBox): number => (a.page?.page ?? 0) - (b.page?.page ?? 0) || (a.page?.y ?? 0) - (b.page?.y ?? 0);

/** Where words stand among others of the same file, or of the same card; what the card says, which is read first, before
 * its original. */
export function inWords(a: Quote, b: Quote): number {
  const place = (q: Quote) => [isOnPage(q) || !q.written ? 1 : 0, ...(isOnPage(q) ? [q.page, q.rects[0]?.y, q.rects[0]?.x] : [q.ranges[0]?.paragraphIndex, q.ranges[0]?.start])];
  const [at, other] = [place(a), place(b)];
  return at.map((v, i) => (v ?? 0) - (other[i] ?? 0)).find((d) => d !== 0) ?? 0;
}

export function outlineOf(snapshot: { boxes: CanvasBox[]; treeNodes: KnowledgeTreeNode[]; workspace: { title: string } }): Outline {
  const { boxes, treeNodes } = snapshot;
  const cards = new Map(boxes.flatMap((b) => (b.type === 'fold' ? [[b.id, { box: b, pages: pagesOf(b), extras: [], highlights: [] } as OutlineCard] as const] : [])));

  const byId = new Map(treeNodes.map((n) => [n.id, n]));
  const kidsOf = new Map<string | null, KnowledgeTreeNode[]>();
  for (const n of [...treeNodes].sort((a, b) => a.order - b.order)) {
    const parent = n.parentId !== null && byId.has(n.parentId) ? n.parentId : null;
    kidsOf.set(parent, [...(kidsOf.get(parent) ?? []), n]);
  }
  const ownCards = new Map<string, OutlineCard[]>();
  for (const c of cards.values()) {
    const node = c.box.treeNodeId;
    if (node && byId.has(node)) ownCards.set(node, [...(ownCards.get(node) ?? []), c]);
  }
  for (const list of ownCards.values()) list.sort((a, b) => placeOf(a) - placeOf(b));

  const placed = new Set<OutlineCard>();
  const build = (n: KnowledgeTreeNode, depth: number, chapter: number): OutlineNode => {
    const own = ownCards.get(n.id) ?? [];
    own.forEach((c) => placed.add(c));
    const kids = (kidsOf.get(n.id) ?? []).map((k) => build(k, depth + 1, chapter));
    return {
      id: n.id,
      title: n.title,
      takeaway: n.takeaway ?? null,
      depth,
      chapter,
      color: CHAPTER_COLORS[chapter % CHAPTER_COLORS.length],
      pages: span([...own.map((c) => c.pages), ...kids.map((k) => k.pages)]),
      cards: own,
      kids,
    };
  };

  const chapters = (kidsOf.get(null) ?? []).map((n, i) => build(n, 0, i));
  const outline: Outline = {
    title: snapshot.workspace.title,
    chapters,
    loose: { cards: [...cards.values()].filter((c) => !placed.has(c)), extras: [], highlights: [] },
  };
  const inOrder = cardsOf(outline);
  const about = (at: { sourceId: string; page: number } | null) => at && cardOnPage(inOrder, at.sourceId, at.page);
  const homeOf = (b: ExtraBox) => cards.get(b.homeId ?? '') ?? about(b.page) ?? outline.loose;
  for (const b of boxes) {
    if (isExtra(b)) homeOf(b).extras.push(b);
    if (b.type !== 'highlight') continue;
    const { quote } = b.payload;
    const said = isOnPage(quote) ? undefined : boxes.filter(isExtra).find((e) => e.id === quote.boxId);
    const home = isOnPage(quote) ? about(quote) : cards.get(quote.boxId) ?? (said && homeOf(said));
    (home ?? outline.loose).highlights.push(b);
  }
  for (const place of [...cards.values(), outline.loose]) {
    place.extras = threaded(place.extras.sort(downThePages));
    place.highlights.sort((a, b) => inWords(a.payload.quote, b.payload.quote));
  }
  return outline;
}

/** The card that speaks about a page: the one with the fewest others, or else the last one before it. */
export function cardOnPage(all: readonly OutlineCard[], sourceId: string, page: number): OutlineCard | null {
  const cards = all.filter((c) => c.pages && c.box.payload.sourceId === sourceId);
  const length = (c: OutlineCard) => c.pages![1] - c.pages![0];
  const on = cards.filter((c) => c.pages![0] <= page && page <= c.pages![1]).sort((a, b) => length(a) - length(b));
  const before = cards.filter((c) => c.pages![0] < page).sort((a, b) => b.pages![0] - a.pages![0]);
  return on[0] ?? before[0] ?? cards[0] ?? null;
}

/** Every section, from the top down. */
export function sectionsOf(outline: Outline): OutlineNode[] {
  const walk = (n: OutlineNode): OutlineNode[] => [n, ...n.kids.flatMap(walk)];
  return outline.chapters.flatMap(walk);
}

/** Every card, in the order of the lecture. */
export const cardsOf = (outline: Outline): OutlineCard[] => [...sectionsOf(outline).flatMap((n) => n.cards), ...outline.loose.cards];

/** What a card can have, for the filter. */
export const MARKS = ['highlight', 'underline', 'annotation', 'note', 'qa', 'interactive', 'link'] as const;
export type Mark = (typeof MARKS)[number];

/** What a block is among them. A note on words is an annotation, and has them highlighted. */
const kindsOf = (e: ExtraBox): Mark[] => (e.type === 'source' ? [] : e.type === 'note' && e.payload.quote ? ['highlight', 'annotation'] : [e.type]);

export const marksOf = (card: Pick<OutlineCard, 'extras' | 'highlights'>): Set<Mark> =>
  new Set([...card.highlights.map((h): Mark => h.payload.style ?? 'highlight'), ...card.extras.flatMap(kindsOf)]);

/** The same lecture with only some of its cards, and the sections those are in. What belongs to no card goes. */
export function keepCards(outline: Outline, keep: (card: OutlineCard) => boolean): Outline {
  const prune = (n: OutlineNode): OutlineNode[] => {
    const cards = n.cards.filter(keep);
    const kids = n.kids.flatMap(prune);
    return cards.length || kids.length ? [{ ...n, cards, kids, pages: span([...cards.map((c) => c.pages), ...kids.map((k) => k.pages)]) }] : [];
  };
  return { ...outline, chapters: outline.chapters.flatMap(prune), loose: { cards: outline.loose.cards.filter(keep), extras: [], highlights: [] } };
}

/** One section with all that is in it, and the names of those it is in itself; everything when it is not there. */
export function branchOf(outline: Outline, sectionId: string): Outline {
  const cut = (n: OutlineNode): OutlineNode[] =>
    n.id === sectionId ? [n] : n.kids.flatMap(cut).map((kid) => ({ ...n, takeaway: null, pages: kid.pages, cards: [], kids: [kid] }));
  const chapters = outline.chapters.flatMap(cut);
  return chapters.length ? { ...outline, chapters, loose: { cards: [], extras: [], highlights: [] } } : outline;
}

/** What the filter can hide: each kind of mark, and the cards that have none of them. */
export const FILTER_KINDS = [...MARKS, 'unmarked'] as const;
export type FilterKind = (typeof FILTER_KINDS)[number];

/** The kind a box of the user's is, as the filter sees it: a note on words is an annotation; a cut-out of a page none. */
export function markOf(box: CanvasBox): Mark | null {
  if (box.type === 'highlight') return box.payload.style ?? 'highlight';
  if (box.type === 'note') return box.payload.quote ? 'annotation' : 'note';
  return box.type === 'qa' || box.type === 'interactive' || box.type === 'link' ? box.type : null;
}

/** Whether a box is left; one that is no kind of mark goes with 「没有标记的」 only where it stands alone. */
const shows = (hidden: readonly FilterKind[], alone = false) => (box: CanvasBox) => {
  const kind = markOf(box);
  return kind === null ? !(alone && hidden.includes('unmarked')) : !hidden.includes(kind);
};

/** The boxes without those of a kind that is hidden, the very same list when nothing is; the marks on words are
 * painted from these. */
export function shownBoxes<B extends CanvasBox>(boxes: B[], hidden: readonly FilterKind[]): B[] {
  if (!hidden.some((k) => k !== 'unmarked')) return boxes;
  return boxes.filter(shows(hidden));
}

/** The lecture without what is `hidden`: a kind that is off goes from every card, and a card goes when nothing of the
 * user's is left on it, or when it had nothing and 「没有标记的」 is off. Everything when nothing is hidden. */
export function filterOutline(outline: Outline, hidden: readonly FilterKind[]): Outline {
  if (!hidden.length) return outline;
  const strip = (c: OutlineCard): OutlineCard => ({ ...c, extras: c.extras.filter(shows(hidden)), highlights: c.highlights.filter(shows(hidden)) });
  const keep = (c: OutlineCard) => {
    const left = strip(c);
    return marksOf(left).size > 0 || (marksOf(c).size === 0 && !hidden.includes('unmarked'));
  };
  const stripAll = (n: OutlineNode): OutlineNode => ({ ...n, cards: n.cards.map(strip), kids: n.kids.map(stripAll) });
  const kept = keepCards(outline, keep);
  const { extras, highlights } = outline.loose;
  return {
    ...kept,
    chapters: kept.chapters.map(stripAll),
    loose: { cards: kept.loose.cards.map(strip), extras: extras.filter(shows(hidden, true)), highlights: highlights.filter(shows(hidden, true)) },
  };
}
