import '@fontsource-variable/nunito/wght.css';
import './styles.css';
import * as THREE from 'three';
import { Tools } from './input/tools';
import { buildingChunk, buildingParts, buildSigns } from './render/buildingMesh';
import { ChunkLayer } from './render/chunks';
import { Demolitions } from './render/demolition';
import { bez } from './net/geometry';
import type { Building } from './world/buildings';
import type { NetSnapshot } from './net/network';
import { busGeometry, CarMesh, TRUCK_COLORS, truckGeometry } from './render/carMesh';
import { buildTransit } from './render/transitMesh';
import { SignalMesh } from './render/signalMesh';
import { holeMaterial, toonMaterial } from './render/toon';
import { shadowOf } from './render/shadows';
import { Trees } from './render/trees';
import { buildUrbanGround, urbanCells } from './render/urban';
import { buildWaterGeometry } from './render/water';
import { buildZoneGeometry, markingMaterial, roadParts, segmentChunk, TrafficOverlay } from './render/roadMesh';
import { ZONES } from './world/zoning';
import { View } from './render/view';
import type { FromWorker, ToWorker } from './sim/worker';
import { Hud } from './ui/hud';
import { buildDemoTown } from './world/demo';
import { buildOldCity } from './world/oldCity';
import { buildRegion, DOWNTOWN } from './world/region';
import { buildPlotOverlay } from './render/plotMesh';
import { buildPollutionOverlay } from './render/pollutionMesh';
import { Connection, Fleet } from './online/client';
import { VEHICLE_FLOATS, type FromServer, type PlayerInfo } from './online/protocol';
import { Plots } from './world/plots';
import { RoadNetwork } from './net/network';
import { Career } from './world/career';
import { DAY_START } from './config';
import { fromSave, getSave, listSaves, putSave, toSave, type SaveData } from './world/save';
import { World } from './world/world';
import { restore, snapshot, UndoHistory } from './world/undo';

const view = new View(document.getElementById('game')!);
const world = new World();

// ---- static scenery (rebuilt only when the world changes)
const staticMat = toonMaterial({ paving: 'ground' });
// Roads and lots are chunked: an edit rebuilds only the chunks it touches, and off-screen chunks aren't drawn.
const shadows = new THREE.Group();
const roadShadows = new THREE.Group(), lotShadows = new THREE.Group();
const roads = new ChunkLayer([
  { material: toonMaterial({ paving: 'all' }), shadow: { group: roadShadows, make: shadowOf } },
  { material: markingMaterial },
  { material: holeMaterial(), renderOrder: -1 }, // tunnel cuttings
]);
const lots = new ChunkLayer([{ material: staticMat, shadow: { group: lotShadows, make: shadowOf } }]);
let signs = new THREE.Group();
let overlay: TrafficOverlay | null = null;
let overlayOn = false, overlayStale = true;
/** What the last edit cost: chunks rebuilt, and milliseconds on the main thread. */
const rebuilt = { roads: 0, lots: 0, ms: 0 };
// Map views: none, traffic, pollution (V cycles through them).
let mapView: 'none' | 'traffic' | 'pollution' = 'none';
let smog: THREE.Mesh | null = null, smogVersion = -1;
function drawSmog(): void {
  const show = mapView === 'pollution';
  if (smog && (!show || smogVersion !== world.living.version)) { view.scene.remove(smog); smog.geometry.dispose(); (smog.material as THREE.Material).dispose(); smog = null; view.invalidate(); }
  if (show && !smog) { smog = buildPollutionOverlay(world.living); smogVersion = world.living.version; view.scene.add(smog); view.invalidate(); }
}
view.scene.add(roads.group, lots.group, signs);

