// The model audit's page (see scripts/audit-render.mjs): one building at a time, drawn with the game's own meshes and material,
// from a few views; and a check for faces that fight: each view drawn twice, the triangles in opposite orders, where a pixel
// differs two faces lie at the same depth and which wins is down to the order (what flickers in the game).
import * as THREE from 'three';
import { straight } from '../src/net/geometry';
import { buildingChunk, buildSigns } from '../src/render/buildingMesh';
import { joinChunks, type Chunk } from '../src/render/meshBuilder';
import { toonMaterial, LOOK } from '../src/render/toon';
import { localPoint, planBuilding, setNextBuildingId, type Building, type BuildingKind } from '../src/world/buildings';
import { forceRegion, styleKey } from '../src/world/regions';
import type { SizeId } from '../src/world/sizes';
import { World } from '../src/world/world';

const GAMMA = Uint8Array.from({ length: 256 }, (_, v) => Math.round(255 * Math.min(1, (v / 255) ** (1 / 2.2) * 1.04)));
let renderer: THREE.WebGLRenderer, W = 640, H = 480;
const world = new World();
world.addRoad(straight({ x: -6000, y: 40 }, { x: 6000, y: 40 }), 'avenue', 0);
world.addRoad(straight({ x: -6000, y: 900 }, { x: 6000, y: 900 }), 'street', 0);
world.commit();
const segs = [...world.net.segs.values()];
const material = toonMaterial({ paving: 'ground' });
let b: Building | null = null, chunk: Chunk | null = null;

function setup(w: number, h: number, reversed: boolean): { reversed: boolean } {
  W = w; H = h;
  renderer?.dispose();
  document.querySelector('canvas')?.remove();
  renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true, reversedDepthBuffer: reversed });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  renderer.setClearColor(0xcfd8dc, 1);
  document.body.appendChild(renderer.domElement);
  return { reversed: renderer.capabilities.reversedDepthBuffer };
}

function model(o: { region: string | null; kind: BuildingKind; s: number; size?: SizeId }): unknown {
  forceRegion(o.region);
  const seed = o.s * 7919 + 13, seg = segs[o.s % 2], t = [0.5, 0.52, 0.62, 0.8, 0.95][o.s % 5], side = (o.s & 4 ? -1 : 1) as 1 | -1;
  setNextBuildingId(1000 + o.s);
  b = planBuilding(world.net, o.kind, seg, t, side, seed, undefined, o.size);
  chunk = buildingChunk(b);
  forceRegion(null);
  const top = Math.max(0, ...b.blocks.map((k) => (k.y0 ?? 0) + k.h + (k.roof && k.roof !== 'flat' ? (k.rise ?? 2.6) : 0)));
  return { style: styleKey(b) ?? null, w: b.w, d: b.d, top, tris: chunk.P.length / 9 };
}

/** The chunk's triangles in the opposite order. */
function reversedChunk(c: Chunk): Chunk {
  const n = c.P.length / 9, out = { P: new Float32Array(c.P.length), C: new Float32Array(c.C.length), N: new Float32Array(c.N.length) };
  for (let i = 0; i < n; i++) for (const k of ['P', 'C', 'N'] as const) out[k].set(c[k].subarray(i * 9, i * 9 + 9), (n - 1 - i) * 9);
  return out;
}

