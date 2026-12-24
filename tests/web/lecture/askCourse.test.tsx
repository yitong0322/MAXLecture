// 问 AI in a course: about all its lectures or the part 只看 shows; each sentence says which lecture and page it is from,
// and a press shows that page with the line lit.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import type { AskExcerpt } from '../../../src/shared/ask';
import { setLanguage } from '../../../src/shared/i18n';
import type { LibraryNode } from '../../../src/shared/types';
import { api } from '../../../src/web/api/client';
import { ChatSidebar } from '../../../src/web/components/panels/ChatSidebar';
import { GlobalSearchModal } from '../../../src/web/components/panels/GlobalSearchModal';
import { showSource, useAskAi } from '../../../src/web/store/askAi';
import { useLibraryStore } from '../../../src/web/store/libraryStore';
import { useSidebarPrefs } from '../../../src/web/store/sidebarPrefs';
import { readCanvasChrome } from '../../../src/web/utils/useCanvasChrome';
import { store } from '../../helpers/canvas';
import { documentOf, emptyCourse, folderOf, lectureOf } from '../../helpers/course';
import { openCourseCanvas } from '../../helpers/courseCanvas';
import { cardId, nodeId } from '../../helpers/lecture';

const one = lectureOf('ws_1', { title: '第一讲', tree: [{ title: 'A', kids: [{ title: 'a', pages: [1, 2] }] }, { title: 'B', pages: [4, 5] }] });
const two = lectureOf('ws_2', { title: '第二讲', tree: [{ title: 'C', kids: [{ title: 'c', pages: [1, 4] }] }, { title: 'D', pages: [5, 6] }] });
const three = lectureOf('ws_3', { title: '补充课件', tree: [{ title: 'E', pages: [1, 2] }] });
const folder = folderOf('fld_ml', '机器学习', [documentOf(one), folderOf('fld_in', '期中前', [documentOf(three)]), documentOf(two)]);
const ALL = ['ws_1', 'ws_3', 'ws_2'];
const EXCERPTS: AskExcerpt[] = [
  { documentId: 'ws_2', lecture: 3, sourceId: 'src ws_2', page: 5, cardId: cardId('D'), text: 'D 的原文。' },
  { documentId: 'ws_1', lecture: 1, sourceId: 'src ws_1', page: 4, cardId: cardId('B'), text: 'B 的原文。' },
];

const askStream = vi.spyOn(api, 'askStream');
const open = async () => {
  const own = emptyCourse('fld_ml', '机器学习');
  own.treeNodes.push({ id: 'n_key', workspaceId: own.workspace.id, parentId: null, title: '期末重点', order: 3 });
  const shown = await openCourseCanvas(folder, [one, two, three], [], [own, emptyCourse('fld_in', '期中前')]);
  useLibraryStore.setState({ nodes: [folder] as LibraryNode[] });
  useAskAi.setState({ pending: [], lit: null, focus: 0 });
  useSidebarPrefs.getState().setChatOpen(false);
  render(
    <>
      <GlobalSearchModal open onClose={() => undefined} />
      <ChatSidebar />
    </>,
  );
  return shown;
};
const ask = (question: string) => {
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: question } });
  const option = screen.getAllByRole('option')[0];
  const said = option.textContent;
  fireEvent.click(option);
  return said;
};
const scopeAsked = () => askStream.mock.calls.at(-1)![0].scope;

beforeEach(() => {
  askStream.mockReset();
  askStream.mockImplementation(async (_body, onEvent) => {
    onEvent({ type: 'excerpts', excerpts: EXCERPTS });
    onEvent({ type: 'done', text: 'B 在前，D 在后。[1][2]' });
  });
});

