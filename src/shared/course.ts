// A course: a folder of the sidebar, its lectures and what the course has itself, as ONE snapshot. The views, the
// framework sidebar, search, links and undo work on it as they work on one lecture. Each lecture is a section of it
// whose id is the lecture's own; a folder in the folder (a semester's course) is one whose id is the folder's. These
// two stand for documents and are called containers. Saving takes the snapshot apart into its documents again.
// Past papers are no lectures: those of a folder stand together in a branch at its end (往年考题), the newest first, which
// is made here and saved nowhere; in a folder that has only papers, that folder is the branch.
import { isOnPage } from './cardText';
import { createWorkspace, emptySnapshot } from './factories';
import { byYear, pastPapers } from './exams';
import type { CanvasBox, CanvasEdge, KnowledgeTreeNode, LibraryFolder, LibraryNode, SourceDocument, Workspace, WorkspaceSnapshot } from './types';

const PREFIX = 'crs_';
/** The hidden document in which a folder keeps what the course has itself. */
export const courseWorkspaceId = (folderId: string): string => `${PREFIX}${folderId}`;
export const isCourseWorkspaceId = (id: string): boolean => id.startsWith(PREFIX);
export const folderOfCourse = (workspaceId: string): string => workspaceId.slice(PREFIX.length);

export interface CourseParts {
  /** What the folder and each folder in it have themselves. */
  courses: WorkspaceSnapshot[];
  lectures: WorkspaceSnapshot[];
  /** Links between cards of two different documents of the course. */
  links: CanvasEdge[];
}

/** What a link between cards of two different documents is: a link, or a suggestion of the model that is open, was
 * taken (it is a link now) or was turned down for good. */
export type FarLinkState = 'link' | 'open' | 'taken' | 'dismissed';

export interface FarLink {
  edge: CanvasEdge;
  /** The documents its two cards are in. */
  from: string;
  to: string;
  state: FarLinkState;
  /** Why the model suggests it. */
  reason?: string;
}

export interface Course {
  folderId: string;
  /** Every document whose things are in the course: its lectures, and what the course and the courses in it have
   * themselves; as they were read. */
  documents: Record<string, Workspace>;
}

const PAPERS = 'exams_';
/** Whether a section is the branch of the past papers of a folder. */
export const isPapers = (id: string): boolean => id.startsWith(PAPERS);

/** A lecture, or a past paper. */
const isDocument = (course: Course, id: string) => id in course.documents && !isCourseWorkspaceId(id);
const isSubCourse = (course: Course, id: string) => id !== course.folderId && courseWorkspaceId(id) in course.documents;

/** Whether a section of the course is a past paper. */
export const isPaper = (course: Course, id: string): boolean => isDocument(course, id) && course.documents[id].exam !== undefined;

/** A section of the course that stands for a document (a lecture, a past paper, a course of a semester) or for the past
 * papers of a folder. */
export const isContainer = (course: Course, id: string): boolean => isDocument(course, id) || isSubCourse(course, id) || isPapers(id);

/** The lecture a container stands for, or the document of a course of a semester. */
const documentOfContainer = (course: Course, id: string) => (isDocument(course, id) ? id : courseWorkspaceId(isPapers(id) ? id.slice(PAPERS.length) : id));

/** Sections one after another, the course's own put back at the places they had among the others. */
function interleave<A, B extends { order: number }>(others: A[], own: B[]): Array<A | B> {
  const out: Array<A | B> = [];
  let [i, j] = [0, 0];
  while (i < others.length || j < own.length) out.push(j < own.length && (own[j].order <= out.length || i >= others.length) ? own[j++] : others[i++]);
  return out;
}

/** A course is opened in its tree, and read a sentence for each part, the last time before an exam, until another amount
 * is chosen: one in which 通读 was never open has what every new document has there. */
const asCourse = (w: Workspace): Workspace =>
  w.views.read.viewport === null && w.views.read.level === 'full'
    ? { ...w, view: w.view === 'read' ? 'tree' : w.view, views: { ...w.views, read: { ...w.views.read, level: 'takeaway' } } }
    : w;

