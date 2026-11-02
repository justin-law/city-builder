/**
 * The cities this server runs: DATA_DIR/shards.json. Each is a shard: one world on one map, simulated in its own
 * thread (shardPool.ts), with its files in DATA_DIR/shards/<id>.
 *
 * Cities must stand apart. Each map is a square in its own flat frame round its own origin (world/geo.ts), and those
 * frames are turned against each other by the convergence of the meridians, so two squares side by side do not tile:
 * corners miss by 65 m at 20 N, 153 m at 40.7 N, 308 m at 60 N and 663 m at 75 N for 40 km squares. A city whose square
 * would overlap another's, or come within MIN_GAP of it, is refused. Maps not on the globe have no place to clash in.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fromLocal, greatCircle, toLocal } from '../src/world/geo';
import { isMapId, isMapRecord, MAPS, type MapRecord } from '../src/world/maps';
import type { V2 } from '../src/net/geometry';

export interface ShardEntry {
  id: string;
  name: string;
  map: MapRecord;
  /** The world's save file, relative to DATA_DIR. */
  save: string;
  /** Its water, if generated (world/outlines.ts): a JSON file of outlines, relative to DATA_DIR. */
  outlines?: string;
}

export const REGISTRY_FILE = 'shards.json';
/** The closest two cities' squares may come, on the ground, in metres: well over the worst corner mismatch above. */
export const MIN_GAP = 2000;
/** (Ids become folder names and URL parameters.) */
const ID = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** Where a new shard's save file goes. */
export const savePath = (id: string): string => `shards/${id}/region.json`;

/** A map's square on the ground: its corners in true metres, in the frame round `to`. */
function square(m: MapRecord, to: MapRecord): V2[] {
  const h = m.half;
  return [{ x: -h, y: -h }, { x: h, y: -h }, { x: h, y: h }, { x: -h, y: h }].map((c) => toLocal(to.origin, fromLocal(m.origin, c, m.scale)));
}

const segDist = (p: V2, a: V2, b: V2): number => {
  const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy, t = L > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};

/** Is p inside this convex outline? */
const inside = (p: V2, q: V2[]): boolean => {
  let sign = 0;
  for (let i = 0; i < q.length; i++) {
    const a = q[i], b = q[(i + 1) % q.length], s = Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
    if (s && sign && s !== sign) return false;
    sign ||= s;
  }
  return true;
};

const crosses = (a: V2, b: V2, c: V2, d: V2): boolean => {
  const side = (p: V2, q: V2, r: V2) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
};

/** How far apart two maps' squares are on the ground, in metres (0 if they overlap). */
export function squareGap(a: MapRecord, b: MapRecord): number {
  // (a long way off, the middles are enough; and the flat frame round one map means nothing near the far side of the Earth)
  const far = greatCircle(a.origin, b.origin) - (Math.SQRT2 * a.half) / a.scale - (Math.SQRT2 * b.half) / b.scale;
  if (far > 100_000) return far;
  const A = square(a, a), B = square(b, a); // (both in a's frame, where a is a true square and b is turned a little)
  if (A.some((p) => inside(p, B)) || B.some((p) => inside(p, A))) return 0;
  let gap = Infinity;
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    const a0 = A[i], a1 = A[(i + 1) % 4], b0 = B[j], b1 = B[(j + 1) % 4];
    if (crosses(a0, a1, b0, b1)) return 0;
    gap = Math.min(gap, segDist(a0, b0, b1), segDist(b0, a0, a1));
  }
  return gap;
}

export class Registry {
  private entries: ShardEntry[] = [];
  private readonly file: string;

  constructor(readonly dataDir: string) {
    this.file = path.join(dataDir, REGISTRY_FILE);
    if (fs.existsSync(this.file)) this.entries = (JSON.parse(fs.readFileSync(this.file, 'utf8')) as { shards: ShardEntry[] }).shards;
  }

