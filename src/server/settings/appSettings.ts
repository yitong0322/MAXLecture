// The app's settings on the server (see src/shared/settings.ts): read from <data>/settings.json when the server starts,
// written back on each change. Without a data folder (tests), they live in memory.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SETTINGS_FILE, settingsFrom, type AppSettings } from '../../shared/settings';

export interface SettingsStore {
  get(): AppSettings;
  /** Changes what is given and keeps it; returns the settings as they are now. */
  update(patch: Partial<AppSettings>): AppSettings;
  /** Called after each change that changes something; returns how to stop. */
  onChange(listener: (settings: AppSettings) => void): () => void;
}

function readJson(file: string): Record<string, unknown> {
  try {
    const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function createSettingsStore(dataDir?: string): SettingsStore {
  const file = dataDir ? join(dataDir, SETTINGS_FILE) : null;
  let settings = settingsFrom(file ? readJson(file) : {});
  const listeners = new Set<(settings: AppSettings) => void>();

  const save = () => {
    if (!file) return;
    // what another part of the app keeps in the same file stays as it was
    const next = `${JSON.stringify({ ...readJson(file), ...settings }, null, 2)}\n`;
    writeFileSync(`${file}.tmp`, next);
    renameSync(`${file}.tmp`, file);
  };

  return {
    get: () => ({ ...settings }),
    update(patch) {
      const next = settingsFrom({ ...settings, ...patch });
      if (next.language === settings.language) return { ...settings };
      settings = next;
      save();
      for (const listener of [...listeners]) listener({ ...settings });
      return { ...settings };
    },
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
