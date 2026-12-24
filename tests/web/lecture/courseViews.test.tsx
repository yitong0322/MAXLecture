// 通读 and 嵌套框 of a course: every lecture one after the other, each as it is when it is opened alone, its pages called
// by the lecture they are in; and the rules of the course hold there as in its tree.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { createBox, createEdge } from '../../../src/shared/factories';
import type { LectureView, TextLevel, WorkspaceSnapshot } from '../../../src/shared/types';
import { PageCounter } from '../../../src/web/components/lecture/PageCounter';
import { ViewBar } from '../../../src/web/components/lecture/ViewBar';
import { addCardForPage } from '../../../src/web/components/shared/frameworkActions';
import { useSidebarUi } from '../../../src/web/store/sidebarUi';
import { carryTo, letGo, onScreen, piece, pieceIds, settled, showCanvas, store, take, viewport } from '../../helpers/canvas';
import { documentOf, emptyCourse, folderOf, lectureOf } from '../../helpers/course';
import { openCourseCanvas } from '../../helpers/courseCanvas';
import { cardId, nodeId, shape } from '../../helpers/lecture';

const one = lectureOf('ws_1', { title: '第一讲', tree: [{ title: 'A', kids: [{ title: 'a', pages: [1, 2] }, { title: 'b', pages: [3, 3] }] }, { title: 'B', pages: [4, 5] }] });
const two = lectureOf('ws_2', { title: '第二讲', tree: [{ title: 'C', kids: [{ title: 'c', pages: [1, 4] }, { title: 'mine', mine: [] }] }, { title: 'D', pages: [5, 6] }] });
const FOLDER = 'fld_ml';
const folder = folderOf(FOLDER, '机器学习', [documentOf(one), documentOf(two)]);
const START = '第一讲(A(a b) B) 第二讲(C(c mine) D)';

async function open(view: LectureView, level?: TextLevel, courses: WorkspaceSnapshot[] = [], links = [] as Parameters<typeof openCourseCanvas>[2]) {
  await openCourseCanvas(folder, [one, two], links, courses);
  act(() => {
    store().setView(view);
    if (level) store().setLevel(level);
  });
  await settled();
}
const now = () => shape(store().snapshot!);
const heading = (id: string) => piece(`heading:${id}`);
const page = (lecture: string, n: number) => `page:src ${lecture}:${n}`;
const tops = (ids: string[]) => ids.map((id) => onScreen(id).top);
const rising = (list: number[]) => list.every((y, i) => !i || y > list[i - 1]);

beforeEach(() => useSidebarUi.setState({ selectedTreeNodeId: null }));

describe('the views of a course', () => {
  it('all three can be chosen', async () => {
    await openCourseCanvas(folder, [one, two]);
    render(<ViewBar />);
    for (const [name, view] of [['通读', 'read'], ['嵌套框', 'nested'], ['树状图', 'tree']] as const) {
      const pill = screen.getByRole('radio', { name });
      expect(pill).toBeEnabled();
      fireEvent.click(pill);
      await settled();
      expect(store().snapshot!.workspace.view).toBe(view);
    }
  });
});

