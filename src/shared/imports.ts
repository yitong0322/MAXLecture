// The imports the local service runs, whatever the window shows (批量导入).
// An import is one card at the top right of the canvas area: one file or page put into the
// document that was open, or a course folder, one document per lecture file, imported one after another. Each lecture
// is a job; the service runs the jobs of an import in turn, imports side by side, stores where each one is, and goes
// on with them when it starts again after the app was closed in the middle.
//
// The window follows them on one SSE stream (GET importPaths.events): `hello` with every import there is, then each
// change, and what the jobs make for the document that is open (`made`: the source, the sections and the cards to be
// written, the text of each card, the links), so that document fills as an import into it always did.
import { z } from 'zod';
import type { IngestSseEvent, LibraryNode, SourceDocument } from './types';

/** scan: reading the pages that are pictures of words (scans), only in a file that has such pages. */
export type ImportStepId = 'read' | 'scan' | 'tree' | 'fill' | 'hard' | 'links';
/** warning: over, but not all of it (some cards were not written, no links were found for them). */
export type ImportStepState = 'waiting' | 'running' | 'done' | 'warning' | 'error';

export const IMPORT_STEPS: ImportStepId[] = ['read', 'scan', 'tree', 'fill', 'hard', 'links'];

/** partial: over, with cards that were not written or links that were not found. failed: it stopped at a step. */
export type ImportJobState = 'waiting' | 'running' | 'done' | 'partial' | 'failed';

export interface ImportJob {
  id: string;
  /** The document it fills. */
  workspaceId: string;
  /** The file's name or the page's address. */
  name: string;
  sourceId: string;
  state: ImportJobState;
  steps: Record<ImportStepId, ImportStepState>;
  /** Cards written, cards there are to write, cards that could not be written. */
  filled: number;
  total: number;
  failed: number;
  /** It is a paper of questions, not a lecture: it is taken apart into them, and nothing else is written. */
  exam?: true;
  /** What stopped it (state failed). */
  error: { code: string; message: string } | null;
  /** The pages that are pictures of words, once the file is known to have some: how many are read, and the pages that could not be. */
  scan?: { done: number; total: number; failed: number[] };
}

export interface ImportBatch {
  id: string;
  /** file: one file or page into the document that was open. folder: a document for each file (a course folder). */
  kind: 'file' | 'folder';
  /** The file's name, the page's address, or the folder's name. */
  name: string;
  createdAt: string;
  /** In the order they are imported: the order the sidebar shows the documents in. */
  jobs: ImportJob[];
  /** Files that were left out because they are not of a kind an import can read, by their path in the folder. */
  skipped: string[];
}

/** The largest file the local service takes (an upload, a file of a folder). */
export const MAX_FILE_BYTES = 200 * 1024 * 1024;

export const isJobActive = (job: ImportJob): boolean => job.state === 'waiting' || job.state === 'running';
export const isBatchOver = (batch: ImportBatch): boolean => !batch.jobs.some(isJobActive);

/** What a job made for its document, to be put into it when it is open. */
export type ImportMade =
  | Extract<IngestSseEvent, { type: 'kind_known' | 'skeleton_ready' | 'card_written' | 'sections_written' | 'links_ready' }>
  | { type: 'source_ready'; source: SourceDocument };

export type ImportEvent =
  | { type: 'hello'; batches: ImportBatch[] }
  | { type: 'batch'; batch: ImportBatch }
  | { type: 'job'; batchId: string; job: ImportJob }
  | { type: 'gone'; batchId: string }
  | { type: 'made'; workspaceId: string; jobId: string; made: ImportMade }
  | { type: 'ping' };

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/** Chosen by the window, so the card it shows before the service has the import is the same card after. */
export const ImportIdSchema = z.string().regex(/^[\w-]{4,64}$/);

/** A source that was just added to a document (upload or address) is to be taken apart. */
export const ImportFileBodySchema = z.object({
  id: ImportIdSchema,
  workspaceId: z.string().min(1),
  sourceId: z.string().min(1),
  name: z.string().min(1).max(2000),
});
export type ImportFileBody = z.infer<typeof ImportFileBodySchema>;

/** What a file in a course is was told wrong: a document is a paper of questions, or a lecture, and is imported anew. */
export const ImportKindBodySchema = z.object({ id: ImportIdSchema, workspaceId: z.string().min(1), as: z.enum(['exam', 'lecture']) });
export type ImportKindBody = z.infer<typeof ImportKindBodySchema>;

/**
 * The first part of a folder import (multipart, field `plan`, JSON); the files follow as fields `file0`, `file1`, …,
 * in the order of `paths`.
 */
export const ImportFolderPlanSchema = z.object({
  id: ImportIdSchema,
  /** The folder's name, or what the card calls several files. */
  name: z.string().min(1).max(255),
  /** Make a folder of that name for the documents, at the end of `parentFolderId` (else the documents go there themselves). */
  asFolder: z.boolean(),
  /** Where they go: a folder (the open course's, for one), or the top level when null. */
  parentFolderId: z.string().nullable(),
  /** Where each file is in the dropped folder, '/' between folders. */
  paths: z.array(z.string().min(1).max(1024)).min(1).max(1000),
  /** Files that were not sent, to be listed in the card. */
  skipped: z.array(z.string().max(1024)).max(5000),
});
export type ImportFolderPlan = z.infer<typeof ImportFolderPlanSchema>;

export interface ImportBatchResponse {
  batch: ImportBatch;
}

export interface ImportFolderResponse {
  batch: ImportBatch;
  library: LibraryNode[];
  /** What was added to the sidebar, and where: the course folder, or the documents of several files. */
  placed: { parentId: string | null; node: LibraryNode }[];
}

export const importPaths = {
  events: () => '/api/imports/events',
  file: () => '/api/imports/file',
  kind: () => '/api/imports/kind',
  folder: () => '/api/imports/folder',
  retry: (batchId: string, jobId: string) => `/api/imports/${encodeURIComponent(batchId)}/jobs/${encodeURIComponent(jobId)}/retry`,
  batch: (batchId: string) => `/api/imports/${encodeURIComponent(batchId)}`,
};

export const importRoutePatterns = {
  events: '/api/imports/events',
  file: '/api/imports/file',
  kind: '/api/imports/kind',
  folder: '/api/imports/folder',
  retry: '/api/imports/:batchId/jobs/:jobId/retry',
  batch: '/api/imports/:batchId',
};
