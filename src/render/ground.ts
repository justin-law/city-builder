import { climateOf, flavourAt, grassColour } from '../world/climate';
import { CLIMATE_PX, composeClimate, decodeRgbaPng, monthFor, sharesAtPlane, type CellGround, type GroundMessage, type SeasonMode } from '../world/groundMap';
import { EARTH_RADIUS } from '../world/geo';
import { cellAt, cellId, cellsOver, ROUND, sameWindow, unmerc, type PlaneWindow } from '../world/plane';
import { worldRegion } from '../world/regions';
import { loadGroundWorld, setWorldSeason, whenSeasons } from './groundWorld';
import { GRASS_UNIFORMS, setSnow } from './toon';
import { setDryness } from './lotGround';

/**
 * The ground's colour from where it is on Earth (docs/LAND_COLOUR.md). The colour itself is the whole Earth's ground at every zoom, from the street to the
 * globe (render/groundWorld.ts, the GLSL in render/toon.ts), so a place is the same colour however far out it is seen. Until that has loaded, the
 * climate of the cell under the window's middle tints the grass; a map with no place on Earth keeps today's green.
 *
 * Each cell the window overlaps also has its own ground fetched once (GET /api/ground/<cell>): what it is made of, about 100 m a square, for the
 * wild trees to stand in its real woods (render/trees.ts setWoodsAt), and its seasons, for the snow on the ground near by (snowAt).
 */
export class Ground {
  private cells = new Map<string, CellGround | 'asking' | 'none'>();
  private window: PlaneWindow | null = null;
  private due = false;
  private tinted = '';
  private worldIn = false;
  /** How long the last putting together of the window's snow took (ms), for the report. */
  lastComposeMs = 0;

  constructor(private readonly api: string, private readonly changed: () => void) {
    // (once the whole Earth's ground is in, the tint has done its job: the grass under it goes back to the one base the globe uses too)
    void loadGroundWorld().then((ok) => { if (ok) { this.worldIn = true; this.tint([]); } });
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
  private climate = new Uint8Array(CLIMATE_PX * CLIMATE_PX * 4);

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
    const w = this.window;
    if (!w) return 0;
    const i = Math.floor(((p.x + w.half) / (2 * w.half)) * CLIMATE_PX), j = Math.floor(((p.y + w.half) / (2 * w.half)) * CLIMATE_PX);
    return i >= 0 && j >= 0 && i < CLIMATE_PX && j < CLIMATE_PX ? this.snow[j * CLIMATE_PX + i] : 0;
  }

  /** The climate at a point of the window (y north), for the wild trees' crowns (render/trees.ts setClimateAt); null until a cell's is known. */
  climateAt(p: { x: number; y: number }): { dryness: number; warmth: number } | null {
    const w = this.window;
    if (!w || ![...this.cells.values()].some((g) => typeof g === 'object')) return null;
    const i = Math.floor(((p.x + w.half) / (2 * w.half)) * CLIMATE_PX), j = Math.floor(((p.y + w.half) / (2 * w.half)) * CLIMATE_PX);
    if (i < 0 || j < 0 || i >= CLIMATE_PX || j >= CLIMATE_PX) return null;
    const o = (j * CLIMATE_PX + i) * 4;
    return { dryness: this.climate[o] / 255, warmth: this.climate[o + 1] / 255 };
  }

  /** Each frame, on the plane: the window. */
  frame(w: PlaneWindow): void {
    if (!this.window || !sameWindow(this.window, w) || this.window.k !== w.k) {
      this.window = w;
      this.due = true;
      // (where the whole Earth's ground is: the window's middle on the plane, as a share of the way round and in Earth radii)
      GRASS_UNIFORMS.uGroundWorld.value.set(w.x / ROUND, w.y / EARTH_RADIUS, 1 / (w.k * ROUND), 1 / (w.k * EARTH_RADIUS));
      this.changed();
    }
    for (const c of cellsOver(w)) this.ask(cellId(c));
    const mid = cellId(cellAt({ x: w.x, y: w.y }));
    if (mid !== this.tinted) {
      const g = this.cells.get(mid);
      if (typeof g === 'object' || g === 'none') { this.tinted = mid; this.tint(typeof g === 'object' ? g.climate.koppen : []); }
    }
    if (this.due) {
      this.due = false;
      const t0 = performance.now(), get = (id: string) => { const g = this.cells.get(id); return typeof g === 'object' ? g : undefined; };
      composeClimate(w, get, CLIMATE_PX, (lat) => monthFor(this.season.mode, this.season.month, lat), this.climate, this.snow);
      setSnow(this.snow, CLIMATE_PX, w.half);
      this.lastComposeMs = performance.now() - t0;
    }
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
      })
      .catch(() => { this.cells.set(id, 'none'); setTimeout(() => this.cells.delete(id), 30_000); }); // (asked again later)
  }

  /** Before the whole Earth's ground has come: the commonest climate of the cell under the window's middle tints the grass. */
  private tint(koppen: number[]): void {
    const count = new Map<number, number>();
    for (const k of koppen) if (k) count.set(k, (count.get(k) ?? 0) + 1);
    const top = [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (koppen.length) {
      // (the lots' yards: gravel in a dry place, and bare earth the colour of the land's own: see lotGround.ts yardEarth)
      const c = climateOf(top ?? 0), w = this.window;
      setDryness(c.dryness, c.warmth, w ? flavourAt(unmerc({ x: w.x, y: w.y }), worldRegion().country) : 0);
    }
    const to = forcedTint ?? (top && !this.worldIn ? grassColour(climateOf(top)) : DEFAULT_TINT);
    GRASS_UNIFORMS.uBase.value.set(to[0], to[1], to[2]);
    this.changed();
  }
}

/** zlib's inflate, by the browser's own decompression. */
async function inflate(z: Uint8Array): Promise<Uint8Array> {
  const s = new Blob([z as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

let forcedTint: readonly number[] | null = null;
/** The grass's tint whatever the place (a region forced for a look: main.ts setRegion), or null to go by the place again. */
export function forceGroundTint(c: readonly number[] | null): void {
  forcedTint = c;
  const to = c ?? DEFAULT_TINT;
  GRASS_UNIFORMS.uBase.value.set(to[0], to[1], to[2]);
}

/** Today's green: the grass as it was before it had a place on Earth (a temperate wet place, Cfb), and its base under the Earth's ground. */
export const DEFAULT_TINT = [0.47, 0.67, 0.34];
