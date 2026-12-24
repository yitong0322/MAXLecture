// The language of the desktop shell: read from the settings the server keeps (<data>/settings.json) when the app
// starts, then told by the server process each time it changes.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Language } from '../src/shared/i18n';
import { SETTINGS_FILE, settingsFrom } from '../src/shared/settings';

/** The server's database (src/server/storage): there once the app has been used. */
const DATABASE_FILE = 'maxlec.db';

export function languageFromFile(file: string): Language {
  try {
    return settingsFrom(JSON.parse(readFileSync(file, 'utf8'))).language;
  } catch {
    return settingsFrom(null).language;
  }
}

/** The language of the Mac, of the two there are: Chinese when it comes first among the preferred ones, else English. */
export const systemLanguage = (preferred: readonly string[]): Language => (/^zh\b/i.test(preferred[0] ?? '') ? 'zh' : 'en');

/** What the shell speaks before the server is up: the language kept in the settings; on the first launch, that of the Mac. */
export function startingLanguage(dataDir: string, system: Language): Language {
  const kept = join(dataDir, SETTINGS_FILE);
  return existsSync(kept) || existsSync(join(dataDir, DATABASE_FILE)) ? languageFromFile(kept) : system;
}

/** The language in a message of the server process ({ type: 'ready' | 'settings', settings }), if there is one. */
export function languageOfMessage(message: unknown): Language | null {
  const settings = (message as { settings?: unknown } | null)?.settings;
  if (!settings || typeof settings !== 'object') return null;
  const { language } = settings as { language?: unknown };
  return language === 'zh' || language === 'en' ? language : null;
}
