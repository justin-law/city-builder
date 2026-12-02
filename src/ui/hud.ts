import { citizenName, residentKey, type CitizenInfo } from '../sim/citizens';
import { POLICIES, POLICY_ORDER, type PolicyId } from '../world/districts';
import { mapId } from '../world/maps';
import { tapWords } from './touchWords';
import { loopBackCost, mayShuttle, MODES, shapeNote, modeOf, vehiclePerDay, vehiclePrice, vehicleWord } from '../world/trams';
import { GOOD_NAMES, GOODS, LOCAL_SUPPLY, PER_VISIT, RAW, REPORT, ROLES, WARES } from '../sim/supply';
import { ZONE_KEYS, ZONE_ORDER, ZONES, type ZoneId } from '../world/zoning';
import type { FoliageKind } from '../world/foliage';
import { BRUSH_STRENGTHS } from '../world/brush';
import { BRIDGES, type BridgeStyle } from '../net/bridges';
import { JUNCTION_TOOLS, type JunctionTool, type Tools, type ToolId } from '../input/tools';
import { canStack, ROAD_TYPES, dirLanes, isOneWay, type RoadTypeId } from '../net/roadTypes';
import type { SimStats } from '../sim/traffic';
import type { JunctionInfo } from '../sim/report';
import { brandOf, type Building, type BuildingKind, centreOf, isParking, isTerminal, isUtility, KINDS, PARKING_REACH } from '../world/buildings';
import { buildingThumbs } from './thumbs';
import { INTERCHANGES, type InterchangeKind } from '../world/interchange';
import { CLOCK_SCALE, LEVEL_H, LEVEL_NAMES } from '../config';
import type { World } from '../world/world';
import { fmt, net as ledgerNet, RATES, type Mood } from '../world/economy';
import { CAREER } from '../world/career';
import { checkMovements } from '../net/movements';
import { BANDS, farmWater, FULL_SHARE, harvest, nearOf, wealthyNeeds, PERK_CAP, PERKS, perksAt, SEATS, SUPPLY, townUtilityText, UTILITIES, type Utility } from '../world/living';
import { INFLUENCE, MONEY } from '../world/plots';
import { flowNet, perRealHour } from '../world/treasury';
import type { Money } from '../online/protocol';
import { placeCost, roundaboutCost } from '../online/commands';
import { plantInfo } from '../online/shared';
import { TIERS, type GoalsView } from '../world/goals';
import { lockReason, tileKey } from '../world/unlocks';
import { scenarioById, type ScenarioView } from '../world/scenarios';
import { MAP_VIEWS, type MapView } from './towns';
import { DETAIL_DEFAULT, detailName } from '../render/detail';
import { makesText, modelKey, UTILITY_SERVICES, utilityModels, type ServiceId } from './utilityMenu';
import { demandHtml, happiness, happinessHtml, metres, plantHtml, wealthyHtml, type Legend } from './insight';
import { shortcutsHtml } from './shortcuts';
import { BUILD_SECTIONS, clockLabel, ridesPerDay, supplies, unlockLabel, until, UTILITY_NOTE } from './hudData';
import { approvalHtml, ledgerHtml } from './cards';
import type { LineRides } from './lineStats';
import { advise, Advisor } from './advisor';
import { randomCityName } from '../world/cityNames';
import { kindOf, NOTICE_KINDS, Notices, type NoticeKind } from './notices';
import { ToastQueue, toastMs } from './toastQueue';
import { placeToast, type Box } from './toastPlace';

/** What the toast keeps clear of: the menus, panels and bars of buttons of the shared world, the solo HUD and the street. */
const TOAST_CLEAR = [
  '#sw .sw-top', '#sw .sw-energy', '#sw .sw-controls', '#sw .sw-layerpop', '#sw .sw-build', '#sw .sw-sheet', '#sw .sw-jsheet',
  '#sw .sw-toolbar', '#sw .sw-bopts', '#sw .sw-heights', '#sw .sw-card', '#sw .sw-nameit', '#sw .sw-menu', '#sw .sw-bp',
  '#sw .sw-bkey', '#sw .sw-side', '#sw .sw-pthen', '#sw .sw-far', '#fb-tab', '#fb-panel', '.tour', '#modal .card',
  '#topbar > *', '#leftcol > .panel', '.sheet', '#help', '#viewMenu', '#sizeMenu', '#bottom > *', '#corner > *',
  '#street .st-back', '#street .st-compass', '#street .st-walk', '#street .st-cam', '#street .sm-map',
].join(', ');
import { aquaWindows } from './aqua';
import { sizeCaption, SizeMenu } from './sizeMenu';
import { heightOf, modelName, sizeMult, sizeReach, type SizeId } from '../world/sizes';
import { ToolViews, viewForTool } from './toolView';
import { LayerReset, layerResetOn, rememberLayerReset } from './layerReset';
import { AUTO_SLOTS, worldName, type SaveInfo } from '../world/save';
import { demandWhy } from '../world/growth';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
/** The cards that open on the right, one at a time (the inspector shares the spot). */
/** Is the menu (or another dialog) up? Then the map's keys wait. */
export const modalOpen = () => document.getElementById('modal')?.classList.contains('hidden') === false;
const SHEETS = ['cityStats', 'players', 'ledger', 'approval', 'happiness', 'demandCard', 'keys', 'log'] as const;
/** HTML overlay: top bar, tool palette, stats, inspector, performance panel. */
/** Text for HTML, and for an attribute in double quotes. */
const html = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const attr = html;

/** One save in a list: its name, the world, the game time and when it was saved; with a button to delete it. */
export function saveRow(s: SaveInfo, act: string, deletable: boolean, prefix = ''): string {
  const what = `${worldName(s.mode, s.map)} · ${clockLabel(s.clock)} · saved ${new Date(s.savedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`;
  const btn = `<button ${act} style="flex:1 1 auto;min-width:0"><b>${prefix}${html(s.name)}</b><span>${html(what)}</span></button>`;
  return deletable ? `<div style="display:flex;gap:6px">${btn}<button data-delete="${attr(s.slot)}" data-name="${attr(s.name)}" title="Delete this save" aria-label="Delete ${attr(s.name)}" style="flex:0 0 auto;text-align:center">✕</button></div>` : btn;
}

/** Words for a phone: no keyboard shortcuts ("Build (Enter)" is just "Build", no "(Shift: free)"), and tap for click on a touchscreen. */
export function phoneText(text: string): string {
  if (window.matchMedia('(pointer: coarse), (max-width: 720px)').matches) text = text.replace(/\s*\((?:Enter|Esc|Space|Shift[^)]*|Ctrl[^)]*|[A-Z]|\[ \])\)/g, '').replace(/ · [A-Z] (flips|toggles)/g, '');
  return window.matchMedia('(pointer: coarse)').matches ? tapWords(text) : text;
}

export class Hud {
  private toastTimer = 0;
  stats: SimStats | null = null;
  /** What each building has in stock, from the simulation (see sim/supply.ts: Supply.report). */
  supply: Float32Array | null = null;
  /** Cars parked at each building, by id: from the worker, or online from the server (buildings in view only). */
  parked = new Map<number, number>();
  edgeRatio: Float32Array | null = null;
  edgeVol: Float32Array | null = null;
  jDelay: Float32Array | null = null;
  jQueue: Float32Array | null = null;
  private junctions: JunctionInfo | null = null;
  private jIndex = new Map<number, number>();

  /** Rides per line by route id: on the last whole game day (-1 before one has passed) and so far today. */
  lineRides = new Map<number, LineRides>();
  /** The shared world: open a transit line's place card, the line's first stop being at `at` (set by online/session.ts). */
  lineCard: ((id: number, at: { x: number; y: number }) => void) | null = null;
  /** The shared world: is this line's card open (or are its stops being changed)? Set by online/session.ts. */
  lineShowing: ((id: number) => boolean) | null = null;
  /**
   * The line picked out on the map: the one picked (in the Transit view's list, the Transit tray, or a stop clicked),
   * only while its card is showing. A pick left behind with no card (a slow click or a long press on a stop, which the
   * shared world's place card doesn't answer) is drawn nowhere, so nothing is left lit with nothing to close.
   */
  pickedLine(): number | undefined {
    const id = this.tools.selected?.route;
    if (id === undefined) return undefined;
    const showing = this.lineShowing ? this.lineShowing(id) : !$('inspector').classList.contains('hidden');
    return showing ? id : undefined;
  }
  /** The citizen being followed, as the simulation last told it (see sim/citizens.ts). */
  citizen: CitizenInfo | null = null;
  /** Whether the camera follows the citizen picked (a click on a car only shows who it is: Follow moves the camera). */
  cameraFollows = false;
  /** Follow a citizen by key, or stop (null). Set by main.ts. */
  follow: (key: string | null) => void = () => {};
  /** Result of the last "check interchange" (shown while that road stays selected). */
  private movementCheck: ReturnType<typeof checkMovements> | null = null;
  private checkedSeg = -1;

  private routeAction(id: number, act: string): void {
    const w = this.world, r = w.routes.find((x) => x.id === id);
    if (!r) return;
    if (act === 'addStop' || act === 'removeStop') { this.tools.setStopTool(id, act === 'addStop'); return; }
    if (this.tools.remote) { this.tools.remote({ t: 'bus', route: id, act: act as 'add' | 'remove' | 'delete' | 'loop' | 'shuttle' }); return; }
    const md = modeOf(r);
    if (act === 'loop' || act === 'shuttle') {
      if ((act === 'shuttle') === !!r.shuttle) return; // (already so: nothing to change, nor to pay)
      // (back to a loop: the tunnel or track from the last stop to the first is laid, and paid for)
      const on = act === 'shuttle', cost = on ? 0 : loopBackCost(r.stops, md, w.net), err = cost ? w.economy.trySpend(cost, 'construction') : null;
      if (err) { this.onMessage(err, true); return; }
      const why = w.setShuttle(r, on);
      if (why) { this.onMessage(why, true); return; }
      this.onMessage(shapeNote(r.name, md, on, cost));
    } else if (act === 'add') {
      const err = w.economy.trySpend(vehiclePrice(md), 'construction');
      if (err) { this.onMessage(err, true); return; }
      r.buses++;
      this.onMessage(`${r.name}: ${r.buses} ${vehicleWord(md, r.buses)} now ($${fmt(vehiclePrice(md))}). Shorter waits at every ${MODES[md].stop}.`);
    } else if (act === 'remove') {
      if (r.buses <= 1) { this.onMessage(`${r.name} is down to its last ${vehicleWord(md, 1)}: discontinue the ${md === 'bus' ? 'route' : 'line'} to take it off the road.`, true); return; }
      r.buses--;
      this.onMessage(`${r.name}: ${r.buses} ${vehicleWord(md, r.buses)} now. It saves the running cost; there is no money back for the ${vehicleWord(md, 1)}.`);
    } else if (act === 'delete') {
      w.removeRoute(id);
      this.tools.selected = null;
      this.onInfo(null);
      this.onMessage(`${r.name} discontinued. The highway lobby sends its regards.`);
    }
    w.commit();
    this.onToolChange(); // (the route's tile in the Transit tray shows its stops and vehicles)
  }

  /** The district tiles and card: found a new district, paint one, rub out, switch a policy, or dissolve it. */
  private districtAction(act: 'new' | 'pick' | 'erase' | 'policy' | 'delete', id: number, policy?: PolicyId): void {
    const w = this.world, t = this.tools, remote = t.remote;
    if (act === 'new') {
      if (remote) { remote({ t: 'district', act: 'new' }); this.onMessage('Founding a district: pick its tile when it appears, then paint it.'); return; }
      const d = w.districts.create();
      t.setDistrictTool(d.id);
      w.commit();
      this.onMessage(`${d.name} founded. Paint it over the map, then pick its policies.`);
      return;
    }
    if (act === 'erase') { t.setDistrictTool(null); this.onMessage('Drag over districts to rub them out.'); return; }
    if (act === 'pick') { t.setDistrictTool(id); return; }
    const d = w.districts.get(id);
    if (!d) return;
    if (act === 'policy' && policy && POLICIES[policy]) {
      if (remote) { remote({ t: 'district', act: 'policy', id, policy }); return; }
      const on = w.togglePolicy(id, policy);
      w.commit();
      this.onMessage(`${d.name}: ${POLICIES[policy].name.toLowerCase()} ${on ? 'on' : 'off'}.`);
    } else if (act === 'delete') {
      if (remote) { remote({ t: 'district', act: 'delete', id }); } else {
        const calm = d.policies.includes('calming');
        w.districts.remove(id);
        w.districtsChanged(calm);
        w.commit();
        this.onMessage(`${d.name} is no longer a district.`);
      }
      t.selected = null;
      t.setTool('inspect');
      this.onInfo(null);
    }
    this.lastInfo = '';
  }

  setJunctions(info: JunctionInfo): void {
    this.junctions = info;
    this.jIndex = new Map(Array.from(info.nodes, (n, i) => [n, i]));
  }

