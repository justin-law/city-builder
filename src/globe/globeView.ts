import * as THREE from 'three';
import type { LatLon } from '../world/geo';
import type { GlobeCity } from './cityIndex';
import earth2048 from './earth-2048.jpg';
import earth4096 from './earth-4096.jpg';
import { WATER } from '../lowres/colours';
import { loadGroundWorld } from '../render/groundWorld';
import { GROUND_WORLD_GLSL, GROUND_WORLD_UNIFORMS } from '../render/toon';
import type { LowRes } from '../lowres/lowRes';
import type { Overviews } from '../lowres/farRoads';
import { GlobeReal } from './globeReal';
import { GlobeRoads } from './globeRoads';
import { GlobeTiles } from './globeTiles';
import { biggestFirst, globeLabelBudget, labelScale, labelStep, labelWidth, pickLabels } from '../world/settlements';
import { drawnUnder, flatFrame, flatness, grabbed, onGlobe, screenToGround, screenUp, altForHalfHeight, DOT_PX, fitAlt, carriedHeading, flyMs, flyPose, fromSphere, keptOffPole, nearestTurn, turnBetween, turnedAbout, onNearSide, pickTarget, radPerPixel, toSphere, type FlatFrame, type Pose, type Target, type Vec3 } from './globeMath';
import { FLAT_GLSL, FLAT_UNIFORMS, setFlat } from './globeFlat';
import { wheelZoomFactor } from '../input/wheelZoom';

export const FOV = 40;
/** The lowest the player can take the camera, in Earth radii (the picture is too soft below this). */
const MIN_ALT = 0.22;
/** How often the names are chosen again while the Earth turns: moving those shown is every frame. */
const PICK_MS = 150;
/** Beyond this many places, the rest are smaller dots: only the biggest stand out from far off. */
const BIG_DOTS = 30;
const STARS = 280;
/** How far two fingers twist (radians) before it turns the view. */
const TWIST_FROM = 0.14;
const COARSE = () => matchMedia('(pointer: coarse)').matches;

const EARTH_VERT = /* glsl */ `
  varying vec2 vUv; varying float vFace;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vFace = dot(normalize(normalMatrix * normal), normalize(-mv.xyz));
    gl_Position = projectionMatrix * mv;
  }`;
// (the picture's colours go to the screen as they are: no colour-space sums for a plain picture)
// (or, once it has come, the Earth's own ground in the map's colours, with the sea: render/toon.ts GROUND_WORLD_GLSL)
const EARTH_FRAG = /* glsl */ `
  uniform sampler2D tMap; uniform vec3 uSea; varying vec2 vUv; varying float vFace;
  ${GROUND_WORLD_GLSL}
  void main() {
    float rim = 1.0 - clamp(vFace, 0.0, 1.0), rim3 = rim * rim * rim;
    vec3 c = texture2D(tMap, vUv).rgb;
    if (uGroundWorldOn > 0.5) { float land; vec3 g = groundFar(vUv, land); c = pow(mix(uSea, g, clamp(land, 0.0, 1.0)), vec3(1.0 / 2.2)); }
    c *= 1.06 - 0.3 * rim3;
    gl_FragColor = vec4(mix(c, vec3(0.45, 0.68, 0.98), rim3 * 0.55), 1.0);
  }`;
/** The globe's step for one mouse-wheel notch (100 px): what it always was, exp(100 × 0.0012). */
const GLOBE_NOTCH = Math.exp(0.12);

const GLOW_VERT = /* glsl */ `
  varying float vFace;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vFace = dot(normalize(normalMatrix * normal), normalize(mv.xyz));
    gl_Position = projectionMatrix * mv;
  }`;
const GLOW_FRAG = /* glsl */ `
  varying float vFace;
  void main() { float a = clamp(vFace / 0.42, 0.0, 1.0); gl_FragColor = vec4(0.42, 0.66, 1.0, a * a * a * 0.75); }`;
