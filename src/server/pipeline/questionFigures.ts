// Which question of a paper each figure goes to: by where it stands among the words, not by which question has most of the
// page as in a lecture. What is on no question's page (a cover, the formulas at the end, answers put behind the
// paper) goes to no card.
import type { DocumentParserAdapter } from '../../shared/adapters';
import type { FoldParagraph, ParsedDocument, ParsedImage, PlacedWords, SourceDocument } from '../../shared/types';
import { boxOfCorners } from '../parser/scans';

export type PageWords = ReadonlyMap<number, PlacedWords[]>;

/** The words on the pages that have figures, in the order they are read. */
export async function wordsByFigures(source: SourceDocument | null, doc: ParsedDocument, parser: DocumentParserAdapter | undefined): Promise<PageWords> {
  const pages = [...new Set(doc.images.map((f) => f.pageNumber))];
  const words = new Map<number, PlacedWords[]>();
  if (!pages.length) return words;
  if (parser?.wordsOn && source?.storagePath) {
    try {
      for (const [page, own] of await parser.wordsOn(source.storagePath, source.mimeType, pages)) words.set(page, own);
    } catch {
      /* the original is gone or cannot be read: the figures go by how much text a question has on their page */
    }
  }
  for (const s of doc.scanned ?? []) if (s.read && pages.includes(s.page)) words.set(s.page, [...(words.get(s.page) ?? []), ...s.read.lines.map((l) => ({ text: l.text, ...boxOfCorners(l.corners) }))]);
  return words;
}

/** Words as they are compared: spaces differ between the page and a card. */
const bare = (text: string) => text.normalize('NFKC').replace(/\s+/g, '');
/** A shorter piece than this may stand on a page more than once. */
const PIECE = 24;
const SHORTEST = 6;

/** Which card each of the words on a page is in, -1 for none. */
function cardsOf(words: PlacedWords[], cards: FoldParagraph[][]): number[] {
  let page = '';
  const spans = words.map((w) => [page.length, (page += bare(w.text)).length]);
  const card = new Array<number>(page.length).fill(-1);
  const take = (from: number, to: number, c: number) => { for (let i = from; i < to; i++) if (card[i] < 0) card[i] = c; };
  cards.forEach((paragraphs, c) => {
    for (const p of paragraphs) {
      const text = bare(p.text);
      if (!text) continue;
      let from = page.indexOf(text);
      while (from >= 0 && card[from] >= 0) from = page.indexOf(text, from + 1);
      if (from >= 0) take(from, from + text.length, c);
      // the page has it in another order, or the user changed it: piece by piece
      else for (let at = 0; text.length - at >= SHORTEST; ) {
        const i = page.indexOf(text.slice(at, at + PIECE));
        let n = PIECE;
        if (i >= 0) while (at + n < text.length && page[i + n] === text[at + n]) n++;
        if (i >= 0) take(i, i + Math.min(n, text.length - at), c);
        at += i >= 0 ? n : SHORTEST;
      }
    }
  });
  return spans.map(([from, to]) => {
    const n = new Map<number, number>();
    for (let i = from; i < to; i++) n.set(card[i], (n.get(card[i]) ?? 0) + 1);
    return [...n].reduce((most, one) => (one[1] > most[1] ? one : most), [-1, 0])[0];
  });
}

/** A figure with this many letters of questions in it is a part of the page cut out with its words, not a drawing with labels. */
const WORDY = 50;
/** The last line above a figure may reach a little into it (part of the page). */
const REACH = 0.02;

/** The card a figure on a page shared by several goes to: the one most of the words in it are of, when there are
 * sentences in it; else the one whose words stand right above it. Null when the words do not say. */
function byPlace({ crop }: ParsedImage, words: PlacedWords[], cards: number[]): number | null {
  const letters = new Map<number, number>();
  let above: { card: number; y: number } | null = null;
  words.forEach((w, i) => {
    const card = cards[i];
    if (card < 0) return;
    const [x, y] = [w.x + w.w / 2, w.y + w.h / 2];
    if (x > crop.x && x < crop.x + crop.w && y > crop.y && y < crop.y + crop.h) letters.set(card, (letters.get(card) ?? 0) + bare(w.text).length);
    else if (y < crop.y + Math.min(REACH, crop.h / 4) && y >= (above?.y ?? 0)) above = { card, y };
  });
  const most = [...letters].sort((a, b) => b[1] - a[1])[0];
  if (above && [...letters.values()].reduce((sum, n) => sum + n, 0) < WORDY) return (above as { card: number }).card;
  return most?.[0] ?? (above as { card: number } | null)?.card ?? null;
}

const LABEL = /\b(?:Figure|Fig\.?)\s*(Q?\d+(?:\.\d+)?(?:\s?\([a-z]\))?)/gi;
const labelsIn = (text: string) => [...text.matchAll(LABEL)].map((m) => m[1].toLowerCase().replace(/\s/g, ''));

/** One list of figures per question. `cards`: the paragraphs of each, in the order of the paper. */
export function assignQuestionFigures(figures: ParsedImage[], cards: FoldParagraph[][], words: PageWords = new Map()): ParsedImage[][] {
  const out: ParsedImage[][] = cards.map(() => []);
  const lettersOn = (card: number, page: number) => cards[card].reduce((n, p) => n + (p.pageNumber === page ? p.text.length : 0), 0);
  const cardsOn = (page: number) => cards.flatMap((c, i) => (c.some((p) => p.pageNumber === page) ? [i] : []));
  const owners = new Map<number, number[]>();
  const pages = cards.flatMap((c) => c.flatMap((p) => p.pageNumber ?? []));
  const lastPage = Math.max(0, ...pages);
  for (const f of figures) {
    const page = f.pageNumber;
    const on = cardsOn(page);
    let card: number | null = null;
    if (on.length === 1) card = on[0];
    else if (on.length) {
      const placed = words.get(page) ?? [];
      if (!owners.has(page)) owners.set(page, cardsOf(placed, cards.map((c) => c.filter((p) => p.pageNumber === page))));
      card = byPlace(f, placed, owners.get(page)!) ?? on.reduce((most, c) => (lettersOn(c, page) > lettersOn(most, page) ? c : most));
    } else {
      // a page of its own between those of the questions goes on with the question before it
      const before = Math.max(0, ...pages.filter((p) => p < page));
      if (before && page < lastPage) card = cardsOn(before).at(-1)!;
      // one behind the paper only when it has the name of a figure a question speaks of, and nothing else to say
      else if (before) {
        const text = (words.get(page) ?? []).map((w) => w.text).join(' ');
        const labels = labelsIn(text);
        const named = bare(text).length < 200 ? cards.findIndex((c) => c.some((p) => labelsIn(p.text).some((l) => labels.includes(l)))) : -1;
        if (named >= 0) card = named;
      }
    }
    if (card !== null) out[card].push(f);
  }
  return out;
}
