import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { BackupService } from '../../src/server/backup/backupService';
import { apiPaths } from '../../src/shared/api';
import { buildServer } from '../../src/server/index';
import { createImportQueue, memoryImportStore } from '../../src/server/imports/importQueue';
import { createParser } from '../../src/server/parser';
import { FOLD_SYSTEM_PROMPT, SKELETON_SYSTEM_PROMPT } from '../../src/server/pipeline/ingestPipeline';
import { SqliteStorageAdapter } from '../../src/server/storage/sqliteStorage';
import type { ImportBatch, ImportEvent, ImportFolderPlan, ImportFolderResponse } from '../../src/shared/imports';
import type { GenerateTextRequest, LibraryNode, WorkspaceSnapshot } from '../../src/shared/types';
import type { CourseResponse, SaveCourseResponse } from '../../src/shared/api';
import { courseWorkspaceId } from '../../src/shared/course';
import { FakeModelGateway } from '../helpers';

const text = (req: GenerateTextRequest) => req.messages.map((m) => m.content).join('\n');

/** What the model answers: a framework of two sections, a card for each, no links. */
function answer(req: GenerateTextRequest): string {
  if (req.system?.startsWith(SKELETON_SYSTEM_PROMPT)) return JSON.stringify({ title: 'x', nodes: [{ title: '第一节', paragraphRange: [0, 0] }, { title: '第二节', paragraphRange: [1, 1] }] });
  if (req.system?.startsWith(FOLD_SYSTEM_PROMPT)) return JSON.stringify({ takeaway: `结论：${text(req).split('\n').at(-1)}`, key: [], interactiveSuggestion: null });
  return JSON.stringify({ links: [] });
}

function model() {
  return new FakeModelGateway().respondWith(answer);
}

function setup(options: { gateway?: FakeModelGateway; backups?: BackupService } = {}) {
  const gateway = 'gateway' in options ? options.gateway : model();
  const dir = mkdtempSync(join(tmpdir(), 'maxlec-import-routes-'));
  const dataDir = join(dir, 'data');
  const storage = new SqliteStorageAdapter({ filename: join(dir, 'test.db'), sourcesDir: join(dataDir, 'sources') });
  const parser = createParser(dataDir)!;
  const imports = createImportQueue({ storage, parser, gateway, store: memoryImportStore(), closeWaitMs: 50 });
  const app = buildServer({ storage, parser, gateway, dataDir, imports, backups: options.backups });
  return { app, storage, imports, dataDir };
}

/** A multipart body: the plan first, then the files in its order (`send`: only these of them). */
function folderBody(plan: ImportFolderPlan, files: Record<string, string>, send = plan.paths.map((_, i) => i)) {
  const boundary = '----maxlec-folder';
  const parts: Buffer[] = [Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="plan"\r\n\r\n${JSON.stringify(plan)}\r\n`)];
  plan.paths.forEach((path, i) => {
    if (!send.includes(i)) return;
    const name = path.split('/').pop()!;
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file${i}"; filename="${name}"\r\nContent-Type: text/markdown\r\n\r\n`));
    parts.push(Buffer.from(files[path] ?? `# ${name}\n\n${name} 的第一段话，讲的是一件事。\n\n${name} 的第二段话，讲的是另一件事。\n`));
    parts.push(Buffer.from('\r\n'));
  });
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

const plan = (paths: string[], extra: Partial<ImportFolderPlan> = {}): ImportFolderPlan => ({
  id: 'imp_folder1',
  name: 'CS101',
  asFolder: true,
  parentFolderId: null,
  paths,
  skipped: [],
  ...extra,
});

const shape = (nodes: LibraryNode[]): unknown[] => nodes.map((n) => (n.kind === 'folder' ? { [n.name]: shape(n.children) } : n.title));

