import type { Block, Building } from '../buildings';
import { BRICK, CORNICE, stallRows, underground, waterTank } from '../layoutParts';
import { worldRegion, regionById, keepsGlobal } from '../regions';
import { floorArea, sizeOf } from '../sizes';
import { AFRICA_WALLS, GERMAN_RENDER, JAPAN_ROOFS, JAPAN_WALLS, LATAM_FLATS, MED_ROOFS, MED_SHUTTERS, MED_WALLS, MENA_WALLS, NORDIC_RENDER, OZ_WEATHERBOARD, RED_TILES, SEA_PAINT, SLATE, SOUTH_ASIA_PAINT, SUN_STUCCO, SUN_TILES, WESTERN_SHUTTERS, WESTERN_WALLS } from './regional';

/**
 * More apartment buildings (the apartment variety pass, 24 November: "more variety in architecture style to apartment buildings").
 * Eight styles beside the periods of buildings.ts and the regions' own blocks, each in two or three forms and drawn for the lot size it is
 * built at (sizeOf), picked by the lot's seed as every style is (regions.ts pickStyle), so a building looks the same on every reload and
 * on every player's screen:
 *  - artDeco: buff and pastel Deco, piers up the front and setbacks to a crown; small, the Streamline walk-up with its eyebrow ledges;
 *  - glassFlats: a glass curtain wall over a recessed lobby, balconies wrapping a corner, offset boxes or slab edges; tall, a glass tower;
 *  - perimeterBlock: a closed courtyard block, the street, side and back ranges round a planted court, a gateway in, a corner turret;
 *  - midCentury: ribbon windows and coloured balconies on pilotis, a loggia egg-crate, or coloured spandrels under a floating roof;
 *  - stuccoBlock: Mediterranean and Spanish revival stucco under terracotta, iron balconies and shutters, a roof loggia or a mirador;
 *  - japanMansion: Japan's and Korea's: the two-storey apaato with its open walkways, the tiled mansion stepping back at the top, the
 *    long Korean slab with its painted end wall;
 *  - pilotisSlab: the modernist slab on pilotis, a loggia grid with coloured panels, a roof terrace and its ventilation stack;
 *  - brickMansard: Second Empire brick flats, a slate mansard with dormers, bay windows up the front, a stone base and a cornice.
 * Rooflines go flat with a parapet, mansard, hip, stepped, tiled; balconies project, recess or are left off; plant rooms and tanks stand
 * on the flat roofs. Everything is shared boxes in the building's own colours (no material of its own: the chunk's vertex colours), with
 * what only reads up close (balconies, dormer panes, eyebrows, panels) marked `detail`, so further out it costs what a plain block does.
 */

const F = 3.2; // (a storey: the windows are drawn to it)
const pick = <T,>(rnd: () => number, a: readonly T[]) => a[(rnd() * a.length) | 0];
const between = (rnd: () => number, lo: number, hi: number) => lo + ((rnd() * (hi - lo + 1)) | 0);
const regionKey = () => regionById(worldRegion().id)?.key ?? 'northAmerica';

const DECO_WALLS = ['#e8dcc0', '#dcc9a6', '#efe6d2', '#d9c2a0', '#e9e2d6', '#cfc4b4'];
const DECO_PASTEL = ['#f4d9cf', '#d6ece6', '#f2e6c0', '#dfe2f0', '#f6efe2', '#e8d6ea'];
const DECO_TRIM = ['#3f7f7a', '#b5553c', '#2f4f6f', '#c9a03a', '#8a3a4a', '#f4f1ea'];
const DECO_BASE = ['#b9aa90', '#a89a82', '#c9bba0', '#5a5248'];
const GLASS_TONES = ['#4f8fbf', '#3aa1a8', '#2f6f9f', '#5a9e7c', '#2e4a63', '#5f7f9a'];
const PALE_GLASS = ['#a8dcf5', '#b9e0ea', '#9cc7dd', '#c7dff0', '#8fb8cc'];
const FRAMES = ['#eef1f3', '#d8dde1', '#2f3439', '#c9ccd1', '#b9b2a4'];
const MC_WALLS = ['#f1ede4', '#e8e2d4', '#d9d4c8', '#ece6d8', '#e4ddd0', '#c9c1b2'];
const MC_PANELS = ['#d9643a', '#e0a13a', '#3f7fbf', '#4f9a7a', '#c9503c', '#2f5d7c', '#e6c34a', '#8a5a9a'];
const CONCRETE = ['#bdb6a8', '#aaa598', '#c7c0b2', '#b4b0a6'];
const LOGGIA = ['#c9503c', '#e0b13a', '#3f7fbf', '#4f9a6a', '#e9e4d8', '#2f3439'];
const MANSION_TILE = ['#e8e2d6', '#d9cdb8', '#c4b49a', '#a89a8a', '#efece6', '#8f8578', '#b8a898'];
const APAATO_SIDING = ['#e9e6de', '#d9d0c0', '#b8b0a4', '#c9ccd1', '#8a8f96', '#e3dccb'];
const KOREA_ACCENTS = ['#2f6fb2', '#c0392b', '#2e8b57', '#d9a441', '#5a3a8a', '#1f8a8a'];
const IRON = '#2f3236', DARK_GLASS = '#34425c';

const add = (b: Building, k: Block) => b.blocks.push(k);

/**
 * Homes by the floors drawn (a medium block within the periods' range: they are measured against one another; a placed size is measured
 * again by applyCapacity), and where the residents park: rows behind the building where there is room from `back`, the rest underground,
 * entered at (u, v).
 */
function settle(b: Building, back: number, u: number, v: number): void {
  const area = floorArea(b), medium = sizeOf(b) === 'medium';
  b.households = medium ? Math.max(30, Math.min(72, Math.round(area / 86))) : Math.max(4, Math.round(area / 86));
  let seen = 0;
  if (b.d - back >= 14) { const n = b.spaces.length; stallRows(b, -b.w / 2 + 1.5, b.w / 2 - 1.5, back + 1, b.d - 1); seen = b.spaces.length - n; }
  underground(b, Math.max(0, b.households - seen), u, v);
}

