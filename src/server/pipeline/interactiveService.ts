// InteractiveBox generation. The strong model writes one self-contained HTML file; the server
// returns it raw. The error bridge (src/shared/sandboxBridge.ts) is injected by the web at render time, and the
// iframe runs with sandbox="allow-scripts" only.
import type { ModelGatewayAdapter } from '../../shared/adapters';
import type { Language } from '../../shared/i18n';
import { ApiError } from '../http';
import { inLanguage } from './language';

export interface InteractiveBundleParams {
  topic: string;
  contextText: string;
  prompt: string;
  /** Present when revising: the current code. */
  previousHtml?: string;
  /** Runtime error reported by the sandbox bridge (auto-fix). */
  runtimeError?: string;
  /** Free-form change request (incremental tweak). */
  instruction?: string;
  signal?: AbortSignal;
  /** What the demo says, by default in the language of the settings (language.ts). */
  language?: Language;
}

export const INTERACTIVE_SYSTEM_PROMPT = [
  'You build small interactive teaching demos (parameter sliders, step-through animations, interactive charts)',
  'that run inside a sandboxed iframe on a study canvas.',
  'Output ONE complete, self-contained HTML document and nothing else: <!DOCTYPE html> … </html>.',
  'Rules:',
  '- All CSS and JavaScript inline. Use SVG, Canvas or DOM. No external scripts, styles, fonts, images or CDNs;',
  '  no http(s) URLs at all. No fetch/XMLHttpRequest/WebSocket, no localStorage/sessionStorage/cookies,',
  '  no window.parent/top access, no alert/confirm/prompt, no forms that submit.',
  '- Fill the viewport (width 100%, height 100vh) and adapt to resizes; the frame is about 520×420 px.',
  '- Calm, clean look: system font stack (-apple-system, "PingFang SC", sans-serif), white or very light gray',
  '  background, dark text #1d1d1f, one blue accent #0a84ff, 16px rounded cards, 12px rounded inputs, generous spacing.',
  '- Label every control and show live values. Keep the code readable and free of runtime errors.',
  '- The text that the student reads follows the rules for the language below; the code itself stays in English.',
].join('\n');

const MAX_CONTEXT_CHARS = 8000;
const MAX_PREVIOUS_HTML_CHARS = 60_000;

export function buildInteractiveUserPrompt(p: InteractiveBundleParams): string {
  const parts = [`Topic: ${p.topic}`];
  if (p.contextText.trim()) parts.push(`Course material:\n<<<\n${p.contextText.slice(0, MAX_CONTEXT_CHARS)}\n>>>`);
  parts.push(`Demo request: ${p.prompt}`);
  if (p.previousHtml) {
    parts.push(`Current code of the demo:\n<<<\n${p.previousHtml.slice(0, MAX_PREVIOUS_HTML_CHARS)}\n>>>`);
    if (p.runtimeError) parts.push(`The demo throws this runtime error in the browser:\n${p.runtimeError}\nFix the cause.`);
    if (p.instruction) parts.push(`Change request: ${p.instruction}`);
    parts.push('Return the full updated HTML document, keeping everything that already works.');
  } else {
    if (p.instruction) parts.push(`Extra request: ${p.instruction}`);
    if (p.runtimeError) parts.push(`Avoid this error seen before: ${p.runtimeError}`);
  }
  return parts.join('\n\n');
}

/** Pull one HTML document out of model text (fences, prose around it). Throws MODEL_ERROR when there is none. */
export function extractHtmlDocument(text: string): string {
  const fenced = [...text.matchAll(/```(?:html|HTML)?\s*\n?([\s\S]*?)```/g)].map((m) => m[1].trim());
  const candidates = [...fenced, text.trim()];
  for (const c of candidates) {
    const start = c.search(/<!doctype html|<html[\s>]/i);
    if (start >= 0) {
      const endIdx = c.toLowerCase().lastIndexOf('</html>');
      return endIdx > start ? c.slice(start, endIdx + '</html>'.length) : c.slice(start);
    }
  }
  for (const c of candidates) {
    if (/<(div|svg|canvas|script|style|body|main|section)[\s>]/i.test(c)) {
      return `<!DOCTYPE html>\n<html><head><meta charset="utf-8"></head><body>\n${c}\n</body></html>`;
    }
  }
  throw new ApiError('MODEL_ERROR', 'The model did not return an HTML document');
}

export async function generateInteractiveBundle(gateway: ModelGatewayAdapter, params: InteractiveBundleParams): Promise<string> {
  const res = await gateway.generateText({
    tier: 'strong',
    system: inLanguage(INTERACTIVE_SYSTEM_PROMPT, params.language),
    messages: [{ role: 'user', content: buildInteractiveUserPrompt(params) }],
    maxTokens: 16000,
    signal: params.signal,
  });
  return extractHtmlDocument(res.text);
}