describe('importing a course folder (POST /api/imports/folder)', () => {
  it('makes a folder named like it in the sidebar, a document per lecture in their order, and imports them one after another', async () => {
    const { app, storage, imports, dataDir } = setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/imports/folder',
      ...folderBody(plan(['Lecture 10.md', 'Lecture 2.md', 'Tutorials/Tut 1.md'], { skipped: ['marks.xlsx'] }), {}),
    });
    expect(res.statusCode).toBe(201);
    const { batch, library, placed } = res.json() as ImportFolderResponse;
    expect(shape(placed.map((p) => p.node))).toEqual([{ CS101: ['Lecture 2', 'Lecture 10', { Tutorials: ['Tut 1'] }] }]);
    expect(placed[0].parentId).toBeNull();
    expect(shape(library).at(-1)).toEqual({ CS101: ['Lecture 2', 'Lecture 10', { Tutorials: ['Tut 1'] }] });
    expect(batch).toMatchObject({ id: 'imp_folder1', kind: 'folder', name: 'CS101', skipped: ['marks.xlsx'] });
    expect(batch.jobs.map((j) => [j.name, j.state])).toEqual([['Lecture 2.md', expect.any(String)], ['Lecture 10.md', 'waiting'], ['Tutorials/Tut 1.md', 'waiting']]);
    // the sidebar keeps it
    expect(shape((await app.inject({ method: 'GET', url: '/api/library' })).json().library).at(-1)).toEqual({ CS101: ['Lecture 2', 'Lecture 10', { Tutorials: ['Tut 1'] }] });

    await imports.idle();
    const done = imports.batches()[0];
    expect(done.jobs.map((j) => [j.name, j.state, j.filled])).toEqual([['Lecture 2.md', 'done', 2], ['Lecture 10.md', 'done', 2], ['Tutorials/Tut 1.md', 'done', 2]]);
    const first = (await storage.getWorkspaceSnapshot(done.jobs[0].workspaceId))!;
    expect(first.workspace.title).toBe('Lecture 2');
    expect(first.sources.map((s) => [s.fileName, s.kind])).toEqual([['Lecture 2.md', 'markdown']]);
    expect(first.sources[0].storagePath!.startsWith(join(dataDir, 'sources', first.workspace.id))).toBe(true);
    expect(readFileSync(first.sources[0].storagePath!, 'utf8')).toContain('Lecture 2.md 的第一段话');
    expect(first.boxes.map((b) => b.type === 'fold' && b.payload.status)).toEqual(['ready', 'ready']);
    // nothing is left of the files on their way in
    expect(readdirSync(join(dataDir, 'sources', '.incoming'))).toEqual([]);
  });

  it('several loose files: a document each, in the folder that was asked for, with no folder of their own', async () => {
    const { app } = setup();
    const folder = (await app.inject({ method: 'PUT', url: '/api/library', payload: { layout: [{ kind: 'folder', id: 'fld_course', name: '课程', children: [] }] } })).json();
    expect(shape(folder.library)).toEqual([{ 课程: [] }]);
    const res = await app.inject({ method: 'POST', url: '/api/imports/folder', ...folderBody(plan(['b 2.md', 'a 1.md'], { name: '2 个文件', asFolder: false, parentFolderId: 'fld_course' }), {}) });
    expect(res.statusCode).toBe(201);
    const { library, placed, batch } = res.json() as ImportFolderResponse;
    expect(shape(library)).toEqual([{ 课程: ['a 1', 'b 2'] }]);
    expect(placed.map((p) => [p.parentId, p.node.kind])).toEqual([['fld_course', 'document'], ['fld_course', 'document']]);
    expect(batch.name).toBe('2 个文件');
  });

  it('a second folder with the same name gets a name of its own', async () => {
    const { app } = setup();
    await app.inject({ method: 'POST', url: '/api/imports/folder', ...folderBody(plan(['L1.md']), {}) });
    const res = await app.inject({ method: 'POST', url: '/api/imports/folder', ...folderBody(plan(['L1.md'], { id: 'imp_folder2' }), {}) });
    expect(shape((res.json() as ImportFolderResponse).placed.map((p) => p.node))).toEqual([{ 'CS101 2': ['L1'] }]);
    expect((res.json() as ImportFolderResponse).batch.name).toBe('CS101 2');
  });

  it('refuses, and makes nothing, when files are missing, when there is nothing to import, or no model to import with', async () => {
    const { app, storage } = setup();
    expect((await app.inject({ method: 'POST', url: '/api/imports/folder', ...folderBody(plan(['L1.md', 'L2.md']), {}, [0]) })).statusCode).toBe(400);
    const nothing = await app.inject({ method: 'POST', url: '/api/imports/folder', ...folderBody(plan(['notes.xlsx']), { 'notes.xlsx': 'x' }) });
    expect([nothing.statusCode, nothing.json().error.code]).toEqual([415, 'UNSUPPORTED_FORMAT']);
    expect(await storage.listWorkspaces()).toEqual([]);

    const none = setup({ gateway: undefined });
    const res = await none.app.inject({ method: 'POST', url: '/api/imports/folder', ...folderBody(plan(['L1.md']), {}) });
    expect([res.statusCode, res.json().error.code]).toEqual([412, 'NO_MODEL_CONFIGURED']);
    expect(await none.storage.listWorkspaces()).toEqual([]);
  });
});

