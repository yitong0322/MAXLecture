// The app's name, and the name of the backups' folder on disk (in iCloud Drive or on this Mac). The folder has the name the
// app had at first, MaxLec, so that backups made then are still found; it is a name of a folder, the same whichever language the app speaks, so that a change of language never loses the backups: not an interface
// text (tests/shared/i18nCoverage.test.ts leaves this file out). Every other
// name and path of the backups is in src/server/backup/place.ts.
export const APP_NAME = 'MAXLecture';
export const BACKUP_FOLDER = 'MaxLec-备份';
