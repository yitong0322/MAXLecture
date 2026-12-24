// REST/SSE contract between the web app and the server. Both sides import from here.
//
// Conventions
// - All JSON. Errors are returned as `ApiErrorBody` with the HTTP status listed per endpoint.
// - SSE endpoints are POST requests answered with `content-type: text/event-stream`; every event is one
//   line `data: <JSON>\n\n` whose JSON is the endpoint's event type. The stream ends after a `done` or `error` event.
// - Source of truth: the web store owns the canvas and saves it with PUT /snapshot (debounced). Server-side AI work
//   (ingest, regenerate) writes to storage AND returns/streams what it wrote; the web must apply all of that to its
//   store so the next snapshot save keeps it. Before calling qa/interactive endpoints, the web flushes any
//   pending snapshot save so the server reads the latest canvas.
import type { z } from 'zod';
import type { AskStreamBodySchema, ChatStreamBodySchema } from './askSchemas';
import type {
  CanvasEdge,
  CardWriting,
  ExamQuestion,
  ExportOptions,
  IngestSseEvent,
  LibraryNode,
  ModelProviderStatus,
  ModelSettings,
  ModelTier,
  ProviderId,
  ReadLine,
  SourceDocument,
  TextStreamEvent,
  Workspace,
  WorkspaceSnapshot,
} from './types';
import type { CourseParts, FarLink } from './course';
import type { BackupInfo, BackupPlace, TrashItem } from './safety';
import type {
  AnswerFarLinkBodySchema,
  CreateWorkspaceBodySchema,
  InteractiveGenerateBodySchema,
  InteractiveReviseBodySchema,
  ModelTestBodySchema,
  QaStreamBodySchema,
  RegenerateBodySchema,
  RenameWorkspaceBodySchema,
  SaveCourseBodySchema,
  SaveLibraryBodySchema,
  SourceUrlBodySchema,
  UpdateModelSettingsBodySchema,
} from './schemas';

export const API_PORT = 3020;
export const API_HOST = '127.0.0.1';

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type ApiErrorCode =
  | 'BAD_REQUEST' // 400, body failed validation
  | 'FORBIDDEN' // 403, desktop app: the request did not come from the app's own window
  | 'NOT_FOUND' // 404
  | 'NOT_IMPLEMENTED' // 501, placeholder routes
  | 'EMPTY_OR_SCANNED_DOCUMENT' // 422, PDF without a text layer, or empty document
  | 'UNSUPPORTED_FORMAT' // 415
  | 'FETCH_FAILED' // 502, URL could not be fetched
  | 'USER_EDITED_PROTECTED' // 409, FoldBox was edited by the user and forceOverwrite was not set
  | 'NO_MODEL_CONFIGURED' // 412, no provider is set for the requested tier
  | 'MODEL_ERROR' // 502, provider call failed
  | 'IMAGES_UNSUPPORTED' // 422, pictures were sent to an account that takes none
  | 'INVALID_MODEL_JSON' // 502, model output failed schema validation
  | 'BUSY' // 409, a backup or a restore is under way
  | 'BACKUP_DAMAGED' // 422, a backup that cannot be restored (a file missing or unreadable)
  | 'RESTORING' // 503, data cannot change while a backup is being restored
  | 'INTERNAL'; // 500

export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string; details?: unknown };
}

export const API_ERROR_STATUS: Record<ApiErrorCode, number> = {
  BAD_REQUEST: 400,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  NOT_IMPLEMENTED: 501,
  EMPTY_OR_SCANNED_DOCUMENT: 422,
  UNSUPPORTED_FORMAT: 415,
  FETCH_FAILED: 502,
  USER_EDITED_PROTECTED: 409,
  NO_MODEL_CONFIGURED: 412,
  MODEL_ERROR: 502,
  IMAGES_UNSUPPORTED: 422,
  INVALID_MODEL_JSON: 502,
  BUSY: 409,
  BACKUP_DAMAGED: 422,
  RESTORING: 503,
  INTERNAL: 500,
};

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