// Dots and stars in one draw: a dot has a white rim (aRim 1), a star is a soft speck.
const DOT_VERT = /* glsl */ `
  attribute float aSize; attribute vec3 aColor; attribute float aRim;
  uniform float uDpr; varying vec3 vColor; varying float vRim;
  ${FLAT_GLSL}
  void main() {
    vColor = aColor; vRim = aRim; gl_PointSize = aSize * uDpr;
    // (a place's dot is on the ground, drawn where the ground there is drawn; the stars are only sky)
    vec4 mv = modelViewMatrix * vec4(aRim > 0.5 ? onGlobe(position) : position, 1.0);
    // (a dot is flat and the ground is round: off the middle of the view, the ground would cut it. Drawn a little nearer along its own line of sight, it stays where it is on screen.)
    if (aRim > 0.5) mv.xyz += normalize(-mv.xyz) * 0.06;
    gl_Position = projectionMatrix * mv;
    // (and round the far side it is not drawn at all, as its name isn't: nearer, the Earth would no longer hide it)
    if (aRim > 0.5 && dot(position, cameraPosition) <= 1.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }`;
const DOT_FRAG = /* glsl */ `
  varying vec3 vColor; varying float vRim;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    vec3 c = mix(vColor, vec3(1.0), vRim * smoothstep(0.58, 0.72, d));
    gl_FragColor = vec4(c, mix(1.0 - d * d, 1.0, vRim) * smoothstep(1.0, 0.86, d));
  }`;

export interface GlobeOptions {
  cities: GlobeCity[];
  /** Which dot is the city being played (drawn in its own colour). */
  current?: string;
  /** Where to look first, and from how high (default: the whole Earth). */
  center: LatLon;
  alt?: number;
  /** A dot was tapped. */
  onPick?: (c: GlobeCity) => void;
  /** How low the camera may go; going lower than that is coming down there (`onLand`), if there is an onLand. */
  landAt?: number;
  /** The player has zoomed all the way in on a place. */
  onLand?: (at: LatLon) => void;
  /**
   * Zooming in below `nearBelow`, towards `at` (what is under the pointer or the fingers, else the middle): the place is very likely
   * where the player is coming down, so its city can be on its way before they get there.
   */
  onNear?: (at: LatLon, alt: number) => void;
  nearBelow?: number;
  /** Below this height the Earth is drawn flat, as the map draws it, coming round to the sphere going up (see globeMath.ts onGlobe). Absent: always round. */
  flatBelow?: number;
  /** Which way is up on screen to begin with, radians clockwise from north: the way the street was facing. */
  heading?: number;
  /** The low-resolution world, drawn on the sphere in the map's colours; `post` the uniforms of the map's final pass. */
  tiles?: { low: LowRes; post: Record<string, { value: unknown }>; overviews?: Overviews };
}

/**
 * The Earth's picture, decoded and turned the right way up away from this page's thread where the browser can (as three's GLTFLoader
 * decides: not Safari, nor an old Firefox): as a plain image, the first frame that draws it stops the page for a quarter of a second.
 */
function loadEarth(url: string): Promise<THREE.Texture> {
  const ua = navigator.userAgent, firefox = /Firefox\/(\d+)\./.exec(ua);
  if (typeof createImageBitmap === 'undefined' || /^((?!chrome|android).)*safari/i.test(ua) || (firefox && Number(firefox[1]) < 98)) return new THREE.TextureLoader().loadAsync(url);
  return new THREE.ImageBitmapLoader().setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none' }).loadAsync(url).then((bitmap) => {
    const t = new THREE.Texture(bitmap);
    t.flipY = false; // (done already, by the options: WebGL ignores it for a bitmap)
    t.needsUpdate = true;
    t.addEventListener('dispose', () => bitmap.close());
    return t;
  });
}

