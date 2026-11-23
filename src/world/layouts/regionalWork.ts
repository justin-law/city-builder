import type { Block, Building } from '../buildings';
import { localSpace, stallRows, underground } from '../layoutParts';
import type { RegionKey } from '../regions';
import { sizeOf } from '../sizes';
import { regionalize } from './regional';

/**
 * Shops and jobs in each region (the variety check, 22 November: every shop row, practice, office, tower, warehouse and factory outside
 * North America was the shared American one, as it was laid out). Each region builds the shared layouts made over as there (workLook):
 * shops and practices with its shopfronts' makeover (regional.ts; in Europe a row of shops is the ground floor of an old block), offices
 * and towers in its walls and glass with a crown of its own now and then, sheds and works under its roofs in its cladding. Beside those,
 * three of its own: a hawker centre (Southeast Asia, wet markets in China and South Asia), a souk or bazaar (the Middle East, South Asia),
 * a row of pencil-thin office buildings (Japan and Korea, China, Southeast Asia).
 *
 * Recolouring and a crown or roof cost a building a few triangles at most: the shapes, and so the triangles, are the shared layouts'.
 */

const pick = <T,>(rnd: () => number, a: readonly T[]) => a[(rnd() * a.length) | 0];
const SIGNS = ['#c0392b', '#d4302a', '#f2b134', '#1f6fb2', '#2e8b57', '#e85d75'];

/** A region's offices (walls, glass, a crown) and its sheds (cladding, roofs, pitched or flat). */
interface WorkLook {
  /** The region's shopfront makeover (regional.ts MAKEOVERS), for its shops and practices. */
  front: string;
  walls: readonly string[]; glass: readonly string[];
  crown?: 'spire' | 'pavilion' | 'helipad' | 'hip';
  shed: readonly string[]; shedRoof: readonly string[]; pitched?: boolean;
}
export const WORK_LOOKS: Partial<Record<RegionKey, WorkLook>> = {
  latinAmerica: { front: 'latinFront', walls: ['#f2efe8', '#e9e1cf', '#dfe6e6', '#d9d4c8'], glass: ['#3f7fa8', '#4f8fb0', '#2f5d7c'], shed: ['#e9e4d8', '#d9534f', '#3fa7a0', '#c9c3b6'], shedRoof: ['#9a6a4e', '#8a9097', '#a8442f'], pitched: true },
  mediterranean: { front: 'medFront', walls: ['#efe3c8', '#e8cfa4', '#f2e6d0', '#e4c18e'], glass: ['#5a7a8c', '#4a6a7c'], shed: ['#efe3c8', '#e4d6bd', '#d9cdb5'], shedRoof: ['#b8553a', '#c4643f'], pitched: true },
  westernEurope: { front: 'westernFront', walls: ['#e8dcc4', '#e3d6bd', '#ddd2bf', '#d6cab2'], glass: ['#5a6a78', '#6b7f8c'], shed: ['#c9ccd1', '#b9bec4', '#8fa3b0'], shedRoof: ['#646a72', '#5a6068'] },
  centralEurope: { front: 'dutchFront', walls: ['#8e4a3a', '#d9d6cf', '#f1ece0', '#7a3f33'], glass: ['#4a5f78', '#3f5466'], shed: ['#8e4a3a', '#c9ccd1', '#2f5d7c'], shedRoof: ['#5a6068', '#7a7f87'] },
  // (Nordic offices in render, dark brick and grey: Falu red is the houses', not the offices')
  nordic: { front: 'nordicFront', walls: ['#e9e2d0', '#3d3a36', '#8a8f96', '#c9a27e', '#b9c4b0'], glass: ['#4a5f78', '#5a6a78'], shed: ['#a8352c', '#3e5d47', '#2f3238', '#e9e2d0'], shedRoof: ['#2f3238', '#3d3a36'], pitched: true },
  britishIsles: { front: 'britishFront', walls: ['#9a4a35', '#a85a40', '#c9a77c', '#d8cfc0'], glass: ['#4a5f78', '#3f5466'], shed: ['#5a6a7a', '#3f6b4a', '#8a9097'], shedRoof: ['#5a6068', '#4f555d'], pitched: true },
  easternEurope: { front: 'easternFront', walls: ['#c9c6bd', '#d2ccbd', '#e3d6bd', '#bdbab2'], glass: ['#5a6a78', '#4a6a5a'], shed: ['#c9c6bd', '#9a9a96', '#5a7a6a'], shedRoof: ['#6f7a72', '#5a6068'], pitched: true },
  mena: { front: 'menaFront', walls: ['#e6d3b0', '#dcc49a', '#efe4cc', '#cdb48a'], glass: ['#3f8a8a', '#2f6f8a', '#8a7a5a'], crown: 'spire', shed: ['#e6d3b0', '#efe4cc', '#d8c3a0'], shedRoof: ['#efeeea', '#d9d6cf'] },
  southAsia: { front: 'southAsiaFront', walls: ['#f2c6c2', '#f4d58d', '#f1e6cf', '#e9a86b', '#f6efe2'], glass: ['#3f8a8a', '#4f86c6'], shed: ['#f1e6cf', '#c9c3b6', '#8fd0c8'], shedRoof: ['#2f6fb5', '#3a7cc4', '#8a9097'], pitched: true },
  china: { front: 'chinaFront', walls: ['#eceae4', '#e4e1d8', '#dcdfe0'], glass: ['#4f86c6', '#3f76b6', '#5a96d6'], crown: 'pavilion', shed: ['#eceae4', '#d9dde0', '#c9ccd1'], shedRoof: ['#2f6fb5', '#3a7cc4', '#2a5fa0'], pitched: true },
  japanKorea: { front: 'japanFront', walls: ['#eeeae2', '#d9d6cf', '#c8c2b8', '#e3ddd0'], glass: ['#4a5f78', '#5a6a78', '#3f4752'], crown: 'helipad', shed: ['#d9d6cf', '#c9ccd1', '#e9e6de'], shedRoof: ['#4a5361', '#8a9097', '#3f6b8a'], pitched: true },
  southeastAsia: { front: 'seaFront', walls: ['#f2efe8', '#e9e6de', '#efe6d4', '#dfe4e6'], glass: ['#4f8a7a', '#5a7a8c', '#3f7f8a'], crown: 'hip', shed: ['#e9e6de', '#cfe0d0', '#d8e4ef'], shedRoof: ['#2f6fb5', '#3a7cc4', '#a8442f'], pitched: true },
  subSaharan: { front: 'africaFront', walls: ['#d9b07a', '#e6cfa0', '#efe4cc', '#c98e62'], glass: ['#3f6b5a', '#5a6a5a', '#2f5d7c'], shed: ['#e6cfa0', '#c9c3b6', '#8fbfd0'], shedRoof: ['#9a6a4e', '#7a4a3a', '#8a9097'], pitched: true },
  oceania: { front: 'ozFront', walls: ['#f4f1ea', '#e9eef0', '#e8dcc8', '#c08a5a'], glass: ['#5a7a8c', '#4f6f8a'], shed: ['#e9eef0', '#8a9097', '#3f6b4a'], shedRoof: ['#9aa0a6', '#8a9097'], pitched: true },
};