export const apiPaths = {
  workspaces: () => '/api/workspaces',
  workspace: (id: string) => `/api/workspaces/${encodeURIComponent(id)}`,
  snapshot: (id: string) => `/api/workspaces/${encodeURIComponent(id)}/snapshot`,
  library: () => '/api/library',
  libraryFolder: (folderId: string) => `/api/library/folders/${encodeURIComponent(folderId)}`,
  trash: () => '/api/library/trash',
  trashRestore: (itemId: string) => `/api/library/trash/${encodeURIComponent(itemId)}/restore`,
  backups: () => '/api/backups',
  backupRestore: (backupId: string) => `/api/backups/${encodeURIComponent(backupId)}/restore`,
  sourceUpload: (id: string) => `/api/workspaces/${encodeURIComponent(id)}/sources/upload`,
  sourceUrl: (id: string) => `/api/workspaces/${encodeURIComponent(id)}/sources/url`,
  sourceRaw: (sourceId: string) => `/api/sources/${encodeURIComponent(sourceId)}/raw`,
  sourceSlide: (sourceId: string, n: number) => `/api/sources/${encodeURIComponent(sourceId)}/slides/${n}`,
  sourceMedia: (sourceId: string, name: string) => `/api/sources/${encodeURIComponent(sourceId)}/media/${encodeURIComponent(name)}`,
  sourceWords: (sourceId: string, n: number) => `/api/sources/${encodeURIComponent(sourceId)}/words/${n}`,
  modelStatus: () => '/api/models/status',
  modelSettings: () => '/api/models/settings',
  modelTest: () => '/api/models/test',
  settings: () => '/api/settings',
  ingest: (id: string, sourceId: string) =>
    `/api/workspaces/${encodeURIComponent(id)}/ingest/${encodeURIComponent(sourceId)}`,
  regenerate: (id: string, boxId: string) =>
    `/api/workspaces/${encodeURIComponent(id)}/boxes/${encodeURIComponent(boxId)}/regenerate`,
  findLinks: (id: string) => `/api/workspaces/${encodeURIComponent(id)}/links/find`,
  qaStream: (id: string) => `/api/workspaces/${encodeURIComponent(id)}/qa/stream`,
  askStream: () => '/api/ask/stream',
  chatStream: () => '/api/chat/stream',
  chatFiles: (workspaceId: string) => `/api/workspaces/${encodeURIComponent(workspaceId)}/chat-files`,
  chatFile: (workspaceId: string, fileId: string) => `/api/workspaces/${encodeURIComponent(workspaceId)}/chat-files/${encodeURIComponent(fileId)}`,
  interactiveGenerate: (id: string) => `/api/workspaces/${encodeURIComponent(id)}/interactive/generate`,
  interactiveRevise: (id: string) => `/api/workspaces/${encodeURIComponent(id)}/interactive/revise`,
  exportHtml: (id: string) => `/api/workspaces/${encodeURIComponent(id)}/export/html`,
  exportPdf: (id: string) => `/api/workspaces/${encodeURIComponent(id)}/export/pdf`,
  course: (folderId: string) => `/api/courses/${encodeURIComponent(folderId)}`,
  suggestLinks: (folderId: string) => `/api/courses/${encodeURIComponent(folderId)}/links/suggest`,
  farLinks: (id: string) => `/api/workspaces/${encodeURIComponent(id)}/far-links`,
  farLink: (linkId: string) => `/api/far-links/${encodeURIComponent(linkId)}`,
} as const;

