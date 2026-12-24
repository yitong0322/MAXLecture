// What the storage adapters keep for the trash: items that hide their documents from the list without touching them.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '../../src/shared/adapters';
import { createBox } from '../../src/shared/factories';
import type { StoredTrashItem } from '../../src/shared/safety';
import { SqliteStorageAdapter } from '../../src/server/storage/sqliteStorage';
import { InMemoryStorageAdapter } from '../helpers';

let dir: string;
let open: SqliteStorageAdapter[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maxlec-trash-store-'));
  open = [];
});

afterEach(() => {
  for (const s of open) s.close();
  rmSync(dir, { recursive: true, force: true });
});

function sqlite(): SqliteStorageAdapter {
  const s = new SqliteStorageAdapter({ filename: join(dir, 'maxlec.db'), sourcesDir: join(dir, 'sources') });
  open.push(s);
  return s;
}

const item = (id: string, workspaceIds: string[], deletedAt = '2026-12-01T10:00:00.000Z'): StoredTrashItem => ({
  id,
  kind: workspaceIds.length === 1 ? 'document' : 'folder',
  name: id,
  deletedAt,
  place: { parentId: null, index: 0, path: [] },
  node: workspaceIds.length === 1 ? { kind: 'document', id: workspaceIds[0] } : { kind: 'folder', id: `fld_${id}`, name: id, children: workspaceIds.map((w) => ({ kind: 'document' as const, id: w })) },
  workspaceIds,
});

describe.each<[string, () => StorageAdapter]>([
  ['SqliteStorageAdapter', sqlite],
  ['InMemoryStorageAdapter', () => new InMemoryStorageAdapter()],
])('%s: the trash', (_name, make) => {
  it('is empty at first', async () => {
    expect(await make().listTrash()).toEqual([]);
  });

  it('leaves what is in it out of the list of documents, and keeps every part of them', async () => {
    const storage = make();
    const a = await storage.createWorkspace({ title: '甲' });
    const b = await storage.createWorkspace({ title: '乙' });
    const snapshot = (await storage.getWorkspaceSnapshot(a.id))!;
    const card = createBox({ type: 'fold', id: 'box_1', workspaceId: a.id, payload: { title: '卡片' } });
    await storage.saveWorkspaceSnapshot({ ...snapshot, boxes: [card] });

    await storage.addToTrash(item('trash_1', [a.id]));
    expect((await storage.listWorkspaces()).map((w) => w.id)).toEqual([b.id]);
    expect((await storage.listTrash()).map((t) => t.id)).toEqual(['trash_1']);
    // still all there: an import or a save that arrives late lands in it, and it comes back whole
    expect((await storage.getWorkspaceSnapshot(a.id))?.boxes.map((x) => x.id)).toEqual(['box_1']);
  });

  it('gives back what it was given, newest first', async () => {
    const storage = make();
    const a = await storage.createWorkspace({ title: '甲' });
    const b = await storage.createWorkspace({ title: '乙' });
    const c = await storage.createWorkspace({ title: '丙' });
    const older = item('trash_old', [a.id], '2026-12-01T10:00:00.000Z');
    const newer = item('trash_new', [b.id, c.id], '2026-12-02T10:00:00.000Z');
    await storage.addToTrash(older);
    await storage.addToTrash(newer);
    expect(await storage.listTrash()).toEqual([newer, older]);
  });

  it('takes an item out and its documents back into the list', async () => {
    const storage = make();
    const a = await storage.createWorkspace({ title: '甲' });
    const b = await storage.createWorkspace({ title: '乙' });
    await storage.addToTrash(item('trash_1', [a.id, b.id]));
    expect(await storage.listWorkspaces()).toEqual([]);

    expect(await storage.removeFromTrash('trash_1')).toEqual(item('trash_1', [a.id, b.id]));
    expect((await storage.listWorkspaces()).map((w) => w.id).sort()).toEqual([a.id, b.id].sort());
    expect(await storage.listTrash()).toEqual([]);
    expect(await storage.removeFromTrash('trash_1')).toBeNull();
  });

  it('deleting a document for good takes it out of the item that held it', async () => {
    const storage = make();
    const a = await storage.createWorkspace({ title: '甲' });
    await storage.addToTrash(item('trash_1', [a.id]));
    await storage.deleteWorkspace(a.id);
    expect(await storage.getWorkspaceSnapshot(a.id)).toBeNull();
    expect(await storage.listWorkspaces()).toEqual([]);
    // the item itself is the trash's to remove: it says what was deleted until then
    expect((await storage.listTrash()).map((t) => t.id)).toEqual(['trash_1']);
  });
});

describe('SqliteStorageAdapter: the trash on disk', () => {
  it('keeps the imported files of what is in the trash, and the trash itself across a restart', async () => {
    const storage = sqlite();
    const a = await storage.createWorkspace({ title: '甲' });
    mkdirSync(join(dir, 'sources', a.id), { recursive: true });
    writeFileSync(join(dir, 'sources', a.id, 'src_1.pdf'), 'pdf');
    await storage.addToTrash(item('trash_1', [a.id]));
    storage.close();
    open = [];

    const again = sqlite();
    expect((await again.listTrash()).map((t) => t.id)).toEqual(['trash_1']);
    expect(await again.listWorkspaces()).toEqual([]);
    expect(existsSync(join(dir, 'sources', a.id, 'src_1.pdf'))).toBe(true);
  });
});
