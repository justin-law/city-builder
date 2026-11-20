import type { Building } from '../buildings';
import { BRIGHT, canopy, localSpace, pick, stallRows } from '../layoutParts';
import { sizeOf } from '../sizes';

// ---- parks, sport and entertainment: places that make the homes around them nicer to live in (see living.ts)

const PARK_NAMES = ['CITY PARK', 'WILLOW GREEN', 'FOUNDERS PARK', 'MEADOW COMMON'], CINEMA_NAMES = ['CINEPLEX 12', 'STARLITE CINEMAS', 'THE ROXY', 'MEGAPLEX'];
const STADIUM_NAMES = ['SPRAWLVILLE FIELD', 'MEGAMART ARENA', 'MUNICIPAL STADIUM'], FUN_NAMES = ['FUNLAND', 'WONDER PIER', 'THRILL CITY'];

/** A neighbourhood park: lawn, paths, a pond, a playground, a bandstand, and a lot of trees. */
export function parkLayout(b: Building, rnd: () => number): void {
  const flip = rnd() < 0.5 ? -1 : 1, hw = b.w / 2 - 2, z = sizeOf(b), big = z === 'large';
  // A corner park has a few stalls and a small pond; a large one more stalls, a lake, a fountain and a cafe.
  const cars = z === 'small' ? 4 : big ? 12 : 8, cw = cars * 3 + 2, ps = z === 'small' ? 0.8 : big ? 1.6 : 1;
  // Lawn everywhere but a small car park in one front corner.
  b.blocks.push({ u: 0, v: b.d / 2 + 7, w: b.w - 4, d: b.d - 18, h: 0.06, color: '#74b558', plain: true });
  b.blocks.push({ u: -flip * (cw / 2), v: 9, w: b.w - (cw + 4), d: 14, h: 0.06, color: '#74b558', plain: true });
  b.paved.push({ u: flip * (hw - cw / 2), v: 8, w: cw, d: 16 });
  for (let k = 0; k < cars; k++) b.spaces.push(localSpace(b, flip * (hw - 2.5 - k * 3), 9, 1));
  b.blocks.push({ u: 0, v: b.d / 2, w: 2.4, d: b.d - 4, h: 0.08, color: '#dcd3bd', plain: true }, { u: 0, v: b.d / 2, w: b.w - 4, d: 2.4, h: 0.08, color: '#dcd3bd', plain: true });
  // Pond, with a paler shore.
  b.blocks.push({ u: flip * hw * 0.52, v: b.d * 0.72, w: 19 * ps, d: 15 * ps, h: 0.09, color: '#d9d2b8', plain: true }, { u: flip * hw * 0.52, v: b.d * 0.72, w: 16 * ps, d: 12 * ps, h: 0.11, color: '#4fa9d6', plain: true });
  if (big) { // a fountain where the paths cross, and a cafe pavilion on the front lawn
    b.blocks.push({ u: 0, v: b.d / 2, w: 4.6, d: 4.6, h: 0.5, color: '#cfc8b8', plain: true }, { u: 0, v: b.d / 2, w: 3.8, d: 3.8, h: 0.55, color: '#4fa9d6', plain: true }, { u: 0, v: b.d / 2, w: 0.8, d: 0.8, h: 2.2, color: '#cfc8b8', plain: true });
    b.blocks.push({ u: flip * hw * 0.5, v: b.d * 0.32, w: 10, d: 7, h: 3.4, color: '#f4efe0', roof: 'gable', rise: 2, roofColor: '#2f6f4a' });
    canopy(b, flip * hw * 0.5, b.d * 0.32 - 5.5, 10, 4, 2.6, '#2f6f4a');
  }
  // Playground: a rubber pad, a climbing frame, a slide and swings.
  const pu = -flip * hw * 0.5, pv = b.d * 0.72;
  b.blocks.push({ u: pu, v: pv, w: 16, d: 12, h: 0.1, color: '#d98f4a', plain: true });
  b.blocks.push({ u: pu - 3, v: pv, w: 3, d: 3, h: 2.2, color: BRIGHT[(rnd() * BRIGHT.length) | 0], plain: true }, { u: pu - 3, v: pv, w: 3.4, d: 3.4, h: 0.3, y0: 2.2, color: '#f2b134', plain: true });
  b.blocks.push({ u: pu + 0.4, v: pv, w: 4, d: 1, h: 1.1, color: '#3f8fd0', plain: true });
  for (const du of [3.5, 6]) b.blocks.push({ u: pu + du, v: pv, w: 0.25, d: 3.4, h: 2.4, color: '#c8443a', plain: true });
  b.blocks.push({ u: pu + 4.75, v: pv, w: 2.8, d: 0.25, h: 0.25, y0: 2.4, color: '#c8443a', plain: true });
  // Bandstand where the paths cross the front lawn.
  canopy(b, -flip * hw * 0.5, b.d * 0.28, 7, 7, 3.2, '#f4efe0');
  b.blocks.push({ u: -flip * hw * 0.5, v: b.d * 0.28, w: 7.6, d: 7.6, h: 0.5, color: '#cfc8b8', plain: true });
  // Flower beds along the main path, and benches.
  for (let v = 8; v < b.d - 6; v += 9) for (const su of [-1, 1]) {
    b.blocks.push({ u: su * 3.4, v, w: 2, d: 4, h: 0.35, color: BRIGHT[(rnd() * BRIGHT.length) | 0], plain: true });
    b.blocks.push({ u: su * 5.6, v: v + 4.5, w: 0.6, d: 1.8, h: 0.5, color: '#7a5a3c', plain: true });
  }
  b.trees = [];
  for (let k = 0; k < Math.round((b.w * b.d) / 130); k++) {
    const u = -hw + rnd() * hw * 2, v = 4 + rnd() * (b.d - 8);
    if (Math.abs(u) < 3 || Math.abs(v - b.d / 2) < 3 || Math.hypot(u - flip * hw * 0.52, v - b.d * 0.72) < 11 * ps || Math.hypot(u - pu, v - pv) < 10 || (v < 18 && u * flip > hw - (cw + 2))) continue;
    if (big && (Math.hypot(u, v - b.d / 2) < 6 || Math.hypot(u - flip * hw * 0.5, v - b.d * 0.32) < 9)) continue;
    b.trees.push({ u, v, s: 0.9 + rnd() * 0.6 });
  }
  b.sign = { text: PARK_NAMES[(rnd() * PARK_NAMES.length) | 0], bg: '#2f6f4a', fg: '#f4efe0' };
}

