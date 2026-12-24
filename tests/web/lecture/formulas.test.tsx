// The original of a file without pages has its formulas typeset, and they are words of it like any others.
import { act, createEvent, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import type { CanvasBox, TextQuote } from '../../../src/shared/types';
import { reveal } from '../../../src/web/components/panels/GlobalSearchModal';
import { showSource } from '../../../src/web/store/askAi';
import { searchWorkspaceBoxes } from '../../../src/web/utils/search';
import { openLecture, settled, store } from '../../helpers/canvas';
import { cardId, highlight, makeLecture } from '../../helpers/lecture';
import { moveTo, pressOn, release, select, textsIn } from '../../helpers/pageText';

const FIRST = '动量 $v_t = \\beta v_{t-1}$ 记住方向。';
const SECOND = '每一步：\n$$w_t = w_{t-1} - \\eta v_t$$\n再算下一步。';
const FORMULA = '$v_t = \\beta v_{t-1}$';
const open = (...extras: Array<(ws: string) => CanvasBox>) =>
  openLecture(makeLecture({ kind: 'markdown', pageCount: null, tree: [{ title: 'A', text: [FIRST, SECOND, '这里 $\\frac{1$ 写错了'] }], extras: (ws) => extras.map((e) => e(ws)) }));
const paragraph = (i: number) => document.querySelector<HTMLElement>(`.mx-original [data-paragraph-index="${i}"]`)!;
const formulas = (i: number) => [...paragraph(i).querySelectorAll<HTMLElement>('.mx-formula')];
const text = `text:${cardId('A')}`;
const pressColor = async () => {
  fireEvent.click(within(screen.getByRole('toolbar', { name: '选中的字' })).getByRole('radio', { name: '黄色' }));
  await settled();
};
const added = () => store().snapshot!.boxes.filter((b) => b.type === 'highlight');
const quote = (words: string): TextQuote => ({ text: words, boxId: cardId('A'), ranges: [{ paragraphIndex: 0, start: FIRST.indexOf(words), end: FIRST.indexOf(words) + words.length }] });

describe('formulas in the original of a file without pages', () => {
  it('are typeset, in the line and on lines of their own', async () => {
    await open();
    expect(formulas(0).map((f) => [f.getAttribute('aria-label'), !!f.querySelector('.katex'), !!f.querySelector('.katex-display')])).toEqual([['v_t = \\beta v_{t-1}', true, false]]);
    expect(formulas(1).map((f) => !!f.querySelector('.katex-display'))).toEqual([true]);
  });

  it('one that cannot be read stays as it is written', async () => {
    await open();
    expect(formulas(2)).toEqual([]);
    expect(paragraph(2).textContent).toBe('这里 $\\frac{1$ 写错了');
  });

  it('the sign that ends a sentence stays on the line of the formula before it', async () => {
    await openLecture(makeLecture({ kind: 'markdown', pageCount: null, tree: [{ title: 'A', text: ['取 $0.9$。）然后 $x$ 再'] }] }));
    expect([...paragraph(0).querySelectorAll('.mx-formula-end')].map((s) => s.lastChild!.textContent)).toEqual(['。）']);
  });

  it('are selected whole, with the places of their words in the file', async () => {
    await open();
    await select(text, '动量', 'beta');
    expect(formulas(0)[0]).toHaveAttribute('data-selected', 'true');
    await pressColor();
    expect(added()).toMatchObject([{ payload: { quote: quote(`动量 ${FORMULA}`) } }]);
    expect(formulas(0)[0]).not.toHaveAttribute('data-selected');
  });

  it('words after one are where the file has them, and are copied as it writes them', async () => {
    await open();
    await select(text, '记住', '再算');
    const copied = createEvent.copy(document.body);
    const setData = vi.fn();
    Object.assign(copied, { clipboardData: { setData } });
    fireEvent(document.body, copied);
    expect(setData).toHaveBeenCalledWith('text/plain', '记住方向。\n每一步：\n$$w_t = w_{t-1} - \\eta v_t$$\n再算');
    await pressColor();
    expect(added()).toMatchObject([{ payload: { quote: { ranges: [{ paragraphIndex: 0, start: FIRST.indexOf('记住'), end: FIRST.length }, { paragraphIndex: 1, start: 0, end: SECOND.indexOf('再算') + 2 }] } } }]);
  });

  it('one alone is selected by a press on it', async () => {
    await open();
    await select(text, 'beta');
    await pressColor();
    expect(added()).toMatchObject([{ payload: { quote: quote(FORMULA) } }]);
  });

  it('from one back to the words before it, it is selected too', async () => {
    await open();
    await pressOn(text, 'beta');
    window.getSelection()!.collapse(textsIn(paragraph(0))[0], 2); // Chrome finds no letter under the mouse
    await moveTo(text, '动');
    await release();
    await pressColor();
    expect(added()).toMatchObject([{ payload: { quote: quote(`量 ${FORMULA}`) } }]);
  });

  it('two clicks select it', async () => {
    await open();
    fireEvent.click(formulas(0)[0].firstElementChild!, { detail: 2 });
    await settled();
    await pressColor();
    expect(added()).toMatchObject([{ payload: { quote: quote(FORMULA) } }]);
  });

  it('a mark is one mark over the words and the formula, and is listed with the formula typeset', async () => {
    await open((ws) => highlight(ws, 'marked', quote(`动量 ${FORMULA}`), 'green'));
    const marks = [...paragraph(0).querySelectorAll('[data-marks]')];
    expect(marks).toHaveLength(1);
    expect(marks[0].querySelector('.mx-formula .katex')).not.toBeNull();
    act(() => store().setView('nested'));
    await settled();
    expect(document.querySelector('.mx-marks .mx-marked .katex')).not.toBeNull();
    expect(document.querySelector('.mx-marks .mx-marked')!.textContent).not.toContain('$');
  });

  it('search leads to one by what is written in it, and it lights up', async () => {
    await open();
    const [hit] = searchWorkspaceBoxes(store().snapshot!.boxes, 'beta v');
    act(() => reveal(hit, 'beta v'));
    await settled();
    expect([...document.querySelectorAll('.mx-flash')].map((s) => !!s.querySelector('.mx-formula'))).toEqual([true]);
  });

  it('the source of an answer lights up with its formulas', async () => {
    await open();
    act(() => showSource({ excerpts: [{ documentId: 'ws_lecture', sourceId: 'src', page: null, cardId: cardId('A'), text: FIRST }] } as never, '动量'));
    await settled();
    const lit = [...document.querySelectorAll('.mx-flash')];
    expect(lit).toHaveLength(1);
    expect(lit[0].closest('p')).toBe(paragraph(0));
    expect(lit[0].querySelector('.mx-formula')).not.toBeNull();
  });
});