/** The kinds each region has its own made-over styles of, and the style key's ending for each. */
export const WORK_KINDS = [['shops', 'Shops'], ['smalloffice', 'Practice'], ['office', 'Office'], ['tower', 'Tower'], ['warehouse', 'Shed'], ['factory', 'Works']] as const;
/** Which region and kind a work style's key (`${region}${ending}`) is, if it is one. */
export function workStyle(key: string | undefined): { region: RegionKey; kind: string } | null {
  if (!key) return null;
  for (const [kind, end] of WORK_KINDS) if (key.endsWith(end) && WORK_LOOKS[key.slice(0, -end.length) as RegionKey]) return { region: key.slice(0, -end.length) as RegionKey, kind };
  return null;
}

/** The mass a crown stands on: the highest block that is a building (not a mast or plant). */
const tallest = (b: Building) => b.blocks.filter((k) => !k.plain && k.h >= 3 && k.w > 6).reduce<Block | null>((a, k) => (!a || (k.y0 ?? 0) + k.h > (a.y0 ?? 0) + a.h ? k : a), null);

/** A building of a work style laid out as anywhere, made over as its region builds it (after its layout: see buildings.ts layOut). */
export function regionalWork(b: Building, rnd: () => number, key: string): void {
  const ws = workStyle(key);
  if (!ws) return;
  const look = WORK_LOOKS[ws.region]!;
  if (ws.kind === 'shops' || ws.kind === 'smalloffice') { regionalize(b, rnd, ws.kind === 'shops' ? `${look.front}:shops` : look.front); return; }
  const masses = b.blocks.filter((k) => !k.plain && k.h >= 2.5);
  if (ws.kind === 'warehouse' || ws.kind === 'factory') {
    // A shed's roof in one of three forms: flat; pitched low over its whole depth; or several spans side by side, each pitched (the
    // multi-span roofs of Asia's, Africa's and Latin America's industrial estates). Flat most often where roofs are flat (the Middle
    // East, Western and Central Europe), pitched most often elsewhere.
    const wall = pick(rnd, look.shed), roof = pick(rnd, look.shedRoof), r = rnd(), form = look.pitched ? (r < 0.2 ? 0 : r < 0.6 ? 1 : 2) : (r < 0.65 ? 0 : r < 0.85 ? 1 : 2);
    for (const k of [...masses]) {
      if (k.color === '#ece7dc' || k.color === '#e3dccb') continue; // (the office keeps its own)
      k.color = wall;
      if (k.roof === 'gable') { k.roofColor = roof; continue; } // (a factory's saw-tooth: the region's roofing)
      if (!form || k.h < 7 || k.d <= 20) continue;
      if (form === 1) { Object.assign(k, { roof: 'gable', rise: Math.min(3, k.d * 0.05), roofColor: roof }); continue; }
      const n = Math.max(2, Math.min(4, Math.round(k.d / 18))), sd = k.d / n; // (spans along its depth, their faces just overlapping: in one plane they would fight)
      for (let j = 1; j < n; j++) b.blocks.push({ ...k, v: k.v - k.d / 2 + sd * (j + 0.5), d: sd + 0.1, roof: 'gable', rise: Math.min(2.4, sd * 0.12), roofColor: roof });
      Object.assign(k, { v: k.v - k.d / 2 + sd / 2, d: sd + 0.1, roof: 'gable', rise: Math.min(2.4, sd * 0.12), roofColor: roof });
    }
    return;
  }
  // Offices and towers: the region's walls, its glass; a curtain wall keeps its glass look, tinted.
  const wall = pick(rnd, look.walls), glass = pick(rnd, look.glass);
  for (const k of masses) {
    if (k.windows === 'curtain') { k.glass = glass; continue; }
    k.color = wall; k.glass = glass;
  }
  const top = tallest(b);
  if (!top || !look.crown || rnd() < 0.55) return;
  const y = (top.y0 ?? 0) + top.h;
  if (look.crown === 'spire') b.blocks.push({ u: top.u, v: top.v, w: 1, d: 1, h: Math.max(6, y * 0.2), y0: y, color: '#d8d8d2', plain: true });
  else if (look.crown === 'pavilion') b.blocks.push({ u: top.u, v: top.v, w: top.w * 0.55, d: top.d * 0.55, h: 0.4, y0: y, color: wall, plain: true, roof: 'hip', rise: Math.min(6, top.w * 0.2), roofColor: pick(rnd, ['#a8442f', '#3f6b4a', '#c9a03a']), tiles: true });
  else if (look.crown === 'hip') b.blocks.push({ u: top.u, v: top.v, w: top.w + 0.4, d: top.d + 0.4, h: 0.3, y0: y, color: wall, plain: true, roof: 'hip', rise: Math.min(5, top.w * 0.22), roofColor: pick(rnd, ['#a8442f', '#2f6fb5', '#5d6168']) });
  else { // a helipad, as Japan's high buildings must have
    const s = Math.min(top.w, top.d) * 0.6;
    b.blocks.push({ u: top.u, v: top.v, w: s, d: s, h: 0.3, y0: y, color: '#3d4148', plain: true });
    b.blocks.push({ u: top.u, v: top.v, w: s * 0.4, d: s * 0.4, h: 0.05, y0: y + 0.3, color: '#e9e6de', plain: true });
  }
}

