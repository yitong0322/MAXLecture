// 嵌套框: every section that has others in it is a box around them, a section without is a card; any depth.
// A card is as wide as cards are, or as the user made it by its corner. They run in reading order; where rows are broken, and how the boxes in one row share its
// width, is what makes the whole lowest and leaves little paper empty (dynamic programming over the children of a box).
// Drawn again after a change, everything else stays beside or under what it was: the rows are kept, and how wide the
// boxes are, until arranging all of it anew would save much room. A line between two cards moves neither of them.
import type { Outline, OutlineCard, OutlineNode } from '../../shared/outline';
import type { Arrangement } from '../../shared/types';
import { boundsOf, frameId, labelId, type Item, type LayoutInput, type Piece, type ViewLayout } from './layout';

export const NESTED_WIDTH = 1220;
export const LEAF_WIDTH = 256;
/** How narrow and how wide the user can make a card. */
export const CARD_MIN = Math.round(LEAF_WIDTH * 0.6);
export const CARD_MAX = LEAF_WIDTH * 3;
/** How wide a card is drawn, from what is kept with it, or from where its corner is while it is dragged. */
export function cardWidth(width: number | undefined): number {
  return width === undefined ? LEAF_WIDTH : Math.min(CARD_MAX, Math.max(CARD_MIN, Math.round(width)));
}
/** Padding of a box, and the row at its top with its name. */
export const FRAME_PAD = 16;
export const FRAME_HEAD = 38;
const GAP_X = 20;
const GAP_Y = 34;
const EXTRA_INDENT = 16;
const EXTRA_GAP = 10;

/** It is arranged anew when that makes it lower than this much of its height, and that by a whole window. */
const MUCH_LOWER = 0.7;
const WINDOW = 800;
/** Nothing that stood in a row with others leaves it just to make the whole lower. */
const CHANGE = 1e5;

/** A card with what the user added under it, or the name of an empty section. */
interface Leaf { kind: 'leaf'; key: string; pieces: Array<{ id: string; piece: Piece; indent: number; h: number }>; w: number; h: number; n: 1; card: string | null }
/** `resized`: a card in it is not as wide as it was; then it is not held to its width from before. */
interface Box { kind: 'box'; key: string; node: OutlineNode; kids: Kids; n: number; least: number; was: number | null; resized: boolean; memo: Map<number, Fit | null> }
type Block = Leaf | Box;
/** With the row each of them stood in before: its top; undefined for what was not there, or not at that place. */
interface Kids { blocks: Block[]; stood: Array<number | undefined> }

/**
 * `empty`: the paper inside boxes that only is there because one beside them is longer.
 * `changes`: how often two that stood in one row no longer do, or the other way round; inside a box it counts for half.
 */
interface Size { w: number; h: number; empty: number; changes: number }
interface Fit extends Size { rows: Row[] }
interface Row extends Size { blocks: Block[]; gaps: number[]; fits: Array<Fit | null> }

/** Empty paper is as bad as if it came on top of the height. */
const costOf = (s: Size, limit: number): number => s.h + s.empty / limit + s.changes * CHANGE;
const better = <T extends Size>(a: T, b: T | null, limit: number): T => (b && costOf(a, limit) > costOf(b, limit) - 0.5 ? b : a);
const sum = (list: readonly number[]): number => list.reduce((a, b) => a + b, 0);

/** Every way to deal `cards` out to so many boxes. */
const dealt = (cards: number, boxes: number): number[][] =>
  boxes < 2 ? [boxes ? [cards] : []] : Array.from({ length: cards + 1 }, (_, n) => dealt(cards - n, boxes - 1).map((rest) => [n, ...rest])).flat();

