/**
 * Chimneys on houses, by region: how many houses have one and what it looks like. A brick stack through most roofs in the British
 * Isles (two, one at each gable end, on many), the US Northeast, the Nordic countries and the rest of northern and central Europe;
 * fewer, rendered and capped, round the Mediterranean and in Oceania; in hot places and in East Asia mostly none, now and then a
 * thin flue pipe. Drawn in the full-detail mesh only (buildingMesh.ts buildOne), so they cost nothing from further away.
 */
import { localPoint, type Block, type Building } from '../world/buildings';
import { regionAt, regionById, styleById, worldRegion, type RegionKey } from '../world/regions';

export interface ChimneyLook {
  /** The share of houses with a chimney. */
  rate: number;
  /** Of those, the share that are a thin metal flue rather than a stack. */
  flue?: number;
  /** Of those under a gable, the share with a stack at each gable end. */
  ends?: number;
  /** A stack astride the ridge (northern and central Europe), not on the back slope. */
  ridge?: boolean;
  /** Stack colours (brick or render). */
  colors: string[];
  /** A slab across the top of the stack (a tile or tin cap), in this colour. */
  cap?: string;
  /** Chimney pots along the top (up close). */
  pots?: string;
}

const BRICK = ['#9a5a44', '#b9b0a2', '#8a4f3d'];
const FLUE = '#5b5f63';

export const CHIMNEY_LOOKS: Record<RegionKey, ChimneyLook> = {
  northAmerica: { rate: 0.55, colors: BRICK },
  usNortheast: { rate: 0.8, ends: 0.25, colors: ['#9a5a44', '#8a4f3d', '#a4614a'] },
  britishIsles: { rate: 0.95, ends: 0.6, ridge: true, colors: ['#8e4a3a', '#9a5a44', '#7d4636', '#c9c3b5'], pots: '#b5674a' },
  nordic: { rate: 0.85, ridge: true, colors: ['#efece4', '#2f2f30', '#d8d4ca', '#8e4a3a'], cap: '#3a3c3f' },
  centralEurope: { rate: 0.8, ridge: true, colors: ['#7a3e30', '#5a3a32', '#d6d0c4'] },
  westernEurope: { rate: 0.75, ridge: true, colors: ['#ddd3c1', '#cbbda5', '#9a5a44'], pots: '#b5674a' },
  easternEurope: { rate: 0.75, ridge: true, colors: ['#d8d4ca', '#c9c3b5', '#8a4f3d'], cap: '#6f7378' },
  mediterranean: { rate: 0.35, colors: ['#efebe2', '#e8dcc6'], cap: '#b5603e' },
  oceania: { rate: 0.3, colors: ['#9a5a44', '#a8604a', '#c9c3b5'] },
  sunBelt: { rate: 0.15, flue: 0.4, colors: ['#d9c7a8', '#cdb89a'] },
  latinAmerica: { rate: 0.06, flue: 1, colors: [FLUE] },
  mena: { rate: 0, colors: [FLUE] },
  southAsia: { rate: 0, colors: [FLUE] },
  china: { rate: 0.06, flue: 1, colors: [FLUE] },
  japanKorea: { rate: 0.08, flue: 1, colors: [FLUE] },
  southeastAsia: { rate: 0, colors: [FLUE] },
  subSaharan: { rate: 0.04, flue: 1, colors: [FLUE] },
};

/** A number 0 to 1 from a building's id and a salt (apart from the layouts' own draws). */
const unit = (id: number, salt: number) => { let h = Math.imul((id ^ salt) >>> 0, 2654435761); h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13; return (h >>> 0) / 4294967296; };

/** The region whose chimneys a house has: its style's, when the style is a region's own; else where it stands (near a border, either). */
export function chimneyRegion(b: Building): RegionKey {
  const own = Object.keys(styleById(b.style)?.regions ?? {}).filter((k) => k !== '*');
  if (own.length === 1) return own[0] as RegionKey;
  return (regionById(regionAt({ x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2 }, b.id, worldRegion()))?.key ?? 'northAmerica') as RegionKey;
}

