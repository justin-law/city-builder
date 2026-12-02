import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/barlow-condensed/800.css';
import './styles.css';
import './theme.css';
import './aqua.css';
import * as THREE from 'three';
import { Tools } from './input/tools';
import { buildingChunk, buildingParts, buildSigns, lotChunk } from './render/buildingMesh';
import { guarded, warnOnce } from './render/renderGuard';
import { ChunkLayer } from './render/chunks';
import { Demolitions } from './render/demolition';
import { Constructions } from './render/construction';
import { bez } from './net/geometry';
import type { Building } from './world/buildings';
import type { NetSnapshot } from './net/network';
import { TramMesh } from './render/tramMesh';
import { busGeometry, CarMesh, SERVICE_VEHICLES, TRUCK_COLORS, truckGeometry } from './render/carMesh';
import { buildUturns } from './render/uturnMesh';
import { buildTransit, tramLines } from './render/transitMesh';
import { buildTransitOverlay } from './render/transitOverlay';
import { SignalMesh } from './render/signalMesh';
import { forceSnow, holeMaterial, LOOK, toonMaterial } from './render/toon';
import { SHADOW, shadowOf } from './render/shadows';
import { setClimateAt, setWoodsAt, Trees } from './render/trees';
import { buildUrbanGround, UrbanGround } from './render/urban';
import { onGroundEra } from './render/lotGround';
import { forceRegion, regionById, REGIONS, TYPICAL_CLIMATE, worldRegion, yellowLines, type RegionKey } from './world/regions';
import { grassColour } from './world/climate';
import { forceGroundTint } from './render/ground';
import { setDryness } from './render/lotGround';
import { FAR_MPP, setWaterClimate, WATER_TINT, WaterMesh } from './render/water';
import { coarseBusy, pumpCoarse, terrainStamps, terrainVersion, waterDepth } from './world/water';
import { hillStamps, hillVersion, pressAll } from './world/hills';
import { foliageVersion } from './world/foliage';
import { HillMesh } from './render/hillMesh';
import { MurkMesh } from './render/murkMesh';
import { buildDistricts } from './render/districtMesh';
import type { CitizenInfo } from './sim/citizens';
import { buildZonePreview, markingMaterial, roadParts, zoneParts, segmentChunk, TrafficOverlay } from './render/roadMesh';
import { ZONES } from './world/zoning';
import { View } from './render/view';
import { AutoQuality, QUALITY, buildingLevel, closeUpLevel, DETAIL_DEFAULT, detailFactor, resolutionLevel, vehicleLevel } from './render/detail';
import { Daylight, type DaylightMode } from './render/daylight';
import { forgetUnusedSamples, Streetlights } from './render/streetlights';
import { Life } from './render/life';
import { Freight } from './render/freight';
import { nextTheme } from './render/themes';
import { parkedById } from './sim/report';
import type { FromWorker, ToWorker } from './sim/worker';
import { Hud, modalOpen, saveRow } from './ui/hud';
import { LinePanel } from './ui/linePanel';
import { lineStats } from './ui/lineStats';
import { townColor, type MapView } from './ui/towns';
import { buildFieldOverlay, fieldLegend, isFieldView } from './ui/insight';
import { builders, buildBuildersOverlay, disposeGroup } from './ui/buildersView';
import { buildLockedWash, buildPlaceEdge, buildPlaceOverlay, buildPlacesEdges, buildPlacesLayer, lockedLayer, placeHighlight, placesLayer, placesLegend } from './ui/placeOverlay';
import { buildParkingOverlay, parkingLegend } from './ui/parkingView';
import { buildReachOverlay, reachLegend, reachStamp, serviceReach } from './ui/reachView';
import type { Blame } from './world/living';
import { Minimap } from './ui/minimap';
import { mapWindow } from './ui/mapWindow';
import { buildDemoTown } from './world/demo';
import { FirstSteps } from './ui/firstSteps';
import { buildOldCity } from './world/oldCity';
import { addMissingServices, buildRegion, buildTrueNYC, DOWNTOWN, DOWNTOWN_DESIGN, rebuildDowntown } from './world/region';
import { currentMap, mapId, setMap } from './world/maps';
import { fromLocal, type LatLon } from './world/geo';
import { globeLink, planeSpotFromUrl, spotFromUrl, spotPlace } from './ui/sharedShell';
import { BaseMap } from './lowres/baseMap';
import { FarRoads, IN_AT, IN_FROM, Overviews } from './lowres/farRoads';
import { RealMap } from './lowres/realLook';
import { ATTRIBUTION, LowRes } from './lowres/lowRes';
import { Ground } from './render/ground';
import { RECENTRE, type PlaneConnection } from './online/planeConnection';
import { cityHref, type GlobeCity } from './globe/cityIndex';
import { once } from './globe/once';
import type { GlobeHooks, GlobeScreen } from './globe/globeScreen';
import { buildPlotOverlay } from './render/plotMesh';
import { buildPollutionOverlay } from './render/pollutionMesh';
import { apiOf, autoGuest, joinRegion, serverUrl } from './online/session';
import { startErrorBeacon } from './online/errorBeacon';
import './shared.css';
import { Career } from './world/career';
import { DAY_START, MAP_HALF } from './config';
import { AUTO_SLOTS, deleteSave, fromSave, getSave, listSaves, newSlot, parseSave, putSave, toSave, worldName, type SaveData, type SaveInfo } from './world/save';
import { World } from './world/world';
import { buildModelCity, MODEL_CITY } from './world/modelCity';
import { judge, playsOnNewYork, scenarioById, scenarioView, SCENARIOS, type CityFacts } from './world/scenarios';
import { trueRecord } from './world/nycScale';
import { restore, snapshot, UndoHistory } from './world/undo';
import { fmt } from './world/economy';

const view = new View(document.getElementById('game')!);
const world = new World();

// ---- static scenery (rebuilt only when the world changes)
const staticMat = toonMaterial({ paving: 'ground', snow: true });
// Roads and lots are chunked: an edit rebuilds only the chunks it touches, and off-screen chunks aren't drawn.
const shadows = new THREE.Group();
const roadShadows = new THREE.Group(), lotShadows = new THREE.Group();
const roads = new ChunkLayer([
  { material: toonMaterial({ paving: 'all' }), shadow: { group: roadShadows, make: shadowOf } },
  { material: markingMaterial, nearOnly: true },
  { material: holeMaterial(), renderOrder: -1 }, // tunnel cuttings
]);
const lots = new ChunkLayer([{ material: staticMat, shadow: { group: lotShadows, make: shadowOf }, lod: true }]); // (plainer buildings further out: see render/detail.ts)
lots.quick = true; // (a chunk coming into view goes up as plain boxes at once, its windows and roofs a few frames later)
/**
 * A phone builds only the roads and buildings round where it is looking, a few chunks a frame (ChunkLayer.frame):
 * every road in New York and every building in Midtown came to over 2 GB, and the browser closed the tab.
 * ?lazy=1 or ?lazy=0 to choose.
 */
