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

/**
 * Watches how long frames take, to say when to draw fewer pixels (-1) or more (1). Down quickly: the middle of the last
 * 20 frames slower than about 28 a second (so a hitch or two doesn't count, nor a phone holding a steady 30 to save its
 * battery). Up slowly: 9 in 10 of the last 180 frames drawn at 50 a second or better, and never again after a step down
 * (so it doesn't flip between the two).
 */
export class FramePace {
  private frames: number[] = [];
  private drawn = 0;
  private quick = 0;
  private settled = false;
  /** `frameMs`: since the last frame came round. `drawMs`: since the last picture was drawn (much longer if nothing has been moving: then the fast frames between were empty, and say nothing about speed). */
  add(frameMs: number, drawMs: number): -1 | 0 | 1 {
    this.frames.push(frameMs);
    if (this.frames.length >= 20) {
      const middle = [...this.frames].sort((a, b) => a - b)[10];
      this.frames.length = 0;
      if (middle > 36) { this.settled = true; this.restart(); return -1; }
    }
    if (this.settled || drawMs > frameMs + 20) return 0;
    this.drawn++;
    if (frameMs <= 20.5) this.quick++;
    if (this.drawn < 180) return 0;
    const up = this.quick >= 162;
    this.drawn = this.quick = 0;
    return up ? 1 : 0;
  }
  /** Start counting afresh (a step taken, or just into the street: what is being built there is no measure of the phone). */
  restart(): void {
    this.frames.length = 0;
    this.drawn = this.quick = 0;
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