/** Fastify route patterns matching apiPaths (for the server). */
export const routePatterns = {
  workspaces: '/api/workspaces',
  workspace: '/api/workspaces/:id',
  snapshot: '/api/workspaces/:id/snapshot',
  library: '/api/library',
  libraryFolder: '/api/library/folders/:folderId',
  trash: '/api/library/trash',
  trashRestore: '/api/library/trash/:itemId/restore',
  backups: '/api/backups',
  backupRestore: '/api/backups/:backupId/restore',
  sourceUpload: '/api/workspaces/:id/sources/upload',
  sourceUrl: '/api/workspaces/:id/sources/url',
  sourceRaw: '/api/sources/:sourceId/raw',
  sourceSlide: '/api/sources/:sourceId/slides/:n',
  sourceMedia: '/api/sources/:sourceId/media/:name',
  sourceWords: '/api/sources/:sourceId/words/:n',
  modelStatus: '/api/models/status',
  modelSettings: '/api/models/settings',
  modelTest: '/api/models/test',
  settings: '/api/settings',
  ingest: '/api/workspaces/:id/ingest/:sourceId',
  regenerate: '/api/workspaces/:id/boxes/:boxId/regenerate',
  findLinks: '/api/workspaces/:id/links/find',
  qaStream: '/api/workspaces/:id/qa/stream',
  askStream: '/api/ask/stream',
  chatStream: '/api/chat/stream',
  chatFiles: '/api/workspaces/:id/chat-files',
  chatFile: '/api/workspaces/:id/chat-files/:fileId',
  interactiveGenerate: '/api/workspaces/:id/interactive/generate',
  interactiveRevise: '/api/workspaces/:id/interactive/revise',
  exportHtml: '/api/workspaces/:id/export/html',
  exportPdf: '/api/workspaces/:id/export/pdf',
  course: '/api/courses/:folderId',
  suggestLinks: '/api/courses/:folderId/links/suggest',
  farLinks: '/api/workspaces/:id/far-links',
  farLink: '/api/far-links/:linkId',
} as const;

// ---------------------------------------------------------------------------
// Request / response types per endpoint
// ---------------------------------------------------------------------------

// GET /api/workspaces → 200
export interface ListWorkspacesResponse { workspaces: Workspace[] }
// POST /api/workspaces → 201
export type CreateWorkspaceRequest = z.infer<typeof CreateWorkspaceBodySchema>;
export interface CreateWorkspaceResponse { workspace: Workspace; snapshot: WorkspaceSnapshot }
// GET /api/workspaces/:id → 200 | 404
export interface GetWorkspaceResponse { snapshot: WorkspaceSnapshot }
// PUT /api/workspaces/:id/snapshot (body: WorkspaceSnapshot) → 200 | 400 | 404
export type SaveSnapshotRequest = WorkspaceSnapshot;
export interface SaveSnapshotResponse { workspace: Workspace } // updatedAt refreshed
// PATCH /api/workspaces/:id (rename) → 200 | 400 | 404
export type RenameWorkspaceRequest = z.infer<typeof RenameWorkspaceBodySchema>;
export interface RenameWorkspaceResponse { workspace: Workspace } // updatedAt refreshed
// DELETE /api/workspaces/:id → 204. Into the trash (below); a document that does not exist or is in it already: 204 too.

// The document sidebar: folders and documents (= workspaces) in the order the user arranged them. Folders exist
// only in this tree. The server keeps it complete whatever it is sent: every workspace appears exactly once
// (one left out comes back at the end of the top level; unknown or repeated ones are dropped).
// GET /api/library → 200
export interface LibraryResponse { library: LibraryNode[] }
// PUT /api/library (the whole arrangement) → 200 with the tree as it was saved | 400
export type SaveLibraryRequest = z.infer<typeof SaveLibraryBodySchema>;
// DELETE /api/library/folders/:folderId → 200 | 404. Puts the folder and every document in it, at any depth, in the trash.
export interface DeleteFolderResponse { library: LibraryNode[]; deletedWorkspaceIds: string[] }

