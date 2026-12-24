// The settings (⌘,). First the language of the app, 中文 or English; then the models:
// each tier's model is
// picked from a list (saved and tried at once), then the accounts: the three apps on this computer MAXLecture gets its AI
// from, and under them the API keys that stand in when none of the apps can be used (folded away while one can; only the
// last 4 characters of a key are ever shown). Signing in happens in the apps, never here: a row says how. Then the
// backups (BackupSection).
import { CheckCircle2, ChevronRight, CircleDashed, LoaderCircle, RefreshCw, X, XCircle } from 'lucide-react';
import { LANGUAGE_NAMES, LANGUAGES, t, type Language } from '../../../shared/i18n';
import type { ModelProviderStatus, ModelSettings, ModelTier, ApiKeyProviderId, ProviderId, TierRoute } from '../../../shared/types';
import { accountName, choiceValue, effectiveRoute, parseChoice, routeText, runningRoute, tierChoices, usable } from '../../utils/modelChoices';
import { api } from '../../api/client';
import { chooseLanguage, useLanguage } from '../../store/language';
import { GlassSurface } from '../ui/GlassSurface';
import { Fragment, useCallback, useEffect, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { SegmentedPills } from '../ui/SegmentedPills';
import { BackupSection } from './BackupSection';
import { tellChatModel } from '../../store/chatModel';

/** Each tier is named by what it is used for; the details are in the hover hint. */
const tierLabel = (tier: ModelTier): { title: string; hint: string } =>
  tier === 'fast'
    ? { title: t('导入整理'), hint: t('生成知识树、写每张卡片') }
    : { title: t('追问与图解'), hint: t('回答追问、做互动图解、找卡片之间的联系') };

/** The apps on this computer: the page of their makers that says how to install them, and the command that signs in. */
const LOCAL_APPS: { id: ProviderId; install: string; signIn: string }[] = [
  { id: 'claude-cli', install: 'https://code.claude.com/docs/en/setup', signIn: 'claude auth login' },
  { id: 'codex-cli', install: 'https://developers.openai.com/codex/cli', signIn: 'codex login' },
  { id: 'antigravity-cli', install: 'https://antigravity.google/docs/getting-started/?tab=cli', signIn: 'antigravity' },
];

const KEY_PROVIDERS: { id: ApiKeyProviderId; label: string }[] = [
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'gemini', label: 'Google Gemini' },
  { id: 'deepseek', label: 'DeepSeek' },
];
const REASON_MAX = 240;

// ---------------------------------------------------------------------------
// Choices (shared with the chat's picker: utils/modelChoices.ts)
// ---------------------------------------------------------------------------

export { effectiveRoute, tierChoices, type TierChoice } from '../../utils/modelChoices';

const shortReason = (text: string) => (text.length > REASON_MAX ? `${text.slice(0, REASON_MAX)}…` : text);

/** One plain sentence for why a model could not be used; the tool's own words go in the hover hint. */
export function plainModelError(raw: string): string {
  if (/(usage limit|rate limit|quota|\b429\b|too many requests)/i.test(raw)) return t('用量到上限了，过一会儿再试，或换一个型号。');
  if (/model[^\n]*(not supported|not found|does not exist|invalid|unknown|not available)|(recogni[sz]e|unknown|invalid|unsupported)[^\n]*model|not_found_error|model_not_found/i.test(raw)) {
    return t('这个账号用不了这个型号，换一个试试。');
  }
  if (/^(Anthropic|OpenAI|Google Gemini|DeepSeek)\b/.test(raw) && /(\b401\b|\b403\b|api[ _]key)/i.test(raw)) return t('API Key 不对或已失效，重新填一次。');
  if (/(authenticat|oauth|log ?in|unauthori[sz]ed|\b401\b|\b403\b|api key|expired)/i.test(raw)) return t('登录过期了，重新登录后再试。');
  if (/(ECONNREFUSED|ENOTFOUND|ETIMEDOUT|timed out|timeout|fetch failed|network|request failed)/i.test(raw)) return t('连不上，检查网络或服务是否在运行。');
  return t('试用失败了，原因见鼠标停留提示。');
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export interface ModelSettingsModalProps {
  open: boolean;
  onClose: () => void;
}

type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; providers: ModelProviderStatus[]; settings: ModelSettings };

/** A row of models: the two tiers, and the chat's own. */
type Route = ModelTier | 'chat';

/** What happened to a tier's last choice: being saved and tried, works, or fails and why. */
type TierCheck = { state: 'idle' } | { state: 'checking' } | { state: 'ok' } | { state: 'error'; reason: string; detail: string };

