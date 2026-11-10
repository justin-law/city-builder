import * as THREE from 'three';
import { climateOf, grassColour } from '../world/climate';
import { addSnow, blurShares, sharesAtPlane, SMOOTH_PASSES, SMOOTH_RADIUS, CLIMATE_PX, composeClimate, composeShares, decodeRgbaPng, LOCAL_PX, monthFor, type CellGround, type GroundMessage, type SeasonMode } from '../world/groundMap';
import { EARTH_RADIUS } from '../world/geo';
import { cellAt, cellId, cellsOver, ROUND, sameWindow, type PlaneWindow } from '../world/plane';
import { loadGroundWorld, setWorldSeason, whenSeasons } from './groundWorld';
import { GRASS_UNIFORMS } from './toon';

/** Rows of the window's picture put together a frame. */
const SLICE = 64;

/**
 * The ground's colour from where it is on Earth (docs/LAND_COLOUR.md). Each cell the window overlaps has its ground fetched once (GET
 * /api/ground/<cell>): what it is made of, about 100 m a square, and its climate. They are put together into two textures over the window that the
 * grass shader reads (render/toon.ts GRASS_GLSL), again when the window moves on or a cell's ground comes in. Until then, and past the window,
 * the cell under the window's middle tints the grass. A map with no place on Earth keeps today's green.
 */
export class Ground {
  private cells = new Map<string, CellGround | 'asking' | 'none'>();
  private window: PlaneWindow | null = null;
  private due = false;
  private tinted = '';
  private shares = new THREE.DataTexture(new Uint8Array(LOCAL_PX * LOCAL_PX * 4), LOCAL_PX, LOCAL_PX, THREE.RGBAFormat);
  private climate = new THREE.DataTexture(new Uint8Array(CLIMATE_PX * CLIMATE_PX * 4), CLIMATE_PX, CLIMATE_PX, THREE.RGBAFormat);
  /** How long the last putting together took (ms), for the report. */
  lastComposeMs = 0;

  constructor(private readonly api: string, private readonly changed: () => void) {
    for (const t of [this.shares, this.climate]) { t.colorSpace = THREE.NoColorSpace; t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; }
    this.shares.minFilter = THREE.LinearMipmapLinearFilter;
    this.shares.generateMipmaps = true;
    this.climate.minFilter = THREE.LinearFilter;
    GRASS_UNIFORMS.tGround.value = this.shares;
    GRASS_UNIFORMS.tGroundClimate.value = this.climate;
    void loadGroundWorld().then((ok) => { if (ok) this.changed(); });
    whenSeasons(() => this.changed());
    // The month the ground shows: the server's setting (SEASON), or ?season=summer|winter|1..12 on the address, for a look.
    const asked = new URLSearchParams(location.search).get('season');
    if (asked) this.setSeason(Number.isInteger(Number(asked)) ? { mode: 'auto', month: Number(asked) - 1 } : { mode: asked === 'winter' ? 'winter' : 'summer', month: 0 });
    else void fetch(`${api}/api/world`).then((r) => r.json() as Promise<{ season?: SeasonMode; month?: number }>).then((s) => { if (s.season) this.setSeason({ mode: s.season, month: s.month ?? new Date().getUTCMonth() }); }).catch(() => {});
  }

  /** The month the ground shows (the server's SEASON setting): the real one ('auto'), or midsummer or midwinter wherever it is. */
  season: { mode: SeasonMode; month: number } = { mode: 'auto', month: new Date().getUTCMonth() };
  setSeason(s: { mode: SeasonMode; month: number }): void { this.season = s; setWorldSeason(s.mode, s.month); this.due = true; this.changed(); }
  private snow = new Float32Array(CLIMATE_PX * CLIMATE_PX);

  /** The wild trees as they were, not standing in the land's woods (for measuring what the woods cost). */
  woodsOff = false;
  /** Told when a cell's ground comes in (the wild trees are planted again to stand in its woods: render/trees.ts setWoodsAt). */
  landCame?: () => void;
  /** What the ground is made of at a point of the window (y north): shares of bare ground, grass, trees and ice and the dryness, or null if not known yet. */
  woodsAt(x: number, y: number): [number, number, number, number, number] | null {
    const w = this.window;
    return w && !this.woodsOff ? sharesAtPlane((id) => { const g = this.cells.get(id); return typeof g === 'object' ? g : undefined; }, w.x + x / w.k, w.y + y / w.k) : null;
  }

  /**
   * The share of the ground under snow at a point of the window (y north), 0 to 1, this month: for roofs and trees to whiten with later. 0 where
   * nothing is known.
   */
  snowAt(p: { x: number; y: number }): number {
    const w = this.shown;
    if (!w) return 0;
    const i = Math.floor(((p.x + w.half) / (2 * w.half)) * CLIMATE_PX), j = Math.floor(((p.y + w.half) / (2 * w.half)) * CLIMATE_PX);
    return i >= 0 && j >= 0 && i < CLIMATE_PX && j < CLIMATE_PX ? this.snow[j * CLIMATE_PX + i] : 0;
  }