/** A pitch with its lines, at (u, v), `w` across and `d` deep. */
function pitch(b: Building, u: number, v: number, w: number, d: number, grass = '#3f9c32'): void {
  b.blocks.push({ u, v, w, d, h: 0.07, color: grass, plain: true });
  for (let k = 0; k < 6; k++) if (k % 2) b.blocks.push({ u, v: v - d / 2 + (k + 0.5) * (d / 6), w, d: d / 6, h: 0.08, color: '#4aa83c', plain: true }); // mown stripes
  const L = '#f4f4f0';
  for (const [du, dv, lw, ld] of [[0, -d / 2, w, 0.4], [0, d / 2, w, 0.4], [-w / 2, 0, 0.4, d], [w / 2, 0, 0.4, d], [0, 0, w, 0.4]]) b.blocks.push({ u: u + du, v: v + dv, w: lw, d: ld, h: 0.1, color: L, plain: true });
  b.blocks.push({ u, v, w: 6, d: 6, h: 0.09, color: L, plain: true }, { u, v, w: 5.2, d: 5.2, h: 0.095, color: grass, plain: true }); // centre circle, near enough (under the halfway line, not in its plane)
  for (const e of [-1, 1]) b.blocks.push({ u, v: v + e * (d / 2 - 0.3), w: 5, d: 0.25, h: 2.2, color: L, plain: true }); // goals
}