export function mergeCourse(folder: LibraryFolder, { courses, lectures, links }: CourseParts): { snapshot: WorkspaceSnapshot; course: Course } {
  const lectureById = new Map(lectures.map((l) => [l.workspace.id, l]));
  const courseById = new Map(courses.map((c) => [c.workspace.id, c]));
  const documents: Record<string, Workspace> = {};
  const treeNodes: KnowledgeTreeNode[] = [];
  const boxes: CanvasBox[] = [];
  const edges: CanvasEdge[] = [];
  const sources: SourceDocument[] = [];
  const ownOf = (f: LibraryFolder) => courseById.get(courseWorkspaceId(f.id)) ?? emptySnapshot(createWorkspace(f.name, courseWorkspaceId(f.id)));

  const addLecture = (l: WorkspaceSnapshot, title: string, parentId: string | null, order: number) => {
    const id = l.workspace.id;
    documents[id] = l.workspace;
    treeNodes.push({ id, workspaceId: id, parentId, title, order });
    const ids = new Set(l.treeNodes.map((n) => n.id));
    // its chapters hang on it, and so do sections whose parent is gone, which are chapters of it as well
    treeNodes.push(...l.treeNodes.map((n) => (n.parentId === null || !ids.has(n.parentId) ? { ...n, parentId: id } : n)));
    // a card outside its framework is still in the lecture
    boxes.push(...l.boxes.map((b) => (b.type === 'fold' && !(b.treeNodeId && ids.has(b.treeNodeId)) ? { ...b, treeNodeId: id } : b)));
    edges.push(...l.edges);
    sources.push(...l.sources);
  };

  const fill = (f: LibraryFolder, under: string | null) => {
    const own = ownOf(f);
    documents[own.workspace.id] = own.workspace;
    const ids = new Set(own.treeNodes.map((n) => n.id));
    const top = own.treeNodes.filter((n) => n.parentId === null || !ids.has(n.parentId)).sort((a, b) => a.order - b.order);
    const examOf = (c: LibraryNode) => (c.kind === 'document' ? lectureById.get(c.id)?.workspace.exam : undefined);
    const there = f.children.filter((c) => c.kind === 'folder' || lectureById.has(c.id));
    const papers = there.filter((c) => examOf(c)).sort((a, b) => byYear(examOf(a)!, examOf(b)!));
    const children = there.filter((c) => !examOf(c));
    if (papers.length) {
      const branch = children.length ? `${PAPERS}${f.id}` : under;
      const first = children.length ? 0 : top.length;
      if (children.length) treeNodes.push({ id: branch!, workspaceId: own.workspace.id, parentId: under, title: pastPapers(), order: children.length + top.length });
      papers.forEach((p, i) => p.kind === 'document' && addLecture(lectureById.get(p.id)!, p.title, branch, first + i));
    }
    interleave<LibraryNode, KnowledgeTreeNode>(children, top).forEach((kid, order) => {
      if (!('kind' in kid)) treeNodes.push({ ...kid, parentId: under, order });
      else if (kid.kind === 'document') addLecture(lectureById.get(kid.id)!, kid.title, under, order);
      else {
        treeNodes.push({ id: kid.id, workspaceId: courseWorkspaceId(kid.id), parentId: under, title: kid.name, order });
        fill(kid, kid.id);
      }
    });
    treeNodes.push(...own.treeNodes.filter((n) => !top.includes(n)));
    boxes.push(...own.boxes);
    edges.push(...own.edges);
  };

  fill(folder, null);
  const known = new Set(boxes.map((b) => b.id));
  edges.push(...links.filter((e) => known.has(e.sourceBoxId) && known.has(e.targetBoxId)));
  const { workspace, asked } = ownOf(folder);
  return {
    // 问答记录: the course's own, not its lectures'
    snapshot: { workspace: { ...asCourse(workspace), title: folder.name }, treeNodes, boxes, edges, sources, ...(asked ? { asked } : {}) },
    course: { folderId: folder.id, documents },
  };
}

/** The document a section belongs to: the lecture it is in, or the course; null for the top of the course. */
export function documentOfNode(s: WorkspaceSnapshot, course: Course, nodeId: string | null): string {
  return documentsOf(s, course).ofNode(nodeId);
}

