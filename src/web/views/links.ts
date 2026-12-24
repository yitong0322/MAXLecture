// Lines between cards. A line is drawn where the two stand near each other in the view (neighbours in the file, cards in
// one box); everywhere else both cards carry a small tag that names the other one. In the tree a name has a sign for
// those, and the lines come up with the name that is picked.
import { t } from '../../shared/i18n';
import { cardsOf, sectionsOf, type Outline, type OutlineCard } from '../../shared/outline';
import type { CanvasEdge, ColorFamily, LectureView, RelationType } from '../../shared/types';
import { isCjk } from '../../shared/words';
import { familyVar } from '../components/shared/colors';
import { cardsUnderName } from './folds';
import type { Item, Rect, ViewLayout } from './layout';
import { FRAME_HEAD, FRAME_PAD } from './nestedLayout';
import { readingOrder } from './readLayout';

interface LinkStyle { label: string; means?: string; color: string; dash?: string; width: number }
const text = (family: ColorFamily) => familyVar(family, 'text');

/** The names are read when they are shown, in the language of the moment. */
export const LINK_STYLES: Record<RelationType | 'qa_branch' | 'source_ref', LinkStyle> = {
  derive: { get label() { return t('推导'); }, get means() { return t('从这一张推出那一张'); }, color: text('blue'), width: 2 },
  next: { get label() { return t('下一步'); }, get means() { return t('做完这一步，接着做那一步'); }, color: text('gray'), width: 1.75 },
  motivate: { get label() { return t('引出'); }, get means() { return t('这里的不足引出那一张'); }, color: text('orange'), dash: '8 5', width: 1.75 },
  contrast: { get label() { return t('对比'); }, get means() { return t('两张放在一起比'); }, color: text('purple'), dash: '5 4', width: 1.75 },
  example: { get label() { return t('举例'); }, get means() { return t('那一张是这一张的例子或应用'); }, color: text('green'), dash: '1.5 4.5', width: 2 },
  tested: { get label() { return t('考过'); }, get means() { return t('这道题考那一张'); }, color: text('yellow'), width: 2 },
  custom: { get label() { return t('连线'); }, color: 'var(--sk-ink)', width: 1.5 },
  qa_branch: { get label() { return t('追问'); }, color: text('pink'), dash: '6 3', width: 1.5 },
  source_ref: { get label() { return t('出处'); }, color: text('teal'), dash: '1.5 4', width: 1.5 },
};

export interface CardLink {
  id: string;
  edge: CanvasEdge;
  kind: RelationType;
  label: string;
  from: string;
  to: string;
  /** Not drawn as a line in this view; the two cards are tagged instead. */
  far: boolean;
  /** A link the model suggests between two lectures of a course, not taken yet (store/farLinks.ts), and why. */
  suggested?: { reason?: string };
}

/** `openIn`: in the folded file, the open section each card shows in; a line does not leave it. */
export function linksOf(outline: Outline, edges: readonly CanvasEdge[], view: LectureView, openIn?: ReadonlyMap<string, string>): CardLink[] {
  /** `among`: those that may have lines to each other: one chapter, or several in a row that are cards and no boxes. */
  const place = new Map<string, { among: number; order: number }>();
  let among = 0;
  outline.chapters.forEach((chapter, i, all) => {
    if (i && (chapter.kids.length || chapter.folded || all[i - 1].kids.length || all[i - 1].folded)) among += 1;
    for (const s of sectionsOf({ ...outline, chapters: [chapter] })) for (const c of cardsUnderName(s)) place.set(c.box.id, { among, order: 0 });
  });
  for (const c of outline.loose.cards) place.set(c.box.id, { among: -1, order: 0 });
  readingOrder(outline).forEach((e, i) => {
    const at = place.get(e.card.box.id);
    if (at) at.order = i;
  });
  // in a course a lecture is read by itself (elsewhere all cards are of one document)
  const documentOf = new Map(cardsOf(outline).map((c) => [c.box.id, c.box.workspaceId]));
  const inOne = (e: CanvasEdge) => documentOf.get(e.sourceBoxId) === documentOf.get(e.targetBoxId);
  return edges.flatMap((edge) => {
    const [a, b] = [place.get(edge.sourceBoxId), place.get(edge.targetBoxId)];
    const kind = edge.relationType;
    if (!a || !b || a === b) return [];
    const together = !openIn || (openIn.has(edge.sourceBoxId) && openIn.get(edge.sourceBoxId) === openIn.get(edge.targetBoxId));
    const near = view === 'read' ? together && inOne(edge) && Math.abs(a.order - b.order) === 1 : a.among === b.among;
    // what a past paper asks for is in another document, also where that is the next one
    const far = !near || kind === 'tested';
    return [{ id: edge.id, edge, kind, label: edge.label?.trim() || LINK_STYLES[kind].label, from: edge.sourceBoxId, to: edge.targetBoxId, far }];
  });
}