/** Community sports fields: a football pitch with bleachers, a ball diamond, tennis and basketball courts, a clubhouse. */
export function sportsLayout(b: Building, rnd: () => number): void {
  if (sizeOf(b) !== 'medium') return sportsSized(b, rnd, sizeOf(b) === 'large');
  const flip = rnd() < 0.5 ? -1 : 1;
  b.blocks.push({ u: 0, v: b.d / 2 + 8, w: b.w - 4, d: b.d - 20, h: 0.05, color: '#74b558', plain: true });
  pitch(b, flip * 22, 58, 44, 62);
  for (let r = 0; r < 3; r++) b.blocks.push({ u: flip * (46.5 + r * 1.3), v: 58, w: 1.3, d: 34, h: 0.9 + r * 0.9, color: r % 2 ? '#a7abb2' : '#8d9198', plain: true }); // bleachers
  // Ball diamond.
  const du = -flip * 30, dv = 70;
  b.blocks.push({ u: du, v: dv, w: 34, d: 34, h: 0.07, color: '#4fae3a', plain: true }, { u: du, v: dv - 6, w: 15, d: 15, h: 0.09, color: '#c49a6c', plain: true });
  b.blocks.push({ u: du, v: dv - 17.5, w: 12, d: 0.3, h: 3.4, color: '#8d9198', plain: true }); // backstop
  // Courts: two tennis, one basketball.
  for (const k of [0, 1]) {
    const cu = -flip * (20 + k * 18), cv = 36;
    b.blocks.push({ u: cu, v: cv, w: 15, d: 28, h: 0.07, color: '#3a7f5f', plain: true }, { u: cu, v: cv, w: 11, d: 23.8, h: 0.09, color: '#2f6fa8', plain: true }, { u: cu, v: cv, w: 12, d: 0.15, h: 1, color: '#f4f4f0', plain: true });
  }
  b.blocks.push({ u: flip * 22, v: 16, w: 15, d: 9, h: 0.08, color: '#b5523b', plain: true });
  for (const e of [-1, 1]) b.blocks.push({ u: flip * 22 + e * 7, v: 16, w: 0.2, d: 1.8, h: 3, color: '#f4f4f0', plain: true });
  b.blocks.push({ u: 0, v: 26, w: 12, d: 8, h: 4, color: ['#e3dccb', '#c9b8a6', '#d9cdb5'][(rnd() * 3) | 0], roof: 'gable', rise: 2.2, roofColor: '#3f6f8f' }); // clubhouse
  for (const [u, v] of [[flip * 2, 92], [flip * 44, 92], [flip * 2, 26], [flip * 44, 26]]) b.blocks.push({ u, v, w: 0.5, d: 0.5, h: 13, color: '#9aa0a6', plain: true }, { u, v, w: 2.6, d: 0.6, h: 1.2, y0: 13, color: '#f4f4e6', plain: true }); // floodlights
  stallRows(b, -34, 34, 2, 14);
  b.trees = [...(b.trees ?? [])];
  for (let u = -b.w / 2 + 5; u < b.w / 2 - 3; u += 12) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.4 });
  b.sign = { text: ['COMMUNITY SPORTS PARK', 'RECREATION GROUND', 'ATHLETIC FIELDS'][(rnd() * 3) | 0], bg: '#2f6f4a', fg: '#ffffff' };
}

/** A tennis court at (u, v), net across the middle. */
function tennis(b: Building, u: number, v: number): void {
  b.blocks.push({ u, v, w: 15, d: 28, h: 0.07, color: '#3a7f5f', plain: true }, { u, v, w: 11, d: 23.8, h: 0.09, color: '#2f6fa8', plain: true }, { u, v, w: 12, d: 0.15, h: 1, color: '#f4f4f0', plain: true });
}
/** A basketball court at (u, v), hoops at each end. */
function hoops(b: Building, u: number, v: number): void {
  b.blocks.push({ u, v, w: 15, d: 9, h: 0.08, color: '#b5523b', plain: true });
  for (const e of [-1, 1]) b.blocks.push({ u: u + e * 7, v, w: 0.2, d: 1.8, h: 3, color: '#f4f4f0', plain: true });
}
/** A floodlight mast `h` tall. */
function mast(b: Building, u: number, v: number, h: number): void {
  b.blocks.push({ u, v, w: 0.5, d: 0.5, h, color: '#9aa0a6', plain: true }, { u, v, w: 2.6, d: 0.6, h: 1.2, y0: h, color: '#f4f4e6', plain: true });
}
const CLUBHOUSE = ['#e3dccb', '#c9b8a6', '#d9cdb5'];

/**
 * A rec ground (small: one pitch with a stand, a tennis and a basketball court, a hut of a clubhouse) or a
 * sports complex (large: a lit main pitch with a bigger stand, a junior pitch, a ball diamond, four tennis and
 * two basketball courts, a proper clubhouse and two rows of parking).
 */
