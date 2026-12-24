// Pages of a PDF that are pictures of words (scans): which they are, and how what is read on them joins the document.
// The reading itself is done by a PageReaderAdapter (./visionReader.ts) in the first step of the import.
import { looksScanned } from '../../shared/scans';
import type { Corners, CropRect, ParsedDocument, ParsedImage, ParsedParagraph, ReadLine, ScannedPage, Size } from '../../shared/types';
import type { PageContent } from './pdfFigures';
import { paragraphsOfLines, type Line } from './pdfLines';

/** Of a line that stands on words the page has of its own at least this share is taken for them, and left out. */
const ON_OWN = 0.5;
/** A picture over this share of a page that is read is the page itself, not a figure on it. */
const WHOLE_PAGE = 0.7;

/** The same words on this part of the pages, and on two at least, are a stamp (a library's notice, a footer): they say
 * nothing about whether a page has words of its own. A paper may be stamped and the answers put behind it not. */
const STAMP_SHARE = 0.2;

const round = (v: number) => Math.round(v * 1e4) / 1e4;

/** Some words of a page as they are compared with those of others: a page number differs from page to page. */
const sameWords = (str = '') => str.replace(/\s+/g, ' ').trim().replace(/\d+/g, '#');

function stampsOf(pages: PageContent[]): Set<string> {
  const on = new Map<string, number>();
  for (const p of pages) for (const words of new Set(p.text.map((t) => sameWords(t.str)))) on.set(words, (on.get(words) ?? 0) + 1);
  const many = Math.max(2, STAMP_SHARE * pages.length);
  return new Set([...on].filter(([, n]) => n >= many).map(([words]) => words));
}

/** Pictures cover most of the page: one, or the strips some scanners cut a page into. */
function isPicture(p: PageContent): boolean {
  const area = [...(p.placed ?? p.images), ...(p.unread ?? [])].reduce((sum, b) => sum + b.w * b.h, 0);
  return area >= WHOLE_PAGE * p.W * p.H;
}

/**
 * The pages to read: those with (almost) no words of their own and something drawn on them, a picture or lines, which
 * may be words. A page that could not be looked at is read too; a page with nothing on it is not. On a page that is a
 * picture all over, words that stand on most pages of the file are not its own.
 * `text(n)`: the words page n has of its own.
 */
export function scannedPagesOf(pages: PageContent[], text: (n: number) => string, pageCount: number): ScannedPage[] {
  const byNumber = new Map(pages.map((p) => [p.n, p]));
  const stamps = stampsOf(pages);
  const scanned: ScannedPage[] = [];
  for (let n = 1; n <= pageCount; n++) {
    const p = byNumber.get(n);
    const isStamped = () => !!p && isPicture(p) && looksScanned(p.text.filter((t) => !stamps.has(sameWords(t.str))).map((t) => t.str).join(''));
    if (!looksScanned(text(n)) && !isStamped()) continue;
    if (p && !p.images.length && !p.paths.length && !p.unread?.length) continue;
    const own = (p?.text ?? []).map((t) => ({ x: round(t.x / p!.W), y: round(t.y / p!.H), w: round(t.w / p!.W), h: round(t.h / p!.H) }));
    scanned.push({ page: n, own });
  }
  return scanned;
}

/** The figures, without a picture that is most of a page to be read: that picture is the page. */
export function figuresBesideScans(images: ParsedImage[], scanned: ScannedPage[]): ParsedImage[] {
  const read = new Set(scanned.map((s) => s.page));
  return images.filter((i) => !(i.pageNumber != null && read.has(i.pageNumber) && i.crop && i.crop.w * i.crop.h > WHOLE_PAGE));
}

/** The box around a line or a word: its corners as fractions of the page. */
export function boxOfCorners(c: Corners): CropRect {
  // the fourth corner is the second and the third less the first
  const xs = [c[0], c[2], c[4], c[2] + c[4] - c[0]];
  const ys = [c[1], c[3], c[5], c[3] + c[5] - c[1]];
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

const overlap = (a: CropRect, b: CropRect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** The lines read on a page without those that stand on words it has of its own (they are in the document already). */
export function withoutOwn(lines: ReadLine[], own: CropRect[]): ReadLine[] {
  if (!own.length) return lines;
  return lines.filter((line) => {
    const box = boxOfCorners(line.corners);
    const area = box.w * box.h;
    const covered = own.reduce((sum, o) => sum + overlap(box, o), 0);
    return !(area > 0 && covered >= ON_OWN * area);
  });
}

/** The paragraphs of what was read on a page, the way its lines run: sideways on a page that was scanned sideways. */
export function paragraphsOfRead(read: { size: Size; lines: ReadLine[] }, pageNumber: number): ParsedParagraph[] {
  const { w, h } = read.size;
  const at = (c: Corners, i: number): [number, number] => [c[i] * w, c[i + 1] * h];
  // the way the lines run, on the whole, in points
  let dx = 0;
  let dy = 0;
  for (const { corners } of read.lines) {
    const [x0, y0] = at(corners, 0);
    const [x1, y1] = at(corners, 2);
    dx += x1 - x0;
    dy += y1 - y0;
  }
  const along = Math.hypot(dx, dy);
  if (!along) return [];
  // down the lines: a quarter turn on from the way they run (y goes down the page)
  const [downX, downY] = [-dy / along, dx / along];
  const lines: Line[] = read.lines
    .filter((l) => l.text.trim())
    .map(({ text, corners }) => {
      const [x0, y0] = at(corners, 0);
      const [x2, y2] = at(corners, 4);
      // as a PDF measures it: upwards, so a line further down has a lower y
      return { text: text.trim(), y: -(x0 * downX + y0 * downY), fontSize: Math.hypot(x2 - x0, y2 - y0) };
    });
  return paragraphsOfLines(lines, pageNumber).map((p) => ({ ...p, recognized: true as const }));
}

/**
 * The document with what was read on its pages among its paragraphs: in the order of the pages, after the words a page
 * has of its own, all numbered again. What was read before is replaced, so this may be done again.
 */
export function withScansRead(doc: ParsedDocument): ParsedDocument {
  const read = new Map<number, ParsedParagraph[]>();
  for (const s of doc.scanned ?? []) if (s.read) read.set(s.page, paragraphsOfRead(s.read, s.page));
  const own = doc.paragraphs.filter((p) => !p.recognized);
  const out: ParsedParagraph[] = [];
  const pages = [...read.keys()].sort((a, b) => a - b);
  let next = 0;
  const addUpTo = (page: number) => {
    while (next < pages.length && pages[next] <= page) out.push(...read.get(pages[next++])!);
  };
  own.forEach((p, i) => {
    // what was read on the pages before this paragraph's page, and on its own page once its words are all there
    if (p.pageNumber != null) {
      addUpTo(p.pageNumber - 1);
      out.push(p);
      if (own[i + 1]?.pageNumber !== p.pageNumber) addUpTo(p.pageNumber);
    } else out.push(p);
  });
  addUpTo(Infinity);
  return { ...doc, paragraphs: out.map((p, index) => ({ ...p, index })) };
}