/**
 * A hawker centre (Singapore's, Malaysia's; a wet market in China and South Asia): one big roof on posts over rows of stalls, open at
 * the sides, a second tier of roof for the air to get out, a car park and the bins behind.
 */
export function hawkerCentre(b: Building, rnd: () => number): void {
  const roof = pick(rnd, ['#a8442f', '#2f6fb5', '#5d6168', '#3f6b4a']), w = Math.min(36, b.w - 4), d = Math.min(20, b.d - 12), v = 3 + d / 2;
  b.blocks.push({ u: 0, v, w: w - 6, d: d - 5, h: 3.4, color: '#efe6d4', roof: 'flat', windows: 'bands', glass: '#5a4a3a' }); // the stalls, back to back
  b.blocks.push({ u: 0, v, w, d, h: 0.4, y0: 4.6, color: '#d9d4c8', plain: true, roof: 'hip', rise: 2.4, roofColor: roof }); // the roof,
  b.blocks.push({ u: 0, v, w: w * 0.4, d: d * 0.5, h: 1.2, y0: 6.4, color: '#d9d4c8', plain: true, roof: 'hip', rise: 1.4, roofColor: roof }); // its vent
  for (const su of [-1, 1]) for (const sv of [-1, 1]) b.blocks.push({ u: su * (w / 2 - 0.6), v: v + sv * (d / 2 - 0.6), w: 0.5, d: 0.5, h: 4.6, color: '#d9d4c8', plain: true }); // its corner posts
  for (let k = 0; k < 4; k++) b.blocks.push({ u: -w / 2 + 6 + k * (w - 12) / 3, v: v - d / 2 + 2, w: 1.2, d: 1.2, h: 0.75, color: '#8a8f96', plain: true, detail: true }); // a table or two out front
  b.paved.push({ u: 0, v, w, d, color: '#c9c3b6', noApron: true });
  if (b.d - (v + d / 2) > 10) stallRows(b, -b.w / 2 + 1.5, b.w / 2 - 1.5, v + d / 2 + 2, b.d - 1);
  b.jobs = Math.max(12, Math.round(w * d / 25));
}