const LAZY = (() => { const p = new URLSearchParams(location.search).get('lazy'); return p ? p === '1' : matchMedia('(pointer: coarse)').matches; })();
/** How far round the view chunks are built (each way, at most `cap`), and how much further they are kept once built. */
const NEAR = { roads: { cap: 3000 }, lots: { cap: 1500 }, margin: 300, keep: 800, budgetMs: 8 };
/** Milliseconds a frame for building the chunks that have arrived over the view (the same as a phone's NEAR.budgetMs): what is off screen gets 4. */
const VIEW_PUMP_MS = 8;
function nearView(): boolean {
  const g = view.groundBounds(), cx = (g.x0 + g.x1) / 2, cy = (g.y0 + g.y1) / 2;
  const box = (cap: number, more: number) => {
    const hw = Math.min(cap, (g.x1 - g.x0) / 2 + NEAR.margin) + more, hh = Math.min(cap, (g.y1 - g.y0) / 2 + NEAR.margin) + more;
    return { x0: cx - hw, x1: cx + hw, y0: cy - hh, y1: cy + hh };
  };
  const r = roads.frame(box(NEAR.roads.cap, 0), box(NEAR.roads.cap, NEAR.keep), NEAR.budgetMs);
  return lots.frame(box(NEAR.lots.cap, 0), box(NEAR.lots.cap, NEAR.keep), NEAR.budgetMs) || r;
}
if (LAZY) nearView(); // (before anything is built: from now on only what is near the view)
let signs = new THREE.Group();
/** The lots' liveVersion the signs were made for, and when (see drawSigns; up here because the graphics level is set before that). */
let signsAt = -1, signsDrawnAt = -Infinity;
let overlay: TrafficOverlay | null = null;
let overlayOn = false, overlayStale = true;
/** What the last edit cost: chunks rebuilt, and milliseconds on the main thread. */
const rebuilt = { roads: 0, lots: 0, ms: 0 };
// Map views (V steps through them; see ui/towns.ts): traffic and pollution, each also "by town".
let mapView: MapView = 'none';
let smog: THREE.Mesh | null = null, smogKey = '';
/** The towns the "by town" views colour by: as the server lists them, or (alone) whoever holds land. Group n is towns[n - 1]. */
const townList = (): string[] => hud.whose?.towns ?? [...new Set(world.plots?.owner.values() ?? [])].sort();
const townPalette = () => [townColor(0), ...townList().map((_, k) => townColor(k + 1))];
/** Who a survey of the air should blame: the holder of the land a source stands on, and for a highway, whoever's cars are on it. */
function blame(): Blame | undefined {
  const plots = world.plots;
  if (!plots) return undefined;
  const index = new Map(townList().map((id, k) => [id, k + 1]));
  const segGroup = new Map<number, number>();
  if (hud.whose) hud.edgeOrder().forEach((e, i) => { const g = hud.whose!.who[i]; if (g !== 255 && !segGroup.has(e.seg)) segGroup.set(e.seg, g); });
  return { groups: index.size + 1, ofPoint: (p) => index.get(plots.ownerAt(p) ?? '') ?? 0, ofSeg: (id) => segGroup.get(id) ?? 0 };
}
function drawSmog(): void {
  const show = mapView === 'pollution' || mapView === 'pollutionBy' || mapView === 'ground' || mapView === 'noise', by = mapView === 'pollutionBy';
  if (by && !world.living.whose) world.living.survey(segVolumes(), blame()); // (something else re-surveyed without apportioning it)
  const key = `${mapView}:${world.living.version}`;
  if (smog && (!show || smogKey !== key)) { view.scene.remove(smog); smog.geometry.dispose(); (smog.material as THREE.Material).dispose(); smog = null; view.invalidate(); }
  if (show && !smog) { smog = buildPollutionOverlay(world.living, by ? townPalette() : undefined, mapView === 'ground' || mapView === 'noise' ? mapView : 'air'); smogKey = `${mapView}:${world.living.version}`; view.scene.add(smog); view.invalidate(); }
  if (by) hud.legend = legendFor('pollutionBy');
}
/** Colour the traffic ribbons for the view that is showing. */
function paintTraffic(): void {
  if (!overlay || !overlayOn || overlayStale) return;
  if (mapView === 'trafficBy' && hud.whose) { overlay.updateWho(hud.whose.who, townPalette(), hud.edgeVol ?? undefined); hud.legend = legendFor('trafficBy'); }
  else if (hud.edgeRatio?.length) overlay.update(hud.edgeRatio, hud.edgeVol ?? undefined);
  view.invalidate();
}
/** The key to a "by town" view: each town's colour, and how much of the traffic or the smog is its. */
function legendFor(v: 'trafficBy' | 'pollutionBy'): { color: string; id: string; figure: string }[] {
  const towns = townList(), amount = new Array<number>(towns.length + 1).fill(0);
  if (v === 'trafficBy') (hud.whose?.load ?? []).forEach((n, g) => { amount[g] = n; });
  else if (world.living.whose) world.living.pollution.forEach((p, k) => { if (p >= 0.04) amount[world.living.whose![k]] += p; });
  const total = amount.reduce((a, b) => a + b, 0) || 1;
  return amount.map((n, g) => ({ color: townColor(g), id: g ? towns[g - 1] : '', figure: v === 'trafficBy' ? `${Math.round(n).toLocaleString()} cars` : `${Math.round((n / total) * 100)}%`, n }))
    .filter((r) => r.n > 0 || r.id).sort((a, b) => b.n - a.n);
}
// The "what a home here would get" views (desirability, services, leisure, utilities): see ui/insight.ts.
let field: THREE.Mesh | null = null, fieldKey = '', fieldAt = 0;
function drawField(force = false): void {
  const show = isFieldView(mapView), key = show ? `${mapView}:${world.version}:${world.living.version}` : '';
  if (key === fieldKey || (show && field && !force && performance.now() - fieldAt < 2000)) return; // (while the city changes, redrawn every couple of seconds)
  fieldKey = key;
  fieldAt = performance.now();
  if (field) { view.scene.remove(field); field.geometry.dispose(); (field.material as THREE.Material).dispose(); field = null; }
  if (isFieldView(mapView)) { field = buildFieldOverlay(world, mapView, hud.stats?.avgTrip ?? 300); view.scene.add(field); }
  hud.fieldLegend = isFieldView(mapView) ? fieldLegend(world, mapView) : null;
  view.invalidate();
}
// The Parking view: where drivers have lately been finding no space (see ui/parkingView.ts).
let parking: THREE.Mesh | null = null, parkingAt = 0;
/** Cars an hour finding no space, by building id (from the simulation's stats, or online from the server). */
let parkMiss = new Map<number, number>();
function drawParking(force = false): void {
  const show = mapView === 'parking';
  if (show && parking && !force && performance.now() - parkingAt < 2000) return; // (redrawn every couple of seconds as the figures come in)
  if (parking) { view.scene.remove(parking); parking.geometry.dispose(); (parking.material as THREE.Material).dispose(); parking = null; }
  if (show) { parking = buildParkingOverlay(world, parkMiss); parkingAt = performance.now(); view.scene.add(parking); hud.fieldLegend = parkingLegend(world, parkMiss); }
  view.invalidate();
}
// The Service reach view: one service's buildings pinned, the homes they reach, and the deserts (see ui/reachView.ts).
// Worked out again only when the service, the homes or its buildings change (at most every couple of seconds), not per
// frame, nor for every road drawn: a world edit costs a pass over the buildings (reachStamp), not the whole view.
let reach: THREE.Group | null = null, reachKey = '', reachVer = -1, reachAt = 0;
function drawReach(force = false): void {
  const show = mapView === 'reach', kind = hud.reachKind;
  if (!force && show === !!reach && (!show || (world.version === reachVer && reachKey.startsWith(`${kind}:`)))) return;
  const key = show ? reachStamp(world, kind) : '';
  reachVer = world.version;
  if (key === reachKey && !force) return;
  if (show && reach && !force && reachKey.startsWith(`${kind}:`) && performance.now() - reachAt < 2000) { reachVer = -1; return; } // (while the city changes: again shortly)
  reachKey = key;
  reachAt = performance.now();
  if (reach) {
    view.scene.remove(reach);
    reach.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments || o instanceof THREE.Points) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
    reach = null;
  }
  if (show) {
    const r = serviceReach(world, kind);
    reach = buildReachOverlay(r, view.renderer.getPixelRatio());
    view.scene.add(reach);
    hud.fieldLegend = reachLegend(r, kind, online);
  }
  view.invalidate();
}
// The Player builds view (the shared world): everything in its maker's colour (see ui/buildersView.ts).
let builderGroup: THREE.Group | null = null, builderKeyStr = '', builderVer = -1, builderAt = 0;
function drawBuilders(force = false): void {
  const show = mapView === 'builders', key = show ? `${world.version}:${world.net.version}:${world.buildings.size}` : '';
  if (key === builderKeyStr && builders.version === builderVer) return;
  // (while the city changes, redrawn at most once a second; a new list of names or a player picked out, at once)
  if (show && builderGroup && !force && builders.version === builderVer && performance.now() - builderAt < 1000) return;
  builderVer = builders.version;
  builderKeyStr = key;
  if (builderGroup) { view.scene.remove(builderGroup); disposeGroup(builderGroup); builderGroup = null; }
  if (show) {
    const o = buildBuildersOverlay(world);
    builderGroup = o.group;
    builderAt = performance.now();
    view.scene.add(builderGroup);
    builders.key = o.key;
  } else builders.key = null;
  builders.onKey?.();
  view.invalidate();
}
// The Places view: every town's land in its own colour (see ui/placeOverlay.ts). Nothing but a comparison each frame while it is off.
let placesWash: THREE.Mesh | null = null, placesEdges: THREE.Mesh | null = null, placesKeyStr = '', placesEdgeKey = '';
const dropMesh = (m: THREE.Mesh | null) => { if (!m) return; view.scene.remove(m); m.geometry.dispose(); (m.material as THREE.Material).dispose(); };
function drawPlaces(): void {
  const l = placesLayer, on = mapView === 'places', h = placeHighlight, win = !on ? '' : typeof h.windowKey === 'function' ? h.windowKey() : h.windowKey;
  if (on !== l.on) { l.on = on; if (!on) l.towns = []; l.onToggle?.(on); }
  const key = on ? `${l.version}:${win}` : '', edgeKey = on ? `${key}:${Math.round(Math.log2(view.metresPerPixel) * 3)}` : '';
  if (key === placesKeyStr && edgeKey === placesEdgeKey) return;
  // (the window has moved on: what is near has changed too)
  const moved = on && placesKeyStr.split(':')[1] !== win && placesKeyStr !== '';
  if (key !== placesKeyStr) {
    dropMesh(placesWash);
    placesWash = null;
    if (on && h.toWindow) { placesWash = buildPlacesLayer(l.towns, h.toWindow); view.scene.add(placesWash); hud.fieldLegend = placesLegend(l.towns); }
    placesKeyStr = key;
  }
  dropMesh(placesEdges);
  placesEdges = null;
  if (on && h.toWindow) { placesEdges = buildPlacesEdges(l.towns, h.toWindow, Math.max(3, view.metresPerPixel * 2.5)); view.scene.add(placesEdges); }
  placesEdgeKey = edgeKey;
  if (moved) l.onMoved?.();
  view.invalidate();
}
// Where this player can't build, shaded while a build tool is in hand (see ui/placeOverlay.ts lockedLayer).
let lockedWash: THREE.Mesh | null = null, lockedKey = '';
function drawLocked(): void {
  const l = lockedLayer, h = placeHighlight, win = typeof h.windowKey === 'function' ? h.windowKey() : h.windowKey;
  const key = l.regions?.length && h.toWindow ? `${l.version}:${win}` : '';
  if (key === lockedKey) return;
  dropMesh(lockedWash);
  lockedWash = null;
  if (key && h.toWindow) { lockedWash = buildLockedWash(l.regions!, h.toWindow); view.scene.add(lockedWash); }
  lockedKey = key;
  view.invalidate();
}
// A town picked out while its card is open (see ui/placeOverlay.ts).
let placeGroup: THREE.Group | null = null, placeEdge: THREE.Mesh | null = null, placeKeyStr = '', placeEdgeKey = '', placeVer = -1, placeAt = 0;
function drawPlace(): void {
  const h = placeHighlight, rings = h.rings;
  muteGoal = mapView !== 'none' || rings ? MUTED : 0;
  const win = typeof h.windowKey === 'function' ? h.windowKey() : h.windowKey;
  const key = rings ? `${world.version}:${world.net.version}:${world.buildings.size}:${win}` : '', edgeKey = rings ? `${h.version}:${win}:${Math.round(Math.log2(view.metresPerPixel) * 3)}` : '';
  if (key === placeKeyStr && edgeKey === placeEdgeKey && h.version === placeVer) return;
  if (key !== placeKeyStr || h.version !== placeVer) {
    // (while the city changes, at most once a second, as the Player builds view; a card opened or switched, at once)
    if (rings && placeGroup && h.version === placeVer && performance.now() - placeAt < 1000) return;
    if (placeGroup) { view.scene.remove(placeGroup); disposeGroup(placeGroup); placeGroup = null; }
    if (rings && h.toWindow) { placeGroup = buildPlaceOverlay(world, rings, h.toWindow); placeAt = performance.now(); view.scene.add(placeGroup); }
    placeKeyStr = key;
  }
  if (placeEdge) { view.scene.remove(placeEdge); placeEdge.geometry.dispose(); (placeEdge.material as THREE.Material).dispose(); placeEdge = null; }
  if (rings && h.toWindow) { placeEdge = buildPlaceEdge(rings, h.toWindow, Math.max(3, view.metresPerPixel * 3)); view.scene.add(placeEdge); }
  placeEdgeKey = edgeKey;
  placeVer = h.version;
  view.invalidate();
}
/** How washed out the city is drawn: while a map view is on, its colours are the thing to look at (see MUTE_GLSL). */
const MUTED = 0.72;
let muteGoal = 0;
/** Ease the city's colours towards muted or back; true while still changing. */
function fadeMute(dt: number): boolean {
  const m = LOOK.uMute;
  if (m.value === muteGoal) return false;
  const step = dt / 250;
  m.value = m.value < muteGoal ? Math.min(muteGoal, m.value + step) : Math.max(muteGoal, m.value - step);
  return true;
}
function setMapView(v: MapView): void {
  mapView = v;
  muteGoal = v === 'none' ? 0 : MUTED;
  overlayOn = v === 'traffic' || v === 'trafficBy';
  hud.zoneView = v === 'zones';
  hud.legend = null;
  // (the Transit and Parking views' keys are set as they draw, and drawField sets the others' only when its view changes: the last view's key goes with it)
  if (!isFieldView(v)) hud.fieldLegend = null;
  if (v === 'pollution' || v === 'pollutionBy' || v === 'ground' || v === 'noise') world.living.survey(segVolumes(), v === 'pollutionBy' ? blame() : undefined);
  if (isFieldView(v) && v !== 'density') world.living.survey(segVolumes()); // (online the server keeps the books: bring the air and the utilities up to date here)
  drawSmog();
  drawField(true);
  drawParking(true);
  drawReach(true);
  drawBuilders(true);
  drawTraffic();
  paintTraffic();
  view.invalidate();
}
view.scene.add(roads.group, lots.group, signs);