describe('通读 in a course', () => {
  it('begins as one sentence for each part, the lectures in their order under their names', async () => {
    await open('read');
    expect(store().snapshot!.workspace.views.read.level).toBe('takeaway');
    expect(rising(tops(['heading:ws_1', `heading:${nodeId('A')}`, `gist:${nodeId('a')}`, `gist:${nodeId('b')}`, `heading:${nodeId('B')}`, 'heading:ws_2', `heading:${nodeId('C')}`, `gist:${nodeId('c')}`]))).toBe(true);
    expect(heading('ws_1')).toHaveTextContent('第 1 讲');
    expect(heading('ws_1')).toHaveTextContent('第一讲');
    expect(piece(`gist:${nodeId('c')}`)).toHaveTextContent('第 2 讲 P.1–4');
  });

  it('in Full has every page of every lecture, with what is said about it beside it', async () => {
    await open('read', 'full');
    expect(pieceIds().filter((id) => id.startsWith('page:'))).toHaveLength(one.sources[0].pageCount! + two.sources[0].pageCount!);
    expect(rising(tops(['heading:ws_1', page('ws_1', 1), page('ws_1', 4), 'heading:ws_2', page('ws_2', 1), page('ws_2', 5)]))).toBe(true);
    expect(piece(page('ws_2', 5))).toHaveTextContent('第 2 讲 P.5');
    expect(onScreen(cardId('c')).top).toBeCloseTo(onScreen(page('ws_2', 1)).top);
  });

  it('follows the order of the lectures when it changes', async () => {
    await open('read', 'full');
    act(() => store().change((s) => ({ ...s, treeNodes: s.treeNodes.map((n) => (n.id === 'ws_1' ? { ...n, order: 9 } : n)) })));
    await settled();
    expect(rising(tops(['heading:ws_2', page('ws_2', 1), 'heading:ws_1', page('ws_1', 1)]))).toBe(true);
    expect(piece(page('ws_2', 5))).toHaveTextContent('第 1 讲 P.5');
    act(() => store().undo());
    await settled();
    expect(piece(page('ws_2', 5))).toHaveTextContent('第 2 讲 P.5');
  });

  it('has what is the course’s own under its own name, not in the lecture before it', async () => {
    const own = emptyCourse(FOLDER, '机器学习');
    own.treeNodes.push({ id: 'n_key', workspaceId: own.workspace.id, parentId: null, title: '期末重点', order: 2 });
    own.boxes.push(createBox({ type: 'fold', workspaceId: own.workspace.id, id: 'k1', treeNodeId: 'n_key', payload: { title: '期末重点', status: 'ready' } }));
    await open('read', 'takeaway', [own]);
    expect(heading('n_key')!.querySelector('[data-part="true"]')).not.toBeNull();
    expect(heading(nodeId('C'))!.querySelector('[data-part="true"]')).toBeNull();
    expect(heading('n_key')).not.toHaveTextContent('讲 P.');
  });

  it('counts on through a folder in it, whose name stands over its lectures', async () => {
    const three = lectureOf('ws_3', { title: '补充', tree: [{ title: 'E', pages: [1, 2] }] });
    await openCourseCanvas(folderOf(FOLDER, '机器学习', [documentOf(one), folderOf('fld_in', '期中前', [documentOf(three)]), documentOf(two)]), [one, two, three], [], [emptyCourse('fld_in', '期中前')]);
    act(() => { store().setView('read'); store().setLevel('full'); });
    await settled();
    expect(rising(tops(['heading:ws_1', 'heading:fld_in', 'heading:ws_3', page('ws_3', 1), 'heading:ws_2']))).toBe(true);
    expect(heading('fld_in')).not.toHaveTextContent('第');
    expect([piece(page('ws_3', 1)), piece(page('ws_2', 1))].map((p) => p!.textContent)).toEqual([expect.stringContaining('第 2 讲 P.1'), expect.stringContaining('第 3 讲 P.1')]);
  });

  it('only one lecture shows when only that is to be seen', async () => {
    await open('read', 'full');
    act(() => store().setBranch('ws_2'));
    await settled();
    expect(heading('ws_1')).toBeNull();
    expect(pieceIds().filter((id) => id.startsWith('page:')).every((id) => id.includes('ws_2'))).toBe(true);
    expect(piece(page('ws_2', 5))).toHaveTextContent('第 2 讲 P.5');
  });

  it('the counter says which lecture the page is in', async () => {
    await open('read', 'full');
    render(<PageCounter />);
    expect(screen.getByRole('button', { name: /第 1 讲/ })).toHaveTextContent('第 1 讲 P.1');
  });

  it('a card of the user’s own goes beside a page of another lecture, as one step', async () => {
    await open('read', 'full');
    const there = onScreen(page('ws_1', 4));
    take(cardId('mine'));
    carryTo(there.right + 120, there.top + 40);
    await letGo(there.right + 120, there.top + 40);
    const moved = store().snapshot!.boxes.find((b) => b.id === cardId('mine'))!;
    expect(moved.workspaceId).toBe('ws_1');
    expect(moved.type === 'fold' && moved.payload.pages).toEqual([4, 4]);
    act(() => store().undo());
    expect(now()).toBe(START);
  });

  it('and so does one that stood among the cards of a section; the rest of the section stays', async () => {
    const both = structuredClone(two);
    both.boxes.push(createBox({ type: 'fold', workspaceId: 'ws_2', id: 'own', treeNodeId: nodeId('c'), payload: { title: '我的', status: 'ready', sourceId: 'src ws_2', pages: [2, 2], paragraphs: [] } }));
    await openCourseCanvas(folder, [one, both]);
    act(() => { store().setView('read'); store().setLevel('full'); });
    await settled();
    const there = onScreen(page('ws_1', 4));
    take('own');
    await letGo(there.right + 120, there.top + 40);
    const box = (id: string) => store().snapshot!.boxes.find((b) => b.id === id)!;
    const moved = box('own');
    expect(moved.workspaceId).toBe('ws_1');
    expect(moved.type === 'fold' && [moved.payload.sourceId, moved.payload.pages]).toEqual(['src ws_1', [4, 4]]);
    expect(box(cardId('c')).workspaceId).toBe('ws_2');
    act(() => store().undo());
    expect(box('own')).toMatchObject({ workspaceId: 'ws_2', treeNodeId: nodeId('c') });
  });

  it('a card written for a page of a lecture without cards belongs to that lecture', async () => {
    const bare = { ...structuredClone(two), boxes: [], treeNodes: [] };
    await openCourseCanvas(folder, [one, bare]);
    act(() => { store().setView('read'); store().setLevel('full'); addCardForPage('src ws_2', 3); });
    await settled();
    const made = store().snapshot!.boxes.at(-1)!;
    expect(made.workspaceId).toBe('ws_2');
    expect(made.type === 'fold' && made.payload.pages).toEqual([3, 3]);
  });

  it('a link to a card of another lecture is a tag that names the lecture, and no line', async () => {
    const last = createEdge({ id: 'far', workspaceId: 'crs_fld_ml', sourceBoxId: cardId('B'), targetBoxId: cardId('c'), relationType: 'example' });
    await open('read', 'full', [], [last]);
    expect(document.querySelector('g.mx-link')).toBeNull();
    expect(within(piece(cardId('B'))!).getByRole('button', { name: /第 2 讲 · c/ })).toBeInTheDocument();
  });
});

