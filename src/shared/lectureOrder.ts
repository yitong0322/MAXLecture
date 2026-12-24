// A course folder dropped on the window, as the sidebar is to show it: a folder named like it, one document per
// lecture file in the order the lectures are taught, and a folder inside for each folder inside that has lectures.
// Used by the web (what to send) and by the server (where each document goes, and the order of the imports).

/** The kinds of file an import can read (the parser's PDF, Word, PowerPoint and Markdown). */
export const IMPORTABLE_EXTENSIONS = ['.pdf', '.docx', '.pptx', '.md', '.markdown'];

export const canImport = (name: string): boolean => IMPORTABLE_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext));

/** What the system or an open Office document leaves beside the real files: never imported, never mentioned. */
export function isHiddenName(name: string): boolean {
  return name.startsWith('.') || name.startsWith('~$') || name === '__MACOSX' || name === 'Thumbs.db' || name === 'desktop.ini';
}

/** A lecture's name: its file name without the type. */
export const titleOfFile = (name: string): string => name.replace(/\.[^.]+$/, '') || name;

const CHINESE_DIGIT: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CHINESE_UNIT: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
/**
 * Runs of digits, and Chinese numbers where they number something: after 第 (第十二讲), before 讲 章 节 课 周 (三讲),
 * or at the start before 、 or a point (三、梯度下降). Elsewhere 一 is part of a word (统一, 一致性).
 */
const NUMBER = /\d+|第[零〇一二两三四五六七八九十百千]+|^[零〇一二两三四五六七八九十百千]+(?=[、.．\s])|[零〇一二两三四五六七八九十百千]+(?=[讲章节课周])/g;

/** 十二 → 12, 二十三 → 23, 一百零五 → 105, 二〇二四 → 2024. */
function chineseNumber(text: string): number {
  const chars = [...text];
  if (!chars.some((c) => c in CHINESE_UNIT)) return Number(chars.map((c) => CHINESE_DIGIT[c]).join(''));
  let total = 0;
  let digit = 0;
  for (const c of chars) {
    if (c in CHINESE_UNIT) {
      total += (digit || 1) * CHINESE_UNIT[c];
      digit = 0;
    } else digit = CHINESE_DIGIT[c];
  }
  return total + digit;
}

const numbersIn = (name: string): string[] =>
  (titleOfFile(name).match(NUMBER) ?? []).map((run) => (/^\d/.test(run) ? run : String(chineseNumber(run.replace(/^第/, '')))));

/** Two runs of digits as the numbers they are (leading zeros and length make no difference). */
function compareDigits(a: string, b: string): number {
  const x = a.replace(/^0+(?=\d)/, '');
  const y = b.replace(/^0+(?=\d)/, '');
  return x.length - y.length || (x < y ? -1 : x > y ? 1 : 0);
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * The order lectures are taught in: by the numbers in their names, one after another (Lecture 2 before Lecture 10,
 * Week 1 Lecture 2 before Week 2 Lecture 1, CS101_07a before CS101_07b); names without a number after the others;
 * the rest by name.
 */
export function compareLectureNames(a: string, b: string): number {
  const x = numbersIn(a);
  const y = numbersIn(b);
  if (!x.length !== !y.length) return x.length ? -1 : 1;
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const c = compareDigits(x[i], y[i]);
    if (c) return c;
  }
  return x.length - y.length || byName.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

export interface PlannedFile {
  /** Where it is in the dropped folder, '/' between folders. */
  path: string;
  /** Its file name. */
  name: string;
  /** The name of its document. */
  title: string;
}

export interface PlannedFolder {
  name: string;
  /** In the order they are taught. */
  files: PlannedFile[];
  /** After the files, in the same order by their names; none without a lecture in it. */
  folders: PlannedFolder[];
}

/**
 * What of a dropped folder is imported, from the paths of the files in it (relative to it). `skipped`: the files of
 * a kind that cannot be imported, by path, so the user can be told.
 */
export function planFolder(name: string, paths: string[]): { folder: PlannedFolder; skipped: string[] } {
  const root: PlannedFolder = { name, files: [], folders: [] };
  const skipped: string[] = [];
  for (const path of paths) {
    const parts = path.split('/').filter(Boolean);
    if (!parts.length || parts.some(isHiddenName)) continue;
    const fileName = parts[parts.length - 1];
    if (!canImport(fileName)) {
      skipped.push(parts.join('/'));
      continue;
    }
    let folder = root;
    for (const part of parts.slice(0, -1)) {
      let inside = folder.folders.find((f) => f.name === part);
      if (!inside) folder.folders.push((inside = { name: part, files: [], folders: [] }));
      folder = inside;
    }
    folder.files.push({ path: parts.join('/'), name: fileName, title: titleOfFile(fileName) });
  }
  const tidy = (folder: PlannedFolder): PlannedFolder => ({
    name: folder.name,
    files: [...folder.files].sort((a, b) => compareLectureNames(a.name, b.name)),
    folders: folder.folders
      .map(tidy)
      .filter((f) => f.files.length || f.folders.length)
      .sort((a, b) => compareLectureNames(a.name, b.name)),
  });
  return { folder: tidy(root), skipped: skipped.sort((a, b) => compareLectureNames(a.split('/').pop()!, b.split('/').pop()!)) };
}

/** The lectures of a planned folder in the order the sidebar shows them, which is the order they are imported in. */
export function lecturesIn(folder: PlannedFolder): PlannedFile[] {
  return [...folder.files, ...folder.folders.flatMap(lecturesIn)];
}