/** `away`: the document the other card is in, when it is not this one (store/away.ts). */
export interface Tag { id: string; kind: RelationType; label: string; way: 'to' | 'from' | 'both'; title: string; cardId: string; away?: string }

/** For each card, the links that leave for a place too far to draw a line to. `numbers`: in a course which lecture each
 * document is, which a tag says when it leads to another one. But 考过, which a card says in a way
 * of its own (store/exams.ts). */
export function tagsOf(outline: Outline, links: readonly CardLink[], numbers?: ReadonlyMap<string, number>): Map<string, Tag[]> {
  const cards = new Map<string, OutlineCard>([...cardsOf(outline), ...sectionsOf(outline).flatMap((n) => n.folded?.cards ?? [])].map((c) => [c.box.id, c]));
  const tags = new Map<string, Tag[]>();
  for (const { id, kind, label, from, to } of links.filter((l) => l.far && l.kind !== 'tested')) {
    for (const [me, other, way] of [[from, to, 'to'], [to, from, 'from']] as const) {
      const [here, there] = [cards.get(me)!.box, cards.get(other)!.box];
      const n = here.workspaceId === there.workspaceId ? undefined : numbers?.get(there.workspaceId);
      const title = n === undefined ? there.payload.title : `${t('第 {n} 讲', { n })} · ${there.payload.title}`;
      const tag: Tag = { id, kind, label, way: kind === 'contrast' ? 'both' : way, title, cardId: other };
      tags.set(me, [...(tags.get(me) ?? []), tag]);
    }
  }
  return tags;
}

interface Point { x: number; y: number }

export interface Line {
  id: string;
  link: CardLink;
  d: string;
  /** Arrowheads as polygon points, the tip last. */
  heads: string[];
  label: Point;
}

const HEAD = 9;
const WING = 5;
export const LABEL: { w: number; h: number } = { w: 52, h: 20 };
const LONGEST = 168;
/** About how much room the name of a line takes (lecture.css: `.mx-link-name`, which cuts a longer one). */
export const nameWidth = (name: string): number => Math.min(LONGEST, Math.max(LABEL.w, [...name].reduce((w, letter) => w + (isCjk(letter) ? 11 : 6.5), 16)));

type Way = 'left' | 'right' | 'up' | 'down';
function arrow({ x, y }: Point, way: Way): string {
  const back = way === 'right' || way === 'down' ? -HEAD : HEAD;
  const wings = way === 'left' || way === 'right' ? [[x + back, y - WING], [x + back, y + WING]] : [[x - WING, y + back], [x + WING, y + back]];
  return [...wings, [x, y]].map((p) => p.join(',')).join(' ');
}

const meets = (p: Point, w: number, r: Rect) => p.x + w / 2 > r.x && p.x - w / 2 < r.x + r.w && p.y + LABEL.h / 2 > r.y && p.y - LABEL.h / 2 < r.y + r.h;
const along = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.1, 0.9];