describe('a course of many pages', () => {
  const many = Array.from({ length: 4 }, (_, l) => lectureOf(`ws_m${l}`, { title: `讲${l}`, tree: Array.from({ length: 12 }, (_, c) => ({ title: `m${l}.${c}`, pages: [c + 1, c + 1] as [number, number] })) }));
  const manyIds = (kind: string) => pieceIds().filter((id) => id.startsWith(kind));
  const words = (id: string) => piece(id)!.textContent;
  const high = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
  // rows and cards have a height here, as in a browser
  beforeEach(() => void Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get(this: HTMLElement) { return this.matches('.mx-gist, .mx-card') ? 120 : high.get!.call(this); } }));
  afterEach(() => void Object.defineProperty(HTMLElement.prototype, 'offsetHeight', high));

  it('draws only what is near the window, and keeps the room of the rest', async () => {
    await openCourseCanvas(folderOf('fld_m', '很多讲', many.map(documentOf)), many);
    act(() => store().setView('read'));
    await settled();
    const [first, last] = [`gist:${nodeId('m0.0')}`, `gist:${nodeId('m3.11')}`];
    expect(manyIds('gist:')).toHaveLength(48);
    expect(words(first)).not.toBe('');
    expect(words(last)).toBe('');
    expect(onScreen(last).bottom - onScreen(last).top).toBeGreaterThan(80);
    const { top } = onScreen(last);
    act(() => store().goTo({ kind: 'section', id: nodeId('m3.11') }));
    await settled();
    expect(words(last)).not.toBe('');
    expect(words(first)).toBe('');
    expect(onScreen(last).top).toBeLessThan(top);
    // what changes meanwhile is measured again, and then put away again
    act(() => store().change((s) => ({ ...s, treeNodes: s.treeNodes.map((n) => (n.id === nodeId('m0.0') ? { ...n, takeaway: '别的一句话' } : n)) })));
    await settled();
    expect(words(first)).toBe('');
  });
});

