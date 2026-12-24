import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: vi.fn(() => ({ promise: new Promise(() => {}), destroy: vi.fn() })),
}));
vi.mock('../../src/web/api/client', () => ({
  ApiClientError: class extends Error {},
  api: {
    saveSnapshot: vi.fn(async () => ({})),
    sourceRawUrl: (id: string) => `/api/sources/${id}/raw`,
    sourceMediaUrl: (id: string, name: string) => `/api/sources/${id}/media/${name}`,
    getSlide: vi.fn(),
  },
}));

import { api } from '../../src/web/api/client';
import { PdfPreviewDrawer } from '../../src/web/components/panels/PdfPreviewDrawer';
import { clearSlideCache, SlidePage } from '../../src/web/components/shared/SlidePage';
import { SourcePage } from '../../src/web/components/shared/SourcePage';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import type { SlideLayout, SlideParagraph } from '../../src/shared/slides';
import { makeSampleSnapshot } from '../helpers';

const store = () => useWorkspaceStore.getState();
const para = (text: string, size: number, extra: Partial<SlideParagraph> = {}): SlideParagraph => ({
  runs: [{ text, size, color: '#000000' }],
  align: 'left',
  level: 0,
  bullet: null,
  marginLeft: 0,
  indent: 0,
  lineHeight: null,
  spaceBefore: 0,
  spaceAfter: 0,
  size,
  ...extra,
});

