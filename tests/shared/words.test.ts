import { describe, expect, it } from 'vitest';
import { findWords, joinLines } from '../../src/shared/words';

describe('lines that belong together', () => {
  it('are joined with a space, Chinese without', () => {
    expect(joinLines('scene points', 'in both images')).toBe('scene points in both images');
    expect(joinLines('特征值', '很大')).toBe('特征值很大');
    expect(joinLines('', 'a')).toBe('a');
    expect(joinLines('a', '')).toBe('a');
  });

  it('a word broken at the end of a line is whole again, a double name keeps its hyphen', () => {
    expect(joinLines('feature detec-', 'tion')).toBe('feature detection');
    expect(joinLines('the Harris-', 'Laplace detector')).toBe('the Harris- Laplace detector');
  });
});

describe('words found again', () => {
  const found = (texts: string[], words: string) => findWords(texts, words).map(({ paragraphIndex, start, end }) => `${paragraphIndex}:${texts[paragraphIndex].slice(start, end)}`);

  it('in one text, or over several', () => {
    expect(found(['abc def', 'ghi'], 'def')).toEqual(['0:def']);
    expect(found(['1. Intro', 'Detection', ': detect same', ' points'], 'Detection: detect same points')).toEqual(['1:Detection', '2:: detect same', '3:points']);
  });

  it('wherever lines were broken, spaces put, bullets drawn and words cut', () => {
    expect(found(['  Harris  corner', 'detec-', 'tion'], 'Harris corner detection')).toEqual(['0:Harris  corner', '1:detec', '2:tion']);
    expect(found(['特征', '值 λ'], '特 征值λ')).toEqual(['0:特征', '1:值 λ']);
  });

  it('in capitals or small letters', () => {
    expect(found(['The HARRIS detector'], 'harris')).toEqual(['0:HARRIS']);
  });

  it('the first time they are there', () => {
    expect(findWords(['a b a', 'a'], 'a')).toEqual([{ paragraphIndex: 0, start: 0, end: 1 }]);
  });

  it('nothing where they are not, or where there are none', () => {
    expect(findWords(['abc'], 'abd')).toEqual([]);
    expect(findWords(['abc'], ' \uf0a7 ')).toEqual([]);
    expect(findWords([], 'a')).toEqual([]);
  });
});