describe('importing one file or page into a document (POST /api/imports/file)', () => {
  async function uploaded(app: ReturnType<typeof setup>['app']) {
    const ws = (await app.inject({ method: 'POST', url: '/api/workspaces', payload: { title: 'w' } })).json().workspace;
    const boundary = '----maxlec';
    const res = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${ws.id}/sources/upload`,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="讲义.md"\r\nContent-Type: text/markdown\r\n\r\n# 讲义\n\n第一段话，讲的是一件事情。\n\n第二段话，讲的是另一件事情。\r\n--${boundary}--\r\n`),
    });
    return { ws, source: res.json().source };
  }

  it('queues the source that was just added: the card has it at once, and the import goes on by itself', async () => {
    const { app, imports, storage } = setup();
    const { ws, source } = await uploaded(app);
    const res = await app.inject({ method: 'POST', url: '/api/imports/file', payload: { id: 'imp_file1', workspaceId: ws.id, sourceId: source.id, name: '讲义.md' } });
    expect(res.statusCode).toBe(201);
    const { batch } = res.json() as { batch: ImportBatch };
    expect(batch).toMatchObject({ id: 'imp_file1', kind: 'file', name: '讲义.md', skipped: [] });
    expect(batch.jobs[0].steps.read).toBe('done');
    await imports.idle();
    expect(imports.batches()[0].jobs[0].state).toBe('done');
    expect((await storage.getWorkspaceSnapshot(ws.id))!.boxes).toHaveLength(2);
  });

  it('says what is wrong before anything is queued: no model, no such document or source', async () => {
    const { app } = setup();
    const { ws, source } = await uploaded(app);
    const post = (payload: object) => app.inject({ method: 'POST', url: '/api/imports/file', payload });
    expect((await post({ id: 'imp_x1', workspaceId: 'ws_nope', sourceId: source.id, name: 'a' })).statusCode).toBe(404);
    expect((await post({ id: 'imp_x2', workspaceId: ws.id, sourceId: 'src_nope', name: 'a' })).statusCode).toBe(404);
    expect((await post({ id: '../x', workspaceId: ws.id, sourceId: source.id, name: 'a' })).statusCode).toBe(400);
    const none = setup({ gateway: undefined });
    const other = await uploaded(none.app);
    const res = await none.app.inject({ method: 'POST', url: '/api/imports/file', payload: { id: 'imp_x3', workspaceId: other.ws.id, sourceId: other.source.id, name: 'a' } });
    expect(res.json().error.code).toBe('NO_MODEL_CONFIGURED');
  });
});

