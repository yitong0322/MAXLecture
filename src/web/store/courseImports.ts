// The open course and the imports the local service runs into its lectures.
// - The course's copy of a lecture an import is filling, or waiting to fill, is from before what the import writes
//   meanwhile: the course does not save that lecture (courseSave.ts), and the server would not either
//   (routes/courses.ts, heldBack). What is changed in it is held back, counted from the snapshot it was saved in last.
// - When such an import is over the course is read again, so that what it wrote is there; what was changed on the
//   canvas and is not saved is put on what was read, and saved with the next save. Card after card is not read again:
//   only the end of an import (and a lecture coming into the folder, courseSync.ts).
import { isContainer, type Course } from '../../shared/course';
import { isJobActive } from '../../shared/imports';
import { keepWrittenBox } from '../../shared/keepWritten';
import type { CanvasBox, WorkspaceSnapshot } from '../../shared/types';
import { courseOf, useCourse, type OpenCourse } from './courseState';
import { useImports } from './imports';
import { useWorkspaceStore } from './workspaceStore';

/** The links between two documents of the course are held back under this name, as a document is under its id. */
export const LINKS = 'links';

/** The documents an import is under way in or waiting for. */
export const importingNow = (): Set<string> =>
  new Set(
    useImports
      .getState()
      .batches.flatMap((b) => b.jobs)
      .filter(isJobActive)
      .map((j) => j.workspaceId),
  );

type Base = Pick<OpenCourse, 'saved' | 'held'>;
type Place<T> = (x: T) => string;
type Item = { id: string; workspaceId: string };

/** In which document a section, a card and a link of `s` are. */
function places(s: WorkspaceSnapshot) {
  const docs = new Map(s.boxes.map((b) => [b.id, b.workspaceId]));
  return {
    item: (x: Item) => x.workspaceId,
    edge: (e: WorkspaceSnapshot['edges'][number]) => {
      const [from, to] = [docs.get(e.sourceBoxId), docs.get(e.targetBoxId)];
      return from && from === to ? from : LINKS;
    },
  };
}