/** More ways than this are not tried (one page of a course has room for many): each box then gets its share. */
const MANY_WAYS = 24;
const waysToDeal = (cards: number, boxes: number): number => Array.from({ length: boxes - 1 }, (_, i) => (cards + i + 1) / (i + 1)).reduce((a, b) => a * b, 1);
/** One after the other to the box that has the most in it for how wide it is. */
function shared(cards: number, boxes: Box[]): number[] {
  const step = LEAF_WIDTH + GAP_X;
  const more = boxes.map(() => 0);
  for (let c = 0; c < cards; c++) {
    const fill = boxes.map((b, i) => b.n / Math.round((b.least + more[i] * step) / step));
    more[fill.indexOf(Math.max(...fill))] += 1;
  }
  return more;
}

/** The widths that boxes side by side may have: as much wider than they need as one, two, three… cards; those that were drawn before keep theirs. */
function widthsFor(boxes: Box[], room: number): number[][] {
  const known = boxes.filter((b) => b.was !== null);
  let rest = sum(boxes.map(least));
  if (known.length) {
    const perCard = sum(known.map((b) => b.was!)) / sum(known.map((b) => b.n));
    const shares = boxes.map((b) => b.was ?? b.n * perCard);
    let left = room;
    return [boxes.map((b, i) => {
      rest -= b.least;
      const w = Math.min(Math.max(b.least, (left * shares[i]) / sum(shares.slice(i))), left - rest);
      left -= w;
      return w;
    })];
  }
  const step = LEAF_WIDTH + GAP_X;
  const cards = Math.floor((room - rest + 0.5) / step);
  const over = room - rest - cards * step; // a box in a box needs a little more than its cards: all of it may go to one of them
  // what is left over then is shared when they are placed; few different widths, so that each is worked out once
  if (boxes.length > 1 && waysToDeal(cards, boxes.length) > MANY_WAYS) return [shared(cards, boxes).map((more, i) => boxes[i].least + more * step)];
  return dealt(cards, boxes.length).flatMap((more) => {
    const widths = boxes.map((b, i) => b.least + more[i] * step);
    return [widths.map((w) => w + over / boxes.length), ...boxes.map((_, one) => widths.map((w, i) => (i === one ? w + over : w)))];
  });
}

/** What goes on being the same when a card becomes a box, or a box is emptied: the section; or a card among others in it. */
const keyOfCard = (card: OutlineCard, node: OutlineNode | null): string => (node && node.cards.length === 1 && !node.kids.length ? node.id : card.box.id);
const keyOf = (i: Item): string | null =>
  i.kind === 'frame' || i.kind === 'label' ? i.node.id : i.kind === 'card' ? keyOfCard(i.card, i.node) : i.kind === 'extra' && !i.card ? i.box.id : null;

interface Stood { parent: string | null; x: number; y: number; w: number | null }
const stoodIn = (before: Arrangement | undefined): Map<string, Stood> =>
  new Map(Object.entries(before?.at ?? {}).map(([key, [parent, x, y, w]]) => [key, { parent, x, y, w }]));

const tenth = (n: number) => Math.round(n * 10) / 10;
/** How a drawing of the boxes stands, as it is kept (in the document as well). */
export function arrangementOf({ items }: ViewLayout, order: string): Arrangement {
  const keys = new Map(items.map((i) => [i.id, keyOf(i)]));
  const at: Arrangement['at'] = {};
  for (const i of items) {
    const key = keyOf(i);
    // a card only when it is not as wide as cards are
    if (key) at[key] = [(i.parent && keys.get(i.parent)) ?? null, tenth(i.x), tenth(i.y), i.kind === 'frame' || (i.kind === 'card' && i.w !== LEAF_WIDTH) ? tenth(i.w) : null];
  }
  return { order, at };
}

