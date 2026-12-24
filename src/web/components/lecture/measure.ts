// Words of the lecture where the browser has drawn them: which ones are selected, and where others stand on their page.
import type { CropRect, PageQuote, TextRange, XY } from '../../../shared/types';
import { findWords, joinLines } from '../../../shared/words';
import type { Selected } from '../../store/selected';
import { isDark, lineAround, linesOf, textOf, withoutBullets, type Part } from '../../utils/pageWords';
import { boundsOf, type Item, type Rect } from '../../views/layout';
import { PAGE_WIDTH } from '../../views/readLayout';

/** What holds the words at a place of the document: a page, or the original of a card; null elsewhere. */
export const holderOf = (at: Node | null | undefined): HTMLElement | null =>
  (at instanceof Element ? at : at?.parentElement)?.closest<HTMLElement>('[data-words]') ?? null;

/** What a card says, at a place of the document: its sentence and its points (`data-part` 0, 1, …). */
export const writtenAt = (at: Node | null | undefined): HTMLElement | null =>
  (at instanceof Element ? at : at?.parentElement)?.closest<HTMLElement>('[data-written]') ?? null;

/** Its texts, without what is only drawn: the sign in front of a line, the copy that gives a table its size. */
export function textsIn(words: HTMLElement): Text[] {
  const texts: Text[] = [];
  const walk = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const unread = walk.currentNode.parentElement!.closest('[aria-hidden="true"]');
    if (!unread || !words.contains(unread)) texts.push(walk.currentNode as Text);
  }
  return texts;
}

/** The formula a text is the source of (Formula.tsx). To the mouse and to what is selected it is one letter: all of it,
 * where it is drawn. */
export const formulaOf = (at: Node): HTMLElement | null => (at instanceof Element ? at : at.parentElement)?.closest<HTMLElement>('.mx-formula') ?? null;

/** A piece as it is in the window. */
export interface Seen { left: number; top: number; w: number; h: number; zoom: number }
export function pieceOf(words: HTMLElement): Seen {
  const el = words.closest<HTMLElement>('.mx-piece')!;
  const { left, top, width, height } = el.getBoundingClientRect();
  const zoom = width / (el.offsetWidth || PAGE_WIDTH) || 1;
  return { left, top, w: width / zoom, h: height / zoom, zoom };
}

/** Some letters of a text, and where they stand on the piece: a rectangle for each line they go over. */
function partOf(text: Text, from: number, to: number, { left, top, zoom }: Seen): Part {
  const range = document.createRange();
  range.setStart(text, from);
  range.setEnd(text, to);
  const rects = [...(formulaOf(text) ?? range).getClientRects()].map((r) => ({ x: (r.left - left) / zoom, y: (r.top - top) / zoom, w: r.width / zoom, h: r.height / zoom }));
  return { text: text.data.slice(from, to), rects };
}

const short = (n: number) => Math.round(n * 10_000) / 10_000;
type OnPage = Pick<PageQuote, 'rects' | 'onDark'>;
const onPage = (words: HTMLElement, lines: Rect[], at: Text, piece: Seen): OnPage => ({
  rects: lines.map((r): CropRect => ({ x: short(r.x / piece.w), y: short(r.y / piece.h), w: short(r.w / piece.w), h: short(r.h / piece.h) })),
  ...(isOnDark(words, lines[0], at, piece) ? { onDark: true } : {}),
});

/** The colour of something, when one cannot see through it. */
function colorOf(el: Element): Uint8ClampedArray | null {
  const [r, g, b, a = 1] = (getComputedStyle(el).backgroundColor.match(/[\d.]+/g) ?? []).map(Number);
  return r === undefined || a < 0.5 ? null : new Uint8ClampedArray([r, g, b, 255]);
}

const SAMPLE = { w: 24, h: 8 };
/** The line looked at last: while one selects it stays the same for most of the way. */
let looked: { words: HTMLElement; y: number; dark: boolean } | null = null;

/** Whether a line of words stands on a dark ground: in the picture of the page, or on a slide, which has none, on the
 * uppermost box that is under them. */
