import type { LowRes } from '../lowres/lowRes';
import { ZONING_RULES } from '../world/rules';
import { ONLINE_UNLOCKS } from '../world/unlocks';
import { addHill, setHills, shiftHills } from '../world/hills';
import { addFoliage, setFoliage, shiftFoliage } from '../world/foliage';
import type { Tools } from '../input/tools';
import { RoadNetwork } from '../net/network';
import type { CarMesh } from '../render/carMesh';
import type { SignalMesh } from '../render/signalMesh';
import type { View } from '../render/view';
import type { Hud } from '../ui/hud';
import { Plots } from '../world/plots';
import { registerWater, setMap } from '../world/maps';
import { terrainWater } from '../world/terrainMap';
import { setTowerScale } from '../world/buildings';
import { applyJunctionDelta, applyNetDelta, junctionCheck, segOrderCheck, type Junctions } from './interest';
import { addStamp, coarseByFrames, refreshWater, setTerrain, shiftWater } from '../world/water';
import { plantOnPlane } from '../render/trees';
import type { World } from '../world/world';
import { Connection, Fleet } from './client';
import { PlaneConnection, splitId, setOneWayTypes } from './planeConnection';
import { ROAD_TYPES } from '../net/roadTypes';
import type { FromServer, GroupInfo, PlayerInfo } from './protocol';
import { clientRules } from './shared';
import { SharedShell, spotUrl } from '../ui/sharedShell';
import { FeedbackTab } from '../ui/feedback';
import { Blueprint } from '../ui/blueprint';
import type { MapView } from '../ui/towns';
import type { LineRides } from '../ui/lineStats';
import { ViewSender } from './viewSend';

/** What the game hands over when it joins a shared region. */
export interface Game {
  world: World;
  view: View;
  hud: Hud;
  tools: Tools;
  signals: SignalMesh;
  /** A mesh for each fleet of vehicles, in the simulation's order (see sim/fleets.ts). */
  fleets: CarMesh[];
  params: URLSearchParams;
  /** The loading screen's body, for signing in and for saying what is wrong while joining. */
  bootBody: HTMLElement;
  /** The shoreline moved: redraw the water. */
  terrainChanged(): void;
  /** The server's world is on another map than the one this page started on (world/maps.ts): redraw everything drawn from the map. */
  mapChanged(): void;
  /** New road speeds and volumes are in the HUD: recolour the traffic view if it is showing. */
  trafficChanged(): void;
  /** Where cars have lately been finding no space (cars an hour, by building id): redraw the Parking view if it is showing. */
  parkingChanged(miss: Map<number, number>): void;
  /** Has the game left the loading screen? */
  booted(): boolean;
  /** Apply a change to the world without demolition effects (the city appearing on arrival). */
  quietly(apply: () => void): void;
  /**
   * These buildings only came into view, or left it, with the next change: no scaffolding or dust for them. `only`: that is
   * all the next change is (no roads, nothing built or knocked down), so what is drawn round the view need only take them in.
   */
  streamed(arrived: Set<number>, left: Set<number>, only?: boolean): void;
  /** Is a view showing that is drawn from the living conditions (the air, the noise, what a home here would get)? */
  wantsLiving?(): boolean;
  /** Is the player looking at something else (the globe), so that the city need not be sent? */
  away?(): boolean;
  /** Where the camera comes down, on the plane (world/plane.ts); and the connection to the plane, once there is one. */
  home?: { lat: number; lon: number };
  plane?(c: PlaneConnection): void;
  /** A cell's water has come in: what is drawn from the water starts again, a little at a time. */
  waterArrived?(): void;
  /** The window has moved on along a row: what is drawn can stay, shifted by this much. Null: to somewhere else altogether. */
  shifted?(shift: { x: number; y: number } | null): void;
  /** The low-resolution world under the map. */
  lowRes?: LowRes;
  /** The guest made as this page loaded (autoGuest), or why one couldn't be. */
  guest?: AutoGuest | null;
}

