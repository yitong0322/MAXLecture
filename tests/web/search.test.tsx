// Finding words anywhere in the document, also in what is folded away, and being led to where they stand.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { createBox } from '../../src/shared/factories';
import type { WorkspaceSnapshot } from '../../src/shared/types';
import { GlobalSearchModal, reveal } from '../../src/web/components/panels/GlobalSearchModal';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { searchWorkspaceBoxes } from '../../src/web/utils/search';
import { makeSampleSnapshot, SAMPLE_IDS } from '../helpers';
import { allBut, cardId, highlight, makeLecture, nodeId, onPage } from '../helpers/lecture';

const store = () => useWorkspaceStore.getState();
const load = (document: WorkspaceSnapshot) => {
  configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
  store().reset();
  store().loadSnapshot(document);
};

describe('searchWorkspaceBoxes', () => {
  const { boxes } = makeSampleSnapshot();

  it('finds words of the original, and says in which paragraph they are', () => {
    const inOriginal = searchWorkspaceBoxes(boxes, '拉格朗日乘子').find((h) => h.field === 'full');
    expect(inOriginal).toMatchObject({ boxId: SAMPLE_IDS.foldA, paragraphIndex: 1, boxType: 'fold', pageNumber: 4 });
    expect(inOriginal!.snippet).toContain('拉格朗日乘子');
    expect(searchWorkspaceBoxes(boxes, '考虑在约束')).toEqual([expect.objectContaining({ boxId: SAMPLE_IDS.foldA, field: 'full', paragraphIndex: 0 })]);
  });

  it('an excerpt has its formulas whole, and none of the signs a PDF has no letter for', () => {
    const note = (markdownContent: string) => createBox({ type: 'note', workspaceId: 'ws', payload: { markdownContent } });
    const excerpt = (text: string, query: string) => searchWorkspaceBoxes([note(text)], query)[0].snippet;
    const long = '$\\sum_{k=-\\infty}^{\\infty} c_k e^{i 2 \\pi k t}$';
    expect(excerpt(`周期信号 ${long} 的系数`, '系数')).toBe(`…${long} 的系数`);
    expect(excerpt(`的系数 ${long} 周期信号`, '系数')).toBe(`的系数 ${long}…`);
    expect(excerpt('the two eigenvalues of M: \uE0F71 and \uE0F72', 'and')).toBe('the two eigenvalues of M: 1 and 2');
  });

  it('finds them in notes, questions and links, in capitals or not, and nothing for an empty line', () => {
    expect(searchWorkspaceBoxes(boxes, '   ')).toEqual([]);
    expect(searchWorkspaceBoxes(boxes, '复习例题').map((h) => h.boxId)).toContain(SAMPLE_IDS.note);
    expect(searchWorkspaceBoxes(boxes, '方向导数').map((h) => h.boxId)).toContain(SAMPLE_IDS.qa);
    expect(searchWorkspaceBoxes(boxes, 'BILIBILI').map((h) => h.boxId)).toContain(SAMPLE_IDS.link);
  });

  it('finds marked words, with their page, and a note or a question by the words it is about', () => {
    expect(searchWorkspaceBoxes(boxes, '最小化').find((h) => h.boxId === SAMPLE_IDS.highlight)).toMatchObject({ boxType: 'highlight', field: 'highlight', pageNumber: 3, snippet: '最小化 f(x)' });
    expect(searchWorkspaceBoxes(boxes, '拉格朗日乘子法').find((h) => h.boxId === SAMPLE_IDS.annotation)).toMatchObject({ field: 'note', pageNumber: 4 });
    expect(searchWorkspaceBoxes(boxes, '新变量').find((h) => h.boxId === SAMPLE_IDS.qa)).toMatchObject({ field: 'qa', pageNumber: 4 });
  });

  it('finds words with a line under them as such', () => {
    const underlined = boxes.map((b) => (b.id === SAMPLE_IDS.highlight && b.type === 'highlight' ? { ...b, payload: { ...b.payload, style: 'underline' as const } } : b));
    expect(searchWorkspaceBoxes(underlined, '最小化').find((h) => h.boxId === SAMPLE_IDS.highlight)).toMatchObject({ boxType: 'highlight', field: 'underline', pageNumber: 3 });
  });
});