// ---- cars
const cars = new CarMesh();
view.scene.add(cars.mesh);
const signals = new SignalMesh();
view.scene.add(signals.group);
const buses = new CarMesh(busGeometry(), ['#f08a24']);
view.scene.add(buses.mesh);
const trams = new TramMesh(['#d8322b']);
view.scene.add(trams.mesh);
const trucks = new CarMesh(truckGeometry(), TRUCK_COLORS);
view.scene.add(trucks.mesh);
// Every fleet's mesh, in the simulation's order (see sim/fleets.ts): the services each have their own vehicle.
const services = SERVICE_VEHICLES.map((v) => new CarMesh(v.geometry(), v.colors));
for (const s of services) view.scene.add(s.mesh);
const fleets = [cars, trucks, ...services, buses, trams];
let transit = new THREE.Group();
// The paved turnarounds at highways' open ends (see net/uturns.ts).
const uturnMat = toonMaterial({ paving: 'all' });
uturnMat.side = THREE.DoubleSide;
let uturns: THREE.Mesh | null = null, uturnsAt = -1;
view.scene.add(transit);
// (districts: see drawDistricts)
let districts = new THREE.Group(), districtsAt = -1;
view.scene.add(districts);
const trees = new Trees();
view.scene.add(trees.group);
const urban = new THREE.Mesh(new THREE.BufferGeometry(), staticMat);
view.scene.add(urban);
// Keep lane lines at least about a screen pixel wide (thinner ones flicker as the view moves); full detail when zoomed in.
view.onPixel = (mPx) => { markingMaterial.uniforms.uMinHalf.value = mPx * 0.5; };
view.updateCamera();
// Zoning overlay: shown while the Zone tool is active (or the zone view is on).
const zoneColors = Object.fromEntries(Object.entries(ZONES).map(([k, z]) => [k, z.color]));
const zoneMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.72, depthWrite: false });
// (by chunk, as the roads are: a zone painted rebuilds the chunk it is in, not every zoned street on the map)
const zoneLayer = new ChunkLayer([{ material: zoneMat, renderOrder: 3 }]);
view.scene.add(zoneLayer.group);
// Online, what has just been painted, drawn before the server's answer comes back (Tools.zonePaint), over the rest.
const zonePaint = new THREE.Mesh(new THREE.BufferGeometry(), zoneMat);
zonePaint.renderOrder = 4;
zonePaint.frustumCulled = false;
view.scene.add(zonePaint);
let zonePaintAt = -1;
/** A stretch being cleared, until the server's answer: a pale band over the colour going. */
const CLEARING = '#e9e4d8';
// Built only while it is on screen (the Zone tool or the zone view).
let zonesStale = true;
const rebuildZones = () => { zonesStale = true; view.invalidate(); };
function drawZones(show: boolean): void {
  if (zoneLayer.group.visible !== show) { zoneLayer.group.visible = zonePaint.visible = show; view.invalidate(); }
  if (!show) return;
  if (zonesStale) {
    zonesStale = false;
    zoneLayer.update(zoneParts(world.net, zoneColors));
  }
  // (in the same frame as the zoning from the server: what it answered goes from the one to the other with no gap)
  if (zonePaintAt !== tools.zonePaintVersion) {
    zonePaintAt = tools.zonePaintVersion;
    zonePaint.geometry.dispose();
    zonePaint.geometry = buildZonePreview(world.net, tools.zonePaint(), zoneColors, CLEARING);
    view.invalidate();
  }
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
// New buildings go up behind scaffolding; the lot meshes take them back when they're finished.
const constructions = new Constructions();
view.scene.add(constructions.group);
constructions.onDone = () => { rebuilt.lots = lots.update(buildingParts(world.buildings.values(), constructions.building)); view.invalidate(); };
// Day and night follow the game clock (T: day and night, always day, always night).
const daylight = new Daylight();
const streetlights = new Streetlights();
view.scene.add(streetlights.group);
// People on the sidewalks, boats on the water, smoke from the chimneys.
const life = new Life();
view.scene.add(life.group);
// Ships coming into the ports, planes into the airports, trains round the railways (see render/freight.ts).
const freight = new Freight();
view.scene.add(freight.group);
const LIGHT_MODES: DaylightMode[] = ['cycle', 'day', 'night'];
try { const m = localStorage.getItem('daylight') as DaylightMode | null; if (m && LIGHT_MODES.includes(m)) daylight.mode = m; } catch { /* (no storage) */ }
window.addEventListener('keydown', (e: KeyboardEvent) => {
  if ((e.key !== 't' && e.key !== 'T') || e.ctrlKey || e.metaKey || e.altKey || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || modalOpen()) return;
  daylight.mode = LIGHT_MODES[(LIGHT_MODES.indexOf(daylight.mode) + 1) % LIGHT_MODES.length];
  try { localStorage.setItem('daylight', daylight.mode); } catch { /* (no storage) */ }
  hud.onMessage(daylight.mode === 'cycle' ? 'Day and night follow the clock.' : daylight.mode === 'day' ? 'Always daytime.' : 'Always night.');
});
// U: the next architecture theme for homes and shops (how this screen paints them; nothing is saved). (H opens the happiness card.)
window.addEventListener('keydown', (e: KeyboardEvent) => {
  if ((e.key !== 'u' && e.key !== 'U') || e.ctrlKey || e.metaKey || e.altKey || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || modalOpen()) return;
  const t = nextTheme();
  rebuilt.lots = lots.update(buildingParts(world.buildings.values(), constructions.building));
  view.invalidate();
  hud.onMessage(`Homes and shops: ${t.name}.`);
});
// The ground's materials changed (a dry place's yards are gravel: see render/lotGround.ts): the lots and the block interiors again.
onGroundEra(() => {
  rebuilt.lots = lots.update(buildingParts(world.buildings.values(), constructions.building));
  // (where yards are bare earth, houses count towards a block's inside as well: see urban.ts interiorVote)
  urbanGround.reset();
  urbanCells = urbanGround.update(world.buildings.values());
  urban.geometry.dispose();
  urban.geometry = buildUrbanGround(urbanGround);
  view.invalidate();
});
// Ground shadows: twins of the meshes that stand up from the ground (see shadows.ts).
shadows.add(roadShadows, lotShadows, trees.shadows, ...fleets.map((f) => f.shadow));
view.scene.add(shadows);
const waterMesh = new WaterMesh(toonMaterial({ paving: 'ground', tint: WATER_TINT })); // rivers, lakes and the sea: redrawn only where somebody digs or fills; coloured by the climate
const water = waterMesh.group;
view.scene.add(water);
const murk = new MurkMesh(); // murky water round data centers (in the water's group: it is spread out with the bands from far away)
water.add(murk.mesh);
const hillMesh = new HillMesh(toonMaterial()); // raised ground: redrawn only where somebody raises or lowers it
view.scene.add(hillMesh.group);
let seenTerrain = terrainVersion, seenHills = hillVersion, seenFoliage = foliageVersion;
/** What the scenery was last built from (see world.onChange). */
let drawnNet: unknown = null, drawnNetAt = -1, drawnRoads = '', drawnLots = '', drawnRoutes = '', urbanAt = -1;
const urbanGround = new UrbanGround();
/** The world is on another map now (see world/maps.ts): everything drawn from the map starts again. */
function mapChanged(): void {
  waterMesh.reset();
  hillMesh.reset();
  trees.reset();
  seenTerrain = -1; // (redraw what depends on the water)
  terrainChanged();
  minimap.invalidate();
  view.invalidate();
}
/** Where the trees may not grow: dug or filled ground, and new hills (bare earth for now). */
const bareGround = () => [...terrainStamps(), ...hillStamps()];
/** The shoreline or the hills moved (terraforming), or trees were planted or cleared: redraw the water, hills and woods. */
function terrainChanged(): void {
  if (seenTerrain === terrainVersion && seenHills === hillVersion && seenFoliage === foliageVersion) return;
  const shoreMoved = seenTerrain !== terrainVersion;
  seenTerrain = terrainVersion;
  seenHills = hillVersion;
  seenFoliage = foliageVersion;
  waterMesh.update();
  hillMesh.update();
  if (shoreMoved) hillMesh.shoreMoved(); // (hills taper at the water's edge)
  murk.update(world.buildings.values());
  trees.update(world.net, world.buildings, `${drawnLots}:${urbanGround.version}`, undefined, bareGround());
  // Boats and ships find their way round the new shoreline once the brush stops for a moment: working out the
  // whole map's waterways took 35 ms on New York, at every stamp of a stroke (and hills and woods don't move the shore).
  if (shoreMoved) {
    clearTimeout(shoreTimer);
    shoreTimer = window.setTimeout(() => { life.updateWater(); freight.update(world.buildings.values(), world.routes); view.invalidate(); }, 400);
  }
  minimap.invalidate();
  view.invalidate();
}
let shoreTimer = 0;
/**
 * The server's water, hills and woods: the scenery follows them in the next frame, once. (Flying into a city they come one
 * message after another, and each redrew the trees and the hills over again, a tenth of a second a time.)
 */
let terrainDue = false;
const terrainSoon = () => { terrainDue = true; view.invalidate(); };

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
  onTerrain: () => terrainChanged(),
  onPick: (p) => { if (!online) { picking = true; send({ type: 'pick', x: p.x, y: p.y }); } },
});
const hud = new Hud(world, tools, (s) => send({ type: 'speed', speed: s }), (v) => setMapView(v));
hud.bindRoadOpts();
hud.zoom = (f) => { view.zoomAt(f, window.innerWidth / 2, window.innerHeight / 2); tools.refresh(); };
hud.graphics = (next) => (next ? view.nextGraphics() : view.graphics);
// Zoomed-out detail (the slider in Settings, remembered in this browser): how far out each thing is still drawn.
// The frame loop thins the picture out by `view.zoom / detailK`, so a lower setting thins it sooner (see render/detail.ts).
let detail = DETAIL_DEFAULT, detailK = detailFactor(detail);
/** Automatic quality: the step drawn at (see QUALITY in render/detail.ts). */
const auto = new AutoQuality();
let autoOn = true, autoSaid = false;
try { autoOn = localStorage.getItem('autoQuality') !== '0'; } catch { /* (no storage) */ }
try { const d = localStorage.getItem('detail'); if (d !== null && Number.isFinite(+d)) { detail = Math.max(0, Math.min(100, +d)); detailK = detailFactor(detail); } } catch { /* (no storage) */ }
hud.detail = (v) => {
  if (v !== undefined && Number.isFinite(v)) {
    detail = Math.max(0, Math.min(100, v));
    detailK = detailFactor(detail) * QUALITY[auto.step].detail;
    try { localStorage.setItem('detail', String(detail)); } catch { /* (no storage) */ }
    view.invalidate();
  }
  return detail;
};
/** The levels of detail showing now (see render/detail.ts): buildings, vehicles. */
let buildingLod = 0, vehicleLod = 0, closeLod = 0;
/** Phones keep the buildings' detail (windows, roofs) twice as far out as the slider alone would (Justin's call). */
const PHONE_BUILDING_REACH = matchMedia('(pointer: coarse)').matches ? 2 : 1;
// Graphics (P, or Settings): High, Medium or Low (see View.graphics). Everyone starts on Low (Justin, 25 November: Medium looked
// no quicker, and slower computers were under 20 a second); a level picked by hand is remembered in this browser.
// Low leaves out the ground shadows and what is only there for the look: streetlights, people on the sidewalks,
// smoke, ships, planes and trains, rooftop signs and lane lines; trees are the one-shape kind, cars the plainest.
let low = false;
/** Draw as the graphics level and the automatic step say. */
function applyQuality(): void {
  const q = QUALITY[auto.step];
  low = view.graphics === 'low' || q.low;
  shadows.visible = !low;
  for (const o of [streetlights.group, life.group, freight.group, signs]) o.visible = !low;
  signsAt = -1; // (not kept up to date while hidden: see keepSigns)
  trees.cheap = low;
  signals.group.visible = q.signals;
  trees.group.visible = q.trees;
  lots.setPlainShadows(view.graphics === 'medium');
  view.setQualityScale(q.scale);
  detailK = detailFactor(detail) * q.detail;
  buildingLod = vehicleLod = 0; // (picked afresh: a level left only a little past its line would keep the plain buildings after the detail came back)
  view.invalidate();
}
hud.autoQuality = (flip) => {
  if (flip) {
    autoOn = !autoOn;
    auto.reset(performance.now());
    applyQuality();
    try { localStorage.setItem('autoQuality', autoOn ? '1' : '0'); } catch { /* (no storage) */ }
  }
  return autoOn;
};
view.onGraphics = (g) => {
  auto.reset(performance.now());
  applyQuality();
  // (the old 'graphics' key was written on every visit, so it holds High for anyone who never chose: only a level picked by hand counts)
  if (graphicsPicked) try { localStorage.setItem('graphicsPick', g); } catch { /* (no storage) */ }
};
let graphicsPicked = false;
{
  let g: string | null = null;
  // (Medium was never set by itself, so one kept from before graphicsPick was somebody's choice)
  try { g = localStorage.getItem('graphicsPick') ?? (localStorage.getItem('graphics') === 'medium' ? 'medium' : null); } catch { /* (no storage) */ }
  view.setGraphics(g === 'high' || g === 'medium' || g === 'low' ? g : 'low');
  graphicsPicked = true;
}
const minimap = new Minimap(document.getElementById('minimap') as HTMLCanvasElement, world, view, () => tools.refresh());
// The map of the region: any size, by its window's grip, or flipped between small and big by M (ui/mapWindow.ts).
mapWindow(document.getElementById('corner')!, minimap);
/** The city in figures, for a scenario to judge (world/scenarios.ts). */
function cityFacts(): CityFacts {
  const c = world.census(), s = hud.stats;
  return {
    households: c.houses, jobs: c.jobs, approval: world.economy.approval, tripMin: (s?.avgTrip ?? 0) / 60, speedKmh: world.economy.speedEma * 3.6,
    cash: world.economy.cash, desire: world.plots ? world.goals.town(world.plots.me).desire : world.living.desirability,
    tier: world.plots ? world.goals.tierOf(world.plots.me) : 0, highwayKm: world.career?.highwayKm ?? 0, displaced: world.career?.displaced ?? 0,
  };
}
/** Where the scenario stands (for its card), and, once its deadline has passed, its verdict. */
function scenarioTick(hourly: boolean): void {
  const st = world.scenario;
  if (!st || online) { hud.scenario = null; return; }
  const f = cityFacts(), clock = clockNow();
  const stars = hourly ? judge(st, f, clock) : null;
  hud.scenario = scenarioView(st, f, clock);
  if (stars === null) return;
  try { if (stars > Number(localStorage.getItem(`oml-stars:${st.id}`) ?? -1)) localStorage.setItem(`oml-stars:${st.id}`, String(stars)); } catch { /* (no storage) */ }
  if (st.id !== 'moses') hud.showScenarioEnd(st.id); // (the career has its own verdict, which shows the stars)
}

/** The Region alone: the same tiers and requests as online, paid into the city's own treasury. */
function soloGoals(hourly: boolean): void {
  const plots = world.plots;
  if (!plots || online) return;
  if (hourly) for (const n of world.goals.hour([plots.me], (_p, cash, influence) => { world.economy.earn(cash, 'deals'); plots.grant(plots.me, influence); }, undefined, () => world.economy.cash)) hud.news(n.text, 'progress');
  hud.goals = world.goals.view(plots.me);
}

worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const m = e.data;
  if (m.type === 'cars') {
    const all = new Float32Array(m.buf, 0, m.n * 4);
    if (m.follow !== undefined) citizenNews(m.follow, all);
    // One fleet after another: residents' cars first, trams last.
    fleets.forEach((f, k) => { const from = k ? m.ends[k - 1] : 0; f.update(all.subarray(from * 4, m.ends[k] * 4), m.ends[k] - from); });
    simMs = simMs * 0.9 + m.simMs * 0.1;
    if (signals.setLights(m.lights)) view.invalidate();
    send({ type: 'return', buf: m.buf }, [m.buf]);
  } else if (m.type === 'stats') {
    hud.stats = m.stats;
    scenarioTick(false);
    hud.supply = m.supply;
    lastTrips = { ids: m.buildingIds, trips: m.homeTrips };
    hud.parked = parkedById(m.buildingIds, m.occupancy);
    hud.edgeRatio = m.edgeRatio;
    hud.edgeVol = m.edgeVol;
    lineDays = m.lineDays;
    hud.lineRides = new Map(Array.from(m.lineIds, (id, k) => [id, { day: m.lineRidesDay[k], today: m.lineRidesToday[k], prev: m.lineRidesPrev[k], onBoard: m.lineOnBoard[k], waiting: m.lineWaiting[k], busy: m.lineBusy[k] }]));
    hud.jDelay = m.jDelay;
    hud.jQueue = m.jQueue;
    if (world.career) world.economy.earn(world.career.collectTolls(m.stats.hwMetres), 'tolls');
    world.economy.update(m.stats, m.visits, m.buildingIds, m.occupancy, world.net, world.buildings, world.version);
    parkMiss = new Map(Array.from(m.buildingIds, (id, k) => [id, m.parkMiss[k]]));
    if (mapView === 'parking') drawParking();
    paintTraffic();
  } else if (m.type === 'junctions') {
    hud.setJunctions(m.info);
    signals.setHeads(m.info.heads);
    view.invalidate();
  }
};