function sportsSized(b: Building, rnd: () => number, big: boolean): void {
  const flip = rnd() < 0.5 ? -1 : 1;
  b.blocks.push({ u: 0, v: b.d / 2 + 8, w: b.w - 4, d: b.d - 20, h: 0.05, color: '#74b558', plain: true });
  const pu = flip * (big ? 26 : 18), pv = big ? 60 : 45, pw = big ? 44 : 36, pd = big ? 62 : 50;
  pitch(b, pu, pv, pw, pd);
  for (let r = 0; r < (big ? 4 : 3); r++) b.blocks.push({ u: flip * (pw + (big ? 6.5 : 2.5) + r * 1.3), v: pv, w: 1.3, d: big ? 34 : 26, h: 0.9 + r * 0.9, color: r % 2 ? '#a7abb2' : '#8d9198', plain: true }); // bleachers
  const lu = [pu - flip * (pw / 2 + 2), pu + flip * (pw / 2 + 2)];
  for (const u of lu) for (const v of [pv - pd / 2 - 1, pv + pd / 2 + 1]) mast(b, u, v, big ? 15 : 11);
  if (big) {
    pitch(b, flip * 28, 114, 36, 26); // junior pitch
    const du = -flip * 40, dv = 92; // ball diamond
    b.blocks.push({ u: du, v: dv, w: 34, d: 34, h: 0.07, color: '#4fae3a', plain: true }, { u: du, v: dv - 6, w: 15, d: 15, h: 0.09, color: '#c49a6c', plain: true });
    b.blocks.push({ u: du, v: dv - 17.5, w: 12, d: 0.3, h: 3.4, color: '#8d9198', plain: true }); // backstop
    for (let k = 0; k < 4; k++) tennis(b, -flip * (16 + k * 16), 42);
    for (const u of [16, 34]) hoops(b, -flip * u, 122);
    b.blocks.push({ u: flip * 64, v: 16, w: 14, d: 9, h: 4, color: pick(CLUBHOUSE, rnd), roof: 'gable', rise: 2.4, roofColor: '#3f6f8f' }); // clubhouse
    stallRows(b, -50, 50, 2, 22);
  } else {
    tennis(b, -flip * 12, 34);
    hoops(b, -flip * 22, 62);
    b.blocks.push({ u: -flip * 32, v: 30, w: 10, d: 7, h: 3.6, color: pick(CLUBHOUSE, rnd), roof: 'gable', rise: 2, roofColor: '#3f6f8f' }); // clubhouse
    stallRows(b, -26, 26, 2, 15);
  }
  b.trees = [...(b.trees ?? [])];
  for (let u = -b.w / 2 + 5; u < b.w / 2 - 3; u += 12) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.4 });
  b.sign = { text: pick(['COMMUNITY SPORTS PARK', 'RECREATION GROUND', 'ATHLETIC FIELDS'], rnd), bg: '#2f6f4a', fg: '#ffffff' };
}

/** A stadium: stepped stands all round a pitch, a roof over the main one, floodlight towers, and a sea of parking. */
export function stadiumLayout(b: Building, rnd: () => number): void {
  if (sizeOf(b) !== 'medium') return (sizeOf(b) === 'large' ? bowlLayout : groundLayout)(b, rnd);
  const team = BRIGHT[(rnd() * BRIGHT.length) | 0], su = 0, sv = 104;
  pitch(b, su, sv, 46, 70);
  b.blocks.push({ u: su, v: sv, w: 58, d: 82, h: 0.05, color: '#b5523b', plain: true }); // running track under the pitch's edge
  for (let r = 0; r < 6; r++) {
    const c = r % 2 ? team : '#d5d8dc', h = 2 + r * 2.2, o = 30.5 + r * 2.4;
    for (const e of [-1, 1]) {
      b.blocks.push({ u: su + e * o, v: sv, w: 2.4, d: 84 + r * 4.8, h, color: c, plain: true }); // long sides
      b.blocks.push({ u: su, v: sv + e * (42.5 + r * 2.4), w: 58 + r * 4.8, d: 2.4, h, color: c, plain: true }); // ends
    }
  }
  b.blocks.push({ u: su - 38, v: sv, w: 15, d: 96, h: 1, y0: 17, color: '#e9ebec', plain: true }, { u: su + 38, v: sv, w: 15, d: 96, h: 1, y0: 17, color: '#e9ebec', plain: true }); // roofs over the side stands
  for (const eu of [-1, 1]) for (const ev of [-1, 1]) b.blocks.push({ u: su + eu * 47, v: sv + ev * 58, w: 1.6, d: 1.6, h: 34, color: '#9aa0a6', plain: true }, { u: su + eu * 47, v: sv + ev * 58, w: 7, d: 1.2, h: 4, y0: 33, color: '#f7f6e4', plain: true });
  b.blocks.push({ u: su, v: 44.5, w: 30, d: 6, h: 9, color: '#d5d8dc', roof: 'flat' }); // the main entrance
  b.blocks.push({ u: su, v: 41.4, w: 30.4, d: 0.3, h: 2.4, y0: 6, color: team, plain: true });
  stallRows(b, -82, 82, 4, 38);
  stallRows(b, -82, -52, 44, 160);
  stallRows(b, 52, 82, 44, 160);
  b.sign = { text: STADIUM_NAMES[(rnd() * STADIUM_NAMES.length) | 0], bg: team, fg: '#ffffff' };
}

