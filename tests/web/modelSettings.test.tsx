// The model settings dialog: pick each tier's model from a list, see right away whether it works, and nothing else
// unless it is needed.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('../../src/web/api/client', () => ({
  api: {
    modelStatus: vi.fn(),
    updateModelSettings: vi.fn(),
    testModel: vi.fn(),
    getBackups: vi.fn(),
  },
}));

import { api } from '../../src/web/api/client';
import { ModelSettingsModal, plainModelError } from '../../src/web/components/panels/ModelSettingsModal';
import type { ModelProviderStatus, ModelSettings } from '../../src/shared/types';
import { setLanguage } from '../../src/shared/i18n';

const CLAUDE = [
  { id: 'fable', label: 'Fable' },
  { id: 'opus', label: 'Opus' },
  { id: 'sonnet', label: 'Sonnet' },
  { id: 'haiku', label: 'Haiku' },
];

function providers(over: Partial<Record<string, Partial<ModelProviderStatus>>> = {}): ModelProviderStatus[] {
  const off = (id: ModelProviderStatus['id'], label: string, channel: ModelProviderStatus['channel'], detail: string): ModelProviderStatus => ({
    id,
    label,
    channel,
    available: false,
    configured: false,
    detail,
  });
  const list: ModelProviderStatus[] = [
    {
      id: 'claude-cli',
      label: 'Claude Code',
      channel: 'local-subscription',
      available: true,
      configured: true,
      detail: '2.1.341 (Claude Code)',
      models: CLAUDE,
      defaultModels: { fast: 'haiku', strong: 'sonnet' },
    },
    {
      id: 'codex-cli',
      label: 'Codex',
      channel: 'local-subscription',
      available: true,
      configured: true,
      detail: 'codex-cli 0.172.0',
      models: [
        { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
        { id: 'gpt-6-sol', label: 'GPT-6-Sol' },
      ],
      defaultModels: { fast: 'gpt-6.1-terra', strong: 'gpt-6.1-terra' },
    },
    off('antigravity-cli', 'Gemini（Antigravity）', 'local-subscription', 'antigravity not installed'),
  ];
  return list.map((p) => ({ ...p, ...(over[p.id] ?? {}) }));
}

function settings(over: Partial<ModelSettings> = {}): ModelSettings {
  return { tiers: { fast: null, strong: { provider: 'codex-cli', model: '' } }, ...over };
}

function status(p = providers(), s = settings()) {
  vi.mocked(api.modelStatus).mockResolvedValue({ providers: p, settings: s });
}

async function openDialog() {
  render(<ModelSettingsModal open onClose={() => {}} />);
  return screen.findByRole('combobox', { name: '导入整理用的模型' });
}

const optionTexts = (select: HTMLElement) => within(select).getAllByRole('option').map((o) => o.textContent);
const strongSelect = () => screen.getByRole('combobox', { name: '追问与图解用的模型' }) as HTMLSelectElement;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.updateModelSettings).mockImplementation(async (body) => ({
    settings: settings({ tiers: { ...settings().tiers, ...(body.tiers ?? {}) } as ModelSettings['tiers'] }),
  }));
  vi.mocked(api.testModel).mockResolvedValue({ ok: true, text: 'hi', provider: 'claude-cli', model: 'opus', tier: 'fast' });
});

