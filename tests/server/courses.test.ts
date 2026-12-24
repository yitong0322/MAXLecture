// A course on the server: a folder's documents read at once, saved at once, the links between cards of two different
// documents, and what the model suggests about them. Contract: src/shared/api.ts.
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { SqliteStorageAdapter } from '../../src/server/storage/sqliteStorage';
import { COURSE_LINKS_SYSTEM_PROMPT } from '../../src/server/pipeline/courseLinks';
import { writingRules } from '../../src/server/pipeline/language';
import { setLanguage } from '../../src/shared/i18n';
import type { StorageAdapter } from '../../src/shared/adapters';
import type { AskRecord } from '../../src/shared/ask';
import { apiPaths, type CourseResponse, type FarLinksResponse, type SuggestLinksResponse, type TrashResponse } from '../../src/shared/api';
import { courseWorkspaceId, mergeCourse, splitCourse } from '../../src/shared/course';
import { createBox, createEdge, createWorkspace, emptySnapshot } from '../../src/shared/factories';
import { moveCard, spotAt } from '../../src/shared/framework';
import type { LibraryFolder, LibraryLayoutNode, LibraryNode, WorkspaceSnapshot } from '../../src/shared/types';
import { FakeModelGateway, InMemoryStorageAdapter } from '../helpers';
import { lectureOf } from '../helpers/course';
import { cardId, nodeId } from '../helpers/lecture';
import { paperOf } from '../helpers/paper';
import { createImportQueue, memoryImportStore } from '../../src/server/imports/importQueue';

