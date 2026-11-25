/**
 * The cells of the plane (world/plane.ts) as the server knows them. A cell is untouched (nothing stored), surveyed (its water
 * made and saved, no world) or built (a shard in the registry, asleep or awake). Looking at an untouched one surveys it in the
 * background, one at a time; the first edit in a surveyed one builds it.
 *
 * A survey's water is kept in DATA_DIR/cells/<id>/terrain.json, and moves to the shard's folder when the cell is built. It costs
 * a server disk for land nobody may ever build on, so what is surveyed and not built is capped (50 MB), oldest looked at first to go:
 * it can always be surveyed again. What came out of a neighbour into a cell (when New York moved to the plane) is never given up.
 *
 * Nobody has to wait for any of this. Cells the camera is heading for are surveyed ahead of it, and an edit on land whose survey
 * hasn't come in builds the cell at once, on coarse water (terrain/generate.ts coarseTerrain). When the real water arrives, what was
 * built is fitted to it (world/reconcile.ts), and the player is told what changed.
 *
 * A survey's water is OpenStreetMap's, read from Overture Maps' files, or from Overpass when those can't be had (terrain/generate.ts).
 * A survey made without OpenStreetMap (both down) is Natural Earth's land, with no rivers: it is kept to go on with, as the coarse
 * water is, and surveyed again until OpenStreetMap answers, waiting longer each time it doesn't. Nobody has to be looking.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { CellInfo, CellState } from '../src/online/protocol';
import type { MapRecord } from '../src/world/maps';
import type { OutlinesData } from '../src/world/outlines';
import { cellId, cellNamed, type PlaneCell } from '../src/world/plane';
import { clearFoundingCache, softLimit, usedBytes } from './diskBudget';
import { savePath, type Registry, type ShardEntry } from './registry';
import { coarseTerrain, fetchNaturalEarth, generateTerrain, type TerrainOptions } from './terrain/generate';
import { fileFellBack, surveyFellBack, type GeneratedTerrain } from '../src/world/terrainMap';

export const SURVEYED_CAP = 50e6;
/**
 * Asking for what the camera might reach, not what it has: the wait between one query and the next, and how that grows after a failure.
 * Overpass is a shared server that asks to be used politely; Overture is files on S3, read 4-25 s a cell (docs/SEAMLESS.md), so after
 * a survey from it the next one ahead waits only OVERTURE_GAP_MS. Still one at a time: its process holds one query's memory.
 */
const AHEAD_GAP_MS = 5000, OVERTURE_GAP_MS = 1000, AHEAD_BACKOFF_MS = 5 * 60_000;
/** A survey made without OpenStreetMap is tried again after this, then twice as long each time, up to the most. */
export const RESURVEY_MS = 10 * 60_000, RESURVEY_MOST_MS = 6 * 3600_000;
/** What is looked at comes first; what is only ahead of the camera comes after, nearest first. */
export const LOOKED_AT = 1, AHEAD = 2;

interface Saved { map: MapRecord; outlines: OutlinesData; sea?: boolean; coarse?: boolean; report?: { overpassFailed?: boolean; warnings?: string[] } }

export interface CellsOptions {
  terrain?: TerrainOptions;
  /** Told when a cell's state changes. */
  changed(id: string): void;
  /** Is anyone still looking at this cell, or heading for it? */
  wanted(id: string): boolean;
  /** The real water has come in for a cell already built on: fit what is there to it. */
  arrived(c: PlaneCell, t: GeneratedTerrain): Promise<void>;
  capBytes?: number;
}

export class Cells {
  private queue: { c: PlaneCell; priority: number }[] = [];
  /** No more surveys for what is only ahead until this time. */
  private aheadAt = 0;
  private aheadWait = AHEAD_GAP_MS;
  private timer?: ReturnType<typeof setTimeout>;
  /** How often the view got to a cell before its survey did. */
  readonly reach = { reached: 0, ready: 0 };
  private naturalEarth = false;
  private counted = new Set<string>();
  private going: string | null = null;
  private failed = new Map<string, string>();
  /** Cells whose survey was made without OpenStreetMap: when to try again, and how long the wait after that. */
  private again = new Map<string, { at: number; wait: number; timer?: ReturnType<typeof setTimeout> }>();
  /** Whether a terrain file was made without OpenStreetMap, by its time on disk: so it is read once. */
  private fellBackOf = new Map<string, { mtime: number; size: number; fell: boolean }>();
  /** The last survey's figures, for City Hall and the report. */
  lastSurvey: { id: string; ms: number; bytes: number } | null = null;
  private readonly root: string;

