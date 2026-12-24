// What the storage adapters keep for the document sidebar: the arrangement of folders and documents, and renaming.
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '../../src/shared/adapters';
import { createWorkspace } from '../../src/shared/factories';
import type { LibraryLayoutNode } from '../../src/shared/types';
import { SqliteStorageAdapter } from '../../src/server/storage/sqliteStorage';
import { InMemoryStorageAdapter, makeSampleSnapshot } from '../helpers';

let dir: string;
let open: SqliteStorageAdapter[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maxlec-library-'));
  open = [];
});

afterEach(() => {
  for (const s of open) s.close();
  rmSync(dir, { recursive: true, force: true });
});

const dbFile = () => join(dir, 'maxlec.db');
function sqlite(): SqliteStorageAdapter {
  const s = new SqliteStorageAdapter({ filename: dbFile(), sourcesDir: join(dir, 'sources') });
  open.push(s);
  return s;
}

const LAYOUT: LibraryLayoutNode[] = [
  { kind: 'folder', id: 'fld_1', name: '机器学习', children: [{ kind: 'document', id: 'ws_a' }, { kind: 'folder', id: 'fld_2', name: '作业', children: [] }] },
  { kind: 'document', id: 'ws_b' },
];

describe.each<[string, () => StorageAdapter]>([
  ['SqliteStorageAdapter', sqlite],
  ['InMemoryStorageAdapter', () => new InMemoryStorageAdapter()],
])('%s: sidebar arrangement and rename', (_name, make) => {
  it('has no arrangement until one is saved', async () => {
    expect(await make().getLibraryLayout()).toBeNull();
  });

  it('gives back the arrangement it was given', async () => {
    const storage = make();
    await storage.saveLibraryLayout(LAYOUT);
    expect(await storage.getLibraryLayout()).toEqual(LAYOUT);
    await storage.saveLibraryLayout([]);
    expect(await storage.getLibraryLayout()).toEqual([]);
  });

  it('renames a workspace and leaves everything else as it was', async () => {
    const storage = make();
    const ws = await storage.createWorkspace({ title: '旧名字' });
    const sample = makeSampleSnapshot();
    const seeded = JSON.parse(JSON.stringify(sample).replaceAll(sample.workspace.id, ws.id)) as typeof sample;
    for (const src of seeded.sources) await storage.saveSourceDocument(src);
    const before = await storage.saveWorkspaceSnapshot({ ...seeded, workspace: { ...seeded.workspace, title: '旧名字' } });
    await new Promise((r) => setTimeout(r, 3));

    const renamed = await storage.renameWorkspace(ws.id, '新名字');
    expect(renamed).toMatchObject({ id: ws.id, title: '新名字', createdAt: before.workspace.createdAt });
    expect(renamed!.updatedAt > before.workspace.updatedAt).toBe(true);

    const after = (await storage.getWorkspaceSnapshot(ws.id))!;
    expect(after.workspace).toEqual({ ...before.workspace, title: '新名字', updatedAt: renamed!.updatedAt });
    expect(after.boxes).toEqual(before.boxes);
    expect(after.treeNodes).toEqual(before.treeNodes);
    expect(after.edges).toEqual(before.edges);
    expect(after.sources).toEqual(before.sources);
    expect((await storage.listWorkspaces()).map((w) => w.title)).toEqual(['新名字']);
  });

  it('answers null when asked to rename a workspace that does not exist', async () => {
    expect(await make().renameWorkspace('ws_nope', 'x')).toBeNull();
  });
});

describe('SqliteStorageAdapter: files on disk', () => {
  it('keeps the arrangement across a restart', async () => {
    const first = sqlite();
    await first.saveLibraryLayout(LAYOUT);
    first.close();
    open = [];
    expect(await sqlite().getLibraryLayout()).toEqual(LAYOUT);
  });

  it('treats an arrangement it cannot read as none', async () => {
    const storage = sqlite();
    await storage.saveLibraryLayout(LAYOUT);
    const raw = new Database(dbFile());
    raw.prepare("UPDATE app_state SET value = ? WHERE key = 'library'").run('{not json');
    raw.close();
    expect(await storage.getLibraryLayout()).toBeNull();
  });

  it('treats a stored value of the wrong shape as none', async () => {
    const storage = sqlite();
    await storage.saveLibraryLayout(LAYOUT);
    const raw = new Database(dbFile());
    raw.prepare("UPDATE app_state SET value = ? WHERE key = 'library'").run('{"kind":"folder"}');
    raw.close();
    expect(await storage.getLibraryLayout()).toBeNull();
  });

  it('opens a database made before the sidebar existed', async () => {
    // the five tables of the first version, with one canvas in them
    const old = new Database(dbFile());
    old.exec(`
      CREATE TABLE workspaces (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE tree_nodes (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, ord INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE boxes (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, type TEXT NOT NULL, ord INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE edges (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, ord INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE sources (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, created_at TEXT NOT NULL, data TEXT NOT NULL, parsed TEXT);
    `);
    const ws = createWorkspace('我的第一块画布', 'ws_old');
    old.prepare('INSERT INTO workspaces (id, data, created_at, updated_at) VALUES (?, ?, ?, ?)').run(ws.id, JSON.stringify(ws), ws.createdAt, ws.updatedAt);
    old.close();

    const storage = sqlite();
    expect(await storage.getLibraryLayout()).toBeNull();
    expect((await storage.listWorkspaces()).map((w) => w.title)).toEqual(['我的第一块画布']);
    await storage.saveLibraryLayout([{ kind: 'document', id: 'ws_old' }]);
    expect(await storage.getLibraryLayout()).toEqual([{ kind: 'document', id: 'ws_old' }]);
  });
});
