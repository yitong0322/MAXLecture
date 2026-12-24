import Database from 'better-sqlite3';
import { mkdtempSync, readdirSync, rmSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteStorageAdapter } from '../../src/server/storage/sqliteStorage';
import { buildServer } from '../../src/server/index';
import { createBox, createEdge } from '../../src/shared/factories';
import { WorkspaceSnapshotSchema } from '../../src/shared/schemas';
import type { CanvasBox, FoldBox, WorkspaceSnapshot } from '../../src/shared/types';
import { makeSampleSnapshot, SAMPLE_IDS } from '../helpers';

let dir: string;
let storage: SqliteStorageAdapter;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maxlec-storage-'));
  storage = new SqliteStorageAdapter({ filename: join(dir, 'maxlec.db'), sourcesDir: join(dir, 'sources') });
});

afterEach(() => {
  storage.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Put the sample canvas into a freshly created workspace. */
async function seed(): Promise<WorkspaceSnapshot> {
  const ws = await storage.createWorkspace({ title: '第 3 章 约束优化' });
  const sample = makeSampleSnapshot();
  const json = JSON.stringify(sample).replaceAll(sample.workspace.id, ws.id);
  const snap = JSON.parse(json) as WorkspaceSnapshot;
  snap.workspace = { ...snap.workspace, createdAt: ws.createdAt, updatedAt: ws.updatedAt };
  for (const src of snap.sources) await storage.saveSourceDocument(src);
  return storage.saveWorkspaceSnapshot(snap);
}

describe('SqliteStorageAdapter', () => {
  it('round-trips all box types, the framework, edges and KaTeX/Chinese text', async () => {
    const saved = await seed();
    const read = (await storage.getWorkspaceSnapshot(saved.workspace.id))!;
    expect(read.boxes.map((b) => b.type).sort()).toEqual(['fold', 'fold', 'highlight', 'interactive', 'link', 'note', 'note', 'qa', 'source']);
    expect(read).toEqual(saved);
    const fold = read.boxes.find((b) => b.id === SAMPLE_IDS.foldA) as FoldBox;
    expect(fold.payload.levels.key[1]).toContain('$\\nabla L(\\theta)=0$');
    expect(read.boxes.map((b) => b.id)).toEqual(saved.boxes.map((b) => b.id)); // order kept
  });

  it('saveWorkspaceSnapshot replaces rows atomically and refreshes updatedAt', async () => {
    const saved = await seed();
    const next = structuredClone(saved);
    next.boxes = next.boxes.filter((b) => b.type !== 'link');
    next.edges = [];
    await new Promise((r) => setTimeout(r, 5));
    const out = await storage.saveWorkspaceSnapshot(next);
    expect(out.workspace.updatedAt > saved.workspace.updatedAt).toBe(true);
    const read = (await storage.getWorkspaceSnapshot(saved.workspace.id))!;
    expect(read.boxes).toHaveLength(8);
    expect(read.edges).toHaveLength(0);

    const broken = structuredClone(next);
    broken.boxes.push(structuredClone(broken.boxes[0])); // duplicate id → constraint error
    await expect(storage.saveWorkspaceSnapshot(broken)).rejects.toThrow();
    expect((await storage.getWorkspaceSnapshot(saved.workspace.id))!.boxes).toHaveLength(8); // unchanged
  });

  it('updateBox changes a box as it is stored now, and makes none that is gone', async () => {
    const saved = await seed();
    const ws = saved.workspace.id;
    const fails = (b: CanvasBox): CanvasBox => (b.type === 'fold' ? { ...b, payload: { ...b.payload, status: 'error' } } : b);
    const renamed = { ...saved, boxes: saved.boxes.map((b) => (b.id === SAMPLE_IDS.foldB && b.type === 'fold' ? { ...b, payload: { ...b.payload, title: '新名字' } } : b)) };
    await storage.saveWorkspaceSnapshot(renamed);
    const card = await storage.updateBox(ws, SAMPLE_IDS.foldB, fails);
    expect(card).toMatchObject({ id: SAMPLE_IDS.foldB, payload: { title: '新名字', status: 'error' } });
    const read = (await storage.getWorkspaceSnapshot(ws))!;
    expect(read.boxes).toEqual(renamed.boxes.map((b) => (b.id === SAMPLE_IDS.foldB ? card : b)));

    expect(await storage.updateBox(ws, 'gone', fails)).toBeNull();
    expect(await storage.updateBox('ws_gone', SAMPLE_IDS.foldB, fails)).toBeNull();
    expect((await storage.getWorkspaceSnapshot(ws))!.boxes).toEqual(read.boxes);
  });

  it('addLinks puts links between the cards as they are stored now', async () => {
    const { workspace: { id: ws }, ...seeded } = await seed();
    const later = createBox({ type: 'fold', workspaceId: ws, id: 'later', payload: { title: '后来的' } });
    const saved = await storage.saveWorkspaceSnapshot({ ...(await storage.getWorkspaceSnapshot(ws))!, boxes: [...seeded.boxes, later] });
    const link = (id: string, to: string) => createEdge({ id, workspaceId: ws, sourceBoxId: SAMPLE_IDS.foldA, targetBoxId: to, relationType: 'example' });
    const [known, unknown] = [link('new', later.id), link('none', 'gone')];
    expect(await storage.addLinks(ws, [known, unknown])).toEqual([known]);
    expect(await storage.addLinks(ws, [{ ...known, id: 'again' }])).toEqual([]);
    expect(await storage.addLinks('ws_gone', [known])).toEqual([]);
    const read = (await storage.getWorkspaceSnapshot(ws))!;
    expect(read.edges).toEqual([...saved.edges, known]);
    expect(read.boxes).toEqual(saved.boxes);
    expect(read.workspace.updatedAt > saved.workspace.updatedAt).toBe(true);
  });

  it('parsed documents are cached', async () => {
    await seed();
    const parsed = { title: 't', kind: 'pdf' as const, pageCount: 1, paragraphs: [{ index: 0, text: 'x', pageNumber: 1 }], images: [] };
    await storage.saveParsedDocument(SAMPLE_IDS.source, parsed);
    expect(await storage.getParsedDocument(SAMPLE_IDS.source)).toEqual(parsed);
  });

  it('deleteWorkspace cascades to tree nodes, boxes, edges, sources and source files', async () => {
    const saved = await seed();
    const id = saved.workspace.id;
    const srcDir = join(dir, 'sources', id);
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(join(srcDir, 'a.pdf'), 'x');
    await storage.deleteWorkspace(id);
    expect(await storage.getWorkspaceSnapshot(id)).toBeNull();
    expect(await storage.getSourceDocument(SAMPLE_IDS.source)).toBeNull();
    expect(storage.countRows()).toEqual({ workspaces: 0, tree_nodes: 0, boxes: 0, edges: 0, sources: 0 });
    expect(existsSync(srcDir)).toBe(false);
  });
});

describe('a database from before the three views', () => {
  const file = () => join(dir, 'old.db');
  const copies = () => readdirSync(dir).filter((f) => f.startsWith('old-before-views-'));
  const open = () => new SqliteStorageAdapter({ filename: file() });

  /** One document as the app stored it then: a card and a note beside it on one canvas. */
  function writeOld() {
    open().close();
    const db = new Database(file());
    const at = '2026-12-01T00:00:00.000Z';
    const base = { workspaceId: 'ws1', size: { w: 380, h: 240 }, parentGroupId: null, collapsed: false, hidden: false, zIndex: 1 };
    const put = (table: string, id: string, data: object, columns: object = {}) => {
      const row: Record<string, unknown> = { id, data: JSON.stringify({ id, ...data }), ...columns };
      db.prepare(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row));
    };
    put('workspaces', 'ws1', { title: '旧文档', treeRootId: null, activeViewPreset: 'study', globalFoldLevel: 'brief', viewport: { x: 0, y: 0, zoom: 1 }, createdAt: at, updatedAt: at }, { created_at: at, updated_at: at });
    put('tree_nodes', 'n1', { workspaceId: 'ws1', parentId: null, level: 'chapter', title: '光流', order: 0, linkedBoxIds: ['card'] }, { workspace_id: 'ws1', ord: 0 });
    put('boxes', 'card', { ...base, type: 'fold', treeNodeId: 'n1', position: { x: 0, y: 0 }, payload: { title: '光流', sourceId: null, levels: { topic: '', takeaway: '一句话', key: ['要点'], brief: '' }, activeLevelOverride: null, paragraphs: [], highlights: [], annotations: [], userEdited: false, status: 'ready', interactiveSuggestion: null } }, { workspace_id: 'ws1', type: 'fold', ord: 0 });
    put('boxes', 'note', { ...base, type: 'note', treeNodeId: null, position: { x: 400, y: 0 }, payload: { markdownContent: '我的笔记', colorTheme: 'yellow', tags: [] } }, { workspace_id: 'ws1', type: 'note', ord: 1 });
    db.pragma('user_version = 0');
    db.close();
  }

  it('is turned into the new form when it is opened, and stays as the user changes it from then on', async () => {
    writeOld();
    let store = open();
    const snap = (await store.getWorkspaceSnapshot('ws1'))!;
    expect(WorkspaceSnapshotSchema.parse(snap)).toEqual(snap);
    expect(snap.workspace).toMatchObject({ title: '旧文档', view: 'read', updatedAt: '2026-12-01T00:00:00.000Z' });
    expect(snap.boxes).toMatchObject([{ id: 'card', treeNodeId: 'n1' }, { id: 'note', homeId: 'card' }]);

    await store.saveWorkspaceSnapshot({ ...snap, workspace: { ...snap.workspace, view: 'tree' } });
    store.close();
    store = open();
    expect((await store.getWorkspaceSnapshot('ws1'))!.workspace.view).toBe('tree');
    store.close();
  });

  it('is kept as it was in one copy beside it', () => {
    writeOld();
    open().close();
    open().close();
    expect(copies()).toHaveLength(1);
    const copy = new Database(join(dir, copies()[0]), { readonly: true });
    expect(JSON.parse((copy.prepare("SELECT data FROM boxes WHERE id = 'note'").get() as { data: string }).data).position).toEqual({ x: 400, y: 0 });
    copy.close();
  });

  it('a new one needs no copy', async () => {
    let store = open();
    await store.createWorkspace({ title: '新文档' });
    store.close();
    store = open();
    expect((await store.listWorkspaces())[0].view).toBe('read');
    store.close();
    expect(copies()).toEqual([]);
  });
});

describe('workspace routes', () => {
  it('create, list, save snapshot, read back and delete over HTTP', async () => {
    const app = buildServer({ storage, dataDir: dir });
    const created = await app.inject({ method: 'POST', url: '/api/workspaces', payload: { title: '线性代数' } });
    expect(created.statusCode).toBe(201);
    const { workspace, snapshot } = created.json();
    expect(snapshot.boxes).toEqual([]);

    const list = await app.inject({ method: 'GET', url: '/api/workspaces' });
    expect(list.json().workspaces.map((w: { id: string }) => w.id)).toContain(workspace.id);

    const sample = makeSampleSnapshot();
    const body = JSON.parse(JSON.stringify(sample).replaceAll(sample.workspace.id, workspace.id)) as WorkspaceSnapshot;
    const highlight = createBox({ type: 'highlight', workspaceId: workspace.id, payload: { quote: { text: '考虑', sourceId: SAMPLE_IDS.source, page: 3, rects: [{ x: 0.1, y: 0.2, w: 0.1, h: 0.04 }] }, color: 'green' } });
    body.boxes.push(highlight);
    body.workspace.view = 'nested';
    body.workspace.views.nested.viewport = { x: 99, y: -111, zoom: 0.75 };
    const put = await app.inject({ method: 'PUT', url: `/api/workspaces/${workspace.id}/snapshot`, payload: body });
    expect(put.statusCode).toBe(200);
    expect(put.json().workspace.view).toBe('nested');

    const got = (await app.inject({ method: 'GET', url: `/api/workspaces/${workspace.id}` })).json().snapshot as WorkspaceSnapshot;
    expect(got.workspace).toMatchObject({ view: 'nested', views: { nested: { viewport: { x: 99, y: -111, zoom: 0.75 } } } });
    expect(got.boxes).toEqual(body.boxes);

    const bad = await app.inject({ method: 'PUT', url: `/api/workspaces/${workspace.id}/snapshot`, payload: { workspace: {} } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('BAD_REQUEST');

    expect((await app.inject({ method: 'DELETE', url: `/api/workspaces/${workspace.id}` })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: '/api/workspaces' })).json().workspaces).toEqual([]);
    // it waits in the trash until the trash is emptied
    expect((await app.inject({ method: 'GET', url: `/api/workspaces/${workspace.id}` })).statusCode).toBe(200);
    expect((await app.inject({ method: 'DELETE', url: '/api/library/trash' })).statusCode).toBe(200);
    const missing = await app.inject({ method: 'GET', url: `/api/workspaces/${workspace.id}` });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('NOT_FOUND');
    await app.close();
  });
});