describe('an import over HTTP', () => {
  it('a lecture that failed is tried again by itself; an import that is over is closed', async () => {
    let fail = true;
    const gateway = new FakeModelGateway().respondWith((req) => {
      if (req.system?.startsWith(SKELETON_SYSTEM_PROMPT) && fail) throw new Error('模型暂时没有响应');
      return model().generateText(req).then((r) => r.text);
    });
    const { app, imports } = setup({ gateway });
    await app.inject({ method: 'POST', url: '/api/imports/folder', ...folderBody(plan(['L1.md']), {}) });
    await imports.idle();
    const [job] = imports.batches()[0].jobs;
    expect([job.state, job.error?.message]).toEqual(['failed', '模型暂时没有响应']);
    expect((await app.inject({ method: 'DELETE', url: '/api/imports/imp_folder1' })).statusCode).toBe(204);
    expect(imports.batches()).toEqual([]);

    await app.inject({ method: 'POST', url: '/api/imports/folder', ...folderBody(plan(['L2.md'], { id: 'imp_folder2' }), {}) });
    await imports.idle();
    fail = false;
    const again = imports.batches()[0].jobs[0];
    const res = await app.inject({ method: 'POST', url: `/api/imports/imp_folder2/jobs/${again.id}/retry` });
    expect(res.statusCode).toBe(200);
    await imports.idle();
    expect(imports.batches()[0].jobs[0].state).toBe('done');
    expect((await app.inject({ method: 'POST', url: `/api/imports/imp_folder2/jobs/${again.id}/retry` })).statusCode).toBe(400);
    expect((await app.inject({ method: 'DELETE', url: '/api/imports/imp_nope' })).statusCode).toBe(404);
  });

  it('a document put in the trash takes its lecture out of the import, and so does a folder put there with its documents', async () => {
    const gateway = new FakeModelGateway().respondWith(() => new Promise<string>(() => {})); // never answers
    const { app, imports } = setup({ gateway });
    const { placed } = (await app.inject({ method: 'POST', url: '/api/imports/folder', ...folderBody(plan(['L1.md', 'L2.md', 'L3.md']), {}) })).json() as ImportFolderResponse;
    const folder = placed[0].node as Extract<LibraryNode, { kind: 'folder' }>;
    await expect.poll(() => imports.batches()[0].jobs[0].state).toBe('running');
    expect((await app.inject({ method: 'DELETE', url: `/api/workspaces/${folder.children[0].id}` })).statusCode).toBe(204);
    expect(imports.batches()[0].jobs.map((j) => j.name)).toEqual(['L2.md', 'L3.md']);
    expect((await app.inject({ method: 'DELETE', url: `/api/library/folders/${folder.id}` })).statusCode).toBe(200);
    expect(imports.batches()).toEqual([]);
    await app.close();
  });

  it('a backup is not restored while lectures are imported or wait their turn; once they are over it is', async () => {
    const restore = vi.fn(async () => ({ safety: { id: 'before' } }));
    const backups = { restoring: false, writing: 0, restore } as unknown as BackupService;
    const { app, imports } = setup({ gateway: new FakeModelGateway().respondWith(() => new Promise<string>(() => {})), backups });
    const { placed } = (await app.inject({ method: 'POST', url: '/api/imports/folder', ...folderBody(plan(['L1.md', 'L2.md']), {}) })).json() as ImportFolderResponse;
    await expect.poll(() => imports.batches()[0].jobs[0].state).toBe('running');
    const refused = await app.inject({ method: 'POST', url: apiPaths.backupRestore('2026-12-20 09.30.00') });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ error: { code: 'BUSY' } });
    // the lecture under way goes to the trash: the other one still waits
    await app.inject({ method: 'DELETE', url: `/api/workspaces/${(placed[0].node as Extract<LibraryNode, { kind: 'folder' }>).children[0].id}` });
    expect(imports.batches()[0].jobs.map((j) => j.state)).toContain('running');
    expect((await app.inject({ method: 'POST', url: apiPaths.backupRestore('2026-12-20 09.30.00') })).statusCode).toBe(409);
    await app.inject({ method: 'DELETE', url: `/api/library/folders/${placed[0].node.id}` });
    expect((await app.inject({ method: 'POST', url: apiPaths.backupRestore('2026-12-20 09.30.00') })).statusCode).toBe(200);
    expect(restore).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('a card the window still has as being written keeps what the import wrote meanwhile when the window saves', async () => {
    const { app, storage, imports } = setup();
    await app.inject({ method: 'POST', url: '/api/imports/folder', ...folderBody(plan(['L1.md']), {}) });
    await imports.idle();
    const id = imports.batches()[0].jobs[0].workspaceId;
    const now = (await storage.getWorkspaceSnapshot(id))!;
    const stale = { ...now, boxes: now.boxes.map((b) => (b.type === 'fold' ? { ...b, payload: { ...b.payload, title: '改过的名字', status: 'pending' as const, levels: { takeaway: '', key: [] } } } : b)) };
    expect((await app.inject({ method: 'PUT', url: `/api/workspaces/${id}/snapshot`, payload: stale })).statusCode).toBe(200);
    const kept = (await storage.getWorkspaceSnapshot(id))!.boxes.map((b) => b.type === 'fold' && [b.payload.title, b.payload.status, !!b.payload.levels.takeaway]);
    expect(kept).toEqual([['改过的名字', 'ready', true], ['改过的名字', 'ready', true]]);
  });
});