  list(): readonly ShardEntry[] {
    return this.entries;
  }

  get(id: string): ShardEntry | undefined {
    return this.entries.find((e) => e.id === id);
  }

  /** The city a browser that names none is sent to: the first. */
  get first(): ShardEntry | undefined {
    return this.entries[0];
  }

  /** Why this city can't join the registry, or null. */
  problem(e: ShardEntry): string | null {
    if (!ID.test(e.id)) return `A city's id is lower-case letters, digits and hyphens (not "${e.id}").`;
    if (this.get(e.id)) return `There is a city called ${e.id} already.`;
    // (Water from an outlines file is registered only in the shard's own thread: here there is only the rest to check.)
    if (!isMapRecord(e.outlines ? { ...e.map, water: 'region' } : e.map)) return `The map of ${e.id} is not one this build can play.`;
    if (!e.map.onGlobe) return null;
    for (const o of this.entries) {
      if (!o.map.onGlobe) continue;
      const gap = squareGap(e.map, o.map);
      if (gap < MIN_GAP) return `${e.name} is too close to ${o.name}: their squares ${gap === 0 ? 'overlap' : `are only ${Math.round(gap)} m apart`} (they must be at least ${MIN_GAP} m apart).`;
    }
    return null;
  }

  /** Add a city, or throw with the reason it can't be. */
  add(e: ShardEntry): void {
    const why = this.problem(e);
    if (why) throw new Error(why);
    this.entries.push(e);
    this.write();
  }

  /** A shard's world turned out to be on another map than was written down (a save always wins): write that down. */
  setMap(id: string, map: MapRecord): void {
    const e = this.get(id);
    if (!e || JSON.stringify(e.map) === JSON.stringify(map)) return;
    e.map = map;
    this.write();
  }

  /** The cities on the globe, for the globe view. */
  cities(): { id: string; name: string; lon: number; lat: number }[] {
    return this.entries.filter((e) => e.map.onGlobe).map((e) => ({ id: e.id, name: e.name, lon: e.map.origin.lon, lat: e.map.origin.lat }));
  }

  private write(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify({ shards: this.entries }, null, 1));
    fs.renameSync(this.file + '.tmp', this.file);
  }
}

/**
 * The first start with a registry: the first city. A world already in DATA_DIR/region.json (the one world from before
 * there were shards) carries on, on its own map, from a copy in its shard's folder; the old file stays where it was, so
 * that going back to an older build finds it. Otherwise it is a new New York (WORLD_MAP can name another listed map).
 */
export function seedRegistry(reg: Registry, dataDir: string, wanted = process.env.WORLD_MAP ?? 'nyc'): void {
  if (reg.first) return;
  const old = path.join(dataDir, 'region.json');
  let map: MapRecord;
  if (fs.existsSync(old)) {
    const { save } = JSON.parse(fs.readFileSync(old, 'utf8')) as { save: { map?: string; mapRecord?: MapRecord } };
    map = save.mapRecord ?? MAPS[save.map ?? 'region'];
    if (!map) throw new Error(`${old} is on a map this build does not know (${save.map}).`);
  } else {
    if (!isMapId(wanted)) throw new Error(`WORLD_MAP=${wanted}: there is no such map (${Object.keys(MAPS).join(', ')}).`);
    map = MAPS[wanted];
  }
  const e: ShardEntry = { id: map.id, name: map.name, map, save: savePath(map.id) };
  if (fs.existsSync(old)) {
    const dir = path.dirname(path.join(dataDir, e.save));
    fs.mkdirSync(dir, { recursive: true });
    for (const f of ['region.json', 'moderation.json', 'actions.log']) if (fs.existsSync(path.join(dataDir, f))) fs.copyFileSync(path.join(dataDir, f), path.join(dir, f));
    console.log(`Moved the world in ${old} to ${dir} (the old file is left in place, no longer used).`);
  }
  reg.add(e);
}
