// The licence texts that go into the Mac app: every package inside has its own, or the build stops.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error a plain script, without types
import { licenseOf, packagesIn, packagesOfModules, thirdPartyLicenses } from '../../scripts/third-party-licenses.mjs';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'maxlec-licences-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function put(path: string, text: string | object) {
  const file = join(dir, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text));
}

describe('which packages are inside', () => {
  it('is every one in a node_modules folder, with scopes and nested ones', () => {
    put('node_modules/a/package.json', { name: 'a' });
    put('node_modules/a/node_modules/b/package.json', { name: 'b' });
    put('node_modules/@s/c/package.json', { name: '@s/c' });
    put('node_modules/.bin/a', '');
    expect(packagesIn(join(dir, 'node_modules')).sort()).toEqual(['@s/c', 'a', 'a/node_modules/b'].map((p) => join(dir, 'node_modules', p)));
  });

  it('is those the bundled files are from', () => {
    expect(packagesOfModules(['/app/src/main.tsx', '/app/node_modules/react/index.js', '\0/app/node_modules/react/cjs/react.js?commonjs-es-import', '/app/node_modules/@s/c/style.css', '/app/node_modules/a/node_modules/b/x.wasm?url', '\0vite/preload-helper.js']))
      .toEqual(['/app/node_modules/react', '/app/node_modules/@s/c', '/app/node_modules/a/node_modules/b']);
  });
});

describe('the licence of a package', () => {
  it('is all its licence files, also those of code it carries in a folder, but no code of that name', () => {
    put('p/package.json', { name: 'p', version: '1.0.0', license: 'MIT', repository: { url: 'git+https://example.com/p.git' } });
    put('p/LICENSE', 'the text');
    put('p/wasm/LICENSE_DECODER', 'the decoder’s text');
    put('p/license.js', 'code');
    put('p/node_modules/q/LICENSE', 'another package');
    expect(licenseOf(join(dir, 'p'))).toEqual({ name: 'p', version: '1.0.0', license: 'MIT', url: 'https://example.com/p', texts: ['the text', 'the decoder’s text'] });
  });

  it('is the end of its readme when that has the whole text, and none stops the build', () => {
    put('p/package.json', { name: 'p', version: '1.0.0', license: 'MIT' });
    put('p/README.md', '# p\n\n## License\n\nMIT\n\nPermission is hereby granted, free of charge');
    expect(licenseOf(join(dir, 'p')).texts).toEqual(['MIT\n\nPermission is hereby granted, free of charge']);
    put('p/README.md', '# p\n\n## License\n\nMIT');
    expect(() => thirdPartyLicenses([join(dir, 'p')])).toThrow(/"p" 1\.0\.0 goes into the app but has no licence text/);
  });

  it('is in the file once for a package that is there twice', () => {
    for (const at of ['a', 'b']) {
      put(`${at}/package.json`, { name: 'p', version: '1.0.0', license: 'MIT' });
      put(`${at}/LICENSE`, 'the text');
    }
    const file = thirdPartyLicenses([join(dir, 'a'), join(dir, 'b')]) as string;
    expect(file.split('the text')).toHaveLength(2);
    expect(file).toContain('- p 1.0.0 (MIT)');
  });
});
