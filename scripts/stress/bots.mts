/**
 * A slice of the stress run's players, in one child process (run.mts forks as many of these as it needs, so the bots are never
 * what runs out of CPU). Each bot does what a browser does (online/planeConnection.ts): signs in as a guest from an address of its
 * own, holds the world line (?world) for edits and cells, a socket per built cell it can see (?shard=), and sends where it is
 * looking every 0.4 s. What each does besides depends on its role:
 *
 *   sightseer   pans and zooms; now and then jumps to another cell, or zooms out past the distance cars are sent at
 *   builder     a street (up to 350 m; some curved, some raised) every 10-20 s, zoning beside it, an undo one time in five
 *   zoner       zones a road in view every 8 s, bulldozes something every 20 s (often its own short street)
 *   heavy       every 30 s: a highway with ramps, a road across a cell border, or a blueprint
 *
 * Every edit is timed to its own result on the world line, and to when another bot looking at the place first gets the change.
 * The config comes in STRESS_CFG (JSON); the parent says when to start and stop measuring, and gets a report per bot.
 */
import WebSocket from 'ws';
import { bez, cubicLength, straight, tangent, type Cubic, type V2 } from '../../src/net/geometry';
import type { RNode, RSeg } from '../../src/net/network';
import type { Command } from '../../src/online/commands';
import { cellAt, cellId, cellNamed, cellsOver, cellToPlane, place, placement, planeToCell, planeToWindow, toCell, unplace, windowAt, windowToPlane, type CellPlacement, type PlaneCell, type PlaneWindow } from '../../src/world/plane';

export type Role = 'sightseer' | 'builder' | 'zoner' | 'heavy';
export interface BotsConfig {
  api: string;
  /** This process's bots: global numbers from..to-1, of `total`. */
  from: number; to: number; total: number;
  /** Shares of each role, in the order of ROLES. */
  mix: number[];
  /** The cells the players are spread over (ids); the first is New York's. */
  cells: string[];
  /** Global bot numbers that read their sockets slowly. */
  slow: number[];
  /** All join at once (else five a second across the run). */
  joinSpike: boolean;
  /** The second octet of every bot's address: a new one each step, so the ten-a-minute limit on guests never trips. */
  ipBase: number;
  seed: number;
  /** How far from where its cell's players gather each starts, at most (metres either way). */
  radius: number;
}
export const ROLES: Role[] = ['sightseer', 'builder', 'zoner', 'heavy'];
/** Which role bot i of n has, so a mix comes out right at any size (largest remainder, interleaved). */
export function roleOf(i: number, n: number, mix: number[]): Role {
  const total = mix.reduce((a, b) => a + b, 0) || 1;
  // (the k-th bot's role: the one whose quota up to here is furthest behind)
  const counts = mix.map(() => 0);
  let role = 0;
  for (let k = 0; k <= i; k++) {
    let best = 0, gap = -Infinity;
    mix.forEach((m, r) => { const g = ((k + 1) * m) / total - counts[r]; if (m > 0 && g > gap) { gap = g; best = r; } });
    counts[best]++;
    role = best;
  }
  void n;
  return ROLES[role];
}

const ZONES = ['res-low', 'res-med', 'res-high', 'com-low', 'com-med', 'office', 'industrial'] as const;
const EDIT_TIMEOUT = 10_000;
/** Midtown Manhattan: where New York's players start, give or take a few km. */
const MIDTOWN = { lat: 40.754, lon: -73.984 };

type Kind = 'street' | 'zone' | 'undo' | 'bulldoze' | 'highway' | 'border' | 'blueprint';
interface EditRec { kind: Kind; sendAt: number; ms: number; ok: boolean; lost: boolean; text: string; measured: boolean }
interface Delta { at: number; shard: string; x0: number; x1: number; y0: number; y1: number }
interface Link {
  cell: PlaneCell; id: string; m: CellPlacement; shard?: string; state?: string;
  ws?: WebSocket; open: boolean;
  nodes: Map<number, RNode>; segs: Map<number, RSeg>; buildings: Map<number, V2>;
}
interface Watch { id: string; shard: string; x: number; y: number; sendAt: number; until: number }

