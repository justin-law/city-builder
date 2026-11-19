import type { Block, Building } from '../buildings';
import { localSpace, underground } from '../layoutParts';

// ---- the US Northeast's own houses and court apartments (world/regions.ts STYLES 89-92); its brownstones, brick walk-ups and
// triple-deckers are in buildings.ts and mainStreet.ts, its rows and shops made over in regional.ts (MAKEOVERS).

const pick = <T,>(rnd: () => number, a: readonly T[]) => a[(rnd() * a.length) | 0];
/** Clapboard and shingle: white, grey, pale yellow, sage, blue-grey, tan, barn red; asphalt roofs; black or dark green shutters. */
export const CLAPBOARD = ['#f2efe8', '#d9d6cf', '#e9dcb0', '#9fb2a4', '#a7b8c4', '#c9b79a', '#8c2f2a', '#efe9dc'];
const SHINGLE = '#8f8a80', ROOFS = ['#3a3d42', '#4a4f55', '#5a5048', '#2f3238'], SHUTTERS = ['#1f2226', '#2f4f3a', '#3a2a2a', '#2a3a5c'];
/** A Victorian's paint: sage, mustard, plum, slate blue, deep red. */
const VICTORIAN = ['#8fa37a', '#c9a03a', '#7a4a6a', '#5f7a8f', '#9a3a32', '#b9a07a'];

/**
 * A house in the US Northeast, in one of three forms: a New England colonial (two storeys of clapboard under a side gable, black
 * shutters, a canopy over the door); a Cape Cod (a storey and a half of grey shingle or white clapboard under a steep gable with two
 * dormers); a Victorian (painted, its gable end to the street, a porch along the front). A drive to a detached garage behind, a white
 * picket fence, a maple.
 */
export function neHouse(b: Building, rnd: () => number): void {
  const form = rnd() < 0.4 ? 0 : rnd() < 0.55 ? 1 : 2, roof = pick(rnd, ROOFS), side = rnd() < 0.5 ? -1 : 1, hu = -side * 1.4;
  const wall = form === 2 ? pick(rnd, VICTORIAN) : form === 1 && rnd() < 0.5 ? SHINGLE : pick(rnd, CLAPBOARD), shutters = pick(rnd, SHUTTERS);
  const w = Math.min(form === 2 ? 8.5 : form === 1 ? 10 : 11, b.w - 6.5), d = form === 2 ? 11 : 8.5, setback = 6 + rnd() * 2;
  const add = (k: Block) => b.blocks.push(k);
  add({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof });
  if (form === 0) {
    add({ u: hu, v: setback + d / 2, w, d, h: 6, color: wall, roof: 'gable', rise: 2.8, roofColor: roof, shutters });
    add({ u: hu, v: setback - 0.5, w: 2, d: 1, h: 0.4, y0: 2.5, color: '#f2efe8', roof: 'gable', rise: 0.6, roofColor: roof, plain: true }); // the door's pediment
  } else if (form === 1) {
    add({ u: hu, v: setback + d / 2, w, d, h: 3.2, color: wall, roof: 'gable', rise: 3.4, roofColor: roof, shutters });
    for (const e of [-1, 1]) add({ u: hu + e * w * 0.24, v: setback + 1.6, w: 1.8, d: 1.8, h: 1.3, y0: 3.4, color: wall, roof: 'gable', rise: 0.8, roofColor: roof, plain: true }); // the dormers
  } else {
    add({ u: hu, v: setback + d / 2, w, d, h: 6.2, color: wall, roof: 'gable', ridge: 'v', rise: 3.6, roofColor: roof });
    add({ u: hu, v: setback - 1.2, w: w + 0.6, d: 2.4, h: 0.2, y0: 2.8, color: '#efe9dc', plain: true }); // the porch's roof,
    add({ u: hu, v: setback - 2.35, w: w + 0.4, d: 0.1, h: 0.9, y0: 0.5, color: '#efe9dc', plain: true, detail: true }); // and its rail
  }
  // The drive down the side to a garage behind (a gable roof of its own), the picket fence along the street, a maple.
  const du = side * (b.w / 2 - 1.8), back = setback + d + 2;
  add({ u: du, v: back + 3, w: 3.4, d: 6, h: 2.8, color: wall === SHINGLE ? SHINGLE : '#efe9dc', roof: 'gable', rise: 1.4, roofColor: roof, plain: true });
  b.paved.push({ u: du, v: back / 2, w: 2.8, d: back, color: '#a8a49b' });
  b.spaces.push(localSpace(b, du, setback + 2, 1));
  for (const s of [-1, 1]) {
    const a = s < 0 ? -b.w / 2 + 0.3 : du + 1.6, c = s < 0 ? du - 1.6 : b.w / 2 - 0.3;
    if (c - a > 0.5) add({ u: (a + c) / 2, v: 0.3, w: c - a, d: 0.08, h: 1, color: '#f2efe8', plain: true });
  }
  b.trees = [{ u: -side * (b.w / 2 - 2.6), v: 2.4, s: 1.1 }];
  if (b.d - back > 12) b.trees.push({ u: -side * (b.w / 2 - 3), v: b.d - 4, s: 1, ...(rnd() < 0.3 ? { sp: 'conifer' as const } : {}) });
}

