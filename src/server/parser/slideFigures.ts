// What one slide of a deck shows, put the way figuresOfPages (pdfFigures.ts) reads a page of a PDF: its pictures, its
// lines of text (worked out from the text, its size and its box, as a deck does not say where its lines break), and the
// drawings on it. A drawing is made of shapes that touch or nearly touch: boxes, ellipses, arrows, lines and connectors,
// with the text in them and the labels the lines meet; or a group. It is never the slide's title or body text, a single
// line or frame, a frame around running text, a mark on a table, or a table alone; with a picture it is drawn on, it is
// one figure. Where on the slide a figure begins and ends is then worked out as for a PDF, labels and all.
import type { SlideLayout, SlideParagraph, SlideShape, SlideText } from '../../shared/slides';
import type { PageContent, TextBox } from './pdfFigures';
import type { InkRow } from './pngInk';
import type { Pt } from './slideGeometry';

/** What a deck knows of a shape beside how it is drawn. */
export interface ShapeMeta {
  /** Its id on the slide (cNvPr). */
  id: string | null;
  /** The group at the top of the slide it is in. */
  group: number | null;
  /** The ids of the shapes a connector joins. */
  joins: string[];
  /** Its open lines on the slide, as points along them, in points. */
  lines: Pt[][];
  /** It is the picture PowerPoint keeps of a formula. */
  formula: boolean;
}

interface Box { x: number; y: number; w: number; h: number }

const union = (a: Box, b: Box): Box => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};
const grow = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, w: b.w + 2 * by, h: b.h + 2 * by });
const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
/** How far apart two boxes are: 0 when they touch or overlap. */
const gap = (a: Box, b: Box) => Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w), Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h));
/** At least `share` of `a` is in `b` (a line counts by its length). */
const mostlyIn = (a: Box, b: Box, share = 0.5) => {
  const t = grow(a, 0.5);
  return overlap(t, b) >= share * t.w * t.h;
};

/** The box a box turned about its middle takes on the slide. */
function turned(b: Box, degrees: number): Box {
  const a = ((degrees % 360) * Math.PI) / 180;
  if (!a) return { x: b.x, y: b.y, w: b.w, h: b.h };
  const cos = Math.abs(Math.cos(a));
  const sin = Math.abs(Math.sin(a));
  const w = b.w * cos + b.h * sin;
  const h = b.w * sin + b.h * cos;
  return { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h };
}

// ---------------------------------------------------------------------------
// Lines of text, as they would break
// ---------------------------------------------------------------------------

const CJK = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;

