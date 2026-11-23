import type { Block, Building } from '../buildings';
import { localSpace, stallRows, underground } from '../layoutParts';
import { sizeOf } from '../sizes';

/**
 * Southeast Asia's flats (the variety check, 20 November: every apartment block from Bangkok to Jakarta was the one painted slab, and
 * the bigger sizes the American set). Beside that slab (regional.ts concreteBlock, seaBlock), four more, as the region's cities build them:
 *  - shop flats (seaShopFlats): a row of shophouse bays four or five storeys high over a five-foot way, each bay its own colour;
 *  - a condominium (seaCondo): a tower or two of pale flats with balconies and air-conditioners on a podium of car-park decks, a pool on
 *    its roof, crowned with a hip of tiles, a pergola frame or a stepped top;
 *  - corridor flats (seaCorridor): the low-cost slab (Malaysia's PPR, Thailand's flats, Singapore's older blocks), an open corridor
 *    along every floor, its stair and lift cores standing proud, under a flat roof with tanks or a low hip;
 *  - a condo tower (seaTower), for the tower zones: a slender shaft over a car-park podium, a sky garden every dozen floors.
 * Each takes the lot size it is built at (sizeOf): shop flats and corridor flats come small, condos and corridor flats large.
 */

const pick = <T,>(rnd: () => number, a: readonly T[]) => a[(rnd() * a.length) | 0];
const F = 3.1; // (a storey)

export const SEA_CONDO = ['#f2efe8', '#e9e6de', '#efe6d4', '#dfe4e6', '#e8dccb', '#d9dcd6', '#f0e4d0'];
const SEA_ACCENTS = ['#c9643f', '#2f6d8c', '#7d8a8f', '#b5513a', '#3f6b4a', '#d9a441', '#8c5a8a'];
const SEA_SHOP_PAINT = ['#f2d0c0', '#cfe0d0', '#f4e3a8', '#d8e4ef', '#f6efe2', '#e9b8a8', '#bfe0d8', '#e8c890', '#c9d8a8', '#f0c8d8'];
const SEA_TILES = ['#a8442f', '#b5513a', '#8c3a2a', '#5d6168', '#4a5a6e'];
const SIGNS = ['#c0392b', '#d4302a', '#f2b134', '#1f6fb2', '#2e8b57', '#e85d75'];
const CAR_DECK = ['#b9b5ac', '#aeb0ad', '#c4bfb4'];

/**
 * A podium of car-park decks, w x d at (u, v), h tall: a storey of lobby and shops at the street, the decks over it with their open
 * fronts (dark bands along the street face). The decks are parking, not flats: plain (sizes.ts counts no homes in them), their openings
 * drawn as bands of shade.
 */
function carPodium(b: Building, rnd: () => number, u: number, v: number, w: number, d: number, h: number): void {
  const deck = pick(rnd, CAR_DECK), face = v - d / 2;
  b.blocks.push({ u, v, w, d, h: 3.2, color: deck, roof: 'flat', windows: 'bands', glass: '#3a4048' });
  b.blocks.push({ u, v, w, d, h: h - 3.2, y0: 3.2, color: deck, roof: 'flat', plain: true });
  for (let y = 3.2 + 0.9; y < h - 0.8; y += 2.9) b.blocks.push({ u, v: face - 0.05, w: w - 0.8, d: 0.12, h: 1.1, y0: y, color: '#3a3f45', plain: true });
}

/**
 * Air-conditioner condensers hung on a front (up close only): one under most flats' windows, between u0 and u1, a floor at a time from
 * y0 to y1. At most `most` of them, for the triangles.
 */
