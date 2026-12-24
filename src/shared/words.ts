// Words as they come out of a page: its lines joined to sentences, and found again however they were broken.
import type { TextRange } from './types';

const CJK = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/;
/** Chinese, Japanese: no spaces between words. */
export const isCjk = (letter: string): boolean => CJK.test(letter);

/** Join two wrapped lines: no space between CJK characters, drop a trailing hyphen in a broken word. */
export function joinLines(a: string, b: string): string {
  if (!a) return b;
  if (!b) return a;
  const last = a[a.length - 1];
  const first = b[0];
  if (last === '-' && /[A-Za-z]/.test(a[a.length - 2] ?? '') && /[a-z]/.test(first)) return a.slice(0, -1) + b;
  if (isCjk(last) || isCjk(first)) return a + b;
  return `${a} ${b}`;
}

/** What words are known by: spaces and hyphens depend on where a line was broken, and a PDF has no letter for some of its
 * bullets (they come out of it as codes for private use). */
const bare = (text: string): string => text.replace(/[\s\u00AD\uE000-\uF8FF-]/g, '').toLowerCase();

/** Where words are for the first time in texts that follow one another: a range in each text they go over. */
export function findWords(texts: readonly string[], words: string): TextRange[] {
  const wanted = bare(words);
  let letters = '';
  const from: Array<[text: number, at: number]> = [];
  texts.forEach((text, i) => {
    for (let at = 0; at < text.length; at += 1) {
      const here = bare(text[at]);
      letters += here;
      for (const _ of here) from.push([i, at]);
    }
  });
  const start = letters.indexOf(wanted);
  if (!wanted || start < 0) return [];
  const ranges: TextRange[] = [];
  for (const [paragraphIndex, at] of from.slice(start, start + wanted.length)) {
    const last = ranges.at(-1);
    if (last?.paragraphIndex === paragraphIndex) last.end = at + 1;
    else ranges.push({ paragraphIndex, start: at, end: at + 1 });
  }
  return ranges;
}