/** How wide a character is, in ems: about right for the fonts lectures use. */
function charWidth(ch: string): number {
  if (CJK.test(ch)) return 1;
  if (ch === ' ') return 0.25;
  if (/[A-Z]/.test(ch)) return ch === 'I' ? 0.3 : ch === 'M' || ch === 'W' ? 0.85 : 0.64;
  if (/[a-z]/.test(ch)) return 'ijlft'.includes(ch) ? 0.28 : ch === 'm' || ch === 'w' ? 0.75 : 0.48;
  if (/\d/.test(ch)) return 0.5;
  if (/[.,:;'"!|()[\]]/.test(ch)) return 0.3;
  return 0.55;
}

interface Laid extends Box { str: string }

/** The lines of a paragraph `room` wide (Infinity: it does not wrap), each with its width. */
function breakLines(p: SlideParagraph, room: number): { str: string; w: number }[] {
  // words with the spaces after them; Chinese breaks between any two characters
  const words: { str: string; w: number; space: number }[] = [];
  for (const r of p.runs) {
    for (const piece of r.text.split(/(\n)/)) {
      if (piece === '\n') {
        words.push({ str: '\n', w: 0, space: 0 });
        continue;
      }
      for (const m of piece.matchAll(/([\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]|[^\s\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]+)(\s*)/g)) {
        const w = [...m[1]].reduce((sum, ch) => sum + charWidth(ch), 0) * r.size;
        words.push({ str: m[1], w, space: [...m[2]].length * 0.25 * r.size });
      }
    }
  }
  const lines: { str: string; w: number }[] = [];
  let cur: { str: string; w: number } | null = null;
  let pending = 0;
  for (const word of words) {
    if (word.str === '\n') {
      lines.push(cur ?? { str: '', w: 0 });
      cur = null;
      continue;
    }
    if (cur && cur.w + pending + word.w > room) {
      lines.push(cur);
      cur = null;
    }
    if (!cur) cur = { str: word.str, w: word.w };
    else cur = { str: `${cur.str} ${word.str}`, w: cur.w + pending + word.w };
    pending = word.space;
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Where the lines of a text stand in a box `w` × `h`, from its top left corner, the text not turned. */
function layText(text: SlideText, w: number, h: number): Laid[] {
  const [li, ti, ri, bi] = text.insets;
  const out: Laid[] = [];
  let y = 0;
  text.paragraphs.forEach((p, n) => {
    const size = Math.max(p.size, ...p.runs.filter((r) => r.text.trim()).map((r) => r.size));
    const lh = p.lineHeightPt ?? size * 1.2 * (p.lineHeight ?? 1);
    // PowerPoint leaves out the space before the first paragraph
    if (n > 0) y += p.spaceBefore;
    const bulletW = p.bullet ? Math.max(-p.indent, 0.6 * size) : 0;
    const start = li + p.marginLeft;
    const room = text.wrap ? Math.max(size, w - start - ri) : Infinity;
    const lines = p.runs.some((r) => r.text.trim()) ? breakLines(p, room) : [];
    if (!lines.length) y += lh;
    lines.forEach((line, i) => {
      const width = line.w + (i === 0 && p.bullet ? bulletW : 0);
      const x = p.align === 'center' ? li + (w - li - ri - width) / 2 : p.align === 'right' ? w - ri - width : start + (i === 0 ? p.indent : 0);
      // every line of a point of a list is running text, its first and those under it alike
      out.push({ x, y: y + (lh - size) / 2, w: width, h: size, str: `${p.bullet ? '• ' : ''}${line.str}` });
      y += lh;
    });
    y += p.spaceAfter;
  });
  const top = text.anchor === 'top' ? ti : text.anchor === 'middle' ? ti + (h - ti - bi - y) / 2 : h - bi - y;
  return out.map((l) => ({ ...l, y: l.y + top }));
}

/** The lines of a text in a box on the slide, turned with the box (and with the text in it), each as the box it takes. */
function linesOn(text: SlideText, b: Box & { rotate?: number; flipV?: boolean }): Laid[] {
  const turn = text.vertical === 'up' ? -90 : text.vertical ? 90 : 0;
  const [w, h] = turn ? [b.h, b.w] : [b.w, b.h];
  const angle = (((b.rotate ?? 0) + turn + (b.flipV ? 180 : 0)) * Math.PI) / 180;
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  return layText(text, w, h).map((l) => {
    const corners = [[l.x, l.y], [l.x + l.w, l.y], [l.x, l.y + l.h], [l.x + l.w, l.y + l.h]].map(([x, y]) => {
      const dx = x - w / 2;
      const dy = y - h / 2;
      return [cx + dx * Math.cos(angle) - dy * Math.sin(angle), cy + dx * Math.sin(angle) + dy * Math.cos(angle)];
    });
    const xs = corners.map((c) => c[0]);
    const ys = corners.map((c) => c[1]);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, str: l.str };
  });
}

const laid = new WeakMap<SlideShape, Laid[]>();

/** The lines of text of a shape on the slide: its own text, the text in the cells of a table (worked out once). */
function textOf(s: SlideShape): Laid[] {
  let lines = laid.get(s);
  if (!lines) laid.set(s, (lines = layShape(s)));
  return lines;
}

function layShape(s: SlideShape): Laid[] {
  if (s.kind === 'shape') return s.text ? linesOn(s.text, s) : [];
  if (s.kind !== 'table') return [];
  const out: Laid[] = [];
  let y = s.y;
  for (const row of s.rows) {
    let x = s.x;
    row.cells.forEach((cell, i) => {
      const w = s.columns[i] ?? 0;
      out.push(...linesOn(cell.text, { x, y, w, h: row.height }));
      x += w;
    });
    y += row.height;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Drawings
// ---------------------------------------------------------------------------

/** Shapes this close (points, on a slide 960 wide) touch. */
const TOUCH = 8;
/** A line of text this wide (part of the slide), or a point of a list, is running text. */
const RUNNING = 0.3;

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
function toSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return dist(p, { x: a.x + t * dx, y: a.y + t * dy });
}
const toBox = (p: Pt, b: Box) => Math.hypot(Math.max(b.x - p.x, 0, p.x - b.x - b.w), Math.max(b.y - p.y, 0, p.y - b.y - b.h));
/** A segment runs through a box (Liang–Barsky). */
function crosses(a: Pt, b: Pt, box: Box): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - box.x], [dx, box.x + box.w - a.x], [-dy, a.y - box.y], [dy, box.y + box.h - a.y]]) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
      if (t0 > t1) return false;
    }
  }
  return true;
}
function lineToBox(line: Pt[], b: Box): number {
  let best = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    const [p, q] = [line[i], line[i + 1]];
    if (crosses(p, q, b)) return 0;
    const corners = [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x, y: b.y + b.h }, { x: b.x + b.w, y: b.y + b.h }];
    best = Math.min(best, toBox(p, b), toBox(q, b), ...corners.map((c) => toSegment(c, p, q)));
  }
  return line.length === 1 ? toBox(line[0], b) : best;
}
function lineToLine(a: Pt[], b: Pt[]): number {
  let best = Infinity;
  for (let i = 0; i + 1 < a.length; i++) {
    for (let j = 0; j + 1 < b.length; j++) {
      const [p, q, r, s] = [a[i], a[i + 1], b[j], b[j + 1]];
      // crossing: the ends of each lie on both sides of the other
      const side = (u: Pt, v: Pt, w: Pt) => Math.sign((v.x - u.x) * (w.y - u.y) - (v.y - u.y) * (w.x - u.x));
      if (side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0) return 0;
      best = Math.min(best, toSegment(p, r, s), toSegment(q, r, s), toSegment(r, p, q), toSegment(s, p, q));
    }
  }
  return best;
}