function acUnits(b: Building, rnd: () => number, u0: number, u1: number, face: number, y0: number, y1: number, most = 36): void {
  let n = 0;
  for (let y = y0 + 0.5; y < y1 - 1 && n < most; y += F) for (let u = u0 + 1.6; u < u1 - 1.2 && n < most; u += 4.2) {
    if (rnd() < 0.45) { b.blocks.push({ u: u + (rnd() - 0.5), v: face - 0.3, w: 0.9, d: 0.6, h: 0.6, y0: y, color: '#e4e4df', plain: true, detail: true }); n++; }
  }
}

/** Balcony slabs (and their rails, up close) on a front every `every` floors from floor `from`, w wide at u. */
function balconies(b: Building, u: number, w: number, face: number, y0: number, top: number, every = 1, from = 1, color = '#e9e6de'): void {
  for (let y = y0 + from * F; y < top - 1; y += every * F) {
    b.blocks.push({ u, v: face - 0.6, w, d: 1.2, h: 0.18, y0: y, color, plain: true });
    b.blocks.push({ u, v: face - 1.15, w, d: 0.08, h: 0.95, y0: y + 0.18, color: '#c9c6bf', plain: true, detail: true }); // (on the slab: from its underside, the two faces in one plane would fight)
  }
}

/** Parking for a block: stalls along the back, the rest tucked underground. */
function parkBehind(b: Building, from: number): void {
  if (b.d - from > 9) stallRows(b, -b.w / 2 + 1.5, b.w / 2 - 1.5, from, b.d - 1);
  else for (let u = -b.w / 2 + 4; u < b.w / 2 - 3; u += 3.2) b.spaces.push(localSpace(b, u, b.d - 3, 1));
  underground(b, Math.round(b.households * 0.3), 0, b.d - 2);
}

/**
 * Shop flats: a row of shophouse bays, five or six metres each, four or five storeys over a five-foot way (the arcade under the upper
 * floors, its piers along the kerb), each bay painted its own colour, a shop's sign over each; flat roofs behind a parapet with a tank
 * now and then, or, in the older rows, a gable of clay tiles along the street.
 */
export function seaShopFlats(b: Building, rnd: () => number): void {
  const W = b.w - 0.6, depth = Math.min(16, b.d - 10), way = 2, base = 3.6, floors = 4 + ((rnd() * 2) | 0), older = rnd() < 0.4;
  const n = Math.max(3, Math.round(W / (5.2 + rnd() * 1.2))), bw = W / n, roof = pick(rnd, SEA_TILES);
  // The shops at street level, set back behind the five-foot way; the floors over them out to the kerb.
  b.blocks.push({ u: 0, v: way + (depth - way) / 2, w: W, d: depth - way, h: base, color: '#d9d4c8', roof: 'flat', windows: 'bands', glass: '#3a4048' });
  for (let k = 0; k < n; k++) {
    const u = -W / 2 + bw * (k + 0.5), up = (floors - 1 + (rnd() < 0.25 ? (rnd() < 0.5 ? -1 : 1) : 0)) * F;
    const wall = pick(rnd, SEA_SHOP_PAINT);
    b.blocks.push({ u, v: depth / 2, w: bw - 0.1, d: depth, h: up, y0: base, color: wall, windows: 'bands', ...(older ? { roof: 'gable' as const, rise: 1.6, roofColor: roof, tiles: true as const } : { roof: 'flat' as const }) }); // (bands, no shutters: a bay a few metres wide costs a block's triangles otherwise)
    if (!older && k % 3 === 1 && rnd() < 0.6) b.blocks.push({ u: u + bw * 0.2, v: depth - 2, w: 1.4, d: 1.4, h: 1.4, y0: base + up + 0.5, color: '#c9ccd1', plain: true, tank: 0.5 });
    if (k % 2 === 0) b.blocks.push({ u: u - bw / 2 + 0.25, v: 0.2, w: 0.5, d: 0.5, h: base, color: '#d9d4c8', plain: true }); // a pier at the kerb, every other party wall
    b.blocks.push({ u, v: way - 0.1, w: bw - 1.2, d: 0.12, h: 0.7, y0: base - 1.1, color: pick(rnd, SIGNS), plain: true }); // and its sign, over the shop
  }
  b.blocks.push({ u: W / 2 - 0.25, v: 0.2, w: 0.5, d: 0.5, h: base, color: '#d9d4c8', plain: true });
  b.paved.push({ u: 0, v: way / 2, w: W, d: way, noApron: true }); // (the five-foot way's floor)
  b.households = Math.max(6, Math.round(n * (floors - 1) * 1.2));
  parkBehind(b, depth + 2);
}

