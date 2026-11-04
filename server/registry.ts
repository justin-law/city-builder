/**
 * The cities this server runs: DATA_DIR/shards.json. Each is a shard: one world on one map, simulated in its own
 * thread (shardPool.ts), with its files in DATA_DIR/shards/<id>.
 *
 * A city on the globe fills one cell of a fixed grid (world/grid.ts), so neighbours sit edge to edge. Each map is a square
 * in its own flat frame round its own origin (world/geo.ts), and those frames are turned against each other by the
 * convergence of the meridians, so two squares side by side do not tile: along a seam they overlap a little at one end and
 * leave a wedge at the other. That much overlap is allowed (seamTolerance); any more is refused. Only borders in latitude
 * and longitude would close the seam. Each city stays a world of its own: nothing crosses from one to the next.
 * Maps not on the globe have no place to clash in.
 */
import fs from 'node:fs';
import path from 'node:path';
import { EARTH_RADIUS, fromLocal, greatCircle, toLocal } from '../src/world/geo';
import { CELL, nearestCell } from '../src/world/grid';
import { isMapId, isMapRecord, MAPS, setMap, type MapRecord } from '../src/world/maps';
import { moveToTrueScale } from '../src/world/nycScale';
import { migrate, type SaveData } from '../src/world/save';
import { Backups, compressBackups } from './backups';
import { diskLimit, freeBytes, makeRoom } from './diskBudget';
import { moveRecordsTo } from './moveRecords';
import { planeRecord } from '../src/world/nycPlane';
import { cell as planeCell, cellNamed, fromCell } from '../src/world/plane';
import type { V2 } from '../src/net/geometry';

export interface ShardEntry {
  id: string;
  name: string;
  map: MapRecord;
  /** The world's save file, relative to DATA_DIR. */
  save: string;
  /** Its water, if generated: a JSON file holding its outlines and whether any of it is sea (see foundCity.ts), relative to DATA_DIR. */
  terrain?: string;
  /** Built on before its survey came in (cells.ts): its water is only coarse for now, and what is built has yet to be fitted to the real one. */
  pending?: boolean;
}

export const REGISTRY_FILE = 'shards.json';
/** Every city is at the Earth's own scale: land at two scales could never be joined up, as one road would be two lengths. */
export const CELL_SCALE = 1;
/** And so every city's half width, in the map's metres. */
export const CELL_HALF = (CELL / 2) * CELL_SCALE;
/** (Ids become folder names and URL parameters. A generated city's is like earth_r-3_c120.) */
const ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;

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

/** How far one square reaches into the other, in metres: 0 if they are apart. */
export function squareOverlap(a: MapRecord, b: MapRecord): number {
  if (squareGap(a, b) > 0) return 0;
  const A = square(a, a), B = square(b, a);
  let depth = Infinity;
  // (two convex outlines: the least overlap along any side's normal is how far one must move to clear the other)
  for (const q of [A, B]) for (let i = 0; i < 4; i++) {
    const p0 = q[i], p1 = q[(i + 1) % 4], nx = p1.y - p0.y, ny = p0.x - p1.x, L = Math.hypot(nx, ny);
    const along = (s: V2[]) => s.map((p) => (p.x * nx + p.y * ny) / L);
    depth = Math.min(depth, Math.min(Math.max(...along(A)), Math.max(...along(B))) - Math.max(Math.min(...along(A)), Math.min(...along(B))));
  }
  return Math.max(0, depth);
}

/**
 * The overlap that neighbours on the grid can't avoid, in metres: how far their frames are turned, over the larger half
 * width; how far a row of latitude curves away from a straight line across a cell; how far a row's columns are from exactly
 * a cell wide (a whole number of them must go round the Earth); and a metre for what the flat frames are out by.
 */