describe('choosing a model', () => {
  it('offers every model of every usable account as a choice, and nothing to type', async () => {
    status();
    const fast = await openDialog();
    expect(optionTexts(fast)).toEqual([
      'Claude Code · Fable',
      'Claude Code · Opus',
      'Claude Code · Sonnet',
      'Claude Code · Haiku',
      'Codex · GPT-6.1 Terra',
      'Codex · GPT-6-Sol',
    ]);
    expect(screen.queryByRole('textbox', { name: /型号/ })).toBeNull();
  });

  it('shows what each tier runs now: the automatic pick, or the saved route with its default model', async () => {
    status();
    const fast = (await openDialog()) as HTMLSelectElement;
    // fast is not set: automatic routing takes the first usable account and its default
    expect(fast.value).toBe('claude-cli|haiku');
    expect(strongSelect().value).toBe('codex-cli|gpt-6.1-terra');
  });

  it('keeps a model typed in before as one of the choices', async () => {
    status(providers(), settings({ tiers: { fast: null, strong: { provider: 'claude-cli', model: 'claude-opus-4-1' } } }));
    await openDialog();
    expect(optionTexts(strongSelect())).toContain('Claude Code · claude-opus-4-1');
    expect(strongSelect().value).toBe('claude-cli|claude-opus-4-1');
  });

  it('saves a choice at once and tries it', async () => {
    status();
    const fast = await openDialog();
    fireEvent.change(fast, { target: { value: 'claude-cli|opus' } });
    await waitFor(() => expect(api.updateModelSettings).toHaveBeenCalledWith({ tiers: { fast: { provider: 'claude-cli', model: 'opus' } } }));
    await waitFor(() => expect(api.testModel).toHaveBeenCalledWith({ tier: 'fast' }));
    expect(await screen.findByRole('status')).toHaveTextContent('可以用');
  });

  it('says why a choice does not work', async () => {
    status();
    vi.mocked(api.testModel).mockRejectedValue(new Error("codex CLI failed: The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account."));
    await openDialog();
    fireEvent.change(strongSelect(), { target: { value: 'codex-cli|gpt-6-sol' } });
    const alert = await screen.findByRole('alert');
    // one plain sentence on the page; the tool's own words stay in the hover hint
    expect(alert).toHaveTextContent('用不了：这个账号用不了这个型号，换一个试试。');
    expect(alert).not.toHaveTextContent('codex CLI failed');
    expect(alert).toHaveAttribute('title', expect.stringContaining("The 'gpt-6.3-astra' model is not supported"));
  });
});

describe('why a model cannot be used, in plain words', () => {
  it.each([
    ['claude CLI failed: Claude Code doesn\'t recognize the model "no-such-model", so it assumes…', '这个账号用不了这个型号，换一个试试。'],
    ['claude CLI failed: API Error 404: {"type":"error","error":{"type":"not_found_error","message":"model: claude-x"}}', '这个账号用不了这个型号，换一个试试。'],
    ['claude CLI failed: Failed to authenticate: OAuth session expired and could not be refreshed', '登录过期了，重新登录后再试。'],
    ['claude CLI failed: Invalid API key · Please run /login', '登录过期了，重新登录后再试。'],
    ['claude CLI failed: API Error 429: Rate limit exceeded', '用量到上限了，过一会儿再试，或换一个型号。'],
    ["codex CLI failed: You've hit your usage limit.", '用量到上限了，过一会儿再试，或换一个型号。'],
    ['claude CLI failed: connect ECONNREFUSED 1.2.3.4:443', '连不上，检查网络或服务是否在运行。'],
    ['something odd happened', '试用失败了，原因见鼠标停留提示。'],
  ])('%s', (raw, plain) => {
    expect(plainModelError(raw)).toBe(plain);
  });
});

describe('while a choice is saved', () => {
  it('shows the new choice at once', async () => {
    status();
    let finish: (v: { settings: ModelSettings }) => void = () => {};
    vi.mocked(api.updateModelSettings).mockReturnValue(new Promise((done) => (finish = done)));
    const fast = (await openDialog()) as HTMLSelectElement;
    fireEvent.change(fast, { target: { value: 'claude-cli|opus' } });
    expect(fast.value).toBe('claude-cli|opus');
    expect(screen.getByRole('status')).toHaveTextContent('正在试用');
    finish({ settings: settings({ tiers: { fast: { provider: 'claude-cli', model: 'opus' }, strong: settings().tiers.strong } }) });
    expect(await screen.findByText('可以用')).toBeInTheDocument();
  });

  it('puts the old choice back when it could not be saved, and does not try it', async () => {
    status();
    vi.mocked(api.updateModelSettings).mockRejectedValue(new Error('disk full'));
    const fast = (await openDialog()) as HTMLSelectElement;
    fireEvent.change(fast, { target: { value: 'claude-cli|opus' } });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('没保存上，再选一次试试。');
    expect(alert).toHaveAttribute('title', 'disk full');
    expect(fast.value).toBe('claude-cli|haiku');
    expect(api.testModel).not.toHaveBeenCalled();
  });
});