describe('being led to a hit', () => {
  const lecture = (pages = true) =>
    makeLecture({
      kind: pages ? 'pdf' : 'markdown',
      pageCount: pages ? 20 : null,
      tree: ['A', 'B'].map((title, i) => ({ title, ...(pages ? { pages: [i * 3 + 1, i * 3 + 3] as [number, number] } : { text: ['一', '二', '三'] }) })),
      extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('B') }), ...(pages ? [highlight(ws, 'marked', onPage(2, '第 2 页'))] : [])],
    });
  beforeEach(() => load(lecture()));
  const view = () => store().snapshot!.workspace.view;

  it('a card or a note is picked and gone to in the view that is open', () => {
    store().setView('nested');
    reveal({ boxId: cardId('B'), field: 'takeaway', paragraphIndex: null }, 'B');
    expect(view()).toBe('nested');
    expect(store().ui.selectedBoxIds).toEqual([cardId('B')]);
    expect(store().ui.goTo).toMatchObject({ kind: 'box', id: cardId('B') });
    reveal({ boxId: 'note', field: 'note', paragraphIndex: null }, '…');
    expect(store().ui.goTo).toMatchObject({ kind: 'box', id: 'note' });
  });

  it('words of the original are on their page, in 通读, to be found there among the words of their paragraph', () => {
    store().setView('tree');
    reveal({ boxId: cardId('B'), field: 'full', paragraphIndex: 1 }, ' 原文');
    expect(view()).toBe('read');
    expect(store().ui.selectedBoxIds).toEqual([cardId('B')]);
    expect(store().ui.goTo).toMatchObject({ kind: 'words', quote: { text: '原文', sourceId: 'src', page: 5, rects: [] }, within: 'B 第 5 页的原文' });
  });

  it('so are marked words, and they are picked', () => {
    store().setView('nested');
    reveal({ boxId: 'marked', field: 'highlight', paragraphIndex: null }, '第');
    expect(view()).toBe('read');
    expect(store().ui.selectedBoxIds).toEqual(['marked']);
    expect(store().ui.goTo).toMatchObject({ kind: 'words', quote: onPage(2, '第 2 页') });
  });

  it('of a file without pages, in the paragraph itself', () => {
    load(lecture(false));
    reveal({ boxId: cardId('B'), field: 'full', paragraphIndex: 2 }, '三');
    expect(store().ui.goTo).toMatchObject({ kind: 'words', quote: { text: '三', boxId: cardId('B'), ranges: [{ paragraphIndex: 2, start: 0, end: 1 }] } });
  });

  it('where the file is folded, that section is opened and the others stay as they are', () => {
    store().setLevel('takeaway');
    store().toggleOpened(nodeId('A'));
    reveal({ boxId: cardId('B'), field: 'full', paragraphIndex: 1 }, '原文');
    expect(store().ui.opened.read).toEqual([nodeId('A'), nodeId('B')]);
    reveal({ boxId: cardId('B'), field: 'full', paragraphIndex: 2 }, '原文');
    expect(store().ui.opened.read).toEqual([nodeId('A'), nodeId('B')]); // open already
  });

  it('marked words open the section that speaks about their page', () => {
    store().setLevel('takeaway');
    reveal({ boxId: 'marked', field: 'highlight', paragraphIndex: null }, '第');
    expect(store().ui.opened.read).toEqual([nodeId('A')]);
  });

  it('among the sentences the one that is opened is about the section this one is in', () => {
    load(makeLecture({ tree: [{ title: 'A', kids: [{ title: 'a', kids: [{ title: 'deep', pages: [1, 3] }] }, { title: 'b', pages: [4, 5] }] }] }));
    store().setLevel('takeaway');
    reveal({ boxId: cardId('deep'), field: 'full', paragraphIndex: 1 }, '原文');
    expect(store().ui.opened.read).toEqual([nodeId('a')]);
    store().setLevel('topic');
    reveal({ boxId: cardId('deep'), field: 'full', paragraphIndex: 1 }, '原文');
    expect(store().ui.opened.read).toEqual([nodeId('deep')]);
  });

  it('a filter or a branch is given up only when it hides the hit', () => {
    store().setHidden(allBut('note'));
    store().setBranch(nodeId('B'));
    reveal({ boxId: cardId('B'), field: 'title', paragraphIndex: null }, 'B');
    expect(store().ui).toMatchObject({ hidden: allBut('note'), branchId: nodeId('B') });
    reveal({ boxId: cardId('A'), field: 'title', paragraphIndex: null }, 'A');
    expect(store().ui).toMatchObject({ hidden: [], branchId: null });
    store().setBranch(nodeId('A'));
    reveal({ boxId: 'marked', field: 'highlight', paragraphIndex: null }, '第'); // on a page of A
    expect(store().ui.branchId).toBe(nodeId('A'));
    store().setBranch(nodeId('B'));
    reveal({ boxId: 'marked', field: 'highlight', paragraphIndex: null }, '第');
    expect(store().ui.branchId).toBeNull();
  });

  it('what has been deleted meanwhile leads nowhere', () => {
    reveal({ boxId: 'gone', field: 'title', paragraphIndex: null }, 'A');
    expect(store().ui.goTo).toBeNull();
  });
});

describe('the search panel', () => {
  const type = (value: string) => fireEvent.change(screen.getByRole('searchbox'), { target: { value } });

  it('lists what it finds; a press leads there and closes it', () => {
    load(makeSampleSnapshot());
    const onClose = vi.fn();
    render(<GlobalSearchModal open onClose={onClose} />);
    type('考虑在约束');
    fireEvent.click(screen.getByRole('option', { name: /考虑在约束/ }));
    expect(store().ui.selectedBoxIds).toEqual([SAMPLE_IDS.foldA]);
    expect(store().ui.goTo).not.toBeNull();
    expect(onClose).toHaveBeenCalled();
  });

  it('a formula is drawn as one; words found in it have all of it marked', () => {
    load(makeLecture({ tree: ['A', 'B'].map((title) => ({ title, pages: [1, 1] as [number, number], card: { levels: { takeaway: `由 $\\frac{a}{b}$ 得到 ${title}`, key: [] } } })) }));
    render(<GlobalSearchModal open onClose={() => {}} />);
    const marked = () => screen.getAllByRole('option')[0].querySelector('mark')!;
    type('得到');
    expect(screen.getAllByRole('option')[0].querySelector('.katex')).not.toBeNull();
    expect(marked()).toHaveTextContent('得到');
    type('frac');
    expect(marked().querySelector('.katex')).not.toBeNull();
  });

  it('words of the original say on which page they are', () => {
    load(makeSampleSnapshot());
    render(<GlobalSearchModal open onClose={() => {}} />);
    type('考虑在约束');
    expect(screen.getByRole('option')).toHaveTextContent('原文 · P.3');
  });

  it('the arrow keys and Enter do the same', () => {
    load(makeSampleSnapshot());
    const onClose = vi.fn();
    render(<GlobalSearchModal open onClose={onClose} />);
    type('拉格朗日');
    const options = screen.getAllByRole('option');
    expect(options.length).toBeGreaterThan(1);
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });
    expect(store().ui.selectedBoxIds).toHaveLength(1);
    expect(onClose).toHaveBeenCalled();
  });
});