/** A tower's crown (what makes a Southeast Asian condo's skyline): a hip of tiles, a pergola frame, or the top floors stepped in. */
function crown(b: Building, rnd: () => number, u: number, v: number, w: number, d: number, top: number, wall: string, style: number): number {
  if (style === 0) { b.blocks.push({ u, v, w: w + 0.6, d: d + 0.6, h: 0.3, y0: top, color: wall, plain: true, roof: 'hip', rise: Math.min(5, w * 0.25), roofColor: pick(rnd, SEA_TILES) }); return 0; }
  if (style === 1) { // a pergola frame round the roof: its four sides and a beam across
    const y = top + 3.2;
    for (const s of [-1, 1]) {
      b.blocks.push({ u, v: v + s * (d / 2 - 0.2), w: w - 0.2, d: 0.4, h: 0.6, y0: y, color: wall, plain: true });
      b.blocks.push({ u: u + s * (w / 2 - 0.2), v, w: 0.4, d: d - 0.4, h: 0.6, y0: y, color: wall, plain: true }); // (to the corner posts)
      for (const t of [-1, 1]) b.blocks.push({ u: u + s * (w / 2 - 0.2), v: v + t * (d / 2 - 0.2), w: 0.4, d: 0.4, h: 3.2, y0: top, color: wall, plain: true }); // (a post at each corner: the beams stand on them)
    }
    b.blocks.push({ u, v, w: w * 0.4, d: d * 0.4, h: 3.8, y0: top, color: wall, plain: true }); // the plant room, holding it up in the middle
    return 0;
  }
  return 2; // (stepped: the caller draws the last floors inset)
}

/**
 * A condominium: one tower (two on a large lot) of pale flats with a balcony to every flat and the air-conditioners beside them, on a
 * podium of car-park decks (the region's way to park, out of the sun and the rain), a pool and its deck on the podium's roof; crowned
 * with a hip of tiles, a pergola frame, or its top floors stepped in.
 */
