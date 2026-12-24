// The imports the server runs (src/shared/imports.ts, src/server/imports/importQueue.ts).
//
// GET    /api/imports/events                    SSE: hello (every import there is), then each change, `made` for the documents
// POST   /api/imports/file                      a source just added to a document (upload, page) is to be taken apart
// POST   /api/imports/kind                      a document is a paper of questions, or a lecture, after all: what AI made
//                                               of its files is taken away, and they are imported anew as that
// POST   /api/imports/folder                    multipart: `plan` (ImportFolderPlan), then `file0`, `file1`, … in its order:
//                                               a folder in the sidebar named like the dropped one (or the documents into
//                                               a folder there is), a document per lecture file, imported one after another
// POST   /api/imports/:batchId/jobs/:jobId/retry a lecture that failed (or partly) is imported again, by itself
// DELETE /api/imports/:batchId                  an import that is over is taken off the list (its card was closed)
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import { newId, nowIso } from '../../shared/factories';
import {
  ImportFileBodySchema,
  ImportFolderPlanSchema,
  ImportKindBodySchema,
  importRoutePatterns,
  MAX_FILE_BYTES,
  type ImportBatch,
  type ImportBatchResponse,
  type ImportEvent,
  type ImportFolderPlan,
  type ImportFolderResponse,
} from '../../shared/imports';
import { t } from '../../shared/i18n';
import { lecturesIn, planFolder, type PlannedFile, type PlannedFolder } from '../../shared/lectureOrder';
import { removeBoxes } from '../../shared/framework';
import { uniqueName } from '../../shared/library';
import type { LibraryNode, WorkspaceSnapshot } from '../../shared/types';
import type { ServerDeps } from '../deps';
import { ApiError, parseBody, startSse } from '../http';
import { freshJob, type StoredBatch, type StoredJob } from '../imports/importQueue';
import { libraryServiceFor } from '../library/libraryService';
import { detectSourceKind } from '../parser/localDocumentParser';
import { safeSegment } from '../storage/sqliteStorage';
import { requireGateway } from './models';

/** How often a follower that hears nothing is sent a sign of life (and a window that went away is noticed). */
const PING_MS = 20_000;

