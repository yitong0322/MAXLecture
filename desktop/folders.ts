// Where the app keeps the user's data and its logs. Electron would name both after the app; they keep its first name,
// MaxLec, so that whoever used it under that name finds everything in place.
import { join, resolve } from 'node:path';

const FOLDER = 'MaxLec';

interface Places {
  appData: string;
  home: string;
  override?: string;
  /** Windows has no folder for logs: they go in the data folder. */
  windows?: boolean;
}

/** `override`: another data folder, of a test or a second copy of the app; its logs are kept in it. */
export function dataFolders({ appData, home, override, windows = false }: Places): { userData: string; logs: string } {
  if (override) return { userData: resolve(override), logs: join(resolve(override), 'logs') };
  const userData = join(appData, FOLDER);
  return { userData, logs: windows ? join(userData, 'logs') : join(home, 'Library', 'Logs', FOLDER) };
}
