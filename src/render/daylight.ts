import * as THREE from 'three';
import { LOOK, SKY, SUN, SUN_ELEVATION } from './toon';
import { SHADOW } from './shadows';

/**
 * Day and night. The game clock moves the sun across the sky: it rises in the
 * east, stands where the look was designed at early afternoon (SUN,
 * SUN_ELEVATION) and sets in the west. Shadows lengthen and swing round with it,
 * the light warms near the horizon, and after dusk the city turns a moonlit
 * blue while windows, streetlights and car lights come on.
 *
 * Everything here is uniforms shared by the existing materials (LOOK, SHADOW
 * and the final pass), so nothing is rebuilt as the hours pass.
 */

/** How the light follows the clock: the game's own time, or held at midday or midnight. */
export type DaylightMode = 'cycle' | 'day' | 'night';

const DAY_TONES = {
  top: LOOK.uToneTop.value.clone(),
  slope: LOOK.uToneSlope.value.clone(),
  slopeShade: LOOK.uToneSlopeShade.value.clone(),
  sun: LOOK.uToneSun.value.clone(),
  shade: LOOK.uToneShade.value.clone(),
};
/** Moonlight: dim and blue, still bright enough to read the city by. */
const MOON = new THREE.Vector3(0.34, 0.4, 0.62);
/** Low sun: warm and golden. */
const GOLD = new THREE.Vector3(1.06, 0.9, 0.75);
const SKY_DAY = new THREE.Color(SKY), SKY_DUSK = new THREE.Color('#d9906a'), SKY_NIGHT = new THREE.Color('#141c33');
const HAZE_DAY = new THREE.Color('#d6e8f4'), HAZE_DUSK = new THREE.Color('#f0c7a0'), HAZE_NIGHT = new THREE.Color('#27314d');
const SHADOW_DAY = new THREE.Vector3(0.49, 0.54, 0.77);

const SUNRISE = 6, SUNSET = 20, NOON = 13;
/** The sun's highest point, in degrees. */
const MAX_ELEVATION = 58;
/** Shadows are never drawn from a sun lower than this (they would reach across the map); they fade out instead. */
const MIN_SHADOW_ELEVATION = 16;
const BASE_AZIMUTH = Math.atan2(SUN.y, SUN.x);

const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** The sun at hour h (0..24): its height in degrees (negative below the horizon) and its compass angle (three.js x, z). `noon`: its height at midday. */
export function sunAt(h: number, noon = MAX_ELEVATION): { elevation: number; azimuth: number } {
  const day = (h - SUNRISE) / (SUNSET - SUNRISE); // 0 at sunrise, 1 at sunset
  const elevation = noon * Math.sin(Math.PI * day) * (day >= 0 && day <= 1 ? 1 : 0.35);
  // Swing about 150 degrees from sunrise to sunset, through the designed direction early in the afternoon.
  // In three.js x, z the angle grows from east (+x) through south (+z) to west.
  const azimuth = BASE_AZIMUTH + ((h - NOON) / (SUNSET - SUNRISE)) * THREE.MathUtils.degToRad(150);
  return { elevation, azimuth };
}

/** Of the windows in town, how many have a light on at hour h (before dark is taken into account). */
export function windowsLit(h: number): number {
  // Evenings are bright, the small hours dark, and a few are up early.
  const pts: [number, number][] = [[0, 0.42], [2, 0.2], [4.5, 0.12], [6.5, 0.38], [9, 0.3], [17, 0.45], [20, 0.82], [22.5, 0.7], [24, 0.42]];
  for (let i = 1; i < pts.length; i++) {
    const [h0, v0] = pts[i - 1], [h1, v1] = pts[i];
    if (h <= h1) return v0 + (v1 - v0) * smooth(0, 1, (h - h0) / (h1 - h0));
  }
  return pts[0][1];
}

/**
 * The sun's height at midday at a latitude in a month (0 = January): 90 less the distance from the sun's own latitude that month, never
 * under 8 degrees (the polar winter keeps a low sun rather than none) nor over 82.
 */
export function noonElevation(lat: number, month: number): number {
  const decl = 23.44 * Math.sin((2 * Math.PI * (month * 30.4 + 15 - 81)) / 365);
  return Math.max(8, Math.min(82, 90 - Math.abs(lat - decl)));
}

/** A climate's haze (world/climate.ts's dryness and warmth): how thick, and its colour by day. */
const HAZE_DRY = new THREE.Color('#ecdcc0'), HAZE_HUMID = new THREE.Color('#e4ecea'), HAZE_COLD = new THREE.Color('#d2e4f4');
const SKY_DRY = new THREE.Color('#93b9cf'), SKY_COLD = new THREE.Color('#5f9fcf');