/** A flat roof's plant: a lift motor room and, now and then, a tank or a mast (on a roof at y over a w x d top at u, v). */
function plant(b: Building, rnd: () => number, u: number, v: number, w: number, d: number, y: number): void {
  add(b, { u: u + (rnd() - 0.5) * w * 0.3, v, w: Math.min(6, w * 0.3), d: Math.min(5, d * 0.4), h: 2.8, y0: y, color: '#8d9096', plain: true });
  if (rnd() < 0.35) add(b, { u: u - w * 0.32, v: v + d * 0.15, w: 2.2, d: 2.2, h: 1.8, y0: y, color: '#c9ccd1', plain: true });
}

// ---- Art Deco

/**
 * Art Deco flats. Small: a Streamline walk-up of three or four floors, pastel stucco with ribbon windows, an eyebrow ledge over every
 * floor, a coloured parapet and a fin over the door. Medium and large, in one of three forms: setbacks (a stone base, piers up the front
 * standing proud of the parapet as finials, two tiers stepping back to a crown); bays (end bays a floor higher, a fin over the door, a
 * penthouse); a ziggurat (tiers stepping in from the sides, a fin up the middle). In North America, a water tank on the roof now and then.
 */
export function artDeco(b: Building, rnd: () => number): void {
  const S = sizeOf(b), large = S === 'large';
  const trim = pick(rnd, DECO_TRIM);
  if (S === 'small') {
    const floors = between(rnd, 3, 4), H = floors * F, W = Math.min(b.w - 4, 30), D = Math.min(14, b.d - 16), fv = 4, cv = fv + D / 2;
    add(b, { u: 0, v: cv, w: W, d: D, h: H, color: pick(rnd, DECO_PASTEL), roof: 'flat', windows: 'bands', glass: pick(rnd, ['#3d5a6b', '#46597a', '#2f6f7f']) });
    for (let f = 0; f < floors; f++) add(b, { u: 0, v: fv - 0.3, w: W - 1.6, d: 0.7, h: 0.12, y0: f * F + 2.75, color: '#f4f1ea', plain: true, detail: true }); // eyebrows
    add(b, { u: 0, v: cv, w: W + 0.4, d: D + 0.4, h: 0.9, y0: H, color: trim, plain: true }); // the coloured parapet
    const pu = (rnd() < 0.5 ? -1 : 1) * W * 0.18;
    add(b, { u: pu, v: fv - 0.6, w: 2.6, d: 1.2, h: H + 3.2, color: trim === '#f4f1ea' ? '#3f7f7a' : '#f4f1ea', plain: true }); // the fin over the door
    add(b, { u: pu, v: fv - 1.4, w: 4, d: 1.6, h: 0.25, y0: 3.05, color: trim, plain: true }); // its canopy
    b.trees = [{ u: -W * 0.38, v: 1.8, s: 0.75, palm: true }, { u: W * 0.38, v: 1.8, s: 0.75, palm: true }];
    settle(b, fv + D, pu, 1);
    return;
  }
  const floors = large ? between(rnd, 12, 16) : between(rnd, 7, 10), pod = 4.4, top = pod + (floors - 1) * F;
  const W = Math.min(b.w - 4, large ? 50 : 40), D = Math.min(large ? 18 : 15, b.d - 16), fv = 2.5, cv = fv + D / 2;
  const wall = pick(rnd, DECO_WALLS), base = pick(rnd, DECO_BASE), glass = pick(rnd, ['#3d4d6b', '#46597a', '#4a5f78']);
  const Y = (f: number) => pod + (f - 1) * F; // (the top of floor f)
  add(b, { u: 0, v: cv, w: W + 0.4, d: D + 0.4, h: pod, color: base, roof: 'flat', windows: 'bands', glass: '#3f4f5c' }); // the stone ground floor
  add(b, { u: 0, v: fv - 1.1, w: 5, d: 1.8, h: 0.3, y0: 3.4, color: trim, plain: true }); // the canopy over the door
  const form = (rnd() * 3) | 0;
  let roofW = W - 16, roofD = D - 7, roofV = cv + 2;
  if (form === 0) { // setbacks, piers
    const t1 = Math.round(floors * 0.72), t2 = Math.round(floors * 0.86);
    add(b, { u: 0, v: cv, w: W, d: D, h: Y(t1) - pod, y0: pod, color: wall, roof: 'flat', glass });
    add(b, { u: 0, v: cv + 1, w: W - 8, d: D - 4, h: Y(t2) - Y(t1), y0: Y(t1), color: wall, roof: 'flat', glass });
    add(b, { u: 0, v: cv + 2, w: W - 16, d: D - 7, h: top - Y(t2), y0: Y(t2), color: wall, roof: 'flat', glass });
    const n = W > 36 ? 5 : 4;
    for (let i = 1; i < n; i++) add(b, { u: -W / 2 + (W * i) / n, v: fv - 0.25, w: 0.7, d: 0.5, h: Y(t1) - pod + 1.4, y0: pod, color: '#f4f1ea', plain: true }); // piers, their tops finials
    add(b, { u: 0, v: cv + 2, w: 4, d: 3, h: large ? 7 : 4.5, y0: top, color: trim, plain: true }); // the crown
    if (large) add(b, { u: 0, v: cv + 2, w: 0.6, d: 0.6, h: 10, y0: top + 7, color: '#d8d8d2', plain: true });
  } else if (form === 1) { // end bays a floor higher, a fin over the door, a penthouse
    add(b, { u: 0, v: cv, w: W, d: D, h: top - pod, y0: pod, color: wall, roof: 'flat', glass });
    for (const s of [-1, 1]) {
      add(b, { u: s * (W / 2 - 4), v: fv, w: 7, d: 3, h: top - pod + F, y0: pod, color: wall, roof: 'flat', windows: 'bands', glass });
      add(b, { u: s * (W / 2 - 4), v: fv + 0.3, w: 5, d: 2, h: 1.6, y0: top + F, color: trim, plain: true });
    }
    add(b, { u: 0, v: fv - 0.4, w: 2.4, d: 0.8, h: top + 4, y0: pod, color: trim, plain: true }); // the fin
    add(b, { u: 0, v: cv + 1.5, w: W - 20, d: D - 6, h: F, y0: top, color: wall, roof: 'flat', glass }); // the penthouse
    roofW = W - 20; roofD = D - 6; roofV = cv + 1.5;
  } else { // a ziggurat from the sides, a fin up the middle
    const a = Math.round(floors * 0.45), c = Math.round(floors * 0.78);
    add(b, { u: 0, v: cv, w: W, d: D, h: Y(a) - pod, y0: pod, color: wall, roof: 'flat', glass });
    add(b, { u: 0, v: cv + 0.6, w: W - 10, d: D - 1.2, h: Y(c) - Y(a), y0: Y(a), color: wall, roof: 'flat', glass });
    add(b, { u: 0, v: cv + 1.2, w: W - 20, d: D - 2.4, h: top - Y(c), y0: Y(c), color: wall, roof: 'flat', glass });
    add(b, { u: 0, v: fv - 0.4, w: 1.8, d: 0.8, h: top - pod + 5, y0: pod, color: trim, plain: true });
    roofW = W - 20; roofD = D - 2.4; roofV = cv + 1.2;
  }
  if (keepsGlobal() && rnd() < 0.5) waterTank(b, roofW * 0.3, roofV + roofD * 0.15, top + (form === 1 ? F : 0), 3.2);
  settle(b, fv + D + 0.2, W / 2 - 4, 1);
}

