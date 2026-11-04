/// <reference lib="webworker" />
import { decodeTile, gunzipped, type VectorLayer } from './mvt';

/**
 * The low-resolution world, off the main thread: fetches vector tiles (OpenFreeMap, OpenMapTiles schema) and paints them as coded pictures,
 * red the water, green woods, blue ice and sand, with the colours left to whoever draws them (lowres/baseMap.ts, the globe), so
 * one picture is right on the map and the globe in any light. Or paints a cell's water alone, for its water field (lowres/lowWater.ts).
 * If the tiles can't be had, it falls back on Natural Earth from our own server.
 */
const WANTED = new Set(['water', 'waterway', 'landcover', 'park']);
const TILEJSON = 'https://tiles.openfreemap.org/planet';

export type LowResRequest =
  | { t: 'tile'; id: number; z: number; x: number; y: number; size: number }
  | { t: 'cell'; id: number; z: number; x0: number; y0: number; x1: number; y1: number; size: number }
  | { t: 'fallback'; url: string };
export type LowResReply =
  | { t: 'tile'; id: number; image: ImageBitmap | null; bytes: number }
  | { t: 'cell'; id: number; mask: Uint8Array | null; bytes: number };

let template: string | null = null, failures = 0, successes = 0, fallbackUrl = '';
const FAILS_BEFORE_FALLBACK = 4;

async function tileUrl(z: number, x: number, y: number): Promise<string> {
  if (!template) {
    const j = (await (await fetch(TILEJSON)).json()) as { tiles: string[] };
    template = j.tiles[0];
  }
  return template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
}

/** Tiles read, so that one asked for twice (the globe and the map, or two cells) comes over the wire once. */
const read = new Map<string, Promise<{ layers: VectorLayer[]; bytes: number } | null>>();
function getTile(z: number, x: number, y: number): Promise<{ layers: VectorLayer[]; bytes: number } | null> {
  const key = `${z}/${x}/${y}`;
  let p = read.get(key);
  if (p) { read.delete(key); read.set(key, p); return p; }
  p = (async () => {
    try {
      const r = await fetch(await tileUrl(z, x, y));
      if (!r.ok) throw new Error(`${r.status}`);
      const raw = new Uint8Array(await r.arrayBuffer());
      successes++;
      return { layers: decodeTile(await gunzipped(raw), WANTED), bytes: raw.length };
    } catch {
      failures++;
      read.delete(key);
      return null;
    }
  })();
  read.set(key, p);
  if (read.size > 96) read.delete(read.keys().next().value as string);
  return p;
}

const trace = (c: OffscreenCanvasRenderingContext2D, parts: [number, number][][], k: number, ox: number, oy: number) => {
  c.beginPath();
  for (const ring of parts) {
    c.moveTo(ring[0][0] * k + ox, ring[0][1] * k + oy);
    for (let i = 1; i < ring.length; i++) c.lineTo(ring[i][0] * k + ox, ring[i][1] * k + oy);
  }
};

const WOOD = 'rgb(0,140,0)', ICE = 'rgb(0,0,255)', SAND = 'rgb(0,0,120)';

/** One tile's layers, at this place and scale. `cover`: land's covers too, or water alone. */
function paintLayers(c: OffscreenCanvasRenderingContext2D, layers: VectorLayer[], size: number, ox: number, oy: number, cover: boolean, lineWidth: number): void {
  const of = (n: string) => layers.find((l) => l.name === n);
  if (cover) {
    for (const name of ['landcover', 'park']) {
      const l = of(name);
      if (!l) continue;
      const k = size / l.extent;
      for (const f of l.features) {
        if (f.type !== 3) continue;
        const style = name === 'park' || f.class === 'wood' || f.class === 'forest' ? WOOD : f.class === 'ice' || f.class === 'glacier' ? ICE : f.class === 'sand' ? SAND : null;
        if (!style) continue;
        c.fillStyle = style;
        trace(c, f.parts, k, ox, oy);
        c.fill();
      }
    }
  }
  const way = of('waterway');
  if (way) {
    const k = size / way.extent;
    c.strokeStyle = '#f00'; c.lineCap = 'round'; c.lineJoin = 'round';
    for (const f of way.features) {
      if (f.type !== 2 || f.class === 'stream' || f.class === 'ditch' || f.class === 'drain') continue;
      c.lineWidth = lineWidth;
      trace(c, f.parts, k, ox, oy);
      c.stroke();
    }
  }
  const water = of('water');
  if (water) {
    const k = size / water.extent;
    c.fillStyle = '#f00';
    for (const f of water.features) {
      if (f.type !== 3) continue;
      trace(c, f.parts, k, ox, oy);
      c.fill('evenodd');
    }
  }
}