  constructor(private readonly world: World, private readonly tools: Tools, private readonly setSpeed: (s: number) => void, private readonly setView: (v: MapView) => void) {
    this.sizeMenu = new SizeMenu(tools);
    this.buildPalette();
    this.listen();
    tools.locked = (key) => this.lockOf(key);
    // (on a phone only the speed it runs at shows: tapping it opens the others, and choosing one closes them again)
    const time = document.querySelector<HTMLElement>('#topbar .time')!, phone = () => window.matchMedia('(max-width: 720px)').matches;
    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) => b.addEventListener('click', () => {
      if (phone() && !time.classList.contains('open')) { time.classList.add('open'); return; }
      time.classList.remove('open');
      this.speed(+b.dataset.speed!);
    }));
    $('clock').addEventListener('click', () => { if (phone()) time.classList.toggle('open'); });
    document.addEventListener('pointerdown', (e) => { if (!time.contains(e.target as Node)) time.classList.remove('open'); }); // (a tap anywhere else closes it)
    $('camToggle').addEventListener('click', () => { if ($('camera').classList.toggle('open')) this.focus('camera'); });
    $('overlayBtn').addEventListener('click', () => this.viewMenu());
    $('viewClearBtn').addEventListener('click', () => this.pickView('none'));
    $('viewMenu').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-view]'); if (b) this.pickView(b.dataset.view as MapView); });
    // (the Service reach key's buttons, wherever the key is drawn: here or in the shared world's shell)
    document.addEventListener('click', (e) => { const b = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-reach]'); if (b) this.pickReach(b.dataset.reach as BuildingKind); });
    $('helpBtn').addEventListener('click', () => { this.sheet(null); if ($('help').classList.toggle('open')) this.focus('sheet'); });
    $('cashBtn').addEventListener('click', () => this.sheet('ledger'));
    $('approvalStat').addEventListener('click', () => this.sheet('approval'));
    $('wealthStat').addEventListener('click', () => this.sheet('happiness'));
    $('demand').addEventListener('click', () => this.sheet('demandCard'));
    $('keysBtn').addEventListener('click', () => { $('help').classList.remove('open'); this.sheet('keys'); });
    // (a "show it on the map" link in a card)
    for (const id of ['happiness', 'demandCard'] as const) $(id).addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-view]'); if (b) this.pickView(b.dataset.view as MapView); });
    $('zoomIn').addEventListener('click', () => this.zoom?.(1 / 1.4));
    $('zoomOut').addEventListener('click', () => this.zoom?.(1.4));
    $('newGameBtn').addEventListener('click', () => this.newGameMenu());
    $('undoBtn').addEventListener('click', () => this.undo?.(false));
    $('rotL').addEventListener('click', () => this.tools.rotateView(1));
    $('rotR').addEventListener('click', () => this.tools.rotateView(-1));
    $('tiltDown').addEventListener('click', () => this.tools.tiltView(-1));
    $('tiltUp').addEventListener('click', () => this.tools.tiltView(1));
    $('redoBtn').addEventListener('click', () => this.undo?.(true));
    $('modal').addEventListener('change', (e) => {
      const input = e.target as HTMLInputElement;
      if (input.id === 'importFile' && input.files?.[0]) this.importGame?.(input.files[0]);
    });
    $('modal').addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t.id === 'modal') { $('modal').classList.add('hidden'); return; }
      const b = t.closest<HTMLElement>('[data-mode]');
      if (b) location.search = `?mode=${b.dataset.mode}${b.dataset.scenario ? `&scenario=${b.dataset.scenario}${mapId() === 'nyc' ? '&map=nyc' : ''}` : ''}`; // (a scenario tried again is on the same map)
      const del = t.closest<HTMLElement>('[data-delete]');
      if (del) {
        const slot = del.dataset.delete!;
        if (confirm(`Delete "${del.dataset.name ?? slot}" from this browser? This cannot be undone.`)) this.deleteSave?.(slot).then(() => this.newGameMenu(this.menuPage), (err) => this.onMessage(`Couldn't delete it: ${err}`, true));
        return;
      }
      const ld = t.closest<HTMLElement>('[data-load]');
      if (ld) location.search = `?load=${encodeURIComponent(ld.dataset.load!)}`;
      const pg = t.closest<HTMLElement>('[data-page]');
      if (pg) void this.newGameMenu(pg.dataset.page as Hud['menuPage']);
      if (t.closest('[data-help]')) { $('modal').classList.add('hidden'); this.sheet(null); $('help').classList.add('open'); }
      const sv = t.closest<HTMLElement>('[data-save]');
      if (sv) {
        // A new save takes the name typed in; overwriting one keeps its name.
        const typed = ($('modalCard').querySelector<HTMLInputElement>('#saveName')?.value ?? '').trim();
        const name = sv.dataset.save ? sv.dataset.name ?? '' : typed;
        if (!name) { this.onMessage('Give the city a name to save it under.', true); return; }
        this.saveGame?.(sv.dataset.save || null, name).then(() => { this.onMessage(`Saved as "${name}" in this browser.`); $('modal').classList.add('hidden'); }, (err) => this.onMessage(`Save failed: ${err}`, true));
      }
      if (t.closest('[data-export]')) this.exportGame?.();
      if (t.closest('[data-unlimited]')) {
        const e = this.world.economy;
        e.unlimited = !e.unlimited;
        this.onMessage(e.unlimited ? 'Unlimited money: build whatever you like.' : `Back on a budget: $${fmt(e.cash)} in the treasury.`);
        void this.newGameMenu(this.menuPage);
      }
      if (t.closest('[data-picture]')) { this.graphics?.(true); void this.newGameMenu(this.menuPage); }
      if (t.closest('[data-auto]')) { this.autoQuality?.(true); void this.newGameMenu(this.menuPage); }
      if (t.closest('[data-fps]')) { this.showFps(!this.fpsOn); void this.newGameMenu(this.menuPage); }
      if (t.closest('[data-layer-reset]')) { rememberLayerReset(this.layerReset.enabled = !this.layerReset.enabled); void this.newGameMenu(this.menuPage); }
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
      if (modalOpen()) return; // (behind the menu, keys do nothing but Esc)
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return; // (typing: a space or a v is only that)
      if (e.key === ' ') { e.preventDefault(); this.speed(this.currentSpeed ? 0 : this.lastSpeed); }
      if (e.key.toLowerCase() === 'v') this.nextView();
      if (e.key.toLowerCase() === 'z' && !e.ctrlKey && !e.metaKey) this.pickView(this.view === 'zones' ? 'none' : 'zones');
      // (the shared world has no happiness sheet: H opens the happiness on a home's or a town's card, sharedShell.ts)
      if (e.key.toLowerCase() === 'h' && !e.ctrlKey && !e.metaKey && !document.body.classList.contains('shared')) this.sheet('happiness');
      if (e.key.toLowerCase() === 'i' && !e.ctrlKey && !e.metaKey) this.pickView(this.view === 'income' ? 'none' : 'income');
      // (not in the shared world: most of the keys on the list are single player's)
      if (!document.body.classList.contains('shared') && (e.key === '?' || (e.key === '/' && !e.ctrlKey && !e.metaKey))) { e.preventDefault(); $('help').classList.remove('open'); this.sheet('keys'); }
    });
    // Junction control buttons in the inspector (pointerdown: the panel re-renders while the sim runs).
    $('inspector').addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('[data-check]') && this.tools.selectedAt) {
        this.movementCheck = checkMovements(this.world.net.snapshot(), this.tools.selectedAt, 500);
        this.lastInfo = '';
        return;
      }
      const fb = (e.target as HTMLElement).closest<HTMLElement>('[data-follow]');
      if (fb) { const key = fb.dataset.follow!; this.follow(key || null); this.lastInfo = ''; return; }
      const pb = (e.target as HTMLElement).closest<HTMLElement>('[data-policy]');
      const did = this.tools.selected?.district;
      if (pb && did !== undefined) { this.districtAction(pb.dataset.policy === 'delete' ? 'delete' : pb.dataset.policy === 'paint' ? 'pick' : 'policy', did, pb.dataset.policy as PolicyId); return; }
      const rb = (e.target as HTMLElement).closest<HTMLElement>('[data-bus]');
      const rid = this.tools.selected?.route;
      if (rb && rid !== undefined) { this.routeAction(rid, rb.dataset.bus!); return; }
      if ((e.target as HTMLElement).closest('[data-connect]') && this.tools.selected?.seg !== undefined) { this.tools.connectFrom(this.tools.selected.seg); return; }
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
  setPlayers(players: { id: string; name: string; online: boolean; plots: number; tier: string }[], me: string): void {
    const el = $('players'), safe = (t: string) => t.replace(/[<>&]/g, '');
    const on = players.filter((p) => p.online);
    $('playersBtn').classList.remove('hidden');
    this.names = new Map(players.map((p) => [p.id, p.name]));
    $('playersBtn').textContent = `${on.length} online`;
    el.innerHTML = `<h3>Mayors</h3>` + players.filter((p) => p.online || p.plots).sort((a, b) => Number(b.online) - Number(a.online) || b.plots - a.plots).slice(0, 20)
      .map((p) => `<div class="row${p.online ? '' : ' away'}"><span>${safe(p.name)}${p.id === me ? ' (you)' : ''}</span><b>${p.tier}<small> · ${p.plots} plot${p.plots === 1 ? '' : 's'}</small></b></div>`).join('')
      + `<div class="me"><span>Signed in as <b>${safe(players.find((p) => p.id === me)?.name ?? '')}</b></span><button id="signOutBtn">Sign out</button></div>`;
    document.getElementById('signOutBtn')?.addEventListener('click', () => this.signOut?.());
  }

  /** Online: sign out of the account (set by the session). */
  /** `keepGuest`: a guest going to sign in to an account, who takes what they built along (see session.ts). */
  signOut: ((keepGuest?: boolean) => void) | null = null;

  /** The map view showing, and V to step to the next. */
  private view: MapView = 'none';
  private views(): typeof MAP_VIEWS {
    return MAP_VIEWS.filter((v) => (!v.plots || !!this.world.plots) && (!v.shared || document.body.classList.contains('shared')));
  }
  /** For the shared world's Layers menu (sharedShell.ts): the views there are, the one showing, and picking one. */
  mapViews(): typeof MAP_VIEWS { return this.views(); }
  get mapView(): MapView { return this.view; }
  chooseView(v: MapView): void { this.pickView(v); }
  private nextView(): void {
    const vs = this.views();
    this.pickView(vs[(vs.findIndex((v) => v.id === this.view) + 1) % vs.length].id);
  }
  private pickView(v: MapView): void {
    this.toolViews.picked();
    this.showView(v);
    $('viewMenu').classList.add('hidden');
  }
  private showView(v: MapView): void {
    this.view = v;
    this.setView(v);
    this.viewLabel();
  }
  /** The view that goes with the tool in hand, and back to the one before when it is put down (see toolView.ts). */
  private toolViews = new ToolViews();
  private toolView(): void {
    const t = this.tools, want = viewForTool(t.tool, this.cat === 'transit' && t.selected?.route !== undefined);
    // (from a school to a hospital the view stays Service reach, but shows the other service)
    const other = want === 'reach' && t.tool !== this.reachKind;
    if (want === 'reach') this.reachKind = t.tool as BuildingKind;
    const v = this.toolViews.tool(want && this.views().some((x) => x.id === want) ? want : null, this.view, this.layerReset.tookUp(t.tool));
    if (v) this.showView(v);
    else if (other && this.view === 'reach') this.setView('reach');
  }
  /** The service the Service reach view shows: the one in hand, or the last picked in its key (reachView.ts). */
  reachKind: BuildingKind = 'school';
  /** A service picked in the Service reach view's key (or this view picked for it). */
  private pickReach(kind: BuildingKind): void {
    this.reachKind = kind;
    if (this.view === 'reach') this.setView('reach');
    else this.pickView('reach');
  }
  /** Map views going back to the plain map by themselves (layerReset.ts): a build tool, the globe. */
  private layerReset = new LayerReset(layerResetOn());
  /** Back to the plain map, unless the view showing is the tool's own. `auto`: only if views turn off by themselves. */
  resetLayerView(auto = false): void {
    if ((auto && !this.layerReset.enabled) || this.view === 'none' || this.toolViews.owns(this.view)) return;
    this.pickView('none');
  }
  private viewLabel(): void {
    const v = MAP_VIEWS.find((x) => x.id === this.view)!, on = this.view !== 'none';
    $('overlayBtn').classList.toggle('on', on);
    $('overlayBtn').querySelector('.lbl')!.textContent = on ? v.name : 'Views';
    $('overlayBtn').title = `Map views (V steps through them)${on ? `. Showing: ${v.name}` : ''}`;
    $('viewClearBtn').classList.toggle('hidden', !on);
  }
  /** The list of map views, under the Views button. */
  private viewMenu(): void {
    const el = $('viewMenu');
    if (!el.classList.toggle('hidden')) this.focus('views');
    if (!el.classList.contains('hidden')) el.innerHTML = this.views().map((v) => `<button data-view="${v.id}"${v.id === this.view ? ' class="on"' : ''}><b>${v.name}</b><span>${v.blurb}</span></button>`).join('');
  }

  /** The key to a "by town" map view (set by main while one is showing): a colour, whose it is, and a figure. */
  legend: { color: string; id: string; figure: string }[] | null = null;
  /** Or the key to one of the other views (desirability, services...), with its own title and labels. */
  fieldLegend: Legend | null = null;
  /** Online: whose cars are on each road (see the `edges` message). */
  whose: { towns: string[]; who: Uint8Array; load: number[] } | null = null;
  private names = new Map<string, string>();
  private lastLegend = '';
  /** The shared world hides the left column the legend lives in: its shell shows the key instead. */
  legendSink: ((html: string) => void) | null = null;
  private renderLegend(): void {
    const el = $('legend'), me = this.world.plots?.me, f = this.fieldLegend;
    const html = f ? `<h4>${f.title}</h4>` + (f.scale ? `<div class="key-scale" style="background:${f.scale.css}"></div><div class="key-ticks">${f.scale.ticks.map((t) => `<span>${t}</span>`).join('')}</div>` : '') + f.rows.map((r) => `<div class="row"><span><i class="dot" style="background:${r.color}"></i>${r.label}</span><b>${r.figure}</b></div>`).join('') + (f.note ? `<p class="hint" style="margin:6px 0 0">${f.note}</p>` : '')
      + (f.picks ? `<div class="key-picks">${f.picks.map((p) => `<button type="button" data-reach="${p.id}"${p.on ? ' class="on"' : ''}>${p.label}</button>`).join('')}</div>` : '')
      : this.legend ? `<h4>${this.view === 'trafficBy' ? 'Whose cars are on the road' : 'Whose smog it is'}</h4>` + this.legend.map((r) =>
      `<div class="row"><span><i class="dot" style="background:${r.color}"></i>${r.id ? (r.id === me ? 'Your town' : (this.names.get(r.id) ?? 'A town').replace(/[<>&]/g, '')) : 'Downtown and the rest'}</span><b>${r.figure}</b></div>`).join('')
      + (this.view === 'trafficBy' && !this.whose ? '<p class="hint" style="margin:6px 0 0">Only online: the server knows where each car lives.</p>' : '') : '';
    if (html === this.lastLegend) return;
    this.lastLegend = html;
    if (this.legendSink) { this.legendSink(html); return; }
    el.innerHTML = html;
    el.classList.toggle('hidden', !html);
  }

  /** The graphics level (see View.graphics). Called with true, steps to the next one first (set by main). */
  graphics: ((next?: boolean) => 'high' | 'medium' | 'low') | null = null;
  /** Automatic quality (see render/detail.ts). Called with true, switches it first (set by main). */
  autoQuality: ((flip?: boolean) => boolean) | null = null;
  /** Zoomed-out detail, 0 to 100 (see render/detail.ts). Called with a value, sets it first (set by main). */
  detail: ((value?: number) => number) | null = null;
  /** Zoom the camera about the middle of the screen (set by main). */
  zoom: ((factor: number) => void) | null = null;

  private currentSpeed = 1;
  private lastSpeed = 1;

  private speed(s: number): void {
    if (s) this.lastSpeed = s;
    this.currentSpeed = s;
    this.setSpeed(s);
    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) => b.classList.toggle('on', +b.dataset.speed! === s));
  }

  /** The drop-down of sizes under each building in the Build menu. */
  private readonly sizeMenu: SizeMenu;
  private routeTiles = '';
  private districtTiles = '';
  /** The dock category whose tray is open (null: none). */
  private cat: string | null = null;

  /** Show one section of the Build menu. */
  private shelf(k: number): void {
    this.shelfOn = k;
    document.querySelectorAll<HTMLElement>('#placeCats [data-shelf]').forEach((t) => t.classList.toggle('on', +t.dataset.shelf! === k));
    // (Utilities: the four services, and the plants of the one picked: see utilityMenu.ts)
    document.querySelectorAll<HTMLElement>('#placeTools [data-shelf]').forEach((t) => t.classList.toggle('hidden', +t.dataset.shelf! !== k || (!!t.dataset.of && t.dataset.of !== this.service)));
    document.querySelectorAll<HTMLElement>('#placeTools [data-svc]').forEach((t) => t.classList.toggle('on', t.dataset.svc === this.service));
    // (a building picked on another shelf is put down: its ghost would follow the pointer with no tile lit to say what it is)
    const held = document.querySelector<HTMLElement>(`#placeTools [data-tool="${this.tools.tool}"]`);
    if (held && +held.dataset.shelf! !== k) this.tools.setTool('inspect');
  }

  /** The service whose plants the Utilities shelf shows. */
  private service: ServiceId = 'power';
  /** The shelf on show. */
  private shelfOn = 0;

  private buildPalette(): void {
    const tile = (parent: string, attr: string, value: string, html: string, title: string) => {
      const b = document.createElement('button');
      b.setAttribute(`data-${attr}`, value);
      b.title = title;
      b.innerHTML = html;
      $(parent).appendChild(b);
    };
    for (const t of Object.values(ROAD_TYPES)) {
      if (t.hidden) continue;
      const perMetre = t.cost * t.lanes * (t.id === 'highway' ? 2 : t.oneWay ? 1 : 2);
      tile('roadTools', 'road', t.id, `<i class="sw road-${t.id}"></i><b>${t.name}</b><small>$${perMetre}/m</small>`, t.blurb);
    }
    // Connect first: the easy way to join roads to a highway (the templates below are for placing one exact design).
    tile('ixTools', 'tool', 'connect', '<b>Connect</b><small>ramps worked out for you</small>', 'The easy way to join a highway to your roads. Click a highway, then every road or highway that should connect to it: the ramps are worked out for you, at any angle. Enter builds.');
    $('ixTools').lastElementChild!.classList.add('pick');
    for (const [id, t] of Object.entries(INTERCHANGES)) tile('ixTools', 'ix', id, `<b>${t.name}</b><small>interchange</small>`, `${t.blurb} (Or use Connect, and the ramps are worked out for you.)`);
    tile('transitTools', 'tool', 'busRoute', `<b>Bus route</b><small>$${fmt(RATES.bus)} a bus</small>`, 'Click stops along roads, then the first stop again to close the loop');
    tile('transitTools', 'tool', 'metroLine', `<b>Subway</b><small>$${fmt(RATES.metroStation)} a station + tunnel</small>`, 'Click stations anywhere on land, then the first one again to close the loop. The trains run underground, out of the traffic, and people walk up to 800 m to a station: the way to take cars off the roads where homes and jobs are dense.');
    tile('transitTools', 'tool', 'railLine', `<b>Railway</b><small>$${fmt(RATES.railStation)} a station + track</small>`, 'Click stations anywhere, then the first one again to close the loop. Trains run on their own track above ground, carrying people (who walk up to 800 m to a station) and freight: a freight rail yard within 400 m of a station sends goods along the line, to the other yards on it, and off the map if a station stands near the edge (the main line).');
    tile('transitTools', 'tool', 'tramRoute', `<b>Tram line</b><small>$${fmt(RATES.tram)} a tram + track</small>`, 'Click stops along roads, then the first stop again to close the loop. Rails are laid in the road between stops. A tram carries three busloads, and people who would not take the bus will ride it.');
    const jCost: Record<string, string> = { roundabout: `$${fmt(roundaboutCost(1))}`, bigRoundabout: `$${fmt(roundaboutCost(2))}` };
    for (const [id, t] of Object.entries(JUNCTION_TOOLS)) tile('junctionTools', 'tool', id, `<b>${t.label}</b><small>${jCost[id]}</small>`, t.title);
    // Zoning: paint road frontage; the city decides what gets built there.
    // One cluster per group (Homes, Shops, Offices, Industry and farms), its name over its tiles, so a row that
    // wraps breaks between groups and never strands one tile; Clear zoning gets a cluster of its own at the end.
    const cluster = (name: string) => {
      const c = document.createElement('div');
      c.className = 'tcluster';
      c.innerHTML = `<span class="tgroup">${name}</span>`;
      $('zoneTools').appendChild(c);
      return c;
    };
    let group = '', into: HTMLElement | null = null;
    for (const z of ZONE_ORDER) {
      if (ZONES[z].group !== group) into = cluster(group = ZONES[z].group);
      tile('zoneTools', 'zone', z, `<i class="sw" style="background:${ZONES[z].color}"></i><b>${ZONES[z].name}</b>`, `${ZONES[z].blurb} Click or drag along a road; near the middle zones both sides.${ZONE_KEYS.includes(z) ? ` (key ${ZONE_KEYS.indexOf(z) + 1})` : ''}`);
      into!.appendChild($('zoneTools').lastElementChild!);
    }
    into = cluster('');
    into.classList.add('tclear');
    tile('zoneTools', 'zone', 'none', '<i class="sw" style="background:#fff"></i><b>Clear zoning</b>', 'Take the zoning off a road. Buildings already there stay.');
    into.appendChild($('zoneTools').lastElementChild!);
    // The Build menu, laid out like a furniture catalogue: a row of sections, and in each a shelf of framed pictures.
    // Services come first (they are the ones only a mayor builds); the rest the city also builds by itself on zoned land.
    const cats = $('placeCats');
    for (const [k, c] of BUILD_SECTIONS.entries()) {
      const t = document.createElement('button');
      t.dataset.shelf = String(k);
      t.title = c.blurb;
      t.innerHTML = `<svg viewBox="0 0 20 20" class="line">${c.icon}</svg><span>${c.name}</span>`;
      cats.appendChild(t);
      if (c.name === 'Utilities') { this.utilityTiles(tile, k); continue; }
      for (const kind of c.kinds) {
        const info = kind === 'subdivide' ? null : KINDS[kind];
        const size = !info ? 'houses on a road' : sizeCaption(kind as BuildingKind, 'medium', this.tools.style);
        const perk = info ? PERKS[kind as BuildingKind] : undefined;
        const good = perk ? ` Homes within ${metres(perk.within * FULL_SHARE)}: +${perk.points} desirability, fading to nothing at ${metres(perk.within)}${perk.beside ? ` (but ${perk.beside.points} within ${perk.beside.within} m)` : ''}.` : '';
        const title = !info ? 'Click a road to line both sides with houses (and zone it for houses)'
          : isUtility(kind as BuildingKind) ? `$${fmt(info.cost)} to build, $${fmt(RATES.utility[kind as BuildingKind] ?? 0)} a game day to run. Supplies ${supplies(kind as BuildingKind)}, wherever it stands: homes don't need to be near it. ${UTILITY_NOTE[kind as BuildingKind] ?? ''}`
          : isTerminal(kind as BuildingKind) ? `$${fmt(info.cost)} to build; ${info.jobs} jobs. ${UTILITY_NOTE[kind as BuildingKind] ?? ''}`
          : `${size}.${good}${UTILITY_NOTE[kind as BuildingKind] ? ` ${UTILITY_NOTE[kind as BuildingKind]}` : ''}${isParking(kind as BuildingKind) ? ` Buildings within ${PARKING_REACH} m use it when their own spaces are full: tarmac is laid across to them.` : ''} Free in a sandbox; online, $${fmt(placeCost(kind as BuildingKind))}${perk ? '' : ' to bring it in ahead of demand'}.`;
        // (along the bottom of each building's tile, a strip that opens its sizes: see sizeMenu)
        const strip = info ? `<span class="size-strip" title="Pick a size"><span>${modelName(kind as BuildingKind, this.tools.sizeFor(kind as BuildingKind))}</span></span>` : '';
        tile('placeTools', 'tool', kind, `<span class="frame"><img alt="" data-pic="${kind === 'subdivide' ? 'house' : kind}"></span><b>${info ? info.name : 'Subdivision'}</b><small>${size}</small>${strip}`, info ? `${title} Pick another model (by density and footprint) on the strip along the bottom.` : title);
        ($('placeTools').lastElementChild as HTMLElement).dataset.shelf = String(k);
        if (info) ($('placeTools').lastElementChild as HTMLElement).classList.add('sized');
      }
    }
    cats.addEventListener('click', (e) => { const t = (e.target as HTMLElement).closest<HTMLElement>('[data-shelf]'); if (t) this.shelf(+t.dataset.shelf!); });
    this.shelf(0);
    const kinds = [...new Set([...BUILD_SECTIONS.flatMap((c) => c.kinds).map((k) => (k === 'subdivide' ? 'house' : k)),
      ...UTILITY_SERVICES.flatMap((v) => utilityModels(v).map((m) => (m.size === 'medium' ? m.kind : m.key)))])];
    buildingThumbs(kinds, (kind, url) => document.querySelectorAll<HTMLImageElement>(`#placeTools img[data-pic="${kind}"]`).forEach((img) => { img.src = url; }));
    // One listener for every tile, and one for the dock.
    $('tray').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('.tiles button');
      if (!b) return;
      const d = b.dataset, t = this.tools;
      if ((e.target as HTMLElement).closest('.size-strip') && d.tool && d.tool in KINDS) { this.sizeMenu.toggle(d.tool as BuildingKind, b.querySelector<HTMLElement>('.size-strip')!); return; }
      if (d.svc) { this.service = d.svc as ServiceId; this.shelf(this.shelfOn); return; }
      if (d.road) t.setRoadType(d.road as RoadTypeId);
      else if (d.ix) t.setInterchange(d.ix as InterchangeKind);
      else if (d.zone) t.setZoneTool(d.zone as ZoneId | 'none');
      else if (d.route) { t.selected = { route: +d.route }; t.setTool('inspect'); this.cat = 'transit'; this.onToolChange(); t.refresh(); }
      else if (d.foliage) t.setPlantTool(d.foliage as FoliageKind | 'clear');
      else if (d.district) this.districtAction(d.district === 'new' ? 'new' : d.district === 'none' ? 'erase' : 'pick', +d.district);
      else if (d.tool) { if (d.size) t.setSize(d.tool as BuildingKind, d.size as SizeId); t.setTool(d.tool as ToolId); }
    });
    $('dock').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-cat]');
      if (b) this.pickCat(b.dataset.cat!);
    });
  }

  /**
   * The Utilities shelf: a tile for each service (Power, Water, Wastewater, Trash), then, for the one picked, a tile
   * for each of its plants at each size, with what it makes and what it costs. The size goes with the tile: no strip.
   */
  private utilityTiles(tile: (parent: string, attr: string, value: string, html: string, title: string) => void, k: number): void {
    const last = () => $('placeTools').lastElementChild as HTMLElement;
    for (const v of UTILITY_SERVICES) {
      tile('placeTools', 'svc', v.id, `<span class="frame svc"><svg viewBox="0 0 20 20" class="line">${v.icon}</svg></span><b>${v.name}</b><small>${utilityModels(v).length} to choose from</small>`, `${v.name}: ${v.blurb.toLowerCase()}. Shows each of them, at each size.`);
      last().dataset.shelf = String(k);
      last().classList.add('svc');
    }
    for (const v of UTILITY_SERVICES) for (const m of utilityModels(v, RATES.utility)) {
      const pic = m.size === 'medium' ? m.kind : m.key;
      tile('placeTools', 'tool', m.kind, `<span class="frame"><img alt="" data-pic="${pic}"></span><b>${m.name}</b><small>${m.makes.toLocaleString('en-US')} homes${m.also.length ? ' +' : ''}</small><small>$${fmt(m.price)}</small>`,
        `${m.name}: ${makesText(v, m)}, wherever it stands: homes don't need to be near it. $${fmt(m.price)} to build, $${fmt(m.upkeep)} a game day to run. ${UTILITY_NOTE[m.kind] ?? ''}`);
      Object.assign(last().dataset, { shelf: String(k), of: v.id, size: m.size, model: modelKey(m.kind, m.size) });
    }
  }

  /** A phone: the tray is folded away (not closed: the tool stays in hand) while a card is open over it. */
  private trayFolded = false;
  /** The tool in hand the last time it changed. */
  private lastTool: ToolId = 'inspect';
  /** The Transit tray is open on one of the lines (a line's tile was clicked): it closes when that line is let go. */
  private lineOpen = false;

  /**
   * On a phone the panels share a small screen, so the one just opened comes first and the others that would
   * overlap it fold away until they are opened again: a card (the inspector, the news, a figures card, help)
   * folds the tray and the town card; a tray closes the cards; the views list and the camera's buttons are
   * short-lived and close when anything else opens. (The town card, opened, also hides the offers and the
   * map key under it, in CSS.) On a bigger screen everything stays where it is.
   */
  private focus(on: 'tray' | 'sheet' | 'camera' | 'goals' | 'views'): void {
    if (!window.matchMedia('(max-width: 720px)').matches) return;
    if (on !== 'sheet') {
      if (!$('inspector').classList.contains('hidden')) { this.tools.selected = null; this.onInfo(null); }
      for (const k of SHEETS) $(k).classList.add('hidden');
      $('help').classList.remove('open');
    }
    if ((on === 'sheet' || on === 'views') && this.cat && !this.trayFolded) { this.trayFolded = true; $('tray').classList.add('hidden'); }
    if (on !== 'camera') $('camera').classList.remove('open');
    if (on !== 'views') $('viewMenu').classList.add('hidden');
    if (on === 'sheet' || on === 'tray' || on === 'views') $('goals').classList.add('shut');
  }

  /** A dock button: open that category's tray (and take up its usual tool), or close it if it is open. */
  private pickCat(cat: string): void {
    const t = this.tools;
    // (a tray folded away on a phone while something else was open comes back with its own button)
    if (cat !== 'inspect' && this.cat === cat && this.trayFolded) { this.trayFolded = false; this.focus('tray'); this.onToolChange(); return; }
    if (cat === 'inspect' || this.cat === cat) { this.cat = null; t.setTool('inspect'); return; }
    this.cat = cat;
    this.trayFolded = false;
    this.focus('tray');
    // (each tray's usual tool, or one this town has unlocked; if none is, the tray opens with nothing in hand)
    const open = (key: string | null) => !this.lockOf(key);
    if (cat === 'land') t.setTool('claim');
    else if (cat === 'bulldoze') t.setTool('bulldoze');
    else if (cat === 'roads') t.setRoadType(open(`road:${t.roadType}`) ? t.roadType : 'street');
    else if (cat === 'zones') t.setZoneTool(open(`zone:${t.zoneType}`) ? t.zoneType : 'res-low');
    else if (cat === 'terrain' && open('terrain')) t.setTool('fill');
    else if (cat === 'transit' && open('transit:bus')) t.setTool('busRoute');
    else { t.setTool('inspect'); this.cat = cat; this.onToolChange(); } // nothing in hand until a tile is picked
  }

  private static catOf(tool: ToolId): string | null {
    switch (tool) {
      case 'inspect': return null;
      case 'road': case 'addLane': case 'removeLane': case 'oneWay': case 'move': case 'interchange': case 'connect': return 'roads';
      case 'zone': case 'district': return 'zones';
      case 'roundabout': case 'bigRoundabout': return 'junctions';
      case 'busRoute': case 'tramRoute': case 'metroLine': case 'railLine': case 'stopAdd': case 'stopRemove': return 'transit';
      case 'fill': case 'dig': case 'raise': case 'lower': case 'flatten': case 'smooth': case 'plant': return 'terrain';
      case 'claim': return 'land';
      case 'bulldoze': return 'bulldoze';
      default: return 'place';
    }
  }

  onToolChange = () => {
    const t = this.tools;
    // The tray follows the tool (so the keyboard shortcuts open the right one); a tray opened by hand stays until closed.
    const own = Hud.catOf(t.tool);
    // (the Transit tray goes with its tool, as Roads does: put the tool down and it closes, unless a line is open in it)
    const putDown = Hud.catOf(this.lastTool) === 'transit' && t.tool === 'inspect' && t.selected?.route === undefined;
    this.lastTool = t.tool;
    if (own && own !== this.cat) this.trayFolded = false;
    if (own) this.cat = own;
    else if (this.cat === 'transit' && putDown) this.cat = null;
    else if (this.cat && !['junctions', 'services', 'place', 'transit'].includes(this.cat)) this.cat = null;
    const cat = this.cat;
    this.lineOpen = cat === 'transit' && t.tool === 'inspect' && t.selected?.route !== undefined;
    this.toolView();
    document.querySelectorAll<HTMLElement>('#dock [data-cat]').forEach((b) => b.classList.toggle('on', b.dataset.cat === (cat ?? 'inspect')));
    let open = false;
    document.querySelectorAll<HTMLElement>('#tray .sec').forEach((sec) => { const on = sec.dataset.sec === cat; sec.classList.toggle('on', on); open ||= on; });
    if (!cat) this.trayFolded = false;
    $('tray').classList.toggle('hidden', !open || this.trayFolded);
    document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t.tool && (!b.dataset.size || b.dataset.size === t.sizeFor(t.tool as BuildingKind))));
    document.querySelectorAll<HTMLButtonElement>('[data-road]').forEach((b) => b.classList.toggle('on', t.tool === 'road' && b.dataset.road === t.roadType));
    document.querySelectorAll<HTMLButtonElement>('[data-ix]').forEach((b) => b.classList.toggle('on', t.tool === 'interchange' && b.dataset.ix === t.ixKind));
    document.querySelectorAll<HTMLButtonElement>('[data-foliage]').forEach((b) => b.classList.toggle('on', t.tool === 'plant' && b.dataset.foliage === t.foliage));
    document.querySelectorAll<HTMLButtonElement>('[data-zone]').forEach((b) => b.classList.toggle('on', t.tool === 'zone' && b.dataset.zone === t.zoneType));
    // Your bus routes, as tiles beside the Bus route tool: click one to change its stops and buses, or to discontinue it.
    const mine = this.world.routes.filter((r) => !r.owner || r.owner === this.world.plots?.me);
    const key = mine.map((r) => `${r.id}:${r.stops.length}:${r.buses}`).join() + `|${t.selected?.route ?? ''}`;
    if (key !== this.routeTiles) {
      this.routeTiles = key;
      $('transitTools').querySelectorAll('[data-route]').forEach((b) => b.remove());
      for (const r of mine) {
        const b = document.createElement('button');
        b.dataset.route = String(r.id);
        b.title = `${r.name}. Change this route: add or remove stops and buses, or discontinue it`;
        b.classList.toggle('on', t.selected?.route === r.id);
        b.innerHTML = `<i class="sw" style="background:${r.color}"></i><b>${r.name}</b><small>${r.stops.length} ${MODES[modeOf(r)].stop}s · ${r.buses} ${vehicleWord(modeOf(r), r.buses)}</small>`;
        $('transitTools').appendChild(b);
      }
    }
    // Districts, as tiles after the zones: found one, paint one of yours, or rub out.
    const ds = this.world.districts.list.filter((d) => !d.owner || d.owner === this.world.plots?.me);
    const dkey = ds.map((d) => `${d.id}:${d.name}:${d.policies.length}`).join() + `|${t.tool === 'district' ? t.districtId : ''}`;
    if (dkey !== this.districtTiles) {
      this.districtTiles = dkey;
      $('zoneTools').querySelectorAll('[data-district]').forEach((b) => b.remove());
      const add = (id: string, html: string, title: string, on: boolean) => {
        const b = document.createElement('button');
        b.dataset.district = id;
        b.title = title;
        b.innerHTML = html;
        b.classList.toggle('on', on);
        ($('zoneTools').querySelector('.tclear') ?? $('zoneTools')).appendChild(b); // (beside Clear zoning)
      };
      add('new', '<b>+ District</b><small>name an area</small>', 'Found a district: paint it over the map, then give it its own policies (free transit, traffic calming, a heavy traffic ban, a high-rise ban).', false);
      for (const d of ds) add(String(d.id), `<i class="sw" style="background:${d.color}"></i><b>${d.name}</b><small>${d.policies.length ? `${d.policies.length} polic${d.policies.length > 1 ? 'ies' : 'y'}` : 'no policies'}</small>`, 'Paint this district, and change its policies', t.tool === 'district' && t.districtId === d.id);
      if (ds.length) add('none', '<i class="sw" style="background:#fff"></i><b>Undistrict</b>', 'Rub districts out', t.tool === 'district' && t.districtId === null);
    }
    $('roadOpts').classList.toggle('hidden', t.tool !== 'road');
    $('ixOpts').classList.toggle('hidden', t.tool !== 'interchange' && t.tool !== 'connect');
    $('ixBuild').classList.toggle('hidden', t.tool !== 'connect' || typeof t.connection() === 'string');
    $('ixFlip').textContent = t.tool === 'connect' ? (t.ixFlip ? 'Loops' : 'Flyovers') : 'Flip';
    $('brushOpts').classList.toggle('hidden', t.tool !== 'fill' && t.tool !== 'dig' && t.tool !== 'raise' && t.tool !== 'lower' && t.tool !== 'flatten' && t.tool !== 'smooth' && t.tool !== 'plant' && t.tool !== 'district');
    $('brushStrength').classList.toggle('hidden', !t.hasStrength);
    const strength = BRUSH_STRENGTHS.find((s) => s.k === t.strength)!;
    $('brushStrength').textContent = t.tool === 'plant' ? strength.plant : strength.name;
    const placing = t.tool in KINDS;
    $('styleOpts').classList.toggle('hidden', !placing);
    if (placing) $('styleName').textContent = brandOf(t.tool as BuildingKind, t.style) ?? '';
    $('cancelBtn').classList.toggle('hidden', t.tool === 'inspect');
    $('areaBtn').classList.toggle('hidden', !t.areaTool);
    $('areaBtn').classList.toggle('on', t.areaMode);
    // The Build / Move switch: for fingers, once one has touched the map (or on a phone-sized window), with a tool in hand.
    $('modeBtn').classList.toggle('hidden', t.tool === 'inspect' || !(t.touched || window.innerWidth <= 720));
    $('modeBtn').textContent = t.touchMode === 'build' ? 'Draw' : 'Move'; // (not "Build": that is the button that builds a planned interchange)
    $('modeBtn').classList.toggle('on', t.touchMode === 'build');
    // Move mode aims the tool at a crosshair in the middle of the map; Place builds there.
    $('placeBtn').classList.toggle('hidden', !t.aiming);
    const aim = $('aim'), at = t.aimPoint();
    aim.classList.toggle('hidden', !t.aiming);
    aim.style.left = `${at.x}px`; aim.style.top = `${at.y}px`;
    $('curveBtn').classList.toggle('on', t.curve);
    $('ixFlip').classList.toggle('on', t.ixFlip);
    $('ixSize').textContent = `${Math.round(t.ixScale * 100)}%`;
    $('rampBtn').textContent = `${t.rampLanes}-lane ramps`;
    $('rampBtn').classList.toggle('on', t.rampLanes === 2);
    $('sideBtn').classList.toggle('hidden', !!ROAD_TYPES[t.roadType].oneWay);
    $('sideBtn').textContent = t.oneSide ? 'One-way' : t.roadType === 'highway' ? 'Both sides' : 'Two-way';
    $('sideBtn').classList.toggle('on', t.oneSide);
    $('brushSize').textContent = `${t.brush * 2} m`;
    $('levelLabel').textContent = t.level < 0 ? 'Tunnel' : t.level ? `${LEVEL_NAMES[t.level]} (${Math.round(t.level * LEVEL_H)} m)` : LEVEL_NAMES[0]; // (how high, in metres: "Higher" alone says little)
    $('bridgeLabel').textContent = t.bridge === 'auto' ? 'Auto' : BRIDGES[t.bridge].name;
    $('decksLabel').textContent = t.decks === 1 ? 'Single' : t.decks === 2 ? 'Double' : 'Triple';
    $('decksBtn').classList.toggle('on', t.decks > 1);
    ($('decksBtn') as HTMLButtonElement).disabled = !canStack(t.roadType); // (stroads, ramps: single-deck only)
  };

  bindRoadOpts(): void {
    const t = this.tools;
    $('curveBtn').addEventListener('click', () => { t.curve = !t.curve; this.onToolChange(); });
    $('levelUp').addEventListener('click', () => t.stepLevel(1));
    $('levelDown').addEventListener('click', () => t.stepLevel(-1));
    $('bridgeBtn').addEventListener('click', () => t.cycleBridge());
    $('decksBtn').addEventListener('click', () => t.cycleDecks());
    $('ixFlip').addEventListener('click', () => t.flipInterchange());
    $('rampBtn').addEventListener('click', () => t.setRampLanes(t.rampLanes === 1 ? 2 : 1));
    $('sideBtn').addEventListener('click', () => t.toggleOneSide());
    $('ixBuild').addEventListener('click', () => t.buildConnection());
    $('styleBtn').addEventListener('click', () => { t.nextStyle(); this.onToolChange(); });
    $('ixSmaller').addEventListener('click', () => t.sizeInterchange(-0.1));
    $('ixBigger').addEventListener('click', () => t.sizeInterchange(0.1));
    $('brushSmaller').addEventListener('click', () => t.setBrush(t.brush - 4));
    $('brushBigger').addEventListener('click', () => t.setBrush(t.brush + 4));
    $('brushStrength').addEventListener('click', () => t.setStrength(BRUSH_STRENGTHS[(BRUSH_STRENGTHS.findIndex((s) => s.k === t.strength) + 1) % BRUSH_STRENGTHS.length].k));
    $('cancelBtn').addEventListener('click', () => t.cancel());
    $('finishBtn').addEventListener('click', () => t.finishLine());
    $('shapeBtn').addEventListener('click', () => {
      t.setShuttle(!t.shuttle);
      this.onMessage(t.shuttle ? 'Line: the first and last stops are its two ends, and vehicles run back and forth between them.' : 'Loop: the last stop joins back to the first, and vehicles run round.');
    });
    $('areaBtn').addEventListener('click', () => {
      t.setAreaMode(!t.areaMode);
      if (t.areaMode) this.onMessage('Area: drag a box over the map to use the tool on everything in it. (Shift and drag does the same.)');
    });
    $('modeBtn').addEventListener('click', () => {
      t.setTouchMode(t.touchMode === 'build' ? 'move' : 'build');
      this.onMessage(t.touchMode === 'build' ? 'Build: tap to place, or press and slide to aim, then lift. Two fingers move the map.' : 'Move: drag the map under the crosshair to aim, then press Place.');
    });
    $('placeBtn').addEventListener('click', () => t.placeAtAim());
    // The cards on the right share one place: opening one closes the others.
    $('popBtn').addEventListener('click', () => this.sheet('cityStats'));
    $('playersBtn').addEventListener('click', () => this.sheet('players'));
    $('mapBtn').addEventListener('click', () => { document.body.classList.toggle('map'); $('mapBtn').classList.toggle('on', document.body.classList.contains('map')); });
    $('goals').addEventListener('click', (e) => {
      const el = e.target as HTMLElement;
      if (el.closest('[data-skip]')) { if (t.remote) t.remote({ t: 'skip' }); else { this.world.goals.skip(this.world.plots?.me ?? 'local'); this.goals = this.world.goals.view(this.world.plots?.me ?? 'local'); } }
      else if (el.closest('.head')) { if (!$('goals').classList.toggle('shut')) this.focus('goals'); this.goalsTouched = true; }
      else if (el.closest<HTMLElement>('[data-tab]')) { this.goalsTab = el.closest<HTMLElement>('[data-tab]')!.dataset.tab!; this.goalsTouched = true; try { localStorage.setItem('goalsTab', this.goalsTab); } catch { /* (no storage) */ } this.renderGoals(); }
    });
    // Explanations: hovering shows them; so does a tap (phones have no hover), until the next tap anywhere.
    document.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('#influenceStat');
      const was = el?.classList.contains('tip');
      document.querySelectorAll('.tip').forEach((x) => x.classList.remove('tip'));
      if (el && !was) el.classList.add('tip');
    });
    window.addEventListener('keydown', (e) => { if (e.key === 'F3') { e.preventDefault(); this.showFps(!this.fpsOn); } });
    try { if (localStorage.getItem('fps') === '1') this.showFps(true); } catch { /* (no storage) */ }
    // Aqua window chrome (aqua.css): the red light closes a card the way its own button or key would.
    const closeSheet = () => this.sheet(null);
    aquaWindows([
      ...SHEETS.map((id) => ({ el: $(id), close: closeSheet })),
      { el: $('inspector'), close: () => { this.tools.selected = null; this.onInfo(null); } },
      { el: $('help'), close: (el: HTMLElement) => el.classList.remove('open') },
      { el: $('viewMenu'), title: 'Map views', close: (el: HTMLElement) => el.classList.add('hidden') },
      { el: $('modalCard'), close: () => $('modal').classList.add('hidden'), movable: false },
      { el: $('goals'), title: 'Your town', close: null, minimise: (el: HTMLElement) => { el.classList.toggle('shut'); this.goalsTouched = true; } },
      { el: $('scenario'), title: 'Scenario', close: null },
      { el: $('deals'), title: 'Offers', close: null },
      { el: $('legend'), close: () => this.pickView('none') },
      // The map of the region and the camera's buttons, in one window: the green light makes the map bigger, as M does.
      { el: $('corner'), title: 'Map', flavour: 'metal' as const, close: null, zoom: () => $('mapSize').click() },
    ]);
  }

  /** Show one of the cards on the right (or close it if it is the one showing). */
  private sheet(id: (typeof SHEETS)[number] | null): void {
    const was = id && !$(id).classList.contains('hidden');
    for (const k of SHEETS) $(k).classList.add('hidden');
    if (id && !was) {
      $(id).classList.remove('hidden');
      $('help').classList.remove('open');
      this.focus('sheet');
      this.tools.selected = null;
      this.onInfo(null);
    }
    this.renderLedger();
    this.renderApproval();
    this.renderInsight(true);
    this.renderLog();
  }

  private demandMemo: { at: number; d: { r: number; c: number; o: number; i: number } } | null = null;
  /**
   * The demand meters: the growth model's, worked out each game hour. Until its first hour (just after a load or a
   * new game) that is all zeros while the reasons beside it say otherwise, so until then they are worked out here.
   */
  private shownDemand(): { r: number; c: number; o: number; i: number } {
    const g = this.world.growth.demand;
    if (g.r || g.c || g.o || g.i || !this.world.buildings.size) return g;
    if (!this.demandMemo || performance.now() - this.demandMemo.at > 2000) this.demandMemo = { at: performance.now(), d: demandWhy(this.world.buildings.values(), this.stats?.drivers ?? 0, !!this.world.plots, this.world.living.education.workforce).demand };
    return this.demandMemo.d;
  }

  private lastInsight = '';
  private insightAt = 0;
  /** The happiness, demand and shortcut cards, whichever is open (they follow the city as it changes, every second or two). */
  private renderInsight(force = false): void {
    const open = (id: string) => !$(id).classList.contains('hidden');
    if (!force && performance.now() - this.insightAt < 1500) return;
    this.insightAt = performance.now();
    let html = '', id = '';
    if (open('happiness')) { id = 'happiness'; html = happinessHtml(happiness(this.world, this.segVolumes(), this.stats?.avgTrip ?? 300), !!this.world.plots); }
    else if (open('demandCard')) { id = 'demandCard'; html = demandHtml(this.world, this.stats?.drivers ?? 0, this.shownDemand()); }
    else if (open('keys')) { id = 'keys'; html = shortcutsHtml(this.tools.tool, window.matchMedia('(pointer: coarse)').matches, document.body.classList.contains('shared')); }
    if (!id || id + html === this.lastInsight) return;
    this.lastInsight = id + html;
    $(id).innerHTML = html;
  }

  /** Cars on each road segment right now (both directions). */
  segVolumes(): Map<number, number> {
    const v = new Map<number, number>(), vol = this.edgeVol;
    if (vol) this.edgeOrder().forEach((e, i) => v.set(e.seg, (v.get(e.seg) ?? 0) + (vol[i] ?? 0)));
    return v;
  }

  /** Where this player's town stands (online: sent by the server; in the Region alone: worked out here). */
  goals: GoalsView | null = null;
  private goalsTouched = false;
  /** The tab of the "Your town" card showing (remembered between visits). */
  private goalsTab = (() => { try { return localStorage.getItem('goalsTab') ?? 'town'; } catch { return 'town'; } })();
  private lastGoals = '';

  private renderGoals(): void {
    const g = this.goals, el = $('goals');
    el.classList.toggle('hidden', !g);
    if (!g) return;
    const bar = (have: number, want: number) => `<div class="meter"><i style="width:${Math.max(0, Math.min(100, (have / Math.max(1, want)) * 100))}%"></i></div>`;
    const needs = g.next ? g.next.needs.map((n) => `<span>${n.label}</span><b>${n.have.toLocaleString()} / ${n.want.toLocaleString()}</b>${bar(n.have, n.want)}${n.hint && n.have < n.want ? `<p class="hint chal">${n.hint[0].toUpperCase()}${n.hint.slice(1)}.</p>` : ''}`).join('') : '';
    const r = g.request;
    // Objectives: each one's open rung, with how far along it is (a rung that needs a bigger town says so instead).
    const objs = g.town.plots ? (g.objectives ?? []).map((o) => {
      const short = g.town.households < o.households;
      const have = o.have === null ? 'measuring' : `${o.have.toLocaleString()} / ${o.want.toLocaleString()}`;
      return `<span title="${o.text} Pays $${fmt(o.cash)} and ${o.influence} influence (step ${o.rung + 1} of ${o.rungs}).">${o.label}</span>${short ? `<b class="later">from ${o.households.toLocaleString()} households</b>${bar(g.town.households, o.households)}` : `<b>${have}</b>${bar(o.have ?? 0, o.want)}`}`;
    }).join('') : '';
    // The card has three tabs, so it stays short: the next tier and the residents' request; objectives and challenges; achievements.
    const tier = !g.town.plots ? '<p class="hint" style="margin:6px 0 0">Claim a plot (Land) to found your town.</p>' : g.next ? `<div class="need">${needs}</div><p class="hint" style="margin:5px 0 0">Reaching ${g.next.name} pays $${fmt(g.next.cash)} and ${g.next.influence} influence${g.next.opens?.length && this.world.plots && !this.world.economy.unlimited && !g.veteran ? `, and opens ${g.next.opens.map(unlockLabel).join(', ')}` : ''}.</p>` : '<p class="hint" style="margin:6px 0 0">A metropolis. There is always one more lane, though.</p>';
    const ask = r ? `<div class="ask"><h4>The residents ask</h4><p>${r.text}</p><div class="need"><span>So far</span><b>${r.have.toLocaleString()} / ${r.want.toLocaleString()}</b>${bar(r.have, r.want)}</div>
        <div class="foot"><span>Pays $${fmt(r.cash)} · ${r.influence} influence</span><button data-skip title="Ask for something else">Not now</button></div></div>` : '';
    const chals = g.challenges ?? [];
    const goals = `${objs ? `<div class="objs"><h4>Objectives</h4><div class="need">${objs}</div></div>` : ''}
      ${chals.length ? `<div class="objs"><h4>Challenges</h4><div class="need">${chals.map((c) => `<span title="${c.text} Pays $${fmt(c.cash)} and ${c.influence} influence.">${c.period === 'daily' ? 'Today' : 'This week'}${c.done ? ' ✓' : ''}</span><b>${c.done ? 'done' : `${c.have.toLocaleString()} / ${c.want.toLocaleString()}`}</b>${bar(c.have, c.want)}<p class="hint chal">${c.text} ${c.done ? '' : `Ends in ${until(c.ends)}.`}</p>`).join('')}</div></div>` : ''}`;
    const badges = g.badges ?? [], got = badges.filter((b) => b.earned).length;
    const shelf = badges.length ? `<div class="badges">${badges.map((b) => `<span class="badge${b.earned ? ' got' : ''}" title="${b.blurb}${b.earned ? ' (earned)' : ''}">${b.name}</span>`).join('')}</div><p class="hint" style="margin:6px 0 0">Hover or tap a badge for how to earn it.</p>` : '';
    const tabs = g.town.plots ? [
      { id: 'town', name: 'Next tier', html: tier + ask },
      { id: 'goals', name: `Goals${chals.filter((c) => !c.done).length + (g.objectives?.length ?? 0) ? ` · ${chals.filter((c) => !c.done).length + (g.objectives?.length ?? 0)}` : ''}`, html: goals.trim() || '<p class="hint" style="margin:6px 0 0">No objectives yet.</p>' },
      ...(badges.length ? [{ id: 'badges', name: `Badges · ${got}/${badges.length}`, html: shelf }] : []),
    ] : [];
    const tab = tabs.find((t) => t.id === this.goalsTab) ?? tabs[0];
    const html = `<div class="head" title="Show or hide"><span><h4>Your town</h4><b>${g.name}</b></span><small>${g.next ? `next: ${g.next.name}` : 'the top tier'}</small></div>
      <div class="body">${tab ? `<div class="tabs">${tabs.map((t) => `<button data-tab="${t.id}"${t === tab ? ' class="on"' : ''}>${t.name}</button>`).join('')}</div>${tab.html}` : tier}</div>`;
    if (html === this.lastGoals) return;
    this.lastGoals = html;
    if (!this.goalsTouched) el.classList.toggle('shut', window.innerWidth <= 720); // a phone starts with it folded
    el.innerHTML = html;
  }

  /** The scenario being played (set by main, alone only), shown on its own card. */
  scenario: ScenarioView | null = null;
  private lastScenario = '';

  private renderScenario(): void {
    const v = this.scenario, el = $('scenario');
    el.classList.toggle('hidden', !v);
    if (!v) return;
    const stars = (n: number) => `<span class="stars">${'★'.repeat(n)}${'☆'.repeat(3 - n)}</span>`;
    const days = Math.floor(v.left / 86400), hours = Math.floor((v.left % 86400) / 3600);
    const html = `<div class="head"><span><h4>Scenario</h4><b>${v.name}</b></span><small>${v.done ? 'judged' : `${days ? `${days} d ` : ''}${hours} h left`}</small></div>
      <div class="need">${v.goals.map((g) => `<span title="${g.next ? `Next star at ${g.next}` : 'Three stars'}">${g.label}</span><b>${g.value} ${stars(g.stars)}</b>`).join('')}</div>
      <p class="hint" style="margin:5px 0 0">${v.done ? 'Result' : 'Rating now'}: ${stars(v.stars)} (your weakest goal decides).</p>`;
    if (html === this.lastScenario) return;
    this.lastScenario = html;
    el.innerHTML = html;
  }

  /** The scenario's deadline has passed: its result. */
  showScenarioEnd(id: string): void {
    const v = this.scenario, sc = scenarioById(id);
    if (!v || !sc) return;
    const stars = (n: number) => `${'★'.repeat(n)}${'☆'.repeat(3 - n)}`;
    const title = ['Not this time', 'One star', 'Two stars', 'Three stars!'][v.stars];
    $('modalCard').innerHTML = `<h2>${title}</h2><p>${sc.name}: ${stars(v.stars)}. The rating is your weakest goal's.</p><div class="score">
      ${v.goals.map((g) => `<div class="row"><span>${g.label}</span><b>${g.value} ${stars(g.stars)}</b></div>`).join('')}
    </div><div class="acts"><button data-close>Keep building</button><button data-mode="${sc.mode}" data-scenario="${sc.id}" class="on">Try again</button></div>`;
    $('modal').classList.remove('hidden');
  }

  /** Why a tool can't be used yet, by its unlock key (world/unlocks.ts): the tier comes from the goals card, which online is the server's. */
  lockOf(key: string | null): string | null {
    if (!this.world.plots || this.world.economy.unlimited || this.goals?.veteran) return null;
    return lockReason(key, this.goals?.tier ?? 0, this.world.unlocks);
  }

  private lastLocks = '';
  /** Grey out the tiles in the tray this town hasn't unlocked yet. */
  private renderLocks(): void {
    const key = `${this.goals?.tier ?? 0}:${!!this.world.plots && !this.world.economy.unlimited && !this.goals?.veteran}:${Object.keys(this.world.unlocks).length}`;
    if (key === this.lastLocks) return;
    this.lastLocks = key;
    document.querySelectorAll<HTMLButtonElement>('#tray .tiles button').forEach((b) => {
      const k = tileKey(b.dataset), why = this.lockOf(k);
      b.classList.toggle('locked', !!why);
      b.querySelector('.lock')?.remove();
      if (why && k) b.insertAdjacentHTML('beforeend', `<em class="lock">at ${TIERS[this.world.unlocks[k].tier].name}</em>`);
    });
  }

  /** Somewhere else to show a message instead of the toast (the shared world's tool bar on a phone): true if it took it. */
  messageSink?: (text: string, error: boolean) => boolean;
  /** The live draft's line as it changes (what the draft box shows, in phone words). */
  onDraft?: (text: string) => void;
  /** Put before the live draft (the shared world's Straight / Curve: "Straight · "). */
  draftPrefix?: () => string;

  onMessage = (text: string, error = false) => {
    const t = $('toast');
    const phone = window.matchMedia('(pointer: coarse), (max-width: 720px)').matches;
    text = phoneText(text);
    if (this.messageSink?.(text, error)) return;
    // (an error stays up its time: a plain message that comes meanwhile waits behind it rather than covering it unread)
    if (!error && t.classList.contains('show') && t.classList.contains('error')) { this.newsQueue.push(text); return; }
    this.wireToast(t);
    t.textContent = text;
    t.className = `show${error ? ' error' : ''}`;
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => { t.className = ''; this.nextNews(); }, toastMs(error, this.newsQueue.length, phone));
    this.placeToast(t);
  };

  /** How far the toast is moved from where the CSS puts it, to keep clear of the menus open (toastPlace.ts). */
  private toastShift = { dx: 0, dy: 0 };
  private toastWatch = 0;
  private toastSwipe: number | null = null;
  /**
   * Keep the toast clear of every open menu and panel, now and every quarter second while it shows (menus open and
   * close under it). A few dozen box reads, only while a message is up.
   */
  private placeToast(t: HTMLElement): void {
    if (!t.classList.contains('show')) { clearInterval(this.toastWatch); this.toastWatch = 0; return; }
    if (!this.toastWatch) this.toastWatch = window.setInterval(() => this.placeToast(t), 250);
    if (this.toastSwipe !== null) return;
    const r = t.getBoundingClientRect(), s = this.toastShift;
    const at = { left: r.left - s.dx, top: r.top - s.dy, right: r.right - s.dx, bottom: r.bottom - s.dy };
    const panels: Box[] = [];
    for (const el of document.querySelectorAll(TOAST_CLEAR)) {
      const b = el.getBoundingClientRect();
      if (b.width && b.height) panels.push(b);
    }
    const next = placeToast(at, panels, { w: innerWidth, h: innerHeight });
    next.dx = Math.round(next.dx);
    next.dy = Math.round(next.dy);
    if (next.dx === s.dx && next.dy === s.dy) return;
    this.toastShift = next;
    t.style.translate = next.dx || next.dy ? `${next.dx}px ${next.dy}px` : '';
  }

  private toastWired = false;
  /** A tap or a swipe on the toast puts it away, with anything waiting behind it (it's all in the news log). */
  private wireToast(t: HTMLElement): void {
    if (this.toastWired) return;
    this.toastWired = true;
    const rest = () => { const s = this.toastShift; t.style.translate = s.dx || s.dy ? `${s.dx}px ${s.dy}px` : ''; };
    const dismiss = () => { clearTimeout(this.toastTimer); this.newsQueue.clear(); t.className = ''; rest(); this.placeToast(t); };
    t.addEventListener('pointerdown', (e) => { this.toastSwipe = e.clientY; t.setPointerCapture(e.pointerId); });
    t.addEventListener('pointermove', (e) => { const y0 = this.toastSwipe; if (y0 !== null && e.clientY < y0) t.style.translate = `${this.toastShift.dx}px ${this.toastShift.dy + e.clientY - y0}px`; });
    t.addEventListener('pointerup', () => { this.toastSwipe = null; dismiss(); });
    t.addEventListener('pointercancel', () => { this.toastSwipe = null; rest(); });
  }

  /** City news (growth, deals) queue up instead of overwriting each other. */
  private newsQueue = new ToastQueue();
  /** City news: shown in turn, and kept in the log under its kind (a guess from the words, if not given). */
  /** No city news (the shared world: only the answers to the player's own actions, by onMessage). */
  quiet = false;
  news(text: string, kind: NoticeKind = kindOf(text)): void {
    if (this.quiet) return;
    this.notices.add(kind, text, this.clock());
    this.toast(text);
  }
  private lastHall = { text: '', at: 0 };
  /**
   * A message from City Hall: shown even where city news is muted (the shared world), and up longer than a city message.
   * A player whose view spans several cities hears an announcement to every city once from each: the repeats are dropped.
   */
  announce(text: string): void {
    const now = Date.now();
    if (text === this.lastHall.text && now - this.lastHall.at < 15000) return;
    this.lastHall = { text, at: now };
    const line = `City Hall: ${text}`;
    this.notices.add('city', line, this.clock());
    this.onMessage(line);
    const t = $('toast');
    if (t.classList.contains('show') && t.textContent === phoneText(line)) {
      clearTimeout(this.toastTimer);
      this.toastTimer = window.setTimeout(() => { t.className = ''; this.nextNews(); }, Math.min(12000, 4000 + text.length * 50));
    }
  }
  private toast(text: string): void {
    this.newsQueue.push(text);
    if (!$('toast').classList.contains('show')) this.nextNews();
  }
  private clock(): number | null {
    return this.stats?.clock ?? null;
  }

  /** Everything the town has been told (the log card, behind the bell). */
  readonly notices = new Notices();
  /** What is going wrong, found every so often (see ui/advisor.ts); it tells the event bus, and the log listens. */
  private advisor = new Advisor((type, e) => this.world.events.emit(type, e));
  private advisedAt = 0;
  private logKind: NoticeKind | 'all' = 'all';
  private lastLog = '';

  /** Listen to the event bus: the advisor's problems go into the log, and the new ones are shown. */
  private listen(): void {
    const ev = this.world.events;
    ev.on('advice', (a) => { this.notices.add('advisor', `${a.title}. ${a.text}`, this.clock(), a.at, a.id); if (!this.quiet) this.toast(`Advisor: ${a.title}. Open the news (bell) for more.`); });
    ev.on('solved', (a) => this.notices.solve(a.id));
    $('logBtn').addEventListener('click', () => this.sheet('log'));
    $('log').addEventListener('click', (e) => {
      const t = e.target as HTMLElement, k = t.closest<HTMLElement>('[data-kind]'), at = t.closest<HTMLElement>('[data-at]');
      if (k) { this.logKind = k.dataset.kind as NoticeKind | 'all'; this.renderLog(); }
      if (at) { const [x, y] = at.dataset.at!.split(',').map(Number); this.showAt?.({ x, y }); }
    });
  }

  /** Look the town over (every 15 seconds or so, once the simulation has reported). */
  private runAdvisor(cash: number, rate: number | null): void {
    const now = performance.now();
    if (!this.stats || now - this.advisedAt < 15_000) return;
    this.advisedAt = now;
    this.advisor.update(advise(this.world, {
      edgeRatio: this.edgeRatio, edgeVol: this.edgeVol, edges: this.edgeOrder(),
      jNodes: this.junctions?.nodes ?? null, jDelay: this.jDelay, jQueue: this.jQueue,
      mood: this.mood ?? this.world.economy.mood(), cash, rate,
    }), now);
  }

  /** The log card: the advisor's standing problems, then the news, filtered by kind. */
  private renderLog(): void {
    const open = !$('log').classList.contains('hidden'), n = this.notices;
    if (open) n.markSeen();
    const unseen = n.unseen();
    $('logBtn').dataset.count = unseen ? String(Math.min(99, unseen)) : '';
    if (!open) return;
    const key = `${n.version}|${this.logKind}|${this.advisor.current.map((a) => a.id).join()}`;
    if (key === this.lastLog) return;
    this.lastLog = key;
    const safe = (t: string) => t.replace(/[<>&]/g, '');
    const show = (at?: { x: number; y: number }) => (at ? `<button class="show" data-at="${Math.round(at.x)},${Math.round(at.y)}">Show</button>` : '');
    const color = Object.fromEntries(NOTICE_KINDS.map((k) => [k.id, k.color]));
    const now = this.advisor.current.length
      ? this.advisor.current.map((a) => `<div class="advice"><p><b>${a.title}.</b> ${a.text}</p>${show(a.at)}</div>`).join('')
      : '<p class="hint">Nothing needs your attention right now.</p>';
    const chips = [{ id: 'all', name: 'All', color: '' }, ...NOTICE_KINDS].map((k) => `<button data-kind="${k.id}"${k.id === this.logKind ? ' class="on"' : ''}>${k.color ? `<i class="dot" style="background:${k.color}"></i>` : ''}${k.name}</button>`).join('');
    const list = n.list.filter((x) => this.logKind === 'all' || x.kind === this.logKind);
    const items = list.length ? list.map((x) => `<div class="item${x.solved ? ' solved' : ''}"><i class="dot" style="background:${color[x.kind]}"></i><div><small>${x.clock === null ? '' : clockLabel(x.clock)}${x.solved ? ' · sorted out' : ''}</small><p>${safe(x.text)}</p></div>${show(x.at)}</div>`).join('')
      : '<p class="hint">Nothing yet.</p>';
    $('log').innerHTML = `<h3>News</h3><h4>The advisor says</h4>${now}<div class="chips">${chips}</div>${items}`;
  }
  private nextNews(): void {
    const n = this.newsQueue.next();
    if (n) this.onMessage(n);
  }

  /** Pan the camera to a point (set by main). */
  showAt: ((p: { x: number; y: number }) => void) | null = null;
  private lastDeals: string | null = null;

  /** Set by main: persistence hooks. */
  /** Save under a name: into a slot of its own (slot null), or over the slot given. */
  saveGame: ((slot: string | null, name: string) => Promise<void>) | null = null;
  exportGame: (() => void) | null = null;
  importGame: ((f: File) => void) | null = null;
  listSaves: (() => Promise<SaveInfo[]>) | null = null;
  deleteSave: ((slot: string) => Promise<void>) | null = null;
  /** The slot this city was loaded from (or last saved to), and what it is called: Save offers to overwrite it. */
  current: { slot: string; name: string } | null = null;
  /** A name for a new save of this city. */
  suggestName: (() => string) | null = null;

  /** Show the zoning overlay even when the Zone tool isn't active (Z). */
  zoneView = false;

  /** Undo (or redo) the last edit; set by main. */
  undo?: (redo: boolean) => void;

  /** The shared world's Layers (sharedShell.ts): Escape closes that menu or clears the layers showing, ahead of the map view and the menu here. True: it did. */
  escapeLayers: (() => boolean) | null = null;

  /** Esc: open the menu, or close it if it's open. */
  toggleMenu(): void {
    if (!$('modal').classList.contains('hidden')) $('modal').classList.add('hidden');
    // (a card or the help panel is closed first: Esc steps back one thing at a time)
    else if (SHEETS.some((k) => !$(k).classList.contains('hidden'))) this.sheet(null);
    // (the inspector too: a transit line picked in the Transit view's list stays drawn on the map while it is open)
    else if (!$('inspector').classList.contains('hidden')) { this.tools.selected = null; this.onInfo(null); this.tools.refresh(); }
    else if ($('help').classList.contains('open')) $('help').classList.remove('open');
    else if (this.cat) { this.cat = null; this.onToolChange(); } // Esc closes an open tray first
    else if (this.escapeLayers?.()) { /* (the shared world's Layers took it) */ }
    else if (this.view !== 'none' && !this.toolViews.owns(this.view)) this.resetLayerView(); // then a map view, then the menu
    else void this.newGameMenu();
  }

  private menuPage: 'main' | 'load' | 'save' | 'new' | 'options' = 'main';

  /**
   * The menu (Esc). One short list; saving, loading, starting over and the
   * options each have a page of their own behind it. Online the world is the
   * server's: it is not saved here, and loading a city leaves the region.
   */
  async newGameMenu(page: Hud['menuPage'] = 'main'): Promise<void> {
    // The shared world (sharedShell.ts): nothing to quit to or load, and no tutorial; its You menu has the account and Advanced mode.
    // Its menu is only the settings, so Esc opens them straight away, in the map app's own look (shared.css).
    const shared = document.body.classList.contains('shared');
    if (shared && page === 'main') page = 'options';
    this.menuPage = page;
    const card = $('modalCard'), online = !!this.money || !!this.tools.remote;
    const g = this.graphics?.() ?? 'high';
    const picture = `<button data-picture><b>Graphics: ${{ high: 'High', medium: 'Medium', low: 'Low' }[g]}</b><span>${{ high: 'Sharp: every edge smoothed. Click for Medium, then Low.', medium: 'Screen resolution, with shadows. Click for Low.', low: 'Fastest: lower resolution, no shadows or streetlights, plainer trees, no people, smoke, ships or trains. Click for High.' }[g]}</span></button>`;
    const d = this.detail?.() ?? DETAIL_DEFAULT;
    const detailSlider = `<label class="file range"><b>Zoomed-out detail: <i id="detailName">${detailName(d)}</i></b><input type="range" id="detailRange" min="0" max="100" step="5" value="${d}"><span>How much is still drawn as you zoom out. Low keeps the frame rate up on a big map: buildings turn into plain boxes and then flat shapes, and cars, people, trees and shadows go sooner.</span></label>`;
    const autoButton = `<button data-auto><b>Automatic quality: ${this.autoQuality?.() ?? true ? 'on' : 'off'}</b><span>Draws fewer pixels and plainer buildings when the frame rate falls below about 30 a second, and more again when there is power to spare.</span></button>`;
    const fpsButton = autoButton + `<button data-fps><b>Frame rate counter: ${this.fpsOn ? 'on' : 'off'}</b><span>Pictures drawn a second, and how long the slowest 1% of frames took (stutter shows there). F3 too.</span></button>`
      + `<button data-layer-reset><b>Map views turn off by themselves: ${this.layerReset.enabled ? 'on' : 'off'}</b><span>Back to the plain map when you take up a build tool or go out to the globe. A tool's own view stays while it is in hand.</span></button>`;
    const back = shared ? '<div class="acts" style="margin-top:12px"><button data-close class="go">Close</button></div>' : '<div class="acts" style="margin-top:12px"><button data-page="main">Back</button></div>';
    card.classList.toggle('slim', page === 'main');
    if (page === 'main') {
      // Four plain choices; saving, loading and starting over live under Settings.
      card.innerHTML = shared ? `<h2>Menu</h2><div class="menu">
        <button data-close class="go">Resume</button>
        <button data-page="options">Settings</button>
      </div>` : `<h2>Menu</h2><div class="menu">
        <button data-close class="go">Resume</button>
        <button data-leave title="${online ? 'Leave the region' : 'Quit to the main menu'}">Quit</button>
        <button data-page="options">Settings</button>
        <button data-help title="How to play">How to play</button>
      </div>${online ? `<p class="foot">Your town carries on for ${MONEY.idleSeconds / 60} minutes after you leave, then waits for you. <a data-signout>Sign out</a></p>` : ''}`;
    } else if (page === 'options') {
      card.innerHTML = `<h2>Settings</h2><div class="modes">${picture}${detailSlider}${fpsButton}
        ${online ? '' : `<button data-unlimited${this.world.economy.unlimited ? ' class="on"' : ''}><b>Unlimited money: ${this.world.economy.unlimited ? 'on' : 'off'}</b><span>Building and buyouts cost nothing. Saved with the city.</span></button>
        <button data-page="save"><b>Save</b><span>Keep this city in this browser, under a name.</span></button>
        <button data-page="load"><b>Load</b><span>A city saved in this browser, or from a file.</span></button>
        <button data-page="new"><b>New game</b><span>Sandbox, Model City, the career, New York or a blank map.</span></button>`}
        ${online && !shared ? `<button data-page="load"><b>Load</b><span>A city saved in this browser, or from a file. You leave the region.</span></button>` : ''}
      </div>${back}`;
      // (the picture follows the slider as it moves; the setting is remembered in this browser)
      const range = card.querySelector<HTMLInputElement>('#detailRange');
      range?.addEventListener('input', () => { const v = this.detail?.(+range.value) ?? +range.value; card.querySelector('#detailName')!.textContent = detailName(v); });
    } else if (page === 'load') {
      const saves = (await this.listSaves?.().catch(() => [])) ?? [];
      const loads = saves.map((s) => saveRow(s, `data-load="${attr(s.slot)}"`, true)).join('');
      card.innerHTML = `<h2>Load</h2><p>${online ? 'Loading a city leaves the region; your town there carries on.' : 'The city you are playing is lost unless you save it first.'}</p><div class="modes">
        ${loads || '<p>Nothing saved in this browser yet.</p>'}
        <label class="file"><b>From a file</b><span>A city exported earlier as a .json file.</span><input type="file" id="importFile" accept=".json,application/json"></label>
        ${online ? '' : '<button data-export><b>Export this city to a file</b><span>Download it as a .json file, to keep or to move to another browser.</span></button>'}
      </div>${back.replace('"main"', '"options"')}`;
    } else if (page === 'save' && !online) {
      // A name for a new save, or one of the cities saved under a name to save over.
      const named = ((await this.listSaves?.().catch(() => [])) ?? []).filter((s) => !(s.slot in AUTO_SLOTS));
      const cur = this.current && named.some((s) => s.slot === this.current!.slot) ? this.current : null;
      card.innerHTML = `<h2>Save</h2><div class="modes">
        ${cur ? `<button data-save="${attr(cur.slot)}" data-name="${attr(cur.name)}" class="on"><b>Save "${html(cur.name)}"</b><span>Over its last save in this browser.</span></button>` : ''}
        <label class="file"><b>Save as a new city</b><span>Its name:</span>
          <span style="display:flex;gap:6px;align-items:center;margin:6px 0"><input type="text" id="saveName" maxlength="60" value="${attr(this.suggestName?.() ?? '')}" style="flex:1;min-width:0;margin:0;font:inherit;padding:4px 6px">
          <button type="button" id="saveDice" title="Random name" aria-label="Random name" style="flex:none;width:36px;height:32px;padding:0;text-align:center;font-size:18px;line-height:1">🎲</button></span>
          <button data-save="">Save</button></label>
        ${named.filter((s) => s.slot !== cur?.slot).map((s) => saveRow(s, `data-save="${attr(s.slot)}" data-name="${attr(s.name)}"`, false, 'Save over: ')).join('')}
      </div>${back.replace('"main"', '"options"')}`;
      const input = card.querySelector<HTMLInputElement>('#saveName')!;
      input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') card.querySelector<HTMLElement>('[data-save=""]')!.click(); });
      card.querySelector('#saveDice')!.addEventListener('click', () => { input.value = randomCityName(Math.random, input.value); input.dispatchEvent(new Event('input', { bubbles: true })); input.focus(); });
      setTimeout(() => input.select(), 0);
    } else {
      card.innerHTML = `<h2>New game</h2><p>The city you are playing is lost unless you save it first.</p><div class="modes">
        <button data-mode="sandbox"><b>Sandbox: Sprawlville</b><span>A young car suburb to grow however you like.</span></button>
        <button data-mode="model"><b>Model City</b><span>A town laid out to do well by the simulation's rules, to compare with Sprawlville.</span></button>
        <button data-mode="moses"><b>Career: Master Builder</b><span>A dense old city, ${CAREER.days} days and a mandate to build expressways.</span></button>
        <button data-mode="region"><b>The Region</b><span>The map the shared world uses, to yourself.</span></button>
        <button data-mode="nyc"><b>New York</b><span>The harbour and the five boroughs. Midtown is built; the rest is yours.</span></button>
        <button data-mode="blank"><b>Blank map</b><span>Nothing but grass and a budget.</span></button>
      </div>${back.replace('"main"', '"options"')}`;
    }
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
      ${this.scenario ? `<div class="row"><span>Rating</span><b>${'★'.repeat(this.scenario.stars)}${'☆'.repeat(3 - this.scenario.stars)}</b></div>` : ''}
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
    $('ledger').innerHTML = ledgerHtml(this.world, this.money);
  }

  /** Online: the region's approval and what is behind it (sent by the server). */
  mood: Mood | null = null;
  private lastMood = '';

  /** The approval card: each part's score, the figures behind it, and what would raise it. */
  renderApproval(): void {
    if ($('approval').classList.contains('hidden')) return;
    const html = approvalHtml(this.mood ?? this.world.economy.mood(), !!this.mood);
    if (html !== this.lastMood) $('approval').innerHTML = this.lastMood = html;
  }

  private lastInfo = '';
  onInfo = (html: string | null) => {
    const opening = !!html && $('inspector').classList.contains('hidden');
    if (opening) { for (const k of SHEETS) $(k).classList.add('hidden'); $('help').classList.remove('open'); }
    $('inspector').classList.toggle('hidden', !html);
    if (opening) this.focus('sheet');
    if (html && html !== this.lastInfo) $('inspector').innerHTML = html;
    this.lastInfo = html ?? '';
    // (the line open in the Transit tray was let go: the inspector closed, or something else was picked)
    if (this.lineOpen && this.tools.selected?.route === undefined) {
      this.lineOpen = false;
      if (this.cat === 'transit' && this.tools.tool === 'inspect') { this.cat = null; this.onToolChange(); }
    }
  };

  /** Called ~4×/s. */
  /** Is the frame rate counter showing (F3, or Settings)? Remembered in this browser. */
  get fpsOn(): boolean { return document.body.classList.contains('perf'); }
  showFps(on: boolean): void {
    document.body.classList.toggle('perf', on);
    try { localStorage.setItem('fps', on ? '1' : '0'); } catch { /* (no storage) */ }
  }

  /** The frame rate as last shown (the Feedback tab sends it along with a bug). */
  lastPerf: { fps: number; slowMs: number } | null = null;

  update(perf: { fps: number; slowMs: number; mainMs: number; simMs: number; calls: number; tris: number; gpuMs: number | null; gpu: string; step: number }): void {
    this.lastPerf = perf;
    const s = this.stats;
    if (s) {
      const [day, time] = clockLabel(s.clock).split(' ');
      $('clock').innerHTML = `<span class="day">${day} </span>${time}`; // (a phone shows only the time)
      $('statDriving').textContent = s.driving.toLocaleString();
      $('statDrivers').textContent = s.drivers.toLocaleString();
      $('statTrip').textContent = `${(s.avgTrip / 60).toFixed(1)} min`;
      $('statSpeed').textContent = `${Math.round(s.avgSpeed * 3.6)} km/h`;
      $('statInduced').textContent = `${s.induced >= 1 ? '+' : ''}${Math.round((s.induced - 1) * 100)}%`;
      $('statInduced').classList.toggle('up', s.induced > 1.05);
    }
    $('ridersStat').classList.toggle('hidden', !this.world.routes.length);
    if (s) $('statRiders').textContent = `${(s.riding + s.waiting).toLocaleString()}`;
    // The supply chain (see sim/supply.ts).
    const fr = s?.freight, n = (v: number) => Math.round(v).toLocaleString();
    $('freightStat').classList.toggle('hidden', !fr || fr.delivered + fr.imports + fr.exports < 0.5);
    $('shelvesStat').classList.toggle('hidden', !fr?.shops);
    $('travelStat').classList.toggle('hidden', !fr?.travellers);
    if (fr) {
      $('statFreight').textContent = `${n(fr.delivered)} · ${n(fr.imports)} · ${n(fr.exports)}`;
      $('statShelves').textContent = `${fr.bare} of ${fr.shops}`;
      $('statShelves').classList.toggle('up', fr.bare > 0);
      $('statTravel').textContent = fr.travellers.toLocaleString();
    }
    const e = this.world.economy;
    const cash = this.money ? this.money.cash : e.cash;
    // What the treasury is doing: per real hour online, yesterday's balance alone.
    const rate = this.money ? flowNet(this.money.hour) : e.yesterday ? ledgerNet(e.yesterday) : null;
    this.runAdvisor(cash, rate);
    this.renderLog();
    $('statRate').textContent = rate === null ? '' : `${rate < 0 ? '−' : '+'}$${fmt(Math.abs(rate))}${this.money ? '/hour' : ' yesterday'}`;
    $('statRate').classList.toggle('minus', (rate ?? 0) < 0);
    const town = this.goals?.town;
    $('statPop').textContent = (town && this.money ? town.households : this.world.census().houses).toLocaleString();
    $('popBtn').dataset.tip = `Households${town && this.money ? ' on your land' : ' in the city'}. Click for traffic and other figures.`;
    $('cityNote').textContent = this.money ? 'Traffic figures are for the whole region.' : '';
    this.renderGoals();
    this.renderScenario();
    this.renderLocks();
    this.renderLegend();
    $('statCash').textContent = e.unlimited && !this.money ? 'Unlimited' : `$${fmt(cash)}`;
    $('statCash').classList.toggle('neg', (!e.unlimited || !!this.money) && cash < 0);
    $('statApproval').textContent = `${Math.round(e.approval)}%`;
    const dm = this.shownDemand();
    for (const [id, v] of [['demR', dm.r], ['demC', dm.c], ['demO', dm.o], ['demI', dm.i]] as const) ($(id) as HTMLElement).style.height = `${3 + Math.max(0, Math.min(1, v)) * 97}%`;
    const pc = (v: number) => `${Math.round(Math.max(0, v) * 100)}%`;
    $('demand').dataset.tip = `Demand: how much the region wants more of each kind of building. Residential ${pc(dm.r)}, Commercial ${pc(dm.c)}, Office ${pc(dm.o)}, Industrial ${pc(dm.i)}. Zone frontage for whatever is high and it gets built. Click for why.`;
    $('statApproval').classList.toggle('low', e.approval < 35);
    this.renderApproval();
    this.renderInsight();
    $('approvalStat').dataset.tip = this.money
      ? `Approval: how content the region's residents are, out of 100%. It follows traffic speed, homes beside highways or lost to bulldozers, and whether customers can reach the shops. The city grows faster when it is high. Click for what is behind it.`
      : `Approval: how content residents are, out of 100%. Commuters ${Math.round(e.parts.commuters)} (traffic speed), neighbourhoods ${Math.round(e.parts.neighbourhoods)} (homes by highways, demolitions), business ${Math.round(e.parts.business)} (customers reaching shops), surroundings ${Math.round(e.parts.surroundings)} (how desirable homes are). The city grows faster when it is high; below 25% the council blocks highways. Click for what is behind it.`;
    $('influenceStat').dataset.tip = `Influence: your standing in the region. You earn ${INFLUENCE.perHour} an hour while playing (more as your town moves up tiers), and more from goals. It is spent on claiming plots (${INFLUENCE.plot} for the second, rising with each) and on any change downtown (${INFLUENCE.downtownChange} each).`;
    $('cashBtn').dataset.tip = this.money ? 'Your treasury, and what it gains or loses in an hour of real time. Click for the ledger.' : 'The city treasury, and yesterday\'s balance. Click for the ledger.';
    const c = this.world.career;
    $('careerStat').classList.toggle('hidden', !c);
    const L = this.world.living, total = L.bands[0] + L.bands[1] + L.bands[2];
    $('statWealth').textContent = total ? `${L.bands[2].toLocaleString()} (${Math.round((L.bands[2] / total) * 100)}%)` : '–';
    $('wealthStat').title = `Households by income: ${L.bands[2].toLocaleString()} high, ${L.bands[1].toLocaleString()} middle, ${L.bands[0].toLocaleString()} low. Average desirability ${Math.round(L.desirability)}. Richer households pay more tax, want police, fire, a hospital, a school and a park close by, and leave if the place gets worse. Click for what makes people happy here (H).`;
    $('servicesStat').classList.toggle('hidden', !this.world.plots);
    if (this.world.plots) {
      // (your own town's: your plants serve you first, and what you don't need goes to the region)
      const me = this.world.plots.me, cov = L.coverage(undefined, me);
      $('statServices').textContent = `${Math.round(cov * 100)}%`;
      $('statServices').classList.toggle('low', cov < 0.9);
      const n = (v: number) => Math.round(v).toLocaleString();
      $('servicesStat').title = 'Your town, and the region (in households):\n' + (Object.keys(UTILITIES) as Utility[]).map((u) => {
        const t = L.townUtilities.get(me)?.[u];
        return `${UTILITIES[u].name}: you ${Math.round(L.coverage(u, me) * 100)}%${t ? ` (${townUtilityText(t)})` : ''}. Region ${Math.round(L.coverage(u) * 100)}% (${n(L.utilities[u].supply)} made for ${n(L.utilities[u].demand)} needed).`;
      }).join('\n') + '\nYour plants serve your town first; only what it doesn\'t need goes to the rest of the region. Shortages make homes less desirable and slow growth.';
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
    if (this.fpsOn) $('perf').innerHTML = `<b>${Math.round(perf.fps)} fps</b> · slowest 1%: ${Math.round(perf.slowMs)} ms<span class="more"> · main ${perf.mainMs.toFixed(1)} ms · sim ${perf.simMs.toFixed(1)} ms · ${perf.calls} draws · ${(perf.tris / 1000).toFixed(0)}k tris · ${perf.gpuMs === null ? 'graphics time not given' : `graphics ${perf.gpuMs.toFixed(1)} ms`} · quality step ${perf.step} · ${perf.gpu.replace(/[<>&]/g, '')}</span>`;
    const info = this.tools.draftInfo(), draft = info ? (this.draftPrefix?.() ?? '') + info : '';
    $('draft').textContent = window.matchMedia('(pointer: coarse)').matches ? tapWords(draft) : draft;
    this.onDraft?.(phoneText(draft));
    $('finishBtn').classList.toggle('hidden', !this.tools.lineReady);
    const shape = $('shapeBtn'), shapeText = this.tools.shuttle ? 'Line (two ends)' : 'Loop';
    shape.classList.toggle('hidden', !this.tools.shapeTool);
    if (shape.textContent !== shapeText) shape.textContent = shapeText;
    this.inspect();
  }

  /** For a building in the supply chain: what it has in stock, what its trucks do, and what it lacks. */
  private supplyRows(b: Building): string {
    const r = ROLES[b.kind];
    if (!r || !this.supply) return ''; // (online, the server keeps the stock to itself for now)
    const idx = [...this.world.buildings.keys()].indexOf(b.id); // (the simulation lists buildings in the world's order)
    const s = this.supply, at = (k: number) => (s && s.length >= (idx + 1) * REPORT ? s[idx * REPORT + k] : 0);
    const loads = (n: number) => `${n < 9.95 ? n.toFixed(1) : Math.round(n)}`;
    const row = (label: string, v: string) => `<div class="row"><span>${label}</span><b>${v}</b></div>`;
    const hint = (t: string) => `<p class="hint">${t}</p>`;
    const trucks = b.spaces.filter((sp) => sp.truck === 2).length;
    let out = trucks ? row('Trucks', `${trucks}`) : '';
    if (r.makes !== undefined) {
      const g = GOODS[r.makes];
      out += row(`${GOOD_NAMES[g]} ready to go`, `${loads(at(r.makes))} of ${r.cap} loads`)
        + hint(`Its truck${trucks === 1 ? '' : 's'} take${trucks === 1 ? 's' : ''} the ${g} to the factories, or to a port, rail yard or airport to sell beyond the map. When it is full, it stops.`);
    } else if (r.factory) {
      const raw = RAW.reduce((m, g) => m + at(g), 0);
      out += row('Crops, ore and timber', `${loads(raw)} of ${r.cap} loads`) + row('Goods made', `${loads(at(WARES))} of ${r.cap} loads`);
      if (raw < 0.05) out += hint(`Nothing coming in to make goods from: it gets by on what local suppliers have, at ${Math.round(LOCAL_SUPPLY * 100)}% of its pace. Farms, a mine or a logging camp would keep it busy.`);
    } else if (r.store) out += row('Goods in stock', `${loads(at(WARES))} of ${r.cap} loads`) + hint('Its trucks fetch goods from the factories (or the terminals) and stock the shops.');
    else if (r.shop) {
      out += row('Shelves', `${Math.round((at(WARES) / r.cap) * 100)}% stocked`);
      if (at(WARES) < PER_VISIT * 5) out += hint('The shelves are bare: customers are turned away, and pay no sales tax. Warehouses keep the shops stocked.');
    } else if (r.gate) {
      const link = at(6);
      out += row('Brought in, waiting for trucks', `${loads(GOODS.reduce((m, _, g) => m + at(g), 0))} loads`) + row('Waiting to go out', `${loads(at(4))} loads`);
      out += hint(link === 1 ? `${b.kind === 'seaport' ? 'Ships call' : b.kind === 'airport' ? 'Planes land' : 'Trains call'} every few hours: they take away what the trucks bring, and bring in what the town is short of.`
        : link === 2 ? "Its rail line doesn't reach the edge of the map, so its trains carry freight between the yards along it. A station near the edge joins the main line."
        : b.kind === 'seaport' ? "Ships can't reach it from the sea."
        : 'No freight trains: put a station of a railway (or subway) line within 400 m, and run the line to the edge of the map or to another yard.');
    }
    return out;
  }

  /** For a home: the services and leisure it has in reach, and what is missing (so a mayor can see what to build). */
  private perkRows(b: Building): string {
    const at = perksAt(centreOf(b), nearOf(this.world.buildings.values()));
    const have = at.list.map((x) => `<div class="row"><span>${x.label}</span><b>${x.points > 0 ? '+' : ''}${x.points}</b></div>`).join('');
    const got = new Set(at.list.map((x) => x.label));
    const lacks = Object.values(PERKS).filter((x) => !got.has(x.label) && x.points > 1).map((x) => x.label.toLowerCase());
    const total = `<div class="row"><span>Counted: services · leisure</span><b>+${at.services} of ${PERK_CAP.services} · ${at.leisure > 0 ? '+' : ''}${at.leisure} of ${PERK_CAP.leisure}</b></div>`;
    return `${have}${at.list.length ? total : ''}${lacks.length ? `<p class="hint" style="margin:6px 0 0">Nothing in reach yet: ${lacks.join(', ')}. Services add up to ${PERK_CAP.services} points and leisure up to ${PERK_CAP.leisure}.</p>` : ''}`;
  }

  private inspect(): void {
    const sel = this.tools.selected;
    if (!sel) return;
    const w = this.world;
    if (sel.building !== undefined) {
      const b = w.buildings.get(sel.building);
      if (!b) { this.onInfo(null); return; }
      const used = this.parked.get(b.id) ?? '–', total = b.spaces.length; // (spaces taken; – : not counted yet)
      const name = b.size ? modelName(b.kind, b.size) : KINDS[b.kind].name, m = sizeMult(b), within = (perk: { within: number }) => perk.within * sizeReach(b);
      const L = w.living, air = L.pollutionAt(centreOf(b));
      const home = b.households > 0 ? `<div class="row"><span>Households</span><b>${b.households} · ${BANDS[b.wealth ?? 1].toLowerCase()}</b></div>
        <div class="row"><span>Height</span><b>${Math.round(heightOf(b))} m</b></div>
        <div class="row"><span>Desirability</span><b>${b.desire ?? '–'}${b.desire === undefined ? '' : ' / 100'}</b></div>${wealthyHtml({ band: b.wealth ?? 1, desire: b.desire, needs: wealthyNeeds(centreOf(b), w.living.near ?? nearOf(w.buildings.values())) })}${this.perkRows(b)}` : '';
      const perk = PERKS[b.kind];
      const gives = perk ? `<div class="row"><span>Homes within ${metres(within(perk) * FULL_SHARE)}</span><b>+${perk.points} desirability</b></div><div class="row"><span>Fading to nothing at</span><b>${metres(within(perk))}</b></div>${perk.beside ? `<div class="row"><span>Homes within ${perk.beside.within} m</span><b>${perk.beside.points} (noise)</b></div>` : ''}<p class="hint">Measured as the crow flies. Homes inside the inner ring on the map get all of it; between the rings, less the further out they are; beyond the outer ring, nothing.</p>` : '';
      // Whose it is: a plant serves its owner's town first (see living.ts allocate), so say how its output splits.
      const owner = w.plots ? w.plots.ownerAt(centreOf(b)) ?? '' : undefined, mine = !!owner && owner === w.plots?.me;
      const row = (label: string, v: string) => `<div class="row"><span>${label}</span><b>${v}</b></div>`;
      // (capacity: what it makes and how much of that is in use, then its town's and the region's supply against need)
      const plant = plantInfo(w, b, w.plots?.me ?? '').plant;
      const serves = (plant ? plantHtml(plant, false) + (owner === undefined ? '' : row('Serves first', mine ? 'your town' : owner ? "another player's town" : 'the whole region alike')) : '')
        + (SUPPLY[b.kind] ? (w.plots ? '<p class="hint">It serves the town whose land it stands on first, and what that town doesn\'t need goes to the rest of the region through the grid (a plant on land nobody holds serves everyone alike). How far homes are from it makes no difference.</p>' : '<p class="hint">It serves the whole region through the grid, so how far homes are from it makes no difference. Only a shortfall does.</p>') : '')
        + (b.kind === 'primary' || b.kind === 'school' || b.kind === 'college' ? `<div class="row"><span>School places</span><b>${Math.round(SEATS[b.kind] * m).toLocaleString()} households</b></div>
        <div class="row"><span>Households with a place</span><b>${Math.round(L.education[b.kind === 'school' ? 'high' : b.kind] * 100)}%</b></div>` : '')
        + (b.kind === 'farm' ? `<div class="row"><span>Harvest</span><b>${Math.round(harvest(farmWater(L, centreOf(b)), L.groundAt(centreOf(b))) * 100)}%</b></div>` : '');
      const soil = L.groundAt(centreOf(b)), noise = L.noiseAt(centreOf(b));
      this.onInfo(`<h3>${name}</h3>${home}${serves}${this.supplyRows(b)}${gives}
        <div class="row"><span>Air</span><b>${air < 0.05 ? 'Clean' : air < 0.25 ? 'Hazy' : air < 0.6 ? 'Polluted' : 'Foul'}</b></div>
        <div class="row"><span>Ground</span><b>${soil < 0.05 ? 'Clean' : soil < 0.3 ? 'Tainted' : soil < 0.6 ? 'Polluted' : 'Poisoned'}</b></div>
        <div class="row"><span>Noise</span><b>${noise < 0.05 ? 'Quiet' : noise < 0.3 ? 'Some' : noise < 0.6 ? 'Loud' : 'Deafening'}</b></div>
        <div class="row"><span>Parking spots available</span><b>${typeof used === 'number' ? Math.max(0, total - used) : used} of ${total}</b></div>
        ${b.jobs ? `<div class="row"><span>Jobs</span><b>${b.jobs}</b></div>` : ''}
        <div class="row"><span>Road access</span><b>${b.access ? 'Yes' : 'None, so nobody can drive here'}</b></div>
        ${b.households > 0 && !this.tools.remote ? `<p class="hint" style="margin-top:6px">Who lives here (click to follow):</p>${Array.from({ length: Math.min(4, b.households) }, (_, h) => residentKey(b.id, h)).map((k) => `<div class="row"><span>${citizenName(k)}</span><button data-follow="${k}">Follow</button></div>`).join('')}` : ''}`);
    } else if (sel.citizen !== undefined) {
      const c = this.citizen;
      if (!c || c.key !== sel.citizen) { this.onInfo(`<h3>${citizenName(sel.citizen) ?? 'Somebody'}</h3><p class="hint">Finding them…</p>`); return; }
      const where = (id: number) => { const b = w.buildings.get(id); return b ? (b.sign?.text ?? KINDS[b.kind].name) : 'nowhere yet'; };
      const line = c.line >= 0 ? w.routes.find((r) => r.id === c.line) : undefined;
      this.onInfo(`<h3>${c.name}</h3><p class="hint">${c.age}${this.cameraFollows ? ', followed by the camera' : ''}. ${c.doing}${line ? ` (${line.name})` : ''}.</p>
        <div class="row"><span>Lives at</span><b>${where(c.home)}</b></div>
        <div class="row"><span>Works at</span><b>${c.work >= 0 ? where(c.work) : 'No job'}</b></div>
        <div class="row"><span>Trips today</span><b>${c.trips}</b></div>
        ${c.trips ? `<div class="row"><span>Last trip</span><b>${Math.max(1, Math.round((c.lastTrip * CLOCK_SCALE) / 60))} min</b></div>` : ''}
        <div class="ctl" style="grid-template-columns:1fr">${this.cameraFollows ? '<button data-follow="">Stop following</button>' : `<button data-follow="${c.key}">Follow with the camera</button>`}</div>`);
    } else if (sel.district !== undefined) {
      const d = w.districts.get(sel.district);
      if (!d) { this.onInfo(null); return; }
      const mine = !d.owner || d.owner === w.plots?.me;
      const ha = w.districts.cellsOf(d.id).length * 0.25;
      const homes = [...w.buildings.values()].filter((b) => b.households > 0 && w.districts.at(b.ox, b.oy)?.id === d.id).reduce((m, b) => m + b.households, 0);
      const rows = POLICY_ORDER.map((p) => `<div class="row" title="${POLICIES[p].blurb}"><span>${POLICIES[p].name}</span>${mine ? `<button data-policy="${p}" class="${d.policies.includes(p) ? 'on' : ''}">${d.policies.includes(p) ? 'On' : 'Off'}</button>` : `<b>${d.policies.includes(p) ? 'On' : 'Off'}</b>`}</div>`).join('');
      this.onInfo(`<h3 style="color:${d.color}">${d.name}</h3><p class="hint">A district: its policies apply to everything inside it. Hover a policy to see what it does.</p>
        <div class="row"><span>Area</span><b>${ha.toLocaleString()} ha</b></div>
        <div class="row"><span>Households</span><b>${homes.toLocaleString()}</b></div>
        ${rows}
        ${mine ? '<div class="ctl"><button data-policy="paint">Paint it</button><button data-policy="delete">Dissolve</button></div>' : '<p class="hint">Drawn by another player.</p>'}`);
    } else if (sel.route !== undefined) {
      const r = w.routes.find((x) => x.id === sel.route);
      if (!r) { this.onInfo(null); return; }
      const md = modeOf(r), M = MODES[md], V = M.one[0].toUpperCase() + M.one.slice(1), perDay = r.buses * vehiclePerDay(md), loopWord = r.shuttle ? 'end to end and back' : 'the loop';
      this.onInfo(`<h3 style="color:${r.color}">${r.name}</h3><p class="hint">${md === 'rail' ? 'Trains run the loop on their own track, carrying people and the freight of any rail yard by a station' : md === 'metro' ? `Trains run ${loopWord} underground, out of the traffic (and the freight of any rail yard by a station)` : md === 'tram' ? `Trams run ${loopWord} on rails in the road` : `Buses run ${loopWord} in order`}, stopping at every ${M.stop}. People within ${M.walk} m walk to the nearest ${M.stop}.</p>
        <div class="row"><span>Stops</span><b>${r.stops.length}</b></div>
        <div class="row"><span>${M.many[0].toUpperCase() + M.many.slice(1)}</span><b>${r.buses}</b></div>
        <div class="row"><span>Rides per day</span><b>${ridesPerDay(this.lineRides.get(r.id))}</b></div>
        <div class="row"><span>Running cost</span><b>${this.money ? `$${fmt(perRealHour(perDay))}/hour` : `$${fmt(perDay)}/day`}</b></div>
        ${mayShuttle(r) ? `<div class="row"><span>Runs as</span><b>${r.shuttle ? 'A line, end to end and back' : 'A loop'}</b></div>` : ''}
        ${r.owner && r.owner !== w.plots?.me ? '<p class="hint">Run by another player.</p>' : `${mayShuttle(r) ? `<div class="ctl"><button data-bus="loop" class="${r.shuttle ? '' : 'on'}" title="The last ${M.stop} joins back to the first, and the ${M.many} run round">Loop</button><button data-bus="shuttle" class="${r.shuttle ? 'on' : ''}" title="Two ends, the first ${M.stop} and the last: the ${M.many} run back and forth between them">Line</button></div>` : ''}<div class="ctl"><button data-bus="addStop">+ ${M.stop[0].toUpperCase() + M.stop.slice(1)}</button><button data-bus="removeStop">− ${M.stop[0].toUpperCase() + M.stop.slice(1)}</button></div><div class="ctl"><button data-bus="add">+ ${V} ($${fmt(vehiclePrice(md))})</button><button data-bus="remove">− ${V}</button></div><div class="ctl" style="grid-template-columns:1fr"><button data-bus="delete">Discontinue the ${md === 'bus' ? 'route' : 'line'}</button></div>`}`);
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
      const btn = (id: string, text: string, on: boolean) => `<button data-control="${id}" class="${on ? 'on' : ''}">${text}</button>`;
      this.onInfo(`<h3>Junction</h3><p class="hint">${[...new Set(roads)].join(' × ')}</p>
        <div class="row"><span>Control</span><b>${label}${ring ? '' : ' (automatic)'}</b></div>
        <div class="row"><span>Avg wait per car</span><b>${delay.toFixed(1)} s</b></div>
        <div class="row"><span>Cars waiting now</span><b>${Math.round(queue)}</b></div>
        ${ring ? '' : `<div class="ctl">${btn('roundabout', 'Roundabout', false)}${btn('bigRoundabout', 'Large', false)}</div>`}`);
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
        <div class="row"><span>Lanes</span><b>${dirLanes(s)} ${isOneWay(s) ? 'one way' : 'each way'}</b></div>
        <div class="row"><span>Speed limit</span><b>${Math.round(t.speed * 3.6)} km/h</b></div>
        <div class="row"><span>Traffic speed</span><b>${speeds.join(' / ')} km/h</b></div>
        <div class="row"><span>Cars on it now</span><b>${vol.toFixed(1)}</b></div>
        ${t.oneWay ? this.movementHtml(s.id) : ''}
        ${s.type === 'highway' && !this.lockOf('connect') ? '<div class="ctl" style="grid-template-columns:1fr"><button data-connect title="Pick the roads to join to this highway: the ramps are worked out for you">Connect roads to this highway</button></div>' : ''}`);
    }
  }

  /** Rebuild a bridge in another style: pay for the new deck over the water. */
  private restyle(segId: number, style: BridgeStyle): void {
    const w = this.world, s = w.net.segs.get(segId);
    if (!s || s.bridge === style) return;
    if (this.tools.remote) { this.tools.remote({ t: 'restyle', seg: segId, style }); return; }
    // (the whole crossing, every piece of it)
    const pieces = w.bridgeCrossing(segId);
    const cost = w.crossingCost(pieces, style) * w.constructionShare(s.type);
    const err = w.economy.trySpend(cost, 'construction');
    if (err) { this.onMessage(err, true); return; }
    w.restyleCrossing(pieces, style);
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
      if (s.oneWay !== -1) out.push({ seg: s.id, dir: 0 });
      if (!ROAD_TYPES[s.type].oneWay && s.oneWay !== 1) out.push({ seg: s.id, dir: 1 });
    }
    return out;
  }
}