// ---- glass curtain walls

/**
 * Glass flats: a curtain wall over a recessed lobby on posts. In one of three forms: balconies wrapping a corner on every floor; two
 * boxes, the upper one sliding over the lower; slab edges, a pale line at every floor. Small: four or five floors under a deep roof.
 * Large: on a stone podium. Tall: a glass tower for the tower zones, its balconies zigzagging up the front, stepping in at the top to a mast.
 */
export function glassFlats(b: Building, rnd: () => number, scale = 1): void {
  const S = sizeOf(b);
  // (a tower's height drawn as the other residential towers draw theirs, second from the seed: the lot keeps the height it would have had)
  const H = S === 'tall' ? (rnd(), 55 + rnd() ** 1.5 * 165 * scale) : 0;
  const frame = pick(rnd, FRAMES), pale = pick(rnd, PALE_GLASS), tone = pick(rnd, GLASS_TONES);
  const rail = '#d4e6ec';
  if (S === 'tall') {
    const base = 2 * F + 1, floors = Math.floor((H - base) / F);
    const fw = b.w - 3, fd = b.d - 6, cv = 3 + fd / 2, sw = fw - 2, sd = fd - 2, a = Math.floor(floors * 0.88), top = base + floors * F;
    add(b, { u: 0, v: cv, w: fw, d: fd, h: base, color: '#c9c3b6', roof: 'flat', windows: 'bands', glass: '#3f4f5c' }); // the lobby
    add(b, { u: 0, v: 2.4, w: 10, d: 1.6, h: 0.35, y0: 4, color: frame, plain: true });
    add(b, { u: 0, v: cv, w: sw, d: sd, h: a * F, y0: base, color: tone, roof: 'flat', windows: 'curtain', glass: pale });
    add(b, { u: 0, v: cv, w: sw - 5, d: sd - 4, h: (floors - a) * F, y0: base + a * F, color: tone, roof: 'flat', windows: 'curtain', glass: pale });
    for (let f = 1; f < a && f < 120; f++) for (const sv of [-1, 1]) { // (balconies front and back on every floor, zigzagging side to side)
      const s = (f % 2 ? -1 : 1) * sv;
      add(b, { u: s * sw * 0.22, v: cv + sv * (sd / 2 + 0.65), w: sw * 0.5, d: 1.3, h: 1.0, y0: base + f * F, color: rail, plain: true, detail: true });
    }
    add(b, { u: 0, v: cv, w: (sw - 5) * 0.5, d: (sd - 4) * 0.5, h: 4, y0: top, color: '#59626b', roof: 'flat', plain: true });
    add(b, { u: 0, v: cv, w: 0.8, d: 0.8, h: 16, y0: top + 4, color: '#d8d8d2', plain: true });
    b.paved.push({ u: 0, v: 1.5, w: b.w - 2, d: 3, noApron: true });
    b.households = Math.round(floorArea(b) / 86);
    underground(b, Math.round(b.households * 0.5), b.w / 2 - 2, 1);
    return;
  }
  const small = S === 'small', large = S === 'large';
  const floors = small ? between(rnd, 4, 5) : large ? between(rnd, 14, 20) : between(rnd, 8, 12);
  const W = Math.min(b.w - 6, large ? 40 : small ? 26 : 34), D = Math.min(large ? 17 : 15, b.d - (small ? 17 : 18)), fv = large ? 3 : 4, cv = fv + D / 2;
  const lobby = large ? 7 : 4, top = lobby + (floors - 1) * F;
  if (large) add(b, { u: 0, v: cv, w: Math.min(b.w - 3, W + 10), d: D + 2, h: lobby, color: pick(rnd, ['#d9c7a3', '#c7bfae', '#e8e4dc', '#b9b2a4']), roof: 'flat', windows: 'bands', glass: '#3f4f5c' }); // the podium
  else {
    add(b, { u: 0, v: cv + 0.8, w: W - 3, d: D - 1.6, h: lobby, color: DARK_GLASS, plain: true }); // the lobby, glass, set back
    for (const su of [-1, 1]) for (const sv of [-1, 1]) add(b, { u: su * (W / 2 - 0.6), v: cv + sv * (D / 2 - 0.6), w: 0.6, d: 0.6, h: lobby, color: frame, plain: true });
  }
  const form = (rnd() * 3) | 0;
  if (form === 1) { // two boxes, the upper sliding over the lower
    const mid = lobby + Math.floor(floors / 2) * F, s = rnd() < 0.5 ? -1 : 1;
    add(b, { u: 0, v: cv, w: W, d: D, h: mid - lobby, y0: lobby, color: tone, roof: 'flat', windows: 'curtain', glass: pale });
    add(b, { u: s * 3, v: cv - 1.5, w: W - 2, d: D, h: top - mid, y0: mid, color: frame === '#2f3439' ? tone : frame, roof: 'flat', windows: 'bands', glass: pale });
    plant(b, rnd, s * 3, cv - 1.5, W - 2, D, top);
  } else {
    add(b, { u: 0, v: cv, w: W, d: D, h: top - lobby, y0: lobby, color: tone, roof: 'flat', windows: 'curtain', glass: pale });
    if (form === 0) { // balconies round the front corner, floor by floor
      const s = rnd() < 0.5 ? -1 : 1;
      for (let f = 1; lobby + f * F < top - 1; f++) {
        add(b, { u: s * W * 0.15, v: fv - 0.7, w: W * 0.7, d: 1.4, h: 1.0, y0: lobby + f * F - F, color: rail, plain: true, detail: true });
        add(b, { u: s * (W / 2 + 0.7), v: fv + D * 0.3 - 0.7, w: 1.4, d: D * 0.6 + 1.4, h: 1.0, y0: lobby + f * F - F, color: rail, plain: true, detail: true });
      }
    } else { // slab edges, a line round every floor (not plain: so they aren't taken for roofs)
      for (let y = lobby + F; y < top - 1; y += F) add(b, { u: 0, v: cv, w: W + 0.5, d: D + 0.5, h: 0.3, y0: y - 0.15, color: frame, detail: true });
    }
    if (small) add(b, { u: 0, v: cv, w: W + 1.6, d: D + 1.6, h: 0.4, y0: top, color: frame, plain: true }); // a deep roof
    else plant(b, rnd, 0, cv, W, D, top);
  }
  if (!large) b.paved.push({ u: 0, v: fv / 2, w: 3, d: fv, noApron: true });
  settle(b, fv + D + (large ? 1 : 0.2), b.w / 2 - 4, 1);
}