/** What changes are counted from: each document held back as it was in the snapshot it is held with, the rest as saved. */
function baseOf<T extends Item>({ saved, held }: Base, pick: (s: WorkspaceSnapshot) => readonly T[], placeIn: (s: WorkspaceSnapshot) => Place<T>): Map<string, T> {
  const out = new Map<string, T>();
  const take = (s: WorkspaceSnapshot, here: (doc: string) => boolean) => {
    const place = placeIn(s);
    for (const x of pick(s)) if (here(place(x))) out.set(x.id, x);
  };
  take(saved, (doc) => !(doc in held));
  for (const [id, s] of Object.entries(held)) take(s, (doc) => doc === id);
  return out;
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * What was changed from `base` to `mine`, put on `fresh`: an item changed there is taken (through `keep`, given the
 * one read), one made there is added, one taken away is taken away. Everything else is as it was read.
 */
function carry<T extends { id: string }>(base: Map<string, T>, mine: readonly T[], fresh: T[], keep: (m: T, f: T) => T = (m) => m): T[] {
  const now = new Set(mine.map((x) => x.id));
  const out = fresh.filter((x) => now.has(x.id) || !base.has(x.id));
  let changed = out.length !== fresh.length;
  const at = new Map(out.map((x, i) => [x.id, i]));
  for (const x of mine) {
    const was = base.get(x.id);
    if (was && same(was, x)) continue;
    const i = at.get(x.id);
    if (i !== undefined) {
      if (same(out[i], x)) continue;
      out[i] = keep(x, out[i]);
    } else if (!was) out.push(x); // made here; one changed here that is no longer there stays away
    else continue;
    changed = true;
  }
  return changed ? out : fresh;
}

/** The course read again (`fresh`) with what was changed on the canvas (`mine`) since `base`; `fresh` when nothing was. */
export function carryOver(base: Base, mine: WorkspaceSnapshot, fresh: WorkspaceSnapshot, course: Course): WorkspaceSnapshot {
  const own = <T extends Item>(all: readonly T[]) => all.filter((x) => x.workspaceId in course.documents && !isContainer(course, x.id));
  const item = () => (x: Item) => x.workspaceId;
  let treeNodes = carry(baseOf(base, (s) => own(s.treeNodes), item), own(mine.treeNodes), fresh.treeNodes);
  // `fresh` has the containers, which the sidebar names and orders; `carry` leaves them, they are in no base
  let boxes = carry<CanvasBox>(baseOf(base, (s) => own(s.boxes), item), own(mine.boxes), fresh.boxes, keepWrittenBox);
  const here = new Set(boxes.map((b) => b.id));
  const edges = carry(baseOf(base, (s) => s.edges, (s) => places(s).edge), mine.edges.filter((e) => here.has(e.sourceBoxId) && here.has(e.targetBoxId)), fresh.edges);
  // 问答记录 are written on this canvas only: those here are the newest
  if (mine.asked && !same(mine.asked, fresh.asked)) fresh = { ...fresh, asked: mine.asked };
  if (treeNodes === fresh.treeNodes && boxes === fresh.boxes && edges === fresh.edges) return fresh;
  // what the import put under a section that was taken away meanwhile goes to its lecture
  const sections = new Set(treeNodes.map((n) => n.id));
  const top = (doc: string) => (sections.has(doc) ? doc : null);
  treeNodes = treeNodes.map((n) => (n.parentId === null || sections.has(n.parentId) ? n : { ...n, parentId: top(n.workspaceId) }));
  boxes = boxes.map((b) => (b.type !== 'fold' || !b.treeNodeId || sections.has(b.treeNodeId) ? b : { ...b, treeNodeId: top(b.workspaceId) }));
  return { ...fresh, treeNodes, boxes, edges: edges.filter((e) => here.has(e.sourceBoxId) && here.has(e.targetBoxId)) };
}

/** The documents held back in which something was changed, so that it is saved nowhere yet. */
export function waitingChanges(open: OpenCourse, mine: WorkspaceSnapshot): string[] {
  const waiting = new Set<string>();
  const compare = <T extends Item>(pick: (s: WorkspaceSnapshot) => readonly T[], placeIn: (s: WorkspaceSnapshot) => Place<T>) => {
    const was = baseOf(open, pick, placeIn);
    const now = new Map(pick(mine).map((x) => [x.id, x]));
    for (const x of now.values()) if (!same(was.get(x.id), x)) waiting.add(placeIn(mine)(x));
    for (const [id, s] of Object.entries(open.held)) for (const x of pick(s)) if (placeIn(s)(x) === id && !now.has(x.id)) waiting.add(id);
  };
  if (!Object.keys(open.held).length) return [];
  compare((s) => s.treeNodes.filter((n) => !isContainer(open.course, n.id)), (s) => places(s).item);
  compare((s) => s.boxes, (s) => places(s).item);
  const edge = new Map<WorkspaceSnapshot, Place<WorkspaceSnapshot['edges'][number]>>();
  compare((s) => s.edges, (s) => edge.get(s) ?? (edge.set(s, places(s).edge), edge.get(s)!));
  return [...waiting].filter((id) => id in open.held);
}

/**
 * What is held back once `mine` is about to be saved: besides what is already, a document something went to from one
 * held back, or came from (a card carried over would be in both, or in neither), and the links when one of them goes
 * to a card the server does not have yet.
 */
export function holdWith(open: OpenCourse, mine: WorkspaceSnapshot): Record<string, WorkspaceSnapshot> {
  const held = { ...open.held };
  if (!Object.keys(held).length) return held;
  const moved: [string, string][] = [];
  const note = (was: readonly Item[], now: readonly Item[]) => {
    const before = new Map(was.map((x) => [x.id, x.workspaceId]));
    for (const x of now) {
      const from = before.get(x.id);
      if (from && from !== x.workspaceId) moved.push([from, x.workspaceId]);
    }
  };
  note(open.saved.treeNodes, mine.treeNodes);
  note(open.saved.boxes, mine.boxes);
  for (let more = true; more; ) {
    more = false;
    for (const [a, b] of moved) {
      if (a in held === b in held) continue;
      held[a in held ? b : a] = open.saved;
      more = true;
    }
  }
  const unknown = new Set(mine.boxes.filter((b) => b.workspaceId in held && !held[b.workspaceId].boxes.some((x) => x.id === b.id)).map((b) => b.id));
  const { edge } = places(mine);
  if (unknown.size && !(LINKS in held) && mine.edges.some((e) => (unknown.has(e.sourceBoxId) || unknown.has(e.targetBoxId)) && edge(e) === LINKS)) held[LINKS] = open.saved;
  return held;
}

let following = false;

/** Reads the open course again when an import into one of its lectures is over; once, whatever it is told meanwhile. */
export function followImports(readAgain: (folderId: string) => Promise<void>): void {
  if (following) return;
  following = true;
  let reading = false;
  useImports.subscribe((st, prev) => {
    const open = courseOf(useWorkspaceStore.getState().snapshot);
    if (!open || st.batches === prev.batches) return;
    const active = importingNow();
    const now = [...active].filter((id) => id in open.course.documents);
    const more = now.filter((id) => !open.importing.includes(id));
    if (more.length) {
      const held = { ...open.held };
      for (const id of more) held[id] ??= open.saved;
      useCourse.setState({ open: { ...open, held, importing: [...open.importing, ...more] } });
    }
    // one heard of only now that it is over (the connection was lost meanwhile) counts as well
    const known = new Set(prev.batches.flatMap((b) => b.jobs.map((j) => j.id)));
    const late = st.batches.some((b) => b.jobs.some((j) => !known.has(j.id) && !isJobActive(j) && j.workspaceId in open.course.documents));
    if (reading || !(late || open.importing.some((id) => !active.has(id)))) return; // openCourse itself reads once more when one ends while it reads
    reading = true;
    void readAgain(open.course.folderId)
      .catch(() => undefined) // the list says what went wrong
      .finally(() => (reading = false));
  });
}