describe('the dialog', () => {
  it('is the settings of the app: the models, the accounts, then the backups', async () => {
    status();
    vi.mocked(api.getBackups).mockResolvedValue({ place: { where: 'local', dir: '/data/MaxLec-备份' }, backups: [], busy: false, failed: null, totalBytes: 0 });
    await openDialog();
    const dialog = screen.getByRole('dialog', { name: '设置' });
    expect(within(dialog).getByRole('heading', { level: 2 })).toHaveTextContent(/^设置$/);
    const accounts = within(dialog).getByRole('heading', { name: '账号' });
    const backups = within(dialog).getByRole('region', { name: '备份' });
    expect(accounts.compareDocumentPosition(backups) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(await within(backups).findByText(/还没有备份/)).toBeInTheDocument();
  });

  it('shows the backups also when the models cannot be read', async () => {
    vi.mocked(api.modelStatus).mockRejectedValue(new Error('offline'));
    vi.mocked(api.getBackups).mockResolvedValue({ place: { where: 'local', dir: '/data/MaxLec-备份' }, backups: [], busy: false, failed: null, totalBytes: 0 });
    render(<ModelSettingsModal open onClose={() => {}} />);
    expect(await screen.findByText(/读取模型状态失败/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '备份' })).toBeInTheDocument();
  });
});