// ---- the courtyard block

/**
 * Each region's courtyard block: its walls, its roof (or a flat one), shutters. (Built now and then outside Europe too, OUT_OF_REGION_CHANCE
 * in regions.ts: there in the region's own walls and roofs, so it reads as a block of that city's, built to a European plan.)
 */
function perimeterLook(rnd: () => number): { walls: readonly string[]; roof: 'hip' | 'mansard' | 'flat'; roofs: readonly string[]; tiles?: boolean; shutters?: readonly string[] } {
  switch (regionKey()) {
    case 'westernEurope': return { walls: WESTERN_WALLS, roof: 'mansard', roofs: SLATE, shutters: WESTERN_SHUTTERS };
    case 'nordic': return { walls: NORDIC_RENDER, roof: rnd() < 0.6 ? 'mansard' : 'hip', roofs: ['#2f3238', '#4a4f55', '#5f8f7a', '#5b3a2e'] };
    case 'mediterranean': return { walls: MED_WALLS, roof: rnd() < 0.5 ? 'flat' : 'hip', roofs: MED_ROOFS, tiles: true, shutters: MED_SHUTTERS };
    case 'britishIsles': return { walls: ['#9a4a35', '#a85a40', '#c9a77c', '#8e4a3a'], roof: 'hip', roofs: SLATE };
    case 'easternEurope': return { walls: ['#e3c88f', '#e9b8a0', '#cfe0c8', '#f0e3c0', '#c9d9e6', '#e9e2d0'], roof: rnd() < 0.6 ? 'hip' : 'flat', roofs: RED_TILES, tiles: true };
    case 'china': return { walls: ['#d9d6cf', '#c9c1b2', '#e3ddd0'], roof: 'flat', roofs: SLATE };
    case 'japanKorea': return { walls: JAPAN_WALLS, roof: 'flat', roofs: JAPAN_ROOFS };
    case 'northAmerica': case 'usNortheast': return { walls: [...BRICK.slice(0, 3), '#9a4a35', '#c9a77c', '#b8805a'], roof: 'flat', roofs: SLATE };
    case 'sunBelt': return { walls: SUN_STUCCO, roof: rnd() < 0.6 ? 'hip' : 'flat', roofs: SUN_TILES, tiles: true };
    case 'latinAmerica': return { walls: LATAM_FLATS, roof: rnd() < 0.4 ? 'hip' : 'flat', roofs: SUN_TILES, tiles: true };
    case 'mena': return { walls: MENA_WALLS, roof: 'flat', roofs: SLATE };
    case 'southAsia': return { walls: SOUTH_ASIA_PAINT, roof: 'flat', roofs: SLATE };
    case 'southeastAsia': return { walls: SEA_PAINT.filter((c) => c !== '#7a5236' && c !== '#8c6040'), roof: 'flat', roofs: SLATE };
    case 'subSaharan': return { walls: AFRICA_WALLS, roof: 'flat', roofs: SLATE };
    case 'oceania': return { walls: OZ_WEATHERBOARD, roof: rnd() < 0.5 ? 'hip' : 'flat', roofs: ['#8a9096', '#6f767d', '#a8442f', '#5f6a5a'] };
    default: return { walls: GERMAN_RENDER, roof: rnd() < 0.7 ? 'hip' : 'flat', roofs: RED_TILES, tiles: true };
  }
}

/**
 * A closed courtyard block (Berlin's, Vienna's, Stockholm's, Barcelona's): a range along the street the lot's width, side ranges and a
 * back range a floor lower round a planted court, a gateway through to it; the roof as the region has it (a hip of tiles, a slate or tin
 * mansard, flat with an attic storey). In one of three forms: plain; shops under awnings along the street; a corner turret.
 */
