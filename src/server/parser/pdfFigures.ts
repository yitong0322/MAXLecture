// Finds the figures in a PDF: where on which page a picture or a drawing is, with the labels that belong to it.
// Only the places are kept (fractions of the page); the web app draws that part of the stored original, so a figure is
// as sharp as the page and nothing has to be rendered here.
// Left out: what is in the same place on many pages (logos, slide decorations), the background a title stands on,
// pictures of one flat colour, rules across the page, formulas in a line of text and drawings that are mostly words.
// An edge of a figure never runs through a line of text: a short label is taken in whole, running text left out whole.
import { getResolvedPDFJS, registerImageDecoders } from 'unpdf';
import type { CropRect, ParsedImage, PlacedWords } from '../../shared/types';

interface Box { x: number; y: number; w: number; h: number }
/** Some text and where it stands: one run of it as the page draws it. */
export interface TextBox extends Box { str?: string }
/** A line of text. Running text is a paragraph or a list; any other line may be the label of a figure. */
interface Line extends Box { str: string; running: boolean }
interface TextItem { str: string; width: number; transform: number[] }
interface PdfObjects { has(id: string): boolean; get(id: string, then?: (data: unknown) => void): unknown }
interface PdfPage {
  getViewport(o: { scale: number }): { width: number; height: number; transform: number[] };
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>;
  getTextContent(): Promise<{ items: unknown[] }>;
  objs: PdfObjects;
  commonObjs: PdfObjects;
  cleanup(): unknown;
}
export interface PdfForFigures { numPages: number; getPage(n: number): Promise<unknown> }

type Matrix = number[];
const mul = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];

function boxOf(m: Matrix, x0: number, y0: number, x1: number, y1: number): Box {
  const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

const union = (a: Box, b: Box): Box => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};
const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const near = (a: Box, b: Box, gap: number) =>
  a.x - gap < b.x + b.w && b.x - gap < a.x + a.w && a.y - gap < b.y + b.h && b.y - gap < a.y + a.h;
const grow = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, w: b.w + 2 * by, h: b.h + 2 * by });
const common = (a: Box, b: Box): Box | null => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w >= 0 && h >= 0 ? { x, y, w, h } : null;
};
/** Most of `t` is in `b`. */
const mostlyIn = (t: Box, b: Box) => overlap(t, b) >= 0.5 * t.w * t.h;
/** An edge of `c` runs through `t`. */
const cuts = (c: Box, t: Box) => {
  const inside = common(t, c);
  return !!inside && inside.w >= 1 && inside.h >= 1 && (t.x < c.x - 0.5 || t.y < c.y - 0.5 || t.x + t.w > c.x + c.w + 0.5 || t.y + t.h > c.y + c.h + 0.5);
};
/** How far the two are apart from side to side, and how much they are on one level. */
const sideways = (a: Box, b: Box) => Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w);
const level = (a: Box, b: Box) => Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);

/** Boxes closer than `gap` become one, until none are; `apart` says which two stay two all the same. */
function cluster(list: Box[], gap: number, apart: (a: Box, b: Box) => boolean = () => false): Box[] {
  const done: Box[] = [];
  for (const b of list) {
    let g = b;
    for (let i = 0; i < done.length; ) {
      if (near(g, done[i], gap) && !apart(g, done[i])) {
        g = union(g, done[i]);
        done.splice(i, 1);
        i = 0; // the bigger box may now reach one it did not reach before
      } else i++;
    }
    done.push(g);
  }
  return done;
}

// The gaps are in points on a page this wide, and grow and shrink with it.
const PAGE_WIDTH = 792;
/** Pieces of a picture or drawing this close are one figure. */
const FIGURE_GAP = 62;
const STROKE_GAP = 14;
/** An arrow or a box this close to a figure is part of it, and joins the figures on both of its sides. */
const PIECE_GAP = 36;
/** Drawings a deck has found are one figure only this close: they are made of what touches already. */
const DRAWN_GAP = 16;
/** A label stands this far from its figure: at its side, above or below it, and in the middle above or below it. */
const SIDE_GAP = 20;
const LABEL_GAP = 12;
const CAPTION_GAP = 24;
const MARGIN = 4;
const MIN_W = 60;
const MIN_H = 40;
/** Large enough to be a figure: also one that is low but wide. */
const large = (b: Box) => (b.w >= MIN_W && b.h >= MIN_H) || (Math.min(b.w, b.h) >= 24 && b.w * b.h >= 6000);
/** In the same place on this many pages, and on this part of them: the template, not a figure. */
const REPEATED = 3;
const REPEATED_SHARE = 0.2;
/** A drawing of a deck is the template only on half of its slides: a lecture builds a drawing up over a few. */
const DRAWN_SHARE = 0.5;
/** A line of text at least this wide (part of the page) is running text. */
const RUNNING_WIDTH = 0.3;
/** A page drawn with more strokes than this is a map or a scan traced as lines: too slow to group one by one. */
const MAX_STROKES = 6000;

