// The course open on the canvas, if one is: a folder of the sidebar shown as ONE snapshot of all its lectures
// (src/shared/course.ts). The canvas store holds that snapshot like any document's; this holds what makes it a course.
import { create } from 'zustand';
import { courseWorkspaceId, settleCourse, type Course, type FarLink } from '../../shared/course';
import type { WorkspaceSnapshot } from '../../shared/types';

export interface OpenCourse {
  course: Course;
  /** The snapshot as the server has it now: what changed since then is what the next save sends. */
  saved: WorkspaceSnapshot;
  /** Which documents and folders the folder had when the course was read (courseSync.membersOf). */
  members: string;
  /** What is not saved for now, each with the snapshot its changes are counted from: the lectures an import fills, and
   * what hangs together with them (courseImports.ts). */
  held: Record<string, WorkspaceSnapshot>;
  /** The lectures whose import is waited for: when it is over, the course is read again. */
  importing: string[];
}

export interface CourseState {
  open: OpenCourse | null;
  /** What the model suggests linking between two lectures of the open course, neither taken nor turned down yet. */
  suggestions: FarLink[];
}

export const useCourse = create<CourseState>()(() => ({ open: null, suggestions: [] }));

/** The open course, when `s` is its snapshot. */
export function courseOf(s: WorkspaceSnapshot | null | undefined): OpenCourse | null {
  const { open } = useCourse.getState();
  return open && s?.workspace.id === courseWorkspaceId(open.course.folderId) ? open : null;
}

/** Everything of the open course in the document it belongs to now; any other snapshot as it is. */
export function settleOpen(s: WorkspaceSnapshot): WorkspaceSnapshot {
  const open = courseOf(s);
  return open ? settleCourse(s, open.course) : s;
}

/** Whether the canvas shows the document: it is open, or a course it is in is. */
export function shows(s: WorkspaceSnapshot | null | undefined, workspaceId: string): boolean {
  if (!s) return false;
  if (s.workspace.id === workspaceId) return true;
  const open = courseOf(s);
  return open !== null && workspaceId in open.course.documents;
}
