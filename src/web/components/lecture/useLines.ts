// The lines that are drawn just now: those of the view, and in the tree also those to other chapters from the name that is
// picked.
import { useMemo } from 'react';
import { useSidebarUi } from '../../store/sidebarUi';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { Item } from '../../views/layout';
import { cardsUnderName } from '../../views/folds';
import { drawLinks, linkEnds, type CardLink, type Line } from '../../views/links';
import type { Drawn } from './useDrawn';

const NONE: Line[] = [];

export interface Lines {
  lines: Line[];
  /** Whether one of its two cards is picked, or the link itself. */
  isLit(link: CardLink): boolean;
  /** The pieces of its two cards that are not picked themselves. */
  endsOf(link: CardLink): Item[];
}

export function useLines(drawn: Drawn | null, selected: ReadonlySet<string>): Lines {
  const linkId = useWorkspaceStore((s) => s.ui.link?.id);
  const sectionId = useSidebarUi((s) => (drawn?.view === 'tree' ? s.selectedTreeNodeId : null));
  return useMemo(() => {
    const name = drawn?.layout.items.find((i) => i.kind === 'label' && i.node.id === sectionId);
    const picked = new Set([...selected, ...(name?.kind === 'label' ? cardsUnderName(name.node).map((c) => c.box.id) : [])]);
    // what a question tests is shown from the question: a point asked for often would be a knot of lines
    const isLit = (l: CardLink) => l.id === linkId || picked.has(l.from) || (l.kind !== 'tested' && picked.has(l.to));
    if (!drawn) return { lines: NONE, isLit, endsOf: () => [] };
    const { view, layout, scene } = drawn;
    const at = linkEnds(view, layout);
    const endsOf = (l: CardLink) => [l.from, l.to].flatMap((id) => (picked.has(id) ? [] : [at.get(id)].filter((i) => i !== undefined)));
    const also = (l: CardLink) => isLit(l) || l.suggested !== undefined;
    return { lines: view === 'tree' && scene.links.some((l) => l.far && isLit(l)) ? drawLinks(view, layout, [...scene.links, ...scene.suggested], also) : scene.lines, isLit, endsOf };
  }, [drawn, selected, linkId, sectionId]);
}
