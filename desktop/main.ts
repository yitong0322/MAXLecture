// MAXLecture for Mac and Windows: the desktop shell (Electron main process).
//
// One window that shows the web UI. The local server (src/server) runs as a child process of the app: it starts
// with the app, serves the UI and the API on 127.0.0.1, and stops with the app. Everything the user makes is kept
// in ~/Library/Application Support/MaxLec, on Windows in %APPDATA%\MaxLec (maxlec.db, sources/, model-config.json).
//
// Built by scripts/build-desktop.mjs into build/desktop-app/main.cjs, next to server.mjs, web/ and assets/.
import { app, BrowserWindow, clipboard, dialog, Menu, nativeTheme, screen, session, shell } from 'electron';
import type { MenuItemConstructorOptions, WebContents } from 'electron';
import { fork, type ChildProcess } from 'node:child_process';
import { appendFileSync, createWriteStream, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getLanguage, onLanguageChange, setLanguage, t } from '../src/shared/i18n';
import { BACKUP_DIR_ENV, BACKUP_FOLDER } from '../src/server/backup/place';
import { dataFolders } from './folders';
import { decideNavigation, decideNewWindow } from './navigation';
import { languageOfMessage, startingLanguage, systemLanguage } from './settings';
import { resolveShellEnv } from './shellEnv';
import { MIN_WINDOW, restoreWindowState } from './windowState';

/** Preferred port of the app's server; any free port when it is taken (see desktop/server.ts). */
const DESKTOP_PORT = 43020;
const SERVER_START_TIMEOUT_MS = 30_000;
/** How long closing the window waits for the page to save its last edit. */
const FLUSH_TIMEOUT_MS = 4_000;
const WINDOWS = process.platform === 'win32';
const LOG_ROTATE_BYTES = 2 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Folders (must be settled before the app is ready)
// ---------------------------------------------------------------------------

// --user-data-dir=<folder> runs the app on another data folder (tests, a second copy of the app).
const dataDirOverride = app.commandLine.getSwitchValue('user-data-dir');
const folders = dataFolders({ appData: app.getPath('appData'), home: app.getPath('home'), override: dataDirOverride, windows: WINDOWS });
app.setPath('userData', folders.userData);
app.setAppLogsPath(folders.logs);
/** The user's data: ~/Library/Application Support/MaxLec, named after the app's first name (folders.ts). */
const userData = folders.userData;
mkdirSync(userData, { recursive: true });
// The language chosen in the settings (kept by the server): menus, dialogs and the starting page speak it from the start.
// On the first launch there is none yet: it is that of the Mac.
const macLanguage = systemLanguage(app.getPreferredSystemLanguages());
setLanguage(startingLanguage(userData, macLanguage));
// Chromium's own files (cache, cookies of the sign-in page…) go in a subfolder, apart from the user's data.
app.setPath('sessionData', join(userData, 'browser'));

const appDir = app.getAppPath();
const logDir = app.getPath('logs');
mkdirSync(logDir, { recursive: true });
const mainLog = join(logDir, 'main.log');
const serverLog = join(logDir, 'server.log');
const windowStateFile = join(userData, 'window-state.json');

function rotate(file: string) {
  try {
    if (statSync(file).size > LOG_ROTATE_BYTES) renameSync(file, `${file}.old`);
  } catch {
    /* no log yet */
  }
}

function log(message: string) {
  try {
    appendFileSync(mainLog, `${new Date().toISOString()} ${message}\n`);
  } catch {
    /* logging must never stop the app */
  }
}

const errorText = (err: unknown) => (err instanceof Error ? (err.stack ?? err.message) : String(err));

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let mainWindow: BrowserWindow | null = null;
let server: { child: ChildProcess; port: number } | null = null;
/** Set as soon as the server process is started, before it has reported its port. */
let serverChild: ChildProcess | null = null;
/** http://127.0.0.1:<port> once the server is up. */
let appOrigin = '';
let quitting = false;

const isAppPage = (url: string) => appOrigin !== '' && (url === appOrigin || url.startsWith(`${appOrigin}/`));

// ---------------------------------------------------------------------------
// The server process
// ---------------------------------------------------------------------------