  constructor(private readonly dataDir: string, private readonly registry: Registry, private readonly o: CellsOptions) {
    this.root = path.join(dataDir, 'cells');
  }

  private file(id: string): string { return path.join(this.root, id, 'terrain.json'); }

  /** A cell's water on disk: its world's, if it is built, or its survey's. */
  private waterFile(c: PlaneCell): string | null {
    const shard = this.shardOf(c);
    return shard ? (shard.terrain ? path.resolve(this.dataDir, shard.terrain) : null) : this.file(cellId(c));
  }

  /** Was this cell's survey made without OpenStreetMap? Then it has no rivers, and is to be surveyed again. */
  fellBack(c: PlaneCell): boolean {
    const f = this.waterFile(c);
    if (!f) return false;
    let st: fs.Stats;
    try { st = fs.statSync(f); } catch { return false; }
    const id = cellId(c), had = this.fellBackOf.get(id);
    // (a look touches a survey's time, not its size: the same size and no later than it was read is the same file)
    if (had && had.size === st.size && had.mtime >= st.mtimeMs - 1) return had.fell;
    let fell = false;
    try { fell = fileFellBack(fs.readFileSync(f, 'utf8')); } catch { /* (gone meanwhile) */ }
    this.fellBackOf.set(id, { mtime: st.mtimeMs, size: st.size, fell });
    return fell;
  }

  /** Every cell whose survey was made without OpenStreetMap, surveyed again in its turn (when the server starts). */
  healAll(): string[] {
    const ids = new Set<string>(this.registry.list().filter((e) => e.map.cell && !e.pending).map((e) => cellId(e.map.cell!)));
    if (fs.existsSync(this.root)) for (const id of fs.readdirSync(this.root)) ids.add(id);
    const out: string[] = [];
    for (const id of ids) {
      const c = cellNamed(id);
      if (c && cellId(c) === id && this.fellBack(c)) { out.push(id); this.look(c, false, AHEAD); }
    }
    return out;
  }

  /** Is a survey made without OpenStreetMap due to be tried again? */
  private owedAgain(c: PlaneCell): boolean {
    const a = this.again.get(cellId(c));
    return (!a || Date.now() >= a.at) && this.fellBack(c);
  }

  /** The shard a cell is, if it is built. */
  shardOf(c: PlaneCell): ShardEntry | undefined {
    return this.registry.list().find((e) => e.map.cell?.row === c.row && e.map.cell?.col === c.col);
  }

  state(c: PlaneCell): CellState {
    if (this.shardOf(c)) return 'built';
    const id = cellId(c);
    if (this.going === id || this.queue.some((q) => cellId(q.c) === id)) return 'surveying';
    if (fs.existsSync(this.file(id))) return 'surveyed';
    return this.failed.has(id) ? 'failed' : 'untouched';
  }

  /** What a browser is told about a cell, with its water if it has any to tell. */
  info(c: PlaneCell): CellInfo {
    const id = cellId(c), state = this.state(c), shard = this.shardOf(c);
    const base: CellInfo = { type: 'cell', id, state, ...(shard ? { shard: shard.id } : {}), ...(this.failed.has(id) ? { why: this.failed.get(id) } : {}) };
    // (a survey being made again is still there to go on with)
    const f = shard?.terrain ? path.resolve(this.dataDir, shard.terrain) : state === 'surveyed' || (state === 'surveying' && this.fellBack(c)) ? this.file(id) : null;
    if (!f || !fs.existsSync(f)) return base;
    const t = JSON.parse(fs.readFileSync(f, 'utf8')) as Saved;
    // (looked at: the last to be given up)
    if (!shard) { const now = new Date(); fs.utimesSync(f, now, now); }
    return { ...base, water: { name: t.map.water, map: { half: t.map.half, origin: t.map.origin, scale: t.map.scale, cell: t.map.cell }, outlines: t.outlines, sea: t.sea ?? true, ...(t.coarse || surveyFellBack(t.report) ? { coarse: true } : {}) } };
  }

