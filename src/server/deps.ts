import type { DocumentParserAdapter, ModelGatewayAdapter, StorageAdapter } from '../shared/adapters';
import type { SettingsStore } from './settings/appSettings';
import type { BackupService } from './backup/backupService';
import type { ImportQueue } from './imports/importQueue';

export interface ServerDeps {
  storage: StorageAdapter;
  parser?: DocumentParserAdapter;
  gateway?: ModelGatewayAdapter;
  /** Root of local data (sqlite file, data/sources/<workspaceId>/, data/model-config.json). Default: ./data */
  dataDir?: string;
  /** The app's settings (the language). Default: <dataDir>/settings.json, or in memory without a data folder. */
  settings?: SettingsStore;
  /** Backups of the data folder (src/server/backup/); absent: the backup routes answer 501. */
  backups?: BackupService;
  /** The imports the server runs (made by buildServer when not given). */
  imports?: ImportQueue;
}
