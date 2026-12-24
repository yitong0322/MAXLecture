// A course on the canvas: its tree with a branch for each lecture, opened down to the lectures' chapters; the names that
// are folded carry the lines of the cards under them; a lecture is renamed and carried among the others but never
// deleted, and what a lecture says stays in it.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { createEdge } from '../../../src/shared/factories';
import { TopNavOverlay } from '../../../src/web/components/panels/TopNavOverlay';
import { UploadDropzone } from '../../../src/web/components/panels/UploadDropzone';
import { tidy } from '../../../src/web/components/shared/frameworkActions';
import { useSidebarUi } from '../../../src/web/store/sidebarUi';
import { useNaming } from '../../../src/web/store/writing';
import { carryTo, letGo, onScreen, piece, settled, store, take } from '../../helpers/canvas';
import { documentOf, folderOf, lectureOf } from '../../helpers/course';
import { openCourseCanvas } from '../../helpers/courseCanvas';
import { cardId, nodeId, shape } from '../../helpers/lecture';

const one = lectureOf('ws_1', { title: '第一讲', tree: [{ title: 'A', kids: [{ title: 'a', pages: [1, 2] }, { title: 'b', pages: [3, 3] }] }, { title: 'B', pages: [4, 5] }] });
const two = lectureOf('ws_2', { title: '第二讲', tree: [{ title: 'C', kids: [{ title: 'c', pages: [1, 4] }, { title: 'mine', mine: [] }] }, { title: 'D', pages: [5, 6] }] });
const folder = folderOf('fld_ml', '机器学习', [documentOf(one), documentOf(two)]);
const START = '第一讲(A(a b) B) 第二讲(C(c mine) D)';
/** From a card of the first lecture to one of the second. */
const across = createEdge({ id: 'far a c', workspaceId: 'crs_fld_ml', sourceBoxId: cardId('a'), targetBoxId: cardId('c'), relationType: 'example' });

const open = () => openCourseCanvas(folder, [one, two], [across]);
const now = () => shape(store().snapshot!);
const label = (t: string) => (t === 'root' ? t : `label:${t.startsWith('ws_') ? t : nodeId(t)}`);
const shown = (t: string) => piece(label(t)) !== null;
const knob = (t: string) => piece(label(t))!.querySelector<HTMLButtonElement>('.mx-branch');
const nameOn = (t: string) => piece(label(t))!.querySelector<HTMLElement>('.mx-label')!;
const pick = async (t: string) => {
  fireEvent.click(nameOn(t));
  await settled();
};
const press = async (key: string, on: Element = document.body) => {
  fireEvent.keyDown(on, { key });
  await settled();
};
const tools = () => screen.queryByRole('toolbar', { name: '这一节' });
const offered = () => within(tools()!).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);
const marks = () => [document.querySelector('.mx-into')?.getAttribute('data-kind'), document.querySelector('.mx-comes') !== null];

beforeEach(() => {
  useNaming.setState({ id: null });
  useSidebarUi.setState({ selectedTreeNodeId: null });
});

