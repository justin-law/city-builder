import * as THREE from 'three';
import { MAP_HALF } from '../config';
import type { V2 } from '../net/geometry';

const PITCH = THREE.MathUtils.degToRad(35);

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

  constructor(readonly host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setClearColor('#9fc4dc');
    host.appendChild(this.renderer.domElement);

    this.scene.add(new THREE.HemisphereLight('#f4f8ff', '#6d7a52', 1.6));
    const sun = new THREE.DirectionalLight('#fff3dc', 1.5);
    sun.position.set(400, 900, 250);
    this.scene.add(sun);

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(MAP_HALF * 2.4, MAP_HALF * 2.4), new THREE.MeshLambertMaterial({ color: '#8db35e' }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.05;
    this.scene.add(ground);

    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
  }

  invalidate(): void {
    this.needsRender = true;
  }

  resize(): void {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    this.renderer.setSize(w, h);
    this.updateCamera();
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
    const tx = this.target.x, tz = -this.target.y;
    this.camera.position.set(tx + Math.sin(this.yaw) * Math.cos(PITCH) * d, Math.sin(PITCH) * d, tz + Math.cos(this.yaw) * Math.cos(PITCH) * d);
    this.camera.lookAt(tx, 0, tz);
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
    const rx = Math.cos(this.yaw), ry = -Math.sin(this.yaw); // screen right on the ground (2D, y north)
    const fx = -Math.sin(this.yaw), fy = -Math.cos(this.yaw); // screen up on the ground
    const k = 1 / Math.sin(PITCH);
    this.target.x -= (rx * dx - fx * dy * k) * mPerPx;
    this.target.y -= (ry * dx - fy * dy * k) * mPerPx;
    this.clampTarget();
    this.updateCamera();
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

  rotate(delta: number): void {
    this.yaw += delta;
    this.updateCamera();
  }

  private clampTarget(): void {
    this.target.x = THREE.MathUtils.clamp(this.target.x, -MAP_HALF, MAP_HALF);
    this.target.y = THREE.MathUtils.clamp(this.target.y, -MAP_HALF, MAP_HALF);
  }

  /** Render if anything changed (or `force`); returns whether a frame was drawn. */
  frame(force: boolean): boolean {
    if (!force && !this.needsRender) return false;
    this.needsRender = false;
    this.renderer.render(this.scene, this.camera);
    return true;
  }
}
