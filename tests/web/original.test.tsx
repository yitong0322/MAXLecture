// The original file: in the drawer beside the canvas, and drawn in pages and figures on the canvas.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { ReactFlowProvider, useReactFlowStoreApi } from '@xyflow/react';

const pdf = vi.hoisted(() => {
  const render = vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() }));
  const getPage = vi.fn(async (n: number) => ({
    pageNumber: n,
    getViewport: ({ scale, offsetX = 0, offsetY = 0 }: { scale: number; offsetX?: number; offsetY?: number }) => ({ width: 600 * scale, height: 800 * scale, scale, offsetX, offsetY }),
    render,
  }));
  const getDocument = vi.fn((_src: unknown) => ({
    promise: Promise.resolve({ numPages: 12, getPage, destroy: vi.fn() }),
    destroy: vi.fn(),
  }));
  return { render, getPage, getDocument };
});

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: pdf.getDocument }));
vi.mock('../../src/web/api/client', () => ({
  ApiClientError: class extends Error {},
  api: { saveSnapshot: vi.fn(async () => ({})), sourceRawUrl: (id: string) => `/api/sources/${id}/raw` },
}));

import { Figures } from '../../src/web/components/lecture/Figures';
import { PdfPreviewDrawer, SOURCE_DRAG_MIME } from '../../src/web/components/panels/PdfPreviewDrawer';
import { clearPdfCache } from '../../src/web/components/shared/pdf';
import { PdfPageCanvas } from '../../src/web/components/shared/PdfPageCanvas';
import { useSharpness } from '../../src/web/components/shared/useSharpness';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { makeSampleSnapshot, SAMPLE_IDS } from '../helpers';

const store = () => useWorkspaceStore.getState();

beforeEach(() => {
  vi.clearAllMocks();
  clearPdfCache();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  configureWorkspaceStore({ save: vi.fn(async () => {}), saveDebounceMs: 10_000 });
  store().reset();
  store().loadSnapshot(makeSampleSnapshot());
});

describe('PdfPreviewDrawer', () => {
  it('is hidden until a preview is requested, then renders the requested page', async () => {
    render(<PdfPreviewDrawer top={74} bottom={74} />);
    expect(screen.queryByRole('dialog', { name: /原文预览/ })).toBeNull();
    act(() => store().openPdfPreview(SAMPLE_IDS.source, 4));
    const drawer = await screen.findByRole('dialog', { name: /原文预览/ });
    expect(within(drawer).getByText('chapter3.pdf')).toBeInTheDocument();
    await waitFor(() => expect(pdf.getPage).toHaveBeenCalledWith(4));
    expect(pdf.getDocument).toHaveBeenCalledWith(expect.objectContaining({ url: '/api/sources/src_pdf/raw' }));
    await waitFor(() => expect(within(drawer).getByText('4 / 12')).toBeInTheDocument());

    fireEvent.click(within(drawer).getByRole('button', { name: '下一页' }));
    expect(store().ui.pdfPreview?.page).toBe(5);
    await waitFor(() => expect(pdf.getPage).toHaveBeenCalledWith(5));
    expect(pdf.getDocument).toHaveBeenCalledTimes(1); // document is cached
  });

  it('puts the page on the canvas with the card about it, or it is dragged out to another', async () => {
    act(() => store().openPdfPreview(SAMPLE_IDS.source, 6));
    render(<PdfPreviewDrawer top={74} bottom={74} />);
    const drawer = await screen.findByRole('dialog', { name: /原文预览/ });

    const setData = vi.fn();
    fireEvent.dragStart(within(drawer).getByRole('button', { name: '放到画布' }), { dataTransfer: { setData, effectAllowed: '' } });
    expect(setData).toHaveBeenCalledWith(SOURCE_DRAG_MIME, JSON.stringify({ sourceId: SAMPLE_IDS.source, page: 6 }));

    fireEvent.click(within(drawer).getByRole('button', { name: '放到画布' }));
    expect(store().snapshot!.boxes.at(-1)).toMatchObject({ type: 'source', homeId: expect.any(String), payload: { sourceFileId: SAMPLE_IDS.source, pageNumber: 6 } });
  });

  it('closes with the close button and with Escape', async () => {
    act(() => store().openPdfPreview(SAMPLE_IDS.source, 1));
    render(<PdfPreviewDrawer top={74} bottom={74} />);
    fireEvent.click(await screen.findByRole('button', { name: '关闭原文预览' }));
    expect(store().ui.pdfPreview).toBeNull();
    act(() => store().openPdfPreview(SAMPLE_IDS.source, 1));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(store().ui.pdfPreview).toBeNull();
  });

  it('shows an error when the PDF fails to load', async () => {
    pdf.getDocument.mockReturnValueOnce({ promise: Promise.reject(new Error('404')), destroy: vi.fn() });
    act(() => store().openPdfPreview(SAMPLE_IDS.source, 2));
    render(<PdfPreviewDrawer top={74} bottom={74} />);
    expect(await screen.findByText(/原文加载失败/)).toBeInTheDocument();
  });
});

