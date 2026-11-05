import * as THREE from 'three';
import { MAP_HALF } from '../config';
import type { NetSnapshot, RoadNetwork } from '../net/network';
import { ROAD_TYPES } from '../net/roadTypes';
import { indexNet } from '../net/shape';
import { localPoint, type Building } from '../world/buildings';
import { coarseDepth, terrainVersion } from '../world/water';
import { MeshBuilder } from './meshBuilder';
import { roadSamples, samplesFor } from './streetlights';
import { LOOK, TONE_GLSL } from './toon';

/**
 * Life about town, all cosmetic and all moved on the graphics card: people
 * walking the sidewalks (more of them where there are more homes and jobs),
 * boats going up and down the rivers and lakes, and smoke drifting from
 * factory and power station chimneys.
 *
 * Every walker and boat has two ends and paces between them; every puff of
 * smoke has a chimney and a phase. The shader works out where each one is from
 * the time, so nothing is updated per frame but one uniform. The time only runs
 * while the game does.
 */
type RGB = [number, number, number];
/** Vertex colours above 1.5 keep their own colour (faces, glass, wakes); the rest take the instance's. */
const own = (c: string): RGB => { const k = new THREE.Color(c); return [k.r + 2, k.g + 2, k.b + 2]; };

const uTime = { value: 0 };

/**
 * Pacers: instances that walk (or sail) back and forth between two points.
 * aA: one end (x, height, z) and a phase; aB: the other end and the speed (m/s); aTint: the instance's colour.
 */
const pacerVertex = /* glsl */ `
  attribute vec4 aA, aB;
  attribute vec3 aTint;
  uniform float uTime, uBob;
  ${TONE_GLSL}
  varying vec3 vC;
  void main() {
    vec3 c = color;
    c = c.r > 1.5 ? c - 2.0 : c * aTint;
    vec3 d = aB.xyz - aA.xyz;
    float len = max(1.0, length(d.xz));
    float s = fract(uTime * aB.w / (2.0 * len) + aA.w);
    float u = 1.0 - abs(2.0 * s - 1.0); // there and back
    vec2 dir = d.xz / len * (s < 0.5 ? 1.0 : -1.0);
    vec3 at = mix(aA.xyz, aB.xyz, u);
    // Ease the turn at each end: slow down, swing round.
    float cs = dir.x, sn = -dir.y;
    vec3 q = vec3(position.x * cs + position.z * sn, position.y, -position.x * sn + position.z * cs);
    vec3 n = vec3(normal.x * cs + normal.z * sn, normal.y, -normal.x * sn + normal.z * cs);
    q.y += uBob * abs(sin(uTime * aB.w * 3.3 + aA.w * 40.0)); // a step in the walk, a bob on the water
    vC = mute(c * toneFor(n));
    gl_Position = projectionMatrix * viewMatrix * vec4(q + at, 1.0);
  }`;

/** Smoke: aA is the chimney top and a phase; each puff rises, drifts with the wind, swells and thins away. */
const smokeVertex = /* glsl */ `
  attribute vec4 aA;
  uniform float uTime;
  uniform vec2 uWind;
  ${TONE_GLSL}
  varying vec3 vC;
  void main() {
    float t = fract(uTime / 9.0 + aA.w);
    float size = (1.0 + 4.2 * t) * (1.0 - smoothstep(0.75, 1.0, t)) * smoothstep(0.0, 0.06, t);
    vec3 at = aA.xyz + vec3(uWind.x * t * 60.0, 30.0 * sqrt(t), uWind.y * t * 60.0);
    vec3 shade = mix(vec3(0.9, 0.89, 0.87), vec3(0.72, 0.73, 0.76), t);
    vC = mute(shade * toneFor(normal));
    gl_Position = projectionMatrix * viewMatrix * vec4(position * size + at, 1.0);
  }`;

const fragment = /* glsl */ `varying vec3 vC; void main() { gl_FragColor = vec4(vC, 1.0); }`;