/**
 * A souk or bazaar: a lane of small shops under one long vaulted roof (a low gable) with skylights along its ridge, an awning at each
 * shop on the street, the lane's gate at the front; flat-roofed stores either side.
 */
export function souk(b: Building, rnd: () => number): void {
  const wall = pick(rnd, ['#e6d3b0', '#dcc49a', '#d8c3a0', '#efe4cc', '#cdb48a']), d = Math.min(30, b.d - 6), W = b.w - 1, lane = 5;
  for (const s of [-1, 1]) b.blocks.push({ u: s * (W / 4 + lane / 4), v: d / 2 + 0.5, w: W / 2 - lane / 2, d, h: 4.2, color: wall, roof: 'flat', windows: 'bands', glass: '#5a3a2a' }); // the stores
  b.blocks.push({ u: 0, v: d / 2 + 0.5, w: lane + 0.6, d: d + 0.4, h: 0.3, y0: 4.2, color: wall, plain: true, roof: 'gable', ridge: 'v', rise: 1.6, roofColor: '#c9b48a' }); // the lane's roof
  for (let y = 6; y < d - 2; y += 7) b.blocks.push({ u: 0, v: y, w: 1.4, d: 1.4, h: 0.6, y0: 5.5, color: '#efe4cc', plain: true }); // its skylights
  b.blocks.push({ u: 0, v: 0.4, w: lane + 2.4, d: 0.8, h: 5.6, color: wall, plain: true, roof: 'flat' }); // the gate,
  b.blocks.push({ u: 0, v: -0.08, w: lane - 0.6, d: 0.12, h: 3.4, color: '#4a3a2a', plain: true }); // and its opening, dark (clear of the gate's face)
  const n = Math.max(2, Math.floor((W / 2 - lane / 2) / 4));
  for (const s of [-1, 1]) for (let k = 0; k < n; k++) b.blocks.push({ u: s * (lane / 2 + 2 + k * 4), v: -0.2, w: 3.4, d: 1.2, h: 0.2, y0: 2.6, color: pick(rnd, ['#b8553a', '#2f5d7c', '#c9a03a', '#3f6b4a', '#8c2f2a']), plain: true }); // awnings
  for (let u = -b.w / 2 + 3; u < b.w / 2 - 3; u += 3.2) if (Math.abs(u) > lane) b.spaces.push(localSpace(b, u, Math.min(b.d - 2, d + 3), 1));
  underground(b, 6, 0, b.d - 2);
  b.jobs = Math.max(12, Math.round(W * d / 30));
}

/**
 * A row of pencil buildings (Tokyo's and Seoul's offices and clinics, Hong Kong's and Bangkok's): three or four slivers of four to seven
 * storeys side by side, each its own height and cladding, a sign blade down the front of half of them, glass bands of windows.
 */
