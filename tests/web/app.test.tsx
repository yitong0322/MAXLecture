// The whole window: the document sidebar on the left, the canvas with its toolbar in the middle, the knowledge
// framework on the right.
// Only the HTTP client is replaced.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';

// The source drawer draws pages with pdf.js, which has nothing to draw on here.
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }),
}));
vi.mock('../../src/web/api/client', () => ({
  ApiClientError: class extends Error {},
  api: {
    sourceRawUrl: (id: string) => `/api/sources/${id}/raw`,
    getLibrary: vi.fn(),
    saveLibrary: vi.fn(),
    listWorkspaces: vi.fn(),
    getWorkspace: vi.fn(),
    createWorkspace: vi.fn(),
    renameWorkspace: vi.fn(),
    deleteWorkspace: vi.fn(),
    deleteFolder: vi.fn(),
    saveSnapshot: vi.fn(),
    uploadSource: vi.fn(),
    importEvents: vi.fn(() => new Promise(() => {})),
    importFile: vi.fn(),
    importFolder: vi.fn(),
    retryImport: vi.fn(),
    dismissImport: vi.fn(async () => undefined),
  },
}));

import { api } from '../../src/web/api/client';
import { App } from '../../src/web/App';
import { useLibraryStore } from '../../src/web/store/libraryStore';
import { receive, useImports } from '../../src/web/store/imports';
import type { ImportJob } from '../../src/shared/imports';
import { POPOVER_TOP } from '../../src/web/utils/chromeLayout';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { createBox } from '../../src/shared/factories';
import type { LibraryLayoutNode, WorkspaceSnapshot } from '../../src/shared/types';
import { makeSampleSnapshot, SAMPLE_IDS } from '../helpers';
import { installFakeLibraryServer, layoutDoc as doc, layoutFolder as folder, type FakeDocument, type FakeLibraryServer } from '../helpers/fakeLibraryServer';
import { setWindowSize } from '../helpers/windowSize';

const canvas = () => useWorkspaceStore.getState();
const openId = () => canvas().snapshot?.workspace.id ?? null;
const prefs = () => useSidebarPrefs.getState();
const sidebar = () => screen.getByRole('complementary', { name: '文档侧栏' });
const querySidebar = () => screen.queryByRole('complementary', { name: '文档侧栏' });
const framework = () => screen.getByRole('complementary', { name: '知识框架侧栏' });
const queryFramework = () => screen.queryByRole('complementary', { name: '知识框架侧栏' });
const main = () => screen.getByRole('main');
const row = (name: string) => screen.getByRole('treeitem', { name });
const toolbar = () => screen.getByRole('toolbar', { name: '画布导航' });
/** The two rows of controls floating over the canvas. */
const topRow = () => screen.getByTestId('top-row');
const bottomRow = () => screen.getByTestId('bottom-row');

let server: FakeLibraryServer;

const DOCUMENTS: FakeDocument[] = [
  { id: 'a', title: '导论' },
  { id: 'b', title: '线性回归' },
  { id: 'c', title: '期末复习' },
];
const LAYOUT: LibraryLayoutNode[] = [doc('a'), folder('F1', '机器学习', [doc('b')]), doc('c')];

function serve(documents: FakeDocument[] = DOCUMENTS, layout: LibraryLayoutNode[] = LAYOUT) {
  server = installFakeLibraryServer(api, { documents, layout });
}

/** Render the app and wait until it has opened a document. */
async function start() {
  const user = userEvent.setup();
  render(<App />);
  await waitFor(() => expect(openId()).not.toBeNull());
  return user;
}

