// Radii and font weights come from the SmartKit variables, never as numbers written
// into a component or a style sheet, so that everything looks the same.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '../../src/web');
const TOKENS = 'styles/smartkit-tokens.css'; // where the numbers live

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(tsx?|css)$/.test(name) ? [path] : [];
  });
}

/** Every line of the web sources, but the token sheet, that matches `pattern`, as "file:line: text". */
function offending(pattern: RegExp): string[] {
  return sources(ROOT)
    .filter((path) => relative(ROOT, path) !== TOKENS)
    .flatMap((path) =>
      readFileSync(path, 'utf8')
        .split('\n')
        .flatMap((line, i) => (pattern.test(line) ? [`${relative(ROOT, path)}:${i + 1}: ${line.trim()}`] : [])),
    );
}

describe('the design system', () => {
  it('no radius is written as a number (0 aside): it is one of the --sk-radius-* variables', () => {
    expect(offending(/border-?radius:\s*['"]?[1-9]/i)).toEqual([]);
  });

  it('no font weight is written as a number: bold is var(--sk-weight-tag)', () => {
    expect(offending(/font-?weight:\s*['"]?[1-9]/i)).toEqual([]);
  });
});
