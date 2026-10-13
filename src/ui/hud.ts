import { ZONE_ORDER, ZONES, type ZoneId } from '../world/zoning';
import { BRIDGES, type BridgeStyle } from '../net/bridges';
import { bridgeCost } from '../world/economy';
import { JUNCTION_TOOLS, type JunctionTool, type Tools, type ToolId } from '../input/tools';
import { ROAD_TYPES, type RoadTypeId } from '../net/roadTypes';
import type { SimStats } from '../sim/traffic';
import type { JunctionInfo } from '../sim/report';
import { KINDS, type BuildingKind } from '../world/buildings';
import { INTERCHANGES, type InterchangeKind } from '../world/interchange';
import type { World } from '../world/world';
import { fmt, net as ledgerNet, RATES, type Ledger } from '../world/economy';
import { CAREER } from '../world/career';
import { checkMovements } from '../net/movements';
import { BANDS, UTILITIES, type Utility } from '../world/living';
import { MONEY } from '../world/plots';
import { flowNet, perRealHour } from '../world/treasury';
import type { Money } from '../online/protocol';
import { placeCost } from '../online/commands';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function clockLabel(t: number): string {
  const day = Math.floor(t / 86400);
  const s = t - day * 86400;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return `${DAYS[day % 7]} ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** HTML overlay: top bar, tool palette, stats, inspector, performance panel. */
export class Hud {
  private toastTimer = 0;
  stats: SimStats | null = null;
  occupancy: Int32Array | null = null;
  edgeRatio: Float32Array | null = null;
  edgeVol: Float32Array | null = null;
  jDelay: Float32Array | null = null;
  jQueue: Float32Array | null = null;
  private junctions: JunctionInfo | null = null;
  private jIndex = new Map<number, number>();

  lineRides = new Map<number, number>();
  /** Result of the last "check interchange" (shown while that road stays selected). */
  private movementCheck: ReturnType<typeof checkMovements> | null = null;
  private checkedSeg = -1;

  private routeAction(id: number, act: string): void {
    const w = this.world, r = w.routes.find((x) => x.id === id);
    if (!r) return;
    if (this.tools.remote) { this.tools.remote({ t: 'bus', route: id, act: act as 'add' | 'remove' | 'delete' }); return; }
    if (act === 'add') {
      const err = w.economy.trySpend(RATES.bus, 'construction');
      if (err) { this.onMessage(err, true); return; }
      r.buses++;
    } else if (act === 'remove') {
      if (r.buses <= 1) return;
      r.buses--;
    } else if (act === 'delete') {
      w.removeRoute(id);
      this.tools.selected = null;
      this.onInfo(null);
      this.onMessage(`${r.name} discontinued. The highway lobby sends its regards.`);
    }
    w.commit();
  }

  setJunctions(info: JunctionInfo): void {
    this.junctions = info;
    this.jIndex = new Map(Array.from(info.nodes, (n, i) => [n, i]));
  }

  constructor(private readonly world: World, private readonly tools: Tools, private readonly setSpeed: (s: number) => void, private readonly toggleOverlay: () => string | null) {
    this.buildPalette();
    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) => b.addEventListener('click', () => this.speed(+b.dataset.speed!)));
    $('overlayBtn').addEventListener('click', () => this.nextView());
    $('helpBtn').addEventListener('click', () => $('help').classList.toggle('open'));
    $('cashBtn').addEventListener('click', () => { $('ledger').classList.toggle('hidden'); this.renderLedger(); });
    $('newGameBtn').addEventListener('click', () => this.newGameMenu());
    $('undoBtn').addEventListener('click', () => this.undo?.(false));
    $('rotL').addEventListener('click', () => this.tools.rotateView(1));
    $('rotR').addEventListener('click', () => this.tools.rotateView(-1));
    $('redoBtn').addEventListener('click', () => this.undo?.(true));
    $('modal').addEventListener('change', (e) => {
      const input = e.target as HTMLInputElement;
      if (input.id === 'importFile' && input.files?.[0]) this.importGame?.(input.files[0]);
    });
    $('modal').addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t.id === 'modal') { $('modal').classList.add('hidden'); return; }
      const b = t.closest<HTMLElement>('[data-mode]');
      if (b) location.search = `?mode=${b.dataset.mode}`;
      const ld = t.closest<HTMLElement>('[data-load]');
      if (ld) location.search = `?load=${ld.dataset.load}`;
      if (t.closest('[data-save]')) this.saveGame?.('manual').then(() => { this.onMessage('Game saved in this browser.'); this.newGameMenu(); }, (err) => this.onMessage(`Save failed: ${err}`, true));
      if (t.closest('[data-export]')) this.exportGame?.();
      if (t.closest('[data-unlimited]')) {
        const e = this.world.economy;
        e.unlimited = !e.unlimited;
        this.onMessage(e.unlimited ? 'Unlimited money: build whatever you like.' : `Back on a budget: $${fmt(e.cash)} in the treasury.`);
        void this.newGameMenu();
      }
      if (t.closest('[data-leave]')) location.search = '';
      if (t.closest('[data-signout]')) this.signOut?.();
      if (t.closest('[data-close]')) $('modal').classList.add('hidden');
    });
    $('deals').addEventListener('pointerdown', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-deal]');
      if (!b) return;
      if (b.dataset.act === 'governor') {
        const err = this.world.career?.overrideProtest(this.world.economy.clock);
        this.onMessage(err ?? 'The governor made a call. The protesters have been "relocated".', !!err);
        this.lastDeals = null;
        return;
      }
      const id = +b.dataset.deal!, g = this.world.growth, act = b.dataset.act;
      if (this.tools.remote && (act === 'accept' || act === 'decline')) this.tools.remote({ t: 'deal', id, act });
      else if (act === 'accept') { g.accept(id); this.onMessage('Deal signed. Now hold up your end.'); }
      else if (act === 'decline') g.decline(id);
      else {
        const d = g.deals.find((x) => x.id === id);
        if (d) {
          this.showAt?.(d.at);
          const road = d.need.type === 'lanes' ? g.dealRoad(d) : [];
          this.tools.highlight = { segs: road.map((s) => s.id), at: d.at, text: d.need.type === 'lanes' ? `Widen to ${d.need.lanes} lanes each way` : 'Needs a highway ramp nearby' };
          this.tools.refresh();
        }
      }
      this.lastDeals = null;
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === ' ') { e.preventDefault(); this.speed(this.currentSpeed ? 0 : this.lastSpeed); }
      if (e.key.toLowerCase() === 'v') this.nextView();
      if (e.key.toLowerCase() === 'z' && !e.ctrlKey && !e.metaKey) { this.zoneView = !this.zoneView; this.onMessage(this.zoneView ? 'Zone view on (Z)' : 'Zone view off'); }
    });
    // Junction control buttons in the inspector (pointerdown: the panel re-renders while the sim runs).
    $('inspector').addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('[data-check]') && this.tools.selectedAt) {
        this.movementCheck = checkMovements(this.world.net.snapshot(), this.tools.selectedAt, 500);
        this.lastInfo = '';
        return;
      }
      const rb = (e.target as HTMLElement).closest<HTMLElement>('[data-bus]');
      const rid = this.tools.selected?.route;
      if (rb && rid !== undefined) { this.routeAction(rid, rb.dataset.bus!); return; }
      const bs = (e.target as HTMLElement).closest<HTMLElement>('[data-bridge]');
      const sid = this.tools.selected?.seg;
      if (bs && sid !== undefined) { this.restyle(sid, bs.dataset.bridge as BridgeStyle); return; }
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-control]');
      const node = this.tools.selected?.node;
      if (!b || node === undefined) return;
      const j = this.world.net.nodes.get(node);
      if (j) this.tools.applyJunction(j, b.dataset.control as JunctionTool);
    });
    this.speed(1);
    this.onToolChange();
  }

  /** Online: who else is in the region. */
  setPlayers(players: { id: string; name: string; online: boolean; plots: number }[], me: string): void {
    const el = $('players');
    el.classList.remove('hidden');
    const on = players.filter((p) => p.online);
    el.innerHTML = `<h4>${on.length} online</h4>` + players.filter((p) => p.online || p.plots).sort((a, b) => Number(b.online) - Number(a.online) || b.plots - a.plots).slice(0, 12)
      .map((p) => `<div class="row${p.online ? '' : ' away'}"><span>${p.name.replace(/[<>&]/g, '')}${p.id === me ? ' (you)' : ''}</span><b>${p.plots} plot${p.plots === 1 ? '' : 's'}</b></div>`).join('')
      + `<div class="me"><span>Signed in as <b>${(players.find((p) => p.id === me)?.name ?? '').replace(/[<>&]/g, '')}</b></span><button id="signOutBtn">Sign out</button></div>`;
    document.getElementById('signOutBtn')?.addEventListener('click', () => this.signOut?.());
  }

  /** Online: sign out of the account (set by the session). */
  signOut: (() => void) | null = null;

  /** Cycle the map view: plain, traffic, pollution. */
  private nextView(): void {
    const v = this.toggleOverlay();
    $('overlayBtn').classList.toggle('on', !!v);
    $('overlayBtn').textContent = v ? `${v} view` : 'Map views';
  }

  private currentSpeed = 1;
  private lastSpeed = 1;

  private speed(s: number): void {
    if (s) this.lastSpeed = s;
    this.currentSpeed = s;
    this.setSpeed(s);
    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) => b.classList.toggle('on', +b.dataset.speed! === s));
  }

  private buildPalette(): void {
    const roads = $('roadTools');
    for (const t of Object.values(ROAD_TYPES)) {
      if (t.hidden) continue;
      const b = document.createElement('button');
      b.dataset.road = t.id;
      b.title = t.blurb;
      b.innerHTML = `<i class="sw road-${t.id}"></i>${t.name}`;
      b.addEventListener('click', () => this.tools.setRoadType(t.id as RoadTypeId));
      roads.appendChild(b);
    }
    const places = $('placeTools');
    const add = (id: ToolId, label: string, title: string) => {
      const b = document.createElement('button');
      b.dataset.tool = id;
      b.title = title;
      b.textContent = label;
      b.addEventListener('click', () => this.tools.setTool(id));
      places.appendChild(b);
    };
    const it = $('ixTools');
    for (const [id, t] of Object.entries(INTERCHANGES)) {
      const b = document.createElement('button');
      b.dataset.ix = id;
      b.title = t.blurb;
      b.textContent = t.name;
      b.addEventListener('click', () => this.tools.setInterchange(id as InterchangeKind));
      it.appendChild(b);
    }
    const bt = document.createElement('button');
    bt.dataset.tool = 'busRoute';
    bt.title = 'Click stops along roads, then the first stop again to close the loop';
    bt.textContent = 'Bus route';
    bt.addEventListener('click', () => this.tools.setTool('busRoute'));
    $('transitTools').appendChild(bt);
    const jt = $('junctionTools');
    for (const [id, t] of Object.entries(JUNCTION_TOOLS)) {
      const b = document.createElement('button');
      b.dataset.tool = id;
      b.title = t.title;
      b.textContent = t.label;
      b.addEventListener('click', () => this.tools.setTool(id as ToolId));
      jt.appendChild(b);
    }
    // Zoning: paint road frontage; the city decides what gets built there.
    const zt = $('zoneTools');
    const zb = (z: ZoneId | 'none', label: string, color: string, title: string) => {
      const b = document.createElement('button');
      b.dataset.zone = z;
      b.title = title;
      b.innerHTML = `<i class="sw" style="background:${color}"></i>${label}`;
      b.addEventListener('click', () => this.tools.setZoneTool(z));
      zt.appendChild(b);
    };
    for (const z of ZONE_ORDER) zb(z, ZONES[z].name, ZONES[z].color, ZONES[z].blurb);
    zb('none', 'Unzone', '#ffffff', 'Clear zoning (existing buildings stay)');
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = 'Click or drag along a road. Near the middle zones both sides. Z shows zones.';
    zt.appendChild(hint);
    // Utilities (the shared region only): public works the city pays for.
    for (const k of ['power', 'waterworks', 'landfill'] as BuildingKind[]) {
      const b = document.createElement('button');
      b.dataset.tool = k;
      b.title = `$${fmt(KINDS[k].cost)} to build, $${fmt(RATES.utility[k] ?? 0)} a day to run. ${k === 'waterworks' ? 'Clean.' : 'Pollutes: mind which way the wind blows (east).'}`;
      b.textContent = KINDS[k].name;
      $('utilityTools').appendChild(b);
    }
    add('subdivide', 'Subdivision', 'Click a road to line both sides with houses (and zone it low-density residential)');
    // Placing buildings by hand is still possible, tucked away (sandbox).
    const det = document.createElement('details');
    det.className = 'place';
    det.innerHTML = '<summary>Place directly</summary>';
    const inner = document.createElement('div');
    inner.className = 'list';
    det.appendChild(inner);
    $('placeTools').appendChild(det);
    for (const k of ['megamart', 'office', 'smalloffice', 'strip', 'shops', 'burger', 'gas', 'warehouse', 'factory'] as BuildingKind[]) {
      const b = document.createElement('button');
      b.dataset.tool = k;
      b.title = `${KINDS[k].jobs} jobs. Free in a sandbox; online, $${fmt(placeCost(k))} to bring it in ahead of demand.`;
      b.textContent = KINDS[k].name;
      b.addEventListener('click', () => this.tools.setTool(k));
      inner.appendChild(b);
    }
    document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => {
      if (b.closest('#placeTools') || b.closest('#junctionTools') || b.closest('#transitTools')) return;
      b.addEventListener('click', () => this.tools.setTool(b.dataset.tool as ToolId));
    });
  }

  onToolChange = () => {
    const t = this.tools;
    document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t.tool));
    document.querySelectorAll<HTMLButtonElement>('[data-road]').forEach((b) => b.classList.toggle('on', t.tool === 'road' && b.dataset.road === t.roadType));
    document.querySelectorAll<HTMLButtonElement>('[data-ix]').forEach((b) => b.classList.toggle('on', t.tool === 'interchange' && b.dataset.ix === t.ixKind));
    document.querySelectorAll<HTMLButtonElement>('[data-zone]').forEach((b) => b.classList.toggle('on', t.tool === 'zone' && b.dataset.zone === t.zoneType));
    $('roadOpts').classList.toggle('hidden', t.tool !== 'road');
    $('curveBtn').classList.toggle('on', t.curve);
    $('levelLabel').textContent = t.level < 0 ? 'Tunnel' : ['Ground', 'Elevated', 'High'][t.level];
    $('bridgeLabel').textContent = t.bridge === 'auto' ? 'Auto' : BRIDGES[t.bridge].name;
  };

  bindRoadOpts(): void {
    $('curveBtn').addEventListener('click', () => { this.tools.curve = !this.tools.curve; this.onToolChange(); });
    $('levelUp').addEventListener('click', () => { this.tools.level = Math.min(2, this.tools.level + 1); this.onToolChange(); });
    $('levelDown').addEventListener('click', () => { this.tools.level = Math.max(-1, this.tools.level - 1); this.onToolChange(); });
    $('bridgeBtn').addEventListener('click', () => this.tools.cycleBridge());
  }

  onMessage = (text: string, error = false) => {
    const t = $('toast');
    t.textContent = text;
    t.className = `show${error ? ' error' : ''}`;
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => { t.className = ''; this.nextNews(); }, error ? 2600 : 3200);
  };

  /** City news (growth, deals) queue up instead of overwriting each other. */
  private newsQueue: string[] = [];
  news(text: string): void {
    this.newsQueue.push(text);
    if (!$('toast').classList.contains('show')) this.nextNews();
  }
  private nextNews(): void {
    const n = this.newsQueue.shift();
    if (n) this.onMessage(n);
  }

  /** Pan the camera to a point (set by main). */
  showAt: ((p: { x: number; y: number }) => void) | null = null;
  private lastDeals: string | null = null;

  /** Set by main: persistence hooks. */
  saveGame: ((slot: string) => Promise<void>) | null = null;
  exportGame: (() => void) | null = null;
  importGame: ((f: File) => void) | null = null;
  listSaves: (() => Promise<{ slot: string; savedAt: number; mode: string; clock: number }[]>) | null = null;

  /** Show the zoning overlay even when the Zone tool isn't active (Z). */
  zoneView = false;

  /** Undo (or redo) the last edit; set by main. */
  undo?: (redo: boolean) => void;

  /** Esc: open the menu, or close it if it's open. */
  toggleMenu(): void {
    if (!$('modal').classList.contains('hidden')) $('modal').classList.add('hidden');
    else void this.newGameMenu();
  }

  async newGameMenu(): Promise<void> {
    if (this.money) { // online: the world is the server's, so there is nothing to save or load
      $('modalCard').innerHTML = `<h2>Menu</h2><div class="modes">
        <button data-leave><b>Leave the region</b><span>Back to the main menu. Your town keeps its books for ${MONEY.idleSeconds / 60} minutes, then waits for you; nothing decays.</span></button>
        <button data-signout><b>Sign out</b><span>On a shared computer. You will need your name and password to come back.</span></button>
      </div><div class="acts" style="margin-top:12px"><button data-close>Cancel</button></div>`;
      $('modal').classList.remove('hidden');
      return;
    }
    const saves = (await this.listSaves?.().catch(() => [])) ?? [];
    const label: Record<string, string> = { sandbox: 'Sprawlville', moses: 'Master Builder', blank: 'Blank map', region: 'The Region' };
    const loads = saves.map((s) => `<button data-load="${s.slot}"><b>Load ${s.slot === 'autosave' ? 'autosave' : 'saved game'}</b><span>${label[s.mode] ?? s.mode} · ${clockLabel(s.clock)} · saved ${new Date(s.savedAt).toLocaleString()}</span></button>`).join('');
    $('modalCard').innerHTML = `<h2>Menu</h2><div class="modes">
      <button data-save><b>Save game</b><span>Keep this city in this browser. The game also autosaves at the end of every day.</span></button>
      ${loads}
      <button data-export><b>Export save file</b><span>Download this city as a .json file.</span></button>
      <label class="file"><b>Import save file</b><span>Load a city from a .json file.</span><input type="file" id="importFile" accept=".json,application/json"></label>
      <button data-unlimited${this.world.economy.unlimited ? ' class="on"' : ''}><b>Unlimited money: ${this.world.economy.unlimited ? 'on' : 'off'}</b><span>Building and buyouts cost nothing. The ledger still shows what you would have spent. Saved with the city.</span></button>
    </div><h2 style="margin-top:16px">New game</h2><p>Your current city will be lost unless you save it.</p><div class="modes">
      <button data-mode="sandbox"><b>Sandbox: Sprawlville</b><span>A young car suburb with a stroad, big boxes and an elevated highway. Grow it however you like.</span></button>
      <button data-mode="moses"><b>Career: Master Builder</b><span>Old Harbor, a dense pre-war grid with no expressways. ${CAREER.days} days, a mandate to modernise, and political capital to spend on the homes in your way.</span></button>
      <button data-mode="region"><b>The Region (preview)</b><span>Ten kilometres of open land round a downtown that is already there. The map the shared world will use.</span></button>
      <button data-mode="blank"><b>Blank map</b><span>Nothing but grass and a budget.</span></button>
    </div><div class="acts" style="margin-top:12px"><button data-close>Cancel</button></div>`;
    $('modal').classList.remove('hidden');
  }

  /** The end-of-career scorecard. */
  showVerdict(): void {
    const c = this.world.career, e = this.world.economy;
    if (!c) return;
    const speed = e.speedEma * 3.6;
    const v = c.verdict(speed, e.approval);
    $('modalCard').innerHTML = `<h2>${v.title}</h2><p>${v.text}</p><div class="score">
      <div class="row"><span>Highway built</span><b>${c.highwayKm.toFixed(1)} km (goal ${CAREER.goalKm})</b></div>
      <div class="row"><span>Traffic speed</span><b>${Math.round(speed)} km/h (goal ${CAREER.goalSpeed})</b></div>
      <div class="row"><span>Households displaced</span><b>${c.displaced.toLocaleString()}</b></div>
      <div class="row"><span>Buildings condemned</span><b>${c.demolished.toLocaleString()}</b></div>
      <div class="row"><span>Approval</span><b>${Math.round(e.approval)}%</b></div>
      <div class="row"><span>Tolls collected</span><b>$${fmt(c.tolls)}</b></div>
      <div class="row"><span>Treasury</span><b>$${fmt(e.cash)}</b></div>
      <div class="row"><span>Political capital</span><b>${Math.floor(c.capital)}</b></div>
    </div><div class="acts"><button data-close>Keep building</button><button data-mode="moses" class="on">New career</button></div>`;
    $('modal').classList.remove('hidden');
  }

  private renderDeals(): void {
    const deals = this.world.growth.deals;
    const c = this.world.career, now = this.world.economy.clock;
    const protest = c && c.protesting(now)
      ? `<div class="deal protest"><h4>Protest at City Hall</h4><p>Residents are blocking the bulldozers. No homes can be condemned for ${Math.ceil((c.protestUntil - now) / 3600)} more hours.</p><div class="acts"><button data-deal="0" data-act="governor" class="on">Call the governor (−${CAREER.overrideCost} capital)</button></div></div>`
      : '';
    const html = protest + deals.map((d) => `<div class="deal"><h4>${d.accepted ? 'Deal signed · waiting' : 'Corporate offer'} · $${fmt(d.bonus)} bonus</h4><p>${d.text}</p>
      <div class="acts">${d.accepted ? '' : `<button data-deal="${d.id}" data-act="accept" class="on">Accept</button><button data-deal="${d.id}" data-act="decline">Decline</button>`}<button data-deal="${d.id}" data-act="show">Show site</button></div></div>`).join('');
    if (html === this.lastDeals) return;
    this.lastDeals = html;
    $('deals').innerHTML = html;
    $('deals').classList.toggle('hidden', !html);
  }

  /** Online: this player's treasury, and what comes in and goes out in a real hour (sent by the server). */
  money: Money | null = null;

  renderLedger(): void {
    if ($('ledger').classList.contains('hidden')) return;
    const e = this.world.economy;
    if (this.money) {
      const f = this.money.hour, net = flowNet(f);
      const line = (label: string, v: number, minus = false) => (v > 0.5 ? `<tr><td>${label}</td><td class="n${minus ? ' minus' : ''}">${minus ? '−' : ''}$${fmt(v)}</td></tr>` : '');
      $('ledger').innerHTML = `<h3>Your treasury</h3>
        <table><tr><td></td><td class="n"><b>Per hour</b></td></tr>
        ${line('Property tax', f.property)}${line('Sales tax', f.sales)}${line('Bus fares', f.fares)}
        ${line('Road upkeep', f.upkeep, true)}${line('Utilities', f.utilities, true)}${line('Bus service', f.transit, true)}
        <tr class="sum"><td>Net</td><td class="n${net < 0 ? ' minus' : ''}">${net < 0 ? '−' : ''}$${fmt(Math.abs(net))}</td></tr></table>
        <p class="hint" style="margin-top:8px">Per hour of real time, from the land you hold: taxes from the buildings on it, upkeep for the roads on it (shared roads are free). Your town keeps earning for ${MONEY.idleSeconds / 60} minutes after you leave, then waits for you.</p>`;
      return;
    }
    const row = (label: string, k: keyof Ledger, minus = false) => `<tr><td>${label}</td><td class="n${minus ? ' minus' : ''}">${minus ? '−' : ''}$${fmt(e.today[k])}</td><td class="n${minus ? ' minus' : ''}">${e.yesterday ? `${minus ? '−' : ''}$${fmt(e.yesterday[k])}` : '–'}</td></tr>`;
    const upkeep = e.upkeepPerDay(this.world.net);
    $('ledger').innerHTML = `<h3>City budget</h3>
      <table><tr><td></td><td class="n"><b>Today</b></td><td class="n"><b>Yesterday</b></td></tr>
      ${row('Property tax', 'property')}${this.world.career ? row('Highway tolls', 'tolls') : ''}${this.world.routes.length ? row('Bus fares', 'fares') : ''}${row('Sales tax', 'sales')}${row('Fuel tax', 'fuel')}${row('Corporate deals', 'deals')}
      ${row('Road upkeep', 'upkeep', true)}${this.world.routes.length ? row('Bus service', 'transit', true) : ''}${row('Construction', 'construction', true)}${row('Buyouts', 'buyouts', true)}
      <tr class="sum"><td>Net</td><td class="n">$${fmt(ledgerNet(e.today))}</td><td class="n">${e.yesterday ? `$${fmt(ledgerNet(e.yesterday))}` : '–'}</td></tr></table>
      <p class="hint" style="margin-top:8px">Upkeep runs $${fmt(upkeep)} a day for every lane you've ever built. Approval: commuters ${Math.round(e.parts.commuters)}, neighbourhoods ${Math.round(e.parts.neighbourhoods)}, business ${Math.round(e.parts.business)}.</p>`;
  }

  private lastInfo = '';
  onInfo = (html: string | null) => {
    $('inspector').classList.toggle('hidden', !html);
    if (html && html !== this.lastInfo) $('inspector').innerHTML = html;
    this.lastInfo = html ?? '';
  };

  /** Called ~4×/s. */
  update(perf: { fps: number; mainMs: number; simMs: number; calls: number; tris: number }): void {
    const s = this.stats;
    if (s) {
      $('clock').textContent = clockLabel(s.clock);
      $('statDriving').textContent = s.driving.toLocaleString();
      $('statDrivers').textContent = s.drivers.toLocaleString();
      $('statTrip').textContent = `${(s.avgTrip / 60).toFixed(1)} min`;
      $('statSpeed').textContent = `${Math.round(s.avgSpeed * 3.6)} km/h`;
      $('statInduced').textContent = `${s.induced >= 1 ? '+' : ''}${Math.round((s.induced - 1) * 100)}%`;
      $('statInduced').classList.toggle('up', s.induced > 1.05);
    }
    $('ridersStat').classList.toggle('hidden', !this.world.routes.length);
    if (s) $('statRiders').textContent = `${(s.riding + s.waiting).toLocaleString()}`;
    const e = this.world.economy;
    const cash = this.money ? this.money.cash : e.cash;
    $('statCash').textContent = e.unlimited && !this.money ? 'Unlimited' : `$${fmt(cash)}`;
    $('statCash').classList.toggle('neg', (!e.unlimited || !!this.money) && cash < 0);
    $('statApproval').textContent = `${Math.round(e.approval)}%`;
    const dm = this.world.growth.demand;
    for (const [id, v] of [['demR', dm.r], ['demC', dm.c], ['demO', dm.o], ['demI', dm.i]] as const) ($(id) as HTMLElement).style.height = `${2 + Math.max(0, v) * 14}px`;
    $('statApproval').classList.toggle('low', e.approval < 35);
    $('approvalStat').title = `Commuters ${Math.round(e.parts.commuters)} · Neighbourhoods ${Math.round(e.parts.neighbourhoods)} · Business ${Math.round(e.parts.business)}. Below 25% the council blocks highways.`;
    const c = this.world.career;
    $('careerStat').classList.toggle('hidden', !c);
    const L = this.world.living, total = L.bands[0] + L.bands[1] + L.bands[2];
    $('statWealth').textContent = total ? `${Math.round((L.bands[2] / total) * 100)}%` : '–';
    $('wealthStat').title = `Households by income: ${L.bands[2].toLocaleString()} high, ${L.bands[1].toLocaleString()} middle, ${L.bands[0].toLocaleString()} low. Average desirability ${Math.round(L.desirability)}. Richer households pay more tax, and leave if the place gets worse.`;
    $('servicesStat').classList.toggle('hidden', !this.world.plots);
    $('utilityHead').classList.toggle('hidden', !this.world.plots);
    $('utilityTools').classList.toggle('hidden', !this.world.plots);
    if (this.world.plots) {
      const cov = L.coverage();
      $('statServices').textContent = `${Math.round(cov * 100)}%`;
      $('statServices').classList.toggle('low', cov < 0.9);
      $('servicesStat').title = (Object.keys(UTILITIES) as Utility[]).map((u) => `${UTILITIES[u].name} ${Math.round(L.coverage(u) * 100)}% (${Math.round(L.utilities[u].demand).toLocaleString()} needed, ${L.utilities[u].supply.toLocaleString()} supplied)`).join(' · ') + '. Shortages make homes less desirable and slow growth.';
    }
    const plots = this.world.plots;
    $('influenceStat').classList.toggle('hidden', !plots);
    $('claimBtn').classList.toggle('hidden', !plots);
    if (plots) $('statInfluence').textContent = `${Math.floor(plots.influence)}`;
    if (c) {
      $('careerDay').textContent = `Day ${c.day(e.clock)} of ${CAREER.days}`;
      $('statCapital').textContent = `${Math.floor(c.capital)} capital`;
      $('statCapital').classList.toggle('low', c.capital < 20);
    }
    this.renderLedger();
    this.renderDeals();
    $('perf').innerHTML = `${Math.round(perf.fps)} fps · main ${perf.mainMs.toFixed(1)} ms · sim ${perf.simMs.toFixed(1)} ms · ${perf.calls} draws · ${(perf.tris / 1000).toFixed(0)}k tris`;
    $('draft').textContent = this.tools.draftInfo() ?? '';
    this.inspect();
  }

  private inspect(): void {
    const sel = this.tools.selected;
    if (!sel) return;
    const w = this.world;
    if (sel.building !== undefined) {
      const b = w.buildings.get(sel.building);
      if (!b) { this.onInfo(null); return; }
      const idx = [...w.buildings.keys()].indexOf(b.id);
      const used = this.occupancy ? this.occupancy[idx * 2] : 0, total = this.occupancy ? this.occupancy[idx * 2 + 1] : b.spaces.length;
      const name = KINDS[b.kind].name;
      const L = w.living, air = L.pollutionAt({ x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2 });
      const home = b.households > 0 ? `<div class="row"><span>Households</span><b>${b.households} · ${BANDS[b.wealth ?? 1].toLowerCase()}</b></div>
        <div class="row"><span>Desirability</span><b>${b.desire ?? '–'}${b.desire === undefined ? '' : ' / 100'}</b></div>` : '';
      const utility = (Object.keys(UTILITIES) as Utility[]).find((u) => UTILITIES[u].kind === b.kind);
      const serves = utility ? `<div class="row"><span>Serves</span><b>${UTILITIES[utility].capacity.toLocaleString()} households</b></div>
        <div class="row"><span>${UTILITIES[utility].name} across the region</span><b>${Math.round(L.coverage(utility) * 100)}% of demand</b></div>` : '';
      this.onInfo(`<h3>${name}</h3>${home}${serves}
        <div class="row"><span>Air</span><b>${air < 0.05 ? 'Clean' : air < 0.25 ? 'Hazy' : air < 0.6 ? 'Polluted' : 'Foul'}</b></div>
        <div class="row"><span>Parking</span><b>${used} / ${total} spaces</b></div>
        ${b.jobs ? `<div class="row"><span>Jobs</span><b>${b.jobs}</b></div>` : ''}
        <div class="row"><span>Road access</span><b>${b.access ? 'Yes' : 'None, so nobody can drive here'}</b></div>`);
    } else if (sel.route !== undefined) {
      const r = w.routes.find((x) => x.id === sel.route);
      if (!r) { this.onInfo(null); return; }
      this.onInfo(`<h3 style="color:${r.color}">${r.name}</h3><p class="hint">Buses run the loop in order, stopping at every stop. People within ${450} m walk to the nearest stop.</p>
        <div class="row"><span>Stops</span><b>${r.stops.length}</b></div>
        <div class="row"><span>Buses</span><b>${r.buses}</b></div>
        <div class="row"><span>Rides so far</span><b>${(this.lineRides.get(r.id) ?? 0).toLocaleString()}</b></div>
        <div class="row"><span>Running cost</span><b>${this.money ? `$${fmt(perRealHour(r.buses * RATES.busPerDay))}/hour` : `$${fmt(r.buses * RATES.busPerDay)}/day`}</b></div>
        ${r.owner && r.owner !== w.plots?.me ? '<p class="hint">Run by another player.</p>' : `<div class="ctl"><button data-bus="add">+ Bus ($${fmt(RATES.bus)})</button><button data-bus="remove">− Bus</button><button data-bus="delete">Discontinue</button></div>`}`);
    } else if (sel.node !== undefined) {
      const n = w.net.nodes.get(sel.node);
      if (!n) { this.onInfo(null); return; }
      const segs = w.net.segsAt(n.id);
      const ring = segs.some((s) => s.type === 'ring');
      const ji = this.jIndex.get(n.id);
      const code = ji !== undefined && this.junctions ? this.junctions.control[ji] : -1;
      const label = ring ? 'Roundabout entry: yield to the ring' : ['Uncontrolled', 'Priority to the bigger road', 'All-way stop', 'Traffic signals'][code] ?? '…';
      const delay = ji !== undefined && this.jDelay ? this.jDelay[ji] : 0;
      const queue = ji !== undefined && this.jQueue ? this.jQueue[ji] : 0;
      const roads = segs.map((s) => ROAD_TYPES[s.type].name);
      const want = n.control ?? 'auto';
      const btn = (id: string, text: string, on: boolean) => `<button data-control="${id}" class="${on ? 'on' : ''}">${text}</button>`;
      this.onInfo(`<h3>Junction</h3><p class="hint">${[...new Set(roads)].join(' × ')}</p>
        <div class="row"><span>Control</span><b>${label}${want === 'auto' && !ring ? ' (auto)' : ''}</b></div>
        <div class="row"><span>Avg wait per car</span><b>${delay.toFixed(1)} s</b></div>
        <div class="row"><span>Cars waiting now</span><b>${Math.round(queue)}</b></div>
        ${ring ? '' : `<div class="ctl">${btn('signal', 'Lights', want === 'signal')}${btn('priority', 'Priority', want === 'priority')}${btn('stop', 'Stop', want === 'yield')}${btn('roundabout', 'Roundabout', false)}</div>`}`);
    } else if (sel.seg !== undefined) {
      const s = w.net.segs.get(sel.seg);
      if (!s) { this.onInfo(null); return; }
      const t = ROAD_TYPES[s.type];
      const order = this.edgeOrder();
      const dirs = order.map((e, i) => ({ e, i })).filter((x) => x.e.seg === s.id);
      const speeds = dirs.map(({ i }) => (this.edgeRatio ? Math.round(this.edgeRatio[i] * t.speed * 3.6) : Math.round(t.speed * 3.6)));
      const vol = dirs.reduce((m, { i }) => m + (this.edgeVol ? this.edgeVol[i] : 0), 0);
      const br = s.bridge ? BRIDGES[s.bridge] : null;
      const bridgeHtml = s.bridge && br ? `<div class="row"><span>Bridge</span><b>${br.name}</b></div><p class="hint">${br.blurb}</p>
        <div class="ctl" style="grid-template-columns:1fr 1fr">${(Object.keys(BRIDGES) as BridgeStyle[]).map((k) => `<button data-bridge="${k}"${k === s.bridge ? ' class="on"' : ''}>${BRIDGES[k].name}</button>`).join('')}</div>` : '';
      // Zoning on each side, and what (if anything) is holding building up.
      const zoning = t.access ? w.growth.frontageReport(s).map((f) => `<div class="row"><span>${f.side === 1 ? 'Right' : 'Left'} side</span><b>${f.zone ? ZONES[f.zone].name : 'Not zoned'}${f.zone ? ` · ${Math.round(f.free)} m free` : ''}</b></div><p class="hint">${f.note}</p>`).join('') : '';
      this.onInfo(`<h3>${t.name}${s.bridge ? ' bridge' : s.tunnel ? ' tunnel' : ''}</h3><p class="hint">${t.blurb}</p>${bridgeHtml}${zoning}
        <div class="row"><span>Lanes</span><b>${s.lanes} ${t.oneWay ? 'one way' : 'each way'}</b></div>
        <div class="row"><span>Speed limit</span><b>${Math.round(t.speed * 3.6)} km/h</b></div>
        <div class="row"><span>Traffic speed</span><b>${speeds.join(' / ')} km/h</b></div>
        <div class="row"><span>Cars on it now</span><b>${vol.toFixed(1)}</b></div>
        ${t.oneWay ? this.movementHtml(s.id) : ''}`);
    }
  }

  /** Rebuild a bridge in another style: pay for the new deck over the water. */
  private restyle(segId: number, style: BridgeStyle): void {
    const w = this.world, s = w.net.segs.get(segId);
    if (!s || s.bridge === style) return;
    if (this.tools.remote) { this.tools.remote({ t: 'restyle', seg: segId, style }); return; }
    const c = w.net.cubic(s);
    const cost = bridgeCost(c, s.type, s.lanes, style) * (s.type === 'highway' ? 0.5 : 1) * w.constructionShare(s.type);
    const err = w.economy.trySpend(cost, 'construction');
    if (err) { this.onMessage(err, true); return; }
    w.restyleBridge(segId, style);
    w.commit();
    this.onMessage(`Rebuilt as a ${BRIDGES[style].name.toLowerCase()} bridge for $${fmt(cost)}.`);
    this.inspect();
  }

  private movementHtml(seg: number): string {
    if (this.checkedSeg !== seg) { this.checkedSeg = seg; this.movementCheck = null; }
    const m = this.movementCheck;
    if (!m) return `<div class="ctl" style="grid-template-columns:1fr"><button data-check>Check interchange here</button></div>`;
    const list = m.missing.slice(0, 6).map((x) => `<div class="row"><span>✗ ${x}</span></div>`).join('');
    return `<h3 style="margin-top:10px">Interchange check</h3>
      <div class="row"><span>Movements that work</span><b>${m.possible} of ${m.total}</b></div>
      ${m.missing.length ? `<p class="hint">Missing:</p>${list}${m.missing.length > 6 ? `<p class="hint">…and ${m.missing.length - 6} more</p>` : ''}` : '<p class="hint">Every direction connects. Nice ramps.</p>'}`;
  }

  /** Edge order matching the worker's lane graph. */
  edgeOrder(): { seg: number; dir: number }[] {
    const out: { seg: number; dir: number }[] = [];
    for (const s of this.world.net.segs.values()) {
      out.push({ seg: s.id, dir: 0 });
      if (!ROAD_TYPES[s.type].oneWay) out.push({ seg: s.id, dir: 1 });
    }
    return out;
  }
}
