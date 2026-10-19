import type { Building, BuildingKind } from './buildings';
import { localPoint } from './layoutParts';

/**
 * Sizes a building placed by hand comes in (the Build menu's drop-down under each picture). Medium is the
 * standard building, as growth builds it; the others are the same building drawn smaller or bigger:
 * - span: how much wider and deeper the lot is (heights grow by its square root, so a big one is a little taller);
 * - mult: how much more of what it holds (jobs, homes, the power or school places it supplies);
 * - cost: what it costs to build and to run, against the standard one (a big one is a little cheaper for what it does);
 * - reach: how much further its good reaches homes (parks, police, hospitals and the like).
 */
export type SizeId = 'small' | 'medium' | 'large';
export const SIZES: Record<SizeId, { name: string; span: number; mult: number; cost: number; reach: number }> = {
  small: { name: 'Small', span: 0.75, mult: 0.6, cost: 0.6, reach: 0.8 },
  medium: { name: 'Medium', span: 1, mult: 1, cost: 1, reach: 1 },
  large: { name: 'Large', span: 1.35, mult: 1.8, cost: 1.7, reach: 1.25 },
};
export const SIZE_ORDER: SizeId[] = ['small', 'medium', 'large'];
/** Kinds that come in other sizes than the usual three (none yet: the table is here for the ones that will). */
const SIZE_SETS: Partial<Record<BuildingKind, SizeId[]>> = {};
/** The sizes the Build menu offers for a kind. */
export const sizesOf = (kind: BuildingKind): SizeId[] => SIZE_SETS[kind] ?? SIZE_ORDER;

/** Kinds whose layout is worked out from the lot it is given (car parks: as many stalls as fit), so they are laid out afresh at the new size instead of drawn bigger. */
export const RELAYOUT = new Set<BuildingKind>(['parking', 'parkinglarge', 'garage']);

export const sizeOf = (b: { size?: SizeId }): SizeId => b.size ?? 'medium';
/** How much more a building holds or supplies than the standard one of its kind. */
export const sizeMult = (b: { size?: SizeId }) => SIZES[sizeOf(b)].mult;
/** What a building costs to build and run, against the standard one of its kind. */
export const sizeCost = (b: { size?: SizeId }) => SIZES[sizeOf(b)].cost;
/** How far a building's good reaches, against the standard one of its kind. */
export const sizeReach = (b: { size?: SizeId }) => SIZES[sizeOf(b)].reach;
/** Lot width and depth at a size, from the standard ones. */
export const sizedLot = (w: number, d: number, size: SizeId) => ({ w: w * SIZES[size].span, d: d * SIZES[size].span });

/**
 * Turn a freshly laid-out standard building into the given size. `drawn`: the layout was drawn at the standard
 * size, so everything on the lot is scaled about the middle of its frontage; otherwise it was laid out at the
 * new size already (RELAYOUT) and only what it holds changes. Underground spaces go with what it holds; its
 * jobs and homes too.
 */
export function resize(b: Building, size: SizeId, drawn: boolean): void {
  if (size === 'medium') return;
  const z = SIZES[size];
  if (drawn) {
    const s = z.span, hs = Math.sqrt(s);
    for (const k of b.blocks) {
      k.u *= s; k.v *= s; k.w *= s; k.d *= s; k.h *= hs;
      if (k.y0 !== undefined) k.y0 *= hs;
      if (k.rise !== undefined) k.rise *= hs;
    }
    for (const t of b.trees ?? []) { t.u *= s; t.v *= s; t.s *= hs; }
    for (const r of [...b.paved, ...(b.clear ?? [])]) { r.u *= s; r.v *= s; r.w *= s; r.d *= s; }
    for (const sp of [...b.spaces, ...(b.queue ?? [])]) {
      const dx = sp.x - b.ox, dy = sp.y - b.oy, p = localPoint(b, (dx * b.ux + dy * b.uy) * s, (dx * b.vx + dy * b.vy) * s);
      sp.x = p.x; sp.y = p.y;
    }
    b.w *= s; b.d *= s;
  }
  const hidden = b.spaces.filter((sp) => sp.hidden && !sp.truck);
  if (hidden.length) {
    const want = Math.round(hidden.length * z.mult);
    if (want < hidden.length) { const drop = new Set(hidden.slice(want)); b.spaces = b.spaces.filter((sp) => !drop.has(sp)); }
    else for (let k = hidden.length; k < want; k++) b.spaces.push({ ...hidden[0] });
  }
  b.jobs = b.jobs && Math.max(1, Math.round(b.jobs * z.mult));
  b.households = b.households && Math.max(1, Math.round(b.households * z.mult));
  b.size = size;
}
