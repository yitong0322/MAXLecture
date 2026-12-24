// Full-text search over every block of the document, the original words of the cards included, whatever the view shows
// of them. Pure function; the GlobalSearchModal renders the hits.
import { isOnPage } from '../../shared/cardText';
import type { CanvasBox, Quote, SearchField, SearchHit } from '../../shared/types';

const FIELD_SCORE: Record<SearchField, number> = {
  title: 10,
  takeaway: 7,
  key: 6,
  full: 4,
  note: 6,
  qa: 5,
  link: 5,
  caption: 5,
  interactive: 5,
  highlight: 5,
  underline: 5,
};

const SNIPPET_RADIUS = 28;

export function normalizeQuery(query: string): string {
  return query.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** On one line, without the signs a PDF has no letter for (they come out of it as codes for private use). */
const flatten = (text: string): string => text.replace(/[\uE000-\uF8FF]/g, '').replace(/\s+/g, ' ');

/** A formula in Markdown. */
export const FORMULA = /\$\$[^$]+\$\$|\$[^$\n]+\$/g;

/** A short excerpt around a match, with ellipses where it is cut; never in the middle of a formula. */
function excerpt(flat: string, at: number, length: number): string {
  let start = Math.max(0, at - SNIPPET_RADIUS);
  let end = Math.min(flat.length, at + length + SNIPPET_RADIUS);
  for (const { 0: formula, index } of flat.matchAll(FORMULA)) {
    if (index < start && start < index + formula.length) start = index;
    if (index < end && end < index + formula.length) end = index + formula.length;
  }
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

interface Candidate {
  field: SearchField;
  text: string;
  paragraphIndex: number | null;
  pageNumber: number | null;
}

function candidatesOf(box: CanvasBox): Candidate[] {
  const c = (field: SearchField, text: string | null | undefined, paragraphIndex: number | null = null, pageNumber: number | null = null): Candidate[] =>
    text ? [{ field, text, paragraphIndex, pageNumber }] : [];
  const about = (field: SearchField, quote: Quote | undefined) => (quote ? c(field, quote.text, null, isOnPage(quote) ? quote.page : null) : []);
  switch (box.type) {
    case 'fold': {
      const p = box.payload;
      return [
        ...c('title', p.title),
        ...c('takeaway', p.levels.takeaway),
        ...c('key', p.levels.key.join('\n')),
        ...p.paragraphs.flatMap((para, i) => c('full', para.text, i, para.pageNumber)),
      ];
    }
    case 'note':
      return [...c('note', box.payload.markdownContent), ...about('note', box.payload.quote), ...c('note', box.payload.tags.map((t) => `#${t}`).join(' '))];
    case 'qa':
      return [
        ...about('qa', box.payload.quote),
        ...box.payload.messages.flatMap((m) => c('qa', m.content)),
        ...c('qa', box.payload.foldSummary),
      ];
    case 'link':
      return [
        ...c('title', box.payload.title),
        ...c('link', box.payload.url),
        ...c('link', box.payload.description),
        ...box.payload.timestamps.flatMap((t) => c('link', t.note)),
      ];
    case 'source':
      return c('caption', box.payload.caption);
    case 'interactive':
      return [...c('title', box.payload.title), ...c('interactive', box.payload.prompt)];
    case 'highlight':
      return about(box.payload.style ?? 'highlight', box.payload.quote);
  }
}

/**
 * Case-insensitive substring search across everything that is written in the document.
 * One hit per matching field (per paragraph for `full`), best score first; ties keep canvas order.
 */
export function searchWorkspaceBoxes(boxes: CanvasBox[], query: string): SearchHit[] {
  const q = normalizeQuery(query);
  if (!q) return [];
  const hits: (SearchHit & { order: number })[] = [];
  let order = 0;
  for (const box of boxes) {
    for (const cand of candidatesOf(box)) {
      const flat = flatten(cand.text);
      const hay = flat.toLowerCase();
      const at = hay.indexOf(q);
      if (at < 0) continue;
      const exact = hay === q ? 3 : 0;
      const prefix = at === 0 ? 1 : 0;
      hits.push({
        boxId: box.id,
        boxType: box.type,
        field: cand.field,
        paragraphIndex: cand.paragraphIndex,
        pageNumber: cand.pageNumber,
        snippet: excerpt(flat, at, q.length),
        score: FIELD_SCORE[cand.field] + exact + prefix,
        order: order++,
      });
    }
  }
  hits.sort((a, b) => b.score - a.score || a.order - b.order);
  return hits.map(({ order: _order, ...hit }) => hit);
}
