import { describe, expect, it } from 'vitest';
import { materialFor } from '../../src/server/pipeline/material';
import { createBox, createWorkspace, emptySnapshot } from '../../src/shared/factories';
import type { FoldBoxPayload, ParsedDocument, WorkspaceSnapshot } from '../../src/shared/types';
import { InMemoryStorageAdapter } from '../helpers';

const PAGES: [page: number, text: string][] = [[1, '封面'], [2, '梯度'], [2, '梯度大的地方是边'], [3, '角点'], [5, '参考文献']];
const parsed: ParsedDocument = { title: 'x', kind: 'pdf', images: [], pageCount: 5, paragraphs: PAGES.map(([pageNumber, text], index) => ({ index, text, pageNumber })) };

const card = (id: string, title: string, payload: Partial<FoldBoxPayload>) =>
  createBox({ type: 'fold', workspaceId: 'ws', id, payload: { title, sourceId: 'src', levels: { takeaway: `${title}的一句话`, key: [`${title}的要点`] }, ...payload } });
const paragraphs = (...of: number[]) => of.map((i) => ({ sourceParagraphIndex: i, text: PAGES[i][1], pageNumber: PAGES[i][0] }));

/** What a question or a figure that stands `at` a place is about. */
async function at(place: { homeId?: string; page?: number; anchor?: string; context?: string }): Promise<string> {
  const storage = new InMemoryStorageAdapter();
  await storage.saveParsedDocument('src', parsed);
  const snapshot: WorkspaceSnapshot = {
    ...emptySnapshot(createWorkspace('M', 'ws')),
    sources: [{ id: 'src', workspaceId: 'ws', kind: 'pdf', title: 'lecture.pdf', storagePath: '', pageCount: 5, createdAt: '' } as WorkspaceSnapshot['sources'][number]],
    boxes: [card('edges', '边', { paragraphs: paragraphs(1, 2) }), card('corners', '角点', { paragraphs: paragraphs(3) }), card('mine', '我的卡', { pages: [2, 3] })],
  };
  const where = { workspaceId: 'ws', homeId: place.homeId ?? null, page: place.page ? { sourceId: 'src', page: place.page, y: 0.5 } : null };
  return materialFor(storage, snapshot, place.context ? createBox({ type: 'interactive', ...where, payload: { contextBoxId: place.context } }) : createBox({ type: 'qa', ...where, payload: place.anchor ? { quote: { text: '梯度', boxId: place.anchor, ranges: [] } } : {} }));
}

describe('what a question or a figure is about', () => {
  it('a card: what it says, and the words of the original behind it', async () => {
    const material = await at({ homeId: 'edges' });
    for (const part of ['边', '边的一句话', '边的要点', '梯度大的地方是边']) expect(material).toContain(part);
    expect(material).not.toContain('角点');
  });

  it('a page: its number, the section it is in, and its words', async () => {
    const material = await at({ page: 2 });
    for (const part of ['Page 2 of "lecture.pdf"', '边的一句话', '梯度\n梯度大的地方是边']) expect(material).toContain(part);
    expect(material).not.toContain('封面');
  });

  it('a page no card speaks about has its words as well, and one without words its number', async () => {
    expect(await at({ page: 5 })).toContain('参考文献');
    expect(await at({ page: 4 })).toContain('Page 4 of "lecture.pdf"');
  });

  it('a card of one’s own for some pages: the words of these pages', async () => {
    const material = await at({ homeId: 'mine' });
    expect(material).toContain('我的卡的一句话');
    expect(material).toContain('梯度\n梯度大的地方是边\n角点');
  });

  it('where it stands now counts, not where it was made', async () => {
    expect(await at({ homeId: 'corners', anchor: 'edges' })).toContain('角点的一句话');
    expect(await at({ page: 5, context: 'edges' })).toContain('参考文献');
    expect(await at({ anchor: 'edges' })).toContain('边的一句话');
    expect(await at({ context: 'edges' })).toContain('边的一句话');
    expect(await at({})).toBe('');
  });
});
