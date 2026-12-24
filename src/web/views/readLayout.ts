// 通读: the whole file from its first page to its last.
//   Full      the pages at the left, one under the other, and beside them the cards that speak about them and what the
//             user made for each page
//   Takeaway  one column: each chapter by name, then every section directly in it in a sentence
//   Topic     the same as a table of contents, to any depth
// The last two are the file folded, not another text about it: any section opens back to its pages where it stands,
// while the rest stays folded.
import { headingsAgain, isOnPage, markedIn } from '../../shared/cardText';
import { cardsOf, sectionsOf, type Outline, type OutlineCard, type OutlineNode } from '../../shared/outline';
import type { ExtraBox, SourceDocument, TextLevel } from '../../shared/types';
import type { Part } from './courseLook';
import { asSection, boundsOf, gistId, headingId, labelId, pageId, textId, type Cite, type Item, type LayoutInput, type ViewLayout } from './layout';

export const PAGE_WIDTH = 560;
/** Between the pages and the cards: the bars of the pages cited, and the lines from them. */
export const GUTTER = 52;
export const CARD_WIDTH = 296;
export const COLUMN_WIDTH = 640;
const PAGE_GAP = 14;
export const CARD_GAP = 20;
const LINKED_GAP = 52;
const EXTRA_INDENT = 24;
const EXTRA_GAP = 10;
const HEADING = 32;
const ABOVE_HEADING = 16;
const BELOW_HEADING = 12;
const ROW_GAP = 12;
/** Above the name of a lecture in its course. */
const ABOVE_PART = 56;
const LABEL_HEIGHT = 36;
/** A card starts at the latest this far above the end of the page it speaks about. */
const BESIDE = 120;
/** What is put this near to the top of a page, or of a card, stands at the top, before that card. */
const AT_TOP = 40;
/** How far down its page a block stands while nothing is in its way: not over the end of it when there is room on it. */
export function downThePage(asked: number, block: number, page: number): number {
  const down = Math.max(0, Math.min(asked, page - block));
  return down <= AT_TOP ? 0 : down;
}
/** Whether a card that begins at `top` comes after a block that was put at `asked`. */
export const isAfter = (top: number, asked: number): boolean => asked <= top + AT_TOP;
const LANES = 3;
const BARS_X = PAGE_WIDTH + 12;
/** Pages and cards are wider than the column; a section opened in it keeps the column's middle. */
const OPENED_X = (COLUMN_WIDTH - (PAGE_WIDTH + GUTTER + CARD_WIDTH)) / 2;

export interface ReadInput extends LayoutInput {
  level: TextLevel;
  sources: SourceDocument[];
  /** Height of a page as a fraction of its width. */
  ratioOf(sourceId: string, page: number): number;
  /** Leave out the pages no card speaks about (while the filter is on). */
  onlyCited: boolean;
  /** In a course: its lectures and what it has itself, which come one after the other. */
  parts?: readonly Part[];
  /** The sections that are opened back to their pages, where the rest is folded. */
  opened: ReadonlySet<string>;
}

export interface ReadingEntry {
  card: OutlineCard;
  node: OutlineNode;
  chapter: OutlineNode;
  /** The file it is read with, and the page of it. */
  file: string | null;
  from: number;
}

/** The cards of the framework in the order of the file they came from. One without pages, such as the user's own, stays
 * with the card before it in its chapter, or else with the one after. */
export function readingOrder(outline: Outline): ReadingEntry[] {
  const files = new Map<string | null, ReadingEntry[]>();
  for (const chapter of outline.chapters) {
    const inIt = (node: OutlineNode): Array<{ card: OutlineCard; node: OutlineNode }> => [...node.cards.map((card) => ({ card, node })), ...node.kids.flatMap(inIt)];
    const cards = inIt(chapter);
    const first = cards.find((c) => c.card.pages)?.card ?? cards.find((c) => c.card.box.payload.sourceId)?.card;
    let [file, from] = [first?.box.payload.sourceId ?? null, first?.pages?.[0] ?? null];
    for (const { card, node } of cards) {
      file = card.box.payload.sourceId ?? file;
      from = card.pages?.[0] ?? from;
      const list = files.get(file) ?? [];
      files.set(file, [...list, { card, node, chapter, file, from: from ?? list[list.length - 1]?.from ?? 1 }]);
    }
  }
  return [...files.values()].flatMap((list) => list.sort((a, b) => a.from - b.from));
}

