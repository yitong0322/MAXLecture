// What the import panel says when an import fails. A failed model call used to say only "try again or pick another
// model", while the reason (e.g. the user's Codex default model is not open to their ChatGPT account) stayed hidden.
import { describe, expect, it } from 'vitest';
import { describeImportError } from '../../src/web/store/imports';

describe('describeImportError', () => {
  it('a failed model call says what to do and, under it, the reason the model gave', () => {
    const text = describeImportError('MODEL_ERROR', "codex CLI failed: The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account.");
    expect(text).toBe("调用 AI 模型失败，请稍后重试，或在「设置」里换一个模型。\n原因：codex CLI failed: The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account.");
  });

  it('without a reason it says only what to do', () => {
    expect(describeImportError('MODEL_ERROR', '')).toBe('调用 AI 模型失败，请稍后重试，或在「设置」里换一个模型。');
  });

  it('a very long reason is cut', () => {
    const text = describeImportError('MODEL_ERROR', 'x'.repeat(1000));
    expect(text.split('\n')[1].length).toBeLessThanOrEqual(3 + 240 + 1);
    expect(text.endsWith('…')).toBe(true);
  });

  it('the other known failures read as before', () => {
    expect(describeImportError('UNSUPPORTED_FORMAT', 'a.txt')).toBe('暂不支持这种文件。可以导入 PDF、Word（.docx）、PowerPoint（.pptx）和 Markdown（.md）。');
    expect(describeImportError(undefined, 'boom')).toBe('导入失败：boom');
  });
});
