// An interactive figure: a self-contained page written by AI, running in a sandboxed iframe. On the canvas it is a tile;
// pressed, it opens large over the canvas, where it can be used, changed with a line of text, or repaired.
// - Security: sandbox is exactly "allow-scripts" (never allow-same-origin), content goes in via
//   srcdoc after wrapHtmlWithErrorBridge, which forwards window errors to us with postMessage.
// - Errors of this block's own iframe show a banner with "一键让 AI 自动修复" (POST /interactive/revise).
// The interactive endpoints do not save: we flushSave() before calling and write the result into the store.
import { Sparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { t } from '../../../shared/i18n';
import { api } from '../../api/client';
import { findBox, useWorkspaceStore } from '../../store/workspaceStore';
import { newId, nowIso } from '../../../shared/factories';
import { wrapHtmlWithErrorBridge } from '../../../shared/sandboxBridge';
import type { SandboxErrorMessage } from '../../../shared/api';
import type { InteractiveBox, InteractiveBoxPayload } from '../../../shared/types';
import { familyVar } from '../shared/colors';
import './blocks.css';

/** The only sandbox token the iframe may have. Never add allow-same-origin. */
export const INTERACTIVE_SANDBOX = 'allow-scripts';

const S = {
  root: { height: 'min(720px, 72vh)', display: 'flex', flexDirection: 'column', gap: 10, color: 'var(--sk-ink)', fontSize: 'var(--sk-font-caption)' },
  stage: {
    position: 'relative',
    flex: 1,
    minHeight: 0,
    borderRadius: 'var(--sk-radius-info)',
    overflow: 'hidden',
    background: 'var(--sk-page)',
    border: '0.5px solid var(--sk-border)',
  },
  iframe: { width: '100%', height: '100%', border: 'none', display: 'block', background: 'var(--sk-card)' },
  center: {
    position: 'absolute',
    inset: 0,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    padding: 16,
    textAlign: 'center',
    color: 'var(--sk-ink2)',
    lineHeight: 'var(--sk-line-body)',
  },
  busy: {
    position: 'absolute',
    inset: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'var(--sk-glass-gradient)',
    backdropFilter: 'var(--sk-glass-blur)',
    WebkitBackdropFilter: 'var(--sk-glass-blur)',
    color: 'var(--sk-ink2)',
    fontSize: 'var(--sk-font-caption)',
  },
  banner: {
    flex: 'none',
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '8px 10px',
    borderRadius: 'var(--sk-radius-input)',
    background: 'var(--sk-red-surface)',
    color: 'var(--sk-danger)',
    fontSize: 'var(--sk-font-tag)',
  },
  bannerText: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  form: { display: 'flex', gap: 6, flex: 'none' },
  input: {
    flex: 1,
    minWidth: 0,
    padding: '7px 10px',
    borderRadius: 'var(--sk-radius-input)',
    border: '0.5px solid var(--sk-border)',
    background: 'var(--sk-page)',
    color: 'var(--sk-ink)',
    fontFamily: 'inherit',
    fontSize: 'var(--sk-font-caption)',
    outline: 'none',
  },
  primary: {
    flex: 'none',
    padding: '7px 12px',
    border: 'none',
    borderRadius: 'var(--sk-radius-input)',
    background: 'var(--sk-primary-fill)',
    color: 'var(--sk-on-primary-fill)',
    fontFamily: 'inherit',
    fontSize: 'var(--sk-font-tag)',
    fontWeight: 'var(--sk-weight-tag)',
    cursor: 'pointer',
  },
  danger: {
    flex: 'none',
    padding: '5px 10px',
    border: 'none',
    borderRadius: 'var(--sk-radius-input)',
    background: 'var(--sk-danger-solid)',
    color: 'var(--sk-red-on)',
    fontFamily: 'inherit',
    fontSize: 'var(--sk-font-tag)',
    fontWeight: 'var(--sk-weight-tag)',
    cursor: 'pointer',
  },
  ghost: {
    flex: 'none',
    padding: '5px 8px',
    border: 'none',
    background: 'transparent',
    color: 'var(--sk-ink2)',
    fontFamily: 'inherit',
    fontSize: 'var(--sk-font-tag)',
    cursor: 'pointer',
  },
} satisfies Record<string, CSSProperties>;

// ---------------------------------------------------------------------------
// Actions (exported so other boxes can e.g. create an InteractiveBox and start generating it right away)
// ---------------------------------------------------------------------------

/** Box ids with a generate/revise request in flight in this tab (a persisted 'generating' without one is stale). */
const inFlight = new Set<string>();

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function patchBox(boxId: string, patch: Partial<InteractiveBoxPayload> | ((p: InteractiveBoxPayload) => InteractiveBoxPayload)) {
  // AI results are not undo steps: revisionHistory keeps every version.
  useWorkspaceStore.getState().updateBoxPayload<'interactive'>(boxId, patch, { history: false });
}

function applyBundle(boxId: string, htmlBundle: string, instruction: string) {
  patchBox(boxId, (old) => ({
    ...old,
    htmlBundle,
    status: 'ready',
    lastRuntimeError: null,
    revisionHistory: [...old.revisionHistory, { id: newId('rev'), instruction, htmlBundle, createdAt: nowIso() }],
  }));
}

/** Last failure of a generation, by box id (cleared when a new one starts). */
const generationErrors = new Map<string, string>();

/** Generate the box's htmlBundle from its prompt. Throws on failure (after marking the box). */
export async function generateInteractiveBox(boxId: string): Promise<void> {
  const box = findBox(useWorkspaceStore.getState(), boxId, 'interactive');
  if (!box || inFlight.has(boxId)) return;
  const p = box.payload;
  const prompt = p.prompt.trim() || p.title.trim();
  if (!prompt) throw new Error(t('请先写下想要的互动图解'));
  inFlight.add(boxId);
  generationErrors.delete(boxId);
  const previous = p.status;
  patchBox(boxId, { status: 'generating' });
  try {
    await useWorkspaceStore.getState().flushSave();
    const { htmlBundle } = await api.generateInteractive(box.workspaceId, { boxId, topic: p.title.trim() || prompt, prompt });
    applyBundle(boxId, htmlBundle, prompt);
  } catch (e) {
    // Generation started from a card has no caller showing the error, so keep it for the block to show.
    generationErrors.set(boxId, errorText(e));
    patchBox(boxId, { status: p.htmlBundle ? (previous === 'generating' ? 'ready' : previous) : 'error' });
    throw e;
  } finally {
    inFlight.delete(boxId);
  }
}

/** Revise the current code with a one-line instruction or a runtime error to fix. Throws on failure. */
export async function reviseInteractiveBox(boxId: string, change: { instruction?: string; runtimeError?: string }): Promise<void> {
  const box = findBox(useWorkspaceStore.getState(), boxId, 'interactive');
  if (!box || inFlight.has(boxId)) return;
  inFlight.add(boxId);
  const previous = box.payload.status;
  patchBox(boxId, { status: 'generating' });
  try {
    await useWorkspaceStore.getState().flushSave();
    const body = change.runtimeError ? { boxId, runtimeError: change.runtimeError } : { boxId, instruction: change.instruction };
    const { htmlBundle } = await api.reviseInteractive(box.workspaceId, body);
    applyBundle(boxId, htmlBundle, change.runtimeError ? t('自动修复：{runtimeError}', { runtimeError: change.runtimeError }) : (change.instruction ?? ''));
  } catch (e) {
    patchBox(boxId, { status: previous === 'generating' ? 'ready' : previous });
    throw e;
  } finally {
    inFlight.delete(boxId);
  }
}

function isSandboxError(data: unknown): data is SandboxErrorMessage {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  return d.type === 'MAXLEC_SANDBOX_ERROR' && typeof d.boxId === 'string' && typeof d.message === 'string';
}

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------

/** On the canvas: its name and how far it is. */
export function InteractiveTile({ box, selected }: { box: InteractiveBox; selected: boolean }) {
  const { title, prompt, status, htmlBundle, lastRuntimeError } = box.payload;
  const generating = status === 'generating' && inFlight.has(box.id);
  const state = generating ? t('AI 正在生成…') : lastRuntimeError ? t('运行出错，点开修复') : htmlBundle ? t('点开操作') : status === 'error' ? t('生成失败，点开重试') : t('还没生成');
  return (
    <button
      type="button"
      className="mx-block mx-tile"
      data-box-type="interactive"
      data-box-id={box.id}
      data-selected={selected}
      title={prompt || title}
      onClick={() => useWorkspaceStore.getState().openBox(box.id)}
    >
      <span className="mx-tile-sign" style={{ background: familyVar('purple', 'surface'), color: familyVar('purple', 'text') }}>
        <Sparkles size={16} aria-hidden />
      </span>
      <span className="mx-tile-words">
        <strong>{title || prompt || t('互动图解')}</strong>
        <span>{state}</span>
      </span>
    </button>
  );
}

/** Opened, over the canvas. */
export function InteractiveView({ box }: { box: InteractiveBox }) {
  const p = box.payload;
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [busy, setBusy] = useState<null | 'generate' | 'revise' | 'fix'>(null);
  const [apiErrorState, setApiError] = useState<string | null>(null);
  const apiError = apiErrorState ?? (p.status === 'error' ? (generationErrors.get(box.id) ?? null) : null);
  const [tweak, setTweak] = useState('');

  const srcDoc = useMemo(() => (p.htmlBundle ? wrapHtmlWithErrorBridge(p.htmlBundle, box.id) : ''), [p.htmlBundle, box.id]);

  // Runtime errors: only from this box's own iframe, and only for this box id.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isSandboxError(event.data) || event.data.boxId !== box.id) return;
      const frame = iframeRef.current?.contentWindow;
      if (!frame || event.source !== frame) return;
      const message = event.data.message.slice(0, 2000);
      const current = findBox(useWorkspaceStore.getState(), box.id, 'interactive');
      if (current && current.payload.lastRuntimeError !== message) patchBox(box.id, { lastRuntimeError: message });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [box.id]);

  const run = async (kind: 'generate' | 'revise' | 'fix', action: () => Promise<void>) => {
    setBusy(kind);
    setApiError(null);
    try {
      await action();
      return true;
    } catch (e) {
      setApiError(errorText(e));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const generating = busy !== null || (p.status === 'generating' && inFlight.has(box.id));
  const hasCode = !!p.htmlBundle;

  const submitTweak = async (e: FormEvent) => {
    e.preventDefault();
    const instruction = tweak.trim();
    if (!instruction || generating) return;
    if (!hasCode) {
      // nothing to revise yet: use the line as the prompt
      patchBox(box.id, { prompt: instruction });
      if (await run('generate', () => generateInteractiveBox(box.id))) setTweak('');
      return;
    }
    if (await run('revise', () => reviseInteractiveBox(box.id, { instruction }))) setTweak('');
  };

  const autoFix = () => {
    if (p.lastRuntimeError) void run('fix', () => reviseInteractiveBox(box.id, { runtimeError: p.lastRuntimeError! }));
  };

  const busyLabel = busy === 'fix' ? t('AI 正在修复…') : busy === 'revise' ? t('AI 正在修改…') : t('AI 正在生成互动图解…');

  return (
    <div style={S.root}>
      <div data-testid="interactive-stage" style={S.stage}>
        {hasCode ? (
          <iframe ref={iframeRef} sandbox={INTERACTIVE_SANDBOX} srcDoc={srcDoc} title={p.title || t('互动图解')} style={S.iframe} />
        ) : (
          <div style={S.center}>
            <div>{p.prompt ? t('「{prompt}」', { prompt: p.prompt }) : t('在下方写一句想看的互动演示，AI 会生成可拖动、可操作的图解。')}</div>
            {p.prompt && !generating ? (
              <button type="button" className="sk-pressable" style={S.primary} onClick={() => void run('generate', () => generateInteractiveBox(box.id))}>
                {p.status === 'error' || p.status === 'generating' ? t('重新生成') : t('生成互动图解')}
              </button>
            ) : null}
          </div>
        )}
        {generating ? <div style={S.busy}>{busyLabel}</div> : null}
      </div>

      {p.lastRuntimeError && !generating ? (
        <div role="alert" style={S.banner}>
          <span style={S.bannerText} title={p.lastRuntimeError}>
            {t('运行出错：{error}', { error: p.lastRuntimeError })}
          </span>
          <button type="button" className="sk-pressable" style={S.danger} onClick={autoFix}>
            {t('一键让 AI 自动修复')}
          </button>
          <button type="button" style={S.ghost} onClick={() => patchBox(box.id, { lastRuntimeError: null })}>
            {t('忽略')}
          </button>
        </div>
      ) : null}
      {apiError && !generating ? (
        <div role="alert" style={S.banner}>
          <span style={S.bannerText} title={apiError}>
            {apiError}
          </span>
          <button type="button" style={S.ghost} onClick={() => setApiError(null)}>
            {t('关闭')}
          </button>
        </div>
      ) : null}

      <form style={S.form} onSubmit={(e) => void submitTweak(e)}>
        <input
          style={S.input}
          value={tweak}
          placeholder={hasCode ? t('一句话微调，例如：把滑块范围改成 0 到 10') : t('一句话微调或描述想要的图解')}
          aria-label={t('一句话微调')}
          disabled={generating}
          onChange={(e) => setTweak(e.target.value)}
        />
        <button type="submit" className="sk-pressable" style={{ ...S.primary, opacity: generating || !tweak.trim() ? 0.6 : 1 }} disabled={generating || !tweak.trim()}>
          {t('微调')}
        </button>
      </form>
    </div>
  );
}
