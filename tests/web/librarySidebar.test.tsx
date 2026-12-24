// The document sidebar as the user meets it: a tree of folders and documents with create, rename, delete.
// (Dragging has its own group at the end.) Only the HTTP client is replaced; stores and components are real.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../src/web/api/client', () => ({
  api: {
    getLibrary: vi.fn(),
    saveLibrary: vi.fn(),
    listWorkspaces: vi.fn(),
    getWorkspace: vi.fn(),
    createWorkspace: vi.fn(),
    renameWorkspace: vi.fn(),
    deleteWorkspace: vi.fn(),
    deleteFolder: vi.fn(),
    saveSnapshot: vi.fn(),
    getCourse: vi.fn(),
    saveCourse: vi.fn(),
    importKind: vi.fn(),
    getFarLinks: vi.fn(),
  },
}));

import { api } from '../../src/web/api/client';
import { LibrarySidebar } from '../../src/web/components/panels/LibrarySidebar';
import { ConfirmDialog } from '../../src/web/components/ui/ConfirmDialog';
import { ContextMenu } from '../../src/web/components/ui/ContextMenu';
import { openDocument } from '../../src/web/store/documents';
import { receive, useImports } from '../../src/web/store/imports';
import { useLibraryStore } from '../../src/web/store/libraryStore';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { createBox } from '../../src/shared/factories';
import { findNode } from '../../src/shared/library';
import type { LibraryLayoutNode, WorkspaceSnapshot } from '../../src/shared/types';
import { installFakeCourseServer } from '../helpers/fakeCourseServer';
import { deferred, installFakeLibraryServer, layoutDoc as doc, layoutFolder as folder, type FakeDocument, type FakeLibraryServer } from '../helpers/fakeLibraryServer';
import { setWindowSize } from '../helpers/windowSize';

const canvas = () => useWorkspaceStore.getState();
const openId = () => canvas().snapshot?.workspace.id ?? null;
const lib = () => useLibraryStore.getState();
const prefs = () => useSidebarPrefs.getState();
const row = (name: string) => screen.getByRole('treeitem', { name });
const queryRow = (name: string) => screen.queryByRole('treeitem', { name });
const rowNames = () => screen.getAllByRole('treeitem').map((r) => `${r.getAttribute('aria-level')}:${r.getAttribute('aria-label')}`);
const nameInput = () => screen.getByRole('textbox', { name: '名称' }) as HTMLInputElement;
const focusRow = (name: string) => act(() => row(name).focus());
/** The arrow beside a folder's name: it only hides and shows what is in the folder. */
const arrow = (name: string) => row(name).querySelector<HTMLElement>('[data-fold]')!;

let server: FakeLibraryServer;

const DOCUMENTS: FakeDocument[] = [
  { id: 'a', title: '导论' },
  { id: 'b', title: '线性回归' },
  { id: 'c', title: '作业一' },
  { id: 'd', title: '期末复习' },
];
/** 导论, 机器学习[线性回归, 作业[作业一]], 空文件夹[], 期末复习 */
const LAYOUT: LibraryLayoutNode[] = [doc('a'), folder('F1', '机器学习', [doc('b'), folder('F2', '作业', [doc('c')])]), folder('F3', '空文件夹'), doc('d')];

async function mount(options: { open?: string; documents?: FakeDocument[]; layout?: LibraryLayoutNode[] } = {}) {
  server = installFakeLibraryServer(api, { documents: options.documents ?? DOCUMENTS, layout: options.layout ?? LAYOUT });
  installFakeCourseServer(api, server);
  await lib().load();
  if (options.open) await openDocument(options.open);
  const user = userEvent.setup();
  render(<LibrarySidebar />);
  return user;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useImports.setState({ batches: [], sending: [] });
  useSidebarPrefs.setState({ ...SIDEBAR_DEFAULTS, chatOpen: false });
  lib().reset();
  configureWorkspaceStore({ save: (snapshot) => api.saveSnapshot(snapshot), saveDebounceMs: 10_000 });
  canvas().reset();
});

