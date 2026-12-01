import type { V2 } from '../net/geometry';
import type { NetSnapshot, RNode, RSeg } from '../net/network';
import type { Building } from '../world/buildings';
import type { FoliageStamp } from '../world/foliage';
import type { LatLon } from '../world/geo';
import type { HillStamp } from '../world/hills';
import { registerWater, type MapRecord } from '../world/maps';
import { nycPlaneWater } from '../world/nyc';
import { cellId, cellNamed, cellsOver, cellAt, merc, wrapX, place, placement, sameWindow, unmerc, unplace, windowAt, windowShift, planeToWindow, windowToPlane, type CellPlacement, type PlaneCell, type PlaneWindow } from '../world/plane';
import { terrainWaterLater } from '../world/terrainMap';
import type { Stamp, WaterSource } from '../world/water';
import type { BusRoute, World } from '../world/world';
import { Connection, Fleet } from './client';
import type { Command } from './commands';
import { applyJunctionDelta, applyNetDelta, junctionCheck, netCheck, type Junctions, type NetDelta } from './interest';
import type { PhotoMeta } from './photos';
import type { CellInfo, CellState, FromServer, ToServer, VehicleMessage } from './protocol';
import { windowWater } from './windowWater';
import { MetroLock, type MetroRegion } from '../world/metroLock';
import { workCache, withoutOwn, type WorkNear } from '../world/ownWork';
import { commandFootprint } from './metroFootprint';
import { clientRules, SHARED_MAX_VEHICLES } from './shared';
import { insertStop, joinRuns } from './lineSpan';
import { MODES, modeOf } from '../world/trams';
import { tapCell } from './windowEdit';

/**
 * The whole Earth as one connection, as far as the rest of the browser can tell: it speaks the messages of a single server, on a
 * single map, and the game above it needs no idea there are cells. Underneath, the browser's map is a window on the plane
 * (world/plane.ts) overlapping up to four cells. There is a socket for each built cell it overlaps, and the world line to the
 * front for the rest. Everything that comes in is moved from its cell's metres to the window's and given a number of its own
 * (a road's or a building's number means nothing outside its cell); everything that goes out goes back the other way. When the
 * camera has gone too far from the window's middle, it moves on: the game is told the world is on another map, which is the
 * same map a little further along, and given everything again.
 */

/** Numbers from a cell are `local + slot * SLOT`: no cell's own numbers get anywhere near this, and four cells' fit an int32. */
const SLOT = 2 ** 26;
/** The slots there are. They last as long as the socket, so a thing's number survives the window moving on. */
const SLOTS = 28;
/** How far ahead of the camera to think of surveying, in seconds of its present speed. */
const AHEAD_SECONDS = 90;
/** A cell watched stays watched until the view is this far clear of it (the window's metres; a cell starts being watched 2.5 km out). */
const KEEP_WATCHING = 12000;
/** How far the camera can be from the window's middle, in the window's metres, before it moves on. */
export const RECENTRE = 10000;

/** The guests all a browser's cells have told it of. */
export const mergeGuests = (cells: Iterable<Set<string>>): string[] => { const all = new Set<string>(); for (const c of cells) for (const g of c) all.add(g); return [...all]; };

/** The best of what a link has for its water: a survey, the low-resolution world, or a server's coarse guess. */
const bestWater = (l: Link): WaterSource | null => (l.water && !l.waterCoarse ? l.water : l.lowWater ?? l.water);
/** How long the loading screen waits for a city that is waking up before showing the land without it (ms). */
export const BOOT_WAIT_MS = 4000;
/** A cell out of the window keeps its socket and all it knows this long, in case the window comes back. */
const LINGER_MS = 30_000;

export interface PlaneHooks {
  /** Is the player in the middle of something drawn on the map (it has to stay where it is on the plane)? Then the window waits. */
  busy(): boolean;
  /** The vehicles of one fleet, as a buffer and a count, in the window's metres. */
  fleet(k: number, buf: Float32Array, n: number): void;
  /** The window has moved on by this much, or (null) to somewhere else altogether: `map` is the map it is now. */
  moved(map: MapRecord, shift: V2 | null, camera?: V2 | null): void;
  /** A cell in the window has its water now: this part of the map is drawn again. */
  water(box: { x0: number; x1: number; y0: number; y1: number }): void;
  /** A cell's water from the low-resolution world, until its survey comes in. (Null: not now, ask again.) */
  lowWater?(c: PlaneCell): Promise<WaterSource | null> | null;
  /** It took this long (ms) on the main thread. */
  measured?(ms: number): void;
}

interface Link {
  cell: PlaneCell; id: string; slot: number; m: CellPlacement;
  state: CellState;
  conn: Connection | null;
  water: WaterSource | null;
  net: NetSnapshot; netRaw: number;
  /** As the roads were last put together with the other cells': each node's number in the whole, and the nodes on the border (which may be shared). */
  same?: Map<number, number>; borders?: Set<number>;
  buildings: Map<number, Building>;
  routes: BusRoute[];
  terrain: Stamp[]; hills: HillStamp[]; foliage: FoliageStamp[]; photos: PhotoMeta[];
  junctions: Junctions;
  lights: number[];
  fleets: Fleet[];
  edges: Extract<FromServer, { type: 'edges' }> | null;
  edgeCount: number;
  /** The highest building number in this cell when it last said. */
  top: number;
  parking: number[]; parked: number[]; rides: Extract<FromServer, { type: 'rides' }> | null;
  /** Not in the window any more, since when. */
  leftAt: number;
  /** It has sent its world: it counts. */
  arrived: boolean;
  waterComing?: boolean;
  /** Its water is only to go on with, until its survey comes in. */
  waterCoarse?: boolean;
  /** Its water from the low-resolution world, better than the coarse: until the survey is in. */
  lowWater?: WaterSource | null;
  /** The guests this cell has told of. */
  guests: Set<string>;
  lowAsked?: boolean;
}

const up = (slot: number, id: number) => id + slot * SLOT;
/** A number from the merged world, as its slot and its number in its cell. */
export const splitId = (id: number): { slot: number; id: number } => ({ slot: Math.floor(id / SLOT), id: id % SLOT });

/** A map record for a window. Nothing about it is the map's own but its place and size: this is land, and what is on it comes from the cells. */
export function windowRecord(w: PlaneWindow, downtown: V2, name: string, rev = 0): MapRecord {
  return { id: `window`, name, origin: { lat: 0, lon: 0 }, onGlobe: true, scale: 1, half: w.half, downtown, rings: { core: 700, inner: 6000 }, water: `window:${rev}`, shared: 'none', sea: 'none' };
}