/** Which sections and cards there are, in which order, and how wide the cards were made. */
export const orderOf = ({ chapters, loose }: Outline): string => {
  // how wide a card was made counts as well: made as wide as it was again, it is arranged as it was (useDrawn)
  const card = (c: OutlineCard): string => (c.box.payload.width === undefined ? c.box.id : `${c.box.id}~${c.box.payload.width}`);
  const within = (n: OutlineNode): string => `${n.id}[${n.cards.map(card).join()}](${n.kids.map(within).join()})`;
  return `${chapters.map(within).join()}/${loose.cards.map(card).join()}`;
};
/** The same, short. */
export function orderKey(outline: Outline): string {
  let hash = 0x811c9dc5;
  for (const letter of orderOf(outline)) hash = Math.imul(hash ^ letter.charCodeAt(0), 0x01000193);
  return (hash >>> 0).toString(36);
}

/** The longest run of them that is in the order it was; what is not in it was moved. */
function inOrder(list: ReadonlyArray<Stood | undefined>): Set<number> {
  const runs: Array<{ length: number; from: number }> = [];
  let last = -1;
  list.forEach((b, j) => {
    runs[j] = { length: b ? 1 : 0, from: -1 };
    if (!b) return;
    for (let i = 0; i < j; i++) {
      const a = list[i];
      if (a && (a.y < b.y || (a.y === b.y && a.x < b.x)) && runs[i].length >= runs[j].length) runs[j] = { length: runs[i].length + 1, from: i };
    }
    if (last < 0 || runs[j].length > runs[last].length) last = j;
  });
  const run = new Set<number>();
  for (let j = last; j >= 0; j = runs[j].from) run.add(j);
  return run;
}

const least = (b: Block): number => (b.kind === 'leaf' ? b.w : b.least);

export interface NestedInput extends LayoutInput {
  /** How it stood the last time. */
  before?: Arrangement;
  /** All of it is to be seen at once (a course by the names of its chapters): as wide as that takes, not as a lecture. */
  onePage?: boolean;
  /** The card whose corner is being dragged, and how wide it is to be drawn till it is let go. */
  resizing?: { id: string; w: number };
}

/** One page is about so much wider than it is high, as a window is. */
const SHAPE = 1.25;
/** Wider than so many cards its names could not be read in a window: with many chapters open it goes on downwards. */
const MOST_COLUMNS = 10;
/** It is made anew when all of it is then so much larger to see. */
const MUCH_LARGER = 1.25;
const scaleOf = ({ bounds: { w, h } }: ViewLayout): number => Math.min(SHAPE / Math.max(w, 1), 1 / Math.max(h, 1));

function onOnePage(outline: Outline, input: NestedInput): ViewLayout {
  // from a width that is sure to be too narrow, wider as long as more of it is to be seen
  const step = LEAF_WIDTH + GAP_X;
  const first = arranged(outline, input, undefined, NESTED_WIDTH);
  let columns = Math.min(MOST_COLUMNS, Math.max(2, Math.floor(Math.sqrt(first.bounds.w * first.bounds.h * SHAPE) / step) - 2));
  const wide = () => arranged(outline, input, undefined, columns * step + 4 * FRAME_PAD);
  let anew = wide();
  for (let worse = 0; worse < 2 && columns < MOST_COLUMNS;) {
    columns += 1;
    const next = wide();
    if (scaleOf(next) > scaleOf(anew) * 1.001) [anew, worse] = [next, 0];
    else worse += 1;
  }
  const was = Object.values(input.before?.at ?? {}).flatMap(([parent, x, , w]) => (parent === null ? [x + (w ?? LEAF_WIDTH)] : []));
  const kept = was.length ? arranged(outline, input, input.before, Math.max(...was)) : null;
  return { ...(kept && scaleOf(anew) < scaleOf(kept) * MUCH_LARGER ? kept : anew), onePage: true };
}

export function nestedLayout(outline: Outline, input: NestedInput): ViewLayout {
  if (input.onePage) return onOnePage(outline, input);
  const anew = arranged(outline, input, undefined);
  const kept = input.before && arranged(outline, input, input.before);
  return kept && anew.bounds.h > Math.min(kept.bounds.h * MUCH_LOWER, kept.bounds.h - WINDOW) ? kept : anew;
}