export default async function importsRoutes(app: FastifyInstance, deps: ServerDeps) {
  const { storage } = deps;
  const queue = deps.imports;
  if (!queue) throw new Error('importsRoutes needs deps.imports');
  const library = libraryServiceFor(storage);
  const sourcesRoot = join(resolve(deps.dataDir ?? 'data'), 'sources');
  /** Files of a folder import on their way in, until their documents are made. */
  const incomingRoot = join(sourcesRoot, '.incoming');
  await rm(incomingRoot, { recursive: true, force: true }).catch(() => undefined); // left by a server that stopped mid-request

  const viewOf = (id: string): ImportBatch => queue.batches().find((b) => b.id === id)!;
  const isNew = (id: string) => {
    if (queue.batches().some((b) => b.id === id)) throw new ApiError('BAD_REQUEST', `Import ${id} exists already`);
  };

  app.get(importRoutePatterns.events, async (_req, reply) => {
    const sse = startSse<ImportEvent>(reply);
    sse.send({ type: 'hello', batches: queue.batches() });
    const off = queue.subscribe(
      (event) => sse.send(event),
      () => sse.end(),
    );
    const ping = setInterval(() => sse.send({ type: 'ping' }), PING_MS);
    await new Promise<void>((done) => sse.signal.addEventListener('abort', () => done(), { once: true }));
    clearInterval(ping);
    off();
  });

  app.post(importRoutePatterns.file, async (req, reply) => {
    const body = parseBody(ImportFileBodySchema, req.body);
    requireGateway(deps);
    isNew(body.id);
    if (!(await storage.getWorkspaceSnapshot(body.workspaceId))) throw new ApiError('NOT_FOUND', `Workspace ${body.workspaceId} not found`);
    const source = await storage.getSourceDocument(body.sourceId);
    if (!source || source.workspaceId !== body.workspaceId) throw new ApiError('NOT_FOUND', `Source ${body.sourceId} not found in workspace ${body.workspaceId}`);
    const batch: StoredBatch = {
      id: body.id,
      kind: 'file',
      name: body.name,
      createdAt: nowIso(),
      jobs: [freshJob({ workspaceId: body.workspaceId, name: body.name, sourceId: body.sourceId })],
      skipped: [],
    };
    await queue.add(batch);
    const res: ImportBatchResponse = { batch: viewOf(batch.id) };
    return reply.status(201).send(res);
  });

  app.post(importRoutePatterns.kind, async (req, reply) => {
    const { id, workspaceId, as } = parseBody(ImportKindBodySchema, req.body);
    requireGateway(deps);
    isNew(id);
    const snapshot = await storage.getWorkspaceSnapshot(workspaceId);
    if (!snapshot) throw new ApiError('NOT_FOUND', `Workspace ${workspaceId} not found`);
    if (queue.busyWith(workspaceId)) throw new ApiError('BAD_REQUEST', t('这份文件还在导入，导完再改。'));
    if (!snapshot.sources.length) throw new ApiError('BAD_REQUEST', t('这份文档里没有可以重新拆的文件。'));
    const left = withoutImported(snapshot);
    const kept = new Set(left.boxes.map((b) => b.id));
    const gone = new Set(snapshot.boxes.flatMap((b) => (kept.has(b.id) ? [] : [b.id])));
    // with the cards go their links to other documents
    const among = [...new Set([workspaceId, ...(await storage.getFarLinks([workspaceId], 'touching')).flatMap((l) => [l.from, l.to])])];
    const links = (await storage.getFarLinks(among, 'among')).flatMap(({ state, edge }) => (state === 'link' && !gone.has(edge.sourceBoxId) && !gone.has(edge.targetBoxId) ? [edge] : []));
    await storage.saveCourse({ documents: [left], links, among });
    await storage.setExam(workspaceId, null); // what it is, its import says
    queue.forget([workspaceId]); // an earlier import of it is not retried any more
    const jobs = snapshot.sources.map((s) => freshJob({ workspaceId, name: s.fileName ?? s.title, sourceId: s.id, as }));
    await queue.add({ id, kind: 'file', name: snapshot.workspace.title, createdAt: nowIso(), jobs, skipped: [] });
    const res: ImportBatchResponse = { batch: viewOf(id) };
    return reply.status(201).send(res);
  });

  app.post(importRoutePatterns.folder, async (req, reply) => {
    requireGateway(deps);
    if (!deps.parser) throw new ApiError('INTERNAL', 'Document parser is not configured');
    if (!req.isMultipart()) throw new ApiError('BAD_REQUEST', 'Expected multipart/form-data: a "plan" field, then the files');
    const incoming = join(incomingRoot, newId('in'));
    await mkdir(incoming, { recursive: true });
    /** Documents made so far, taken away again when the import cannot be made after all. */
    const made: string[] = [];
    try {
      let plan: ImportFolderPlan | null = null;
      /** The files that came, by their place in the plan. */
      const received = new Map<number, string>();
      for await (const part of req.parts({ limits: { fileSize: MAX_FILE_BYTES, files: 1000, fields: 4 } })) {
        if (part.type === 'field') {
          if (part.fieldname === 'plan') {
            plan = parseBody(ImportFolderPlanSchema, JSON.parse(String(part.value)));
            isNew(plan.id);
          }
          continue;
        }
        const index = Number(/^file(\d+)$/.exec(part.fieldname)?.[1] ?? NaN);
        const path = plan?.paths[index];
        if (path === undefined || received.has(index)) {
          part.file.resume();
          throw new ApiError('BAD_REQUEST', 'The files must come after the plan, each one once');
        }
        const staged = join(incoming, `${index}${extname(path).toLowerCase()}`);
        await pipeline(part.file, createWriteStream(staged));
        if (part.file.truncated) throw new ApiError('BAD_REQUEST', t('「{path}」太大，超过上传上限。', { path }));
        received.set(index, staged);
      }
      if (!plan) throw new ApiError('BAD_REQUEST', 'No plan');
      if (received.size !== plan.paths.length) throw new ApiError('BAD_REQUEST', 'Some files of the plan did not come');

      const { folder, skipped } = planFolder(plan.name, plan.paths);
      if (!lecturesIn(folder).length) throw new ApiError('UNSUPPORTED_FORMAT', t('这里没有可以导入的文件（PDF、Word、PowerPoint、Markdown）。'));
      const at = new Map(plan.paths.map((p, i) => [p.split('/').filter(Boolean).join('/'), i]));
      const jobs: StoredJob[] = [];

      const documentFor = async (file: PlannedFile): Promise<LibraryNode> => {
        const workspace = await storage.createWorkspace({ title: file.title });
        made.push(workspace.id);
        const sourceId = newId('src');
        const dir = join(sourcesRoot, safeSegment(workspace.id));
        await mkdir(dir, { recursive: true });
        const storagePath = join(dir, `${sourceId}${extname(file.name).toLowerCase()}`);
        await rename(received.get(at.get(file.path)!)!, storagePath);
        const kind = detectSourceKind('', file.name)!;
        jobs.push(freshJob({ workspaceId: workspace.id, name: file.path, sourceId, file: { storagePath, fileName: file.name, kind } }));
        return { kind: 'document', id: workspace.id, title: workspace.title, updatedAt: workspace.updatedAt };
      };
      const folderFor = async (f: PlannedFolder, name: string): Promise<LibraryNode> => {
        const children: LibraryNode[] = [];
        for (const file of f.files) children.push(await documentFor(file));
        for (const inner of f.folders) children.push(await folderFor(inner, inner.name));
        return { kind: 'folder', id: newId('fld'), name, children };
      };

      const added = await library.addNodes(plan.parentFolderId, async (namesThere) => {
        if (plan!.asFolder) return [await folderFor(folder, uniqueName(plan!.name, namesThere))];
        const nodes: LibraryNode[] = [];
        for (const file of lecturesIn(folder)) nodes.push(await documentFor(file));
        return nodes;
      });
      const name = plan.asFolder && added.nodes[0]?.kind === 'folder' ? added.nodes[0].name : plan.name;
      const batch: StoredBatch = { id: plan.id, kind: 'folder', name, createdAt: nowIso(), jobs, skipped: [...plan.skipped, ...skipped] };
      await queue.add(batch);
      const res: ImportFolderResponse = { batch: viewOf(batch.id), library: added.library, placed: added.nodes.map((node) => ({ parentId: added.parentId, node })) };
      return reply.status(201).send(res);
    } catch (err) {
      for (const id of made) await storage.deleteWorkspace(id).catch(() => undefined);
      throw err;
    } finally {
      await rm(incoming, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  app.post<{ Params: { batchId: string; jobId: string } }>(importRoutePatterns.retry, async (req): Promise<ImportBatchResponse> => {
    queue.retry(req.params.batchId, req.params.jobId);
    return { batch: viewOf(req.params.batchId) };
  });

  app.delete<{ Params: { batchId: string } }>(importRoutePatterns.batch, async (req, reply) => {
    queue.dismiss(req.params.batchId);
    return reply.status(204).send();
  });
}

/** A document without the cards an import made and the sections that held only those. The user's own cards stay, with
 * their sections, and so do notes and marks (a note goes to the page of its card). */
function withoutImported(s: WorkspaceSnapshot): WorkspaceSnapshot {
  let next = removeBoxes(s, s.boxes.flatMap((b) => (b.type === 'fold' && b.payload.paragraphs.length ? [b.id] : [])));
  for (let size = -1; size !== next.treeNodes.length; ) {
    size = next.treeNodes.length;
    const held = new Set([...next.treeNodes.map((n) => n.parentId), ...next.boxes.map((b) => (b.type === 'fold' ? b.treeNodeId : null))]);
    next = { ...next, treeNodes: next.treeNodes.filter((n) => held.has(n.id)) };
  }
  return next;
}
