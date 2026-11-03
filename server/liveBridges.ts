/**
 * Once only: the strips of land that New York's move left under roads the water reached become bridges, as a new New York has
 * (see World.bridgeCrossings), and the water opens again. The move's patches are known by where they are: each stands exactly on
 * a road's curve (nycScale.ts), which nothing a player fills in does. A run of them is left as it is if anything else needs the
 * land, and the log says why. The world file is only replaced at the end, with a backup kept beside it; whatever happens, the
 * marker says it has been tried and the server starts.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { cubicLength, type V2 } from '../src/net/geometry';
import { currentMap, setMap } from '../src/world/maps';
import { BRIDGE_CLEAR, BRIDGE_DEPTH, bezier, corners, isRigid, lotMiddle } from '../src/world/nycScale';
import { fromSave, migrate, type SaveData } from '../src/world/save';
import { setTerrain, waterDepth, waterSpans, type Stamp } from '../src/world/water';
import { World } from '../src/world/world';
import { diskLimit, freeBytes, makeRoom } from './diskBudget';

/** The radius of the patches the move put under roads. */
const ROAD_PATCH = 30;
/** Patches this close are one run. */
const RUN_GAP = 150;
/** How far round a run its neighbours are looked at, in metres. */
const NEAR = 400;
/** A stop this close to a road's patch would end up on the bridge. */
const STOP_CLEAR = 60;

export interface StripRun { x: number; y: number; patches: number; why?: string }
export interface StripReport {
  runs: StripRun[];
  converted: number; skipped: number;
  /** Bridge pieces before and after, older bridges given their crossing's style, and patches taken away and left. */
  bridgesBefore: number; bridgesAfter: number; restyled: number; removed: number; patchesLeft: number;
  buildings: number;
  /** Roads on the water already: the move's patches can miss a few metres between them. */
  alreadyWet: number;
}

type Seg = SaveData['net']['segs'][number];

/** How many separate networks of road there are. */
function networks(w: World): number {
  const seen = new Set<number>();
  let n = 0;
  for (const start of w.net.nodes.keys()) {
    if (seen.has(start)) continue;
    n++; seen.add(start);
    for (const q = [start]; q.length;) for (const o of w.net.segsAt(q.pop()!)) for (const m of [o.a, o.b]) if (!seen.has(m)) { seen.add(m); q.push(m); }
  }
  return n;
}

/** Turn the strips in a save into bridges, in place; the save is left as it was if a check fails (it throws). */
export function stripsToBridges(d: SaveData): StripReport {
  const was = currentMap();
  try {
    return convert(d);
  } finally {
    setTerrain([]);
    setMap(was);
  }
}

