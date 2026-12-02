import * as THREE from 'three';
import { MAP_HALF, onMapResize } from '../config';
import type { V2 } from '../net/geometry';
import { FramePace, streetScale } from './detail';
import { grassMaterial, LOOK, postMaterial, SKY, GRASS_UNIFORMS } from './toon';

/** 2:1 dimetric: the classic city-builder angle, where the camera starts (see View.tilt). */
const PITCH = THREE.MathUtils.degToRad(30);
/** How low and how high the camera can be tilted: from nearly along the street to steeply overhead. */
/** What is drawn from furthest out: the ground, and the low-resolution world on it. */
export const FAR_LAYER = 1;
/** As near straight down as a camera with an up can look. */
const PITCH_FLAT = THREE.MathUtils.degToRad(89.7);
export const PITCH_MIN = THREE.MathUtils.degToRad(12), PITCH_MAX = THREE.MathUtils.degToRad(60);

/**
 * Renderer, scene and an orthographic "SimCity" camera. Renders on demand:
 * call invalidate() when something changed; the loop skips idle frames.
 */
/** How much the picture costs to draw (see View.graphics). */
export type Graphics = 'high' | 'medium' | 'low';
export const GRAPHICS: Graphics[] = ['high', 'medium', 'low'];
/** Rendered pixels per screen pixel, each way, at Low. */
const LOW_SCALE = 0.75;
/** A phone or a tablet. */
const TOUCH = () => matchMedia('(pointer: coarse)').matches;
/** Street View on a phone: rendered pixels per screen pixel, each way, at most (see View.streetPace). */
const STREET_STEPS = [1, 1.5, 2];

/** Street View: the eye's field of view (degrees, up and down) and how far it sees (metres). */
const STREET_FOV = 70, STREET_FAR = 1400;
/**
 * Street View's near plane (m). With reversed depth the eye can see things half a metre off and still tell a window from its wall a
 * kilometre and more away. Without it (Safari, some phones' graphics) depth precision falls off with the square of the distance over
 * the near plane, so the near plane goes out to a metre: windows then hold steady out to about 750 m, past which the haze has them.
 */
const STREET_NEAR = 0.5, STREET_NEAR_FLAT = 1;
/** Street View: how far round the eye the city is loaded and drawn (see groundBounds). */
const STREET_REACH = 700;
/**
 * Where Street View stands and looks: a point on the ground (2D, y north), the eye's height above sea level (metres),
 * the way it faces (radians clockwise from north) and how far it looks up (radians, negative down).
 */
/**
 * The grass under everything, in squares of about 80 m: seen from the street, two triangles the size of the map lost
 * to the roads in the depth test on some graphics hardware (phones, at Low), the grass drawing over the road.
 */
const groundPlane = () => { const n = Math.min(128, Math.ceil((MAP_HALF * 2) / 80)); return new THREE.PlaneGeometry(MAP_HALF * 2, MAP_HALF * 2, n, n); };

export interface StreetEye { x: number; y: number; h: number; heading: number; look: number }
/** How much further out than the furthest zoom a player must push, without stopping, to leave the map (log of the factor: about seven wheel clicks). */
const PULL_OUT = Math.log(2.5);