export class PlaneConnection {
  window: PlaneWindow;
  private line: Connection;
  private links = new Map<string, Link>();
  private version = 1;
  private you = '';
  private welcomed = false;
  private waterNames = new Set<string>();
  private lastView: { x0: number; x1: number; y0: number; y1: number } | null = null;
  /** The game has been given its first world (it waits for that on the loading screen). */
  private booted = false;
  /** When the world line first welcomed us, and the timer that boots without the cell under the camera if it is slow to wake. */
  private welcomedAt = 0;
  private bootWait: ReturnType<typeof setTimeout> | 0 = 0;
  /** Goes up when a cell's water arrives: the window's water is another thing, and the game has to be told. */
  private waterRev = 0;
  private free = Array.from({ length: SLOTS }, (_, k) => SLOTS - k);
  /** Where each fleet's links' slots start in the buffers handed over (see fleetBuffers). */
  private fleetBufs: Float32Array[] = [];
  private fleetBase = new Map<number, number[]>();
  private fleetsDue = false;
  /** The metros near the cells in view, which only their owners build in: an edit in someone else's is refused here, before it is sent (the server says the same). */
  private metros = this.lockOf([]);
  /** A piece of a line across a border (by its number in the merged world): the number of the line it is shown as. */
  private shownAs = new Map<number, number>();
  /** Goes up whenever the metros near here change. */
  metrosVersion = 0;
  /**
   * The world in this browser (the window's), set by the session: who built what near a point, so that the land round a player's own
   * work in someone else's metro is still theirs here as on the server (world/ownWork.ts).
   */
  world: Pick<World, 'net' | 'buildings' | 'version' | 'buildingsStamp' | 'buildingAt'> | null = null;
  private workOf = workCache();
  private work = (): WorkNear | null => (this.world ? this.workOf(this.world) : null);
  /** This player builds in anyone's metro (ADMIN_PLAYERS on the server; the world line's welcome says). */
  private admin = false;
  private lockOf(regions: MetroRegion[]): MetroLock { return new MetroLock(regions, (p) => windowToPlane(this.window, p), this.admin ? new Set([this.you]) : undefined, () => clientRules.friends); }
  /** The player's friend group has changed: a groupmate's metro is open to them (the red wash is worked out again). */
  groupChanged(): void { this.metrosVersion++; }

  /** The metro that keeps this player from building at this point of the window, or null (shown before a tool is used: sharedShell.ts). */
  lockedAt(p: V2): MetroRegion | null { return this.metros.barring([p], this.you, this.work); }
  /** The metros near here that this player may not build in (the shaded areas while a tool is in hand), less the land round their own work. */
  lockedRegions(): MetroRegion[] {
    if (!this.metros.binds(this.you)) return [];
    const theirs = this.metros.regions.filter((r) => !this.metros.opensTo(r, this.you)), work = theirs.length ? this.work() : null;
    if (!work) return theirs;
    const key = `${this.metrosVersion}:${this.window.x},${this.window.y},${this.window.k}`;
    if (this.carved?.work !== work || this.carved.key !== key) {
      const win = this.window;
      this.carved = { work, key, regions: theirs.map((r) => withoutOwn(r, this.you, work, (p) => windowToPlane(win, p), (q) => planeToWindow(win, q), clientRules.friends)) };
    }
    return this.carved.regions;
  }
  /** The last lockedRegions, for the work and window it was worked out for (the wash is drawn again only when they change). */
  private carved: { work: WorkNear; key: string; regions: MetroRegion[] } | null = null;

  constructor(
    private readonly url: string, private readonly token: string, at: LatLon, private readonly fleetCount: number,
    private readonly on: { message(m: FromServer): void; vehicles(m: VehicleMessage): void; status(connected: boolean): void },
    private readonly hooks: PlaneHooks,
  ) {
    this.window = windowAt(merc(at));
    this.line = new Connection(`${url.replace(/\/$/, '')}/?world`, token, { message: (m) => this.fromLine(m), vehicles: () => {}, status: (ok) => { this.on.status(ok); if (ok) { this.watching = null; this.watch(); } } });
    this.startAt = this.windowPoint(at) ?? { x: 0, y: 0 };
    this.fit();
  }

  /** Where a point of the window is on the Earth. */
  latLon(p: V2): LatLon { return unmerc(windowToPlane(this.window, p)); }
  /** The window's point for a place, if it is in the window. */
  windowPoint(at: LatLon): V2 | null {
    const q = merc(at), dx = (q.x - this.window.x) * this.window.k, dy = (q.y - this.window.y) * this.window.k;
    return Math.abs(dx) < this.window.half && Math.abs(dy) < this.window.half ? { x: dx, y: dy } : null;
  }

  close(): void {
    if (this.bootWait) { clearTimeout(this.bootWait); this.bootWait = 0; }
    this.line.close();
    for (const l of this.links.values()) l.conn?.close();
  }

  // ---------------------------------------------------------------- what the game says
  send(m: ToServer): void {
    switch (m.type) {
      case 'view': { this.view(m); return; }
      case 'cmd': { this.edit(m.cmd); return; }
      case 'undo': { this.line.send({ type: 'editUndo' }); return; }
      case 'pinAdd': case 'pinEdit': case 'placeAsk': case 'placesAsk': case 'leaderboardAsk': case 'pinMerge': case 'group': { this.line.send(m); return; }
      case 'resync': { for (const l of this.links.values()) l.conn?.send(m); return; }
      case 'place': case 'where': case 'report': {
        // (a line by its number, a place by where it is)
        const named = m.type === 'place' && m.line !== undefined ? this.linkOfId(m.line) : null, l = named ?? this.linkAt(m);
        if (!l?.conn) { if (m.type === 'where') this.on.message({ type: 'where', x: m.x, y: m.y, label: l?.state === 'surveying' ? 'Getting the map ready…' : 'Open country', by: '' }); else if (m.type === 'place') this.on.message({ type: 'place', x: m.x, y: m.y, info: { what: 'Empty land', kind: 'ground', history: [] } }); return; }
        const q = unplace(l.m, m);
        l.conn.send({ ...m, x: q.x, y: q.y, ...(m.type === 'place' && m.line !== undefined ? { line: splitId(m.line).id } : {}) });
        return;
      }
      case 'photo': {
        const l = this.linkAt(m.cam);
        if (!l?.conn) { this.on.message({ type: 'result', ok: false, text: 'Nobody has built here yet: photos go up where there is something to see.' }); return; }
        const q = unplace(l.m, m.cam), st = m.cam.street ? unplace(l.m, m.cam.street) : null;
        l.conn.send({ ...m, cam: { ...m.cam, ...q, ...(m.cam.street && st ? { street: { ...m.cam.street, ...st } } : {}) } });
        return;
      }
      default:
        // (what isn't about a place goes to the cell the player is looking at)
        this.primary()?.conn?.send(m);
    }
  }

  /** An edit goes to the front in the window's metres, and a number in it back to its cell's own. */
  private edit(cmd: Command): void {
    if (cmd.t === 'stop' || cmd.t === 'bus') {
      const c = this.lineEdit(cmd);
      if (typeof c === 'string') { this.on.message({ type: 'result', ok: false, text: c }); return; }
      if (c) cmd = c;
    }
    const barred = this.metros.refusal(commandFootprint(cmd), this.you, this.work);
    if (barred) { this.on.message({ type: 'result', ok: false, text: barred }); return; }
    const carry = (id: number) => { const s = splitId(id); return { id: s.id, cell: this.linkOfSlot(s.slot)?.id }; };
    let c = cmd, cell: string | undefined;
    if (c.t === 'bus' || c.t === 'stop') { const a = carry(c.route); c = { ...c, route: a.id }; cell = a.cell; }
    else if (c.t === 'restyle') { const a = carry(c.seg); c = { ...c, seg: a.id }; cell = a.cell; }
    else if (c.t === 'deal' || (c.t === 'district' && c.act !== 'new' && c.act !== 'paint')) { cell = this.primary()?.id; }
    else if (this.world) cell = tapCell(this.world, c, (p) => this.cellNameAt(p));
    this.line.send({ type: 'edit', wx: this.window.x, wy: this.window.y, wk: this.window.k, cmd: c, ...(cell ? { cell } : {}) });
  }