export function seaCondo(b: Building, rnd: () => number): void {
  const large = sizeOf(b) === 'large', wall = pick(rnd, SEA_CONDO), accent = pick(rnd, SEA_ACCENTS), style = (rnd() * 3) | 0;
  const decks = large ? 4 : 3, ph = decks * 2.9 + 1, front = 3, pd = Math.min(b.d - 9, large ? 40 : 30);
  // The podium: the lobby and a shop or two at the street, the decks over them (bands of dark openings), the pool on top.
  carPodium(b, rnd, 0, front + pd / 2, b.w - 4, pd, ph);
  b.blocks.push({ u: 0, v: front - 0.9, w: 9, d: 1.8, h: 0.3, y0: 3.4, color: accent, plain: true }); // the canopy over the lobby door
  const towers = large ? 2 : 1, tw = large ? Math.min(20, (b.w - 12) / 2) : Math.min(24, b.w - 14), td = 15;
  const floors = (large ? 15 : 11) + ((rnd() * (large ? 7 : 8)) | 0); // (large: two towers, as tall as the high-rise they stand in for)
  for (let k = 0; k < towers; k++) {
    const u = towers === 1 ? (rnd() < 0.5 ? -1 : 1) * 3 : (k ? 1 : -1) * (tw / 2 + 2.5), v = front + td / 2 + 1, fl = floors - (k ? (rnd() * 4) | 0 : 0);
    const steps = crown(b, rnd, u, v, tw, td, ph + fl * F, wall, style);
    const top = ph + (fl - steps) * F;
    b.blocks.push({ u, v, w: tw, d: td, h: top - ph, y0: ph, color: wall, roof: 'flat', windows: fl > 14 ? 'bands' : undefined, glass: '#5a7a8c' });
    if (steps) b.blocks.push({ u, v: v + 1.5, w: tw - 4, d: td - 3, h: steps * F, y0: top, color: wall, roof: 'flat', glass: '#5a7a8c' });
    b.blocks.push({ u: u + tw / 2 - 1.6, v: v - td / 2 - 0.3, w: 2.6, d: 0.6, h: top - ph, y0: ph, color: accent, plain: true }); // a strip of colour up the front, where the lifts are
    balconies(b, u - 1.4, tw * 0.62, v - td / 2, ph, top, 2, 1, '#efeeea'); // (every other floor: within a block's triangles)
    acUnits(b, rnd, u - tw / 2, u + tw / 2 - 3, v - td / 2, ph + F, top, large ? 8 : 14);
  }
  const pu = 0, pv = front + pd - 7; // (behind the towers, on the podium's back)
  b.blocks.push({ u: pu, v: pv, w: 12.4, d: 6.4, h: 0.06, y0: ph, color: '#d9d4c8', plain: true }); // the pool deck,
  b.blocks.push({ u: pu, v: pv, w: 11, d: 5, h: 0.08, y0: ph + 0.02, color: '#4fb3d9', plain: true }); // and the pool
  b.households = Math.round(towers * tw * td * (floors - 1) / 95);
  for (let u = -b.w / 2 + 4; u < b.w / 2 - 3; u += 3.2) b.spaces.push(localSpace(b, u, b.d - 3, 1));
  underground(b, b.households, 0, front + pd / 2); // (in the podium's decks)
}

/**
 * Corridor flats: a long slab, an open corridor along every floor of its front (its slab and rail), the stair and lift cores standing proud
 * at the ends painted in a colour, under a flat roof with tanks or a low hip of tiles; on a deep lot a second slab behind, lower.
 */
export function seaCorridor(b: Building, rnd: () => number): void {
  const size = sizeOf(b), wall = pick(rnd, SEA_CONDO), accent = pick(rnd, SEA_ACCENTS), hip = rnd() < 0.45, roof = pick(rnd, SEA_TILES);
  const floors = size === 'small' ? 4 + ((rnd() * 2) | 0) : size === 'large' ? 12 + ((rnd() * 7) | 0) : 6 + ((rnd() * 7) | 0);
  const slab = (u: number, v: number, w: number, d: number, n: number) => {
    const h = n * F, face = v - d / 2;
    b.blocks.push({ u, v, w, d, h, color: wall, ...(hip ? { roof: 'hip' as const, rise: 2.2, roofColor: roof, tiles: true as const } : { roof: 'flat' as const }), windows: n > 10 ? 'bands' : undefined });
    for (let y = F; y < h - 1; y += F) {
      b.blocks.push({ u, v: face - 0.8, w: w - 0.4, d: 1.6, h: 0.22, y0: y, color: '#d9d6cf', plain: true }); // the corridor,
      b.blocks.push({ u, v: face - 1.55, w: w - 0.4, d: 0.1, h: 1, y0: y + 0.22, color: accent, plain: true, detail: true }); // its parapet
    }
    for (const s of [-1, 1]) b.blocks.push({ u: u + s * (w / 2 + 1.4), v: v - 0.5, w: 3.4, d: Math.min(7, d - 1), h: h + (s === 1 ? 2.6 : 1.2), color: accent, roof: 'flat', plain: true }); // the cores
    if (!hip) for (let k = 0; k < 3; k++) b.blocks.push({ u: u - w / 2 + 3 + k * (w - 6) / 2, v: v + d / 2 - 2, w: 1.6, d: 1.6, h: 1.6, y0: h + 0.5, color: '#c9ccd1', plain: true, tank: 0.5 });
  };
  const w = b.w - 11, d = 11, front = 4.5;
  slab(0, front + 1.6 + d / 2, w, d, floors);
  const back = b.d - (front + 1.6 + d) > 26 && rnd() < 0.6;
  if (back) slab(0, b.d - 4 - d / 2, w, d, Math.max(4, floors - 2 - ((rnd() * 3) | 0)));
  b.households = Math.round((back ? 1.85 : 1) * w * d * (floors - 1) / 65);
  if (back) { for (let u = -b.w / 2 + 4; u < b.w / 2 - 3; u += 3.2) b.spaces.push(localSpace(b, u, front + 1.6 + d + 5, 1)); underground(b, Math.round(b.households * 0.2), 0, b.d / 2); }
  else parkBehind(b, front + 1.6 + d + 3);
}

