import { describe, expect, it } from 'vitest';
import { paragraphsOf, type Marked } from '../../src/shared/cardText';
import { createBox } from '../../src/shared/factories';
import { formulasIn } from '../../src/shared/formulas';
import type { TextRange } from '../../src/shared/types';

const texs = (text: string) => formulasIn(text).map((f) => (f.display ? [f.tex] : f.tex));

describe('the formulas of a text', () => {
  it('are between dollar signs: one in its line, two on a line of its own', () => {
    expect(texs('步长 $\\eta$ 和 $v_t = \\beta v_{t-1}$。')).toEqual(['\\eta', 'v_t = \\beta v_{t-1}']);
    expect(texs('先算\n$$\nv_t = g_t\n$$\n再走')).toEqual([['v_t = g_t']]);
  });

  it('one on a line of its own takes the end of that line along', () => {
    const text = '先算\n$$g$$\n再走';
    expect(formulasIn(text).map((f) => text.slice(f.start, f.end))).toEqual(['$$g$$\n']);
  });

  it('prices, signs written as signs, and code are none', () => {
    expect(texs('一本 $5，两本 $ 9')).toEqual([]);
    expect(texs('from $5 to $10')).toEqual([]);
    expect(texs('\\$x\\$ and `$HOME/$PATH$`')).toEqual([]);
    expect(texs('```sh\necho $a$\n```')).toEqual([]);
    expect(texs('~~~\necho $a$\n~~~')).toEqual([]);
  });
});

describe('the original words of a card with formulas', () => {
  const text = '动量 $v_t$ 记住方向';
  const card = (pageNumber: number | null) => createBox({ type: 'fold', workspaceId: 'ws', id: 'card', payload: { sourceId: 'src', paragraphs: [{ sourceParagraphIndex: 0, text, pageNumber }] } });
  const marked = (start: number, end: number): Marked => ({ id: 'm', color: 'yellow', quote: { text: text.slice(start, end), boxId: 'card', ranges: [{ paragraphIndex: 0, start, end } satisfies TextRange] } });
  const parts = (marks: Marked[], page: number | null = null) => paragraphsOf(card(page), marks)[0].parts.map((p) => [p.marks.length, p.pieces.map((x) => (x.formula ? [x.formula.tex] : x.text))]);

  it('come in pieces', () => {
    expect(parts([])).toEqual([[0, ['动量 ', ['v_t'], ' 记住方向']]]);
  });

  it('what marks some signs of a formula marks all of it', () => {
    expect(parts([marked(5, 6)])).toEqual([[0, ['动量 ']], [1, [['v_t']]], [0, [' 记住方向']]]);
    expect(parts([marked(0, 5)])).toEqual([[1, ['动量 ', ['v_t']]], [0, [' 记住方向']]]);
  });

  it('a page is as the file draws it, and its dollars are dollars', () => {
    expect(parts([], 3)).toEqual([[0, [text]]]);
  });
});
