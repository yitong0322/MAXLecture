// What the model gets to read of the lecture for a question or an interactive figure: the card it stands under with the
// words of the original behind it, or the page it was made for.
import type { StorageAdapter } from '../../shared/adapters';
import { isOnPage } from '../../shared/cardText';
import { cardOnPage, cardsOf, outlineOf } from '../../shared/outline';
import type { FoldBox, InteractiveBox, PageRange, QABox, WorkspaceSnapshot } from '../../shared/types';

type Originals = Pick<StorageAdapter, 'getParsedDocument'>;

async function wordsOn(storage: Originals, sourceId: string, [first, last]: PageRange): Promise<string[]> {
  const on = (page: number | null) => page != null && first <= page && page <= last;
  return (await storage.getParsedDocument(sourceId))?.paragraphs.filter((p) => on(p.pageNumber)).map((p) => p.text) ?? [];
}

async function cardMaterial(storage: Originals, { payload: { title, levels, paragraphs, sourceId, pages } }: FoldBox): Promise<string> {
  const words = !paragraphs.length && sourceId && pages ? await wordsOn(storage, sourceId, pages) : paragraphs.map((p) => p.text);
  return [title, levels.takeaway, ...levels.key.map((k) => `- ${k}`), ...words].filter(Boolean).join('\n');
}

async function pageMaterial(storage: Originals, snapshot: WorkspaceSnapshot, sourceId: string, page: number): Promise<string> {
  const file = snapshot.sources.find((s) => s.id === sourceId)?.title;
  const card = cardOnPage(cardsOf(outlineOf(snapshot)), sourceId, page)?.box.payload;
  const section = card && `In the section "${card.title}"${card.levels.takeaway ? `: ${card.levels.takeaway}` : ''}`;
  return [`Page ${page}${file ? ` of "${file}"` : ''}`, section, ...(await wordsOn(storage, sourceId, [page, page]))].filter(Boolean).join('\n');
}

/** Where its words are; else where it stands now; where it was made only when it stands nowhere. */
export async function materialFor(storage: Originals, snapshot: WorkspaceSnapshot, box: QABox | InteractiveBox): Promise<string> {
  const card = (id: string | null | undefined) => snapshot.boxes.find((b): b is FoldBox => b.id === id && b.type === 'fold');
  const quote = box.type === 'qa' ? box.payload.quote : undefined;
  const home = card(box.homeId);
  const page = quote && isOnPage(quote) ? quote : home ? null : box.page;
  if (page) return pageMaterial(storage, snapshot, page.sourceId, page.page);
  const about = home ?? card(box.type === 'qa' ? quote && !isOnPage(quote) ? quote.boxId : null : box.payload.contextBoxId);
  return about ? cardMaterial(storage, about) : '';
}
