// What the sidebar does to the open canvas: opening, creating, renaming and deleting documents.
// A document is a workspace; the canvas store holds the one that is open, the library store holds the list.
import { t } from '../../shared/i18n';
import { documentIds, findNode, firstDocumentTitle } from '../../shared/library';
import { api } from '../api/client';
import { courseWorkspaceId, documentOfNode, folderOfCourse, isCourseWorkspaceId, mergeCourse } from '../../shared/course';
import type { LibraryNode } from '../../shared/types';
import { followLinked, readAway } from './away';
import { shutAtFirst, useBranches } from './branches';
import { carryOver, followImports, importingNow, waitingChanges } from './courseImports';
import { courseOf, useCourse } from './courseState';
import { followSidebar, membersOf } from './courseSync';
import { catchUpImports, importMark } from './imports';
import { useLibraryStore } from './libraryStore';
import { useSidebarPrefs } from './sidebarPrefs';
import { useWorkspaceStore } from './workspaceStore';

const canvas = () => useWorkspaceStore.getState();
const library = () => useLibraryStore.getState();
const openDocumentId = () => canvas().snapshot?.workspace.id ?? null;
const causeOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

let lastOpenRequest = 0;

/** The open document has changes the server did not take. Leaving it now would drop them: the caller asks first. */
export class UnsavedChangesError extends Error {
  constructor(
    /** The name of the document that could not be saved. */
    readonly title: string,
  ) {
    super(`"${title}" has changes that could not be saved`);
    this.name = 'UnsavedChangesError';
  }
}

export interface LeaveOptions {
  /** Leave the open document even when its changes could not be saved. They are lost. */
  discardUnsaved?: boolean;
}

/**
 * Before the open document is taken off the canvas: save what is unsaved in it (a save that failed earlier is tried
 * once more). When the server still does not take it, stop with UnsavedChangesError unless told to drop the changes.
 */
async function saveBeforeLeaving(options: LeaveOptions): Promise<void> {
  await canvas().flushSave();
  const open = canvas().snapshot;
  if (!open || options.discardUnsaved) return;
  if (canvas().saveStatus === 'error') throw new UnsavedChangesError(open.workspace.title);
  // what was changed in a lecture an import is filling is saved when that is over, and is on this canvas only
  const course = courseOf(open);
  const [waiting] = course ? waitingChanges(course, open) : [];
  if (waiting) throw new UnsavedChangesError(open.treeNodes.find((n) => n.id === waiting)?.title ?? open.workspace.title);
}

/** Opens a document from where no question can be asked: when the open one cannot be left, the list says why. */
export async function openOrSay(id: string): Promise<void> {
  await openDocument(id).catch((e: unknown) => {
    if (e instanceof UnsavedChangesError) library().setError(t('「{title}」有改动还没保存，保存好才能离开', { title: e.title }));
    throw e;
  });
}

/**
 * Show a document on the canvas. Saves what is unsaved in the current one first, and refuses to leave it
 * (UnsavedChangesError) when that fails. When the user clicks several documents quickly, the last click wins
 * whichever answer arrives first. `again`: read it anew although it is open, dropping what is on the canvas.
 */
export async function openDocument(id: string, options: LeaveOptions & { again?: boolean } = {}): Promise<void> {
  const request = ++lastOpenRequest;
  if (!options.again && openDocumentId() === id) return;
  try {
    if (!options.again) await saveBeforeLeaving(options);
    const mark = importMark();
    const { snapshot } = await api.getWorkspace(id);
    if (!options.again) await saveBeforeLeaving(options); // whatever was changed on the old canvas while this one was loading
    if (request !== lastOpenRequest) return;
    canvas().loadSnapshot(snapshot);
    useCourse.setState({ open: null, suggestions: [] });
    catchUpImports(id, mark); // what an import made for it while it was being read
    useSidebarPrefs.getState().setLastDocumentId(id);
    followLinked();
    void readAway(id); // where its links to the other lectures of its course go
  } catch (e) {
    if (e instanceof UnsavedChangesError) throw e; // nothing is wrong with the document asked for, nor with the list
    if (request === lastOpenRequest) {
      library().setError(t('打不开这份文档（{cause}）', { cause: causeOf(e) }));
      await library().load().catch(() => undefined); // it may be gone; show the list as it is now
    }
    throw e;
  }
}

