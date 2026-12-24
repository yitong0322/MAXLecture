import { shows } from './courseState';
import { useWorkspaceStore } from './workspaceStore';

/** An answer belongs to the document it was asked for: now, or as soon as that one (or a course it is in) is open again. */
export const whenOpen = (workspaceId: string, act: () => void): void => when(() => shows(useWorkspaceStore.getState().snapshot, workspaceId), act);

/** The same for what only the document itself keeps, not a course it is in: now, or as soon as it is open itself. */
export const whenItself = (workspaceId: string, act: () => void): void => when(() => useWorkspaceStore.getState().snapshot?.workspace.id === workspaceId, act);

function when(isOpen: () => boolean, act: () => void): void {
  if (isOpen()) return act();
  const stop = useWorkspaceStore.subscribe(() => {
    if (!isOpen()) return;
    stop();
    queueMicrotask(act);
  });
}
