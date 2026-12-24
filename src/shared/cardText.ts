// What the model wrote on a card, and the original words of the card with what the user marked in them: for the app where
// the original has no pages, and for the export.
import { formulasIn, type Formula } from './formulas';
import type { CanvasBox, CardWriting, ColorFamily, FoldBox, FoldBoxPayload, FoldLevelsText, MarkStyle, PageQuote, Quote, TextQuote, TextRange } from './types';
import { findWords } from './words';

/** A card with what the model wrote for it. The rest of it stays as it is by now. */
export const written = (card: FoldBoxPayload, writing: CardWriting): FoldBoxPayload => ({ ...card, errorMessage: undefined, ...writing });

/** How a text is spaced, set and ended is no difference; a sign in a formula is. */
const bare = (text: string) => text.toLowerCase().replace(/[\s*`$，。；：、！？,;:!?"'“”‘’]|\.(?!\d)/g, '');

/** A card says nothing twice: a point that is in the sentence above it already, or in a point before it, is left out. */
export function withoutRepeats(levels: FoldLevelsText, stays: (point: string) => boolean = () => false): FoldLevelsText {
  const said = [bare(levels.takeaway)];
  const key = levels.key.filter((point) => {
    const text = bare(point);
    const isNew = !said.some((s) => s.includes(text));
    if (isNew) said.push(text);
    return isNew || stays(point);
  });
  return key.length === levels.key.length ? levels : { ...levels, key };
}

/** Something that is about words: a highlight in its colour, a note in that of the note; a question gives them none. */
export interface Marked {
  id: string;
  quote: Quote;
  color: ColorFamily | null;
  /** Of a highlight: whether it is one, or a line under the words. */
  style?: MarkStyle;
}

export const markedIn = (boxes: readonly CanvasBox[]): Marked[] =>
  boxes.flatMap((b): Marked[] => {
    if (b.type === 'highlight') return [{ id: b.id, quote: b.payload.quote, color: b.payload.color, style: b.payload.style ?? 'highlight' }];
    if ((b.type !== 'note' && b.type !== 'qa') || !b.payload.quote) return [];
    return [{ id: b.id, quote: b.payload.quote, color: b.type === 'note' ? b.payload.colorTheme : null }];
  });

export const isOnPage = (quote: Quote): quote is PageQuote => 'page' in quote;

/** Words of what a card says, not of its original. */
export const isWritten = (quote: Quote): quote is TextQuote & { written: true } => !isOnPage(quote) && quote.written === true;

/** What a card says, in the order of the paragraphs of words marked in it: its sentence, then its points. */
export const writtenOf = (levels: FoldLevelsText): string[] => [levels.takeaway, ...levels.key];

/** Where marked words of what a card says are in `texts` (writtenOf, as they are shown): where they were marked while the
 * words there are still the same, else where they stand first now; nowhere when they are gone. */
export function findWritten(texts: readonly string[], quote: TextQuote): TextRange[] {
  const there = quote.ranges.map(({ paragraphIndex: i, start, end }) => texts[i]?.slice(start, end) ?? '').join('');
  const same = quote.ranges.length > 0 && quote.ranges.every((r) => r.end <= (texts[r.paragraphIndex]?.length ?? -1)) && findWords([there], quote.text).length > 0 && findWords([quote.text], there).length > 0;
  return same ? quote.ranges : findWords(texts, quote.text);
}

/** Markdown as it reads: without the signs that set it, nor where a link goes. */
const unset = (text: string) => text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~$\\^{}#>|]/g, '');

/** Whether marked words of what a card says are no longer in it, since it was written anew or edited. */
export const isLost = (levels: FoldLevelsText, quote: Quote): boolean =>
  isWritten(quote) && findWords(writtenOf(levels).map(unset), unset(quote.text)).length === 0;

/** Where words are in the original words of a card; nowhere when they are not among them. */
export function rangesIn({ id, payload: { sourceId, paragraphs } }: FoldBox, quote: Quote): TextRange[] {
  if (isOnPage(quote)) {
    const page = paragraphs.flatMap((p, i) => (quote.sourceId === sourceId && p.pageNumber === quote.page ? [i] : []));
    return findWords(page.map((i) => paragraphs[i].text), quote.text).map((r) => ({ ...r, paragraphIndex: page[r.paragraphIndex] }));
  }
  if (quote.boxId !== id || quote.written) return [];
  return quote.ranges.flatMap((r) => {
    const end = Math.min(r.end, paragraphs[r.paragraphIndex]?.text.length ?? 0);
    return r.start < end ? [{ ...r, end }] : [];
  });
}

/** The number in front of a heading, which the name of a section often leaves out. */
const NUMBER = /^\s*(?:第\s*[\d一二三四五六七八九十百]+\s*[章节讲课]|(?:chapter|section|lecture|part)\s+\d+|\d{1,2}(?:\.\d+)*(?=[.、)）:：\s])|[一二三四五六七八九十]+(?=[、.．]))/i;
const named = (heading: string) => bare(heading.replace(/[#*_]/g, '').replace(NUMBER, '').replace(/^[\s.、)）:：．]+/, ''));

/** Which paragraphs of the original of a card only say again, before anything else, the names that stand `above` it.
 * `file`: the title of the file, which may stand in between. The text itself stays as it is: what is marked in it goes by
 * its places. */
export function headingsAgain({ payload: { paragraphs } }: FoldBox, above: readonly string[], file: string): number[] {
  const names = new Set(above.map(named).filter(Boolean));
  const again: number[] = [];
  for (const [i, { text, pageNumber }] of paragraphs.entries()) {
    const heading = named(text);
    if (pageNumber !== null) break;
    if (names.has(heading)) again.push(i);
    else if (heading !== named(file)) break;
  }
  return again.length < paragraphs.length ? again : [];
}

/** Some of the words, or a formula as it is written. */
export interface TextPiece {
  text: string;
  /** Where it begins in its paragraph. */
  start: number;
  formula?: Formula;
}

export interface TextPart extends TextPiece {
  marks: Marked[];
  /** Its words and its formulas, one after the other. */
  pieces: TextPiece[];
}

export interface MarkedParagraph {
  index: number;
  pageNumber: number | null;
  parts: TextPart[];
}

function piecesOf(text: string, start: number, end: number, formulas: readonly Formula[]): TextPiece[] {
  const pieces: TextPiece[] = [];
  let at = start;
  const upTo = (to: number) => at < to && pieces.push({ text: text.slice(at, to), start: at });
  for (const formula of formulas.filter((f) => f.start >= start && f.end <= end)) {
    upTo(formula.start);
    pieces.push({ text: text.slice(formula.start, formula.end), start: formula.start, formula });
    at = formula.end;
  }
  upTo(end);
  return pieces;
}

/** Words that stand alone, as they are said again. */
export const piecesIn = (text: string): TextPiece[] => piecesOf(text, 0, text.length, formulasIn(text));

/** The paragraphs of a card, cut where what is marked begins and ends; a formula is never cut, all of it is marked.
 * Only a text without pages has formulas: on a page they are drawn, and a dollar is a dollar. */
export function paragraphsOf(card: FoldBox, marked: readonly Marked[]): MarkedParagraph[] {
  const ranges = marked.flatMap((mark) => rangesIn(card, mark.quote).map((r) => ({ ...r, mark })));
  return card.payload.paragraphs.map(({ text, pageNumber }, index) => {
    const formulas = pageNumber === null ? formulasIn(text) : [];
    const around = (at: number) => formulas.find((f) => f.start < at && at < f.end);
    const here = ranges.filter((r) => r.paragraphIndex === index).map((r) => ({ ...r, start: around(r.start)?.start ?? r.start, end: around(r.end)?.end ?? r.end }));
    const cuts = [...new Set([0, ...here.flatMap((r) => [r.start, r.end])])].filter((at) => at === 0 || at < text.length).sort((a, b) => a - b);
    const parts = cuts.map((start, i) => ({
      text: text.slice(start, cuts[i + 1]),
      start,
      pieces: piecesOf(text, start, cuts[i + 1] ?? text.length, formulas),
      marks: here.filter((r) => r.start <= start && start < r.end).map((r) => r.mark),
    }));
    return { index, pageNumber, parts };
  });
}
