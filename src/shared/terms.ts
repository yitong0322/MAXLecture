// The words a text is about: what a question finds its pages by, and a sentence the lines of a page it comes from.

const STOP_WORDS = new Set(
  'a an the is are was were be been being of in on at for to and or not no what why how when where which who whom whose does do did can could should would will shall may might must this that these those it its with as by from into about than then there here so such if please explain describe tell me mean means meaning difference between compare define give show us we you i our your their them they he she his her'.split(' '),
);
const CJK_STOP = /^(?:什么|么是|是什|为什|怎么|怎样|如何|哪些|一个|这个|那个|可以|我们|的是|是否|一下|请问|解释|讲讲|说说|有什|么区|区别|之间|吗？)$/;

/** The words a text is found by: Latin words (without a plural s), pairs of Chinese characters. */
export function termsOf(text: string): string[] {
  // NFKC: a radical sign is its character (⼤ is 大), a full-width letter its letter
  const lower = text.normalize('NFKC').toLowerCase();
  const words = (lower.match(/[a-z0-9]+(?:[-'][a-z0-9]+)*/g) ?? [])
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w))
    .map((w) => (w.length > 3 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
  const pairs = [...lower.matchAll(/[\u3400-\u9fff]+/g)].flatMap(([run]) => (run.length === 1 ? [run] : Array.from({ length: run.length - 1 }, (_, i) => run.slice(i, i + 2))));
  return [...words, ...pairs.filter((p) => !CJK_STOP.test(p))];
}

/** A line of a page: its words, and how far to the right it goes. */
export interface PageLine {
  text: string;
  right: number;
}

const FULL = 0.85;
const CLOSE = 0.5;

/** Lines that are one point or sentence together: a line goes on from a full one, unless it begins as a new one does. */
function pointsOf(lines: readonly PageLine[]): number[][] {
  const edge = Math.max(...lines.map((l) => l.right));
  const points: number[][] = [];
  lines.forEach(({ text }, i) => {
    const goesOn = i > 0 && lines[i - 1].right >= edge * FULL && !/^\s*[\p{Lu}•●▪◦‣■➢➤►✓\uE000-\uF8FF]/u.test(text);
    if (goesOn) points.at(-1)!.push(i);
    else points.push([i]);
  });
  return points;
}

/** Which of the lines say what `sentence` says, by the words they share; all of them where those do not tell. */
export function linesFor(lines: readonly PageLine[], sentence: string): number[] {
  const all = lines.map((_, i) => i);
  if (lines.length < 2) return all;
  const points = pointsOf(lines).map((at) => ({ at, terms: new Set(termsOf(at.map((i) => lines[i].text).join(' '))) }));
  const scores = points.map(({ terms }) =>
    [...new Set(termsOf(sentence))].reduce((n, t) => (terms.has(t) ? n + Math.log(points.length / points.filter((p) => p.terms.has(t)).length) : n), 0),
  );
  const best = Math.max(...scores);
  return best > 0 ? points.flatMap(({ at }, i) => (scores[i] >= best * CLOSE ? at : [])) : all;
}