const stored = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const keep = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const forget = (k: string) => { try { localStorage.removeItem(k); } catch { /* private mode */ } };
const TOKEN = 'oml-token';
/** Set on signing out, for this tab: the page that comes next is the sign-in, not a new guest. */
const SIGN_IN = 'oml-signin';
/** A guest who went to sign in to an account from the menu: its token, sent along with the sign-in so what it built moves to the account. */
const GUEST = 'oml-guest-token';
/** Said once the world is up, after a guest's work has moved to the account just signed in to. */
let movedNote: string | null = null;

/** A guest made as the page loads: where they come down on the plane (none on a server of the old kind), or why there is no guest. */
export type AutoGuest = { token: string; spawn?: { lat: number; lon: number } } | { error: string };

/**
 * Someone new plays at once, as a guest, with no button to press: resolves with the new guest, or null where the sign-in is wanted
 * instead (signed in already, just signed out, an invitation's ?name=, or a player from before accounts, whose land an account takes over).
 */
export async function autoGuest(params: URLSearchParams, api: string): Promise<AutoGuest | null> {
  let signingIn = false;
  try { signingIn = !!sessionStorage.getItem(SIGN_IN); } catch { /* (no storage) */ }
  // (a guest who left to sign in, and came back later: still the sign-in, where what they built can go along)
  if (stored(TOKEN) || signingIn || params.has('name') || stored('oml-id') || stored(GUEST)) return null;
  try {
    const r = await (await fetch(`${api}/api/guest`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json() as { ok: boolean; token?: string; error?: string; spawn?: { lat: number; lon: number } };
    if (!r.ok || !r.token) return { error: r.error ?? 'Could not make a guest just now.' };
    keep(TOKEN, r.token);
    const at = r.spawn && Number.isFinite(r.spawn.lat) && Number.isFinite(r.spawn.lon) ? { lat: r.spawn.lat, lon: r.spawn.lon } : undefined;
    return { token: r.token, ...(at ? { spawn: at } : {}) };
  } catch { return { error: `Can't reach the game server (${api.replace(/[<>&]/g, '')}). If you run the game yourself, start it with npm start.` }; }
}

/**
 * Sign in, or make an account: a form on the loading screen. Resolves with a
 * session token once the server has accepted a name and password.
 */
function signIn(g: Game, api: string, problem?: string): Promise<string> {
  try { sessionStorage.removeItem(SIGN_IN); } catch { /* (no storage) */ }
  // A player from before there were accounts lives on as an id in this browser: a new account takes their land over.
  const old = stored('oml-id');
  // A guest who left from the menu to sign in: what they built comes along to the account they sign in to or make (server/front.ts).
  const kept = stored(GUEST);
  // (someone new never sees this: they play at once as a guest, see autoGuest. It is for signing in, after signing out, or if that failed)
  g.bootBody.innerHTML = `<form class="signin" autocomplete="on">
      <div class="loading">One city, built by everyone</div>
      <p class="tag" style="margin:4px 0 12px">A shared map that never resets. Draw a street, zone it, and watch the city grow and the traffic come.</p>
      <details open><summary>Sign in, or make an account</summary>
      <input name="name" placeholder="Your name" maxlength="20" autocomplete="username">
      <input name="password" type="password" placeholder="Password (8 characters or more)" maxlength="200" autocomplete="current-password">
      <div class="acts"><button type="submit" data-act="signin" class="go">Sign in</button><button type="submit" data-act="signup">Create account</button></div>
      </details>
      <p class="err" hidden></p>
      <p class="tag" style="margin:8px 0 0;font-size:12px">Or <button type="submit" data-act="guest" formnovalidate style="all:unset;cursor:pointer;text-decoration:underline">play as a guest</button>: no name or password needed.</p>
      ${kept ? '<p class="tag" style="margin:8px 0 0;font-size:12px">What you built as a guest moves to the account you sign in to or create.</p>' : ''}
      <p class="tag" style="margin:10px 0 0;font-size:12px">${old ? 'Played before there were accounts? Create one in this browser and what you built moves to it. ' : ''}The rules: build anything, but no hate, no slurs, no harassment. <a href="/advanced">Advanced mode</a>: single player, every tool, your own map.</p>
    </form>`;
  const form = g.bootBody.querySelector('form')!, err = form.querySelector<HTMLElement>('.err')!;
  // A link with ?name= (an invitation, say) fills in the name and opens the sign-in.
  const named = g.params.get('name')?.trim().slice(0, 20);
  if (named) form.querySelector<HTMLInputElement>('input[name="name"]')!.value = named;
  if (problem) { err.textContent = problem; err.hidden = false; }
  return new Promise((resolve) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const which = (e.submitter as HTMLElement | null)?.dataset.act;
      const act = which === 'signup' ? 'signup' : which === 'guest' ? 'guest' : 'signin';
      const d = new FormData(form);
      if (act !== 'guest' && (!d.get('name') || !d.get('password'))) { err.textContent = 'Type a name and a password.'; err.hidden = false; return; }
      err.hidden = true;
      form.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      let r: { ok: boolean; token?: string; error?: string; merged?: { roads: number; buildings: number; lines: number; places: number } };
      // (a new guest instead: the one kept is left behind, as before, and signed out)
      const guest = stored(GUEST);
      if (act === 'guest' && guest) {
        forget(GUEST);
        fetch(`${api}/api/signout`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: guest }) }).catch(() => {});
      }
      try {
        r = await (await fetch(`${api}/api/${act}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: d.get('name'), password: d.get('password'), adopt: act === 'signup' ? old : undefined, guest: act !== 'guest' ? guest ?? undefined : undefined }) })).json();
      } catch { r = { ok: false, error: `Can't reach the game server (${api.replace(/[<>&]/g, '')}). If you run the game yourself, start it with npm start.` }; }
      form.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      if (!r.ok || !r.token) { err.textContent = r.error ?? 'That did not work.'; err.hidden = false; return; }
      keep(TOKEN, r.token);
      if (act === 'signup') forget('oml-id');
      // (moved, or the guest was no longer there to move: either way it is done with)
      forget(GUEST);
      if (r.merged) movedNote = 'Moved your guest builds to this account.';
      resolve(r.token);
    });
  });
}