// ---- economy & growth: the city builds itself between your projects
world.growth.onBonus = (amount) => world.economy.earn(amount, 'deals');
/** Cars on each road segment right now (both directions). */
/** Each home's residents' last trips, by building (from the sim's latest stats): in the region, a town's commute is its own. */
let lastTrips: { ids: Int32Array; trips: Float32Array } | null = null;
function homeTrips(): Map<number, number> {
  const out = new Map<number, number>();
  lastTrips?.ids.forEach((id, k) => { if (lastTrips!.trips[k] > 0) out.set(id, lastTrips!.trips[k]); });
  return out;
}
function segVolumes(): Map<number, number> {
  const segVolume = new Map<number, number>();
  if (hud.edgeVol) hud.edgeOrder().forEach((e, i) => segVolume.set(e.seg, (segVolume.get(e.seg) ?? 0) + (hud.edgeVol![i] ?? 0)));
  return segVolume;
}
world.economy.onHour = (h) => {
  const s = hud.stats;
  if (!s) return;
  const segVolume = segVolumes();
  world.living.hour({ segVolume, avgTrip: s.avgTrip, homeTrips: homeTrips() });
  if (hud.edgeRatio && hud.edgeVol) { const r = hud.edgeRatio, v = hud.edgeVol; world.stats.measureFlow(hud.edgeOrder().map((e, i) => ({ seg: e.seg, ratio: r[i] ?? 1, cars: v[i] ?? 0 }))); }
  drawSmog();
  const before = world.buildingsKey(), nv = world.net.version;
  const news = world.growth.hour(h, { drivers: s.drivers, employed: s.employed, approval: world.economy.approval, segVolume });
  if (world.buildingsKey() !== before || world.net.version !== nv) { background = true; world.commit(); background = false; }
  for (const n of news) hud.news(n);
  world.plots?.hour();
  soloGoals(true);
  if (world.career) {
    const ended = world.career.ended;
    for (const n of world.career.hour(h * 3600, world.economy.parts.commuters)) hud.news(n);
    scenarioTick(false);
    if (!ended && world.career.ended) hud.showVerdict();
  }
  scenarioTick(true);
};
world.economy.onDay = (l) => {
  if (!online) putSave('autosave', toSave(world, mode, clockNow(), lineDays)).catch(() => {}); // (online the world is the server's, and is not saved here)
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
/** Online: buildings that only came into view or left it with this change (see Game.streamed): not built, not knocked down. */
let streamedIn = new Set<number>(), streamedOut = new Set<number>();
/**
 * The next change only brings buildings into view or takes them out of it (online, as the view moves: Game.streamed). Then only
 * the chunks of buildings keep up at once; the ground, the trees, the people and the rest follow a step a frame once the camera
 * has stopped (afterStream), not the whole city again with every message (zoomed out, most of a second each on a phone).
 */
let streamOnly = false, afterStream: (() => void)[] = [];
const streamSteps = (): (() => void)[] => [
  // (the paving a few milliseconds a frame, then drawn once)
  function paveSome() { urbanCells = urbanGround.update(world.buildings.values(), 6); if (!urbanGround.done) afterStream.unshift(paveSome); },
  () => { if (urbanAt !== urbanGround.version) { urbanAt = urbanGround.version; urban.geometry.dispose(); urban.geometry = buildUrbanGround(urbanGround); } },
  () => { trees.update(world.net, world.buildings, `${buildingsKey()}:${urbanGround.version}`, urbanCells, bareGround()); },
  () => { murk.update(world.buildings.values()); },
  () => { freight.update(world.buildings.values(), world.routes); },
  dressScenery,
  // (from here on an ordinary change need do nothing about these buildings)
  () => { drawnLots = buildingsKey(); overlayStale = true; drawTraffic(); minimap.invalidate(); },
];
function demolish(snap: NetSnapshot): void {
  const left = [...prevBuildings.values()].filter((b) => !world.buildings.has(b.id)), gone = left.filter((b) => !streamedOut.has(b.id));
  constructions.cancel(left.map((b) => b.id));
  if (booted) constructions.add([...world.buildings.values()].filter((b) => !prevBuildings.has(b.id) && !streamedIn.has(b.id)), buildingChunk);
  streamedIn = new Set(); streamedOut = new Set();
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

/** Changes when a building comes, goes, or takes in more households or jobs (whatever order the map holds them in). */
function buildingsKey(): string {
  let sum = 0, xor = 0;
  for (const b of world.buildings.values()) {
    const h = Math.imul(b.id ^ Math.imul(b.households + 1, 0x9e3779b1) ^ Math.imul(b.jobs + 7, 0x85ebca6b), 0xc2b2ae35);
    sum = (sum + h) | 0;
    xor ^= h ^ (h >>> 15);
  }
  return `${world.buildings.size}:${sum}:${xor}`;
}
/** Rooftop signs, and people on the sidewalks, for the city as it stands (see world.onChange). */
let sceneryTimer = 0;
function dressScenery(): void {
  clearTimeout(sceneryTimer);
  sceneryTimer = 0;
  drawSigns();
  life.update(world.net.snapshot(), world.buildings.values(), world.net);
}
/**
 * The rooftop signs, over the buildings drawn just now and no others. The signs were drawn for every building held, but not every
 * building held is drawn: a phone draws only those within 1.5 km of the view (zoomed out over New York, 406 of 468 signs stood
 * over bare land), and one going up is drawn by construction.ts, from the ground (its sign hung over the site until then).
 */
/** How often the signs may be made again as the chunks drawn change (a phone builds and lets go of chunks as the view moves). */
const SIGNS_EVERY_MS = 250;
const signDrawn = (b: Building) => lots.isLive(lotChunk(b)) && !constructions.building.has(b.id);
function drawSigns(): void {
  view.scene.remove(signs);
  disposeTree(signs, false);
  signs = buildSigns(world.buildings.values(), signDrawn);
  signs.visible = !low;
  view.scene.add(signs);
  signsAt = lots.liveVersion;
  signsDrawnAt = performance.now();
}
/** A frame's look at the signs: made again if the chunks drawn have changed since (not while hidden, on Low). */
function keepSigns(now: number): void {
  if (low || signsAt === lots.liveVersion || now - signsDrawnAt < SIGNS_EVERY_MS) return;
  drawSigns();
  view.invalidate();
}
function drawTransit(): void {
  view.scene.remove(transit);
  disposeTree(transit);
  transit = buildTransit(world.routes, world.net);
  view.scene.add(transit);
  // (the trams are drawn on the rails just laid)
  trams.setTracks(world.routes.filter((r) => r.tram && !r.metro).flatMap((r) => tramLines(world.net, r)));
  drawnRoutes = `${world.net.version}:${terrainVersion}:${hillVersion}:${JSON.stringify(world.routes)}`;
}
/**
 * After the server's change to the roads: what walks along every road (or looks at every road), a step a frame, so a street
 * somebody else built costs no one frame much. A later change starts them again, and they look at the roads as they are by then.
 */
let afterRoads: (() => void)[] = [];
const roadSteps = (): (() => void)[] => [
  () => { streetlights.update(world.net.snapshot(), world.net); },
  () => { life.update(world.net.snapshot(), world.buildings.values(), world.net); forgetUnusedSamples(); },
  () => { trees.update(world.net, world.buildings, `${buildingsKey()}:${urbanGround.version}`, urbanGround.cells, bareGround()); },
  drawTransit,
];
function followRoads(): void {
  if (sceneryDue) afterRoads = afterStream = []; // (the scenery is being made again anyway, once the camera stops)
  // (what buildings coming into view left to do: once the camera has stopped, so as not to hold up a pan)
  const step = afterRoads.shift() ?? (panning(1000) ? undefined : afterStream.shift());
  if (!step) return;
  step();
  view.invalidate();
}
/** Free the GPU memory of a group of meshes no longer drawn (their materials too, unless they are shared). */
function disposeTree(o: THREE.Object3D, materials = true): void {
  o.traverse((m) => {
    const mesh = m as THREE.Mesh;
    if (!mesh.geometry) return;
    mesh.geometry.dispose();
    if (materials) for (const mat of [mesh.material].flat()) mat.dispose();
  });
}

world.onChange = () => {
  // (buildings only coming into view or leaving it: see streamOnly)
  if (streamOnly && !shiftOnly) {
    streamOnly = false;
    for (const id of streamedOut) prevBuildings.delete(id);
    for (const id of streamedIn) { const b = world.buildings.get(id); if (b) prevBuildings.set(id, b); }
    streamedIn = new Set(); streamedOut = new Set();
    const t0 = performance.now();
    rebuilt.lots = lots.update(buildingParts(world.buildings.values(), constructions.building));
    rebuildZones();
    if (drawnRoutes.slice(drawnRoutes.indexOf('[')) !== JSON.stringify(world.routes)) drawTransit();
    if (!sceneryDue) afterStream = streamSteps();
    rebuilt.ms = performance.now() - t0;
    view.invalidate();
    return;
  }
  streamOnly = false;
  afterStream = [];
  // Rebuild static meshes right away; send the world to the worker (debounced while drawing).
  const snap = world.net.snapshot();
  // (the window has only moved on, or has lately and the camera is still going: only what is built round the view keeps up)
  if (shiftOnly || sceneryDue || panning()) {
    prevBuildings = new Map(world.buildings); prevNet = snap; streamedIn = new Set(); streamedOut = new Set();
    const t0 = performance.now(), key = `${world.net.version}:${terrainVersion}:${hillVersion}`;
    if (shiftOnly || world.net !== drawnNet || key !== drawnRoads) rebuilt.roads = roads.update(roadParts(snap, world.net));
    drawnNet = world.net; drawnNetAt = world.net.version; drawnRoads = key;
    rebuilt.lots = lots.update(buildingParts(world.buildings.values(), constructions.building));
    rebuildZones();
    overlayStale = true;
    shiftOnly = false;
    sceneryDue = true;
    settling = [];
    rebuilt.ms = performance.now() - t0;
    view.invalidate();
    return;
  }
  if (restoring) { prevBuildings = new Map(world.buildings); prevNet = snap; streamedIn = new Set(); streamedOut = new Set(); } // undo: no demolition dust
  else demolish(snap);
  if (!restoring && !online) history.record(snapshot(world, snap), booted && !background);
  const t0 = performance.now();
  // Most changes are a building or two going up: what depends only on the roads (or only on the buildings) is
  // rebuilt when those have changed (on Manhattan, rebuilding everything took most of a second every time).
  const roadKey = `${world.net.version}:${terrainVersion}:${hillVersion}`, roadsMoved = world.net !== drawnNet || roadKey !== drawnRoads;
  const lotKey = buildingsKey(), lotsMoved = lotKey !== drawnLots;
  // (the server's change to the roads on the map, and no more than that: see applyEdits)
  const edited = roadsMoved && world.net === drawnNet && drawnRoads === `${drawnNetAt}:${terrainVersion}:${hillVersion}` && !!world.net.changedSince(drawnNetAt);
  // (only zoning: nothing drawn but the zones looks at it, so the lights, the people and the trees along the road stay)
  const zonedOnly = edited && world.net.zonesOnlySince(drawnNetAt);
  drawnNet = world.net; drawnNetAt = world.net.version; drawnRoads = roadKey; drawnLots = lotKey;
  if (roadsMoved) rebuilt.roads = roads.update(roadParts(snap, world.net));
  rebuilt.lots = lots.update(buildingParts(world.buildings.values(), constructions.building));
  rebuildZones();
  const cells = urbanGround.update(world.buildings.values());
  if (urbanAt !== urbanGround.version) {
    urbanAt = urbanGround.version;
    urban.geometry.dispose();
    urban.geometry = buildUrbanGround(urbanGround);
  }
  seenTerrain = terrainVersion;
  seenHills = hillVersion;
  seenFoliage = foliageVersion;
  waterMesh.update();
  hillMesh.update();
  murk.update(world.buildings.values());
  if (!edited) trees.update(world.net, world.buildings, `${lotKey}:${urbanGround.version}`, cells, bareGround());
  if (zonedOnly) uturnsAt = world.net.version;
  if (uturnsAt !== world.net.version) {
    if (uturns) { view.scene.remove(uturns); uturns.geometry.dispose(); }
    uturns = buildUturns(snap, uturnMat);
    if (uturns) view.scene.add(uturns);
    uturnsAt = world.net.version;
  }
  // (drawnRoutes ends with the routes: see drawTransit)
  if ((roadsMoved && !edited) || drawnRoutes.slice(drawnRoutes.indexOf('[')) !== JSON.stringify(world.routes)) drawTransit();
  if (edited && !zonedOnly) afterRoads = roadSteps();
  if (roadsMoved && !edited) {
    streetlights.update(snap, world.net);
    dressScenery();
    forgetUnusedSamples(); // (after a pass over every road: the samples of roads that are gone)
  } else if (lotsMoved && !sceneryTimer) {
    // Only buildings changed (online, as the view moves, they come in every few hundred milliseconds): the signs and
    // the people on the sidewalks follow at most twice a second, not with every batch.
    sceneryTimer = window.setTimeout(() => { sceneryTimer = 0; dressScenery(); view.invalidate(); }, 500);
  }
  freight.update(world.buildings.values(), world.routes);
  drawDistricts();
  overlayStale = true;
  drawTraffic();
  minimap.invalidate();
  if (booted) soloGoals(false);
  rebuilt.ms = performance.now() - t0;
  view.invalidate();
  clearTimeout(syncTimer);
  if (online) return; // the server runs the simulation
  syncTimer = window.setTimeout(() => send({ type: 'world', world: world.simData() }), 60);
};

/** The window has moved on, by a whole number of chunks: what is drawn stays drawn, and only moves. */
function sceneryShift(s: { x: number; y: number }): void {
  roads.shift(s.x, s.y);
  zoneLayer.shift(s.x, s.y);
  lots.shift(s.x, s.y);
  waterMesh.shift(s.x, s.y);
  for (const g of [demolitions.group, constructions.group]) for (const c of g.children) { c.position.x -= s.x; c.position.z += s.y; }
  // The rest stays as it is, only further along, until the camera has stopped (settleScenery).
  for (const o of carried()) { o.position.x -= s.x; o.position.z += s.y; o.updateMatrixWorld(true); }
  shiftOnly = true;
  settling = [];
  sceneryDue = true;
}
/** What is simply carried along when the window moves on, and made again once the camera has stopped. */
const carried = (): THREE.Object3D[] => [signs, transit, ...(uturns ? [uturns] : []), urban, streetlights.group, life.group, freight.group, trees.group, trees.shadows, hillMesh.group, ...(smog ? [smog] : []), ...(field ? [field] : []), ...(parking ? [parking] : []), ...(builderGroup ? [builderGroup] : []), ...(transitLines ? [transitLines] : [])];
const home = (o: THREE.Object3D) => { o.position.x = 0; o.position.y = 0; o.position.z = 0; o.updateMatrixWorld(true); };
/** How far down what is left of another place is put, out of sight, until it is made again here (see sceneryGone; `home` brings it back). */
const SUNK = -1e7;
/**
 * The window has gone somewhere else altogether (down from the globe, a search): none of what was drawn of the old place
 * belongs here. The roads and the buildings are drawn again at once, but the rest waits for the camera to stop
 * (settleScenery), and until then it stood round the camera wherever it landed: a city's rooftop signs and streetlights over
 * open country and water, again at every place visited before the camera had rested. The signs go now, and the rest is put
 * out of sight until it is made again. (The trees and the hills start again with the map: mapChanged.)
 */
function sceneryGone(): void {
  clearTimeout(sceneryTimer);
  sceneryTimer = 0;
  view.scene.remove(signs);
  disposeTree(signs, false);
  signs = new THREE.Group();
  signs.visible = !low;
  view.scene.add(signs);
  for (const o of carried()) if (o !== signs && o !== trees.group && o !== trees.shadows && o !== hillMesh.group) { o.position.y = SUNK; o.updateMatrixWorld(true); }
  afterRoads = afterStream = [];
  settling = [];
  sceneryDue = true;
  view.invalidate();
}
/** The next world change is only the window moving on; the scenery round the view has fallen behind; and what is left to do of catching it up. */
let shiftOnly = false, sceneryDue = false, settling: (() => void)[] = [];
/** When the camera last moved, and where it was. */
let panAt = 0, panWas = { x: 0, y: 0, zoom: 0 };
/** On the plane, while the camera is moving (and a moment after), only what is built round the view keeps up. */
const panning = (ms = 700) => !!plane && performance.now() - panAt < ms;
const treesCarried = () => trees.group.position.x !== 0 || trees.group.position.z !== 0;
/**
 * The camera has stopped: what fell behind is made again, at its right numbers, a step a frame so that no one frame pays for it all
 * (it is the same work as world.onChange's, cut up). Moving again leaves the rest for the next stop.
 */
function settleScenery(): void {
  // (not under a press on the map, so nothing is made again under a drag. It used to wait for as long as a road was begun, and a
  // road built leaves its end in hand to carry on from: buildings bulldozed just after a pan kept their rooftop signs, and the
  // streetlights, the trees and the people on the pavements stayed as they were, until the road tool was put down)
  if (!sceneryDue || panning(1000) || tools.pressed()) return;
  if (!settling.length) settling = settleSteps();
  const step = settling.shift()!;
  guarded(`settle ${step.name}`, `a scenery step (${step.name || 'unnamed'})`, step, undefined); // (one that throws is passed over, not tried again every frame)
  view.invalidate();
  if (!settling.length) sceneryDue = false;
}
/** The boats find their way when the coarse water is all there. */
function boats(): void {
  if (coarseBusy()) { settling.unshift(boats); return; }
  life.updateWater();
  home(life.group);
}
function settleSteps(): (() => void)[] {
  return [
    () => { pressAll(); home(hillMesh.group); hillMesh.reset(); },
    // (the paving afresh, a few milliseconds a frame: over the whole map it was most of a second on a phone; then drawn once)
    () => { urbanGround.reset(); settling.unshift(pave); },
    () => {
      if (uturns) { view.scene.remove(uturns); uturns.geometry.dispose(); }
      uturns = buildUturns(world.net.snapshot(), uturnMat);
      if (uturns) view.scene.add(uturns);
      uturnsAt = world.net.version;
    },
    drawTransit,
    () => { streetlights.update(world.net.snapshot(), world.net); home(streetlights.group); },
    () => { dressScenery(); home(life.group); forgetUnusedSamples(); },
    boats,
    () => { freight.update(world.buildings.values(), world.routes); home(freight.group); },
    () => { trees.reset(); home(trees.group); home(trees.shadows); },
    () => { trees.update(world.net, world.buildings, `${buildingsKey()}:${urbanGround.version}`, urbanCells, bareGround()); },
    () => { murk.update(world.buildings.values()); },
    () => {
      for (const o of [smog, field, parking, builderGroup, transitLines]) if (o) home(o);
      fieldKey = ''; transitKey = '';
      overlayStale = true;
      drawSmog(); drawField(true); drawParking(true); drawBuilders(true); drawTraffic();
      minimap.invalidate();
      // (from here on an ordinary change need do nothing about what has just been made)
      drawnNet = world.net; drawnNetAt = world.net.version; drawnRoads = `${world.net.version}:${terrainVersion}:${hillVersion}`; drawnLots = buildingsKey();
      seenTerrain = terrainVersion; seenHills = hillVersion; seenFoliage = foliageVersion;
    },
  ];
}
/** The paved cells as last worked out. */
let urbanCells = new Set<number>();
/** A step of settleScenery's: some of the paving, and the next step the same until it is all done, then it is drawn. */
function pave(): void {
  urbanCells = urbanGround.update(world.buildings.values(), 6);
  if (!urbanGround.done) { settling.unshift(pave); return; }
  urbanAt = urbanGround.version;
  urban.geometry.dispose();
  urban.geometry = buildUrbanGround(urbanGround);
  home(urban);
}

/** The traffic view's ribbons are only built while that view is on. */
function drawTraffic(): void {
  if (!overlayOn || !overlayStale) { if (overlay) overlay.mesh.visible = overlayOn; return; }
  if (overlay) { view.scene.remove(overlay.mesh); overlay.mesh.geometry.dispose(); }
  overlay = new TrafficOverlay(world.net.snapshot(), hud.edgeOrder());
  overlayStale = false;
  view.scene.add(overlay.mesh);
  paintTraffic();
}

function undoEdit(redo = false): void {
  if (online) {
    if (redo) hud.onMessage('There is no redo online.', true); else tools.remoteUndo?.();
    return;
  }
  const s = redo ? history.redo() : history.undo();
  if (!s) { hud.onMessage(redo ? 'Nothing to redo.' : 'Nothing to undo.', true); return; }
  const before = world.economy.cash;
  restoring = true;
  restore(world, s.to, s.from);
  tools.selected = null;
  hud.onInfo(null);
  world.commit();
  restoring = false;
  hud.onToolChange(); // (trays list routes and districts, which an undo may bring back or take away)
  // (only say money moved when it did: zoning, policies and most bulldozing cost nothing)
  const moved = world.economy.cash - before;
  hud.onMessage(`${redo ? 'Redone' : 'Undone'}.${moved >= 1 ? ` $${fmt(moved)} back in the treasury.` : moved <= -1 ? ` $${fmt(-moved)} spent again.` : ''}`);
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
/**
 * Two front doors. The page itself (/, or a shared spot like /@1200,-340,16z) is the shared world: online,
 * one map for everyone (online/shared.ts). /advanced is everything else, played alone with every tool on your
 * own map, saved in the browser and to files. A single-player address on the front door (?mode=..., ?load=...)
 * is moved to /advanced, so leaving it goes back to the advanced menu.
 */
let ADVANCED = location.pathname.replace(/\/+$/, '') === '/advanced';
if (!ADVANCED && params.get('mode') !== 'online' && (params.has('mode') || params.has('blank') || params.has('load'))) {
  ADVANCED = true;
  try { window.history.replaceState(null, '', `/advanced${location.search}${location.hash}`); } catch { /* (a sandboxed page) */ }
}
let mode = params.get('mode') ?? (params.has('blank') ? 'blank' : ADVANCED ? 'sandbox' : 'online');
const clockNow = () => hud.stats?.clock ?? DAY_START;
/** Each line's rides a day as the simulation last told them (TrafficSim.lineDays), saved with the game. */
let lineDays: number[] = [];

// ---- online play: the world lives on a server; this browser draws it and sends commands (see online/session.ts)
let online = false;

/** Where Model City is (when one has just been built; a saved one is found the same way). */
let modelAt: { x: number; y: number } | null = null;

/** Where a tutorial town loaded from a save is (the tutorial is gone, but a town saved from it is a city like any other). */
let tutorialTown: { x: number; y: number } | null = null;

// ?region=nordic: new buildings in another architecture region's styles, for a look (world/regions.ts; the server's own online).
/**
 * Build in another region for a look (?region=nordic, or game.setRegion('nordic') in the console): new buildings in its styles, and on a
 * map with no place on Earth, its typical climate for the grass, the yards and the trees.
 */
function setRegion(key: string | null): boolean {
  const r = forceRegion(key);
  if (key && !r) { console.warn(`No region called ${key}: ${REGIONS.map((x) => x.key).join(', ')}.`); return false; }
  const typical = key ? TYPICAL_CLIMATE[key as RegionKey] : undefined;
  if (!currentMap().onGlobe) {
    forceGroundTint(typical ? grassColour(typical) : null);
    setDryness(typical?.dryness ?? 0, typical?.warmth);
    trees.reset();
    trees.update(world.net, world.buildings, `${buildingsKey()}:${urbanGround.version}:${key}`, urbanCells, bareGround());
    view.invalidate();
  }
  return true;
}
if (params.get('region')) setRegion(params.get('region'));

/** Play on New York with all of Manhattan built street by street (?map=nyc) instead of The Region, where the mode allows (scenarios.ts, playsOnNewYork). */
let onNewYork = params.get('map') === 'nyc';

function newGame(): void {
  if (onNewYork && playsOnNewYork(mode, scenario)) {
    // New York with Manhattan street by street (region.ts, buildNYC): a blank map's freedom to build anywhere, or the region's plots and tiers.
    setMap(trueRecord());
    mapChanged();
    buildTrueNYC(world, { fullManhattan: true });
    if (mode === 'blank') { world.plots = null; world.commit(); }
    return;
  }
  if (mode === 'blank') world.commit();
  else if (mode === 'model') modelAt = buildModelCity(world);
  else if (mode === 'region') buildRegion(world);
  else if (mode === 'nyc') { setMap(trueRecord()); mapChanged(); buildTrueNYC(world); }
  else if (mode === 'moses') {
    buildOldCity(world);
    world.career = new Career(DAY_START);
    world.economy.cash = 2_500_000;
    setTimeout(() => hud.news('Welcome to Old Harbor. The mayor wants expressways, the suburbs want expressways, and the neighbourhoods are in the way.'), 500);
  } else buildDemoTown(world);
}

function loadGame(d: SaveData): void {
  const was = currentMap();
  fromSave(d, world); // (puts the world on its map: world/maps.ts)
  if (currentMap() !== was) mapChanged();
  // A region saved with an older downtown gets the current one, once, as the server does (unless a player holds land in it).
  if (d.mode === 'region' && mapId() === 'region' && world.downtownDesign < DOWNTOWN_DESIGN && rebuildDowntown(world)) setTimeout(() => hud.news('Downtown has been rebuilt since you were last here: denser blocks, built out to the lot lines.'), 800);
  addMissingServices(world); // (a region saved before sewage works and elementary schools existed)
  mode = d.mode;
  if (mode === 'tutorial' && world.net.nodes.size) {
    const ns = [...world.net.nodes.values()];
    tutorialTown = { x: ns.reduce((a, n) => a + n.x, 0) / ns.length, y: ns.reduce((a, n) => a + n.y, 0) / ns.length };
  }
  send({ type: 'clock', t: d.clock, lineDays: d.lineDays ?? [] });
  world.commit();
  hud.news(`Welcome back. It's ${new Date(d.savedAt).toLocaleDateString()} in the real world, and the traffic hasn't improved.`);
}

/** The save slot a refresh brings a single-player city back from, and where this tab notes what it was playing. */
const RESUME = 'resume', RESUME_KEY = 'oml-resume';
/** If this page load is a refresh, what the tab was playing before it (else null: a new visit shows the menu). */
function refreshedInto(): { mode: string } | null {
  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (nav?.type !== 'reload') return null;
    const r = JSON.parse(sessionStorage.getItem(RESUME_KEY) ?? 'null') as { mode?: unknown } | null;
    return r && typeof r.mode === 'string' ? { mode: r.mode } : null;
  } catch { return null; }
}

// Boot: a main menu (unless the URL already says what to play), then a loading screen while the city is built.
const boot = document.getElementById('boot')!, bootBody = document.getElementById('bootBody')!;
const showLoading = (text: string) => {
  bootBody.innerHTML = `<div class="loading">${text}</div><div class="bar"><i></i></div>`;
  return new Promise((r) => setTimeout(r, 50)); // let the browser paint it before the heavy lifting
};
async function mainMenu(): Promise<{ slot?: string; mode?: string; scenario?: string; map?: string }> {
  try { sessionStorage.removeItem(RESUME_KEY); } catch { /* (no storage) */ } // (at the menu: a refresh shows the menu again)
  let saves: SaveInfo[] = await listSaves().catch(() => []);
  const esc = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const when = (t: number) => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const btn = (attr: string, title: string, sub: string) => `<button ${attr}><b>${title}</b><span>${sub}</span></button>`;
  const best = (id: string) => { let n = -1; try { n = Number(localStorage.getItem(`oml-stars:${id}`) ?? -1); } catch { /* (no storage) */ } return n < 0 ? '' : `Best: ${'★'.repeat(n)}${'☆'.repeat(3 - n)}`; };
  // Advanced mode: playing alone with every tool (the shared world is the front page, /).
  const front = `<div class="menu">
    <p class="tag" style="margin:0 0 2px;font-size:13px"><b>Advanced mode</b>: single player, every tool, your own map. Save in this browser, or to a file you can load anywhere.</p>
    ${saves.length ? btn(`data-slot="${saves[0].slot.replace(/"/g, '&quot;')}" class="go"`, 'Continue', `${esc(saves[0].name)}: ${worldName(saves[0].mode, saves[0].map)} · saved ${when(saves[0].savedAt)}`) : ''}
    ${btn(`data-mode="sandbox"${saves.length ? '' : ' class="go"'}`, 'Sandbox: Sprawlville', 'A growing suburb with a highway, a downtown and a river. Keep traffic moving.')}
    ${btn('data-more', 'Other game modes', 'Career, New York, blank map, scenarios.')}
    ${btn('data-saves', 'Load a saved city', saves.length ? `${saves.length} saved in this browser, or from a file.` : 'From a file exported earlier.')}
    ${btn('data-shared class="back"', 'The shared world', 'Back to the one city everyone builds together.')}
  </div>
  <a class="ver" href="${location.port === '5181' ? `http://${location.hostname}:8787` : ''}/cityhall" title="Version">v0.20</a>`; // (the version number is also the way in to the server's back office: server/admin.ts)
  // Which map Blank map, The Region and their scenarios are played on (the other modes are the region's own towns).
  let pick = 'region';
  const onMap = (m: string, sc?: string) => (playsOnNewYork(m, sc) && pick === 'nyc' ? ' · New York' : '');
  const more = () => `<div class="menu">
    <p class="tag" style="margin:0 0 4px;font-size:12px">Blank map, The Region and the race to Town can be played on (the other modes are made for The Region):</p>
    <div class="mapPick" style="display:flex;gap:8px">
      ${btn(`data-map="region" style="flex:1 1 0;min-width:0"${pick === 'region' ? ' class="go"' : ''}`, 'The Region', 'The 10 km map.')}
      ${btn(`data-map="nyc" style="flex:1 1 0;min-width:0"${pick === 'nyc' ? ' class="go"' : ''}`, 'New York', 'All of Manhattan. Slow to build.')}
    </div>
    ${saves.length ? btn(`data-slot="${saves[0].slot.replace(/"/g, '&quot;')}"`, 'Continue', `${esc(saves[0].name)}: ${worldName(saves[0].mode, saves[0].map)} · saved ${when(saves[0].savedAt)}`) : ''}
    ${btn('data-mode="sandbox"', 'Sandbox: Sprawlville', 'A growing suburb with a highway, a downtown and a river. Keep traffic moving.')}
    ${btn('data-mode="model"', 'Model City', 'A town laid out to do well: a road hierarchy, shops and services within reach of every home, industry downwind, trams. Compare it with Sprawlville.')}
    ${btn('data-mode="moses"', 'Master Builder career', 'Push expressways through Old Harbor before your political capital runs out.')}
    ${btn('data-mode="region"', pick === 'nyc' ? 'Full Manhattan, alone' : 'The Region, alone', pick === 'nyc' ? 'New York with Manhattan built, and nobody else on it: claim plots beside it and grow a town up the tiers.' : 'The online map with nobody else on it: a quiet place to try plots, zoning and utilities.')}
    ${btn('data-mode="nyc"', 'New York, alone', 'The harbour, the five boroughs, the Jersey side and the Sound, on a map sixteen times the size of the region. Midtown is built; the rest is yours.')}
    ${btn('data-mode="blank"', `Blank map${onMap('blank')}`, pick === 'nyc' ? 'Manhattan built, the rest of New York empty: build anywhere, no plots.' : 'Empty land, a river and the sea. Build from scratch.')}
    ${SCENARIOS.filter((sc) => sc.id !== 'moses').map((sc) => btn(`data-mode="${sc.mode}" data-scenario="${sc.id}"`, `Scenario: ${sc.name}${onMap(sc.mode, sc.id)}`, `${sc.blurb} ${best(sc.id)}`)).join('')}
    ${btn('data-back class="back"', 'Back', 'To the main menu.')}
  </div>`;
  // Every save in this browser, and a file from elsewhere.
  const savesPage = (err = '') => `<div class="menu">
    <div style="display:grid;gap:8px;max-height:min(52vh,420px);overflow:auto">${saves.map((sv) => saveRow(sv, `data-slot="${sv.slot.replace(/"/g, '&quot;')}"`, true)).join('') || '<span>Nothing saved in this browser yet.</span>'}</div>
    <label class="file" style="display:block;background:#f2ecdf;border-radius:12px;padding:10px 14px;cursor:pointer;text-align:left"><b style="display:block">From a file</b><span style="color:#7d8696;font-size:12px">A city exported earlier as a .json file.</span><input type="file" id="bootImport" accept=".json,application/json" style="display:block;margin-top:6px;font:inherit;font-size:12px"></label>
    ${err ? `<p class="err" style="margin:0;color:#b9483a;font-size:13px;font-weight:700">${err.replace(/</g, '&lt;')}</p>` : ''}
    ${btn('data-back class="back"', 'Back', 'To the main menu.')}
  </div>`;
  bootBody.innerHTML = front;
  return new Promise((resolve) => {
    bootBody.addEventListener('change', (e) => {
      const input = e.target as HTMLInputElement;
      if (input.id !== 'bootImport' || !input.files?.[0]) return;
      importSave(input.files[0]).then((slot) => resolve({ slot }), (err: Error) => { bootBody.innerHTML = savesPage(err.message); });
    });
    bootBody.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.delete) {
      if (!confirm(`Delete "${b.dataset.name ?? b.dataset.delete}" from this browser? This cannot be undone.`)) return;
      void deleteSave(b.dataset.delete).then(() => listSaves()).then((l) => { saves = l; bootBody.innerHTML = savesPage(); }, (err: Error) => { bootBody.innerHTML = savesPage(`Couldn't delete it: ${err.message}`); });
    } else if ('shared' in b.dataset) location.href = '/';
    else if ('saves' in b.dataset) bootBody.innerHTML = savesPage();
    else if ('more' in b.dataset) bootBody.innerHTML = more();
    else if (b.dataset.map) { pick = b.dataset.map; bootBody.innerHTML = more(); }
    else if ('back' in b.dataset) bootBody.innerHTML = front;
    else resolve(b.dataset.slot ? { slot: b.dataset.slot } : { mode: b.dataset.mode, scenario: b.dataset.scenario, map: playsOnNewYork(b.dataset.mode ?? '', b.dataset.scenario) ? pick : 'region' });
    });
  });
}