/** One step of stands, `h` tall, 2.4 m deep: along a long side (e = ±1 on u) at `o` from the pitch's middle, or across an end (on v). */
function tier(b: Building, sv: number, e: number, side: boolean, o: number, len: number, h: number, color: string): void {
  b.blocks.push(side ? { u: e * o, v: sv, w: 2.4, d: len, h, color, plain: true } : { u: 0, v: sv + e * o, w: len, d: 2.4, h, color, plain: true });
}

/**
 * The small stadium: a town's football ground. A covered main stand with the club's offices behind it,
 * low terraces on the other three sides, four lighting poles, and parking in front and down one side.
 */
function groundLayout(b: Building, rnd: () => number): void {
  const team = pick(BRIGHT, rnd), flip = rnd() < 0.5 ? -1 : 1, sv = 72;
  pitch(b, 0, sv, 46, 70);
  b.blocks.push({ u: 0, v: sv, w: 52, d: 76, h: 0.05, color: '#4aa83c', plain: true }); // the grass round the pitch
  for (let r = 0; r < 5; r++) tier(b, sv, -flip, true, 27.5 + r * 2.4, 64 + r * 2, 2 + r * 2, r % 2 ? team : '#d5d8dc'); // main stand
  b.blocks.push({ u: -flip * 33, v: sv, w: 13, d: 72, h: 0.8, y0: 12, color: '#e9ebec', plain: true }); // its roof
  for (const dv of [-30, -10, 10, 30]) b.blocks.push({ u: -flip * 38.6, v: sv + dv, w: 0.5, d: 0.5, h: 12, color: '#9aa0a6', plain: true });
  b.blocks.push({ u: -flip * 46, v: sv, w: 12, d: 50, h: 7, color: '#d5d8dc', roof: 'flat', windows: 'bands', glass: '#4f6f8f' }); // club offices
  for (let r = 0; r < 3; r++) tier(b, sv, flip, true, 27.5 + r * 2.4, 70, 1.5 + r * 1.5, r % 2 ? team : '#bfc3c8'); // terraces
  for (const e of [-1, 1]) for (let r = 0; r < 2; r++) tier(b, sv, e, false, 39.5 + r * 2.4, 46 + r * 2, 1.5 + r * 1.5, r % 2 ? team : '#bfc3c8');
  for (const eu of [-1, 1]) for (const ev of [-1, 1]) b.blocks.push({ u: eu * 34, v: sv + ev * 42, w: 1, d: 1, h: 24, color: '#9aa0a6', plain: true }, { u: eu * 34, v: sv + ev * 42, w: 5, d: 1.2, h: 3, y0: 23, color: '#f7f6e4', plain: true });
  b.blocks.push({ u: 0, v: 26, w: 20, d: 5, h: 5, color: '#d5d8dc', roof: 'flat' }); // turnstiles
  b.blocks.push({ u: 0, v: 23.4, w: 20.4, d: 0.3, h: 1.6, y0: 3, color: team, plain: true });
  stallRows(b, -60, 60, 2, 22);
  stallRows(b, flip > 0 ? 38 : -62, flip > 0 ? 62 : -38, 32, 124);
  b.trees = [...(b.trees ?? [])];
  for (const dv of [-24, -8, 8, 24]) b.trees.push({ u: -flip * 58, v: sv + dv, s: 1 + rnd() * 0.3 });
  b.sign = { text: pick(STADIUM_NAMES, rnd), bg: team, fg: '#ffffff' };
}

/**
 * The large stadium: a big bowl. Nine steps of stands all round, rising to seven storeys, roofed all the way
 * round, tall floodlight towers at the corners, a concourse at the gate, a training pitch behind and acres of parking.
 */