export function perimeterBlock(b: Building, rnd: () => number): void {
  const L = perimeterLook(rnd), large = sizeOf(b) === 'large';
  const floors = large ? between(rnd, 6, 8) : between(rnd, 5, 7), H = floors * F;
  const W = b.w - 1, fv = 0.6, Dr = large ? 13 : 12, Ds = large ? 12 : 11, back = b.d - 1.5, wall = pick(rnd, L.walls), roof = pick(rnd, L.roofs);
  const shutters = L.shutters ? pick(rnd, L.shutters) : undefined;
  const roofed = (k: Block): Block => (L.roof === 'flat' ? { ...k, roof: 'flat' } : { ...k, roof: L.roof, rise: L.roof === 'mansard' ? 3 : 2.6, roofColor: roof, ...(L.tiles && L.roof === 'hip' ? { tiles: true as const } : {}) });
  const courtV0 = fv + Dr, courtV1 = back - Dr;
  add(b, roofed({ u: 0, v: fv + Dr / 2, w: W, d: Dr, h: H, color: wall, shutters }));
  add(b, roofed({ u: 0, v: back - Dr / 2, w: W, d: Dr, h: H - F, color: wall }));
  for (const s of [-1, 1]) add(b, roofed({ u: s * (W / 2 - Ds / 2), v: (courtV0 + courtV1) / 2, w: Ds, d: courtV1 - courtV0, h: H - F, color: wall }));
  if (L.roof === 'flat') { // an attic storey set back along the street range, its roof clear of the ranges' parapets
    add(b, { u: 0, v: fv + Dr / 2 + 0.8, w: W - 8, d: Dr - 3.6, h: 3, y0: H, color: wall, roof: 'flat', windows: 'bands' });
  }
  add(b, { u: 0, v: fv - 0.1, w: 3.6, d: 0.2, h: 4.2, color: '#3d4a52', plain: true }); // the gateway
  const form = (rnd() * 3) | 0;
  if (form === 1) { // shops along the street
    const n = Math.max(2, Math.floor(W / 9));
    for (let i = 0; i < n; i++) { const u = -W / 2 + (W * (i + 0.5)) / n; if (Math.abs(u) > 3.5) add(b, { u, v: fv - 0.7, w: Math.min(6, W / n - 1.5), d: 1.4, h: 0.3, y0: 2.8, color: pick(rnd, ['#c0392b', '#1f6fb2', '#2e8b57', '#3d4148', '#7a2a2a']), plain: true }); }
  } else if (form === 2 && L.roof !== 'flat') { // a corner turret under its own steep roof
    const s = rnd() < 0.5 ? -1 : 1;
    add(b, { u: s * (W / 2 - 3.8), v: fv + 3.2, w: 7, d: 7, h: H + 3.9, color: wall, roof: 'hip', rise: 4.5, roofColor: roof === '#5f8f7a' || rnd() < 0.3 ? '#5f8f7a' : roof });
  }
  // The court: planted, kept open (no wing is built in it: lotfill), a path from the gateway.
  const cu = W / 2 - Ds, cw = 2 * cu, cd = courtV1 - courtV0;
  (b.clear ??= []).push({ u: 0, v: (courtV0 + courtV1) / 2, w: cw - 1, d: cd - 1 });
  b.trees = [];
  if (cw > 9 && cd > 9) for (const [fu, fv2] of [[-0.25, 0.3], [0.25, 0.7], [0.2, 0.25]] as [number, number][]) b.trees.push({ u: fu * cw, v: courtV0 + fv2 * cd, s: 0.9 + rnd() * 0.3, ...(regionKey() === 'nordic' && rnd() < 0.5 ? { sp: 'birch' as const } : {}) });
  settle(b, b.d, 0, 1);
  b.households = Math.max(30, Math.min(84, Math.round(floorArea(b) / 86)));
}

// ---- mid-century modern

/**
 * Mid-century flats, in one of three forms: on pilotis (a ribbon-windowed block lifted on posts over a glass lobby, coloured balconies
 * checkered up the front, a stair core standing at one end); loggias (an egg-crate of floor slabs and fins, coloured balcony fronts in some
 * bays); spandrels (punched windows over coloured panels, a roof floating on its overhang). Set back behind a lawn.
 */
export function midCentury(b: Building, rnd: () => number): void {
  const S = sizeOf(b), small = S === 'small', large = S === 'large';
  const floors = small ? between(rnd, 3, 4) : large ? between(rnd, 10, 14) : between(rnd, 6, 9), H = floors * F;
  const W = Math.min(b.w - 10, large ? 46 : small ? 24 : 34), D = Math.min(13, b.d - 18), fv = 5, cv = fv + D / 2;
  const wall = pick(rnd, MC_WALLS), frame = pick(rnd, ['#f4f1ea', '#e9e6de', '#d8d2c4']), glass = pick(rnd, ['#3d5a6b', '#46597a', '#4d5a66', '#2f4f5f']);
  const panel = () => pick(rnd, MC_PANELS);
  const form = (rnd() * 3) | 0;
  let top = H;
  if (form === 0) { // on pilotis
    const P = 3.4;
    top = P + H;
    add(b, { u: 0, v: cv, w: W, d: D, h: H, y0: P, color: wall, roof: 'flat', windows: 'bands', glass });
    add(b, { u: W * 0.15, v: cv, w: 9, d: D - 4, h: P, color: DARK_GLASS, plain: true }); // the lobby (between the rows of posts)
    for (let u = -W / 2 + 1.5; u <= W / 2 - 1.4; u += (W - 3) / Math.max(2, Math.round((W - 3) / 6))) for (const sv of [-1, 1]) add(b, { u, v: cv + sv * (D / 2 - 1.2), w: 0.8, d: 0.8, h: P, color: '#d8d2c4', plain: true });
    add(b, { u: -(W / 2 + 2), v: cv, w: 4, d: 6, h: top + 1.5, color: frame, plain: true }); // the stair core
    const bays = Math.max(2, Math.floor(W / 7));
    for (let f = 1; f < floors; f++) for (let i = 0; i < bays; i++) if ((f + i) % 2 === 0) add(b, { u: -W / 2 + (W * (i + 0.5)) / bays, v: fv - 0.7, w: 3.2, d: 1.4, h: 1.0, y0: P + f * F, color: panel(), plain: true, detail: true });
  } else if (form === 1) { // loggias: an egg-crate of slabs and fins
    add(b, { u: 0, v: cv, w: W, d: D, h: H, color: wall, roof: 'flat', windows: 'bands', glass });
    for (let f = 1; f <= floors; f++) add(b, { u: 0, v: fv - 0.8, w: W, d: 1.6, h: 0.25, y0: f * F - 0.25, color: frame, plain: true, detail: true });
    const bays = Math.max(2, Math.round(W / 6));
    for (let i = 0; i <= bays; i++) { const u = -W / 2 + (W * i) / bays + (i === 0 ? -0.15 : i === bays ? 0.15 : 0); add(b, { u, v: fv - 0.85, w: 0.3, d: 1.7, h: H, color: frame, plain: true, detail: true }); }
    for (let f = 1; f < floors; f++) for (let i = 0; i < bays; i++) if (rnd() < 0.45) add(b, { u: -W / 2 + (W * (i + 0.5)) / bays, v: fv - 1.44, w: W / bays - 0.6, d: 0.12, h: 1.0, y0: f * F, color: panel(), plain: true, detail: true });
  } else { // spandrels under a floating roof
    add(b, { u: 0, v: cv, w: W, d: D, h: H, color: wall, roof: 'flat', glass });
    const bays = Math.max(2, Math.floor(W / 3)), c0 = panel(), c1 = panel();
    for (let f = 1; f < floors; f++) for (let i = 0; i + 1 < bays; i += 2) add(b, { u: -W / 2 + (W * (i + 1)) / bays, v: fv - 0.06, w: (2 * W) / bays - 0.4, d: 0.12, h: 0.7, y0: f * F + 0.25, color: f % 2 ? c0 : c1, plain: true, detail: true });
    add(b, { u: 0, v: cv, w: W + 2.4, d: D + 2.4, h: 0.45, y0: H + 0.9, color: frame, plain: true }); // the roof, on its stilts
    for (const su of [-1, 1]) for (const sv of [-1, 1]) add(b, { u: su * (W / 2 - 1), v: cv + sv * (D / 2 - 1), w: 0.4, d: 0.4, h: 0.9, y0: H, color: frame, plain: true });
    top = H + 1.35;
  }
  add(b, { u: form === 0 ? W * 0.15 : 0, v: fv - 1.1, w: 4.4, d: 2.2, h: 0.25, y0: form === 0 ? 3.15 : 2.8, color: frame, plain: true }); // the entrance canopy (on pilotis, hung from the block's underside)
  if (form !== 2) plant(b, rnd, W * 0.2, cv, W, D, top);
  b.paved.push({ u: form === 0 ? W * 0.15 : 0, v: fv / 2, w: 2.4, d: fv, noApron: true });
  if (form !== 1) b.trees = [{ u: -W * 0.35, v: 2, s: 0.85 }, { u: W * 0.4, v: 2.2, s: 0.8 }];
  settle(b, fv + D + 0.5, b.w / 2 - 3, 1);
}