/** Where the name of each chapter goes: where most of it begins. A card that was put to it from another part of the file
 * stands there without it. */
function beginnings(entries: ReadingEntry[]): Set<ReadingEntry> {
  const runs = new Map<OutlineNode, Array<{ start: ReadingEntry; cards: number }>>();
  entries.forEach((e, i) => {
    const own = runs.get(e.chapter) ?? [];
    if (i > 0 && entries[i - 1].chapter === e.chapter) own[own.length - 1].cards++;
    else runs.set(e.chapter, [...own, { start: e, cards: 1 }]);
  });
  return new Set([...runs.values()].map((own) => own.find((r) => r.cards * 2 > Math.max(...own.map((o) => o.cards)))!.start));
}

const underOne = (n: OutlineNode): OutlineCard[] => [...n.cards, ...n.kids.flatMap(underOne)];

interface Made { box: ExtraBox; card: OutlineCard | null }

/** What the user made for the pages of these files, from the top of each page down; page → blocks. */
function madeForPages(outline: Outline, sources: SourceDocument[]): Map<string, Made[]> {
  const made = new Map<string, Made[]>();
  const all: Made[] = [...cardsOf(outline).flatMap((card) => card.extras.map((box) => ({ box, card }))), ...outline.loose.extras.map((box) => ({ box, card: null }))];
  for (const each of all.sort((a, b) => (a.box.page?.y ?? 0) - (b.box.page?.y ?? 0))) {
    const { page } = each.box;
    if (!page || page.page > (sources.find((s) => s.id === page.sourceId)?.pageCount ?? 0)) continue;
    const id = pageId(page.sourceId, page.page);
    made.set(id, [...(made.get(id) ?? []), each]);
  }
  return made;
}

/** In the folded file a card shows only in a section that is open: card id → that section. */
export function openedCards(outline: Outline, level: TextLevel, opened: ReadonlySet<string>): Map<string, string> {
  const shown = new Map<string, string>();
  const show = (cards: OutlineCard[], id: string) => opened.has(id) && cards.forEach((c) => shown.set(c.box.id, id));
  const rowsOf = (n: OutlineNode): void => void (opened.has(n.id) ? show(underOne(n), n.id) : n.kids.forEach(rowsOf));
  for (const chapter of outline.chapters) {
    if (level === 'topic') rowsOf(chapter);
    else {
      show(chapter.cards, chapter.id);
      chapter.kids.forEach((kid) => show(underOne(kid), kid.id));
    }
  }
  return shown;
}

/** What is opened in the folded file to see a card: the line of its section, or the sentence that is about it. */
export function rowOf(outline: Outline, level: TextLevel, cardId: string): string | null {
  const has = (cards: OutlineCard[]) => cards.some((c) => c.box.id === cardId);
  const rows = level === 'takeaway' ? outline.chapters.flatMap((c) => [{ id: c.id, cards: c.cards }, ...c.kids.map((k) => ({ id: k.id, cards: underOne(k) }))]) : sectionsOf(outline);
  return rows.find((r) => has(r.cards))?.id ?? (has(outline.loose.cards) ? cardId : null);
}

export const readLayout = (outline: Outline, input: ReadInput): ViewLayout => (input.parts ? partAfterPart(input.parts, input) : readAlone(outline, input));

const readAlone = (outline: Outline, input: ReadInput): ViewLayout =>
  input.level === 'full' ? besidePages(outline, input) : input.level === 'takeaway' ? sentences(outline, input) : contents(outline, input);

