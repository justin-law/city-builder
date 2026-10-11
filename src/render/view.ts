import * as THREE from 'three';
import { MAP_HALF } from '../config';
import type { V2 } from '../net/geometry';
import { grassMaterial, postMaterial } from './toon';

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
  /** Screen pixels per rendered pixel: the chunky pixel-art look, and 4-9x less GPU fill. */
  pixelScale = 2;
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

  resize(): void {
    const s = Math.max(1, this.pixelScale);
    const w = Math.max(1, Math.round(this.host.clientWidth / s)), h = Math.max(1, Math.round(this.host.clientHeight / s));
    this.renderer.setSize(w, h, false);
    this.target_.setSize(w, h);
    this.post.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.updateCamera();
  }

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
    this.onPixel?.(mPx);
    const step = mPx / Math.sin(PITCH), up = Math.round((this.target.x * fx + this.target.y * fy) / step) * step;
    const tx = rx * along + fx * up, tz = -(ry * along + fy * up);
    this.camera.position.set(tx + Math.sin(this.yaw) * Math.cos(PITCH) * d, Math.sin(PITCH) * d, tz + Math.cos(this.yaw) * Math.cos(PITCH) * d);
    this.camera.lookAt(tx, 0, tz);
    // Edge threshold tracks how many metres one rendered pixel covers.
    const mPerPx = (this.zoom * 2) / Math.max(1, this.target_.height);
    this.post.uniforms.uRange.value = this.camera.far - this.camera.near;
    this.post.uniforms.uEdge.value = Math.max(0.6, mPerPx * 1.2);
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
    this.post.uniforms.uOutline.value = this.outlines ? 1 : 0;
    this.renderer.info.reset();
    this.renderer.setRenderTarget(this.target_);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.postCam);
    return true;
  }
}
