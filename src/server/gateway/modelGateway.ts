// LocalModelGateway: the route-A ModelGatewayAdapter. Answers come from the apps on this computer that the user is signed
// in to: Claude Code, Codex and Antigravity. When none of them can be used, a saved API key of the user's own (Anthropic,
// OpenAI, Gemini, DeepSeek) answers instead. No OpenRouter, no Ollama. Which model each tier (fast /
// strong) and the chat use, and the keys, are stored in <dataDir>/model-config.json, mode 0600.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ChatRouteNow, ModelGatewayAdapter, ModelSettingsPatch } from '../../shared/adapters';
import { t } from '../../shared/i18n';
import { redactKey } from '../../shared/factories';
import type {
  ApiKeyProviderId,
  GenerateTextRequest,
  GenerateTextResult,
  ModelOption,
  ModelProviderStatus,
  ModelSettings,
  ModelTier,
  ProviderId,
  TierRoute,
} from '../../shared/types';
import { ApiError } from '../http';
import {
  antigravityLabel,
  AntigravityCliTransport,
  ClaudeCliTransport,
  CodexCliTransport,
  defaultCommandRunner,
  detectAntigravity,
  detectCliProviders,
  listAntigravityModels,
  type CommandRunner,
} from './cliProviders';
import { AnthropicTransport, DEFAULT_BASE_URLS, GeminiTransport, OpenAiCompatibleTransport, type FetchLike } from './httpProviders';
import { CLAUDE_CLI_MODELS, fetchProviderModels, readCodexModels } from './modelLists';
import type { ProviderCall, ProviderTransport } from './types';

/** Model used when a tier route leaves `model` empty. Users can override any of these in settings.
 * The services shut models down: look at theirs again before each release (last checked in their docs 2026-12-23). */
export const DEFAULT_MODELS: Record<ProviderId, Record<ModelTier, string>> = {
  'claude-cli': { fast: 'haiku', strong: 'sonnet' }, // the CLI's own default (often Opus) took >10 min on an interactive demo
  'codex-cli': { fast: '', strong: '' },
  'antigravity-cli': { fast: '', strong: '' }, // the CLI's own default model
  anthropic: { fast: 'claude-haiku-5-5', strong: 'claude-opus-5-6' },
  openai: { fast: 'gpt-6.1-terra', strong: 'gpt-6.2-sol' },
  gemini: { fast: 'gemini-3.8-flash', strong: 'gemini-4-carbon' },
  deepseek: { fast: 'deepseek-flash', strong: 'deepseek-v4-pro' },
};

const KEY_LABELS: Record<ApiKeyProviderId, string> = { anthropic: 'Anthropic', openai: 'OpenAI', gemini: 'Google Gemini', deepseek: 'DeepSeek' };
const KEY_PROVIDERS = Object.keys(KEY_LABELS) as ApiKeyProviderId[];
const isKeyProvider = (id: ProviderId): id is ApiKeyProviderId => id in KEY_LABELS;

/** The accounts that are sent pictures: the ones whose way in takes them (`codex --image`, `claude -p` stream-json).
 * Antigravity's `--print` takes text only, DeepSeek's chat models see no pictures. */
export const IMAGE_PROVIDERS: ReadonlySet<ProviderId> = new Set(['claude-cli', 'codex-cli', 'anthropic', 'openai', 'gemini']);

/** The accounts there are, in the order one is picked when a tier has no choice, or its choice cannot be used: the apps
 * on this computer, then the API keys. */
const AUTO_ORDER: ProviderId[] = ['claude-cli', 'codex-cli', 'antigravity-cli', ...KEY_PROVIDERS];

export interface LocalModelGatewayOptions {
  /** Directory holding model-config.json (default file: <dataDir>/model-config.json). */
  dataDir: string;
  configPath?: string;
  runCommand?: CommandRunner;
  fetch?: FetchLike;
  /** How long CLI detection results are reused. Default 60 s. */
  detectCacheMs?: number;
  /** Where Codex keeps its files (default $CODEX_HOME or ~/.codex): its cached model list is read from there. */
  codexHome?: string;
  /** Where OpenBot keeps its copies of the Antigravity CLI (default: OpenBot's folder in Application Support). */
  antigravityRuntimesDir?: string;
}

/** How long a provider's model list is reused. */
const MODEL_LIST_CACHE_MS = 10 * 60_000;

/** What is in the file. One from before 2026-12-24 can name accounts that are gone (OpenRouter, Ollama) and hold what was
 * saved for them under `providers`: that stays in the file as it is, and is neither used nor sent to the page. */