export function ModelSettingsModal({ open, onClose }: ModelSettingsModalProps) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [keyDrafts, setKeyDrafts] = useState<Partial<Record<ApiKeyProviderId, string>>>({});
  const [keysOpen, setKeysOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checks, setChecks] = useState<Record<Route, TierCheck>>({ fast: { state: 'idle' }, strong: { state: 'idle' }, chat: { state: 'idle' } });
  const language = useLanguage();
  /** Bumped on every choice, so the answer to an older try does not overwrite a newer one. */
  const attempt = useRef<Record<Route, number>>({ fast: 0, strong: 0, chat: 0 });

  const refresh = useCallback(async ({ first = false, fresh = false } = {}) => {
    setLoad({ state: 'loading' });
    try {
      const { providers, settings } = await api.modelStatus({ fresh });
      setLoad({ state: 'ready', providers, settings });
      tellChatModel(providers, settings);
      // the way in for who has none of the apps; out of the way for who does
      if (first) setKeysOpen(!providers.some((p) => p.channel === 'local-subscription' && p.available));
    } catch (e) {
      setLoad({ state: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setMessage(null);
    setKeyDrafts({});
    setChecks({ fast: { state: 'idle' }, strong: { state: 'idle' }, chat: { state: 'idle' } });
    void refresh({ first: true });
  }, [open, refresh]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setMessage(null);
    try {
      const text = await fn();
      if (text) setMessage({ tone: 'ok', text });
    } catch (e) {
      setMessage({ tone: 'error', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const saveKey = (id: ApiKeyProviderId) =>
    run(async () => {
      const apiKey = keyDrafts[id]?.trim();
      if (!apiKey) return;
      await api.updateModelSettings({ providers: { [id]: { apiKey } } });
      setKeyDrafts((d) => ({ ...d, [id]: '' }));
      void refresh();
      return t('已保存，密钥只存在本机。');
    });

  const removeKey = (id: ApiKeyProviderId) =>
    run(async () => {
      await api.updateModelSettings({ providers: { [id]: null } });
      void refresh();
      return t('已移除。');
    });

  /** Save a tier's new route, then try it once so a model the account cannot use shows up here, not at import. The
   * chat's row: '' follows 追问与图解 again (nothing to try). */
  const choose = async (tier: Route, value: string) => {
    const route = value ? parseChoice(value) : null;
    const mine = ++attempt.current[tier];
    const set = (check: TierCheck) => {
      if (attempt.current[tier] === mine) setChecks((c) => ({ ...c, [tier]: check }));
    };
    const withRoute = (r: TierRoute | null) =>
      setLoad((l) =>
        l.state === 'ready' ? { ...l, settings: tier === 'chat' ? { ...l.settings, chat: r } : { ...l.settings, tiers: { ...l.settings.tiers, [tier]: r } } } : l,
      );
    const before = (tier === 'chat' ? settings?.chat : settings?.tiers[tier]) ?? null;
    set({ state: 'checking' });
    withRoute(route); // the list shows the new choice at once, not only after the save comes back
    try {
      const saved = await api.updateModelSettings(tier === 'chat' ? { chat: route } : { tiers: { [tier]: route } });
      tellChatModel(null, saved.settings); // the chat's picker says the same
    } catch (e) {
      if (attempt.current[tier] === mine) withRoute(before);
      set({ state: 'error', reason: t('没保存上，再选一次试试。'), detail: shortReason(e instanceof Error ? e.message : String(e)) });
      return;
    }
    if (tier === 'chat' && !route) return set({ state: 'idle' });
    try {
      await api.testModel(tier === 'chat' ? { tier: 'strong', route: 'chat' } : { tier });
      set({ state: 'ok' });
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      set({ state: 'error', reason: t('用不了：{why}', { why: plainModelError(raw) }), detail: shortReason(raw) });
    }
  };

  const providers = load.state === 'ready' ? load.providers : [];
  const settings = load.state === 'ready' ? load.settings : null;
  /** The API key that answers, when no app on this computer can. */
  const onKey = providers.some((p) => p.channel === 'local-subscription' && p.available) ? undefined : providers.find((p) => p.channel === 'api-key' && usable(p));

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 50,
        display: 'grid',
        placeItems: 'center',
        background: 'rgb(var(--sk-shadow-rgb) / 0.16)',
      }}
    >
      <GlassSurface
        solid
        role="dialog"
        aria-modal="true"
        aria-label={t('设置')}
        style={{ width: 'min(560px, calc(100vw - 32px))', maxHeight: '86vh', overflowY: 'auto', padding: 24, boxSizing: 'border-box' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 20 }}>
          <h2 className="sk-text-number" style={{ margin: 0, flex: 1, color: 'var(--sk-ink)' }}>
            {t('设置')}
          </h2>
          <IconButton label={t('重新检测')} onClick={() => void refresh({ fresh: true })} disabled={load.state === 'loading'}>
            <RefreshCw size={16} />
          </IconButton>
          <IconButton label={t('关闭')} onClick={onClose}>
            <X size={18} />
          </IconButton>
        </div>

        {message ? (
          <div
            role={message.tone === 'error' ? 'alert' : 'status'}
            className="sk-text-caption"
            style={{
              padding: '10px 12px',
              marginBottom: 12,
              borderRadius: 'var(--sk-radius-input)',
              background: message.tone === 'error' ? 'var(--sk-red-surface)' : 'var(--sk-green-surface)',
              color: message.tone === 'error' ? 'var(--sk-danger)' : 'var(--sk-success)',
            }}
          >
            {message.text}
          </div>
        ) : null}

        <div style={{ display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)', alignItems: 'center', columnGap: 12, rowGap: 12, marginBottom: 28 }}>
          <span className="sk-text-body" style={{ color: 'var(--sk-ink)' }}>
            {t('语言')}
          </span>
          <div style={{ justifySelf: 'start' }}>
            <SegmentedPills<Language>
              size="compact"
              ariaLabel={t('语言')}
              value={language}
              options={LANGUAGES.map((value) => ({ value, label: LANGUAGE_NAMES[value] }))}
              onChange={(value) => void run(() => chooseLanguage(value))}
            />
          </div>
          {load.state === 'ready' && settings
            ? (['fast', 'strong'] as const).map((tier) => {
                const current = effectiveRoute(providers, settings.tiers[tier], tier);
                const choices = tierChoices(providers, current);
                const { title: name, hint } = tierLabel(tier);
                return (
                  <Fragment key={tier}>
                    <label htmlFor={`model-tier-${tier}`} title={hint} className="sk-text-body" style={{ color: 'var(--sk-ink)' }}>
                      {name}
                    </label>
                    <select
                      id={`model-tier-${tier}`}
                      aria-label={t('{name}用的模型', { name })}
                      value={current ? choiceValue(current.provider, current.model) : ''}
                      disabled={!choices.length}
                      onChange={(e) => void choose(tier, e.target.value)}
                      className="sk-text-caption"
                      style={{ ...inputStyle, cursor: choices.length ? 'pointer' : 'default' }}
                    >
                      {choices.length ? (
                        choices.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.text}
                          </option>
                        ))
                      ) : (
                        <option value="">{t('没有可用的模型')}</option>
                      )}
                    </select>
                    {checks[tier].state === 'idle' ? <StandInLine providers={providers} route={settings.tiers[tier]} tier={tier} /> : null}
                    <TierCheckLine check={checks[tier]} />
                  </Fragment>
                );
              })
            : null}
          {load.state === 'ready' && settings ? <ChatRow providers={providers} settings={settings} check={checks.chat} onChoose={(value) => void choose('chat', value)} /> : null}
        </div>

        {load.state === 'loading' ? (
          <p className="sk-text-caption" style={{ color: 'var(--sk-ink2)' }}>
            {t('正在检测…')}
          </p>
        ) : null}
        {load.state === 'error' ? (
          <p role="alert" className="sk-text-caption" style={{ color: 'var(--sk-danger)' }}>
            {t('读取模型状态失败：{message}', { message: load.message })}
          </p>
        ) : null}

        {load.state === 'ready' ? (
          <section aria-labelledby="model-accounts-title">
            <h3 id="model-accounts-title" className="sk-text-tag" style={{ margin: '0 0 4px', color: 'var(--sk-ink2)' }}>
              {t('账号')}
            </h3>
            {onKey ? (
              <p className="sk-text-caption" style={{ margin: '4px 0 8px', color: 'var(--sk-ink)' }}>
                {t('这台电脑上没有能用的 Claude Code、Codex 或 Antigravity。现在用 {name} 的 API Key，费用由服务商另外收。', { name: onKey.label })}
              </p>
            ) : providers.some((p) => p.available) ? null : (
              <p className="sk-text-caption" style={{ margin: '4px 0 8px', color: 'var(--sk-ink)' }}>
                {t('MAXLecture 的 AI 用的是这台电脑上你自己登录的 Claude Code、Codex 或 Antigravity。装好其中一个并登录，再点右上角重新检测。也可以在下面填自己的 API Key。')}
              </p>
            )}
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {LOCAL_APPS.map(({ id, install, signIn }) => {
                const p = providers.find((x) => x.id === id);
                if (!p) return null;
                const signedOut = p.signedIn === false;
                return (
                  <AccountRow
                    key={id}
                    name={accountName(p)}
                    ok={p.available}
                    note={signedOut ? t('打开「终端」，输入 {command}，按提示登录，再点右上角重新检测。', { command: signIn }) : undefined}
                  >
                    {p.available || signedOut ? null : (
                      <a href={install} target="_blank" rel="noreferrer" className="sk-text-caption" style={{ color: 'var(--sk-ink)', textUnderlineOffset: 3 }}>
                        {t('安装方法')}
                      </a>
                    )}
                    <span className="sk-text-caption" title={p.available || signedOut ? undefined : t('装好并登录后，点右上角重新检测')} style={{ color: 'var(--sk-ink2)' }}>
                      {p.available ? (p.signedIn ? t('已登录') : t('已安装')) : signedOut ? t('未登录') : t('未找到')}
                    </span>
                  </AccountRow>
                );
              })}
            </ul>
            <button
              type="button"
              aria-expanded={keysOpen}
              aria-controls="model-api-keys"
              onClick={() => setKeysOpen((v) => !v)}
              className="sk-pressable sk-text-caption"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                width: '100%',
                minHeight: 44,
                padding: 0,
                border: 'none',
                background: 'transparent',
                color: 'var(--sk-ink)',
                fontFamily: 'inherit',
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              <ChevronRight
                size={16}
                color="var(--sk-ink2)"
                style={{ transform: keysOpen ? 'rotate(90deg)' : 'none', transition: 'transform 200ms cubic-bezier(0.32, 0.72, 0, 1)' }}
              />
              {t('API Key（备用）')}
            </button>
            {keysOpen ? (
              <div id="model-api-keys" style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '4px 0 4px 24px' }}>
                <p className="sk-text-caption" style={{ margin: 0, color: 'var(--sk-ink2)' }}>
                  {t('上面几个都用不了时，自动改用这里的 API Key。费用由服务商另外收，密钥只存在这台电脑上。')}
                </p>
                {KEY_PROVIDERS.map(({ id, label }) => {
                  const saved = settings?.providers?.[id]?.apiKey;
                  return (
                    <div key={id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="sk-text-caption" style={{ width: 96, flex: 'none', color: 'var(--sk-ink)' }}>
                        {label}
                      </span>
                      <TextInput
                        type="password"
                        autoComplete="off"
                        aria-label={`${label} API Key`}
                        placeholder={saved ? t('已保存 {saved}', { saved }) : t('粘贴 API Key')}
                        value={keyDrafts[id] ?? ''}
                        onChange={(v) => setKeyDrafts((d) => ({ ...d, [id]: v }))}
                      />
                      <PlainButton disabled={busy || !keyDrafts[id]?.trim()} onClick={() => void saveKey(id)}>
                        {t('保存')}
                      </PlainButton>
                      {saved ? (
                        <PlainButton disabled={busy} onClick={() => void removeKey(id)}>
                          {t('移除')}
                        </PlainButton>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </section>
        ) : null}

        <BackupSection />
      </GlassSurface>
    </div>
  );
}


// ---------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------

/** The chat's model, as its picker shows it: 「跟随追问与图解」 first, then every model of the usable accounts. */
function ChatRow({ providers, settings, check, onChoose }: { providers: ModelProviderStatus[]; settings: ModelSettings; check: TierCheck; onChoose: (value: string) => void }) {
  const name = t('问 AI');
  const strong = runningRoute(providers, settings.tiers.strong, 'strong');
  const chosen = settings.chat ?? null;
  const choices = tierChoices(providers, chosen);
  const follow = strong ? t('跟随「追问与图解」（{now}）', { now: routeText(providers, strong) }) : t('跟随「追问与图解」');
  return (
    <>
      <label htmlFor="model-tier-chat" title={t('右边对话里回答问题、改画布、总结成卡片')} className="sk-text-body" style={{ color: 'var(--sk-ink)' }}>
        {name}
      </label>
      <select
        id="model-tier-chat"
        aria-label={t('{name}用的模型', { name })}
        value={chosen ? choiceValue(chosen.provider, chosen.model) : ''}
        onChange={(e) => onChoose(e.target.value)}
        className="sk-text-caption"
        style={{ ...inputStyle, cursor: 'pointer' }}
      >
        <option value="">{follow}</option>
        {choices.map((c) => (
          <option key={c.value} value={c.value}>
            {c.text}
          </option>
        ))}
      </select>
      <TierCheckLine check={check} />
    </>
  );
}

const inputStyle = {
  border: '0.5px solid var(--sk-border)',
  borderRadius: 'var(--sk-radius-input)',
  background: 'var(--sk-card)',
  color: 'var(--sk-ink)',
  padding: '8px 10px',
  fontFamily: 'inherit',
  minWidth: 0,
} as const;

function TextInput({
  value,
  onChange,
  ...rest
}: { value: string; onChange: (v: string) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return (
    <input
      {...rest}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="sk-text-caption"
      style={{ ...inputStyle, flex: 1 }}
    />
  );
}

function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="sk-pressable"
      style={{ border: 'none', background: 'transparent', color: 'var(--sk-ink2)', cursor: 'pointer', padding: 6 }}
    >
      {children}
    </button>
  );
}

function PlainButton({ onClick, disabled, title, children }: { onClick: () => void; disabled?: boolean; title?: string; children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className="sk-pressable sk-text-caption"
      style={{
        border: '0.5px solid var(--sk-border)',
        borderRadius: 'var(--sk-radius-input)',
        padding: '8px 12px',
        fontFamily: 'inherit',
        background: 'var(--sk-card)',
        color: disabled ? 'var(--sk-ink3)' : 'var(--sk-ink)',
        cursor: disabled ? 'default' : 'pointer',
        flex: 'none',
      }}
    >
      {children}
    </button>
  );
}

/** One account in the 账号 list: a mark for whether it can be used, its name, its state or action on the right, and under
 * them what to do about it. */
function AccountRow({ name, ok, note, children }: { name: string; ok: boolean; note?: string; children: ReactNode }) {
  return (
    <li>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 44 }}>
        {ok ? <CheckCircle2 size={16} color="var(--sk-success-solid)" aria-hidden /> : <CircleDashed size={16} color="var(--sk-ink2)" aria-hidden />}
        <span className="sk-text-caption" style={{ flex: 1, color: 'var(--sk-ink)' }}>
          {name}
        </span>
        {children}
      </div>
      {note ? (
        <p className="sk-text-caption" style={{ margin: '-6px 0 8px 24px', color: 'var(--sk-ink2)' }}>
          {note}
        </p>
      ) : null}
    </li>
  );
}

/** Under a tier whose account cannot be used now: what answers instead. */
function StandInLine({ providers, route, tier }: { providers: ModelProviderStatus[]; route: TierRoute | null; tier: ModelTier }) {
  const now = runningRoute(providers, route, tier);
  if (!route || !now || now.provider === route.provider) return null;
  return (
    <p role="note" className="sk-text-caption" style={{ gridColumn: 2, margin: '-6px 0 0', color: 'var(--sk-ink2)' }}>
      {t('现在用不了，先用 {now}。', { now: routeText(providers, now) })}
    </p>
  );
}

/** Under a tier's list after a choice: turning while it is saved and tried, then whether it works and, if not, why. */
function TierCheckLine({ check }: { check: TierCheck }) {
  if (check.state === 'idle') return null;
  const tone = check.state === 'ok' ? 'var(--sk-success)' : check.state === 'error' ? 'var(--sk-danger)' : 'var(--sk-ink2)';
  const icon =
    check.state === 'checking' ? (
      <LoaderCircle size={14} className="mx-spin" aria-hidden />
    ) : check.state === 'ok' ? (
      <CheckCircle2 size={14} color="var(--sk-success-solid)" aria-hidden />
    ) : (
      <XCircle size={14} color="var(--sk-danger-solid)" aria-hidden />
    );
  return (
    <p
      role={check.state === 'error' ? 'alert' : 'status'}
      title={check.state === 'error' ? check.detail : undefined}
      className="sk-text-caption"
      style={{ gridColumn: 2, display: 'flex', alignItems: 'flex-start', gap: 6, margin: '-6px 0 0', color: tone, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}
    >
      <span style={{ flex: 'none', display: 'grid', placeItems: 'center', height: '1.5em' }}>{icon}</span>
      <span>{check.state === 'checking' ? t('正在试用…') : check.state === 'ok' ? t('可以用') : check.reason}</span>
    </p>
  );
}
