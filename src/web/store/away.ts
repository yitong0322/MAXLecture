// The links of a lecture opened alone to cards of the other lectures of its course, which the course keeps
// (shared/course.ts): no line can go there, so the card is tagged with where each one goes, 「→ 第 3 讲 · Gaussian filter」,
// and a press on that goes there: the other lecture opens at that card. Here they can only be followed; they are changed
// in the course, where both ends are.
import { create } from 'zustand';
import type { FarLinkView } from '../../shared/api';
import { folderOfCourse, isCourseWorkspaceId } from '../../shared/course';
import { t } from '../../shared/i18n';
import { isJobActive } from '../../shared/imports';
import { api } from '../api/client';
import { LINK_STYLES, type Tag } from '../views/links';
import { shows } from './courseState';
import { openCourse, openDocument } from './documents';
import { useImports } from './imports';
import { pickBoxes } from './picked';
import { useWorkspaceStore } from './workspaceStore';

export interface Away {
  /** The lecture they are of: the one open, once they have come. */
  forId: string | null;
  links: FarLinkView[];
}

export const useAway = create<Away>()(() => ({ forId: null, links: [] }));

/** Asked for when a lecture is opened alone; forgotten whenever anything is opened. */
export async function readAway(workspaceId: string | null): Promise<void> {
  if (useAway.getState().forId !== workspaceId) useAway.setState({ forId: null, links: [] });
  if (!workspaceId || isCourseWorkspaceId(workspaceId)) return;
  try {
    const { links } = await api.getFarLinks(workspaceId);
    if (useWorkspaceStore.getState().snapshot?.workspace.id === workspaceId) useAway.setState({ forId: workspaceId, links });
  } catch {
    // then the cards are not tagged with them: nothing else depends on it
  }
}

let following = false;
/** An import that is over may have linked a past paper to the lecture that is open alone: its links are read again. */
export function followLinked(): void {
  if (following) return;
  following = true;
  useImports.subscribe((st, prev) => {
    const id = useWorkspaceStore.getState().snapshot?.workspace.id;
    if (!id || isCourseWorkspaceId(id) || st.batches === prev.batches) return;
    const active = new Set(st.batches.flatMap((b) => b.jobs.filter(isJobActive).map((j) => j.id)));
    if (prev.batches.some((b) => b.jobs.some((j) => isJobActive(j) && !active.has(j.id)))) void readAway(id);
  });
}

/** The tags of the links, by the card of this lecture each one leaves from. */
export function awayTags(links: readonly FarLinkView[]): Map<string, Tag[]> {
  const tags = new Map<string, Tag[]>();
  for (const { edge, card, other } of links) {
    const kind = edge.relationType;
    if (kind === 'tested') continue; // said in another way (exams.ts)
    const where = other.number === null ? other.document : t('第 {n} 讲', { n: other.number });
    const tag: Tag = {
      id: edge.id,
      kind,
      label: edge.label?.trim() || LINK_STYLES[kind].label,
      way: kind === 'contrast' ? 'both' : edge.sourceBoxId === card ? 'to' : 'from',
      title: `${where} · ${other.title}`,
      cardId: other.boxId,
      away: other.workspaceId,
    };
    tags.set(card, [...(tags.get(card) ?? []), tag]);
  }
  return tags;
}

/** Opens the other lecture, or the course for a card of the course's own, at that card. */
export async function goAway(workspaceId: string, boxId: string): Promise<void> {
  try {
    if (isCourseWorkspaceId(workspaceId)) await openCourse(folderOfCourse(workspaceId));
    else await openDocument(workspaceId);
  } catch {
    return; // this one could not be left, or that one opened: the list of documents says why
  }
  const s = useWorkspaceStore.getState();
  if (!shows(s.snapshot, workspaceId)) return;
  pickBoxes([boxId]);
  s.focusBox(boxId);
}
