// The imports, as this window follows them (src/shared/imports.ts). The local service runs them whatever the window
// shows; the window hands them over (a file, a page, a folder), shows each one as a card at the top right of the canvas
// area (ImportProgress), and puts what they make for the open document into it as it comes: the
// sections and the cards still to be written, then the text of each card, then the links.
//
// - followImports keeps one SSE connection open (and opens it again when it drops: the service was restarted).
// - What a lecture made is kept for a minute, so a document that was being opened while it came gets it as well
//   (importMark before reading the document, catchUpImports after showing it).
// - After the connection came back, the open document is read again and what its imports made meanwhile is put in.
import { create } from 'zustand';
import { written } from '../../shared/cardText';
import { newId } from '../../shared/factories';
import { isGuide } from '../../shared/guide';
import { t } from '../../shared/i18n';
import { folderOfCourse, isCourseWorkspaceId } from '../../shared/course';
import { isJobActive, MAX_FILE_BYTES, type ImportBatch, type ImportEvent, type ImportFolderPlan, type ImportJob, type ImportMade } from '../../shared/imports';
import { canImport, lecturesIn, planFolder } from '../../shared/lectureOrder';
import { findNode, isUnnamed } from '../../shared/library';
import { cardsOf } from '../../shared/outline';
import type { SourceCreatedResponse } from '../../shared/api';
import type { FoldBox, WorkspaceSnapshot } from '../../shared/types';
import { api } from '../api/client';
import type { Picked, PickedFile } from '../utils/droppedFiles';
import { errorOf, errorText } from '../utils/errorText';
import { createAndOpenDocument, openDocument, renameDocument } from './documents';
import { useIngestActivity } from './ingestActivity';
import { outlineIn } from './lecture';
import { pagesRead } from './readPages';
import { useLibraryStore } from './libraryStore';
import { useWorkspaceStore } from './workspaceStore';

/** An import the window is still handing over (its files are on their way), or could not hand over. */
export interface SendingImport {
  id: string;
  /** file: into the open document. folder: a document for each file. */
  kind: 'file' | 'folder';
  name: string;
  /** For a folder: its lectures, in their order. */
  lectures: string[];
  /** Why it could not be handed over. */
  error: string | null;
}

interface ImportsState {
  /** The service's imports, oldest first. */
  batches: ImportBatch[];
  sending: SendingImport[];
}

export const useImports = create<ImportsState>()(() => ({ batches: [], sending: [] }));

export const describeImportError = (code: string | undefined, reason: string): string => errorText(code, reason, t('导入失败'));

// ---------------------------------------------------------------------------
// Following the service
// ---------------------------------------------------------------------------

/** What lectures made, kept for a while (see catchUpImports). */
let seq = 0;
const made: { seq: number; at: number; workspaceId: string; made: ImportMade }[] = [];
const KEEP_MADE_MS = 60_000;

function setBatches(change: (batches: ImportBatch[]) => ImportBatch[]) {
  useImports.setState((s) => {
    const batches = change(s.batches);
    const ids = new Set(batches.map((b) => b.id));
    return { batches, sending: s.sending.filter((x) => !ids.has(x.id)) };
  });
  const queued: Record<string, number> = {};
  for (const job of useImports.getState().batches.flatMap((b) => b.jobs)) if (isJobActive(job)) queued[job.workspaceId] = (queued[job.workspaceId] ?? 0) + 1;
  useIngestActivity.setState({ queued });
}

const upsert = (batch: ImportBatch) =>
  setBatches((all) => (all.some((b) => b.id === batch.id) ? all.map((b) => (b.id === batch.id ? batch : b)) : [...all, batch]));

/** Takes in one event of the service. */
const jobNamed = (id: string): ImportJob | undefined => useImports.getState().batches.flatMap((b) => b.jobs).find((j) => j.id === id);

/** The pages that are pictures of words were all read: pages of the file shown now ask for their words again. */
function pagesWereRead(before: ImportJob | undefined, after: ImportJob): void {
  const over = (job: ImportJob | undefined) => !!job?.scan && job.scan.done >= job.scan.total;
  if (after.scan?.total && over(after) && !over(before)) pagesRead(after.sourceId);
}

