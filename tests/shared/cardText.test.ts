import { describe, expect, it } from 'vitest';
import { headingsAgain, markedIn, paragraphsOf, rangesIn, withoutRepeats, type Marked } from '../../src/shared/cardText';
import { createBox } from '../../src/shared/factories';
import type { FoldBox, Quote, TextRange } from '../../src/shared/types';

const ws = 'ws';
const card = (paragraphs: Array<[text: string, page: number | null]>): FoldBox =>
  createBox({ type: 'fold', workspaceId: ws, id: 'card', payload: { sourceId: 'src', paragraphs: paragraphs.map(([text, pageNumber], i) => ({ sourceParagraphIndex: i, text, pageNumber })) } });
const lagrange = card([['考虑在约束下最小化 f(x)。', 3], ['拉格朗日乘子法引入新变量 λ。', 4], ['On page four, two paragraphs.', 4]]);
const onPage = (text: string, page: number, sourceId = 'src'): Quote => ({ text, sourceId, page, rects: [] });
const range = (paragraphIndex: number, start: number, end: number): TextRange => ({ paragraphIndex, start, end });

describe('where words are in the original words of a card', () => {
  const wordsAt = (quote: Quote) => rangesIn(lagrange, quote).map(({ paragraphIndex, start, end }) => lagrange.payload.paragraphs[paragraphIndex].text.slice(start, end));

  it('those of a page are looked for among what the card has of that page', () => {
    expect(rangesIn(lagrange, onPage('乘子法', 4))).toEqual([range(1, 4, 7)]);
    expect(rangesIn(lagrange, onPage('乘子法', 3))).toEqual([]);
    expect(rangesIn(lagrange, onPage('乘子法', 4, 'another'))).toEqual([]);
    expect(rangesIn(lagrange, onPage('从来没有的字', 4))).toEqual([]);
  });

  it('they may go over several paragraphs', () => {
    expect(wordsAt(onPage('新变量 λ。 On page four', 4))).toEqual(['新变量 λ。', 'On page four']);
  });

  it('those marked in the card itself are where they were marked, as far as the paragraph goes', () => {
    const inCard = (ranges: TextRange[], boxId = 'card'): Quote => ({ text: '', boxId, ranges });
    expect(rangesIn(lagrange, inCard([range(0, 2, 4), range(1, 0, 99)]))).toEqual([range(0, 2, 4), range(1, 0, 15)]);
    expect(rangesIn(lagrange, inCard([range(7, 0, 2), range(0, 50, 60)]))).toEqual([]);
    expect(rangesIn(lagrange, inCard([range(0, 2, 4)], 'another'))).toEqual([]);
  });
});

describe('the points of a card', () => {
  const left = (takeaway: string, ...key: string[]) => withoutRepeats({ takeaway, key }).key;

  it('do not say again what the sentence above them says, however it is spaced, set and ended', () => {
    expect(left('k 取 0.04–0.06，不用解特征值。R 大 → 角点；R < 0 → 边。', '$R=\\det M-k\\,(\\operatorname{tr} M)^2$', 'k 取 0.04–0.06, 不用解特征值', 'R 大 → 角点；R < 0 → 边。')).toEqual(['$R=\\det M-k\\,(\\operatorname{tr} M)^2$']);
    expect(left('The **L1 loss** keeps low frequencies.', 'the L1 loss keeps low frequencies')).toEqual([]);
  });

  it('nor what one of them has said', () => {
    expect(left('', 'D0 是截止半径，越小越模糊', 'D0 是截止半径', '越小越模糊。', '有振铃')).toEqual(['D0 是截止半径，越小越模糊', '有振铃']);
  });

  it('are kept when they say more, or the same of something else', () => {
    const points = ['R < 0 → 边', 'R = 1.5', 'R 大 → 角点，再取局部极大'];
    expect(left('R > 0 → 边；R = 15；R 大 → 角点。', ...points)).toEqual(points);
  });
});

