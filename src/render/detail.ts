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

/**
 * Automatic quality: what each step down leaves out, the top first. `scale`: rendered pixels, each way, beside the graphics
 * level's own. `detail`: how much sooner the picture thins out with the zoom (see detailFactor). `low`: Low's leave-outs, whatever
 * the level picked. `cars`: at most this many pictures a second when only the cars are moving.
 * `signals`, `trees`: the traffic lights and the wild and planted trees are drawn.
 */
export const QUALITY = [
  { scale: 1, detail: 1, low: false, cars: 60, signals: true, trees: true },
  { scale: 0.85, detail: 1, low: false, cars: 30, signals: true, trees: true },
  { scale: 0.75, detail: 0.6, low: true, cars: 30, signals: true, trees: true },
  { scale: 0.65, detail: 0.35, low: true, cars: 30, signals: false, trees: true },
  { scale: 0.5, detail: 0.2, low: true, cars: 30, signals: false, trees: false },
] as const;

/**
 * Says which step of QUALITY to draw at, from how long frames take. Down quickly (the middle of the last 20 drawn frames, or a second
 * and a half of them, slower than about 28 a second, so a display held to a steady 30 doesn't count), up slowly (9 in 10 of 300 at
 * 45 a second or better while the camera moves), and not back to a step that was too much for a minute, then two, up to five, so it never flips
 * between two. When all the steps together made next to no difference (a slow processor, not a slow graphics chip) it gives the
 * detail back and leaves it.
 */
export class AutoQuality {
  step = 0;
  private times: number[] = [];
  private spent = 0;
  /** Slow windows of frames in a row. */
  private slow = 0;
  private seen = 0;
  private quick = 0;
  private from = 0;
  /** The lowest step too slow lately (-1: none), and until when that stands. */
  private tooMuch = -1;
  private until = 0;
  /** How long the next such step is left alone (longer each time, so it never flips between two). */
  private wait = 60_000;
  /** The middle frame time at step 0, before any step down. */
  private before = 0;
  private gaveUp = false;

  /** A picture drawn `ms` after the frame before it. `counts`: the camera is moving, so a quick frame says something. Returns true if the step changed. */
  add(ms: number, now: number, counts: boolean): boolean {
    if (this.gaveUp || now < this.from || ms > 2000) return false;
    this.times.push(ms);
    this.spent += ms;
    if (this.times.length >= 20 || (this.times.length >= 8 && this.spent > 1500)) {
      const mid = [...this.times].sort((a, b) => a - b)[this.times.length >> 1];
      this.times.length = this.spent = 0;
      // (twice running: one slow second is something arriving, not the computer)
      this.slow = mid > 36 ? this.slow + 1 : 0;
      if (this.slow >= 2) {
        if (this.step === 0) this.before = mid;
        this.tooMuch = this.step;
        this.until = now + this.wait;
        this.wait = Math.min(300_000, this.wait * 2);
        if (this.step < QUALITY.length - 1) return this.to(this.step + 1, now);
        if (this.before && mid > this.before * 0.9) { this.gaveUp = true; return this.to(0, now); }
      }
    }
    if (!counts || this.step === 0) return false;
    this.seen++;
    if (ms <= 22) this.quick++;
    if (this.seen < 300) return false;
    const up = this.quick >= 270 && (this.step - 1 > this.tooMuch || now > this.until);
    this.seen = this.quick = 0;
    return up && this.to(this.step - 1, now);
  }
  /** Back to the top (another graphics level picked, or switched on or off). */
  reset(now: number): void {
    this.tooMuch = -1;
    this.gaveUp = false;
    this.before = 0;
    this.wait = 60_000;
    this.to(0, now);
  }
  private to(step: number, now: number): boolean {
    this.step = step;
    this.times.length = this.spent = this.seen = this.quick = this.slow = 0;
    this.from = now + 1500; // (what the change itself costs is no measure)
    return true;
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
