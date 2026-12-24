import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CanvasBoxSchema,
  FoldLevelsOutputSchema,
  JsonExtractionError,
  SkeletonOutputSchema,
  WorkspaceSnapshotSchema,
  extractAndValidateJson,
} from '../../src/shared/schemas';
import { BOX_TYPES } from '../../src/shared/types';
import { createBox } from '../../src/shared/factories';
import { makeSampleSnapshot } from '../helpers/sampleSnapshot';

describe('extractAndValidateJson', () => {
  const skeleton = {
    title: '第 3 章 约束优化',
    nodes: [
      {
        title: '约束优化',
        paragraphRange: [0, 9],
        children: [
          {
            title: '拉格朗日乘子法',
            paragraphRange: [0, 4],
            children: [{ title: '几何直觉', paragraphRange: [0, 1] }],
          },
        ],
      },
    ],
  };

  it('parses JSON wrapped in ```json fences with surrounding prose', () => {
    const raw = `好的，下面是知识框架：\n\n\`\`\`json\n${JSON.stringify(skeleton, null, 2)}\n\`\`\`\n\n希望对你有帮助。`;
    const out = extractAndValidateJson(raw, SkeletonOutputSchema);
    expect(out).toEqual(skeleton);
  });

  it('parses bare JSON with prose, braces inside strings and trailing commas', () => {
    const raw = `Here: {"takeaway":"沿负梯度走 {下降}","key":["步长",],"interactiveSuggestion":null,} done`;
    const out = extractAndValidateJson(raw, FoldLevelsOutputSchema);
    expect(out.takeaway).toBe('沿负梯度走 {下降}');
    expect(out.key).toEqual(['步长']);
  });

  it('throws JsonExtractionError when there is no JSON or validation fails', () => {
    expect(() => extractAndValidateJson('no json here', SkeletonOutputSchema)).toThrow(JsonExtractionError);
    try {
      extractAndValidateJson('```json\n{"title":"x","nodes":[]}\n```', SkeletonOutputSchema);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(JsonExtractionError);
      expect((e as JsonExtractionError).code).toBe('INVALID_MODEL_JSON');
    }
  });
});

describe('canvas schemas', () => {
  it('accepts every box type (discriminated union)', () => {
    for (const type of BOX_TYPES) {
      const box = createBox({ type, workspaceId: 'ws1' });
      expect(CanvasBoxSchema.safeParse(box).success, type).toBe(true);
    }
  });

  it('rejects a payload that does not match its type', () => {
    const note = createBox({ type: 'note', workspaceId: 'ws1' });
    const bad = { ...note, type: 'fold' };
    expect(CanvasBoxSchema.safeParse(bad).success).toBe(false);
  });

  it('a card names its section, what was added to it names the card and the page it is for', () => {
    const card = createBox({ type: 'fold', workspaceId: 'ws1', treeNodeId: 'n1', payload: { pages: [3, 4] } });
    const note = createBox({ type: 'note', workspaceId: 'ws1', homeId: card.id });
    const onPage = createBox({ type: 'note', workspaceId: 'ws1', page: { sourceId: 'src', page: 13, y: 0.25 } });
    expect([card, note, onPage].map((b) => CanvasBoxSchema.parse(b))).toEqual([card, note, onPage]);
    expect([card, note].map((b) => Object.keys(b).sort())).toEqual([['id', 'payload', 'treeNodeId', 'type', 'workspaceId'], ['homeId', 'id', 'page', 'payload', 'type', 'workspaceId']]);
    expect([note.page, onPage.homeId]).toEqual([null, null]);
  });

  it('a card the user made wider or narrower keeps that width; one without is read as before', () => {
    const wide = createBox({ type: 'fold', workspaceId: 'ws1', payload: { width: 412 } });
    const plain = createBox({ type: 'fold', workspaceId: 'ws1' });
    expect(CanvasBoxSchema.parse(wide)).toEqual(wide);
    expect(CanvasBoxSchema.parse(plain)).toEqual(plain);
    expect('width' in plain.payload).toBe(false);
    expect(CanvasBoxSchema.safeParse({ ...wide, payload: { ...wide.payload, width: -3 } }).success).toBe(false);
  });

  it('a document that was saved before anything could be made for a page is read as it is', () => {
    const { page: _none, ...before } = createBox({ type: 'note', workspaceId: 'ws1', homeId: 'card' });
    expect(CanvasBoxSchema.parse(before)).toEqual({ ...before, page: null });
  });

  it('validates the shared sample snapshot', () => {
    const result = WorkspaceSnapshotSchema.safeParse(makeSampleSnapshot());
    expect(result.success).toBe(true);
  });
});

describe('smartkit-tokens.css', () => {
  const css = readFileSync(resolve(__dirname, '../../src/web/styles/smartkit-tokens.css'), 'utf8');

  it('contains SmartKit neutral colors', () => {
    for (const hex of ['#F8F9FB', '#111316', '#37352F', '#416FA2', '#FFFFFF', '#24272C', '#3D5066', '#B1D1F4']) {
      expect(css).toContain(hex);
    }
  });

  it('defines all 9 color families x 8 steps', () => {
    for (const family of ['gray', 'blue', 'teal', 'green', 'yellow', 'orange', 'red', 'pink', 'purple']) {
      expect(css).toContain(`--sk-${family}-`);
      for (const step of ['surface', 'soft', 'mid', 'strong', 'solid', 'text', 'deep', 'on']) {
        expect(css).toContain(`--sk-${family}-${step}:`);
      }
    }
  });

  it('defines the six font sizes, radii and motion curve', () => {
    for (const size of ['34px', '22px', '15px', '13px', '12px', '11px']) expect(css).toContain(size);
    for (const r of ['24px', '16px', '12px', '10px', '9999px', '44px']) expect(css).toContain(r);
    expect(css).toContain('cubic-bezier(0.32, 0.72, 0, 1)');
    expect(css).toContain('blur(20px)');
  });
});
