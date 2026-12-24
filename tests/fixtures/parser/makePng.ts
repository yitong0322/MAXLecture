// Small PNG pictures for tests, drawn as text: one string a row, `#` ink and `.` nothing.
import { deflateSync } from 'node:zlib';

/** A PNG of `rows` (one string a row, `#` ink, `.` nothing), RGBA, or with a palette and its see-through colour. */
export function png(rows: string[], o: { palette?: boolean; interlaced?: boolean; opaque?: boolean } = {}): Buffer {
  const w = rows[0].length;
  const h = rows.length;
  const ink = (x: number, y: number) => rows[y][x] === '#';
  const pixel = (x: number, y: number): number[] =>
    o.palette ? [ink(x, y) ? 1 : 0] : o.opaque ? (ink(x, y) ? [20, 20, 120, 255] : [255, 255, 255, 255]) : ink(x, y) ? [200, 0, 0, 255] : [0, 0, 0, 0];
  // Adam7: seven smaller pictures, each of every so many pixels, one after the other
  const passes = o.interlaced ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
  const bytes: number[] = [];
  for (const [x0, y0, dx, dy] of passes) {
    for (let y = y0; y < h; y += dy) {
      if (x0 >= w) break;
      bytes.push(0); // no filter
      for (let x = x0; x < w; x += dx) bytes.push(...pixel(x, y));
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'ascii');
    return Buffer.concat([head, data, Buffer.alloc(4)]); // the check sum is not read
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, o.palette ? 3 : 6, 0, 0, o.interlaced ? 1 : 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    ...(o.palette ? [chunk('PLTE', Buffer.from([255, 255, 255, 0, 0, 200])), chunk('tRNS', Buffer.from([0]))] : []),
    chunk('IDAT', deflateSync(Buffer.from(bytes))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

