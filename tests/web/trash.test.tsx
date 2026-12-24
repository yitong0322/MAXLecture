// The trash at the foot of the document sidebar: what was deleted waits there 30 days, comes back with one click to
// where it was, and goes for good when the trash is emptied, after a question. Only the HTTP client is replaced.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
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
    getTrash: vi.fn(),
    restoreFromTrash: vi.fn(),
    emptyTrash: vi.fn(),
  },
}));

import { api } from '../../src/web/api/client';
import { LibrarySidebar } from '../../src/web/components/panels/LibrarySidebar';
import { openDocument } from '../../src/web/store/documents';
import { useLibraryStore } from '../../src/web/store/libraryStore';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { setLanguage } from '../../src/shared/i18n';
import type { LibraryLayoutNode } from '../../src/shared/types';
import { installFakeLibraryServer, layoutDoc as doc, layoutFolder as folder, type FakeLibraryServer } from '../helpers/fakeLibraryServer';

const lib = () => useLibraryStore.getState();
const row = (name: string) => screen.getByRole('treeitem', { name });
const queryRow = (name: string) => screen.queryByRole('treeitem', { name });
const rowNames = () => screen.getAllByRole('treeitem').map((r) => `${r.getAttribute('aria-level')}:${r.getAttribute('aria-label')}`);
const trashButton = () => screen.getByRole('button', { name: '回收站' });
const panel = () => screen.getByRole('dialog', { name: '回收站' });

let server: FakeLibraryServer;
/** 导论, 机器学习[线性回归, 作业[作业一]], 期末复习 */
const LAYOUT: LibraryLayoutNode[] = [doc('a'), folder('F1', '机器学习', [doc('b'), folder('F2', '作业', [doc('c')])]), doc('d')];

async function mount() {
  server = installFakeLibraryServer(api, {
    documents: [
      { id: 'a', title: '导论' },
      { id: 'b', title: '线性回归' },
      { id: 'c', title: '作业一' },
      { id: 'd', title: '期末复习' },
    ],
    layout: LAYOUT,
  });
  await lib().load();
  await openDocument('a');
  const user = userEvent.setup();
  render(<LibrarySidebar />);
  return user;
}

/** Deletes a row with the keyboard and confirms. */
async function deleteRow(user: ReturnType<typeof userEvent.setup>, name: string) {
  act(() => row(name).focus());
  await user.keyboard('{Delete}');
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '删除' }));
  await waitFor(() => expect(queryRow(name)).not.toBeInTheDocument());
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useSidebarPrefs.setState(SIDEBAR_DEFAULTS);
  lib().reset();
  configureWorkspaceStore({ save: (snapshot) => api.saveSnapshot(snapshot), saveDebounceMs: 10_000 });
  useWorkspaceStore.getState().reset();
});
afterEach(() => act(() => setLanguage('zh')));

describe('deleting', () => {
  it('says the document goes to the trash and can come back', async () => {
    const user = await mount();
    act(() => row('期末复习').focus());
    await user.keyboard('{Delete}');
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('回收站');
    expect(dialog).toHaveTextContent('30 天');
    expect(dialog).not.toHaveTextContent('无法恢复');
  });
});

