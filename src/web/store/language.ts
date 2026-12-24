// The language of the interface, 中文 or English. The server keeps it with the
// app's settings; this page shows it at once when it is chosen, and opens in the language of last time (kept in this
// browser) until the server has answered, so that it never shows itself in the other one first.
import { useSyncExternalStore } from 'react';
import { getLanguage, isLanguage, onLanguageChange, setLanguage, type Language } from '../../shared/i18n';
import { api } from '../api/client';

const KEY = 'maxlec.language';

/** The language; a component that calls it is drawn again when it changes. */
export const useLanguage = (): Language => useSyncExternalStore(onLanguageChange, getLanguage, getLanguage);

function show(language: Language) {
  setLanguage(language);
  document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN';
  try {
    localStorage.setItem(KEY, language);
  } catch {
    /* a browser that keeps nothing opens in Chinese, then in the language of the server */
  }
}

/** Before the first drawing: the language of last time. */
export function startLanguage(): void {
  let kept: string | null = null;
  try {
    kept = localStorage.getItem(KEY);
  } catch {
    /* nothing kept */
  }
  if (isLanguage(kept)) show(kept);
}

/** The language the server keeps (chosen in this or another window, or in the desktop app). */
export async function loadLanguage(): Promise<void> {
  try {
    const { settings } = await api.getSettings();
    if (isLanguage(settings?.language)) show(settings.language);
  } catch {
    /* no server: the page stays in the language it has */
  }
}

/** How long the first drawing waits for the server to say the language. It is on this computer: it answers at once. */
const FIRST_WAIT_MS = 1000;

/** Before anything is drawn: the language of last time, then the one the server keeps, waited for a moment at most. A
 * page that kept none (a new window, or the desktop app on another port) would show Chinese first otherwise. */
export async function languageFirst(): Promise<void> {
  startLanguage();
  let waited: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([loadLanguage(), new Promise<void>((done) => (waited = setTimeout(done, FIRST_WAIT_MS)))]);
  clearTimeout(waited);
}

/** Chosen in the settings: shown at once, then kept by the server; back to what it was when that fails. */
export async function chooseLanguage(language: Language): Promise<void> {
  const before = getLanguage();
  show(language);
  try {
    const { settings } = await api.updateSettings({ language });
    show(settings.language);
  } catch (e) {
    show(before);
    throw e;
  }
}