export function pencilOffices(b: Building, rnd: () => number): void {
  const small = sizeOf(b) === 'small', n = Math.max(3, Math.round(b.w / (small ? 9 : 12))), bw = (b.w - 0.4) / n, d = Math.min(14, b.d - 10);
  for (let k = 0; k < n; k++) {
    const u = -b.w / 2 + 0.2 + bw * (k + 0.5), h = (small ? 3 : 4) + ((rnd() * (small ? 3 : 4)) | 0), wall = pick(rnd, ['#eeeae2', '#d9d6cf', '#c8c2b8', '#8a9097', '#e3ddd0', '#5d6168']);
    b.blocks.push({ u, v: 2 + d / 2, w: bw - 0.1, d, h: h * 3.2, color: wall, roof: 'flat', windows: 'bands', glass: pick(rnd, ['#4a5f78', '#5a7a8c', '#3f4752']) });
    if (rnd() < 0.5) b.blocks.push({ u: u + bw / 2 - 0.6, v: 1.65, w: 0.25, d: 0.7, h: Math.min(8, h * 3.2 - 4), y0: 3.4, color: pick(rnd, SIGNS), plain: true }); // its sign blade
  }
  b.paved.push({ u: 0, v: 1, w: b.w - 0.4, d: 2, noApron: true });
  for (let u = -b.w / 2 + 3; u < b.w / 2 - 3; u += 3.2) b.spaces.push(localSpace(b, u, b.d - 4, 1));
  underground(b, 10, 0, b.d - 2);
  b.jobs = Math.round(n * bw * d * 6 / 25);
}

/**
 * Offices as most of the world's cities build them (the real-places audit, 23 November: outside North America an office was a campus set
 * back behind its car park, where Tokyo, Paris, Bangkok or Cairo build to the street): a block of five to nine storeys along the street,
 * shops in its glazed ground floor, wings back down both sides round a court, the cars under it. In the region's walls and glass
 * (WORK_LOOKS); in one of three forms: the plain block, its top two floors set back, or a taller corner at one end.
 */
export function streetOffice(b: Building, rnd: () => number, region: RegionKey | undefined): void {
  const look = (region && WORK_LOOKS[region]) || WORK_LOOKS.westernEurope!;
  const wall = pick(rnd, look.walls), glass = pick(rnd, look.glass), size = sizeOf(b), form = (rnd() * 3) | 0;
  const floors = (size === 'small' ? 4 : size === 'large' ? 7 : 5) + ((rnd() * 4) | 0), F = 3.5, base = 4.4, top = base + (floors - 1) * F;
  const W = b.w - 3, depth = Math.min(16, b.d * 0.3), front = 2, wingD = Math.min(b.d - front - depth - 6, 44);
  const bands = 'bands' as const, setback = form === 1 ? 2 : (rnd(), 0); // (bands: a block of offices in a grid of windows cost a quarter more than the campus)
  b.blocks.push({ u: 0, v: front + depth / 2, w: W, d: depth, h: base, color: '#c9ccd1', roof: 'flat', windows: 'bands', glass: '#3a4048' }); // the shops
  b.blocks.push({ u: 0, v: front + depth / 2, w: W, d: depth, h: top - base - setback * F, y0: base, color: wall, roof: 'flat', glass, windows: bands });
  if (setback) b.blocks.push({ u: 0, v: front + depth / 2 + 2, w: W - 6, d: depth - 4, h: setback * F, y0: top - setback * F, color: wall, roof: 'flat', glass, windows: bands });
  if (form === 2) { const s = rnd() < 0.5 ? -1 : 1; b.blocks.push({ u: s * (W / 2 - 9), v: front + depth / 2, w: 18, d: depth + 0.4, h: 3 * F, y0: top, color: wall, roof: 'flat', glass, windows: bands }); }
  if (wingD > 10) for (const s of [-1, 1]) b.blocks.push({ u: s * (W / 2 - 8), v: front + depth + wingD / 2 - 0.3, w: 16, d: wingD + 0.6, h: top - F, color: wall, roof: 'flat', glass, windows: bands }); // (into the front a little: in one plane the two would fight)
  b.blocks.push({ u: 0, v: front - 0.9, w: 10, d: 1.8, h: 0.3, y0: 3.6, color: pick(rnd, ['#2f3236', '#5d6168', '#8a9097']), plain: true }); // the canopy over the way in
  b.paved.push({ u: 0, v: front / 2, w: b.w - 2, d: front, noApron: true });
  if (wingD > 10) b.paved.push({ u: 0, v: front + depth + wingD / 2, w: W - 34, d: wingD, color: '#b9b5ac', noApron: true }); // the court
  const from = front + depth + Math.max(0, wingD) + 2;
  if (b.d - from > 12) stallRows(b, -b.w / 2 + 1.5, b.w / 2 - 1.5, from, b.d - 1);
  underground(b, Math.round((b.jobs || 300) * 0.4), 0, front + depth / 2);
}