/** A person 1.75 m tall facing +x: legs, a shirt in the instance's colour, a head. */
function personGeometry(): THREE.BufferGeometry {
  const m = new MeshBuilder();
  const legs = own('#3d4250'), skin = own('#d9a582');
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, c: RGB | string) => {
    const p = [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]];
    m.quad(p[4], p[7], p[6], p[5], c as RGB); // top
    m.quad(p[4], p[5], p[1], p[0], c as RGB); m.quad(p[5], p[6], p[2], p[1], c as RGB);
    m.quad(p[6], p[7], p[3], p[2], c as RGB); m.quad(p[7], p[4], p[0], p[3], c as RGB);
  };
  box(-0.13, 0.13, 0, 0.85, -0.2, 0.2, legs);
  box(-0.16, 0.16, 0.85, 1.48, -0.25, 0.25, [1, 1, 1]);
  box(-0.12, 0.12, 1.5, 1.76, -0.12, 0.12, skin);
  return m.build();
}

/** A small motor launch about 9 m long facing +x: hull in the instance's colour, a white cabin, a wake behind. */
function boatGeometry(): THREE.BufferGeometry {
  const m = new MeshBuilder();
  const hull: RGB = [1, 1, 1], cabin = own('#f2f0ea'), glass = own('#3b5068'), wake = own('#eef8fc');
  const L = 4.5, W = 1.5, H = 1.1;
  // Hull: a box with a pointed bow.
  const s = [[-L, 0, -W], [L - 2, 0, -W], [L, 0, 0], [L - 2, 0, W], [-L, 0, W]];
  const top = s.map(([x, , z]) => [x, H, z]);
  for (let i = 0; i < s.length; i++) { const j = (i + 1) % s.length; m.quad(s[i], top[i], top[j], s[j], hull); }
  for (let i = 1; i < top.length - 1; i++) m.tri(top[0], top[i + 1], top[i], own('#efe6d2'));
  // Cabin.
  const c0 = -2.6, c1 = 1, cw = 1.1, ch = H + 1.3;
  const cb = [[c0, H, -cw], [c1, H, -cw], [c1, H, cw], [c0, H, cw]], ct = cb.map(([x, , z]) => [x, ch, z]);
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; m.quad(cb[i], ct[i], ct[j], cb[j], i === 1 ? glass : cabin); }
  m.quad(ct[0], ct[3], ct[2], ct[1], cabin);
  // Wake: a pale vee on the water behind the stern.
  m.tri([-L, 0.05, -W * 0.9], [-L - 16, 0.05, -W * 3.2], [-L - 4, 0.05, 0], wake, [0, 1, 0]);
  m.tri([-L, 0.05, W * 0.9], [-L - 4, 0.05, 0], [-L - 16, 0.05, W * 3.2], wake, [0, 1, 0]);
  m.tri([L, 0.05, -W * 0.6], [L - 3, 0.05, -W * 1.8], [L + 0.6, 0.05, 0], wake, [0, 1, 0]);
  m.tri([L, 0.05, W * 0.6], [L + 0.6, 0.05, 0], [L - 3, 0.05, W * 1.8], wake, [0, 1, 0]);
  return m.build();
}

const SHIRTS = ['#c94f43', '#3f6fb5', '#e8c547', '#4f9a5c', '#f2f0ea', '#8a5aa8', '#e0874a', '#2f3440', '#5fb4c4', '#d46f9a'];
const HULLS = ['#f4f2ec', '#c8443a', '#2f5fa8', '#f4f2ec', '#2f8a5b', '#e3a02c', '#3a3f48'];
/** Size of the patches of town whose homes and jobs set how many people are out walking. */
const PEOPLE_CELL = 120;

/** Seeded random numbers (stable, so people stay put when an unrelated road changes). */
const rng = (seed: number) => { let s = (seed * 2654435761) >>> 0 || 1; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); };

class Pacers {
  readonly mesh: THREE.Mesh;
  private geo = new THREE.InstancedBufferGeometry();

  constructor(shape: THREE.BufferGeometry, bob: number) {
    for (const [k, a] of Object.entries(shape.attributes)) this.geo.setAttribute(k, a);
    const mat = new THREE.ShaderMaterial({ vertexShader: pacerVertex, fragmentShader: fragment, uniforms: { ...LOOK, uTime, uBob: { value: bob } }, vertexColors: true });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.set([]);
  }

