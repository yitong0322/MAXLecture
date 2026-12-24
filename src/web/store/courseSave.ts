// How the canvas is saved: a document as it is, a course into those of its documents that changed since it was saved
// last, in one request (PUT /api/courses/:folderId, all or nothing). What is held back for an import is not sent.
import { api } from '../api/client';
import { isCourseWorkspaceId, splitCourse, touchedDocuments } from '../../shared/course';
import { documentIds } from '../../shared/library';
import type { WorkspaceSnapshot } from '../../shared/types';
import { holdWith, LINKS, waitingChanges } from './courseImports';
import { courseOf, useCourse } from './courseState';
import { useLibraryStore } from './libraryStore';

/** Resolves to `waiting` when something in the snapshot is not saved yet, because an import has to be over first. */
export async function saveOpen(snapshot: WorkspaceSnapshot): Promise<unknown> {
  const open = courseOf(snapshot);
  if (!open) return api.saveSnapshot(snapshot);
  const { course, saved } = open;
  const touched = touchedDocuments(saved, snapshot, course);
  // a lecture deleted from the sidebar while the course is open is not sent: it would be made again
  const library = useLibraryStore.getState();
  const there = library.status === 'ready' ? new Set(documentIds(library.nodes)) : null;
  const kept = (id: string) => !there || there.has(id) || isCourseWorkspaceId(id);
  const held = holdWith(open, snapshot);
  const toSave = [...touched.documents].filter((id) => !(id in held) && kept(id));
  const withLinks = touched.links && !(LINKS in held);
  let heldBack: string[] = [];
  if (toSave.length || withLinks) {
    const { documents, links } = splitCourse(snapshot, course);
    const answer = await api.saveCourse(course.folderId, {
      documents: documents.filter((d) => toSave.includes(d.workspace.id)),
      ...(withLinks ? { links } : {}),
      among: Object.keys(course.documents).filter(kept),
    });
    heldBack = answer.heldBack ?? []; // an import started in them that this window has not heard of yet
  }
  const now = useCourse.getState().open;
  if (now?.course !== course) return undefined;
  const next = {
    ...now,
    saved: snapshot,
    held: { ...held, ...Object.fromEntries(heldBack.map((id) => [id, saved])), ...now.held },
    importing: [...new Set([...now.importing, ...heldBack])],
  };
  useCourse.setState({ open: next });
  return { waiting: waitingChanges(next, snapshot).length > 0 };
}