/**
 * Show a folder as a course: all its lectures, and what the course has itself, on one canvas (src/shared/course.ts).
 * Leaves the open document as openDocument does. `again`: read the course anew although it is open; what was changed
 * on the canvas and is not saved, or not in what was read, stays on it.
 */
export async function openCourse(folderId: string, options: LeaveOptions & { again?: boolean } = {}): Promise<void> {
  const request = ++lastOpenRequest;
  if (!options.again && openDocumentId() === courseWorkspaceId(folderId)) return;
  try {
    await saveBeforeLeaving(options);
    await library().settled(); // the server has the folder as the list shows it
    const id = courseWorkspaceId(folderId);
    const before = options.again && openDocumentId() === id ? courseOf(canvas().snapshot) : null;
    let busy = importingNow();
    let parts = await api.getCourse(folderId);
    // an import that ended while its lecture was read may have written after that
    for (let now = importingNow(); parts.lectures.some((l) => busy.has(l.workspace.id) && !now.has(l.workspace.id)); now = importingNow()) {
      busy = now;
      parts = await api.getCourse(folderId);
    }
    if (!before) await saveBeforeLeaving(options);
    if (request !== lastOpenRequest) return;
    const folder = findNode(library().nodes, folderId)?.node;
    if (folder?.kind !== 'folder') throw new Error(t('这个文件夹已经不在了'));
    const { snapshot, course } = mergeCourse(folder, parts);
    const importing = [...importingNow()].filter((x) => x in course.documents);
    const { snapshot: mine, ui } = canvas();
    const there = before && courseOf(mine);
    useCourse.setState({
      open: { course, saved: snapshot, members: membersOf(library().nodes, folderId), held: Object.fromEntries(importing.map((x) => [x, snapshot])), importing },
      suggestions: parts.suggestions,
    });
    canvas().loadSnapshot(snapshot);
    if (mine && before && there) {
      useWorkspaceStore.setState({ ui }); // what is picked and open stays so
      canvas().change((s) => carryOver({ saved: before.saved, held: there.held }, mine, s, course), { history: false });
    }
    void readAway(null);
    // it opens folded down to its lectures' chapters; read again it keeps what was opened
    if (useBranches.getState().forId !== snapshot.workspace.id) useBranches.setState({ forId: snapshot.workspace.id, shut: shutAtFirst(snapshot) });
    useSidebarPrefs.getState().setLastDocumentId(snapshot.workspace.id);
    const readAgain = (folder: string) => openCourse(folder, { again: true, discardUnsaved: true });
    followSidebar(readAgain);
    followImports(readAgain);
  } catch (e) {
    if (e instanceof UnsavedChangesError) throw e;
    if (request === lastOpenRequest) {
      library().setError(t('打不开这门课（{cause}）', { cause: causeOf(e) }));
      await library().load().catch(() => undefined);
    }
    throw e;
  }
}

/** In the open course: the lecture a section or a card is in, whose pages can be read; null for what the course has itself. */
export function lectureToRead(id: string): string | null {
  const s = canvas().snapshot;
  const open = courseOf(s);
  if (!s || !open) return null;
  const box = s.boxes.find((b) => b.id === id);
  const doc = box ? box.workspaceId : documentOfNode(s, open.course, id);
  return doc in open.course.documents && !isCourseWorkspaceId(doc) ? doc : null;
}

/** Show no document at all (the last one was deleted). */
async function closeDocument(): Promise<void> {
  lastOpenRequest += 1;
  await canvas().flushSave();
  canvas().reset();
  useCourse.setState({ open: null, suggestions: [] });
  void readAway(null);
  useSidebarPrefs.getState().setLastDocumentId(null);
}

const newest = (nodes: LibraryNode[]): Extract<LibraryNode, { kind: 'document' }> | null => {
  let best: Extract<LibraryNode, { kind: 'document' }> | null = null;
  for (const n of nodes) {
    const candidate = n.kind === 'folder' ? newest(n.children) : n;
    if (candidate && (!best || candidate.updatedAt > best.updatedAt)) best = candidate;
  }
  return best;
};

