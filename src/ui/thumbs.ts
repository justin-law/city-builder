import * as THREE from 'three';
import { straight } from '../net/geometry';
import { buildingChunk, buildSigns } from '../render/buildingMesh';
import { joinChunks } from '../render/meshBuilder';
import { toonMaterial } from '../render/toon';
import { localPoint, lotCorners, planBuilding, type BuildingKind } from '../world/buildings';
import type { SizeId } from '../world/sizes';
import { World } from '../world/world';

/**
 * Pictures of buildings for the Build menu: each kind is planned on a scrap of
 * road in a world of its own, drawn with the game's own meshes from the street
 * side, and handed back as an image. They are made once, a few per frame, on a
 * small canvas of their own (the game's canvas is left alone).
 */
const W = 208, H = 152, PITCH = THREE.MathUtils.degToRad(33), YAW = THREE.MathUtils.degToRad(38);

const GAMMA = Uint8Array.from({ length: 256 }, (_, v) => Math.round(255 * Math.min(1, (v / 255) ** (1 / 2.2) * 1.04)));

/** `kinds`: kinds, or kind@size for a model at another size (see utilityMenu.ts); `each` is handed the same key back. */
export function buildingThumbs<K extends string = BuildingKind>(kinds: K[], each: (kind: K, url: string) => void): void {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  } catch { return; } // (no second canvas to be had: the tiles keep their names)
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  renderer.setClearColor(0x000000, 0);
  const world = new World();
  world.addRoad(straight({ x: -1300, y: 300 }, { x: -300, y: 300 }), 'avenue', 0);
  const seg = [...world.net.segs.values()][0], material = toonMaterial({ paving: 'ground' });
  const flat = document.createElement('canvas');
  flat.width = W; flat.height = H;
  const pen = flat.getContext('2d', { willReadFrequently: true })!;
  const queue = [...kinds];
  const next = () => {
    const kind = queue.shift();
    if (!kind) { renderer.dispose(); renderer.forceContextLoss(); return; }
    try { each(kind, draw(kind)); } catch { /* one picture short */ }
    setTimeout(next, 30);
  };
  const draw = (key: K): string => {
    const [kind, size] = key.split('@') as [BuildingKind, SizeId | undefined];
    const b = planBuilding(world.net, kind, seg, 0.5, 1, kind === 'megamart' ? 1 : 3, undefined, size);
    const scene = new THREE.Scene(), geo = joinChunks([buildingChunk(b)]);
    scene.add(new THREE.Mesh(geo, material), buildSigns([b]));
    // What to frame: the buildings themselves when there are some of any height, otherwise the whole lot.
    const tall = b.blocks.filter((k) => (k.y0 ?? 0) + k.h >= 2.5), pts: THREE.Vector3[] = [];
    if (tall.length && kind !== 'cemetery' && kind !== 'landfill') {
      for (const k of tall) for (const su of [-1, 1]) for (const sv of [-1, 1]) {
        const p = localPoint(b, k.u + (su * k.w) / 2, k.v + (sv * k.d) / 2);
        pts.push(new THREE.Vector3(p.x, 0, -p.y), new THREE.Vector3(p.x, (k.y0 ?? 0) + k.h + (k.roof && k.roof !== 'flat' ? k.rise ?? 2.6 : 0), -p.y));
      }
    } else for (const p of lotCorners(b)) pts.push(new THREE.Vector3(p.x, 0, -p.y), new THREE.Vector3(p.x, 4, -p.y));
    const mid = new THREE.Box3().setFromPoints(pts).getCenter(new THREE.Vector3());
    // From the street side, a little to one side, looking down.
    const fx = -b.vx * Math.cos(YAW) - b.vy * Math.sin(YAW), fy = b.vx * Math.sin(YAW) - b.vy * Math.cos(YAW), d = 900;
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 2 * d);
    cam.position.set(mid.x + fx * Math.cos(PITCH) * d, mid.y + Math.sin(PITCH) * d, mid.z - fy * Math.cos(PITCH) * d);
    cam.lookAt(mid);
    cam.updateMatrixWorld();
    const box = new THREE.Box3().setFromPoints(pts.map((p) => p.clone().applyMatrix4(cam.matrixWorldInverse)));
    const cx = (box.min.x + box.max.x) / 2, cy = (box.min.y + box.max.y) / 2;
    const half = Math.max((box.max.x - box.min.x) / 2 / (W / H), (box.max.y - box.min.y) / 2) * 1.12;
    cam.left = cx - half * (W / H); cam.right = cx + half * (W / H); cam.top = cy + half; cam.bottom = cy - half;
    cam.updateProjectionMatrix();
    renderer.render(scene, cam);
    // The scene is drawn in linear colour (the game's last pass turns it into screen colour): do the same here.
    pen.clearRect(0, 0, W, H);
    pen.drawImage(renderer.domElement, 0, 0);
    const img = pen.getImageData(0, 0, W, H), px = img.data;
    for (let i = 0; i < px.length; i += 4) { px[i] = GAMMA[px[i]]; px[i + 1] = GAMMA[px[i + 1]]; px[i + 2] = GAMMA[px[i + 2]]; }
    pen.putImageData(img, 0, 0);
    const url = flat.toDataURL('image/png');
    geo.dispose();
    return url;
  };
  setTimeout(next, 400);
}
