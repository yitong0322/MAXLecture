// 树状图, where the whole framework is put in order: a name is carried to another place with all that hangs on it, gets
// one after it or in it, another name, or goes; with the mouse and with the keyboard.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { KnowledgeTreeSection } from '../../../src/web/components/panels/KnowledgeTreeSection';
import { useSidebarUi } from '../../../src/web/store/sidebarUi';
import { useNaming } from '../../../src/web/store/writing';
import { carryTo, letGo, onScreen, openLecture, piece, settled, store, take } from '../../helpers/canvas';
import { cardId, makeLecture, nodeId, shape, type Section } from '../../helpers/lecture';

const leaf = (title: string, page: number): Section => ({ title, pages: [page, page] });
const lecture = () =>
  makeLecture({
    title: 'Point Features',
    pageCount: 12,
    tree: [{ title: 'A', pages: [1, 1], kids: [leaf('a', 2), leaf('b', 3)] }, leaf('B', 5), { title: 'C', kids: [leaf('c', 7), { title: 'D', kids: [leaf('d', 9)] }] }, { title: 'E' }],
  });
const START = 'A[A](a b) B C(c D(d)) E∅';
const now = () => shape(store().snapshot!);
const label = (t: string) => (t === 'root' ? t : `label:${nodeId(t)}`);
const nameOn = (t: string) => piece(label(t))!.querySelector<HTMLElement>('.mx-label')!;
const picked = () => useSidebarUi.getState().selectedTreeNodeId;
const pick = async (t: string) => {
  fireEvent.click(nameOn(t));
  await settled();
};
const press = async (key: string, on: Element = document.body) => {
  const went = fireEvent.keyDown(on, { key });
  await settled();
  return went;
};
const field = () => screen.getByRole('textbox', { name: '名称' });
const write = async (value: string, then = 'Enter') => {
  fireEvent.change(field(), { target: { value } });
  await press(then, field());
};
const tools = () => screen.queryByRole('toolbar', { name: '这一节' });
const offered = () => within(tools()!).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);
const use = async (name: string) => {
  fireEvent.click(within(tools()!).getByRole('button', { name }));
  await settled();
};
const marks = () => [document.querySelector('.mx-into')?.getAttribute('data-kind'), document.querySelector('.mx-comes') !== null];

beforeEach(() => useNaming.setState({ id: null }));

describe('carried to another place', () => {
  it('onto another name: there it hangs from now on with all that hangs on it, and the boxes have it so too', async () => {
    await openLecture(lecture(), 'tree');
    const B = onScreen(label('B'));
    take(label('C'));
    carryTo(B.left + 20, (B.top + B.bottom) / 2);
    expect(marks()).toEqual(['label', false]);
    expect(document.querySelector('.mx-carry-name')).toHaveTextContent('C');
    expect(['C', 'c', 'D', 'd', 'B'].map((t) => piece(label(t))!.className.includes('mx-carried'))).toEqual([true, true, true, true, false]);
    await letGo(B.left + 20, (B.top + B.bottom) / 2);
    expect(now()).toBe('A[A](a b) B[B](C(c D(d))) E∅');
    expect(picked()).toBe(nodeId('C'));
    expect(onScreen(label('C')).left).toBeGreaterThan(onScreen(label('B')).right);
    act(() => store().setView('nested'));
    await settled();
    const [outer, inner] = [onScreen(`frame:${nodeId('B')}`), onScreen(`frame:${nodeId('C')}`)];
    expect(inner.left > outer.left && inner.right < outer.right && inner.top > outer.top && inner.bottom < outer.bottom).toBe(true);
    act(() => store().undo());
    expect(now()).toBe(START);
  });

  it('between two names: a line shows where it comes in', async () => {
    await openLecture(lecture(), 'tree');
    const a = onScreen(label('a'));
    take(label('d'));
    carryTo(a.left + 20, a.top + 2);
    expect(marks()).toEqual([undefined, true]);
    await letGo(a.left + 20, a.top + 2);
    expect(now()).toBe('A[A](d a b) B C(c D∅) E∅');
  });

  it('onto the name of the lecture it becomes its last chapter', async () => {
    await openLecture(lecture(), 'tree');
    const root = onScreen('root');
    take(label('b'));
    await letGo(root.left + 20, root.top + 10);
    expect(now()).toBe('A[A](a) B C(c D(d)) E∅ b');
  });

  it('not into itself, nor where it is already', async () => {
    await openLecture(lecture(), 'tree');
    const before = store().snapshot;
    const [d, b] = [onScreen(label('d')), onScreen(label('b'))];
    take(label('C'));
    carryTo(d.left + 20, d.top + 15);
    expect(marks()).toEqual([undefined, false]);
    await letGo(d.left + 20, d.top + 15);
    take(label('a'));
    carryTo(b.left + 20, b.top + 2); // right before this one it is now
    expect(marks()).toEqual([undefined, false]);
    await letGo(b.left + 20, b.top + 2);
    expect(store().snapshot).toBe(before);
  });
});