/** The cards whose lines go to a piece: in the tree to the name of their section, and anywhere to that of the branch they are folded in. */
const cardsAt = (view: LectureView, i: Item): OutlineCard[] => (i.kind === 'card' ? [i.card] : i.kind === 'label' && (view === 'tree' || i.node.folded) ? cardsUnderName(i.node) : []);
/** The card one means by pressing a piece. */
export const cardOf = (view: LectureView, i: Item): string | null => (i.kind === 'card' ? i.card.box.id : i.kind === 'label' && view === 'tree' ? (i.node.cards[0]?.box.id ?? null) : null);
export const tagsAt = (view: LectureView, i: Item, tags: ReadonlyMap<string, Tag[]>): Tag[] | undefined => cardsAt(view, i).map((c) => tags.get(c.box.id)).find(Boolean);
/** The piece each card's lines go to. */
export const linkEnds = (view: LectureView, { items }: ViewLayout): Map<string, Item> => new Map(items.flatMap((i) => cardsAt(view, i).map((c) => [c.box.id, i] as const)));

/** 树状图: the knob just right of a name that has a branch (pieces.tsx BranchKnob, lecture.css `.mx-branch`), about as wide
 * as a count of two figures. Lines turn right of it, and their names keep clear of it. */
const KNOB = { gap: 3, w: 26, h: 18 };
export function knobOf(view: LectureView, i: Item): Rect | null {
  if (view !== 'tree' || i.kind !== 'label' || (!i.node.kids.length && !i.node.folded)) return null;
  return { x: i.x + i.w + KNOB.gap, y: i.y + i.h / 2 - KNOB.h / 2, w: KNOB.w, h: KNOB.h };
}

/** Where lines leave a name at its right: beyond its knob, which would lie over them. */
const rightOf = (i: Item): number => ((k) => (k ? k.x + k.w : i.x + i.w))(knobOf('tree', i));

/** Those that are not far, then those that are but shall have a line nevertheless. */
export function drawLinks(view: LectureView, layout: ViewLayout, links: readonly CardLink[], also: (link: CardLink) => boolean = () => false): Line[] {
  const at = linkEnds(view, layout);
  const solid: Rect[] = [...layout.items.filter((i) => i.kind !== 'frame' && i.kind !== 'heading'), ...layout.items.flatMap((i) => knobOf(view, i) ?? [])];
  const named: Rect[] = [];
  /** The first of these places where a name covers neither a card nor another name, else the first. */
  const freeAt = (w: number) => (points: Point[]): Point => {
    const p = points.find((q) => ![...solid, ...named].some((r) => meets(q, w, r))) ?? points[0];
    named.push({ x: p.x - w / 2, y: p.y - LABEL.h / 2, w, h: LABEL.h });
    return p;
  };
  /** The first point of a line where its name covers neither a card nor another name. */
  const freeSpot = (w: number) => (point: (t: number) => Point): Point => freeAt(w)(along.map(point));
  const draw = view === 'read' ? readLine : view === 'nested' ? nestedLine : treeLine(layout);
  return [...links.filter((l) => !l.far), ...links.filter((l) => l.far && also(l))].flatMap((link) => {
    const [a, b] = [at.get(link.from), at.get(link.to)];
    const w = nameWidth(link.label);
    return a && b && a !== b ? [{ id: link.id, link, ...draw(a, b, link.kind === 'contrast', { layout, w, freeSpot: freeSpot(w), freeAt: freeAt(w) }) }] : [];
  });
}

/** `w`: how wide the name of the line is. */
interface Help { layout: ViewLayout; w: number; freeSpot(point: (t: number) => Point): Point; freeAt(points: Point[]): Point }
type Drawn = Pick<Line, 'd' | 'heads' | 'label'>;