describe('a course open while its lectures are imported', () => {
  it('a course save leaves out a lecture an import is running in or waiting for, and says so; the others are saved', async () => {
    // L2 is not answered: it is imported while the course is saved, and L3 waits for it
    const gateway = new FakeModelGateway().respondWith((req) => (text(req).includes('L2.md') ? new Promise<string>(() => {}) : answer(req)));
    const { app, storage, imports } = setup({ gateway });
    const { placed } = (await app.inject({ method: 'POST', url: '/api/imports/folder', ...folderBody(plan(['L1.md', 'L2.md', 'L3.md']), {}) })).json() as ImportFolderResponse;
    const folder = placed[0].node as Extract<LibraryNode, { kind: 'folder' }>;
    const [l1, l2, l3] = folder.children.map((c) => c.id);
    await expect.poll(() => imports.batches()[0].jobs.map((j) => j.state).join(' ')).toBe('done running waiting');
    const course = (await app.inject({ method: 'GET', url: apiPaths.course(folder.id) })).json() as CourseResponse;
    const copy = (id: string) => structuredClone(course.lectures.find((d) => d.workspace.id === id)!);
    const stored = async (id: string) => {
      const { treeNodes, boxes, edges } = (await storage.getWorkspaceSnapshot(id))!;
      return JSON.stringify({ treeNodes, boxes, edges });
    };
    const before = [await stored(l2), await stored(l3)];
    const renamed = (s: WorkspaceSnapshot) => ({ ...s, treeNodes: s.treeNodes.map((n) => ({ ...n, title: `${n.title}（改）` })) });
    // what the window has of L2 and L3 is from before their imports: saving it would take away what they write
    const res = await app.inject({
      method: 'PUT',
      url: apiPaths.course(folder.id),
      payload: { documents: [renamed(copy(l1)), { ...copy(l2), boxes: [] }, copy(l3)], among: [l1, l2, l3, courseWorkspaceId(folder.id)] },
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as SaveCourseResponse).heldBack?.sort()).toEqual([l2, l3].sort());
    expect((await storage.getWorkspaceSnapshot(l1))!.treeNodes.map((n) => n.title)).toEqual(['第一节（改）', '第二节（改）']);
    expect([await stored(l2), await stored(l3)]).toEqual(before);
    await app.close();
  });

  it('a folder dropped on an open course is made inside its folder', async () => {
    const { app, imports } = setup();
    const { placed } = (await app.inject({ method: 'POST', url: '/api/imports/folder', ...folderBody(plan(['L1.md']), {}) })).json() as ImportFolderResponse;
    const res = await app.inject({ method: 'POST', url: '/api/imports/folder', ...folderBody(plan(['W1.md'], { id: 'imp_week5', name: 'Week 5', parentFolderId: placed[0].node.id }), {}) });
    expect(res.statusCode).toBe(201);
    const { library, placed: inside } = res.json() as ImportFolderResponse;
    expect(inside[0].parentId).toBe(placed[0].node.id);
    expect(shape(library).at(-1)).toEqual({ CS101: ['L1', { 'Week 5': ['W1'] }] });
    await imports.idle();
    await app.close();
  });
});

describe('following the imports (GET /api/imports/events)', () => {
  it('says what there is, then every change; closing the server lets the window go at once', async () => {
    const { app, imports } = setup();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as { port: number };
    const res = await fetch(`http://127.0.0.1:${port}/api/imports/events`);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const next = async (): Promise<ImportEvent | null> => {
      for (;;) {
        const at = buffer.indexOf('\n\n');
        if (at >= 0) {
          const block = buffer.slice(0, at);
          buffer = buffer.slice(at + 2);
          return JSON.parse(block.replace(/^data: /, '')) as ImportEvent;
        }
        const { done, value } = await reader.read();
        if (done) return null;
        buffer += decoder.decode(value, { stream: true });
      }
    };
    expect(await next()).toEqual({ type: 'hello', batches: [] });
    const body = folderBody(plan(['L1.md']), {});
    expect((await fetch(`http://127.0.0.1:${port}/api/imports/folder`, { method: 'POST', headers: body.headers, body: body.payload })).status).toBe(201);
    const seen: ImportEvent[] = [];
    while (!seen.some((e) => e.type === 'job' && e.job.state === 'done')) seen.push((await next())!);
    expect(seen[0]).toMatchObject({ type: 'batch', batch: { id: 'imp_folder1' } });
    expect(seen.flatMap((e) => (e.type === 'made' ? [e.made.type] : []))).toEqual(['source_ready', 'kind_known', 'skeleton_ready', 'card_written', 'card_written', 'links_ready']);
    await imports.idle();

    const closing = app.close();
    expect(await next()).toBeNull(); // the stream ends
    await closing;
  });
});
