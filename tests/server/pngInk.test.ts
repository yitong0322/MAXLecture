// Where the ink of a picture is: the rows of a formula PowerPoint keeps as a picture with nothing around its words.
import { describe, expect, it } from 'vitest';
import { inkRows } from '../../src/server/parser/pngInk';
import { png } from '../fixtures/parser/makePng';

// two lines of words; the second is a fraction: its top, bar and foot are one line
const FORMULA = [
  '....................',
  '..######..######....',
  '..######..######....',
  '..######..######....',
  '....................',
  '....................',
  '....................',
  '.....########.......',
  '.....########.......',
  '....................',
  '.....##########.....',
  '....................',
  '......######........',
  '......######........',
  '....................',
  '....................',
];
const LINES = [
  { y0: 1 / 16, y1: 4 / 16, x0: 2 / 20, x1: 16 / 20 },
  { y0: 7 / 16, y1: 14 / 16, x0: 5 / 20, x1: 15 / 20 },
];

describe('the ink of a picture', () => {
  it('finds the lines of a formula in a picture with nothing around it, as parts of the picture', () => {
    expect(inkRows(png(FORMULA))).toEqual(LINES);
  });

  it('reads pictures with a palette, interlaced as PowerPoint writes most of them', () => {
    expect(inkRows(png(FORMULA, { palette: true, interlaced: true }))).toEqual(LINES);
    expect(inkRows(png(FORMULA, { interlaced: true }))).toEqual(LINES);
  });

  it('takes white for nothing in a picture that cannot be seen through', () => {
    expect(inkRows(png(FORMULA, { opaque: true }))).toEqual(LINES);
  });

  it('gives nothing for what is not a picture it can read, and no lines for an empty one', () => {
    expect(inkRows(Buffer.from('not a picture'))).toBeNull();
    expect(inkRows(png(['....', '....']))).toEqual([]);
  });
});