type ViewId = 'front' | 'frontRight' | 'back' | 'top' | 'street' | 'streetUp' | 'below' | 'far';
/** A camera for a view of the building: around it from above, at a pedestrian's eye on the sidewalk, or looking up from under it. */
function cameraFor(view: ViewId, dist?: number): THREE.PerspectiveCamera {
  const bb = b!, top = Math.max(4, ...bb.blocks.map((k) => (k.y0 ?? 0) + k.h + (k.roof && k.roof !== 'flat' ? (k.rise ?? 2.6) : 0)));
  // (frame the buildings themselves, not a big lot's open ground)
  const tall = bb.blocks.filter((k) => (k.y0 ?? 0) + k.h >= 2.5);
  let u0 = -bb.w / 2, u1 = bb.w / 2, v0 = 0, v1 = bb.d;
  if (tall.length) { u0 = Math.min(...tall.map((k) => k.u - k.w / 2)); u1 = Math.max(...tall.map((k) => k.u + k.w / 2)); v0 = Math.min(...tall.map((k) => k.v - k.d / 2)); v1 = Math.max(...tall.map((k) => k.v + k.d / 2)); }
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2, span = Math.max(u1 - u0, v1 - v0, top);
  const at = (u: number, v: number, y: number) => { const p = localPoint(bb, u, v); return new THREE.Vector3(p.x, y, -p.y); };
  const cam = new THREE.PerspectiveCamera(40, W / H, 0.5, 20000);
  const R = dist ?? span * 1.7 + 12;
  let eye: THREE.Vector3, look: THREE.Vector3;
  switch (view) {
    case 'front': eye = at(cu - R * 0.35, cv - R * 0.95, top * 0.6 + R * 0.55); look = at(cu, cv, top * 0.4); break;
    case 'frontRight': eye = at(cu + R * 0.9, cv - R * 0.6, top * 0.6 + R * 0.5); look = at(cu, cv, top * 0.4); break;
    case 'back': eye = at(cu - R * 0.7, v1 + R * 0.8, top * 0.6 + R * 0.5); look = at(cu, cv, top * 0.4); break;
    case 'top': eye = at(cu + 0.01, cv - R * 0.15, top + R * 1.2); look = at(cu, cv, 0); break;
    case 'far': eye = at(cu - R * 3, cv - R * 6, top + R * 3); look = at(cu, cv, top * 0.3); break;
    case 'street': eye = at(cu - (u1 - u0) * 0.15, -4.5, 1.7); look = at(cu, Math.max(v0, 1) + 2, Math.min(top * 0.45, 9)); cam.fov = 70; break;
    case 'streetUp': eye = at(cu + (u1 - u0) * 0.3, -3.5, 1.7); look = at(cu, Math.max(v0, 1) + 1, Math.min(top, 30)); cam.fov = 75; break;
    case 'below': eye = at(cu, v0 - 2.5, 0.4); look = at(cu, v0 + 3, 4); cam.fov = 80; break;
  }
  cam.position.copy(eye); cam.lookAt(look); cam.near = view === 'street' || view === 'streetUp' || view === 'below' ? 0.5 : Math.max(0.5, eye.distanceTo(look) - span * 2);
  cam.updateProjectionMatrix();
  return cam;
}

function draw(c: Chunk, cam: THREE.Camera, signs: boolean): Uint8Array {
  const scene = new THREE.Scene(), geo = joinChunks([c]);
  scene.add(new THREE.Mesh(geo, material));
  // (the open ground round the lot, a hair below it, as the game's terrain lies)
  const g = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#6f9a55' }));
  g.position.set(b!.ox, -0.03, -b!.oy);
  scene.add(g);
  if (signs) scene.add(buildSigns([b!]));
  renderer.render(scene, cam);
  const gl = renderer.getContext(), px = new Uint8Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
  geo.dispose();
  return px;
}