export function receive(event: ImportEvent): void {
  switch (event.type) {
    case 'hello':
      for (const job of event.batches.flatMap((b) => b.jobs)) pagesWereRead(jobNamed(job.id), job);
      setBatches(() => event.batches);
      break;
    case 'batch':
      upsert(event.batch);
      break;
    case 'job':
      pagesWereRead(jobNamed(event.job.id), event.job);
      setBatches((all) => all.map((b) => (b.id === event.batchId ? { ...b, jobs: b.jobs.map((j) => (j.id === event.job.id ? event.job : j)) } : b)));
      break;
    case 'gone':
      setBatches((all) => all.filter((b) => b.id !== event.batchId));
      break;
    case 'made': {
      if (event.made.type === 'kind_known') useLibraryStore.getState().setExam(event.workspaceId, event.made.exam);
      const now = Date.now();
      while (made.length && made[0].at < now - KEEP_MADE_MS) made.shift();
      made.push({ seq: ++seq, at: now, workspaceId: event.workspaceId, made: event.made });
      putIn(event.workspaceId, event.made, true);
      break;
    }
    default:
      break;
  }
}

/** Once the sections of a new file are there: its first page, or its first section in a view without pages. */
function showFileFromItsStart(sourceId: string): void {
  const st = useWorkspaceStore.getState();
  const outline = outlineIn(st);
  const first = outline && cardsOf(outline).find((c) => c.box.payload.sourceId === sourceId);
  if (!first) return;
  const page = first.pages?.[0];
  if (page) st.goTo({ kind: 'page', sourceId, page });
  else st.focusBox(first.box.id);
}

/** Puts what a lecture made into its document, when that is open. Again is harmless: what is there stays. */
function putIn(workspaceId: string, m: ImportMade, live: boolean): void {
  const st = useWorkspaceStore.getState();
  if (st.snapshot?.workspace.id !== workspaceId) return;
  switch (m.type) {
    case 'source_ready':
      st.addFromServer({ sources: [m.source] }, { quiet: true });
      break;
    case 'skeleton_ready': {
      const there = new Set(st.snapshot.boxes.map((b) => b.id));
      const first = m.boxes.find((b): b is FoldBox => b.type === 'fold' && !there.has(b.id));
      st.addFromServer({ treeNodes: m.treeNodes, boxes: m.boxes, edges: m.edges }, { quiet: true });
      if (live && first?.payload.sourceId) showFileFromItsStart(first.payload.sourceId);
      break;
    }
    case 'card_written':
      st.updateBoxPayload<'fold'>(m.boxId, (p) => written(p, m.writing), { history: false, quiet: true });
      break;
    case 'sections_written':
      st.sectionsWritten(m.sections);
      break;
    case 'links_ready':
      st.addFromServer({ edges: m.edges }, { quiet: true });
      break;
  }
}

/** Where the events stand now: take it before a document is read from the service. */
export const importMark = (): number => seq;

/** A document was just shown: what its imports made since `mark` (while it was being read) goes into it as well. */
export function catchUpImports(workspaceId: string, mark: number): void {
  for (const m of made) if (m.seq > mark && m.workspaceId === workspaceId) putIn(workspaceId, m.made, false);
}

/** After the connection was lost: what the imports of the open document made meanwhile goes into it. */
async function catchUpOpenDocument(): Promise<void> {
  const id = useWorkspaceStore.getState().snapshot?.workspace.id;
  const sources = new Set(useImports.getState().batches.flatMap((b) => b.jobs).flatMap((j) => (j.workspaceId === id ? [j.sourceId] : [])));
  if (!id || !sources.size) return;
  const mark = importMark();
  let server: WorkspaceSnapshot;
  try {
    ({ snapshot: server } = await api.getWorkspace(id));
  } catch {
    return;
  }
  const st = useWorkspaceStore.getState();
  if (st.snapshot?.workspace.id !== id) return;
  const here = new Map(st.snapshot.boxes.map((b) => [b.id, b]));
  const theirs = server.boxes.filter((b): b is FoldBox => b.type === 'fold' && sources.has(b.payload.sourceId ?? ''));
  const sections = new Set<string>();
  const nodeOf = new Map(server.treeNodes.map((n) => [n.id, n]));
  for (const b of theirs) {
    for (let n = b.treeNodeId ? nodeOf.get(b.treeNodeId) : undefined; n && !sections.has(n.id); n = n.parentId ? nodeOf.get(n.parentId) : undefined) sections.add(n.id);
  }
  const ids = new Set(theirs.map((b) => b.id));
  st.addFromServer({
    sources: server.sources.filter((s) => sources.has(s.id)),
    treeNodes: server.treeNodes.filter((n) => sections.has(n.id)),
    boxes: theirs.filter((b) => !here.has(b.id)),
    edges: server.edges.filter((e) => ids.has(e.sourceBoxId) || ids.has(e.targetBoxId)),
  });
  for (const b of theirs) {
    const mine = here.get(b.id);
    if (mine?.type !== 'fold' || mine.payload.status !== 'pending' || b.payload.status === 'pending') continue;
    const { levels, status, errorMessage, interactiveSuggestion } = b.payload;
    st.updateBoxPayload<'fold'>(b.id, (p) => written(p, { levels, status, errorMessage, interactiveSuggestion }), { history: false });
  }
  catchUpImports(id, mark);
}

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
  });