describe('问 AI in a course', () => {
  it('asks all its lectures, counted as the sidebar has them, and says which lecture a sentence is from', async () => {
    await open();
    expect(ask('先讲什么？')).toContain('这门课');
    await waitFor(() => expect(store().snapshot!.asked).toHaveLength(1));
    expect(scopeAsked()).toEqual({ documentIds: ALL, sectionId: null, lectures: ALL });
    expect(useSidebarPrefs.getState().chatOpen).toBe(true);
    expect(readCanvasChrome().chatWidth).toBeGreaterThan(0);
    const sources = within(screen.getByRole('complementary', { name: '问 AI' })).getAllByRole('button', { name: /^第/ });
    expect(sources.map((b) => b.textContent)).toEqual(['第 1 讲 P.4', '第 3 讲 P.5']);
    expect(sources[1].title).toBe('第二讲\n看原文第 5 页，亮出这句话的出处');
    fireEvent.click(sources[1]);
    expect(store().ui.pdfPreview).toEqual({ sourceId: 'src ws_2', page: 5 });
    expect(useAskAi.getState().lit).toMatchObject({ sourceId: 'src ws_2', page: 5, texts: ['D 的原文。'], sentence: 'B 在前，D 在后。' });
    expect(store().snapshot!.workspace.id).toBe('crs_fld_ml');
  });

  it.each([
    ['a lecture', 'ws_2', ['ws_2'], '只看 第二讲'],
    ['a section of a lecture', nodeId('C'), ['ws_2'], '只看 C'],
    ['a folder in it', 'fld_in', ['ws_3'], '只看 期中前'],
  ])('asks only %s where 只看 shows that, and keeps the numbers of the course', async (_what, branch, documentIds, part) => {
    await open();
    act(() => store().setBranch(branch));
    expect(ask('先讲什么？')).toContain(part);
    await waitFor(() => expect(askStream).toHaveBeenCalled());
    expect(scopeAsked()).toEqual({ documentIds, sectionId: branch, lectures: ALL });
    expect(screen.getByRole('complementary', { name: '问 AI' })).toHaveTextContent(part);
  });

  it('asks the whole course where 只看 shows a section of the course itself, which has no words of a lecture', async () => {
    await open();
    act(() => store().setBranch('n_key'));
    expect(ask('先讲什么？')).toContain('这门课');
    await waitFor(() => expect(askStream).toHaveBeenCalled());
    expect(scopeAsked()).toEqual({ documentIds: ALL, sectionId: null, lectures: ALL });
  });

  it('in English', async () => {
    setLanguage('en');
    try {
      await open();
      expect(ask('What comes first?')).toContain('This course');
      await waitFor(() => expect(screen.getByRole('button', { name: 'Lecture 3 P.5' })).toBeInTheDocument());
    } finally {
      setLanguage('zh');
    }
  });

  it('words of a file without pages, asked in the course, are shown there, in its 通读', async () => {
    const opened = vi.spyOn(api, 'getWorkspace');
    await openCourseCanvas(folder, [one, two, three]);
    const said = (store().snapshot!.boxes.find((b) => b.id === cardId('D')) as { payload: { paragraphs: Array<{ text: string }> } }).payload.paragraphs[0].text;
    act(() => showSource({ key: '', label: '', excerpts: [{ documentId: 'ws_2', lecture: 3, sourceId: null, page: null, cardId: cardId('D'), text: said }] }, 'D 在后。'));
    await waitFor(() => expect(store().ui.goTo).toMatchObject({ kind: 'words', quote: { boxId: cardId('D') } }));
    expect(opened).not.toHaveBeenCalled();
    expect(store().snapshot!.workspace.id).toBe('crs_fld_ml');
  });

  it('an answer pinned in a lecture leads to the page of another lecture too, which opens for it', async () => {
    vi.spyOn(api, 'getWorkspace').mockResolvedValue({ snapshot: structuredClone(two) });
    vi.spyOn(api, 'getFarLinks').mockResolvedValue({ links: [] });
    await openCourseCanvas(folder, [one, two, three]);
    act(() => store().loadSnapshot(structuredClone(one)));
    act(() => showSource({ key: '', label: '', excerpts: [EXCERPTS[0]] }, 'D 在后。'));
    await waitFor(() => expect(store().ui.pdfPreview).toEqual({ sourceId: 'src ws_2', page: 5 }));
    expect(store().snapshot!.workspace.id).toBe('ws_2');
  });
});
