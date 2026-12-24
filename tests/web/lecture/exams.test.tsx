// 往年考题 in a course: their branch, how often a point was asked and by which questions, what a question tests, and a
// question explained by the lectures. A lecture opened alone says the same.
import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { createEdge } from '../../../src/shared/factories';
import { api } from '../../../src/web/api/client';
import { useAskAi } from '../../../src/web/store/askAi';
import { useAway } from '../../../src/web/store/away';
import { useLibraryStore } from '../../../src/web/store/libraryStore';
import { useSidebarPrefs } from '../../../src/web/store/sidebarPrefs';
import { useLinking } from '../../../src/web/store/linking';
import { usePageShapes } from '../../../src/web/store/pageShapes';
import { useSidebarUi } from '../../../src/web/store/sidebarUi';
import { useNaming } from '../../../src/web/store/writing';
import { pressCard } from '../../../src/web/components/shared/linkActions';
import { openLecture, piece, settled, store } from '../../helpers/canvas';
import { documentOf, folderOf, lectureOf } from '../../helpers/course';
import { openCourseCanvas } from '../../helpers/courseCanvas';
import { cardId, nodeId } from '../../helpers/lecture';
import { paperOf } from '../../helpers/paper';

const l1 = lectureOf('ws_1', { title: 'L1', tree: [{ title: 'Filters', kids: [{ title: 'Gaussian', pages: [1, 2] }, { title: 'Median', pages: [3, 3] }] }, { title: 'Edges', pages: [4, 5] }] });
const p23 = paperOf('ws_p23', { year: '2023', name: '期末' }, [{ title: 'Q1 blur', number: '1', words: 'Blur twice.', parts: [{ title: 'Q1(a)', number: '1(a)', words: 'Why?' }, { title: 'Q1(b)', number: '1(b)', words: 'How wide?' }] }]);
const p22 = paperOf('ws_p22', { year: '2022', name: '期中' }, [{ title: 'Q4 find edges', number: '4' }]);
const folder = folderOf('fld_cv', 'CV', [documentOf(p22), documentOf(l1), documentOf(p23)]);
const tested = (q: string, card: string) => createEdge({ id: `${q} > ${card}`, workspaceId: 'crs_fld_cv', sourceBoxId: cardId(q), targetBoxId: cardId(card), relationType: 'tested' });
const LINKS = [tested('Q1(b)', 'Gaussian'), tested('Q1(a)', 'Gaussian'), tested('Q4 find edges', 'Gaussian'), tested('Q1(a)', 'Median'), tested('Q4 find edges', 'Edges')];

const open = () => openCourseCanvas(folder, [p22, l1, p23], LINKS);
const label = (t: string) => piece(`label:${/^(ws|exams)_/.test(t) ? t : nodeId(t)}`);
const mark = (t: string) => label(t)?.querySelector<HTMLButtonElement>('.mx-asked-times') ?? null;
const click = async (el: Element) => {
  fireEvent.click(el);
  await settled();
};
const pick = (t: string) => click(label(t)!.querySelector('.mx-label')!);
const unfold = (t: string) => click(label(t)!.querySelector('.mx-branch')!);
const drawnLinks = () => [...document.querySelectorAll('g.mx-link')].map((g) => g.getAttribute('data-line'));
const testedOnes = () => within(screen.getByRole('group', { name: '考的知识点' })).getAllByRole('button').map((b) => b.textContent);

beforeEach(() => {
  useNaming.setState({ id: null });
  useLinking.setState({ on: false, from: null } as never);
  useSidebarUi.setState({ selectedTreeNodeId: null });
  useAway.setState({ forId: null, links: [] });
  useAskAi.setState({ pending: [], lit: null, focus: 0 });
  useSidebarPrefs.getState().setChatOpen(false);
  useLibraryStore.setState({ nodes: [folder], status: 'ready' });
});