/** The local service reports an import of a.pdf into the document a. */
function importing(state: ImportJob['state']) {
  const done = state === 'done';
  receive({
    type: 'hello',
    batches: [
      {
        id: 'imp_a',
        kind: 'file',
        name: 'a.pdf',
        createdAt: '2026-12-20T00:00:00.000Z',
        skipped: [],
        jobs: [
          {
            id: 'job_a',
            workspaceId: 'a',
            name: 'a.pdf',
            sourceId: 'src_a',
            state,
            steps: { read: 'done', scan: 'waiting', tree: done ? 'done' : 'running', fill: done ? 'done' : 'waiting', hard: done ? 'done' : 'waiting', links: done ? 'done' : 'waiting' },
            filled: 0,
            total: 0,
            failed: 0,
            error: null,
          },
        ],
      },
    ],
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useSidebarPrefs.setState({ ...SIDEBAR_DEFAULTS, chatOpen: false });
  useLibraryStore.getState().reset();
  useImports.setState({ batches: [], sending: [] });
  configureWorkspaceStore({ save: (snapshot) => api.saveSnapshot(snapshot), saveDebounceMs: 10_000 });
  canvas().reset();
});

describe('starting', () => {
  it('lists the documents in the sidebar and opens the one that was open last time', async () => {
    serve();
    prefs().setLastDocumentId('b');
    await start();
    expect(openId()).toBe('b');
    expect(within(sidebar()).getAllByRole('treeitem').map((r) => r.getAttribute('aria-label'))).toEqual(['导论', '机器学习', '线性回归', '期末复习']);
    expect(row('线性回归')).toHaveAttribute('aria-current', 'page');
    expect(main()).toBeInTheDocument();
  });

  it('keeps the folders as they were left, also the one around the open document', async () => {
    serve();
    useSidebarPrefs.setState({ collapsedFolderIds: ['F1'], lastDocumentId: 'b' }); // 线性回归 is inside 机器学习
    await start();
    expect(openId()).toBe('b');
    expect(row('机器学习')).toHaveAttribute('aria-expanded', 'false');
    expect(row('机器学习')).toHaveAttribute('data-holds-open', 'true');
    expect(screen.queryByRole('treeitem', { name: '线性回归' })).not.toBeInTheDocument();
    expect(prefs().collapsedFolderIds).toEqual(['F1']);
  });

  it('the old canvas dropdown at the top left is gone', async () => {
    serve();
    await start();
    expect(screen.queryByRole('listbox', { name: '切换画布' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /当前画布/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '新建画布' })).not.toBeInTheDocument();
    expect(api.listWorkspaces).not.toHaveBeenCalled(); // the list comes from the library now
  });

  it('with nothing stored yet: makes a first document and shows it', async () => {
    serve([], []);
    await start();
    expect(row('我的第一块画布')).toHaveAttribute('aria-current', 'page');
    expect(server.snapshots.size).toBe(1);
  });
});

/** The sample canvas's chapter, its two topic cards and their tree, as the document `id`. */
function sampleDocument(id: string, title: string): WorkspaceSnapshot {
  const s = makeSampleSnapshot();
  const boxes = s.boxes.filter((b) => b.type === 'fold').map((b) => ({ ...b, workspaceId: id }));
  const kept = new Set(boxes.map((b) => b.id));
  return {
    ...s,
    workspace: { ...s.workspace, id, title },
    boxes,
    treeNodes: s.treeNodes.map((n) => ({ ...n, workspaceId: id })),
    edges: s.edges.filter((e) => kept.has(e.sourceBoxId) && kept.has(e.targetBoxId)).map((e) => ({ ...e, workspaceId: id })),
    sources: [],
  };
}

describe('the knowledge framework of the open document', () => {
  it('is in a sidebar of its own, the second on the left, between the documents and the canvas; they have none of it', async () => {
    serve();
    await start();
    expect(within(framework()).getByRole('navigation', { name: '知识框架' })).toBeInTheDocument();
    expect(sidebar().compareDocumentPosition(framework()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(framework().compareDocumentPosition(main()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(sidebar()).queryByRole('navigation', { name: '知识框架' })).not.toBeInTheDocument();
    expect(within(main()).queryByRole('navigation')).not.toBeInTheDocument();
    expect(within(main()).queryByText('知识框架')).not.toBeInTheDocument();
  });

  it('shows the tree of the document that is open', async () => {
    serve();
    server.snapshots.set('a', sampleDocument('a', '导论'));
    const user = await start();
    expect(within(framework()).getByRole('treeitem', { name: /KKT 条件/ })).toBeInTheDocument();
    await user.click(row('期末复习'));
    await waitFor(() => expect(openId()).toBe('c'));
    expect(within(framework()).queryByRole('treeitem', { name: /KKT 条件/ })).not.toBeInTheDocument();
  });

  it('leaves all of the documents sidebar to the documents', async () => {
    serve();
    server.snapshots.set('a', sampleDocument('a', '导论'));
    await start();
    const documents = within(sidebar()).getByRole('tree', { name: '文档列表' });
    expect(documents.style.maxHeight).toBe('');
    expect(documents.style.flexGrow).toBe('1');
  });

  it('hidden, it comes back from the start of the toolbar, where it was; either way the keyboard is left on the button that undoes it', async () => {
    serve();
    const user = await start();
    await user.click(within(framework()).getByRole('button', { name: '收起知识框架' }));
    expect(queryFramework()).not.toBeInTheDocument();
    expect(prefs().frameworkOpen).toBe(false);
    const expand = within(toolbar()).getByRole('button', { name: '展开知识框架' });
    expect(expand).toHaveFocus();
    expect(expand.textContent).toBe(''); // an icon button, like the tools beside it
    expect(within(toolbar()).getAllByRole('button')[0]).toBe(expand); // first: next to where the sidebar comes back
    await user.click(expand);
    expect(prefs().frameworkOpen).toBe(true);
    expect(within(framework()).getByRole('button', { name: '收起知识框架' })).toHaveFocus();
    expect(within(toolbar()).queryByRole('button', { name: '展开知识框架' })).not.toBeInTheDocument();
  });

  it('comes up hidden when it was left hidden', async () => {
    useSidebarPrefs.setState({ frameworkOpen: false });
    serve();
    await start();
    expect(queryFramework()).not.toBeInTheDocument();
    expect(within(toolbar()).getByRole('button', { name: '展开知识框架' })).toBeInTheDocument();
  });

  describe('while the tree is looked at, which is the same once more', () => {
    const look = (user: Awaited<ReturnType<typeof start>>, view: string) => user.click(within(bottomRow()).getByRole('radio', { name: view }));
    const open = async () => {
      serve();
      server.snapshots.set('a', sampleDocument('a', '导论'));
      return start();
    };

    it('it goes away by itself, and is back in the other views', async () => {
      const user = await open();
      expect(framework()).toBeInTheDocument();
      await look(user, '树状图');
      expect(queryFramework()).not.toBeInTheDocument();
      expect(within(toolbar()).getByRole('button', { name: '展开知识框架' })).not.toHaveFocus(); // nobody asked to hide it
      await look(user, '嵌套框');
      expect(framework()).toBeInTheDocument();
      await look(user, '树状图');
      await look(user, '通读');
      expect(framework()).toBeInTheDocument();
      expect(prefs().frameworkOpen).toBe(true);
    });

    it('one can have it there too, until one looks at something else; that changes nothing for the other views', async () => {
      useSidebarPrefs.setState({ frameworkOpen: false });
      const user = await open();
      await look(user, '树状图');
      await user.click(within(toolbar()).getByRole('button', { name: '展开知识框架' }));
      expect(within(framework()).getByRole('button', { name: '收起知识框架' })).toHaveFocus();
      await look(user, '嵌套框');
      expect(queryFramework()).not.toBeInTheDocument();
      await look(user, '树状图');
      expect(queryFramework()).not.toBeInTheDocument();
      await user.click(within(toolbar()).getByRole('button', { name: '展开知识框架' }));
      await user.click(within(framework()).getByRole('button', { name: '收起知识框架' }));
      expect(queryFramework()).not.toBeInTheDocument();
      expect(within(toolbar()).getByRole('button', { name: '展开知识框架' })).toHaveFocus();
      expect(prefs().frameworkOpen).toBe(false);
    });

    it('a document that was left in the tree comes up without it', async () => {
      serve();
      const left = sampleDocument('a', '导论');
      server.snapshots.set('a', { ...left, workspace: { ...left.workspace, view: 'tree' } });
      await start();
      expect(queryFramework()).not.toBeInTheDocument();
    });

    it('with only one section on the canvas it stays: it has the others, and the way back to all of them', async () => {
      const user = await open();
      act(() => canvas().setBranch(canvas().snapshot!.treeNodes[0].id));
      await look(user, '树状图');
      await user.click(within(framework()).getByRole('button', { name: '看全部' }));
      expect(framework()).toBeInTheDocument();
    });
  });

  it('the source drawer opens beside it, not over it: in the canvas area, which ends at its edge', async () => {
    setWindowSize(1280);
    serve();
    await start();
    act(() => canvas().openPdfPreview('src_1', 1));
    const drawer = screen.getByRole('dialog', { name: /原文预览/ });
    expect(main()).toContainElement(drawer);
    expect(framework()).not.toContainElement(drawer);
    expect(drawer).toHaveStyle({ right: '16px' });
  });
});

describe('what floats over the canvas', () => {
  it('the views are in one bar at the bottom of the canvas, the amount of text a small control in it; none in the toolbar', async () => {
    serve();
    const user = await start();
    expect(within(toolbar()).queryByRole('radiogroup')).not.toBeInTheDocument();
    const views = within(main()).getAllByRole('radiogroup');
    expect(views).toHaveLength(1);
    expect(within(views[0]).getAllByRole('radio').map((r) => r.getAttribute('aria-label'))).toEqual(['树状图', '嵌套框', '通读']);
    expect(toolbar().compareDocumentPosition(views[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(within(views[0]).getByRole('radio', { name: '嵌套框' }));
    expect(canvas().snapshot!.workspace.view).toBe('nested');
    expect(within(bottomRow()).getByRole('button', { name: '文字多少：Takeaway' })).toBeInTheDocument();
  });

  it('the save status is beside the title of the documents sidebar, not on the canvas', async () => {
    serve();
    await start();
    act(() => canvas().setLevel('topic'));
    expect(within(sidebar()).getByRole('status', { name: '保存状态' })).toHaveTextContent('未保存');
    expect(within(main()).queryByText('未保存')).not.toBeInTheDocument();
    act(() => useWorkspaceStore.setState({ saveStatus: 'error' }));
    expect(within(sidebar()).getByRole('status', { name: '保存状态' })).toHaveTextContent('保存失败');
    expect(within(sidebar()).getByRole('status', { name: '保存状态' }).style.color).toBe('var(--sk-danger)');
  });

  it('with the sidebar hidden, it follows the name of the document on the button that brings the sidebar back', async () => {
    useSidebarPrefs.setState({ open: false, lastDocumentId: 'a' });
    serve();
    await start();
    act(() => canvas().setLevel('topic'));
    const back = within(toolbar()).getByRole('button', { name: '展开侧栏（当前文档：导论）' });
    expect(back).toHaveTextContent('导论未保存');
    expect(within(main()).queryByRole('status')).not.toBeInTheDocument();
  });

  it('where that button is only its icon, it speaks only of a failed save', async () => {
    useSidebarPrefs.setState({ open: false, frameworkOpen: false, lastDocumentId: 'a' });
    setWindowSize(600);
    serve();
    await start();
    act(() => canvas().setLevel('topic'));
    const back = () => within(toolbar()).getByRole('button', { name: '展开侧栏（当前文档：导论）' });
    expect(back().textContent).toBe('');
    act(() => useWorkspaceStore.setState({ saveStatus: 'error' }));
    expect(back()).toHaveTextContent('保存失败');
  });

  it('the tools are icon buttons that say what they are on hover; importing keeps its word', async () => {
    serve();
    await start();
    for (const name of ['筛选', '搜索', '导出']) {
      const button = within(toolbar()).getByRole('button', { name });
      expect(button.textContent, name).toBe('');
      expect(button.title, name).not.toBe('');
    }
    expect(within(toolbar()).getByRole('button', { name: '导入' })).toHaveTextContent('导入');
  });

  it('a round button on the top row draws its icon at 18, an icon beside a word at 16', async () => {
    serve();
    useSidebarPrefs.setState({ open: false, frameworkOpen: false, lastDocumentId: 'a' });
    await start();
    const round = within(toolbar()).getAllByRole('button').filter((b) => b.textContent === '');
    expect(round.map((b) => b.getAttribute('aria-label'))).toEqual(expect.arrayContaining(['设置', '筛选', '搜索', '导出', '展开知识框架']));
    for (const b of round) expect(b.querySelector('svg')?.getAttribute('width'), b.getAttribute('aria-label') ?? '').toBe('18');
    const width = (b: HTMLElement) => b.querySelector('svg')?.getAttribute('width');
    expect(width(within(toolbar()).getByRole('button', { name: '导入' }))).toBe('16');
    // the button that brings the sidebar back has the document's name beside its icon
    expect(width(within(toolbar()).getByRole('button', { name: /^展开侧栏（当前文档/ }))).toBe('16');
    // in the drawer and in a notice: 16, like every small button in a panel
    act(() => canvas().openPdfPreview('src_1', 1));
    expect(width(screen.getByRole('button', { name: '放到画布' }))).toBe('16');
    act(() => importing('done'));
    expect(width(screen.getByRole('button', { name: '关闭进度' }))).toBe('16');
  });

  it('the panels from the top row start 12 under it, on the line where the drawer and the notices start', async () => {
    serve();
    const user = await start();
    await user.click(within(toolbar()).getByRole('button', { name: '导入' }));
    expect(screen.getByRole('dialog', { name: '导入文档或网页' }).style.top).toBe(POPOVER_TOP);
    await user.click(within(toolbar()).getByRole('button', { name: '筛选' }));
    expect(screen.getByRole('dialog', { name: /筛选/ }).style.top).toBe(POPOVER_TOP);
    // 12 under the button's glass, which is as high as the row (45 on a Retina screen: 44 and its two 0.5 edges)
    expect(POPOVER_TOP).toBe('calc(100% + 12px)');
  });

  it('the settings are at the bottom of the documents sidebar, as in Obsidian, not among the tools for the document', async () => {
    serve();
    const user = await start();
    expect(within(toolbar()).queryByRole('button', { name: '设置' })).not.toBeInTheDocument();
    const settings = within(sidebar()).getByRole('button', { name: '设置' });
    expect(settings.textContent).toBe('');
    expect(settings.title).toContain('设置');
    // after the list of documents, so it stays at the foot of the sidebar however long the list is
    const list = within(sidebar()).getByRole('tree', { name: '文档列表' });
    expect(list.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(settings);
    expect(screen.getByRole('dialog', { name: '设置' })).toBeInTheDocument();
  });

  it('with the sidebar hidden, the settings are on the top row beside the button that brings the sidebar back', async () => {
    serve();
    useSidebarPrefs.setState({ open: false, lastDocumentId: 'a' });
    const user = await start();
    const back = within(toolbar()).getByRole('button', { name: /展开侧栏/ });
    const settings = within(toolbar()).getByRole('button', { name: '设置' });
    expect(back.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(toolbar()).getByRole('button', { name: '导入' }).compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    await user.click(settings);
    expect(screen.getByRole('dialog', { name: '设置' })).toBeInTheDocument();
  });

  it('⌘, opens the settings, as in other Mac apps', async () => {
    serve();
    const user = await start();
    await user.keyboard('{Meta>},{/Meta}');
    expect(screen.getByRole('dialog', { name: '设置' })).toBeInTheDocument();
  });

  it('⌘, opens the settings while a document is being renamed', async () => {
    serve();
    const user = await start();
    row('导论').focus();
    await user.keyboard('{F2}');
    expect(screen.getByRole('textbox', { name: '名称' })).toHaveFocus();
    await user.keyboard('{Meta>},{/Meta}');
    expect(screen.getByRole('dialog', { name: '设置' })).toBeInTheDocument();
  });

  it('⌘, does not put the settings over another dialog', async () => {
    serve();
    const user = await start();
    await user.keyboard('{Meta>}k{/Meta}');
    expect(screen.getByRole('dialog', { name: '全局搜索' })).toBeInTheDocument();
    await user.keyboard('{Meta>},{/Meta}');
    expect(screen.queryByRole('dialog', { name: '设置' })).not.toBeInTheDocument();
  });

  it('the source drawer lies between the two rows, which stay where they are', async () => {
    setWindowSize(1920);
    serve();
    await start();
    expect(topRow()).toHaveStyle({ top: '16px', left: '16px', right: '16px' });
    expect(bottomRow()).toHaveStyle({ left: '16px', right: '16px', bottom: '16px' });
    act(() => canvas().openPdfPreview('src_1', 1));
    // 16 from the edge, the row (46 at its tallest), 12 more: under the top row, over the bottom one
    expect(screen.getByRole('dialog', { name: /原文预览/ })).toHaveStyle({ top: '73px', right: '16px', bottom: '73px', width: '540px' });
    expect(topRow()).toHaveStyle({ top: '16px', left: '16px', right: '16px' });
    expect(bottomRow()).toHaveStyle({ left: '16px', right: '16px', bottom: '16px' });
  });

  it.each([
    [960, 528], // both sidebars at their narrowest leave a canvas area of 560
    [1100, 540],
    [1280, 540],
    [1440, 540],
  ])('in a %i wide window with both sidebars the drawer is %i wide, between the rows', async (width, drawerWidth) => {
    setWindowSize(width);
    serve();
    await start();
    act(() => canvas().openPdfPreview('src_1', 1));
    expect(screen.getByRole('dialog', { name: /原文预览/ })).toHaveStyle({ top: '73px', bottom: '73px', width: `${drawerWidth}px` });
  });

  it('where a row has gone onto two lines (a page narrower than supported), the drawer keeps clear of both', async () => {
    const real = HTMLElement.prototype.getBoundingClientRect;
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const height = this.dataset.testid === 'top-row' ? 104 : this.dataset.testid === 'bottom-row' ? 102 : null;
      return height === null ? real.call(this) : ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: height, width: 600, height, toJSON: () => ({}) } as DOMRect);
    });
    try {
      setWindowSize(833, 516);
      serve();
      await start();
      act(() => canvas().openPdfPreview('src_1', 1));
      // its close button is not under 导出, nor its page buttons under the detail level
      expect(screen.getByRole('dialog', { name: /原文预览/ })).toHaveStyle({ top: '132px', bottom: '130px' });
    } finally {
      spy.mockRestore();
    }
  });

  it('the progress of an import is at the top right of the canvas area, 12 under the top row, and beside an open drawer', async () => {
    setWindowSize(1920);
    serve();
    await start();
    act(() => importing('running'));
    const column = screen.getByTestId('notices');
    expect(column).toContainElement(screen.getByRole('status', { name: '导入进度' }));
    expect(main()).toContainElement(column);
    expect(column).toHaveStyle({ top: '73px', right: '16px' });
    act(() => canvas().openPdfPreview('src_1', 1));
    expect(column).toHaveStyle({ top: '73px', right: '568px' }); // 540 + 16 + 12
    expect(Number(column.style.zIndex)).toBeGreaterThan(Number(screen.getByRole('dialog', { name: /原文预览/ }).style.zIndex));
  });

  it('a column of notices longer than the room stops above the bottom row and scrolls, the cards keeping their place and their shadows', async () => {
    serve();
    await start();
    act(() => importing('running'));
    const column = screen.getByTestId('notices');
    expect(column).toHaveStyle({ top: '73px', bottom: '73px', right: '16px', overflowY: 'auto' });
    // the room for the cards' shadows: the column reaches 12 further, and keeps them 12 in
    expect(column).toHaveStyle({ margin: '-12px', padding: '12px' });
    // the cards are their own height, however little room there is
    const stack = column.firstElementChild as HTMLElement;
    expect(stack).toContainElement(screen.getByRole('status', { name: '导入进度' }));
    expect(stack).toHaveStyle({ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' });
    expect(stack.style.height).toBe('');
  });

  it('where the drawer leaves it less than 280, the card goes over the drawer’s edge', async () => {
    setWindowSize(960); // both sidebars at 200: a canvas area of 560
    serve();
    await start();
    act(() => importing('running'));
    act(() => canvas().openPdfPreview('src_1', 1));
    expect(screen.getByTestId('notices')).toHaveStyle({ right: '264px' }); // 560 − 16 − 280
  });

  it('what drops from a tool is in front of the drawer, not behind it', async () => {
    setWindowSize(960);
    serve();
    await start();
    act(() => canvas().openPdfPreview('src_1', 1));
    const drawer = screen.getByRole('dialog', { name: /原文预览/ });
    expect(Number(topRow().style.zIndex)).toBeGreaterThan(Number(drawer.style.zIndex));
  });

  const tool = (name: string) => within(toolbar()).getByRole('button', { name });
  it.each<[string, (user: UserEvent) => unknown, () => HTMLElement]>([
    ['the view bar', () => {}, () => screen.getByRole('radiogroup', { name: '视图' }).parentElement!],
    ['the menu for the amount of text', (u) => u.click(screen.getByRole('button', { name: /^文字多少/ })), () => screen.getByRole('menu', { name: '文字多少' })],
    ['筛选', (u) => u.click(tool('筛选')), () => screen.getByRole('dialog', { name: '筛选' })],
    ['导入', (u) => u.click(tool('导入')), () => screen.getByRole('dialog', { name: '导入文档或网页' })],
    ['搜索', (u) => u.click(tool('搜索')), () => screen.getByRole('dialog', { name: '全局搜索' })],
    ['导出', (u) => u.click(tool('导出')), () => screen.getByRole('dialog', { name: '导出' })],
    ['设置', (u) => u.keyboard('{Meta>},{/Meta}'), () => screen.getByRole('dialog', { name: '设置' })],
    ['the original', () => act(() => canvas().openPdfPreview('src_1', 1)), () => screen.getByRole('dialog', { name: /原文预览/ })],
    ['the progress of an import', () => act(() => importing('running')), () => screen.getByRole('status', { name: '导入进度' })],
  ])('%s is opaque: under it are pages, white in either theme and with figures that can be black', async (_, open, it) => {
    serve();
    await open(await start());
    expect(it().style.background).toBe('var(--sk-card)');
  });

  it('the buttons along the top are glass: in 通读 they have a strip of their own behind them', async () => {
    serve();
    await start();
    expect(tool('搜索').closest<HTMLElement>('.sk-glass-surface')!.style.background).toBe('var(--sk-glass-gradient)');
  });

  it('the drawer never squeezes the name of the document', async () => {
    setWindowSize(1280);
    useSidebarPrefs.setState({ open: false });
    serve();
    await start();
    // (with nothing remembered, the document worked on last is the one that opens: 期末复习)
    const name = () => screen.getByRole('button', { name: '展开侧栏（当前文档：期末复习）' });
    expect(name()).toHaveStyle({ maxWidth: '260px' });
    act(() => canvas().openPdfPreview('src_1', 1));
    expect(name()).toHaveStyle({ maxWidth: '260px' });
    expect(name()).toHaveTextContent('期末复习');
  });

  it('in a small window the name gives way before the tools do', async () => {
    useSidebarPrefs.setState({ open: false, frameworkOpen: false });
    serve();
    await start();
    const name = () => screen.getByRole('button', { name: '展开侧栏（当前文档：期末复习）' });
    setWindowSize(780);
    expect(name()).toHaveStyle({ maxWidth: '150px' }); // a 748 wide line, less the tools and the buttons of the knowledge framework and the chat
    setWindowSize(600);
    expect(name().textContent).toBe(''); // only its icon; the name is still what the button is called
  });

  it('and narrower still the tools go to a second line instead of out of reach, 12 under the first', async () => {
    serve();
    await start();
    expect(toolbar()).toHaveStyle({ display: 'flex', flexWrap: 'wrap', rowGap: '12px' });
  });
});

describe('switching documents', () => {
  it('a click in the sidebar loads that document onto the canvas', async () => {
    serve();
    prefs().setLastDocumentId('a');
    const user = await start();
    await user.click(row('期末复习'));
    await waitFor(() => expect(openId()).toBe('c'));
    expect(api.getWorkspace).toHaveBeenLastCalledWith('c');
    expect(canvas().snapshot!.workspace.title).toBe('期末复习');
    expect(prefs().lastDocumentId).toBe('c');
  });
});

describe('switching documents: where the canvas is looking', () => {
  const shown = () => document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform;

  it('each document comes up where it was left, not where the document before it was scrolled to', async () => {
    serve();
    for (const [id, y] of [['a', -900], ['c', -300]] as const) {
      const document = server.snapshots.get(id)!;
      const cards = Array.from({ length: 20 }, (_, i) => createBox({ type: 'fold', workspaceId: id, payload: { title: `第 ${i} 张`, status: 'ready' } }));
      server.snapshots.set(id, { ...document, boxes: cards });
      document.workspace.views.read.viewport = { x: -300, y, zoom: 1, w: 920, h: 920 }; // the one column there is, in the middle, in this window
    }
    prefs().setLastDocumentId('a');
    const user = await start();
    await waitFor(() => expect(shown()).toBe('translate(-300px, -900px) scale(1)'));

    await user.click(row('期末复习'));
    await waitFor(() => expect(shown()).toBe('translate(-300px, -300px) scale(1)'));
    expect(openId()).toBe('c');

    await user.click(row('导论'));
    await waitFor(() => expect(shown()).toBe('translate(-300px, -900px) scale(1)'));
    expect(openId()).toBe('a');
  });
});

describe('hiding the sidebar', () => {
  it('收起侧栏 takes it away and leaves a button that names the open document; the button brings it back', async () => {
    serve();
    prefs().setLastDocumentId('b');
    const user = await start();
    expect(screen.queryByRole('button', { name: /展开侧栏/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '收起侧栏' }));
    expect(querySidebar()).not.toBeInTheDocument();
    const expand = screen.getByRole('button', { name: '展开侧栏（当前文档：线性回归）' });
    expect(expand).toHaveTextContent('线性回归');
    // a long name is cut on the button: hovering gives it in full, with what the button does
    expect(expand).toHaveAttribute('title', '展开侧栏（当前文档：线性回归）');
    await user.click(expand);
    expect(sidebar()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /展开侧栏/ })).not.toBeInTheDocument();
    expect(prefs().open).toBe(true);
  });

  it('the keyboard is not dropped: focus goes to the button that undoes what the last one did', async () => {
    serve();
    prefs().setLastDocumentId('b');
    const user = await start();
    screen.getByRole('button', { name: '收起侧栏' }).focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: '展开侧栏（当前文档：线性回归）' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: '收起侧栏' })).toHaveFocus();
  });

  it('focus that is somewhere else is left alone when the sidebar comes or goes', async () => {
    serve();
    const user = await start();
    const search = within(toolbar()).getByRole('button', { name: '搜索' });
    search.focus();
    act(() => prefs().setOpen(false));
    expect(search).toHaveFocus();
    act(() => prefs().setOpen(true));
    expect(search).toHaveFocus();
    void user;
  });

  it('stays hidden the next time when it was hidden', async () => {
    serve();
    useSidebarPrefs.setState({ open: false, lastDocumentId: 'a' });
    await start();
    expect(querySidebar()).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '展开侧栏（当前文档：导论）' })).toBeInTheDocument();
  });
});

