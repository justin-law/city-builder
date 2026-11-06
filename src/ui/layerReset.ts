/*
 * Map views turn themselves off: taking up a build tool, going out to the globe, or a minute with no pointer, key or
 * touch while one is showing puts the plain map back (Esc does too, in its turn: see Hud.toggleMenu). The view that
 * goes with the tool in hand (toolView.ts) stays while the tool does. On unless turned off in Settings, which this
 * browser remembers.
 */

import type { MapView } from './towns';

/** How long with no input before a map view showing goes back to the plain map. */
export const LAYER_IDLE_MS = 60_000;
const KEY = 'oml-layer-reset';

export class LayerReset {
  /** The tool in hand when last asked. */
  private held: string | null = null;
  private lastInput: number;

  constructor(now: number, public enabled = true) {
    this.lastInput = now;
  }

  /** A pointer, key or touch: the minute starts again. */
  input(now: number): void {
    this.lastInput = now;
  }

  /** The tool in hand is `tool`: true when a build or edit tool (not the pointer) has just been taken up. */
  tookUp(tool: string): boolean {
    const changed = tool !== this.held;
    this.held = tool;
    return this.enabled && changed && tool !== 'inspect';
  }

  /** With `view` showing (`toolsOwn`: the tool's own view), has it been left alone long enough to go? The minute starts again when it has. */
  idle(now: number, view: MapView, toolsOwn: boolean): boolean {
    if (!this.enabled || view === 'none' || toolsOwn || now - this.lastInput < LAYER_IDLE_MS) return false;
    this.lastInput = now;
    return true;
  }
}

/** The Settings choice, remembered in this browser (on unless turned off). */
export function layerResetOn(): boolean {
  try { return localStorage.getItem(KEY) !== '0'; } catch { return true; }
}
export function rememberLayerReset(on: boolean): void {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* (no storage) */ }
}
