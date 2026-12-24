// The open course and the sidebar say the same about its lectures: their names, their order, and which they are.
// - A lecture renamed or carried in the course is so in the sidebar; ⌘Z, a step of the course, takes it back there too.
// - One renamed or carried in the sidebar is so in the course, in every state ⌘Z goes back to: it is no step of it.
// - When a document comes into the folder or leaves it, the course is read again.
import { courseWorkspaceId, isContainer, isPaper, lectureOrder, type Course } from '../../shared/course';
import { documentIds, findNode } from '../../shared/library';
import type { KnowledgeTreeNode, LibraryNode, WorkspaceSnapshot } from '../../shared/types';
import { courseOf } from './courseState';
import { useLibraryStore } from './libraryStore';
import { useWorkspaceStore } from './workspaceStore';

const library = () => useLibraryStore.getState();
const canvas = () => useWorkspaceStore.getState();

const isSubCourse = (course: Course, id: string) => id !== course.folderId && courseWorkspaceId(id) in course.documents;

/** What the sidebar calls a lecture or a folder; null when it is not there. */
function sidebarName(nodes: LibraryNode[], id: string): string | null {
  const n = findNode(nodes, id)?.node;
  return !n ? null : n.kind === 'folder' ? n.name : n.title;
}

/** What is in a folder of the sidebar, in its order; null when it is not a folder there. */
function sidebarKids(nodes: LibraryNode[], folderId: string): string[] | null {
  const f = findNode(nodes, folderId)?.node;
  return f?.kind === 'folder' ? f.children.map((c) => c.id) : null;
}

/** Which documents and folders are in the folder of the course, as the sidebar has it now. */
export function membersOf(nodes: LibraryNode[], folderId: string): string {
  const f = findNode(nodes, folderId)?.node;
  if (f?.kind !== 'folder') return '';
  const folders = (n: LibraryNode): string[] => (n.kind === 'folder' ? [n.id, ...n.children.flatMap(folders)] : []);
  return [...documentIds(f.children), ...folders(f)].sort().join(' ');
}

/** `ids` in the slots that `among` of them have in `order`, the rest where it is. */
function inSlots(order: string[], among: Set<string>, ids: string[]): string[] {
  const queue = ids.filter((id) => among.has(id) && order.includes(id));
  return order.map((id) => (among.has(id) && queue.length ? queue.shift()! : id));
}

/** The names and the order of the course, given to the sidebar. */
function toSidebar(s: WorkspaceSnapshot, course: Course): void {
  if (findNode(library().nodes, course.folderId)?.node.kind !== 'folder') return;
  if (s.workspace.title.trim() && sidebarName(library().nodes, course.folderId) !== s.workspace.title) library().renameFolder(course.folderId, s.workspace.title);
  for (const n of s.treeNodes) {
    if (!isContainer(course, n.id) || !n.title.trim()) continue;
    const name = sidebarName(library().nodes, n.id);
    if (name === null || name === n.title) continue;
    if (isSubCourse(course, n.id)) library().renameFolder(n.id, n.title);
    else library().renameDocument(n.id, n.title).catch(() => undefined); // the list says what went wrong
  }
  for (const { folderId, ids } of lectureOrder(s, course)) {
    const kids = sidebarKids(library().nodes, folderId);
    if (!kids) continue;
    inSlots(kids, new Set(ids), ids).forEach((id, index) => {
      if (sidebarKids(library().nodes, folderId)?.[index] !== id) library().move(id, { parentId: folderId, index });
    });
  }
}

/** The course with the names and the order the sidebar has; the same snapshot when it has them already. */
export function fromSidebar(s: WorkspaceSnapshot, course: Course, nodes: LibraryNode[]): WorkspaceSnapshot {
  const named = sidebarName(nodes, course.folderId);
  let changed = false;
  let treeNodes = s.treeNodes.map((n) => {
    const name = isContainer(course, n.id) ? sidebarName(nodes, n.id) : null;
    if (name === null || name === n.title) return n;
    changed = true;
    return { ...n, title: name };
  });
  const parents = [null, ...treeNodes.filter((n) => isSubCourse(course, n.id)).map((n) => n.id)];
  for (const parentId of parents) {
    const kids = sidebarKids(nodes, parentId ?? course.folderId);
    if (!kids) continue;
    const here = treeNodes.filter((n) => n.parentId === parentId).sort((a, b) => a.order - b.order);
    const containers = new Set(here.filter((n) => isContainer(course, n.id) && !isPaper(course, n.id)).map((n) => n.id));
    const order = inSlots(here.map((n) => n.id), new Set(kids.filter((id) => containers.has(id))), kids);
    const at = new Map(order.map((id, i) => [id, i]));
    if (here.every((n) => n.order === at.get(n.id))) continue;
    changed = true;
    treeNodes = treeNodes.map((n): KnowledgeTreeNode => (n.parentId === parentId && n.order !== at.get(n.id) ? { ...n, order: at.get(n.id)! } : n));
  }
  const workspace = named !== null && named !== s.workspace.title ? { ...s.workspace, title: named } : s.workspace;
  return changed || workspace !== s.workspace ? { ...s, workspace, treeNodes } : s;
}

let following = false;

/**
 * Keep the open course and the sidebar in step from now on. `readAgain` reads the course anew (when a document came
 * into its folder or left it); it is not called again while it runs.
 */
export function followSidebar(readAgain: (folderId: string) => Promise<void>): void {
  if (following) return;
  following = true;

  useWorkspaceStore.subscribe((st, prev) => {
    const s = st.snapshot;
    const open = courseOf(s);
    if (!s || !open || s === prev.snapshot) return;
    const was = prev.snapshot;
    if (was?.workspace.id === s.workspace.id && was.treeNodes === s.treeNodes && was.workspace.title === s.workspace.title) return;
    toSidebar(s, open.course);
  });

  let reading: Promise<void> | null = null;
  let again = false;
  const read = (folderId: string) => {
    if (reading) {
      again = true;
      return;
    }
    reading = (async () => {
      do {
        again = false;
        await readAgain(folderId).catch(() => undefined); // the list says what went wrong
      } while (again && courseOf(canvas().snapshot)?.course.folderId === folderId);
    })().finally(() => {
      reading = null;
    });
  };

  useLibraryStore.subscribe((st, prev) => {
    if (st.nodes === prev.nodes) return;
    const s = canvas().snapshot;
    const open = courseOf(s);
    if (!s || !open || findNode(st.nodes, open.course.folderId)?.node.kind !== 'folder') return;
    if (membersOf(st.nodes, open.course.folderId) !== open.members) return read(open.course.folderId);
    if (fromSidebar(s, open.course, st.nodes) === s) return;
    canvas().change((x) => fromSidebar(x, open.course, library().nodes), { history: false });
  });
}
