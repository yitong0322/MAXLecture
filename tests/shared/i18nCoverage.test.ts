// Every text of the interface goes through t() and has its English. Read off the code
// itself, so that a text added anywhere — by any part of the app, at any time — is held to it:
// - a string with Chinese in it (characters or Chinese punctuation) in src/web, src/shared, src/server or desktop/ is the
//   first argument of t() (or of the other helpers), a plain literal; never a template, JSX text or a bare string;
// - every text given to t() has an entry in the English table.
// Not read: comments, tests, the tables themselves, and the rules the model is given in Chinese on purpose.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseAst } from 'rolldown/parseAst';
import { describe, expect, it } from 'vitest';
import { EN, TABLES } from '../../src/shared/i18n/en';

const ROOT = join(__dirname, '../..');
const SCANNED = ['src/web', 'src/shared', 'src/server', 'desktop'];
/** Where Chinese stays Chinese on purpose. */
const EXEMPT = [
  'src/shared/i18n/', // the helpers, and the English table under its Chinese keys
  'src/web/utils/tNode.tsx', // the helper for sentences with a button in them
  'src/server/pipeline/language.ts', // the rules for writing Chinese, given to the model in Chinese as well
  'src/shared/backupFolder.ts', // the name of the backups' folder on disk, the same in either language
  'src/server/guide/words.ts', // the guide of a first launch: canvas content, written in both languages there (held to it by tests/server/guide.test.ts)
  'src/shared/summaryAsk.ts', // the words a student writes to ask for cards of replies: read, never shown
];
/** The helpers, and which of their arguments is the text in Chinese. */
const HELPERS: Record<string, number> = { t: 0, tNode: 0, textIn: 1, inEveryLanguage: 0 };
/** Chinese characters, and Chinese punctuation (「」、。，：（）…), which an English sentence must not have either. */
const CHINESE = /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u;

interface AstNode {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourcesUnder(path);
    return /\.tsx?$/.test(name) && !name.endsWith('.d.ts') ? [path] : [];
  });
}

const files = SCANNED.flatMap((dir) => sourcesUnder(join(ROOT, dir)))
  .map((path) => relative(ROOT, path))
  .filter((file) => !EXEMPT.some((e) => file.startsWith(e)));

const isNode = (x: unknown): x is AstNode => !!x && typeof x === 'object' && typeof (x as AstNode).type === 'string';

/** Every node of a file with its parent. */
function* walk(node: AstNode, parent: AstNode | null = null): Generator<[AstNode, AstNode | null]> {
  yield [node, parent];
  for (const [key, value] of Object.entries(node)) {
    if (key === 'parent') continue;
    if (Array.isArray(value)) for (const child of value) if (isNode(child)) yield* walk(child, node);
    if (isNode(value)) yield* walk(value, node);
  }
}

const helperOf = (call: AstNode): string | null => {
  const callee = call.callee as AstNode;
  return call.type === 'CallExpression' && callee.type === 'Identifier' && (callee.name as string) in HELPERS ? (callee.name as string) : null;
};

const textOf = (node: AstNode): string | null => {
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral') return (node.quasis as AstNode[]).map((q) => (q.value as { cooked: string }).cooked).join('${}');
  if (node.type === 'JSXText') return node.value as string;
  return null;
};

interface Found {
  /** Chinese not given to a helper, as "file:line: text". */
  bare: string[];
  /** The keys given to the helpers ("中文" or "中文|ctx"), each with where it is. */
  keys: Map<string, string>;
  /** Calls of a helper whose text is not a plain literal. */
  unread: string[];
}

function read(): Found {
  const found: Found = { bare: [], keys: new Map(), unread: [] };
  for (const file of files) {
    const source = readFileSync(join(ROOT, file), 'utf8');
    const lineOf = (at: number) => source.slice(0, at).split('\n').length;
    const where = (node: AstNode) => `${file}:${lineOf(node.start)}`;
    const ast = parseAst(source, { lang: file.endsWith('.tsx') ? 'tsx' : 'ts' }, file) as unknown as AstNode;
    for (const [node, parent] of walk(ast)) {
      const helper = helperOf(node);
      if (helper) {
        const args = node.arguments as AstNode[];
        const text = args[HELPERS[helper]];
        if (text?.type !== 'Literal' || typeof text.value !== 'string') {
          found.unread.push(`${where(node)}: ${source.slice(node.start, node.end)}`);
          continue;
        }
        const params = args[HELPERS[helper] + 1];
        const ctx = params?.type === 'ObjectExpression'
          ? (params.properties as AstNode[]).find((p) => (p.key as AstNode | undefined)?.name === 'ctx')?.value as AstNode | undefined
          : undefined;
        const key = ctx?.type === 'Literal' ? `${text.value}|${ctx.value as string}` : text.value;
        if (!found.keys.has(key)) found.keys.set(key, where(node));
        continue;
      }
      const text = textOf(node);
      if (text === null || !CHINESE.test(text)) continue;
      const given = parent && helperOf(parent) && (parent.arguments as AstNode[])[HELPERS[helperOf(parent)!]] === node;
      if (!given) found.bare.push(`${where(node)}: ${source.slice(node.start, node.end).trim().slice(0, 100)}`);
    }
  }
  return found;
}

const found = read();
const placeholders = (text: string) => [...new Set([...text.matchAll(/\{(\w+)(?:\|[^{}|]*\|[^{}|]*)?\}/g)].map((m) => m[1]))].sort();

describe('every text of the interface goes through t()', () => {
  it('reads the code it is meant to', () => {
    expect(files.length).toBeGreaterThan(150);
    expect(files).toContain('src/web/App.tsx');
    expect(files).toContain('desktop/main.ts');
    expect(found.keys.size).toBeGreaterThan(300);
  });

  it('no Chinese is shown without it: in src/web, src/shared, src/server and desktop/, comments and the tables aside', () => {
    expect(found.bare).toEqual([]);
  });

  it('what it is given is a plain string, so that its English can be looked up here', () => {
    expect(found.unread).toEqual([]);
  });
});

describe('the English table', () => {
  it('has the English of every text given to t()', () => {
    expect([...found.keys].filter(([key]) => !(key in EN)).map(([key, at]) => `${at}: ${key}`)).toEqual([]);
  });

  it('has no blank English, and no Chinese in it', () => {
    expect(Object.entries(EN).filter(([, en]) => !en.trim() || CHINESE.test(en))).toEqual([]);
  });

  it('keeps the numbers and names of a text: the same placeholders in both languages', () => {
    const lost = Object.entries(EN).filter(([zh, en]) => placeholders(zh.split('|')[0]).join() !== placeholders(en).join());
    expect(lost).toEqual([]);
  });

  it('has each text in one of its parts only', () => {
    const seen = new Map<string, string>();
    const twice: string[] = [];
    for (const [table, entries] of Object.entries(TABLES)) {
      for (const key of Object.keys(entries)) {
        if (seen.has(key)) twice.push(`${key}: ${seen.get(key)} and ${table}`);
        else seen.set(key, table);
      }
    }
    expect(twice).toEqual([]);
  });
});
