// A course: a folder of the sidebar read and saved at once, the links between cards of two different documents, and the
// links the model suggests between lectures. Contract: src/shared/api.ts; src/shared/course.ts.
import type { FastifyInstance } from 'fastify';
import {
  routePatterns,
  type AnswerFarLinkResponse,
  type CourseResponse,
  type FarLinksResponse,
  type FarLinkView,
  type SaveCourseResponse,
  type SuggestLinksResponse,
} from '../../shared/api';
import { courseWorkspaceId, folderOfCourse, isCourseWorkspaceId } from '../../shared/course';
import { createWorkspace, emptySnapshot } from '../../shared/factories';
import { findNode } from '../../shared/library';
import { AnswerFarLinkBodySchema, SaveCourseBodySchema } from '../../shared/schemas';
import type { LibraryFolder, LibraryNode, WorkspaceSnapshot } from '../../shared/types';
import type { ServerDeps } from '../deps';
import { ApiError, parseBody } from '../http';
import { libraryServiceFor } from '../library/libraryService';
import { suggestCourseLinks } from '../pipeline/courseLinks';
import { addMissingFigures } from '../pipeline/figures';
import { dropRepeats } from '../pipeline/repeats';
import { requireGateway } from './models';

type FolderParams = { Params: { folderId: string } };

export default async function coursesRoutes(app: FastifyInstance, deps: ServerDeps) {
  const { storage } = deps;
  const library = libraryServiceFor(storage);

  /** The folder with the folders and the documents in it, in the order of the sidebar. */
  async function folderOf(folderId: string) {
    const tree = await library.getLibrary();
    const node = findNode(tree, folderId)?.node;
    if (!node || node.kind !== 'folder') throw new ApiError('NOT_FOUND', `Folder ${folderId} not found`);
    const folders: LibraryFolder[] = [];
    const documents: string[] = [];
    const walk = (n: LibraryNode) => (n.kind === 'folder' ? (folders.push(n), n.children.forEach(walk)) : documents.push(n.id));
    walk(node);
    return { node, folders, documents, among: [...documents, ...folders.map((f) => courseWorkspaceId(f.id))] };
  }

  /** Every lecture, as GET /workspaces/:id gives it. */
  async function lecturesOf(ids: string[]): Promise<WorkspaceSnapshot[]> {
    const read = await Promise.all(
      ids.map(async (id) => {
        const s = await storage.getWorkspaceSnapshot(id);
        return s && addMissingFigures(await dropRepeats(s, storage), storage, deps.parser);
      }),
    );
    return read.filter((s): s is WorkspaceSnapshot => s !== null);
  }

  app.get<FolderParams>(routePatterns.course, async (req): Promise<CourseResponse> => {
    const { folders, documents, among } = await folderOf(req.params.folderId);
    const lectures = await lecturesOf(documents);
    const courses = await Promise.all(
      folders.map(async (f) => (await storage.getWorkspaceSnapshot(courseWorkspaceId(f.id))) ?? emptySnapshot(createWorkspace(f.name, courseWorkspaceId(f.id)))),
    );
    const boxes = new Set([...lectures, ...courses].flatMap((s) => s.boxes.map((b) => b.id)));
    const all = (await storage.getFarLinks(among, 'among')).filter((l) => boxes.has(l.edge.sourceBoxId) && boxes.has(l.edge.targetBoxId));
    return { courses, lectures, links: all.filter((l) => l.state === 'link').map((l) => l.edge), suggestions: all.filter((l) => l.state === 'open') };
  });

  app.put<FolderParams>(routePatterns.course, async (req): Promise<SaveCourseResponse> => {
    const body = parseBody(SaveCourseBodySchema, req.body);
    const ours = new Set((await folderOf(req.params.folderId)).among);
    // A lecture may have left the folder while the course was open: what was changed in it is still saved, and its
    // links are still the course's. One that is gone is not made again, and what a course has itself is saved by the
    // course of that folder only.
    for (const id of new Set([...body.documents.map((d) => d.workspace.id), ...body.among])) {
      if (ours.has(id)) continue;
      if (isCourseWorkspaceId(id)) throw new ApiError('BAD_REQUEST', `${id} is not of folder ${req.params.folderId}`);
      if (!(await storage.getWorkspaceSnapshot(id))) throw new ApiError('NOT_FOUND', `Workspace ${id} not found`);
    }
    // what the course has of a lecture an import is filling is from before it: saving it would take away what it writes
    const heldBack = body.documents.map((d) => d.workspace.id).filter((id) => deps.imports?.busyWith(id));
    const documents = heldBack.length ? body.documents.filter((d) => !heldBack.includes(d.workspace.id)) : body.documents;
    // and it does not know yet what an import linked to past papers (考过): its links would take those away
    const said = new Set(body.links?.map((e) => e.id));
    const tested = !body.links || !deps.imports ? [] : (await storage.getFarLinks(body.among, 'among')).filter(({ edge, from, to, state }) =>
      state === 'link' && edge.relationType === 'tested' && !said.has(edge.id) && (deps.imports!.busyWith(from) || deps.imports!.busyWith(to)));
    const links = body.links && [...body.links, ...tested.map((l) => l.edge)];
    const workspaces = await storage.saveCourse({ ...body, documents, links });
    return heldBack.length ? { workspaces, heldBack } : { workspaces };
  });

  app.post<FolderParams>(routePatterns.suggestLinks, async (req): Promise<SuggestLinksResponse> => {
    const gateway = requireGateway(deps);
    const { node, documents, among } = await folderOf(req.params.folderId);
    const lectures = (await lecturesOf(documents)).filter((s) => !s.workspace.exam).map((snapshot) => ({ snapshot, title: snapshot.workspace.title }));
    const known = await storage.getFarLinks(among, 'among');
    const found = await suggestCourseLinks(gateway, { course: node.name, courseWorkspaceId: courseWorkspaceId(node.id), lectures, known });
    return { suggestions: await storage.suggestFarLinks(found) };
  });

  app.patch<{ Params: { linkId: string } }>(routePatterns.farLink, async (req): Promise<AnswerFarLinkResponse> => {
    const { state } = parseBody(AnswerFarLinkBodySchema, req.body);
    const link = await storage.answerFarLink(req.params.linkId, state);
    if (!link) throw new ApiError('NOT_FOUND', `Link ${req.params.linkId} not found`);
    return { link };
  });

  app.get<{ Params: { id: string } }>(routePatterns.farLinks, async (req): Promise<FarLinksResponse> => {
    const { id } = req.params;
    const own = await storage.getWorkspaceSnapshot(id);
    if (!own) throw new ApiError('NOT_FOUND', `Workspace ${id} not found`);
    const tree = await library.getLibrary();
    const read = new Map<string, Promise<WorkspaceSnapshot | null>>();
    const snapshotOf = (ws: string) => read.get(ws) ?? read.set(ws, storage.getWorkspaceSnapshot(ws)).get(ws)!;
    const mine = new Set(own.boxes.map((b) => b.id));
    const links: FarLinkView[] = [];
    for (const { edge, from, to, state } of await storage.getFarLinks([id], 'touching')) {
      if (state !== 'link') continue;
      const [card, boxId, workspaceId] = from === id ? [edge.sourceBoxId, edge.targetBoxId, to] : [edge.targetBoxId, edge.sourceBoxId, from];
      // a document in the trash is out of the sidebar, and so is the other end of its links (src/server/library/trash.ts)
      if (!inLibrary(tree, workspaceId)) continue;
      const box = (await snapshotOf(workspaceId))?.boxes.find((b) => b.id === boxId);
      if (!mine.has(card) || box?.type !== 'fold') continue;
      const { title, question } = box.payload;
      links.push({ edge, card, other: { boxId, title, ...(question ? { question } : {}), workspaceId, ...whereIs(tree, workspaceId, (await snapshotOf(workspaceId))!.workspace.title) } });
    }
    return { links };
  });
}