// ---- Mediterranean stucco

/**
 * Stucco flats under terracotta (Iberia's and Italy's, Spanish revival in the Sun Belt and Latin America): a ground floor of darker
 * render, shuttered windows, iron balconies at every other bay of every floor. In one of three forms: a low hip of tiles; a flat roof with
 * a tiled penthouse on its terrace; a mirador, a corner tower a floor higher under its own tiled hip.
 */
export function stuccoBlock(b: Building, rnd: () => number): void {
  const S = sizeOf(b), small = S === 'small', large = S === 'large';
  const floors = small ? between(rnd, 3, 4) : large ? between(rnd, 8, 10) : between(rnd, 5, 7);
  const sun = regionKey() === 'sunBelt' || regionKey() === 'latinAmerica';
  const wall = pick(rnd, sun ? SUN_STUCCO : MED_WALLS), roof = pick(rnd, sun ? SUN_TILES : MED_ROOFS), shutters = pick(rnd, [...MED_SHUTTERS, '#6b4a32']);
  const W = Math.min(b.w - 3, large ? 52 : 42), D = large ? 15 : 13, fv = small ? 3 : 1.5, cv = fv + D / 2, gf = 3.6, top = gf + (floors - 1) * F;
  const base = pick(rnd, ['#cdbfa6', '#d9cdb5', '#bfae94', '#e0d2b8']);
  add(b, { u: 0, v: cv, w: W + 0.3, d: D + 0.3, h: gf, color: base, roof: 'flat' }); // the ground floor
  const form = (rnd() * 3) | 0;
  const body: Block = { u: 0, v: cv, w: W, d: D, h: top - gf, y0: gf, color: wall, shutters };
  if (form === 1) {
    add(b, { ...body, roof: 'flat' });
    add(b, { u: 0, v: cv, w: W + 0.3, d: D + 0.3, h: 0.3, y0: top, color: roof, plain: true }); // a coping of tiles round the terrace
    add(b, { u: 0, v: cv + 1.5, w: W - 8, d: D - 4.5, h: F - 0.3, y0: top + 0.3, color: wall, roof: 'hip', rise: 1.3, roofColor: roof, tiles: true }); // the penthouse
  } else add(b, { ...body, roof: 'hip', rise: 1.6, roofColor: roof, tiles: true });
  if (form === 2) { // a mirador at one corner
    const s = rnd() < 0.5 ? -1 : 1;
    add(b, { u: s * (W / 2 - 3.2), v: fv + 3.2, w: 6, d: 7, h: top + F + 0.5, color: wall, roof: 'hip', rise: 2.4, roofColor: roof, tiles: true });
  }
  // Iron balconies (up close), at every other bay of every floor above the ground.
  const bays = Math.max(2, Math.floor(W / 6.5));
  for (let f = 0; f < floors - 1; f++) for (let i = 0; i < bays; i++) {
    const u = -W / 2 + (W * (i + 0.5)) / bays;
    if ((i + f) % 2 || (form === 2 && Math.abs(u) > W / 2 - 7)) continue;
    add(b, { u, v: fv - 0.45, w: 2.2, d: 0.9, h: 1.0, y0: gf + f * F, color: IRON, plain: true, detail: true });
  }
  add(b, { u: 0, v: fv - 0.3, w: 2.2, d: 0.4, h: 2.9, color: '#5a3a28', plain: true }); // the door (proud of the windows' glass: in its plane, they would fight)
  if (small) {
    for (const s of [-1, 1]) add(b, { u: s * (W / 4 + 1.2), v: 0.45, w: W / 2 - 2.4, d: 0.3, h: 1.2, color: base, plain: true }); // a garden wall, a gate between
    b.trees = [{ u: -W / 2 + 2, v: 1.6, s: 0.8, sp: 'cypress' }, { u: W / 2 - 2, v: 1.6, s: 0.8, sp: 'cypress' }];
  }
  settle(b, fv + D + 0.2, W / 2 - 3, 1);
}

// ---- Japan and Korea

/**
 * Japan's and Korea's flats. Small: the apaato, two or three storeys of siding with an open walkway and its rail along every upper floor,
 * a steel stair at one end. Medium: the mansion, tiled, deep balconies with solid parapets across its front split by fins, its top floors
 * stepping back at the rear as the sunlight rules have them, a lift tower and the machine room. Large: the Korean slab, fifteen to twenty
 * floors, its balconies glazed in, the end walls painted with the builder's colour, a frame on its roof.
 */
