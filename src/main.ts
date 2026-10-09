import './styles.css';
import * as THREE from 'three';
import { Tools } from './input/tools';
import { buildBuildingGeometry, buildSigns } from './render/buildingMesh';
import { CarMesh } from './render/carMesh';
import { SignalMesh } from './render/signalMesh';
import { buildRoadGeometry, TrafficOverlay } from './render/roadMesh';
import { View } from './render/view';
import type { FromWorker, ToWorker } from './sim/worker';
import { Hud } from './ui/hud';
import { buildDemoTown } from './world/demo';
import { World } from './world/world';

const view = new View(document.getElementById('game')!);
const world = new World();

// ---- static scenery (rebuilt only when the world changes)
const staticMat = new THREE.MeshLambertMaterial({ vertexColors: true });
const roads = new THREE.Mesh(new THREE.BufferGeometry(), staticMat);
const lots = new THREE.Mesh(new THREE.BufferGeometry(), staticMat);
let signs = new THREE.Group();
let overlay: TrafficOverlay | null = null;
let overlayOn = false;
view.scene.add(roads, lots, signs);

// ---- cars
const cars = new CarMesh();
view.scene.add(cars.mesh);
const signals = new SignalMesh();
view.scene.add(signals.group);

// ---- simulation worker
const worker = new Worker(new URL('./sim/worker.ts', import.meta.url), { type: 'module' });
const send = (m: ToWorker, transfer: Transferable[] = []) => worker.postMessage(m, transfer);
let simMs = 0;

const tools = new Tools(world, view, {
  onInfo: (h) => hud.onInfo(h),
  onMessage: (t, e) => hud.onMessage(t, e),
  onToolChange: () => hud.onToolChange(),
});
const hud = new Hud(world, tools, (s) => send({ type: 'speed', speed: s }), () => {
  overlayOn = !overlayOn;
  if (overlay) overlay.mesh.visible = overlayOn;
  view.invalidate();
  return overlayOn;
});
hud.bindRoadOpts();

worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const m = e.data;
  if (m.type === 'cars') {
    cars.update(new Float32Array(m.buf, 0, m.n * 4), m.n);
    simMs = simMs * 0.9 + m.simMs * 0.1;
    if (signals.setLights(m.lights)) view.invalidate();
    send({ type: 'return', buf: m.buf }, [m.buf]);
  } else if (m.type === 'stats') {
    hud.stats = m.stats;
    hud.occupancy = m.occupancy;
    hud.edgeRatio = m.edgeRatio;
    hud.edgeVol = m.edgeVol;
    hud.jDelay = m.jDelay;
    hud.jQueue = m.jQueue;
    if (overlay && m.edgeRatio.length) { overlay.update(m.edgeRatio); if (overlayOn) view.invalidate(); }
  } else if (m.type === 'junctions') {
    hud.setJunctions(m.info);
    signals.setHeads(m.info.heads);
    view.invalidate();
  }
};

let syncTimer = 0;
world.onChange = () => {
  // Rebuild static meshes right away; send the world to the worker (debounced while drawing).
  const snap = world.net.snapshot();
  roads.geometry.dispose();
  roads.geometry = buildRoadGeometry(snap);
  lots.geometry.dispose();
  lots.geometry = buildBuildingGeometry(world.buildings.values());
  view.scene.remove(signs);
  signs = buildSigns(world.buildings.values());
  view.scene.add(signs);
  if (overlay) { view.scene.remove(overlay.mesh); overlay.mesh.geometry.dispose(); }
  overlay = new TrafficOverlay(snap, hud.edgeOrder());
  overlay.mesh.visible = overlayOn;
  view.scene.add(overlay.mesh);
  view.invalidate();
  clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => send({ type: 'world', world: world.simData() }), 60);
};

if (new URLSearchParams(location.search).has('blank')) world.commit(); // empty map for testing
else buildDemoTown(world);
view.target = { x: 40, y: 0 };
view.zoom = 330;
view.updateCamera();

// ---- frame loop: render only when the camera, scenery or cars changed
let last = performance.now(), frames = 0, fpsT = last, fps = 0, mainMs = 0, hudT = 0;
function frame(now: number) {
  const t0 = performance.now();
  tools.update(now - last);
  last = now;
  const moving = cars.tick(now);
  if (view.frame(moving)) frames++;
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

Object.assign(window, { game: { world, view, tools, cars, worker, hud, signals } });