  /** Each frame, on the plane: the window. */
  frame(w: PlaneWindow): void {
    if (!this.window || !sameWindow(this.window, w) || this.window.k !== w.k) {
      this.window = w;
      this.due = true;
      // (where the whole Earth's ground is: the window's middle on the plane, as a share of the way round and in Earth radii)
      GRASS_UNIFORMS.uGroundWorld.value.set(w.x / ROUND, w.y / EARTH_RADIUS, 1 / (w.k * ROUND), 1 / (w.k * EARTH_RADIUS));
    }
    for (const c of cellsOver(w)) this.ask(cellId(c));
    const mid = cellId(cellAt({ x: w.x, y: w.y }));
    if (mid !== this.tinted) {
      const g = this.cells.get(mid);
      if (typeof g === 'object' || g === 'none') { this.tinted = mid; this.tint(typeof g === 'object' ? g.climate.koppen : []); }
    }
    if (this.due || this.making) this.compose();
  }

  private ask(id: string): void {
    if (this.cells.has(id)) return;
    this.cells.set(id, 'asking');
    void fetch(`${this.api}/api/ground/${id}`)
      .then((r) => (r.ok ? r.json() as Promise<GroundMessage> : null))
      .then(async (m) => {
        if (!m?.png) { this.cells.set(id, 'none'); setTimeout(() => this.cells.delete(id), 60_000); return; }
        const px = await decodeRgbaPng(Uint8Array.from(atob(m.png), (ch) => ch.charCodeAt(0)), inflate);
        this.cells.set(id, { size: m.size, apron: m.apron, rgba: px.rgba, climate: m.climate, season: m.season });
        this.due = true;
        this.landCame?.();
        this.changed();
      })
      .catch(() => { this.cells.set(id, 'none'); setTimeout(() => this.cells.delete(id), 30_000); }); // (asked again later)
  }

  /**
   * Putting the window's pictures together, a slice of rows a frame (all of it is about 30 ms on a desktop, several times that on a phone), into
   * buffers of its own: the textures keep what they had, moved to stay where it was on the ground, until the new ones are whole.
   */
  private compose(): void {
    const w = this.window;
    if (!w) return;
    const t0 = performance.now(), get = (id: string) => { const g = this.cells.get(id); return typeof g === 'object' ? g : undefined; };
    if (!this.making || this.making.w !== w || this.due) {
      this.due = false;
      this.making = { w, row: -1, ms: 0 };
      // (what is shown was put together for another window: keep it where it was on the ground)
      const was = this.shown;
      if (was && was !== w) {
        const dx = (was.x - w.x) * w.k, dy = (was.y - w.y) * w.k, h = was.half * (w.k / was.k);
        GRASS_UNIFORMS.uGroundBox.value.set(dx - h, dy - h, 1 / (2 * h), 1 / (2 * h));
      }
    }
    const m = this.making;
    // (first the climate and its snow, into buffers of their own; then the shares a slice of rows a frame, with the snow over them)
    if (m.row < 0) {
      composeClimate(w, get, CLIMATE_PX, (lat) => monthFor(this.season.mode, this.season.month, lat), this.nextClimate, this.nextSnow);
      m.row = 0;
    } else {
      const rows1 = Math.min(LOCAL_PX, m.row + SLICE);
      composeShares(w, get, LOCAL_PX, this.next, m.row, rows1);
      addSnow(this.next, LOCAL_PX, this.nextSnow, CLIMATE_PX, m.row, rows1);
      m.row = rows1;
    }
    if (m.row >= LOCAL_PX) {
      blurShares(this.next, LOCAL_PX, SMOOTH_RADIUS, SMOOTH_PASSES);
      (this.shares.image.data as Uint8Array).set(this.next);
      (this.climate.image.data as Uint8Array).set(this.nextClimate);
      this.snow.set(this.nextSnow);
      this.shares.needsUpdate = this.climate.needsUpdate = true;
      // (the window's metres, y north: it is centred on its own middle)
      GRASS_UNIFORMS.uGroundBox.value.set(-w.half, -w.half, 1 / (2 * w.half), 1 / (2 * w.half));
      GRASS_UNIFORMS.uGroundOn.value = 1;
      this.shown = w;
      this.making = null;
      this.changed();
    }
    m.ms += performance.now() - t0;
    if (!this.making) this.lastComposeMs = m.ms;
  }
  private making: { w: PlaneWindow; row: number; ms: number } | null = null;
  private shown: PlaneWindow | null = null;
  private next = new Uint8Array(LOCAL_PX * LOCAL_PX * 4);
  private nextClimate = new Uint8Array(CLIMATE_PX * CLIMATE_PX * 4);
  private nextSnow = new Float32Array(CLIMATE_PX * CLIMATE_PX);

  /** Past what is known, and before it comes: the commonest climate of the cell under the window's middle tints the grass. */
  private tint(koppen: number[]): void {
    const count = new Map<number, number>();
    for (const k of koppen) if (k) count.set(k, (count.get(k) ?? 0) + 1);
    const top = [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
    const to = top ? grassColour(climateOf(top)) : DEFAULT_TINT;
    GRASS_UNIFORMS.uBase.value.set(to[0], to[1], to[2]);
    this.changed();
  }
}

/** zlib's inflate, by the browser's own decompression. */
async function inflate(z: Uint8Array): Promise<Uint8Array> {
  const s = new Blob([z as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

/** Today's green: the grass as it was before it had a place on Earth (a temperate wet place, Cfb). */
export const DEFAULT_TINT = [0.47, 0.67, 0.34];