export function japanMansion(b: Building, rnd: () => number): void {
  const S = sizeOf(b);
  if (S === 'small') {
    const floors = between(rnd, 2, 3), H = floors * F, W = Math.min(b.w - 8, 24), D = 9, fv = 4, cv = fv + D / 2;
    const wall = pick(rnd, APAATO_SIDING), railC = pick(rnd, ['#e9e6de', '#d8d2c4', '#8a8f96', '#5a5f66']);
    add(b, { u: 0, v: cv, w: W, d: D, h: H, color: wall, roof: 'flat' });
    for (let f = 1; f < floors; f++) {
      add(b, { u: 0, v: fv - 0.65, w: W, d: 1.3, h: 0.2, y0: f * F - 0.2, color: '#9a9690', plain: true }); // the walkway
      add(b, { u: 0, v: fv - 1.25, w: W, d: 0.1, h: 1.0, y0: f * F, color: railC, plain: true, detail: true }); // its rail
    }
    for (let f = 0; f < floors; f++) for (let u = -W / 2 + 2.5; u < W / 2 - 1; u += 5) add(b, { u, v: fv - 0.15, w: 0.9, d: 0.3, h: 2.0, y0: f * F, color: '#6b6258', plain: true, detail: true }); // doors (proud of the windows' glass)
    const s = rnd() < 0.5 ? -1 : 1;
    add(b, { u: s * (W / 2 + 0.75), v: fv - 0.2, w: 1.4, d: 3.4, h: (floors - 1) * F + 1, color: '#5a5f66', plain: true }); // the stair
    b.paved.push({ u: 0, v: fv / 2, w: W, d: fv - 0.6, noApron: true });
    settle(b, fv + D + 0.5, 0, 1);
    return;
  }
  if (S === 'large') { // the Korean slab
    const floors = between(rnd, 15, 20), H = floors * F, W = Math.min(b.w - 8, 50), D = 11, fv = 8, cv = fv + D / 2, accent = pick(rnd, KOREA_ACCENTS);
    const wall = pick(rnd, ['#f2f1ec', '#eceae4', '#e6e2d8', '#efe9de']);
    add(b, { u: 0, v: cv, w: W, d: D, h: H, color: wall, roof: 'flat', windows: 'bands', glass: '#4a5f78' });
    add(b, { u: 0, v: fv - 0.7, w: W - 2, d: 1.4, h: H - F - 0.6, y0: F, color: wall, windows: 'bands', glass: '#9fb8c8' }); // the glazed-in balconies
    for (const s of [-1, 1]) add(b, { u: s * (W / 2 + 0.06), v: cv, w: 0.12, d: 3, h: H * 0.55, y0: H * 0.35, color: accent, plain: true }); // the builder's colour on the end walls
    add(b, { u: 0, v: cv, w: W * 0.3, d: D - 2, h: 4, y0: H, color: accent, plain: true }); // the frame on the roof
    add(b, { u: W * 0.3, v: cv, w: 5, d: 5, h: 3, y0: H, color: '#8d9096', plain: true });
    b.trees = [{ u: -W * 0.3, v: 3, s: 1 }, { u: 0, v: 3.5, s: 0.9 }, { u: W * 0.3, v: 3, s: 1 }];
    b.paved.push({ u: W * 0.15, v: fv / 2, w: 3, d: fv, noApron: true });
    settle(b, fv + D + 0.8, b.w / 2 - 3, 1);
    return;
  }
  // The mansion.
  const floors = between(rnd, 7, 11), W = Math.min(b.w - 10, 34), D = 12, fv = 5, cv = fv + D / 2, steps = rnd() < 0.7 ? 2 : 1;
  const wall = pick(rnd, [...MANSION_TILE, ...JAPAN_WALLS]), parapet = rnd() < 0.5 ? '#d5dfe3' : wall, low = (floors - steps) * F, H = floors * F;
  add(b, { u: 0, v: cv, w: W, d: D, h: low, color: wall, roof: 'flat' });
  for (let k = 0; k < steps; k++) add(b, { u: 0, v: cv - (k + 1) * 1.2, w: W, d: D - (k + 1) * 2.4, h: F, y0: low + k * F, color: wall, roof: 'flat' }); // stepping back at the rear
  for (let f = 1; f < floors; f++) add(b, { u: 0, v: fv - 0.7, w: W - 1, d: 1.4, h: 1.1, y0: f * F, color: parapet, plain: true, detail: true }); // the balconies
  const fins = Math.max(2, Math.round(W / 6));
  for (let i = 1; i < fins; i++) add(b, { u: -W / 2 + (W * i) / fins, v: fv - 0.7, w: 0.25, d: 1.5, h: H - 2 * F + 1.2, y0: F + 0.1, color: wall, plain: true, detail: true }); // (from inside the lowest balcony to a little above the top one: level with them, their faces fought)
  const s = rnd() < 0.5 ? -1 : 1;
  add(b, { u: s * (W / 2 + 1.6), v: cv + 2, w: 3.2, d: 4, h: H + 2.5, color: pick(rnd, ['#8a8f96', '#c9ccd1', wall]), plain: true }); // the lift tower
  add(b, { u: -s * W * 0.2, v: cv - steps * 1.2, w: 4, d: 3.5, h: 2.6, y0: H, color: '#d8d8d2', plain: true }); // the machine room
  add(b, { u: 0, v: fv - 1.2, w: 4, d: 2.4, h: 0.25, y0: 2.6, color: '#8a8f96', plain: true }); // the entrance canopy
  b.paved.push({ u: 0, v: fv / 2, w: 3, d: fv, noApron: true });
  settle(b, fv + D + 0.5, -s * (b.w / 2 - 3), 1);
}

// ---- the slab on pilotis

/**
 * A modernist slab lifted on pilotis (Le Corbusier's and the post-war estates'): a long block of concrete standing on a row of piers
 * over a glass lobby, an egg-crate of loggias across its front with coloured panels in some of them, a roof terrace with its
 * ventilation stack and a pergola.
 */