// ---- cars
const cars = new CarMesh();
view.scene.add(cars.mesh);
const signals = new SignalMesh();
view.scene.add(signals.group);
const buses = new CarMesh(busGeometry(), ['#f08a24']);
view.scene.add(buses.mesh);
const trucks = new CarMesh(truckGeometry(), TRUCK_COLORS);
view.scene.add(trucks.mesh);
let transit = new THREE.Group();
view.scene.add(transit);
const trees = new Trees();
view.scene.add(trees.group);
const urban = new THREE.Mesh(new THREE.BufferGeometry(), staticMat);
view.scene.add(urban);
// Keep lane lines at least about a screen pixel wide (thinner ones flicker as the view moves); full detail when zoomed in.
view.onPixel = (mPx) => { markingMaterial.uniforms.uMinHalf.value = mPx * 0.5; };
view.updateCamera();
// Zoning overlay: shown while the Zone tool is active (or the zone view is on).
const zoneColors = Object.fromEntries(Object.entries(ZONES).map(([k, z]) => [k, z.color]));
const zoneMesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.72, depthWrite: false }));
zoneMesh.renderOrder = 3;
zoneMesh.frustumCulled = false;
view.scene.add(zoneMesh);
// Built only while it is on screen (the Zone tool or the zone view).
let zonesStale = true;
const rebuildZones = () => { zonesStale = true; view.invalidate(); };
function drawZones(show: boolean): void {
  if (zoneMesh.visible !== show) { zoneMesh.visible = show; view.invalidate(); }
  if (!show || !zonesStale) return;
  zonesStale = false;
  zoneMesh.geometry.dispose();
  zoneMesh.geometry = buildZoneGeometry(world.net.snapshot(), zoneColors);
}
// Plot borders (the shared region only): your land always, the whole grid while claiming.
let plotOverlay = new THREE.Group(), plotKey = '';
view.scene.add(plotOverlay);
function drawPlots(): void {
  const plots = world.plots;
  const grid = tools.tool === 'claim', line = Math.max(3, view.metresPerPixel * 2.5);
  const key = plots ? `${[...plots.owner].join()}|${[...plots.owned].join()}|${grid}|${grid ? tools.hoverPlot : -1}|${Math.round(Math.log2(line) * 3)}` : '';
  if (key === plotKey) return;
  plotKey = key;
  view.scene.remove(plotOverlay);
  plotOverlay.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
  plotOverlay = plots ? buildPlotOverlay(plots, { grid, hover: tools.hoverPlot, hoverOk: tools.hoverPlot >= 0 && !plots.claimError(tools.hoverPlot), line }) : new THREE.Group();
  view.scene.add(plotOverlay);
  view.invalidate();
}
const demolitions = new Demolitions();
view.scene.add(demolitions.group);
// Ground shadows: twins of the meshes that stand up from the ground (see shadows.ts).
shadows.add(roadShadows, lotShadows, trees.shadows, cars.shadow, buses.shadow, trucks.shadow);
view.scene.add(shadows);
const water = new THREE.Mesh(buildWaterGeometry(), staticMat); // rivers, lakes and the sea never change
view.scene.add(water);

// ---- simulation worker
const worker = new Worker(new URL('./sim/worker.ts', import.meta.url), { type: 'module' });
const send = (m: ToWorker, transfer: Transferable[] = []) => worker.postMessage(m, transfer);
let simMs = 0;

const tools = new Tools(world, view, {
  onInfo: (h) => hud.onInfo(h),
  onMessage: (t, e) => hud.onMessage(t, e),
  onToolChange: () => hud.onToolChange(),
  onEscape: () => hud.toggleMenu(),
  onZones: () => rebuildZones(),
});
const hud = new Hud(world, tools, (s) => send({ type: 'speed', speed: s }), () => {
  mapView = mapView === 'none' ? 'traffic' : mapView === 'traffic' ? 'pollution' : 'none';
  overlayOn = mapView === 'traffic';
  if (mapView === 'pollution') world.living.survey(segVolumes());
  drawSmog();
  drawTraffic();
  view.invalidate();
  return mapView === 'none' ? null : mapView === 'traffic' ? 'Traffic' : 'Pollution';
});
hud.bindRoadOpts();

worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const m = e.data;
  if (m.type === 'cars') {
    const all = new Float32Array(m.buf, 0, m.n * 4);
    // Residents' cars first, then trucks, then buses.
    cars.update(all.subarray(0, m.nCars * 4), m.nCars);
    trucks.update(all.subarray(m.nCars * 4, m.nPeople * 4), m.nPeople - m.nCars);
    buses.update(all.subarray(m.nPeople * 4), m.n - m.nPeople);
    simMs = simMs * 0.9 + m.simMs * 0.1;
    if (signals.setLights(m.lights)) view.invalidate();
    send({ type: 'return', buf: m.buf }, [m.buf]);
  } else if (m.type === 'stats') {
    hud.stats = m.stats;
    hud.occupancy = m.occupancy;
    hud.edgeRatio = m.edgeRatio;
    hud.edgeVol = m.edgeVol;
    hud.lineRides = new Map(Array.from(m.lineIds, (id, k) => [id, m.lineRides[k]]));
    hud.jDelay = m.jDelay;
    hud.jQueue = m.jQueue;
    if (world.career) world.economy.earn(world.career.collectTolls(m.stats.hwMetres), 'tolls');
    world.economy.update(m.stats, m.visits, m.buildingIds, m.occupancy, world.net, world.buildings, world.version);
    if (overlay && overlayOn && !overlayStale && m.edgeRatio.length) { overlay.update(m.edgeRatio, m.edgeVol); view.invalidate(); }
  } else if (m.type === 'junctions') {
    hud.setJunctions(m.info);
    signals.setHeads(m.info.heads);
    view.invalidate();
  }
};