describe('figures cut from the original', () => {
  const crop = { x: 0.25, y: 0.5, w: 0.5, h: 0.25 };
  const figure = (pageNumber: number, w = 300, h = 150) => ({ pageNumber, crop, size: { w, h }, sourceId: 'src_pdf' });
  const several = (n: number) => Array.from({ length: n }, (_, i) => figure(i + 4));
  const show = (figures: ReturnType<typeof figure>[], { width = 264, row = 72, near = true } = {}) => {
    render(<Figures figures={figures} width={width} row={row} near={near} />, { wrapper: ReactFlowProvider });
    return screen.queryAllByRole('button', { name: /页的图/ });
  };

  it('each is cut from its page, and opens that page beside the canvas', async () => {
    const figures = show(several(2));
    expect(figures.map((f) => f.getAttribute('aria-label'))).toEqual(['第 4 页的图，查看原文', '第 5 页的图，查看原文']);
    await waitFor(() => expect(pdf.getPage).toHaveBeenCalledWith(5));
    fireEvent.click(figures[1]);
    expect(store().ui.pdfPreview).toEqual({ sourceId: 'src_pdf', page: 5 });
  });

  it('only that part of the page is drawn, so a small figure is as sharp as a large one', async () => {
    const [button] = show([figure(4)], { width: 340, row: 400 });
    const [across, high] = [parseFloat(button.style.width), parseFloat(button.style.height)];
    await waitFor(() => expect(pdf.render).toHaveBeenCalled());
    const { canvas, viewport } = (pdf.render.mock.calls as unknown as [{ canvas: HTMLCanvasElement; viewport: { scale: number; offsetX: number; offsetY: number } }][])[0][0];
    expect(viewport.scale).toBeCloseTo(across / 300); // half of a page 600 wide fills it
    expect([canvas.width, canvas.height]).toEqual([Math.round(across), Math.round((across * 200) / 300)]);
    expect(high).toBeGreaterThan(0);
    expect(viewport.offsetX).toBeCloseTo(-0.25 * 600 * viewport.scale);
    expect(viewport.offsetY).toBeCloseTo(-0.5 * 800 * viewport.scale);
  });

  it('at most three, in one row as high as there is room', () => {
    const figures = show(several(5));
    expect(figures).toHaveLength(3);
    const heights = figures.map((f) => parseFloat(f.style.height));
    expect(new Set(heights).size).toBe(1);
    expect(heights[0]).toBeLessThanOrEqual(72);
    expect(figures.reduce((sum, f) => sum + parseFloat(f.style.width), 0)).toBeLessThanOrEqual(264);
  });

  it('they keep their place when the window is far away, without being drawn', () => {
    const [button] = show([figure(4)], { near: false });
    expect(parseFloat(button.style.width)).toBeGreaterThan(0);
    expect(pdf.getDocument).not.toHaveBeenCalled();
  });

  it('a small one that is still loading says nothing: the words would not fit', () => {
    pdf.getDocument.mockReturnValueOnce({ promise: new Promise(() => {}), destroy: vi.fn() } as never);
    expect(show([figure(4)])[0].textContent).toBe('');
  });

  it('the page is written on a figure only where that leaves the figure to be seen', () => {
    expect(show([figure(4, 300, 200)], { width: 340, row: 400 })[0]).toHaveTextContent('P.4');
    cleanup();
    expect(show([figure(4, 600, 60)], { width: 340, row: 400 })[0]).not.toHaveTextContent('P.4');
  });

  it('and only while the figure is pointed at or has the focus, so that it covers none of the figure (a label in its corner)', () => {
    // the style sheet is not applied in these tests: read it
    const css = readFileSync(join(__dirname, '../../src/web/components/lecture/lecture.css'), 'utf8');
    expect(css).toMatch(/\.mx-page-no\[data-on="figure"\]\s*\{[^}]*opacity:\s*0;/);
    expect(css).toMatch(/\.mx-figure:hover > \.mx-page-no\[data-on="figure"\],\s*\.mx-figure:focus-visible > \.mx-page-no\[data-on="figure"\]\s*\{[^}]*opacity:\s*1;/);
  });
});