const cfg = JSON.parse(process.env.STRESS_CFG ?? '{}') as BotsConfig;
const API = cfg.api.replace(/\/$/, ''), WS = API.replace(/^http/, 'ws');
let measuring = false;
const send = (m: unknown) => process.send?.(m);

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** The type of a message from its first bytes, without parsing it (a whole world can be megabytes). */
const typeOf = (s: string) => /^\{"type":"(\w+)"/.exec(s)?.[1] ?? '?';

class Bot {
  readonly r: () => number;
  readonly role: Role;
  token = '';
  line!: WebSocket;
  lineOpen = false;
  w!: PlaneWindow;
  links = new Map<string, Link>();
  /** The camera, in the window's metres, and half the view's size. */
  cx = 0; cy = 0; hw = 900; hh = 500;
  home: V2 = { x: 0, y: 0 };
  zoomOutUntil = 0;
  t0 = 0; joinMs = -1; joinWorldMs = -1;
  sockets: WebSocket[] = [];
  /** Wire bytes read on sockets that have closed, and on all of them when measuring began. */
  closedBytes = 0; bytesAtStart = 0; bytesAtEnd = 0;
  byType = { vehicles: 0, world: 0, cell: 0, other: 0 };
  msgs = 0;
  edits: EditRec[] = [];
  inflight: { kind: Kind; sendAt: number; pt: V2 | null; timer: ReturnType<typeof setTimeout>; measured: boolean } | null = null;
  unmatched = 0;
  /** Streets this bot built, in the window's metres (their middles), for zoning beside and bulldozing. */
  own: { a: V2; b: V2; mid: V2 }[] = [];
  next: (() => void) | null = null;
  deltas: Delta[] = [];
  watches: Watch[] = [];
  seen: number[] = [];
  unseen = 0;
  errors: Record<string, number> = {};
  timers: ReturnType<typeof setInterval>[] = [];
  stopped = false;
  slow: boolean;
  cellIndex: number;

  constructor(readonly n: number) {
    this.r = rng(cfg.seed * 1000003 + n * 7919 + 13);
    this.role = roleOf(n, cfg.total, cfg.mix);
    this.slow = cfg.slow.includes(n);
    this.cellIndex = n % cfg.cells.length;
  }
  err(k: string): void { this.errors[k] = (this.errors[k] ?? 0) + 1; }

  /** Where this bot starts: near Midtown in New York, near a cell's middle elsewhere; a heavy editor half the time by a border. */
  private startPoint(): { x: number; y: number } {
    const c = cellNamed(cfg.cells[this.cellIndex])!, r = this.r;
    const base = c.row === 0 && c.col === 0 ? toCell(c, MIDTOWN) : { x: 0, y: 0 };
    if (this.role === 'heavy' && this.n % 2 === 0) return cellToPlane(c, { x: base.x + (r() - 0.5) * Math.min(6000, 2 * cfg.radius), y: c.half - 300 - r() * 400 });
    return cellToPlane(c, { x: base.x + (r() - 0.5) * 2 * cfg.radius, y: base.y + (r() - 0.5) * 2 * cfg.radius });
  }

  async start(): Promise<void> {
    this.t0 = Date.now();
    this.token = await this.guest();
    this.moveTo(this.startPoint());
    this.line = this.socket(`${WS}/?world`, (s) => this.fromLine(s));
    this.line.on('open', () => { this.lineOpen = true; this.line.send(JSON.stringify({ type: 'hello', token: this.token, device: `stress${this.n}` })); });
    this.timers.push(setInterval(() => this.look(), 400));
    if (this.slow) this.timers.push(setInterval(() => this.dawdle(), 10_000));
    const act = () => {
      if (this.stopped) return;
      const wait = this.act();
      this.timers.push(setTimeout(act, wait) as unknown as ReturnType<typeof setInterval>);
    };
    this.timers.push(setTimeout(act, 2000 + this.r() * 8000) as unknown as ReturnType<typeof setInterval>);
  }

  private async guest(): Promise<string> {
    const ip = `10.${cfg.ipBase & 255}.${(this.n >> 8) & 255}.${this.n & 255}`;
    for (let k = 0; k < 5; k++) {
      try {
        const r = (await (await fetch(`${API}/api/guest`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: '{}' })).json()) as { ok: boolean; token?: string; error?: string };
        if (r.ok && r.token) return r.token;
        this.err(`guest: ${r.error}`);
      } catch (e) { this.err(`guest: ${(e as Error).message}`); }
      await new Promise((res) => setTimeout(res, 1000));
    }
    throw new Error('could not make a guest');
  }

  private socket(url: string, text: (s: string) => void, link?: Link): WebSocket {
    const ws = new WebSocket(url);
    this.sockets.push(ws);
    ws.on('message', (data, binary) => {
      if (binary) { if (measuring) { this.byType.vehicles += (data as Buffer).length; this.msgs++; } return; }
      const s = String(data), t = typeOf(s);
      if (measuring) { this.msgs++; this.byType[t === 'world' ? 'world' : t === 'cell' || t === 'outlines' ? 'cell' : 'other'] += s.length; }
      if (link && t === 'world') this.world(link, s);
      else text(s);
    });
    ws.on('error', (e) => this.err(`socket: ${e.message}`));
    ws.on('close', (code) => {
      const sock = (ws as unknown as { _socket?: { bytesRead: number } })._socket;
      this.closedBytes += sock?.bytesRead ?? 0;
      this.sockets.splice(this.sockets.indexOf(ws), 1);
      if (!this.stopped && code !== 1000 && code !== 1005) this.err(`closed ${code}`);
      if (!this.stopped && link && link.ws === ws) { link.ws = undefined; link.open = false; }
      if (!this.stopped && ws === this.line) this.err('world line dropped');
    });
    return ws;
  }
  wireBytes(): number {
    let n = this.closedBytes;
    for (const ws of this.sockets) n += (ws as unknown as { _socket?: { bytesRead: number } })._socket?.bytesRead ?? 0;
    return n;
  }

  /** A slow reader: its sockets stop being read for six seconds in ten, as on a poor phone line. */
  private dawdle(): void {
    const socks = this.sockets.map((ws) => (ws as unknown as { _socket?: { pause(): void; resume(): void } })._socket).filter((s) => !!s);
    for (const s of socks) s!.pause();
    setTimeout(() => { for (const s of socks) s!.resume(); }, 6000);
  }

  // ------------------------------------------------------------ the window and the cells in it
  private moveTo(p: { x: number; y: number }): void {
    for (const l of this.links.values()) l.ws?.close(1000);
    this.links.clear();
    this.w = windowAt(p);
    const at = planeToWindow(this.w, p);
    this.cx = at.x; this.cy = at.y; this.home = { ...at };
    for (const c of cellsOver(this.w)) this.links.set(cellId(c), { cell: c, id: cellId(c), m: placement(c, this.w), open: false, nodes: new Map(), segs: new Map(), buildings: new Map() });
    this.watched = '';
    this.watch();
  }
  private watched = '';
  private watch(): void {
    if (!this.lineOpen) return;
    const pad = 2500, ids: string[] = [];
    for (const l of this.links.values()) {
      const a = unplace(l.m, { x: this.cx - this.hw - pad, y: this.cy - this.hh - pad }), b = unplace(l.m, { x: this.cx + this.hw + pad, y: this.cy + this.hh + pad }), h = l.cell.half;
      if (b.x >= -h && a.x <= h && b.y >= -h && a.y <= h) ids.push(l.id);
    }
    const key = ids.join();
    if (key === this.watched) return;
    this.watched = key;
    this.line.send(JSON.stringify({ type: 'cells', ids, ahead: [] }));
  }
  private connect(l: Link): void {
    if (l.ws || !l.shard) return;
    const ws = (l.ws = this.socket(`${WS}/?shard=${encodeURIComponent(l.shard)}`, (s) => this.fromCell(l, s), l));
    // (packed: a world's buildings as the browser takes them, src/online/client.ts; a server from before ignores it)
    ws.on('open', () => { l.open = true; ws.send(JSON.stringify({ type: 'hello', token: this.token, device: `stress${this.n}`, packed: true })); this.sendView(l); });
  }
  private sendView(l: Link): void {
    if (!l.ws || !l.open) return;
    const a = unplace(l.m, { x: this.cx - this.hw, y: this.cy - this.hh }), b = unplace(l.m, { x: this.cx + this.hw, y: this.cy + this.hh }), h = l.cell.half, pad = 300;
    const out = a.x > h + pad || b.x < -h - pad || a.y > h + pad || b.y < -h - pad;
    l.ws.send(JSON.stringify(out ? { type: 'view', x0: null, x1: null, y0: null, y1: null } : { type: 'view', x0: a.x, x1: b.x, y0: a.y, y1: b.y }));
  }

  /** Every 0.4 s: move the camera as this role does, and tell the cells. */
  private look(): void {
    if (this.stopped) return;
    const r = this.r, now = Date.now();
    if (this.role === 'sightseer') {
      if (now < this.zoomOutUntil) { this.hw = 2700; this.hh = 1500; }
      else { this.hw += (r() - 0.5) * 80; this.hw = Math.max(350, Math.min(1600, this.hw)); this.hh = this.hw * 0.56; }
      this.cx += (r() - 0.5) * this.hw * 0.25; this.cy += (r() - 0.5) * this.hw * 0.25;
    } else {
      // (the others hover over where they build)
      this.cx += (this.home.x - this.cx) * 0.2 + (r() - 0.5) * 60; this.cy += (this.home.y - this.cy) * 0.2 + (r() - 0.5) * 60;
      this.hw = 800; this.hh = 450;
    }
    // (stay well inside the window: a browser would move it on past 10 km)
    const lim = 8000;
    if (Math.hypot(this.cx, this.cy) > lim) { const k = lim / Math.hypot(this.cx, this.cy); this.cx *= k; this.cy *= k; }
    for (const l of this.links.values()) this.sendView(l);
    this.watch();
    this.checkWatches(now);
  }

  // ------------------------------------------------------------ what comes in
  private fromLine(s: string): void {
    const m = JSON.parse(s) as { type: string; id?: string; state?: string; shard?: string; ok?: boolean; text?: string };
    if (m.type === 'welcome') { this.watched = ''; this.watch(); return; }
    if (m.type === 'denied' || m.type === 'banned') { this.err(m.type); return; }
    if (m.type === 'cell') {
      const l = this.links.get(m.id!);
      if (!l) return;
      l.state = m.state;
      if (this.joinMs < 0) this.joinMs = Date.now() - this.t0;
      if (m.shard && !l.shard) { l.shard = m.shard; this.connect(l); }
      return;
    }
    if (m.type === 'result') this.result(!!m.ok, String(m.text ?? ''));
  }
  private fromCell(l: Link, s: string): void {
    if (typeOf(s) === 'welcome' && this.joinMs < 0) this.joinMs = Date.now() - this.t0;
  }
  /** Keeps the roads and buildings (for those who need them), and notes where the roads changed (for the seen-by-others timing). */
  private world(l: Link, s: string): void {
    const full = s.startsWith('{"type":"world","full":true');
    if (full && this.joinWorldMs < 0) this.joinWorldMs = Date.now() - this.t0;
    const keep = this.role === 'zoner' || this.role === 'heavy';
    if (full && !keep) return; // (a whole world: megabytes nobody here needs)
    const m = JSON.parse(s) as { full: boolean; add?: { id: number; ox: number; oy: number; vx: number; vy: number }[]; lots?: { id: number; f: number[] }[]; remove?: number[]; net?: { nodes: RNode[]; segs: RSeg[] }; netDelta?: { nodes: RNode[]; segs: RSeg[]; nodesGone: number[]; segsGone: number[] }[] };
    if (keep) {
      if (m.full) l.buildings.clear();
      for (const b of m.add ?? []) l.buildings.set(b.id, { x: b.ox + b.vx * 10, y: b.oy + b.vy * 10 });
      // (packed, savePack.ts: f is [ox, oy, ux, uy, vx, vy, w, d], positions in centimetres)
      for (const b of m.lots ?? []) l.buildings.set(b.id, { x: b.f[0] / 100 + b.f[4] * 10, y: b.f[1] / 100 + b.f[5] * 10 });
      for (const id of m.remove ?? []) l.buildings.delete(id);
      if (m.net) { l.nodes = new Map(m.net.nodes.map((n) => [n.id, n])); l.segs = new Map(m.net.segs.map((g) => [g.id, g])); }
    }
    if (!m.netDelta?.length || !l.shard) return;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const grow = (p: V2) => { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); };
    for (const d of m.netDelta) {
      for (const n of d.nodes ?? []) { grow(n); if (keep) l.nodes.set(n.id, n); }
      for (const g of d.segs ?? []) { grow(g.c1); grow(g.c2); if (keep) l.segs.set(g.id, g); }
      if (keep) { for (const id of d.nodesGone ?? []) l.nodes.delete(id); for (const id of d.segsGone ?? []) l.segs.delete(id); }
    }
    if (x0 === Infinity) return;
    const now = Date.now();
    this.deltas.push({ at: now, shard: l.shard, x0, x1, y0, y1 });
    while (this.deltas.length && now - this.deltas[0].at > 15_000) this.deltas.shift();
    this.checkWatches(now);
  }

  // ------------------------------------------------------------ seen by others
  /** Another bot's edit was accepted: if it is in this bot's view, time how long until this bot's picture has it. */
  others(e: { id: string; bot: number; shard: string; x: number; y: number; sendAt: number }): void {
    if (e.bot === this.n || this.stopped) return;
    const l = [...this.links.values()].find((k) => k.shard === e.shard);
    if (!l?.open) return;
    const a = unplace(l.m, { x: this.cx - this.hw, y: this.cy - this.hh }), b = unplace(l.m, { x: this.cx + this.hw, y: this.cy + this.hh });
    if (e.x < a.x - 300 || e.x > b.x + 300 || e.y < a.y - 300 || e.y > b.y + 300) return;
    this.watches.push({ ...e, until: e.sendAt + EDIT_TIMEOUT });
    this.checkWatches(Date.now());
  }
  private checkWatches(now: number): void {
    if (!this.watches.length) return;
    this.watches = this.watches.filter((wt) => {
      const pad = 80, d = this.deltas.find((x) => x.shard === wt.shard && x.at >= wt.sendAt && wt.x >= x.x0 - pad && wt.x <= x.x1 + pad && wt.y >= x.y0 - pad && wt.y <= x.y1 + pad);
      if (d) { if (measuring) this.seen.push(d.at - wt.sendAt); return false; }
      if (now > wt.until) { if (measuring) this.unseen++; return false; }
      return true;
    });
  }

  // ------------------------------------------------------------ edits
  private edit(kind: Kind, cmd: Command | null, pt: V2 | null): boolean {
    if (this.inflight || !this.lineOpen) return false;
    const sendAt = Date.now(), measured = measuring;
    this.inflight = { kind, sendAt, pt, measured, timer: setTimeout(() => {
      // (no answer in ten seconds: lost)
      this.edits.push({ kind, sendAt, ms: EDIT_TIMEOUT, ok: false, lost: true, text: 'lost', measured });
      this.inflight = null;
    }, EDIT_TIMEOUT) };
    this.line.send(JSON.stringify(cmd ? { type: 'edit', wx: this.w.x, wy: this.w.y, wk: this.w.k, cmd } : { type: 'editUndo' }));
    return true;
  }
  private result(ok: boolean, text: string): void {
    const f = this.inflight;
    if (!f) { this.unmatched++; return; }
    clearTimeout(f.timer);
    this.inflight = null;
    const now = Date.now();
    this.edits.push({ kind: f.kind, sendAt: f.sendAt, ms: now - f.sendAt, ok, lost: false, text: ok ? '' : text.replace(/\d+(\.\d+)?/g, 'N').slice(0, 90), measured: f.measured });
    if (ok && f.pt) {
      const p = windowToPlane(this.w, f.pt), c = cellAt(p), id = cellId(c), q = planeToCell(c, p);
      send({ t: 'edit', id: `${this.n}-${this.edits.length}`, bot: this.n, shard: this.links.get(id)?.shard ?? id, x: q.x, y: q.y, sendAt: f.sendAt });
    }
    if (ok && this.pending) { const p = this.pending; this.pending = null; p(); }
  }
  private pending: (() => void) | null = null;

  /** One thing this role does; returns how long until the next. */
  private act(): number {
    const r = this.r;
    switch (this.role) {
      case 'sightseer': {
        if (r() < 0.3) {
          if (cfg.cells.length > 1 && r() < 0.5) { this.cellIndex = Math.floor(r() * cfg.cells.length); this.moveTo(this.startPoint()); }
          else this.zoomOutUntil = Date.now() + 10_000 + r() * 10_000;
        }
        return 30_000 + r() * 30_000;
      }
      case 'builder': {
        if (this.own.length && r() < 0.2) { this.edit('undo', null, null); this.own.pop(); return 10_000 + r() * 10_000; }
        const s = this.street(this.home, 150 + r() * 200, r() < 0.3, r() < 0.1 ? 1 : 0);
        if (this.edit('street', s.cmd, s.mid)) {
          this.pending = () => { this.own.push(s.piece); if (r() < 0.6) this.timers.push(setTimeout(() => this.zoneBeside(s.piece), 1500) as unknown as ReturnType<typeof setInterval>); };
        }
        return 10_000 + r() * 10_000;
      }
      case 'zoner': {
        this.ticks++;
        if (this.ticks % 8 === 0) {
          // (a short street of its own now and then, so there is something it may bulldoze)
          const s = this.street(this.home, 100 + r() * 100, false, 0);
          if (this.edit('street', s.cmd, s.mid)) this.pending = () => { this.own.push(s.piece); };
        } else if (this.ticks % 3 === 0) {
          const l = this.primary(), b = l ? [...l.buildings.values()] : [];
          const ownPick = this.own.length && r() < 0.5, i = ownPick ? Math.floor(r() * this.own.length) : -1;
          const p = ownPick ? this.own[i].mid : b.length ? place(l!.m, b[Math.floor(r() * b.length)]) : this.segPoint(0);
          if (p && this.edit('bulldoze', { t: 'bulldoze', p }, null) && ownPick) this.own.splice(i, 1);
        } else {
          const p = this.segPoint(12);
          if (p) this.edit('zone', { t: 'zone', p, zone: ZONES[Math.floor(r() * ZONES.length)] }, p);
        }
        return 6000 + r() * 4000; // (zone every ~8 s between the others, bulldoze every ~24 s, a street every ~64 s)
      }
      case 'heavy': {
        const k = this.ticks++ % 3;
        if (k === 0) this.highway();
        else if (k === 1) this.border();
        else this.blueprint();
        return 25_000 + r() * 10_000;
      }
    }
  }
  private ticks = 0;

  private street(near: V2, len: number, curve: boolean, level: number): { cmd: Command; mid: V2; piece: { a: V2; b: V2; mid: V2 } } {
    const r = this.r, ang = r() * Math.PI * 2;
    const a = { x: near.x + (r() - 0.5) * 800, y: near.y + (r() - 0.5) * 800 }, b = { x: a.x + Math.cos(ang) * len, y: a.y + Math.sin(ang) * len };
    let c: Cubic = straight(a, b);
    if (curve) { const off = (r() - 0.5) * 100, nx = -Math.sin(ang) * off, ny = Math.cos(ang) * off; c = { ...c, p1: { x: c.p1.x + nx, y: c.p1.y + ny }, p2: { x: c.p2.x + nx, y: c.p2.y + ny } }; }
    while (cubicLength(c) > 350) { const k = 0.95; c = { p0: c.p0, p1: lerp(c.p0, c.p1, k), p2: lerp(c.p0, c.p2, k), p3: lerp(c.p0, c.p3, k) }; }
    const mid = bez(c, 0.5);
    return { cmd: { t: 'road', c, type: 'street', level, bridge: 'auto' }, mid, piece: { a: c.p0, b: c.p3, mid } };
  }
  private zoneBeside(p: { a: V2; b: V2; mid: V2 }): void {
    const dx = p.b.x - p.a.x, dy = p.b.y - p.a.y, d = Math.hypot(dx, dy) || 1, side = this.r() < 0.5 ? 1 : -1;
    const at = { x: p.mid.x - (dy / d) * 12 * side, y: p.mid.y + (dx / d) * 12 * side };
    this.edit('zone', { t: 'zone', p: at, zone: ZONES[Math.floor(this.r() * ZONES.length)] }, at);
  }
  /** The link under the camera. */
  private primary(): Link | undefined {
    const c = cellAt(windowToPlane(this.w, { x: this.cx, y: this.cy }));
    return this.links.get(cellId(c));
  }
  /** A point beside (off: metres to the side) a road in view, in the window's metres. */
  private segPoint(off: number): V2 | null {
    const l = this.primary();
    if (!l || !l.segs.size) return null;
    const segs = [...l.segs.values()];
    for (let k = 0; k < 8; k++) {
      const g = segs[Math.floor(this.r() * segs.length)], a = l.nodes.get(g.a), b = l.nodes.get(g.b);
      if (!a || !b || a.level !== 0) continue;
      const c: Cubic = { p0: a, p1: g.c1, p2: g.c2, p3: b }, m = bez(c, 0.5), t = tangent(c, 0.5);
      const p = place(l.m, { x: m.x - t.y * off, y: m.y + t.x * off });
      if (Math.abs(p.x - this.cx) < this.hw && Math.abs(p.y - this.cy) < this.hh) return p;
    }
    return null;
  }
  private highway(): void {
    const r = this.r, pieces = 3 + Math.floor(r() * 2);
    let ang = r() * Math.PI * 2, at = { x: this.home.x + (r() - 0.5) * 1500, y: this.home.y + (r() - 0.5) * 1500 };
    const cs: Cubic[] = [];
    for (let k = 0; k < pieces; k++) { ang += (r() - 0.5) * 0.3; const b = { x: at.x + Math.cos(ang) * 340, y: at.y + Math.sin(ang) * 340 }; cs.push(straight(at, b)); at = b; }
    this.edit('highway', { t: 'road', c: cs[0], then: cs.slice(1), type: 'highway', level: 0, bridge: 'auto', ramps: 'ramps' }, bez(cs[0], 0.5));
  }
  /** A road across the border of the cell the bot is near (one edit in two worlds: prepared in both, then committed). */
  private border(): void {
    const c = cellAt(windowToPlane(this.w, this.home)), q = planeToCell(c, windowToPlane(this.w, this.home)), r = this.r;
    const yb = q.y > 0 ? c.half : -c.half, x = q.x + (r() - 0.5) * 600;
    const a = planeToWindow(this.w, cellToPlane(c, { x, y: yb - Math.sign(yb) * 200 })), b = planeToWindow(this.w, cellToPlane(c, { x: x + (r() - 0.5) * 100, y: yb + Math.sign(yb) * 120 }));
    if (Math.abs(q.y) < c.half - 3000) { // (not near a border: an ordinary avenue instead)
      const s = this.street(this.home, 340, false, 0);
      this.edit('street', { ...(s.cmd as Extract<Command, { t: 'road' }>), type: 'avenue' }, s.mid);
      return;
    }
    this.edit('border', { t: 'road', c: straight(a, b), type: 'street', level: 0, bridge: 'auto' }, a);
  }
  private blueprint(): void {
    const r = this.r, o = { x: this.home.x + (r() - 0.5) * 2000, y: this.home.y + (r() - 0.5) * 2000 }, items: Command[] = [];
    for (let k = 0; k < 3; k++) {
      items.push({ t: 'road', c: straight({ x: o.x, y: o.y + k * 100 }, { x: o.x + 200, y: o.y + k * 100 }), type: 'street', level: 0, bridge: 'auto' });
      items.push({ t: 'road', c: straight({ x: o.x + k * 100, y: o.y }, { x: o.x + k * 100, y: o.y + 200 }), type: 'street', level: 0, bridge: 'auto' });
    }
    for (let k = 0; k < 4; k++) items.push({ t: 'zone', p: { x: o.x + 50 + (k % 2) * 100, y: o.y + 12 + Math.floor(k / 2) * 100 }, zone: ZONES[Math.floor(r() * ZONES.length)] });
    this.edit('blueprint', { t: 'blueprint', items }, { x: o.x + 100, y: o.y + 100 });
  }

  // ------------------------------------------------------------ measuring
  beginMeasure(): void { this.bytesAtStart = this.wireBytes(); }
  endMeasure(): void { this.bytesAtEnd = this.wireBytes(); }
  stop(): void {
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
    for (const ws of [...this.sockets]) ws.close(1000);
  }
  report(seconds: number) {
    const per = (n: number) => +(n / seconds / 1024).toFixed(2);
    return {
      n: this.n, role: this.role, slow: this.slow, joinMs: this.joinMs, joinWorldMs: this.joinWorldMs,
      wireKBps: per(this.bytesAtEnd - this.bytesAtStart),
      KBps: { vehicles: per(this.byType.vehicles), world: per(this.byType.world), cell: per(this.byType.cell), other: per(this.byType.other) },
      msgs: this.msgs, edits: this.edits.filter((e) => e.measured), seen: this.seen, unseen: this.unseen, unmatched: this.unmatched, errors: this.errors,
    };
  }
}
const lerp = (a: V2, b: V2, t: number): V2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

