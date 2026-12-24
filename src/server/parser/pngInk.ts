// Where the ink of a PNG picture is, row by row: PowerPoint keeps a formula as a picture as large as its text box, the
// words somewhere in it with nothing around them, and the figures of a slide (slideFigures.ts) need to know where the
// words of a formula really are, as they know where the lines of other text are. Reads every kind of PNG (all colour
// types and depths, interlaced or not); null for anything else.
import { inflateSync } from 'node:zlib';

/** A line of ink, as parts of the picture (0..1) from its top left corner: rows y0 to y1, columns x0 to x1. */
export interface InkRow { y0: number; y1: number; x0: number; x1: number }

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** Adam7: the seven smaller pictures an interlaced PNG is stored as (first column and row, steps across and down). */
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
/** Less opaque than this, or as light as white paper, is nothing (white words are not found: the caller takes the
 * whole picture when no ink is). */
const SEEN = 0.25;
const WHITE = 0.92;
/** Rows of ink this close (pixels, or this part of the taller) are one line: the top, bar and foot of a fraction. */
const GAP_PX = 2;
const GAP_SHARE = 0.2;

export function inkRows(data: Uint8Array): InkRow[] | null {
  try {
    return read(data);
  } catch {
    return null;
  }
}

function read(data: Uint8Array): InkRow[] | null {
  if (data.length < 8 || SIGNATURE.some((b, i) => data[i] !== b)) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let width = 0;
  let height = 0;
  let depth = 0;
  let type = -1;
  let interlaced = false;
  let palette: Uint8Array | null = null;
  let clear: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  for (let at = 8; at + 8 <= data.length; ) {
    const length = view.getUint32(at);
    const name = String.fromCharCode(...data.subarray(at + 4, at + 8));
    const body = data.subarray(at + 8, at + 8 + length);
    if (name === 'IHDR') {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      depth = body[8];
      type = body[9];
      interlaced = body[12] === 1;
    } else if (name === 'PLTE') palette = body;
    else if (name === 'tRNS') clear = body;
    else if (name === 'IDAT') idat.push(body);
    else if (name === 'IEND') break;
    at += 12 + length;
  }
  const channels = CHANNELS[type];
  if (!width || !height || !channels || ![1, 2, 4, 8, 16].includes(depth) || (type === 3 && !palette)) return null;
  const raw = inflateSync(Buffer.concat(idat));
  const bits = channels * depth;
  const step = Math.max(1, bits >> 3); // bytes from a pixel to the one before it, for the filters
  const max = (1 << depth) - 1;
  // the see-through colour of a picture without alpha
  const clearValue = (i: number) => (clear && clear.length >= 2 * (i + 1) ? (clear[2 * i] << 8) | clear[2 * i + 1] : -1);

  const left = new Int32Array(height).fill(width);
  const right = new Int32Array(height).fill(-1);
  let pos = 0;
  for (const [x0, y0, dx, dy] of interlaced ? ADAM7 : [[0, 0, 1, 1]]) {
    const across = Math.ceil((width - x0) / dx);
    const down = Math.ceil((height - y0) / dy);
    if (across <= 0 || down <= 0) continue;
    const stride = Math.ceil((across * bits) / 8);
    let prev = new Uint8Array(stride);
    for (let j = 0; j < down; j++) {
      const filter = raw[pos];
      const line = raw.subarray(pos + 1, pos + 1 + stride);
      if (line.length < stride) return null;
      pos += 1 + stride;
      unfilter(filter, line, prev, step);
      prev = line;
      const y = y0 + j * dy;
      const sample = (i: number, c: number) => {
        if (depth === 8) return line[i * channels + c];
        if (depth === 16) return (line[2 * (i * channels + c)] << 8) | line[2 * (i * channels + c) + 1];
        const bit = (i * channels + c) * depth;
        return (line[bit >> 3] >> (8 - depth - (bit & 7))) & max;
      };
      for (let i = 0; i < across; i++) {
        let alpha = 1;
        let light: number;
        if (type === 3) {
          const k = sample(i, 0);
          alpha = clear && k < clear.length ? clear[k] / 255 : 1;
          light = (palette![3 * k] + palette![3 * k + 1] + palette![3 * k + 2]) / 765;
        } else if (type === 0 || type === 4) {
          const v = sample(i, 0);
          if (type === 4) alpha = sample(i, 1) / max;
          else if (v === clearValue(0)) alpha = 0;
          light = v / max;
        } else {
          const [r, g, b] = [sample(i, 0), sample(i, 1), sample(i, 2)];
          if (type === 6) alpha = sample(i, 3) / max;
          else if (r === clearValue(0) && g === clearValue(1) && b === clearValue(2)) alpha = 0;
          light = (r + g + b) / (3 * max);
        }
        if (alpha < SEEN || light >= WHITE) continue;
        const x = x0 + i * dx;
        if (x < left[y]) left[y] = x;
        if (x > right[y]) right[y] = x;
      }
    }
  }

  const rows: { top: number; bottom: number; left: number; right: number }[] = [];
  for (let y = 0; y < height; y++) {
    if (right[y] < 0) continue;
    const last = rows[rows.length - 1];
    if (last && last.bottom === y - 1) Object.assign(last, { bottom: y, left: Math.min(last.left, left[y]), right: Math.max(last.right, right[y]) });
    else rows.push({ top: y, bottom: y, left: left[y], right: right[y] });
  }
  const lines: typeof rows = [];
  for (const r of rows) {
    const last = lines[lines.length - 1];
    const tall = last ? Math.max(last.bottom - last.top, r.bottom - r.top) + 1 : 0;
    if (last && r.top - last.bottom - 1 <= Math.max(GAP_PX, GAP_SHARE * tall)) Object.assign(last, { bottom: r.bottom, left: Math.min(last.left, r.left), right: Math.max(last.right, r.right) });
    else lines.push({ ...r });
  }
  return lines.map((l) => ({ y0: l.top / height, y1: (l.bottom + 1) / height, x0: l.left / width, x1: (l.right + 1) / width }));
}

/** Undoes the filter of one row of a PNG, in place; `prev` is the row above, already undone. */
function unfilter(filter: number, line: Uint8Array, prev: Uint8Array, step: number) {
  for (let i = 0; i < line.length; i++) {
    const a = i >= step ? line[i - step] : 0;
    const b = prev[i];
    const c = i >= step ? prev[i - step] : 0;
    let add = 0;
    if (filter === 1) add = a;
    else if (filter === 2) add = b;
    else if (filter === 3) add = (a + b) >> 1;
    else if (filter === 4) {
      const p = a + b - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - b);
      const pc = Math.abs(p - c);
      add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    }
    line[i] = (line[i] + add) & 0xff;
  }
}
