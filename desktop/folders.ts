// Where the app keeps the user's data and its logs. Electron would name both after the app; they keep its first name,
// MaxLec, so that whoever used it under that name finds everything in place.
import { join, resolve } from 'node:path';

const FOLDER = 'MaxLec';

/** `override`: another data folder, of a test or a second copy of the app; its logs are kept in it. */
export function dataFolders({ appData, home, override }: { appData: string; home: string; override?: string }): { userData: string; logs: string } {
  if (override) return { userData: resolve(override), logs: join(resolve(override), 'logs') };
  return { userData: join(appData, FOLDER), logs: join(home, 'Library', 'Logs', FOLDER) };
}
