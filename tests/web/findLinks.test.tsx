// 让 AI 找联系: asked from the panel of 连线, told about in a card at the top right, kept with the document as one step.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEdge, createWorkspace, emptySnapshot } from '../../src/shared/factories';
import type { CanvasEdge, RelationType } from '../../src/shared/types';
import { api, ApiClientError } from '../../src/web/api/client';
import { LinkingButton } from '../../src/web/components/panels/LinkingButton';
import { LinksFound } from '../../src/web/components/panels/LinksFound';
import { useFindingLinks } from '../../src/web/store/findingLinks';
import { useIngestActivity } from '../../src/web/store/ingestActivity';
import { useLinking } from '../../src/web/store/linking';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { cardId, makeLecture } from '../helpers/lecture';

const store = () => useWorkspaceStore.getState();
const lecture = () => makeLecture({ tree: ['a', 'b', 'c', 'd'].map((title, i) => ({ title, pages: [i + 1, i + 1] as [number, number] })), links: [['a', 'b', 'custom', '我的']] });
const link = (a: string, b: string, kind: RelationType): CanvasEdge => createEdge({ workspaceId: 'ws_lecture', sourceBoxId: cardId(a), targetBoxId: cardId(b), relationType: kind });
const edges = () => store().snapshot!.edges.map((e) => [e.sourceBoxId, e.relationType, e.targetBoxId].map((x) => x.replace('card ', '')).join(' '));

const save = vi.fn(async () => {});
let answer!: (edges: CanvasEdge[]) => Promise<void>;
let fail!: (why: unknown) => Promise<void>;
beforeEach(() => {
  useFindingLinks.setState({}, true);
  useIngestActivity.setState({ running: {} });
  useLinking.setState({ on: false, from: null });
  save.mockClear();
  configureWorkspaceStore({ save, saveDebounceMs: 10_000 });
  store().reset();
  store().loadSnapshot(lecture());
  vi.spyOn(api, 'findLinks').mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        answer = (found) => act(async () => resolve({ edges: found }));
        fail = (why) => act(async () => reject(why));
      }),
  );
});

const shown = () =>
  render(
    <>
      <LinkingButton />
      <LinksFound />
    </>,
  );
const card = () => screen.queryByRole('status', { name: '找联系' });
const ask = async () => {
  if (!useLinking.getState().on) fireEvent.click(screen.getByRole('button', { name: '连线' }));
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: '让 AI 找联系' })));
};

describe('让 AI 找联系', () => {
  it('asks about the document as it is now, and tells at the top right that it is looking; one may go on meanwhile', async () => {
    shown();
    act(() => store().setWorkspaceTitle('刚改的名字'));
    expect(card()).toBeNull();
    await ask();
    expect(save).toHaveBeenCalledTimes(1);
    expect(api.findLinks).toHaveBeenCalledWith('ws_lecture');
    expect(useLinking.getState().on).toBe(false);
    expect(card()).toHaveTextContent(/^正在找卡片之间的联系$/);
    expect(card()!.querySelector('.mx-spin')).not.toBeNull();
    expect(within(card()!).queryByRole('button')).toBeNull();
    // not twice at the same time
    fireEvent.click(screen.getByRole('button', { name: '连线' }));
    expect(screen.getByRole('button', { name: '让 AI 找联系' })).toBeDisabled();
  });

  it('what is found is there at once, as one step; the card says how many, of which kinds, until it is closed', async () => {
    shown();
    await ask();
    await answer([link('b', 'c', 'derive'), link('c', 'd', 'contrast'), link('a', 'd', 'derive')]);
    expect(edges()).toEqual(['a custom b', 'b derive c', 'c contrast d', 'a derive d']);
    expect(card()).toHaveTextContent('找到 3 条联系');
    expect(card()).toHaveTextContent('推导 2对比 1');
    expect(card()!.querySelector('.mx-spin')).toBeNull();
    act(() => store().undo());
    expect(edges()).toEqual(['a custom b']);
    expect(store().canUndo()).toBe(false);
    fireEvent.click(within(card()!).getByRole('button', { name: '关闭提示' }));
    expect(card()).toBeNull();
  });

  it('a card taken away and a line drawn meanwhile: only the rest is added, and counted', async () => {
    shown();
    await ask();
    act(() => store().removeBoxes([cardId('d')]));
    act(() => store().addEdge(link('c', 'b', 'next')));
    await answer([link('b', 'c', 'derive'), link('c', 'd', 'contrast'), link('a', 'c', 'motivate')]);
    expect(edges()).toEqual(['a custom b', 'c next b', 'a motivate c']);
    expect(card()).toHaveTextContent('找到 1 条联系');
  });

  it('nothing found is no step', async () => {
    shown();
    await ask();
    await answer([]);
    expect(card()).toHaveTextContent('没有找到新的联系');
    expect(store().canUndo()).toBe(false);
  });

  it('says why when it fails, and can be asked again', async () => {
    shown();
    await ask();
    await fail(new ApiClientError(502, 'MODEL_ERROR', 'rate limited'));
    expect(card()).toHaveTextContent('没能找联系');
    expect(within(card()!).getByRole('alert')).toHaveTextContent(/调用 AI 模型失败[\s\S]*rate limited/);
    await ask();
    expect(card()).toHaveTextContent(/^正在找卡片之间的联系$/);
  });

  it('belongs to the document it was asked for: another one shows nothing of it and gets none, and it is kept when that one is open again', async () => {
    shown();
    await ask();
    act(() => store().loadSnapshot(emptySnapshot(createWorkspace('别的', 'ws_other'))));
    expect(card()).toBeNull();
    await answer([link('b', 'c', 'derive')]);
    expect([store().snapshot!.edges, card()]).toEqual([[], null]);
    await act(async () => store().loadSnapshot(lecture()));
    expect(edges()).toEqual(['a custom b', 'b derive c']);
    expect(card()).toHaveTextContent('找到 1 条联系');
  });

  it('not while an import is writing the cards, which looks for links itself; nor without the local service', async () => {
    const { rerender } = render(<LinkingButton />);
    fireEvent.click(screen.getByRole('button', { name: '连线' }));
    const button = () => screen.getByRole('button', { name: '让 AI 找联系' });
    expect(button()).toBeEnabled();
    act(() => void useIngestActivity.getState().begin('ws_lecture'));
    expect(button()).toBeDisabled();
    act(() => useIngestActivity.setState({ running: {} }));
    expect(button()).toBeEnabled();
    rerender(<LinkingButton offline />);
    expect(button()).toBeDisabled();
    expect(screen.getByRole('button', { name: '连线' })).toBeEnabled(); // by hand one can
  });
});
