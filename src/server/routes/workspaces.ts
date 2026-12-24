// Workspace REST API (W1). Contract: src/shared/api.ts.
import type { FastifyInstance } from 'fastify';
import {
  routePatterns,
  type CreateWorkspaceResponse,
  type GetWorkspaceResponse,
  type ListWorkspacesResponse,
  type RenameWorkspaceResponse,
  type SaveSnapshotResponse,
} from '../../shared/api';
import { CreateWorkspaceBodySchema, RenameWorkspaceBodySchema, SaveSnapshotBodySchema } from '../../shared/schemas';
import type { ServerDeps } from '../deps';
import { ApiError, parseBody } from '../http';
import { keepWritten } from '../../shared/keepWritten';
import { libraryServiceFor } from '../library/libraryService';
import { trashServiceFor } from '../library/trash';
import { addMissingFigures } from '../pipeline/figures';
import { dropRepeats } from '../pipeline/repeats';

type IdParams = { Params: { id: string } };

export default async function workspacesRoutes(app: FastifyInstance, deps: ServerDeps) {
  const { storage } = deps;
  const library = libraryServiceFor(storage);

  app.get(routePatterns.workspaces, async (): Promise<ListWorkspacesResponse> => ({ workspaces: await storage.listWorkspaces() }));

  app.post(routePatterns.workspaces, async (req, reply) => {
    const body = parseBody(CreateWorkspaceBodySchema, req.body);
    const workspace = await library.createDocument({ title: body.title, parentFolderId: body.parentFolderId });
    const snapshot = (await storage.getWorkspaceSnapshot(workspace.id))!;
    const res: CreateWorkspaceResponse = { workspace, snapshot };
    return reply.status(201).send(res);
  });

  app.get<IdParams>(routePatterns.workspace, async (req): Promise<GetWorkspaceResponse> => {
    const snapshot = await storage.getWorkspaceSnapshot(req.params.id);
    if (!snapshot) throw new ApiError('NOT_FOUND', `Workspace ${req.params.id} not found`);
    return { snapshot: await addMissingFigures(await dropRepeats(snapshot, storage), storage, deps.parser) };
  });

  app.put<IdParams>(routePatterns.snapshot, async (req): Promise<SaveSnapshotResponse> => {
    const snapshot = parseBody(SaveSnapshotBodySchema, req.body);
    if (snapshot.workspace.id !== req.params.id) {
      throw new ApiError('BAD_REQUEST', 'Snapshot workspace id does not match the URL');
    }
    const stored = await storage.getWorkspaceSnapshot(req.params.id);
    if (!stored) throw new ApiError('NOT_FOUND', `Workspace ${req.params.id} not found`);
    const saved = await storage.saveWorkspaceSnapshot(keepWritten(snapshot, stored));
    return { workspace: saved.workspace };
  });

  app.patch<IdParams>(routePatterns.workspace, async (req): Promise<RenameWorkspaceResponse> => {
    const body = parseBody(RenameWorkspaceBodySchema, req.body);
    const workspace = await storage.renameWorkspace(req.params.id, body.title);
    if (!workspace) throw new ApiError('NOT_FOUND', `Workspace ${req.params.id} not found`);
    return { workspace };
  });

  app.delete<IdParams>(routePatterns.workspace, async (req, reply) => {
    await trashServiceFor(storage).deleteDocument(req.params.id);
    deps.imports?.forget([req.params.id]); // an import into it stops
    return reply.status(204).send();
  });
}