export function seamTolerance(a: MapRecord, b: MapRecord): number {
  const B = square(b, a), turn = Math.atan2(B[2].x - B[1].x, B[2].y - B[1].y), lat = (Math.max(Math.abs(a.origin.lat), Math.abs(b.origin.lat)) * Math.PI) / 180;
  const curve = (CELL * CELL * Math.tan(lat)) / (2 * EARTH_RADIUS), column = (CELL * CELL) / (4 * Math.PI * EARTH_RADIUS * Math.cos(lat));
  return (Math.max(a.half / a.scale, b.half / b.scale) * Math.abs(Math.sin(turn))) + curve + column + 1;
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
    if (!ID.test(e.id)) return `A city's id is lower-case letters, digits, hyphens and underscores (not "${e.id}").`;
    if (this.get(e.id)) return `There is a city called ${e.id} already.`;
    // (Generated water is registered only in the shard's own thread: here there is only the rest to check.)
    if (!isMapRecord(e.terrain ? { ...e.map, water: 'region' } : e.map)) return `The map of ${e.id} is not one this build can play.`;
    if (!e.map.onGlobe) return null;
    // A cell of the plane fits its neighbours by construction: there is only one of each.
    if (e.map.cell) {
      const c = planeCell(e.map.cell.row, e.map.cell.col);
      if (Math.abs(e.map.half - c.half) > 1e-6 || e.map.scale !== 1) return `${e.name} must fill its cell of the plane: half width ${c.half}, scale 1.`;
      const other = this.entries.find((o) => o.map.cell?.row === c.row && o.map.cell?.col === c.col);
      return other ? `${other.name} is in that cell already.` : null;
    }
    // (A New York saved at 40 km of map and 0.8 stays that way until it is moved: see docs/NYC_SCALE_MIGRATION.md)
    const sized = (e.map.scale === CELL_SCALE && e.map.half === CELL_HALF) || (e.map.id === 'nyc' && e.map.scale === MAPS.nyc.scale && e.map.half === MAPS.nyc.half);
    if (!sized) return `${e.name} must fill a cell of the grid, ${CELL / 1000} km across on the ground, as every city does: half width ${CELL_HALF}, scale ${CELL_SCALE}.`;
    const c = nearestCell(e.map.origin);
    if (greatCircle(e.map.origin, c) > 1) return `${e.name} is not on the grid: the nearest cell's middle is lat ${c.lat}, lon ${c.lon} (row ${c.row}, column ${c.col}).`;
    for (const o of this.entries) {
      if (!o.map.onGlobe) continue;
      const over = squareOverlap(e.map, o.map);
      if (over > seamTolerance(e.map, o.map)) return `${e.name} is too close to ${o.name}: their squares overlap by ${Math.round(over)} m.`;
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

  /** The survey of a cell built on before it has come in, and what stands there has been fitted to it. */
  settled(id: string): void {
    const e = this.get(id);
    if (!e?.pending) return;
    delete e.pending;
    this.write();
  }

  /** The cities on the globe, for the globe view. */
  cities(): { id: string; name: string; lon: number; lat: number }[] {
    return this.entries.filter((e) => e.map.onGlobe).map((e) => {
      const c = e.map.cell && planeCell(e.map.cell.row, e.map.cell.col), at = c ? fromCell(c, e.map.downtown) : fromLocal(e.map.origin, e.map.downtown, e.map.scale);
      // (a cell someone built on has no name yet: a dot, with no label)
      return { id: e.id, name: cellNamed(e.name) ? '' : e.name, lon: at.lon, lat: at.lat };
    });
  }

  private write(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify({ shards: this.entries }, null, 1));
    fs.renameSync(this.file + '.tmp', this.file);
  }
}

/**
 * The first start with a registry: the first city. A world already in DATA_DIR/region.json (the one world from before there
 * were shards) carries on, on its own map, from a copy in its shard's folder. A New York still at 0.8 is moved to the Earth's
 * scale on the way, with its action log, reports and photos (world/nycScale.ts).
 *
 * The disk is small. The old backups are compressed and thinned first; it checks there is room, and stops with the old files as
 * they were if not. region.json stays as the one rollback copy; pictures are linked, not copied; the registry is written last, so
 * stopped half way, the next start does it all again; and only then does the old action log go, as the new one has it all.
 * With no world, it is a new New York (WORLD_MAP can name another listed map).
 */