// ------------------------------------------------------------ the process
const bots: Bot[] = [];
let measureAt = 0, cpuAt = process.cpuUsage();
process.on('message', (m: { t: string; [k: string]: unknown }) => {
  if (m.t === 'edit') { for (const b of bots) b.others(m as unknown as Parameters<Bot['others']>[0]); return; }
  if (m.t === 'measure') { measuring = true; measureAt = Date.now(); cpuAt = process.cpuUsage(); for (const b of bots) b.beginMeasure(); return; }
  if (m.t === 'end') {
    measuring = false;
    const secs = (Date.now() - measureAt) / 1000, cpu = process.cpuUsage(cpuAt);
    for (const b of bots) b.endMeasure();
    for (const b of bots) b.stop();
    send({ t: 'report', from: cfg.from, cpuPct: +(((cpu.user + cpu.system) / 1000 / (secs * 1000)) * 100).toFixed(1), rssMb: Math.round(process.memoryUsage().rss / 1e6), bots: bots.map((b) => b.report(secs)) });
    setTimeout(() => process.exit(0), 500);
  }
});

const starts: Promise<void>[] = [];
for (let n = cfg.from; n < cfg.to; n++) {
  const b = new Bot(n);
  bots.push(b);
  // (five a second across the whole run, or all at once spread over a few seconds)
  const delay = cfg.joinSpike ? (n * 10_000) / cfg.total : n * 200;
  starts.push(new Promise<void>((res) => setTimeout(() => { b.start().then(res, (e: Error) => { b.err(`start: ${e.message}`); res(); }); }, delay)));
}
await Promise.all(starts);
// (joined: each has heard what its cell is, or given up after 30 s)
const t0 = Date.now();
while (Date.now() - t0 < 30_000 && bots.some((b) => b.joinMs < 0 && !Object.keys(b.errors).some((k) => k.startsWith('start')))) await new Promise((r) => setTimeout(r, 200));
send({ t: 'joined', from: cfg.from, n: bots.length, joined: bots.filter((b) => b.joinMs >= 0).length });