function slide(number: number): SlideLayout {
  return {
    number,
    count: 4,
    width: 960,
    height: 540,
    hidden: false,
    background: { color: '#F7F6F2' },
    shapes: [
      { kind: 'shape', x: 0, y: 520, w: 960, h: 20, geometry: 'rect', fill: '#1F4E79', line: null, text: null, role: 'other', inherited: true },
      {
        kind: 'shape',
        x: 66,
        y: 29,
        w: 828,
        h: 104,
        geometry: 'rect',
        fill: null,
        line: null,
        role: 'title',
        text: { paragraphs: [para(`Slide ${number} title`, 44)], anchor: 'middle', insets: [7.2, 3.6, 7.2, 3.6], wrap: true },
      },
      {
        kind: 'shape',
        x: 66,
        y: 144,
        w: 500,
        h: 300,
        geometry: 'rect',
        fill: null,
        line: null,
        role: 'body',
        text: {
          paragraphs: [
            para('Shift a window', 28, { bullet: '•', marginLeft: 18, indent: -18, lineHeight: 0.9 }),
            para('角点在各个方向都变化', 28, { lineHeight: 0.9 }),
            para('Exactly 30 points apart', 20, { lineHeightPt: 30 }),
          ],
          anchor: 'top',
          insets: [7.2, 3.6, 7.2, 3.6],
          wrap: true,
        },
      },
      { kind: 'picture', x: 600, y: 150, w: 200, h: 150, media: 'image1.png', crop: { l: 0.1, t: 0, r: 0.1, b: 0.2 } },
      { kind: 'picture', x: 600, y: 320, w: 80, h: 60, media: null, crop: null },
      {
        kind: 'table',
        x: 66,
        y: 460,
        w: 400,
        h: 40,
        columns: [200, 200],
        rows: [
          {
            height: 40,
            cells: [
              { text: { paragraphs: [para('SSD', 14)], anchor: 'middle', insets: [0, 2, 7.2, 3.6], wrap: true }, fill: '#1F7A6E', borders: { l: null, t: null, r: null, b: { color: '#CCCCCC', width: 2 } } },
              { text: { paragraphs: [para('sum of squares', 14)], anchor: 'top', insets: [7.2, 3.6, 7.2, 3.6], wrap: true }, fill: null, borders: null },
            ],
          },
        ],
      },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  clearSlideCache();
  configureWorkspaceStore({ save: vi.fn(async () => {}), saveDebounceMs: 10_000 });
  store().reset();
  const snap = makeSampleSnapshot();
  snap.sources.push({
    ...snap.sources[0],
    id: 'src_ppt',
    kind: 'pptx',
    title: 'Lecture 5',
    fileName: 'lecture5.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    pageCount: 4,
  });
  store().loadSnapshot(snap);
  vi.mocked(api.getSlide).mockImplementation(async (_id: string, n: number) => slide(n));
});

describe('SlidePage', () => {
  it('draws the slide at the width asked for, with text, bullets, pictures and the background', async () => {
    render(<SlidePage sourceId="src_ppt" page={2} width={480} />);
    const page = await screen.findByRole('img', { name: '第 2 页' });
    await waitFor(() => expect(page).toHaveStyle({ width: '480px', height: '270px' }));
    expect(api.getSlide).toHaveBeenCalledWith('src_ppt', 2);

    // the slide is laid out in points and scaled as a whole, so small text stays legible to the browser
    const canvas = page.querySelector('[data-slide-canvas]') as HTMLElement;
    expect(canvas).toHaveStyle({ width: '960px', height: '540px', transform: 'scale(0.5)', backgroundColor: '#F7F6F2' });
    const title = within(page).getByText('Slide 2 title');
    expect(title).toHaveStyle({ fontSize: '44px', color: '#000000' });
    expect(within(page).getByText('•')).toBeInTheDocument();
    // PowerPoint's single spacing is the font's own line height, which CSS calls normal
    const lineHeight = (text: string) => within(page).getByText(text).parentElement!.style.lineHeight;
    expect(lineHeight('Slide 2 title')).toBe('normal');
    expect(lineHeight('Shift a window')).toBe('1.08');
    expect(lineHeight('角点在各个方向都变化')).toBe('1.26');
    expect(lineHeight('Exactly 30 points apart')).toBe('30px');

    // table cells: their own borders, fill and margins; a cell that sets none gets a light rule
    const [ssd, sum] = page.querySelectorAll('td');
    expect(ssd).toHaveStyle({ borderBottom: '2px solid #CCCCCC', backgroundColor: '#1F7A6E' });
    expect(ssd.style.borderLeft).toBe('');
    expect(sum.style.borderTop).toContain('solid');

    const img = page.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('/api/sources/src_ppt/media/image1.png');
    // a 200 × 150 frame showing the picture with 10% cut from left and right and 20% from the bottom
    expect(img.parentElement).toHaveStyle({ left: '600px', top: '150px', width: '200px', height: '150px', overflow: 'hidden' });
    expect(img).toHaveStyle({ width: '250px', height: '187.5px', left: '-25px', top: '0px' });
    expect(page.querySelectorAll('[data-slide-missing]')).toHaveLength(1);
  });

  it('shows part of the slide when the box keeps a crop', async () => {
    render(<SlidePage sourceId="src_ppt" page={1} width={480} crop={{ x: 0.5, y: 0, w: 0.5, h: 1 }} />);
    const page = await screen.findByRole('img', { name: '第 1 页' });
    await waitFor(() => expect(page).toHaveStyle({ width: '480px', height: '540px' }));
    expect(page.querySelector('[data-slide-canvas]')).toHaveStyle({ width: '960px', left: '-480px', transform: 'scale(1)' });
  });

  it('says so when the slide cannot be loaded', async () => {
    vi.mocked(api.getSlide).mockRejectedValue(new Error('404'));
    render(<SlidePage sourceId="src_ppt" page={3} width={400} />);
    expect(await screen.findByText(/原文加载失败/)).toBeInTheDocument();
  });
});

describe('lines, arrows and turned text, as the deck draws them', () => {
  const text = (words: string, vertical?: 'down' | 'up' | 'eastAsian' | 'stacked') => ({ paragraphs: [para(words, 18)], anchor: 'top' as const, insets: [0, 0, 0, 0] as [number, number, number, number], wrap: true, vertical });
  const drawn = (): SlideLayout => ({
    number: 1,
    count: 1,
    width: 960,
    height: 540,
    hidden: false,
    background: null,
    shapes: [
      // a dashed red arrow from right to left: flipped in its points already
      {
        kind: 'shape', x: 100, y: 100, w: 200, h: 50, flipH: true, geometry: 'other', fill: null, line: { color: '#FF0000', width: 2, dash: [8, 6] }, text: null, role: 'other',
        paths: [{ d: 'M200 0L4 48', fill: null, stroke: true }, { d: 'M0 50L10 40L12 48Z', fill: 'line', stroke: false }],
      },
      // a can, its top darker, upside down: the words in it turn half round
      {
        kind: 'shape', x: 400, y: 100, w: 100, h: 100, flipV: true, geometry: 'other', fill: '#FFFF00', line: { color: '#0000FF', width: 1 }, text: text('Data'), role: 'other',
        paths: [{ d: 'M0 0L100 0L100 100Z', fill: 'shape', stroke: true }, { d: 'M0 0L100 0L50 20Z', fill: 'shape', shade: -0.4, stroke: true }],
      },
      { kind: 'picture', x: 600, y: 100, w: 100, h: 80, flipH: true, media: 'image2.png', crop: null },
      { kind: 'shape', x: 100, y: 300, w: 200, h: 50, flipV: true, geometry: 'rect', fill: '#33CCFF', line: { color: '#FF0000', width: 1, dash: [1, 3] }, text: text('Yes'), role: 'other' },
      { kind: 'shape', x: 20, y: 200, w: 30, h: 120, rotate: 180, geometry: 'rect', fill: null, line: null, text: text('Entropy', 'eastAsian'), role: 'other' },
      { kind: 'shape', x: 60, y: 200, w: 30, h: 120, geometry: 'rect', fill: null, line: null, text: text('Upward', 'up'), role: 'other' },
      { kind: 'shape', x: 100, y: 200, w: 30, h: 120, geometry: 'rect', fill: null, line: null, text: text('Downward', 'down'), role: 'other' },
      { kind: 'shape', x: 140, y: 200, w: 30, h: 120, geometry: 'rect', fill: null, line: null, text: text('ABC', 'stacked'), role: 'other' },
    ],
  });
  const show = async () => {
    vi.mocked(api.getSlide).mockResolvedValue(drawn());
    render(<SlidePage sourceId="src_ppt" page={1} width={960} />);
    return screen.findByRole('img', { name: '第 1 页' });
  };
  /** The block of words of the shape the words are in. */
  const block = (page: HTMLElement, words: string) => within(page).getByText(words).parentElement!.parentElement!;

  it('draws a line or an outline from its points, with its dashes and the head in the colour of the line', async () => {
    const page = await show();
    const paths = page.querySelectorAll('path');
    const [line, head] = [paths[0], paths[1]];
    expect(line.getAttribute('d')).toBe('M200 0L4 48');
    expect(line.getAttribute('stroke')).toBe('#FF0000');
    expect(line.getAttribute('stroke-width')).toBe('2');
    expect(line.getAttribute('stroke-dasharray')).toBe('8 6');
    expect(line.getAttribute('fill')).toBe('none');
    expect(head.getAttribute('fill')).toBe('#FF0000');
    expect(head.getAttribute('stroke')).toBe('none');
    // the flip is in the points: the box is not mirrored as well
    const box = line.closest('svg')!.parentElement!;
    expect(box).toHaveStyle({ left: '100px', top: '100px', width: '200px', height: '50px' });
    expect(box.style.transform).not.toContain('scale');
    expect(box.style.border).toBe('');
  });

  it('fills an outline with the fill of the shape, shaded darker where PowerPoint shades it', async () => {
    const page = await show();
    const fills = [...page.querySelectorAll('path')].map((p) => [p.getAttribute('fill'), p.getAttribute('fill-opacity')]);
    expect(fills).toContainEqual(['#FFFF00', null]);
    expect(fills).toContainEqual(['#000000', '0.4']);
  });

  it('turns the words of a shape flipped upside down half round, and mirrors only pictures', async () => {
    const page = await show();
    expect(block(page, 'Data').style.transform).toBe('rotate(180deg)');
    expect(block(page, 'Yes').style.transform).toBe('rotate(180deg)');
    expect(block(page, 'Yes').parentElement!.style.transform).toBe('');
    expect(page.querySelector('img')!.parentElement!.style.transform).toBe('scaleX(-1)');
  });

  it('writes vertical text down the box, the way the deck sets it', async () => {
    const page = await show();
    const style = (words: string) => block(page, words).style;
    // turned as the box is: the label of an axis that reads from the bottom up
    expect(style('Entropy').writingMode).toBe('vertical-rl');
    expect(style('Entropy').textOrientation).toBe('mixed');
    expect(block(page, 'Entropy').parentElement!.style.transform).toBe('rotate(180deg)');
    expect(style('Upward').writingMode).toBe('vertical-rl');
    expect(style('Upward').transform).toBe('rotate(180deg)');
    expect(style('Downward').textOrientation).toBe('sideways');
    expect(style('Downward').transform).toBe('');
    expect(style('ABC').textOrientation).toBe('upright');
  });

  it('draws a dashed or dotted line around a box', async () => {
    const page = await show();
    expect(block(page, 'Yes').parentElement!.style.outlineStyle).toBe('dotted');
  });

  it('draws the line around a box on its edge, as PowerPoint does, so the words in it keep all the room the deck gives them', async () => {
    const page = await show();
    const box = block(page, 'Yes').parentElement!;
    // half the line falls outside the box, and none of it narrows the box inside
    expect(box.style.border).toBe('');
    expect(box.style.outlineWidth).toBe('1px');
    expect(box).toHaveStyle({ outlineColor: '#FF0000' });
    expect(box.style.outlineOffset).toBe('-0.5px');
  });

  it('leaves out the space before the first paragraph of a box, as PowerPoint does', async () => {
    const paragraphs = [para('First', 18, { spaceBefore: 12 }), para('Second', 18, { spaceBefore: 12 })];
    vi.mocked(api.getSlide).mockResolvedValue({ ...drawn(), shapes: [{ kind: 'shape', x: 100, y: 100, w: 300, h: 100, geometry: 'rect', fill: null, line: null, role: 'other', text: { paragraphs, anchor: 'top', insets: [0, 0, 0, 0], wrap: true } }] });
    render(<SlidePage sourceId="src_ppt" page={1} width={960} />);
    const page = await screen.findByRole('img', { name: '第 1 页' });
    expect(within(page).getByText('First').parentElement!.style.marginTop).toBe('0px');
    expect(within(page).getByText('Second').parentElement!.style.marginTop).toBe('12px');
  });
});

describe('the original of a PowerPoint deck', () => {
  it('draws slides instead of PDF pages for a deck, and PDF pages for a PDF', () => {
    const { container, rerender } = render(<SourcePage sourceId="src_ppt" page={1} width={300} />);
    expect(container.querySelector('[data-testid="slide-page"]')).not.toBeNull();
    rerender(<SourcePage sourceId="src_pdf" page={1} width={300} />);
    expect(container.querySelector('[data-testid="pdf-page-canvas"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="slide-page"]')).toBeNull();
  });

  it('pages through the slides in the original drawer', async () => {
    render(<PdfPreviewDrawer top={74} bottom={74} />);
    act(() => store().openPdfPreview('src_ppt', 2));
    const drawer = await screen.findByRole('dialog', { name: /原文预览/ });
    expect(within(drawer).getByText('Lecture 5')).toBeInTheDocument();
    expect(await within(drawer).findByText('Slide 2 title')).toBeInTheDocument();
    expect(within(drawer).getByText('2 / 4')).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: '下一页' }));
    expect(await within(drawer).findByText('Slide 3 title')).toBeInTheDocument();
    expect(api.getSlide).toHaveBeenLastCalledWith('src_ppt', 3);
  });
});
