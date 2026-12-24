// How high each page of the original is for its width: the views leave room for a page before it is drawn.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../src/web/api/client';
import { loadPdfDocument } from '../../src/web/components/shared/pdf';
import { loadPageShapes, ratioOf, shapesKnown, usePageShapes } from '../../src/web/store/pageShapes';
import type { SourceDocument } from '../../src/shared/types';

vi.mock('../../src/web/components/shared/pdf', () => ({ loadPdfDocument: vi.fn() }));
const load = vi.mocked(loadPdfDocument);

const file = (id: string, kind: SourceDocument['kind'], pageCount: number | null): SourceDocument => ({
  id, workspaceId: 'ws', kind, title: id, fileName: id, mimeType: '', url: null, storagePath: null, pageCount, createdAt: '',
});
/** A PDF with pages of these sizes. */
const pdf = (...sizes: Array<[number, number]>) =>
  ({ numPages: sizes.length, getPage: async (n: number) => ({ getViewport: () => ({ width: sizes[n - 1][0], height: sizes[n - 1][1] }) }) }) as never;

const shapes = () => usePageShapes.getState();

beforeEach(() => {
  usePageShapes.setState({ ratios: {}, known: {} });
  load.mockReset();
});

describe('the shapes of the pages', () => {
  it('of a PDF are those of each of its pages', async () => {
    load.mockResolvedValue(pdf([400, 300], [400, 300], [300, 400]));
    const source = file('a', 'pdf', 3);
    expect(shapesKnown(shapes(), [source])).toBe(false);
    await loadPageShapes(source);
    expect([1, 2, 3].map((n) => ratioOf(shapes(), 'a', n))).toEqual([0.75, 0.75, 400 / 300]);
    expect(shapesKnown(shapes(), [source])).toBe(true);
  });

  it('of slides are all that of the first', async () => {
    const slide = vi.spyOn(api, 'getSlide').mockResolvedValue({ width: 960, height: 540, count: 9, background: '#fff', shapes: [] } as never);
    await loadPageShapes(file('deck', 'pptx', 9));
    expect(slide).toHaveBeenCalledTimes(1);
    expect(ratioOf(shapes(), 'deck', 7)).toBe(0.5625);
    slide.mockRestore();
  });

  it('a file that cannot be read does not keep the others waiting: its pages are drawn in the usual shape', async () => {
    load.mockRejectedValue(new Error('gone'));
    const source = file('b', 'pdf', 4);
    await loadPageShapes(source);
    expect(shapesKnown(shapes(), [source])).toBe(true);
    expect(ratioOf(shapes(), 'b', 1)).toBe(0.75);
  });

  it('a file without pages has none to wait for', () => {
    expect(shapesKnown(shapes(), [file('c', 'markdown', null)])).toBe(true);
  });

  it('a file is read once', async () => {
    load.mockResolvedValue(pdf([400, 300]));
    await Promise.all([loadPageShapes(file('a', 'pdf', 1)), loadPageShapes(file('a', 'pdf', 1))]);
    await loadPageShapes(file('a', 'pdf', 1));
    expect(load).toHaveBeenCalledTimes(1);
  });
});