/** Each lecture as it is when it is opened alone, under its name. */
function partAfterPart(parts: readonly Part[], input: ReadInput): ViewLayout {
  const items: Item[] = [];
  const cites: Cite[] = [];
  let y = 0;
  for (const { node, lecture, outline, sources } of parts) {
    if (y > 0) y += ABOVE_PART;
    const called = lecture === null ? {} : { lecture };
    if (node) {
      items.push({ id: headingId(node), kind: 'heading', node, part: true, ...called, x: 0, y, w: input.level === 'full' ? PAGE_WIDTH : COLUMN_WIDTH, h: HEADING });
      y += HEADING + BELOW_HEADING;
    }
    const alone = readAlone({ ...outline, title: node?.title ?? outline.title }, { ...input, sources });
    if (!alone.items.length) {
      if (node) y -= BELOW_HEADING;
      continue;
    }
    const begins = (i: Item) => (!node && i.kind === 'heading' && i.node.depth === 0 ? { part: true } : {});
    items.push(...alone.items.map((i) => ({ ...i, ...called, ...begins(i), y: i.y + y }) as Item));
    cites.push(...(alone.cites ?? []).map((c) => ({ ...c, top: c.top + y, bottom: c.bottom + y })));
    y += alone.bounds.y + alone.bounds.h;
  }
  return { items, bounds: boundsOf(items), cites };
}

/** The pages of a file with words on them that the user marked, or wrote or asked something about. */
function markedPages(outline: Outline, sourceId: string): Set<number> {
  const boxes = [...cardsOf(outline), outline.loose].flatMap((c) => [...c.highlights, ...c.extras]);
  return new Set(markedIn(boxes).flatMap(({ quote }) => (isOnPage(quote) && quote.sourceId === sourceId ? [quote.page] : [])));
}

