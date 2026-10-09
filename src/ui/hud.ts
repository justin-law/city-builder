import { JUNCTION_TOOLS, type JunctionTool, type Tools, type ToolId } from '../input/tools';
import { ROAD_TYPES, type RoadTypeId } from '../net/roadTypes';
import type { SimStats } from '../sim/traffic';
import type { JunctionInfo } from '../sim/worker';
import { KINDS, type BuildingKind } from '../world/buildings';
import { INTERCHANGES, type InterchangeKind } from '../world/interchange';
import type { World } from '../world/world';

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

  setJunctions(info: JunctionInfo): void {
    this.junctions = info;
    this.jIndex = new Map(Array.from(info.nodes, (n, i) => [n, i]));
  }

  constructor(private readonly world: World, private readonly tools: Tools, private readonly setSpeed: (s: number) => void, private readonly toggleOverlay: () => boolean) {
    this.buildPalette();
    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) => b.addEventListener('click', () => this.speed(+b.dataset.speed!)));
    $('overlayBtn').addEventListener('click', () => $('overlayBtn').classList.toggle('on', this.toggleOverlay()));
    $('helpBtn').addEventListener('click', () => $('help').classList.toggle('open'));
    window.addEventListener('keydown', (e) => {
      if (e.key === ' ') { e.preventDefault(); this.speed(this.currentSpeed ? 0 : this.lastSpeed); }
      if (e.key.toLowerCase() === 'v') $('overlayBtn').classList.toggle('on', this.toggleOverlay());
    });
    // Junction control buttons in the inspector (pointerdown: the panel re-renders while the sim runs).
    $('inspector').addEventListener('pointerdown', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-control]');
      const node = this.tools.selected?.node;
      if (!b || node === undefined) return;
      const j = this.world.net.nodes.get(node);
      if (j) this.tools.applyJunction(j, b.dataset.control as JunctionTool);
    });
    this.speed(1);
    this.onToolChange();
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
    const jt = $('junctionTools');
    for (const [id, t] of Object.entries(JUNCTION_TOOLS)) {
      const b = document.createElement('button');
      b.dataset.tool = id;
      b.title = t.title;
      b.textContent = t.label;
      b.addEventListener('click', () => this.tools.setTool(id as ToolId));
      jt.appendChild(b);
    }
    add('subdivide', 'Subdivision', 'Click a road to line both sides with houses');
    for (const k of ['megamart', 'office', 'strip', 'burger', 'gas'] as BuildingKind[]) add(k, KINDS[k].name, `${KINDS[k].jobs} jobs`);
    document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => {
      if (b.closest('#placeTools') || b.closest('#junctionTools')) return;
      b.addEventListener('click', () => this.tools.setTool(b.dataset.tool as ToolId));
    });
  }

  onToolChange = () => {
    const t = this.tools;
    document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t.tool));
    document.querySelectorAll<HTMLButtonElement>('[data-road]').forEach((b) => b.classList.toggle('on', t.tool === 'road' && b.dataset.road === t.roadType));
    document.querySelectorAll<HTMLButtonElement>('[data-ix]').forEach((b) => b.classList.toggle('on', t.tool === 'interchange' && b.dataset.ix === t.ixKind));
    $('roadOpts').classList.toggle('hidden', t.tool !== 'road');
    $('curveBtn').classList.toggle('on', t.curve);
    $('levelLabel').textContent = ['Ground', 'Elevated', 'High'][t.level];
  };

  bindRoadOpts(): void {
    $('curveBtn').addEventListener('click', () => { this.tools.curve = !this.tools.curve; this.onToolChange(); });
    $('levelUp').addEventListener('click', () => { this.tools.level = Math.min(2, this.tools.level + 1); this.onToolChange(); });
    $('levelDown').addEventListener('click', () => { this.tools.level = Math.max(0, this.tools.level - 1); this.onToolChange(); });
  }

  onMessage = (text: string, error = false) => {
    const t = $('toast');
    t.textContent = text;
    t.className = `show${error ? ' error' : ''}`;
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (t.className = ''), 2600);
  };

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
      const name = b.kind === 'house' ? 'House' : KINDS[b.kind].name;
      this.onInfo(`<h3>${name}</h3>
        <div class="row"><span>Parking</span><b>${used} / ${total} spaces</b></div>
        ${b.jobs ? `<div class="row"><span>Jobs</span><b>${b.jobs}</b></div>` : ''}
        <div class="row"><span>Road access</span><b>${b.access ? 'Yes' : 'None, so nobody can drive here'}</b></div>`);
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
      this.onInfo(`<h3>${t.name}</h3><p class="hint">${t.blurb}</p>
        <div class="row"><span>Lanes</span><b>${s.lanes} ${t.oneWay ? 'one way' : 'each way'}</b></div>
        <div class="row"><span>Speed limit</span><b>${Math.round(t.speed * 3.6)} km/h</b></div>
        <div class="row"><span>Traffic speed</span><b>${speeds.join(' / ')} km/h</b></div>
        <div class="row"><span>Cars on it now</span><b>${vol.toFixed(1)}</b></div>`);
    }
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
