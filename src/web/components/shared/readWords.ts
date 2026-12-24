// The words read on a page that is a picture of words (a scan), as pdf.js text content: then pdf.js puts them over the
// picture the way it puts the words a PDF has of its own (PdfWords.tsx), and they are selected, marked and found alike.
import type { ReadLine } from '../../../shared/types';

/** The font name the words read on a page are given. */
export const READ_FONT = 'mx-read';
const FAMILY = 'sans-serif';
/** As pdf.js measures a font for the place of its words (TextLayer, DEFAULT_FONT_SIZE). */
const MEASURED_AT = 30;
/** After a word that has a space after it in what was read: the boxes of words read take in most of the space between
 * them, and a hair space fits in the gap that is left, so the word keeps its width and the words keep their space when
 * they are selected (a gap that narrow is no space to pageWords.textOf). */
const SPACE = '\u200A';

/** The page as pdf.js shows it: its size in pixels, and the point of the PDF at a pixel. */
export interface ShownPage {
  width: number;
  height: number;
  convertToPdfPoint(x: number, y: number): number[];
}

export interface ReadItem {
  str: string;
  dir: 'ltr';
  width: number;
  height: number;
  transform: number[];
  fontName: string;
  hasEOL: false;
}

let ascent: number | null = null;
/** How much of a line of the font is above where its letters stand, measured as pdf.js measures it. */
export function readFontAscent(): number {
  if (ascent !== null) return ascent;
  ascent = 0.8;
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    if (ctx) {
      ctx.font = `${MEASURED_AT}px ${FAMILY}`;
      const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = ctx.measureText('');
      if (up) ascent = up / (up + Math.abs(down));
    }
  } catch {
    /* as pdf.js does without a measure */
  }
  return ascent;
}

/**
 * Each word read on the page where it was read, as wide and as high, along its line: placed by its top, `ascent` of
 * the line above where its letters stand. A word with a space after it in what was read reaches to the next word.
 */
export function readTextContent(lines: ReadLine[], page: ShownPage, ascentShare: number) {
  const at = (fx: number, fy: number) => page.convertToPdfPoint(fx * page.width, fy * page.height);
  const items: ReadItem[] = [];
  for (const { text: said, words } of lines) {
    let from = 0;
    words.forEach(({ text, corners: c }, i) => {
      const found = said.indexOf(text, from);
      if (found >= 0) from = found + text.length;
      const next = words[i + 1];
      const spaced = found >= 0 && !!next && /\s/.test(said[from] ?? '');
      const [tl, tr, bl] = [at(c[0], c[1]), at(c[2], c[3]), at(c[4], c[5])];
      const width = Math.hypot(tr[0] - tl[0], tr[1] - tl[1]);
      const height = Math.hypot(tl[0] - bl[0], tl[1] - bl[1]);
      if (!text.trim() || !width || !height) return;
      const along = [(tr[0] - tl[0]) / width, (tr[1] - tl[1]) / width];
      const up = [(tl[0] - bl[0]) / height, (tl[1] - bl[1]) / height];
      const origin = [tl[0] - ascentShare * height * up[0], tl[1] - ascentShare * height * up[1]];
      const toNext = spaced ? (([x, y]) => (x - tl[0]) * along[0] + (y - tl[1]) * along[1])(at(next.corners[0], next.corners[1])) : 0;
      items.push({
        str: spaced ? text + SPACE : text,
        dir: 'ltr',
        width: Math.max(width, toNext),
        height,
        transform: [height * along[0], height * along[1], height * up[0], height * up[1], origin[0], origin[1]],
        fontName: READ_FONT,
        hasEOL: false,
      });
    });
  }
  return { items, styles: { [READ_FONT]: { fontFamily: FAMILY, ascent: ascentShare, descent: ascentShare - 1, vertical: false } }, lang: null };
}