function besidePages(outline: Outline, { sources, ratioOf, onlyCited, sizeOf, linked }: ReadInput, named = new Set<OutlineNode>(), above: string[] = []): ViewLayout {
  const items: Item[] = [];
  const cites: Cite[] = [];
  const cardX = PAGE_WIDTH + GUTTER;
  let y = 0;
  let cardBottom = -Infinity;
  let previous: string | null = null;
  const made = madeForPages(outline, sources);
  const byPage = new Set([...made.values()].flat().map((m) => m.box));

  const nextCardAt = (c: OutlineCard) => cardBottom + (previous && linked(previous, c.box.id) ? LINKED_GAP : CARD_GAP);
  const addCard = (c: OutlineCard, node: OutlineNode | null, at: number) => {
    const { h } = sizeOf(c.box.id);
    items.push({ id: c.box.id, kind: 'card', card: c, node, x: cardX, y: at, w: CARD_WIDTH, h });
    cardBottom = at + h;
    for (const box of c.extras.filter((e) => !byPage.has(e))) {
      const size = sizeOf(box.id);
      items.push({ id: box.id, parent: c.box.id, kind: 'extra', box, card: c, x: cardX + EXTRA_INDENT, y: cardBottom + EXTRA_GAP, w: CARD_WIDTH - EXTRA_INDENT, h: size.h });
      cardBottom += EXTRA_GAP + size.h;
    }
    previous = c.box.id;
  };
  const addMade = ({ box, card }: Made, at: number) => {
    const { h } = sizeOf(box.id);
    items.push({ id: box.id, kind: 'extra', box, card, x: cardX, y: at, w: CARD_WIDTH, h });
    cardBottom = at + h;
  };
  /** Names of chapters, one under the other; returns where what they stand above begins. */
  const addHeadings = (nodes: OutlineNode[], from: number) =>
    nodes.reduce((at, node) => {
      const top = at > 0 ? at + ABOVE_HEADING : at;
      items.push({ id: headingId(node), kind: 'heading', node, x: 0, y: top, w: PAGE_WIDTH, h: HEADING });
      return top + HEADING + BELOW_HEADING;
    }, from);

  const entries = readingOrder(outline);
  const homeless = new Set(entries);
  const begins = beginnings(entries);
  /** The chapters whose name goes above these cards. */
  const namesAt = (here: ReadingEntry[]) => {
    const fresh = here.filter((e) => begins.has(e) && !named.has(e.chapter)).map((e) => e.chapter);
    fresh.forEach((c) => named.add(c));
    return fresh;
  };

  /** A heading the file has where its name stands above is not read twice. */
  const repeatsIn = (e: ReadingEntry, file: SourceDocument) => {
    const repeats = begins.has(e) ? headingsAgain(e.card.box, [outline.title, ...above, e.chapter.title], file.title) : [];
    return repeats.length ? { repeats } : {};
  };

  for (const source of sources) {
    const mine = entries.filter((e) => e.file === source.id);
    mine.forEach((e) => homeless.delete(e));
    if (!source.pageCount) {
      for (const e of mine) {
        const { card, node } = e;
        y = addHeadings(namesAt([e]), Math.max(y, cardBottom > 0 ? cardBottom + CARD_GAP : 0));
        const words = card.box.payload.paragraphs.length ? sizeOf(textId(card)).h : 0;
        if (words) items.push({ id: textId(card), kind: 'text', card, ...repeatsIn(e, source), x: 0, y, w: PAGE_WIDTH, h: words });
        addCard(card, node, y);
        y += words + PAGE_GAP;
      }
      continue;
    }
    const cited = new Set(mine.flatMap((e) => (e.card.pages ? Array.from({ length: e.card.pages[1] - e.card.pages[0] + 1 }, (_, i) => e.card.pages![0] + i) : [])));
    const madeFor = (p: number) => made.get(pageId(source.id, p)) ?? [];
    const marked = onlyCited ? markedPages(outline, source.id) : null;
    const pages = Array.from({ length: source.pageCount }, (_, i) => i + 1).filter((p) => !marked || cited.has(p) || marked.has(p) || madeFor(p).length);
    const tops = new Map<number, number>();
    const bottoms = new Map<number, number>();
    const placedCards: ReadingEntry[] = [];
    pages.forEach((p, i) => {
      const last = i === pages.length - 1;
      const here = mine.filter((e) => !placedCards.includes(e) && (e.from <= p || last));
      const fresh = namesAt(here);
      const own = [...madeFor(p)];
      const height = PAGE_WIDTH * ratioOf(source.id, p);
      const namesHeight = fresh.reduce((h, _, k) => h + (y > 0 || k > 0 ? ABOVE_HEADING : 0) + HEADING + BELOW_HEADING, 0);
      // The page waits for the cards before it, so that what is first beside it still stands beside it.
      const first = here.length ? nextCardAt(here[0].card) : own.length ? cardBottom + CARD_GAP : -Infinity;
      const wait = first - (height - BESIDE) - (y + namesHeight);
      y = addHeadings(fresh, y + Math.max(0, wait));
      items.push({ id: pageId(source.id, p), kind: 'page', sourceId: source.id, page: p, x: 0, y, w: PAGE_WIDTH, h: height });
      tops.set(p, y);
      bottoms.set(p, y + height);
      const top = y;
      const asked = ({ box }: Made) => box.page!.y * height;
      const addOwn = () => {
        const block = own.shift()!;
        addMade(block, Math.max(top + downThePage(asked(block), sizeOf(block.box.id).h, height), cardBottom + CARD_GAP));
        y = Math.max(y, cardBottom + PAGE_GAP); // a page and what was made for it stay together
      };
      y += height + PAGE_GAP;
      for (const e of here) {
        while (own.length && isAfter(Math.max(top, nextCardAt(e.card)), top + asked(own[0]))) addOwn();
        addCard(e.card, e.node, Math.max(top, nextCardAt(e.card)));
        placedCards.push(e);
      }
      while (own.length) addOwn();
    });
    for (const { card } of placedCards) {
      const top = card.pages && tops.get(card.pages[0]);
      const bottom = card.pages && bottoms.get(card.pages[1]);
      if (top == null || bottom == null) continue;
      const taken = new Set(cites.filter((c) => c.top < bottom && top < c.bottom).map((c) => c.lane));
      const free = Array.from({ length: LANES }, (_, l) => l).find((l) => !taken.has(l));
      cites.push({ cardId: card.box.id, lane: free ?? LANES - 1, x: BARS_X, top, bottom });
    }
  }

  // What belongs to no file: the user's own cards, then blocks without a card.
  const end = () => Math.max(y > 0 ? y - PAGE_GAP + CARD_GAP : 0, cardBottom > 0 ? cardBottom + CARD_GAP : 0);
  for (const e of homeless) addCard(e.card, e.node, addHeadings(namesAt([e]), end()));
  for (const c of outline.loose.cards) addCard(c, null, end());
  for (const box of outline.loose.extras) if (!byPage.has(box)) addMade({ box, card: null }, end());
  return { items, bounds: boundsOf(items), cites };
}