describe('with no document left', () => {
  async function deleteTheOnlyDocument() {
    serve([{ id: 'a', title: '导论' }], [doc('a')]);
    const user = await start();
    row('导论').focus();
    await user.keyboard('{Delete}');
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '删除' }));
    await waitFor(() => expect(openId()).toBeNull());
    return user;
  }

  it('says so where the canvas was, and offers to make one', async () => {
    const user = await deleteTheOnlyDocument();
    expect(within(main()).getByText(/还没有文档/)).toBeInTheDocument();
    await user.click(within(main()).getByRole('button', { name: '新建文档' }));
    await waitFor(() => expect(openId()).not.toBeNull());
    expect(server.snapshots.size).toBe(1);
    expect(within(main()).queryByText(/还没有文档/)).not.toBeInTheDocument();
    // named right away, like a document made from the sidebar
    expect(await screen.findByRole('textbox', { name: '名称' })).toHaveValue('未命名文档');
  });

  it('says it once: the sidebar does not repeat it', async () => {
    await deleteTheOnlyDocument();
    expect(screen.getAllByText(/还没有文档/)).toHaveLength(1);
  });

  it('there is no knowledge framework to show, and no button for one', async () => {
    await deleteTheOnlyDocument();
    expect(queryFramework()).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: '知识框架' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '展开知识框架' })).not.toBeInTheDocument();
  });

  it('the imports are still shown, and a file let go on the window becomes a document of its own', async () => {
    await deleteTheOnlyDocument();
    act(() => importing('running'));
    expect(screen.getByRole('status', { name: '导入进度' })).toHaveTextContent('正在导入 · a.pdf');
    vi.mocked(api.importFolder).mockImplementation(async (plan) => ({
      batch: { id: plan.id, kind: 'folder', name: plan.name, createdAt: '2026-12-20T00:00:00.000Z', skipped: [], jobs: [] },
      library: [],
      placed: [],
    }));
    const drag = (type: string) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'dataTransfer', { value: { types: ['Files'], files: [new File(['%PDF'], '讲义.pdf')], items: [] } });
      act(() => void main().dispatchEvent(e));
    };
    drag('dragenter');
    expect(screen.getByText('松开即可导入文件或文件夹')).toBeInTheDocument();
    drag('drop');
    await waitFor(() => expect(api.importFolder).toHaveBeenCalled());
    expect(vi.mocked(api.importFolder).mock.calls[0][0]).toMatchObject({ name: '讲义.pdf', asFolder: false, parentFolderId: null, paths: ['讲义.pdf'] });
  });

  it('the tools that need a document are not offered', async () => {
    await deleteTheOnlyDocument();
    expect(screen.queryByRole('button', { name: /导入/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /搜索/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /导出/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '设置' })).toBeInTheDocument();
  });

  it('nor are the view presets and the detail level: there is nothing for them to act on', async () => {
    await deleteTheOnlyDocument();
    expect(screen.queryByRole('radiogroup', { name: '预设视图' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: '详细度' })).not.toBeInTheDocument();
    expect(within(main()).queryByRole('status')).not.toBeInTheDocument();
  });

  it('the same with the sidebar hidden: the button to make one is still there', async () => {
    const user = await deleteTheOnlyDocument();
    await user.click(screen.getByRole('button', { name: '收起侧栏' }));
    expect(screen.getByRole('button', { name: '展开侧栏' })).toBeInTheDocument();
    await user.click(within(main()).getByRole('button', { name: '新建文档' }));
    await waitFor(() => expect(openId()).not.toBeNull());
    const expand = screen.getByRole('button', { name: '展开侧栏（当前文档：未命名文档）' });
    // bringing the sidebar back later does not drop the user into a name field nobody asked for
    await user.click(expand);
    expect(row('未命名文档')).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('textbox', { name: '名称' })).not.toBeInTheDocument();
  });
});