/**
 * A condo tower for the tower zones: a slender shaft of pale flats on a podium of car-park decks, a sky garden (a floor open to the air,
 * planted) every dozen floors or so, balconies up the front every other floor, crowned as the condos are (crown). H: how tall it stands
 * (m), as the global tower's height is drawn (buildings.ts residentialTower).
 */
export function seaTower(b: Building, rnd: () => number, H: number): void {
  const wall = pick(rnd, SEA_CONDO), accent = pick(rnd, SEA_ACCENTS), style = (rnd() * 3) | 0, ph = 4 * 2.9 + 1;
  const fw = b.w - 3, fd = b.d - 6, cv = 3 + fd / 2, sw = fw - 4, sd = fd - 5, floors = Math.max(12, Math.floor((H - ph) / F));
  carPodium(b, rnd, 0, cv, fw, fd, ph);
  b.blocks.push({ u: 0, v: 2.4, w: 9, d: 1.6, h: 0.3, y0: 3.6, color: accent, plain: true }); // the canopy over the lobby
  const gap = 11 + ((rnd() * 4) | 0), steps = crown(b, rnd, 0, cv + 1, sw, sd, ph + floors * F, wall, style), shaft = floors - steps;
  let f = 0;
  while (f < shaft) {
    const n = Math.min(gap, shaft - f), y0 = ph + f * F, h = n * F;
    b.blocks.push({ u: 0, v: cv + 1, w: sw, d: sd, h, y0, color: wall, roof: 'flat', windows: 'bands', glass: '#5a7a8c' } as Block);
    balconies(b, -sw * 0.12, sw * 0.6, cv + 1 - sd / 2, y0, y0 + h, 2, 1, '#efeeea');
    f += n;
    if (f < shaft - 2) { // the sky garden: the floor set in, its planting showing
      b.blocks.push({ u: 0, v: cv + 1, w: sw - 4, d: sd - 4, h: F, y0: ph + f * F, color: '#c9c6bf', roof: 'flat', plain: true });
      b.blocks.push({ u: 0, v: cv + 1, w: sw - 0.4, d: sd - 0.4, h: 0.5, y0: ph + f * F, color: '#5f8a4a', plain: true });
      f++;
    }
  }
  if (steps) b.blocks.push({ u: 0, v: cv + 2, w: sw - 5, d: sd - 4, h: steps * F, y0: ph + shaft * F, color: wall, roof: 'flat', glass: '#5a7a8c' });
  b.blocks.push({ u: sw / 2 - 1.5, v: cv + 1 - sd / 2 - 0.3, w: 2.4, d: 0.6, h: shaft * F, y0: ph, color: accent, plain: true }); // the colour up the lift core
  b.paved.push({ u: 0, v: 1.5, w: b.w - 2, d: 3, noApron: true }); // (the sidewalk strip in front)
  b.households = Math.round(sw * sd * (floors - 1) / 95);
  underground(b, Math.round(b.households * 0.6), b.w / 2 - 2, 1);
}