type StoredSettings = ModelSettings & { providers: NonNullable<ModelSettings['providers']> };

const emptySettings = (): StoredSettings => ({ tiers: { fast: null, strong: null }, chat: null, providers: {} });
const isRedacted = (key: string) => key.startsWith('****');

export class LocalModelGateway implements ModelGatewayAdapter {
  private readonly configPath: string;
  private readonly run: CommandRunner;
  /** Plain-mode flags the installed `claude` turned down (see ClaudeCliTransport); found out once per run. */
  private readonly claudeUnsupportedFlags = new Set<string>();
  private readonly codexUnsupportedFlags = new Set<string>();
  private readonly fetchFn: FetchLike;
  private readonly detectCacheMs: number;
  private settings: StoredSettings | null = null;
  private detectCache: { at: number; value: ModelProviderStatus[] } | null = null;
  private readonly codexHome: string;
  private readonly modelListCache = new Map<string, { at: number; models: ModelOption[] }>();
  private readonly antigravityRuntimesDir?: string;
  /** The Antigravity CLI found by the last detection (null: none; undefined: not looked for yet). */
  private antigravityCommand: string | null | undefined;

  constructor(opts: LocalModelGatewayOptions) {
    this.configPath = opts.configPath ?? join(opts.dataDir, 'model-config.json');
    this.run = opts.runCommand ?? defaultCommandRunner;
    this.fetchFn = opts.fetch ?? ((input, init) => fetch(input, init));
    this.detectCacheMs = opts.detectCacheMs ?? 60_000;
    this.codexHome = opts.codexHome ?? process.env.CODEX_HOME ?? join(homedir(), '.codex');
    this.antigravityRuntimesDir = opts.antigravityRuntimesDir;
  }

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------

  private load(): StoredSettings {
    if (this.settings) return this.settings;
    let s = emptySettings();
    if (existsSync(this.configPath)) {
      try {
        const raw = JSON.parse(readFileSync(this.configPath, 'utf8')) as Partial<StoredSettings>;
        s = {
          tiers: { fast: raw.tiers?.fast ?? null, strong: raw.tiers?.strong ?? null },
          chat: raw.chat ?? null,
          providers: raw.providers && typeof raw.providers === 'object' ? raw.providers : {},
        };
      } catch {
        // unreadable config: start empty rather than crash; the next save rewrites it
      }
    }
    this.settings = s;
    return s;
  }

