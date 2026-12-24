// Boots the local server: storage, parser and model gateway under one data folder, then listens on 127.0.0.1.
// Used by the CLI entry (main.ts) and by the desktop app's server process (desktop/server.ts).
import { existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { API_HOST, API_PORT } from '../shared/api';
import type { Language } from '../shared/i18n';
import { SETTINGS_FILE } from '../shared/settings';
import { buildServer, type BuildServerOptions } from './index';
import { createSettingsStore, type SettingsStore } from './settings/appSettings';
import { createStorage, DATABASE_FILE } from './storage';
import { guideSnapshot } from './guide/guide';
import { createParser } from './parser';
import { createGateway } from './gateway';
import { createBackupService } from './backup/backupService';
import { resolveBackupPlace } from './backup/place';
import { finishInterruptedRestore } from './backup/restore';
import { scheduleSafety } from './backup/schedule';

export interface StartServerOptions {
  /** Root of local data: maxlec.db, sources/, model-config.json. Created when missing. */
  dataDir: string;
  /** 0 picks any free port. Default: API_PORT. */
  port?: number;
  /** When `port` is already in use, listen on any free port instead of failing (the desktop app). */
  fallbackToFreePort?: boolean;
  /** Built web UI to serve at / (see BuildServerOptions.webDir). */
  webDir?: string;
  /** See BuildServerOptions.sameOriginOnly. */
  sameOriginOnly?: boolean;
  /** true logs every request; `{ level: 'warn' }` only problems. */
  logger?: BuildServerOptions['logger'];
  /**
   * Today's backup when there is none yet, and the trash cleared of what has waited its time, on a timer
   * (src/server/backup/schedule.ts). `icloud`: back up to iCloud Drive when it is there (the desktop app only).
   * Backups can be made from the settings without it.
   */
  safety?: { icloud: boolean };
  /**
   * The desktop app: on a data folder that has never been used, the app speaks this language (that of the Mac) and the
   * guide is there (src/shared/guide.ts). Nothing on any later start.
   */
  firstLaunch?: { language: Language };
}

export interface RunningServer {
  /** The port actually bound (differs from the request when that was 0). */
  port: number;
  url: string;
  /** The app's settings, kept in <dataDir>/settings.json (the desktop shell follows the language). */
  settings: SettingsStore;
  close(): Promise<void>;
}

function portIsFree(port: number): Promise<boolean> {
  return new Promise((done) => {
    const probe = createServer();
    probe.once('error', () => done(false));
    probe.listen({ host: API_HOST, port }, () => probe.close(() => done(true)));
  });
}

export async function startServer(options: StartServerOptions): Promise<RunningServer> {
  const dataDir = resolve(options.dataDir);
  mkdirSync(dataDir, { recursive: true });
  let wanted = options.port ?? API_PORT;
  if (options.fallbackToFreePort && wanted !== 0 && !(await portIsFree(wanted))) wanted = 0;

  finishInterruptedRestore(dataDir); // a restore the app stopped in the middle of
  const unused = !existsSync(join(dataDir, DATABASE_FILE));
  const storage = createStorage(dataDir);
  const settings = createSettingsStore(dataDir);
  if (options.firstLaunch && unused) {
    if (!existsSync(join(dataDir, SETTINGS_FILE))) settings.update(options.firstLaunch);
    try {
      await storage.saveWorkspaceSnapshot(guideSnapshot(settings.get().language));
    } catch (err) {
      console.error(new Date().toISOString(), 'no guide', err); // the app starts with an empty canvas then
    }
  }
  const backups = createBackupService({
    dataDir,
    storage,
    settings,
    place: () => resolveBackupPlace({ dataDir, icloud: options.safety?.icloud ?? false }),
  });
  const app = buildServer(
    { storage, parser: createParser(dataDir), gateway: createGateway(dataDir), dataDir, settings, backups },
    { logger: options.logger ?? false, webDir: options.webDir, sameOriginOnly: options.sameOriginOnly },
  );
  const stopSafety = options.safety
    ? scheduleSafety(backups, storage, (message, err) => console.error(new Date().toISOString(), message, err))
    : () => {};
  const close = async () => {
    stopSafety();
    await app.close();
    storage.close();
  };
  try {
    await app.listen({ host: API_HOST, port: wanted });
  } catch (err) {
    await close().catch(() => {});
    throw err;
  }
  const address = app.server.address();
  const port = address && typeof address === 'object' ? address.port : wanted;
  return { port, url: `http://${API_HOST}:${port}`, settings, close };
}