describe('嵌套框 in a course', () => {
  it('has a box for each lecture with its own chapters in it', async () => {
    await open('nested');
    const [lecture, chapter, other] = [onScreen('frame:ws_1'), onScreen(`frame:${nodeId('A')}`), onScreen('frame:ws_2')];
    expect(chapter.left).toBeGreaterThan(lecture.left);
    expect(chapter.bottom).toBeLessThan(lecture.bottom);
    expect(other.top >= lecture.bottom || other.left >= lecture.right).toBe(true);
  });

  it('a lecture carried before another changes places with it; into one it does not go', async () => {
    await open('nested');
    const first = onScreen('frame:ws_1');
    const chapter = onScreen(`frame:${nodeId('A')}`);
    const name = () => piece('frame:ws_2')!.querySelector('.mx-frame-name')!;
    take('frame:ws_2', name());
    carryTo(chapter.left + 30, chapter.top + 60);
    expect(document.querySelector('.mx-into, .mx-comes')).toBeNull();
    await letGo(chapter.left + 30, chapter.top + 60);
    expect(now()).toBe(START);
    take('frame:ws_2', name());
    await letGo(first.left + 2, first.top + 2);
    expect(now()).toBe('第二讲(C(c mine) D) 第一讲(A(a b) B)');
    act(() => store().undo());
    expect(now()).toBe(START);
  });

  it('at Topic is one page of the chapters by name; one opens in its place and folds again', async () => {
    await open('nested', 'topic');
    expect(piece(`label:${nodeId('A')}`)).toHaveTextContent('A');
    expect(piece(cardId('a'))).toBeNull();
    const knob = (id: string) => piece(id)!.querySelector<HTMLButtonElement>('.mx-branch')!;
    expect(knob(`label:${nodeId('A')}`)).toHaveTextContent('2');
    fireEvent.click(knob(`label:${nodeId('A')}`));
    await settled();
    expect(piece(cardId('a'))).not.toBeNull();
    expect(store().canUndo()).toBe(false);
    fireEvent.click(knob(`frame:${nodeId('A')}`));
    await settled();
    expect(piece(cardId('a'))).toBeNull();
    act(() => store().focusBox(cardId('c')));
    await settled();
    expect(piece(cardId('c'))).not.toBeNull();
    act(() => store().setLevel('takeaway'));
    await settled();
    expect(piece(cardId('a'))).not.toBeNull();
    expect(piece(`frame:${nodeId('A')}`)!.querySelector('.mx-branch')).toBeNull();
  });

  it('the one page opens whole, however it was left in another window', async () => {
    await open('nested', 'topic');
    const whole = viewport();
    act(() => store().setView('tree'));
    await settled();
    act(() => store().saveViewport('nested', { x: 300, y: 300, zoom: 0.2 }));
    cleanup();
    act(() => store().setView('nested'));
    await showCanvas();
    expect(viewport()).toEqual(whole);
  });

  it('what a lecture says stays in it; a card of the user’s own goes to any lecture', async () => {
    await open('nested');
    const inA = onScreen(`frame:${nodeId('A')}`);
    for (const [card, end] of [['c', START], ['mine', '第一讲(A(mine a b) B) 第二讲(C(c) D)']] as const) {
      take(cardId(card));
      await letGo(inA.left + 12, inA.top + 60);
      expect(now()).toBe(end);
    }
    expect(store().snapshot!.boxes.find((b) => b.id === cardId('mine'))!.workspaceId).toBe('ws_1');
  });
});