/** A box to draw: its centre in lot coordinates, size, base and height, colour. */
export interface ChimneyBox { u: number; v: number; w: number; d: number; y0: number; h: number; color: string; }

/** The house's roof a chimney goes through: its biggest pitched block (not a garage or a porch). */
export function chimneyBlock(b: Building): Block | undefined {
  let best: Block | undefined;
  for (const k of b.blocks) if (!k.plain && (k.roof === 'gable' || k.roof === 'hip') && (!best || k.w * k.d > best.w * best.d)) best = k;
  return best;
}

/** Does the layout draw its own chimney (a British semi, a cottage)? */
const hasOwn = (b: Building) => b.blocks.some((k) => k.plain && k.w === 0.9 && k.d === 1.8);

/** The boxes of a house's chimney(s), by its region (none for most houses in hot places, or when its layout drew its own). */
export function chimneyBoxes(b: Building, region: RegionKey = chimneyRegion(b)): ChimneyBox[] {
  if (b.kind !== 'house' || hasOwn(b)) return [];
  const k = chimneyBlock(b), look = CHIMNEY_LOOKS[region];
  if (!k || unit(b.id, 0x1b873593) >= look.rate) return [];
  const eave = (k.y0 ?? 0) + k.h, rise = k.rise ?? (k.ridge === 'v' ? 4 : 2.4), side = b.id % 2 ? 1 : -1;
  if (unit(b.id, 0x85ebca6b) < (look.flue ?? 0)) {
    // (a thin pipe through the back slope)
    return [{ u: k.u + side * 0.24 * k.w, v: k.v + 0.12 * k.d, w: 0.28, d: 0.28, y0: eave, h: rise * 0.75 + 0.9, color: FLUE }];
  }
  const color = look.colors[Math.floor(unit(b.id, 0xc2b2ae35) * look.colors.length)];
  const out: ChimneyBox[] = [];
  const stack = (u: number, v: number, w: number, d: number, h: number) => {
    out.push({ u, v, w, d, y0: eave, h, color });
    if (look.cap) out.push({ u, v, w: w + 0.25, d: d + 0.25, y0: eave + h, h: 0.14, color: look.cap });
    if (look.pots) out.push({ u, v, w: w > d ? w - 0.5 : 0.3, d: d > w ? d - 0.5 : 0.3, y0: eave + h, h: 0.45, color: look.pots }); // (a row of pots along it)
  };
  const gableAlongU = k.roof === 'gable' && k.ridge !== 'v';
  if (gableAlongU && unit(b.id, 0x27d4eb2f) < (look.ends ?? 0)) {
    // (a stack at each gable end, astride the ridge)
    for (const e of [-1, 1]) stack(k.u + e * (k.w / 2 - 0.45), k.v, 0.8, 1.5, rise + 1);
    return out;
  }
  if (look.ridge) {
    // (astride the ridge, a way along it: the ridge runs along the block's longer side under a hip, across the lot under a 'v' gable)
    const alongV = k.ridge === 'v' || (k.roof === 'hip' && k.d > k.w);
    const reach = k.roof === 'hip' ? Math.abs(k.w - k.d) / 2 : 0.2 * (alongV ? k.d : k.w);
    const t = Math.min(reach, 0.2 * (alongV ? k.d : k.w)) * side;
    if (alongV) stack(k.u, k.v + t, 1.4, 0.8, rise + 0.9);
    else stack(k.u + t, k.v, 0.8, 1.4, rise + 0.9);
    return out;
  }
  stack(k.u + side * 0.24 * k.w, k.v + 0.12 * k.d, 0.95, 0.95, rise * 0.7 + 1.1);
  return out;
}

/** Where a chimney box stands on the map (for drawing). */
export const chimneyAt = (b: Building, c: ChimneyBox) => localPoint(b, c.u, c.v);