/** Follows the service's imports until the function it returns is called. */
export function followImports(): () => void {
  const ctrl = new AbortController();
  void (async () => {
    let wait = 500;
    while (!ctrl.signal.aborted) {
      try {
        await api.importEvents((event) => {
          receive(event);
          if (event.type !== 'hello') return;
          wait = 500;
          void catchUpOpenDocument(); // what came while nobody was listening (the start, a restart of the service)
        }, ctrl.signal);
      } catch {
        /* not reachable now: try again in a while */
      }
      if (ctrl.signal.aborted) return;
      await pause(wait, ctrl.signal);
      wait = Math.min(wait * 2, 5000);
    }
  })();
  return () => ctrl.abort();
}

// ---------------------------------------------------------------------------
// Handing imports over
// ---------------------------------------------------------------------------

const addSending = (s: SendingImport) => useImports.setState((st) => ({ sending: [...st.sending, s] }));
const failSending = (id: string, error: string) => useImports.setState((st) => ({ sending: st.sending.map((s) => (s.id === id ? { ...s, error } : s)) }));
export const dropSending = (id: string) => useImports.setState((st) => ({ sending: st.sending.filter((s) => s.id !== id) }));

/** Something dropped could not even be read (a folder the system would not open): a card says so. */
export function cannotImport(name: string, error: string): void {
  addSending({ id: newId('imp'), kind: 'file', name, lectures: [], error });
}

export type Handover = { id: string; error: null } | { id: string; error: string };

/** The document that takes what is imported into `workspaceId`: that one, except that nothing goes into the guide. In its
 * place a new document is made beside it and opened. */
export async function documentForImport(workspaceId: string): Promise<string> {
  if (!isGuide(workspaceId)) return workspaceId;
  return createAndOpenDocument(findNode(useLibraryStore.getState().nodes, workspaceId)?.parentId ?? null);
}

/**
 * A file or page for a document (see documentForImport): `send` hands it to the service, which reads it (the panel's part), then its
 * import is queued and goes on in the background. The card shows it from the start; what goes wrong before it is
 * queued is returned (and shown in the card), for the panel to say too.
 */
export async function importIntoDocument(into: string, name: string, send: (workspaceId: string) => Promise<SourceCreatedResponse>): Promise<Handover> {
  const id = newId('imp');
  addSending({ id, kind: 'file', name, lectures: [], error: null });
  try {
    const workspaceId = await documentForImport(into);
    const { source } = await send(workspaceId);
    const st = useWorkspaceStore.getState();
    if (st.snapshot?.workspace.id === workspaceId) {
      st.addFromServer({ sources: [source] }, { quiet: true });
      await st.flushSave();
    }
    // a document without a name yet is called after its lecture
    const doc = findNode(useLibraryStore.getState().nodes, workspaceId)?.node;
    if (doc?.kind === 'document' && isUnnamed(doc.title) && source.title.trim()) await renameDocument(workspaceId, source.title).catch(() => undefined);
    const { batch } = await api.importFile({ id, workspaceId, sourceId: source.id, name });
    upsert(batch);
    return { id, error: null };
  } catch (e) {
    const err = errorOf(e);
    const message = describeImportError(err.code, err.message);
    failSending(id, message);
    return { id, error: message };
  }
}

/** Files of a folder, or several files: a document each, imported one after another. */
export async function importFiles(name: string, files: PickedFile[], place: { asFolder: boolean; parentFolderId: string | null }): Promise<Handover> {
  const id = newId('imp');
  const { folder, skipped } = planFolder(name, files.map((f) => f.path));
  const tooBig = new Set(files.filter((f) => f.file.size > MAX_FILE_BYTES).map((f) => f.path));
  const lectures = lecturesIn(folder).filter((l) => !tooBig.has(l.path));
  addSending({ id, kind: 'folder', name, lectures: lectures.map((l) => l.path), error: null });
  if (!lectures.length) {
    const message = t('「{name}」里没有可以导入的文件（PDF、Word、PowerPoint、Markdown）。', { name });
    failSending(id, message);
    return { id, error: message };
  }
  const byPath = new Map(files.map((f) => [f.path.split('/').filter(Boolean).join('/'), f.file]));
  const plan: ImportFolderPlan = {
    id,
    name,
    asFolder: place.asFolder,
    parentFolderId: place.parentFolderId,
    paths: lectures.map((l) => l.path),
    skipped: [...skipped, ...tooBig],
  };
  try {
    const { batch } = await useLibraryStore.getState().addImported(() => api.importFolder(plan, lectures.map((l) => byPath.get(l.path)!)));
    upsert(batch);
    return { id, error: null };
  } catch (e) {
    const err = errorOf(e);
    const message = describeImportError(err.code, err.message);
    failSending(id, message);
    return { id, error: message };
  }
}