export class View {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  /** The map camera: orthographic, looking down at `target` from `yaw` and `pitch`. */
  readonly ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 8000);
  /** Street View's camera: a person's eye, standing in the street (see `street`). */
  readonly eye = new THREE.PerspectiveCamera(STREET_FOV, 1, STREET_NEAR, STREET_FAR);
  /** Is the depth buffer reversed (1 near, 0 far: see the constructor)? The last pass reads depth accordingly. */
  readonly reversed: boolean;
  /** Standing in the street (Street View), or null for the map. Change it with enterStreet / setStreet / exitStreet. */
  street: StreetEye | null = null;
  /** Street View's field of view on a landscape screen (degrees up and down; the wheel zooms it). A portrait screen (a phone) widens it, to see as far to each side. */
  streetFov = STREET_FOV;
  /** The camera the picture is drawn with: the street's eye in Street View, the map's otherwise. */
  get camera(): THREE.OrthographicCamera | THREE.PerspectiveCamera {
    return this.street ? this.eye : this.ortho;
  }
  /** The map as it was before Street View, to go back to (the zoom; the map comes back centred where you stood). */
  private mapZoom = 260;
  target = { x: 0, y: 0 };
  /** Half the visible height, in metres. */
  zoom = 260;
  yaw = THREE.MathUtils.degToRad(45);
  /** The camera's angle above the ground (radians): lower is closer to street level. */
  get pitch(): number {
    if (!this.flatAt || this.zoom <= this.flatFrom) return this.chosenPitch;
    return this.chosenPitch + (PITCH_FLAT - this.chosenPitch) * THREE.MathUtils.smoothstep(this.zoom, this.flatFrom, this.flatAt);
  }
  set pitch(p: number) { this.chosenPitch = p; }
  private chosenPitch = PITCH;
  /** On the plane: between these zooms the view comes round to straight down, the way the globe looks. (0: never.) */
  flatFrom = 0;
  flatAt = 0;
  /** How steep the camera may go: the shared world goes all the way to looking straight down (its 2D view). */
  pitchMax = PITCH_MAX;
  private needsRender = true;
  private raycaster = new THREE.Raycaster();
  /**
   * How much the picture costs to draw. High renders at twice the screen's resolution (or more) and lets the
   * browser filter the picture down: smooth edges without MSAA. Medium draws one rendered pixel per screen pixel.
   * Low draws three for every four, with a plainer final pass (and main.ts leaves out the shadows and the
   * scenery that is only there for the look): for phones and slow graphics hardware.
   */
  graphics: Graphics = 'high';
  /** The level has changed (main.ts shows or hides what each level draws). */
  onGraphics?: (g: Graphics) => void;
  get sharp(): boolean { return this.graphics === 'high'; }
  private target_ = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  /** The final pass (its uniforms are the colour grade, haze and shadow tint; daylight.ts sets them). */
  readonly post = postMaterial();
  private postScene = new THREE.Scene();
  private postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private grass = grassMaterial();

  constructor(readonly host: HTMLElement) {
    // Reversed depth (where the browser has EXT_clip_control) into a float depth buffer: depth precision stays fine all the way out,
    // so Street View's distant windows (7 cm proud of their walls) no longer flicker through them as the view turns.
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', reversedDepthBuffer: true });
    this.reversed = this.renderer.capabilities.reversedDepthBuffer;
    // (without it, a nearer near plane is the help there is: see STREET_NEAR)
    this.eye.near = this.reversed ? STREET_NEAR : STREET_NEAR_FLAT;
    // (three reads back every shader's compile log to report errors, which stalls the frame it compiles in: development only)
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
    this.renderer.setPixelRatio(1);
    this.renderer.info.autoReset = false; // count both passes in the perf readout
    this.renderer.setClearColor(SKY);
    const canvas = this.renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    host.appendChild(canvas);

    // Lights stay for any standard materials; the toon shading ignores them.
    this.scene.add(new THREE.HemisphereLight('#f4f8ff', '#6d7a52', 1.6));
    const sun = new THREE.DirectionalLight('#fff3dc', 1.5);
    sun.position.set(400, 900, 250);
    this.scene.add(sun);

    this.target_.depthTexture = new THREE.DepthTexture(1, 1, THREE.FloatType);
    this.post.uniforms.uRev.value = this.reversed ? 1 : 0;
    this.post.uniforms.tColor.value = this.target_.texture;
    this.post.uniforms.tDepth.value = this.target_.depthTexture;
    this.postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.post));

    const ground = new THREE.Mesh(groundPlane(), this.grass);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.05;
    ground.renderOrder = -2; // first: tunnel cuttings punch holes in it (see holeMaterial)
    this.scene.add(ground);
    this.groundMesh = ground;
    // Another map: the ground is its size.
    onMapResize(() => { ground.geometry.dispose(); ground.geometry = groundPlane(); this.clampTarget(); this.invalidate(); });
    this.farGround = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this.grass);
    this.farGround.position.y = -0.06;
    this.farGround.renderOrder = -3;
    this.farGround.frustumCulled = false;
    this.farGround.visible = false;
    this.scene.add(this.farGround);

    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
  }

  invalidate(): void {
    this.needsRender = true;
  }

  resize(): void {
    // Sharp: two rendered pixels per screen pixel each way (more on dense displays), capped at about 9 million pixels.
    // (the size is read here, as the page lays out, and kept: read every frame, it made the browser lay out the whole page again whenever the panels had changed)
    this.hostW = this.host.clientWidth; this.hostH = this.host.clientHeight;
    const px = Math.max(1, this.hostW * this.hostH);
    let full = this.graphics === 'high' ? Math.max(1, Math.min(Math.max(2, window.devicePixelRatio || 1), Math.sqrt(9e6 / px))) : this.graphics === 'medium' ? 1 : LOW_SCALE;
    if (this.street && TOUCH()) full = Math.max(full, streetScale(window.devicePixelRatio, px, STREET_STEPS[this.streetStep])); // (at street level the picture is all close up: never below the level's own)
    const k = Math.min(full, [Infinity, 1, LOW_SCALE][this.resLevel]) * this.qualityScale; // (fewer pixels from further out: see setResolutionLevel)
    this.css = 1 / k;
    const w = Math.max(1, Math.round(this.hostW * k)), h = Math.max(1, Math.round(this.hostH * k));
    this.renderer.setSize(w, h, false);
    this.target_.setSize(w, h);
    this.post.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.post.uniforms.uPx.value = k;
    this.updateCamera();
    this.needsRender = true; // (a new size clears the picture, and in the street the camera doesn't ask for it again)
  }

  /** Street View on a phone: which of STREET_STEPS it is on. It starts on the middle one, and goes on from there as the phone proves itself or falls behind (see FramePace). */
  private streetStep = 1;
  private pace = new FramePace();
  private drewAt = 0;
  private paceFrom = 0;
  /** In the street on a phone that has shown it has power to spare: main.ts draws the full trees too. */
  get streetSpare(): boolean { return !!this.street && this.streetStep === STREET_STEPS.length - 1 && TOUCH(); }
  /** A picture was drawn, `frameMs` after the last frame came round: in Street View on a phone, step the resolution if the frames call for it. */
  streetPace(frameMs: number): void {
    const now = performance.now(), drawMs = now - this.drewAt;
    this.drewAt = now;
    if (!this.street || now < this.paceFrom || !TOUCH()) return;
    const step = Math.max(0, Math.min(STREET_STEPS.length - 1, this.streetStep + this.pace.add(frameMs, drawMs)));
    if (step === this.streetStep) return;
    this.streetStep = step;
    this.paceFrom = now + 1000;
    this.pace.restart();
    this.resize();
  }

  /** The size of the view on the page (CSS pixels), as of the last resize. */
  private hostW = 0;
  private hostH = 0;

  /** Screen (CSS) pixels per rendered pixel right now. */
  private css = 0.5;

  /** Automatic quality's share of the pixels, each way (see detail.ts QUALITY). */
  private qualityScale = 1;
  setQualityScale(k: number): void {
    if (k === this.qualityScale) return;
    this.qualityScale = k;
    this.resize();
  }

  /** How far the resolution is stepped down for the zoom (see detail.ts resolutionLevel): 0 none, 1 to one rendered pixel per screen pixel, 2 to three for every four. */
  resLevel = 0;
  /** Step the resolution down (or back up) as the camera moves out (or in); a resize only when the level changes. */
  setResolutionLevel(level: number): void {
    if (level === this.resLevel) return;
    this.resLevel = level;
    this.resize();
  }

  setGraphics(g: Graphics): void {
    this.graphics = g;
    // (Low: no soft shadow edges or corner shading in the last pass, which reads the picture ten times a pixel)
    if (g === 'low') this.post.defines.CHEAP = ''; else delete this.post.defines.CHEAP;
    this.post.needsUpdate = true;
    LOOK.uWallShade.value = g === 'low' ? 1 : 0; // (so the walls shade themselves instead, for a few sums a pixel)
    this.resize();
    this.onGraphics?.(g);
    this.invalidate();
  }

  /** The next level down (P, or the button in Settings): High, Medium, Low, and back to High. */
  nextGraphics(): Graphics {
    this.setGraphics(GRAPHICS[(GRAPHICS.indexOf(this.graphics) + 1) % GRAPHICS.length]);
    return this.graphics;
  }

  updateCamera(): void {
    const w = this.hostW || 1, h = this.hostH || 1;
    const aspect = w / h;
    if (this.street) { this.updateEye(aspect); return; }
    GRASS_UNIFORMS.uFlat.value = THREE.MathUtils.smoothstep((this.zoom * 2) / h, 3, 12);
    if (this.unbounded) {
      const across = this.zoom * Math.max(1, aspect) * 6 + 20000;
      this.farGround.position.x = this.target.x;
      this.farGround.position.z = -this.target.y;
      this.farGround.scale.set(across, 1, across);
    }
    const cam = this.ortho;
    if (this.groundOnlyFrom && this.zoom > this.groundOnlyFrom) cam.layers.set(FAR_LAYER); else cam.layers.set(0);
    cam.left = -this.zoom * aspect;
    cam.right = this.zoom * aspect;
    cam.top = this.zoom;
    cam.bottom = -this.zoom;
    // The camera stands back far enough to see the whole view, and the depth range is kept as tight as the
    // view allows: depth precision is what keeps thin layers (water bands, road markings) apart from far away.
    // (a lower camera sees further along the ground: the view runs zoom / sin(pitch) back)
    const reach = this.zoom * 0.875 / Math.sin(this.pitch) + 1200, d = reach + 600;
    cam.near = d - reach;
    cam.far = d + reach;
    cam.updateProjectionMatrix();
    // Snap the camera to whole rendered pixels, so panning shifts the picture
    // by exact pixels instead of re-sampling it (no shimmer).
    const mPx = (this.zoom * 2) / Math.max(1, this.target_.height);
    const mPxX = (cam.right - cam.left) / Math.max(1, this.target_.width); // can differ slightly from mPx after rounding
    const { rx, ry, fx, fy } = this.axes();
    const along = Math.round((this.target.x * rx + this.target.y * ry) / mPxX) * mPxX;
    this.onPixel?.(mPx * Math.max(1, 0.8 / this.css)); // lane lines stay about a screen pixel wide when supersampling
    const step = mPx / Math.sin(this.pitch), up = Math.round((this.target.x * fx + this.target.y * fy) / step) * step;
    const tx = rx * along + fx * up, tz = -(ry * along + fy * up);
    cam.position.set(tx + Math.sin(this.yaw) * Math.cos(this.pitch) * d, Math.sin(this.pitch) * d, tz + Math.cos(this.yaw) * Math.cos(this.pitch) * d);
    cam.lookAt(tx, 0, tz);
    // The corner-shading threshold tracks how many metres one rendered pixel covers.
    const u = this.post.uniforms;
    u.uPersp.value = 0;
    LOOK.uWinPush.value = 0;
    u.uRange.value = cam.far - cam.near;
    u.uEdge.value = Math.max(0.6 * Math.min(1, this.css), mPx * 1.2);
    u.uZoom.value = this.zoom;
    u.uDist.value = d - cam.near; // depth of the middle of the view
    this.needsRender = true;
  }

  /** Street View: put the eye where `street` says, and tell the last pass how to read a perspective depth. */
  private updateEye(aspect: number): void {
    const s = this.street!, cam = this.eye;
    cam.aspect = aspect;
    const wide = 1.4; // (as wide as on a landscape screen this shape, up to 100 degrees up and down)
    cam.fov = aspect >= wide ? this.streetFov : Math.min(100, (2 * Math.atan((Math.tan((this.streetFov * Math.PI) / 360) * wide) / aspect) * 180) / Math.PI);
    cam.updateProjectionMatrix();
    cam.position.set(s.x, s.h, -s.y);
    const c = Math.cos(s.look);
    cam.lookAt(s.x + Math.sin(s.heading) * c, s.h + Math.sin(s.look), -(s.y + Math.cos(s.heading) * c));
    const u = this.post.uniforms;
    u.uPersp.value = 1;
    // (with a plain depth buffer one step of depth at distance z is z * z / (near * 2^24): windows stand four steps proud of their walls)
    LOOK.uWinPush.value = this.reversed ? 0 : 4 / (cam.near * 2 ** 24);
    u.uNear.value = cam.near;
    u.uFar.value = cam.far;
    u.uRange.value = cam.far - cam.near;
    // (one rendered pixel covers more and more metres further off: the last pass scales the corner threshold by the depth)
    u.uEdge.value = (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))) / Math.max(1, this.target_.height) * 1.2;
    // Haze: none close by, thickening to the full amount at the far end of the view.
    u.uZoom.value = (STREET_FAR * 0.75) / 1.73;
    u.uDist.value = 0;
    this.onPixel?.(0.02);
    this.needsRender = true;
  }

  /**
   * Drop into the street at `s` (Street View). The map's zoom is kept, to come back to; the map's target follows the
   * eye (for the minimap, the address bar and what the server sends), and `zoom` stays close in, so that everything
   * is drawn in full detail while standing in the street.
   */
  enterStreet(s: StreetEye): void {
    if (!this.street) this.mapZoom = this.zoom;
    this.yawGoal = this.pitchGoal = null;
    this.street = { ...s };
    this.zoom = 25;
    this.target = { x: s.x, y: s.y };
    this.paceFrom = performance.now() + 1500; // (the first moments build what is round the eye: no measure of the phone)
    this.pace.restart();
    this.resize(); // (the camera, and on a phone more pixels: see streetScale)
  }

  /** Move or turn the eye in Street View. */
  setStreet(s: Partial<StreetEye>): void {
    if (!this.street) return;
    Object.assign(this.street, s);
    this.target = { x: this.street.x, y: this.street.y };
    this.updateCamera();
  }

  /** Back to the map, centred where the eye stood and facing the way it looked. */
  exitStreet(): void {
    const s = this.street;
    if (!s) return;
    this.street = null;
    this.target = { x: s.x, y: s.y };
    this.zoom = Math.min(this.mapZoom, 300);
    this.yaw = -s.heading; // (the map's screen-up is (-sin yaw, cos yaw) on the ground: the way the eye faced)
    this.clampTarget();
    this.resize(); // (the camera, and on a phone back to the map's pixels)
  }

  /** Metres of ground across one screen (CSS) pixel. (In Street View, close by: everything is drawn in full detail.) */
  get metresPerPixel(): number {
    if (this.street) return 0.05;
    return (this.zoom * 2) / (this.hostH || 1);
  }

  /** The patch of ground on screen, as a bounding box (2D, y north). (In Street View, the ground round the eye.) */
  groundBounds(zoom = this.zoom): { x0: number; x1: number; y0: number; y1: number } {
    const s = this.street;
    if (s) return { x0: s.x - STREET_REACH, x1: s.x + STREET_REACH, y0: s.y - STREET_REACH, y1: s.y + STREET_REACH };
    const aspect = (this.hostW || 1) / (this.hostH || 1);
    const { rx, ry, fx, fy } = this.axes();
    const a = zoom * aspect, b = zoom / Math.sin(this.pitch);
    const dx = Math.abs(rx) * a + Math.abs(fx) * b, dy = Math.abs(ry) * a + Math.abs(fy) * b;
    return { x0: this.target.x - dx, x1: this.target.x + dx, y0: this.target.y - dy, y1: this.target.y + dy };
  }

  /** Point on the horizontal plane at `height` under screen position (x, y). */
  pick(sx: number, sy: number, height = 0): V2 | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((sx - r.left) / r.width) * 2 - 1, -((sy - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -height);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(plane, hit)) return null;
    return { x: hit.x, y: -hit.z };
  }

  /** Screen position (client pixels) of the point p at `height`: the inverse of pick. */
  toScreen(p: V2, height = 0): { x: number; y: number } {
    const r = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector3(p.x, height, -p.y).project(this.camera);
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
  }

  /** Pan by a screen-space delta in pixels. */
  pan(dx: number, dy: number): void {
    if (this.street) return;
    const h = this.hostH || 1;
    const mPerPx = (this.zoom * 2) / h;
    const { rx, ry, fx, fy } = this.axes();
    const k = 1 / Math.sin(this.pitch);
    this.target.x -= (rx * dx - fx * dy * k) * mPerPx;
    this.target.y -= (ry * dx - fy * dy * k) * mPerPx;
    this.clampTarget();
    this.updateCamera();
  }

  /** The ground has been renumbered by this much (the window has moved on): the eye in the street is where it was. */
  shiftStreet(dx: number, dy: number): void {
    if (this.street) this.street = { ...this.street, x: this.street.x - dx, y: this.street.y - dy };
  }

  /** Screen right and screen up as directions on the ground (2D, y north). */
  private axes() {
    // The camera sits at +(sin yaw, cos yaw) from the target in three.js x/z (z = -y), looking back at it.
    return { rx: Math.cos(this.yaw), ry: Math.sin(this.yaw), fx: -Math.sin(this.yaw), fy: Math.cos(this.yaw) };
  }

  /** Set to be told when the player keeps zooming out at the furthest zoom there is (see PULL_OUT). */
  onPullOut?: () => void;
  /** The furthest the camera zooms out, in metres of half height, if not the whole map. */
  maxZoom = 0;
  /** On the plane: the furthest out that what is drawn from the window still covers the screen. Past that, it is the low-resolution world (lowres/baseMap.ts). */
  detailZoom = 0;
  /** The grass past the window's edges, following the camera; and the camera may go anywhere. */
  private farGround: THREE.Mesh;
  private unbounded = false;
  /** On the plane, the map has no edges. */
  edgeless(): void { this.unbounded = true; this.farGround.visible = true; this.groundMesh.layers.enable(FAR_LAYER); this.farGround.layers.enable(FAR_LAYER); this.updateCamera(); }
  /** Further out than this (half height, metres) a whole city is a few specks, and only the ground is drawn: that much less for the graphics card, and nothing to vanish when the globe takes over. */
  groundOnlyFrom = 0;
  private groundMesh: THREE.Mesh;
  widest(): number { return this.maxZoom || MAP_HALF * 1.05; }
  /** How much further out that takes (log of the factor). */
  pullOut = PULL_OUT;
  private pulled = 0;
  private pulledAt = 0;
  zoomAt(factor: number, sx: number, sy: number): void {
    if (this.street) return;
    if (this.onPullOut) {
      const now = performance.now();
      this.pulled = factor > 1 && this.zoom >= this.widest() ? (now - this.pulledAt < 700 ? this.pulled : 0) + Math.log(factor) : 0;
      this.pulledAt = now;
      if (this.pulled > this.pullOut) { this.pulled = 0; this.onPullOut(); return; }
    }
    const before = this.pick(sx, sy);
    this.zoom = THREE.MathUtils.clamp(this.zoom * factor, 25, this.widest());
    this.updateCamera();
    const after = this.pick(sx, sy);
    if (before && after) {
      this.target.x += before.x - after.x;
      this.target.y += before.y - after.y;
      this.clampTarget();
      this.updateCamera();
    }
  }

  /** Called with the smallest width (in metres) that stays visible, whenever the camera changes (lane markings use it). */
  onPixel?: (metresPerPixel: number) => void;

  /** Quarter turns animate smoothly around the screen centre (see animate). */
  private yawGoal: number | null = null;
  rotate(delta: number): void {
    this.yawGoal = (this.yawGoal ?? this.yaw) + delta;
  }

  /** Tilting eases to its new angle too. */
  private pitchGoal: number | null = null;
  /** Tilt the camera by delta radians: negative lowers it towards street level. Returns false at the limit. */
  tilt(delta: number): boolean {
    const goal = THREE.MathUtils.clamp((this.pitchGoal ?? this.pitch) + delta, PITCH_MIN, this.pitchMax);
    if (Math.abs(goal - (this.pitchGoal ?? this.pitch)) < 1e-4) return false;
    this.pitchGoal = goal;
    return true;
  }

  /** Turn by delta radians at once (two fingers twisting, a right-drag: the view follows the hand, not a quarter at a time). */
  turnNow(delta: number): void {
    if (this.street) return;
    this.yawGoal = null;
    this.yaw += delta;
    this.updateCamera();
  }

  /** Tilt by delta radians at once, within the limits (two fingers dragged up or down, a right-drag). */
  tiltNow(delta: number): void {
    if (this.street) return;
    this.pitchGoal = null;
    this.pitch = THREE.MathUtils.clamp(this.pitch + delta, PITCH_MIN, this.pitchMax);
    this.updateCamera();
  }

  /** Ease round to face this way (yaw 0 is north up: the compass), the shortest way round. */
  turnTo(yaw: number): void {
    let d = (yaw - this.yaw) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2;
    this.yawGoal = this.yaw + d;
  }

  /** Ease to this tilt (the 2D / 3D button). */
  tiltTo(pitch: number): void {
    this.pitchGoal = THREE.MathUtils.clamp(pitch, PITCH_MIN, this.pitchMax);
  }

  /** Advance a rotation or a tilt in progress; returns true while moving. */
  animate(dtMs: number): boolean {
    if (this.street) this.yawGoal = this.pitchGoal = null; // (Street View turns on its own: see ui/streetView.ts)
    if (this.yawGoal === null && this.pitchGoal === null) return false;
    const k = Math.min(1, dtMs / 90);
    if (this.yawGoal !== null) {
      const d = this.yawGoal - this.yaw;
      if (Math.abs(d) < 0.002) { this.yaw = this.yawGoal; this.yawGoal = null; } else this.yaw += d * k;
    }
    if (this.pitchGoal !== null) {
      const d = this.pitchGoal - this.pitch;
      if (Math.abs(d) < 0.002) { this.pitch = this.pitchGoal; this.pitchGoal = null; } else this.pitch += d * k;
    }
    this.updateCamera();
    return true;
  }

  private clampTarget(): void {
    if (this.unbounded) return;
    this.target.x = THREE.MathUtils.clamp(this.target.x, -MAP_HALF, MAP_HALF);
    this.target.y = THREE.MathUtils.clamp(this.target.y, -MAP_HALF, MAP_HALF);
  }

  /** Render if anything changed (or `force`); returns whether a frame was drawn. */
  frame(force: boolean): boolean {
    if (!force && !this.needsRender) return false;
    this.needsRender = false;
    this.renderer.info.reset();
    const timed = this.timeGpu && this.startTimer();
    this.renderer.setRenderTarget(this.target_);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.postCam);
    if (timed) this.endTimer();
    return true;
  }

  /** Time the graphics card (the frame rate counter is showing). */
  timeGpu = false;
  /** Milliseconds the card spent on a picture, lately (null: not timed yet, or this browser won't say). */
  gpuMs: number | null = null;
  private query: WebGLQuery | null = null;
  private asked = false;
  private timerExt: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null | undefined;
  /** One picture at a time is timed: the answer comes a few frames after. */
  private startTimer(): boolean {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (this.timerExt === undefined) this.timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    const ext = this.timerExt;
    if (!ext) return false;
    this.query ??= gl.createQuery();
    if (!this.query) return false;
    if (this.asked) {
      if (!gl.getQueryParameter(this.query, gl.QUERY_RESULT_AVAILABLE)) return false;
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        const ms = gl.getQueryParameter(this.query, gl.QUERY_RESULT) / 1e6;
        this.gpuMs = this.gpuMs === null ? ms : this.gpuMs * 0.8 + ms * 0.2;
      }
    }
    this.asked = true;
    gl.beginQuery(ext.TIME_ELAPSED_EXT, this.query);
    return true;
  }
  private endTimer(): void {
    (this.renderer.getContext() as WebGL2RenderingContext).endQuery(this.timerExt!.TIME_ELAPSED_EXT);
  }
  private chip: string | null = null;
  /** The graphics card's name, as the browser gives it ("SwiftShader" or "Basic Render": the picture is drawn by the processor). */
  get gpuName(): string {
    if (this.chip !== null) return this.chip;
    const gl = this.renderer.getContext(), d = gl.getExtension('WEBGL_debug_renderer_info');
    return (this.chip = String(gl.getParameter(d ? d.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
  }
}