  /** Which cell (the city's id) a spot in the window is in. */
  cellNameAt(p: V2): string { return cellId(cellAt(windowToPlane(this.window, p))); }
  private linkOfId(id: number): Link | null { return this.linkOfSlot(splitId(id).slot); }
  private linkOfSlot(slot: number): Link | null { for (const l of this.links.values()) if (l.slot === slot) return l; return null; }
  private linkAt(p: V2): Link | null {
    const c = cellAt(windowToPlane(this.window, p));
    return this.links.get(cellId(c)) ?? null;
  }
  private primary(): Link | null {
    const v = this.lastView, p = v ? { x: (v.x0 + v.x1) / 2, y: (v.y0 + v.y1) / 2 } : this.startAt;
    return this.linkAt(p);
  }

  /** The player is looking here: tell each cell in its own metres, and move the window on if it is time to. */
  private view(m: Extract<ToServer, { type: 'view' }>): void {
    const looking = [m.x0, m.x1, m.y0, m.y1].every(Number.isFinite);
    this.lastView = looking ? m : this.lastView;
    if (looking) {
      const moved = this.maybeRecentre({ x: (m.x0 + m.x1) / 2, y: (m.y0 + m.y1) / 2 });
      if (moved) { m = { ...m, x0: m.x0 - moved.x, x1: m.x1 - moved.x, y0: m.y0 - moved.y, y1: m.y1 - moved.y }; this.lastView = m; }
    }
    if (looking) { this.watch(); this.askLowWater(); }
    for (const l of this.links.values()) {
      if (!l.conn) continue;
      if (!looking || l.leftAt) { l.conn.send({ type: 'view', x0: NaN, x1: NaN, y0: NaN, y1: NaN }); continue; }
      const a = unplace(l.m, { x: m.x0, y: m.y0 }), b = unplace(l.m, { x: m.x1, y: m.y1 }), h = l.cell.half, pad = 300;
      // (nothing of it in view: it need send nothing but what changes)
      if (a.x > h + pad || b.x < -h - pad || a.y > h + pad || b.y < -h - pad) { l.conn.send({ type: 'view', x0: NaN, x1: NaN, y0: NaN, y1: NaN }); continue; }
      l.conn.send({ type: 'view', x0: a.x, x1: b.x, y0: a.y, y1: b.y });
    }
    for (const [id, l] of this.links) if (l.leftAt && performance.now() - l.leftAt > LINGER_MS) { l.conn?.close(); this.free.push(l.slot); this.links.delete(id); }
  }

  // ---------------------------------------------------------------- moving on
  private maybeRecentre(camera: V2): V2 | null {
    if (Math.hypot(camera.x, camera.y) <= RECENTRE) return null;
    if (this.hooks.busy()) return null;
    const on = windowToPlane(this.window, camera), w = windowAt(on, this.window), s = windowShift(this.window, w);
    // (another scale, or round the back of the Earth: no shift says where the camera is now, so this does)
    if (!s) this.cameraNext = planeToWindow(w, on);
    this.moveTo(w);
    return s;
  }

  private cameraNext: V2 | null = null;

