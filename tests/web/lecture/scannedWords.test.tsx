// A page of the file that is a picture of words (a scan) has no words of its own: the words read on it during the import
// lie over it instead, and are selected, marked and found like any.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', async () => (await import('../../helpers/pageText')).pdfjsWithWords());
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import type { Corners, ReadLine } from '../../../src/shared/types';
import { goToWords } from '../../../src/web/store/uncover';
import { pathOf } from '../../../src/web/utils/pageWords';
import { openLecture, settled, store } from '../../helpers/canvas';
import { makeLecture, onPage } from '../../helpers/lecture';
import { blankPages, PAGE, select, textsIn, wordsIn, writeOn } from '../../helpers/pageText';

/** Fractions of the page, from its pixels. */
const part = (v: number, of: number) => Math.round((v / of) * 10_000) / 10_000;
const box = (x: number, y: number, w: number, h: number) => ({ x: part(x, PAGE.w), y: part(y, PAGE.h), w: part(w, PAGE.w), h: part(h, PAGE.h) });
const corners = (x: number, y: number, w: number, h: number): Corners => [part(x, PAGE.w), part(y, PAGE.h), part(x + w, PAGE.w), part(y, PAGE.h), part(x, PAGE.w), part(y + h, PAGE.h)];

/** A line read at x, y, with words each as wide as its letters (10 pixels a letter, a space too); `tight`: the box of a
 * word takes in most of the space after it, as Vision reads them. */
function read(text: string, x: number, y: number, tight = false): ReadLine {
  let at = x;
  const words = text.split(' ').map((word) => {
    const w = { text: word, corners: corners(at, y, word.length * 10 + (tight ? 9 : 0), 20) };
    at += (word.length + 1) * 10;
    return w;
  });
  return { text, confidence: 1, corners: corners(x, y, text.length * 10, 20), words };
}

const LINES = [read('Gradient descent', 60, 120), read('梯度下降法', 60, 160), read('Sobel operator', 60, 200, true)];
const asked: string[] = [];

beforeEach(() => {
  blankPages();
  writeOn(3, { text: 'A page with words of its own, a good many of them indeed. '.repeat(8).trim(), x: 40, y: 30, w: 480, h: 20 });
  asked.length = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    asked.push(url);
    return url.endsWith('/api/sources/src/words/2') ? Response.json({ lines: LINES }) : Response.json({ lines: [] });
  });
});
afterEach(() => vi.restoreAllMocks());

async function open() {
  await openLecture(makeLecture({ pageCount: 4, tree: [{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [3, 4] }] }));
  await waitFor(() => expect(textsIn(wordsIn(2)!).map((t) => t.data.trim())).toEqual(['Gradient', 'descent', '梯度下降法', 'Sobel', 'operator']));
}

describe('a page that is a picture of words', () => {
  it('has the words read on it over its picture, in the order one reads them', async () => {
    await open();
    // a page with words of its own is not asked for others
    expect(asked.some((url) => url.endsWith('/words/3'))).toBe(false);
  });

  it('has them on a page that carries a notice of a library too', async () => {
    const notice = 'ATTENTION: The Copyright Act applies to the use of this document. University Library';
    writeOn(2, { text: notice, x: 20, y: 700, w: 480, h: 10 });
    await openLecture(makeLecture({ pageCount: 4, tree: [{ title: 'A', pages: [1, 2] }, { title: 'B', pages: [3, 4] }] }));
    await waitFor(() => expect(textsIn(wordsIn(2)!).map((t) => t.data.trim())).toEqual(['Gradient', 'descent', '梯度下降法', 'Sobel', 'operator', notice]));
  });

  it('has them to select and mark like any', async () => {
    await open();
    await select(2, 'descent');
    fireEvent.click(within(screen.getByRole('toolbar', { name: '选中的字' })).getByRole('radio', { name: '黄色' }));
    await settled();
    const mark = store().snapshot!.boxes.find((b) => b.type === 'highlight');
    expect(mark?.type === 'highlight' && mark.payload.quote).toMatchObject({ text: 'descent', sourceId: 'src', page: 2, rects: [box(150, 120, 70, 20)] });
  });

  it('has them with the spaces between them, though their boxes nearly touch', async () => {
    await open();
    await select(2, 'Sobel', 'operator');
    fireEvent.click(within(screen.getByRole('toolbar', { name: '选中的字' })).getByRole('radio', { name: '黄色' }));
    await settled();
    const mark = store().snapshot!.boxes.find((b) => b.type === 'highlight');
    expect(mark?.type === 'highlight' && mark.payload.quote.text).toBe('Sobel operator');
  });

  it('has them found where they are, and they light up', async () => {
    await open();
    act(() => goToWords({ ...onPage(2, '下降'), rects: [] }));
    await settled();
    // where they were read, to half a pixel (the corners are kept to four places)
    const numbers = (d: string | null) => (d ?? '').match(/-?\d+(\.\d+)?/g)!.map(Number);
    const lit = numbers(document.querySelector('.mx-flash')!.getAttribute('d'));
    const there = numbers(pathOf([box(80, 160, 20, 20)], PAGE));
    expect(lit).toHaveLength(there.length);
    lit.forEach((n, i) => expect(n).toBeCloseTo(there[i], 0));
  });
});
