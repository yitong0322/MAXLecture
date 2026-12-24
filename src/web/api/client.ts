// Typed client for the REST/SSE contract in src/shared/api.ts. Components call these, never fetch() directly,
// so tests can mock this module with vi.mock('../../src/web/api/client').
import { importPaths, type ImportBatchResponse, type ImportEvent, type ImportFileBody, type ImportFolderPlan, type ImportKindBody, type ImportFolderResponse } from '../../shared/imports';
import {
  apiPaths,
  type AnswerFarLinkRequest,
  type ChatFileResponse,
  type AnswerFarLinkResponse,
  type ApiErrorBody,
  type CourseResponse,
  type FarLinksResponse,
  type SaveCourseRequest,
  type SaveCourseResponse,
  type SuggestLinksResponse,
  type ApiErrorCode,
  type BackupsResponse,
  type CreateBackupResponse,
  type CreateWorkspaceResponse,
  type DeleteFolderResponse,
  type ExportPdfFallbackResponse,
  type ExportRequest,
  type FindLinksResponse,
  type GetWorkspaceResponse,
  type IngestEvent,
  type InteractiveBundleResponse,
  type InteractiveGenerateRequest,
  type InteractiveReviseRequest,
  type LibraryResponse,
  type ListWorkspacesResponse,
  type ModelStatusResponse,
  type ModelTestRequest,
  type ModelTestResponse,
  type QaStreamEvent,
  type QaStreamRequest,
  type AskStreamRequest,
  type ChatStreamRequest,
  type RegenerateRequest,
  type RegenerateResponse,
  type RenameWorkspaceResponse,
  type RestoreBackupResponse,
  type RestoreTrashResponse,
  type SaveSnapshotResponse,
  type SourceCreatedResponse,
  type SourceWordsResponse,
  type SourceUrlRequest,
  type TrashResponse,
  type UpdateModelSettingsRequest,
  type UpdateModelSettingsResponse,
} from '../../shared/api';
import type { AppSettingsResponse, UpdateAppSettingsBody } from '../../shared/settings';
import type { LibraryLayoutNode, WorkspaceSnapshot } from '../../shared/types';
import type { AskStreamEvent, ChatStreamEvent } from '../../shared/ask';
import type { SlideLayout } from '../../shared/slides';

export class ApiClientError extends Error {
  constructor(readonly status: number, readonly code: ApiErrorCode, message: string, readonly details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
  }
}

/** Base URL; empty means same origin (Vite proxies /api in dev). */
let baseUrl = '';
export function setApiBaseUrl(url: string) {
  baseUrl = url.replace(/\/$/, '');
}

async function toClientError(res: Response): Promise<ApiClientError> {
  let body: Partial<ApiErrorBody> | null = null;
  try {
    body = (await res.json()) as ApiErrorBody;
  } catch {
    /* not JSON */
  }
  const err = body?.error;
  return new ApiClientError(res.status, (err?.code as ApiErrorCode) ?? 'INTERNAL', err?.message ?? res.statusText, err?.details);
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  const res = await fetch(baseUrl + path, { ...init, headers });
  if (!res.ok) throw await toClientError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

const json = (body: unknown): RequestInit => ({ body: JSON.stringify(body) });

/** File name from a Content-Disposition header (prefers the UTF-8 `filename*`). */
export function fileNameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      /* fall through */
    }
  }
  const plain = /filename="([^"]+)"/i.exec(header);
  return plain ? plain[1] : fallback;
}

export interface ExportedFile { blob: Blob; fileName: string }
export type PdfExportResult = ({ kind: 'pdf' } & ExportedFile) | { kind: 'print'; html: string };

async function postForFile(path: string, body: unknown): Promise<Response> {
  const res = await fetch(baseUrl + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  if (!res.ok) throw await toClientError(res);
  return res;
}

/** Read an SSE response body (`data: <json>\n\n` events) and call onEvent for each parsed event. */
export async function readSse<E>(res: Response, onEvent: (event: E) => void): Promise<void> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const flush = (block: string) => {
    const data = block
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).replace(/^ /, ''))
      .join('\n');
    if (data) onEvent(JSON.parse(data) as E);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep: number;
    while ((sep = buffer.search(/\r?\n\r?\n/)) >= 0) {
      const block = buffer.slice(0, sep);
      buffer = buffer.slice(buffer[sep] === '\r' ? sep + 4 : sep + 2);
      flush(block);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) flush(buffer);
}

/** POST a JSON body to an SSE endpoint and stream its events. Resolves when the stream ends. */
export async function postSse<E>(path: string, body: unknown, onEvent: (event: E) => void, signal?: AbortSignal): Promise<void> {
  const res = await fetch(baseUrl + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify(body ?? {}),
    signal,
  });
  if (!res.ok) throw await toClientError(res);
  await readSse(res, onEvent);
}