export function pilotisSlab(b: Building, rnd: () => number): void {
  const large = sizeOf(b) === 'large';
  const floors = large ? between(rnd, 12, 15) : between(rnd, 8, 11), P = 4.6, H = floors * F, top = P + H;
  const W = Math.min(b.w - 4, large ? 56 : 42), D = large ? 14 : 12, fv = 6, cv = fv + D / 2, conc = pick(rnd, CONCRETE), frame = '#d8d2c4';
  add(b, { u: 0, v: cv, w: W, d: D, h: H, y0: P, color: conc, roof: 'flat', glass: '#3f4d5a' });
  const n = Math.max(3, Math.round(W / 7));
  for (let i = 0; i < n; i++) { const u = -W / 2 + 2 + ((W - 4) * i) / (n - 1); if (Math.abs(u - W * 0.1) > 5.8) add(b, { u, v: cv, w: 1.4, d: 3.2, h: P, color: '#9d978a', plain: true }); } // the pilotis (none inside the lobby)
  add(b, { u: W * 0.1, v: cv, w: 10, d: D - 4, h: P, color: DARK_GLASS, plain: true }); // the lobby between them
  for (let f = 1; f <= floors; f++) add(b, { u: 0, v: fv - 0.7, w: W, d: 1.4, h: 0.3, y0: P + f * F - 0.3, color: frame, plain: true, detail: true }); // floor slabs (the egg-crate: up close)
  const bays = Math.max(3, Math.round(W / 6));
  for (let i = 0; i <= bays; i++) { const u = -W / 2 + (W * i) / bays + (i === 0 ? -0.15 : i === bays ? 0.15 : 0); add(b, { u, v: fv - 0.75, w: 0.3, d: 1.5, h: H, y0: P, color: frame, plain: true, detail: true }); }
  for (let f = 0; f < floors; f++) for (let i = 0; i < bays; i++) if (rnd() < 0.2) add(b, { u: -W / 2 + (W * (i + 0.25)) / bays, v: fv - 0.08, w: 1.4, d: 0.16, h: 2.3, y0: P + f * F + 0.3, color: pick(rnd, LOGGIA), plain: true, detail: true });
  const su = rnd() < 0.5 ? -1 : 1;
  add(b, { u: su * W * 0.3, v: cv, w: 3, d: 2.6, h: 5, y0: top, color: conc, plain: true }); // the ventilation stack
  add(b, { u: -su * W * 0.2, v: cv, w: 8, d: 5, h: 0.3, y0: top + 2.6, color: frame, plain: true }); // the pergola,
  for (const a of [-1, 1]) for (const c of [-1, 1]) add(b, { u: -su * W * 0.2 + a * 3.6, v: cv + c * 2.1, w: 0.3, d: 0.3, h: 2.6, y0: top, color: frame, plain: true }); // on its posts
  b.trees = [{ u: -W * 0.3, v: 2.2, s: 0.95 }, { u: W * 0.05, v: 2.6, s: 0.9 }, { u: W * 0.35, v: 2.2, s: 1 }];
  b.paved.push({ u: W * 0.1, v: fv / 2, w: 3, d: fv, noApron: true });
  settle(b, fv + D + 0.5, b.w / 2 - 3, 1);
}

// ---- Second Empire brick

/**
 * Brick flats of the 1870s to the 1900s (Boston's Back Bay, London's mansion flats, a Gründerzeit street): a rusticated stone ground
 * floor, brick above, two bay windows up the front, a cornice, a slate mansard with a dormer to every bay, a stoop to the door.
 */
export function brickMansard(b: Building, rnd: () => number): void {
  const small = sizeOf(b) === 'small';
  const floors = small ? 3 : between(rnd, 4, 5), gf = 3.8, top = gf + (floors - 1) * F;
  const W = Math.min(b.w - 2, small ? 30 : 42), D = 14, fv = 2, cv = fv + D / 2;
  const brick = pick(rnd, [...BRICK.slice(0, 3), '#9a4a35', '#7a3f33', '#b8805a']), stone = pick(rnd, ['#cfc4b0', '#d9cdb5', '#bdb2a0']), slate = pick(rnd, [...SLATE, '#3d3a36']);
  add(b, { u: 0, v: cv, w: W + 0.3, d: D + 0.3, h: gf, color: stone, roof: 'flat' });
  add(b, { u: 0, v: cv, w: W, d: D, h: top - gf, y0: gf, color: brick, roof: 'mansard', rise: 3.3, roofColor: slate });
  add(b, { u: 0, v: fv - 0.25, w: W + 0.6, d: 0.7, h: 0.5, y0: top - 0.6, color: pick(rnd, CORNICE), plain: true }); // the cornice (its top below the wall's: level, they fought)
  for (const s of [-1, 1]) add(b, { u: s * W * 0.28, v: fv - 0.55, w: 3.4, d: 1.4, h: top - 0.6 - gf, y0: gf, color: brick, roof: 'flat', windows: 'bands', glass: '#3d4d6b' }); // bay windows
  const n = Math.max(3, Math.round(W / 7)), cream = pick(rnd, ['#e9e2d3', '#d9cdb5', brick]);
  for (let i = 0; i < n; i++) {
    const u = -W / 2 + (W * (i + 0.5)) / n;
    add(b, { u, v: fv + 0.9, w: 1.8, d: 1.6, h: 2.0, y0: top + 0.35, color: cream, roof: 'gable', ridge: 'v', rise: 0.7, roofColor: slate, detail: true }); // a dormer (up close),
    add(b, { u, v: fv + 0.06, w: 1.0, d: 0.1, h: 1.2, y0: top + 0.8, color: '#3d4d6b', plain: true, detail: true }); // its window
  }
  add(b, { u: 0, v: fv - 1.0, w: 2.4, d: 2, h: 1.0, color: stone, plain: true }); // the stoop
  add(b, { u: 0, v: fv - 0.35, w: 1.6, d: 0.4, h: 2.6, y0: 1.0, color: '#2f2a26', plain: true }); // the door (proud of the windows' glass)
  for (const s of [-1, 1]) add(b, { u: s * (W / 4 + 1.6), v: 0.3, w: W / 2 - 3.6, d: 0.08, h: 1.0, color: IRON, plain: true, detail: true }); // the railings
  settle(b, fv + D + 0.2, W / 2 - 3, 1);
}

/** The apartment layouts above, by their style's key (regions.ts STYLES), for buildings.ts apartmentLayout. */
export const APARTMENT_STYLES: Record<string, (b: Building, rnd: () => number, scale: number) => void> = {
  artDeco, glassFlats, perimeterBlock, midCentury, stuccoBlock, japanMansion, pilotisSlab, brickMansard,
};