// The trash (src/server/library/trash.ts): what was deleted waits there TRASH_DAYS days, then goes for good.
// GET /api/library/trash → 200, most recently deleted first
export interface TrashResponse { items: TrashItem[] }
// POST /api/library/trash/:itemId/restore → 200 | 404. Back where it was: its folder at its place; the end of the top
// level when that folder is gone.
export interface RestoreTrashResponse { library: LibraryNode[]; items: TrashItem[] }
// DELETE /api/library/trash → 200 TrashResponse (empty): everything in it goes for good.

// Backups (src/server/backup/): one a day, kept 7 days one a day and 4 weeks one a week.
// GET /api/backups → 200
export interface BackupsResponse {
  place: BackupPlace;
  backups: BackupInfo[];
  /** A backup or a restore is under way. */
  busy: boolean;
  /** The last backup that failed, when it failed after the newest one that worked. */
  failed: { at: string; message: string; /** The system's error code, such as ENOSPC, when there is one. */ code?: string } | null;
  /** What all the backups take together (each imported file counts once). */
  totalBytes: number;
}
// POST /api/backups (立即备份) → 201 { backup } | 409 BUSY | 500
export interface CreateBackupResponse { backup: BackupInfo }
// POST /api/backups/:backupId/restore → 200 | 404 | 409 BUSY | 422 BACKUP_DAMAGED. The state just before is backed up
// first (`safety`); the window reloads after it. While a restore runs, every other request that changes data gets 503 RESTORING.
export interface RestoreBackupResponse { restored: BackupInfo; safety: BackupInfo }

// POST /api/workspaces/:id/sources/upload (multipart/form-data, field "file") → 201 | 415 | 422
// POST /api/workspaces/:id/sources/url (JSON) → 201 | 422 | 502
export type SourceUrlRequest = z.infer<typeof SourceUrlBodySchema>;
// POST /api/workspaces/:id/chat-files (multipart "file") → 201 | 400 (too big) | 404 | 415; GET …/:fileId → the file;
// DELETE …/:fileId → 204
export interface ChatFileResponse { attachment: import('./ask').ChatAttachment }
export interface SourceCreatedResponse {
  source: SourceDocument;
  paragraphCount: number;
  pageCount: number | null;
}
// GET /api/sources/:sourceId/raw → 200 streamed original file (content-type from SourceDocument.mimeType) | 404
// GET /api/sources/:sourceId/words/:n → 200 the lines read on page n, a picture of words ([] for any other page) | 404
export interface SourceWordsResponse { lines: ReadLine[] }

// GET /api/models/status(?fresh=1: look for the apps and their sign-ins again now) → 200
export interface ModelStatusResponse { providers: ModelProviderStatus[]; settings: ModelSettings } // API keys shortened
// PUT /api/models/settings → 200 | 400
export type UpdateModelSettingsRequest = z.infer<typeof UpdateModelSettingsBodySchema>;
export interface UpdateModelSettingsResponse { settings: ModelSettings }
// POST /api/models/test → 200 | 412 | 502
export type ModelTestRequest = z.input<typeof ModelTestBodySchema>;
export interface ModelTestResponse { ok: true; text: string; provider: ProviderId; model: string; tier: ModelTier }

// POST /api/workspaces/:id/ingest/:sourceId → SSE of IngestSseEvent
export type IngestEvent = IngestSseEvent;
// POST /api/workspaces/:id/boxes/:boxId/regenerate → 200 | 404 | 409 USER_EDITED_PROTECTED
export type RegenerateRequest = z.infer<typeof RegenerateBodySchema>;
export interface RegenerateResponse { writing: CardWriting }
// POST /api/workspaces/:id/links/find → 200 | 404 | 412 | 502 (strong tier)
// New links between cards that have none, found by the model. The server does not save them; the web adds them.
export interface FindLinksResponse { edges: CanvasEdge[] }

