// The desktop shell reads the language from the settings the server keeps, before the server is up: its menus and
// the page shown while it starts are in that language from the first moment.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { languageFromFile, languageOfMessage, startingLanguage, systemLanguage } from '../../desktop/settings';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('the language of the desktop shell', () => {
  it('is the one kept in settings.json, Chinese when there is none', () => {
    const dir = mkdtempSync(join(tmpdir(), 'maxlec-desktop-'));
    dirs.push(dir);
    const file = join(dir, 'settings.json');
    expect(languageFromFile(file)).toBe('zh');
    writeFileSync(file, JSON.stringify({ language: 'en' }));
    expect(languageFromFile(file)).toBe('en');
    writeFileSync(file, 'broken');
    expect(languageFromFile(file)).toBe('zh');
  });

  it('follows what the server process says when the setting changes', () => {
    expect(languageOfMessage({ type: 'settings', settings: { language: 'en' } })).toBe('en');
    expect(languageOfMessage({ type: 'ready', port: 1, settings: { language: 'zh' } })).toBe('zh');
    expect(languageOfMessage({ type: 'settings', settings: { language: 'fr' } })).toBeNull();
    expect(languageOfMessage({ type: 'ready', port: 1 })).toBeNull();
    expect(languageOfMessage(null)).toBeNull();
  });
});

describe('the language of the first launch', () => {
  it('is that of the Mac: Chinese when Chinese comes first, else English', () => {
    expect(systemLanguage(['zh-Hans-CN', 'en-US'])).toBe('zh');
    expect(systemLanguage(['zh-Hant-TW'])).toBe('zh');
    expect(systemLanguage(['en-SG', 'zh-Hans-SG'])).toBe('en');
    expect(systemLanguage(['fr-FR'])).toBe('en');
    expect(systemLanguage([])).toBe('en');
  });

  it('is spoken before the server is up, but only while there is nothing in the data folder yet', () => {
    const dir = mkdtempSync(join(tmpdir(), 'maxlec-desktop-'));
    dirs.push(dir);
    expect(startingLanguage(dir, 'en')).toBe('en');
    writeFileSync(join(dir, 'maxlec.db'), '');
    expect(startingLanguage(dir, 'en')).toBe('zh'); // used before, and the language never changed: it was Chinese
    writeFileSync(join(dir, 'settings.json'), '{"language":"en"}');
    expect(startingLanguage(dir, 'zh')).toBe('en');
  });
});