export const api = {
  listWorkspaces: () => apiFetch<ListWorkspacesResponse>(apiPaths.workspaces()),
  /** `parentFolderId`: the sidebar folder the document goes into (at its end); null or absent for the top level. */
  createWorkspace: (title: string, parentFolderId?: string | null) =>
    apiFetch<CreateWorkspaceResponse>(apiPaths.workspaces(), { method: 'POST', ...json({ title, parentFolderId: parentFolderId ?? null }) }),
  renameWorkspace: (id: string, title: string) =>
    apiFetch<RenameWorkspaceResponse>(apiPaths.workspace(id), { method: 'PATCH', ...json({ title }) }),
  getWorkspace: (id: string) => apiFetch<GetWorkspaceResponse>(apiPaths.workspace(id)),
  saveSnapshot: (snapshot: WorkspaceSnapshot) =>
    apiFetch<SaveSnapshotResponse>(apiPaths.snapshot(snapshot.workspace.id), { method: 'PUT', ...json(snapshot) }),
  deleteWorkspace: (id: string) => apiFetch<void>(apiPaths.workspace(id), { method: 'DELETE' }),

  getLibrary: () => apiFetch<LibraryResponse>(apiPaths.library()),
  saveLibrary: (layout: LibraryLayoutNode[]) => apiFetch<LibraryResponse>(apiPaths.library(), { method: 'PUT', ...json({ layout }) }),
  deleteFolder: (folderId: string) => apiFetch<DeleteFolderResponse>(apiPaths.libraryFolder(folderId), { method: 'DELETE' }),
  getTrash: () => apiFetch<TrashResponse>(apiPaths.trash()),
  restoreFromTrash: (itemId: string) => apiFetch<RestoreTrashResponse>(apiPaths.trashRestore(itemId), { method: 'POST' }),
  emptyTrash: () => apiFetch<TrashResponse>(apiPaths.trash(), { method: 'DELETE' }),

  getBackups: () => apiFetch<BackupsResponse>(apiPaths.backups()),
  backUpNow: () => apiFetch<CreateBackupResponse>(apiPaths.backups(), { method: 'POST' }),
  restoreBackup: (backupId: string) => apiFetch<RestoreBackupResponse>(apiPaths.backupRestore(backupId), { method: 'POST' }),

  uploadSource: (workspaceId: string, file: File) => {
    const form = new FormData();
    form.append('file', file, file.name);
    return apiFetch<SourceCreatedResponse>(apiPaths.sourceUpload(workspaceId), { method: 'POST', body: form });
  },
  addSourceUrl: (workspaceId: string, body: SourceUrlRequest) =>
    apiFetch<SourceCreatedResponse>(apiPaths.sourceUrl(workspaceId), { method: 'POST', ...json(body) }),
  sourceRawUrl: (sourceId: string) => baseUrl + apiPaths.sourceRaw(sourceId),
  getSlide: (sourceId: string, n: number) => apiFetch<SlideLayout>(apiPaths.sourceSlide(sourceId, n)),
  /** The words read on a page that is a picture of words. */
  readWords: (sourceId: string, n: number) => apiFetch<SourceWordsResponse>(apiPaths.sourceWords(sourceId, n)),
  sourceMediaUrl: (sourceId: string, name: string) => baseUrl + apiPaths.sourceMedia(sourceId, name),

  /** `fresh`: look for the apps and their sign-ins again now, rather than say what was found a moment ago. */
  modelStatus: ({ fresh = false }: { fresh?: boolean } = {}) => apiFetch<ModelStatusResponse>(`${apiPaths.modelStatus()}${fresh ? '?fresh=1' : ''}`),
  updateModelSettings: (body: UpdateModelSettingsRequest) =>
    apiFetch<UpdateModelSettingsResponse>(apiPaths.modelSettings(), { method: 'PUT', ...json(body) }),
  testModel: (body: ModelTestRequest) =>
    apiFetch<ModelTestResponse>(apiPaths.modelTest(), { method: 'POST', ...json(body) }),

  getSettings: () => apiFetch<AppSettingsResponse>(apiPaths.settings()),
  updateSettings: (body: UpdateAppSettingsBody) => apiFetch<AppSettingsResponse>(apiPaths.settings(), { method: 'PUT', ...json(body) }),

  ingest: (workspaceId: string, sourceId: string, onEvent: (e: IngestEvent) => void, signal?: AbortSignal) =>
    postSse<IngestEvent>(apiPaths.ingest(workspaceId, sourceId), {}, onEvent, signal),
  regenerateBox: (workspaceId: string, boxId: string, body: RegenerateRequest = {}) =>
    apiFetch<RegenerateResponse>(apiPaths.regenerate(workspaceId, boxId), { method: 'POST', ...json(body) }),
  findLinks: (workspaceId: string) => apiFetch<FindLinksResponse>(apiPaths.findLinks(workspaceId), { method: 'POST' }),

  /** A folder of the sidebar as a course (src/shared/course.ts). */
  getCourse: (folderId: string) => apiFetch<CourseResponse>(apiPaths.course(folderId)),
  saveCourse: (folderId: string, body: SaveCourseRequest) => apiFetch<SaveCourseResponse>(apiPaths.course(folderId), { method: 'PUT', ...json(body) }),
  suggestLinks: (folderId: string) => apiFetch<SuggestLinksResponse>(apiPaths.suggestLinks(folderId), { method: 'POST' }),
  answerFarLink: (linkId: string, state: AnswerFarLinkRequest['state']) =>
    apiFetch<AnswerFarLinkResponse>(apiPaths.farLink(linkId), { method: 'PATCH', ...json({ state }) }),
  getFarLinks: (workspaceId: string) => apiFetch<FarLinksResponse>(apiPaths.farLinks(workspaceId)),
  /** Follows the imports the local service runs, until `signal` ends it; resolves when the connection drops. */
  importEvents: async (onEvent: (e: ImportEvent) => void, signal?: AbortSignal) => {
    const res = await fetch(baseUrl + importPaths.events(), { headers: { accept: 'text/event-stream' }, signal });
    if (!res.ok) throw await toClientError(res);
    await readSse(res, onEvent);
  },
  /** A source just added to a document is to be taken apart, in the background. */
  importFile: (body: ImportFileBody) => apiFetch<ImportBatchResponse>(importPaths.file(), { method: 'POST', ...json(body) }),
  /** A document is a paper of questions, or a lecture, after all: it is imported anew as that. */
  importKind: (body: ImportKindBody) => apiFetch<ImportBatchResponse>(importPaths.kind(), { method: 'POST', ...json(body) }),
  /** The files of a folder (or several files), in the order of `plan.paths`: a document each, imported one after another. */
  importFolder: (plan: ImportFolderPlan, files: File[]) => {
    const form = new FormData();
    form.append('plan', JSON.stringify(plan));
    files.forEach((file, i) => form.append(`file${i}`, file, file.name));
    return apiFetch<ImportFolderResponse>(importPaths.folder(), { method: 'POST', body: form });
  },
  retryImport: (batchId: string, jobId: string) => apiFetch<ImportBatchResponse>(importPaths.retry(batchId, jobId), { method: 'POST' }),
  /** Takes an import that is over off the list. */
  dismissImport: (batchId: string) => apiFetch<void>(importPaths.batch(batchId), { method: 'DELETE' }),

  qaStream: (workspaceId: string, body: QaStreamRequest, onEvent: (e: QaStreamEvent) => void, signal?: AbortSignal) =>
    postSse<QaStreamEvent>(apiPaths.qaStream(workspaceId), body, onEvent, signal),
  /** 问 AI: a question about lectures, answered from their pages. */
  askStream: (body: AskStreamRequest, onEvent: (e: AskStreamEvent) => void, signal?: AbortSignal) =>
    postSse<AskStreamEvent>(apiPaths.askStream(), body, onEvent, signal),
  /** A message of the chat: a question, or something to change on the canvas (shared/edits.ts). */
  /** A file sent with a message of the chat, uploaded as soon as it is added. */
  uploadChatFile: (workspaceId: string, file: File) => {
    const form = new FormData();
    form.append('file', file, file.name);
    return apiFetch<ChatFileResponse>(apiPaths.chatFiles(workspaceId), { method: 'POST', body: form });
  },
  deleteChatFile: (workspaceId: string, fileId: string) => apiFetch<void>(apiPaths.chatFile(workspaceId, fileId), { method: 'DELETE' }),
  chatFileUrl: (workspaceId: string, fileId: string) => baseUrl + apiPaths.chatFile(workspaceId, fileId),
  chatStream: (body: ChatStreamRequest, onEvent: (e: ChatStreamEvent) => void, signal?: AbortSignal) =>
    postSse<ChatStreamEvent>(apiPaths.chatStream(), body, onEvent, signal),

  generateInteractive: (workspaceId: string, body: InteractiveGenerateRequest) =>
    apiFetch<InteractiveBundleResponse>(apiPaths.interactiveGenerate(workspaceId), { method: 'POST', ...json(body) }),
  reviseInteractive: (workspaceId: string, body: InteractiveReviseRequest) =>
    apiFetch<InteractiveBundleResponse>(apiPaths.interactiveRevise(workspaceId), { method: 'POST', ...json(body) }),

  /** Offline single-file HTML, as a downloadable Blob. */
  exportHtml: async (workspaceId: string, body: ExportRequest): Promise<ExportedFile> => {
    const res = await postForFile(apiPaths.exportHtml(workspaceId), body);
    return { blob: await res.blob(), fileName: fileNameFromDisposition(res.headers.get('content-disposition'), 'MAXLecture-export.html') };
  },
  /** PDF from the local headless browser, or the print HTML when the server has none. */
  exportPdf: async (workspaceId: string, body: ExportRequest): Promise<PdfExportResult> => {
    const res = await postForFile(apiPaths.exportPdf(workspaceId), body);
    if ((res.headers.get('content-type') ?? '').includes('application/pdf')) {
      return { kind: 'pdf', blob: await res.blob(), fileName: fileNameFromDisposition(res.headers.get('content-disposition'), 'MAXLecture-export.pdf') };
    }
    const { printHtmlFallback } = (await res.json()) as ExportPdfFallbackResponse;
    return { kind: 'print', html: printHtmlFallback };
  },
};

export type Api = typeof api;