  /** Someone is looking at this cell: survey it if nothing is known of it yet. */
  look(c: PlaneCell, diskFull: boolean, priority = LOOKED_AT): void {
    const id = cellId(c), had = this.queue.find((q) => cellId(q.c) === id);
    if (had) { if (priority < had.priority) { had.priority = priority; this.kick(); } return; }
    if (this.going === id) return;
    const s = this.state(c), owed = !!this.shardOf(c)?.pending || this.owedAgain(c);
    if (!owed && s !== 'untouched' && s !== 'failed') return;
    if (diskFull) { if (priority === LOOKED_AT) this.failed.set(id, 'The server\'s disk is nearly full, so no new land can be surveyed.'); return; }
    // (ahead of the camera, a failure is not tried again until a person is looking)
    if (s === 'failed' && priority >= AHEAD) return;
    this.failed.delete(id);
    this.queue.push({ c, priority });
    if (priority === LOOKED_AT) this.o.changed(id);
    this.kick();
    if (!this.naturalEarth) {
      this.naturalEarth = true;
      void fetchNaturalEarth(path.join(this.dataDir, 'terrain-cache'), this.o.terrain).catch(() => { this.naturalEarth = false; });
    }
  }

  /** The view has reached a cell: was its survey there first? */
  reached(c: PlaneCell): void {
    const s = this.state(c);
    if (s === 'surveying' && !this.shardOf(c) && this.going !== cellId(c)) this.look(c, false, LOOKED_AT);
    // (once a cell: a view going back and forth over a border isn't another arrival)
    const id = cellId(c);
    if (this.counted.has(id)) return;
    this.counted.add(id);
    this.reach.reached++;
    if (s === 'surveyed' || s === 'built') this.reach.ready++;
  }

  /** On to the next survey, if there is one (whatever goes wrong is written to the log, and the next one tried in its turn). */
  private kick(): void {
    this.next().catch((e: unknown) => { this.going = null; console.error('The survey queue failed:', e); });
  }