/** Draw a view; with `fight`, also the triangles the other way round, and mark in magenta where the two differ. */
function shot(o: { view: ViewId; fight?: boolean; dist?: number; night?: boolean }): { url: string; fight: number } {
  LOOK.uNight.value = o.night ? 1 : 0;
  LOOK.uWindows.value = o.night ? 0.6 : 0;
  const cam = cameraFor(o.view, o.dist);
  const a = draw(chunk!, cam, !o.fight);
  let fight = 0;
  const mark = new Uint8Array(W * H);
  if (o.fight) {
    const r = draw(reversedChunk(chunk!), cam, false);
    for (let i = 0; i < W * H; i++) {
      const k = i * 4;
      if (Math.abs(a[k] - r[k]) + Math.abs(a[k + 1] - r[k + 1]) + Math.abs(a[k + 2] - r[k + 2]) > 6) { mark[i] = 1; fight++; }
    }
  }
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const pen = cv.getContext('2d')!, img = pen.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const s = ((H - 1 - y) * W + x) * 4, d = (y * W + x) * 4, i = (H - 1 - y) * W + x;
    if (mark[i]) { img.data[d] = 255; img.data[d + 1] = 0; img.data[d + 2] = 255; }
    else { img.data[d] = GAMMA[a[s]]; img.data[d + 1] = GAMMA[a[s + 1]]; img.data[d + 2] = GAMMA[a[s + 2]]; }
    img.data[d + 3] = 255;
  }
  pen.putImageData(img, 0, 0);
  return { url: cv.toDataURL('image/png'), fight };
}

// ---- faces that fight, found by depth: the front-most depth at each pixel first, then every face within EPS of it drawn again, the
// largest and the smallest of their colours kept (MAX and MIN blending); where those differ, two faces of different colours lie
// at the same depth there. Thin lines of that are where two faces meet at an edge; a patch (every neighbour marked too) is a fight.
const VERT = `
  uniform vec3 uPaveDark; uniform vec3 uPaveLight;
  attribute vec3 color; varying vec3 vC; varying float vZ; varying float vF;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vZ = -mv.z;
    vec3 n = normalize(normalMatrix * normal);
    vF = dot(n, -mv.xyz) > 0.0 ? 1.0 : 0.0; // (which side of the face is seen: a back face drawn double-sided shades otherwise)
    vec3 c = color;
    if (c.r >= 4.0) c.r = mod(c.r - 4.0, 2.0) / 0.999; // (a lit window's night number: see toon.ts glowing)
    bool keep = c.g >= 2.0;
    if (keep) c.g -= 2.0; // (unpaved)
    // (paving takes the look's colours, as toon.ts has it: two greys of asphalt drawn the same don't fight to the eye)
    vec3 wn = normalize(mat3(modelMatrix) * normal);
    if (wn.y > 0.9 && (modelMatrix * vec4(position, 1.0)).y < 0.6 && !keep) {
      float hi = max(c.r, max(c.g, c.b)), lo = min(c.r, min(c.g, c.b));
      float neutral = 1.0 - smoothstep(0.42, 0.55, (hi - lo) / max(hi, 1e-4));
      float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(c, mix(uPaveDark, uPaveLight, smoothstep(0.15, 0.4, lum)), neutral);
    }
    vC = c;
    gl_Position = projectionMatrix * mv;
  }`;
const PAVE = { uPaveDark: LOOK.uPaveDark, uPaveLight: LOOK.uPaveLight };
const depthMat = new THREE.ShaderMaterial({ uniforms: PAVE, vertexShader: VERT, fragmentShader: `varying float vZ; void main() { gl_FragColor = vec4(vZ, 0.0, 0.0, 1.0); }`, side: THREE.DoubleSide });
const bandMat = (eq: THREE.BlendingEquation) => new THREE.ShaderMaterial({
  vertexShader: VERT,
  fragmentShader: `uniform sampler2D tFront; uniform vec2 uRes; uniform float uEps; varying vec3 vC; varying float vZ; varying float vF;
    void main() { float f = texture2D(tFront, gl_FragCoord.xy / uRes).r; if (abs(vZ - f) > uEps) discard; gl_FragColor = vec4(vC, vF); }`,
  uniforms: { ...PAVE, tFront: { value: null }, uRes: { value: new THREE.Vector2() }, uEps: { value: 0.004 } },
  side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true,
  blending: THREE.CustomBlending, blendEquation: eq, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquationAlpha: eq, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
});
const maxMat = bandMat(THREE.MaxEquation), minMat = bandMat(THREE.MinEquation);

