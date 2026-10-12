import * as THREE from 'three';
import { MAP_HALF } from '../config';
import type { V2 } from '../net/geometry';
import { setSun } from './shadows';
import { ART_STYLES, type ArtStyle } from './style';
import { grassMaterial, LOOK, postMaterial, SUN } from './toon';

/** 2:1 dimetric, like RollerCoaster Tycoon. */
const PITCH = THREE.MathUtils.degToRad(30);

/**
 * Renderer, scene and an orthographic "SimCity" camera. Renders on demand:
 * call invalidate() when something changed; the loop skips idle frames.
 */
export class View {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 8000);
  target = { x: 0, y: 0 };
  /** Half the visible height, in metres. */
  zoom = 260;
  yaw = THREE.MathUtils.degToRad(45);
  private needsRender = true;
  private raycaster = new THREE.Raycaster();
  /** Screen pixels per rendered pixel: 2 is the chunky pixel-art look (and 4x less GPU fill); below 1 supersamples. */
  pixelScale = 2;
  /** The art style in use (see style.ts). */
  style: ArtStyle = ART_STYLES[0];
  /** Dark edge lines on silhouettes and creases. */
  outlines = true;
  private target_ = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  private post = postMaterial();
  private postScene = new THREE.Scene();
  private postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private grass = grassMaterial();

  constructor(readonly host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(1);
    this.renderer.info.autoReset = false; // count both passes in the perf readout
    this.renderer.setClearColor('#3d6b8f');
    const canvas = this.renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.imageRendering = 'pixelated';
    host.appendChild(canvas);

    // Lights stay for any standard materials; the toon shading ignores them.
    this.scene.add(new THREE.HemisphereLight('#f4f8ff', '#6d7a52', 1.6));
    const sun = new THREE.DirectionalLight('#fff3dc', 1.5);
    sun.position.set(400, 900, 250);
    this.scene.add(sun);

    this.target_.depthTexture = new THREE.DepthTexture(1, 1);
    this.post.uniforms.tColor.value = this.target_.texture;
    this.post.uniforms.tDepth.value = this.target_.depthTexture;
    this.postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.post));

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(MAP_HALF * 2.4, MAP_HALF * 2.4), this.grass);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.05;
    ground.renderOrder = -2; // first: tunnel cuttings punch holes in it (see holeMaterial)
    this.scene.add(ground);

    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
  }

  invalidate(): void {
    this.needsRender = true;
  }

  /** Switch art style: shading tones, ground, shadows, the final pass and the render resolution. */
  setStyle(st: ArtStyle): void {
    this.style = st;
    const smooth = st.pixel === 'smooth';
    this.renderer.domElement.style.imageRendering = smooth ? 'auto' : 'pixelated';
    const filter = smooth ? THREE.LinearFilter : THREE.NearestFilter;
    this.target_.texture.minFilter = filter;
    this.target_.texture.magFilter = filter;
    this.target_.dispose(); // re-created with the new filtering on the next frame
    this.renderer.setClearColor(st.sky);

    SUN.set(st.sun[0], st.sun[1]).normalize();
    setSun(SUN, st.elevation);
    LOOK.uToneTop.value.set(...st.tones.top);
    LOOK.uToneSlope.value.set(...st.tones.slope);
    LOOK.uToneSlopeShade.value.set(...st.tones.slopeShade);
    LOOK.uToneSun.value.set(...st.tones.sun);
    LOOK.uToneShade.value.set(...st.tones.shade);
    LOOK.uSoft.value = st.tones.soft;
    LOOK.uPaveMix.value = st.paving ? 1 : 0;
    if (st.paving) { LOOK.uPaveDark.value.set(st.paving.dark); LOOK.uPaveLight.value.set(st.paving.light); }

    const g = this.grass.uniforms;
    g.uG0.value.set(...st.ground.base); g.uG1.value.set(...st.ground.dark); g.uG2.value.set(...st.ground.light);
    g.uSpeckle.value = st.ground.speckle; g.uPatch.value = st.ground.patch; g.uPatchSoft.value = st.ground.patchSoft;

    // Final pass. Ink is mixed in linear colour; wash and haze are applied after the conversion to screen colour.
    const u = this.post.uniforms, screen = (hex: string) => { const c = new THREE.Color(hex).convertLinearToSRGB(); return [c.r, c.g, c.b] as const; };
    u.uInkMix.value = st.outline.ink ? 1 : 0;
    if (st.outline.ink) { const c = new THREE.Color(st.outline.ink); u.uInk.value.set(c.r, c.g, c.b); }
    u.uWobble.value = st.outline.wobble;
    u.uShadow.value.set(...(st.shadow?.tint ?? [1, 1, 1]));
    u.uShadowSoft.value = st.shadow?.soft ?? 0;
    u.uHatch.value = st.shadow?.hatch ?? 0;
    u.uAO.value = st.ao;
    u.uSat.value = st.sat; u.uContrast.value = st.contrast; u.uBright.value = st.bright;
    u.uLift.value = st.wash?.amount ?? 0;
    if (st.wash) u.uWash.value.set(...screen(st.wash.color));
    u.uHaze.value = st.haze?.amount ?? 0;
    if (st.haze) u.uHazeColor.value.set(...screen(st.haze.color));
    u.uVignette.value = st.vignette; u.uTilt.value = st.tilt; u.uPaper.value = st.paper;
    u.uLevels.value = st.levels; u.uDither.value = st.dither;

    // Smooth styles render at 2x or more and let the browser filter the picture down (anti-aliasing).
    this.pixelScale = smooth ? 0 : (st.pixel as number);
    this.resize();
  }

  resize(): void {
    let s = this.pixelScale;
    if (s <= 0) {
      const px = Math.max(1, this.host.clientWidth * this.host.clientHeight);
      s = 1 / Math.max(1, Math.min(Math.max(2, window.devicePixelRatio || 1), Math.sqrt(9e6 / px))); // at most ~9 million pixels
    }
    this.css = s;
    const w = Math.max(1, Math.round(this.host.clientWidth / s)), h = Math.max(1, Math.round(this.host.clientHeight / s));
    this.renderer.setSize(w, h, false);
    this.target_.setSize(w, h);
    this.post.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.post.uniforms.uPx.value = 1 / s;
    this.updateCamera();
  }

  /** Screen (CSS) pixels per rendered pixel right now. */
  private css = 2;

  setPixelScale(s: number): void {
    this.pixelScale = s;
    this.resize();
  }

  updateCamera(): void {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    const aspect = w / h;
    this.camera.left = -this.zoom * aspect;
    this.camera.right = this.zoom * aspect;
    this.camera.top = this.zoom;
    this.camera.bottom = -this.zoom;
    this.camera.updateProjectionMatrix();
    const d = 3000;
    // Snap the camera to whole pixels of the low-resolution image, so panning
    // shifts the picture by exact pixels instead of re-sampling it (no shimmer).
    const mPx = (this.zoom * 2) / Math.max(1, this.target_.height);
    const mPxX = (this.camera.right - this.camera.left) / Math.max(1, this.target_.width); // can differ slightly from mPx after rounding
    const { rx, ry, fx, fy } = this.axes();
    const along = Math.round((this.target.x * rx + this.target.y * ry) / mPxX) * mPxX;
    this.onPixel?.(mPx * Math.max(1, 0.8 / this.css)); // lane lines stay about a screen pixel wide when supersampling
    const step = mPx / Math.sin(PITCH), up = Math.round((this.target.x * fx + this.target.y * fy) / step) * step;
    const tx = rx * along + fx * up, tz = -(ry * along + fy * up);
    this.camera.position.set(tx + Math.sin(this.yaw) * Math.cos(PITCH) * d, Math.sin(PITCH) * d, tz + Math.cos(this.yaw) * Math.cos(PITCH) * d);
    this.camera.lookAt(tx, 0, tz);
    // Edge threshold tracks how many metres one rendered pixel covers.
    const mPerPx = (this.zoom * 2) / Math.max(1, this.target_.height);
    this.post.uniforms.uRange.value = this.camera.far - this.camera.near;
    this.post.uniforms.uEdge.value = Math.max(0.6 * Math.min(1, this.css), mPerPx * 1.2);
    // Sharp styles thin their lines as you zoom out, so small things (trees, cars) aren't swallowed by ink.
    const thin = this.style.pixel === 'smooth' ? THREE.MathUtils.clamp(150 / this.zoom, 0.5, 1) : 1;
    this.post.uniforms.uLine.value = Math.max(1, (this.style.outline.width * thin) / this.css);
    this.post.uniforms.uZoom.value = this.zoom;
    this.grass.uniforms.uZoom.value = this.zoom;
    this.grass.uniforms.uCell.value = Math.pow(2, Math.round(Math.log2(Math.max(0.25, mPerPx * 1.5)))); // power-of-two steps: no crawling while zooming
    this.needsRender = true;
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

  /** Pan by a screen-space delta in pixels. */
  pan(dx: number, dy: number): void {
    const h = this.host.clientHeight || 1;
    const mPerPx = (this.zoom * 2) / h;
    const { rx, ry, fx, fy } = this.axes();
    const k = 1 / Math.sin(PITCH);
    this.target.x -= (rx * dx - fx * dy * k) * mPerPx;
    this.target.y -= (ry * dx - fy * dy * k) * mPerPx;
    this.clampTarget();
    this.updateCamera();
  }

  /** Screen right and screen up as directions on the ground (2D, y north). */
  private axes() {
    // The camera sits at +(sin yaw, cos yaw) from the target in three.js x/z (z = -y), looking back at it.
    return { rx: Math.cos(this.yaw), ry: Math.sin(this.yaw), fx: -Math.sin(this.yaw), fy: Math.cos(this.yaw) };
  }

  zoomAt(factor: number, sx: number, sy: number): void {
    const before = this.pick(sx, sy);
    this.zoom = THREE.MathUtils.clamp(this.zoom * factor, 25, 1600);
    this.updateCamera();
    const after = this.pick(sx, sy);
    if (before && after) {
      this.target.x += before.x - after.x;
      this.target.y += before.y - after.y;
      this.clampTarget();
      this.updateCamera();
    }
  }

  /** Called with metres per low-res pixel whenever the camera changes (lane markings use it). */
  onPixel?: (metresPerPixel: number) => void;

  /** Quarter turns animate smoothly around the screen centre (see animate). */
  private yawGoal: number | null = null;
  rotate(delta: number): void {
    this.yawGoal = (this.yawGoal ?? this.yaw) + delta;
  }

  /** Advance a rotation in progress; returns true while turning. */
  animate(dtMs: number): boolean {
    if (this.yawGoal === null) return false;
    const d = this.yawGoal - this.yaw;
    if (Math.abs(d) < 0.002) { this.yaw = this.yawGoal; this.yawGoal = null; this.updateCamera(); return true; }
    this.yaw += d * Math.min(1, dtMs / 90);
    this.updateCamera();
    return true;
  }

  private clampTarget(): void {
    this.target.x = THREE.MathUtils.clamp(this.target.x, -MAP_HALF, MAP_HALF);
    this.target.y = THREE.MathUtils.clamp(this.target.y, -MAP_HALF, MAP_HALF);
  }

  /** Render if anything changed (or `force`); returns whether a frame was drawn. */
  frame(force: boolean): boolean {
    if (!force && !this.needsRender) return false;
    this.needsRender = false;
    // Sharp styles also fade their lines when zoomed far out, where every tree and kerb would otherwise turn to ink.
    const fade = this.style.pixel === 'smooth' ? THREE.MathUtils.clamp(300 / this.zoom, 0.3, 1) : 1;
    this.post.uniforms.uOutline.value = this.outlines ? this.style.outline.strength * fade : 0;
    this.renderer.info.reset();
    this.renderer.setRenderTarget(this.target_);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.postCam);
    return true;
  }
}