function convert(d: SaveData): StripReport {
  setMap(d.mapRecord);
  const stamps = (d.world.terrain ?? []) as Stamp[], nodes = new Map(d.net.nodes.map((n) => [n.id, n]));
  const curve = (s: Seg) => { const a = nodes.get(s.a)!, b = nodes.get(s.b)!; return { p0: { x: a.x, y: a.y }, p1: s.c1, p2: s.c2, p3: { x: b.x, y: b.y } }; };
  const along = (s: Seg): V2[] => { const c = curve(s), out: V2[] = []; for (let k = 0; k <= 24; k++) out.push(bezier(c.p0, c.p1, c.p2, c.p3, k / 24)); return out; };
  const onGround = d.net.segs.filter((s) => !s.bridge && !s.tunnel);
  setTerrain(stamps);
  const wetBefore = new Set(onGround.filter((s) => waterSpans(curve(s)).length).map((s) => s.id));
  const pointsOf = new Map(onGround.map((s) => [s.id, along(s)]));

  // The move's patches, and the roads they are under.
  const key = (p: V2) => `${p.x},${p.y}`, roadAt = new Map<string, Seg>();
  for (const s of onGround) for (const p of pointsOf.get(s.id)!) if (!roadAt.has(key(p))) roadAt.set(key(p), s);
  const patches = stamps.filter((p) => p.fill && p.r === ROAD_PATCH && roadAt.has(key(p)));
  const bridgesBefore = d.net.segs.filter((s) => s.bridge).length;
  const report: StripReport = { runs: [], converted: 0, skipped: 0, bridgesBefore, bridgesAfter: bridgesBefore, restyled: 0, removed: 0, patchesLeft: patches.length, buildings: d.buildings.length, alreadyWet: wetBefore.size };
  if (!patches.length) return report;

  const parent = patches.map((_, i) => i), find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < patches.length; i++) for (let j = 0; j < i; j++) if (Math.hypot(patches[i].x - patches[j].x, patches[i].y - patches[j].y) < RUN_GAP) parent[find(i)] = find(j);
  const runs = new Map<number, Stamp[]>();
  patches.forEach((p, i) => { const k = find(i); runs.has(k) ? runs.get(k)!.push(p) : runs.set(k, [p]); });

  const doors = new Map<number, number[]>();
  for (const b of d.buildings) if (b.access) doors.set(b.access.seg, [...(doors.get(b.access.seg) ?? []), b.access.t]);
  const stops = d.routes.filter((r) => !r.metro).flatMap((r) => r.stops);
  const go: number[] = [];
  let terrain = stamps;
  const removedAll = new Set<Stamp>();
  for (const run of runs.values()) {
    const x = run.reduce((m, p) => m + p.x, 0) / run.length, y = run.reduce((m, p) => m + p.y, 0) / run.length, reach = NEAR + Math.max(...run.map((p) => Math.hypot(p.x - x, p.y - y)));
    const near = (p: V2) => Math.hypot(p.x - x, p.y - y) < reach;
    const entry: StripRun = { x: Math.round(x), y: Math.round(y), patches: run.length };
    report.runs.push(entry);
    const skip = (why: string) => { entry.why = why; report.skipped++; };
    const segs = [...new Set(run.map((p) => roadAt.get(key(p))!))];
    // The water as it would be with this run's patches gone.
    const without = terrain.filter((p) => !run.includes(p));
    setTerrain(without);
    const deepSegs = segs.filter((s) => !isRigid(s) && s.type !== 'ring' && pointsOf.get(s.id)!.some((p) => waterDepth(p.x, p.y) >= BRIDGE_DEPTH));
    const why = (() => {
      if (!deepSegs.length) return 'shallow, or a ramp';
      if (segs.some((s) => isRigid(s) || s.type === 'ring')) return 'a ramp on it';
      if (segs.some((s) => s.zones?.l || s.zones?.r)) return 'zoning on it';
      for (const s of segs) {
        const spans = waterSpans(curve(s)), clear = BRIDGE_CLEAR / cubicLength(curve(s));
        if ((doors.get(s.id) ?? []).some((t) => spans.some((w) => t > w.ta - clear && t < w.tb + clear))) return 'a lot on it';
      }
      for (const b of d.buildings) if (near(lotMiddle(b)) && [lotMiddle(b), ...corners(b)].some((p) => waterDepth(p.x, p.y) > 0)) return 'a building on it';
      for (const s of onGround) if (!segs.includes(s) && pointsOf.get(s.id)!.some((p) => near(p) && waterDepth(p.x, p.y) > 0)) return 'another road on it';
      for (const p of stops) if (near(p) && run.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < STOP_CLEAR)) return 'a stop on it';
      return null;
    })();
    if (why) { setTerrain(terrain); skip(why); continue; }
    // A shallow road in the run keeps its ground, which is shore.
    const shallow = new Set(segs.filter((s) => !deepSegs.includes(s)).map((s) => s.id));
    const keep = run.filter((p) => shallow.has(roadAt.get(key(p))!.id));
    terrain = [...without, ...keep];
    setTerrain(terrain);
    for (const p of run) if (!keep.includes(p)) removedAll.add(p);
    go.push(...deepSegs.map((s) => s.id));
    report.converted++;
  }
  if (!go.length) return report;

  // On a copy of the world, by the game's own code.
  const copy = JSON.parse(JSON.stringify(d)) as SaveData;
  copy.world.terrain = terrain;
  const w = new World();
  fromSave(copy, w);
  const styles = new Map([...w.net.segs.values()].filter((s) => s.bridge).map((s) => [s.id, s.bridge]));
  const roadsBefore = networks(w), doorsBefore = [...w.buildings.values()].filter((b) => b.access).length, buildingsBefore = w.buildings.size;
  w.bridgeCrossings(go);
  w.commit();

  // Nothing cut or joined, no lot or building lost, and no road newly on the open water.
  if (networks(w) !== roadsBefore) throw new Error(`The road network went from ${roadsBefore} parts to ${networks(w)}.`);
  if (w.buildings.size !== buildingsBefore) throw new Error('Buildings were lost.');
  const doorsNow = [...w.buildings.values()].filter((b) => b.access).length;
  if (doorsNow !== doorsBefore) throw new Error(`${doorsBefore - doorsNow} lots lost their road.`);
  for (const s of w.net.segs.values()) if (!s.bridge && !s.tunnel && s.type !== 'ring' && !wetBefore.has(s.id) && waterSpans(w.net.cubic(s)).length) throw new Error(`A road at ${Math.round(w.net.pointAt(s, 0.5).x)}, ${Math.round(w.net.pointAt(s, 0.5).y)} is on the water with no bridge.`);

  // Only the road network, the lots' places on it and the ground change.
  const access = new Map([...w.buildings.values()].map((b) => [b.id, b.access]));
  d.net = JSON.parse(JSON.stringify(w.net.snapshot())) as SaveData['net'];
  for (const b of d.buildings) b.access = JSON.parse(JSON.stringify(access.get(b.id) ?? null)) as typeof b.access;
  d.world.terrain = terrain;
  report.removed = removedAll.size;
  report.patchesLeft = patches.length - removedAll.size;
  report.bridgesAfter = d.net.segs.filter((s) => s.bridge).length;
  report.restyled = [...styles].filter(([id, style]) => { const s = w.net.segs.get(id); return s?.bridge && s.bridge !== style; }).length;
  return report;
}