/** A save file picked by the player, checked (save.ts, parseSave) and kept in a slot of its own under its name. */
async function importSave(f: File): Promise<string> {
  const d = parseSave(await f.text());
  d.name ||= f.name.replace(/\.json$/i, '');
  const slot = newSlot();
  await putSave(slot, d);
  return slot;
}
let slot = params.get('load');
/** A scenario to play on this map (the career always is one). */
let scenario: string | null = params.get('scenario');
// A refresh (the page reloaded, not a new visit or a way back to the menu) goes straight back into the world this
// tab was in: online, or the city saved for it as you played (the 'resume' slot), where the camera was.
const resume = refreshedInto();
if (resume?.mode === 'online') { if (!ADVANCED) { mode = 'online'; slot = null; } }
else if (resume && ADVANCED && await getSave(RESUME).catch(() => null)) slot = RESUME;
if (ADVANCED && !slot && !params.has('mode') && !params.has('blank')) {
  const choice = await mainMenu();
  if (choice.slot) slot = choice.slot; else { mode = choice.mode ?? 'sandbox'; scenario = choice.scenario ?? null; onNewYork = choice.map === 'nyc'; }
}
// ---- the globe (src/globe): loaded only when it is asked for. ?globe opens the page on the Earth: pick a city, and the
// camera flies there, then the existing way in below connects to it. The map, the water and the world are this page's
// for good (a city per page), so from the street the way to another city is to reload: ?shard=<id>&globe=land goes on
// from the same flight. Once the page is in a city ?globe no longer opens the Earth, so a refresh stays where it is.
let globe: GlobeScreen | null = null;
/** The connection to the whole plane, on a server that has one (online/planeConnection.ts). */
let plane: PlaneConnection | null = null;
/** The latitude where the view is (null on a made-up map; ?lat= for a look), checked about once a second: the sun's height goes by it. */
const askedLat = params.get('lat') === null ? null : Number(params.get('lat'));
let viewLat: number | null = askedLat, viewLatAt = 0;
function latOfView(): number | null {
  if (askedLat !== null) return askedLat;
  const now = performance.now();
  if (now - viewLatAt < 1000) return viewLat;
  viewLatAt = now;
  const pl = plane as PlaneConnection | null, m = currentMap();
  viewLat = pl ? pl.latLon(view.target).lat : m.onGlobe ? fromLocal(m.origin, view.target, m.scale).lat : null;
  return viewLat;
}
/** The month the ground shows there (the server's SEASON: the real one, or midsummer or midwinter for its hemisphere). */
function monthOfView(): number {
  const s = ground?.season ?? { mode: 'auto', month: new Date().getUTCMonth() }, south = (viewLat ?? 1) < 0;
  return s.mode === 'summer' ? (south ? 0 : 6) : s.mode === 'winter' ? (south ? 6 : 0) : s.month;
}
/** Where this browser last was on the plane: a place on Earth, as what x and y mean moves with the window. */
const PLANE_CAMERA = 'oml-camera:plane';
/** The furthest the camera zooms on the plane: the window's edges stay off the screen, however far from its middle the camera is before it moves on. */
const PLANE_WIDEST = () => { const el = view.renderer.domElement, aspect = Math.max(1, (el.clientWidth || 1) / (el.clientHeight || 1)); return Math.round(((MAP_HALF - RECENTRE) * 0.9) / aspect); };
/** How far out the map itself goes (half height, metres): further, and the Earth takes over, at this same scale. */
const PLANE_FURTHEST = 75000;
let planeHome: LatLon | undefined, lowRes: LowRes | undefined, baseMap: BaseMap | undefined, overviews: Overviews | undefined, farRoads: FarRoads | undefined, realMap: RealMap | undefined, ground: Ground | undefined;
const globeHooks = (): GlobeHooks => ({
  street: { get zoom() { return view.zoom; }, set zoom(z) { view.zoom = z; }, updateCamera: () => view.updateCamera(), invalidate: () => view.invalidate() },
  whereAmI: () => { const pl = plane as PlaneConnection | null; if (pl) return { at: pl.latLon(view.target), id: '' }; const m = currentMap(); return m.onGlobe ? { at: fromLocal(m.origin, view.target, m.scale), id: params.get('shard') ?? m.id } : null; },
  goTo: (city) => {
    window.addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); }); // (the browser's Back, to a page left hovering over a city)
    location.assign(cityHref(location.href, city.id));
  },
  api: apiOf(serverUrl(params)),
  ...(plane ? {
    // (the window's scale may have been left behind, far out: this is the scale on the ground under the camera)
    facing: () => { const pl = plane!, lat = pl.latLon(view.target).lat; return { heading: -view.yaw, halfHeight: (view.zoom * Math.cos((lat * Math.PI) / 180)) / pl.window.k }; },
    handover: PLANE_FURTHEST,
    picked: (c: GlobeCity) => globeLink.openPlace?.(c.id),
    tiles: lowRes ? { low: lowRes, post: view.post.uniforms, overviews } : undefined,
    drawn: async () => { const t0 = performance.now(); while (performance.now() - t0 < 700 && baseMap?.missing) await new Promise((r) => requestAnimationFrame(r)); },
    aim: (at: LatLon, halfHeight: number, heading: number) => aimAt(at, halfHeight, heading),
    land: async (at: LatLon, halfHeight: number, heading: number) => {
      aimAt(at, halfHeight, heading);
      // (what is there comes as it comes: the low-resolution world is there already)
      await plane!.settled(150);
    },
  } : {}),
});
/** Put the street under a place on Earth, at this half height and heading, and tell the server it is looked at. */
function aimAt(at: LatLon, halfHeight: number, heading: number): void {
  const pl = plane!;
  const to = pl.goTo(at);
  view.target = to;
  view.yaw = -heading; // (the way the Earth was turned: a heading runs clockwise, the map's yaw the other way)
  // (a window's metres are its row's: a little off the true ones here, and the globe's scale was true)
  view.zoom = Math.max(25, Math.min(view.widest(), (halfHeight * pl.window.k) / Math.cos((at.lat * Math.PI) / 180)));
  view.updateCamera();
  pl.send({ type: 'view', ...view.groundBounds() });
}
/** `out`: all the way out to the Earth (the button). Otherwise from here, at this scale, and only zooming goes further. */
// (once: a pinch asks many times over while the code is on its way, and two globes would each take a turn at the fingers)
const globeOnce = once(async () => (globe ??= new (await import('./globe/globeScreen')).GlobeScreen(globeHooks())));
const openGlobe = async (out = false) => { tools.putDown(); hud.resetLayerView(true); await (await globeOnce()).open(out); }; // (out to the Earth: the plain map comes back with you)
let landing: GlobeCity | null = null;
const arriving = params.get('globe') === 'land' ? params.get('shard') : null;
if (mode === 'online' && params.has('globe') && (arriving || !params.has('shard'))) {
  // (with a world on a plane, the first thing asked of the globe after this is where to come down)
  globe = new (await import('./globe/globeScreen')).GlobeScreen(globeHooks());
  landing = arriving ? await globe.arriveAtBoot(arriving) : await globe.chooseAtBoot();
  if (landing) params.set('shard', landing.id);
}
if (params.has('globe') && (arriving || landing)) {
  // (what a refresh comes back to: this city, with no flight)
  const u = new URL(location.href);
  u.searchParams.set('shard', params.get('shard')!);
  u.searchParams.set('globe', '');
  try { window.history.replaceState(null, '', u); } catch { /* (a sandboxed page) */ }
}
await showLoading(mode === 'online' ? 'Joining the region…' : slot ? 'Loading your city…' : onNewYork && playsOnNewYork(mode, scenario) ? 'Building Manhattan street by street… (half a minute or more)' : mode === 'blank' ? 'Clearing the land…' : 'Building the city…');
if (mode === 'online') {
  online = true;
  // (an error in this browser goes to the server's log: the first few of each page load)
  startErrorBeacon(apiOf(serverUrl(params)), () => ({ city: params.get('shard') ?? mapId(), zoom: view.metresPerPixel }));
  // Someone new plays at once, as a guest, coming down on empty land of their own (server/spawn.ts).
  const guest = await autoGuest(params, apiOf(serverUrl(params)));
  // A server on the plane: one connection to the whole Earth, coming down where this browser last was.
  const about = await fetch(`${apiOf(serverUrl(params))}/api/world`).then((r) => r.json() as Promise<{ plane?: boolean; home?: LatLon }>).catch(() => ({ plane: false }) as { plane?: boolean; home?: LatLon });
  if (about.plane && about.home) {
    let home = about.home;
    try { const c = JSON.parse(localStorage.getItem(PLANE_CAMERA) ?? 'null') as { lat?: number; lon?: number } | null; if (c && Number.isFinite(c.lat) && Number.isFinite(c.lon)) home = { lat: c.lat!, lon: c.lon! }; } catch { /* nothing remembered */ }
    if (guest && 'spawn' in guest && guest.spawn) home = guest.spawn;
    const spot = planeSpotFromUrl();
    if (spot) home = spot;
    if (landing) home = landing.at;
    planeHome = home;
    lowRes = new LowRes(apiOf(serverUrl(params)));
  }
  await joinRegion({
    world, view, hud, tools, signals, fleets, params, bootBody, home: planeHome, lowRes, guest,
    plane: (c) => { plane = c; },
    shifted: (shift) => { if (shift) sceneryShift(shift); else sceneryGone(); },
    waterArrived: () => { waterMesh.reset(); sceneryDue = true; settling = []; view.invalidate(); },
    booted: () => booted,
    terrainChanged: terrainSoon,
    mapChanged,
    trafficChanged: () => {
      paintTraffic();
    },
    parkingChanged: (miss) => {
      parkMiss = miss;
      if (mapView === 'parking') drawParking();
    },
    quietly: (apply) => { restoring = true; apply(); restoring = false; }, // no demolition dust for the city appearing
    streamed: (arrived, left, only) => { streamedIn = arrived; streamedOut = left; streamOnly = !!only; },
    wantsLiving: () => isFieldView(mapView) || mapView === 'pollution' || mapView === 'pollutionBy' || mapView === 'ground' || mapView === 'noise',
    away: () => booted && !!globe?.covering && !globe.aiming, // (flying down to a place: its city is wanted on the way)
  });
}
else if (slot) {
  const d = await getSave(slot).catch(() => null);
  if (!d) { hud.onMessage('That save could not be found; starting a new game.', true); newGame(); }
  else {
    try { loadGame(d); } catch (err) {
      // (half loaded, the world is no use: say why, and go back to the menu from a fresh page)
      try { sessionStorage.removeItem(RESUME_KEY); } catch { /* (no storage) */ }
      console.error(err);
      bootBody.innerHTML = `<div class="loading">That city could not be loaded.</div><p class="tag" style="margin:6px 0 14px">${String((err as Error)?.message ?? err).replace(/</g, '&lt;')}</p><div class="menu"><button data-menu class="go"><b>Back to the menu</b></button></div>`;
      bootBody.querySelector('[data-menu]')!.addEventListener('click', () => { location.href = location.pathname; });
      await new Promise(() => {}); // (stay here)
    }
    if (!(slot in AUTO_SLOTS)) hud.current = { slot, name: d.name ?? slot };
  }
} else {
  newGame();
  const sc = scenarioById(scenario ?? (mode === 'moses' ? 'moses' : null));
  if (sc && sc.mode === mode) {
    world.scenario = { id: sc.id, start: clockNow(), base: cityFacts() };
    if (sc.id !== 'moses') setTimeout(() => hud.news(`${sc.name}: ${sc.blurb} You have ${sc.days} days.`), 600);
  }
}
scenarioTick(false);
const loadedTown = tutorialTown as { x: number; y: number } | null; // (set by loadGame)
view.target = loadedTown ? { ...loadedTown } : mode === 'region' || mode === 'online' || mapId() === 'nyc' ? { ...DOWNTOWN } : mode === 'model' ? { ...(modelAt ?? MODEL_CITY) } : { x: 40, y: 0 };
// (playing alone for the first time in this browser: the quick tour of roads, zones and buildings; How to play has it again)
if (mode !== 'online') FirstSteps.once('solo', 1500);
document.getElementById('tourBtn')?.addEventListener('click', () => { document.getElementById('help')?.classList.remove('open'); new FirstSteps('solo'); });
view.zoom = slot ? 600 : 330;
/** How close a first visit to the shared world comes down (half height, metres): a 300 m street fills a good part of the screen. */
const FIRST_VISIT_ZOOM = 190;
/** On the plane: where the camera comes down is a place on Earth, and the window is round it. */
const onPlane = plane as PlaneConnection | null;
if (onPlane && planeHome) view.target = onPlane.windowPoint(planeHome) ?? { x: 0, y: 0 };
if (onPlane) spotPlace.of = (p) => { const a = onPlane.latLon(p); return `${a.lat.toFixed(5)},${a.lon.toFixed(5)}`; };
// Back where you were looking: the camera is remembered in this browser for the online region and for each saved city
// (and, playing alone, for the city this tab goes back to on a refresh).
/** The shared world (the server said so on joining: online/session.ts made its screen). */
const sharedWorld = document.body.classList.contains('shared');
const camKey = mode === 'online' ? `oml-camera:${sharedWorld ? 'shared' : 'online'}${mapId() === 'region' ? '' : `:${mapId()}`}` : `oml-camera:${slot ?? RESUME}`;
if (camKey) {
  try {
    const c = JSON.parse(localStorage.getItem(camKey) ?? 'null') as { x: number; y: number; zoom: number; yaw: number; pitch?: number } | null;
    if (c && [c.x, c.y, c.zoom, c.yaw].every(Number.isFinite)) { view.target = onPlane ? { ...view.target } : { x: c.x, y: c.y }; view.zoom = Math.max(25, Math.min(MAP_HALF * 1.05, c.zoom)); view.yaw = sharedWorld ? c.yaw : Math.round((c.yaw - Math.PI / 4) / (Math.PI / 2)) * (Math.PI / 2) + Math.PI / 4; } // (a whole quarter turn, in case it was saved mid-turn; the shared world turns freely)
    else if (sharedWorld) { view.yaw = 0; view.pitch = Math.PI / 4; view.zoom = FIRST_VISIT_ZOOM; } // (a first visit: north up and tilted, like a map, and close enough that a first street is plain to see)
    if (sharedWorld && c && Number.isFinite(c.pitch)) view.pitch = Math.max(0.2, Math.min(view.pitchMax, c.pitch!));
    // A shared link (/@x,y,zz) goes where it says, whatever was remembered.
    const spot = sharedWorld ? spotFromUrl() : null;
    if (spot) {
      view.target = onPlane ? view.target : { x: spot.x, y: spot.y }; view.zoom = Math.max(25, Math.min(MAP_HALF * 1.05, spot.zoom));
      if (spot.yaw !== undefined) view.yaw = spot.yaw;
      if (spot.pitch !== undefined) view.pitch = Math.max(0.2, Math.min(view.pitchMax, spot.pitch));
    }
  } catch { /* nothing remembered, or storage is off */ }
  let last = '';
  const remember = () => {
    if (view.street) return; // (Street View: the map is remembered as it was)
    const now = JSON.stringify({ x: Math.round(view.target.x), y: Math.round(view.target.y), zoom: Math.round(view.zoom), yaw: view.yaw, ...(sharedWorld ? { pitch: view.pitch } : {}) });
    if (onPlane) { const at = onPlane.latLon(view.target); try { localStorage.setItem(PLANE_CAMERA, JSON.stringify({ lat: at.lat, lon: at.lon })); } catch { /* private mode */ } }
    if (now === last) return;
    last = now;
    try { localStorage.setItem(camKey, now); if (!online && camKey !== `oml-camera:${RESUME}`) localStorage.setItem(`oml-camera:${RESUME}`, now); } catch { /* private mode */ }
  };
  setInterval(remember, 2000);
  window.addEventListener('pagehide', remember);
}
if (landing) { view.target = { ...DOWNTOWN }; view.zoom = 330; } // (came down from the globe: to the middle of the city, not where this browser last was)
// What a refresh of this tab goes back to (see refreshedInto). Playing alone, the city itself is kept in the
// 'resume' slot: every half minute it has changed, and as the page is hidden or closed.
try { sessionStorage.setItem(RESUME_KEY, JSON.stringify({ mode })); } catch { /* storage off: a refresh shows the menu */ }
if (!online) {
  let kept = -1;
  const keep = () => {
    if (kept === world.version) return;
    kept = world.version;
    putSave(RESUME, toSave(world, mode, clockNow(), lineDays)).catch(() => {});
  };
  keep();
  setInterval(keep, 30_000);
  window.addEventListener('pagehide', keep);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') keep(); });
}
view.updateCamera();
booted = true;
// From now on new chunks of scenery are built a few a frame (see ChunkLayer.budgetMs), not all in one long frame.
roads.budgetMs = lots.budgetMs = 6;
soloGoals(false);
history.reset(snapshot(world));
document.body.classList.remove('booting');
boot.classList.add('gone');
setTimeout(() => boot.remove(), 600);

