// While the guide of the first launch is open, whatever is imported gets a document of its own: the guide keeps its
// name and its cards.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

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
    uploadSource: vi.fn(),
    addSourceUrl: vi.fn(),
    importFile: vi.fn(),
  },
}));

import { api } from '../../src/web/api/client';
import { UploadDropzone } from '../../src/web/components/panels/UploadDropzone';
import { openDocument } from '../../src/web/store/documents';
import { importPicked, useImports } from '../../src/web/store/imports';
import { useLibraryStore } from '../../src/web/store/libraryStore';
import { useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { GUIDE_ID } from '../../src/shared/guide';
import { installFakeLibraryServer, layoutDoc as doc, layoutFolder as folder } from '../helpers/fakeLibraryServer';

const open = () => useWorkspaceStore.getState().snapshot!;
const nodes = () => useLibraryStore.getState().nodes;
const pdf = () => new File(['x'], 'Fourier.pdf', { type: 'application/pdf' });
const source = (workspaceId: string) => ({ source: { id: 'src_1', workspaceId, title: 'Fourier', kind: 'pdf', fileName: 'Fourier.pdf' } }) as never;

async function begin(layout = [doc(GUIDE_ID), doc('a')]) {
  installFakeLibraryServer(api, { documents: [{ id: GUIDE_ID, title: '我的介绍' }, { id: 'a', title: '文档 a' }], layout });
  vi.mocked(api.uploadSource).mockImplementation(async (id: string) => source(id));
  vi.mocked(api.addSourceUrl).mockImplementation(async (id: string) => source(id));
  vi.mocked(api.importFile).mockImplementation(async (b) => ({ batch: { id: b.id, kind: 'file', name: b.name, createdAt: '', skipped: [], jobs: [] } }));
  await useLibraryStore.getState().load();
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useLibraryStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useImports.setState({ batches: [], sending: [] });
});

describe('importing while the guide is open', () => {
  it('a file becomes a document of its own, named after it and opened; the guide stays as it was', async () => {
    await begin();
    await openDocument(GUIDE_ID); // renamed by the user: it is still the guide
    expect(await importPicked({ files: [pdf()], folders: [] })).toBeNull();
    const made = open().workspace.id;
    expect(made).not.toBe(GUIDE_ID);
    expect(api.uploadSource).toHaveBeenCalledWith(made, expect.any(File));
    expect(api.importFile).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: made, sourceId: 'src_1' }));
    expect(open().workspace.title).toBe('Fourier');
    expect(nodes().map((n) => (n.kind === 'document' ? n.title : n.name))).toEqual(['我的介绍', '文档 a', 'Fourier']);
  });

  it('beside the guide, when that was put in a folder', async () => {
    await begin([folder('F1', '课', [doc(GUIDE_ID)]), doc('a')]);
    await openDocument(GUIDE_ID);
    await importPicked({ files: [pdf()], folders: [] });
    expect(api.createWorkspace).toHaveBeenCalledWith(expect.any(String), 'F1');
  });

  it('a file that cannot be imported makes no document', async () => {
    await begin();
    await openDocument(GUIDE_ID);
    expect(await importPicked({ files: [new File(['x'], 'a.zip')], folders: [] })).not.toBeNull();
    expect(api.createWorkspace).not.toHaveBeenCalled();
    expect(open().workspace.id).toBe(GUIDE_ID);
  });

  it.each([['a page', 'https://example.com/post'], ['a video', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ']])('%s goes into a new document too', async (_, url) => {
    await begin();
    await openDocument(GUIDE_ID);
    render(<UploadDropzone />);
    fireEvent.click(screen.getByRole('button', { name: '导入' }));
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: url } });
    fireEvent.submit(field);
    await waitFor(() => expect(open().workspace.id).not.toBe(GUIDE_ID));
    if (url.includes('youtube')) await waitFor(() => expect(open().boxes.map((b) => b.type)).toEqual(['link']));
    else await waitFor(() => expect(api.addSourceUrl).toHaveBeenCalledWith(open().workspace.id, { url }));
  });

  it('any other open document still takes the file itself', async () => {
    await begin();
    await openDocument('a');
    await importPicked({ files: [pdf()], folders: [] });
    expect(api.uploadSource).toHaveBeenCalledWith('a', expect.any(File));
    expect(api.createWorkspace).not.toHaveBeenCalled();
  });
});