const say = (r: StripReport): string => `Live bridges: ${r.converted} runs of filled ground became bridges, ${r.skipped} left as they were; ${r.removed} patches taken away, ${r.patchesLeft} left; bridge pieces ${r.bridgesBefore} to ${r.bridgesAfter}, ${r.restyled} older pieces given their crossing's style; ${r.buildings} buildings; ${r.alreadyWet} roads were on a few metres of water already.`;

/** The step itself, for New York's folder: at most once, and never in the way of the server starting. */
export function bridgeLiveStrips(dataDir: string, savePath: string): void {
  const save = path.join(dataDir, savePath), dir = path.dirname(save), marker = path.join(dir, 'bridges-done.json');
  if (fs.existsSync(marker) || !fs.existsSync(save)) return;
  const mark = (o: object) => fs.writeFileSync(marker, JSON.stringify({ at: new Date().toISOString(), ...o }));
  try {
    // (first, so that even dying half way it is not tried again: the world is only replaced at the very end)
    mark({ state: 'started' });
    const text = fs.readFileSync(save, 'utf8'), file = JSON.parse(text) as { save: SaveData };
    migrate(file.save);
    if (file.save.mapRecord?.water !== 'nyc-true') { mark({ state: 'not at the Earth\'s scale' }); return; }
    const t0 = Date.now(), report = stripsToBridges(file.save);
    for (const r of report.runs) if (r.why) console.log(`Live bridges: left the ${r.patches} patches at ${r.x}, ${r.y}: ${r.why}.`);
    if (!report.converted) { console.log(say(report)); mark({ state: 'nothing to do', report }); return; }
    // Room for the backup and the new world, as the disk budget has it.
    const backup = zlib.gzipSync(text), need = backup.length + text.length * 0.1 + 1e6;
    const room = makeRoom(dataDir, need, diskLimit());
    if (!room.fits || freeBytes(dataDir) < need) throw new Error(`Not enough disk: ${Math.round(need / 1e6)} MB needed, ${Math.round(room.used / 1e6)} MB used.`);
    const kept = path.join(dir, 'pre-bridges.json.gz');
    fs.writeFileSync(kept + '.tmp', backup);
    fs.renameSync(kept + '.tmp', kept);
    fs.writeFileSync(save + '.tmp', JSON.stringify(file));
    fs.renameSync(save + '.tmp', save);
    console.log(`${say(report)} Took ${Math.round((Date.now() - t0) / 1000)} s. The world before it is in ${path.relative(dataDir, kept)}.`);
    mark({ state: 'done', backup: path.basename(kept), report });
  } catch (e) {
    console.error(`Live bridges failed, and the world is as it was: ${(e as Error).message}`);
    try { fs.rmSync(save + '.tmp', { force: true }); mark({ state: 'failed', error: (e as Error).message }); } catch { /* (the log has it) */ }
  }
}