/** A picture may be decoded only after the page is read; one that never is counts as missing. */
const DECODE_MS = 5000;

const WHOLE: Box = { x: 0, y: 0, w: 1, h: 1 };

/**
 * The part of a picture that shows something, without its white or transparent margin, as fractions from its top left
 * corner. Nothing for a picture of a single flat colour, 'unread' for one that pdf.js could not decode.
 */
async function visiblePart(page: PdfPage, id: string): Promise<Box | 'unread' | null> {
  const store = id.startsWith('g_') ? page.commonObjs : page.objs; // as pdf.js tells them apart
  let timer: ReturnType<typeof setTimeout> | undefined;
  const picture = await Promise.race([
    new Promise((done) => store.get(id, done)),
    new Promise((done) => { timer = setTimeout(done, DECODE_MS, null); }),
  ]);
  clearTimeout(timer);
  if (!picture) return 'unread';
  const { data, width = 0, height = 0 } = picture as { data?: ArrayLike<number>; width?: number; height?: number };
  if (!data?.length) return WHOLE; // decoded some other way: nothing to look at, keep it
  const bytes = data.length / (width * height);
  const rgb = bytes === 3 || bytes === 4;
  const step = Math.max(1, Math.floor(data.length / 20_000)) | 1;
  let min = 255;
  let max = 0;
  for (let i = 0; i < data.length; i += step) {
    if (data[i] < min) min = data[i];
    if (data[i] > max) max = data[i];
  }
  if (max - min < 8) return null;
  if (!rgb) return WHOLE;
  // 400 samples each way are enough to see where the margin ends
  const dx = Math.max(1, Math.floor(width / 400));
  const dy = Math.max(1, Math.floor(height / 400));
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y += dy) {
    for (let x = 0; x < width; x += dx) {
      const i = (y * width + x) * bytes;
      if ((bytes === 4 && data[i + 3] < 16) || (data[i] > 244 && data[i + 1] > 244 && data[i + 2] > 244)) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return WHOLE; // white on white, yet not flat: a very light picture
  const x = Math.max(0, left - dx + 1) / width;
  const y = Math.max(0, top - dy + 1) / height;
  return { x, y, w: Math.min(width, right + dx) / width - x, h: Math.min(height, bottom + dy) / height - y };
}

/**
 * What is drawn on one page or slide, in points from its top left corner. `images` are without their white margins,
 * `placed` is each of them with it; `unread` are the pictures that could not be decoded: no figures, yet there may be
 * words on them; `ink` is what was written on the page by hand. A slide of a deck (slideFigures.ts)
 * says more: its `text` is in `lines` already; `drawings` are the shapes that belong together, taken like pictures;
 * `pieces` are shapes on their own, which join a figure close to them as an arrow or a box does; and no edge of a
 * figure runs through any of its `shapes`.
 */
export interface PageContent {
  n: number;
  W: number;
  H: number;
  images: Box[];
  placed?: Box[];
  unread?: Box[];
  paths: Box[];
  text: TextBox[];
  ink?: Box[];
  lines?: boolean;
  drawings?: Box[];
  pieces?: Box[];
  shapes?: Box[];
}

/** The runs of text of a page, in points from its top left corner. */
async function textOf(page: PdfPage, transform: number[]): Promise<TextBox[]> {
  return ((await page.getTextContent()).items as TextItem[])
    .filter((t) => t.str?.trim())
    .map((t) => {
      const m = mul(transform, t.transform);
      const along = Math.hypot(m[0], m[1]) || 1;
      // from just under the line the letters stand on to the top of the tall ones; turned text too
      return { ...boxOf([m[0] / along, m[1] / along, m[2], m[3], m[4], m[5]], 0, -0.22, t.width, 0.8), str: t.str };
    });
}

async function readPage(page: PdfPage, n: number, OPS: Record<string, number>): Promise<PageContent> {
  const vp = page.getViewport({ scale: 1 });
  const ops = await page.getOperatorList();
  const images: Box[] = [];
  const placed: Box[] = [];
  const unread: Box[] = [];
  const paths: Box[] = [];
  const ink: Box[] = [];
  const stack: { ctm: Matrix; clip: Box }[] = [];
  let ctm: Matrix = vp.transform;
  let clip: Box = { x: 0, y: 0, w: vp.width, h: vp.height };
  let clips = false;
  let inNote = false;
  const push = () => stack.push({ ctm, clip });
  const pop = () => { ({ ctm, clip } = stack.pop() ?? { ctm, clip }); };
  // only what the page lets through counts: a picture cropped in PowerPoint is larger than what is seen of it
  const draw = (to: Box[], b: Box) => {
    const seen = common(b, clip);
    if (seen) (inNote ? ink : to).push(seen);
  };
  const pictureOf = (i: number) => ((ops.argsArray[i] ?? [])[0]);
  const isPicture = (fn: number) => fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject || fn === OPS.paintImageXObjectRepeat;
  const ids = [...new Set(ops.fnArray.flatMap((fn, i) => (isPicture(fn) && typeof pictureOf(i) === 'string' ? [pictureOf(i) as string] : [])))];
  const shown = new Map(await Promise.all(ids.map(async (id) => [id, await visiblePart(page, id)] as const)));
  ops.fnArray.forEach((fn, i) => {
    const args = ops.argsArray[i] ?? [];
    if (fn === OPS.save) push();
    else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) pop();
    else if (fn === OPS.transform) ctm = mul(ctm, args as number[]);
    else if (fn === OPS.paintFormXObjectBegin) {
      push();
      if (args[0]) ctm = mul(ctm, args[0] as number[]);
      const b = args[1] as ArrayLike<number> | null;
      if (b) clip = common(clip, boxOf(ctm, b[0], b[1], b[2], b[3])) ?? { ...clip, w: 0, h: 0 };
    } else if (fn === OPS.beginAnnotation) {
      push();
      ctm = mul(mul(vp.transform, args[2] as number[]), args[3] as number[]);
      inNote = true;
    } else if (fn === OPS.endAnnotation) {
      pop();
      inNote = false;
    } else if (fn === OPS.clip || fn === OPS.eoClip) clips = true;
    else if (isPicture(fn)) {
      const part = inNote || typeof args[0] !== 'string' ? WHOLE : shown.get(args[0]);
      if (part === 'unread') return draw(unread, boxOf(ctm, 0, 0, 1, 1));
      const seen = part && common(boxOf(ctm, part.x, 1 - part.y - part.h, part.x + part.w, 1 - part.y), clip); // drawn from the bottom up
      if (seen && inNote) ink.push(seen);
      else if (seen) {
        images.push(seen);
        placed.push(common(boxOf(ctm, 0, 0, 1, 1), clip) ?? seen);
      }
    } else if (fn === OPS.constructPath) {
      const mm = args[args.length - 1] as ArrayLike<number> | null;
      const b = mm && mm.length === 4 && Number.isFinite(mm[0]) ? boxOf(ctm, mm[0], mm[1], mm[2], mm[3]) : null;
      if (b && args[0] !== OPS.endPath) draw(paths, b);
      if (b && clips) clip = common(clip, b) ?? { ...b, w: 0, h: 0 };
      clips = false;
    }
  });
  const text = await textOf(page, vp.transform);
  page.cleanup();
  return { n, W: vp.width, H: vp.height, images, placed, unread, paths, text, ink };
}