/** Where a card ends, with all that stands under it. */
const endOf = (card: Item, layout: ViewLayout) => Math.max(...layout.items.filter((i) => i === card || i.parent === card.id).map((i) => i.y + i.h));

/** A line that comes down to the first card of a box would go through the name of the box. */
const meetsName = (a: Item, b: Item, layout: ViewLayout) => layout.items.some((i) => i.kind === 'frame' && i.id === b.parent && i.y > a.y && i.y + FRAME_HEAD === b.y && i.x + FRAME_PAD === b.x);

/** Straight down, from the upper card with all that stands under it to the top of the lower one. It goes round what was
 * made for the pages between the two, or it would seem to come from there. */
function readLine(a: Item, b: Item, both: boolean, { layout, w }: Help): Drawn {
  const down = a.y < b.y;
  const [upper, lower] = down ? [a, b] : [b, a];
  const x = upper.x + 34;
  const [top, bottom] = [endOf(upper, layout), lower.y];
  const [from, to] = [down && !both ? top : top + HEAD, down || both ? bottom - HEAD : bottom];
  const between = layout.items.filter((i) => (i.kind === 'card' || i.kind === 'extra') && i.y >= top && i.y < bottom && i.x <= x && x < i.x + i.w);
  const first = Math.min(...between.map((i) => i.y));
  const last = Math.max(top, ...between.map((i) => i.y + i.h));
  let round = '';
  let label = { x: x + 10 + w / 2, y: (last + bottom) / 2 };
  if (between.length) {
    const [out, back] = [Math.min(top + ROUND.down, (top + first) / 2 + HEAD / 2), bottom - ROUND.down];
    const beside = upper.x - ROUND.beside;
    const r = Math.min(TURN, out - from, to - back);
    round = ` V ${out - r} Q ${x} ${out} ${x - r} ${out} H ${beside + r} Q ${beside} ${out} ${beside} ${out + r} V ${back - r} Q ${beside} ${back} ${beside + r} ${back} H ${x - r} Q ${x} ${back} ${x} ${back + r}`;
    label = { x: beside + 8 + w / 2, y: (last + back) / 2 };
  }
  return {
    d: `M ${x} ${from}${round} V ${to}`,
    heads: [...(down || both ? [arrow({ x, y: bottom }, 'down')] : []), ...(!down || both ? [arrow({ x, y: top }, 'up')] : [])],
    label,
  };
}
/** How far from a card such a line turns (the layout leaves more than that above a card one is linked to), and how far
 * beside it runs, between the bars of the pages and the cards. */
const ROUND = { down: 22, beside: 12 };

/** So far apart two cards stand side by side: less than a card is wide. */
const BESIDE = 200;
/** Half the room between two rows (nestedLayout). */
const ABOVE = 17;