type Kind = 'piece' | 'line' | 'picture' | 'table' | 'label';
interface Item { kind: Kind; box: Box; lines: Pt[][]; meta: ShapeMeta | undefined }

/** Joined sets of items: who belongs with whom. */
class Sets {
  private up: number[];
  constructor(n: number) {
    this.up = Array.from({ length: n }, (_, i) => i);
  }
  top(i: number): number {
    while (this.up[i] !== i) i = this.up[i] = this.up[this.up[i]];
    return i;
  }
  join(a: number, b: number) {
    this.up[this.top(a)] = this.top(b);
  }
}

/**
 * The drawings on a slide, each as the box it takes (with its labels and what it is drawn on); the shapes on their own
 * that may still join one (an arrow, a box); and all that is drawn, pictures and tables too.
 */
function drawingsOn(own: SlideShape[], meta: (s: SlideShape) => ShapeMeta | undefined, lines: Laid[], W: number, H: number): { drawings: Box[]; pieces: Box[]; shapes: Box[] } {
  const scale = W / 960;
  const touch = TOUCH * scale;
  const running = (l: Laid) => l.w >= RUNNING * W || l.str.startsWith('• ');
  const prose = lines.filter(running);
  const sizes = lines.map((l) => l.h).sort((a, b) => a - b);
  const usual = sizes[(sizes.length - 1) >> 1] ?? 0;
  const items: Item[] = [];
  const tables: Box[] = [];
  for (const s of own) {
    const m = meta(s);
    if (s.kind === 'table') {
      // as wide and high as its columns and rows, which may be more than its frame
      const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
      const box = turned({ x: s.x, y: s.y, w: Math.max(s.w, sum(s.columns)), h: Math.max(s.h, sum(s.rows.map((r) => r.height))) }, s.rotate ?? 0);
      items.push({ kind: 'table', box, lines: [], meta: m });
      tables.push(box);
    } else if (s.kind === 'picture') {
      if (s.media && !m?.formula) items.push({ kind: 'picture', box: turned(s, s.rotate ?? 0), lines: [], meta: m });
    } else if (s.kind === 'shape') {
      const text = textOf(s);
      const visible = !!(s.fill || s.line || s.paths?.length);
      if (s.role !== 'other') continue;
      if (!visible) {
        // a label: a few short lines on their own
        if (text.length && text.length <= 3 && !text.some(running)) items.push({ kind: 'label', box: text.reduce<Box>(union, text[0]), lines: [], meta: m });
        continue;
      }
      const open = !s.fill && !!m?.lines.length;
      const pad = (s.line?.width ?? 0) / 2 + (s.paths?.some((p) => p.fill === 'line') ? 4 : 0);
      const box = open ? grow(m!.lines.flat().reduce<Box>((b, p) => union(b, { x: p.x, y: p.y, w: 0, h: 0 }), { x: m!.lines[0][0].x, y: m!.lines[0][0].y, w: 0, h: 0 }), pad) : grow(turned(s, s.rotate ?? 0), pad);
      // not a part of a drawing: a strip of the template, a panel behind the slide, the bar the title stands on, a
      // frame or panel around running text, a mark on a table
      const across = box.x <= 0.02 * W && box.x + box.w >= 0.98 * W;
      const down = box.y <= 0.02 * H && box.y + box.h >= 0.98 * H;
      const big = box.w * box.h >= 0.4 * W * H;
      const title = lines.some((l) => l.y < 0.25 * H && l.h >= 1.3 * usual && mostlyIn(l, box));
      const panel = !open && prose.some((l) => mostlyIn(l, box));
      // a frame around a word of running text or of a formula, or colour behind it: the line goes through it and runs
      // on out of it by a word or more (by less, the frame is around all of it, as the words are only reckoned)
      const level = (l: Box) => Math.min(l.y + l.h, box.y + box.h) - Math.max(l.y, box.y);
      const width = (l: Box) => Math.min(l.x + l.w, box.x + box.w) - Math.max(l.x, box.x);
      const through = (l: Laid) => !text.includes(l) && level(l) >= 0.5 * Math.min(l.h, box.h) && width(l) >= 0.5 * box.w && (l.x < box.x - l.h || l.x + l.w > box.x + box.w + l.h);
      const marked = !open && (prose.reduce((sum, l) => sum + overlap(l, box), 0) >= 0.5 * box.w * box.h || lines.some(through));
      if (across || down || big || title || panel || marked) continue;
      items.push({ kind: open ? 'line' : 'piece', box, lines: open ? m!.lines : [], meta: m });
    }
  }
  // a mark on a table: a frame around a column, colour behind a cell, a rule across it (tables may come after the
  // shapes on them)
  const kept = items.filter((it) => (it.kind !== 'piece' && it.kind !== 'line') || !tables.some((t) => mostlyIn(it.box, t, 0.6)));

  const sets = new Sets(kept.length);
  const byId = new Map(kept.flatMap((it, i) => (it.meta?.id ? [[it.meta.id, i] as const] : [])));
  kept.forEach((a, i) => {
    for (const id of a.meta?.joins ?? []) if (byId.has(id)) sets.join(i, byId.get(id)!);
    for (let j = i + 1; j < kept.length; j++) {
      const b = kept[j];
      if (a.meta?.group != null && a.meta.group === b.meta?.group) sets.join(i, j);
      else if (a.kind === 'line' || b.kind === 'line') {
        const [l, o] = a.kind === 'line' ? [a, b] : [b, a];
        const d = o.kind === 'line' ? Math.min(...l.lines.flatMap((x) => o.lines.map((y) => lineToLine(x, y)))) : Math.min(...l.lines.map((x) => lineToBox(x, o.box)));
        // the words at the end of a line or beside it are its label
        if (d <= (o.kind === 'label' ? 2 : 1) * touch) sets.join(i, j);
      } else if (a.kind === 'piece' || b.kind === 'piece') {
        // boxes that touch, a box on a picture, the words in a box or right beside it (not a table: a frame round it)
        const other = a.kind === 'piece' ? b : a;
        if (other.kind !== 'table' && gap(a.box, b.box) <= touch) sets.join(i, j);
      }
    }
  });

  const groups = new Map<number, Item[]>();
  kept.forEach((it, i) => groups.set(sets.top(i), [...(groups.get(sets.top(i)) ?? []), it]));
  const drawings: Box[] = [];
  const pieces: Box[] = [];
  for (const set of groups.values()) {
    const count = (k: Kind) => set.filter((it) => it.kind === k).length;
    const parts = count('piece') + count('line');
    const grouped = set.some((it) => it.meta?.group != null) && set.length >= 2;
    if (!parts) continue;
    if (parts >= 2 || count('picture') >= 1 || count('table') >= 2 || grouped) drawings.push(set.map((it) => it.box).reduce(union));
    else pieces.push(...set.filter((it) => it.kind === 'piece' || it.kind === 'line').map((it) => it.box));
  }
  const shapes = kept.filter((it) => it.kind !== 'label').map((it) => it.box);
  return { drawings, pieces, shapes };
}

