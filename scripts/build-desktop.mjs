#!/usr/bin/env node
// Builds MAXLecture for Mac and Windows (the Electron app in desktop/).
//
//   node scripts/build-desktop.mjs          what goes inside the app → build/desktop-app
//   node scripts/build-desktop.mjs --app    … then release/mac-<arch>/MAXLecture.app
//   node scripts/build-desktop.mjs --dmg    … then release/MAXLecture-<version>-<arch>.dmg (and the .app)
//   node scripts/build-desktop.mjs --release  … the .dmg for other people, in release/public/: signed with the
//                                           Developer ID certificate in this Mac's keychain, and notarized by Apple
//   node scripts/build-desktop.mjs --win    release/MAXLecture-Setup-<version>-x64.exe, the installer for 64-bit Windows.
//                                           Made on a Mac or on Windows; not signed, so Windows warns of an unknown publisher.
//                                           Its stage is build/desktop-app-win.
//
// --app and --dmg make a copy for this Mac only. --release needs access to Apple's notary service, one of:
//   APPLE_KEYCHAIN_PROFILE                               a profile saved with `xcrun notarytool store-credentials`
//   APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER    an App Store Connect API key (the first is the .p8 file)
//   MAXLEC_NOTARIZE_WITH=asc                             the `asc` command line tool, with the key it is signed in with
// Without it the installer is signed only: macOS still stops it on other people's Macs, and the script says so.
//
// build/desktop-app is a small project of its own (the "two package.json" layout of electron-builder):
//   main.cjs      desktop/main.ts, bundled           (Electron main process)
//   server.mjs    desktop/server.ts + src/server     (the local server, run by the app as a child process)
//   web/          the built web UI (vite build)
//   assets/       files the server reads at run time
//   node_modules  only the packages the two bundles import, at the versions this repo is locked to.
// Nothing is compiled: the one native module (better-sqlite3) comes with a ready-made binary for every platform
// that runs in Node and in Electron alike; the app keeps the one of the system it is built for.
//
// Next to that folder: build/THIRD-PARTY-LICENSES.txt, the licence texts of all packages inside, which goes into the
// app's Resources. The build stops when a package has none.
//
// The copy for other people does the same as the one for this Mac; only the signature differs.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as viteBuild } from 'vite';
import { packagesIn, packagesOfModules, thirdPartyLicenses } from './third-party-licenses.mjs';