/** The mark in front of a point of a list (with the codes Wingdings has for it); `BULLET` on its own, `POINT` with the words after it. */
const MARK = '(?:[\\u2022\\u25AA\\u25CF\\u25E6\\u25A0\\u25A1\\u00A7\\u2013\\u2014\\uF076\\uF0A7\\uF0B7\\uF0D8\\uF0FC-]|\\d{1,2}[.)])';
const BULLET = new RegExp(`^${MARK}$`);
const POINT = new RegExp(`^${MARK}\\s`);
/** A sign on its own between two figures: one plus, times or becomes the other (with the codes of the Symbol font). */
const EQUALS = /(^|\s)=(\s|$)/;
const SIGN = /^[-*+=<>\u00B1\u00D7\u00F7\u2013\u2014\u2190-\u22FF\uF02A\uF02B\uF02D\uF03C-\uF03E\uF0AB-\uF0AF\uF0B1\uF0B4\uF0B8\uF0C4\uF0C5\uF0DB-\uF0DF]{1,2}$/;

const alike = (a: Box, b: Box) => Math.abs(a.h - b.h) <= 0.15 * b.h;
/** `l` begins where `o` does, right under or over it: the two are lines of one paragraph. */
const goesOn = (l: Box, o: Box) => Math.abs(o.x - l.x) <= 3 && alike(o, l) && Math.abs(o.y - l.y) <= 1.7 * l.h;