function bowlLayout(b: Building, rnd: () => number): void {
  const team = pick(BRIGHT, rnd), sv = 125;
  pitch(b, 0, sv, 46, 70);
  b.blocks.push({ u: 0, v: sv, w: 58, d: 82, h: 0.05, color: '#b5523b', plain: true }); // running track
  for (let r = 0; r < 9; r++) {
    const c = r % 2 ? team : '#d5d8dc', h = 2 + r * 2.6;
    for (const e of [-1, 1]) {
      tier(b, sv, e, true, 30.5 + r * 2.4, 84 + r * 4.8, h, c);
      tier(b, sv, e, false, 42.5 + r * 2.4, 58 + r * 4.8, h, c);
    }
  }
  for (const e of [-1, 1]) { // the roof ring
    b.blocks.push({ u: e * 43, v: sv, w: 18, d: 124, h: 1, y0: 24, color: '#e9ebec', plain: true });
    b.blocks.push({ u: 0, v: sv + e * 55, w: 68, d: 18, h: 1, y0: 24, color: '#e9ebec', plain: true });
  }
  for (const eu of [-1, 1]) for (const ev of [-1, 1]) b.blocks.push({ u: eu * 56, v: sv + ev * 68, w: 2, d: 2, h: 46, color: '#9aa0a6', plain: true }, { u: eu * 56, v: sv + ev * 68, w: 8, d: 1.4, h: 4.5, y0: 45, color: '#f7f6e4', plain: true });
  b.blocks.push({ u: 0, v: 52, w: 50, d: 8, h: 12, color: '#d5d8dc', roof: 'flat', windows: 'curtain', glass: '#6f8fa8' }); // the concourse
  b.blocks.push({ u: 0, v: 47.9, w: 50.4, d: 0.3, h: 2.8, y0: 8.6, color: team, plain: true });
  pitch(b, 0, 212, 46, 28); // training pitch
  stallRows(b, -112, 112, 4, 46);
  stallRows(b, -112, -62, 54, 226);
  stallRows(b, 62, 112, 54, 226);
  b.sign = { text: pick(STADIUM_NAMES, rnd), bg: team, fg: '#ffffff' };
}

/** A multiplex: a big dark box, a bright lobby with a marquee, and a tall fin sign. */
export function cinemaLayout(b: Building, rnd: () => number): void {
  if (sizeOf(b) !== 'medium') return cinemaSized(b, rnd, sizeOf(b) === 'large');
  const box = ['#4a3f5c', '#3d4a63', '#5c3f47'][(rnd() * 3) | 0], neon = BRIGHT[(rnd() * BRIGHT.length) | 0], flip = rnd() < 0.5 ? -1 : 1;
  b.blocks.push({ u: 0, v: 64, w: 62, d: 34, h: 13, color: box, roof: 'flat', plain: true });
  b.blocks.push({ u: 0, v: 64, w: 62.4, d: 34.4, h: 0.8, y0: 11, color: neon, plain: true });
  b.blocks.push({ u: 0, v: 44, w: 30, d: 8, h: 8, color: '#f4efe0', roof: 'flat', windows: 'curtain', glass: '#7fc3e0' }); // lobby
  b.blocks.push({ u: 0, v: 38.5, w: 34, d: 4, h: 1.4, y0: 4.2, color: neon, plain: true }); // marquee
  b.blocks.push({ u: 0, v: 36.4, w: 30, d: 0.3, h: 1, y0: 4.4, color: '#fff7d6', plain: true });
  b.blocks.push({ u: flip * 19, v: 45, w: 1.4, d: 5, h: 19, color: neon, plain: true }); // the fin
  for (let k = 0; k < 5; k++) b.blocks.push({ u: -24 + k * 12, v: 46.9, w: 4, d: 0.2, h: 5.5, y0: 1.5, color: BRIGHT[(k + 1) % BRIGHT.length], plain: true }); // posters
  stallRows(b, -38, 38, 4, 34);
  b.sign = { text: CINEMA_NAMES[(rnd() * CINEMA_NAMES.length) | 0], bg: neon, fg: '#ffffff' };
}

/**
 * A neighbourhood picture house (small: a few screens in a lower box, a narrow lobby, a shorter fin) or a
 * megaplex (large: a long hall of screens, a taller IMAX box beside it, a wide glass lobby, a towering fin).
 */
