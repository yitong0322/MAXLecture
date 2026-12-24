// The settings of the app that are not about models (today: the language), kept by the server in <data>/settings.json,
// so that the server knows the language when it writes and the desktop shell when it builds its menus.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildServer } from '../../src/server/index';
import { createSettingsStore } from '../../src/server/settings/appSettings';
import { startServer } from '../../src/server/start';
import { apiPaths } from '../../src/shared/api';
import { getLanguage, setLanguage } from '../../src/shared/i18n';
import { settingsFrom } from '../../src/shared/settings';
import { InMemoryStorageAdapter } from '../helpers';

const dirs: string[] = [];
const apps: FastifyInstance[] = [];
const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), 'maxlec-settings-'));
  dirs.push(dir);
  return dir;
};
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  setLanguage('zh');
});

describe('the settings read from a file or a request', () => {
  it('are Chinese when there are none, or when what is there is not understood', () => {
    expect(settingsFrom(undefined)).toEqual({ language: 'zh' });
    expect(settingsFrom({ language: 'fr' })).toEqual({ language: 'zh' });
    expect(settingsFrom('en')).toEqual({ language: 'zh' });
    expect(settingsFrom({ language: 'en', other: 1 })).toEqual({ language: 'en' });
  });
});

describe('the settings store', () => {
  it('starts in Chinese and keeps a change in settings.json', () => {
    const dir = scratch();
    const store = createSettingsStore(dir);
    expect(store.get()).toEqual({ language: 'zh' });
    expect(store.update({ language: 'en' })).toEqual({ language: 'en' });
    expect(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'))).toEqual({ language: 'en' });
    expect(createSettingsStore(dir).get()).toEqual({ language: 'en' });
  });

  it('leaves what it does not know in the file as it was', () => {
    const dir = scratch();
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ language: 'zh', backup: { every: 'day' } }));
    createSettingsStore(dir).update({ language: 'en' });
    expect(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'))).toEqual({ language: 'en', backup: { every: 'day' } });
  });

  it('reads a broken file as no file', () => {
    const dir = scratch();
    writeFileSync(join(dir, 'settings.json'), '{ not json');
    expect(createSettingsStore(dir).get()).toEqual({ language: 'zh' });
  });

  it('tells whoever listens of a change, and only of a change', () => {
    const store = createSettingsStore();
    const heard = vi.fn();
    store.onChange(heard);
    store.update({ language: 'zh' });
    store.update({ language: 'en' });
    expect(heard.mock.calls).toEqual([[{ language: 'en' }]]);
  });
});

describe('GET and PUT /api/settings', () => {
  const serve = (dataDir?: string) => {
    const app = buildServer({ storage: new InMemoryStorageAdapter(), dataDir });
    apps.push(app);
    return app;
  };

  it('give the settings, Chinese before any choice', async () => {
    const res = await serve().inject({ method: 'GET', url: apiPaths.settings() });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ settings: { language: 'zh' } });
  });

  it('keep the language chosen, in the data folder, and the server speaks it from then on', async () => {
    const dir = scratch();
    const app = serve(dir);
    const res = await app.inject({ method: 'PUT', url: apiPaths.settings(), payload: { language: 'en' } });
    expect(res.json()).toEqual({ settings: { language: 'en' } });
    expect(getLanguage()).toBe('en');
    expect(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).language).toBe('en');
    const again = await serve(dir).inject({ method: 'GET', url: apiPaths.settings() });
    expect(again.json()).toEqual({ settings: { language: 'en' } });
  });

  it('take no language they do not know', async () => {
    const res = await serve().inject({ method: 'PUT', url: apiPaths.settings(), payload: { language: 'fr' } });
    expect(res.statusCode).toBe(400);
  });

  it('a restored backup brings back the language of then, to the server and to whoever listens', async () => {
    const dir = scratch();
    const server = await startServer({ dataDir: join(dir, 'data'), port: 0 });
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(`${server.url}${path}`, {
        method,
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      expect(res.ok).toBe(true);
      return res.json() as Promise<Record<string, any>>;
    };
    try {
      await call('PUT', apiPaths.settings(), { language: 'en' });
      const { backup } = await call('POST', apiPaths.backups());
      await call('PUT', apiPaths.settings(), { language: 'zh' });
      const heard = vi.fn();
      server.settings.onChange(heard);

      await call('POST', apiPaths.backupRestore(backup.id));
      expect(heard).toHaveBeenCalledWith({ language: 'en' });
      expect((await call('GET', apiPaths.settings())).settings).toEqual({ language: 'en' });
      expect(getLanguage()).toBe('en');
    } finally {
      await server.close();
    }
  });

  it('a server started on a data folder speaks the language kept there', async () => {
    const dir = scratch();
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ language: 'en' }));
    const server = await startServer({ dataDir: dir, port: 0 });
    try {
      expect(server.settings.get()).toEqual({ language: 'en' });
      expect(getLanguage()).toBe('en');
      const heard = vi.fn();
      server.settings.onChange(heard);
      await fetch(`${server.url}${apiPaths.settings()}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ language: 'zh' }) });
      expect(heard).toHaveBeenCalledWith({ language: 'zh' });
    } finally {
      await server.close();
    }
  });
});