/** Which document each section and each box of the course belongs to. */
function documentsOf(s: WorkspaceSnapshot, course: Course) {
  const top = courseWorkspaceId(course.folderId);
  const nodes = new Map(s.treeNodes.map((n) => [n.id, n]));
  const known = new Map<string, string>();
  const ofNode = (id: string | null): string => {
    if (id === null) return top;
    const done = known.get(id);
    if (done) return done;
    const node = nodes.get(id);
    const doc = !node ? top : isContainer(course, id) ? documentOfContainer(course, id) : ofNode(node.parentId);
    known.set(id, doc);
    return doc;
  };
  const sourceDocs = new Map(s.sources.map((x) => [x.id, x.workspaceId]));
  const kept = (doc: string) => (doc in course.documents ? doc : top);
  const boxes = new Map(s.boxes.map((b) => [b.id, b]));
  const ofBoxes = new Map<string, string>();
  const ofBox = (id: string, seen = 0): string => {
    const done = ofBoxes.get(id);
    if (done) return done;
    const b = boxes.get(id);
    let doc = top;
    if (!b || seen > 8) doc = b ? kept(b.workspaceId) : top;
    else if (b.type === 'fold') doc = b.treeNodeId && nodes.has(b.treeNodeId) ? ofNode(b.treeNodeId) : kept(b.workspaceId);
    else if (b.type === 'highlight') {
      const { quote } = b.payload;
      doc = isOnPage(quote) ? kept(sourceDocs.get(quote.sourceId) ?? b.workspaceId) : boxes.has(quote.boxId) ? ofBox(quote.boxId, seen + 1) : kept(b.workspaceId);
    } else doc = b.homeId && boxes.has(b.homeId) ? ofBox(b.homeId, seen + 1) : b.page ? kept(sourceDocs.get(b.page.sourceId) ?? b.workspaceId) : kept(b.workspaceId);
    ofBoxes.set(id, doc);
    return doc;
  };
  return { ofNode, ofBox, sourceDocs };
}

/** Everything in the document it belongs to now: what was made or moved in the course takes the lecture it is in, or
 * the course. A card of the user's own that went to another lecture lets go of the pages of the one it came from. The
 * same snapshot when nothing is out of place. */
export function settleCourse(s: WorkspaceSnapshot, course: Course): WorkspaceSnapshot {
  const { ofNode, ofBox, sourceDocs } = documentsOf(s, course);
  let changed = false;
  const treeNodes = s.treeNodes.map((n) => {
    const doc = isContainer(course, n.id) ? documentOfContainer(course, n.id) : ofNode(n.parentId);
    if (n.workspaceId === doc) return n;
    changed = true;
    return { ...n, workspaceId: doc };
  });
  const boxes = s.boxes.map((b): CanvasBox => {
    const doc = ofBox(b.id);
    const away = b.type === 'fold' && !b.payload.paragraphs.length && b.payload.sourceId !== null && sourceDocs.get(b.payload.sourceId) !== doc;
    if (b.workspaceId === doc && !away) return b;
    changed = true;
    if (!away || b.type !== 'fold') return { ...b, workspaceId: doc };
    const { pages: _pages, ...payload } = b.payload;
    return { ...b, workspaceId: doc, payload: { ...payload, sourceId: null } };
  });
  return changed ? { ...s, treeNodes, boxes } : s;
}

export interface CourseSplit {
  /** Each document of the course as it is to be saved. */
  documents: WorkspaceSnapshot[];
  /** The links between cards of two different documents. */
  links: CanvasEdge[];
}

export function splitCourse(merged: WorkspaceSnapshot, course: Course): CourseSplit {
  const s = settleCourse(merged, course);
  const top = courseWorkspaceId(course.folderId);
  const byDoc = new Map<string, WorkspaceSnapshot>(
    Object.entries(course.documents).map(([id, workspace]) => [id, { workspace: id === top ? s.workspace : workspace, treeNodes: [], boxes: [], edges: [], sources: [] }]),
  );
  const at = (doc: string) => byDoc.get(doc) ?? byDoc.get(top)!;
  const isTop = (parentId: string | null) => parentId === null || isContainer(course, parentId);
  for (const n of s.treeNodes) {
    if (isPapers(n.id)) continue;
    if (isContainer(course, n.id)) {
      const doc = at(documentOfContainer(course, n.id));
      doc.workspace = { ...doc.workspace, title: n.title };
    } else at(n.workspaceId).treeNodes.push(isTop(n.parentId) ? { ...n, parentId: null } : n);
  }
  for (const b of s.boxes) at(b.workspaceId).boxes.push(b.type === 'fold' && b.treeNodeId && isDocument(course, b.treeNodeId) ? { ...b, treeNodeId: null } : b);
  for (const x of s.sources) byDoc.get(x.workspaceId)?.sources.push(x);
  const docOfBox = new Map(s.boxes.map((b) => [b.id, b.workspaceId]));
  const links: CanvasEdge[] = [];
  for (const e of s.edges) {
    const [from, to] = [docOfBox.get(e.sourceBoxId), docOfBox.get(e.targetBoxId)];
    if (!from || !to) continue;
    if (from === to) at(from).edges.push(e.workspaceId === from ? e : { ...e, workspaceId: from });
    else links.push(e);
  }
  if (s.asked) at(top).asked = s.asked; // the lectures' are not said: they stay as they are
  return { documents: [...byDoc.values()], links };
}

/** The lectures (and courses) of the folder and of each folder in it, in the order the course has them; without its past
 * papers, which are no lectures and stand by their year. */