/** The server also serves the game, so by default it is wherever this page came from (in development: port 8787). */
export const serverUrl = (params: URLSearchParams): string => params.get('server') ?? (location.port === '5181' ? `ws://${location.hostname}:8787` : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
/** Where that server answers HTTP. */
export const apiOf = (url: string): string => url.replace(/^ws/, 'http').replace(/\/$/, '');

/**
 * Online play: the world lives on a server. This browser draws what the server
 * sends and turns the player's clicks into commands for it; it runs no
 * simulation of its own. Resolves once the region has arrived.
 */
export async function joinRegion(g: Game): Promise<void> {
  const { world, view, hud, tools, signals } = g;
  const url = serverUrl(g.params);
  const api = apiOf(url);
  const token = stored(TOKEN) ?? await signIn(g, api, g.guest && 'error' in g.guest ? g.guest.error : undefined);
  /** A guest new this page: the tour starts for them even if this browser has had it before. */
  let newGuest = !!g.guest && 'token' in g.guest;
  g.bootBody.innerHTML = '<div class="loading">Joining the region…</div><div class="bar"><i></i></div>';
  const fleets = g.fleets.map(() => new Fleet());
  let players: PlayerInfo[] = [], wasOk = false, id = '', name = '';
  /** The shared world's map-app screen (made when the server says it plays by the shared rules). */
  let shell: SharedShell | null = null;
  let feedbackTab: FeedbackTab | null = null;
  /** The player's friend group, as the server last said (kept for the shell, which may not be made yet). */
  let group: GroupInfo | null = null;
  /** The blueprint being drafted there (made with the shell). */
  let blueprint: Blueprint | null = null;
  /** The highest building id in the world when the server last sent it (see the 'world' message's `top`). */
  let top = -1, surveyTimer = 0;
  /** The junctions as the server last had them (for its changes to be applied to). */
  let heldJunctions: Junctions | null = null;
  let shownHeads: number[] | null = null;
  const showJunctions = (j: Junctions) => {
    hud.setJunctions({ nodes: Int32Array.from(j.nodes), control: Uint8Array.from(j.control), heads: Float32Array.from(j.heads) });
    // (a new road usually brings no signals: the poles stay as they are, and the lamps as they were lit)
    if (shownHeads?.length !== j.heads.length || shownHeads.some((h, k) => h !== j.heads[k])) signals.setHeads(Float32Array.from(j.heads));
    shownHeads = j.heads;
  };
  /**
   * The living conditions looked at again, after the buildings or the loud roads have changed: on the plane a survey looks at the
   * whole map (on a phone, most of a second), so it waits until the buildings stop coming, comes at most every 10 s, and only
   * while a view drawn from it is showing. Online nothing else shows it (the server keeps the books), and turning such a view on
   * surveys at once (see main.ts setMapView).
   */
  let surveyedAt = -Infinity;
  const surveySoon = () => {
    clearTimeout(surveyTimer);
    if (g.wantsLiving && !g.wantsLiving()) return;
    const wait = Math.max(3000, surveyedAt + 10_000 - performance.now());
    surveyTimer = window.setTimeout(() => { surveyedAt = performance.now(); world.living.survey(new Map()); }, wait);
  };
  /** What the living conditions are worked out from, on the map's roads: highways, ramps and stroads are loud (see Living.survey). */
  const loud = (s: { type: string } | undefined) => !!s && (s.type === 'highway' || s.type === 'ramp' || s.type === 'stroad');
  document.body.classList.add('online');
  world.zoningRules = ZONING_RULES.online; // (as the server plays: rules.ts)
  world.unlocks = ONLINE_UNLOCKS; // (as the server has it: every road open online)

  return new Promise((ready) => {
    const onMessage = (m: FromServer) => {
      if (m.type === 'group') {
        // (a groupmate's work is as good as one's own: the previews and the bulldozer ask clientRules, as the server asks its own)
        group = m.group;
        clientRules.friends = new Set(m.group?.members.map((p) => p.id) ?? []);
        plane?.groupChanged();
        shell?.group(m.group);
        return;
      }
      if (shell?.handle(m)) return;
      if (m.type === 'outlines') {
        registerWater(m.water, () => terrainWater(m));
      } else if (m.type === 'nocity') {
        conn.close();
        g.bootBody.innerHTML = '<div class="loading">There is no such city on this server.</div><p class="tag"><a href="/">Back to the first city</a></p>';
      } else if (m.type === 'denied') { // the session has run out, or the account is gone
        conn.close();
        forget(TOKEN);
        location.reload();
      } else if (m.type === 'banned') {
        conn.close();
        document.body.innerHTML = `<div style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:#e9eef2;font:16px/1.5 system-ui,sans-serif;color:#2f3a4c;padding:24px"><div style="max-width:420px;background:#fbf8f1;border-radius:16px;padding:22px 24px"><h2 style="margin:0 0 8px">Banned from the shared world</h2><p style="margin:0 0 12px">${m.why.replace(/[<>&]/g, '')}</p><p style="margin:0"><a href="/advanced">Advanced mode</a> (single player, on your own map) is still yours to play.</p></div></div>`;
      } else if (m.type === 'world') {
        // (nothing but buildings coming into view or leaving it, as the view moves: see Game.streamed)
        const roadsToo = !!m.full || !!m.net || !!m.plots || !!m.razed?.length || !!m.netDelta?.some((d) => d.nodes.length || d.segs.length || d.nodesGone.length || d.segsGone.length);
        const only = (arrived: Set<number>, left: Set<number>) => !roadsToo && m.add.length + m.remove.length > 0 && m.add.every((b) => arrived.has(b.id)) && m.remove.every((r) => left.has(r));
        if (m.arrived || m.left) { const a = new Set(m.arrived ?? []), l = new Set(m.left ?? []); g.streamed(a, l, only(a, l)); }
        if (m.top !== undefined) {
          // Built since the last message: anything newer than the world's newest building then. The rest only came into view.
          const razed = new Set(m.razed ?? []);
          const a = new Set(m.add.filter((b) => b.id <= top).map((b) => b.id)), l = new Set(m.remove.filter((r) => !razed.has(r)));
          g.streamed(a, l, only(a, l));
          top = m.top;
        }
        let roadsLoud = false;
        const arrive = () => {
          if (m.full) world.buildings.clear();
          // (the server's roads: with a blueprint open, the map shows them with the plan built on a copy)
          const setNet = (n: RoadNetwork) => { n.version = m.netVersion; if (blueprint) blueprint.setBase(n); else world.net = n; };
          if (m.net) setNet(RoadNetwork.fromSnapshot(m.net));
          else if (m.netDelta?.some((d) => d.nodes.length || d.segs.length || d.nodesGone.length || d.segsGone.length)) {
            const base = blueprint?.base ?? world.net;
            for (const d of m.netDelta) if (d.segs.some((s) => loud(s) || loud(base.segs.get(s.id))) || d.segsGone.some((id) => loud(base.segs.get(id)))) roadsLoud = true;
            // The changes go onto the roads we have. (Unless the number hasn't moved on, an undo on the server say: then whatever
            // goes by the number wouldn't notice, and only a new network will do.)
            const n = m.netVersion !== base.version ? base : RoadNetwork.fromSnapshot(applyNetDelta(base.snapshot(), m.netDelta));
            if (n === base) base.applyEdits(m.netDelta, m.netVersion, m.slotted ? (k) => splitId(k).slot : undefined);
            if (m.netCheck !== undefined && segOrderCheck(n.segs.keys(), n.segs.size) !== m.netCheck) conn.send({ type: 'resync' }); // (out of step: the whole network comes next)
            setNet(n);
          }
          for (const gone of m.remove) world.buildings.delete(gone);
          for (const b of m.add) world.buildings.set(b.id, b);
          world.routes = m.routes;
          if (m.districts) world.districts.load(m.districts);
          if (m.plots) { (world.plots ??= new Plots()).load(m.plots); world.plots.as(id); }
          world.commit();
        };
        if (m.full || m.quiet) g.quietly(arrive); else arrive();
        // (on the plane buildings come in all the way through a pan, and this looks at the whole map: it waits until they stop)
        // (an ordinary road going in changes none of what it looks at: buildings, and the loud roads)
        if (m.full || m.net || m.add.length || m.remove.length || m.plots || roadsLoud) {
          if (!g.home) world.living.survey(new Map());
          else surveySoon();
        }
        if (m.junctions) {
          showJunctions(m.junctions);
          heldJunctions = m.junctions;
        } else if (m.netDelta?.some((d) => d.junctions)) {
          if (heldJunctions) {
            for (const d of m.netDelta) if (d.junctions) heldJunctions = applyJunctionDelta(heldJunctions, d.junctions);
            showJunctions(heldJunctions);
          }
          if (!heldJunctions || (m.junctionCheck !== undefined && junctionCheck(heldJunctions) !== m.junctionCheck)) conn.send({ type: 'resync' });
        }
        ready();
      } else if (m.type === 'tick') {
        hud.stats = m.stats;
        hud.money = m.money;
        world.economy.approval = m.approval;
        hud.mood = m.mood;
        world.growth.demand = m.demand;
        if (m.towerScale !== undefined) setTowerScale(m.towerScale); // (so the building in hand is drawn as the server will build it)
        if (m.books) world.living.hold(m.books);
        if (world.plots) { world.plots.influence = m.influence; world.plots.cash = m.money.cash; }
        if (signals.setLights(Uint8Array.from(m.lights))) view.invalidate();
      } else if (m.type === 'edges') {
        if (m.netVersion !== world.net.version || blueprint?.showing) return; // for a road network we don't have (yet, or any more), or not the one on the map
        if (m.idx && m.count !== undefined) {
          // Only the roads near this player: the rest flow freely, empty and nobody's, as far as this browser is concerned.
          const ratio = new Float32Array(m.count).fill(1), vol = new Float32Array(m.count), who = new Uint8Array(m.count).fill(255);
          m.idx.forEach((e, k) => { ratio[e] = m.speed[k] / 255; vol[e] = m.cars[k] / 10; who[e] = m.who[k]; });
          hud.edgeRatio = ratio; hud.edgeVol = vol;
          hud.whose = { towns: m.towns, who, load: m.load };
        } else {
          hud.edgeRatio = Float32Array.from(m.speed, (v) => v / 255);
          hud.edgeVol = Float32Array.from(m.cars, (v) => v / 10);
          hud.whose = { towns: m.towns, who: Uint8Array.from(m.who), load: m.load };
        }
        g.trafficChanged();
      } else if (m.type === 'parking') {
        const miss = new Map<number, number>();
        for (let k = 0; k < m.miss.length; k += 2) miss.set(m.miss[k], m.miss[k + 1] / 10);
        g.parkingChanged(miss);
      } else if (m.type === 'rides') {
        const rides = new Map<number, LineRides>(), more = m.more;
        for (let k = 0; k + 2 < m.rides.length; k += 3) {
          const r: LineRides = more && k + 2 < more.length ? { day: m.rides[k + 1], today: m.rides[k + 2], prev: more[k], onBoard: more[k + 1], waiting: more[k + 2] } : { day: m.rides[k + 1], today: m.rides[k + 2] };
          if (m.busy && k / 3 < m.busy.length) r.busy = m.busy[k / 3];
          rides.set(m.rides[k], r);
        }
        hud.lineRides = rides;
      } else if (m.type === 'parked') {
        const parked = new Map<number, number>();
        for (let k = 0; k < m.parked.length; k += 2) parked.set(m.parked[k], m.parked[k + 1]);
        hud.parked = parked;
      } else if (m.type === 'homes') {
        for (let k = 0; k < m.homes.length; k += 3) {
          const b = world.buildings.get(m.homes[k]);
          if (!b) continue;
          b.wealth = m.homes[k + 1] as 0 | 1 | 2; b.desire = m.homes[k + 2];
        }
        world.living.version++; // (the Income and Desirability views redraw)
      } else if (m.type === 'region') {
        // The whole region's figures: this browser has only the buildings near its view to count.
        const { type: _, ...summary } = m;
        world.living.summary = summary;
        world.living.bands = summary.bands;
        world.living.desirability = summary.desirability;
        world.living.version++;
      } else if (m.type === 'terrain') {
        if (m.all) setTerrain(m.all);
        for (const s of m.add ?? []) addStamp(s);
        g.terrainChanged();
      } else if (m.type === 'hills') {
        if (m.all) setHills(m.all);
        for (const s of m.add ?? []) addHill(s);
        g.terrainChanged();
      } else if (m.type === 'foliage') {
        if (m.all) setFoliage(m.all);
        for (const s of m.add ?? []) addFoliage(s);
        g.terrainChanged();
      } else if (m.type === 'goals') {
        hud.goals = m.goals;
      } else if (m.type === 'deals') {
        if (m.deals.length > world.growth.deals.length) hud.news('A corporation has an offer for you.');
        world.growth.deals = m.deals;
      } else if (m.type === 'result') { if (m.text || !m.ok) hud.onMessage(m.text, !m.ok); if (!m.ok) tools.roadRefused(); }
      else if (m.type === 'news') { if (m.hall) hud.announce(m.text); else hud.news(m.text); }
      else if (m.type === 'guests') {
        if (m.all) clientRules.guests = new Set(m.all);
        for (const g of m.add ?? []) clientRules.guests.add(g);
        for (const g of m.remove ?? []) clientRules.guests.delete(g);
      } else if (m.type === 'players' || m.type === 'welcome') {
        if (m.type === 'welcome') {
          id = m.you; name = m.name; world.plots?.as(id);
          // (before the world arrives: its grids and its plots are the map's. A server from before maps is the region.)
          try {
            if (setMap(m.mapRecord ?? m.map ?? 'region')) g.mapChanged();
          } catch (e) {
            console.error(e);
            conn.close();
            g.bootBody.innerHTML = '<div class="loading">This page cannot play that map. Try reloading.</div>';
            return;
          }
          if (m.rules === 'shared') {
            // (no tiers in the shared world: every zone and building it takes is open from the start, as the server
            // has it; and no city news, only the answers to the player's own actions)
            world.unlocks = {};
            hud.quiet = true;
            clientRules.actorGuest = !!m.guest;
            blueprint ??= new Blueprint(world, view, () => id);
            shell ??= new SharedShell({
              world, view, tools, blueprint, plane: plane ?? undefined, api, me: () => id, send: (x) => conn.send(x), message: (t, bad) => hud.onMessage(t, bad), signOut: (keepGuest) => hud.signOut?.(keepGuest),
              layers: { list: () => hud.mapViews(), now: () => hud.mapView, pick: (v) => hud.chooseView(v as MapView) },
              upgrade: async (n, pw) => {
                try {
                  const r = await (await fetch(`${api}/api/upgrade`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, name: n, password: pw }) })).json() as { ok: boolean; error?: string };
                  return r.ok ? null : r.error ?? 'That did not work.';
                } catch { return 'Can\'t reach the server just now.'; }
              },
            });
            // (on a phone, with a tool in hand, the messages and the live draft go in the shell's tool bar)
            const sh = shell;
            hud.messageSink = (t, bad) => sh.barMessage(t, bad);
            hud.onDraft = (t) => sh.draft(t);
            hud.draftPrefix = () => sh.draftPrefix();
            hud.lineCard = (line, at) => sh.openLine(line, at);
            hud.lineShowing = (line) => sh.showsLine(line);
            hud.legendSink = (html) => sh.drawViewKey(html);
            hud.escapeLayers = () => sh.escapeLayers();
            // (the Feedback tab on the right: bugs and ideas, read in City Hall)
            feedbackTab ??= new FeedbackTab({
              api, token, view,
              city: () => plane ? plane.cellNameAt(view.street ?? view.target) : shard ?? undefined,
              link: () => spotUrl(view),
              perf: () => hud.lastPerf,
            });
            shell.welcome(m.name, !!m.guest, newGuest);
            shell.group(group);
            // (a browser on one city alone hears of its group only when it asks; on the plane the world line has said already: twice does no harm)
            conn.send({ type: 'group', act: 'ask' });
            newGuest = false;
            if (movedNote) { const note = movedNote; movedNote = null; window.setTimeout(() => hud.onMessage(note), 1500); }
          }
        }
        const before = new Set(players.filter((p) => p.online).map((p) => p.id));
        players = m.players;
        if (m.type === 'players' && !shell) for (const p of players) if (p.online && !before.has(p.id) && p.id !== id) hud.news(`${p.name} is here.`);
        hud.setPlayers(players, id);
        shell?.players(players.filter((p) => p.online).length);
      }
    };
    // Which city: ?shard= on the page's address (the server's first city if none).
    const shard = g.params.get('shard');
    const talk: ConstructorParameters<typeof Connection>[2] = {
      message: onMessage,
      vehicles: (m) => {
        fleets.forEach((f, k) => {
          if (m.reset) f.clear();
          f.apply(m.moving[k], m.standing[k], m.far[k]);
          f.remove(m.gone);
          g.fleets[k].update(f.buf, f.n);
        });
        view.invalidate();
      },
      status: (ok) => {
        if (g.booted()) { if (ok !== wasOk) hud.onMessage(ok ? `Connected as ${name || 'you'}.` : 'Lost the server. Trying again…', !ok); wasOk = ok; return; }
        wasOk = ok;
        // Still on the loading screen: say what is wrong instead of waiting in silence.
        if (!ok) g.bootBody.innerHTML = `<div class="loading">Can't reach the game server</div>
          <p class="tag" style="margin:8px 0 12px">Tried <b>${url.replace(/[<>&]/g, '')}</b>. Still trying every two seconds.<br>If you are running the game yourself, start the server with <b>npm start</b> in the project folder.</p>
          <div class="menu"><button onclick="location.href='/advanced'"><b>Advanced mode</b><span>Play on your own instead.</span></button></div>`;
        else g.bootBody.innerHTML = '<div class="loading">Joining the region…</div><div class="bar"><i></i></div>';
      },
    };
    setOneWayTypes(Object.entries(ROAD_TYPES).filter(([, r]) => r.oneWay).map(([k]) => k));
    const plane = g.home ? new PlaneConnection(url, token, g.home, g.fleets.length, talk, {
      busy: () => tools.busy(),
      fleet: (k, buf, n) => { g.fleets[k].update(buf, n); view.invalidate(); },
      lowWater: (c) => (g.lowRes && (!view.detailZoom || view.zoom <= view.detailZoom * 1.5) ? g.lowRes.cellWater(c) : null),
      moved(map, shift, camera) {
        // (the same map, a little further along: everything drawn from it starts again, and the camera stays where it is on the ground)
        if (shift) {
          const dx = shift.x, dy = shift.y;
          view.target = { x: view.target.x - dx, y: view.target.y - dy };
          if (view.street) view.shiftStreet(dx, dy);
          tools.shiftBy(dx, dy);
          for (const f of g.fleets) f.shiftBy(dx, dy);
          shiftWater(dx, dy);
          shiftHills(dx, dy);
          shiftFoliage(dx, dy);
          g.shifted?.(shift);
        } else {
          if (setMap(map)) g.mapChanged();
          if (camera) view.target = camera;
          g.shifted?.(null);
        }
        plantOnPlane(8, plane!.window.x * plane!.window.k, plane!.window.y * plane!.window.k);
        view.updateCamera();
      },
      water: (box) => { refreshWater(box); g.waterArrived?.(); },
      measured: (ms) => { (window as unknown as { recentres?: number[] }).recentres?.push(ms); },
    }) : null;
    if (plane) { plane.world = g.world; coarseByFrames(); g.plane?.(plane); plantOnPlane(8, plane.window.x * plane.window.k, plane.window.y * plane.window.k); }
    const conn: Pick<Connection, 'send' | 'close'> = plane ?? new Connection(shard ? `${url.replace(/\/$/, '')}/?shard=${encodeURIComponent(shard)}` : url, token, talk);
    tools.remote = (cmd) => conn.send({ type: 'cmd', cmd });
    tools.remoteUndo = () => conn.send({ type: 'undo' });
    hud.signOut = (keepGuest = false) => {
      conn.close();
      forget(TOKEN);
      // (a guest going to sign in to an account: kept, not signed out, so what it built can move to that account: see signIn)
      if (keepGuest) { keep(GUEST, token); try { sessionStorage.setItem(SIGN_IN, '1'); } catch { /* (no storage) */ } location.reload(); return; }
      try { sessionStorage.setItem(SIGN_IN, '1'); } catch { /* (no storage: the next page is a new guest) */ }
      // (the shared world is the page itself: back to its sign-in; the plot region went back to the menu)
      fetch(`${api}/api/signout`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) }).catch(() => {}).finally(() => { if (shell) location.reload(); else location.search = ''; });
    };
    // Tell the server what we are looking at, so it only sends the vehicles here. A tab in the background is
    // looking at nothing: it says so, and the server stops streaming to it (bytes sent are what the server costs).
    const nowhere = { x0: NaN, x1: NaN, y0: NaN, y1: NaN };
    // (from far out, what is on screen is the low-resolution world: the window moves on when the camera stops, and asks for no more than it did)
    let lookedAt = { x: NaN, y: NaN };
    const viewSender = new ViewSender((b) => conn.send({ type: 'view', ...b }));
    const far = () => !!plane && view.detailZoom > 0 && view.zoom > view.detailZoom;
    const look = () => {
      const hidden = document.hidden || g.away?.(), farOut = far(), was = lookedAt;
      lookedAt = { x: view.target.x, y: view.target.y };
      if (!hidden && farOut && (was.x !== lookedAt.x || was.y !== lookedAt.y)) return;
      viewSender.send(hidden ? nowhere : farOut ? view.groundBounds(view.detailZoom) : view.groundBounds());
    };
    setInterval(look, 400);
    // (and close up, as soon as a zoom or a pan has moved the view on: the buildings there are asked for on the way in, not after)
    setInterval(() => { if (!document.hidden && !g.away?.() && !far()) viewSender.moved(view.groundBounds()); }, 100);
    document.addEventListener('visibilitychange', look);
  });
}
