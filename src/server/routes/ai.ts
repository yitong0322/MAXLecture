// What the model makes of a document: the import (SSE), a card written again, links between the cards.
//
// SSE: `data: <IngestSseEvent JSON>\n\n` per event. Order: scan_progress* (pages that are pictures of words, read
// first) → parse_done → skeleton_ready → card_written* (its text, or
// status 'error') → card_written* (the suggestion of some) → suggestions_ready → links_ready → done. A fatal error ends
// the stream with one `error` event instead.
import type { FastifyInstance } from 'fastify';
import { routePatterns, type FindLinksResponse, type RegenerateResponse } from '../../shared/api';
import { RegenerateBodySchema } from '../../shared/schemas';
import type { IngestSseEvent } from '../../shared/types';
import type { ServerDeps } from '../deps';
import { ApiError, isApiErrorCode, parseBody, startSse } from '../http';
import { findLinks } from '../pipeline/findLinks';
import { createIngestPipeline } from '../pipeline/ingestPipeline';
import { requireGateway } from './models';

export function errorEvent(err: unknown): { type: 'error'; code: string; message: string } {
  const e = err as { code?: unknown; message?: string };
  const code = isApiErrorCode(e?.code) ? e.code : 'MODEL_ERROR';
  return { type: 'error', code, message: e?.message || 'Unknown error' };
}

export default async function aiRoutes(app: FastifyInstance, deps: ServerDeps) {
  app.post<{ Params: { id: string; sourceId: string } }>(routePatterns.ingest, async (req, reply) => {
    const { id, sourceId } = req.params;
    const gateway = requireGateway(deps);
    // fail with a plain HTTP error before switching to SSE when the request cannot start
    if (!(await deps.storage.getWorkspaceSnapshot(id))) throw new ApiError('NOT_FOUND', `Workspace ${id} not found`);
    const source = await deps.storage.getSourceDocument(sourceId);
    if (!source || source.workspaceId !== id) throw new ApiError('NOT_FOUND', `Source ${sourceId} not found in workspace ${id}`);

    const pipeline = createIngestPipeline({ storage: deps.storage, gateway, parser: deps.parser });
    const sse = startSse<IngestSseEvent>(reply);
    try {
      await pipeline.runDocumentIngest({ workspaceId: id, sourceId, onEvent: (ev) => sse.send(ev), signal: sse.signal });
    } catch (err) {
      if (!sse.signal.aborted) sse.send(errorEvent(err));
    } finally {
      sse.end();
    }
  });

  app.post<{ Params: { id: string; boxId: string } }>(routePatterns.regenerate, async (req): Promise<RegenerateResponse> => {
    const gateway = requireGateway(deps);
    const body = parseBody(RegenerateBodySchema, req.body ?? {});
    const pipeline = createIngestPipeline({ storage: deps.storage, gateway, parser: deps.parser });
    const writing = await pipeline.regenerateFoldBox({
      workspaceId: req.params.id,
      boxId: req.params.boxId,
      forceOverwrite: body.forceOverwrite,
    });
    return { writing };
  });

  app.post<{ Params: { id: string } }>(routePatterns.findLinks, async (req): Promise<FindLinksResponse> => {
    const gateway = requireGateway(deps);
    const snapshot = await deps.storage.getWorkspaceSnapshot(req.params.id);
    if (!snapshot) throw new ApiError('NOT_FOUND', `Workspace ${req.params.id} not found`);
    return { edges: await findLinks(gateway, snapshot) };
  });
}