function startServerProcess(env: NodeJS.ProcessEnv): Promise<{ child: ChildProcess; port: number }> {
  return new Promise((resolveStart, rejectStart) => {
    // fork() in Electron runs the script with Electron as plain Node (ELECTRON_RUN_AS_NODE).
    const child = fork(join(appDir, 'server.mjs'), [], {
      env: {
        ...env,
        ELECTRON_RUN_AS_NODE: '1',
        NODE_ENV: 'production',
        MAXLEC_DATA_DIR: userData,
        MAXLEC_WEB_DIR: join(appDir, 'web'),
        MAXLEC_ASSETS_DIR: join(appDir, 'assets'),
        MAXLEC_PORT: String(DESKTOP_PORT),
        MAXLEC_SYSTEM_LANGUAGE: macLanguage,
        // a copy of the app on another data folder backs up beside it, never into the iCloud Drive of the real one
        ...(dataDirOverride && !env[BACKUP_DIR_ENV] ? { [BACKUP_DIR_ENV]: join(userData, BACKUP_FOLDER) } : {}),
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    serverChild = child;
    log(`server process started with ${child.spawnfile}`);
    const out = createWriteStream(serverLog, { flags: 'a' });
    child.stdout?.pipe(out, { end: false });
    child.stderr?.pipe(out, { end: false });

    let started = false;
    const timer = setTimeout(() => {
      if (started) return;
      child.kill('SIGKILL');
      rejectStart(new Error(t('本机服务在 {n} 秒内没有启动', { n: SERVER_START_TIMEOUT_MS / 1000 })));
    }, SERVER_START_TIMEOUT_MS);

    child.on('message', (message: unknown) => {
      const language = languageOfMessage(message);
      if (language) setLanguage(language); // the menus follow (see start)
      const m = message as { type?: string; port?: number } | null;
      if (m?.type === 'ready' && typeof m.port === 'number' && !started) {
        started = true;
        clearTimeout(timer);
        log(`server ready on port ${m.port} (pid ${child.pid})`);
        resolveStart({ child, port: m.port });
      }
    });
    child.on('error', (err) => {
      log(`server process error: ${errorText(err)}`);
      if (!started) {
        clearTimeout(timer);
        rejectStart(err);
      }
    });
    child.on('exit', (code, signal) => {
      log(`server exited (code ${code}, signal ${signal})`);
      clearTimeout(timer);
      if (!started) rejectStart(new Error(t('本机服务没有启动（退出码 {code}）', { code: String(code ?? signal) })));
      else if (!quitting) void serverStopped();
    });
  });
}

async function serverStopped() {
  const { response } = await dialog.showMessageBox({
    type: 'error',
    message: t('MAXLecture 的本机服务意外停止'),
    detail: t('画布暂时无法保存，也无法调用模型。重新启动后，已保存的内容都还在。\n\n日志：{serverLog}', { serverLog }),
    buttons: [t('重新启动 MAXLecture'), t('退出')],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) app.relaunch();
  app.exit(response === 0 ? 0 : 1);
}

// ---------------------------------------------------------------------------
// The window
// ---------------------------------------------------------------------------

function readSavedWindowState(): unknown {
  try {
    return JSON.parse(readFileSync(windowStateFile, 'utf8'));
  } catch {
    return null;
  }
}

function saveWindowState(win: BrowserWindow) {
  try {
    writeFileSync(windowStateFile, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
  } catch (err) {
    log(`could not save the window state: ${errorText(err)}`);
  }
}

const pageBackground = () => (nativeTheme.shouldUseDarkColors ? '#111316' : '#F8F9FB');

/** Shown in the window until the server answers. */
function splashUrl(): string {
  const html = `<!doctype html><html lang="${getLanguage() === 'en' ? 'en' : 'zh-CN'}"><head><meta charset="utf-8"><title>MAXLecture</title><style>
html,body{height:100%;margin:0}
body{display:flex;align-items:center;justify-content:center;background:#F8F9FB;color:#787774;
font:15px -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;-webkit-user-select:none;cursor:default}
@media (prefers-color-scheme:dark){body{background:#111316;color:#9B9A97}}
</style></head><body>${t('MAXLecture 正在启动…')}</body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

/** Asks the page to save its last edit and waits for it, at most FLUSH_TIMEOUT_MS. */
function flushPage(win: BrowserWindow): Promise<unknown> {
  const contents = win.webContents;
  if (contents.isDestroyed() || contents.isCrashed() || !isAppPage(contents.getURL())) return Promise.resolve();
  return Promise.race([
    contents
      .executeJavaScript('window.__maxlecFlush ? window.__maxlecFlush().then(() => true) : false', true)
      .catch((err) => log(`flush failed: ${errorText(err)}`)),
    new Promise((done) => setTimeout(done, FLUSH_TIMEOUT_MS)),
  ]);
}

function createWindow(): BrowserWindow {
  const primary = screen.getPrimaryDisplay();
  const workAreas = [primary, ...screen.getAllDisplays().filter((d) => d.id !== primary.id)].map((d) => d.workArea);
  const state = restoreWindowState(readSavedWindowState(), workAreas);

  const win = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    minWidth: MIN_WINDOW.width,
    minHeight: MIN_WINDOW.height,
    title: 'MAXLecture',
    show: false,
    backgroundColor: pageBackground(),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Notes are Markdown with LaTeX: the system spell checker would underline most of it.
      spellcheck: false,
    },
  });
  if (state.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());

  // Closing: hide at once, let the page save, then really close.
  let closing = false;
  win.on('close', (event) => {
    if (closing) return;
    closing = true;
    event.preventDefault();
    saveWindowState(win);
    win.hide();
    void flushPage(win).finally(() => {
      if (!win.isDestroyed()) win.destroy();
    });
  });
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  win.webContents.on('render-process-gone', (_event, details) => {
    log(`page process gone: ${details.reason}`);
    if (quitting || closing || details.reason === 'clean-exit') return;
    void dialog
      .showMessageBox(win, {
        type: 'error',
        message: t('页面意外停止了'),
        detail: t('已保存的内容都还在。'),
        buttons: [t('重新载入'), t('退出')],
        defaultId: 0,
        cancelId: 1,
      })
      .then(({ response }) => (response === 0 ? win.reload() : app.quit()));
  });
  win.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (isMainFrame) log(`page failed to load ${url}: ${code} ${description}`);
  });

  win.loadURL(splashUrl()).catch(() => {}); // replaced by the app's page as soon as the server is up
  return win;
}

function focusMainWindow() {
  const win = mainWindow;
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// ---------------------------------------------------------------------------
// Rules for every page the app hosts
// ---------------------------------------------------------------------------

function guardContents(contents: WebContents) {
  contents.setWindowOpenHandler(({ url }) => {
    const decision = decideNewWindow(url, appOrigin);
    if (decision === 'allow') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1000,
          height: 800,
          backgroundColor: '#FFFFFF',
          webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
        },
      };
    }
    if (decision === 'external') void shell.openExternal(url);
    return { action: 'deny' };
  });

  contents.on('will-navigate', (event) => {
    if (!event.isMainFrame) return; // embedded players and sandboxed demos navigate inside their own frame
    const decision = decideNavigation(event.url, appOrigin);
    if (decision === 'allow') return;
    event.preventDefault();
    if (decision === 'external') void shell.openExternal(event.url);
  });

  contents.on('will-attach-webview', (event) => event.preventDefault());

  // Electron has no context menu of its own: give text fields and selections the usual one.
  contents.on('context-menu', (_event, params) => {
    const items: MenuItemConstructorOptions[] = [];
    if (/^https?:/.test(params.linkURL)) {
      items.push(
        { label: t('在浏览器中打开链接'), click: () => void shell.openExternal(params.linkURL) },
        { label: t('拷贝链接'), click: () => clipboard.writeText(params.linkURL) },
      );
    }
    if (params.isEditable) {
      if (items.length) items.push({ type: 'separator' });
      items.push(
        { label: t('剪切'), role: 'cut', enabled: params.editFlags.canCut },
        { label: t('拷贝'), role: 'copy', enabled: params.editFlags.canCopy },
        { label: t('粘贴'), role: 'paste', enabled: params.editFlags.canPaste },
        { type: 'separator' },
        { label: t('全选'), role: 'selectAll', enabled: params.editFlags.canSelectAll },
      );
    } else if (params.selectionText.trim()) {
      if (items.length) items.push({ type: 'separator' });
      items.push({ label: t('拷贝'), role: 'copy' });
    }
    if (!items.length) return;
    Menu.buildFromTemplate(items).popup({ window: BrowserWindow.fromWebContents(contents) ?? undefined });
  });
}

function guardSession() {
  const ses = session.defaultSession;
  // Electron grants every permission a page asks for unless told otherwise.
  // The app's own pages may use the clipboard; any page may go full screen (video); nothing else.
  const allowed = (permission: string, origin: string) =>
    permission === 'fullscreen' ||
    (origin === appOrigin && (permission === 'clipboard-read' || permission === 'clipboard-sanitized-write'));
  const originOf = (url: string) => {
    try {
      return new URL(url).origin;
    } catch {
      return '';
    }
  };
  ses.setPermissionRequestHandler((contents, permission, callback) => {
    callback(allowed(permission, originOf(contents.getURL())));
  });
  ses.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
    allowed(permission, originOf(requestingOrigin)),
  );
  // Exports: ask where to save, starting in Downloads.
  ses.on('will-download', (_event, item) => {
    item.setSaveDialogOptions({ defaultPath: join(app.getPath('downloads'), item.getFilename()) });
  });
}

// ---------------------------------------------------------------------------
// Menu
// ---------------------------------------------------------------------------

/**
 * Undo / redo from the menu. The page decides first: on the canvas its own ⌘Z handler undoes the last canvas
 * change; in a text field it leaves the key alone and the field's own undo runs.
 * (When the keys are pressed on the canvas the page handles them itself and the menu item is never reached.)
 */
function undoOrRedo(kind: 'undo' | 'redo') {
  const contents = (BrowserWindow.getFocusedWindow() ?? mainWindow)?.webContents;
  if (!contents || contents.isDestroyed()) return;
  const fallback = () => (kind === 'undo' ? contents.undo() : contents.redo());
  if (!isAppPage(contents.getURL())) return fallback();
  const script = `(() => {
    const target = document.activeElement || document.body;
    const event = new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', metaKey: true, shiftKey: ${kind === 'redo'}, bubbles: true, cancelable: true });
    return !target.dispatchEvent(event);
  })()`;
  contents
    .executeJavaScript(script, true)
    .then((handledByPage) => {
      if (!handledByPage) fallback();
    })
    .catch(fallback);
}

/** Settings from the app menu (⌘,): the page opens them on that key, so the menu passes it on. (The menu item
 * takes the key first, so without this ⌘, would never reach the page.) */
function openSettings() {
  const contents = (BrowserWindow.getFocusedWindow() ?? mainWindow)?.webContents;
  if (!contents || contents.isDestroyed() || !isAppPage(contents.getURL())) return;
  const script = `window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', metaKey: true, bubbles: true, cancelable: true }))`;
  void contents.executeJavaScript(script, true).catch(() => undefined);
}

function buildMenu() {
  const openFolder = (folder: string) => () => void shell.openPath(folder);
  const about: MenuItemConstructorOptions = { label: t('关于 {name}', { name: app.name }), role: 'about' };
  const settings: MenuItemConstructorOptions = { label: t('设置…'), accelerator: 'CmdOrCtrl+,', click: openSettings };
  const quit: MenuItemConstructorOptions = { label: t('退出 {name}', { name: app.name }), role: 'quit' };
  const separator: MenuItemConstructorOptions = { type: 'separator' };
  // Windows has no menu of the app itself: its settings and its way out are under 文件, and 关于 is under 帮助.
  const appMenu: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        about,
        separator,
        settings,
        separator,
        { label: t('服务'), role: 'services' },
        separator,
        { label: t('隐藏 {name}', { name: app.name }), role: 'hide' },
        { label: t('隐藏其他'), role: 'hideOthers' },
        { label: t('全部显示', { ctx: 'menu' }), role: 'unhide' },
        separator,
        quit,
      ],
    },
  ];
  const template: MenuItemConstructorOptions[] = [
    ...(WINDOWS ? [] : appMenu),
    {
      label: t('文件'),
      submenu: WINDOWS ? [settings, separator, quit] : [{ label: t('关闭窗口'), role: 'close' }],
    },
    {
      label: t('编辑'),
      submenu: [
        { label: t('撤销'), accelerator: 'CmdOrCtrl+Z', click: () => undoOrRedo('undo') },
        { label: t('重做'), accelerator: 'Shift+CmdOrCtrl+Z', click: () => undoOrRedo('redo') },
        { type: 'separator' },
        { label: t('剪切'), role: 'cut' },
        { label: t('拷贝'), role: 'copy' },
        { label: t('粘贴'), role: 'paste' },
        { label: t('粘贴并匹配样式'), role: 'pasteAndMatchStyle' },
        { label: t('删除'), role: 'delete' },
        { label: t('全选'), role: 'selectAll' },
      ],
    },
    {
      label: t('显示'),
      submenu: [
        {
          label: t('回到 MAXLecture'),
          accelerator: 'Shift+CmdOrCtrl+H',
          click: () => {
            if (mainWindow && appOrigin) void mainWindow.loadURL(`${appOrigin}/`);
          },
        },
        { label: t('重新载入'), role: 'reload' },
        { type: 'separator' },
        { label: t('实际大小'), role: 'resetZoom' },
        { label: t('放大', { ctx: 'menu' }), role: 'zoomIn' },
        { label: t('缩小', { ctx: 'menu' }), role: 'zoomOut' },
        { type: 'separator' },
        { label: t('进入全屏幕'), role: 'togglefullscreen' },
        { type: 'separator' },
        { label: t('开发者工具'), role: 'toggleDevTools' },
      ],
    },
    {
      label: t('窗口'),
      role: 'window',
      submenu: [
        { label: t('最小化'), role: 'minimize' },
        ...(WINDOWS
          ? [{ label: t('关闭窗口'), role: 'close' } as const]
          : [{ label: t('缩放'), role: 'zoom' } as const, separator, { label: t('前置全部窗口'), role: 'front' } as const]),
      ],
    },
    {
      label: t('帮助'),
      role: 'help',
      submenu: [
        { id: 'open-data', label: t('打开数据文件夹'), click: openFolder(userData) },
        { id: 'open-logs', label: t('打开日志文件夹'), click: openFolder(logDir) },
        ...(WINDOWS ? [separator, about] : []),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------------------
// Start and stop
// ---------------------------------------------------------------------------

function fatal(err: unknown) {
  log(`fatal: ${errorText(err)}`);
  dialog.showErrorBox(t('MAXLecture 无法启动'), t('{message}\n\n日志：{logDir}', { message: err instanceof Error ? err.message : String(err), logDir }));
  app.exit(1);
}

async function start() {
  rotate(mainLog);
  rotate(serverLog);
  log(`MAXLecture ${app.getVersion()} starting (Electron ${process.versions.electron}); data in ${userData}`);
  app.setAboutPanelOptions({ applicationName: app.name, applicationVersion: app.getVersion() });
  buildMenu();
  onLanguageChange(() => buildMenu()); // a language chosen in the settings: the menus speak it at once
  guardSession();

  const win = createWindow(); // shows the "starting" page at once
  mainWindow = win;

  const env = await resolveShellEnv({ env: process.env, home: app.getPath('home') });
  server = await startServerProcess(env);
  appOrigin = `http://127.0.0.1:${server.port}`;
  if (!win.isDestroyed()) await win.loadURL(`${appOrigin}/`);
}

process.on('uncaughtException', (err) => {
  log(`uncaught exception: ${errorText(err)}`);
});

if (WINDOWS) app.setAppUserModelId('com.maxlec.desktop'); // as in the installer: one icon on the taskbar

if (!app.requestSingleInstanceLock()) {
  app.quit(); // MAXLecture is already open: the running copy comes to the front (second-instance below)
} else {
  app.on('second-instance', focusMainWindow);
  app.on('web-contents-created', (_event, contents) => guardContents(contents));
  // One window: closing it quits the app, and the server with it.
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    quitting = true;
    // The server closes the database and exits (desktop/server.ts). Windows has no SIGTERM, kill() would end it at once:
    // there it stops by itself when the line to the app is closed.
    if (WINDOWS) {
      if (serverChild?.connected) serverChild.disconnect();
    } else serverChild?.kill('SIGTERM');
  });
  app.whenReady().then(start).catch(fatal);
}
