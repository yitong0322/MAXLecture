// The app is called MAXLecture wherever someone reads its name. Its first name, MaxLec, stays in what holds the data of
// those who used it under that name: the data folder, the logs and the backups' folder.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dataFolders } from '../../desktop/folders';
import { GUIDE_WORDS } from '../../src/server/guide/words';
import { APP_NAME, BACKUP_FOLDER } from '../../src/shared/backupFolder';
import { EN } from '../../src/shared/i18n/en';

const root = join(__dirname, '../..');
const read = (file: string) => readFileSync(join(root, file), 'utf8');

describe('the name people read', () => {
  it('is MAXLecture', () => expect(APP_NAME).toBe('MAXLecture'));

  it('is the only one in the texts of the interface and in the guide, in both languages', () => {
    expect([...Object.entries(EN).flat(), JSON.stringify(GUIDE_WORDS)].filter((text) => /maxlec(?!ture)/i.test(text) || /MaxLecture|Maxlecture/.test(text))).toEqual([]);
    expect(GUIDE_WORDS.zh.title).toBe('认识 MAXLecture');
    expect(GUIDE_WORDS.en.title).toBe('Meet MAXLecture');
  });

  it('is on the window and on the app and its installer', () => {
    expect(read('index.html')).toContain('<title>MAXLecture</title>');
    expect(read('scripts/build-desktop.mjs')).toContain("const APP_NAME = 'MAXLecture';");
  });
});

describe('what keeps the first name', () => {
  it('the folders of the data and the logs, whatever the app is called', () => {
    expect(dataFolders({ appData: '/Users/x/Library/Application Support', home: '/Users/x' })).toEqual({
      userData: '/Users/x/Library/Application Support/MaxLec',
      logs: '/Users/x/Library/Logs/MaxLec',
    });
  });

  it('but for a copy of the app on a data folder of its own', () => {
    expect(dataFolders({ appData: '/a', home: '/h', override: '/tmp/one' })).toEqual({ userData: '/tmp/one', logs: '/tmp/one/logs' });
  });

  it('the folder of the backups, and the app’s identity on the Mac', () => {
    expect(BACKUP_FOLDER).toBe('MaxLec-备份');
    expect(read('scripts/build-desktop.mjs')).toContain("appId: 'com.maxlec.desktop'");
  });
});