export class Daylight {
  mode: DaylightMode = 'cycle';
  /** The sun's height at midday where the view is (MAX_ELEVATION on a made-up map), and the climate there (null: as designed). */
  private noon = MAX_ELEVATION;
  private climate: { dryness: number; warmth: number } | null = null;
  /**
   * Where the view is: its latitude (null on a made-up map) and the month the ground shows, and its climate. The sun stands lower at
   * midday the further it is from the sun's latitude; a humid place is hazier and whiter, a dry one dusty, a cold one clear. True if changed.
   */
  setPlace(lat: number | null, month: number, climate: { dryness: number; warmth: number } | null): boolean {
    const noon = lat === null ? MAX_ELEVATION : Math.round(noonElevation(lat, month));
    const c = climate && { dryness: Math.round(climate.dryness * 20) / 20, warmth: Math.round(climate.warmth * 20) / 20 };
    if (noon === this.noon && JSON.stringify(c) === JSON.stringify(this.climate)) return false;
    this.noon = noon; this.climate = c; this.shown = '';
    return true;
  }
  /** The hour the light was last set for. */
  hour = 13;
  private shown = '';
  private sky = new THREE.Color();
  private skyDay = new THREE.Color();
  private hazeDay = new THREE.Color();

  /**
   * Set the light for the game clock (seconds); returns true when the picture changed enough to redraw.
   * `post` is the final pass's uniforms; `renderer` gets the sky colour.
   */
  update(clock: number, post: Record<string, THREE.IUniform>, renderer: THREE.WebGLRenderer): boolean {
    const h = this.mode === 'day' ? NOON : this.mode === 'night' ? 0.5 : ((clock / 3600) % 24 + 24) % 24;
    // Redraw about every game minute: the sun moves a quarter of a degree in that time.
    const key = `${this.mode}:${Math.round(h * 60)}`;
    if (key === this.shown) return false;
    this.shown = key;
    this.hour = h;

    // Always day is the look as designed: the sun where SUN and SUN_ELEVATION put it.
    const { elevation, azimuth } = this.mode === 'day' ? { elevation: SUN_ELEVATION * Math.min(1.25, this.noon / MAX_ELEVATION), azimuth: BASE_AZIMUTH } : sunAt(h, this.noon);
    const day = smooth(-7, 9, elevation); // 0 at night, 1 in full daylight, twilight between
    const low = day * (1 - smooth(6, 24, elevation)); // golden hour
    const night = 1 - day;

    // Tones: the day's, warmed when the sun is low, mixed towards moonlight after dark.
    const tone = (key: keyof typeof DAY_TONES, u: { value: THREE.Vector3 }) => {
      const d = DAY_TONES[key];
      u.value.set(
        THREE.MathUtils.lerp(d.x * MOON.x, d.x * THREE.MathUtils.lerp(1, GOLD.x, low), day),
        THREE.MathUtils.lerp(d.y * MOON.y, d.y * THREE.MathUtils.lerp(1, GOLD.y, low), day),
        THREE.MathUtils.lerp(d.z * MOON.z, d.z * THREE.MathUtils.lerp(1, GOLD.z, low), day),
      );
    };
    tone('top', LOOK.uToneTop);
    tone('slope', LOOK.uToneSlope);
    tone('slopeShade', LOOK.uToneSlopeShade);
    tone('sun', LOOK.uToneSun);
    tone('shade', LOOK.uToneShade);
    // At night the moon stands about where the afternoon sun does: the sunlit side of things stays readable.
    const az = day > 0.02 ? azimuth : BASE_AZIMUTH;
    LOOK.uSun.value.set(Math.cos(az), Math.sin(az));
    LOOK.uNight.value = night;
    LOOK.uWindows.value = windowsLit(h);

    // Ground shadows follow the sun, never longer than a low sun allows, and fade at dusk.
    const e = THREE.MathUtils.degToRad(Math.max(MIN_SHADOW_ELEVATION, day > 0.02 ? elevation : SUN_ELEVATION));
    SHADOW.uLight.value.set(-Math.cos(az) * Math.cos(e), -Math.sin(e), -Math.sin(az) * Math.cos(e)).normalize();
    const shadow = day * smooth(-2, 10, elevation);
    (post.uShadow.value as THREE.Vector3).set(1, 1, 1).lerp(SHADOW_DAY, shadow);

    // Sky, haze and vignette.
    // (by the climate: a dry land's sky paler and its haze dusty, a humid one's haze thicker and whiter, a cold one's sky deeper and clear)
    const c = this.climate, dry = c ? smooth(0.5, 0.85, c.dryness) * smooth(0.4, 0.75, c.warmth) : 0;
    const humid = c ? smooth(0.7, 0.95, c.warmth) * (1 - smooth(0.3, 0.6, c.dryness)) : 0, cold = c ? smooth(0.42, 0.2, c.warmth) : 0;
    const skyDay = this.skyDay.copy(SKY_DAY).lerp(SKY_DRY, dry * 0.7).lerp(SKY_COLD, cold * 0.6);
    const hazeDay = this.hazeDay.copy(HAZE_DAY).lerp(HAZE_DRY, dry).lerp(HAZE_HUMID, humid).lerp(HAZE_COLD, cold);
    this.sky.copy(SKY_NIGHT).lerp(skyDay, day).lerp(SKY_DUSK, low * 0.7);
    renderer.setClearColor(this.sky);
    (post.uHazeColor.value as THREE.Color).copy(HAZE_NIGHT).lerp(hazeDay, day).lerp(HAZE_DUSK, low * 0.6).convertLinearToSRGB();
    post.uHaze.value = 0.2 + 0.1 * night + day * (0.08 * humid + 0.06 * dry - 0.05 * cold);
    post.uVignette.value = 0.14 + 0.16 * night;
    post.uSat.value = 1.08 - 0.12 * night;
    return true;
  }
}
