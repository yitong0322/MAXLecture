// Fastify app factory. Every route plugin is registered here once; workstreams only edit their own route file.
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { ZodError } from 'zod';
import { setLanguage } from '../shared/i18n';
import { ApiError, isApiErrorCode, toErrorBody } from './http';
import type { ServerDeps } from './deps';
import settingsRoutes from './routes/settings';
import workspacesRoutes from './routes/workspaces';
import libraryRoutes from './routes/library';
import sourcesRoutes from './routes/sources';
import modelsRoutes from './routes/models';
import aiRoutes from './routes/ai';
import qaRoutes from './routes/qa';
import askRoutes from './routes/ask';
import chatFilesRoutes from './routes/chatFiles';
import interactiveRoutes from './routes/interactive';
import exportRoutes from './routes/export';
import trashRoutes from './routes/trash';
import backupsRoutes from './routes/backups';
import { guardRestore } from './backup/guard';
import coursesRoutes from './routes/courses';
import importsRoutes from './routes/imports';
import { createImportQueue, memoryImportStore } from './imports/importQueue';
import { fileImportStore } from './imports/importStore';
import { MAX_FILE_BYTES } from '../shared/imports';
import { API_ERROR_STATUS } from '../shared/api';
import { createSettingsStore } from './settings/appSettings';

export type { ServerDeps } from './deps';
export type RoutePlugin = (app: FastifyInstance, deps: ServerDeps) => Promise<void> | void;

export const MAX_UPLOAD_BYTES = MAX_FILE_BYTES;

export interface BuildServerOptions {
  /** true logs every request; `{ level: 'warn' }` only problems. Default: no log. */
  logger?: boolean | { level: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal' };
  /**
   * Folder with the built web UI (`vite build` output). When set, the server serves the UI at / next to the API,
   * so one address is the whole app (desktop app, or `npm start` after a build). Unset in dev: vite serves the UI.
   */
  webDir?: string;
  /**
   * Desktop app: answer only requests addressed to this machine that come from the app's own pages (or carry no
   * Origin, like curl and a top-level navigation). Another site open in a browser, a sandboxed frame (Origin: null)
   * and a DNS-rebound host get 403. Off in dev, where the vite server on another port proxies to the API.
   */
  sameOriginOnly?: boolean;
}

const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;

export function buildServer(given: ServerDeps, options: BuildServerOptions = {}): FastifyInstance {
  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 50 * 1024 * 1024 });
  // The server speaks the language of the settings: in its messages, and in what the AI writes.
  const deps: ServerDeps = { ...given, settings: given.settings ?? createSettingsStore(given.dataDir) };
  setLanguage(deps.settings!.get().language);
  const stopFollowing = deps.settings!.onChange((s) => setLanguage(s.language));
  app.addHook('onClose', async () => stopFollowing());
  const webDir = options.webDir ? resolve(options.webDir) : null;

  if (options.sameOriginOnly) {
    app.addHook('onRequest', async (req, reply) => {
      const host = req.headers.host ?? '';
      const origin = req.headers.origin;
      if (!LOOPBACK_HOST.test(host) || (origin !== undefined && origin !== `http://${host}`)) {
        return reply.status(403).send(toErrorBody('FORBIDDEN', 'This server only answers the MAXLecture app itself'));
      }
    });
  }

  if (deps.backups) guardRestore(app, deps.backups);
  app.register(cors, { origin: [/^http:\/\/(localhost|127\.0\.0\.1):\d+$/] });
  if (webDir) app.register(fastifyStatic, { root: webDir });
  app.register(multipart, { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

  app.setErrorHandler((rawError, _req, reply) => {
    const error = rawError as Error & { code?: unknown; statusCode?: number };
    if (error instanceof ApiError) {
      return reply.status(error.status).send(toErrorBody(error.code, error.message, error.details));
    }
    if (error instanceof ZodError) {
      return reply.status(400).send(toErrorBody('BAD_REQUEST', 'Invalid request', error.issues));
    }
    const code = error.code;
    if (isApiErrorCode(code)) {
      return reply.status(API_ERROR_STATUS[code]).send(toErrorBody(code, error.message));
    }
    const status = error.statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.status(status).send(toErrorBody(status === 404 ? 'NOT_FOUND' : 'BAD_REQUEST', error.message));
    }
    app.log.error(error);
    return reply.status(500).send(toErrorBody('INTERNAL', error.message || 'Internal error'));
  });

  app.setNotFoundHandler((req, reply) => {
    // A page address that is not a file (no extension, not under /api) gets the app page; everything else is a 404.
    const path = req.url.split('?')[0] ?? '';
    if (webDir && req.method === 'GET' && !path.startsWith('/api/') && path !== '/api' && !extname(path)) {
      // (read here rather than reply.sendFile: the static plugin already tried this request once)
      return reply.status(200).type('text/html; charset=utf-8').send(readFileSync(join(webDir, 'index.html')));
    }
    return reply.status(404).send(toErrorBody('NOT_FOUND', `${req.method} ${req.url} not found`));
  });

  // The imports go on whatever the window shows, and at the next start when the app is closed in the middle.
  const imports =
    deps.imports ??
    createImportQueue({
      storage: deps.storage,
      parser: deps.parser,
      gateway: deps.gateway,
      store: deps.dataDir ? fileImportStore(join(resolve(deps.dataDir), 'imports.json')) : memoryImportStore(),
    });
  app.addHook('onReady', async () => imports.start());
  app.addHook('preClose', async () => imports.close()); // also lets go of the windows that follow them

  const plugins: RoutePlugin[] = [
    workspacesRoutes,
    libraryRoutes,
    sourcesRoutes,
    modelsRoutes,
    aiRoutes,
    qaRoutes,
    askRoutes,
    chatFilesRoutes,
    interactiveRoutes,
    exportRoutes,
    settingsRoutes,
    trashRoutes,
    backupsRoutes,
    coursesRoutes,
    importsRoutes,
  ];
  for (const plugin of plugins) app.register(async (scope) => plugin(scope, { ...deps, imports }));

  app.get('/api/health', async () => ({ ok: true }));
  return app;
}