/**
 * Pre-war court apartments, as in Boston, Queens and the Bronx: four to six storeys of brick in a U round a planted court open to the
 * street, a pale cornice along the top, the entrance at the back of the court under a canopy, a wooden water tank on the roof.
 */
export function neCourt(b: Building, rnd: () => number): void {
  const brick = pick(rnd, ['#9a4a35', '#8e4a3a', '#a85a40', '#b8805a', '#c9a77c', '#7a3f33']), floors = 4 + ((rnd() * 3) | 0), h = floors * 3.1;
  const W = b.w - 2, front = 2.5, wing = Math.min(12, W * 0.3), depth = Math.max(18, Math.min(b.d - front - 10, 32)), backD = 12;
  const add = (k: Block) => b.blocks.push(k);
  const cornice = (u: number, face: number, w: number) => add({ u, v: face - 0.3, w: w + 0.4, d: 0.8, h: 0.7, y0: h - 0.5, color: '#e9e2d3', plain: true });
  const bv = front + depth - backD / 2;
  add({ u: 0, v: bv, w: W, d: backD, h, color: brick, roof: 'flat' }); // the range across the back,
  cornice(0, bv - backD / 2, W - 2 * wing);
  const wd = depth - backD;
  for (const s of [-1, 1]) { // and its wings forward to the street
    add({ u: s * (W / 2 - wing / 2), v: front + wd / 2, w: wing, d: wd, h, color: brick, roof: 'flat' });
    cornice(s * (W / 2 - wing / 2), front, wing);
  }
  add({ u: 0, v: front + wd - 0.7, w: 3.2, d: 1.4, h: 0.2, y0: 2.8, color: '#2f3236', plain: true }); // the canopy over the door
  b.paved.push({ u: 0, v: front + wd / 2, w: 2, d: wd, color: '#b9b2a4', noApron: true }); // the path up the court (the rest planted)
  add({ u: W / 2 - wing / 2, v: bv + 2, w: 2.6, d: 2.6, h: 2.6, y0: h + 2, tank: 2, color: '#7a5a3a', plain: true }); // the water tank
  b.trees = [{ u: -(W / 2 - wing - 2.5), v: front + wd * 0.5, s: 0.8 }, { u: W / 2 - wing - 2.5, v: front + wd * 0.5, s: 0.8 }];
  if (b.d - front - depth > 7) {
    b.paved.push({ u: 0, v: b.d - 4, w: b.w - 4, d: 7, noApron: true });
    for (let u = -b.w / 2 + 4; u < b.w / 2 - 3; u += 3.2) b.spaces.push(localSpace(b, u, b.d - 4, 1));
  }
  underground(b, Math.round(b.households * 0.3), 0, b.d - 2);
}