describe('a name that is picked', () => {
  it('has beside it what one can do with it; the lecture itself cannot go, nor have one beside it', async () => {
    await openLecture(lecture(), 'tree');
    await pick('D');
    expect(nameOn('D')).toHaveAttribute('data-picked', 'true');
    expect(offered()).toEqual(['同级', '下一级', '到通读', '改名', '删除']);
    await use('下一级');
    expect(now()).toBe('A[A](a b) B C(c D(d 新的一节∅)) E∅');
    expect(field()).toHaveFocus();
    expect(tools()).toBeNull();
    await write('练习');
    expect(now()).toBe('A[A](a b) B C(c D(d 练习∅)) E∅');
    await pick('root');
    expect(nameOn('root')).toHaveAttribute('data-picked', 'true');
    expect(offered()).toEqual(['下一级', '改名']);
  });

  it('leads to where it is spoken about in 通读', async () => {
    await openLecture(lecture(), 'tree');
    await pick('B');
    await use('到通读');
    expect(store().snapshot!.workspace.view).toBe('read');
    expect(store().ui.goTo).toMatchObject({ kind: 'section', id: nodeId('B') });
  });

  it('gets another name with a double click; an empty one leaves it as it was', async () => {
    await openLecture(lecture(), 'tree');
    fireEvent.doubleClick(nameOn('B'));
    expect(field()).toHaveValue('B');
    await write('  ');
    expect(now()).toBe(START);
    fireEvent.doubleClick(nameOn('B'));
    await write('角点');
    expect(now()).toBe('A[A](a b) 角点 C(c D(d)) E∅'); // the card it is goes by the same name
  });

  it('of the lecture itself it is the name of the document', async () => {
    await openLecture(lecture(), 'tree');
    fireEvent.doubleClick(nameOn('root'));
    expect(field()).toHaveValue('Point Features');
    await write('点特征');
    expect(store().snapshot!.workspace.title).toBe('点特征');
    expect(nameOn('root')).toHaveTextContent('点特征');
  });

  it('gives an empty document its first chapter', async () => {
    await openLecture(makeLecture({ tree: [] }), 'tree');
    await pick('root');
    await use('下一级');
    await write('绪论');
    expect(now()).toBe('绪论∅');
  });
});

