// Whether the knowledge framework is shown, second on the left. The tree is the same once more, so beside it the sidebar is away
// until one asks for it; how it is beside the other views is remembered on this computer.
import { useSidebarPrefs } from './sidebarPrefs';
import { useWorkspaceStore, type WorkspaceState } from './workspaceStore';

const besideTree = ({ snapshot, ui }: WorkspaceState): boolean | null => (snapshot?.workspace.view === 'tree' ? ui.frameworkInTree : null);

export function useFrameworkShown(): boolean {
  const here = useWorkspaceStore(besideTree);
  const elsewhere = useSidebarPrefs((s) => s.frameworkOpen);
  return here ?? elsewhere;
}

export const isFrameworkShown = (): boolean => besideTree(useWorkspaceStore.getState()) ?? useSidebarPrefs.getState().frameworkOpen;

export function showFramework(open: boolean): void {
  const canvas = useWorkspaceStore.getState();
  if (besideTree(canvas) === null) useSidebarPrefs.getState().setFrameworkOpen(open);
  else {
    canvas.setFrameworkInTree(open);
    if (open) useSidebarPrefs.getState().bump('framework');
  }
}
