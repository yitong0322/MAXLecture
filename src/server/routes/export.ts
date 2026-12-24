// Export API: offline single-file HTML and PDF. Contract: src/shared/api.ts.
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, resolve, sep } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { routePatterns, type ExportPdfFallbackResponse } from '../../shared/api';
import { FILTER_KINDS } from '../../shared/outline';
import { LectureViewSchema, TextLevelSchema } from '../../shared/schemas';
import type { ExportOptions } from '../../shared/types';
import type { ServerDeps } from '../deps';
import { ApiError, parseBody } from '../http';
import { drawStoredPages } from '../export/pagePictures';
import { buildOfflineHtml, buildPrintHtml, generateWorkspacePdf } from '../export/exportService';

type IdParams = { Params: { id: string } };

const ExportBodySchema = z.object({
  view: LectureViewSchema,
  level: TextLevelSchema,
  cardIds: z.array(z.string().max(200)).max(20_000).optional(),
  hidden: z.array(z.enum(FILTER_KINDS)).max(FILTER_KINDS.length).optional(),
});

/** ASCII fallback plus RFC 5987 UTF-8 name, e.g. `attachment; filename="MAXLecture-export.html"; filename*=UTF-8''…`. */
function contentDisposition(title: string, ext: string): string {
  const base = (title || 'MAXLecture').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 80) || 'MAXLecture';
  return `attachment; filename="MAXLecture-export.${ext}"; filename*=UTF-8''${encodeURIComponent(`${base}.${ext}`)}`;
}

export default async function exportRoutes(app: FastifyInstance, deps: ServerDeps) {
  const { storage } = deps;
  const dataDir = resolve(deps.dataDir ?? 'data');

  /** Read an image that lives inside the data directory; anything else (or a remote URL) is not embedded. */
  const resolveLocalAssetBase64 = async (assetPath: string): Promise<string | null> => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(assetPath) || assetPath.startsWith('//')) return null;
    const full = resolve(isAbsolute(assetPath) ? assetPath : resolve(dataDir, assetPath));
    if (!full.startsWith(dataDir + sep)) return null;
    try {
      return (await readFile(full)).toString('base64');
    } catch {
      return null;
    }
  };

  const drawPages = drawStoredPages(({ storagePath }) => {
    const file = storagePath && resolve(storagePath);
    return file && file.startsWith(join(dataDir, 'sources') + sep) ? file : null;
  });
  const extras = { localPathPrefixes: [dataDir], drawPages };

  const load = async (id: string, body: unknown, format: ExportOptions['format']) => {
    const parsed = parseBody(ExportBodySchema, body ?? {});
    const snapshot = await storage.getWorkspaceSnapshot(id);
    if (!snapshot) throw new ApiError('NOT_FOUND', `Workspace ${id} not found`);
    return { snapshot, options: { format, ...parsed } satisfies ExportOptions };
  };

  app.post<IdParams>(routePatterns.exportHtml, async (req, reply) => {
    const { snapshot, options } = await load(req.params.id, req.body, 'html');
    const html = await buildOfflineHtml(snapshot, options, resolveLocalAssetBase64, extras);
    return reply
      .header('content-type', 'text/html; charset=utf-8')
      .header('content-disposition', contentDisposition(snapshot.workspace.title, 'html'))
      .header('cache-control', 'no-store')
      .send(html);
  });

  app.post<IdParams>(routePatterns.exportPdf, async (req, reply) => {
    const { snapshot, options } = await load(req.params.id, req.body, 'pdf');
    const html = await buildPrintHtml(snapshot, options, resolveLocalAssetBase64, extras);
    const result = await generateWorkspacePdf(html);
    if (result.pdfBuffer) {
      return reply
        .header('content-type', 'application/pdf')
        .header('content-disposition', contentDisposition(snapshot.workspace.title, 'pdf'))
        .header('cache-control', 'no-store')
        .send(result.pdfBuffer);
    }
    const res: ExportPdfFallbackResponse = { printHtmlFallback: result.printHtmlFallback ?? html };
    return res;
  });
}
