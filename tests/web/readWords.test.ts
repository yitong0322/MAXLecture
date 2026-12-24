import { describe, expect, it } from 'vitest';
import { READ_FONT, readTextContent } from '../../src/web/components/shared/readWords';
import type { Corners, ReadLine } from '../../src/shared/types';

const line = (text: string, corners: Corners): ReadLine => ({ text, confidence: 1, corners, words: [{ text, corners }] });
const close = (values: number[]) => values.map((v) => Math.round(v * 1000) / 1000);

describe('readTextContent', () => {
  it('puts a word where it was read, as wide and as high, standing on its line', () => {
    // a page 600 by 800 points, shown as it is: a PDF measures from the bottom up
    const viewport = { width: 600, height: 800, convertToPdfPoint: (x: number, y: number) => [x, 800 - y] };
    const { items, styles } = readTextContent([line('Gradient', [0.1, 0.1, 0.3, 0.1, 0.1, 0.12])], viewport, 0.8);
    expect(items).toHaveLength(1);
    const [word] = items;
    expect(word).toMatchObject({ str: 'Gradient', fontName: READ_FONT, hasEOL: false, dir: 'ltr' });
    expect(close([word.width, word.height])).toEqual([120, 16]);
    // as high as the line, and its top where the top of the word was read (pdf.js puts it up from where letters stand)
    expect(close(word.transform)).toEqual([16, 0, 0, 16, 60, 707.2]);
    expect(styles[READ_FONT]).toMatchObject({ fontFamily: 'sans-serif', ascent: 0.8, vertical: false });
  });

  it('turns a word with a page the PDF shows turned', () => {
    // a page 600 by 800 points shown turned a quarter, 800 wide and 600 high
    const viewport = { width: 800, height: 600, convertToPdfPoint: (x: number, y: number) => [y, x] };
    const [word] = readTextContent([line('Edge', [0.1, 0.1, 0.3, 0.1, 0.1, 0.12])], viewport, 0.8).items;
    expect(close([word.width, word.height])).toEqual([160, 12]);
    expect(close(word.transform)).toEqual([0, 12, -12, 0, 69.6, 80]);
  });

  it('keeps the spaces between the words of a line, narrow enough for the gap between them', () => {
    // the boxes of words read nearly touch: a space after a word is a hair space, and the word reaches to the next one
    const viewport = { width: 600, height: 800, convertToPdfPoint: (x: number, y: number) => [x, 800 - y] };
    const at = (x0: number, x1: number): Corners => [x0, 0.1, x1, 0.1, x0, 0.12];
    const read = (text: string, words: Array<[string, number, number]>): ReadLine => ({
      text, confidence: 1, corners: at(words[0][1], words.at(-1)![2]), words: words.map(([w, x0, x1]) => ({ text: w, corners: at(x0, x1) })),
    });
    const items = readTextContent([
      read('Sobel operator', [['Sobel', 0.1, 0.2], ['operator', 0.202, 0.35]]),
      read('卷积核（kernel）在 图像上', [['卷积核（', 0.1, 0.2], ['kernel', 0.2, 0.3], ['）在', 0.3, 0.35], ['图像上', 0.352, 0.45]]),
    ], viewport, 0.8).items;
    expect(items.map((i) => i.str)).toEqual(['Sobel\u200A', 'operator', '卷积核（', 'kernel', '）在\u200A', '图像上']);
    expect(close(items.map((i) => i.width))).toEqual([61.2, 88.8, 60, 60, 31.2, 58.8]);
  });

  it('leaves out a word that has no size', () => {
    const viewport = { width: 600, height: 800, convertToPdfPoint: (x: number, y: number) => [x, 800 - y] };
    expect(readTextContent([line('x', [0.1, 0.1, 0.1, 0.1, 0.1, 0.12])], viewport, 0.8).items).toEqual([]);
  });
});
