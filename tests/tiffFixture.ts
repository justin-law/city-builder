import zlib from 'node:zlib';

/** TIFF's LZW, the other way: for making small fixtures to read back (server/terrain/tiff.ts). */
export function lzwEncode(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let acc = 0, bits = 0, width = 9;
  const put = (code: number) => {
    acc = (acc << width) | code; bits += width;
    while (bits >= 8) { out.push((acc >>> (bits - 8)) & 255); bits -= 8; }
    acc &= (1 << bits) - 1;
  };
  let dict = new Map<string, number>(), next = 258;
  put(256);
  let w = '';
  for (const b of data) {
    const wc = w + String.fromCharCode(b);
    if (w === '' || dict.has(wc) || wc.length === 1) { w = wc; continue; }
    put(w.length === 1 ? w.charCodeAt(0) : dict.get(w)!);
    dict.set(wc, next++);
    if (next >= 1 << width && width < 12) width++;
    if (next >= 4094) { put(256); dict = new Map(); next = 258; width = 9; }
    w = String.fromCharCode(b);
  }
  if (w) put(w.length === 1 ? w.charCodeAt(0) : dict.get(w)!);
  next++;
  if (next >= 1 << width && width < 12) width++;
  put(257);
  if (bits) out.push((acc << (8 - bits)) & 255);
  return Uint8Array.from(out);
}

/**
 * A small tiled 8-bit GeoTIFF, little-endian: `px` row by row, in tiles of `tile`, compressed 1 (none), 5 (LZW) or 8 (deflate), placed so its
 * top-left corner is at (left, top) in degrees, `deg` degrees a pixel.
 */
export function makeTiff(width: number, height: number, px: Uint8Array, o: { tile?: number; compression?: 1 | 5 | 8; left?: number; top?: number; deg?: number } = {}): Uint8Array {
  const tile = o.tile ?? 16, comp = o.compression ?? 1, across = Math.ceil(width / tile), down = Math.ceil(height / tile);
  const tiles: Uint8Array[] = [];
  for (let ty = 0; ty < down; ty++) for (let tx = 0; tx < across; tx++) {
    const t = new Uint8Array(tile * tile);
    for (let r = 0; r < tile; r++) for (let c = 0; c < tile; c++) { const x = tx * tile + c, y = ty * tile + r; if (x < width && y < height) t[r * tile + c] = px[y * width + x]; }
    tiles.push(comp === 5 ? lzwEncode(t) : comp === 8 ? new Uint8Array(zlib.deflateSync(t)) : t);
  }
  const deg = o.deg ?? 1;
  const entries: [number, number, number[]][] = [ // tag, type, values
    [256, 3, [width]], [257, 3, [height]], [258, 3, [8]], [259, 3, [comp]], [262, 3, [1]], [277, 3, [1]],
    [322, 3, [tile]], [323, 3, [tile]], [324, 4, tiles.map(() => 0)], [325, 4, tiles.map((t) => t.length)],
    [33550, 12, [deg, deg, 0]], [33922, 12, [0, 0, 0, o.left ?? -180, o.top ?? 90, 0]],
  ];
  const size = (t: number) => (t === 3 ? 2 : t === 4 ? 4 : 8);
  const ifdAt = 8, ifdLen = 2 + entries.length * 12 + 4;
  let extra = ifdAt + ifdLen;
  const where = entries.map(([, t, v]) => { const n = size(t) * v.length; if (n <= 4) return -1; const at = extra; extra += n; return at; });
  let dataAt = extra;
  const offsets = tiles.map((t) => { const at = dataAt; dataAt += t.length; return at; });
  entries[8][2] = offsets;
  const b = Buffer.alloc(dataAt);
  b.write('II', 0, 'latin1'); b.writeUInt16LE(42, 2); b.writeUInt32LE(ifdAt, 4);
  b.writeUInt16LE(entries.length, ifdAt);
  entries.forEach(([tag, type, vals], i) => {
    const e = ifdAt + 2 + i * 12;
    b.writeUInt16LE(tag, e); b.writeUInt16LE(type, e + 2); b.writeUInt32LE(vals.length, e + 4);
    const at = where[i] < 0 ? e + 8 : where[i];
    if (where[i] >= 0) b.writeUInt32LE(at, e + 8);
    vals.forEach((v, j) => { if (type === 3) b.writeUInt16LE(v, at + j * 2); else if (type === 4) b.writeUInt32LE(v, at + j * 4); else b.writeDoubleLE(v, at + j * 8); });
  });
  b.writeUInt32LE(0, ifdAt + 2 + entries.length * 12);
  tiles.forEach((t, i) => b.set(t, offsets[i]));
  return new Uint8Array(b);
}

/** A zip archive holding these files, each stored or deflated. */
export function makeZip(files: { name: string; data: Uint8Array; deflate?: boolean }[]): Uint8Array {
  const parts: Buffer[] = [], dir: Buffer[] = [];
  let at = 0;
  for (const f of files) {
    const name = Buffer.from(f.name), packed = f.deflate ? zlib.deflateRawSync(f.data) : Buffer.from(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(f.deflate ? 8 : 0, 8);
    local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(f.data.length, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(f.deflate ? 8 : 0, 10);
    central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(f.data.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(at, 42);
    parts.push(local, name, packed);
    dir.push(central, name);
    at += 30 + name.length + packed.length;
  }
  const d = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(d.length, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, d, end]));
}