// ---------------------------------------------------------------- Natural Earth, if the tiles can't be had
let earth: Promise<[number, number][][][] | null> | null = null;
const loadEarth = () => (earth ??= (async () => {
  if (!fallbackUrl) return null;
  try {
    const j = (await (await fetch(fallbackUrl)).json()) as { features: { geometry: { type: string; coordinates: number[][][] | number[][][][] } }[] };
    const polys: [number, number][][][] = [];
    for (const f of j.features) {
      const g = f.geometry;
      for (const p of (g.type === 'Polygon' ? [g.coordinates] : g.coordinates) as number[][][][]) polys.push(p as [number, number][][]);
    }
    return polys;
  } catch { earth = null; return null; }
})());
const mercX = (lon: number) => (lon + 180) / 360;
const mercY = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (Math.max(-85.06, Math.min(85.06, lat)) * Math.PI) / 360)) / Math.PI) / 2;
/** Land as Natural Earth has it, over water, in a tile: world fractions (u, v) to pixels by scale and offset. */
function paintEarth(c: OffscreenCanvasRenderingContext2D, polys: [number, number][][][], scale: number, ox: number, oy: number, w: number, h: number): void {
  c.fillStyle = '#f00';
  c.fillRect(0, 0, w, h);
  c.fillStyle = '#000';
  c.beginPath();
  for (const poly of polys) for (const ring of poly) {
    c.moveTo(mercX(ring[0][0]) * scale + ox, mercY(ring[0][1]) * scale + oy);
    for (let i = 1; i < ring.length; i++) c.lineTo(mercX(ring[i][0]) * scale + ox, mercY(ring[i][1]) * scale + oy);
  }
  c.fill('evenodd');
}
const useFallback = () => !!fallbackUrl && failures >= FAILS_BEFORE_FALLBACK && successes === 0;

// ---------------------------------------------------------------- the two jobs
async function paintTile(m: Extract<LowResRequest, { t: 'tile' }>): Promise<LowResReply> {
  const canvas = new OffscreenCanvas(m.size, m.size), c = canvas.getContext('2d', { alpha: false })!;
  c.fillStyle = '#000';
  c.fillRect(0, 0, m.size, m.size);
  const got = useFallback() ? null : await getTile(m.z, m.x, m.y);
  if (got) paintLayers(c, got.layers, m.size, 0, 0, true, m.z >= 10 ? 2 : 1);
  else {
    const polys = await (useFallback() ? loadEarth() : null);
    if (!polys) return { t: 'tile', id: m.id, image: null, bytes: 0 };
    const scale = m.size * 2 ** m.z;
    paintEarth(c, polys, scale, -m.x * m.size, -m.y * m.size, m.size, m.size);
  }
  return { t: 'tile', id: m.id, image: await createImageBitmap(canvas), bytes: got?.bytes ?? 0 };
}

/** A square of the world, x and y as fractions of it, as how much of each pixel is water. */
async function paintCell(m: Extract<LowResRequest, { t: 'cell' }>): Promise<LowResReply> {
  const canvas = new OffscreenCanvas(m.size, m.size), c = canvas.getContext('2d', { willReadFrequently: true, alpha: false })!;
  c.fillStyle = '#000';
  c.fillRect(0, 0, m.size, m.size);
  const n = 2 ** m.z, tile = (m.size / (m.x1 - m.x0)) / n; // (pixels a tile)
  const ox = -m.x0 * n * tile, oy = -m.y0 * n * tile;
  let bytes = 0, missing = 0;
  if (useFallback()) {
    const polys = await loadEarth();
    if (!polys) return { t: 'cell', id: m.id, mask: null, bytes: 0 };
    paintEarth(c, polys, n * tile, ox, oy, m.size, m.size);
  } else {
    const jobs: Promise<void>[] = [];
    for (let y = Math.floor(m.y0 * n); y <= Math.floor(m.y1 * n); y++) for (let x = Math.floor(m.x0 * n); x <= Math.floor(m.x1 * n); x++) {
      const w = ((x % n) + n) % n;
      jobs.push(getTile(m.z, w, y).then((got) => {
        if (!got) { missing++; return; }
        bytes += got.bytes;
        paintLayers(c, got.layers, tile, x * tile + ox, y * tile + oy, false, Math.max(2, 40 / ((m.x1 - m.x0) * 40075016 / m.size)));
      }));
    }
    await Promise.all(jobs);
    if (missing) return useFallback() ? paintCell(m) : { t: 'cell', id: m.id, mask: null, bytes };
  }
  const data = c.getImageData(0, 0, m.size, m.size).data, mask = new Uint8Array(m.size * m.size);
  for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4];
  blur(mask, m.size);
  return { t: 'cell', id: m.id, mask, bytes };
}

/** Soften the edge over a few pixels: that is the bands of a shore (lowres/lowWater.ts). */
function blur(m: Uint8Array, n: number): void {
  const r = 2, was = new Uint16Array(n + 1);
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < n; j++) {
      was[0] = 0;
      for (let i = 0; i < n; i++) was[i + 1] = was[i] + m[j * n + i];
      for (let i = 0; i < n; i++) { const a = Math.max(0, i - r), b = Math.min(n, i + r + 1); m[j * n + i] = (was[b] - was[a]) / (b - a); }
    }
    for (let i = 0; i < n; i++) {
      was[0] = 0;
      for (let j = 0; j < n; j++) was[j + 1] = was[j] + m[j * n + i];
      for (let j = 0; j < n; j++) { const a = Math.max(0, j - r), b = Math.min(n, j + r + 1); m[j * n + i] = (was[b] - was[a]) / (b - a); }
    }
  }
}

self.onmessage = (e: MessageEvent<LowResRequest>) => {
  const m = e.data;
  if (m.t === 'fallback') { fallbackUrl = m.url; return; }
  void (m.t === 'tile' ? paintTile(m) : paintCell(m)).then((r) => {
    const moved: Transferable[] = r.t === 'tile' ? (r.image ? [r.image] : []) : r.mask ? [r.mask.buffer] : [];
    (self as unknown as DedicatedWorkerGlobalScope).postMessage(r, moved);
  }, () => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m.t === 'tile' ? { t: 'tile', id: m.id, image: null, bytes: 0 } : { t: 'cell', id: m.id, mask: null, bytes: 0 }));
};