describe('what the dialog leaves out', () => {
  it('shows no version numbers, no rows for accounts that are not set up, and no jargon', async () => {
    status();
    await openDialog();
    const text = screen.getByRole('dialog').textContent ?? '';
    for (const noise of ['2.1.341', 'codex-cli 0.172.0', 'OpenRouter', 'Ollama', '未检测到', '本机订阅', '快慢模型分配', '旗舰模型', '可用，未选用', '保存分配']) {
      expect(text).not.toContain(noise);
    }
  });

  it('says for each local app whether it was found', async () => {
    status(providers({ 'codex-cli': { available: false, configured: false, detail: 'codex not installed', models: undefined, defaultModels: undefined } }));
    await openDialog();
    const accounts = screen.getByRole('region', { name: '账号' });
    expect(within(accounts).getByText('Claude Code').closest('li')).toHaveTextContent('已安装');
    expect(within(accounts).getByText('Codex').closest('li')).toHaveTextContent('未找到');
    // one that is there needs no way to install it
    expect(within(accounts).getAllByRole('link').map((a) => [a.closest('li')?.textContent, a.getAttribute('href')])).toEqual([
      ['Codex安装方法未找到', 'https://developers.openai.com/codex/cli'],
      ['Gemini（Antigravity）安装方法未找到', 'https://antigravity.google/docs/getting-started/?tab=cli'],
    ]);
    expect(accounts).not.toHaveTextContent('装好其中一个并登录');
    expect(optionTexts(screen.getByRole('combobox', { name: '导入整理用的模型' })).some((t) => t?.startsWith('Codex'))).toBe(false);
  });

  it('with none of the three there, says what the AI needs and offers nothing to choose', async () => {
    const off = { available: false, configured: false, models: undefined, defaultModels: undefined };
    status(providers({ 'claude-cli': off, 'codex-cli': off }), settings({ tiers: { fast: null, strong: null } }));
    expect(await openDialog()).toBeDisabled();
    const accounts = screen.getByRole('region', { name: '账号' });
    expect(accounts).toHaveTextContent('装好其中一个并登录，再点右上角重新检测');
    expect(accounts).toHaveTextContent('也可以在下面填自己的 API Key');
    expect(within(accounts).getAllByRole('link', { name: '安装方法' })).toHaveLength(3);
  });

  it('lists Gemini through Antigravity after Codex, with its models among the choices', async () => {
    const agy: ModelProviderStatus = {
      id: 'antigravity-cli',
      label: 'Gemini（Antigravity）',
      channel: 'local-subscription',
      available: true,
      configured: true,
      signedIn: true,
      detail: '1.6.1',
      models: [
        { id: '', label: '默认型号' },
        { id: 'gemini-3.7-pro', label: 'Gemini 3.7 Pro' },
      ],
      defaultModels: { fast: '', strong: '' },
    };
    const list = providers();
    list.splice(2, 1, agy);
    status(list);
    const fast = await openDialog();
    const rows = within(screen.getByRole('region', { name: '账号' })).getAllByRole('listitem').map((li) => li.textContent);
    expect(rows.slice(0, 3)).toEqual(['Claude Code已安装', 'Codex已安装', 'Gemini（Antigravity）已登录']);
    expect(optionTexts(fast)).toContain('Gemini（Antigravity） · Gemini 3.7 Pro');
    expect(optionTexts(fast)).toContain('Gemini（Antigravity） · 默认型号');
  });

  it('names Antigravity and the default model in the language chosen now, whatever language the status came in', async () => {
    const list = providers();
    list.splice(2, 1, {
      id: 'antigravity-cli',
      label: 'Gemini（Antigravity）',
      channel: 'local-subscription',
      available: true,
      configured: true,
      signedIn: true,
      models: [{ id: '', label: '默认型号' }],
      defaultModels: { fast: '', strong: '' },
    });
    status(list);
    setLanguage('en');
    try {
      render(<ModelSettingsModal open onClose={() => {}} />);
      const fast = await screen.findByRole('combobox', { name: 'Model for Importing' });
      expect(within(screen.getByRole('region', { name: 'Accounts' })).getByText('Gemini (Antigravity)')).toBeInTheDocument();
      expect(optionTexts(fast)).toContain('Gemini (Antigravity) · Default model');
    } finally {
      setLanguage('zh');
    }
  });

  it('says when Antigravity is there but not signed in, and offers none of its models', async () => {
    const list = providers();
    list.splice(2, 1, {
      id: 'antigravity-cli',
      label: 'Gemini（Antigravity）',
      channel: 'local-subscription',
      available: false,
      configured: false,
      signedIn: false,
      detail: 'not signed in',
    });
    status(list);
    const fast = await openDialog();
    const row = within(screen.getByRole('region', { name: '账号' })).getByText('Gemini（Antigravity）').closest('li')!;
    expect(row).toHaveTextContent('未登录');
    expect(row).toHaveTextContent('打开「终端」，输入 antigravity，按提示登录，再点右上角重新检测。');
    expect(optionTexts(fast).some((t) => t?.startsWith('Gemini（Antigravity）'))).toBe(false);
  });
});

describe('signing in to the apps', () => {
  const out = { available: false, configured: false, signedIn: false, detail: 'not signed in', models: undefined, defaultModels: undefined };
  const row = (name: string) => within(screen.getByRole('region', { name: '账号' })).getByText(name).closest('li')!;

  it('says how to sign in, in the app\'s own way, and offers no install', async () => {
    status(providers({ 'claude-cli': out, 'codex-cli': out }));
    await openDialog();
    expect(row('Claude Code')).toHaveTextContent('未登录');
    expect(row('Claude Code')).toHaveTextContent('打开「终端」，输入 claude auth login，按提示登录，再点右上角重新检测。');
    expect(row('Codex')).toHaveTextContent('输入 codex login，');
    expect(within(row('Claude Code')).queryByRole('link')).toBeNull();
    // MaxLec has no sign-in of its own
    expect(within(screen.getByRole('region', { name: '账号' })).queryByRole('button', { name: /登录/ })).toBeNull();
  });

  it('says who is signed in, where the app can tell', async () => {
    status(providers({ 'claude-cli': { signedIn: true } }));
    await openDialog();
    expect(row('Claude Code')).toHaveTextContent('已登录');
    expect(row('Codex')).toHaveTextContent('已安装');
  });

  it('checking again looks afresh', async () => {
    status();
    await openDialog();
    expect(api.modelStatus).toHaveBeenLastCalledWith({ fresh: false });
    fireEvent.click(screen.getByRole('button', { name: '重新检测' }));
    await waitFor(() => expect(api.modelStatus).toHaveBeenLastCalledWith({ fresh: true }));
  });

  it('a choice whose app is signed out stays chosen, marked, with what answers instead', async () => {
    const list = [...providers({ 'claude-cli': out }), key('openai', 'OpenAI', true)];
    status(list, settings({ tiers: { fast: null, strong: { provider: 'claude-cli', model: 'opus' } } }));
    await openDialog();
    expect(strongSelect().value).toBe('claude-cli|opus');
    expect(optionTexts(strongSelect())).toContain('Claude Code · opus（未登录）');
    expect(screen.getByText('现在用不了，先用 Codex · GPT-6.1 Terra。')).toBeInTheDocument();
  });
});