describe('the tree of a course', () => {
  it('has a branch for each lecture, opened down to its chapters; what is in a chapter is folded away', async () => {
    await open();
    expect(store().snapshot!.workspace.view).toBe('tree');
    expect(['root', 'ws_1', 'ws_2', 'A', 'B', 'C', 'D'].every(shown)).toBe(true);
    expect(['a', 'b', 'c', 'mine'].some(shown)).toBe(false);
    expect(knob('A')).toHaveTextContent('2');
    expect(knob('A')).toHaveAttribute('aria-expanded', 'false');
    expect(knob('B')).toBeNull();
    expect(knob('ws_1')).toHaveAttribute('aria-expanded', 'true');
  });

  it('opens at its beginning: the name of the course and its first lecture', async () => {
    const many = Array.from({ length: 12 }, (_, l) => lectureOf(`ws_m${l}`, { title: `讲${l}`, tree: Array.from({ length: 8 }, (_, c) => ({ title: `m${l}.${c}`, pages: [c + 1, c + 1] as [number, number] })) }));
    await openCourseCanvas(folderOf('fld_m', '很多讲', many.map(documentOf)), many);
    for (const t of ['root', 'ws_m0', 'm0.0']) {
      const { top, bottom } = onScreen(label(t));
      expect(top).toBeGreaterThanOrEqual(80);
      expect(bottom).toBeLessThan(460);
    }
  });

  it('a knob shows what is folded away and folds it again; that is no step to undo', async () => {
    await open();
    fireEvent.click(knob('A')!);
    await settled();
    expect(shown('a') && shown('b')).toBe(true);
    expect(knob('A')).toHaveAttribute('aria-expanded', 'true');
    expect(onScreen(label('a')).left).toBeGreaterThan(onScreen(label('A')).right);
    fireEvent.click(knob('ws_2')!);
    await settled();
    expect(['C', 'D', 'c'].some(shown)).toBe(false);
    expect(knob('ws_2')).toHaveTextContent('4');
    expect(store().canUndo()).toBe(false);
  });

  it('a folded name carries the lines of the cards in it: picked, its line to another lecture comes up', async () => {
    await open();
    await pick('A');
    expect(document.querySelector('g.mx-link[data-line="far a c"]')).not.toBeNull();
    expect([...document.querySelectorAll('.mx-end')].map((r) => r.getAttribute('data-end'))).toContain(label('C'));
    expect(piece(label('A'))!.querySelector('[aria-label="连到别的章"]')).not.toBeNull();
  });

  it('what is found or made in a folded chapter is shown', async () => {
    await open();
    act(() => store().focusBox(cardId('mine')));
    await settled();
    expect(shown('mine')).toBe(true);
    expect(knob('C')).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('what is for one lecture only', () => {
  it('import and export are off in a course, and say why', async () => {
    await open();
    render(
      <>
        <UploadDropzone />
        <TopNavOverlay onExport={() => undefined} />
      </>,
    );
    const importing = screen.getByRole('button', { name: '导入' });
    expect(importing).toBeDisabled();
    expect(importing.title).toMatch(/课程/);
    const exporting = screen.getByRole('button', { name: '导出' });
    expect(exporting).toBeDisabled();
    expect(exporting.title).toMatch(/课程/);
  });
});

describe('整理 in a course', () => {
  it('moves sections only within a chapter of a lecture: the lectures and their chapters keep their order', async () => {
    const three = lectureOf('ws_3', { title: '第三讲', tree: [{ title: 'P', pages: [1, 1] }, { title: 'Q', pages: [2, 2] }, { title: 'R', pages: [3, 3] }], links: [['P', 'R', 'derive']] });
    await openCourseCanvas(folderOf('fld_3', '一门课', [documentOf(three), documentOf(one)]), [three, one]);
    act(() => tidy());
    await settled();
    expect(now()).toBe('第三讲(P Q R) 第一讲(A(a b) B)');
  });
});

describe('the lectures in the tree of a course', () => {
  it('a lecture is renamed there, but not taken away', async () => {
    await open();
    await pick('ws_1');
    expect(offered()).not.toContain('删除');
    await press('Delete');
    await press('Backspace');
    expect(now()).toBe(START);
    await press('F2');
    fireEvent.change(screen.getByRole('textbox', { name: '名称' }), { target: { value: '导论' } });
    await press('Enter', screen.getByRole('textbox', { name: '名称' }));
    expect(now()).toBe('导论(A(a b) B) 第二讲(C(c mine) D)');
  });

  it('a lecture carried before another changes places with it', async () => {
    await open();
    const first = onScreen(label('ws_1'));
    take(label('ws_2'));
    carryTo(first.left + 20, first.top + 2);
    expect(marks()).toEqual([undefined, true]);
    await letGo(first.left + 20, first.top + 2);
    expect(now()).toBe('第二讲(C(c mine) D) 第一讲(A(a b) B)');
  });

  it('a lecture does not go into another one, nor into a section', async () => {
    await open();
    for (const onto of ['ws_1', 'B']) {
      const at = onScreen(label(onto));
      take(label('ws_2'));
      carryTo(at.left + 20, (at.top + at.bottom) / 2);
      expect(marks()).toEqual([undefined, false]);
      await letGo(at.left + 20, (at.top + at.bottom) / 2);
    }
    expect(now()).toBe(START);
  });

  it('what a lecture says stays in it; a card of the user’s own goes to any lecture', async () => {
    await open();
    const B = onScreen(label('B'));
    take(label('C'));
    carryTo(B.left + 20, (B.top + B.bottom) / 2);
    expect(marks()).toEqual([undefined, false]);
    await letGo(B.left + 20, (B.top + B.bottom) / 2);
    expect(now()).toBe(START);

    fireEvent.click(knob('C')!);
    await settled();
    const there = onScreen(label('B'));
    take(label('mine'));
    carryTo(there.left + 20, (there.top + there.bottom) / 2);
    expect(marks()).toEqual(['label', false]);
    await letGo(there.left + 20, (there.top + there.bottom) / 2);
    expect(now()).toBe('第一讲(A(a b) B[B](mine)) 第二讲(C(c) D)');
    expect(store().snapshot!.boxes.find((b) => b.id === cardId('mine'))!.workspaceId).toBe('ws_1');
  });
});
