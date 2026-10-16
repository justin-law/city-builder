import type { Building } from '../buildings';
import { BRIGHT, canopy, localSpace, stallRows } from '../layoutParts';

// ---- parks, sport and entertainment: places that make the homes around them nicer to live in (see living.ts)

const PARK_NAMES = ['CITY PARK', 'WILLOW GREEN', 'FOUNDERS PARK', 'MEADOW COMMON'], CINEMA_NAMES = ['CINEPLEX 12', 'STARLITE CINEMAS', 'THE ROXY', 'MEGAPLEX'];
const STADIUM_NAMES = ['SPRAWLVILLE FIELD', 'MEGAMART ARENA', 'MUNICIPAL STADIUM'], FUN_NAMES = ['FUNLAND', 'WONDER PIER', 'THRILL CITY'];

/** A neighbourhood park: lawn, paths, a pond, a playground, a bandstand, and a lot of trees. */
export function parkLayout(b: Building, rnd: () => number): void {
  const flip = rnd() < 0.5 ? -1 : 1, hw = b.w / 2 - 2;
  // Lawn everywhere but a small car park in one front corner.
  b.blocks.push({ u: 0, v: b.d / 2 + 7, w: b.w - 4, d: b.d - 18, h: 0.06, color: '#74b558', plain: true });
  b.blocks.push({ u: -flip * 13, v: 9, w: b.w - 30, d: 14, h: 0.06, color: '#74b558', plain: true });
  b.paved.push({ u: flip * (hw - 13), v: 8, w: 26, d: 16 });
  for (let k = 0; k < 8; k++) b.spaces.push(localSpace(b, flip * (hw - 2.5 - k * 3), 9, 1));
  b.blocks.push({ u: 0, v: b.d / 2, w: 2.4, d: b.d - 4, h: 0.08, color: '#dcd3bd', plain: true }, { u: 0, v: b.d / 2, w: b.w - 4, d: 2.4, h: 0.08, color: '#dcd3bd', plain: true });
  // Pond, with a paler shore.
  b.blocks.push({ u: flip * hw * 0.52, v: b.d * 0.72, w: 19, d: 15, h: 0.09, color: '#d9d2b8', plain: true }, { u: flip * hw * 0.52, v: b.d * 0.72, w: 16, d: 12, h: 0.11, color: '#4fa9d6', plain: true });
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
    if (Math.abs(u) < 3 || Math.abs(v - b.d / 2) < 3 || Math.hypot(u - flip * hw * 0.52, v - b.d * 0.72) < 11 || Math.hypot(u - pu, v - pv) < 10 || (v < 18 && u * flip > hw - 28)) continue;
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
  b.blocks.push({ u, v, w: 6, d: 6, h: 0.09, color: L, plain: true }, { u, v, w: 5.2, d: 5.2, h: 0.1, color: grass, plain: true }); // centre circle, near enough
  for (const e of [-1, 1]) b.blocks.push({ u, v: v + e * (d / 2 - 0.3), w: 5, d: 0.25, h: 2.2, color: L, plain: true }); // goals
}

/** Community sports fields: a football pitch with bleachers, a ball diamond, tennis and basketball courts, a clubhouse. */
export function sportsLayout(b: Building, rnd: () => number): void {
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

/** A stadium: stepped stands all round a pitch, a roof over the main one, floodlight towers, and a sea of parking. */
export function stadiumLayout(b: Building, rnd: () => number): void {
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

/** A multiplex: a big dark box, a bright lobby with a marquee, and a tall fin sign. */
export function cinemaLayout(b: Building, rnd: () => number): void {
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

/** A fairground: a big wheel, a coaster's hills, a carousel, striped tents, and an arch over the gate. */
export function amusementLayout(b: Building, rnd: () => number): void {
  const flip = rnd() < 0.5 ? -1 : 1;
  b.blocks.push({ u: 0, v: 76, w: b.w - 6, d: 82, h: 0.06, color: '#d9cfb6', plain: true }); // the midway
  // The wheel: two legs, a hub, and gondolas round the rim.
  const wu = flip * 36, wv = 96, R = 15, top = R + 3.5;
  for (const e of [-1, 1]) b.blocks.push({ u: wu + e * 4, v: wv, w: 0.9, d: 0.9, h: top, color: '#e9ebec', plain: true });
  b.blocks.push({ u: wu, v: wv, w: 9, d: 1.6, h: 1.4, y0: top - 0.7, color: '#c8443a', plain: true });
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * Math.PI * 2, du = Math.cos(a) * R, y = top + Math.sin(a) * R;
    b.blocks.push({ u: wu + du, v: wv, w: 2.2, d: 2, h: 1.8, y0: y - 0.9, color: BRIGHT[k % BRIGHT.length], plain: true });
    b.blocks.push({ u: wu + du / 2, v: wv, w: Math.max(0.4, Math.abs(du)), d: 0.3, h: 0.3, y0: top + (Math.sin(a) * R) / 2, color: '#d5d8dc', plain: true });
  }
  // The coaster: a track of posts along the back, rising and falling.
  for (let k = 0; k < 26; k++) {
    const u = -flip * 56 + flip * k * 3.4, h = 5 + 9 * Math.abs(Math.sin(k * 0.42)) + (k < 6 ? k * 1.6 : 0);
    b.blocks.push({ u, v: 112, w: 0.5, d: 0.5, h, color: '#f4f4f0', plain: true }, { u, v: 112, w: 3.6, d: 1.6, h: 0.5, y0: h, color: '#c8443a', plain: true });
  }
  // Carousel, tents and stalls.
  b.blocks.push({ u: -flip * 30, v: 70, w: 12, d: 12, h: 3.4, color: '#f7e7b0', roof: 'hip', rise: 4, roofColor: '#e05a47', plain: true });
  for (let k = 0; k < 4; k++) b.blocks.push({ u: -flip * (8 + k * 13), v: 92, w: 9, d: 8, h: 3, color: k % 2 ? '#f4f4f0' : BRIGHT[(k + 2) % BRIGHT.length], roof: 'hip', rise: 3.4, roofColor: k % 2 ? BRIGHT[k % BRIGHT.length] : '#f4f4f0', plain: true });
  for (let k = 0; k < 6; k++) b.blocks.push({ u: -50 + k * 9, v: 52, w: 6, d: 4, h: 2.6, color: BRIGHT[k % BRIGHT.length], roof: 'flat', plain: true });
  // The gate.
  for (const e of [-1, 1]) b.blocks.push({ u: e * 7, v: 40, w: 2, d: 2, h: 8, color: '#f2b134', plain: true });
  b.blocks.push({ u: 0, v: 40, w: 16, d: 2, h: 2.2, y0: 8, color: '#e05a47', plain: true });
  stallRows(b, -62, 62, 4, 34);
  b.sign = { text: FUN_NAMES[(rnd() * FUN_NAMES.length) | 0], bg: '#e05a47', fg: '#fff7d6' };
}