const apps: FastifyInstance[] = [];
const dirs: string[] = [];
const stores: SqliteStorageAdapter[] = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
  for (const s of stores.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const one = lectureOf('ws_1', { title: 'Lecture 1', tree: [{ title: 'Filters', kids: [{ title: 'Gaussian', pages: [1, 2] }, { title: 'Median', pages: [3, 3] }] }] });
const two = lectureOf('ws_2', { title: 'Lecture 2', tree: [{ title: 'Edges', kids: [{ title: 'Canny', pages: [1, 4] }, { title: 'mine', mine: [] }] }] });
const elsewhere = lectureOf('ws_x', { title: 'Other', tree: [{ title: 'Far away', pages: [1, 1] }] });
const LAYOUT: LibraryLayoutNode[] = [
  { kind: 'folder', id: 'fld_sem', name: 'Sem 2', children: [{ kind: 'folder', id: 'fld_cv', name: 'Vision', children: [{ kind: 'document', id: 'ws_1' }, { kind: 'document', id: 'ws_2' }] }] },
  { kind: 'document', id: 'ws_x' },
];

function serve(storage: StorageAdapter = new InMemoryStorageAdapter([one, two, elsewhere]), gateway?: FakeModelGateway) {
  const app = buildServer({ storage, gateway });
  apps.push(app);
  return { app, storage };
}
async function arranged(storage: StorageAdapter) {
  await storage.saveLibraryLayout(LAYOUT);
  return storage;
}
function sqlite(name = 'maxlec.db') {
  const dir = mkdtempSync(join(tmpdir(), 'maxlec-course-'));
  dirs.push(dir);
  const storage = new SqliteStorageAdapter({ filename: join(dir, name) });
  stores.push(storage);
  return { storage, dir };
}

const getCourse = async (app: FastifyInstance, folderId: string) => {
  const res = await app.inject({ method: 'GET', url: apiPaths.course(folderId) });
  return { status: res.statusCode, body: res.json() as CourseResponse };
};
const putCourse = (app: FastifyInstance, folderId: string, payload: object) => app.inject({ method: 'PUT', url: apiPaths.course(folderId), payload });
const folderIn = (library: LibraryNode[], id: string): LibraryFolder => {
  for (const n of library) {
    if (n.kind !== 'folder') continue;
    if (n.id === id) return n;
    const inner = folderIn(n.children, id) as LibraryFolder | undefined;
    if (inner) return inner;
  }
  return undefined as unknown as LibraryFolder;
};
const libraryOf = async (app: FastifyInstance) => ((await app.inject({ method: 'GET', url: apiPaths.library() })).json() as { library: LibraryNode[] }).library;
const far = (from: string, to: string, id = `far ${from} ${to}`) => createEdge({ id, workspaceId: courseWorkspaceId('fld_cv'), sourceBoxId: cardId(from), targetBoxId: cardId(to), relationType: 'derive' });

describe('GET /api/courses/:folderId', () => {
  it('reads every document of the folder, and of the folders in it, with what each folder has itself', async () => {
    const { app, storage } = serve();
    await arranged(storage);
    const { status, body } = await getCourse(app, 'fld_sem');
    expect(status).toBe(200);
    expect(body.lectures.map((l) => l.workspace.id).sort()).toEqual(['ws_1', 'ws_2']);
    expect(body.courses.map((c) => c.workspace.id).sort()).toEqual([courseWorkspaceId('fld_cv'), courseWorkspaceId('fld_sem')]);
    expect(body.courses.every((c) => c.treeNodes.length === 0)).toBe(true);
    expect(body.links).toEqual([]);
    expect(body.suggestions).toEqual([]);
    expect((await getCourse(app, 'fld_none')).status).toBe(404);
  });
});

describe('PUT /api/courses/:folderId', () => {
  it('saves what changed in several documents and the links between them; what the course has itself is no document in the list', async () => {
    const { app, storage } = serve();
    await arranged(storage);
    const { body } = await getCourse(app, 'fld_cv');
    const { snapshot, course } = mergeCourse(folderIn(await libraryOf(app), 'fld_cv'), body);
    const own = createBox({ type: 'fold', workspaceId: courseWorkspaceId('fld_cv'), id: 'k_final', payload: { title: '期末重点', status: 'ready' } });
    const changed: WorkspaceSnapshot = {
      ...snapshot,
      treeNodes: [...snapshot.treeNodes, { id: 'n_final', workspaceId: courseWorkspaceId('fld_cv'), parentId: null, title: '期末重点', order: 2 }],
      boxes: [...snapshot.boxes, { ...own, treeNodeId: 'n_final' }],
      edges: [...snapshot.edges, far('Canny', 'Gaussian')],
    };
    const split = splitCourse(changed, course);
    const res = await putCourse(app, 'fld_cv', { documents: split.documents, links: split.links, among: Object.keys(course.documents) });
    expect(res.statusCode).toBe(200);
    const again = (await getCourse(app, 'fld_cv')).body;
    expect(again.courses[0].boxes.map((b) => b.id)).toEqual(['k_final']);
    expect(again.links.map((e) => e.id)).toEqual(['far Canny Gaussian']);
    expect((await libraryOf(app)).flatMap((n) => (n.kind === 'document' ? [n.id] : []))).toEqual(['ws_x']);
  });

  it('a link left out is gone, one that leaves the course stays', async () => {
    const { app, storage } = serve();
    await arranged(storage);
    const among = ['ws_1', 'ws_2', courseWorkspaceId('fld_cv')];
    await putCourse(app, 'fld_cv', { documents: [], links: [far('Canny', 'Gaussian')], among });
    await putCourse(app, 'fld_sem', { documents: [], links: [far('Canny', 'Gaussian')], among: [...among, courseWorkspaceId('fld_sem')] });
    await storage.saveCourse({ documents: [], links: [far('Far away', 'Median')], among: ['ws_x', 'ws_1'] });
    await putCourse(app, 'fld_cv', { documents: [], links: [], among });
    expect((await getCourse(app, 'fld_cv')).body.links).toEqual([]);
    expect((await storage.getFarLinks(['ws_x'], 'touching')).map((l) => l.edge.id)).toEqual(['far Far away Median']);
  });

  it('saves a lecture that left the folder while the course was open, makes no document that is gone, and takes no course of another folder', async () => {
    const { app, storage } = serve();
    await arranged(storage);
    const renamed = { ...elsewhere, workspace: { ...elsewhere.workspace, title: 'Other, renamed' } };
    expect((await putCourse(app, 'fld_cv', { documents: [renamed], links: [], among: ['ws_1', 'ws_x'] })).statusCode).toBe(200);
    expect((await storage.getWorkspaceSnapshot('ws_x'))!.workspace.title).toBe('Other, renamed');

    await storage.deleteWorkspace('ws_2');
    expect((await putCourse(app, 'fld_cv', { documents: [two], links: [], among: ['ws_2'] })).statusCode).toBe(404);
    expect(await storage.getWorkspaceSnapshot('ws_2')).toBeNull();

    const other = emptySnapshot(createWorkspace('Sem 2', courseWorkspaceId('fld_sem')));
    expect((await putCourse(app, 'fld_cv', { documents: [other], among: [] })).statusCode).toBe(400);
    expect((await putCourse(app, 'fld_cv', { documents: [], links: [], among: ['ws_1', 'ws_y'] })).statusCode).toBe(404);
    expect(await storage.getWorkspaceSnapshot(courseWorkspaceId('fld_sem'))).toBeNull();
  });

  it('in SQLite a card goes from one lecture to another in one save, all or nothing', async () => {
    const { storage } = sqlite();
    for (const s of [one, two, elsewhere]) await storage.saveWorkspaceSnapshot(s);
    const { app } = serve(await arranged(storage));
    const { body } = await getCourse(app, 'fld_cv');
    const { snapshot, course } = mergeCourse(folderIn(await libraryOf(app), 'fld_cv'), body);
    const moved = moveCard(snapshot, cardId('mine'), spotAt(snapshot, { side: 'in', id: nodeId('Filters') })!);
    const split = splitCourse(moved, course);
    expect((await putCourse(app, 'fld_cv', { documents: split.documents, links: split.links, among: Object.keys(course.documents) })).statusCode).toBe(200);
    expect((await storage.getWorkspaceSnapshot('ws_1'))!.boxes.map((b) => b.id)).toContain(cardId('mine'));
    expect((await storage.getWorkspaceSnapshot('ws_2'))!.boxes.map((b) => b.id)).not.toContain(cardId('mine'));

    const broken = { ...split.documents.find((d) => d.workspace.id === 'ws_1')!, edges: [createEdge({ id: 'dup', workspaceId: 'ws_1', sourceBoxId: 'a', targetBoxId: 'b', relationType: 'next' })] };
    const twice = { ...split.documents.find((d) => d.workspace.id === 'ws_2')!, edges: [createEdge({ id: 'dup', workspaceId: 'ws_2', sourceBoxId: 'a', targetBoxId: 'b', relationType: 'next' })] };
    const before = await storage.getWorkspaceSnapshot('ws_1');
    expect((await putCourse(app, 'fld_cv', { documents: [{ ...broken, treeNodes: [] }, twice], among: ['ws_1', 'ws_2'] })).statusCode).toBe(500);
    expect((await storage.getWorkspaceSnapshot('ws_1'))!.treeNodes).toEqual(before!.treeNodes);
  });

  it('keeps the 问答记录 of the lectures it saves, which the course does not have', async () => {
    const { storage } = sqlite();
    for (const s of [one, two, elsewhere]) await storage.saveWorkspaceSnapshot(s);
    const asked: AskRecord[] = [
      { id: 'ask_1', question: 'Why blur first?', scope: { documentIds: ['ws_2'], sectionId: null }, answer: { excerpts: [], said: [], outside: ['Noise.'] }, createdAt: '2026-12-20T00:00:00.000Z' },
    ];
    await storage.saveWorkspaceSnapshot({ ...(await storage.getWorkspaceSnapshot('ws_2'))!, asked });
    const { app } = serve(await arranged(storage));
    const { body } = await getCourse(app, 'fld_cv');
    const { snapshot, course } = mergeCourse(folderIn(await libraryOf(app), 'fld_cv'), body);
    const moved = moveCard(snapshot, cardId('mine'), spotAt(snapshot, { side: 'in', id: nodeId('Filters') })!);
    const split = splitCourse(moved, course);
    expect((await putCourse(app, 'fld_cv', { documents: split.documents, links: split.links, among: Object.keys(course.documents) })).statusCode).toBe(200);
    expect((await storage.getWorkspaceSnapshot('ws_2'))!.asked).toEqual(asked);
  });
});

describe('GET /api/workspaces/:id/far-links', () => {
  it('the links of a lecture to other documents, with the card at the other end, its document and the number of that in its folder', async () => {
    const { app, storage } = serve();
    await arranged(storage);
    await storage.saveCourse({ documents: [], links: [far('Canny', 'Gaussian'), far('Far away', 'Median')], among: ['ws_1', 'ws_2', 'ws_x'] });
    const res = await app.inject({ method: 'GET', url: apiPaths.farLinks('ws_2') });
    expect(res.statusCode).toBe(200);
    expect((res.json() as FarLinksResponse).links).toEqual([
      { edge: expect.objectContaining({ id: 'far Canny Gaussian' }), card: cardId('Canny'), other: { boxId: cardId('Gaussian'), title: 'Gaussian', workspaceId: 'ws_1', document: 'Lecture 1', folderId: 'fld_cv', number: 1 } },
    ]);
    const outside = (await app.inject({ method: 'GET', url: apiPaths.farLinks('ws_x') })).json() as FarLinksResponse;
    expect(outside.links[0].other).toEqual({ boxId: cardId('Median'), title: 'Median', workspaceId: 'ws_1', document: 'Lecture 1', folderId: 'fld_cv', number: 1 });
  });

  it('leaves out a link whose other card is gone', async () => {
    const { app, storage } = serve();
    await arranged(storage);
    await storage.saveCourse({ documents: [], links: [far('Canny', 'Gaussian')], among: ['ws_1', 'ws_2'] });
    await storage.deleteWorkspace('ws_1');
    expect(((await app.inject({ method: 'GET', url: apiPaths.farLinks('ws_2') })).json() as FarLinksResponse).links).toEqual([]);
  });
});

describe('with the trash', () => {
  const trash = async (app: FastifyInstance) => ((await app.inject({ method: 'GET', url: apiPaths.trash() })).json() as TrashResponse).items;
  const restore = async (app: FastifyInstance) => {
    const [item] = await trash(app);
    expect((await app.inject({ method: 'POST', url: apiPaths.trashRestore(item.id) })).statusCode).toBe(200);
  };
  const awayFrom = async (app: FastifyInstance, id: string) =>
    ((await app.inject({ method: 'GET', url: apiPaths.farLinks(id) })).json() as FarLinksResponse).links.map((l) => l.other.workspaceId);

  it('a lecture in the trash is not in its course, nor at the other end of a link; put back, it is in both again', async () => {
    const { app, storage } = serve();
    await arranged(storage);
    await storage.saveCourse({ documents: [], links: [far('Canny', 'Gaussian')], among: ['ws_1', 'ws_2'] });
    expect((await app.inject({ method: 'DELETE', url: apiPaths.workspace('ws_1') })).statusCode).toBe(204);
    const { body } = await getCourse(app, 'fld_cv');
    expect(body.lectures.map((l) => l.workspace.id)).toEqual(['ws_2']);
    expect(body.links).toEqual([]);
    expect(await awayFrom(app, 'ws_2')).toEqual([]);

    await restore(app);
    const again = (await getCourse(app, 'fld_cv')).body;
    expect(again.lectures.map((l) => l.workspace.id)).toEqual(['ws_1', 'ws_2']);
    expect(again.links.map((e) => e.id)).toEqual(['far Canny Gaussian']);
    expect(await awayFrom(app, 'ws_2')).toEqual(['ws_1']);
  });

  it('what a course has itself waits in the trash with its folder, comes back with it, and goes for good with it', async () => {
    const { app, storage } = serve();
    await arranged(storage);
    const own = createBox({ type: 'fold', workspaceId: courseWorkspaceId('fld_cv'), id: 'k_final', payload: { title: '期末重点', status: 'ready' } });
    await storage.saveWorkspaceSnapshot({ ...emptySnapshot(createWorkspace('Vision', courseWorkspaceId('fld_cv'))), boxes: [own] });
    await storage.saveWorkspaceSnapshot(emptySnapshot(createWorkspace('Sem 2', courseWorkspaceId('fld_sem'))));
    await storage.saveCourse({ documents: [], links: [{ ...far('Canny', 'Gaussian'), targetBoxId: 'k_final' }], among: ['ws_2', courseWorkspaceId('fld_cv')] });

    await app.inject({ method: 'DELETE', url: apiPaths.libraryFolder('fld_sem') });
    expect((await getCourse(app, 'fld_cv')).status).toBe(404);
    await restore(app);
    const back = (await getCourse(app, 'fld_cv')).body;
    expect(back.courses[0].boxes.map((b) => b.id)).toEqual(['k_final']);
    expect(back.links.map((e) => e.targetBoxId)).toEqual(['k_final']);

    await app.inject({ method: 'DELETE', url: apiPaths.libraryFolder('fld_sem') });
    expect((await app.inject({ method: 'DELETE', url: apiPaths.trash() })).statusCode).toBe(200);
    expect(await storage.getWorkspaceSnapshot(courseWorkspaceId('fld_cv'))).toBeNull();
    expect(await storage.getWorkspaceSnapshot(courseWorkspaceId('fld_sem'))).toBeNull();
    expect(await storage.getWorkspaceSnapshot('ws_x')).not.toBeNull();
  });
});

describe('links the model suggests between lectures', () => {
  const answer = (...links: unknown[][]) => JSON.stringify({ links: links.map(([from, to, kind, why]) => ({ from, to, kind, why })) });

  it('asks about every card of the course lecture by lecture, and keeps what it says as suggestions', async () => {
    const gateway = new FakeModelGateway().enqueue(answer([2, 0, 'derive', 'Canny smooths with a Gaussian first']));
    const { app, storage } = serve(undefined, gateway);
    await arranged(storage);
    const res = await app.inject({ method: 'POST', url: apiPaths.suggestLinks('fld_cv') });
    expect(res.statusCode).toBe(200);
    const [{ system, tier, messages: [{ content }] }] = gateway.calls;
    expect([tier, system]).toEqual(['strong', `${COURSE_LINKS_SYSTEM_PROMPT}\n\n${writingRules('zh')}`]);
    expect(content).toContain('Lecture 1: Lecture 1\n[0] Filters > Gaussian: Gaussian 的一句话。');
    expect(content).toContain('Lecture 2: Lecture 2\n[2] Edges > Canny');
    const { suggestions } = res.json() as SuggestLinksResponse;
    expect(suggestions).toEqual([expect.objectContaining({ state: 'open', reason: 'Canny smooths with a Gaussian first', edge: expect.objectContaining({ sourceBoxId: cardId('Canny'), targetBoxId: cardId('Gaussian'), relationType: 'derive' }) })]);
    expect((await getCourse(app, 'fld_cv')).body.suggestions).toEqual(suggestions);
  });

  it('why it suggests a link is written in the language of the settings', async () => {
    const gateway = new FakeModelGateway().enqueue(answer());
    const { app, storage } = serve(undefined, gateway);
    await arranged(storage);
    setLanguage('en'); // as 设置 does, once the server has read the settings
    try {
      await app.inject({ method: 'POST', url: apiPaths.suggestLinks('fld_cv') });
      expect(gateway.calls[0].system).toBe(`${COURSE_LINKS_SYSTEM_PROMPT}\n\n${writingRules('en')}`);
    } finally {
      setLanguage('zh');
    }
  });

  it('only between two lectures, never a pair that is linked, was suggested or was turned down', async () => {
    const gateway = new FakeModelGateway()
      .enqueue(answer([2, 0, 'derive'], [0, 1, 'next'], [3, 1, 'example']))
      .enqueue(answer([2, 0, 'derive'], [3, 1, 'example'], [3, 0, 'contrast']));
    const { app, storage } = serve(undefined, gateway);
    await arranged(storage);
    const first = ((await app.inject({ method: 'POST', url: apiPaths.suggestLinks('fld_cv') })).json() as SuggestLinksResponse).suggestions;
    expect(first.map((s) => [s.edge.sourceBoxId, s.edge.targetBoxId])).toEqual([[cardId('Canny'), cardId('Gaussian')], [cardId('mine'), cardId('Median')]]);
    expect((await app.inject({ method: 'PATCH', url: apiPaths.farLink(first[1].edge.id), payload: { state: 'dismissed' } })).statusCode).toBe(200);
    const second = ((await app.inject({ method: 'POST', url: apiPaths.suggestLinks('fld_cv') })).json() as SuggestLinksResponse).suggestions;
    expect(second.map((s) => [s.edge.sourceBoxId, s.edge.targetBoxId])).toEqual([[cardId('mine'), cardId('Gaussian')]]);
    expect((await getCourse(app, 'fld_cv')).body.suggestions.map((s) => s.edge.targetBoxId)).toEqual([cardId('Gaussian'), cardId('Gaussian')]);
  });

  it('a suggestion that was taken is no suggestion any more', async () => {
    const gateway = new FakeModelGateway().enqueue(answer([2, 0, 'derive']));
    const { app, storage } = serve(undefined, gateway);
    await arranged(storage);
    const [s] = ((await app.inject({ method: 'POST', url: apiPaths.suggestLinks('fld_cv') })).json() as SuggestLinksResponse).suggestions;
    await app.inject({ method: 'PATCH', url: apiPaths.farLink(s.edge.id), payload: { state: 'taken' } });
    expect((await getCourse(app, 'fld_cv')).body.suggestions).toEqual([]);
    expect((await app.inject({ method: 'PATCH', url: apiPaths.farLink('nothing'), payload: { state: 'taken' } })).statusCode).toBe(404);
  });
});

describe('the database', () => {
  it('gets the tables for courses once, after a copy of it as it was is put beside it', async () => {
    const { storage, dir } = sqlite();
    await storage.saveWorkspaceSnapshot(one);
    storage.close();
    stores.splice(0);
    const db = new Database(join(dir, 'maxlec.db'));
    db.exec('DROP TABLE far_links');
    db.close();
    stores.push(new SqliteStorageAdapter({ filename: join(dir, 'maxlec.db') }));
    const copies = readdirSync(dir).filter((f) => f.startsWith('maxlec-before-courses-'));
    expect(copies).toHaveLength(1);
    stores.splice(0).forEach((s) => s.close());
    stores.push(new SqliteStorageAdapter({ filename: join(dir, 'maxlec.db') }));
    expect(readdirSync(dir).filter((f) => f.startsWith('maxlec-before-courses-'))).toHaveLength(1);
    expect(existsSync(join(dir, copies[0]))).toBe(true);
  });

  it('a new database gets no copy', () => {
    const { dir } = sqlite();
    expect(readdirSync(dir).filter((f) => f.startsWith('maxlec-before-courses-'))).toEqual([]);
  });
});

describe('past papers among the documents of a course', () => {
  const paper = paperOf('ws_p', { year: '2023', name: '期末' }, [{ title: 'Q1 blur', number: '1' }]);
  const link = (id: string, to: string) => createEdge({ id, workspaceId: 'crs_fld_cv', sourceBoxId: cardId('Q1 blur'), targetBoxId: cardId(to), relationType: 'tested' });
  const setup = async (busy: string[] = [], gateway?: FakeModelGateway) => {
    const storage = new InMemoryStorageAdapter([paper, one, two]);
    await storage.saveLibraryLayout([{ kind: 'folder', id: 'fld_cv', name: 'Vision', children: ['ws_p', 'ws_1', 'ws_2'].map((id) => ({ kind: 'document', id })) }]);
    const imports = { ...createImportQueue({ storage, store: memoryImportStore() }), busyWith: (id: string) => busy.includes(id) };
    const app = buildServer({ storage, gateway, imports });
    apps.push(app);
    return { app, storage };
  };

  it('take no lecture number; a question says where it is from', async () => {
    const { app, storage } = await setup();
    await storage.addFarLinks([{ edge: link('t1', 'Canny'), from: 'ws_p', to: 'ws_2', state: 'link' }]);
    const at = async (id: string) => ((await app.inject({ method: 'GET', url: apiPaths.farLinks(id) })).json() as FarLinksResponse).links[0].other;
    expect(await at('ws_p')).toMatchObject({ title: 'Canny', number: 2 });
    expect(await at('ws_2')).toMatchObject({ workspaceId: 'ws_p', number: null, question: { year: '2023', exam: '期末', number: '1' } });
  });

  it('are not among the lectures links are looked for between', async () => {
    const gateway = new FakeModelGateway().respondWith('{"links":[]}');
    const { app } = await setup([], gateway);
    await app.inject({ method: 'POST', url: apiPaths.suggestLinks('fld_cv') });
    expect(JSON.stringify(gateway.calls[0].messages)).not.toContain('Q1 blur');
  });

  it('a course saved while an import links one of its documents does not take those links away', async () => {
    const { app, storage } = await setup(['ws_2']);
    await storage.addFarLinks([{ edge: link('t1', 'Canny'), from: 'ws_p', to: 'ws_2', state: 'link' }, { edge: link('t2', 'Gaussian'), from: 'ws_p', to: 'ws_1', state: 'link' }]);
    await putCourse(app, 'fld_cv', { documents: [], links: [], among: ['ws_p', 'ws_1', 'ws_2', 'crs_fld_cv'] });
    expect((await storage.getFarLinks(['ws_p'], 'touching')).map((l) => l.edge.id)).toEqual(['t1']);
  });
});
