// The licence texts of the open source packages that are inside the Mac app, as one file. Nearly all of these licences
// ask that their text goes along with every copy, and the bundled web UI keeps none of them.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Texts for packages that come without one: `<name>.txt`, taken from where the package's own pages point. */
const HAND_MADE = join(dirname(fileURLToPath(import.meta.url)), 'licenses');
const IS_LICENSE = /^(licen[cs]e|copying|notice)([-_.].*)?$/i;
const IS_CODE = /\.(js|mjs|cjs|ts|json|map)$/i;

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** Every package below a node_modules folder, nested ones too. */
export function packagesIn(nodeModules) {
  if (!existsSync(nodeModules)) return [];
  return readdirSync(nodeModules)
    .filter((name) => !name.startsWith('.'))
    .flatMap((name) => (name.startsWith('@') ? readdirSync(join(nodeModules, name)).map((sub) => join(nodeModules, name, sub)) : [join(nodeModules, name)]))
    .filter((dir) => existsSync(join(dir, 'package.json')))
    .flatMap((dir) => [dir, ...packagesIn(join(dir, 'node_modules'))]);
}

/** The packages the files a bundler read are from. Its ids can carry a marker before the path and a query behind it. */
export function packagesOfModules(ids) {
  const dirs = new Set();
  for (const id of ids) {
    const file = id.replace(/^\0/, '').replace(/[?#].*$/, '');
    const at = file.lastIndexOf(`${sep}node_modules${sep}`);
    if (at < 0) continue;
    const from = at + `${sep}node_modules${sep}`.length;
    const parts = file.slice(from).split(sep);
    dirs.add(file.slice(0, from) + parts.slice(0, parts[0].startsWith('@') ? 2 : 1).join(sep));
  }
  return [...dirs];
}

/** The licence files of a package, those of code it carries within it too (pdf.js keeps some next to its decoders). */
function licenseFiles(dir) {
  return readdirSync(dir)
    .filter((name) => name !== 'node_modules' && !name.startsWith('.'))
    .sort()
    .flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return licenseFiles(path);
      return IS_LICENSE.test(name) && !IS_CODE.test(name) ? [path] : [];
    });
}

/** Some packages have their licence only at the end of the readme. */
function licenseInReadme(dir) {
  const readme = readdirSync(dir).find((name) => /^readme(\.|$)/i.test(name));
  const section = readme && readFileSync(join(dir, readme), 'utf8').split(/^#+\s*licen[cs]e\s*$/im)[1];
  return section && /permission is hereby granted|redistribution and use|permission to use, copy/i.test(section) ? section.trim() : null;
}

/** One package: its name, version, licence name and every licence text it comes with. Throws when it has none. */
export function licenseOf(dir) {
  const { name, version, license, licenses, homepage, repository } = readJson(join(dir, 'package.json'));
  const files = licenseFiles(dir);
  const texts = files.map((file) => readFileSync(file, 'utf8').trim());
  if (!texts.length) {
    const own = join(HAND_MADE, `${name.replace('/', '__')}.txt`);
    const text = licenseInReadme(dir) ?? (existsSync(own) ? readFileSync(own, 'utf8').trim() : null);
    if (!text) throw new Error(`"${name}" ${version} goes into the app but has no licence text. Put it in scripts/licenses/${basename(own)}.`);
    texts.push(text);
  }
  const named = license ?? licenses;
  const url = homepage ?? (typeof repository === 'string' ? repository : repository?.url);
  return {
    name,
    version,
    license: typeof named === 'string' ? named : [named].flat().map((l) => l?.type).filter(Boolean).join(', ') || 'see below',
    url: url?.replace(/^git\+/, '').replace(/\.git$/, ''),
    texts: [...new Set(texts)],
  };
}

/** The file: a list of the packages, then the texts of each. */
export function thirdPartyLicenses(dirs) {
  const found = new Map();
  for (const dir of dirs) {
    const one = licenseOf(dir);
    found.set(`${one.name}@${one.version}`, one);
  }
  const all = [...found.values()].sort((a, b) => a.name.localeCompare(b.name, 'en') || a.version.localeCompare(b.version, 'en', { numeric: true }));
  const line = '='.repeat(80);
  return `${[
    'MAXLecture contains the software listed here. It belongs to its authors, who allow its use under the licences below.',
    'Electron and Chromium have their own files next to this one: LICENSE.electron.txt and LICENSES.chromium.html.',
    '',
    ...all.map((p) => `- ${p.name} ${p.version} (${p.license})`),
    ...all.flatMap((p) => ['', line, `${p.name} ${p.version} (${p.license})`, ...(p.url ? [p.url] : []), line, '', p.texts.join(`\n\n${'-'.repeat(80)}\n\n`)]),
  ].join('\n')}\n`;
}
