/**
 * Zoomed-out detail (the slider in Settings): how far out each piece of the picture is still drawn. The further
 * out the camera, the less is drawn: windows, roofs and yard trees give way to plain boxes, then houses to flat
 * footprints; people, streetlights, cars, shadows and lane lines go; the picture is rendered at fewer pixels.
 *
 * Everything that thins out with the zoom reads an "effective zoom": the real zoom divided by the slider's factor.
 * At 0 the factor is 0.25 (everything goes four times sooner than it used to), at 100 it is 2 (twice as late), and
 * the old fixed distances sit at two thirds. The default is low, for a steady frame rate on a big map.
 */
export const DETAIL_DEFAULT = 25;

/** The slider (0 to 100) as the factor the zoom is divided by. */
export function detailFactor(slider: number): number {
  const s = Math.max(0, Math.min(100, Number.isFinite(slider) ? slider : DETAIL_DEFAULT));
  return 0.25 * 8 ** (s / 100);
}

/** The slider's word for itself. */
export const detailName = (slider: number) => (slider < 40 ? 'Low' : slider < 75 ? 'Medium' : 'High');

/**
 * How much of each building is drawn at an effective zoom (see BUILDING_LOD in buildingMesh.ts):
 * 0 everything, 1 plain boxes (no windows, roofs, plazas, yard trees or parked cars), 2 tall buildings as boxes and
 * the rest as flat footprints. `was` is the level showing now: a level is only left a little past its line, so a
 * camera resting on a line doesn't flip between them.
 */
export function buildingLevel(zoom: number, was = 0): number {
  return stepped(zoom, [450, 1400], was);
}

/** Vehicles: 0 everything, 1 body and cabin, 2 body alone, 3 not drawn (a car is a pixel or less). */
export function vehicleLevel(zoom: number, was = 0): number {
  return stepped(zoom, [450, 1200, 4000], was);
}

/** Close enough for the vehicles' close-up models (see CarMesh.setDetail): 0 yes, 1 no. Street View's zoom is always inside this line. */
export function closeUpLevel(zoom: number, was = 0): number {
  return stepped(zoom, [300], was);
}

/**
 * Street View on a phone: rendered pixels per screen pixel, each way. The screen's own resolution up to `cap`, and no
 * more than about two million pixels on the whole (a tablet has many more screen pixels to fill than a phone).
 */
export function streetScale(devicePixelRatio: number, cssPixels: number, cap: number): number {
  return Math.min(cap, devicePixelRatio || 1, Math.sqrt(2e6 / Math.max(1, cssPixels)));
}

/** Watches how long frames take: true when the middle of the last 45 took longer than a steady 25 a second (a hitch or two doesn't count). */
export class FramePace {
  private gaps: number[] = [];
  add(ms: number): boolean {
    this.gaps.push(ms);
    if (this.gaps.length < 45) return false;
    const middle = [...this.gaps].sort((a, b) => a - b)[22];
    this.gaps.length = 0;
    return middle > 40;
  }
}

/** The picture's resolution: 0 full, 1 one step down, 2 two (see View.resize). */
export function resolutionLevel(zoom: number, was = 0): number {
  return stepped(zoom, [900, 2600], was);
}

/** Which band `zoom` falls in among ascending `lines`, keeping `was` until 10% past its edges. */
export function stepped(zoom: number, lines: number[], was = 0): number {
  let level = 0;
  while (level < lines.length && zoom > lines[level]) level++;
  if (level === was) return level;
  const lo = was > 0 ? lines[was - 1] * 0.9 : -Infinity, hi = was < lines.length ? lines[was] * 1.1 : Infinity;
  return zoom >= lo && zoom <= hi ? was : level;
}
