// The paragraphs of one page of a PDF from its lines: lines close together are one paragraph, a gap, a line that goes up
// (the next column) or a change of size starts another; a line in larger letters is a heading. For the words a PDF has
// of its own (localDocumentParser) and for those read off a page that is a picture (scans).
import type { ParsedParagraph } from '../../shared/types';
import { joinLines } from '../../shared/words';

/** A line in reading order: `y` as a PDF measures it (upwards, so a line further down has a lower y), its letters' size. */
export interface Line {
  text: string;
  y: number;
  fontSize: number;
}

export const normalizeSpace = (s: string) => s.replace(/\u00A0/g, ' ').replace(/[ \t]+/g, ' ').trim();

export function quantile(values: number[], q: number): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((s.length - 1) * q))];
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function paragraphsOfLines(lines: Line[], pageNumber: number): ParsedParagraph[] {
  if (!lines.length) return [];
  const paragraphs: ParsedParagraph[] = [];
  const gaps = lines.slice(1).map((l, i) => lines[i].y - l.y).filter((g) => g > 0);
  // The normal line pitch is the low end of the gaps (blank lines and paragraph breaks are the larger ones).
  const lineGap = quantile(gaps, 0.25) || median(lines.map((l) => l.fontSize)) * 1.2 || 14;
  const bodySize = median(lines.map((l) => l.fontSize)) || 12;

  let current: Line[] = [];
  const flush = () => {
    if (!current.length) return;
    const text = normalizeSpace(current.reduce((acc, l) => joinLines(acc, l.text), ''));
    if (text) {
      const size = Math.max(...current.map((l) => l.fontSize));
      const heading = size >= bodySize * 1.25 && text.length <= 120;
      paragraphs.push({ index: 0, text, pageNumber, ...(heading ? { headingLevel: size >= bodySize * 1.6 ? 1 : 2 } : {}) });
    }
    current = [];
  };
  lines.forEach((line, i) => {
    if (i > 0) {
      const prev = lines[i - 1];
      const gap = prev.y - line.y;
      const sizeChange = Math.abs(line.fontSize - prev.fontSize) > Math.max(1, bodySize * 0.15);
      if (gap > lineGap * 1.5 || gap < 0 || sizeChange) flush();
    }
    current.push(line);
  });
  flush();
  return paragraphs;
}