/** The places' dots (biggest first, `current` in its own colour) and then the stars, for one draw. */
function dotsOf(cities: GlobeCity[], current: string | undefined): THREE.BufferGeometry {
  const n = cities.length, pos = new Float32Array((n + STARS) * 3), size = new Float32Array(n + STARS), color = new Float32Array((n + STARS) * 3), rim = new Float32Array(n + STARS);
  // (as they are, like the picture: no colour-space sums in these shaders)
  const gold = new THREE.Color().setRGB(1, 0.77, 0.24, THREE.LinearSRGBColorSpace), here = new THREE.Color().setRGB(0.25, 0.61, 1, THREE.LinearSRGBColorSpace), c = new THREE.Color();
  cities.forEach((city, i) => {
    pos.set(toSphere(city.at), i * 3);
    size[i] = i < BIG_DOTS ? DOT_PX : DOT_PX * 0.6;
    (city.id === current ? here : gold).toArray(color, i * 3);
    rim[i] = 1;
  });
  for (let i = n; i < n + STARS; i++) {
    // (evenly over the sky, the same stars every time)
    const y = 1 - (2 * (i - n + 0.5)) / STARS, a = (i - n) * 2.399963, r = Math.sqrt(1 - y * y), d = 60;
    pos.set([Math.cos(a) * r * d, y * d, Math.sin(a) * r * d], i * 3);
    const b = 0.35 + 0.6 * ((i * 7919) % 97) / 97;
    size[i] = 1 + 1.6 * ((i * 104729) % 89) / 89;
    c.setRGB(b, b, Math.min(1, b * 1.1), THREE.LinearSRGBColorSpace).toArray(color, i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
  geo.setAttribute('aRim', new THREE.BufferAttribute(rim, 1));
  return geo;
}

/**
 * The Earth: a textured sphere with its own renderer, scene and perspective camera, nothing shared with the city's
 * View. It draws only when something moves (kick): at rest it costs nothing, and dispose() gives back all its GPU memory.
 */
export class GlobeView {
  readonly renderer: THREE.WebGLRenderer;
  /** The picture has arrived. */
  readonly ready: Promise<void>;
  /** The whole Earth in view, for this screen's shape. */
  overview = 2;
  /** Frames drawn, and how long the sums and draw calls took on the main thread (ms): for measuring. */
  stats = { frames: 0, ms: 0, calls: 0, triangles: 0 };
  /** Which way is up on screen now, radians clockwise from north. */
  get facing(): number { return this.heading; }
  /** How high the camera is now. */
  get height(): number { return this.pose.alt; }
  /** How low the camera may go. */
  get lowest(): number { return this.o.landAt ?? MIN_ALT; }
  /** Stop answering drags and taps (during a flight). */
  locked = false;

  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(FOV, 1, 0.02, 200);
  private pose: Pose;
  private dpr: number;
  private tex: THREE.Texture | null = null;
  private disposables: { dispose(): void }[] = [];
  /** The names on the Earth now: each a page element moved every frame, so few of them, used again as the names change. */
  private labels: { el: HTMLButtonElement; city: GlobeCity | null; dir: Vec3 }[] = [];
  private layer = document.createElement('div');
  /** Every place's direction, in the order of `cities` (biggest first). */
  private dirs: Vec3[] = [];
  private index = new Map<GlobeCity, number>();
  private pickedAt = 0;
  private pickSoon = false;
  private phone = false;
  private w = 1;
  private h = 1;
  private dead = false;
  /** Put away (park): tiles arriving and the like draw nothing until it is out again. */
  private parked = false;
  /** The shaders are still compiling: nothing is drawn until they have (then it draws). */
  private warming = false;
  /** Stand-in materials for the layers, compiled at the start (see the constructor). */
  private primers: THREE.Material[] = [];
  private scheduled = false;
  private flight: { from: Pose; to: Pose; t0: number; ms: number; heading0: number; done: () => void } | null = null;
  private pointers = new Map<number, { x: number; y: number }>();
  private press: { x: number; y: number; t: number; moved: boolean; touch: boolean } | null = null;
  private pinch = 0;
  /** Two fingers' middle and angle a moment ago; how far they have twisted before that counts as turning the view; and whether it has. */
  private fingers = { x: 0, y: 0, angle: 0, twist: 0, turning: false };
  /** The point of the Earth a finger has hold of (null: it started past the edge of the disc). */
  private held: Vec3 | null = null;
  /** Which way is up on screen (radians clockwise from north): eases back to north on a flight out. */
  private heading = 0;
  /** How the Earth is still turning after a flick: about this axis, at this many radians a millisecond. */
  private spin: { axis: Vec3; rate: number; at: number } = { axis: [0, 1, 0], rate: 0, at: 0 };
  private resizer: ResizeObserver;
  private dots!: THREE.Points;
  world: GlobeTiles | null = null;
  private roads: GlobeRoads | null = null;
  real: GlobeReal | null = null;

  constructor(private host: HTMLElement, private o: GlobeOptions) {
    const coarse = COARSE();
    this.phone = coarse;
    o.cities = [...o.cities].sort(biggestFirst);
    this.dirs = o.cities.map((c) => toSphere(c.at));
    this.index = new Map(o.cities.map((c, k) => [c, k]));
    // At most twice the screen's size, one and a half on a phone; edges smoothed by the hardware only on a big screen.
    this.dpr = Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 2);
    this.renderer = new THREE.WebGLRenderer({ antialias: !coarse, powerPreference: 'high-performance' });
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setClearColor('#050a18');
    const canvas = this.renderer.domElement;
    canvas.className = 'gl-canvas';
    host.appendChild(canvas);
    this.layer.className = 'gl-labels';
    host.appendChild(this.layer);
    this.pose = { dir: toSphere(o.center), alt: o.alt ?? 2 };
    this.heading = o.heading ?? 0;

    // Earth: 64 x 32 is round enough at this size (2 triangles a square: 4,000 in all).
    const uniforms = { tMap: { value: null as THREE.Texture | null }, uSea: { value: WATER }, ...GROUND_WORLD_UNIFORMS };
    void loadGroundWorld().then((ok) => { if (ok && !this.dead) this.kick(); });
    const sphere = new THREE.SphereGeometry(1, 64, 32), mat = new THREE.ShaderMaterial({ uniforms, vertexShader: EARTH_VERT, fragmentShader: EARTH_FRAG });
    this.scene.add(new THREE.Mesh(sphere, mat));
    if (o.tiles) this.world = new GlobeTiles(this.scene, o.tiles.low, o.tiles.post, () => this.kick(), Math.min(4, this.renderer.capabilities.getMaxAnisotropy()));
    if (o.tiles?.overviews) {
      this.roads = new GlobeRoads(this.scene, o.tiles.overviews, o.tiles.post, () => this.kick());
      const tiles = this.world!;
      this.real = new GlobeReal(this.scene, o.tiles.overviews, o.tiles.post, () => tiles.resolution, () => this.kick(), Math.min(4, this.renderer.capabilities.getMaxAnisotropy()));
      this.real.onBoxes = (b) => tiles.setReal(b);
    }
    const big = !coarse && this.renderer.capabilities.maxTextureSize >= 4096;
    const picture = loadEarth(big ? earth4096 : earth2048).then((t) => {
      if (this.dead) { t.dispose(); return; }
      t.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
      this.tex = t;
      uniforms.tMap.value = t;
      this.world?.setEarth(t);
      this.kick();
    });

    // The air round the edge: the far side of a slightly bigger ball, seen only outside the Earth's own disc.
    const airGeo = new THREE.SphereGeometry(1.1, 40, 20), air = new THREE.ShaderMaterial({ vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG, side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.scene.add(new THREE.Mesh(airGeo, air));

    // Dots and stars: one draw call whatever the number. The Earth's depth hides the dots round the far side.
    const dotMat = new THREE.ShaderMaterial({ uniforms: { uDpr: { value: this.dpr }, ...FLAT_UNIFORMS }, vertexShader: DOT_VERT, fragmentShader: DOT_FRAG, transparent: true, depthWrite: false });
    const dots = new THREE.Points(dotsOf(o.cities, o.current), dotMat);
    dots.frustumCulled = false;
    dots.renderOrder = 2;
    this.scene.add(dots);
    this.dots = dots;
    this.disposables.push(sphere, mat, airGeo, air, dotMat);


    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onCancel);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(host);
    this.resize();
    if (o.alt === undefined) this.pose = { dir: this.pose.dir, alt: this.overview };
    // (the shaders compile while the picture and the tiles come, on the graphics driver's own threads where it has them:
    // a frame drawn before then would stop this page for them, a third of a second on a fast computer)
    // (the layers' shaders too, though nothing of them has come yet: stand-in materials, kept, so their compiled programs are)
    this.primers = [...(this.world?.primers() ?? []), ...(this.real?.primers() ?? [])];
    // (shaped as the layers' own: positions and uv, no normals, or they would be other programs)
    const primed = new THREE.Scene(), plane = new THREE.BufferGeometry(), point = new THREE.BufferGeometry();
    plane.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    plane.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(6), 2));
    point.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
    for (const m of [...this.primers, ...(this.roads ? [this.roads.drawnWith] : [])]) primed.add(new THREE.Mesh(plane, m));
    // (the city marks are points)
    const marks = this.primers.at(-1);
    if (this.real && marks) primed.add(new THREE.Points(point, marks));
    this.warming = true;
    const warm = Promise.all([this.renderer.compileAsync(this.scene, this.camera), this.renderer.compileAsync(primed, this.camera)]).catch(() => undefined).then(() => {
      plane.dispose(); point.dispose();
      this.warming = false;
      this.kick();
    });
    this.ready = Promise.all([picture, warm]).then(() => undefined);
  }

  /**
   * Put away between visits (globeScreen.ts hides it): nothing moves or is drawn, but the drawing context, its compiled shaders
   * and its pictures are kept, so that the next time out to the Earth is quick. dispose() still gives everything back.
   */
  park(): void {
    this.flight = null;
    this.spin.at = 0;
    this.pointers.clear();
    this.press = null;
    this.held = null;
    this.pinch = 0;
    this.fingers.turning = false;
    this.locked = true;
    this.parked = true;
  }

  /** Out again, with these options: as a new view would start (the same `tiles` as before: those already made stay). */
  reuse(o: GlobeOptions): void {
    const cities = [...o.cities].sort(biggestFirst), same = cities.length === this.o.cities.length && o.current === this.o.current && cities.every((c, k) => { const was = this.o.cities[k]; return c.id === was.id && c.name === was.name && c.size === was.size && c.at.lat === was.at.lat && c.at.lon === was.at.lon; });
    this.o = { ...o, cities: same ? this.o.cities : cities };
    if (!same) {
      this.dots.geometry.dispose();
      this.dots.geometry = dotsOf(cities, o.current);
      this.dirs = cities.map((c) => toSphere(c.at));
      this.index = new Map(cities.map((c, k) => [c, k]));
    }
    for (const l of this.labels) { l.city = null; l.el.style.visibility = 'hidden'; }
    this.pickedAt = 0;
    this.pose = { dir: toSphere(o.center), alt: o.alt ?? 2 };
    this.heading = o.heading ?? 0;
    this.locked = false;
    this.parked = false;
    // (it was hidden: its size is the screen's again)
    this.resize();
    if (o.alt === undefined) this.pose = { dir: this.pose.dir, alt: this.overview };
    this.kick();
  }

  private resize(): void {
    this.w = Math.max(1, this.host.clientWidth);
    this.h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(this.w, this.h, false);
    this.camera.aspect = this.w / this.h;
    this.camera.updateProjectionMatrix();
    this.overview = fitAlt(FOV, this.camera.aspect);
    this.pose = { dir: this.pose.dir, alt: Math.min(this.pose.alt, this.overview * 1.5) };
    this.kick();
  }

  /** Draw on the next frame (and only then). */
  kick(): void {
    if (this.scheduled || this.dead || this.parked) return;
    this.scheduled = true;
    requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    this.scheduled = false;
    if (this.dead || this.warming) return;
    const t0 = performance.now();
    let more = false;
    const f = this.flight;
    if (f) {
      const t = Math.min(1, (now - f.t0) / f.ms);
      this.pose = flyPose(f.from, f.to, t);
      this.heading = f.heading0 * (1 - Math.min(1, t * 2));
      if (t >= 1) { this.pose = f.to; this.flight = null; f.done(); } else more = true;
    } else if (this.spin.at && !this.pointers.size) {
      const dt = Math.min(50, now - this.spin.at), k = Math.exp(-dt / 280);
      // (round a great circle: over the top of the Earth it carries on the same way, and stops if it runs into the pole)
      const limited = this.setMiddle(turnedAbout(this.pose.dir, this.spin.axis, this.spin.rate * dt));
      this.spin.rate *= k; this.spin.at = now;
      if (limited || this.spin.rate < 2e-5) this.spin.at = 0; else more = true;
    }
    this.draw();
    this.stats.ms += performance.now() - t0;
    if (more) this.kick();
  };

  /** Move the middle of the view this far north and east over the ground (radians), straight on along a great circle. */
  private turn(north: number, east: number): boolean {
    const d = this.pose.dir, a = Math.hypot(north, east);
    if (a < 1e-12) return false;
    const n: Vec3 = [-d[1] * d[0], 1 - d[1] * d[1], -d[1] * d[2]], nl = Math.hypot(n[0], n[1], n[2]) || 1, e: Vec3 = [d[2], 0, -d[0]], el = Math.hypot(e[0], e[2]) || 1;
    const t: Vec3 = [((n[0] / nl) * north + (e[0] / el) * east) / a, ((n[1] / nl) * north) / a, ((n[2] / nl) * north + (e[2] / el) * east) / a];
    return this.setMiddle([d[0] * Math.cos(a) + t[0] * Math.sin(a), d[1] * Math.cos(a) + t[1] * Math.sin(a), d[2] * Math.cos(a) + t[2] * Math.sin(a)]);
  }

  private draw(): void {
    const { dir, alt } = this.pose, d = 1 + alt;
    this.camera.position.set(dir[0] * d, dir[1] * d, dir[2] * d);
    this.camera.near = Math.max(0.001, alt * 0.5);
    this.camera.updateProjectionMatrix();
    // North up, turned by the heading: the street's way up, as it hands over.
    const up = screenUp(dir, this.heading);
    this.camera.up.set(up[0], up[1], up[2]);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();
    // (a dot is drawn a little towards the eye: from very low down that is behind it)
    this.dots.visible = alt > 0.1;
    // (how flat everything on the Earth is drawn from this height: all of it alike, the names too)
    this.flat = this.flatAt(alt);
    this.frameOf = flatFrame(dir);
    setFlat(this.frameOf, this.flat);
    this.world?.frame((sx, sy) => this.under(sx, sy), dir, alt, this.w, this.h, this.dpr);
    this.real?.frame(dir, alt, this.h, this.dpr, FOV);
    this.roads?.frame(alt, this.h, this.w, this.dpr, FOV);
    this.renderer.render(this.scene, this.camera);
    this.stats.frames++;
    this.stats.calls = this.renderer.info.render.calls;
    this.stats.triangles = this.renderer.info.render.triangles;
    this.drawLabels(dir, alt);
  }
  /** How flat the Earth was last drawn, about which middle. */
  private flat = 0;
  private frameOf: FlatFrame = flatFrame([1, 0, 0]);
  private flatAt(alt: number): number { return this.o.flatBelow ? flatness(alt, this.o.flatBelow) : 0; }

  /** Where a point on the Earth is on screen, drawn as the Earth was last drawn. */
  private project(at: Vec3): { x: number; y: number } {
    const p = onGlobe(at, this.frameOf, this.flat), v = GlobeView.spot.set(p[0], p[1], p[2]).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.w, y: ((1 - v.y) / 2) * this.h };
  }
  private static spot = new THREE.Vector3();

  /** The names beside the dots: the biggest first, as many as there is room for from here, none round the far side. */
  private drawLabels(dir: Vec3, alt: number): void {
    const now = performance.now();
    if (now - this.pickedAt >= PICK_MS) {
      this.pickedAt = now;
      const index = this.index;
      const chosen = pickLabels(this.o.cities, (c) => { const p = this.dirs[index.get(c)!]; return onNearSide(p, dir, alt) ? this.project(p) : null; }, globeLabelBudget(alt, this.phone), (c) => labelScale(labelStep(c.size ?? 0)));
      while (this.labels.length < chosen.length) {
        const el = document.createElement('button'), l = { el, city: null as GlobeCity | null, dir: [0, 0, 0] as Vec3 };
        el.type = 'button';
        // (buttons the keyboard can reach: a pointer goes through them to the canvas, see onUp)
        el.addEventListener('click', () => { if (!this.locked && l.city) this.o.onPick?.(l.city); });
        this.layer.appendChild(el);
        this.labels.push(l);
      }
      this.labels.forEach((l, k) => {
        const c = chosen[k]?.item ?? null;
        if (c === l.city) return;
        if (!c) { l.city = null; l.el.style.visibility = 'hidden'; return; }
        if (!l.city) l.el.style.visibility = '';
        l.city = c;
        l.dir = this.dirs[index.get(c)!];
        l.el.className = `gl-label gl-s${labelStep(c.size ?? 0)}${c.id === this.o.current ? ' here' : ''}`;
        l.el.textContent = c.name;
      });
    } else if (!this.pickSoon) {
      // (the Earth may stop before the next: the last look must be of where it stopped)
      this.pickSoon = true;
      setTimeout(() => { this.pickSoon = false; this.kick(); }, PICK_MS);
    }
    for (const l of this.labels) {
      if (!l.city) continue;
      const s = this.project(l.dir);
      l.el.style.transform = `translate3d(${s.x.toFixed(1)}px,${s.y.toFixed(1)}px,0)`;
    }
  }

  /** Where the dots are on screen now, for a tap. */
  private tapTargets(): (Target | null)[] {
    const { dir, alt } = this.pose, widths = new Map(this.labels.flatMap((l) => (l.city ? [[l.city, labelWidth(l.city.name) * labelScale(labelStep(l.city.size ?? 0))] as const] : [])));
    return this.o.cities.map((c, k) => {
      const p = this.dirs[k];
      if (!onNearSide(p, dir, alt)) return null;
      const t: Target = this.project(p), w = widths.get(c);
      if (w) t.labelW = w;
      return t;
    });
  }

  /** Resolves when the tiles of this view have come, or after `ms`. */
  async tilesIn(ms: number): Promise<void> {
    const t0 = performance.now();
    this.kick();
    await new Promise((r) => requestAnimationFrame(r));
    while (this.world?.missing && performance.now() - t0 < ms) { this.kick(); await new Promise((r) => requestAnimationFrame(r)); }
    this.kick();
  }

  /** Fly to this place at this height; resolves on arrival. */
  flyTo(to: LatLon, alt: number): Promise<void> {
    const dest: Pose = { dir: toSphere(to), alt };
    this.spin.at = 0;
    return new Promise((done) => {
      this.flight = { from: this.pose, to: dest, t0: performance.now(), ms: flyMs(this.pose, dest), heading0: nearestTurn(this.heading), done };
      this.kick();
    });
  }

  // ---- drag to turn, wheel or two fingers to zoom, tap a dot
  private onDown = (e: PointerEvent) => {
    if (this.locked) return;
    this.renderer.domElement.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.spin.at = 0;
    this.press = this.pointers.size === 1 ? { x: e.clientX, y: e.clientY, t: performance.now(), moved: false, touch: e.pointerType === 'touch' } : null;
    this.pinch = this.pointers.size === 2 ? this.spread() : 0;
    this.held = this.pointers.size === 1 ? this.under(e.clientX, e.clientY) : null;
    if (this.pointers.size === 2) this.fingers = { ...this.middle(), twist: 0, turning: false };
  };
  /** The point of the Earth drawn under a screen position, as the Earth is now (null: past the edge of the disc). */
  private under(sx: number, sy: number): Vec3 | null { return drawnUnder(sx, sy, this.w, this.h, this.pose.dir, this.pose.alt, this.heading, FOV, this.flatAt(this.pose.alt)); }
  /** Bring this point of the Earth under this screen position, as near as the sums get in a few goes (turning the middle also twists north a little). */
  /** (true: it ran into the limit by the pole, and the point can't be brought all the way) */
  private bring(held: Vec3, sx: number, sy: number): boolean {
    for (let i = 0; i < 3; i++) {
      const at = this.under(sx, sy);
      if (!at) return false;
      if (this.setMiddle(grabbed(this.pose.dir, at, held))) return true;
    }
    return false;
  }
  /** Move the middle of the view, never past the limit by a pole (true: it was held back), the screen's up going with it. */
  private setMiddle(dir: Vec3): boolean {
    const to = keptOffPole(this.pose.dir, dir);
    this.heading = carriedHeading(this.pose.dir, to.dir, this.heading);
    this.pose = { dir: to.dir, alt: this.pose.alt };
    return to.limited;
  }
  private middle(): { x: number; y: number; angle: number } {
    const [a, b] = [...this.pointers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, angle: Math.atan2(b.y - a.y, b.x - a.x) };
  }
  private spread(): number {
    const [a, b] = [...this.pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
  private onMove = (e: PointerEvent) => {
    const was = this.pointers.get(e.pointerId);
    if (!was || this.locked) return;
    const dx = e.clientX - was.x, dy = e.clientY - was.y, now = performance.now();
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      // The ground under the fingers stays under them, whatever they do: closer together or further apart, moved together, or twisted.
      const s = this.spread(), m = this.middle(), held = this.under(this.fingers.x, this.fingers.y);
      let da = m.angle - this.fingers.angle;
      da -= Math.round(da / (2 * Math.PI)) * 2 * Math.PI;
      const fg = this.fingers;
      fg.twist += da;
      // (a pinch is never quite straight: it takes a clear twist to start turning the view)
      if (!fg.turning && Math.abs(fg.twist) > TWIST_FROM) { fg.turning = true; da = fg.twist; }
      if (fg.turning) this.heading -= da; // (the ground turns with the fingers: what was screen-up goes the other way)
      this.fingers = { x: m.x, y: m.y, angle: m.angle, twist: fg.twist, turning: fg.turning };
      // (going out, the place stays in the middle and the Earth shrinks round it: as the wheel does, and so that a thumb low on the screen doesn't swing it away)
      const factor = this.pinch > 0 && s > 0 ? this.pinch / s : 1;
      if (factor < 1) this.setAlt(factor);
      this.pinch = s;
      if (held) this.bring(held, m.x, m.y);
      if (factor > 1) this.setAlt(factor);
      this.kick();
      if (factor < 1) this.nearing(held);
      this.landIfLow();
      return;
    }
    if (this.press && Math.hypot(e.clientX - this.press.x, e.clientY - this.press.y) > (this.press.touch ? 14 : 6)) this.press.moved = true;
    if (this.press && !this.press.moved) return;
    const k = radPerPixel(this.pose.alt, FOV, this.h), dt = Math.max(4, now - (this.spin.at || now - 16)), before = this.pose.dir;
    // The ground under the finger stays under it. Past the edge of the disc there is nothing to hold on to, so it goes by how far the finger went:
    // dragging right brings what is west of the middle towards it, and the screen's up may not be north.
    // (held back at the pole, the finger takes hold again where it is: going back the other way moves the Earth straight away)
    if (this.held && this.under(e.clientX, e.clientY)) { if (this.bring(this.held, e.clientX, e.clientY)) this.held = this.under(e.clientX, e.clientY); }
    else {
      const g = screenToGround(-dx, -dy, k, this.heading);
      this.turn(g.north, g.east);
      this.held = this.under(e.clientX, e.clientY);
    }
    const t = turnBetween(before, this.pose.dir);
    this.spin = { axis: t.axis, rate: t.angle / dt, at: now };
    this.kick();
  };
  private onUp = (e: PointerEvent) => {
    if (!this.pointers.delete(e.pointerId)) return;
    const p = this.press;
    if (this.pointers.size === 0 && !this.locked) {
      this.press = null;
      if (p && !p.moved && performance.now() - p.t < 600) {
        this.spin.at = 0;
        const hit = pickTarget(this.tapTargets(), e.clientX, e.clientY, p.touch ? 34 : 18); // (a finger is wide: a good way off still counts)
        if (hit >= 0) this.o.onPick?.(this.o.cities[hit]);
        return;
      }
      if (performance.now() - this.spin.at < 60 && this.spin.at) { this.spin.at = performance.now(); this.kick(); } else this.spin.at = 0;
    } else if (this.pointers.size === 1) { this.press = null; this.pinch = 0; this.spin.at = 0; }
  };
  private onCancel = (e: PointerEvent) => { this.pointers.delete(e.pointerId); this.press = null; this.pinch = 0; };
  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    if (!this.locked) this.zoom(wheelZoomFactor(e, GLOBE_NOTCH, this.h), e.clientX, e.clientY);
  };
  private zoom(factor: number, sx = this.w / 2, sy = this.h / 2): void {
    // In towards where the pointer is: the ground under it stays under it. (Past the edge of the disc there is none: straight in.)
    const held = this.o.onLand && factor < 1 ? this.under(sx, sy) : null;
    this.setAlt(factor);
    if (held) this.bring(held, sx, sy);
    this.kick();
    if (factor < 1) { this.nearing(held); this.landIfLow(); }
  }
  private nearing(focus: Vec3 | null): void {
    if (this.o.onNear && !this.locked && this.pose.alt < (this.o.nearBelow ?? 0)) this.o.onNear(fromSphere(focus ?? this.pose.dir), this.pose.alt);
  }
  private setAlt(factor: number): void {
    this.pose = { dir: this.pose.dir, alt: Math.max(this.o.landAt ?? MIN_ALT, Math.min(this.overview * 1.5, this.pose.alt * factor)) };
  }
  private landIfLow(): void {
    if (this.o.onLand && !this.locked && this.pose.alt <= (this.o.landAt ?? MIN_ALT) * 1.001) this.o.onLand(fromSphere(this.pose.dir));
  }

  /** Zoom out from the street starts at the street's own scale. */
  static altFor(halfHeight: number): number { return altForHalfHeight(halfHeight, FOV); }

  /** Give everything back: the textures, the buffers and the drawing context itself. */
  dispose(): void {
    this.dead = true;
    this.flight = null;
    this.resizer.disconnect();
    for (const d of this.disposables) d.dispose();
    this.dots.geometry.dispose();
    for (const m of this.primers) m.dispose();
    this.world?.dispose();
    this.roads?.dispose();
    this.real?.dispose();
    this.tex?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.layer.remove();
  }
}

/** Fetch the Earth's picture into the browser's cache ahead of the first time out, so that it needn't wait on the network then. */
export function prefetchEarth(): void {
  void fetch(COARSE() ? earth2048 : earth4096).then((r) => r.blob()).catch(() => undefined);
}