/** The runs of text of a page put together as lines, and which of them are running text. `fixed`: a footer or page number. */
function linesOf(p: PageContent, text: TextBox[], fixed: (t: TextBox) => boolean): Line[] {
  const lines: Line[] = [];
  for (const t of [...text].sort((a, b) => a.x - b.x)) {
    const str = t.str?.trim() ?? '';
    const before = !p.lines && lines.find((l) => level(l, t) >= 0.5 * Math.min(l.h, t.h) && t.x - (l.x + l.w) <= (BULLET.test(l.str) ? 4 : 0.8) * Math.max(l.h, t.h));
    if (before) Object.assign(before, union(before, t), { str: `${before.str} ${str}`, running: before.running || fixed(t) });
    else lines.push({ x: t.x, y: t.y, w: t.w, h: t.h, str, running: fixed(t) });
  }
  for (const l of lines) l.running ||= l.w >= RUNNING_WIDTH * p.W || POINT.test(l.str);
  // the last line of a paragraph is short: it goes with the line above it, as do the lines between
  for (let found = true; found; ) {
    found = false;
    for (const l of lines) {
      if (l.running) continue;
      const next = lines.some((o) => {
        if (!o.running) return false;
        if (goesOn(l, o)) return true;
        // or right beside it: the upper and lower half of a fraction in the line
        return level(o, l) >= 0.2 * Math.min(o.h, l.h) && sideways(o, l) <= Math.max(o.h, l.h);
      });
      if (next) l.running = found = true;
    }
  }
  return lines;
}

/** Shapes a chart, a diagram or a table is made of, as against the rules, brackets and bars of a formula. */
function isDrawing(g: Box, strokes: Box[], text: Box[], lines: Line[]): boolean {
  if (!large(g)) return false;
  // marks on a line of text: it runs right through them
  if (lines.some((l) => l.running && l.x < g.x - 10 && l.x + l.w > g.x + g.w + 10 && level(l, g) >= 0.5 * l.h)) return false;
  const size = (s: Box) => `${Math.round(s.w)}x${Math.round(s.h)}`;
  const own = [...new Map(strokes.filter((s) => mostlyIn(grow(s, 0.1), grow(g, 0.2))).map((s) => [`${Math.round(s.x)},${Math.round(s.y)},${size(s)}`, s])).values()];
  const shapes = own.filter((s) => Math.min(s.w, s.h) >= 5 && Math.max(s.w, s.h) >= 14);
  const ofItsSize = (s: Box, list: Box[]) => list.filter((o) => Math.abs(o.w - s.w) <= 1.5 && Math.abs(o.h - s.h) <= 1.5).length;
  const marks = own.filter((s) => s.w >= 4 && s.h >= 4).slice(0, 400);
  const words = text.reduce((sum, t) => sum + overlap(t, g), 0) / (g.w * g.h);
  const rows = own.filter((s) => s.h < 2 && s.w >= 0.5 * g.w).length;
  const columns = own.filter((s) => s.w < 2 && s.h >= 0.5 * g.h).length;
  // a table: rules both ways, or cells of one size side by side with about a line in each
  const cells = shapes.slice(0, 400).filter((s) => ofItsSize(s, shapes) >= 4);
  const tiled = cells.reduce((sum, s) => sum + s.w * s.h, 0) >= 0.8 * g.w * g.h && lines.filter((l) => mostlyIn(l, g)).length <= 1.5 * cells.length;
  if ((rows >= 3 && columns >= 2) || tiled) return words < 0.7;
  // the brackets of a formula: all in the middle of the line that its equals sign is on
  const middle = (b: Box) => b.y + b.h / 2;
  const inOneLine = g.h < 90 && shapes.every((s) => Math.abs(middle(s) - middle(g)) <= 3);
  if (inOneLine && lines.some((l) => EQUALS.test(l.str) && Math.abs(middle(l) - middle(g)) <= 0.5 * l.h && sideways(l, g) <= 2 * l.h)) return false;
  return (shapes.length >= 2 || marks.some((s) => ofItsSize(s, marks) >= 6)) && words < 0.4;
}