describe('PdfPageCanvas', () => {
  const drawn = () => (pdf.render.mock.calls as unknown as [{ canvas: HTMLCanvasElement }][]).map(([c]) => c.canvas.width); // pixels across
  const page = (width: number, sharpness?: number) => <PdfPageCanvas sourceId="src_pdf" page={2} width={width} sharpness={sharpness} />;

  it('is drawn once when its width stops changing, and the old drawing stays until then', async () => {
    const { rerender } = render(page(300));
    await waitFor(() => expect(screen.getByRole('img', { name: '第 2 页' }).style.opacity).toBe('1'));
    for (const width of [310, 330, 360]) rerender(page(width));
    expect(screen.getByRole('img', { name: '第 2 页' }).parentElement!.style.width).toBe('360px');
    expect(screen.queryByText('正在加载原文…')).toBeNull();
    await waitFor(() => expect(drawn()).toEqual([300, 360]));
    expect(screen.queryByText('正在加载原文…')).toBeNull();
  });

  it('is drawn with more pixels when the canvas around it is zoomed in', async () => {
    const { rerender } = render(page(300));
    await waitFor(() => expect(drawn()).toEqual([300]));
    rerender(page(300, 2));
    await waitFor(() => expect(drawn()).toEqual([300, 600]));
    expect(screen.getByRole('img', { name: '第 2 页' }).parentElement!.style.width).toBe('300px');
  });
});

describe('how sharp a drawing on the canvas has to be', () => {
  it('follows the zoom of the canvas in whole steps; half is enough where the pages are small', () => {
    const { result } = renderHook(() => ({ api: useReactFlowStoreApi(), sharpness: useSharpness(true) }), { wrapper: ReactFlowProvider });
    const at = (zoom: number) => {
      act(() => result.current.api.viewportStore.setState({ transform: [0, 0, zoom] }));
      return result.current.sharpness;
    };
    expect([0.3, 1, 1.1, 1.5, 2, 2.5].map(at)).toEqual([0.5, 1, 1, 2, 2, 3]);
  });

  it('stays 1 for what is out of sight: dozens of pages at full sharpness would fill the memory', () => {
    const { result } = renderHook(() => ({ api: useReactFlowStoreApi(), sharpness: useSharpness(false) }), { wrapper: ReactFlowProvider });
    act(() => result.current.api.viewportStore.setState({ transform: [0, 0, 2.5] }));
    expect(result.current.sharpness).toBe(1);
  });
});