// ---- economy & growth: the city builds itself between your projects
world.growth.onBonus = (amount) => world.economy.earn(amount, 'deals');
/** Cars on each road segment right now (both directions). */
function segVolumes(): Map<number, number> {
  const segVolume = new Map<number, number>();
  if (hud.edgeVol) hud.edgeOrder().forEach((e, i) => segVolume.set(e.seg, (segVolume.get(e.seg) ?? 0) + (hud.edgeVol![i] ?? 0)));
  return segVolume;
}
world.economy.onHour = (h) => {
  const s = hud.stats;
  if (!s) return;
  const segVolume = segVolumes();
  world.living.hour({ segVolume, avgTrip: s.avgTrip });
  drawSmog();
  const before = world.buildings.size, nv = world.net.version;
  const news = world.growth.hour(h, { drivers: s.drivers, employed: s.employed, speed: world.economy.speedEma, approval: world.economy.approval, segVolume });
  if (world.buildings.size !== before || world.net.version !== nv) { background = true; world.commit(); background = false; }
  for (const n of news) hud.news(n);
  world.plots?.hour();
  if (world.career) {
    const ended = world.career.ended;
    for (const n of world.career.hour(h * 3600, world.economy.parts.commuters)) hud.news(n);
    if (!ended && world.career.ended) hud.showVerdict();
  }
};
world.economy.onDay = (l) => {
  putSave('autosave', toSave(world, mode, clockNow())).catch(() => {});
  const n = l.property + l.sales + l.fuel + l.deals - l.upkeep - l.construction - l.buyouts;
  hud.news(`Day closed: ${n >= 0 ? 'surplus' : 'deficit'} of $${Math.abs(Math.round(n)).toLocaleString()}. Upkeep alone was $${Math.round(l.upkeep).toLocaleString()}.`);
};
hud.showAt = (p) => { view.target = { x: p.x, y: p.y }; view.zoom = Math.min(view.zoom, 350); view.updateCamera(); view.invalidate(); };

let syncTimer = 0;
// Undo: every change is recorded; player edits are undoable, the city growing on its own is not.
const history = new UndoHistory();
let background = false, restoring = false, booted = false;
let prevBuildings = new Map<number, Building>();
let prevNet: NetSnapshot | null = null;

/** Play demolition effects for whatever disappeared since the last change (not for loads or new games). */
function demolish(snap: NetSnapshot): void {
  const gone = [...prevBuildings.values()].filter((b) => !world.buildings.has(b.id));
  if (gone.length && gone.length < 300) for (const b of gone) demolitions.add(buildingChunk(b), 'building');
  if (prevNet) {
    const ids = new Set(snap.segs.map((s) => s.id));
    const nodes = new Map(prevNet.nodes.map((n) => [n.id, n]));
    const removed = prevNet.segs.filter((s) => !ids.has(s.id));
    if (removed.length < 200) for (const s of removed) {
      // A segment that was only split or reshaped is still covered by road: not demolished.
      const a = nodes.get(s.a)!, b = nodes.get(s.b)!;
      const c = { p0: { x: a.x, y: a.y }, p1: s.c1, p2: s.c2, p3: { x: b.x, y: b.y } };
      const covered = [0.25, 0.5, 0.75].every((t) => world.net.nearestSeg(bez(c, t), 2) !== null);
      if (covered) continue;
      const chunk = segmentChunk(prevNet, s.id);
      if (chunk) demolitions.add(chunk, 'road');
    }
  }
  prevBuildings = new Map(world.buildings);
  prevNet = snap;
}

