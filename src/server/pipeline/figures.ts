// Which card of a lecture each figure of the original goes to (for a paper: questionFigures.ts), and figures for documents
// imported before they were looked for, or before those of a paper went to the question they stand by.
import type { DocumentParserAdapter, StorageAdapter } from '../../shared/adapters';
import type { CanvasBox, FoldParagraph, ParsedDocument, ParsedImage, SourceKind, WorkspaceSnapshot } from '../../shared/types';
import { DECK_FIGURES } from '../parser/pptx';
import { assignQuestionFigures, wordsByFigures } from './questionFigures';

/** Figures were looked for as they are now: a deck read before drawings were looked for is looked at again. */
const foundAsNow = (parsed: ParsedDocument, kind: SourceKind) => !!parsed.figuresFound && (kind !== 'pptx' || (parsed.figuresVersion ?? 1) >= DECK_FIGURES);

/** One list of figures per card. A figure goes to one card only: the one with the most text from its page. A page
 * with no text in any card (a slide that is only a picture) goes with the nearest page before it. */
export function assignFigures(figures: ParsedImage[], cards: FoldParagraph[][]): ParsedImage[][] {
  const out: ParsedImage[][] = cards.map(() => []);
  const ownerOf = new Map<number, { card: number; chars: number }>();
  cards.forEach((paragraphs, card) => {
    const chars = new Map<number, number>();
    for (const p of paragraphs) if (p.pageNumber != null) chars.set(p.pageNumber, (chars.get(p.pageNumber) ?? 0) + p.text.length);
    for (const [page, n] of chars) if (n > (ownerOf.get(page)?.chars ?? -1)) ownerOf.set(page, { card, chars: n });
  });
  const pages = [...ownerOf.keys()].sort((a, b) => a - b);
  if (!pages.length) return out;
  for (const f of figures) {
    const page = pages.filter((p) => p <= f.pageNumber).pop() ?? pages[0];
    out[ownerOf.get(page)!.card].push(f);
  }
  return out;
}

/** Looks for the figures of sources read before that was done, and gives them to their cards; those of a paper that went
 * by the rule for lectures go to their questions. Returns the snapshot to
 * send. Anything that goes wrong leaves the document as it was: figures are never a reason not to open it. */
export async function addMissingFigures(snapshot: WorkspaceSnapshot, storage: StorageAdapter, parser: DocumentParserAdapter | undefined): Promise<WorkspaceSnapshot> {
  if (!parser?.findFigures) return snapshot;
  let boxes = snapshot.boxes;
  for (const { id } of snapshot.sources) {
    try {
      const source = await storage.getSourceDocument(id);
      if (!source?.storagePath || (source.kind !== 'pdf' && source.kind !== 'pptx')) continue;
      const parsed = await storage.getParsedDocument(id);
      if (!parsed) continue;
      const cards = boxes.flatMap((b) => (b.type === 'fold' && b.payload.sourceId === id ? [b] : []));
      const isPaper = cards.some((c) => c.payload.question);
      const found = foundAsNow(parsed, source.kind);
      if (found && (!isPaper || parsed.figuresPlaced)) continue;
      const images = found ? parsed.images : await parser.findFigures(source.storagePath, source.mimeType);
      const paragraphs = cards.map((c) => c.payload.paragraphs);
      const given = isPaper ? assignQuestionFigures(images, paragraphs, await wordsByFigures(source, { ...parsed, images }, parser)) : assignFigures(images, paragraphs);
      // the figures found now take the place of those found before
      const figuresOf = new Map(cards.flatMap((c, i) => (given[i].length || c.payload.figures?.length ? [[c.id, given[i]] as const] : [])));
      const withFigures = (b: CanvasBox): CanvasBox => {
        if (b.type !== 'fold' || !figuresOf.has(b.id)) return b;
        const figures = figuresOf.get(b.id)!;
        const { figures: _old, ...payload } = b.payload;
        return { ...b, payload: figures.length ? { ...payload, figures } : payload };
      };
      for (const boxId of figuresOf.keys()) await storage.updateBox(snapshot.workspace.id, boxId, withFigures);
      await storage.saveParsedDocument(id, { ...parsed, images, figuresFound: true, ...(source.kind === 'pptx' ? { figuresVersion: DECK_FIGURES } : {}), ...(isPaper ? { figuresPlaced: true as const } : {}) });
      if (figuresOf.size) boxes = boxes.map(withFigures);
    } catch {
      /* the original is gone or cannot be read */
    }
  }
  return boxes === snapshot.boxes ? snapshot : { ...snapshot, boxes };
}