describe('the tree', () => {
  it('shows folders and documents in their order, nested, and marks the open document', async () => {
    await mount({ open: 'b' });
    expect(rowNames()).toEqual(['1:导论', '1:机器学习', '2:线性回归', '2:作业', '3:作业一', '1:空文件夹', '1:期末复习']);
    expect(row('机器学习')).toHaveAttribute('aria-expanded', 'true');
    expect(row('导论')).not.toHaveAttribute('aria-expanded');
    expect(row('线性回归')).toHaveAttribute('aria-current', 'page');
    expect(row('导论')).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('tree', { name: '文档列表' })).toBeInTheDocument();
  });

  it('is marked so that keys pressed in it never reach the canvas (React Flow skips .nokey)', async () => {
    await mount({ open: 'a' });
    expect(screen.getByRole('complementary', { name: '文档侧栏' })).toHaveClass('nokey');
  });

  it('the arrow beside a folder hides and shows what is in it, and that is remembered; nothing is opened', async () => {
    const user = await mount({ open: 'a' });
    await user.click(arrow('机器学习'));
    expect(queryRow('线性回归')).not.toBeInTheDocument();
    expect(queryRow('作业一')).not.toBeInTheDocument();
    expect(row('机器学习')).toHaveAttribute('aria-expanded', 'false');
    expect(prefs().collapsedFolderIds).toEqual(['F1']);
    expect(row('机器学习')).toHaveFocus();
    await user.click(arrow('机器学习'));
    expect(row('线性回归')).toBeInTheDocument();
    expect(prefs().collapsedFolderIds).toEqual([]);
    expect(openId()).toBe('a');
  });

  it('a click on a folder opens it as a course and shows what is in it; on the open course it hides and shows that', async () => {
    useSidebarPrefs.setState({ collapsedFolderIds: ['F1'] });
    const user = await mount({ open: 'a' });
    await user.click(row('机器学习'));
    await waitFor(() => expect(openId()).toBe('crs_F1'));
    expect(row('机器学习')).toHaveAttribute('aria-current', 'page');
    expect(row('机器学习')).toHaveAttribute('aria-expanded', 'true');
    expect(row('线性回归')).not.toHaveAttribute('aria-current');
    expect(row('导论')).not.toHaveAttribute('aria-current');
    await user.click(row('机器学习'));
    expect(row('机器学习')).toHaveAttribute('aria-expanded', 'false');
    expect(row('机器学习')).toHaveAttribute('aria-current', 'page');
    await user.click(row('机器学习'));
    expect(row('机器学习')).toHaveAttribute('aria-expanded', 'true');
    await user.click(row('线性回归'));
    await waitFor(() => expect(openId()).toBe('b'));
    expect(row('机器学习')).not.toHaveAttribute('aria-current');
  });

  it('打开 in the menu of a folder opens it as a course', async () => {
    const user = await mount({ open: 'a' });
    fireEvent.contextMenu(row('作业'), { clientX: 40, clientY: 50 });
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: '打开' }));
    await waitFor(() => expect(openId()).toBe('crs_F2'));
  });

  it('a click on a document opens it', async () => {
    const user = await mount({ open: 'a' });
    await user.click(row('期末复习'));
    await waitFor(() => expect(openId()).toBe('d'));
    expect(row('期末复习')).toHaveAttribute('aria-current', 'page');
    expect(row('导论')).not.toHaveAttribute('aria-current');
  });

  it('opens the folders around a document that gets opened, so its row can be seen', async () => {
    useSidebarPrefs.setState({ collapsedFolderIds: ['F1', 'F2', 'F3'] });
    await mount({ open: 'a' });
    await act(() => openDocument('c')); // 作业一, two folders deep: as when the open document was deleted and this one is next
    await waitFor(() => expect(row('作业一')).toHaveAttribute('aria-current', 'page'));
    expect(prefs().collapsedFolderIds).toEqual(['F3']);
  });

  it('leaves the folders as they were around the document that is already open when the sidebar appears', async () => {
    useSidebarPrefs.setState({ collapsedFolderIds: ['F1', 'F2', 'F3'] });
    await mount({ open: 'c' }); // the sidebar was hidden and is shown again, with 作业一 open
    expect(rowNames()).toEqual(['1:导论', '1:机器学习', '1:空文件夹', '1:期末复习']);
    expect(row('机器学习')).toHaveAttribute('data-holds-open', 'true');
    expect(prefs().collapsedFolderIds).toEqual(['F1', 'F2', 'F3']);
  });

  it('leaves the folders as they were around the document the app opens at start', async () => {
    useSidebarPrefs.setState({ collapsedFolderIds: ['F1', 'F2', 'F3'] });
    await mount(); // the sidebar is there first, the document from last time is opened a moment later
    await act(() => openDocument('c'));
    expect(rowNames()).toEqual(['1:导论', '1:机器学习', '1:空文件夹', '1:期末复习']);
    expect(row('机器学习')).toHaveAttribute('data-holds-open', 'true');
    expect(prefs().collapsedFolderIds).toEqual(['F1', 'F2', 'F3']);
    // from then on, opening another document shows where it is
    await act(() => openDocument('b'));
    await waitFor(() => expect(row('线性回归')).toHaveAttribute('aria-current', 'page'));
    expect(prefs().collapsedFolderIds).toEqual(['F2', 'F3']);
  });

  it('lets the user close a folder that holds the open document, and marks that folder instead', async () => {
    const user = await mount({ open: 'b' });
    await user.click(arrow('机器学习'));
    expect(queryRow('线性回归')).not.toBeInTheDocument();
    expect(row('机器学习')).toHaveAttribute('data-holds-open', 'true');
    expect(row('空文件夹')).not.toHaveAttribute('data-holds-open');
  });

  it('shows names that look like markup as plain text', async () => {
    const title = '<script>alert(1)</script><b>粗</b>';
    await mount({ open: 'a', documents: [{ id: 'a', title }], layout: [doc('a')] });
    expect(row(title)).toHaveTextContent(title);
    const aside = screen.getByRole('complementary', { name: '文档侧栏' });
    expect(aside.querySelector('script, b')).toBeNull();
  });

  it('keeps a very long name on one line, cut with an ellipsis, with the whole name as its tooltip', async () => {
    const title = '很长的名字'.repeat(40); // 200 characters, the longest the server takes
    await mount({ open: 'a', documents: [{ id: 'a', title }], layout: [doc('a')] });
    const text = within(row(title)).getByText(title);
    expect(text).toHaveStyle({ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
    expect(text).toHaveAttribute('title', title);
  });

  it('with no document it is an empty list under its buttons: saying so is left to the canvas area, which says it once', async () => {
    await mount({ documents: [], layout: [] });
    expect(screen.queryAllByRole('treeitem')).toEqual([]);
    expect(screen.queryByText(/还没有文档/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建文档' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建文件夹' })).toBeInTheDocument();
  });

  it('shows what went wrong and lets the user dismiss it', async () => {
    const user = await mount({ open: 'a' });
    act(() => lib().setError('排列没有保存成功，列表已恢复成保存过的样子（offline）'));
    expect(screen.getByRole('alert')).toHaveTextContent('排列没有保存成功');
    await user.click(screen.getByRole('button', { name: '关闭提示' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(lib().error).toBeNull();
  });

  it('when the list cannot be read at all: says so and offers to try again', async () => {
    server = installFakeLibraryServer(api, { documents: DOCUMENTS, layout: LAYOUT });
    vi.mocked(api.getLibrary).mockRejectedValueOnce(new Error('Failed to fetch'));
    await lib().load().catch(() => undefined);
    const user = userEvent.setup();
    render(<LibrarySidebar />);
    expect(screen.getByRole('alert')).toHaveTextContent('读不到文档列表');
    await user.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(row('导论')).toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // trying again is starting again: a document gets opened too, as it would have been at start
    await waitFor(() => expect(openId()).not.toBeNull());
    expect(row(server.snapshots.get(openId()!)!.workspace.title)).toHaveAttribute('aria-current', 'page');
  });
});

describe('a click back on the open document while another one is still loading', () => {
  it('calls the switch off: the open document stays', async () => {
    const user = await mount({ open: 'a' });
    const answer = deferred<{ snapshot: WorkspaceSnapshot }>();
    vi.mocked(api.getWorkspace).mockImplementationOnce(() => answer.promise);

    await user.click(row('期末复习')); // slow to load…
    expect(openId()).toBe('a');
    await user.click(row('导论')); // …so the user goes back to where they were
    await act(async () => answer.resolve({ snapshot: structuredClone(server.snapshots.get('d')!) }));

    expect(openId()).toBe('a');
    expect(row('导论')).toHaveAttribute('aria-current', 'page');
  });
});

describe('a document a file is being imported into', () => {
  /** The local service imports `name` into the document `workspaceId`. */
  const importing = (workspaceId: string, name: string) =>
    act(() =>
      receive({
        type: 'hello',
        batches: [
          {
            id: 'imp_1',
            kind: 'folder',
            name: '课',
            createdAt: '2026-12-20T00:00:00.000Z',
            skipped: [],
            jobs: [
              {
                id: 'job_1',
                workspaceId,
                name,
                sourceId: 'src_1',
                state: 'running',
                steps: { read: 'done', scan: 'waiting', tree: 'running', fill: 'waiting', hard: 'waiting', links: 'waiting' },
                filled: 0,
                total: 0,
                failed: 0,
                error: null,
              },
            ],
          },
        ],
      }),
    );

  it('can be left: the import goes on, and nothing is asked', async () => {
    const user = await mount({ open: 'a' });
    importing('a', '讲义.pdf');
    await user.click(row('期末复习'));
    await waitFor(() => expect(openId()).toBe('d'));
    await user.click(screen.getByRole('button', { name: '新建文档' }));
    await waitFor(() => expect(api.createWorkspace).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('its folder, whose row shows how many scanned pages are read, still opens as the course', async () => {
    const user = await mount({ open: 'a' });
    importing('c', 'Lecture 2.pdf');
    act(() =>
      useImports.setState((s) => ({
        batches: s.batches.map((b) => ({ ...b, jobs: b.jobs.map((j) => ({ ...j, steps: { ...j.steps, scan: 'running' as const }, scan: { done: 1, total: 3, failed: [] } })) })),
      })),
    );
    await user.click(row('机器学习'));
    await waitFor(() => expect(openId()).toBe('crs_F1'));
  });

  it('when it is deleted, or the folder it is in, the question says the import stops; for other documents it says nothing of it', async () => {
    const user = await mount({ open: 'a' });
    importing('c', 'Lecture 2.pdf');
    focusRow('期末复习');
    await user.keyboard('{Delete}');
    expect(screen.getByRole('alertdialog')).not.toHaveTextContent('正在导入');
    await user.keyboard('{Escape}');
    focusRow('机器学习');
    await user.keyboard('{Delete}');
    expect(screen.getByRole('alertdialog')).toHaveTextContent('正在导入的「Lecture 2.pdf」也会停下。');
  });
});

describe('leaving a document whose changes could not be saved', () => {
  /** 导论 open with a note the server refuses to save. */
  async function mountUnsaved() {
    const user = await mount({ open: 'a' });
    const accept = vi.mocked(api.saveSnapshot).getMockImplementation()!;
    vi.mocked(api.saveSnapshot).mockImplementation(async (snapshot) => {
      if (snapshot.workspace.id === 'a') throw new Error('disk full');
      return accept(snapshot);
    });
    act(() => canvas().addBox(createBox({ type: 'note', workspaceId: 'a', id: 'n_unsaved' })));
    await act(async () => canvas().flushSave());
    expect(canvas().saveStatus).toBe('error');
    return user;
  }

  it('asks before dropping them; 留下 keeps the document and what is on it', async () => {
    const user = await mountUnsaved();
    await user.click(row('期末复习'));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('导论');
    expect(dialog).toHaveTextContent('没能保存');
    expect(openId()).toBe('a');

    await user.click(within(dialog).getByRole('button', { name: '留下' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(openId()).toBe('a');
    expect(canvas().snapshot!.boxes.map((b) => b.id)).toEqual(['n_unsaved']);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument(); // nothing is wrong with the list
  });

  it('放弃改动并切换 opens the other document', async () => {
    const user = await mountUnsaved();
    await user.click(row('期末复习'));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '放弃改动并切换' }));
    await waitFor(() => expect(openId()).toBe('d'));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('asks before making a new document too, and makes none when the answer is 留下', async () => {
    const user = await mountUnsaved();
    await user.click(screen.getByRole('button', { name: '新建文档' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(api.createWorkspace).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: '留下' }));
    expect(api.createWorkspace).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '新建文档' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '放弃改动并切换' }));
    await waitFor(() => expect(api.createWorkspace).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(openId()).not.toBe('a'));
    expect(nameInput()).toBeInTheDocument(); // and the new one is ready to be named, as always
  });
});

describe('creating', () => {
  it('新建文档 adds one next to the open document, opens it, and lets the user name it right away', async () => {
    const user = await mount({ open: 'b' }); // 线性回归, inside 机器学习
    await user.click(screen.getByRole('button', { name: '新建文档' }));
    const input = (await screen.findByRole('textbox', { name: '名称' })) as HTMLInputElement;
    expect(input.value).toBe('未命名文档');
    expect(input).toHaveFocus();
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, '未命名文档'.length]);
    const id = openId()!;
    expect(id).not.toBe('b');
    expect(server.shape()).toBe(`a,F1[b,F2[c],${id}],F3[],d`);

    await user.keyboard('梯度下降{Enter}');
    await waitFor(() => expect(server.snapshots.get(id)!.workspace.title).toBe('梯度下降'));
    expect(screen.queryByRole('textbox', { name: '名称' })).not.toBeInTheDocument();
    expect(row('梯度下降')).toHaveAttribute('aria-current', 'page');
    expect(row('梯度下降')).toHaveFocus();
    expect(canvas().snapshot!.workspace.title).toBe('梯度下降');
  });

  it('新建文档 goes to the end of the top level when the open document is on the top level', async () => {
    const user = await mount({ open: 'a' });
    await user.click(screen.getByRole('button', { name: '新建文档' }));
    await screen.findByRole('textbox', { name: '名称' });
    expect(server.shape()).toBe(`a,F1[b,F2[c]],F3[],d,${openId()}`);
  });

  it('Esc keeps the default name', async () => {
    const user = await mount({ open: 'a' });
    await user.click(screen.getByRole('button', { name: '新建文档' }));
    await screen.findByRole('textbox', { name: '名称' });
    await user.keyboard('不要这个名字{Escape}');
    expect(screen.queryByRole('textbox', { name: '名称' })).not.toBeInTheDocument();
    expect(api.renameWorkspace).not.toHaveBeenCalled();
    expect(row('未命名文档')).toHaveFocus();
  });

  it('an empty name changes nothing', async () => {
    const user = await mount({ open: 'a' });
    await user.click(screen.getByRole('button', { name: '新建文档' }));
    const input = await screen.findByRole('textbox', { name: '名称' });
    await user.clear(input);
    await user.keyboard('   {Enter}');
    expect(api.renameWorkspace).not.toHaveBeenCalled();
    expect(row('未命名文档')).toBeInTheDocument();
  });

  it('clicking elsewhere keeps what was typed', async () => {
    const user = await mount({ open: 'a' });
    await user.click(screen.getByRole('button', { name: '新建文档' }));
    await screen.findByRole('textbox', { name: '名称' });
    await user.keyboard('随堂笔记');
    act(() => nameInput().blur());
    await waitFor(() => expect(row('随堂笔记')).toBeInTheDocument());
    expect(api.renameWorkspace).toHaveBeenCalledTimes(1);
  });

  it('Enter that only confirms a Chinese input-method candidate does not finish the rename', async () => {
    const user = await mount({ open: 'a' });
    await user.click(screen.getByRole('button', { name: '新建文档' }));
    const input = await screen.findByRole('textbox', { name: '名称' });
    fireEvent.change(input, { target: { value: 'tidu' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true, keyCode: 229 });
    expect(nameInput()).toBeInTheDocument();
    expect(api.renameWorkspace).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '梯度' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(row('梯度')).toBeInTheDocument());
  });

  it('新建文件夹 adds one at the end of the top level and lets the user name it', async () => {
    const user = await mount({ open: 'b' });
    await user.click(screen.getByRole('button', { name: '新建文件夹' }));
    const input = (await screen.findByRole('textbox', { name: '名称' })) as HTMLInputElement;
    expect(input.value).toBe('未命名文件夹');
    expect(input).toHaveFocus();
    await user.keyboard('深度学习{Enter}');
    await lib().settled();
    expect(rowNames().at(-1)).toBe('1:深度学习');
    const created = server.library().at(-1)!;
    expect(created).toMatchObject({ kind: 'folder', name: '深度学习', children: [] });
    expect(openId()).toBe('b'); // making a folder does not change what is open
  });
});

describe('renaming', () => {
  it('F2 renames the focused document', async () => {
    const user = await mount({ open: 'a' });
    focusRow('期末复习');
    await user.keyboard('{F2}');
    expect(nameInput().value).toBe('期末复习');
    await user.keyboard('期末总复习{Enter}');
    await waitFor(() => expect(server.snapshots.get('d')!.workspace.title).toBe('期末总复习'));
    expect(row('期末总复习')).toHaveFocus();
    expect(openId()).toBe('a'); // renaming does not open it
  });

  it('F2 renames the focused folder', async () => {
    const user = await mount({ open: 'a' });
    focusRow('机器学习');
    await user.keyboard('{F2}');
    await user.keyboard('ML{Enter}');
    await lib().settled();
    expect(findNode(server.library(), 'F1')!.node).toMatchObject({ name: 'ML' });
    expect(row('ML')).toHaveAttribute('aria-expanded', 'true'); // renaming did not fold it
  });

  it('the name field takes no more than the 200 characters the server accepts', async () => {
    const user = await mount({ open: 'a' });
    focusRow('期末复习');
    await user.keyboard('{F2}');
    expect(nameInput()).toHaveAttribute('maxlength', '200');
  });

  it('typing in the name field does not move the selection or trigger other keys', async () => {
    const user = await mount({ open: 'a' });
    focusRow('期末复习');
    await user.keyboard('{F2}');
    await user.keyboard('{ArrowUp}{ArrowDown}{Home}{End}{Delete}{Backspace} a');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(nameInput()).toHaveFocus();
  });
});

describe('deleting', () => {
  it('asks before deleting a document, says where it goes, and starts on 取消', async () => {
    const user = await mount({ open: 'a' });
    focusRow('期末复习');
    await user.keyboard('{Delete}');
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('期末复习');
    expect(dialog).toHaveTextContent('回收站');
    expect(within(dialog).getByRole('button', { name: '取消' })).toHaveFocus();

    await user.click(within(dialog).getByRole('button', { name: '取消' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(server.snapshots.has('d')).toBe(true);
    expect(row('期末复习')).toHaveFocus();

    await user.keyboard('{Delete}');
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '删除' }));
    await waitFor(() => expect(queryRow('期末复习')).not.toBeInTheDocument());
    expect(server.snapshots.has('d')).toBe(false);
    expect(openId()).toBe('a');
  });

  it('⌘⌫ deletes too, and Esc in the question means no', async () => {
    const user = await mount({ open: 'a' });
    focusRow('期末复习');
    await user.keyboard('{Meta>}{Backspace}{/Meta}');
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(server.snapshots.has('d')).toBe(true);
  });

  it('a plain Backspace deletes nothing', async () => {
    const user = await mount({ open: 'a' });
    focusRow('期末复习');
    await user.keyboard('{Backspace}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('deleting the open document shows the next one', async () => {
    const user = await mount({ open: 'b' });
    focusRow('线性回归');
    await user.keyboard('{Delete}');
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '删除' }));
    await waitFor(() => expect(openId()).toBe('c'));
    expect(queryRow('线性回归')).not.toBeInTheDocument();
    expect(row('作业一')).toHaveAttribute('aria-current', 'page');
  });

  it('deletes an empty folder without asking', async () => {
    const user = await mount({ open: 'a' });
    focusRow('空文件夹');
    await user.keyboard('{Delete}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await waitFor(() => expect(queryRow('空文件夹')).not.toBeInTheDocument());
    expect(api.deleteFolder).toHaveBeenCalledWith('F3');
    expect(server.snapshots.size).toBe(4);
  });

  it('asks before deleting a folder with documents in it, and says how many go with it', async () => {
    const user = await mount({ open: 'a' });
    focusRow('机器学习');
    await user.keyboard('{Delete}');
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('机器学习');
    expect(dialog).toHaveTextContent('2 份文档');
    expect(dialog).toHaveTextContent('回收站');
    await user.click(within(dialog).getByRole('button', { name: '删除' }));
    await waitFor(() => expect(queryRow('机器学习')).not.toBeInTheDocument());
    expect([...server.snapshots.keys()]).toEqual(['a', 'd']);
    expect(rowNames()).toEqual(['1:导论', '1:空文件夹', '1:期末复习']);
  });

  it('after a delete the focus goes to the row that took its place', async () => {
    const user = await mount({ open: 'a' });
    focusRow('空文件夹');
    await user.keyboard('{Delete}');
    await waitFor(() => expect(queryRow('空文件夹')).not.toBeInTheDocument());
    await waitFor(() => expect(row('期末复习')).toHaveFocus());
  });
});

describe('the menu of a row', () => {
  const items = () => within(screen.getByRole('menu')).getAllByRole('menuitem').map((i) => i.textContent);

  it('right-click on a document: 打开 / 重命名 / 删除', async () => {
    const user = await mount({ open: 'a' });
    fireEvent.contextMenu(row('期末复习'), { clientX: 40, clientY: 50 });
    expect(items()).toEqual(['打开', '重命名', '删除']);
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: '打开' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    await waitFor(() => expect(openId()).toBe('d'));
  });

  it('right-click on a folder: 新建文档 puts it inside, and opens the folder if it was closed', async () => {
    const user = await mount({ open: 'a' });
    await user.click(arrow('空文件夹')); // close it
    expect(row('空文件夹')).toHaveAttribute('aria-expanded', 'false');
    fireEvent.contextMenu(row('空文件夹'), { clientX: 40, clientY: 50 });
    expect(items()).toEqual(['打开', '新建文档', '新建文件夹', '重命名', '删除']);
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: '新建文档' }));
    await screen.findByRole('textbox', { name: '名称' });
    expect(server.shape()).toBe(`a,F1[b,F2[c]],F3[${openId()}],d`);
    expect(row('空文件夹')).toHaveAttribute('aria-expanded', 'true');
  });

  it('right-click on a folder: 新建文件夹 puts it inside', async () => {
    const user = await mount({ open: 'a' });
    fireEvent.contextMenu(row('机器学习'), { clientX: 40, clientY: 50 });
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: '新建文件夹' }));
    expect(nameInput().value).toBe('未命名文件夹');
    await user.keyboard('{Enter}');
    await lib().settled();
    expect(findNode(server.library(), 'F1')!.node).toMatchObject({ children: [{ id: 'b' }, { id: 'F2' }, { kind: 'folder', name: '未命名文件夹' }] });
  });

  it('重命名 and 删除 from the menu do what the keys do', async () => {
    const user = await mount({ open: 'a' });
    fireEvent.contextMenu(row('期末复习'), { clientX: 40, clientY: 50 });
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: '重命名' }));
    expect(nameInput().value).toBe('期末复习');
    await user.keyboard('{Escape}');
    fireEvent.contextMenu(row('期末复习'), { clientX: 40, clientY: 50 });
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: '删除' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('期末复习');
  });

  it('right-click on the empty part of the list: new things for the top level', async () => {
    const user = await mount({ open: 'b' });
    fireEvent.contextMenu(screen.getByRole('tree', { name: '文档列表' }), { clientX: 40, clientY: 500 });
    expect(items()).toEqual(['新建文档', '新建文件夹']);
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: '新建文档' }));
    await screen.findByRole('textbox', { name: '名称' });
    expect(server.shape()).toBe(`a,F1[b,F2[c]],F3[],d,${openId()}`);
  });

  it('the ⋯ button of a row opens the same menu, without opening the document', async () => {
    const user = await mount({ open: 'a' });
    await user.click(within(row('期末复习')).getByRole('button', { name: '更多操作' }));
    expect(items()).toEqual(['打开', '重命名', '删除']);
    expect(openId()).toBe('a');
  });

  it('Esc closes it and gives the focus back to the row; Shift+F10 opens it from the keyboard', async () => {
    const user = await mount({ open: 'a' });
    focusRow('期末复习');
    await user.keyboard('{Shift>}{F10}{/Shift}');
    expect(screen.getByRole('menu')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(row('期末复习')).toHaveFocus();
    expect(openId()).toBe('a');
  });

  it('leaves the right-click menu of the name field to the system (copy, paste)', async () => {
    const user = await mount({ open: 'a' });
    focusRow('期末复习');
    await user.keyboard('{F2}');
    const notPrevented = fireEvent.contextMenu(nameInput(), { clientX: 40, clientY: 50 });
    expect(notPrevented).toBe(true);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});

describe('the keyboard', () => {
  it('arrows walk the rows; right opens a folder then steps in; left closes it or goes to its folder', async () => {
    const user = await mount({ open: 'a' });
    await user.click(arrow('机器学习')); // close it; it now has the focus
    expect(row('机器学习')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(row('导论')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(row('机器学习')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(row('机器学习')).toHaveAttribute('aria-expanded', 'true');
    expect(row('机器学习')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(row('线性回归')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(row('机器学习')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(row('机器学习')).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('{End}');
    expect(row('期末复习')).toHaveFocus();
    await user.keyboard('{ArrowDown}'); // already the last row
    expect(row('期末复习')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(row('导论')).toHaveFocus();
    expect(openId()).toBe('a'); // walking does not open anything
  });

  it('Enter opens the focused document, or the focused folder as a course; on the open course it closes and opens that', async () => {
    const user = await mount({ open: 'a' });
    focusRow('期末复习');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(openId()).toBe('d'));
    focusRow('机器学习');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(openId()).toBe('crs_F1'));
    expect(row('机器学习')).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Enter}');
    expect(row('机器学习')).toHaveAttribute('aria-expanded', 'false');
  });

  it('only one row is in the tab order', async () => {
    await mount({ open: 'b' });
    const tabbable = screen.getAllByRole('treeitem').filter((r) => r.tabIndex === 0);
    expect(tabbable.map((r) => r.getAttribute('aria-label'))).toEqual(['线性回归']);
  });
});

describe('dragging rows', () => {
  const START = 'a,F1[b,F2[c]],F3[],d';
  const tree = () => screen.getByRole('tree', { name: '文档列表' });

  /** What the browser hands every event of one drag: the row puts its mark in at the start, later events see it. */
  function dataTransfer(types: string[] = []) {
    const data = new Map<string, string>(types.map((t) => [t, '']));
    return {
      effectAllowed: 'uninitialized',
      dropEffect: 'none',
      get types() {
        return [...data.keys()];
      },
      setData: (type: string, value: string) => void data.set(type, value),
      getData: (type: string) => data.get(type) ?? '',
      setDragImage: () => undefined,
    };
  }

  /** jsdom has no DragEvent, so the event is put together by hand: a position and the data transfer. */
  function drag(type: 'dragStart' | 'dragEnter' | 'dragOver' | 'drop' | 'dragEnd' | 'dragLeave', on: Element, transfer: object, clientY = 0) {
    const event = createEvent[type](on, { dataTransfer: transfer });
    Object.defineProperty(event, 'clientY', { value: clientY });
    fireEvent(on, event);
    return event;
  }

  /** jsdom lays nothing out: give the row the place it would have on screen, from y = 100 to y = 130. */
  function placed(name: string) {
    const el = row(name);
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ top: 100, bottom: 130, height: 30, left: 8, right: 252, width: 244, x: 8, y: 100, toJSON: () => ({}) } as DOMRect);
    return el;
  }

  /** Drag the row `from` onto `to` (`part`: 0 is its top edge, 1 its bottom edge) or onto the empty part of the list. */
  async function dragRow(from: string, to: string | 'empty', part = 0.5) {
    const transfer = dataTransfer();
    const source = row(from);
    drag('dragStart', source, transfer);
    const target = to === 'empty' ? tree() : placed(to);
    const y = to === 'empty' ? 600 : 100 + 30 * part;
    const over = drag('dragOver', target, transfer, y);
    if (over.defaultPrevented) drag('drop', target, transfer, y); // the browser only drops where dragover said yes
    drag('dragEnd', source, transfer);
    await lib().settled();
    return over;
  }

  it('onto the upper half of a document: lands before it', async () => {
    await mount({ open: 'a' });
    const over = await dragRow('期末复习', '导论', 0.25);
    expect(over.defaultPrevented).toBe(true);
    expect(server.shape()).toBe('d,a,F1[b,F2[c]],F3[]');
    expect(rowNames()[0]).toBe('1:期末复习');
  });

  it('onto the lower half of a document: lands after it, in the folder that document is in', async () => {
    await mount({ open: 'a' });
    await dragRow('期末复习', '线性回归', 0.75);
    expect(server.shape()).toBe('a,F1[b,d,F2[c]],F3[]');
    expect(rowNames()).toContain('2:期末复习');
  });

  it('onto the middle of a folder: goes inside, at the end', async () => {
    await mount({ open: 'a' });
    await dragRow('导论', '机器学习', 0.5);
    expect(server.shape()).toBe('F1[b,F2[c],a],F3[],d');
  });

  it('onto the top third of a folder: lands before the folder', async () => {
    await mount({ open: 'a' });
    await dragRow('期末复习', '机器学习', 0.1);
    expect(server.shape()).toBe('a,d,F1[b,F2[c]],F3[]');
  });

  it('onto the bottom third of an open folder with things in it: becomes its first entry', async () => {
    await mount({ open: 'a' });
    await dragRow('期末复习', '机器学习', 0.9);
    expect(server.shape()).toBe('a,F1[d,b,F2[c]],F3[]');
  });

  it('onto the bottom third of an empty folder: lands after the folder', async () => {
    await mount({ open: 'a' });
    await dragRow('导论', '空文件夹', 0.9);
    expect(server.shape()).toBe('F1[b,F2[c]],F3[],a,d');
  });

  it('onto the bottom third of a closed folder: lands after the folder', async () => {
    const user = await mount({ open: 'a' });
    await user.click(arrow('机器学习'));
    await dragRow('导论', '机器学习', 0.9);
    expect(server.shape()).toBe('F1[b,F2[c]],a,F3[],d');
  });

  it('onto the empty part below the list: goes to the end of the top level', async () => {
    await mount({ open: 'a' });
    await dragRow('线性回归', 'empty');
    expect(server.shape()).toBe('a,F1[F2[c]],F3[],d,b');
    expect(rowNames().at(-1)).toBe('1:线性回归');
  });

  it('a folder moves with everything in it', async () => {
    await mount({ open: 'a' });
    await dragRow('机器学习', '期末复习', 0.75);
    expect(server.shape()).toBe('a,F3[],d,F1[b,F2[c]]');
  });

  it('a folder cannot go into itself or into anything inside it', async () => {
    await mount({ open: 'a' });
    for (const [onto, part] of [['作业', 0.5], ['作业', 0.1], ['线性回归', 0.25], ['作业一', 0.75], ['机器学习', 0.5]] as const) {
      const over = await dragRow('机器学习', onto, part);
      expect(over.defaultPrevented, `${onto} ${part}`).toBe(false);
      expect(row(onto)).not.toHaveAttribute('data-drop');
    }
    expect(api.saveLibrary).not.toHaveBeenCalled();
    expect(server.shape()).toBe(START);
  });

  it('dropping a row where it already is changes nothing and sends nothing', async () => {
    await mount({ open: 'a' });
    const same: [string, string, number][] = [
      ['导论', '导论', 0.25], // onto itself
      ['导论', '机器学习', 0.1], // before the row that already follows it
      ['期末复习', '空文件夹', 0.9], // after the row that already precedes it
      ['期末复习', 'empty', 0], // the end, and it is the last one
      ['线性回归', '机器学习', 0.9], // first in its folder, and it is the first
    ];
    for (const [from, to, part] of same) {
      const over = await dragRow(from, to, part);
      expect(over.defaultPrevented, `${from} → ${to}`).toBe(false);
    }
    expect(api.saveLibrary).not.toHaveBeenCalled();
    expect(server.shape()).toBe(START);
  });

  it('marks the place as soon as the row is dragged onto another row, before the first move over it', async () => {
    // A browser tells a row "something is being dragged onto you" (dragenter) before the first "…is moving over
    // you" (dragover), and may hold the second back for a while. The mark must not wait for it, and neither must
    // the browser's answer to "may it be let go here": a row let go right after it was reached would be refused.
    await mount({ open: 'a' });
    const transfer = dataTransfer();
    const source = row('作业一');
    drag('dragStart', source, transfer);

    const document = placed('导论');
    const entered = drag('dragEnter', document, transfer, 105);
    expect(document).toHaveAttribute('data-drop', 'before');
    expect(entered.defaultPrevented).toBe(true);
    expect(transfer.dropEffect).toBe('move');

    drag('drop', document, transfer, 105);
    drag('dragEnd', source, transfer);
    await lib().settled();
    expect(server.shape()).toBe('c,a,F1[b,F2[]],F3[],d');
  });

  it('shows where the row will land while it is dragged, and clears the marks afterwards', async () => {
    await mount({ open: 'a' });
    const transfer = dataTransfer();
    const source = row('作业一'); // two folders deep, so every place tried below is a real move
    drag('dragStart', source, transfer);
    expect(transfer.effectAllowed).toBe('move');
    expect(source).toHaveAttribute('data-dragging', 'true');

    const document = placed('导论');
    drag('dragOver', document, transfer, 105);
    expect(document).toHaveAttribute('data-drop', 'before');
    drag('dragOver', document, transfer, 125);
    expect(document).toHaveAttribute('data-drop', 'after');

    const folder = placed('机器学习');
    drag('dragOver', folder, transfer, 115);
    expect(folder).toHaveAttribute('data-drop', 'inside');
    expect(document).not.toHaveAttribute('data-drop');
    drag('dragOver', folder, transfer, 128);
    expect(folder).toHaveAttribute('data-drop', 'inside-first');

    drag('dragOver', tree(), transfer, 600);
    expect(tree()).toHaveAttribute('data-drop', 'end');
    expect(folder).not.toHaveAttribute('data-drop');

    drag('dragEnd', source, transfer); // let go outside the list: nothing moves
    expect(source).not.toHaveAttribute('data-dragging');
    expect(tree()).not.toHaveAttribute('data-drop');
    await lib().settled();
    expect(api.saveLibrary).not.toHaveBeenCalled();
  });

  it('the mark goes away when the pointer leaves the list', async () => {
    await mount({ open: 'a' });
    const transfer = dataTransfer();
    drag('dragStart', row('期末复习'), transfer);
    const document = placed('导论');
    drag('dragOver', document, transfer, 105);
    expect(document).toHaveAttribute('data-drop', 'before');
    drag('dragLeave', tree(), transfer);
    expect(document).not.toHaveAttribute('data-drop');
  });

  it('beside a row, in the side padding of the list, counts as that row (not as the empty part)', async () => {
    await mount({ open: 'a' });
    const transfer = dataTransfer();
    drag('dragStart', row('期末复习'), transfer);
    const document = placed('导论');
    drag('dragOver', tree(), transfer, 105);
    expect(document).toHaveAttribute('data-drop', 'before');
    expect(tree()).not.toHaveAttribute('data-drop');
  });

  it('takes no notice of things dragged in from elsewhere (a file, a page of a PDF)', async () => {
    await mount({ open: 'a' });
    const document = placed('导论');
    const over = drag('dragOver', document, dataTransfer(['Files']), 105);
    expect(over.defaultPrevented).toBe(false);
    expect(document).not.toHaveAttribute('data-drop');
    const overList = drag('dragOver', tree(), dataTransfer(['Files']), 600);
    expect(overList.defaultPrevented).toBe(false);
    expect(tree()).not.toHaveAttribute('data-drop');
  });

  it('a drag of something else is not taken for the row that was dragged last', async () => {
    await mount({ open: 'a' });
    drag('dragStart', row('期末复习'), dataTransfer()); // a row drag whose end never arrived here
    const document = placed('导论');
    const over = drag('dragOver', document, dataTransfer(['Files']), 105);
    expect(over.defaultPrevented).toBe(false);
    expect(document).not.toHaveAttribute('data-drop');
  });

  it('holding the row over a closed folder for a moment opens the folder', async () => {
    const user = await mount({ open: 'a' });
    await user.click(arrow('机器学习'));
    expect(row('机器学习')).toHaveAttribute('aria-expanded', 'false');
    vi.useFakeTimers();
    try {
      const transfer = dataTransfer();
      drag('dragStart', row('期末复习'), transfer);
      const folder = placed('机器学习');
      drag('dragOver', folder, transfer, 115);
      act(() => void vi.advanceTimersByTime(300));
      drag('dragOver', folder, transfer, 116); // still there: the wait does not start again
      act(() => void vi.advanceTimersByTime(299));
      expect(folder).toHaveAttribute('aria-expanded', 'false');
      act(() => void vi.advanceTimersByTime(1));
      expect(folder).toHaveAttribute('aria-expanded', 'true');
      expect(row('线性回归')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('moving on before that leaves the folder closed', async () => {
    const user = await mount({ open: 'a' });
    await user.click(arrow('机器学习'));
    vi.useFakeTimers();
    try {
      const transfer = dataTransfer();
      const source = row('期末复习');
      drag('dragStart', source, transfer);
      drag('dragOver', placed('机器学习'), transfer, 115);
      act(() => void vi.advanceTimersByTime(400));
      drag('dragOver', placed('导论'), transfer, 105);
      act(() => void vi.advanceTimersByTime(1000));
      expect(row('机器学习')).toHaveAttribute('aria-expanded', 'false');

      drag('dragOver', placed('机器学习'), transfer, 115);
      act(() => void vi.advanceTimersByTime(400));
      drag('dragEnd', source, transfer); // let go
      act(() => void vi.advanceTimersByTime(1000));
      expect(row('机器学习')).toHaveAttribute('aria-expanded', 'false');
    } finally {
      vi.useRealTimers();
    }
  });

  it('moving the open document leaves it open (it is not loaded again)', async () => {
    await mount({ open: 'a' });
    const loads = vi.mocked(api.getWorkspace).mock.calls.length;
    await dragRow('导论', '期末复习', 0.75);
    expect(server.shape()).toBe('F1[b,F2[c]],F3[],d,a');
    expect(openId()).toBe('a');
    expect(row('导论')).toHaveAttribute('aria-current', 'page');
    expect(api.getWorkspace).toHaveBeenCalledTimes(loads);
  });

  it('a row can be dragged, except while its name is being typed', async () => {
    const user = await mount({ open: 'a' });
    expect(row('期末复习')).toHaveAttribute('draggable', 'true');
    focusRow('期末复习');
    await user.keyboard('{F2}');
    expect(row('期末复习')).toHaveAttribute('draggable', 'false');
    expect(row('导论')).toHaveAttribute('draggable', 'true');
  });

  it('Alt+↓ and Alt+↑ move the focused row among its neighbours and keep the keyboard on it', async () => {
    const user = await mount({ open: 'a' });
    focusRow('导论');
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    await lib().settled();
    expect(server.shape()).toBe('F1[b,F2[c]],a,F3[],d'); // past the whole folder, not into it
    expect(row('导论')).toHaveFocus();
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    await lib().settled();
    expect(server.shape()).toBe('F1[b,F2[c]],F3[],a,d');
    expect(row('导论')).toHaveFocus();
    await user.keyboard('{Alt>}{ArrowUp}{ArrowUp}{/Alt}');
    await lib().settled();
    expect(server.shape()).toBe(START);
    expect(row('导论')).toHaveFocus();
  });

  it('Alt+arrows stop at the ends of the folder the row is in', async () => {
    const user = await mount({ open: 'a' });
    focusRow('导论');
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}'); // already first
    focusRow('线性回归'); // first of two in 机器学习
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    await lib().settled();
    expect(server.shape()).toBe('a,F1[F2[c],b],F3[],d');
    const saves = vi.mocked(api.saveLibrary).mock.calls.length;
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}'); // already last in the folder: it does not leave it
    await lib().settled();
    expect(server.shape()).toBe('a,F1[F2[c],b],F3[],d');
    expect(api.saveLibrary).toHaveBeenCalledTimes(saves);
    expect(saves).toBe(1);
  });
});

describe('what is shown under the tree', () => {
  it('only the foot with the trash: the tree fills the rest of the sidebar and all of its empty part takes drops', async () => {
    await mount({ open: 'a' });
    const tree = screen.getByRole('tree', { name: '文档列表' });
    expect(tree.style.flexGrow).toBe('1');
    expect(tree.style.maxHeight).toBe('');
    const foot = tree.nextElementSibling!;
    expect([...foot.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual(['回收站']);
    expect(foot.nextElementSibling).toHaveAttribute('role', 'separator'); // the edge, and nothing else after the tree
  });
});

describe('the frame around the tree', () => {
  // A document is open, so the knowledge framework is beside it at its default 260, and the button of the hidden chat
  // is on the top row: the window is shared with them (see chromeLayout.test.ts).
  it('收起侧栏 hides the sidebar (remembered)', async () => {
    const user = await mount({ open: 'a' });
    await user.click(screen.getByRole('button', { name: '收起侧栏' }));
    expect(prefs().open).toBe(false);
  });

  it('is as wide as the stored width', async () => {
    useSidebarPrefs.setState({ width: 333 });
    await mount({ open: 'a' });
    expect(screen.getByRole('complementary', { name: '文档侧栏' })).toHaveStyle({ width: '333px' });
  });

  it('in a small window it is drawn only as wide as leaves the canvas its room, and the stored width is kept', async () => {
    setWindowSize(1280);
    useSidebarPrefs.setState({ width: 480 });
    await mount({ open: 'a' });
    // 1280 − 700 − the button of the hidden chat (53) leaves 527 for both: the framework gives way first, down to 200
    expect(screen.getByRole('complementary', { name: '文档侧栏' })).toHaveStyle({ width: '327px' });
    expect(prefs().width).toBe(480);
    const edge = screen.getByRole('separator', { name: '调整侧栏宽度' });
    expect(edge).toHaveAttribute('aria-valuemax', '327');
    expect(edge).toHaveAttribute('aria-valuenow', '327');
  });

  it('with the knowledge framework hidden it may take that room too, less the button that brings the framework back', async () => {
    setWindowSize(1280);
    useSidebarPrefs.setState({ width: 480, frameworkOpen: false });
    await mount({ open: 'a' });
    expect(screen.getByRole('complementary', { name: '文档侧栏' })).toHaveStyle({ width: '474px' }); // 1280 − 700 − 53 − 53
    setWindowSize(1100);
    expect(screen.getByRole('complementary', { name: '文档侧栏' })).toHaveStyle({ width: '294px' }); // 1100 − 700 − 53 − 53
  });

  it('follows the window when it is resized', async () => {
    useSidebarPrefs.setState({ width: 480 });
    await mount({ open: 'a' });
    const sidebar = screen.getByRole('complementary', { name: '文档侧栏' });
    expect(sidebar).toHaveStyle({ width: '480px' });
    setWindowSize(1280);
    expect(sidebar).toHaveStyle({ width: '327px' });
    setWindowSize(1440);
    expect(sidebar).toHaveStyle({ width: '480px' });
  });

  it('dragging the edge stops where the canvas would get too narrow', async () => {
    setWindowSize(1280);
    await mount({ open: 'a' });
    const edge = screen.getByRole('separator', { name: '调整侧栏宽度' });
    fireEvent.mouseDown(edge, { clientX: 260, button: 0 });
    fireEvent.mouseMove(window, { clientX: 9999 });
    expect(prefs().width).toBe(327); // 1280 − 700 − 53 − the framework pushed to its narrowest, 200
    fireEvent.mouseUp(window);
  });

  it('a drag starts from the width that is drawn, not from a stored width the window cannot show', async () => {
    setWindowSize(1280);
    useSidebarPrefs.setState({ width: 480 });
    await mount({ open: 'a' });
    const edge = screen.getByRole('separator', { name: '调整侧栏宽度' });
    fireEvent.mouseDown(edge, { clientX: 380, button: 0 });
    fireEvent.mouseMove(window, { clientX: 360 });
    expect(prefs().width).toBe(307); // 20 narrower than the 327 drawn
    fireEvent.mouseUp(window);
  });

  it('from the keyboard, End goes to the widest the window allows and Home to the narrowest', async () => {
    setWindowSize(1280);
    const user = await mount({ open: 'a' });
    const edge = screen.getByRole('separator', { name: '调整侧栏宽度' });
    act(() => edge.focus());
    await user.keyboard('{End}');
    expect(prefs().width).toBe(327);
    await user.keyboard('{ArrowRight}');
    expect(prefs().width).toBe(327);
    await user.keyboard('{Home}');
    expect(prefs().width).toBe(200);
  });

  it('a step from the keyboard starts from the width that is drawn', async () => {
    setWindowSize(1280);
    useSidebarPrefs.setState({ width: 480 });
    const user = await mount({ open: 'a' });
    act(() => screen.getByRole('separator', { name: '调整侧栏宽度' }).focus());
    await user.keyboard('{ArrowLeft}');
    expect(prefs().width).toBe(311);
  });

  it('a key that cannot move the edge leaves the stored width alone: it comes back when the window has room again', async () => {
    setWindowSize(960);
    useSidebarPrefs.setState({ width: 480 });
    const user = await mount({ open: 'a' });
    act(() => screen.getByRole('separator', { name: '调整侧栏宽度' }).focus());
    // drawn 200 beside the framework's 200, the most this window shows: there is nowhere to go
    await user.keyboard('{ArrowRight}');
    expect(prefs().width).toBe(480);
    await user.keyboard('{End}');
    expect(prefs().width).toBe(480);
    setWindowSize(1440);
    expect(screen.getByRole('complementary', { name: '文档侧栏' })).toHaveStyle({ width: '480px' });
  });

  it('nor does pulling the edge where it cannot go; pulling it back and forth still ends where it is let go', async () => {
    setWindowSize(1280);
    useSidebarPrefs.setState({ width: 480 });
    await mount({ open: 'a' });
    const edge = screen.getByRole('separator', { name: '调整侧栏宽度' });
    fireEvent.mouseDown(edge, { clientX: 380, button: 0 });
    fireEvent.mouseMove(window, { clientX: 420 });
    expect(prefs().width).toBe(480);
    fireEvent.mouseMove(window, { clientX: 360 });
    expect(prefs().width).toBe(307);
    fireEvent.mouseMove(window, { clientX: 420 }); // back to the widest this window shows: now it did move
    expect(prefs().width).toBe(327);
    fireEvent.mouseUp(window);
  });

  it('the title row is level with the capsules of the toolbar beside it', async () => {
    await mount({ open: 'a' });
    const titleRow = screen.getByRole('button', { name: '新建文档' }).parentElement!;
    expect(titleRow).toHaveTextContent('文档');
    // the toolbar's capsules are centred 39 px below the top of the window: 25 + half of a 28 px button
    expect(titleRow).toHaveStyle({ padding: '25px 8px 9px 14px' });
  });

  it('dragging its right edge changes the width, between 200 and 480', async () => {
    await mount({ open: 'a' });
    const edge = screen.getByRole('separator', { name: '调整侧栏宽度' });
    fireEvent.mouseDown(edge, { clientX: 260, button: 0 });
    fireEvent.mouseMove(window, { clientX: 320 });
    expect(prefs().width).toBe(320);
    expect(edge).toHaveAttribute('aria-valuenow', '320');
    fireEvent.mouseMove(window, { clientX: 9999 });
    expect(prefs().width).toBe(480);
    fireEvent.mouseMove(window, { clientX: 0 });
    expect(prefs().width).toBe(200);
    fireEvent.mouseUp(window);
    fireEvent.mouseMove(window, { clientX: 300 }); // not dragging any more
    expect(prefs().width).toBe(200);
  });

  it('the edge works from the keyboard', async () => {
    const user = await mount({ open: 'a' });
    const edge = screen.getByRole('separator', { name: '调整侧栏宽度' });
    act(() => edge.focus());
    await user.keyboard('{ArrowRight}');
    expect(prefs().width).toBe(276);
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(prefs().width).toBe(244);
  });

  it('a double click on the edge puts the width back', async () => {
    await mount({ open: 'a' });
    act(() => prefs().setWidth(400));
    const edge = screen.getByRole('separator', { name: '调整侧栏宽度' });
    // What a browser sends for a double click here: press, release, second press, release. While the button is
    // down a full-window layer is up (it keeps the drag ours over embedded frames), so the releases land on that
    // layer and the browser's own dblclick event never reaches the edge. The second press is what tells us.
    fireEvent.mouseDown(edge, { clientX: 400, button: 0, detail: 1 });
    fireEvent.mouseUp(window, { clientX: 400 });
    expect(prefs().width).toBe(400);
    fireEvent.mouseDown(edge, { clientX: 400, button: 0, detail: 2 });
    expect(prefs().width).toBe(260);
    fireEvent.mouseMove(window, { clientX: 470 }); // a shaky second click is not a drag
    fireEvent.mouseUp(window, { clientX: 470 });
    expect(prefs().width).toBe(260);
  });
});

describe('ConfirmDialog', () => {
  const setup = () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const user = userEvent.setup();
    const before = document.createElement('button');
    document.body.append(before);
    before.focus();
    const view = render(<ConfirmDialog title="删除「导论」？" message="无法恢复。" confirmLabel="删除" danger onConfirm={onConfirm} onCancel={onCancel} />);
    return { onConfirm, onCancel, user, before, view };
  };

  it('is an alert dialog named by its title and described by its message', () => {
    setup();
    const dialog = screen.getByRole('alertdialog', { name: '删除「导论」？' });
    expect(dialog).toHaveAccessibleDescription('无法恢复。');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
  });

  it('starts on 取消, keeps Tab inside, and confirms only on the confirm button', async () => {
    const { user, onConfirm, onCancel } = setup();
    expect(screen.getByRole('button', { name: '取消' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: '删除' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: '取消' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: '删除' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('Esc and a click beside it mean no', async () => {
    const { user, onCancel, onConfirm } = setup();
    await user.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(screen.getByRole('alertdialog').parentElement!);
    expect(onCancel).toHaveBeenCalledTimes(2);
    fireEvent.mouseDown(screen.getByRole('alertdialog'));
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('gives the focus back when it goes away', () => {
    const { before, view } = setup();
    view.unmount();
    expect(before).toHaveFocus();
    before.remove();
  });
});

describe('ContextMenu', () => {
  const setup = () => {
    const onClose = vi.fn();
    const open = vi.fn();
    const remove = vi.fn();
    const user = userEvent.setup();
    render(
      <div>
        <button type="button">外面</button>
        <ContextMenu
          x={10}
          y={20}
          onClose={onClose}
          items={[
            { label: '打开', onSelect: open },
            { label: '删除', danger: true, onSelect: remove },
          ]}
        />
      </div>,
    );
    return { onClose, open, remove, user };
  };

  it('starts on its first item and moves with the arrows, around the ends', async () => {
    const { user } = setup();
    expect(screen.getByRole('menuitem', { name: '打开' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: '删除' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: '打开' })).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('menuitem', { name: '删除' })).toHaveFocus();
  });

  it('Enter picks the item and closes the menu', async () => {
    const { user, remove, onClose } = setup();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(remove).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Esc, Tab and a press outside close it without picking anything', async () => {
    const { user, open, remove, onClose } = setup();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.keyboard('{Tab}');
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.mouseDown(screen.getByRole('button', { name: '外面' }));
    expect(onClose).toHaveBeenCalledTimes(3);
    fireEvent.mouseDown(screen.getByRole('menu'));
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(open).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });
});

describe('what a file in a course is', () => {
  it('can be changed in its menu, after asking; outside a folder there is no such thing', async () => {
    const user = await mount({ open: 'b' });
    fireEvent.contextMenu(row('导论'));
    expect(screen.queryByRole('menuitem', { name: '改成题目' })).toBeNull();
    fireEvent.contextMenu(row('线性回归'));
    await user.click(screen.getByRole('menuitem', { name: '改成题目' }));
    expect(api.importKind).not.toHaveBeenCalled();
    vi.mocked(api.importKind).mockResolvedValue({ batch: { id: 'imp_1', kind: 'file', name: '线性回归', createdAt: '', jobs: [], skipped: [] } });
    const reads = vi.mocked(api.getWorkspace).mock.calls.length;
    await user.click(screen.getByRole('button', { name: '改成题目' }));
    await waitFor(() => expect(api.importKind).toHaveBeenCalledWith({ id: expect.any(String), workspaceId: 'b', as: 'exam' }));
    // the open one is read again: the cards that went would be saved back
    await waitFor(() => expect(vi.mocked(api.getWorkspace).mock.calls.length).toBe(reads + 1));
    // its import says it is a paper, and the menu offers the way back
    act(() => receive({ type: 'made', workspaceId: 'b', jobId: 'j', made: { type: 'kind_known', workspaceId: 'b', exam: { year: '2023', name: '期末' } } }));
    fireEvent.contextMenu(row('线性回归'));
    expect(screen.getByRole('menuitem', { name: '改成课件' })).toBeInTheDocument();
    // or its questions are found anew, and it stays a paper
    await user.click(screen.getByRole('menuitem', { name: '重新读一遍' }));
    await user.click(screen.getByRole('button', { name: '重新读一遍' }));
    await waitFor(() => expect(api.importKind).toHaveBeenLastCalledWith({ id: expect.any(String), workspaceId: 'b', as: 'exam' }));
    expect(api.importKind).toHaveBeenCalledTimes(2);
  });
});
