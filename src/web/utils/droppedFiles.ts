// What was dropped on the window, or chosen in the import panel: files by themselves, and folders with every file in
// them (at any depth). A folder dragged from the Finder arrives in a browser and in the desktop app (Chromium) alike as
// an entry of the drop (DataTransferItem.webkitGetAsEntry); a folder chosen in the panel as files that know their path
// in it (webkitRelativePath).

import { t } from '../../shared/i18n';

export interface PickedFile {
  /** Where it is in its folder, '/' between folders. */
  path: string;
  file: File;
}

export interface Picked {
  /** Files that came by themselves. */
  files: File[];
  folders: { name: string; files: PickedFile[] }[];
}

/**
 * The entries of a drop, taken while the drop is being handled (the browser forgets them after that). Null when the
 * browser has no entries: then only the files of the drop are there, and a folder cannot be told from a file.
 */
export function entriesOf(transfer: DataTransfer): FileSystemEntry[] | null {
  const items = Array.from(transfer.items ?? []).filter((item) => item.kind === 'file');
  if (!items.length || items.some((item) => typeof item.webkitGetAsEntry !== 'function')) return null;
  const entries = items.map((item) => item.webkitGetAsEntry());
  return entries.every((e): e is FileSystemEntry => e !== null) ? entries : null;
}

const fileOf = (entry: FileSystemFileEntry) => new Promise<File>((resolve, reject) => entry.file(resolve, reject));

/** Every entry of a folder: a reader gives them a part at a time, until it gives none. */
async function entriesIn(folder: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = folder.createReader();
  const all: FileSystemEntry[] = [];
  for (;;) {
    const part = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!part.length) return all;
    all.push(...part);
  }
}

async function filesIn(folder: FileSystemDirectoryEntry, prefix: string): Promise<PickedFile[]> {
  const out: PickedFile[] = [];
  for (const entry of await entriesIn(folder)) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory) out.push(...(await filesIn(entry as FileSystemDirectoryEntry, path)));
    else if (entry.isFile) out.push({ path, file: await fileOf(entry as FileSystemFileEntry) });
  }
  return out;
}

/** Reads what a drop holds. Rejects when a folder cannot be read. */
export async function readEntries(entries: FileSystemEntry[]): Promise<Picked> {
  const picked: Picked = { files: [], folders: [] };
  for (const entry of entries) {
    if (entry.isDirectory) picked.folders.push({ name: entry.name, files: await filesIn(entry as FileSystemDirectoryEntry, '') });
    else if (entry.isFile) picked.files.push(await fileOf(entry as FileSystemFileEntry));
  }
  return picked;
}

/**
 * What a drop holds, taken while the drop is handled: its name (the file's or folder's, or the first with how many there
 * are) and a function that reads it, folders through. Null when it holds no file.
 */
export function takeDrop(transfer: DataTransfer): { name: string; read: () => Promise<Picked> } | null {
  const entries = entriesOf(transfer);
  const files = Array.from(transfer.files ?? []);
  const names = entries ? entries.map((e) => e.name) : files.map((f) => f.name);
  if (!names.length) return null;
  return {
    name: names.length === 1 ? names[0] : t('{name} 等 {n} 项', { name: names[0], n: names.length }),
    read: () => (entries ? readEntries(entries) : Promise.resolve({ files, folders: [] })),
  };
}

/** The files of a folder chosen in the panel (an input with `webkitdirectory`), by the folder they are in. */
export function pickedFromFolderInput(files: ArrayLike<File>): Picked {
  const folders = new Map<string, PickedFile[]>();
  for (const file of Array.from(files)) {
    const [top, ...rest] = (file.webkitRelativePath || file.name).split('/');
    if (!rest.length) continue;
    if (!folders.has(top)) folders.set(top, []);
    folders.get(top)!.push({ path: rest.join('/'), file });
  }
  return { files: [], folders: [...folders].map(([name, list]) => ({ name, files: list })) };
}