/** Tables with rules only above, below and under their head: rules of one width, with text in columns between them. */
function ruledTables(strokes: Box[], lines: Line[], scale: number): Box[] {
  const tables: Box[][] = [];
  for (const rule of strokes.filter((s) => s.h < 2 && s.w >= 120 * scale)) {
    const table = tables.find(([o]) => Math.abs(o.x - rule.x) <= 2 && Math.abs(o.w - rule.w) <= 2);
    if (table) table.push(rule);
    else tables.push([rule]);
  }
  return tables.filter((t) => t.length >= 3).map((t) => t.reduce(union)).filter((t) => {
    const cells = lines.filter((l) => mostlyIn(l, t));
    return cells.filter((l) => cells.some((o) => o !== l && level(o, l) >= 0.5 * l.h)).length >= 4;
  });
}

function figuresOn(p: PageContent, repeated: (b: Box, share?: number) => boolean, fixed: (t: TextBox) => boolean): Box[] {
  const across = (b: Box) => b.x <= 2 && b.x + b.w >= p.W - 2;
  const down = (b: Box) => b.y <= 2 && b.y + b.h >= p.H - 2;
  const toEdge = (b: Box) => b.x <= 1 || b.y <= 1 || b.x + b.w >= p.W - 1 || b.y + b.h >= p.H - 1;
  // from edge to edge: a strip of the template, or the background the title stands on
  const title = p.text.filter((t) => t.h >= 0.8 * Math.max(...p.text.map((o) => o.h)));
  const behind = (b: Box) => title.some((t) => mostlyIn(t, b));
  const background = (b: Box) => (across(b) && (b.h < 0.25 * p.H || behind(b))) || (down(b) && (b.w < 0.25 * p.W || behind(b)));
  // the frame around a picture is part of it, and what is in the frame stays whole
  const same = (a: Box, b: Box) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.x + a.w - b.x - b.w), Math.abs(a.y + a.h - b.y - b.h)) <= 3;
  const frame = (b: Box) => (p.placed ?? p.images).some((i) => same(i, b));
  const images = p.images.map((b, i) => (p.placed && p.paths.some((s) => same(s, p.placed![i])) ? p.placed[i] : b));
  // a low picture right beside some words is a formula in a line of text; a long thin one is the axis of a chart
  const inText = (b: Box) => b.h < MIN_H && p.text.some((t) => level(t, b) >= 0.5 * Math.min(t.h, b.h) && sideways(t, b) <= 1.5 * t.h && (b.h >= 0.6 * t.h || b.w <= 3 * t.h));
  const formulas = images.filter((b) => !repeated(b) && inText(b));
  const lines = linesOf(p, [...p.text, ...formulas.map((b) => ({ ...b, str: 'x' }))], fixed);
  const scale = p.W / PAGE_WIDTH;
  // brackets around words, and colour behind them, are part of the text
  const wordy = (b: Box) => b.w > 1.5 && b.h > 1.5 && p.text.reduce((sum, t) => sum + overlap(t, b), 0) >= 0.7 * b.w * b.h;
  const pictures = images.filter((b) => !repeated(b) && !background(b) && !formulas.includes(b) && b.w > 4 && b.h > 4);
  const strokes = p.paths
    .filter((b) => !repeated(b) && !toEdge(b) && b.w < 0.9 * p.W && (b.w > 1.5 || b.h > 1.5))
    .slice(0, MAX_STROKES)
    .filter((b) => !wordy(b) && !frame(b));
  const drawn = cluster(strokes, STROKE_GAP * scale);
  const drawings = [...drawn.filter((g) => isDrawing(g, strokes, p.text, lines)), ...ruledTables(strokes, lines, scale), ...(p.drawings ?? []).filter((b) => !repeated(b, DRAWN_SHARE))];
  const pieces = [...drawn.filter((g) => !drawings.includes(g) && Math.min(g.w, g.h) >= 5), ...(p.pieces ?? []).filter((b) => !repeated(b))];

  // two figures with running text between them are two, as are two that take in some of the title together
  const usual = [...p.text].sort((a, b) => a.h - b.h)[(p.text.length - 1) >> 1]?.h ?? 0;
  const heads = lines.filter((l) => l.y < 0.25 * p.H && title.some((t) => t.h >= 1.3 * usual && mostlyIn(t, l)));
  // two drawings a deck has found are two figures unless they all but touch, as two parts of a tree may
  const found = (p.drawings ?? []).filter((d) => drawings.includes(d));
  const drawnOnly = (b: Box) => found.some((d) => mostlyIn(d, b)) && !pictures.some((i) => mostlyIn(i, b));
  const apart = (a: Box, b: Box) => {
    const both = union(a, b);
    if (drawnOnly(a) && drawnOnly(b) && !near(a, b, DRAWN_GAP * scale)) return true;
    return lines.some((l) => {
      const taken = l.running || heads.includes(l) ? common(l, both) : null;
      return !!taken && taken.h >= 0.5 * l.h && taken.w >= (heads.includes(l) ? 0.05 : 0.3) * Math.min(l.w, both.w) && !mostlyIn(taken, a) && !mostlyIn(taken, b);
    });
  };
  const parts = [...pictures, ...drawings];
  let figures = cluster(parts, FIGURE_GAP * scale, apart);
  const signs: Box[] = lines.filter((l) => !l.running && SIGN.test(l.str));
  for (const piece of [...pieces, ...signs]) {
    const close = figures.filter((f) => near(f, piece, (signs.includes(piece) ? FIGURE_GAP : PIECE_GAP) * scale) && !apart(f, piece));
    // an arrow leads from the figure on its left to the one on its right, also when they stand wide apart
    const row = figures.filter((f) => level(f, piece) >= 0.5 * piece.h && sideways(f, piece) <= 2 * FIGURE_GAP * scale && !apart(f, piece)).sort((a, b) => sideways(a, piece) - sideways(b, piece));
    const left = row.find((f) => f.x + f.w <= piece.x + 2);
    const right = row.find((f) => f.x >= piece.x + piece.w - 2);
    const beside = left && right && !apart(left, right) ? [...new Set([...close, left, right])] : close;
    if (!beside.length) continue;
    const joined = beside.slice(1).reduce((a, b) => (apart(a, b) ? a : union(a, b)), union(beside[0], piece));
    figures = [...figures.filter((f) => !mostlyIn(f, joined)), joined];
  }
  figures = cluster(figures, FIGURE_GAP * scale, apart).filter(large);
  const bare = figures;
  const bareOf = (f: Box) => bare.filter((o) => mostlyIn(o, f)).reduce(union);
  // then the labels, and what is drawn right beside a label: the bracket that closes it
  figures = cluster(figures.map((f) => {
    const whole = [f, ...parts.filter((b) => b.w >= MIN_W && mostlyIn(b, f))].map((b) => withLabels(b, lines, scale, figures.filter((o) => o !== f), p.shapes ?? [])).reduce(union);
    return pieces.filter((s) => near(s, whole, STROKE_GAP * scale) && !apart(whole, s)).reduce(union, whole);
  }), 0);
  return inReadingOrder(figures.map((f) => settle(f, bareOf(f), p, lines, [...drawn, ...(p.ink ?? []), ...(p.shapes ?? [])])));
}