function isOnDark(words: HTMLElement, { x, y, w, h }: Rect, at: Text, { left, top, w: wide, h: high, zoom }: Seen): boolean {
  if (looked?.words === words && Math.abs(looked.y - y) < 1) return looked.dark;
  const picture = words.closest('.mx-piece')!.querySelector('canvas');
  let dark = false;
  if (picture) {
    const sample = Object.assign(document.createElement('canvas'), { width: SAMPLE.w, height: SAMPLE.h });
    const context = sample.getContext('2d', { willReadFrequently: true });
    const [across, down] = [picture.width / wide, picture.height / high];
    context?.drawImage(picture, x * across, y * down, w * across, h * down, 0, 0, SAMPLE.w, SAMPLE.h);
    dark = !!context && isDark(context.getImageData(0, 0, SAMPLE.w, SAMPLE.h).data);
  } else {
    const [middleX, middleY] = [left + (x + w / 2) * zoom, top + (y + h / 2) * zoom];
    const isUnder = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.left <= middleX && middleX <= r.right && r.top <= middleY && middleY <= r.bottom;
    };
    const boxes = [words, ...words.querySelectorAll('div, td')].filter((el) => el.contains(at) || isUnder(el));
    const color = boxes.map(colorOf).findLast((c) => c !== null);
    dark = !!color && isDark(color);
  }
  looked = { words, y, dark };
  return dark;
}

/** The first and the last text of the line of a page on which some of its words stand. A file often has a line in pieces. */
export function lineOf(words: HTMLElement, at: Text): [first: Text, last: Text] {
  const [texts, piece] = [textsIn(words), pieceOf(words)];
  const rects = texts.map((t) => partOf(t, 0, t.length, piece).rects[0] ?? { x: 0, y: 0, w: 0, h: 0 });
  const [first, last] = lineAround(rects, texts.indexOf(at));
  return [texts[first], texts[last]];
}

/** The place between two letters of some words that is nearest to a place in the window: beside a line an end of it, far
 * above or below the nearest one its beginning or its end. Null where there are no words. */
export function letterAt(words: HTMLElement, at: XY): [text: Text, offset: number] | null {
  const piece = pieceOf(words);
  let [x, y] = [(at.x - piece.left) / piece.zoom, (at.y - piece.top) / piece.zoom];
  const lines = textsIn(words).flatMap((text) => partOf(text, 0, text.length, piece).rects.map((r) => ({ ...r, text })));
  if (!lines.length) return null;
  const off = (v: number, from: number, size: number) => Math.max(from - v, v - from - size, 0);
  const isNearer = (a: Rect, b: Rect) => off(y, a.y, a.h) - off(y, b.y, b.h) || off(x, a.x, a.w) - off(x, b.x, b.w);
  let i = lines.reduce((nearest, r, n) => (isNearer(r, lines[nearest]) < 0 ? n : nearest), 0);
  if (off(y, lines[i].y, lines[i].h) > lines[i].h / 2) {
    const isAbove = y < lines[i].y;
    i = lineAround(lines, i)[isAbove ? 0 : 1];
    x = isAbove ? -Infinity : Infinity;
  }
  const { text } = lines[i];
  y = lines[i].y + lines[i].h / 2;
  /** Whether a letter comes before that place; what has no place itself goes with the next that has. */
  const isBefore = (letter: number): boolean => {
    for (let n = letter; n < text.length; n++) {
      const [r] = partOf(text, n, n + 1, piece).rects;
      if (r) return r.y + r.h < y || (r.y < y && r.x + r.w / 2 < x);
    }
    return false;
  };
  let [from, to] = [0, text.length];
  while (from < to) {
    const middle = (from + to) >> 1;
    if (isBefore(middle)) from = middle + 1;
    else to = middle;
  }
  return [text, from];
}

/** The letters of a text that are in a range. */
function cut(text: Text, range: Range): [from: number, to: number] | null {
  if (!range.intersectsNode(text)) return null;
  const from = text === range.startContainer ? range.startOffset : 0;
  const to = text === range.endContainer ? range.endOffset : text.length;
  if (from >= to) return null;
  return formulaOf(text) ? [0, text.length] : [from, to];
}

/** What is selected of the words of a paragraph, without the spaces around it; `index`: which paragraph it is. */
function rangeIn(paragraph: HTMLElement, range: Range, index = Number(paragraph.dataset.paragraphIndex)): (TextRange & { text: string }) | null {
  let [at, start, end] = [0, Infinity, 0];
  const texts = textsIn(paragraph);
  for (const text of texts) {
    const part = cut(text, range);
    if (part) [start, end] = [Math.min(start, at + part[0]), at + part[1]];
    at += text.length;
  }
  if (start >= end) return null;
  const text = texts.map((t) => t.data).join('').slice(start, end);
  start += text.length - text.trimStart().length;
  end -= text.length - text.trimEnd().length;
  return start < end ? { paragraphIndex: index, start, end, text: text.trim() } : null;
}