/** What the app is called in Finder, the Dock and its menu, and the installer. Its data folder is not named after it (desktop/folders.ts). */
const APP_NAME = 'MAXLecture';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const forWindows = args.has('--win');
if (forWindows && ['--app', '--dmg', '--release'].some((a) => args.has(a))) throw new Error('--win is built on its own, without --app, --dmg or --release.');
const stageName = forWindows ? 'desktop-app-win' : 'desktop-app';
const stage = join(root, 'build', stageName);
/** The system the app is for. */
const target = forWindows ? { platform: 'win32', arch: 'x64' } : { platform: process.platform, arch: process.arch };
const forRelease = args.has('--release');
const wantDmg = forRelease || args.has('--dmg');
const wantApp = wantDmg || forWindows || args.has('--app');

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const pkg = readJson(join(root, 'package.json'));
const run = (cmd, argv, cwd = root) => execFileSync(cmd, argv, { cwd, stdio: 'inherit' });
// npm is a batch file on Windows, which only a shell starts; the arguments are all fixed words
const npm = (argv, cwd = root) => execFileSync('npm', argv, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
const step = (text) => console.log(`\n▸ ${text}`);

// 1. The web UI ---------------------------------------------------------------------------------------------
step('Web UI (typecheck + vite build) → dist/web');
npm(['run', 'typecheck']);
const webModules = new Set();
await viteBuild({
  root,
  plugins: [
    {
      name: 'maxlec-web-modules', // which packages the web UI is made of, for their licences
      generateBundle() {
        for (const id of this.getModuleIds()) webModules.add(id);
      },
    },
  ],
});
// style sheets that style sheets import are not among the modules
const styles = join(root, 'src', 'web', 'styles');
for (const file of readdirSync(styles).filter((name) => name.endsWith('.css'))) {
  for (const [, path] of readFileSync(join(styles, file), 'utf8').matchAll(/@import\s+["']([^."'][^"']*)["']/g)) webModules.add(join(root, 'node_modules', path));
}

// 2. The two bundles ----------------------------------------------------------------------------------------
step(`App code → build/${stageName}`);
mkdirSync(stage, { recursive: true });
for (const stale of ['main.cjs', 'server.mjs', 'web', 'assets']) rmSync(join(stage, stale), { recursive: true, force: true });

const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  packages: 'external', // npm packages stay in node_modules: they run exactly as they do in `npm run dev`
  metafile: true,
  legalComments: 'none',
  logLevel: 'warning',
};
const bundles = [
  await build({ ...common, entryPoints: [join(root, 'desktop', 'main.ts')], format: 'cjs', outfile: join(stage, 'main.cjs') }),
  await build({ ...common, entryPoints: [join(root, 'desktop', 'server.ts')], format: 'esm', outfile: join(stage, 'server.mjs') }),
];

// 3. Their npm packages -------------------------------------------------------------------------------------
const builtins = new Set(builtinModules);
const imported = new Set();
for (const { metafile } of bundles) {
  for (const output of Object.values(metafile.outputs)) {
    for (const { path, external } of output.imports) {
      if (!external || path.startsWith('node:') || builtins.has(path) || path === 'electron') continue;
      imported.add(path.startsWith('@') ? path.split('/').slice(0, 2).join('/') : path.split('/')[0]);
    }
  }
}
const dependencies = {};
for (const name of [...imported].sort()) {
  if (!pkg.dependencies?.[name]) {
    throw new Error(`"${name}" is imported by the desktop app but is not in package.json "dependencies"`);
  }
  dependencies[name] = readJson(join(root, 'node_modules', name, 'package.json')).version; // the installed version
}
const stagePackage = `${JSON.stringify(
  {
    name: pkg.name,
    productName: APP_NAME,
    version: pkg.version,
    description: `${APP_NAME}: lecture notes on a canvas, on your ${forWindows ? 'computer' : 'Mac'}`,
    author: APP_NAME,
    private: true,
    main: 'main.cjs',
    dependencies,
  },
  null,
  2,
)}\n`;
const stagePackageFile = join(stage, 'package.json');
const installed = existsSync(join(stage, 'node_modules')) && existsSync(stagePackageFile) && readFileSync(stagePackageFile, 'utf8') === stagePackage;
if (installed) {
  console.log(`packages unchanged (${Object.keys(dependencies).length}), keeping build/${stageName}/node_modules`);
} else {
  step(`npm packages of the app (${Object.keys(dependencies).join(', ')})`);
  rmSync(join(stage, 'node_modules'), { recursive: true, force: true });
  writeFileSync(stagePackageFile, stagePackage);
  // Start from the repo's lock file so the packages behind these get the versions the tests ran with.
  cpSync(join(root, 'package-lock.json'), join(stage, 'package-lock.json'));
  // No install scripts: none of these packages needs one (see below for the native module).
  // Were a package to come with a build for each system, take the one for the system the app is for.
  const system = forWindows ? [`--os=${target.platform}`, `--cpu=${target.arch}`] : [];
  npm(['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', ...system], stage);
}

// better-sqlite3 loads prebuilds/<platform>-<arch>.node. Keep the one of the system the app is for; drop the other platforms' and the
// SQLite sources the package carries for people who compile it themselves (about 26 MB together).
const sqlite = join(stage, 'node_modules', 'better-sqlite3');
const sqliteBinary = `${target.platform}-${target.arch}.node`;
if (!existsSync(join(sqlite, 'prebuilds', sqliteBinary))) {
  throw new Error(
    `better-sqlite3 has no ready-made binary for this system (prebuilds/${sqliteBinary}). ` +
      `Delete build/${stageName}/node_modules and build again; if it is still missing, this version of the package has to be compiled for Electron.`,
  );
}
for (const file of readdirSync(join(sqlite, 'prebuilds'))) {
  if (file !== sqliteBinary) rmSync(join(sqlite, 'prebuilds', file), { recursive: true, force: true });
}
for (const unused of ['deps', 'src', 'binding.gyp']) rmSync(join(sqlite, unused), { recursive: true, force: true });

// 4. Files next to the bundles ------------------------------------------------------------------------------
cpSync(join(root, 'dist', 'web'), join(stage, 'web'), { recursive: true });
mkdirSync(join(stage, 'assets'), { recursive: true });
cpSync(join(root, 'src', 'web', 'styles', 'smartkit-tokens.css'), join(stage, 'assets', 'smartkit-tokens.css'));

const licenses = join(root, 'build', 'THIRD-PARTY-LICENSES.txt');
const webPackages = packagesOfModules(webModules);
if (!webPackages.some((dir) => basename(dir) === 'react')) throw new Error('The packages of the web UI were not found: their licences would be missing.');
const packages = [...webPackages, ...packagesIn(join(stage, 'node_modules'))];
writeFileSync(licenses, thirdPartyLicenses(packages));
console.log(`licence texts of ${packages.length} packages → build/THIRD-PARTY-LICENSES.txt`);

if (!wantApp) {
  console.log('\nbuild/desktop-app is ready. Add --app, --dmg or --release to package it (--win for Windows).');
  process.exit(0);
}

// 5. The Windows installer --------------------------------------------------------------------------------------
const electronVersion = readJson(join(root, 'node_modules', 'electron', 'package.json')).version;
if (forWindows) {
  step(`${APP_NAME} for Windows → release/`);
  const { build: pack, Platform, Arch } = await import('electron-builder');
  await pack({
    projectDir: root,
    targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
    config: {
      appId: 'com.maxlec.desktop',
      productName: APP_NAME,
      electronVersion,
      directories: { app: `build/${stageName}`, output: 'release', buildResources: 'desktop/resources' },
      asar: false, // as on the Mac, see below
      extraResources: [{ from: licenses, to: 'THIRD-PARTY-LICENSES.txt' }],
      npmRebuild: false,
      electronLanguages: ['zh-CN', 'zh-TW', 'en-US'],
      win: { icon: 'desktop/resources/icon.png' },
      nsis: {
        artifactName: `${APP_NAME}-Setup-\${version}-\${arch}.\${ext}`,
        oneClick: false, // the user may choose the folder
        perMachine: false, // for this user only: no administrator needed
        allowToChangeInstallationDirectory: true,
        deleteAppDataOnUninstall: false, // the notes stay
        differentialPackage: false,
      },
      publish: null,
    },
  });
  console.log('\nDone. See release/.');
  process.exit(0);
}

// 6. MAXLecture.app (and the .dmg) ------------------------------------------------------------------------------
if (process.platform !== 'darwin') throw new Error('The Mac app can only be packaged on a Mac.');
const output = forRelease ? 'release/public' : 'release';
step(`${APP_NAME}.app${wantDmg ? ' + .dmg' : ''} → ${output}/`);
const { APPLE_KEYCHAIN_PROFILE, APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER, MAXLEC_NOTARIZE_WITH } = process.env;
/** The command that sends a file to Apple and waits for the answer; null when nothing is set up. It holds no secret. */
const submitCommand =
  MAXLEC_NOTARIZE_WITH === 'asc'
    ? (file) => ['asc', ['notarization', 'submit', '--file', file, '--wait']]
    : APPLE_KEYCHAIN_PROFILE
      ? (file) => ['xcrun', ['notarytool', 'submit', file, '--keychain-profile', APPLE_KEYCHAIN_PROFILE, '--wait']]
      : APPLE_API_KEY && APPLE_API_KEY_ID && APPLE_API_ISSUER
        ? (file) => ['xcrun', ['notarytool', 'submit', file, '--key', APPLE_API_KEY, '--key-id', APPLE_API_KEY_ID, '--issuer', APPLE_API_ISSUER, '--wait']]
        : null;
const notarizing = forRelease && submitCommand !== null;
/** Sends `upload` to Apple, then attaches the approval to `target`, so a Mac without internet accepts it too. */
function notarize(upload, target) {
  step(`Notarizing ${basename(target)} (Apple usually takes a few minutes)`);
  run(...submitCommand(upload));
  run('xcrun', ['stapler', 'staple', target]); // fails when Apple did not accept it
}
const { build: pack, Platform, Arch } = await import('electron-builder');
const arch = process.arch === 'arm64' ? Arch.arm64 : Arch.x64; // the app keeps this machine's better-sqlite3 binary
await pack({
  projectDir: root,
  targets: Platform.MAC.createTarget(wantDmg ? ['dmg'] : ['dir'], arch),
  config: {
    appId: 'com.maxlec.desktop',
    productName: APP_NAME,
    electronVersion,
    directories: { app: 'build/desktop-app', output, buildResources: 'desktop/resources' },
    // Plain files instead of an asar archive: the server reads fonts, wasm and the web UI from disk as it does in dev.
    asar: false,
    extraResources: [{ from: licenses, to: 'THIRD-PARTY-LICENSES.txt' }],
    npmRebuild: false, // nothing to compile (see step 3)
    electronLanguages: ['zh_CN', 'zh_TW', 'en'],
    mac: {
      category: 'public.app-category.education',
      icon: 'desktop/resources/icon.icns',
      ...(forRelease
        ? {
            // No `identity`: electron-builder takes the Developer ID Application certificate from the keychain.
            hardenedRuntime: true, // notarization asks for it
            entitlements: 'desktop/resources/entitlements.mac.plist',
            entitlementsInherit: 'desktop/resources/entitlements.mac.plist',
          }
        : {
            // Signed for this Mac only ("ad-hoc"): no Apple developer certificate is involved.
            identity: '-',
            hardenedRuntime: false,
          }),
      notarize: false, // done here instead (afterSign), so that every sign-in above works
    },
    // The .app gets its approval before it goes into the .dmg.
    afterSign: ({ appOutDir }) => {
      if (!notarizing) return;
      const app = join(appOutDir, `${APP_NAME}.app`);
      const zip = join(appOutDir, `${APP_NAME}-notarize.zip`);
      run('ditto', ['-c', '-k', '--keepParent', app, zip]);
      try {
        notarize(zip, app);
      } finally {
        rmSync(zip, { force: true });
      }
    },
    forceCodeSigning: forRelease, // stop rather than make an unsigned installer
    dmg: {
      title: APP_NAME,
      artifactName: `${APP_NAME}-\${version}-\${arch}.dmg`,
      writeUpdateInfo: false,
      sign: forRelease,
      icon: 'desktop/resources/icon.icns',
      // 660 x 400, which is also the size of the window. The sharper copy (@2x) beside it is picked up by itself.
      background: 'desktop/resources/dmg-background.png',
      iconSize: 128,
      // The middle of each icon: on the two light squares of the picture.
      contents: [
        { x: 180, y: 170, type: 'file' },
        { x: 480, y: 170, type: 'link', path: '/Applications' },
      ],
    },
    publish: null,
  },
});

// 7. The .dmg at Apple, then the check a buyer's Mac makes ------------------------------------------------------
if (forRelease) {
  const dmg = join(root, output, `${APP_NAME}-${pkg.version}-${process.arch}.dmg`);
  if (notarizing) {
    notarize(dmg, dmg);
    run('spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', '--verbose=2', dmg]);
  } else {
    console.warn('\nSigned, NOT notarized: do not give this installer to anyone yet (see the top of this script).');
  }
}
console.log(`\nDone. See ${output}/.`);