world.onChange = () => {
  // Rebuild static meshes right away; send the world to the worker (debounced while drawing).
  const snap = world.net.snapshot();
  if (restoring) { prevBuildings = new Map(world.buildings); prevNet = snap; } // undo: no demolition dust
  else demolish(snap);
  if (!restoring && !online) history.record(snapshot(world, snap), booted && !background);
  const t0 = performance.now();
  rebuilt.roads = roads.update(roadParts(snap));
  rebuilt.lots = lots.update(buildingParts(world.buildings.values()));
  rebuildZones();
  const cells = urbanCells(world.buildings.values());
  urban.geometry.dispose();
  urban.geometry = buildUrbanGround(cells);
  trees.update(world.net, world.buildings, world.version, cells);
  view.scene.remove(transit);
  transit = buildTransit(world.routes);
  view.scene.add(transit);
  view.scene.remove(signs);
  signs = buildSigns(world.buildings.values());
  view.scene.add(signs);
  overlayStale = true;
  drawTraffic();
  rebuilt.ms = performance.now() - t0;
  view.invalidate();
  clearTimeout(syncTimer);
  if (online) return; // the server runs the simulation
  syncTimer = window.setTimeout(() => send({ type: 'world', world: world.simData() }), 60);
};

/** The traffic view's ribbons are only built while that view is on. */
function drawTraffic(): void {
  if (!overlayOn || !overlayStale) { if (overlay) overlay.mesh.visible = overlayOn; return; }
  overlayStale = false;
  if (overlay) { view.scene.remove(overlay.mesh); overlay.mesh.geometry.dispose(); }
  overlay = new TrafficOverlay(world.net.snapshot(), hud.edgeOrder());
  if (hud.edgeRatio?.length) overlay.update(hud.edgeRatio, hud.edgeVol ?? undefined);
  view.scene.add(overlay.mesh);
}

function undoEdit(redo = false): void {
  if (online) { hud.onMessage('There is no undo online: everyone shares this world.', true); return; }
  const s = redo ? history.redo() : history.undo();
  if (!s) { hud.onMessage(redo ? 'Nothing to redo.' : 'Nothing to undo.', true); return; }
  restoring = true;
  restore(world, s.to, s.from);
  tools.selected = null;
  hud.onInfo(null);
  world.commit();
  restoring = false;
  hud.onMessage(redo ? 'Redone.' : 'Undone. The money is back in the treasury.');
}
hud.undo = undoEdit;
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); undoEdit(e.shiftKey); }
  else if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); undoEdit(true); }
});

// ---- start: a saved game, or a new one
const params = new URLSearchParams(location.search);
let mode = params.get('mode') ?? (params.has('blank') ? 'blank' : 'sandbox');
const clockNow = () => hud.stats?.clock ?? DAY_START;