describe('往年考题 in the tree of a course', () => {
  it('are a branch of their own with each paper folded, saying which it is; the branch has no other name', async () => {
    await open();
    expect(label('exams_fld_cv')!.querySelector('.mx-label-head')!.textContent).toBe('往年考题'); // no pages: each paper is a file
    expect(label('ws_p23')).toHaveTextContent('2023 期末');
    expect(label('Q1 blur')).toBeNull();
    fireEvent.doubleClick(label('exams_fld_cv')!.querySelector('.mx-label')!);
    await settled();
    expect(useNaming.getState().id).toBeNull();
    await pick('exams_fld_cv');
    expect(screen.queryByRole('toolbar', { name: '这一节' })).toBeNull();
  });

  it('a point says how often it was asked, a question with parts once; folded names count what is in them', async () => {
    await open();
    expect(mark('Filters')).toHaveTextContent('考过 2 次');
    expect(mark('Edges')).toHaveTextContent('考过 1 次');
    await unfold('Filters');
    expect(mark('Filters')).toBeNull();
    expect(mark('Gaussian')).toHaveTextContent('考过 2 次');
    expect(mark('Median')).toHaveTextContent('考过 1 次');
    // and no other sign of these links
    expect(label('Gaussian')!.querySelector('[aria-label="连到别的章"]')).toBeNull();
    await pick('Gaussian');
    expect(drawnLinks()).toEqual([]);
  });

  it('a click lists the questions, the newest first; one of them leads to it', async () => {
    await open();
    await click(mark('Filters')!);
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['2023 期末 Q1(a)(b)', '2022 期中 Q4 · find edges']);
    await click(screen.getAllByRole('menuitem')[1]);
    expect(label('Q4 find edges')).not.toBeNull();
    expect(useSidebarUi.getState().selectedTreeNodeId).toBe(nodeId('Q4 find edges'));
  });

  it('a question that is picked shows what it tests, with its lines; one of them leads there', async () => {
    await open();
    await unfold('ws_p23');
    await pick('Q1 blur');
    expect(testedOnes()).toEqual(['Gaussian', 'Median']);
    await unfold('Q1 blur');
    await pick('Q1 blur');
    expect(testedOnes()).toEqual(['Gaussian', 'Median']);
    await pick('Q1(a)');
    expect(testedOnes()).toEqual(['Gaussian', 'Median']);
    expect(drawnLinks().sort()).toEqual(['Q1(a) > Gaussian', 'Q1(a) > Median']);
    await click(within(screen.getByRole('group', { name: '考的知识点' })).getByText('Median'));
    expect(label('Median')).not.toBeNull();
    expect(useSidebarUi.getState().selectedTreeNodeId).toBe(nodeId('Median'));
  });

  it('a link the user makes between a question and a point is 考过, from either end, and can only be taken away', async () => {
    await open();
    act(() => {
      useLinking.setState({ from: cardId('Edges') });
      pressCard(cardId('Q1(a)'));
    });
    await settled();
    const made = store().snapshot!.edges.at(-1)!;
    expect(made).toMatchObject({ relationType: 'tested', sourceBoxId: cardId('Q1(a)'), targetBoxId: cardId('Edges') });
    const row = screen.getByRole('toolbar', { name: '这条连线' });
    expect(within(row).queryByRole('radio')).toBeNull();
    await click(within(row).getByRole('button', { name: '删除' }));
    expect(store().snapshot!.edges.some((e) => e.id === made.id)).toBe(false);
  });

  it('按课件讲解 asks the question with what it is a part of, about the lectures and not the papers', async () => {
    const ask = vi.spyOn(api, 'askStream').mockImplementation(() => new Promise(() => {}));
    await open();
    await unfold('ws_p23');
    await unfold('Q1 blur');
    await pick('Q1(b)');
    await click(screen.getByRole('button', { name: '按课件讲解' }));
    expect(ask.mock.calls[0][0]).toEqual({ question: '按课件讲解 2023 期末 Q1(b)：\nBlur twice.\nHow wide?', scope: { documentIds: ['ws_1'], sectionId: null, lectures: ['ws_1'] } });
    expect(useSidebarPrefs.getState().chatOpen).toBe(true);
    await pick('Edges');
    expect(screen.queryByRole('button', { name: '按课件讲解' })).toBeNull();
  });
});

describe('a lecture opened alone', () => {
  const link = (q: string, card: string, number: string) => ({ edge: tested(q, card), card: cardId(card), other: { boxId: cardId(q), title: q, question: { year: '2023', exam: '期末', number }, workspaceId: 'ws_p23', document: 'p23', folderId: 'fld_cv', number: null } });
  it('says it beside the pages in 通读 and on the boxes of 嵌套框, and no tag says it again', async () => {
    useAway.setState({ forId: 'ws_1', links: [link('Q1(a)', 'Gaussian', '1(a)')] });
    await openLecture(l1, 'read');
    act(() => usePageShapes.setState({ ratios: { 'src ws_1': [0.75] }, known: { 'src ws_1': true } }));
    await settled();
    expect(screen.getByRole('button', { name: '2023 期末 Q1(a) 考过' }).closest('[data-box-id]')).toHaveAttribute('data-box-id', cardId('Gaussian'));
    expect(document.querySelector('.mx-tag')).toBeNull();
    act(() => store().setView('nested'));
    await settled();
    expect(piece(cardId('Gaussian'))!.querySelector('.mx-asked-times')).toHaveTextContent('考过 1 次');
  });
});

describe('往年考题 in 通读 and 嵌套框 of a course', () => {
  it('通读 names the questions beside the pages; folded, a sentence says how often; a paper comes after the lectures with its name', async () => {
    await open();
    act(() => store().setView('read'));
    await settled();
    expect(piece(`gist:${nodeId('Gaussian')}`)!.querySelector('.mx-asked-times')).toHaveTextContent('考过 2 次');
    expect(piece('heading:ws_p23')).toHaveTextContent('2023 期末');
    expect(piece('heading:ws_p23')).not.toHaveTextContent('讲');
    act(() => store().setLevel('full'));
    await settled();
    act(() => store().focusBox(cardId('Gaussian')));
    await settled();
    const names = [...piece(cardId('Gaussian'))!.querySelectorAll('.mx-asked-times')].map((b) => b.textContent);
    expect(names).toEqual(['2023 期末 Q1(a)(b) 考过', '2022 期中 Q4 考过']);
    expect(drawnLinks()).toEqual([]);
  });

  it('嵌套框 has the mark on its cards, and on a chapter folded to its name', async () => {
    await open();
    act(() => store().setView('nested'));
    await settled();
    act(() => store().setLevel('topic'));
    await settled();
    expect(label('Filters')!.querySelector('.mx-asked-times')).toHaveTextContent('考过 2 次');
    await click(label('Filters')!.querySelector('.mx-branch')!);
    expect(piece(cardId('Median'))!.querySelector('.mx-asked-times')).toHaveTextContent('考过 1 次');
    // nothing can be made in 往年考题 itself; a question with parts can be explained from its box
    expect(within(piece('frame:exams_fld_cv')!).queryByRole('button', { name: /新建/ })).toBeNull();
    act(() => store().setLevel('takeaway'));
    await settled();
    await click(piece(`frame:${nodeId('Q1 blur')}`)!.querySelector('.mx-frame-name')!);
    expect(within(screen.getByRole('toolbar')).getByRole('button', { name: '按课件讲解' })).toBeInTheDocument();
  });
});