/**
 * App start: read the list, make a first document when there is none at all, and open the document that was open
 * last time (the most recently changed one when that is unknown or gone). Throws when the server cannot be reached.
 * Asked again while it is still running (React runs effects twice in development), it is the same one start: two
 * of them side by side would each find the list empty and each make a first document.
 */
export function startSession(): Promise<void> {
  starting ??= start().finally(() => {
    starting = null;
  });
  return starting;
}

let starting: Promise<void> | null = null;

async function start(): Promise<void> {
  let nodes = await library().load();
  if (documentIds(nodes).length === 0) {
    await library().createDocument(null, firstDocumentTitle());
    nodes = library().nodes;
  }
  const last = useSidebarPrefs.getState().lastDocumentId;
  // the course that was open last time, when its folder is still there
  if (last && isCourseWorkspaceId(last) && findNode(nodes, folderOfCourse(last))?.node.kind === 'folder') {
    const ok = await openCourse(folderOfCourse(last)).then(() => true, () => false);
    if (ok) return;
  }
  const target = last && documentIds(nodes).includes(last) ? last : newest(nodes)?.id;
  // A canvas the server does not know (the local draft shown when it could not be reached, or a document deleted
  // elsewhere) can never be saved: starting again replaces it.
  const open = openDocumentId();
  if (target) await openDocument(target, { discardUnsaved: open !== null && !documentIds(nodes).includes(open) });
}

/** New document at the end of a folder (null: the top level), opened right away. Returns its id. */
export async function createAndOpenDocument(parentFolderId: string | null, options: LeaveOptions = {}): Promise<string> {
  await saveBeforeLeaving(options); // before anything is made: a refused switch must not leave a new document behind
  const workspace = await library().createDocument(parentFolderId);
  await openDocument(workspace.id, options);
  return workspace.id;
}

export async function renameDocument(id: string, title: string): Promise<void> {
  const trimmed = title.trim();
  if (!trimmed) return;
  // The open canvas carries its own copy of the name and saves it with every autosave: keep the two in step.
  const open = canvas().snapshot;
  const previous = open?.workspace.id === id ? open.workspace.title : null;
  if (previous !== null) canvas().setWorkspaceTitle(trimmed);
  try {
    await library().renameDocument(id, trimmed);
  } catch (e) {
    if (previous !== null && openDocumentId() === id) canvas().setWorkspaceTitle(previous);
    throw e;
  }
}

/**
 * Before the documents in `leaving` are deleted: if one of them is open, move to the nearest document that stays
 * (the next one in the list, else the one before), or to no document when none stays. Done first, so that no
 * autosave of the open canvas can arrive after its document is gone.
 */
async function leave(leaving: string[], folders: string[] = []): Promise<void> {
  const course = courseOf(canvas().snapshot)?.course;
  if (course) {
    // a lecture that goes leaves the course when the list says it is gone; a course whose folder goes, goes with it
    if (!folders.includes(course.folderId)) return;
    const next = documentIds(library().nodes).find((id) => !leaving.includes(id));
    if (next) await openDocument(next, { discardUnsaved: true });
    else await closeDocument();
    return;
  }
  const open = openDocumentId();
  if (!open || !leaving.includes(open)) return;
  const all = documentIds(library().nodes);
  const at = all.indexOf(open);
  const stays = (id: string) => !leaving.includes(id);
  const next = all.slice(at + 1).find(stays) ?? all.slice(0, Math.max(at, 0)).reverse().find(stays);
  if (next) await openDocument(next, { discardUnsaved: true }); // what could not be saved goes with the document
  else await closeDocument();
}

export async function deleteDocument(id: string): Promise<void> {
  await leave([id]);
  await library().deleteDocument(id);
}

/** Deletes a folder with every document in it. */
export async function deleteFolder(id: string): Promise<void> {
  const folder = findNode(library().nodes, id)?.node;
  const folders = (n: LibraryNode): string[] => (n.kind === 'folder' ? [n.id, ...n.children.flatMap(folders)] : []);
  if (folder?.kind === 'folder') await leave(documentIds(folder.children), folders(folder));
  await library().deleteFolder(id);
}