// ---- online play: the world lives on a server; this browser draws it and sends commands
let online: Connection | null = null;
let players: PlayerInfo[] = [];
function playOnline(): Promise<void> {
  const stored = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
  const keep = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
  const id = stored('oml-id') ?? crypto.randomUUID();
  keep('oml-id', id);
  const name = (params.get('name') ?? stored('oml-name') ?? window.prompt('Your name, Mayor?', '') ?? '').trim().slice(0, 24) || 'Mayor';
  keep('oml-name', name);
  // The server also serves the game, so by default it is wherever this page came from (in development: port 8787).
  const url = params.get('server') ?? (location.port === '5181' ? `ws://${location.hostname}:8787` : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
  const fleets = [new Fleet(), new Fleet(), new Fleet()], meshes = [cars, trucks, buses];
  world.economy.unlimited = true; // money isn't counted online yet
  document.body.classList.add('online');
  let wasOk = false;
  return new Promise((ready) => {
    const onMessage = (m: FromServer) => {
      if (m.type === 'world') {
        if (m.full) world.buildings.clear();
        world.net = RoadNetwork.fromSnapshot(m.net);
        world.net.version = m.netVersion;
        for (const idGone of m.remove) world.buildings.delete(idGone);
        for (const b of m.add) world.buildings.set(b.id, b);
        (world.plots ??= new Plots()).load(m.plots);
        world.plots.as(id);
        restoring = m.full; // no demolition dust for the city appearing
        world.commit();
        restoring = false;
        world.living.survey(new Map());
        hud.setJunctions({ nodes: Int32Array.from(m.junctions.nodes), control: Uint8Array.from(m.junctions.control), heads: Float32Array.from(m.junctions.heads) });
        signals.setHeads(Float32Array.from(m.junctions.heads));
        ready();
      } else if (m.type === 'tick') {
        hud.stats = m.stats;
        world.economy.approval = m.approval;
        world.growth.demand = m.demand;
        if (world.plots) world.plots.influence = m.influence;
        if (signals.setLights(Uint8Array.from(m.lights))) view.invalidate();
      } else if (m.type === 'homes') {
        const bands = [0, 0, 0];
        let sum = 0, n = 0;
        for (let k = 0; k < m.homes.length; k += 3) {
          const b = world.buildings.get(m.homes[k]);
          if (!b) continue;
          b.wealth = m.homes[k + 1] as 0 | 1 | 2; b.desire = m.homes[k + 2];
          bands[b.wealth] += b.households; sum += b.desire; n++;
        }
        world.living.bands = bands;
        if (n) world.living.desirability = sum / n;
      } else if (m.type === 'result') hud.onMessage(m.text, !m.ok);
      else if (m.type === 'news') hud.news(m.text);
      else if (m.type === 'players' || m.type === 'welcome') {
        const before = new Set(players.filter((p) => p.online).map((p) => p.id));
        players = m.players;
        if (m.type === 'players') for (const p of players) if (p.online && !before.has(p.id) && p.id !== id) hud.news(`${p.name} is here.`);
        hud.setPlayers(players, id);
      }
    };
    online = new Connection(url, id, name, {
      message: onMessage,
      vehicles: (data, counts) => {
        let from = 3;
        fleets.forEach((f, k) => { f.apply(data, from, counts[k]); from += counts[k] * VEHICLE_FLOATS; meshes[k].update(f.buf, f.n); });
        view.invalidate();
      },
      status: (ok) => {
        if (booted) { if (ok !== wasOk) hud.onMessage(ok ? `Connected as ${name}.` : 'Lost the server. Trying again…', !ok); wasOk = ok; return; }
        wasOk = ok;
        // Still on the loading screen: say what is wrong instead of waiting in silence.
        if (!ok) bootBody.innerHTML = `<div class="loading">Can't reach the game server</div>
          <p class="tag" style="margin:8px 0 12px">Tried <b>${url.replace(/[<>&]/g, '')}</b>. Still trying every two seconds.<br>If you are running the game yourself, start the server with <b>npm start</b> in the project folder.</p>
          <div class="menu"><button onclick="location.search=''"><b>Back to the menu</b><span>Play on your own instead.</span></button></div>`;
        else bootBody.innerHTML = '<div class="loading">Joining the region…</div><div class="bar"><i></i></div>';
      },
    });
    tools.remote = (cmd) => online!.send({ type: 'cmd', cmd });
    // Tell the server what we are looking at, so it only sends the vehicles here.
    setInterval(() => online!.send({ type: 'view', ...view.groundBounds() }), 400);
  });
}

function newGame(): void {
  if (mode === 'blank') world.commit();
  else if (mode === 'region') buildRegion(world);
  else if (mode === 'moses') {
    buildOldCity(world);
    world.career = new Career(DAY_START);
    world.economy.cash = 2_500_000;
    setTimeout(() => hud.news('Welcome to Old Harbor. The mayor wants expressways, the suburbs want expressways, and the neighbourhoods are in the way.'), 500);
  } else buildDemoTown(world);
}

function loadGame(d: SaveData): void {
  fromSave(d, world);
  mode = d.mode;
  send({ type: 'clock', t: d.clock });
  world.commit();
  hud.news(`Welcome back. It's ${new Date(d.savedAt).toLocaleDateString()} in the real world, and the traffic hasn't improved.`);
}

// Boot: a main menu (unless the URL already says what to play), then a loading screen while the city is built.
const boot = document.getElementById('boot')!, bootBody = document.getElementById('bootBody')!;
const showLoading = (text: string) => {
  bootBody.innerHTML = `<div class="loading">${text}</div><div class="bar"><i></i></div>`;
  return new Promise((r) => setTimeout(r, 50)); // let the browser paint it before the heavy lifting
};
async function mainMenu(): Promise<{ slot?: string; mode?: string }> {
  const saves = await listSaves().catch(() => []);
  const names: Record<string, string> = { sandbox: 'Sprawlville', moses: 'Master Builder', blank: 'Blank map', region: 'The Region' };
  const when = (t: number) => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const btn = (attr: string, title: string, sub: string) => `<button ${attr}><b>${title}</b><span>${sub}</span></button>`;
  bootBody.innerHTML = `<div class="menu">
    ${saves.map((sv) => btn(`data-slot="${sv.slot}"`, sv.slot === 'autosave' ? 'Continue' : 'Load saved city', `${names[sv.mode] ?? sv.mode} · saved ${when(sv.savedAt)}`)).join('')}
    ${btn('data-mode="sandbox"', 'New city: Sprawlville', 'A growing suburb with a highway, a downtown and a river. Keep traffic moving.')}
    ${btn('data-mode="moses"', 'Master Builder career', 'Push expressways through Old Harbor before your political capital runs out.')}
    ${btn('data-mode="online"', 'Play online', 'One shared region, built by everyone who joins. Claim a plot and start your town.')}
    ${btn('data-mode="region"', 'The Region (preview)', 'Ten kilometres of open land round a downtown that is already there. The map the shared world will use.')}
    ${btn('data-mode="blank"', 'Blank map', 'Empty land, a river and the sea. Build from scratch.')}
  </div>`;
  return new Promise((resolve) => bootBody.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (b) resolve(b.dataset.slot ? { slot: b.dataset.slot } : { mode: b.dataset.mode });
  }));
}
let slot = params.get('load');
if (!slot && !params.has('mode') && !params.has('blank')) {
  const choice = await mainMenu();
  if (choice.slot) slot = choice.slot; else mode = choice.mode ?? 'sandbox';
}
await showLoading(mode === 'online' ? 'Joining the region…' : slot ? 'Loading your city…' : mode === 'blank' ? 'Clearing the land…' : 'Building the city…');
if (mode === 'online') await playOnline();
else if (slot) {
  const d = await getSave(slot).catch(() => null);
  if (d) loadGame(d);
  else { hud.onMessage('That save could not be found; starting a new game.', true); newGame(); }
} else newGame();
view.target = mode === 'region' || mode === 'online' ? { ...DOWNTOWN } : { x: 40, y: 0 };
view.zoom = slot ? 600 : 330;
view.updateCamera();
booted = true;
history.reset(snapshot(world));
document.body.classList.remove('booting');
boot.classList.add('gone');
setTimeout(() => boot.remove(), 600);