// A course: a folder of the sidebar with every document in it, at any depth (src/shared/course.ts).
// GET /api/courses/:folderId → 200 | 404. What each folder has itself (an empty one when it has nothing yet), every
// lecture, the links between cards of two different documents of these, and the open suggestions among them.
export interface CourseResponse extends CourseParts { suggestions: FarLink[] }
// PUT /api/courses/:folderId → 200 | 400 (a document that is not in the folder) | 404. All of it is saved, or none.
export type SaveCourseRequest = z.infer<typeof SaveCourseBodySchema>;
/** heldBack: documents that were left out, an import being under way in them or waiting for them (imports/importQueue.ts). */
export interface SaveCourseResponse { workspaces: Workspace[]; heldBack?: string[] }
// POST /api/courses/:folderId/links/suggest → 200 | 404 | 412 | 502 (strong tier). The model reads the cards lecture by
// lecture; what it finds between two lectures is kept as open suggestions, never a pair that is linked, or was
// suggested or turned down before.
export interface SuggestLinksResponse { suggestions: FarLink[] }
// PATCH /api/far-links/:linkId (a suggestion: taken or dismissed) → 200 | 400 | 404
export type AnswerFarLinkRequest = z.infer<typeof AnswerFarLinkBodySchema>;
export interface AnswerFarLinkResponse { link: FarLink }
// GET /api/workspaces/:id/far-links → 200. The links of one document to cards of others, with where each one goes.
export interface FarLinkView {
  edge: CanvasEdge;
  /** The card of this document. */
  card: string;
  other: {
    boxId: string;
    title: string;
    workspaceId: string;
    /** The title of that document, or the name of the folder when the card is one of a course's own. */
    document: string;
    folderId: string | null;
    /** Where a question of a past paper is from. */
    question?: ExamQuestion;
    /** Which lecture of its folder it is, counted from 1; null for a course's own card and in a past paper. */
    number: number | null;
  };
}
export interface FarLinksResponse { links: FarLinkView[] }

// POST /api/workspaces/:id/qa/stream → SSE of QaStreamEvent (strong tier).
// The server does not save the QABox; the web appends the question and the final answer to the box itself.
export type QaStreamRequest = z.infer<typeof QaStreamBodySchema>;
export type QaStreamEvent = TextStreamEvent;

// POST /api/ask/stream → 400 | 404 | 412, or SSE of AskStreamEvent (问 AI: picking? excerpts delta* done, or error).
// The server keeps nothing; the web keeps the question and its answer with the lecture (snapshot.asked).
export type AskStreamRequest = z.infer<typeof AskStreamBodySchema>;

// POST /api/chat/stream → 400 | 404 | 412, or SSE of ChatStreamEvent: a question is answered as above; a message that asks
// to change the canvas gets editing, then edit{reply, ops, refused}, then done (the web does the ops, shared/edits.ts).
export type ChatStreamRequest = z.infer<typeof ChatStreamBodySchema>;

// POST /api/workspaces/:id/interactive/generate → 200 | 412 | 502 (strong tier)
// POST /api/workspaces/:id/interactive/revise → 200 | 404 | 412 | 502
// The server does not save the InteractiveBox; the web stores htmlBundle and a revision entry.
export type InteractiveGenerateRequest = z.infer<typeof InteractiveGenerateBodySchema>;
export type InteractiveReviseRequest = z.infer<typeof InteractiveReviseBodySchema>;
export interface InteractiveBundleResponse { htmlBundle: string }

// POST /api/workspaces/:id/export/html → 200 text/html attachment (single self-contained file) | 400 | 404
// POST /api/workspaces/:id/export/pdf → 200 application/pdf attachment, or 200 JSON ExportPdfFallbackResponse when
// no local headless Chromium is available (the web opens the HTML in a new window and calls print()).
// The server re-reads the saved snapshot, so the web flushes pending saves first.
export type ExportRequest = Omit<ExportOptions, 'format'>;
export interface ExportPdfFallbackResponse { printHtmlFallback: string }

/** Message posted by the sandboxed iframe (see wrapHtmlWithErrorBridge) to the parent window. */
export interface SandboxErrorMessage {
  type: 'MAXLEC_SANDBOX_ERROR';
  boxId: string;
  message: string;
}
