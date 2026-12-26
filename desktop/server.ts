// The desktop app's server process.
// desktop/main.ts starts it with fork() (Electron running as plain Node), waits for the `ready` message with the
// port, and loads http://127.0.0.1:<port>/ in the app window. The process stops when the app quits or goes away.
import { isLanguage } from '../src/shared/i18n';
import { startServer, type RunningServer } from '../src/server/start';

// Programs this process starts (claude, codex, Chrome for PDF export) must not inherit Electron's switch.
delete process.env.ELECTRON_RUN_AS_NODE;

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

// One failed background task must not take the whole backend down; it goes to the log instead.
process.on('unhandledRejection', (reason) => {
  console.error(new Date().toISOString(), 'unhandledRejection', reason);
});

let server: RunningServer | null = null;
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  if (!server) process.exit(0);
  // An open stream (a model answer in progress) would keep close() waiting: leave after 3 s regardless.
  setTimeout(() => process.exit(0), 3000).unref();
  server
    .close()
    .catch((err) => console.error(new Date().toISOString(), 'close failed', err))
    .finally(() => process.exit(0));
}

// Registered before the server starts: the app may go away while this process is still starting.
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.on('disconnect', stop); // the app process is gone

const systemLanguage = process.env.MAXLEC_SYSTEM_LANGUAGE;

server = await startServer({
  dataDir: required('MAXLEC_DATA_DIR'),
  // A fixed port keeps the page's address the same from launch to launch; any free port when it is taken.
  port: Number(process.env.MAXLEC_PORT ?? 0),
  fallbackToFreePort: true,
  webDir: required('MAXLEC_WEB_DIR'),
  sameOriginOnly: true,
  logger: { level: 'warn' },
  // daily backups, to iCloud Drive when it is there (MAXLEC_BACKUP_DIR set by desktop/main.ts for --user-data-dir)
  safety: { icloud: process.platform === 'darwin' },
  // a new user finds the guide, in the language of the Mac
  firstLaunch: isLanguage(systemLanguage) ? { language: systemLanguage } : undefined,
});

if (process.send && !process.connected) {
  // started by the app, and the app is already gone
  await server.close();
  process.exit(0);
}
process.send?.({ type: 'ready', port: server.port, settings: server.settings.get() });
// The shell builds its menus in the language of the settings: it hears of each change.
server.settings.onChange((settings) => process.send?.({ type: 'settings', settings }));