describe('when the backend cannot be reached', () => {
  it('still shows a local canvas that says it will not be saved, and the sidebar says why and offers to try again', async () => {
    serve();
    vi.mocked(api.getLibrary).mockRejectedValue(new Error('Failed to fetch'));
    render(<App />);
    await waitFor(() => expect(canvas().snapshot?.workspace.title).toBe('本地草稿（未保存）'));
    // at the left of the bottom row, in orange
    const note = within(main()).getByText(/^连不上本地服务，当前画布不会保存：/).closest<HTMLElement>('[role=status]')!;
    expect(note).toHaveTextContent('读不到文档列表');
    expect([note.style.background, note.style.color]).toEqual(['var(--sk-orange-surface)', 'var(--sk-orange-text)']);
    // the shared Notice: its padding and corners
    expect([note.style.padding, note.style.borderRadius]).toEqual(['10px 12px', 'var(--sk-radius-input)']);
    const alert = within(sidebar()).getByRole('alert');
    expect(alert).toHaveTextContent('读不到文档列表');
    expect([alert.style.padding, alert.style.borderRadius]).toEqual(['10px 12px', 'var(--sk-radius-input)']);
    expect(within(alert).getByRole('button', { name: '重试' })).toBeInTheDocument();
  });

  it('the note wraps in its share of the bottom row: the bar stays in the middle, on the row’s bottom line', async () => {
    serve();
    vi.mocked(api.getLibrary).mockRejectedValue(new Error('Failed to fetch'));
    render(<App />);
    await waitFor(() => expect(canvas().snapshot?.workspace.title).toBe('本地草稿（未保存）'));
    const row = screen.getByTestId('bottom-line');
    expect(row.style.alignItems).toBe('flex-end');
    const [left, , right] = [...row.children] as HTMLElement[];
    expect(left).toHaveTextContent(/连不上本地服务/);
    // the two sides are equal shares whatever they hold, so the bar between them is in the middle
    expect([left.style.flex, left.style.minWidth]).toEqual(['1 1 0px', '0px']);
    expect([right.style.flex, right.style.minWidth]).toEqual(['1 1 0px', '0px']);
  });

  it('where its share beside the bar is under 240 (a 960 window), the note goes on a line of its own above it', async () => {
    const lineWidth = 668; // 960 with one sidebar: (668 − 355) / 2 − 12 = 144 beside the bar
    const real = HTMLElement.prototype.getBoundingClientRect;
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const width = this.dataset.testid === 'bottom-line' ? lineWidth : this.dataset.testid === 'view-bar' ? 355 : null;
      return width === null ? real.call(this) : ({ x: 0, y: 0, top: 0, left: 0, right: width, bottom: 44, width, height: 44, toJSON: () => ({}) } as DOMRect);
    });
    try {
      serve();
      vi.mocked(api.getLibrary).mockRejectedValue(new Error('Failed to fetch'));
      render(<App />);
      await waitFor(() => expect(canvas().snapshot?.workspace.title).toBe('本地草稿（未保存）'));
      const line = screen.getByTestId('bottom-line');
      const note = within(bottomRow()).getByText(/^连不上本地服务/);
      expect(line).not.toContainElement(note);
      expect(note.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // above the bar
      expect(within(line).getByRole('radiogroup', { name: '视图' })).toBeInTheDocument();
    } finally {
      spy.mockRestore();
    }
  });

  it('the tools that go to the local service are off too: 导入 and 导出; 筛选 and 搜索 work on what is on screen', async () => {
    serve();
    vi.mocked(api.getLibrary).mockRejectedValue(new Error('Failed to fetch'));
    render(<App />);
    await waitFor(() => expect(canvas().snapshot?.workspace.title).toBe('本地草稿（未保存）'));
    expect(within(toolbar()).getByRole('button', { name: '导入' })).toBeDisabled();
    expect(within(toolbar()).getByRole('button', { name: '导出' })).toBeDisabled();
    expect(within(toolbar()).getByRole('button', { name: '筛选' })).not.toBeDisabled();
    expect(within(toolbar()).getByRole('button', { name: '搜索' })).not.toBeDisabled();
    // nor does a file let go over the window go anywhere
    const file = new File(['%PDF'], 'a.pdf', { type: 'application/pdf' });
    const dataTransfer = { types: ['Files'], files: [file] };
    act(() => {
      window.dispatchEvent(Object.assign(new Event('dragenter'), { dataTransfer }));
      window.dispatchEvent(Object.assign(new Event('drop', { cancelable: true }), { dataTransfer }));
    });
    expect(screen.queryByText('松开即可导入')).not.toBeInTheDocument();
    expect(api.uploadSource).not.toHaveBeenCalled();
  });

  it('the settings, kept by the local service, cannot be opened meanwhile: the gear is off and ⌘, does nothing', async () => {
    serve();
    vi.mocked(api.getLibrary).mockRejectedValue(new Error('Failed to fetch'));
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(canvas().snapshot?.workspace.title).toBe('本地草稿（未保存）'));
    expect(within(sidebar()).getByRole('button', { name: '设置' })).toBeDisabled();
    await user.keyboard('{Meta>},{/Meta}');
    expect(screen.queryByRole('dialog', { name: '设置' })).not.toBeInTheDocument();
  });

  it('trying again once it is back opens a real document and drops the warning', async () => {
    serve();
    vi.mocked(api.getLibrary).mockRejectedValueOnce(new Error('Failed to fetch'));
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(canvas().snapshot?.workspace.title).toBe('本地草稿（未保存）'));
    await user.click(within(sidebar()).getByRole('button', { name: '重试' }));
    await waitFor(() => expect(openId()).toBe('c')); // the newest one
    expect(within(main()).queryByText(/连不上本地服务/)).not.toBeInTheDocument();
    expect(within(sidebar()).queryByRole('alert')).not.toBeInTheDocument();
    expect(row('期末复习')).toHaveAttribute('aria-current', 'page');
  });

  it('when the list is there but the document cannot be opened: no made-up local canvas, the sidebar says what happened', async () => {
    serve();
    vi.mocked(api.getWorkspace).mockRejectedValue(new Error('HTTP 500'));
    render(<App />);
    await waitFor(() => expect(within(sidebar()).getByRole('alert')).toHaveTextContent('打不开这份文档'));
    expect(openId()).toBeNull();
    expect(within(main()).queryByText(/连不上本地服务/)).not.toBeInTheDocument();
    expect(within(main()).getByText(/在左边选一份文档/)).toBeInTheDocument();
    expect(row('导论')).toBeInTheDocument();
  });
});
