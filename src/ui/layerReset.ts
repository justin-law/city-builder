/*
 * Map views turn themselves off: taking up a build tool or going out to the globe puts the plain map back (Esc does
 * too, in its turn: see Hud.toggleMenu). The view that goes with the tool in hand (toolView.ts) stays while the tool
 * does. On unless turned off in Settings, which this browser remembers.
 */

const KEY = 'oml-layer-reset';

export class LayerReset {
  /** The tool in hand when last asked. */
  private held: string | null = null;

  constructor(public enabled = true) {}

  /** The tool in hand is `tool`: true when a build or edit tool (not the pointer) has just been taken up. */
  tookUp(tool: string): boolean {
    const changed = tool !== this.held;
    this.held = tool;
    return this.enabled && changed && tool !== 'inspect';
  }
}

/** The Settings choice, remembered in this browser (on unless turned off). */
export function layerResetOn(): boolean {
  try { return localStorage.getItem(KEY) !== '0'; } catch { return true; }
}
export function rememberLayerReset(on: boolean): void {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* (no storage) */ }
}
