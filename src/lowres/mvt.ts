/**
 * Mapbox vector tiles, read as far as the world underneath needs them (lowres/worker.ts): a layer's features, each with its kind,
 * its class and its geometry in the tile's own coordinates. A tile is protocol buffers: small enough a format to read by hand, and this runs
 * for every tile that comes in, so it reads only the layers asked for.
 */
export interface VectorFeature {
  /** 1 point, 2 line, 3 polygon. */
  type: number;
  class?: string;
  /** Lines, or the rings of polygons (outer and holes together: filling by the even-odd or non-zero rule sorts them out). */
  parts: [number, number][][];
}
export interface VectorLayer { name: string; extent: number; features: VectorFeature[] }

class Reader {
  pos = 0;
  constructor(readonly b: Uint8Array, readonly end = b.length) {}
  get more(): boolean { return this.pos < this.end; }
  varint(): number {
    let r = 0, m = 1, c: number;
    do { c = this.b[this.pos++]; r += (c & 127) * m; m *= 128; } while (c >= 128);
    return r;
  }
  /** Skip a field of this wire type. */
  skip(wire: number): void {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) { const n = this.varint(); this.pos += n; }
    else if (wire === 5) this.pos += 4;
    else throw new Error(`A vector tile with a field of wire type ${wire}.`);
  }
  /** The bytes of a length-delimited field, as a reader. */
  sub(): Reader { const n = this.varint(), r = new Reader(this.b, this.pos + n); r.pos = this.pos; this.pos += n; return r; }
  string(): string { const n = this.varint(), s = new TextDecoder().decode(this.b.subarray(this.pos, this.pos + n)); this.pos += n; return s; }
}

/** A tag's value in a layer's table, if it is a string (the only kind used here). */
function readValue(r: Reader): string | undefined {
  let out: string | undefined;
  while (r.more) {
    const key = r.varint();
    if (key >>> 3 === 1) out = r.string(); else r.skip(key & 7);
  }
  return out;
}

function geometry(cmds: number[]): [number, number][][] {
  const parts: [number, number][][] = [];
  let x = 0, y = 0, cur: [number, number][] | null = null, i = 0;
  while (i < cmds.length) {
    const c = cmds[i++], id = c & 7, n = c >>> 3;
    if (id === 7) { if (cur?.length) cur.push([cur[0][0], cur[0][1]]); continue; }
    for (let k = 0; k < n; k++) {
      x += (cmds[i] >>> 1) ^ -(cmds[i] & 1);
      y += (cmds[i + 1] >>> 1) ^ -(cmds[i + 1] & 1);
      i += 2;
      if (id === 1) { cur = []; parts.push(cur); }
      cur!.push([x, y]);
    }
  }
  return parts;
}

/** The layers of a tile with these names. */
export function decodeTile(bytes: Uint8Array, wanted: ReadonlySet<string>): VectorLayer[] {
  const tile = new Reader(bytes), layers: VectorLayer[] = [];
  while (tile.more) {
    const key = tile.varint();
    if (key >>> 3 !== 3) { tile.skip(key & 7); continue; }
    const l = tile.sub();
    let name = '', extent = 4096;
    const raw: Reader[] = [], keys: string[] = [], values: (string | undefined)[] = [];
    while (l.more) {
      const k = l.varint(), f = k >>> 3;
      if (f === 1) name = l.string();
      else if (f === 2) raw.push(l.sub());
      else if (f === 3) keys.push(l.string());
      else if (f === 4) values.push(readValue(l.sub()));
      else if (f === 5) extent = l.varint();
      else l.skip(k & 7);
    }
    if (!wanted.has(name)) continue;
    const classAt = keys.indexOf('class'), features: VectorFeature[] = [];
    for (const r of raw) {
      let type = 0, cls: string | undefined;
      const cmds: number[] = [];
      while (r.more) {
        const k = r.varint(), f = k >>> 3;
        if (f === 3) type = r.varint();
        else if (f === 2) { const t = r.sub(); while (t.more) { const a = t.varint(), b = t.varint(); if (a === classAt) cls = values[b]; } }
        else if (f === 4) { const g = r.sub(); while (g.more) cmds.push(g.varint()); }
        else r.skip(k & 7);
      }
      features.push({ type, ...(cls ? { class: cls } : {}), parts: geometry(cmds) });
    }
    layers.push({ name, extent, features });
  }
  return layers;
}

/** Bytes as they came over the wire: a tile may or may not be gzipped inside. */
export async function gunzipped(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const s = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
