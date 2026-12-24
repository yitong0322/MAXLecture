// The knowledge framework of the open document, as the content of the sidebar on the right.
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { KnowledgeTreeSection } from '../../src/web/components/panels/KnowledgeTreeSection';
import { setSight } from '../../src/web/store/sight';
import { useSidebarUi } from '../../src/web/store/sidebarUi';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { cardId, makeLecture, nodeId, type Section } from '../helpers/lecture';

const store = () => useWorkspaceStore.getState();
const node = (name: string) => screen.getByRole('treeitem', { name: new RegExp(`^${name}`) });
const queryNode = (name: string) => screen.queryByRole('treeitem', { name: new RegExp(`^${name}`) });
const nodes = () => screen.getAllByRole('treeitem');
const lit = () => nodes().filter((n) => n.getAttribute('aria-selected') === 'true').map((n) => n.querySelector('.mx-tree-name')!.textContent);

/** Harris › 窗口平移 › 泰勒展开, Harris › 结构张量, SIFT. */
const TREE: Section[] = [
  { title: 'Harris', kids: [{ title: '窗口平移', pages: [1, 2], kids: [{ title: '泰勒展开', pages: [2, 2] }] }, { title: '结构张量', pages: [3, 4] }] },
  { title: 'SIFT', pages: [5, 8] },
];
const load = (tree = TREE) => store().loadSnapshot(makeLecture({ tree }));

beforeEach(() => {
  useSidebarUi.setState({ renamingId: null, closedTreeNodeIds: [], selectedTreeNodeId: null });
  setSight({ page: null, sectionId: null });
  configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
  store().reset();
  load();
});

describe('the section', () => {
  it('is a landmark of its own, with the sections of the lecture in reading order, as deep as they go', () => {
    render(<KnowledgeTreeSection />);
    expect(screen.getByRole('navigation', { name: '知识框架' })).toBeInTheDocument();
    expect(nodes().map((n) => `${n.getAttribute('aria-level')}:${n.textContent}`)).toEqual(['1:Harris', '2:窗口平移', '3:泰勒展开', '2:结构张量', '1:SIFT']);
  });

  it('fills the sidebar it is in, and the tree scrolls inside it', () => {
    render(<KnowledgeTreeSection />);
    expect(screen.getByRole('navigation', { name: '知识框架' }).style.flexGrow).toBe('1');
    expect(screen.getByRole('tree', { name: '知识树' }).parentElement!.style.overflowY).toBe('auto');
  });

  it('a document with no sections yet says where they come from', () => {
    load([]);
    render(<KnowledgeTreeSection />);
    expect(screen.queryByRole('tree')).not.toBeInTheDocument();
    expect(screen.getByText('导入课件后，这里是它的章节。')).toBeInTheDocument();
  });
});

describe('the rows', () => {
  it('look and behave like the document rows of the other sidebar', () => {
    render(<KnowledgeTreeSection />);
    for (const row of nodes()) expect(row).toHaveClass('lib-row');
  });

  it('a name too long for the row can be read in full on hover', () => {
    const long = '带不等式约束的最优化问题的一阶必要条件及其在支持向量机对偶问题推导中的作用与几何解释';
    load([...TREE, { title: long, pages: [9, 9] }]);
    render(<KnowledgeTreeSection />);
    expect(screen.getByText(long)).toHaveAttribute('title', long);
  });

  it('the arrow of a section folds it without picking it', async () => {
    const user = userEvent.setup();
    render(<KnowledgeTreeSection />);
    await user.click(node('窗口平移').querySelector('[data-part="fold"]')!);
    expect(node('窗口平移')).toHaveAttribute('aria-expanded', 'false');
    expect(queryNode('泰勒展开')).not.toBeInTheDocument();
    expect(lit()).toEqual([]);
    expect(store().ui.goTo).toBeNull();
  });

  it('folded sections and the picked one outlive the sidebar leaving the screen', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<KnowledgeTreeSection />);
    await user.click(node('结构张量'));
    act(() => node('窗口平移').focus());
    await user.keyboard('{ArrowLeft}');
    unmount();
    render(<KnowledgeTreeSection />);
    expect(node('窗口平移')).toHaveAttribute('aria-expanded', 'false');
    expect(lit()).toEqual(['结构张量']);
  });
});