  private async next(): Promise<void> {
    if (this.going) return;
    // (nobody looking or heading there any more: it can wait until someone is)
    this.queue = this.queue.filter((q) => { const keep = this.o.wanted(cellId(q.c)) || !!this.shardOf(q.c)?.pending || this.fellBack(q.c); if (!keep) this.o.changed(cellId(q.c)); return keep; });
    this.queue.sort((a, b) => a.priority - b.priority);
    const first = this.queue[0];
    if (!first) return;
    // (one at a time, and for what is only ahead, politely)
    if (first.priority >= AHEAD && Date.now() < this.aheadAt) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.kick(), this.aheadAt - Date.now());
      this.timer.unref?.();
      return;
    }
    this.queue.shift();
    const c = first.c, id = cellId(c);
    this.going = id;
    this.o.changed(id);
    const t0 = Date.now();
    console.log(`Surveying ${id}...`);
    try {
      const t = await generateTerrain({ row: c.row, col: c.col, plane: true, name: id }, { cacheDir: path.join(this.dataDir, 'terrain-cache'), ...this.o.terrain });
      for (const w of t.report.warnings) console.warn(`${id}: ${w}`);
      this.aheadWait = AHEAD_GAP_MS;
      this.aheadAt = Date.now() + (t.report.source.water === 'overture' ? OVERTURE_GAP_MS : AHEAD_GAP_MS);
      // Built on already: the water goes to the world, not on the shelf.
      const built = this.shardOf(c);
      const f = built ? path.resolve(this.dataDir, built.terrain!) : this.file(id);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      const body = JSON.stringify({ map: t.map, outlines: t.outlines, sea: t.sea, report: t.report });
      if (built) await this.o.arrived(c, t);
      fs.writeFileSync(f + '.tmp', body);
      fs.renameSync(f + '.tmp', f);
      if (built) { this.registry.settled(built.id); this.o.changed(id); }
      // (a cell keeps its own water: the download is no more use)
      clearFoundingCache(this.dataDir);
      if (usedBytes(this.dataDir) > softLimit()) fs.rmSync(path.join(this.dataDir, 'terrain-cache'), { recursive: true, force: true });
      this.fellBackOf.delete(id);
      this.retry(c, surveyFellBack(t.report));
      this.lastSurvey = { id, ms: Date.now() - t0, bytes: body.length };
      console.log(`Surveyed ${id} in ${Math.round((Date.now() - t0) / 100) / 10} s: ${Math.round(body.length / 1000)} kB of water (${t.report.source.water}).`);
      this.trim();
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      this.failed.set(id, why);
      // (one being made again has its water still: it is tried again later)
      if (this.fellBack(c)) this.retry(c, true);
      this.aheadWait = Math.min(AHEAD_BACKOFF_MS, this.aheadWait * 2);
      this.aheadAt = Date.now() + this.aheadWait;
      console.error(`Could not survey ${id}: ${why}`);
    }
    this.going = null;
    this.o.changed(id);
    this.kick();
  }

  /** After a survey: made without OpenStreetMap, it is tried again later, by itself, and later each time; made with it, that is done with. */
  private retry(c: PlaneCell, fell: boolean): void {
    const id = cellId(c), had = this.again.get(id);
    if (had?.timer) clearTimeout(had.timer);
    if (!fell) { this.again.delete(id); return; }
    const wait = had ? Math.min(RESURVEY_MOST_MS, had.wait * 2) : RESURVEY_MS, a: { at: number; wait: number; timer?: ReturnType<typeof setTimeout> } = { at: Date.now() + wait, wait };
    a.timer = setTimeout(() => this.look(c, false, AHEAD), wait);
    a.timer.unref?.();
    this.again.set(id, a);
    console.warn(`${id} was surveyed without OpenStreetMap: it has no rivers, and is surveyed again in ${Math.round(wait / 60_000)} minutes.`);
  }

  /** Bytes of water surveyed and not built, oldest looked at first; over the cap, those go. */
  private trim(): void {
    if (!fs.existsSync(this.root)) return;
    const list = fs.readdirSync(this.root).map((id) => {
      const f = this.file(id);
      // (what someone is looking at or heading for stays)
      return fs.existsSync(f) ? { id, f, st: fs.statSync(f), keep: fs.existsSync(path.join(this.root, id, 'pieces.json')) || this.o.wanted(id) } : null;
    }).filter((x): x is NonNullable<typeof x> => !!x);
    let total = list.reduce((m, x) => m + x.st.size, 0);
    for (const x of list.filter((l) => !l.keep).sort((a, b) => a.st.mtimeMs - b.st.mtimeMs)) {
      if (total <= (this.o.capBytes ?? SURVEYED_CAP)) break;
      fs.rmSync(x.f, { force: true });
      fs.rmSync(path.join(this.root, x.id), { recursive: true, force: true });
      total -= x.st.size;
      console.log(`Let the survey of ${x.id} go: over the ${Math.round((this.o.capBytes ?? SURVEYED_CAP) / 1e6)} MB cap.`);
      this.o.changed(x.id);
    }
  }

  /** The first edit in a surveyed cell: it gets a world of its own. Throws if it hasn't been surveyed. */
  build(c: PlaneCell): ShardEntry {
    const had = this.shardOf(c);
    if (had) return had;
    const id = cellId(c), f = this.file(id);
    // No survey yet: on what there is to go on, and the survey carries on underneath.
    const early = !fs.existsSync(f);
    const t = early ? coarseTerrain(c, path.join(this.dataDir, 'terrain-cache')) : (JSON.parse(fs.readFileSync(f, 'utf8')) as Saved);
    const entry: ShardEntry = { id, name: t.map.name, map: t.map, save: savePath(id), terrain: `shards/${id}/terrain.json`, ...(early ? { pending: true } : {}) };
    const why = this.registry.problem(entry);
    if (why) throw new Error(why);
    const to = path.resolve(this.dataDir, entry.terrain!);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (early) fs.writeFileSync(to, JSON.stringify(t)); else fs.copyFileSync(f, to);
    this.registry.add(entry); // (this is the moment: from here on the cell's water is the shard's)
    fs.rmSync(f, { force: true });
    console.log(`Built ${id}${early ? ', before its survey' : ''}: it has a world of its own now.`);
    if (early && this.going !== id && !this.queue.some((q) => cellId(q.c) === id)) this.look(c, false, 0);
    else { const q = this.queue.find((o) => cellId(o.c) === id); if (q) q.priority = 0; }
    return entry;
  }

  /** A cell by its name, or null if there is no such cell. */
  static named(id: unknown): PlaneCell | null {
    return typeof id === 'string' ? cellNamed(id) : null;
  }
}