function nestedLine(a: Item, b: Item, both: boolean, { layout, freeSpot, freeAt }: Help): Drawn {
  const gap = b.x - (a.x + a.w);
  const back = a.x - (b.x + b.w);
  if (Math.abs(a.y - b.y) < 60 && ((gap > 0 && gap < BESIDE) || (back > 0 && back < BESIDE))) {
    const [x1, x2, way, other]: [number, number, Way, Way] = gap > 0 ? [a.x + a.w, b.x, 'right', 'left'] : [a.x, b.x + b.w, 'left', 'right'];
    const dir = gap > 0 ? 1 : -1;
    const y = Math.max(a.y, b.y) + 22;
    // its name over the gap: above the row, where it stands between two rows, but under it in the first row of a box,
    // whose name is above that
    const [x, top, bottom] = [(x1 + x2) / 2, Math.min(a.y, b.y), Math.max(a.y + a.h, b.y + b.h)];
    const first = layout.items.some((i) => i.kind === 'frame' && i.y + FRAME_HEAD === top && i.x < x && x < i.x + i.w);
    const [above, under] = [{ x, y: top - ABOVE }, { x, y: bottom + ABOVE }];
    return {
      d: `M ${x1 + (both ? dir * HEAD : 0)} ${y} H ${x2 - dir * HEAD}`,
      heads: [arrow({ x: x2, y }, way), ...(both ? [arrow({ x: x1, y }, other)] : [])],
      label: freeAt(first ? [under, above] : [above, under]),
    };
  }
  let points: [Point, Point, Point, Point];
  let ways: [Way, Way];
  const end = endOf(a, layout);
  if (b.y > end - 10) {
    const across = meetsName(a, b, layout) ? 0.75 : 0.5;
    const [p, q] = [{ x: a.x + a.w * across, y: end }, { x: b.x + b.w * across, y: b.y }];
    const half = (q.y - p.y) / 2;
    const reach = Math.max(Math.min(40, half + 8), half);
    points = [p, { x: p.x, y: p.y + reach }, { x: q.x, y: q.y - reach }, q];
    ways = ['down', 'up'];
  } else {
    const right = b.x > a.x;
    const [p, q] = [{ x: right ? a.x + a.w : a.x, y: a.y + Math.min(40, a.h / 2) }, { x: right ? b.x : b.x + b.w, y: b.y + Math.min(40, b.h / 2) }];
    const reach = Math.max(60, Math.abs(q.x - p.x) / 2) * (right ? 1 : -1);
    points = [p, { x: p.x + reach, y: p.y }, { x: q.x - reach, y: q.y }, q];
    ways = right ? ['right', 'left'] : ['left', 'right'];
  }
  const [p0, p1, p2, p3] = points;
  const before = (p: Point, way: Way): Point => ({ x: p.x + (way === 'right' ? -HEAD : way === 'left' ? HEAD : 0), y: p.y + (way === 'down' ? -HEAD : way === 'up' ? HEAD : 0) });
  const from = both ? before(p0, ways[1]) : p0;
  const to = before(p3, ways[0]);
  const bezier = (t: number): Point => {
    const u = 1 - t;
    const mix = (k: 'x' | 'y') => u ** 3 * from[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t ** 3 * to[k];
    return { x: mix('x'), y: mix('y') };
  };
  return {
    d: `M ${from.x} ${from.y} C ${[p1, p2, to].map((p) => `${p.x} ${p.y}`).join(' ')}`,
    heads: [arrow(p3, ways[0]), ...(both ? [arrow(p0, ways[1])] : [])],
    label: freeSpot(bezier),
  };
}

const OUT = 26;
const LANE = 18;
const TURN = 14;

/**
 * Straight down between two names of one column that names further right keep apart, else round the right side of
 * everything between the two; lines over the same rows run side by side.
 */
function treeLine(layout: ViewLayout) {
  const lanes: Array<{ x: number; top: number; bottom: number }> = [];
  return (a: Item, b: Item, both: boolean, { w, freeSpot }: Help): Drawn => {
    const down = b.y > a.y ? 1 : -1;
    const [upper, lower] = down > 0 ? [a, b] : [b, a];
    const gap = lower.y - upper.y - upper.h;
    const x0 = a.x + LABEL.w / 2 + 2;
    if (a.x === b.x && gap > LABEL.h + 2 * HEAD && !layout.items.some((i) => i.y > upper.y && i.y < lower.y && i.x < a.x + 2 + w && i.x + i.w > a.x)) {
      const [y1, y2] = down > 0 ? [upper.y + upper.h, lower.y] : [lower.y, upper.y + upper.h];
      return {
        d: `M ${x0} ${y1 + (both ? HEAD * down : 0)} V ${y2 - HEAD * down}`,
        heads: [arrow({ x: x0, y: y2 }, down > 0 ? 'down' : 'up'), ...(both ? [arrow({ x: x0, y: y1 }, down > 0 ? 'up' : 'down')] : [])],
        label: { x: a.x + 2 + w / 2, y: (y1 + y2) / 2 },
      };
    }
    const from = { x: rightOf(a), y: a.y + a.h / 2 + 5 * down };
    const to = { x: rightOf(b), y: b.y + b.h / 2 - 5 * down };
    const [top, bottom] = [Math.min(from.y, to.y), Math.max(from.y, to.y)];
    const beside = layout.items.filter((i) => i.y < bottom && i.y + i.h > top).map(rightOf);
    let x = Math.max(from.x, to.x, ...beside) + OUT;
    while (lanes.some((l) => l.top < bottom && top < l.bottom && Math.abs(l.x - x) < LANE)) x += LANE;
    lanes.push({ x, top, bottom });
    const r = Math.min(TURN, (bottom - top) / 2);
    return {
      d: `M ${from.x + (both ? HEAD : 0)} ${from.y} H ${x - r} Q ${x} ${from.y} ${x} ${from.y + r * down} V ${to.y - r * down} Q ${x} ${to.y} ${x - r} ${to.y} H ${to.x + HEAD}`,
      heads: [arrow(to, 'left'), ...(both ? [arrow(from, 'left')] : [])],
      label: freeSpot((t) => ({ x: x + (w - LABEL.w) / 2, y: from.y + (to.y - from.y) * t })),
    };
  };
}

/** The line one pulls from a card: straight from its border to a place, or to the border of another card. `unit` is how much
 * a pixel of the window is. Null while that place is on the card itself. */
export function pullLine(from: Rect, to: Point | Rect, unit: number): { d: string; head: string } | null {
  const middle = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  /** How far from the middle of a card towards a place its border is, as a part of the way. */
  const border = (r: Rect, p: Point): number => {
    const m = middle(r);
    return Math.min(r.w / 2 / Math.abs(p.x - m.x), r.h / 2 / Math.abs(p.y - m.y));
  };
  const [a, b] = [middle(from), 'w' in to ? middle(to) : to];
  const leave = border(from, b);
  const arrive = 1 - ('w' in to ? border(to, a) : 0);
  if (!(leave < arrive)) return null;
  const at = (t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const [start, tip] = [at(leave), at(arrive)];
  const long = Math.hypot(tip.x - start.x, tip.y - start.y);
  const [ux, uy] = [(tip.x - start.x) / long, (tip.y - start.y) / long];
  const [back, wing] = [HEAD * 1.2 * unit, WING * 1.2 * unit];
  const foot = { x: tip.x - ux * back, y: tip.y - uy * back };
  return {
    d: `M ${start.x} ${start.y} L ${foot.x} ${foot.y}`,
    head: [[foot.x - uy * wing, foot.y + ux * wing], [foot.x + uy * wing, foot.y - ux * wing], [tip.x, tip.y]].map((p) => p.join(',')).join(' '),
  };
}

export interface CiteLine { cardId: string; bar: Rect; d: string }

/** 通读: the bar beside the pages a card speaks about, and the line from it to the title of the card. */
export function citeLines(layout: ViewLayout): CiteLine[] {
  const cards = new Map(layout.items.map((i) => [i.id, i]));
  return (layout.cites ?? []).flatMap(({ cardId, lane, x, top, bottom }) => {
    const card = cards.get(cardId);
    if (!card) return [];
    const bar = { x: x + lane * BAR_STEP, y: top + 12, w: 4, h: bottom - top - 24 };
    const start = bar.x + bar.w;
    const y = card.y + TITLE_Y;
    if (y >= bar.y && y <= bar.y + bar.h - 8) return [{ cardId, bar, d: `M ${start} ${y} H ${card.x}` }];
    const leave = y < bar.y ? bar.y + 10 : bar.y + bar.h - 10;
    return [{ cardId, bar, d: `M ${start} ${leave} H ${start + 20} V ${y} H ${card.x}` }];
  });
}
const BAR_STEP = 8;
/** The middle of the first line of a card. */
const TITLE_Y = 25;