/** The words that are selected, when they are words of the lecture; those of the piece on which that began. */
export function selectedWords(items: readonly Item[]): Omit<Selected, 'done'> | null {
  const selection = window.getSelection();
  const words = selection?.rangeCount && !selection.isCollapsed ? (holderOf(selection.anchorNode) ?? writtenAt(selection.anchorNode)) : null;
  const item = words && items.find((i) => i.id === words.closest<HTMLElement>('.react-flow__node')?.dataset.id);
  if (!words || !item) return null;
  const range = selection!.getRangeAt(0);
  const piece = pieceOf(words);
  const chosen = textsIn(words).flatMap((text) => {
    const part = cut(text, range);
    return part ? [{ ...partOf(text, ...part, piece), at: text }] : [];
  });
  const parts = withoutBullets(chosen);
  const lines = linesOf(parts.flatMap((p) => (p.text.trim() ? p.rects : [])));

  if (item.kind === 'page') {
    const text = textOf(parts);
    if (!text || !lines.length) return null;
    return { piece: item.id, at: boundsOf(lines), copy: textOf(parts, '\n'), quote: { text, sourceId: item.sourceId, page: item.page, ...onPage(words, lines, chosen[0].at, piece) } };
  }
  if (item.kind !== 'text' && item.kind !== 'card') return null;
  const isWritten = item.kind === 'card';
  const ranges = isWritten
    ? [...words.querySelectorAll<HTMLElement>('[data-part]')].flatMap((p) => rangeIn(p, range, Number(p.dataset.part)) ?? [])
    : [...words.querySelectorAll<HTMLElement>('[data-paragraph-index]')].flatMap((p) => rangeIn(p, range) ?? []);
  if (!ranges.length) return null;
  const quote = { text: ranges.map((r) => r.text).reduce(joinLines), boxId: item.card.box.id, ranges: ranges.map(({ text: _text, ...r }) => r) };
  return {
    piece: item.id,
    // where the browser has drawn no letters, the row stands beside the card
    at: lines.length ? boundsOf(lines) : { x: 0, y: 0, w: isWritten ? item.w : 0, h: isWritten ? item.h : 0 },
    copy: ranges.map((r) => r.text).join('\n'),
    quote: isWritten ? { ...quote, written: true as const } : quote,
  };
}

/** The lines words stand on for the first time on a page, each with what it says of them. */
export function linesOnPage(words: HTMLElement, wanted: string): Array<{ text: string; rect: CropRect }> {
  const texts = textsIn(words);
  const piece = pieceOf(words);
  const parts = findWords(texts.map((t) => t.data), wanted).map(({ paragraphIndex: i, start, end }) => partOf(texts[i], start, end, piece));
  const lines = linesOf(parts.flatMap((p) => p.rects));
  const isOn = (r: Rect, line: Rect) => r.y + r.h / 2 >= line.y && r.y + r.h / 2 <= line.y + line.h && r.x < line.x + line.w && r.x + r.w > line.x;
  return lines.map((line) => ({
    text: parts.filter((p) => p.rects.some((r) => isOn(r, line))).map((p) => p.text).reduce(joinLines, ''),
    rect: { x: short(line.x / piece.w), y: short(line.y / piece.h), w: short(line.w / piece.w), h: short(line.h / piece.h) },
  }));
}

/** Where words stand for the first time on a page, or in a paragraph of it when they are there; null when nowhere. */
export function findOnPage(words: HTMLElement, wanted: string, within?: string): OnPage | null {
  const texts = textsIn(words);
  const all = texts.map((t) => t.data);
  let from = all.map(() => 0);
  let found: TextRange[] = [];
  if (within) {
    const paragraph = new Map(findWords(all, within).map((r) => [r.paragraphIndex, r]));
    from = all.map((_, i) => paragraph.get(i)?.start ?? 0);
    found = findWords(all.map((text, i) => text.slice(from[i], paragraph.get(i)?.end ?? 0)), wanted);
  }
  if (!found.length) {
    from = all.map(() => 0);
    found = findWords(all, wanted);
  }
  const piece = pieceOf(words);
  const lines = linesOf(found.flatMap(({ paragraphIndex: i, start, end }) => partOf(texts[i], from[i] + start, from[i] + end, piece).rects));
  return lines.length ? onPage(words, lines, texts[found[0].paragraphIndex], piece) : null;
}