describe('the headings a text begins with', () => {
  const again = (texts: string[], above: string[], file = '') => headingsAgain(card(texts.map((t) => [t, null])), above, file);

  it('are there again when they are the names above it, however they are numbered and set', () => {
    expect(again(['优化器', '第一章 **动量法**', '累积梯度'], ['优化器', '动量法'])).toEqual([0, 1]);
    expect(again(['Chapter 2: Adam', 'It has two moments.'], ['Adam'])).toEqual([0]);
  });

  it('only at its beginning, and only those names', () => {
    expect(again(['累积梯度', '动量法'], ['动量法'])).toEqual([]);
    expect(again(['为什么更快', '动量法', '…'], ['动量法'])).toEqual([]);
  });

  it('the title of the file stays when it stands nowhere else, and the heading after it goes', () => {
    expect(again(['优化器', '动量法', '累积梯度'], ['week3', '动量法'], '优化器')).toEqual([1]);
  });

  it('stay when there is nothing else', () => {
    expect(again(['动量法'], ['动量法'])).toEqual([]);
  });

  it('a page has what the file draws on it', () => {
    expect(headingsAgain(card([['动量法', 1], ['累积梯度', 1]]), ['动量法'], '')).toEqual([]);
  });
});

describe('the original words of a card', () => {
  const mark = (id: string, quote: Quote, color: Marked['color'] = 'yellow'): Marked => ({ id, quote, color });
  const parts = (marked: Marked[], index = 1) => paragraphsOf(lagrange, marked)[index].parts.map((p) => [p.text, p.marks.map((m) => m.id).join()]);

  it('come with their pages, cut where something is marked', () => {
    expect(paragraphsOf(lagrange, []).map((p) => [p.pageNumber, p.parts.map((x) => x.text)])).toEqual([[3, ['考虑在约束下最小化 f(x)。']], [4, ['拉格朗日乘子法引入新变量 λ。']], [4, ['On page four, two paragraphs.']]]);
    expect(parts([mark('h', onPage('乘子法', 4))])).toEqual([['拉格朗日', ''], ['乘子法', 'h'], ['引入新变量 λ。', '']]);
  });

  it('are cut where marks overlap', () => {
    expect(parts([mark('h', onPage('拉格朗日', 4)), mark('n', onPage('日乘子', 4))])).toEqual([['拉格朗', 'h'], ['日', 'h,n'], ['乘子', 'n'], ['法引入新变量 λ。', '']]);
  });

  it('say where each part stands, for what is selected in it', () => {
    expect(paragraphsOf(lagrange, [mark('h', onPage('乘子法', 4))])[1].parts.map((p) => p.start)).toEqual([0, 4, 7]);
  });

  it('an empty paragraph is one empty part', () => {
    expect(paragraphsOf(card([['', 1]]), [])[0].parts).toEqual([{ text: '', start: 0, marks: [], pieces: [] }]);
  });
});

describe('what words are marked', () => {
  it('a highlight in its colour, what a note is about in that of the note, what a question is about in none', () => {
    const quote = onPage('乘子法', 4);
    const boxes = [
      lagrange,
      createBox({ type: 'highlight', workspaceId: ws, id: 'h', payload: { quote, color: 'green' } }),
      createBox({ type: 'note', workspaceId: ws, id: 'on words', payload: { quote, colorTheme: 'pink' } }),
      createBox({ type: 'note', workspaceId: ws, id: 'free' }),
      createBox({ type: 'qa', workspaceId: ws, id: 'q', payload: { quote } }),
      createBox({ type: 'qa', workspaceId: ws, id: 'on the page' }),
    ];
    expect(markedIn(boxes)).toEqual([{ id: 'h', quote, color: 'green', style: 'highlight' }, { id: 'on words', quote, color: 'pink' }, { id: 'q', quote, color: null }]);
  });
});
