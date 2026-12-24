// A course: lectures made from short descriptions (helpers/lecture.ts), each with ids of its own, in a folder.
import { courseWorkspaceId } from '../../src/shared/course';
import { createWorkspace, emptySnapshot } from '../../src/shared/factories';
import type { CanvasBox, LibraryFolder, LibraryNode, WorkspaceSnapshot } from '../../src/shared/types';
import { makeLecture, type LectureInput } from './lecture';

/** A lecture with the workspace id `id`, its file `src <id>`; its sections and cards are named by their titles as in
 * makeLecture, so titles must differ between the lectures of one course. */
export function lectureOf(id: string, input: LectureInput & { title: string }): WorkspaceSnapshot {
  const made = makeLecture(input);
  const source = `src ${id}`;
  const own = <T extends { workspaceId: string }>(x: T): T => ({ ...x, workspaceId: id });
  const box = (b: CanvasBox): CanvasBox => {
    const moved = own(b) as CanvasBox;
    if (moved.type === 'fold') return { ...moved, payload: { ...moved.payload, sourceId: moved.payload.sourceId && source } };
    if (moved.type === 'highlight') {
      const { quote } = moved.payload;
      return 'sourceId' in quote ? { ...moved, payload: { ...moved.payload, quote: { ...quote, sourceId: source } } } : moved;
    }
    return moved.page ? ({ ...moved, page: { ...moved.page, sourceId: source } } as CanvasBox) : moved;
  };
  return {
    workspace: { ...made.workspace, id },
    treeNodes: made.treeNodes.map(own),
    boxes: made.boxes.map(box),
    edges: made.edges.map((e) => ({ ...own(e), id: `${id} ${e.id}` })),
    sources: made.sources.map((s) => ({ ...own(s), id: source })),
  };
}

/** What the course itself has, before anything was added to it. */
export const emptyCourse = (folderId: string, name: string): WorkspaceSnapshot => emptySnapshot(createWorkspace(name, courseWorkspaceId(folderId)));

export const folderOf = (id: string, name: string, children: LibraryNode[]): LibraryFolder => ({ kind: 'folder', id, name, children });
export const documentOf = (s: WorkspaceSnapshot): LibraryNode => ({ kind: 'document', id: s.workspace.id, title: s.workspace.title, updatedAt: s.workspace.updatedAt, ...(s.workspace.exam ? { exam: s.workspace.exam } : {}) });
