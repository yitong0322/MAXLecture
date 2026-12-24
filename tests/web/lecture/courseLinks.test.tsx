// Links between two lectures of a course that the model suggests: drawn faint and dashed between the names the cards are
// under, until one is taken (a press on it links the two cards, as one step) or turned down for good (the cross beside
// its name). 连线 in a course asks the model for them.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import type { FarLink } from '../../../src/shared/course';
import { createEdge } from '../../../src/shared/factories';
import { api } from '../../../src/web/api/client';
import { LinkingButton } from '../../../src/web/components/panels/LinkingButton';
import { LinksFound } from '../../../src/web/components/panels/LinksFound';
import { useCourse } from '../../../src/web/store/courseState';
import { useFindingLinks } from '../../../src/web/store/findingLinks';
import { stopLinking } from '../../../src/web/store/linking';
import { useSidebarUi } from '../../../src/web/store/sidebarUi';
import { useAway } from '../../../src/web/store/away';
import { usePageShapes } from '../../../src/web/store/pageShapes';
import { openLecture, piece, settled, store } from '../../helpers/canvas';
import { documentOf, folderOf, lectureOf } from '../../helpers/course';
import { openCourseCanvas } from '../../helpers/courseCanvas';
import { cardId, nodeId } from '../../helpers/lecture';

const one = lectureOf('ws_1', { title: '第一讲', tree: [{ title: 'A', kids: [{ title: 'a', pages: [1, 2] }, { title: 'b', pages: [3, 3] }] }, { title: 'B', pages: [4, 5] }] });
const two = lectureOf('ws_2', { title: '第二讲', tree: [{ title: 'C', kids: [{ title: 'c', pages: [1, 4] }] }, { title: 'D', pages: [5, 6] }] });
const folder = folderOf('fld_ml', '机器学习', [documentOf(one), documentOf(two)]);
const suggestion: FarLink = {
  edge: createEdge({ id: 'sug a c', workspaceId: 'crs_fld_ml', sourceBoxId: cardId('a'), targetBoxId: cardId('c'), relationType: 'derive' }),
  from: 'ws_1',
  to: 'ws_2',
  state: 'open',
  reason: '第二讲的 c 是从第一讲的 a 推出来的。',
};

const open = async (suggestions: FarLink[] = [suggestion]) => {
  await openCourseCanvas(folder, [one, two]);
  act(() => useCourse.setState({ suggestions }));
  await settled();
};
const line = (id: string) => document.querySelector(`g.mx-link[data-line="${id}"]`);
const nameOf = (id: string) => document.querySelector<HTMLElement>(`.mx-link-name[data-line="${id}"]`);
const pick = async (title: string) => {
  fireEvent.click(piece(`label:${nodeId(title)}`)!.querySelector('.mx-label')!);
  await settled();
};

beforeEach(() => {
  useSidebarUi.setState({ selectedTreeNodeId: null });
  useFindingLinks.setState({}, true);
  stopLinking();
});
afterEach(() => vi.restoreAllMocks());