describe('with the keyboard', () => {
  it('Enter adds one after it, Tab one in it, each open for its name', async () => {
    await openLecture(lecture(), 'tree');
    await pick('B');
    expect(await press('Enter')).toBe(false);
    await write('例题');
    expect(now()).toBe('A[A](a b) B 例题∅ C(c D(d)) E∅');
    expect(await press('Tab')).toBe(false);
    await press('Escape', field());
    expect(now()).toBe('A[A](a b) B 例题(新的一节∅) C(c D(d)) E∅');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('while one works with the keys the row of buttons is not in the way of the names above; it is back with the pointer', async () => {
    await openLecture(lecture(), 'tree');
    await pick('c');
    const quiet = () => tools()!.parentElement!.dataset.quiet;
    expect(quiet()).toBe('false');
    await press('Enter');
    await write('x');
    expect(quiet()).toBe('true');
    fireEvent.pointerMove(document.body);
    expect(quiet()).toBe('false');
  });

  it('F2 is for another name, ⌫ takes it away; when others are in it, that is asked', async () => {
    await openLecture(lecture(), 'tree');
    await pick('B');
    await press('F2');
    await write('角点');
    expect(now()).toBe('A[A](a b) 角点 C(c D(d)) E∅');
    await press('Backspace');
    expect(now()).toBe('A[A](a b) C(c D(d)) E∅');
    expect(picked()).toBeNull();
    await pick('C');
    await press('Delete');
    expect(now()).toBe('A[A](a b) C(c D(d)) E∅');
    fireEvent.click(screen.getByRole('menuitem', { name: '连里面的 2 张卡片一起删' }));
    await settled();
    expect(now()).toBe('A[A](a b) E∅');
  });

  it('the arrows go from name to name: in, out, up and down in a column; the focus goes along', async () => {
    await openLecture(lecture(), 'tree');
    await pick('C');
    const way: string[] = [];
    for (const key of ['ArrowRight', 'ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowLeft', 'ArrowLeft']) {
      expect(await press(key, document.activeElement!)).toBe(false);
      way.push(picked()!);
      expect(piece(picked() === 'root' ? 'root' : `label:${picked()}`)).toHaveFocus();
    }
    expect(way).toEqual([...['c', 'D', 'd', 'd', 'D', 'c', 'b', 'A', 'B'].map(nodeId), 'root', 'root']);
  });

  it('where no name is picked the keys do what they always do, and they are not for what is picked while something else has the focus', async () => {
    await openLecture(lecture(), 'tree');
    expect(await press('Tab')).toBe(true);
    expect(await press('Enter')).toBe(true);
    await pick('B');
    piece(label('E'))!.focus();
    expect(await press('Tab', piece(label('E'))!)).toBe(true);
    await press('Enter', piece(label('E'))!); // it picks the one that has the focus
    expect([now(), picked()]).toEqual([START, nodeId('E')]);
  });

  it.each(['tree', 'nested'] as const)('in the list of sections at the side they are for that list (%s)', async (view) => {
    await openLecture(lecture(), view);
    render(<KnowledgeTreeSection />);
    const row = screen.getByRole('treeitem', { name: /^B/ });
    fireEvent.click(row);
    await settled();
    expect(screen.getByRole('toolbar', { name: view === 'tree' ? '这一节' : '这张卡片' })).toBeInTheDocument();
    row.focus();
    for (const key of ['Backspace', 'Delete', 'Tab', 'F2']) {
      await press(key, row);
      fireEvent.keyUp(row, { key });
    }
    expect([now(), screen.queryByRole('textbox')]).toEqual([START, null]);
  });

  it('not while one writes, nor under a dialog', async () => {
    await openLecture(lecture(), 'tree');
    await pick('B');
    const elsewhere = document.body.appendChild(document.createElement('input'));
    await press('Backspace', elsewhere);
    elsewhere.remove();
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('aria-modal', 'true');
    await press('Backspace');
    dialog.remove();
    expect(now()).toBe(START);
  });
});

describe('what it leaves alone', () => {
  it('a double click beside the names adds nothing', async () => {
    await openLecture(lecture(), 'tree');
    const before = store().snapshot;
    fireEvent.doubleClick(document.querySelector('.react-flow__pane')!, { clientX: 700, clientY: 800 });
    expect(store().snapshot).toBe(before);
  });

  it('a section that is only its card is one thing with it: picked here, the card is picked among the boxes', async () => {
    await openLecture(lecture(), 'tree');
    await pick('B');
    expect(store().ui.selectedBoxIds).toEqual([cardId('B')]);
    act(() => store().setView('nested'));
    await settled();
    expect(screen.getByRole('toolbar', { name: '这张卡片' })).toBeInTheDocument();
  });
});