describe('picking a section', () => {
  it('leads to it, in the view that is open', async () => {
    const user = userEvent.setup();
    render(<KnowledgeTreeSection />);
    store().setView('nested');
    await user.click(node('结构张量'));
    expect(lit()).toEqual(['结构张量']);
    expect(store().ui.goTo).toMatchObject({ kind: 'section', id: nodeId('结构张量') });
    expect(store().snapshot!.workspace.view).toBe('nested');
  });

  it('among the boxes and in the tree it is picked there as well, with the card it is', async () => {
    const user = userEvent.setup();
    render(<KnowledgeTreeSection />);
    await user.click(node('结构张量'));
    expect(store().ui.selectedBoxIds).toEqual([]); // beside its pages one reads about it
    act(() => store().setView('tree'));
    await user.click(node('SIFT'));
    expect(store().ui.selectedBoxIds).toEqual([cardId('SIFT')]);
    await user.click(node('Harris'));
    expect(store().ui.selectedBoxIds).toEqual([]);
    expect(lit()).toEqual(['Harris']);
  });

  it('it can then be looked at alone, and everything again', async () => {
    const user = userEvent.setup();
    render(<KnowledgeTreeSection />);
    expect(screen.queryByRole('button', { name: '只看' })).not.toBeInTheDocument();
    await user.click(node('窗口平移'));
    await user.click(screen.getByRole('button', { name: '只看' }));
    expect(store().ui.branchId).toBe(nodeId('窗口平移'));
    expect(screen.getByText('只看 窗口平移')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '只看' })).not.toBeInTheDocument(); // it is already
    expect(nodes()).toHaveLength(5); // the framework stays whole: to go elsewhere from here
    await user.click(screen.getByRole('button', { name: '看全部' }));
    expect(store().ui.branchId).toBeNull();
  });

  it('while one is looked at alone, picking another looks at that; what is inside it stays in it', async () => {
    const user = userEvent.setup();
    render(<KnowledgeTreeSection />);
    act(() => store().setBranch(nodeId('窗口平移')));
    await user.click(node('泰勒展开'));
    expect(store().ui.branchId).toBe(nodeId('窗口平移'));
    await user.click(node('SIFT'));
    expect(store().ui.branchId).toBe(nodeId('SIFT'));
  });
});

describe('the section the window is on', () => {
  const read = (title: string) => act(() => setSight({ page: null, sectionId: nodeId(title) }));

  it('is lit as one reads, and the one picked in here before it', async () => {
    const user = userEvent.setup();
    render(<KnowledgeTreeSection />);
    read('泰勒展开');
    expect(lit()).toEqual(['泰勒展开']);
    read('SIFT');
    expect(lit()).toEqual(['SIFT']);
    await user.click(node('结构张量'));
    expect(lit()).toEqual(['结构张量']);
  });

  it('is lit as well when what was picked is none of the rows', () => {
    useSidebarUi.setState({ selectedTreeNodeId: 'gone' });
    render(<KnowledgeTreeSection />);
    read('SIFT');
    expect(lit()).toEqual(['SIFT']);
  });

  it('its row is kept in sight, also when the line above the tree moves it down', () => {
    const shown: string[] = [];
    Element.prototype.scrollIntoView = function () { shown.push(this.querySelector('.mx-tree-name')!.textContent!); };
    onTestFinished(() => void delete (Element.prototype as Partial<Element>).scrollIntoView);
    render(<KnowledgeTreeSection />);
    read('SIFT');
    expect(shown).toEqual(['SIFT']);
    act(() => store().setBranch(nodeId('SIFT')));
    expect(shown).toEqual(['SIFT', 'SIFT']);
  });

  it('when it is folded away, the row it is in is lit', () => {
    useSidebarUi.setState({ closedTreeNodeIds: [nodeId('Harris')] });
    render(<KnowledgeTreeSection />);
    read('泰勒展开');
    expect(lit()).toEqual(['Harris']);
  });
});

describe('the keyboard in the tree', () => {
  const tabStops = () => nodes().map((n) => n.tabIndex);

  it('one tab stop; the arrow keys walk the rows that are showing', async () => {
    const user = userEvent.setup();
    render(<KnowledgeTreeSection />);
    expect(tabStops()).toEqual([0, -1, -1, -1, -1]);
    act(() => nodes()[0].focus());
    await user.keyboard('{ArrowDown}');
    expect(node('窗口平移')).toHaveFocus();
    expect(tabStops()).toEqual([-1, 0, -1, -1, -1]);
    await user.keyboard('{End}');
    expect(node('SIFT')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(node('SIFT')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(node('结构张量')).toHaveFocus();
    await user.keyboard('{Home}{ArrowUp}');
    expect(node('Harris')).toHaveFocus();
  });

  it('right opens a section and then goes in, left folds it and then goes out; what is folded is passed over', async () => {
    const user = userEvent.setup();
    render(<KnowledgeTreeSection />);
    act(() => node('窗口平移').focus());
    await user.keyboard('{ArrowLeft}');
    expect(queryNode('泰勒展开')).not.toBeInTheDocument();
    await user.keyboard('{ArrowDown}');
    expect(node('结构张量')).toHaveFocus();
    await user.keyboard('{ArrowUp}{ArrowRight}{ArrowRight}');
    expect(node('泰勒展开')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(node('窗口平移')).toHaveFocus();
  });

  it('Enter picks the row', async () => {
    const user = userEvent.setup();
    render(<KnowledgeTreeSection />);
    act(() => node('SIFT').focus());
    await user.keyboard('{Enter}');
    expect(store().ui.goTo).toMatchObject({ kind: 'section', id: nodeId('SIFT') });
  });

  it('the lit row is the tab stop, else the first one', () => {
    useSidebarUi.setState({ selectedTreeNodeId: nodeId('结构张量') });
    const { unmount } = render(<KnowledgeTreeSection />);
    expect(tabStops()).toEqual([-1, -1, -1, 0, -1]);
    unmount();
    useSidebarUi.setState({ selectedTreeNodeId: 'gone' });
    render(<KnowledgeTreeSection />);
    expect(tabStops()).toEqual([0, -1, -1, -1, -1]);
    expect(lit()).toEqual([]);
  });
});