function cinemaSized(b: Building, rnd: () => number, big: boolean): void {
  const box = pick(['#4a3f5c', '#3d4a63', '#5c3f47'], rnd), neon = pick(BRIGHT, rnd), flip = rnd() < 0.5 ? -1 : 1;
  const hall = (u: number, v: number, w: number, d: number, h: number, color: string) => {
    b.blocks.push({ u, v, w, d, h, color, roof: 'flat', plain: true }, { u, v, w: w + 0.4, d: d + 0.4, h: 0.8, y0: h - 2, color: neon, plain: true });
  };
  const lv = big ? 57 : 30.5, lw = big ? 50 : 22, ld = big ? 10 : 7, lh = big ? 9 : 7, front = lv - ld / 2;
  if (big) {
    hall(-flip * 12, 82, 70, 40, 15, box);
    hall(flip * 36, 80, 26, 36, 19, '#2a2a34'); // IMAX
  } else hall(0, 46, 40, 24, 10, box);
  b.blocks.push({ u: 0, v: lv, w: lw, d: ld, h: lh, color: '#f4efe0', roof: 'flat', windows: 'curtain', glass: '#7fc3e0' }); // lobby
  b.blocks.push({ u: 0, v: front - 1.5, w: lw + 4, d: 4, h: 1.4, y0: lh - 3.8, color: neon, plain: true }); // marquee
  b.blocks.push({ u: 0, v: front - 3.6, w: lw, d: 0.3, h: 1, y0: lh - 3.6, color: '#fff7d6', plain: true });
  b.blocks.push({ u: flip * (lw / 2 + 4), v: lv, w: 1.4, d: 5, h: big ? 24 : 13, color: neon, plain: true }); // the fin
  const posters = big ? [-44, -36, 36, 44] : [-16, 16], pv = big ? 61.9 : 33.9;
  posters.forEach((u, k) => b.blocks.push({ u, v: pv, w: 4, d: 0.2, h: 5.5, y0: 1.5, color: BRIGHT[(k + 1) % BRIGHT.length], plain: true })); // posters
  if (big) stallRows(b, -52, 52, 3, 47);
  else stallRows(b, -28, 28, 2, 22);
  b.sign = { text: pick(CINEMA_NAMES, rnd), bg: neon, fg: '#ffffff' };
}

/** A fairground: a big wheel, a coaster's hills, a carousel, striped tents, and an arch over the gate. */
/** The big wheel at (wu, wv): two legs, a hub, and n gondolas round a rim of radius R. */
function wheel(b: Building, wu: number, wv: number, R: number, n: number): void {
  const top = R + 3.5;
  for (const e of [-1, 1]) b.blocks.push({ u: wu + e * 4, v: wv, w: 0.9, d: 0.9, h: top, color: '#e9ebec', plain: true });
  b.blocks.push({ u: wu, v: wv, w: 9, d: 1.6, h: 1.4, y0: top - 0.7, color: '#c8443a', plain: true });
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2, du = Math.cos(a) * R, y = top + Math.sin(a) * R;
    b.blocks.push({ u: wu + du, v: wv, w: 2.2, d: 2, h: 1.8, y0: y - 0.9, color: BRIGHT[k % BRIGHT.length], plain: true });
    b.blocks.push({ u: wu + du / 2, v: wv, w: Math.max(0.4, Math.abs(du)), d: 0.3, h: 0.3, y0: top + (Math.sin(a) * R) / 2, color: '#d5d8dc', plain: true });
  }
}

/** A coaster: n posts from u0 heading `dir` along v, the track rising and falling between `lo` and lo + amp after a lift hill. */
function coaster(b: Building, u0: number, dir: number, v: number, n: number, lo: number, amp: number, lift: number): void {
  for (let k = 0; k < n; k++) {
    const u = u0 + dir * k * 3.4, h = lo + amp * Math.abs(Math.sin(k * 0.42)) + (k < 6 ? k * lift : 0);
    b.blocks.push({ u, v, w: 0.5, d: 0.5, h, color: '#f4f4f0', plain: true }, { u, v, w: 3.6, d: 1.6, h: 0.5, y0: h, color: '#c8443a', plain: true });
  }
}

/** Striped tents in a row at v, from u0 heading `dir`, 13 m apart. */
function tents(b: Building, u0: number, dir: number, v: number, n: number): void {
  for (let k = 0; k < n; k++) b.blocks.push({ u: u0 + dir * k * 13, v, w: 9, d: 8, h: 3, color: k % 2 ? '#f4f4f0' : BRIGHT[(k + 2) % BRIGHT.length], roof: 'hip', rise: 3.4, roofColor: k % 2 ? BRIGHT[k % BRIGHT.length] : '#f4f4f0', plain: true });
}

/** The gate: two posts `gw` apart and an arch, at v. */
function gate(b: Building, v: number, gw: number, h: number): void {
  for (const e of [-1, 1]) b.blocks.push({ u: e * (gw / 2), v, w: 2, d: 2, h, color: '#f2b134', plain: true });
  b.blocks.push({ u: 0, v, w: gw + 2, d: 2, h: 2.2, y0: h, color: '#e05a47', plain: true });
}