/**
 * A figure with the short lines right beside it, above or below, and the lines that go on from those. None out of the
 * `others`, nor one that would take the figure halfway over something drawn beside it (`shapes`).
 */
function withLabels(f: Box, lines: Line[], scale: number, others: Box[], shapes: Box[] = []): Box {
  const centred = (t: Box) => Math.abs(t.x + t.w / 2 - f.x - f.w / 2) <= 0.15 * f.w;
  // not one that would pull the figure over running text
  const over = (t: Box) => {
    const whole = union(f, t);
    return lines.some((l) => l.running && cuts(whole, l) && !cuts(f, l)) || shapes.some((s) => cuts(whole, s) && !cuts(f, s));
  };
  const labels = lines.filter((t) => !t.running && t.w <= (centred(t) ? 1.6 : 1.2) * f.w && !over(t) && !others.some((o) => mostlyIn(t, o)));
  const first = labels.filter((t) => {
    const beside = level(t, f) > 0.5 * t.h;
    return near(t, f, (beside ? SIDE_GAP : centred(t) ? CAPTION_GAP : LABEL_GAP) * scale);
  });
  // under each other from the same edge, or around the same middle
  const inLine = (a: Box, b: Box) => Math.min(Math.abs(a.x - b.x), Math.abs(a.x + a.w - b.x - b.w), Math.abs(a.x + a.w / 2 - b.x - b.w / 2)) <= 3;
  const taken = [...first];
  for (const l of taken) taken.push(...labels.filter((t) => !taken.includes(t) && near(t, l, Math.max(4, 0.4 * l.h)) && alike(t, l) && inLine(t, l)));
  return taken.reduce<Box>(union, f);
}