function fights(o: { view: ViewId; dist?: number; eps?: number; probe?: [number, number] }): { url: string; fight: number; probe?: number[] } {
  const cam = cameraFor(o.view, o.dist);
  const front = new THREE.WebGLRenderTarget(W, H, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true });
  const hi = new THREE.WebGLRenderTarget(W, H, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
  const lo = new THREE.WebGLRenderTarget(W, H, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
  const geo = joinChunks([chunk!]);
  const mesh = new THREE.Mesh(geo, depthMat), scene = new THREE.Scene();
  scene.add(mesh);
  renderer.setRenderTarget(front); renderer.setClearColor(0x000000, 1); renderer.clear(); renderer.render(scene, cam);
  for (const [mat, rt, clear] of [[maxMat, hi, 0x000000], [minMat, lo, 0xffffff]] as const) {
    mat.uniforms.tFront.value = front.texture; mat.uniforms.uRes.value.set(W, H); mat.uniforms.uEps.value = o.eps ?? 0.004;
    mesh.material = mat;
    renderer.setRenderTarget(rt); renderer.setClearColor(clear, clear ? 1 : 0); renderer.clear(); renderer.render(scene, cam);
  }
  const a = new Uint8Array(W * H * 4), z = new Uint8Array(W * H * 4);
  renderer.readRenderTargetPixels(hi, 0, 0, W, H, a);
  renderer.readRenderTargetPixels(lo, 0, 0, W, H, z);
  renderer.setRenderTarget(null); renderer.setClearColor(0xcfd8dc, 1);
  const raw = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) { const k = i * 4; if (a[k] - z[k] + a[k + 1] - z[k + 1] + a[k + 2] - z[k + 2] > 6 && (a[k] | a[k + 1] | a[k + 2]) && z[k] + z[k + 1] + z[k + 2] < 765) raw[i] = 1; }
  // (a patch, not an edge: the pixel and all eight round it)
  const mark = new Uint8Array(W * H);
  let fight = 0;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    let all = 1;
    for (let dy = -1; dy <= 1 && all; dy++) for (let dx = -1; dx <= 1; dx++) if (!raw[(y + dy) * W + x + dx]) { all = 0; break; }
    if (all) { mark[y * W + x] = 1; fight++; }
  }
  let probe: number[] | undefined;
  if (o.probe) { const k = ((H - 1 - o.probe[1]) * W + o.probe[0]) * 4, f = new Float32Array(4); renderer.readRenderTargetPixels(front, o.probe[0], H - 1 - o.probe[1], 1, 1, f); probe = [...a.slice(k, k + 4), ...z.slice(k, k + 4), f[0]]; }
  front.dispose(); hi.dispose(); lo.dispose(); geo.dispose();
  // The picture, with the fights in magenta (grown back to the patches' size).
  const pic = drawPlain(cam);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const pen = cv.getContext('2d')!, img = pen.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (H - 1 - y) * W + x, s = i * 4, d = (y * W + x) * 4;
    let m = 0;
    if (raw[i]) for (let dy = -1; dy <= 1 && !m; dy++) for (let dx = -1; dx <= 1; dx++) { const j = i + dy * W + dx; if (j >= 0 && j < W * H && mark[j]) { m = 1; break; } }
    if (m) { img.data[d] = 255; img.data[d + 1] = 0; img.data[d + 2] = 255; }
    else { img.data[d] = GAMMA[pic[s]]; img.data[d + 1] = GAMMA[pic[s + 1]]; img.data[d + 2] = GAMMA[pic[s + 2]]; }
    img.data[d + 3] = 255;
  }
  pen.putImageData(img, 0, 0);
  return { url: cv.toDataURL('image/png'), fight, probe };
}
const drawPlain = (cam: THREE.Camera) => { LOOK.uNight.value = 0; LOOK.uWindows.value = 0; return draw(chunk!, cam, false); };

(window as unknown as { audit: unknown }).audit = { setup, model, shot, fights };
document.title = 'ready';
