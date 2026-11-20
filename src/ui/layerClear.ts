/*
 * Clear: every map layer showing turned off at once, from the Layers menu's head, from a chip by the Layers button
 * while the menu is shut, or with Escape when nothing else wants it (see SharedShell). A map view is one layer; the
 * map details (Photos, Tunnels) are each another, on or off by themselves over whichever view is showing.
 */

export interface LayersShowing {
  /** The map view showing ('none' for the plain map). */
  view: string;
  photos: boolean;
  tunnels: boolean;
}

/** What a Clear would turn off. */
export function layersOn(s: LayersShowing): ('view' | 'photos' | 'tunnels')[] {
  const on: ('view' | 'photos' | 'tunnels')[] = [];
  if (s.view !== 'none') on.push('view');
  if (s.photos) on.push('photos');
  if (s.tunnels) on.push('tunnels');
  return on;
}

/** The button's words: how many it would turn off. */
export const clearLabel = (n: number): string => `Clear (${n})`;
/** The chip's words: one layer by its name, so it is plain what goes ("Hide Zones"); more than one counted. */
export const chipLabel = (names: string[]): string => (names.length === 1 && names[0] ? `Hide ${names[0]}` : clearLabel(names.length));

/** Escape clears the layers only when it has nothing nearer to do: no tool in hand, no panel or menu open, not in Street View. */
export function escapeClears(s: { layers: number; toolInHand: boolean; panelOpen: boolean; street: boolean }): boolean {
  return s.layers > 0 && !s.toolInHand && !s.panelOpen && !s.street;
}