/** A document of the sidebar, or what a folder of it has itself. */
const inLibrary = (tree: LibraryNode[], workspaceId: string): boolean =>
  findNode(tree, isCourseWorkspaceId(workspaceId) ? folderOfCourse(workspaceId) : workspaceId)?.node.kind === (isCourseWorkspaceId(workspaceId) ? 'folder' : 'document');

/** The folder a document is in, and which lecture of that folder it is, null for a past paper; for what a course has
 * itself, its folder. */
function whereIs(tree: LibraryNode[], workspaceId: string, title: string): Pick<FarLinkView['other'], 'document' | 'folderId' | 'number'> {
  if (isCourseWorkspaceId(workspaceId)) {
    const folderId = folderOfCourse(workspaceId);
    const folder = findNode(tree, folderId)?.node;
    return { document: folder?.kind === 'folder' ? folder.name : title, folderId, number: null };
  }
  const at = findNode(tree, workspaceId);
  const parent = at?.parentId ? findNode(tree, at.parentId)?.node : undefined;
  if (!at || parent?.kind !== 'folder') return { document: title, folderId: null, number: null };
  const lectures = parent.children.filter((n) => n.kind === 'document' && !n.exam);
  return { document: title, folderId: parent.id, number: lectures.findIndex((n) => n.id === workspaceId) + 1 || null };
}
