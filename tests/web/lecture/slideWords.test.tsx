// The words of a PowerPoint slide are the slide's own: one selects among them as on a page of a PDF.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import type { SlideLayout, SlideParagraph } from '../../../src/shared/slides';
import { api } from '../../../src/web/api/client';
import { clearSlideCache } from '../../../src/web/components/shared/SlidePage';
import { openLecture, settled, store } from '../../helpers/canvas';
import { makeLecture } from '../../helpers/lecture';
import { PAGE, select, wordsIn, writeOn, type Words } from '../../helpers/pageText';

const para = (text: string, bullet: string | null = null): SlideParagraph => ({
  runs: [{ text, size: 28, color: '#000000' }], align: 'left', level: 0, bullet, marginLeft: 18, indent: -18, lineHeight: null, spaceBefore: 0, spaceAfter: 0, size: 28,
});
const slide = (number: number, fill: string | null = null): SlideLayout => ({
  number, count: 20, width: 960, height: 720, hidden: false, background: { color: '#FFFFFF' },
  shapes: [{
    kind: 'shape', x: 60, y: 144, w: 500, h: 300, geometry: 'rect', fill, line: null, role: 'body',
    text: { paragraphs: [para('Shift a window', '•'), para('in every direction', '•')], anchor: 'top', insets: [0, 0, 0, 0], wrap: true },
  }],
});
const SHIFT: Words = { text: 'Shift a window', x: 60, y: 100, w: 140, h: 20 };
const EVERY: Words = { text: 'in every direction', x: 60, y: 130, w: 180, h: 20 };

beforeEach(() => {
  clearSlideCache();
  writeOn(2, SHIFT, EVERY);
  vi.spyOn(api, 'getSlide').mockImplementation(async (_id, n) => slide(n));
});

it('one selects over its lines, without the signs in front of them', async () => {
  await openLecture(makeLecture({ kind: 'pptx', pageCount: 8, tree: [{ title: 'A', pages: [1, 8] }] }));
  await waitFor(() => expect(wordsIn(2)).not.toBeNull());
  await settled();
  await select(2, 'window', 'every');
  fireEvent.click(within(screen.getByRole('toolbar', { name: '选中的字' })).getByRole('radio', { name: '绿色' }));
  await settled();
  const at = (x: number, y: number, w: number, h: number) => ({ x: Math.round((x / PAGE.w) * 1e4) / 1e4, y: Math.round((y / PAGE.h) * 1e4) / 1e4, w: Math.round((w / PAGE.w) * 1e4) / 1e4, h: Math.round((h / PAGE.h) * 1e4) / 1e4 });
  expect(store().snapshot!.boxes.filter((b) => b.type === 'highlight')).toMatchObject([
    { payload: { color: 'green', quote: { text: 'window in every', page: 2, rects: [at(140, 100, 60, 20), at(60, 130, 80, 20)] } } },
  ]);
  expect(store().snapshot!.boxes.at(-1)).not.toHaveProperty('payload.quote.onDark');
});

it('a dark box under the words is a dark ground', async () => {
  vi.mocked(api.getSlide).mockImplementation(async (_id, n) => slide(n, '#1F4E79'));
  await openLecture(makeLecture({ kind: 'pptx', pageCount: 8, tree: [{ title: 'A', pages: [1, 8] }] }));
  await waitFor(() => expect(wordsIn(2)).not.toBeNull());
  await settled();
  await select(2, 'window');
  fireEvent.click(within(screen.getByRole('toolbar', { name: '选中的字' })).getByRole('radio', { name: '绿色' }));
  expect(store().snapshot!.boxes.at(-1)).toMatchObject({ payload: { quote: { text: 'window', onDark: true } } });
});
