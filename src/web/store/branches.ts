// 树状图: the names whose sections are folded away, so that a course of many lectures opens small. Nothing of it is
// saved: a course opens with the chapters of its lectures folded, a lecture with everything shown. What one is led to
// (found, picked in the framework, just made) is shown: the branches over it open.
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { isContainer, isPaper } from '../../shared/course';
import type { KnowledgeTreeNode, WorkspaceSnapshot } from '../../shared/types';
import { courseOf } from './courseState';
import { useSidebarUi } from './sidebarUi';
import { useWorkspaceStore } from './workspaceStore';

interface Branches {
  /** The document (or course) the folds are for; any other opens with none. */
  forId: string | null;
  shut: string[];
}

export const useBranches = create<Branches>()(() => ({ forId: null, shut: [] }));

const NONE: ReadonlySet<string> = new Set();

/** What is folded at first: in a course each chapter of a lecture that has sections in it, and each past paper. */
export function shutAtFirst(s: WorkspaceSnapshot): string[] {
  const open = courseOf(s);
  if (!open) return [];
  const parents = new Set(s.treeNodes.map((n) => n.parentId));
  const { course } = open;
  const isChapter = (n: KnowledgeTreeNode) => n.parentId !== null && isContainer(course, n.parentId) && !isContainer(course, n.id);
  return s.treeNodes.filter((n) => parents.has(n.id) && (isPaper(course, n.id) || isChapter(n))).map((n) => n.id);
}

const shutFor = (s: WorkspaceSnapshot | null, b: Branches): string[] => (s && b.forId === s.workspace.id ? b.shut : []);

/** The names folded in the tree that is open. */
export function useShut(): ReadonlySet<string> {
  const id = useWorkspaceStore((s) => s.snapshot?.workspace.id ?? null);
  const shut = useBranches((b) => (b.forId === id ? b.shut : null));
  useEffect(() => followWhereTo(), []);
  return useMemo(() => (shut?.length ? new Set(shut) : NONE), [shut]);
}

function setShut(s: WorkspaceSnapshot, shut: string[]): void {
  useBranches.setState({ forId: s.workspace.id, shut });
}

/** Folds a name's sections away, or shows them. */
export function toggleBranch(id: string): void {
  const s = useWorkspaceStore.getState().snapshot;
  if (!s) return;
  const shut = shutFor(s, useBranches.getState());
  setShut(s, shut.includes(id) ? shut.filter((x) => x !== id) : [...shut, id]);
}

/** Opens the branches over a section, a card or a name of the tree (`label:` and its section). */
export function reveal(id: string): void {
  const s = useWorkspaceStore.getState().snapshot;
  const shut = shutFor(s, useBranches.getState());
  if (!s || !shut.length) return;
  const nodeId = id.replace(/^(label|gist|frame):/, '');
  const nodes = new Map(s.treeNodes.map((n) => [n.id, n]));
  const box = s.boxes.find((b) => b.id === nodeId);
  const home = box?.type === 'fold' ? box.treeNodeId : nodes.has(nodeId) ? nodes.get(nodeId)!.parentId : null;
  const over = new Set<string>();
  for (let at = home ?? null, n = 0; at !== null && n < 1000; at = nodes.get(at)?.parentId ?? null, n++) over.add(at);
  // a card stands for itself by the name of its section, which is to be seen; a section by its own name
  if (box?.type === 'fold' && box.treeNodeId) over.delete(box.treeNodeId);
  const left = shut.filter((x) => !over.has(x));
  if (left.length !== shut.length) setShut(s, left);
}

let following = 0;
/** While a tree is drawn: what the canvas goes to, or the framework picks, is shown. */
function followWhereTo(): () => void {
  following += 1;
  if (following > 1) return () => void (following -= 1);
  const stops = [
    useWorkspaceStore.subscribe((st, prev) => {
      const to = st.ui.goTo;
      if (to && to !== prev.ui.goTo && (to.kind === 'box' || to.kind === 'section')) reveal(to.id);
    }),
    useSidebarUi.subscribe((st, prev) => {
      if (st.selectedTreeNodeId && st.selectedTreeNodeId !== prev.selectedTreeNodeId) reveal(st.selectedTreeNodeId);
    }),
  ];
  return () => {
    following -= 1;
    if (!following) stops.forEach((stop) => stop());
  };
}