// Online the world is the server's: it is not saved, or exported, in a player's browser.
hud.saveGame = async (s, name) => {
  if (online) throw new Error('the online region is saved on the server, not in this browser');
  const slot = s ?? newSlot(), d = toSave(world, mode, clockNow(), lineDays);
  d.name = name;
  await putSave(slot, d);
  hud.current = { slot, name };
};
hud.listSaves = listSaves;
hud.deleteSave = deleteSave;
hud.suggestName = () => `${(world.scenario && scenarioById(world.scenario.id)?.name) || worldName(mode, mapId())}, day ${Math.floor(clockNow() / 86400) + 1}`;
hud.exportGame = () => {
  if (online) return;
  const d = toSave(world, mode, clockNow(), lineDays);
  if (hud.current) d.name = hud.current.name;
  const blob = new Blob([JSON.stringify(d)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${(hud.current?.name ?? `one-more-lane-${mode}-day${Math.floor(clockNow() / 86400) + 1}`).replace(/[\\/:*?"<>|]+/g, '-')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
hud.importGame = (f) => {
  importSave(f).then((slot) => { location.href = `/advanced?load=${encodeURIComponent(slot)}`; }, (err: Error) => hud.onMessage(`Couldn't load that file: ${err.message}`, true));
};

// ---- following a citizen: the worker says where they are; the camera keeps them in the middle
let picking = false, followAt: { x: number; y: number } | null = null;
function citizenNews(info: CitizenInfo | null, all: Float32Array): void {
  const sel = tools.selected;
  if (!info) {
    // (nobody under a click: leave the selection alone; somebody followed is gone: say so)
    if (!picking && sel?.citizen) { hud.onMessage(`${hud.citizen?.name ?? 'They'} moved away.`); tools.selected = null; hud.onInfo(null); hud.citizen = null; }
    picking = false;
    return;
  }
  if (picking) { tools.selected = { citizen: info.key }; picking = false; hud.cameraFollows = false; } // (a click on a car: who it is; Follow moves the camera)
  if (tools.selected?.citizen !== info.key) { send({ type: 'follow', key: null }); hud.citizen = null; followAt = null; return; }
  hud.citizen = info;
  const o = info.index * 4, b = world.buildings.get(info.at) ?? world.buildings.get(info.home);
  followAt = info.driving && all[o + 1] > -100 ? { x: all[o], y: -all[o + 2] } : b ? { x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2 } : followAt;
}
hud.follow = (key) => {
  if (online) return;
  send({ type: 'follow', key });
  tools.selected = key ? { citizen: key } : null;
  hud.cameraFollows = !!key;
  if (!key) { hud.citizen = null; followAt = null; hud.onInfo(null); } else { view.zoom = Math.min(view.zoom, 120); view.updateCamera(); view.invalidate(); }
};
/** Ease the camera towards the citizen being followed. */
function followCamera(dt: number): boolean {
  if (!followAt || !tools.selected?.citizen) { followAt = null; return false; }
  if (!hud.cameraFollows) return false;
  const k = 1 - Math.exp(-dt / 250), t = view.target;
  if (Math.hypot(followAt.x - t.x, followAt.y - t.y) < 0.05) return false;
  view.target = { x: t.x + (followAt.x - t.x) * k, y: t.y + (followAt.y - t.y) * k };
  view.updateCamera();
  view.invalidate();
  return true;
}

// ---- districts: a wash of colour over each, while they are being painted or one is picked
function drawDistricts(): void {
  const show = tools.tool === 'district' || tools.selected?.district !== undefined || (tools.tool === 'zone' && world.districts.list.length > 0);
  if (show && districtsAt !== world.districts.version) {
    view.scene.remove(districts);
    districts.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    districts = buildDistricts(world.districts);
    view.scene.add(districts);
    districtsAt = world.districts.version;
    view.invalidate();
  }
  if (districts.visible !== show) { districts.visible = show; view.invalidate(); }
}

// ---- transit lines on the map: all of them in the Transit view, and the one picked (in the inspector or the tray) at any time
let transitLines: THREE.Group | null = null, transitKey = '';
let linesAt = 0, linesPicked: number | undefined;
const phoneWidth = matchMedia('(max-width: 720px)');
/** A line tapped in the list: framed on the map and picked out, with its card (the inspector, or the shared world's place card). */
const linePanel = new LinePanel((id) => {
  const r = world.routes.find((x) => x.id === id);
  if (!r || !r.stops.length) return;
  const xs = r.stops.map((s) => s.x), ys = r.stops.map((s) => s.y), el = view.renderer.domElement;
  const aspect = el.clientWidth && el.clientHeight ? el.clientWidth / el.clientHeight : 1.5;
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  view.target = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  view.zoom = Math.min(6000, Math.max(180, 0.75 * Math.max(y1 - y0, (x1 - x0) / aspect)));
  view.updateCamera();
  view.invalidate();
  tools.selected = { route: id };
  tools.selectedAt = r.stops[0];
  if (hud.lineCard) hud.lineCard(id, r.stops[0]);
  else { tools.setTool('inspect'); tools.refresh(); }
  linesAt = 0;
});
function drawTransitLines(): void {
  const all = mapView === 'transit', only = hud.pickedLine();
  const width = Math.max(8, view.zoom / 70);
  const key = all || only !== undefined ? `${all}:${only ?? ''}:${world.net.version}:${world.routes.map((r) => `${r.id}/${r.stops.length}/${r.color}${r.shuttle ? '/s' : ''}`).join()}:${Math.round(width)}` : '';
  // (the list of lines, every half second: its figures change no faster than the sim sends them)
  const now = performance.now();
  // (on a phone, a tool in hand has the bottom of the screen for its own buttons)
  if (!all || (tools.tool !== 'inspect' && phoneWidth.matches)) linePanel.update(null);
  else if (now - linesAt > 500 || only !== linesPicked) {
    linesAt = now; linesPicked = only;
    linePanel.update(lineStats(world.routes, hud.lineRides, !online && !world.economy.unlimited), only);
  }
  if (key === transitKey) return;
  transitKey = key;
  if (transitLines) { view.scene.remove(transitLines); transitLines.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } }); transitLines = null; }
  if (key) { transitLines = buildTransitOverlay(world.routes, world.net, all ? only : only, width); view.scene.add(transitLines); }
  view.invalidate();
}

// ---- frame loop: render only when the camera, scenery or cars changed
let last = performance.now(), frames = 0, fpsT = last, fps = 0, mainMs = 0, hudT = 0;
/**
 * The time between one turn of the frame loop and the next, over the last few hundred: for the frame rate counter, the
 * slowest 1% of them. The loop turns at the screen's rate whether or not there is anything to draw, so a long gap is
 * the page held up (a stutter), not the city standing still.
 */
const frameTimes = new Float32Array(400);
let frameAt = 0;
function slowFrameMs(): number {
  const n = Math.min(frameAt, frameTimes.length);
  if (!n) return 0;
  const list = Array.from(frameTimes.subarray(0, n)).sort((a, b) => a - b);
  return list[Math.min(n - 1, Math.floor(n * 0.99))];
}
const sunAt = new THREE.Vector3();
let carsAt = 0;
/** Was a picture drawn in the frame before this one, and where was the camera? (See AutoQuality.) */
let drewLast = false, autoAt = { x: 0, y: 0, zoom: 0 };
/**
 * The frame loop: whatever throws in a frame is logged (once for each kind of failure) and the next frame comes all the same, so one bad
 * thing can't stop the view (Easthollow, 23 November: a throw in the rooftop signs ended the loop, and the map stood still).
 */
function frame(now: number) {
  try { frameBody(now); } catch (e) { warnOnce(`frame ${e instanceof Error ? e.message : String(e)}`, 'part of a frame', e); last = now; }
  requestAnimationFrame(frame);
}
function frameBody(now: number) {
  // (the globe covers the screen: nothing of the city is worked out or drawn until it has gone)
  if (globe?.covering) { last = now; return; }
  const t0 = performance.now();
  if (terrainDue) {
    terrainDue = false;
    // (a place just arrived at, its scenery not yet begun again: settleScenery makes the hills and the trees afresh anyway, so only the water now)
    if (sceneryDue && !settling.length) { waterMesh.update(); minimap.invalidate(); view.invalidate(); }
    else terrainChanged();
  }
  tools.update(now - last);
  drawPlace();
  drawPlaces();
  drawLocked();
  const fading = fadeMute(now - last), turning = view.animate(now - last) || fading, dt = now - last;
  frameTimes[frameAt++ % frameTimes.length] = dt;
  drawZones(tools.tool === 'zone' || hud.zoneView);
  drawBuilders();
  drawTransitLines();
  drawDistricts();
  followCamera(now - last);
  last = now;
  // Less and less is drawn the further out the camera is; the Settings slider moves every line in or out together.
  const ez = view.zoom / detailK;
  const moving = cars.tick(now);
  for (const f of fleets) if (f !== cars) f.tick(now);
  vehicleLod = vehicleLevel(ez, vehicleLod); // from far away wheels, then cabins, then whole cars are smaller than a pixel
  closeLod = closeUpLevel(ez, closeLod); // (close up, cars are cars, and in the street at every graphics level: Low's plain boxes are for the map)
  const carsShown = vehicleLod < 3;
  for (const f of fleets) {
    f.setDetail(closeLod === 0 && (!low || view.street) ? 0 : low ? 3 : Math.min(2, vehicleLod) + 1);
    if (f.mesh.visible !== carsShown) { f.mesh.visible = f.shadow.visible = carsShown; view.invalidate(); }
  }
  buildingLod = buildingLevel(ez / PHONE_BUILDING_REACH, buildingLod);
  if (lots.lod(buildingLod)) view.invalidate();
  let busy = lots.pumpLod(3); // (is anything being built this frame?)
  if (busy) view.invalidate();
  view.setResolutionLevel(resolutionLevel(ez, view.resLevel));
  water.scale.y = Math.max(1, view.zoom / 500); // the depth bands sit millimetres apart: spread them when seen from far away, or they flicker
  drawPlots();
  // (on the plane, far out: the low-resolution world all over, in place of the water drawn from the window)
  const farOut = !!baseMap && view.metresPerPixel > FAR_MPP && !view.street;
  if (water.visible === farOut) { water.visible = !farOut; view.invalidate(); }
  if (!farOut && waterMesh.frame(view)) view.invalidate(); // builds the water tiles coming into view, or shows the whole map's from far away
  if (baseMap && plane) {
    const pl = plane as PlaneConnection;
    ground?.frame(pl.window);
    if (baseMap.group.visible === !!view.street) { baseMap.group.visible = !view.street; view.invalidate(); }
    baseMap.setHoles(farOut ? [] : pl.fieldBoxes());
    if (!view.street && baseMap.frame(view.groundBounds(), view.metresPerPixel, pl.window, Math.min(2, window.devicePixelRatio || 1))) view.invalidate();
    if (realMap!.group.visible !== farOut) { realMap!.group.visible = farOut; view.invalidate(); }
    if (farOut && realMap!.frame(view.groundBounds(), view.metresPerPixel, pl.window, Math.min(2, window.devicePixelRatio || 1), THREE.MathUtils.smoothstep(view.zoom, IN_FROM, IN_AT))) view.invalidate();
    if (!farOut && realMap!.off()) view.invalidate();
    if (!view.street && farRoads!.frame(view.groundBounds(), view.zoom, view.metresPerPixel, pl.window)) view.invalidate();
  }
  const far = view.metresPerPixel / detailK > 5; // (lane lines and ground shadows are under a pixel: fewer draws over a big map)
  if (roads.far(far, far || low) || lots.far(far, far || low)) view.invalidate(); // (Low: no ground shadows, but the lane lines stay close up)
  // (only the chunks over the ground in view are in the scene: three.js looks at every object in it every frame)
  { const gb = view.groundBounds(); if (roads.cull(gb) || lots.cull(gb) || zoneLayer.cull(gb)) view.invalidate(); }
  const near = LAZY && nearView();
  if (near) view.invalidate();
  // What has arrived over the view goes up first, its roads and then its buildings (from one budget); then the rest, a little a frame.
  // (Each layer used to build in the order its chunks came, and the buildings only once every road of the map was up: a city flown
  // into took seconds to show, though it had all arrived)
  const pumpAt = performance.now();
  let pumped = roads.pump(VIEW_PUMP_MS, true);
  pumped = lots.pump(VIEW_PUMP_MS - (performance.now() - pumpAt), true) || pumped;
  if (pumped || roads.pump(4) || lots.pump(4)) view.invalidate();
  else if (!near && lots.pumpDetail(4)) { busy = true; view.invalidate(); } // (once everything in view shows something: the full detail, nearest first)
  keepSigns(performance.now()); // (the signs over the buildings drawn now: see drawSigns)
  trees.cheap = low && !view.streetSpare; // (Low's one-shape trees, unless a phone has shown in the street that it can afford more)
  if (!treesCarried() && trees.frame({ metresPerPixel: view.metresPerPixel / detailK, groundBounds: () => view.groundBounds() })) view.invalidate(); // plants the tiles coming into view and picks the detail for this zoom
  // (the climate where the view is: the Earth's, or the region's typical one; every player's the same there. The water's colour, the
  // haze and the sky go by it, and the sun's height at midday by the latitude: see placeOfView)
  const regionKey = regionById(worldRegion().id)?.key as RegionKey | undefined;
  const climate = (currentMap().onGlobe ? ground?.climateAt(view.target) : null) ?? (regionKey ? TYPICAL_CLIMATE[regionKey] ?? null : null);
  if (setWaterClimate(climate)) view.invalidate();
  if (cars.setRegion(regionKey)) view.invalidate(); // (the region's cars: their paint, small cars and SUVs)
  daylight.setPlace(latOfView(), monthOfView(), regionKey === 'northAmerica' && !currentMap().onGlobe ? null : climate);
  if (daylight.update(clockNow(), view.post.uniforms, view.renderer)) view.invalidate();
  // (centre lines yellow in the Americas, white elsewhere: by the world's region, the same on every player's screen)
  const whiteLines = yellowLines() ? 0 : 1;
  if (markingMaterial.uniforms.uWhiteLines.value !== whiteLines) { markingMaterial.uniforms.uWhiteLines.value = whiteLines; view.invalidate(); }
  if (SHADOW.uLight.value.distanceToSquared(sunAt) > 1e-5) { sunAt.copy(SHADOW.uLight.value); roads.sun(sunAt); lots.sun(sunAt); } // (the shadows' bounds follow the sun)
  if (!low) {
    streetlights.frame(ez, view.groundBounds());
    life.frame(dt, moving, ez);
    freight.frame(dt, moving, ez);
  }
  const wrecking = demolitions.tick(now);
  const building = constructions.tick(now);
  // Cars moving on their own are drawn at most about 60 times a second (a 144 Hz screen drew every frame of the
  // whole city for them); the camera moving, a turn, dust and scaffolding still draw every frame.
  const carsGap = 1000 / QUALITY[auto.step].cars, carsDue = moving && carsShown && now >= carsAt - 2; // (cars too far out to draw don't call for a picture at all)
  // (frames drawn one after another, as fast as they can be: a fair measure of the computer's speed)
  const panned = view.target.x !== autoAt.x || view.target.y !== autoAt.y || view.zoom !== autoAt.zoom;
  autoAt = { x: view.target.x, y: view.target.y, zoom: view.zoom };
  view.timeGpu = hud.fpsOn;
  if (view.frame(carsDue || wrecking || building || turning)) {
    // (in the street on a phone its own pace steps the resolution: see View.streetPace)
    if (autoOn && drewLast && !busy && !pumped && !near && !sceneryDue && !settling.length && !(view.street && LAZY) && document.visibilityState === 'visible' && auto.add(dt, now, panned)) {
      applyQuality();
      if (auto.step && !autoSaid) { autoSaid = true; hud.onMessage('Lowered the detail to keep the game smooth (Settings: Automatic quality).'); }
    }
    drewLast = true;
    frames++;
    view.streetPace(dt);
    if (carsDue) carsAt = Math.max(carsAt + carsGap, now - carsGap);
  } else drewLast = false;
  if (plane) {
    const at = view.target;
    // (zooming counts as moving: zoomed out, a view brings thousands of buildings, and the rest can wait until it stops)
    if (at.x !== panWas.x || at.y !== panWas.y || view.zoom !== panWas.zoom) { panWas = { x: at.x, y: at.y, zoom: view.zoom }; panAt = performance.now(); }
    if (pumpCoarse(3)) { minimap.invalidate(); view.invalidate(); }
    if (!pumped) settleScenery(); // (what is over the view first: the scenery round it can wait a frame)
  }
  if (!pumped) followRoads();
  mainMs = mainMs * 0.95 + (performance.now() - t0) * 0.05;
  if (now - fpsT > 1000) { fps = (frames * 1000) / (now - fpsT); frames = 0; fpsT = now; }
  if (now - hudT > 250) {
    hudT = now;
    const info = view.renderer.info.render;
    hud.update({ fps, slowMs: slowFrameMs(), mainMs, simMs, calls: info.calls, tris: info.triangles, gpuMs: view.gpuMs, gpu: hud.fpsOn ? view.gpuName : '', step: auto.step });
    drawField();
    drawReach();
    minimap.draw();
  }
}
requestAnimationFrame(frame);

// The way out to the globe from the shared world's map controls (and, on a ?globe page, by zooming out past the furthest zoom).
if (sharedWorld) {
  document.querySelector('#sw .sw-controls')?.insertAdjacentHTML('beforeend', '<button type="button" class="sw-globe" title="The globe: see the world"><svg viewBox="0 0 24 24" class="line"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 2.6 4 5.6 4 9s-1 6.4-4 9c-3-2.6-4-5.6-4-9s1-6.4 4-9z"/></svg></button>');
  document.querySelector('#sw .sw-globe')?.addEventListener('click', () => void openGlobe(true));
  // (on the plane, zooming out past the furthest zoom is simply how the Earth comes into view)
  if (onPlane) {
    view.pullOut = 0.0001;
    view.detailZoom = PLANE_WIDEST();
    view.maxZoom = PLANE_FURTHEST;
    view.flatFrom = view.detailZoom * 2;
    view.flatAt = PLANE_FURTHEST * 0.8;
    view.groundOnlyFrom = 16000;
    view.edgeless();
    roads.rebuildBudgetMs = lots.rebuildBudgetMs = 10;
    baseMap = new BaseMap(lowRes!);
    ground = new Ground(apiOf(serverUrl(params)), () => view.invalidate());
    // (the wild trees stand in the land's real woods, and keep off its deserts)
    const g = ground;
    setWoodsAt((x, y) => g.woodsAt(x, y));
    setClimateAt((x, y) => g.climateAt({ x, y }));
    g.landCame = () => trees.regrow();
    view.scene.add(baseMap.group);
    overviews = new Overviews(apiOf(serverUrl(params)));
    farRoads = new FarRoads(overviews);
    view.scene.add(farRoads.group);
    realMap = new RealMap(overviews, view.post.uniforms);
    realMap.onBoxes = (b) => baseMap!.setReal(b);
    view.scene.add(realMap.group);
    const credit = document.createElement('div');
    credit.id = 'map-credit';
    credit.textContent = ATTRIBUTION;
    credit.style.cssText = 'position:fixed;right:6px;bottom:2px;z-index:1000;font:10px system-ui,sans-serif;color:#223;opacity:.7;background:rgba(255,255,255,.45);padding:0 4px;border-radius:3px;pointer-events:none';
    document.body.appendChild(credit);
  }
  if (params.has('globe') || onPlane) view.onPullOut = () => void openGlobe();
  // (the globe's code, picture and list of cities, fetched while nothing else is: the first time out then waits on none of them)
  if (onPlane) setTimeout(() => { const go = () => void globeOnce().then((g) => g.warmUp()).catch(() => undefined); if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 10_000 }); else go(); }, 5000);
  // (the search bar stays over the globe: what it finds is come down to)
  if (onPlane) globeLink.landAt = (at, halfHeight, then) => { if (!globe?.covering) return false; globe.descend?.(at, halfHeight, then); return true; };
}
if (landing && globe) void globe.land();

Object.assign(window, { game: { setRegion, setSnow: forceSnow, get lowRes() { return lowRes; }, get baseMap() { return baseMap; }, get overviews() { return overviews; }, get farRoads() { return farRoads; }, get realMap() { return realMap; }, get ground() { return ground; }, world, view, auto, terrainChanged, tools, cars, buses, trams, trucks, water, waterMesh, hillMesh, drawPlots, drawZones, rebuilt, roads, lots, worker, hud, signals, trees, demolitions, constructions, minimap, daylight, streetlights, life, freight, globe: () => globe, plane: () => plane, waterAt: waterDepth } });
