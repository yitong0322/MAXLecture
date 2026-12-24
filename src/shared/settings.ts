// The settings of the app that are not about models (those are in model-config.json, with the keys): today, the
// language of the interface and of what the AI writes. The server keeps them in <data>/settings.json; the web app reads
// and changes them through /api/settings; the desktop shell reads the file when it starts (no zod here, so that the
// shell needs none).
import { DEFAULT_LANGUAGE, isLanguage, type Language } from './i18n';

export interface AppSettings {
  language: Language;
}

export const SETTINGS_FILE = 'settings.json';
export const DEFAULT_SETTINGS: AppSettings = { language: DEFAULT_LANGUAGE };

/** Settings from a file or a request: what is missing or not understood is the default. */
export function settingsFrom(raw: unknown): AppSettings {
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return { language: isLanguage(value.language) ? value.language : DEFAULT_SETTINGS.language };
}

export type UpdateAppSettingsBody = Partial<AppSettings>;
export interface AppSettingsResponse {
  settings: AppSettings;
}