/**
 * What was dropped on the window or chosen in the panel. A folder becomes a folder in the sidebar named like it; one
 * file by itself goes into the open document (beside it when that is the guide); several files (or one when no document is open) a document each, next
 * to the open one. On an open course everything becomes lectures of it, a folder a folder in it. Resolves to the first thing that could not be handed over, if any.
 */
export async function importPicked(picked: Picked): Promise<string | null> {
  const st = useWorkspaceStore.getState();
  const open = st.snapshot?.workspace.id ?? null;
  const course = open && isCourseWorkspaceId(open) ? folderOfCourse(open) : null;
  const results: Handover[] = [];
  for (const f of picked.folders) results.push(await importFiles(f.name, f.files, { asFolder: true, parentFolderId: course }));
  const [one, ...more] = picked.files;
  if (one && !more.length && open && !course && !picked.folders.length) {
    if (!canImport(one.name)) {
      const message = describeImportError('UNSUPPORTED_FORMAT', one.name);
      cannotImport(one.name, message);
      return message;
    }
    results.push(await importIntoDocument(open, one.name, (id) => api.uploadSource(id, one)));
  } else if (one) {
    const parentFolderId = course ?? (open ? (findNode(useLibraryStore.getState().nodes, open)?.parentId ?? null) : null);
    results.push(await importFiles(more.length ? t('{n} 个文件', { n: picked.files.length }) : one.name, picked.files.map((file) => ({ path: file.name, file })), { asFolder: false, parentFolderId }));
  }
  // with no document open, the first lecture that came in is shown
  if (!useWorkspaceStore.getState().snapshot) {
    const first = results.flatMap((r) => (r.error ? [] : useImports.getState().batches.filter((b) => b.id === r.id)))[0]?.jobs[0];
    if (first) void openDocument(first.workspaceId).catch(() => undefined);
  }
  return results.find((r) => r.error)?.error ?? null;
}

/** 改成题目 / 改成课件: the document is taken apart anew as that, and its import shows like any other. Throws when it
 * cannot be. */
export async function importAnew(workspaceId: string, as: 'exam' | 'lecture'): Promise<void> {
  await useWorkspaceStore.getState().flushSave(); // what was just written stays
  const { batch } = await api.importKind({ id: newId('imp'), workspaceId, as });
  upsert(batch);
  useLibraryStore.getState().setExam(workspaceId, null);
  // what is open still has the cards that were taken away, and would save them again
  if (useWorkspaceStore.getState().snapshot?.workspace.id === workspaceId) await openDocument(workspaceId, { again: true, discardUnsaved: true });
}

export async function retryImport(batchId: string, jobId: string): Promise<void> {
  try {
    upsert((await api.retryImport(batchId, jobId)).batch);
  } catch {
    /* the card stays as it is; the service says how it really is */
  }
}

/** The card of an import that is over was closed. */
export async function dismissImport(id: string): Promise<void> {
  if (useImports.getState().sending.some((s) => s.id === id)) return dropSending(id);
  setBatches((all) => all.filter((b) => b.id !== id));
  await api.dismissImport(id).catch(() => undefined);
}

/** The names of the imports running into these documents (for the question before they are deleted). */
/** The name of a lecture being imported, or waiting to be, in any window; null when no import is under way. */
export const importUnderWay = ({ batches, sending }: ImportsState): string | null =>
  batches.flatMap((b) => b.jobs).find(isJobActive)?.name ?? sending.find((s) => !s.error)?.name ?? null;

export function importingInto(workspaceIds: string[]): string[] {
  const ids = new Set(workspaceIds);
  return useImports
    .getState()
    .batches.flatMap((b) => b.jobs)
    .filter((j) => isJobActive(j) && ids.has(j.workspaceId))
    .map((j) => j.name);
}