function arranged(outline: Outline, { sizeOf, onePage, resizing }: NestedInput, before: Arrangement | undefined, width = NESTED_WIDTH): ViewLayout {
  const stood = stoodIn(before);
  /** A card that is not as wide as it was. */
  const changed = (b: Block): boolean => b.kind === 'leaf' && b.card !== null && stood.has(b.key) && (stood.get(b.key)!.w ?? LEAF_WIDTH) !== b.w;
  const kidsOf = (blocks: Block[], parent: string | null): Kids => {
    // where a card beside them was made wider or narrower, they are dealt into rows anew
    if (blocks.some(changed)) return { blocks, stood: blocks.map(() => undefined) };
    const known = blocks.map((b) => {
      const s = stood.get(b.key);
      return s?.parent === parent ? s : undefined;
    });
    const same = inOrder(known);
    return { blocks, stood: known.map((s, i) => (same.has(i) ? s!.y : undefined)) };
  };
  const leafOf = (card: OutlineCard, node: OutlineNode | null): Leaf => {
    const w = cardWidth(resizing?.id === card.box.id ? resizing.w : card.box.payload.width);
    const pieces: Leaf['pieces'] = [
      { id: card.box.id, piece: { kind: 'card', card, node, ...(onePage ? { large: true } : {}) }, indent: 0, h: sizeOf(card.box.id).h },
      ...card.extras.map((box) => ({ id: box.id, piece: { kind: 'extra', box, card } as Piece, indent: EXTRA_INDENT, h: sizeOf(box.id).h })),
    ];
    return { kind: 'leaf', key: keyOfCard(card, node), pieces, w, h: pieces.reduce((h, p) => h + EXTRA_GAP + p.h, -EXTRA_GAP), n: 1, card: card.box.id };
  };
  const single = (key: string, id: string, piece: Piece): Leaf => ({ kind: 'leaf', key, pieces: [{ id, piece, indent: 0, h: sizeOf(id).h }], w: LEAF_WIDTH, h: sizeOf(id).h, n: 1, card: null });
  const blocksOf = (node: OutlineNode): Block[] => {
    if (node.folded) return [single(node.id, labelId(node), { kind: 'label', node })];
    const own = node.cards.map((c) => leafOf(c, node));
    if (!node.kids.length) return own.length ? own : [single(node.id, labelId(node), { kind: 'label', node })];
    const kids = [...own, ...node.kids.flatMap(blocksOf)];
    const resized = kids.some((k) => (k.kind === 'box' ? k.resized : changed(k)));
    return [{ kind: 'box', key: node.id, node, kids: kidsOf(kids, node.id), n: kids.reduce((n, k) => n + k.n, 0), least: Math.max(...kids.map(least)) + 2 * FRAME_PAD, was: resized ? null : (stood.get(node.id)?.w ?? null), resized, memo: new Map() }];
  };

  /** A box that may be `limit` wide; null where it does not fit. */
  const fit = (box: Box, limit: number): Fit | null => {
    const whole = Math.ceil(limit - 0.01);
    const known = box.memo.get(whole);
    if (known !== undefined) return known;
    const inner = flow(box.kids, whole - 2 * FRAME_PAD);
    const fitted = inner && { ...inner, w: inner.w + 2 * FRAME_PAD, h: FRAME_HEAD + inner.h + FRAME_PAD };
    box.memo.set(whole, fitted);
    return fitted;
  };

  /** Blocks side by side: a card is as wide as it is (its own width), the boxes share what is left. */
  const rowOf = (blocks: Block[], limit: number): Row | null => {
    const gaps = blocks.map((_, i) => (i ? GAP_X : 0));
    const boxes = blocks.filter((b) => b.kind === 'box');
    const room = limit - sum(gaps) - sum(blocks.map((b) => (b.kind === 'leaf' ? b.w : 0)));
    if (room < 0 || sum(boxes.map(least)) > room + 0.5) return null;
    let best: Row | null = null;
    for (const widths of widthsFor(boxes, room)) {
      const fitted = boxes.map((b, i) => fit(b, widths[i]));
      if (!fitted.every((f) => f !== null)) continue;
      const h = Math.max(...blocks.map((b) => (b.kind === 'leaf' ? b.h : 0)), ...fitted.map((f) => f.h));
      best = better({
        blocks, gaps, fits: blocks.map((b) => (b.kind === 'leaf' ? null : fitted[boxes.indexOf(b)])),
        w: limit - room + sum(fitted.map((f) => f.w)), h,
        empty: sum(fitted.map((f) => f.empty + (h - f.h) * f.w)), changes: sum(fitted.map((f) => f.changes)) / 2,
      }, best, limit);
    }
    return best;
  };

  const flow = ({ blocks, stood: rowBefore }: Kids, limit: number): Fit | null => {
    const knownBefore = rowBefore.map((_, i) => rowBefore.findLastIndex((y, k) => k < i && y !== undefined));
    const best: Array<Fit | null> = [{ w: 0, h: 0, empty: 0, changes: 0, rows: [] }];
    for (let j = 1; j <= blocks.length; j++) {
      best[j] = null;
      let first = -1; // of those in the row that stood somewhere before
      let joined = 0;
      for (let i = j - 1; i >= 0; i--) {
        if (rowBefore[i] !== undefined) {
          if (first >= 0 && rowBefore[i] !== rowBefore[first]) joined += 1;
          first = i;
        }
        const row = rowOf(blocks.slice(i, j), limit);
        if (!row) {
          // Longer rows do not fit either: every block needs at least its least.
          if (blocks.slice(i, j).reduce((a, b) => a + least(b) + GAP_X, -GAP_X) > limit) break;
          continue;
        }
        const above = best[i];
        if (!above) continue;
        const parted = first >= 0 && knownBefore[first] >= 0 && rowBefore[knownBefore[first]] === rowBefore[first] ? 1 : 0;
        best[j] = better({
          w: Math.max(above.w, row.w), h: above.h + (i ? GAP_Y : 0) + row.h, empty: above.empty + row.empty,
          changes: above.changes + row.changes + joined + parted, rows: [...above.rows, row],
        }, best[j], limit);
      }
    }
    return best[blocks.length];
  };

  const items: Item[] = [];
  const place = (rows: Row[], x0: number, y0: number, width: number, parent?: string) => {
    let y = y0;
    for (const row of rows) {
      let x = x0;
      const boxes = row.fits.filter(Boolean).length;
      const spare = boxes ? (width - row.w) / boxes : 0;
      row.blocks.forEach((b, i) => {
        x += row.gaps[i];
        const fitted = row.fits[i];
        if (b.kind === 'leaf') {
          let at = y;
          for (const p of b.pieces) {
            items.push({ id: p.id, parent: p === b.pieces[0] ? parent : b.pieces[0].id, ...p.piece, x: x + p.indent, y: at, w: b.w - p.indent, h: p.h });
            at += p.h + EXTRA_GAP;
          }
          x += b.w;
        } else if (fitted) {
          const w = fitted.w + spare;
          items.push({ id: frameId(b.node), parent, kind: 'frame', node: b.node, ...(onePage ? { folds: true } : {}), x, y, w, h: row.h });
          place(fitted.rows, x + FRAME_PAD, y + FRAME_HEAD, w - 2 * FRAME_PAD, frameId(b.node));
          x += w;
        }
      });
      y += row.h + GAP_Y;
    }
  };

  const tops: Block[] = [
    ...outline.chapters.flatMap(blocksOf),
    ...outline.loose.cards.map((c) => leafOf(c, null)),
    ...outline.loose.extras.map((box) => single(box.id, box.id, { kind: 'extra', box, card: null })),
  ];
  const whole = flow(kidsOf(tops, null), Math.max(width, ...tops.map(least)));
  if (whole) place(whole.rows, 0, 0, whole.w);
  return { items, bounds: boundsOf(items) };
}