/**
 * The figure `f` with a margin, its edges moved so that none runs through a line of text or something drawn (`other`):
 * out around a label or a bracket, in from running text. It never grows so far that it cuts into running text.
 * `drawn` is the figure without its labels.
 */
function settle(f: Box, drawn: Box, p: PageContent, lines: Line[], other: Box[]): Box {
  const page: Box = { x: 0, y: 0, w: p.W, h: p.H };
  const running = lines.filter((l) => l.running);
  /** The side to move in by the least so that `t` is out, and what is left then. */
  const without = (t: Box, c: Box) => {
    const right = c.x + c.w;
    const bottom = c.y + c.h;
    return [
      { at: 'top' as const, can: t.y < c.y, by: t.y + t.h - c.y, next: { ...c, y: t.y + t.h, h: bottom - t.y - t.h } },
      { at: 'bottom' as const, can: t.y + t.h > bottom, by: bottom - t.y, next: { ...c, h: t.y - c.y } },
      { at: 'left' as const, can: t.x < c.x, by: t.x + t.w - c.x, next: { ...c, x: t.x + t.w, w: right - t.x - t.w } },
      { at: 'right' as const, can: t.x + t.w > right, by: right - t.x, next: { ...c, w: t.x - c.x } },
    ].filter((side) => side.can).sort((a, b) => a.by - b.by)[0];
  };
  const labels = lines.filter((l) => !l.running);
  let c = common(grow(f, MARGIN), page) ?? f;
  // again and again, as an edge that has moved may meet the next one
  for (let before: Box | null = null, round = 0; before !== c && round < 5; round++) {
    before = c;
    for (const t of [...labels, ...other]) {
      if (!cuts(c, t)) continue;
      const side = without(t, c);
      const around = common(union(c, grow(t, 1)), page) ?? c;
      if (side.by <= MARGIN) c = side.next;
      else if (around.w <= 1.25 * c.w && around.h <= 1.25 * c.h && !running.some((l) => cuts(around, l) && !cuts(c, l))) c = around;
    }
  }
  // Running text all goes out on the side where it comes in, if that costs the figure next to nothing and no label. If
  // not, its paragraph is taken in whole where that is not much wider, or else at least kept out of the margin.
  for (const at of ['top', 'bottom', 'left', 'right'] as const) {
    const here = running.filter((t) => cuts(c, t) && without(t, c).at === at);
    if (!here.length) continue;
    const sides = here.map((t) => without(t, c));
    const { by, next } = sides.reduce((a, b) => (a.by > b.by ? a : b));
    const paragraph = [...here];
    for (const l of paragraph) paragraph.push(...running.filter((t) => !paragraph.includes(t) && goesOn(t, l)));
    const around = common(paragraph.map((t) => grow(t, 1)).reduce(union, c), page) ?? c;
    const fits = around.w <= 1.35 * c.w && around.h <= 1.25 * c.h && !running.some((l) => cuts(around, l) && !cuts(c, l));
    const cheap = by <= Math.max(10, 0.06 * (at === 'top' || at === 'bottom' ? c.h : c.w));
    if (cheap && !(fits && labels.some((l) => cuts(next, l) && !cuts(c, l)))) c = next;
    else if (fits) c = around;
    else {
      const x = at === 'left' ? Math.max(c.x, f.x) : c.x;
      const y = at === 'top' ? Math.max(c.y, f.y) : c.y;
      c = { x, y, w: (at === 'right' ? Math.min(c.x + c.w, f.x + f.w) : c.x + c.w) - x, h: (at === 'bottom' ? Math.min(c.y + c.h, f.y + f.h) : c.y + c.h) - y };
    }
  }
  // a label cut by that goes out too, if nothing drawn goes with it
  const rest = common(drawn, c) ?? c;
  for (const t of labels) {
    if (!cuts(c, t)) continue;
    const { next } = without(t, c);
    const kept = common(rest, next);
    if (kept && kept.w >= rest.w - 1 && kept.h >= rest.h - 1) c = next;
  }
  return c;
}