describe('what the model suggests linking between two lectures', () => {
  it('is a faint dashed line between the names its cards are under, though none of them is picked', async () => {
    await open();
    expect(line('sug a c')).toHaveAttribute('data-suggested', 'true');
    expect(line('sug a c')).toHaveAttribute('data-lit', 'false');
    expect(nameOf('sug a c')).toBeNull();
    expect(store().snapshot!.edges).toEqual([]);
  });

  it('where one of them is picked, its name says what kind it is and why', async () => {
    await open();
    await pick('A');
    expect(line('sug a c')).toHaveAttribute('data-lit', 'true');
    const take = within(nameOf('sug a c')!).getByRole('button', { name: /推导/ });
    expect(take.title).toContain('第二讲的 c 是从第一讲的 a 推出来的。');
    expect(within(nameOf('sug a c')!).getByRole('button', { name: '不要这条建议' })).toBeInTheDocument();
  });

  it('a press on it links the two cards, as one step; undone, it is a suggestion again', async () => {
    await open();
    fireEvent.click(line('sug a c')!.querySelector('.mx-link-hit')!);
    await settled();
    expect(store().snapshot!.edges).toMatchObject([{ id: 'sug a c', sourceBoxId: cardId('a'), targetBoxId: cardId('c'), relationType: 'derive' }]);
    expect(line('sug a c')).not.toHaveAttribute('data-suggested');
    expect(store().ui.link?.id).toBe('sug a c'); // picked, to say what it means
    act(() => store().undo());
    await settled();
    expect(store().snapshot!.edges).toEqual([]);
    expect(line('sug a c')).toHaveAttribute('data-suggested', 'true');
  });

  it('the press on its name takes it too', async () => {
    await open();
    await pick('C');
    fireEvent.click(within(nameOf('sug a c')!).getByRole('button', { name: /推导/ }));
    await settled();
    expect(store().snapshot!.edges.map((e) => e.id)).toEqual(['sug a c']);
  });

  it('the cross turns it down for good: the server is told, and it is no step to undo', async () => {
    const answer = vi.spyOn(api, 'answerFarLink').mockResolvedValue({ link: { ...suggestion, state: 'dismissed' } });
    await open();
    await pick('A');
    fireEvent.click(within(nameOf('sug a c')!).getByRole('button', { name: '不要这条建议' }));
    await settled();
    expect(answer).toHaveBeenCalledWith('sug a c', 'dismissed');
    expect(useCourse.getState().suggestions).toEqual([]);
    expect(line('sug a c')).toBeNull();
    expect(store().canUndo()).toBe(false);
  });

  it('one whose cards are no longer both in the course is not drawn', async () => {
    await open([{ ...suggestion, edge: { ...suggestion.edge, targetBoxId: 'gone' } }]);
    expect(line('sug a c')).toBeNull();
  });
});

describe('a lecture opened alone', () => {
  it('tags a card with where its link to another lecture goes; the kind is said there, not changed', async () => {
    useCourse.setState({ open: null, suggestions: [] });
    await openLecture(one, 'nested');
    const sources = one.sources.map((s) => s.id);
    act(() => usePageShapes.setState({ ratios: Object.fromEntries(sources.map((id) => [id, [0.75]])), known: Object.fromEntries(sources.map((id) => [id, true])) }));
    act(() => useAway.setState({ forId: 'ws_1', links: [{ edge: suggestion.edge, card: cardId('a'), other: { boxId: cardId('c'), title: 'c', workspaceId: 'ws_2', document: '第二讲', folderId: 'fld_ml', number: 2 } }] }));
    await settled();
    const tag = document.querySelector<HTMLElement>('.mx-tag[data-link="sug a c"]')!;
    expect(within(tag).getAllByRole('button').map((b) => b.textContent!.trim())).toEqual(['→ 第 2 讲 · c']);
    expect(tag).toHaveTextContent('推导');
  });
});

describe('连线 in a course', () => {
  it('has the model suggest links between the lectures, and says how many it suggests', async () => {
    const asked = vi.spyOn(api, 'suggestLinks').mockResolvedValue({ suggestions: [suggestion] });
    const found = vi.spyOn(api, 'findLinks');
    await open([]);
    render(
      <>
        <LinkingButton />
        <LinksFound />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: '连线' }));
    fireEvent.click(screen.getByRole('button', { name: /让 AI 找跨讲联系/ }));
    await settled();
    expect(asked).toHaveBeenCalledWith('fld_ml');
    expect(found).not.toHaveBeenCalled();
    expect(useCourse.getState().suggestions).toEqual([suggestion]);
    expect(screen.getByText('AI 建议了 1 条跨讲联系')).toBeInTheDocument();
    expect(line('sug a c')).toHaveAttribute('data-suggested', 'true');
  });
});
