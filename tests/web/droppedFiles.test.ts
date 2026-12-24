// What a drop holds, folders read through, and what a folder chosen in the panel holds.
import { describe, expect, it } from 'vitest';
import { pickedFromFolderInput, readEntries, takeDrop } from '../../src/web/utils/droppedFiles';

type FakeEntry = { name: string; isFile: boolean; isDirectory: boolean; file?: unknown; createReader?: unknown };
const file = (name: string): FakeEntry => ({ name, isFile: true, isDirectory: false, file: ((ok: (f: File) => void) => ok(new File(['x'], name))) as never });
/** A folder whose reader gives its entries a few at a time, and then none. */
const folder = (name: string, children: FakeEntry[], per = 2): FakeEntry => ({
  name,
  isFile: false,
  isDirectory: true,
  createReader: (() => {
    let at = 0;
    return {
      readEntries: (ok: (e: FakeEntry[]) => void) => {
        const part = children.slice(at, at + per);
        at += part.length;
        queueMicrotask(() => ok(part));
      },
    };
  }) as never,
});
const paths = (picked: Awaited<ReturnType<typeof readEntries>>) => picked.folders.map((f) => [f.name, f.files.map((x) => x.path)]);

describe('what a drop holds', () => {
  it('reads a folder through, however many parts its entries come in, folders in it too', async () => {
    const many = Array.from({ length: 7 }, (_, i) => file(`L${i + 1}.pdf`));
    const entries = [folder('Course', [...many, folder('Week 2', [file('a.pdf'), folder('deep', [file('b.md')])])]), file('loose.pdf')];
    const picked = await readEntries(entries as unknown as FileSystemEntry[]);
    expect(paths(picked)).toEqual([['Course', [...many.map((f) => f.name), 'Week 2/a.pdf', 'Week 2/deep/b.md']]]);
    expect(picked.files.map((f) => f.name)).toEqual(['loose.pdf']);
  });

  it('names what was dropped, and takes the entries while the drop is handled', async () => {
    const items = [folder('Course', [file('L1.pdf')]), file('x.pdf')].map((entry) => ({ kind: 'file', webkitGetAsEntry: () => entry }));
    const taken = takeDrop({ items, files: [] } as unknown as DataTransfer)!;
    expect(taken.name).toBe('Course 等 2 项');
    expect(paths(await taken.read())).toEqual([['Course', ['L1.pdf']]]);
  });

  it('without entries (a browser that has none), the files of the drop', async () => {
    const files = [new File(['x'], 'a.pdf')];
    const taken = takeDrop({ items: [{ kind: 'file' }], files } as unknown as DataTransfer)!;
    expect(taken.name).toBe('a.pdf');
    expect(await taken.read()).toEqual({ files, folders: [] });
    expect(takeDrop({ items: [], files: [] } as unknown as DataTransfer)).toBeNull();
  });
});

describe('a folder chosen in the panel', () => {
  it('gives its files with their paths in it', () => {
    const files = ['Course/L2.pdf', 'Course/Week 3/L3.pdf'].map((path) => {
      const f = new File(['x'], path.split('/').pop()!);
      Object.defineProperty(f, 'webkitRelativePath', { value: path });
      return f;
    });
    expect(pickedFromFolderInput(files)).toEqual({ files: [], folders: [{ name: 'Course', files: [{ path: 'L2.pdf', file: files[0] }, { path: 'Week 3/L3.pdf', file: files[1] }] }] });
  });
});