  /** a: x, h, z, phase; b: x, h, z, speed; tint: colour (11 numbers per pacer). */
  set(rows: number[]): void {
    const n = rows.length / 11, A = new Float32Array(Math.max(1, n) * 4), B = new Float32Array(Math.max(1, n) * 4), T = new Float32Array(Math.max(1, n) * 3);
    for (let i = 0; i < n; i++) {
      const r = i * 11;
      for (let k = 0; k < 4; k++) { A[i * 4 + k] = rows[r + k]; B[i * 4 + k] = rows[r + 4 + k]; }
      for (let k = 0; k < 3; k++) T[i * 3 + k] = rows[r + 8 + k];
    }
    this.geo.setAttribute('aA', new THREE.InstancedBufferAttribute(A, 4));
    this.geo.setAttribute('aB', new THREE.InstancedBufferAttribute(B, 4));
    this.geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(T, 3));
    this.geo.instanceCount = n;
    (this.geo as unknown as { _maxInstanceCount?: number })._maxInstanceCount = Math.max(1, n);
  }
}

export class Life {
  readonly group = new THREE.Group();
  private people = new Pacers(personGeometry(), 0.07);
  private boats = new Pacers(boatGeometry(), 0.12);
  private smokeGeo = new THREE.InstancedBufferGeometry();
  private smoke: THREE.Mesh;
  private seenTerrain = -1;
  private wind = { value: new THREE.Vector2(0.8, 0.35).normalize() };

  constructor() {
    const puff = new THREE.IcosahedronGeometry(1, 0);
    for (const [k, a] of Object.entries(puff.attributes)) this.smokeGeo.setAttribute(k, a);
    this.smokeGeo.setAttribute('aA', new THREE.InstancedBufferAttribute(new Float32Array(4), 4));
    this.smokeGeo.instanceCount = 0;
    this.smoke = new THREE.Mesh(this.smokeGeo, new THREE.ShaderMaterial({ vertexShader: smokeVertex, fragmentShader: fragment, uniforms: { ...LOOK, uTime, uWind: this.wind } }));
    this.smoke.frustumCulled = false;
    this.group.add(this.people.mesh, this.boats.mesh, this.smoke);
  }

  /** Walkers on the sidewalks and smoke from the chimneys (call when roads or buildings change). */
  update(net: NetSnapshot, buildings: Iterable<Building>, log?: RoadNetwork): void {
    if (this.seenTerrain !== terrainVersion) this.updateWater();
    // How busy each patch of town is: homes and jobs per cell.
    const busy = new Map<number, number>();
    const cell = (x: number, y: number) => Math.floor((y + MAP_HALF) / PEOPLE_CELL) * 1000 + Math.floor((x + MAP_HALF) / PEOPLE_CELL);
    const stacks: number[] = [];
    for (const b of buildings) {
      const p = localPoint(b, 0, b.d / 2), k = cell(p.x, p.y);
      busy.set(k, (busy.get(k) ?? 0) + b.households + b.jobs);
      if (b.kind === 'factory' || b.kind === 'power') {
        for (const k of b.blocks) {
          if (!k.plain || k.w > 5 || k.d > 5 || k.h < 20) continue; // a chimney
          const q = localPoint(b, k.u, k.v);
          for (let j = 0; j < 9; j++) stacks.push(q.x, (k.y0 ?? 0) + k.h + 0.5, -q.y, (j + (b.id % 7) * 0.13) / 9);
        }
      }
      if (b.kind === 'datacenter') { // steam off the cooling towers (see datacenterLayout)
        for (const k of b.blocks) {
          if (k.w !== 12 || k.h !== 13) continue;
          const q = localPoint(b, k.u, k.v);
          for (let j = 0; j < 6; j++) stacks.push(q.x, k.h + 1.8, -q.y, (j + k.u * 0.05) / 6);
        }
      }
    }
    const people: number[] = [];
    samplesFor(log);
    const idx = indexNet(net);
    for (const s of net.segs) {
      const t = ROAD_TYPES[s.type];
      if (!t.access || s.tunnel) continue;
      const road = roadSamples(idx, s), { pts, width } = road;
      if (pts.some((p) => p.h > 1) || pts.length < 4) continue;
      const mid = pts[pts.length >> 1], crowd = busy.get(cell(mid.x, mid.y)) ?? 0;
      // (the same road in as busy a patch: the same people)
      if (road.people?.crowd === crowd) { for (const v of road.people.rows) people.push(v); continue; }
      const rows: number[] = [];
      road.people = { crowd, rows };
      const r = rng(s.id), hw = width / 2;
      // Someone every hundred metres or so of quiet street, crowds where the blocks are full of homes and jobs.
      let total = 0;
      for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      const n = Math.min(60, Math.floor((total / 40) * Math.min(14, 0.4 + Math.sqrt(crowd) / 4) + r()));
      for (let k = 0; k < n; k++) {
        const side = r() < 0.5 ? 1 : -1, off = side * (hw + 0.5 + r() * 0.8);
        const span = Math.max(3, Math.min(pts.length - 1, Math.round((12 + r() * 30) / 3)));
        const i0 = Math.floor(r() * Math.max(1, pts.length - span)), i1 = Math.min(pts.length - 1, i0 + span);
        const a = pts[i0], b = pts[i1];
        // A straight walk between two points of the curve, kept on the sidewalk by taking the offset at each end.
        const c = new THREE.Color(SHIRTS[(r() * SHIRTS.length) | 0]);
        rows.push(a.x + a.ty * off, a.h + 0.12, -(a.y - a.tx * off), r(), b.x + b.ty * off, b.h + 0.12, -(b.y - b.tx * off), 1.1 + r() * 0.5, c.r, c.g, c.b);
      }
      for (const v of rows) people.push(v);
    }
    this.people.set(people);
    const n = stacks.length / 4;
    this.smokeGeo.setAttribute('aA', new THREE.InstancedBufferAttribute(Float32Array.from(stacks.length ? stacks : [0, 0, 0, 0]), 4));
    this.smokeGeo.instanceCount = n;
    (this.smokeGeo as unknown as { _maxInstanceCount?: number })._maxInstanceCount = Math.max(1, n);
  }