/** Row by row, and from left to right in a row. */
function inReadingOrder(figures: Box[]): Box[] {
  const rows: Box[][] = [];
  for (const f of [...figures].sort((a, b) => a.y - b.y)) {
    const row = rows.find((r) => Math.min(r[0].y + r[0].h, f.y + f.h) - Math.max(r[0].y, f.y) >= 0.5 * Math.min(r[0].h, f.h));
    if (row) row.push(f);
    else rows.push([f]);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.x - b.x));
}

function toImage(b: Box, p: PageContent): ParsedImage {
  const r = (v: number) => Math.round(v * 1e4) / 1e4;
  const crop: CropRect = { x: r(b.x / p.W), y: r(b.y / p.H), w: r(b.w / p.W), h: r(b.h / p.H) };
  return { pageNumber: p.n, crop, size: { w: Math.round(b.w * 10) / 10, h: Math.round(b.h * 10) / 10 } };
}

export const findPdfFigures = async (pdf: PdfForFigures): Promise<ParsedImage[]> => figuresOfPages(await readPdfPages(pdf));

/** The words of some pages and where they stand, as fractions of the page. */
export async function wordsOnPages(pdf: PdfForFigures, pages: number[]): Promise<Map<number, PlacedWords[]>> {
  const words = new Map<number, PlacedWords[]>();
  for (const n of pages) {
    if (n < 1 || n > pdf.numPages) continue;
    const page = (await pdf.getPage(n)) as PdfPage;
    const { width, height, transform } = page.getViewport({ scale: 1 });
    words.set(n, (await textOf(page, transform)).map((t) => ({ text: t.str ?? '', x: t.x / width, y: t.y / height, w: t.w / width, h: t.h / height })));
    page.cleanup();
  }
  return words;
}

export async function readPdfPages(pdf: PdfForFigures): Promise<PageContent[]> {
  // scanners store black and white pages as CCITT or JBIG2, some files their pictures as JPEG 2000
  registerImageDecoders();
  const { OPS } = (await getResolvedPDFJS()) as unknown as { OPS: Record<string, number> };
  const pages: PageContent[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    try {
      pages.push(await readPage((await pdf.getPage(n)) as PdfPage, n, OPS));
    } catch {
      /* a page that cannot be read has no figures; its text is another matter */
    }
  }
  return pages;
}

export function figuresOfPages(pages: PageContent[]): ParsedImage[] {
  const key = (b: Box) => [b.x, b.y, b.w, b.h].map((v) => Math.round(v / 4)).join(',');
  const seen = new Map<string, number>();
  for (const p of pages) for (const k of new Set([...p.images, ...p.paths, ...(p.drawings ?? []), ...(p.pieces ?? [])].map(key))) seen.set(k, (seen.get(k) ?? 0) + 1);
  const many = Math.max(REPEATED, REPEATED_SHARE * pages.length);
  const repeated = (b: Box, share = REPEATED_SHARE) => (seen.get(key(b)) ?? 0) >= Math.max(REPEATED, share * pages.length);
  // the footer: the same words, whatever the number in them, in the same place near the foot of many pages
  const foot = (t: TextBox, p: PageContent) => (t.y >= 0.88 * p.H ? `${t.str?.replace(/\d+/g, '#')} ${key({ ...t, w: 0, h: 0 })}` : '');
  const feet = new Map<string, number>();
  for (const p of pages) for (const k of new Set(p.text.map((t) => foot(t, p)))) if (k) feet.set(k, (feet.get(k) ?? 0) + 1);
  return pages.flatMap((p) => figuresOn(p, repeated, (t) => (feet.get(foot(t, p)) ?? 0) >= many).map((b) => toImage(b, p)));
}