export function amusementLayout(b: Building, rnd: () => number): void {
  if (sizeOf(b) !== 'medium') return amusementSized(b, rnd, sizeOf(b) === 'large');
  const flip = rnd() < 0.5 ? -1 : 1;
  b.blocks.push({ u: 0, v: 76, w: b.w - 6, d: 82, h: 0.06, color: '#d9cfb6', plain: true }); // the midway
  wheel(b, flip * 36, 96, 15, 14);
  // The coaster: a track of posts along the back, rising and falling.
  coaster(b, -flip * 56, flip, 112, 26, 5, 9, 1.6);
  // Carousel, tents and stalls.
  b.blocks.push({ u: -flip * 30, v: 70, w: 12, d: 12, h: 3.4, color: '#f7e7b0', roof: 'hip', rise: 4, roofColor: '#e05a47', plain: true });
  tents(b, -flip * 8, -flip, 92, 4);
  for (let k = 0; k < 6; k++) b.blocks.push({ u: -50 + k * 9, v: 52, w: 6, d: 4, h: 2.6, color: BRIGHT[k % BRIGHT.length], roof: 'flat', plain: true });
  gate(b, 40, 14, 8);
  stallRows(b, -62, 62, 4, 34);
  b.sign = { text: FUN_NAMES[(rnd() * FUN_NAMES.length) | 0], bg: '#e05a47', fg: '#fff7d6' };
}

/**
 * A family funfair (small: a smaller wheel, a kiddie coaster, a carousel, two tents) or a theme park (large: a
 * giant wheel, a long coaster along the back, a drop tower, a log flume, bumper cars, six tents and a row of stalls).
 */
function amusementSized(b: Building, rnd: () => number, big: boolean): void {
  const flip = rnd() < 0.5 ? -1 : 1, mv0 = big ? 46 : 32;
  b.blocks.push({ u: 0, v: (mv0 + b.d - 3) / 2, w: b.w - 6, d: b.d - 3 - mv0, h: 0.06, color: '#d9cfb6', plain: true }); // the midway
  if (big) {
    wheel(b, flip * 48, 120, 20, 18);
    coaster(b, -flip * 82, flip, 152, 48, 6, 13, 2.2);
    // Drop tower: a mast, the ring of seats somewhere up it, a pad.
    b.blocks.push({ u: -flip * 72, v: 128, w: 8, d: 8, h: 0.3, color: '#bfc3c8', plain: true }, { u: -flip * 72, v: 128, w: 3, d: 3, h: 52, color: '#e9ebec', plain: true });
    b.blocks.push({ u: -flip * 72, v: 128, w: 6, d: 6, h: 1.5, y0: 10 + rnd() * 36, color: pick(BRIGHT, rnd), plain: true });
    // Log flume: a raised channel on posts, ending in a splash pool.
    b.blocks.push({ u: -flip * 20, v: 138, w: 70, d: 3, h: 0.8, y0: 4, color: '#4fa9d6', plain: true }, { u: flip * 20, v: 138, w: 10, d: 8, h: 0.12, color: '#4fa9d6', plain: true });
    for (let k = 0; k < 11; k++) b.blocks.push({ u: -flip * (54 - k * 7), v: 138, w: 0.5, d: 0.5, h: 4, color: '#8a6a4a', plain: true });
    // Bumper cars under a canopy.
    b.blocks.push({ u: flip * 20, v: 90, w: 16, d: 12, h: 0.2, color: '#5a5f68', plain: true });
    canopy(b, flip * 20, 90, 16, 12, 4, '#f2b134');
    b.blocks.push({ u: -flip * 40, v: 90, w: 14, d: 14, h: 3.6, color: '#f7e7b0', roof: 'hip', rise: 4.4, roofColor: '#e05a47', plain: true }); // carousel
    tents(b, -flip * 10, -flip, 110, 6);
    for (let k = 0; k < 10; k++) b.blocks.push({ u: -82 + k * 9, v: 62, w: 6, d: 4, h: 2.6, color: BRIGHT[k % BRIGHT.length], roof: 'flat', plain: true });
    gate(b, 50, 20, 10);
    stallRows(b, -86, 86, 4, 44);
  } else {
    wheel(b, flip * 28, 70, 11, 12);
    coaster(b, -flip * 44, flip, 84, 14, 3, 4, 0.8);
    b.blocks.push({ u: -flip * 24, v: 56, w: 12, d: 12, h: 3.4, color: '#f7e7b0', roof: 'hip', rise: 4, roofColor: '#e05a47', plain: true }); // carousel
    tents(b, -flip * 8, -flip, 72, 2);
    for (let k = 0; k < 4; k++) b.blocks.push({ u: -27 + k * 9, v: 42, w: 6, d: 4, h: 2.6, color: BRIGHT[k % BRIGHT.length], roof: 'flat', plain: true });
    gate(b, 35, 12, 7);
    stallRows(b, -46, 46, 3, 30);
  }
  b.sign = { text: pick(FUN_NAMES, rnd), bg: '#e05a47', fg: '#fff7d6' };
}