export function seedRegistry(reg: Registry, dataDir: string, wanted = process.env.WORLD_MAP ?? 'nyc'): void {
  if (reg.first) return;
  const old = path.join(dataDir, 'region.json');
  if (!fs.existsSync(old)) {
    if (!isMapId(wanted)) throw new Error(`WORLD_MAP=${wanted}: there is no such map (${Object.keys(MAPS).join(', ')}).`);
    const map = wanted === 'nyc' ? planeRecord() : MAPS[wanted]; // (a new New York is on the plane, as every new cell is)
    reg.add({ id: map.id, name: map.name, map, save: savePath(map.id) });
    return;
  }
  // Room first, by the size of what is written: a world, a little over its size once moved, and the log.
  const oldBackups = new Backups(dataDir);
  compressBackups(path.join(dataDir, 'backups'));
  oldBackups.prune();
  const logFile = path.join(dataDir, 'actions.log'), logSize = fs.existsSync(logFile) ? fs.statSync(logFile).size : 0;
  const need = fs.statSync(old).size * 1.1 + logSize * 1.1;
  const room = makeRoom(dataDir, need, diskLimit()), free = freeBytes(dataDir);
  console.log(`Disk before moving: ${Math.round(room.used / 1e6)} MB in ${dataDir} (limit ${Math.round(room.limit / 1e6)} MB), ${Math.round(free / 1e6)} MB free on the disk; ${Math.round(need / 1e6)} MB needed, ${Math.round(logSize / 1e6)} MB of it the action log. ${Math.round(room.freed / 1e6)} MB freed from old backups and downloads.`);
  if (!room.fits || free < need) throw new Error(`Not enough disk to move the world: ${Math.round(need / 1e6)} MB needed, ${Math.round(room.used / 1e6)} MB used of a ${Math.round(room.limit / 1e6)} MB limit, ${Math.round(free / 1e6)} MB free. Nothing has been changed: the old files are as they were.`);
  const file = JSON.parse(fs.readFileSync(old, 'utf8')) as { save: SaveData };
  migrate(file.save);
  let map = file.save.mapRecord ?? MAPS[file.save.map ?? 'region'];
  if (!map) throw new Error(`${old} is on a map this build does not know (${file.save.map}).`);
  const e: ShardEntry = { id: map.id, name: map.name, map, save: savePath(map.id) }, dir = path.dirname(path.join(dataDir, e.save));
  fs.mkdirSync(dir, { recursive: true });
  const save = path.join(dataDir, e.save);
  if (map.id === 'nyc' && map.scale !== 1) {
    console.log(`Moving New York to the Earth's scale, from ${old}...`);
    const t0 = Date.now();
    setMap(MAPS.nyc); // (the old map's water: lots across water from each other don't belong together)
    const report = moveToTrueScale(file.save);
    for (const w of report.warnings) console.warn(w);
    e.map = map = file.save.mapRecord;
    const r = moveRecordsTo(dataDir, dir, report.place);
    fs.writeFileSync(save + '.tmp', JSON.stringify(file));
    fs.renameSync(save + '.tmp', save);
    console.log(`Moved New York in ${Math.round((Date.now() - t0) / 1000)} s: ${file.save.buildings.length} buildings, ${file.save.net.segs.length} road pieces, ${report.pieces.length} neighbourhoods, and ${r.actions} logged edits, ${r.reports} reports and ${r.photos} photos. The old files are left in ${dataDir}.`);
  } else {
    fs.copyFileSync(old, save);
    moveRecordsTo(dataDir, dir, (p) => p);
    console.log(`Moved the world in ${old} to ${dir} (the old file is left in place, no longer used).`);
  }
  reg.add(e);
  // (only now: the shard's log has it all, and two full copies would be wasted on a small disk. A going back loses the log since.)
  if (e.id === 'nyc' && fs.existsSync(path.join(dir, 'actions.log'))) fs.rmSync(logFile, { force: true });
}