hud.saveGame = (s) => putSave(s, toSave(world, mode, clockNow()));
hud.listSaves = listSaves;
hud.exportGame = () => {
  const blob = new Blob([JSON.stringify(toSave(world, mode, clockNow()))], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `one-more-lane-${mode}-day${Math.floor(clockNow() / 86400) + 1}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
hud.importGame = (f) => {
  f.text().then((txt) => putSave('import', JSON.parse(txt) as SaveData)).then(() => { location.search = '?load=import'; }, (err) => hud.onMessage(`Couldn't read that file: ${err}`, true));
};

// ---- frame loop: render only when the camera, scenery or cars changed
let last = performance.now(), frames = 0, fpsT = last, fps = 0, mainMs = 0, hudT = 0;
function frame(now: number) {
  const t0 = performance.now();
  tools.update(now - last);
  const turning = view.animate(now - last);
  drawZones(tools.tool === 'zone' || hud.zoneView);
  last = now;
  const moving = cars.tick(now);
  buses.tick(now);
  trucks.tick(now);
  const detail = view.zoom > 1200 ? 2 : view.zoom > 450 ? 1 : 0; // from far away wheels, then cabins, are smaller than a pixel
  cars.setDetail(detail);
  buses.setDetail(detail);
  trucks.setDetail(detail);
  water.scale.y = Math.max(1, view.zoom / 500); // the depth bands sit millimetres apart: spread them when seen from far away, or they flicker
  drawPlots();
  if (trees.frame(view)) view.invalidate(); // plants the tiles coming into view and picks the detail for this zoom
  const wrecking = demolitions.tick(now);
  if (view.frame(moving || wrecking || turning)) frames++;
  mainMs = mainMs * 0.95 + (performance.now() - t0) * 0.05;
  if (now - fpsT > 1000) { fps = (frames * 1000) / (now - fpsT); frames = 0; fpsT = now; }
  if (now - hudT > 250) {
    hudT = now;
    const info = view.renderer.info.render;
    hud.update({ fps, mainMs, simMs, calls: info.calls, tris: info.triangles });
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

Object.assign(window, { game: { world, view, tools, cars, buses, trucks, water, drawPlots, drawZones, rebuilt, roads, lots, worker, hud, signals, trees, demolitions } });
