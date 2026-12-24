// The course endpoints, for web tests that mock src/web/api/client, over a fake library server (fakeLibraryServer.ts):
// a course is read from its documents there, and saved into them.
import type { Mock } from 'vitest';
import type { SaveCourseRequest } from '../../src/shared/api';
import { courseWorkspaceId, isCourseWorkspaceId, type FarLink } from '../../src/shared/course';
import { createWorkspace, emptySnapshot } from '../../src/shared/factories';
import { findNode } from '../../src/shared/library';
import type { LibraryFolder, LibraryNode, WorkspaceSnapshot } from '../../src/shared/types';
import type { FakeLibraryServer } from './fakeLibraryServer';

export interface FakeCourseServer {
  /** What each folder has itself, by courseWorkspaceId. */
  courses: Map<string, WorkspaceSnapshot>;
  far: FarLink[];
}

type Mocks = Record<string, Mock>;

export function installFakeCourseServer(api: unknown, library: FakeLibraryServer): FakeCourseServer {
  const mocks = api as Mocks;
  const courses = new Map<string, WorkspaceSnapshot>();
  let far: FarLink[] = [];
  const state: FakeCourseServer = { courses, get far() { return far; } } as FakeCourseServer;
  const inFolder = (folderId: string) => {
    const node = findNode(library.library(), folderId)?.node;
    if (!node || node.kind !== 'folder') throw Object.assign(new Error(`Folder ${folderId} not found`), { status: 404, code: 'NOT_FOUND' });
    const folders: LibraryFolder[] = [];
    const documents: string[] = [];
    const walk = (n: LibraryNode) => (n.kind === 'folder' ? (folders.push(n), n.children.forEach(walk)) : documents.push(n.id));
    walk(node);
    return { folders, documents, among: new Set([...documents, ...folders.map((f) => courseWorkspaceId(f.id))]) };
  };
  const docOf = (boxId: string) =>
    [...library.snapshots.values(), ...courses.values()].find((s) => s.boxes.some((b) => b.id === boxId))?.workspace.id;

  mocks.getCourse?.mockImplementation(async (folderId: string) => {
    const { folders, documents, among } = inFolder(folderId);
    const between = far.filter((l) => among.has(l.from) && among.has(l.to));
    return structuredClone({
      courses: folders.map((f) => courses.get(courseWorkspaceId(f.id)) ?? emptySnapshot(createWorkspace(f.name, courseWorkspaceId(f.id)))),
      lectures: documents.flatMap((id) => library.snapshots.get(id) ?? []),
      links: between.filter((l) => l.state === 'link').map((l) => l.edge),
      suggestions: between.filter((l) => l.state === 'open'),
    });
  });
  mocks.saveCourse?.mockImplementation(async (folderId: string, body: SaveCourseRequest) => {
    const { among } = inFolder(folderId);
    const stranger = [...body.documents.map((d) => d.workspace.id), ...body.among].find((id) => !among.has(id));
    if (stranger) throw Object.assign(new Error(`${stranger} is not in the folder`), { status: 400, code: 'BAD_REQUEST' });
    for (const d of body.documents) (isCourseWorkspaceId(d.workspace.id) ? courses : library.snapshots).set(d.workspace.id, structuredClone(d));
    if (body.links) {
      const ids = new Set(body.among);
      far = far.filter((l) => !(l.state === 'link' && ids.has(l.from) && ids.has(l.to)));
      for (const edge of body.links) {
        const [from, to] = [docOf(edge.sourceBoxId), docOf(edge.targetBoxId)];
        if (from && to && from !== to) far.push({ edge: structuredClone(edge), from, to, state: 'link' });
      }
    }
    return { workspaces: body.documents.map((d) => d.workspace) };
  });
  mocks.answerFarLink?.mockImplementation(async (id: string, answer: 'taken' | 'dismissed') => {
    const link = far.find((l) => l.edge.id === id);
    if (!link) throw Object.assign(new Error(`Link ${id} not found`), { status: 404, code: 'NOT_FOUND' });
    link.state = answer;
    return { link: structuredClone(link) };
  });
  // as the server tells them (routes/courses.ts): the links of a document to cards of others, with where each one goes
  mocks.getFarLinks?.mockImplementation(async (id: string) => {
    const nodes = library.library();
    const links = far.filter((l) => l.state === 'link' && (l.from === id || l.to === id));
    return structuredClone({
      links: links.map(({ edge, from, to }) => {
        const [card, boxId, workspaceId] = from === id ? [edge.sourceBoxId, edge.targetBoxId, to] : [edge.targetBoxId, edge.sourceBoxId, from];
        const snapshot = isCourseWorkspaceId(workspaceId) ? courses.get(workspaceId) : library.snapshots.get(workspaceId);
        const box = snapshot?.boxes.find((b) => b.id === boxId);
        const found = isCourseWorkspaceId(workspaceId) ? null : findNode(nodes, workspaceId);
        const folderId = isCourseWorkspaceId(workspaceId) ? workspaceId.slice('crs_'.length) : (found?.parentId ?? null);
        const siblings = folderId ? ((findNode(nodes, folderId)?.node as LibraryFolder).children.filter((n) => n.kind === 'document').map((n) => n.id)) : [];
        const document = found ? (found.node as { title: string }).title : ((findNode(nodes, folderId!)?.node as LibraryFolder | undefined)?.name ?? '');
        return { edge, card, other: { boxId, title: box && 'title' in box.payload ? box.payload.title : '', workspaceId, document, folderId, number: found ? siblings.indexOf(workspaceId) + 1 : null } };
      }),
    });
  });
  return state;
}
