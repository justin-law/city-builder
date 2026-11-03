/**
 * The cells of the plane (world/plane.ts) as the server knows them. A cell is untouched (nothing stored), surveyed (its water
 * made and saved, no world) or built (a shard in the registry, asleep or awake). Looking at an untouched one surveys it in the
 * background, one at a time; the first edit in a surveyed one builds it.
 *
 * A survey's water is kept in DATA_DIR/cells/<id>/terrain.json, and moves to the shard's folder when the cell is built. It costs
 * a server disk for land nobody may ever build on, so what is surveyed and not built is capped (50 MB), oldest looked at first to go:
 * it can always be surveyed again. What came out of a neighbour into a cell (planeMigration.ts) is never given up.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { CellInfo, CellState } from '../src/online/protocol';
import type { MapRecord } from '../src/world/maps';
import type { OutlinesData } from '../src/world/outlines';
import { cellId, cellNamed, type PlaneCell } from '../src/world/plane';
import { clearFoundingCache, softLimit, usedBytes } from './diskBudget';
import { savePath, type Registry, type ShardEntry } from './registry';
import { generateTerrain, type TerrainOptions } from './terrain/generate';

export const SURVEYED_CAP = 50e6;

interface Saved { map: MapRecord; outlines: OutlinesData; sea?: boolean }

export interface CellsOptions {
  terrain?: TerrainOptions;
  /** Told when a cell's state changes. */
  changed(id: string): void;
  /** Is anyone still looking at this cell? */
  wanted(id: string): boolean;
  capBytes?: number;
}

export class Cells {
  private queue: PlaneCell[] = [];
  private going: string | null = null;
  private failed = new Map<string, string>();
  /** The last survey's figures, for City Hall and the report. */
  lastSurvey: { id: string; ms: number; bytes: number } | null = null;
  private readonly root: string;

  constructor(private readonly dataDir: string, private readonly registry: Registry, private readonly o: CellsOptions) {
    this.root = path.join(dataDir, 'cells');
  }

  private file(id: string): string { return path.join(this.root, id, 'terrain.json'); }

  /** The shard a cell is, if it is built. */
  shardOf(c: PlaneCell): ShardEntry | undefined {
    return this.registry.list().find((e) => e.map.cell?.row === c.row && e.map.cell?.col === c.col);
  }

  state(c: PlaneCell): CellState {
    if (this.shardOf(c)) return 'built';
    const id = cellId(c);
    if (this.going === id || this.queue.some((q) => cellId(q) === id)) return 'surveying';
    if (fs.existsSync(this.file(id))) return 'surveyed';
    return this.failed.has(id) ? 'failed' : 'untouched';
  }

  /** What a browser is told about a cell, with its water if it has any to tell. */
  info(c: PlaneCell): CellInfo {
    const id = cellId(c), state = this.state(c), shard = this.shardOf(c);
    const base: CellInfo = { type: 'cell', id, state, ...(shard ? { shard: shard.id } : {}), ...(this.failed.has(id) ? { why: this.failed.get(id) } : {}) };
    const f = shard?.terrain ? path.resolve(this.dataDir, shard.terrain) : state === 'surveyed' ? this.file(id) : null;
    if (!f || !fs.existsSync(f)) return base;
    const t = JSON.parse(fs.readFileSync(f, 'utf8')) as Saved;
    // (looked at: the last to be given up)
    if (!shard) { const now = new Date(); fs.utimesSync(f, now, now); }
    return { ...base, water: { name: t.map.water, map: { half: t.map.half, origin: t.map.origin, scale: t.map.scale, cell: t.map.cell }, outlines: t.outlines, sea: t.sea ?? true } };
  }

  /** Someone is looking at this cell: survey it if nothing is known of it yet. */
  look(c: PlaneCell, diskFull: boolean): void {
    const s = this.state(c);
    if (s !== 'untouched' && s !== 'failed') return;
    if (diskFull) { this.failed.set(cellId(c), 'The server\'s disk is nearly full, so no new land can be surveyed.'); return; }
    this.failed.delete(cellId(c));
    this.queue.push(c);
    this.o.changed(cellId(c));
    void this.next();
  }

  private async next(): Promise<void> {
    if (this.going) return;
    // (nobody looking any more: it can wait until someone is)
    let c = this.queue.shift();
    while (c && !this.o.wanted(cellId(c))) { const gone = cellId(c); c = this.queue.shift(); this.o.changed(gone); }
    if (!c) return;
    const id = cellId(c);
    this.going = id;
    this.o.changed(id);
    const t0 = Date.now();
    console.log(`Surveying ${id}...`);
    try {
      const t = await generateTerrain({ row: c.row, col: c.col, plane: true, name: id }, { cacheDir: path.join(this.dataDir, 'terrain-cache'), ...this.o.terrain });
      for (const w of t.report.warnings) console.warn(`${id}: ${w}`);
      const f = this.file(id);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      const body = JSON.stringify({ map: t.map, outlines: t.outlines, sea: t.sea, report: t.report });
      fs.writeFileSync(f + '.tmp', body);
      fs.renameSync(f + '.tmp', f);
      // (a cell keeps its own water: the download is no more use)
      clearFoundingCache(this.dataDir);
      if (usedBytes(this.dataDir) > softLimit()) fs.rmSync(path.join(this.dataDir, 'terrain-cache'), { recursive: true, force: true });
      this.lastSurvey = { id, ms: Date.now() - t0, bytes: body.length };
      console.log(`Surveyed ${id} in ${Math.round((Date.now() - t0) / 100) / 10} s: ${Math.round(body.length / 1000)} kB of water (${t.report.source.water}).`);
      this.trim();
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      this.failed.set(id, why);
      console.error(`Could not survey ${id}: ${why}`);
    }
    this.going = null;
    this.o.changed(id);
    void this.next();
  }

  /** Bytes of water surveyed and not built, oldest looked at first; over the cap, those go. */
  private trim(): void {
    if (!fs.existsSync(this.root)) return;
    const list = fs.readdirSync(this.root).map((id) => {
      const f = this.file(id);
      return fs.existsSync(f) ? { id, f, st: fs.statSync(f), keep: fs.existsSync(path.join(this.root, id, 'pieces.json')) } : null;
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
    if (!fs.existsSync(f)) throw new Error(`The land at ${id} has not been surveyed yet.`);
    const t = JSON.parse(fs.readFileSync(f, 'utf8')) as Saved;
    const entry: ShardEntry = { id, name: t.map.name, map: t.map, save: savePath(id), terrain: `shards/${id}/terrain.json` };
    const why = this.registry.problem(entry);
    if (why) throw new Error(why);
    const to = path.resolve(this.dataDir, entry.terrain!);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(f, to);
    this.registry.add(entry); // (this is the moment: from here on the cell's water is the shard's)
    fs.rmSync(f, { force: true });
    console.log(`Built ${id}: it has a world of its own now.`);
    return entry;
  }

  /** A cell by its name, or null if there is no such cell. */
  static named(id: unknown): PlaneCell | null {
    return typeof id === 'string' ? cellNamed(id) : null;
  }
}