function key(id: 'anthropic' | 'openai' | 'gemini' | 'deepseek', label: string, saved: boolean): ModelProviderStatus {
  return { id, label, channel: 'api-key', available: saved, configured: saved, ...(saved ? { models: [{ id: 'big', label: 'Big' }], defaultModels: { fast: 'big', strong: 'big' } } : {}) };
}

describe('API keys, for when no app can be used', () => {
  const KEYS = (saved: boolean) => [key('anthropic', 'Anthropic', false), key('openai', 'OpenAI', saved), key('gemini', 'Google Gemini', false), key('deepseek', 'DeepSeek', false)];
  const off = { available: false, configured: false, models: undefined, defaultModels: undefined };
  const toggle = () => screen.getByRole('button', { name: /API Key/ });

  it('are folded away under the apps while an app can be used', async () => {
    status([...providers(), ...KEYS(false)]);
    await openDialog();
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    const last = within(screen.getByRole('region', { name: '账号' })).getAllByRole('listitem').at(-1)!;
    expect(last.compareDocumentPosition(toggle()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(toggle());
    expect(screen.getAllByLabelText(/API Key$/).map((e) => e.getAttribute('aria-label'))).toEqual(['Anthropic API Key', 'OpenAI API Key', 'Google Gemini API Key', 'DeepSeek API Key']);
  });

  it('are open when no app can be used; one is saved and taken away again', async () => {
    status([...providers({ 'claude-cli': off, 'codex-cli': off }), ...KEYS(false)], settings({ tiers: { fast: null, strong: null } }));
    await openDialog();
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    const input = screen.getByLabelText('OpenAI API Key');
    expect(input).toHaveAttribute('type', 'password');
    fireEvent.change(input, { target: { value: ' sk-test-1234abcd ' } });
    status([...providers({ 'claude-cli': off, 'codex-cli': off }), ...KEYS(true)], settings({ tiers: { fast: null, strong: null }, providers: { openai: { apiKey: '****abcd' } } }));
    fireEvent.click(within(input.parentElement!).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.updateModelSettings).toHaveBeenCalledWith({ providers: { openai: { apiKey: 'sk-test-1234abcd' } } }));
    expect(await screen.findByText('已保存，密钥只存在本机。')).toBeInTheDocument();
    expect(await screen.findByPlaceholderText('已保存 ****abcd')).toHaveValue('');
    // it answers now, and that costs money
    expect(screen.getByRole('region', { name: '账号' })).toHaveTextContent('现在用 OpenAI 的 API Key，费用由服务商另外收。');
    fireEvent.click(screen.getByRole('button', { name: '移除' }));
    await waitFor(() => expect(api.updateModelSettings).toHaveBeenLastCalledWith({ providers: { openai: null } }));
  });

  it('a wrong key is told apart from a sign-in that ran out', () => {
    expect(plainModelError('OpenAI HTTP 401: {"error":{"message":"Incorrect API key provided"}}')).toBe('API Key 不对或已失效，重新填一次。');
    expect(plainModelError('Google Gemini HTTP 400: API key not valid. Please pass a valid API key.')).toBe('API Key 不对或已失效，重新填一次。');
    expect(plainModelError('claude CLI failed: Invalid API key · Please run /login')).toBe('登录过期了，重新登录后再试。');
  });
});