  /** Resolves when the cell under the camera has said what it is and, if it has a world, sent it (or after `ms`). */
  settled(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const t0 = performance.now(), look = () => {
        const l = this.primary();
        if (performance.now() - t0 > ms || (l && l.state !== 'untouched' && (l.state !== 'built' || l.arrived))) resolve(); else setTimeout(look, 50);
      };
      look();
    });
  }

  /** Go anywhere on Earth at once (the globe). */
  goTo(at: LatLon): V2 {
    const w = windowAt(merc(at));
    this.lastView = null;
    const to = windowPointIn(w, at);
    this.startAt = to;
    this.moveTo(w);
    this.watching = null;
    this.watch();
    return to;
  }

  private moveTo(w: PlaneWindow): void {
    if (sameWindow(this.window, w)) return;
    const t0 = performance.now(), shift = windowShift(this.window, w);
    this.window = w;
    this.fit();
    this.recompose(shift);
    this.hooks.measured?.(performance.now() - t0);
  }

  /** The links this window needs, and what each is to it. */
  private fit(): void {
    const want = cellsOver(this.window), ids = new Set(want.map(cellId));
    for (const [id, l] of this.links) if (!ids.has(id) && !l.leftAt) l.leftAt = performance.now();
    for (const c of want) {
      const id = cellId(c);
      let l = this.links.get(id);
      if (!l) l = this.addLink(c);
      l.leftAt = 0;
      l.m = placement(c, this.window);
    }
    for (const l of this.links.values()) l.m = placement(l.cell, this.window);
    this.watch();
  }

  private addLink(c: PlaneCell): Link {
    // (a long way in a short time: the cells left longest ago make way)
    if (!this.free.length) {
      const old = [...this.links.values()].filter((l) => l.leftAt).sort((a, b) => a.leftAt - b.leftAt)[0];
      if (old) { old.conn?.close(); this.free.push(old.slot); this.links.delete(old.id); }
    }
    const slot = this.free.pop();
    if (slot === undefined) throw new Error('Too many cells at once.');
    const l: Link = {
      cell: c, id: cellId(c), slot, guests: new Set(), m: placement(c, this.window), state: 'untouched', conn: null, water: c.row === 0 && c.col === 0 ? nycPlaneWater() : null,
      net: { nodes: [], segs: [] }, netRaw: -1, buildings: new Map(), routes: [], terrain: [], hills: [], foliage: [], photos: [],
      junctions: { nodes: [], control: [], heads: [] }, lights: [], fleets: Array.from({ length: this.fleetCount }, () => new Fleet()), edges: null, edgeCount: 0, top: -1, parking: [], parked: [], rides: null, leftAt: 0, arrived: false,
    };
    this.links.set(l.id, l);
    return l;
  }

  /** Tell the front which cells this window needs (it surveys the untouched ones, and says what each is). */
  private watch(): void {
    const v = this.lastView, pad = 2500, ids: string[] = [], was = this.watched;
    const within = (l: Link, p: number) => { const a = unplace(l.m, { x: v!.x0 - p, y: v!.y0 - p }), b = unplace(l.m, { x: v!.x1 + p, y: v!.y1 + p }), h = l.cell.half; return b.x >= -h && a.x <= h && b.y >= -h && a.y <= h; };
    for (const l of this.links.values()) {
      if (l.leftAt) continue;
      // (no view yet: the cell it is coming down in. A cell watched already stays watched until the view is well clear of it: each
      // time one is watched again the front sends its water again, hundreds of kB for a coast, and on the way down from the globe
      // a cell beside the city went in and out several times over, holding up the city's own world behind it)
      const near = v ? within(l, pad) || (was.has(l.id) && within(l, KEEP_WATCHING)) : l === this.linkAt(this.startAt) || was.has(l.id);
      if (near) ids.push(l.id);
    }
    this.watched = new Set(ids);
    const ahead = v ? this.aheadOf(v, ids) : [], key = `${ids.join()}|${ahead.join()}`;
    if (key === this.watching) return;
    this.watching = key;
    this.line.send({ type: 'cells', ids, ahead });
  }
  private watching: string | null = null;
  private watched = new Set<string>();
  /** Where the camera was and when, and how fast it is going, in plane metres a second. */
  private moving = { at: null as { x: number; y: number; t: number } | null, vx: 0, vy: 0 };
  /**
   * The cells worth surveying before the view gets to them: the ones next to it, and the ones the camera will reach in the next minute or
   * so at the speed it is going, those it is heading for first.
   */
  private aheadOf(v: { x0: number; x1: number; y0: number; y1: number }, seen: string[]): string[] {
    const mid = windowToPlane(this.window, { x: (v.x0 + v.x1) / 2, y: (v.y0 + v.y1) / 2 }), now = performance.now(), was = this.moving.at;
    if (was && now > was.t) {
      const dt = (now - was.t) / 1000, a = Math.min(1, dt / 1.5);
      if (dt < 5) { this.moving.vx += ((wrapX(mid.x - was.x) / dt) - this.moving.vx) * a; this.moving.vy += (((mid.y - was.y) / dt) - this.moving.vy) * a; }
    }
    this.moving.at = { x: mid.x, y: mid.y, t: now };
    const speed = Math.hypot(this.moving.vx, this.moving.vy), pad = 8000 / this.window.k, out: { id: string; d: number }[] = [], had = new Set(seen);
    const note = (c: PlaneCell, d: number) => { const id = cellId(c); if (!had.has(id)) { had.add(id); out.push({ id, d }); } };
    // Where it is heading: along its line, as far as it will get in the next minute or so, in the order it will come to them.
    if (speed > 50) {
      const ux = this.moving.vx / speed, uy = this.moving.vy / speed, far = speed * AHEAD_SECONDS;
      for (let d = 0; d <= far; d += 5000) note(cellAt({ x: mid.x + ux * d, y: mid.y + uy * d }), d);
    } else {
      // Standing still: what is next to the view.
      const hw = (v.x1 - v.x0) / 2 / this.window.k + pad, hh = (v.y1 - v.y0) / 2 / this.window.k + pad;
      for (const [dx, dy] of [[hw, 0], [-hw, 0], [0, hh], [0, -hh], [hw, hh], [-hw, hh], [hw, -hh], [-hw, -hh]]) note(cellAt({ x: mid.x + dx, y: mid.y + dy }), Math.hypot(dx, dy));
    }
    return out.sort((a, b) => a.d - b.d).slice(0, 4).map((o) => o.id);
  }
  /** Where the camera comes down, in the first window's metres. */
  private startAt: V2 = { x: 0, y: 0 };

  // ---------------------------------------------------------------- the world line
  private fromLine(m: FromServer): void {
    if (m.type === 'cell') { this.cellInfo(m); return; }
    if (m.type === 'metros') { this.metros = this.lockOf(m.regions); this.metrosVersion++; return; }
    if (m.type === 'welcome') {
      this.you = m.you;
      // (a player who builds in anyone's metro, as the server lets them: the browser used to refuse them first, docs/permissions-audit.md 7)
      if (!!m.metroAdmin !== this.admin) { this.admin = !!m.metroAdmin; this.metros = this.lockOf([...this.metros.regions]); this.metrosVersion++; }
      const first = !this.welcomed;
      if (first) this.welcomedAt = performance.now();
      this.welcomed = true;
      this.on.message({ ...m, map: 'window', mapRecord: this.record(first) });
      this.tryBoot();
      return;
    }
    this.on.message(m);
  }

  /** The first world: when the cell under the camera has sent its own, or has been found to have none (or after a wait, below). */
  private tryBoot(): void {
    if (this.booted || !this.welcomed) return;
    const l = this.primary();
    if (!l || l.state === 'untouched') return;
    if (l.state === 'built' && !l.arrived) {
      // A city asleep loads its save and gets its simulation going before it says anything (seconds, for a big one): the land
      // comes up after a short wait, and the city's roads and buildings as they come, rather than the loading screen staying up.
      const left = BOOT_WAIT_MS - (performance.now() - this.welcomedAt);
      if (left > 0) {
        if (!this.bootWait) this.bootWait = setTimeout(() => { this.bootWait = 0; this.tryBoot(); }, left + 10);
        return;
      }
      this.on.message({ type: 'result', ok: true, text: 'This city is waking up: its roads and buildings are on their way.' });
    }
    if (this.bootWait) { clearTimeout(this.bootWait); this.bootWait = 0; }
    this.booted = true;
    this.sendStamps();
    this.noteStamps();
    this.composeWorld(false);
    this.on.message({ type: 'photos', all: this.allPhotos() });
  }

  /** Where this window has a water field of any kind, as boxes of it: elsewhere, the low-resolution world shows. */
  fieldBoxes(): { x0: number; x1: number; y0: number; y1: number }[] {
    return this.inWindow().filter((l) => bestWater(l)).map((l) => {
      const a = place(l.m, { x: -l.cell.half, y: -l.cell.half }), b = place(l.m, { x: l.cell.half, y: l.cell.half });
      return { x0: a.x, y0: a.y, x1: b.x, y1: b.y };
    });
  }

  /** The cells in the window with no survey yet: their water from the low-resolution world, as it comes. */
  private askLowWater(): void {
    for (const l of this.inWindow()) {
      if (l.lowAsked || (l.water && !l.waterCoarse)) continue;
      const got = this.hooks.lowWater?.(l.cell);
      if (!got) continue;
      l.lowAsked = true;
      void got.then((w) => {
        if (!w) { l.lowAsked = false; return; }
        l.lowWater = w;
        if (!l.leftAt && this.links.get(l.id) === l && (!l.water || l.waterCoarse)) this.waterChanged(l);
      });
    }
  }

  private downtown: V2 = { x: 0, y: 0 };
  private record(first: boolean): MapRecord {
    const w = this.window;
    if (first) this.downtown = { x: 0, y: 0 };
    const rec = windowRecord(w, this.downtown, 'The world', this.waterRev);
    if (!this.waterNames.has(rec.water)) {
      this.waterNames.add(rec.water);
      registerWater(rec.water, () => windowWater(() => this.window, () => [...this.links.values()].filter((l) => !l.leftAt).map((l) => ({ cell: l.cell, m: l.m, water: bestWater(l) }))));
    }
    return rec;
  }

  private cellInfo(m: CellInfo): void {
    const l = this.links.get(m.id);
    if (!l) return;
    const was = l.state;
    l.state = m.state;
    if (m.water && (!l.water || (l.waterCoarse && !m.water.coarse)) && !l.waterComing) {
      // (between frames: the land stands in as land until it is ready)
      l.waterComing = true;
      const coarse = !!m.water.coarse;
      void terrainWaterLater({ map: m.water.map, outlines: m.water.outlines, sea: m.water.sea }).then((w) => { l.water = w; l.waterCoarse = coarse; l.waterComing = false; this.waterChanged(l); });
    }
    void was;
    if (m.shard && !l.conn) this.connect(l, m.shard);
    this.tryBoot();
  }

  /** New water has arrived for a cell in the window: the same map again, drawn afresh. */
  private waterChanged(l: Link): void {
    if (!this.booted) return;
    const a = place(l.m, { x: -l.cell.half, y: -l.cell.half }), b = place(l.m, { x: l.cell.half, y: l.cell.half });
    this.hooks.water({ x0: a.x, y0: a.y, x1: b.x, y1: b.y });
  }

  private connect(l: Link, shard: string): void {
    l.conn = new Connection(`${this.url.replace(/\/$/, '')}/?shard=${encodeURIComponent(shard)}`, this.token, {
      message: (m) => this.fromCell(l, m),
      vehicles: (m) => this.vehicles(l, m),
      status: () => {},
    });
    if (this.lastView) this.view({ type: 'view', ...this.lastView });
  }

  // ---------------------------------------------------------------- what a cell says
  private fromCell(l: Link, m: FromServer): void {
    switch (m.type) {
      case 'welcome': case 'outlines': case 'energy': return; // (the window's map and the bar are the world line's)
      case 'players': if (l === this.primary()) this.on.message(m); return;
      case 'guests': {
        // (each cell lists the guests it knows of: the browser wants them all, not whichever cell spoke last)
        if (m.all) l.guests = new Set(m.all);
        for (const g of m.add ?? []) l.guests.add(g);
        for (const g of m.remove ?? []) l.guests.delete(g);
        this.on.message({ type: 'guests', all: mergeGuests([...this.links.values()].map((o) => o.guests)) });
        return;
      }
      case 'world': this.cellWorld(l, m); return;
      case 'tick': {
        l.lights = m.lights;
        if (l === this.primary()) this.on.message({ ...m, lights: [...this.links.values()].flatMap((o) => o.lights) });
        return;
      }
      case 'edges': this.cellEdges(l, m); return;
      case 'terrain': {
        if (m.all) { l.terrain = m.all; this.sendTerrain(); this.noteStamps(); }
        for (const s of m.add ?? []) { l.terrain.push(s); this.on.message({ type: 'terrain', add: [this.stamp(l, s)] }); }
        return;
      }
      case 'hills': {
        if (m.all) { l.hills = m.all; this.on.message({ type: 'hills', all: this.allHills() }); this.noteStamps(); }
        for (const s of m.add ?? []) { l.hills.push(s); this.on.message({ type: 'hills', add: [this.stamp(l, s)] }); }
        return;
      }
      case 'foliage': {
        if (m.all) { l.foliage = m.all; this.on.message({ type: 'foliage', all: this.allFoliage() }); this.noteStamps(); }
        for (const s of m.add ?? []) { l.foliage.push(s); this.on.message({ type: 'foliage', add: [this.stamp(l, s)] }); }
        return;
      }
      case 'photos': {
        if (m.all) l.photos = m.all;
        if (m.add) l.photos.push(...m.add);
        if (m.remove) l.photos = l.photos.filter((p) => !m.remove!.includes(p.id));
        this.on.message({ type: 'photos', all: this.allPhotos() });
        return;
      }
      case 'place': { const q = place(l.m, m), i = m.info; this.on.message({ ...m, ...q, info: { ...i, ...(i.line ? { line: this.lineCard(l, i.line) } : {}), ...(i.bridge ? { bridge: { ...i.bridge, seg: up(l.slot, i.bridge.seg) } } : {}) } }); return; }
      case 'where': { const q = place(l.m, m); this.on.message({ ...m, ...q }); return; }
      case 'activity': { if (l === this.primary()) this.on.message({ ...m, ...(m.hot ? { hot: { ...m.hot, ...place(l.m, m.hot) } } : {}) }); return; }
      case 'found': this.on.message({ ...m, players: m.players.map((p) => ({ ...p, cells: p.cells.map((c) => ({ ...c, ...place(l.m, c) })) })) }); return;
      case 'parking': { l.parking = m.miss; this.on.message({ type: 'parking', miss: [...this.links.values()].flatMap((o) => this.upPairs(o, o.parking)) }); return; }
      case 'parked': { l.parked = m.parked; this.on.message({ type: 'parked', parked: [...this.links.values()].flatMap((o) => this.upPairs(o, o.parked)) }); return; }
      case 'rides': { l.rides = m; this.ridesOut(); return; }
      case 'homes': { const h = [...m.homes]; for (let k = 0; k < h.length; k += 3) h[k] = up(l.slot, h[k]); this.on.message({ type: 'homes', homes: h }); return; }
      case 'region': case 'goals': case 'deals': if (l === this.primary()) this.on.message(m); return;
      case 'denied': case 'banned': case 'nocity': if (m.type !== 'nocity') this.on.message(m); return;
      default: this.on.message(m);
    }
  }

  private upPairs(l: Link, pairs: number[]): number[] {
    const out = [...pairs];
    for (let k = 0; k < out.length; k += 2) out[k] = up(l.slot, out[k]);
    return out;
  }

  private ridesOut(): void {
    const rides: number[] = [], more: number[] = [], busy: number[] = [];
    // (a line across a border: its pieces' figures added up, under the number it is shown by)
    const at = new Map<number, number>();
    for (const l of this.links.values()) {
      const r = l.rides;
      if (!r) continue;
      for (let k = 0, j = 0; k + 2 < r.rides.length; k += 3, j++) {
        const id = up(l.slot, r.rides[k]), shown = this.shownAs.get(id) ?? id, x = at.get(shown);
        const m3 = r.more ? r.more.slice(3 * j, 3 * j + 3) : null, b = r.busy?.[j];
        if (x === undefined) {
          at.set(shown, rides.length / 3);
          rides.push(shown, r.rides[k + 1], r.rides[k + 2]);
          if (m3) more.push(...m3);
          if (b !== undefined) busy.push(b);
          continue;
        }
        rides[3 * x + 1] += r.rides[k + 1]; rides[3 * x + 2] += r.rides[k + 2];
        if (m3 && more.length >= 3 * x + 3) { more[3 * x] = Math.max(-1, Math.max(0, more[3 * x]) + Math.max(0, m3[0])); more[3 * x + 1] += m3[1]; more[3 * x + 2] += m3[2]; }
        if (b !== undefined && busy.length > x) busy[x] += b;
      }
    }
    this.on.message({ type: 'rides', rides, more, busy });
  }

  /** A cell's roads and buildings have changed: what that comes to in the merged world. */
  private cellWorld(l: Link, m: Extract<FromServer, { type: 'world' }>): void {
    const firstTime = !l.arrived;
    l.arrived = true;
    this.absorb(l, m, firstTime);
    this.tryBoot();
  }

  private absorb(l: Link, m: Extract<FromServer, { type: 'world' }>, firstTime: boolean): void {
    // (its world whole again, as when its line dropped and came back: what it held and isn't given again is out of view now, or was
    // knocked down meanwhile, and the cell will never say so, as it only tells of what it has sent on this line)
    const dropped: number[] = [];
    if (m.full) {
      const again = new Set(m.add.map((b) => b.id));
      for (const id of l.buildings.keys()) if (!again.has(id)) dropped.push(id);
      l.buildings.clear();
    }
    let netChanged = false, junctionsChanged = false;
    if (m.net) { l.net = m.net; netChanged = true; }
    else if (m.netDelta) {
      // (a revision can be of the junctions alone)
      netChanged = m.netDelta.some((d) => d.nodes.length || d.segs.length || d.nodesGone.length || d.segsGone.length);
      if (netChanged) l.net = applyNetDelta(l.net, m.netDelta);
      if (m.netCheck !== undefined && netCheck(l.net) !== m.netCheck) l.conn?.send({ type: 'resync' });
      for (const d of m.netDelta) if (d.junctions) { l.junctions = applyJunctionDelta(l.junctions, d.junctions); junctionsChanged = true; }
      if (m.junctionCheck !== undefined && junctionCheck(l.junctions) !== m.junctionCheck) l.conn?.send({ type: 'resync' });
    }
    if (netChanged || l.netRaw < 0) { l.netRaw = m.netVersion; l.edgeCount = 0; }
    const razed = new Set(m.razed ?? []), wasTop = l.top;
    const arrived: number[] = [], left: number[] = [];
    if (m.top !== undefined) {
      for (const b of m.add) if (b.id <= wasTop || firstTime) arrived.push(up(l.slot, b.id));
      for (const r of m.remove) if (!razed.has(r)) left.push(up(l.slot, r));
      l.top = m.top;
    }
    for (const r of dropped) left.push(up(l.slot, r));
    for (const r of m.remove) l.buildings.delete(r);
    for (const b of m.add) l.buildings.set(b.id, b);
    const routesChanged = JSON.stringify(m.routes) !== JSON.stringify(l.routes);
    l.routes = m.routes;
    if (m.junctions) l.junctions = m.junctions;
    // (a cell the window has moved on from keeps what it is sent, for if the window comes back: the game is told nothing of it,
    // or buildings sent before the cell heard would stand outside the window until it next moved)
    if (!this.booted || l.leftAt) return;
    if (m.add.length || m.remove.length || dropped.length || netChanged || m.junctions || junctionsChanged || routesChanged) {
      const edits = netChanged && m.netDelta ? this.composedEdits(l, m.netDelta) : null;
      this.on.message({
        type: 'world', full: false, netVersion: netChanged ? ++this.version : this.version,
        add: m.add.map((b) => this.building(l, b)), remove: [...m.remove, ...dropped].map((r) => up(l.slot, r)), routes: this.allRoutes(),
        arrived, left, razed: [...razed].map((r) => up(l.slot, r)), quiet: firstTime,
        ...(edits ? { netDelta: edits, slotted: true } : netChanged ? { net: this.composedNet() } : {}), ...(m.junctions || junctionsChanged || netChanged ? { junctions: this.composedJunctions() } : {}),
      });
    }
  }

  private cellEdges(l: Link, m: Extract<FromServer, { type: 'edges' }>): void {
    if (m.netVersion !== l.netRaw) return;
    l.edges = m;
    l.edgeCount = m.count ?? m.speed.length;
    // (roads of cells that haven't reported yet count as flowing freely)
    let base = 0;
    const idx: number[] = [], speed: number[] = [], cars: number[] = [], who: number[] = [];
    const load = l.edges.load;
    for (const o of this.orderedLinks()) {
      const e = o.edges;
      if (e && o.netRaw === e.netVersion) {
        const list = e.idx ?? e.speed.map((_, k) => k);
        list.forEach((x, k) => { idx.push(base + x); speed.push(e.speed[k]); cars.push(e.cars[k]); who.push(e.who[k]); });
      }
      base += edgeCountOf(o.net);
    }
    this.on.message({ type: 'edges', netVersion: this.version, idx, count: base, speed, cars, towns: l.edges.towns, who, load });
  }

  private orderedLinks(): Link[] {
    return [...this.links.values()].sort((a, b) => a.slot - b.slot);
  }

  // ---------------------------------------------------------------- moved and renumbered
  private building(l: Link, b: Building): Building {
    const q = place(l.m, { x: b.ox, y: b.oy }), dx = q.x - b.ox, dy = q.y - b.oy;
    const a = b.access ? place(l.m, b.access) : null;
    return {
      ...b, id: up(l.slot, b.id), ox: q.x, oy: q.y,
      access: b.access && a ? { ...b.access, seg: up(l.slot, b.access.seg), x: a.x, y: a.y } : null,
      spaces: b.spaces.map((s) => ({ ...s, x: s.x + dx, y: s.y + dy })),
      ...(b.queue ? { queue: b.queue.map((s) => ({ ...s, x: s.x + dx, y: s.y + dy })) } : {}),
    };
  }

  private stamp<T extends { x: number; y: number }>(l: Link, s: T): T { return { ...s, ...place(l.m, s) }; }
  private inWindow(): Link[] { return this.orderedLinks().filter((l) => !l.leftAt); }
  /** A line as the game has it: in the window's metres, by its number in the merged world. */
  private routeOut(l: Link, r: BusRoute): BusRoute {
    return { ...r, id: up(l.slot, r.id), stops: r.stops.map((s) => place(l.m, s)), ...(r.span ? { span: { ...r.span, stops: r.span.stops.map((s) => place(l.m, s)) } } : {}) };
  }
  /** Every piece in view of the line with this key, in order along it. */
  private piecesOf(key: string): { l: Link; r: BusRoute }[] {
    return this.inWindow().flatMap((l) => l.routes.filter((r) => r.span?.key === key).map((r) => ({ l, r }))).sort((a, b) => a.r.span!.part - b.r.span!.part);
  }
  /**
   * Every cell's lines. A line across a border is one line to the game, made of its pieces joined up (lineSpan.ts joinRuns), with
   * all their vehicles, when every piece of it is in view; until then, its pieces as they are.
   */
  private allRoutes(): BusRoute[] {
    const out: BusRoute[] = [], keys = new Set<string>();
    this.shownAs = new Map();
    for (const l of this.inWindow()) for (const r of l.routes) {
      if (!r.span) { out.push(this.routeOut(l, r)); continue; }
      if (keys.has(r.span.key)) continue;
      keys.add(r.span.key);
      const ps = this.piecesOf(r.span.key), first = ps[0], sp = first.r.span!;
      if (ps.length !== sp.parts || ps.some((p, k) => p.r.span!.part !== k)) { for (const p of ps) out.push(this.routeOut(p.l, p.r)); continue; }
      const id = up(first.l.slot, first.r.id);
      for (const p of ps) this.shownAs.set(up(p.l.slot, p.r.id), id);
      const runs = ps.map((p) => (p.r.span!.run ? p.r.stops.slice(0, p.r.span!.run) : p.r.stops).map((s) => place(p.l.m, s)));
      const line = this.routeOut(first.l, first.r), shuttle = !!sp.shuttle && !first.r.rail;
      out.push({ ...line, stops: joinRuns(runs, !shuttle), buses: ps.reduce((m, p) => m + p.r.buses, 0), ...(shuttle ? { shuttle: true } : { shuttle: undefined }) });
    }
    return out;
  }

  /** A line's card from its cell: as the line it is part of, if it goes across a border (all its vehicles, by the number it is shown by). */
  private lineCard(l: Link, i: NonNullable<import('./protocol').PlaceInfo['line']>): NonNullable<import('./protocol').PlaceInfo['line']> {
    const id = up(l.slot, i.id), r = l.routes.find((x) => x.id === i.id), key = r?.span?.key;
    if (!key) return { ...i, id };
    const ps = this.piecesOf(key);
    return { ...i, id: this.shownAs.get(id) ?? id, vehicles: ps.reduce((m, p) => m + p.r.buses, 0) || i.vehicles, max: SHARED_MAX_VEHICLES * Math.max(1, ps.length) };
  }

  /**
   * An edit of a line that goes across a border, or is about to (a stop added in another cell), as the front takes it: the whole
   * line again, in place of the old (a route, `relink`). A vehicle more or fewer goes to one of its pieces. Undefined: send it as
   * it is; a string: why not.
   */
  private lineEdit(cmd: Extract<Command, { t: 'stop' | 'bus' }>): Command | string | undefined {
    const s = splitId(cmd.route), l = this.linkOfSlot(s.slot), r = l?.routes.find((x) => x.id === s.id);
    if (!l || !r) return undefined;
    const span = r.span, M = MODES[modeOf(r)];
    if (!span && !(cmd.t === 'stop' && cmd.add && this.cellNameAt(cmd.p) !== l.id)) return undefined;
    const stops = (span ? span.stops : r.stops).map((p) => place(l.m, p)), shuttle = span ? !!span.shuttle : !!r.shuttle;
    const key = span ? span.key : `${l.id}#${r.id}`;
    const relink = (next: V2[], line: boolean): Command => ({
      t: 'route', stops: next, ...(r.rail ? { rail: true } : r.metro ? { metro: true } : r.tram ? { tram: true } : {}), ...(line && !r.rail ? { shuttle: true } : {}),
      relink: key, was: stops, ...(shuttle ? { wasShuttle: true } : {}), label: { name: r.name, color: r.color },
    });
    if (cmd.t === 'stop') {
      if (cmd.add) {
        if (stops.length >= 24) return `A line can have 24 ${M.stop}s at most.`;
        if (stops.some((q) => Math.hypot(q.x - cmd.p.x, q.y - cmd.p.y) < (r.metro ? 150 : 20))) return `There is already a ${M.stop} of this line here.`;
        return relink(insertStop(stops, cmd.p, shuttle), shuttle);
      }
      const k = stops.reduce((b, q, i) => (Math.hypot(q.x - cmd.p.x, q.y - cmd.p.y) < Math.hypot(stops[b].x - cmd.p.x, stops[b].y - cmd.p.y) ? i : b), 0);
      if (Math.hypot(stops[k].x - cmd.p.x, stops[k].y - cmd.p.y) > 25) return `Tap one of ${r.name}'s ${M.stop}s to remove it (not where it crosses a border).`;
      if (stops.length <= 2) return `A line needs two ${M.stop}s. Discontinue it instead.`;
      return relink(stops.filter((_, i) => i !== k), shuttle);
    }
    if (!span) return undefined;
    if (cmd.act === 'delete') return relink([], shuttle);
    if (cmd.act === 'loop' || cmd.act === 'shuttle') return r.rail ? 'A railway runs as a loop.' : relink(stops, cmd.act === 'shuttle');
    // (one more: on the piece with the fewest; one fewer: off the piece with the most)
    const ps = this.piecesOf(span.key), add = cmd.act === 'add';
    const pick = ps.filter((p) => (add ? p.r.buses < SHARED_MAX_VEHICLES : p.r.buses > 1)).sort((a, b) => (add ? a.r.buses - b.r.buses : b.r.buses - a.r.buses))[0];
    if (!pick) return add ? `${r.name} has as many ${M.many} as it can run.` : `A ${M.line} needs at least one ${M.one} on each side of a border. Discontinue it instead.`;
    return { ...cmd, route: up(pick.l.slot, pick.r.id) };
  }
  private allHills(): HillStamp[] { return this.inWindow().flatMap((l) => l.hills.map((s) => this.stamp(l, s))); }
  private allFoliage(): FoliageStamp[] { return this.inWindow().flatMap((l) => l.foliage.map((s) => this.stamp(l, s))); }
  private allPhotos(): PhotoMeta[] {
    return this.inWindow().flatMap((l) => l.photos.map((p) => {
      const q = place(l.m, p), dx = q.x - p.x, dy = q.y - p.y;
      return { ...p, ...q, cam: { ...p.cam, x: p.cam.x + dx, y: p.cam.y + dy, ...(p.cam.street ? { street: { ...p.cam.street, x: p.cam.street.x + dx, y: p.cam.street.y + dy } } : {}) } };
    }));
  }
  private sendTerrain(): void { this.on.message({ type: 'terrain', all: this.inWindow().flatMap((l) => l.terrain.map((s) => this.stamp(l, s))) }); }

  /**
   * Every cell's roads as one network. The two halves of a road across a border end at the same point of the plane, and
   * here they become one junction: a road that simply carries on.
   */
  private composedNet(): NetSnapshot {
    const nodes: RNode[] = [], segs: RSeg[] = [], ends = new Map<string, number>();
    for (const l of this.inWindow()) {
      const same = (l.same = new Map<number, number>()), borders = (l.borders = new Set<number>());
      for (const n of l.net.nodes) {
        const q = place(l.m, n), id = up(l.slot, n.id);
        if (n.border) {
          borders.add(n.id);
          const k = `${Math.round(q.x * 20)},${Math.round(q.y * 20)},${n.level}`, had = ends.get(k);
          if (had !== undefined) { same.set(n.id, had); continue; }
          ends.set(k, id);
        }
        same.set(n.id, id);
        nodes.push({ ...n, id, x: q.x, y: q.y });
      }
      for (const s of l.net.segs) segs.push(this.placedSeg(l, s, same.get(s.a)!, same.get(s.b)!));
    }
    return { nodes, segs };
  }

  private placedSeg(l: Link, s: RSeg, a: number, b: number): RSeg {
    return {
      ...s, id: up(l.slot, s.id), a, b, c1: place(l.m, s.c1), c2: place(l.m, s.c2),
      ...(s.whole ? { whole: { ...s.whole, c: { p0: place(l.m, s.whole.c.p0), p1: place(l.m, s.whole.c.p1), p2: place(l.m, s.whole.c.p2), p3: place(l.m, s.whole.c.p3) } } } : {}),
    };
  }

  /**
   * A cell's changes to its roads, as changes to the whole (composedNet) in the window's metres and numbers. Null where the whole has
   * to be put together again: a change on the border, where a node may be shared with the next cell, or a cell not in the window.
   */
  private composedEdits(l: Link, steps: NetDelta[]): NetDelta[] | null {
    const same = l.same, borders = l.borders;
    if (!same || !borders || l.leftAt) return null;
    if (steps.some((d) => d.nodes.some((n) => n.border || borders.has(n.id)) || d.nodesGone.some((id) => borders.has(id)))) return null;
    const out: NetDelta[] = [];
    for (const d of steps) {
      for (const id of d.nodesGone) same.delete(id);
      const nodes = d.nodes.map((n) => { const id = up(l.slot, n.id), q = place(l.m, n); same.set(n.id, id); return { ...n, id, x: q.x, y: q.y }; });
      const segs: RSeg[] = [];
      for (const s of d.segs) {
        const a = same.get(s.a), b = same.get(s.b);
        if (a === undefined || b === undefined) return null;
        segs.push(this.placedSeg(l, s, a, b));
      }
      out.push({ nodes, segs, nodesGone: d.nodesGone.map((id) => up(l.slot, id)), segsGone: d.segsGone.map((id) => up(l.slot, id)) });
    }
    return out;
  }

  private composedJunctions(): { nodes: number[]; control: number[]; heads: number[] } {
    const nodes: number[] = [], control: number[] = [], heads: number[] = [];
    for (const l of this.inWindow()) {
      for (const n of l.junctions.nodes) nodes.push(up(l.slot, n));
      control.push(...l.junctions.control);
      const h = l.junctions.heads;
      for (let k = 0; k + 3 < h.length; k += 4) { const q = place(l.m, { x: h[k], y: h[k + 1] }); heads.push(q.x, q.y, h[k + 2], h[k + 3]); }
    }
    return { nodes, control, heads };
  }

  /** Everything again, for the window as it is. `shift`: how far it moved, if that is all it did. */
  private recompose(shift: V2 | null, sameMap = false): void {
    if (!this.welcomed) return;
    const moving = shift && !sameMap;
    // (a new k, or another place altogether: the source is the same object, but what has been worked out from it is not)
    if (!moving) this.waterRev++;
    this.hooks.moved(this.record(false), moving ? shift : null, this.cameraNext);
    this.cameraNext = null;
    // (the stamps have moved with the ground, unless a cell holding some has come or gone)
    const held = this.heldStamps();
    if (!moving || held !== this.stampsOf) this.sendStamps();
    this.stampsOf = held;
    this.composeWorld(!!moving);
    this.fleetsDue = true;
    this.fleetsOut();
    this.on.message({ type: 'photos', all: this.allPhotos() });
  }

  private sendStamps(): void {
    this.sendTerrain();
    this.on.message({ type: 'hills', all: this.allHills() });
    this.on.message({ type: 'foliage', all: this.allFoliage() });
  }

  private stampsOf = '';
  private noteStamps(): void { this.stampsOf = this.heldStamps(); }
  private heldStamps(): string { return this.inWindow().filter((l) => l.terrain.length || l.hills.length || l.foliage.length).map((l) => l.id).join(); }
  private composeWorld(shifted: boolean): void {
    const add = this.inWindow().flatMap((l) => [...l.buildings.values()].map((b) => this.building(l, b)));
    this.on.message({ type: 'world', full: true, netVersion: ++this.version, add, remove: [], routes: this.allRoutes(), net: this.composedNet(), junctions: this.composedJunctions(), quiet: true, shifted });
  }

  // ---------------------------------------------------------------- vehicles
  private vehicles(l: Link, m: VehicleMessage): void {
    l.fleets.forEach((f, k) => {
      if (m.reset) f.clear();
      f.apply(m.moving[k], m.standing[k], m.far[k]);
      f.remove(m.gone);
    });
    this.fleetsDue = true;
    this.fleetsOut();
  }

  /**
   * One buffer per fleet, each cell's vehicles in a stretch of their own. A vehicle has to stay in its slot for the mesh to
   * move it smoothly, so stretches are bigger than they need to be, and only grow when one fills up.
   */
  private fleetsOut(): void {
    if (!this.fleetsDue) return;
    this.fleetsDue = false;
    const list = this.orderedLinks();
    for (let k = 0; k < this.fleetCount; k++) {
      let base = this.fleetBase.get(k);
      let ok = !!base && base.length === list.length + 1;
      if (ok) for (let i = 0; i < list.length; i++) if (list[i].fleets[k].n > base![i + 1] - base![i]) ok = false;
      if (!ok) {
        base = [0];
        for (const l of list) base.push(base[base.length - 1] + Math.max(64, Math.ceil(l.fleets[k].n * 1.5)));
        this.fleetBase.set(k, base);
      }
      const n = base![base!.length - 1];
      let buf = this.fleetBufs[k];
      if (!buf || buf.length !== n * 4) buf = this.fleetBufs[k] = new Float32Array(n * 4);
      // (a slot nobody is using is parked far underground, as in Fleet)
      for (let i = 1; i < n * 4; i += 4) buf[i] = -500;
      list.forEach((l, i) => {
        const f = l.fleets[k], o = base![i] * 4, s = l.m.scale, dx = l.m.dx, dy = l.m.dy, src = f.buf;
        if (l.leftAt) return;
        for (let v = 0; v < f.n; v++) {
          buf[o + v * 4] = src[v * 4] * s + dx;
          buf[o + v * 4 + 1] = src[v * 4 + 1];
          buf[o + v * 4 + 2] = src[v * 4 + 2] * s - dy;
          buf[o + v * 4 + 3] = src[v * 4 + 3];
        }
      });
      this.hooks.fleet(k, buf, n);
    }
  }

  /** The cell a point of the window is in (for the player's own information). */
  whereIs(p: V2): { cell: string; state: CellState } | null {
    const l = this.linkAt(p);
    return l ? { cell: l.id, state: l.state } : null;
  }
  get you_(): string { return this.you; }
  /** What the links are (for tests and figures). */
  linkStates(): { id: string; state: CellState; socket: boolean; roads: number; buildings: number; gone: boolean }[] {
    return [...this.links.values()].map((l) => ({ id: l.id, state: l.state, socket: !!l.conn, roads: l.net.segs.length, buildings: l.buildings.size, gone: !!l.leftAt }));
  }
  static cellNamed = cellNamed;
}

const windowPointIn = (w: PlaneWindow, at: LatLon): V2 => { const q = merc(at); return { x: (q.x - w.x) * w.k, y: (q.y - w.y) * w.k }; };

/** How many road directions the lane graph lists for a network: see Hud.edgeOrder. */
function edgeCountOf(net: NetSnapshot): number {
  let n = 0;
  for (const s of net.segs) {
    if (s.oneWay !== -1) n++;
    if (!ONE_WAY.has(s.type) && s.oneWay !== 1) n++;
  }
  return n;
}
const ONE_WAY = new Set<string>();
export function setOneWayTypes(types: Iterable<string>): void { for (const t of types) ONE_WAY.add(t); }