describe('the trash', () => {
  it('is read only when it is opened', async () => {
    const user = await mount();
    expect(api.getTrash).not.toHaveBeenCalled();
    await user.click(trashButton());
    expect(api.getTrash).toHaveBeenCalledTimes(1);
  });

  it('says so when it is empty, and empties nothing', async () => {
    const user = await mount();
    await user.click(trashButton());
    expect(await within(panel()).findByText(/回收站是空的/)).toBeInTheDocument();
    expect(within(panel()).queryByRole('button', { name: '清空回收站' })).not.toBeInTheDocument();
  });

  it('lists what was deleted, newest first, with where it was and how long it stays', async () => {
    const user = await mount();
    await deleteRow(user, '线性回归');
    await deleteRow(user, '期末复习');
    await user.click(trashButton());
    const items = await within(panel()).findAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([expect.stringContaining('期末复习'), expect.stringContaining('线性回归')]);
    expect(items[1]).toHaveTextContent('机器学习');
    expect(items[0]).toHaveTextContent(/还剩 \d+ 天/);
  });

  it('puts a document back in its folder with one click, and opens the folder to show it', async () => {
    const user = await mount();
    await deleteRow(user, '作业一');
    act(() => useSidebarPrefs.getState().setFolderCollapsed('F2', true));
    await user.click(trashButton());
    await user.click(await within(panel()).findByRole('button', { name: '恢复「作业一」' }));
    await waitFor(() => expect(row('作业一')).toBeInTheDocument());
    expect(rowNames()).toEqual(['1:导论', '1:机器学习', '2:线性回归', '2:作业', '3:作业一', '1:期末复习']);
    expect(server.shape()).toBe('a,F1[b,F2[c]],d');
    expect(await within(panel()).findByText(/回收站是空的/)).toBeInTheDocument();
  });

  it('puts a folder back with everything in it', async () => {
    const user = await mount();
    await deleteRow(user, '机器学习');
    expect(rowNames()).toEqual(['1:导论', '1:期末复习']);
    await user.click(trashButton());
    const item = (await within(panel()).findAllByRole('listitem'))[0];
    expect(item).toHaveTextContent('2 份文档');
    await user.click(within(item).getByRole('button', { name: '恢复「机器学习」' }));
    await waitFor(() => expect(rowNames()).toEqual(['1:导论', '1:机器学习', '2:线性回归', '2:作业', '3:作业一', '1:期末复习']));
  });

  it('empties only after a question that says it cannot be undone', async () => {
    const user = await mount();
    await deleteRow(user, '线性回归');
    await deleteRow(user, '期末复习');
    await user.click(trashButton());
    await within(panel()).findAllByRole('listitem');
    await user.click(within(panel()).getByRole('button', { name: '清空回收站' }));
    const question = screen.getByRole('alertdialog');
    expect(question).toHaveTextContent('2 份文档');
    expect(question).toHaveTextContent('无法恢复');
    await user.click(within(question).getByRole('button', { name: '取消' }));
    expect(api.emptyTrash).not.toHaveBeenCalled();
    expect(within(panel()).getAllByRole('listitem')).toHaveLength(2);

    await user.click(within(panel()).getByRole('button', { name: '清空回收站' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '清空' }));
    expect(await within(panel()).findByText(/回收站是空的/)).toBeInTheDocument();
    expect(server.trash).toEqual([]);
  });

  it('takes the keyboard when it opens, closes with Escape and gives the keyboard back to its button', async () => {
    const user = await mount();
    await user.click(trashButton());
    await within(panel()).findByText(/回收站是空的/);
    expect(panel()).toHaveFocus(); // a real browser cannot focus what is hidden: checked there too (the design doc)
    expect(panel().style.visibility).not.toBe('hidden');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: '回收站' })).not.toBeInTheDocument();
    expect(trashButton()).toHaveFocus();
  });

  it('says so when it cannot be read', async () => {
    const user = await mount();
    vi.mocked(api.getTrash).mockRejectedValueOnce(new Error('offline'));
    await user.click(trashButton());
    expect(await within(panel()).findByText(/读不到回收站/)).toBeInTheDocument();
  });
});

describe('in English', () => {
  it('is the Trash, and says where each item was, how many documents it holds and how long it stays', async () => {
    setLanguage('en');
    const user = await mount();
    await deleteRowIn(user, '作业');
    await user.click(screen.getByRole('button', { name: 'Trash' }));
    const item = (await within(screen.getByRole('dialog', { name: 'Trash' })).findAllByRole('listitem'))[0];
    expect(item).toHaveTextContent('机器学习 · 1 document · 30 days left');
    expect(within(item).getByRole('button', { name: 'Put back “作业”' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Empty Trash' })).toBeInTheDocument();
  });
});

/** Deletes a row with the keyboard and confirms, in English. */
async function deleteRowIn(user: ReturnType<typeof userEvent.setup>, name: string) {
  act(() => row(name).focus());
  await user.keyboard('{Delete}');
  const question = screen.getByRole('alertdialog');
  expect(question).toHaveTextContent('Trash at the bottom of the sidebar');
  await user.click(within(question).getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(queryRow(name)).not.toBeInTheDocument());
}