/**
 * The lines of a formula: where its picture has ink (`ink`, as parts of the picture), or the whole picture. PowerPoint
 * keeps the picture as large as the text box, the words somewhere in it.
 */
function formulaLines(s: Extract<SlideShape, { kind: 'picture' }>, ink: InkRow[] | null): Laid[] {
  const whole = [{ ...turned(s, s.rotate ?? 0), str: 'x' }];
  if (!ink?.length || s.rotate || s.flipH || s.flipV) return whole;
  const c = s.crop ?? { l: 0, t: 0, r: 0, b: 0 };
  const fw = 1 - c.l - c.r;
  const fh = 1 - c.t - c.b;
  if (fw <= 0 || fh <= 0) return whole;
  const lines = ink.flatMap((r) => {
    const x0 = s.x + (Math.max(r.x0, c.l) - c.l) / fw * s.w;
    const x1 = s.x + (Math.min(r.x1, 1 - c.r) - c.l) / fw * s.w;
    const y0 = s.y + (Math.max(r.y0, c.t) - c.t) / fh * s.h;
    const y1 = s.y + (Math.min(r.y1, 1 - c.b) - c.t) / fh * s.h;
    return x1 > x0 && y1 > y0 ? [{ x: x0, y: y0, w: x1 - x0, h: y1 - y0, str: 'x' }] : [];
  });
  return lines.length ? lines : whole;
}

