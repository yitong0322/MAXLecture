// Storage factory used by src/server/main.ts (route A: local SQLite under dataDir).
import { join } from 'node:path';
import { SqliteStorageAdapter } from './sqliteStorage';

export { SqliteStorageAdapter } from './sqliteStorage';

export const DATABASE_FILE = 'maxlec.db';

export function createStorage(dataDir: string): SqliteStorageAdapter {
  return new SqliteStorageAdapter({ filename: join(dataDir, DATABASE_FILE), sourcesDir: join(dataDir, 'sources') });
}
