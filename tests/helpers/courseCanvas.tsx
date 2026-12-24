// A course on the canvas (helpers/course.ts makes its lectures), for tests of what one sees there and does with it.
import { mergeCourse } from '../../src/shared/course';
import type { CanvasEdge, LibraryFolder, WorkspaceSnapshot } from '../../src/shared/types';
import { shutAtFirst, useBranches } from '../../src/web/store/branches';
import { useCourse } from '../../src/web/store/courseState';
import { usePageShapes } from '../../src/web/store/pageShapes';
import { useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { useSidebarUi } from '../../src/web/store/sidebarUi';
import { configureWorkspaceStore } from '../../src/web/store/workspaceStore';
import { showCanvas, store } from './canvas';

/** Opens the folder as a course, as openCourse does, with nothing saved: every page 4:3. */
export async function openCourseCanvas(folder: LibraryFolder, lectures: WorkspaceSnapshot[], links: CanvasEdge[] = [], courses: WorkspaceSnapshot[] = []) {
  configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
  store().reset();
  useSidebarPrefs.setState({ open: true, width: 260, frameworkOpen: true, frameworkWidth: 260, chatOpen: false, recent: ["chat", "documents", "framework"] });
  useSidebarUi.setState({ selectedTreeNodeId: null, closedTreeNodeIds: [], renamingId: null });
  const { snapshot, course } = mergeCourse(folder, { courses, lectures, links });
  const ids = snapshot.sources.map((s) => s.id);
  usePageShapes.setState({ ratios: Object.fromEntries(ids.map((id) => [id, [0.75]])), known: Object.fromEntries(ids.map((id) => [id, true])) });
  useCourse.setState({ open: { course, saved: snapshot, members: '', held: {}, importing: [] }, suggestions: [] });
  store().loadSnapshot(snapshot);
  useBranches.setState({ forId: snapshot.workspace.id, shut: shutAtFirst(snapshot) });
  return showCanvas();
}