/** The names of the sections a section is in, the outermost first. */
const namesAbove = (nodes: readonly OutlineNode[], id: string): string[] | null =>
  nodes.reduce<string[] | null>((found, n) => found ?? (n.id === id ? [] : ((inside) => inside && [n.title, ...inside])(namesAbove(n.kids, id))), null);

/** Adds the pages and cards of a section at `top`; returns where they end. */
function openAt(into: Required<Pick<ViewLayout, 'items' | 'cites'>>, section: OutlineNode, top: number, outline: Outline, input: ReadInput): number {
  const only: Outline = { ...outline, chapters: [section], loose: { cards: [], extras: [], highlights: [] } };
  const { items, bounds, cites = [] } = besidePages(only, { ...input, onlyCited: true }, new Set([section]), namesAbove(outline.chapters, section.id) ?? []);
  const taken = new Set(into.items.map((i) => i.id));
  // two sections that are open can share a page
  into.items.push(...items.map((i) => ({ ...i, id: taken.has(i.id) ? `${i.id}@${section.id}` : i.id, x: i.x + OPENED_X, y: i.y + top })));
  into.cites.push(...cites.map((c) => ({ ...c, x: c.x + OPENED_X, top: c.top + top, bottom: c.bottom + top })));
  return top + bounds.h;
}

function sentences(outline: Outline, input: ReadInput): ViewLayout {
  const { sizeOf, opened } = input;
  const items: Item[] = [];
  const cites: Cite[] = [];
  let y = 0;
  const row = (node: OutlineNode, cards: OutlineCard[], section = node) => {
    const id = gistId(node);
    const { h } = sizeOf(id);
    items.push({ id, kind: 'gist', node, cards, x: 0, y, w: COLUMN_WIDTH, h });
    y += h + ROW_GAP;
    if (opened.has(node.id)) y = openAt({ items, cites }, section, y, outline, input) + ROW_GAP;
  };
  for (const chapter of outline.chapters) {
    if (y > 0) y += ABOVE_HEADING;
    items.push({ id: headingId(chapter), kind: 'heading', node: chapter, x: 0, y, w: COLUMN_WIDTH, h: HEADING });
    y += HEADING + BELOW_HEADING;
    if (chapter.cards.length) row(chapter, chapter.cards, { ...chapter, kids: [] });
    for (const kid of chapter.kids) row(kid, underOne(kid));
  }
  if (outline.loose.cards.length && y > 0) y += ABOVE_HEADING;
  for (const c of outline.loose.cards) row(asSection(c), [c]);
  for (const box of outline.loose.extras) {
    const { h } = sizeOf(box.id);
    items.push({ id: box.id, kind: 'extra', box, card: null, x: 0, y, w: COLUMN_WIDTH, h });
    y += h + ROW_GAP;
  }
  return { items, bounds: boundsOf(items), cites };
}

function contents(outline: Outline, input: ReadInput): ViewLayout {
  const items: Item[] = [];
  const cites: Cite[] = [];
  let y = 0;
  const under = (node: OutlineNode) => {
    if (input.opened.has(node.id)) y = openAt({ items, cites }, node, y + BELOW_HEADING, outline, input) + ROW_GAP;
    else node.kids.forEach(line);
  };
  const line = (node: OutlineNode) => {
    const x = node.depth * EXTRA_INDENT;
    items.push({ id: labelId(node), kind: 'label', node, x, y, w: COLUMN_WIDTH - x, h: LABEL_HEIGHT });
    y += LABEL_HEIGHT;
    under(node);
  };
  for (const chapter of outline.chapters) {
    if (y > 0) y += ABOVE_HEADING;
    items.push({ id: headingId(chapter), kind: 'heading', node: chapter, x: 0, y, w: COLUMN_WIDTH, h: HEADING });
    y += HEADING;
    under(chapter);
  }
  if (outline.loose.cards.length && y > 0) y += ABOVE_HEADING;
  outline.loose.cards.map(asSection).forEach(line);
  return { items, bounds: boundsOf(items), cites };
}