export function lectureOrder(s: WorkspaceSnapshot, course: Course): Array<{ folderId: string; ids: string[] }> {
  const kids = (parentId: string | null) =>
    s.treeNodes.filter((n) => n.parentId === parentId && isContainer(course, n.id) && !isPapers(n.id) && !isPaper(course, n.id)).sort((a, b) => a.order - b.order).map((n) => n.id);
  const folders = s.treeNodes.filter((n) => isSubCourse(course, n.id)).map((n) => n.id);
  return [{ folderId: course.folderId, ids: kids(null) }, ...folders.map((id) => ({ folderId: id, ids: kids(id) }))];
}

/** The lectures of the course one after another as the sidebar shows them, those of a folder in it where that is; of
 * one folder in it, where `folderId` says which. */
export function lecturesOf(s: WorkspaceSnapshot, course: Course, folderId = course.folderId): string[] {
  const inFolder = new Map(lectureOrder(s, course).map((f) => [f.folderId, f.ids]));
  const walk = (id: string): string[] => (inFolder.get(id) ?? []).flatMap((kid) => (isDocument(course, kid) ? [kid] : walk(kid)));
  return walk(folderId);
}

/** 「第 n 讲」 of every lecture, counted through the whole course. */
export function lectureNumbers(s: WorkspaceSnapshot, course: Course): Map<string, number> {
  return new Map(lecturesOf(s, course).map((id, i) => [id, i + 1]));
}

/**
 * The documents that changed from one snapshot of the course to the next, and whether a link between two of them did:
 * what is new, gone or another object, in the document it was in and in the one it is in.
 */
export function touchedDocuments(before: WorkspaceSnapshot, after: WorkspaceSnapshot, course: Course): { documents: Set<string>; links: boolean } {
  const touched = new Set<string>();
  const top = courseWorkspaceId(course.folderId);
  if (before.workspace !== after.workspace || before.asked !== after.asked) touched.add(top);
  const docOf = (n: KnowledgeTreeNode) => (isContainer(course, n.id) ? documentOfContainer(course, n.id) : n.workspaceId);
  const compare = <T extends { id: string }>(was: readonly T[], now: readonly T[], mark: (x: T) => void) => {
    if (was === now) return;
    const old = new Map(was.map((x) => [x.id, x]));
    for (const x of now) {
      const o = old.get(x.id);
      if (o === x) {
        old.delete(x.id);
        continue;
      }
      mark(x);
      if (o) mark(o);
      old.delete(x.id);
    }
    old.forEach(mark);
  };
  compare(before.treeNodes, after.treeNodes, (n) => touched.add(docOf(n)));
  compare(before.boxes, after.boxes, (b) => touched.add(b.workspaceId));
  let links = false;
  const docs = (s: WorkspaceSnapshot) => new Map(s.boxes.map((b) => [b.id, b.workspaceId]));
  const [was, now] = [docs(before), docs(after)];
  compare(before.edges, after.edges, (e) => {
    for (const d of [was, now]) {
      const [from, to] = [d.get(e.sourceBoxId), d.get(e.targetBoxId)];
      if (from && to && from !== to) links = true;
      else if (from) touched.add(from);
    }
  });
  // a card that went to another lecture takes its links along: they may now be between two lectures, or no longer
  if (!links && before.boxes !== after.boxes) links = after.edges.some((e) => was.get(e.sourceBoxId) !== now.get(e.sourceBoxId) || was.get(e.targetBoxId) !== now.get(e.targetBoxId));
  return { documents: touched, links };
}

/**
 * Whether a section, or a card outside the framework, may go under `parentId` (null: the top of the course). A lecture,
 * and a course of a semester, only changes places with those beside it. Anything else goes anywhere, but what a lecture
 * says stays in that lecture: a section goes to another document only when all its cards are the user's own. Past papers
 * stand by their year.
 */
export function mayGo(s: WorkspaceSnapshot, course: Course, id: string, parentId: string | null): boolean {
  const node = s.treeNodes.find((n) => n.id === id);
  if (isPapers(id) || isPaper(course, id) || (parentId !== null && isPapers(parentId))) return false;
  if (node && isContainer(course, id)) return parentId === node.parentId;
  const { ofNode, ofBox } = documentsOf(s, course);
  if ((node ? ofNode(id) : ofBox(id)) === ofNode(parentId)) return true;
  const under = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const n of s.treeNodes) if (n.parentId !== null && under.has(n.parentId) && !under.has(n.id)) grew = Boolean(under.add(n.id));
  }
  return s.boxes.every((b) => b.type !== 'fold' || !(under.has(b.id) || (b.treeNodeId !== null && under.has(b.treeNodeId))) || !b.payload.paragraphs.length);
}