  /** Boats on the open water (call when the shoreline changes). */
  updateWater(): void {
    this.seenTerrain = terrainVersion;
    const boats: number[] = [];
    const r = rng(7);
    const deep = (x: number, y: number) => coarseDepth(x, y) > 4; // (the coarse copy: looking over the whole map works out none of its tiles)
    // Candidate spots on a coarse grid, in shuffled order.
    const spots: [number, number][] = [];
    for (let y = -MAP_HALF + 40; y < MAP_HALF; y += 90) for (let x = -MAP_HALF + 40; x < MAP_HALF; x += 90) if (deep(x, y)) spots.push([x, y]);
    for (let i = spots.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [spots[i], spots[j]] = [spots[j], spots[i]]; }
    // Rivers and lakes first, where they run through town; the open sea gets a few.
    const open = new Map(spots.map((p) => [p, coarseDepth(p[0], p[1]) > 25 ? 1 : 0]));
    const sea = (p: [number, number]) => open.get(p)!;
    spots.sort((a, b) => sea(a) - sea(b));
    const inland = spots.filter((p) => !sea(p)).length;
    const want = Math.min(48, Math.ceil(inland / 4) + 6);
    for (const [x, y] of spots) {
      if (boats.length / 11 >= want) break;
      // The longest clear run of water through this spot, in one of eight directions.
      let best = { len: 0, a: [0, 0], b: [0, 0] };
      const a0 = r() * Math.PI;
      for (let k = 0; k < 8; k++) {
        const ang = a0 + (k * Math.PI) / 8, dx = Math.cos(ang), dy = Math.sin(ang);
        let fwd = 0, back = 0;
        while (fwd < 500 && deep(x + dx * (fwd + 10), y + dy * (fwd + 10))) fwd += 10;
        while (back < 500 && deep(x - dx * (back + 10), y - dy * (back + 10))) back += 10;
        if (fwd + back > best.len) best = { len: fwd + back, a: [x - dx * back, y - dy * back], b: [x + dx * fwd, y + dy * fwd] };
      }
      if (best.len < 120) continue;
      const c = new THREE.Color(HULLS[(r() * HULLS.length) | 0]);
      boats.push(best.a[0], 0.05, -best.a[1], r(), best.b[0], 0.05, -best.b[1], 3 + r() * 4, c.r, c.g, c.b);
    }
    this.boats.set(boats);
  }

  /** Per frame: advance the time while the game runs; people only show near enough to see. */
  frame(dtMs: number, running: boolean, zoom: number): void {
    if (running) uTime.value += Math.min(0.1, dtMs / 1000);
    this.people.mesh.visible = zoom < 320;
    this.boats.mesh.visible = zoom < 1400;
    this.smoke.visible = zoom < 1400;
  }
}