  private save(s: StoredSettings): void {
    mkdirSync(dirname(this.configPath), { recursive: true });
    const tmp = `${this.configPath}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(s, null, 2), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.configPath);
    chmodSync(this.configPath, 0o600);
    this.settings = s;
  }

  /** The saved choices; one of an account that is gone counts as none. */
  private choices(): Pick<ModelSettings, 'tiers' | 'chat'> {
    const { tiers, chat } = this.load();
    const known = (route: TierRoute | null | undefined) => (route && AUTO_ORDER.includes(route.provider) ? { ...route } : null);
    return { tiers: { fast: known(tiers.fast), strong: known(tiers.strong) }, chat: known(chat) };
  }

  /** The settings as the page gets them: of a key only its last characters. */
  private shown(): ModelSettings {
    const providers: ModelSettings['providers'] = {};
    for (const id of KEY_PROVIDERS) {
      const apiKey = redactKey(this.keyOf(id));
      if (apiKey) providers[id] = { apiKey };
    }
    return { ...this.choices(), providers };
  }

  private keyOf(id: ApiKeyProviderId): string | undefined {
    return this.load().providers[id]?.apiKey || undefined;
  }

  async getSettings(): Promise<ModelSettings> {
    return this.shown();
  }

  async updateSettings(patch: ModelSettingsPatch): Promise<ModelSettings> {
    const next = structuredClone(this.load());
    if (patch.tiers) {
      for (const tier of ['fast', 'strong'] as ModelTier[]) {
        if (tier in patch.tiers) next.tiers[tier] = (patch.tiers[tier] as TierRoute | null | undefined) ?? null;
      }
    }
    if (patch.chat !== undefined) next.chat = patch.chat ? { provider: patch.chat.provider, model: patch.chat.model } : null;
    for (const id of KEY_PROVIDERS) {
      const value = patch.providers?.[id];
      if (value === undefined) continue;
      if (value === null || value.apiKey?.trim() === '') delete next.providers[id];
      else if (value.apiKey !== undefined && !isRedacted(value.apiKey)) next.providers[id] = { apiKey: value.apiKey.trim() };
    }
    this.save(next);
    return this.shown();
  }

  // -------------------------------------------------------------------------
  // Detection
  // -------------------------------------------------------------------------

  /** The apps on this computer (reused for a while, see detectCacheMs), then the services there may be a key for. */
  async detectAvailableProviders(): Promise<ModelProviderStatus[]> {
    const keys = KEY_PROVIDERS.map((id): ModelProviderStatus => {
      const saved = this.keyOf(id) !== undefined;
      return { id, channel: 'api-key', label: KEY_LABELS[id], available: saved, configured: saved, images: IMAGE_PROVIDERS.has(id) };
    });
    return [...(await this.detectApps()), ...keys];
  }

  private async detectApps(): Promise<ModelProviderStatus[]> {
    if (this.detectCache && Date.now() - this.detectCache.at < this.detectCacheMs) {
      return structuredClone(this.detectCache.value);
    }
    const [cli, antigravity] = await Promise.all([detectCliProviders(this.run), detectAntigravity(this.run, { runtimesDir: this.antigravityRuntimesDir })]);
    this.antigravityCommand = antigravity.command;
    const result: ModelProviderStatus[] = [...cli, antigravity.status];
    for (const p of result) p.images = IMAGE_PROVIDERS.has(p.id);
    this.detectCache = { at: Date.now(), value: result };
    return structuredClone(result);
  }

  /** `fresh`: look for the apps again now (the user pressed 重新检测, perhaps right after signing in). */
  async describeProviders({ fresh = false }: { fresh?: boolean } = {}): Promise<ModelProviderStatus[]> {
    if (fresh) this.detectCache = null;
    const statuses = await this.detectAvailableProviders();
    for (const p of statuses) if (p.id === 'antigravity-cli') p.label = antigravityLabel(); // the detection may be from before a language change
    const order = (id: ProviderId) => AUTO_ORDER.indexOf(id);
    statuses.sort((a, b) => order(a.id) - order(b.id));
    await Promise.all(
      statuses
        .filter((p) => p.available || p.configured)
        .map(async (p) => {
          const { models, defaultModels } = await this.modelChoices(p.id);
          p.models = models;
          p.defaultModels = defaultModels;
        }),
    );
    return statuses;
  }

  private async modelChoices(id: ProviderId): Promise<{ models: ModelOption[]; defaultModels: Record<ModelTier, string> }> {
    const defaults = { ...DEFAULT_MODELS[id] };
    if (id === 'claude-cli') return { models: CLAUDE_CLI_MODELS, defaultModels: defaults };
    if (id === 'codex-cli') {
      // with no model named, codex runs the first model of its own list
      const listed = readCodexModels(this.codexHome);
      const first = listed[0]?.id ?? '';
      return { models: listed.length ? listed : [{ id: '', label: t('默认型号') }], defaultModels: { fast: first, strong: first } };
    }
    if (isKeyProvider(id)) {
      const apiKey = this.keyOf(id);
      const cacheKey = `${id}|${apiKey ?? ''}`;
      const cached = this.modelListCache.get(cacheKey);
      if (cached && Date.now() - cached.at < MODEL_LIST_CACHE_MS) return { models: cached.models, defaultModels: defaults };
      try {
        const models = await fetchProviderModels(id, { apiKey, fetch: this.fetchFn });
        if (models.length) {
          this.modelListCache.set(cacheKey, { at: Date.now(), models });
          return { models, defaultModels: defaults };
        }
      } catch {
        // unreachable or refused: offer the built-in defaults below
      }
      return { models: [...new Set([defaults.fast, defaults.strong])].map((m) => ({ id: m, label: m })), defaultModels: defaults };
    }
    // Antigravity's CLI does not say which model is its default, so that comes first, as itself
    const command = this.antigravityCommand;
    const cacheKey = `${id}|${command ?? ''}`;
    const cached = this.modelListCache.get(cacheKey);
    let listed = cached && Date.now() - cached.at < MODEL_LIST_CACHE_MS ? cached.models : null;
    if (!listed) {
      listed = command ? await listAntigravityModels(this.run, command) : [];
      if (listed.length) this.modelListCache.set(cacheKey, { at: Date.now(), models: listed });
    }
    return { models: [{ id: '', label: t('默认型号') }, ...listed.filter((m) => m.id)], defaultModels: defaults };
  }

  // -------------------------------------------------------------------------
  // Routing and calls
  // -------------------------------------------------------------------------

  private async resolveRoute(tier: ModelTier): Promise<{ provider: ProviderId; model: string }> {
    const statuses = await this.detectAvailableProviders();
    const works = (id: ProviderId) => statuses.find((p) => p.id === id)?.available === true;
    let route = this.choices().tiers[tier];
    if (!route || !works(route.provider)) {
      const pick = AUTO_ORDER.find(works);
      if (!pick) {
        throw new ApiError('NO_MODEL_CONFIGURED', 'None of Claude Code, Codex and Antigravity was found on this computer, signed in, and no API key is saved');
      }
      route = { provider: pick, model: '' };
    }
    return { provider: route.provider, model: route.model || DEFAULT_MODELS[route.provider][tier] };
  }

  /** Where the chat's calls go: its own route while its account can be used, else the strong tier's. */
  async chatRoute(): Promise<ChatRouteNow> {
    const chosen = this.choices().chat ?? null;
    if (chosen) {
      const statuses = await this.detectAvailableProviders();
      if (statuses.find((p) => p.id === chosen.provider)?.available) {
        return { provider: chosen.provider, model: chosen.model || DEFAULT_MODELS[chosen.provider].strong, chosen: { ...chosen }, fellBack: false };
      }
    }
    const strong = await this.resolveRoute('strong');
    return { ...strong, chosen: chosen && { ...chosen }, fellBack: chosen !== null };
  }

  private async routeFor(req: GenerateTextRequest): Promise<{ provider: ProviderId; model: string }> {
    const { provider, model } = req.route === 'chat' && req.tier === 'strong' ? await this.chatRoute() : await this.resolveRoute(req.tier);
    if (req.images?.length && !IMAGE_PROVIDERS.has(provider)) {
      const name = (await this.detectAvailableProviders()).find((p) => p.id === provider)?.label ?? provider;
      throw new ApiError('IMAGES_UNSUPPORTED', t('{name} 看不了图片，换一个服务商再发', { name }));
    }
    return { provider, model };
  }

  private transport(provider: ProviderId): ProviderTransport {
    const withKey = (id: ApiKeyProviderId) => {
      const apiKey = this.keyOf(id);
      if (!apiKey) throw new ApiError('NO_MODEL_CONFIGURED', `${KEY_LABELS[id]} has no API key`);
      return { label: KEY_LABELS[id], apiKey, baseUrl: DEFAULT_BASE_URLS[id], fetch: this.fetchFn };
    };
    switch (provider) {
      case 'claude-cli':
        return new ClaudeCliTransport(this.run, this.claudeUnsupportedFlags);
      case 'codex-cli':
        return new CodexCliTransport(this.run, this.codexUnsupportedFlags);
      case 'antigravity-cli': {
        const command = this.antigravityCommand;
        if (!command) throw new ApiError('MODEL_ERROR', 'antigravity CLI failed: antigravity not installed');
        return new AntigravityCliTransport(this.run, command);
      }
      case 'anthropic':
        return new AnthropicTransport(withKey(provider));
      case 'gemini':
        return new GeminiTransport(withKey(provider));
      case 'openai':
      case 'deepseek':
        return new OpenAiCompatibleTransport({ ...withKey(provider), maxTokensField: provider === 'openai' ? 'max_completion_tokens' : 'max_tokens' });
    }
  }

  private toCall(req: GenerateTextRequest, model: string): ProviderCall {
    return {
      model,
      system: req.system,
      messages: req.messages,
      maxTokens: req.maxTokens,
      temperature: req.temperature,
      jsonMode: req.jsonMode,
      signal: req.signal,
      ...(req.images?.length ? { images: req.images } : {}),
    };
  }

  /** Antigravity has no fixed command: it is wherever detection found it. */
  private async ensureFound(provider: ProviderId): Promise<void> {
    if (provider === 'antigravity-cli' && this.antigravityCommand === undefined) await this.detectAvailableProviders();
  }

  async generateText(req: GenerateTextRequest): Promise<GenerateTextResult> {
    const { provider, model } = await this.routeFor(req);
    await this.ensureFound(provider);
    const text = await this.transport(provider).generate(this.toCall(req, model));
    return { text, provider, model };
  }

  async *streamText(req: GenerateTextRequest): AsyncIterable<string> {
    const { provider, model } = await this.routeFor(req);
    await this.ensureFound(provider);
    yield* this.transport(provider).stream(this.toCall(req, model));
  }
}