/**
 * A slide as figuresOfPages reads a page: its pictures, its lines of text and the drawings on it. `ink` says where
 * the words of a formula are in its picture (see pngInk.ts); without it a formula takes its whole picture.
 */
export function slideContent(slide: SlideLayout, meta: (s: SlideShape) => ShapeMeta | undefined, ink: (media: string) => InkRow[] | null = () => null): PageContent {
  const own = slide.shapes.filter((s) => !('inherited' in s && s.inherited));
  const images = own.filter((s) => s.kind === 'picture' && s.media !== null && !meta(s)?.formula).map((s) => turned(s, s.rotate ?? 0));
  // the words in a table are not the labels of a figure beside it; a formula is a line of text, or a label
  const lines = own.filter((s) => s.kind !== 'table').flatMap(textOf);
  const cells = own.filter((s) => s.kind === 'table').flatMap(textOf);
  const formulas = own.flatMap((s) => (s.kind === 'picture' && meta(s)?.formula ? formulaLines(s, s.media ? ink(s.media) : null) : []));
  const text: TextBox[] = [...lines, ...formulas].filter((l) => l.w > 0 && l.h > 0);
  const { drawings, pieces, shapes } = drawingsOn(own, meta, [...lines, ...cells, ...formulas], slide.width, slide.height);
  return { n: slide.number, W: slide.width, H: slide.height, images, paths: [], text, lines: true, drawings, pieces, shapes };
}
