import { afterEach, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildingChunk, buildingParts } from '../src/render/buildingMesh';
import { planBuilding, type Block, type Building } from '../src/world/buildings';
import { APARTMENT_STYLES } from '../src/world/layouts/apartments';
import { forceRegion, keepsGlobal, OUT_OF_REGION_CHANCE, REGIONS, setStyleKeepOut, STYLES, styleKey } from '../src/world/regions';
import type { SizeId } from '../src/world/sizes';
import { World } from '../src/world/world';
import { Palette, packLot, unpackLot } from '../src/world/savePack';
import { cornerWing } from '../src/world/packing';

// The apartment variety pass (24 November): eight more apartment styles (layouts/apartments.ts), picked by region and lot size.

const NEW = Object.keys(APARTMENT_STYLES);
const SIZES: (SizeId | undefined)[] = [undefined, 'small', 'large', 'tall'];

function streets() {
  const w = new World();
  w.addRoad(straight({ x: -4800, y: 0 }, { x: -3000, y: 0 }), 'street', 0); // the outskirts
  w.addRoad(straight({ x: -200, y: 40 }, { x: 200, y: 40 }), 'avenue', 0); // downtown
  w.commit();
  return { w, segs: [...w.net.segs.values()] };
}
const { w, segs } = streets();
const plan = (seed: number, size?: SizeId) => planBuilding(w.net, 'apartments', segs[seed % 2], 0.5, 1, seed * 7919 + 13, undefined, size);
/** Apartments of one size in the region forced now, n seeds. */
const many = (size: SizeId | undefined, n: number) => Array.from({ length: n }, (_, s) => plan(s + 1, size));

const top = (k: Block) => (k.y0 ?? 0) + k.h;
const pitched = (k: Block) => k.roof === 'gable' || k.roof === 'hip' || k.roof === 'mansard';

/** What is wrong with a building's blocks (as scripts/audit-models.mts checks them): not a number, no size, sunk, floating, out of its lot, nothing on the ground, a tree in a wall. */
function faults(b: Building): string[] {
  const out: string[] = [], real = b.blocks.filter((k) => k.h >= 0.05);
  for (const k of b.blocks) if ([k.u, k.v, k.w, k.d, k.h, k.y0 ?? 0].some((x) => !Number.isFinite(x)) || k.w <= 0 || k.d <= 0 || k.h < 0) out.push(`bad block ${JSON.stringify(k)}`);
  if (!real.some((k) => (k.y0 ?? 0) === 0 && k.h >= 2.5)) out.push('nothing stands on the ground');
  for (const k of real) {
    const y0 = k.y0 ?? 0;
    if (y0 < -0.01 && k.tank === undefined) out.push(`sunken ${k.color}`);
    const over = Math.max(-b.w / 2 - (k.u - k.w / 2), k.u + k.w / 2 - b.w / 2, k.v + k.d / 2 - b.d, -(k.v - k.d / 2) - 2.2 + 0.3);
    if (over > 0.3) out.push(`out of the lot by ${over.toFixed(2)} m: ${k.color} ${k.w}x${k.d}`);
    if (y0 > 0.15 && k.tank === undefined) {
      const touches = real.some((o) => {
        if (o === k) return false;
        const p = pitched(o) ? 0.7 : 0, oy0 = (o.y0 ?? 0) - (o.tank ?? 0), oy1 = top(o) + (pitched(o) ? o.rise ?? 2.6 : 0) + (o.tank !== undefined ? o.w * 0.3 : 0);
        return Math.abs(o.u - k.u) <= (o.w + k.w) / 2 + 0.06 + p && Math.abs(o.v - k.v) <= (o.d + k.d) / 2 + 0.06 + p && oy0 <= top(k) + 0.06 && oy1 >= y0 - 0.06;
      });
      if (!touches) out.push(`floating ${k.color} ${k.w}x${k.d}x${k.h} at ${y0}`);
    }
    // (rooftop clutter at the eaves of a pitched roof is either buried in it or pokes out of it)
    for (const r of real) if (r !== k && pitched(r) && Math.abs(y0 - top(r)) <= 0.05 && Math.abs(k.u - r.u) + k.w / 2 <= r.w / 2 + 0.01 && Math.abs(k.v - r.v) + k.d / 2 <= r.d / 2 + 0.01) out.push(`box on a pitched roof ${k.color}`);
  }
  const walls = real.filter((k) => k.h >= 2 && (k.y0 ?? 0) < 1);
  for (const t of b.trees ?? []) if (walls.some((k) => Math.abs(t.u - k.u) < k.w / 2 - 0.2 && Math.abs(t.v - k.v) < k.d / 2 - 0.2)) out.push(`tree in a wall at ${t.u}, ${t.v}`);
  return out;
}

/**
 * Faces of different colours facing the same way in the same plane (within 1.5 mm) and overlapping: they would flicker (z-fighting). Of the
 * building as drawn up close, or of the triangles given (a far mesh's).
 */
function zFights(b: Building, tris?: { P: ArrayLike<number>; C: ArrayLike<number> }): number {
  const { P, C } = tris ?? buildingChunk(b), groups = new Map<string, { p: number[][]; n: number[]; d: number; c: number[] }[]>();
  for (let o = 0; o < P.length; o += 9) {
    const p = [[P[o], P[o + 1], P[o + 2]], [P[o + 3], P[o + 4], P[o + 5]], [P[o + 6], P[o + 7], P[o + 8]]];
    const a = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]], c = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    let n = [a[1] * c[2] - a[2] * c[1], a[2] * c[0] - a[0] * c[2], a[0] * c[1] - a[1] * c[0]];
    const l = Math.hypot(n[0], n[1], n[2]);
    if (l < 1e-7) continue;
    n = n.map((x) => x / l);
    const key = n.map((x) => Math.round(x * 200)).join(',');
    (groups.get(key) ?? groups.set(key, []).get(key)!).push({ p, n, d: n[0] * p[0][0] + n[1] * p[0][1] + n[2] * p[0][2], c: [C[o], C[o + 1], C[o + 2]] });
  }
  let found = 0;
  for (const g of groups.values()) {
    g.sort((x, y) => x.d - y.d);
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length && g[j].d - g[i].d <= 0.0015; j++) {
      const A = g[i], B = g[j];
      if (Math.abs(A.c[0] - B.c[0]) + Math.abs(A.c[1] - B.c[1]) + Math.abs(A.c[2] - B.c[2]) < 0.03) continue;
      if (overlap(A.p, B.p, A.n) > 0.01) found++;
    }
  }
  return found;
}
/** The area two triangles in one plane share (one clipped by the other, in the plane's two widest axes). */
function overlap(a: number[][], b: number[][], n: number[]): number {
  const drop = [0, 1, 2].reduce((m, i) => (Math.abs(n[i]) > Math.abs(n[m]) ? i : m), 0), ax = [0, 1, 2].filter((i) => i !== drop);
  const to2 = (t: number[][]) => t.map((q) => [q[ax[0]], q[ax[1]]]);
  const area = (q: number[][]) => q.reduce((s, p, i) => { const r = q[(i + 1) % q.length]; return s + p[0] * r[1] - r[0] * p[1]; }, 0) / 2;
  let poly = to2(a), clip = to2(b);
  if (area(clip) < 0) clip = clip.reverse();
  for (let i = 0; i < 3 && poly.length; i++) {
    const [p, q] = [clip[i], clip[(i + 1) % 3]], inside = (r: number[]) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) >= 0;
    const next: number[][] = [];
    for (let k = 0; k < poly.length; k++) {
      const r = poly[k], s = poly[(k + 1) % poly.length], ri = inside(r), si = inside(s);
      if (ri) next.push(r);
      if (ri !== si) {
        const d1 = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]), d2 = (q[0] - p[0]) * (s[1] - p[1]) - (q[1] - p[1]) * (s[0] - p[0]), t = d1 / (d1 - d2);
        next.push([r[0] + (s[0] - r[0]) * t, r[1] + (s[1] - r[1]) * t]);
      }
    }
    poly = next;
  }
  return poly.length < 3 ? 0 : Math.abs(area(poly));
}

/** The new styles a region builds of its own (by its weights, or from the global set in North America): the rest come only now and then. */
const nativeTo = (key: string): Set<string> => {
  const own = (k: string) => STYLES.filter((s) => s.kind === 'apartments' && (s.regions[k as 'nordic'] ?? 0) > 0).length > 0;
  return new Set(STYLES.filter((s) => NEW.includes(s.key) && ((s.regions[key as 'nordic'] ?? 0) > 0 || ((s.regions['*'] ?? 0) > 0 && (keepsGlobal(key) || !own(key))))).map((s) => s.key));
};

/** The far meshes (level 1, each block a box; level 2, the low ones flattened) as triangles, what a chunk stands in with until it is built in full. */
const far = (b: Building, level: number) => {
  const geo = [...buildingParts([b]).values()][0].lod!(level) as unknown as { getAttribute(n: string): { array: ArrayLike<number> } };
  return { P: geo.getAttribute('position').array, C: geo.getAttribute('color').array };
};
/** What stands over 4 m (m³): a corner lot's wing must leave it, 24 November in Santo Domingo, where corner buildings stood as stumps. */
const mass = (b: Building) => b.blocks.filter((k) => k.h >= 2).reduce((s, k) => s + k.w * k.d * Math.max(0, (k.y0 ?? 0) + k.h - Math.max(4, k.y0 ?? 0)), 0);
/** The building as a save, or a shared-world player, gets it: every block to the centimetre (savePack.ts, the server's packed lots). */
const roundTrip = (b: Building): Building => { const p = new Palette(); return unpackLot(JSON.parse(JSON.stringify(packLot(b, p))), p.list); };

describe('apartment variety', () => {
  afterEach(() => { forceRegion(null); setStyleKeepOut(null); });

  it('every region builds several apartment styles at every size, the new ones among them where they belong', () => {
    const want: Record<string, string[]> = {
      northAmerica: ['artDeco', 'glassFlats', 'midCentury', 'brickMansard'], usNortheast: ['brickMansard'], sunBelt: ['stuccoBlock'],
      nordic: ['perimeterBlock', 'pilotisSlab'], mediterranean: ['stuccoBlock', 'perimeterBlock'], westernEurope: ['perimeterBlock', 'pilotisSlab'],
      centralEurope: ['perimeterBlock'], britishIsles: ['brickMansard', 'pilotisSlab'], easternEurope: ['perimeterBlock', 'pilotisSlab'],
      latinAmerica: ['artDeco', 'midCentury', 'stuccoBlock'], mena: ['artDeco', 'midCentury'], southAsia: ['artDeco'], china: ['japanMansion'],
      japanKorea: ['japanMansion'], southeastAsia: ['glassFlats'], subSaharan: ['midCentury'], oceania: ['artDeco', 'midCentury'],
    };
    for (const r of REGIONS) {
      forceRegion(r.key);
      const seen = new Set<string>();
      for (const size of [undefined, 'small', 'large'] as const) {
        const here = new Set(many(size, 80).map((b) => styleKey(b) ?? '-'));
        expect(here.size, `${r.key} ${size ?? 'medium'}: ${[...here]}`).toBeGreaterThanOrEqual(3);
        for (const s of here) seen.add(s);
      }
      for (const s of want[r.key] ?? []) expect(seen.has(s), `${r.key} builds ${s}`).toBe(true);
    }
  }, 60000);

  it('the same lot and seed build the same building, every time (reloads, and every player)', () => {
    for (const r of ['northAmerica', 'nordic', 'japanKorea', 'mediterranean']) {
      forceRegion(r);
      for (const size of SIZES) for (let s = 1; s < 25; s++) {
        const a = plan(s, size), b = plan(s, size);
        expect(JSON.stringify([a.style, a.blocks, a.trees, a.paved, a.households, a.spaces.length])).toBe(JSON.stringify([b.style, b.blocks, b.trees, b.paved, b.households, b.spaces.length]));
      }
    }
  });

  it('every new style at every size it comes in stands on the ground, inside its lot, nothing floating, no faces fighting, homes in it', () => {
    const met = new Map<string, number>();
    for (const r of [null, ...REGIONS.map((x) => x.key)]) {
      forceRegion(r);
      for (const size of SIZES) for (let s = 1; s < 30; s++) {
        const b = plan(s, size), key = styleKey(b) ?? '-';
        if (!NEW.includes(key)) continue;
        met.set(`${key}:${size ?? 'medium'}`, (met.get(`${key}:${size ?? 'medium'}`) ?? 0) + 1);
        expect(faults(b), `${r} ${key} ${size ?? 'medium'} seed ${s}`).toEqual([]);
        expect(zFights(b), `${r} ${key} ${size ?? 'medium'} seed ${s}`).toBe(0);
        expect(b.households).toBeGreaterThan(0);
      }
    }
    // (each comes at the sizes it was drawn for)
    for (const k of ['artDeco', 'glassFlats', 'midCentury', 'stuccoBlock', 'japanMansion']) for (const z of ['small', 'medium', 'large']) expect(met.get(`${k}:${z}`), `${k}:${z}`).toBeGreaterThan(0);
    for (const k of ['perimeterBlock', 'pilotisSlab']) for (const z of ['medium', 'large']) expect(met.get(`${k}:${z}`), `${k}:${z}`).toBeGreaterThan(0);
    for (const z of ['small', 'medium']) expect(met.get(`brickMansard:${z}`)).toBeGreaterThan(0);
    expect(met.get('glassFlats:tall')).toBeGreaterThan(0);
  }, 120000);

  it('(the checks catch what they look for: two walls in one plane, a balcony in the air)', () => {
    const b = plan(1);
    b.blocks = [{ u: 0, v: 10, w: 20, d: 10, h: 9, color: '#a8553f', roof: 'flat' }, { u: 4, v: 10, w: 12, d: 10, h: 6, color: '#e8dcc0', roof: 'flat', plain: true }];
    expect(zFights(b)).toBeGreaterThan(0);
    b.blocks = [{ u: 0, v: 10, w: 20, d: 10, h: 9, color: '#a8553f', roof: 'flat' }, { u: 0, v: 3, w: 3, d: 1, h: 1, y0: 4, color: '#2f3236', plain: true }];
    expect(faults(b).some((f) => f.startsWith('floating'))).toBe(true);
  });

  it('Manhattan keeps the buildings it was designed with: no new style where the styles keep out', () => {
    forceRegion('usNortheast');
    setStyleKeepOut(() => true);
    for (const size of SIZES) for (const b of many(size, 60)) expect(NEW).not.toContain(styleKey(b));
  });

  it('now and then (OUT_OF_REGION_CHANCE, about one in twenty) a region builds one of the new styles that is not its own', () => {
    expect(OUT_OF_REGION_CHANCE).toBeGreaterThan(0.02);
    expect(OUT_OF_REGION_CHANCE).toBeLessThan(0.1);
    let foreign = 0, n = 0;
    const kinds = new Set<string>();
    REGIONS.forEach((r, ri) => {
      forceRegion(r.key);
      const home = nativeTo(r.key);
      let here = 0, m = 0;
      // (seeds of each region's own: a few hundred lots are too few to see one in twenty in, and the same few would show the same share everywhere)
      for (const size of [undefined, 'small', 'large'] as const) for (let s = 1; s <= 700; s++) {
        const b = plan(ri * 5000 + s, size);
        const k = styleKey(b) ?? '-';
        m++;
        if (NEW.includes(k) && !home.has(k)) { here++; kinds.add(k); }
      }
      // (each region on its own: 2100 lots, about 105 to come)
      expect(here / m, `${r.key}: ${here} of ${m}`).toBeGreaterThan(OUT_OF_REGION_CHANCE * 0.4);
      expect(here / m, `${r.key}: ${here} of ${m}`).toBeLessThan(OUT_OF_REGION_CHANCE * 1.8);
      foreign += here; n += m;
    });
    expect(foreign / n).toBeGreaterThan(OUT_OF_REGION_CHANCE * 0.8);
    expect(foreign / n).toBeLessThan(OUT_OF_REGION_CHANCE * 1.2);
    // (every style some region lacks turns up there: all but glass flats, which every region builds)
    for (const k of NEW) if (REGIONS.some((r) => !nativeTo(r.key).has(k))) expect(kinds.has(k), `${k} built somewhere it doesn't belong`).toBe(true);
    expect(kinds.size).toBe(NEW.length - 1);
  }, 60000);

  it('a style from elsewhere is the same building every time, and still stands on the ground, inside its lot, nothing floating, no faces fighting', () => {
    const met = new Set<string>();
    for (const r of REGIONS) {
      forceRegion(r.key);
      const home = nativeTo(r.key);
      for (const size of SIZES) {
        const seen = new Map<string, number>();
        for (let s = 1; s <= 700; s++) {
          const b = plan(s, size), key = styleKey(b) ?? '-';
          if (!NEW.includes(key) || home.has(key) || (seen.get(key) ?? 0) >= 3) continue;
          seen.set(key, (seen.get(key) ?? 0) + 1);
          met.add(`${r.key}:${key}`);
          const again = plan(s, size);
          expect(JSON.stringify([again.style, again.blocks, again.trees, again.paved])).toBe(JSON.stringify([b.style, b.blocks, b.trees, b.paved]));
          expect(faults(b), `${r.key} ${key} ${size ?? 'medium'} seed ${s}`).toEqual([]);
          expect(zFights(b), `${r.key} ${key} ${size ?? 'medium'} seed ${s}`).toBe(0);
          expect(b.households).toBeGreaterThan(0);
        }
      }
      // (every new style that isn't the region's own turns up there)
      for (const k of NEW) if (!home.has(k)) expect(met.has(`${r.key}:${k}`), `${r.key} builds ${k} now and then`).toBe(true);
    }
  }, 240000);

  it('every apartment style in every region, at every size: whole, up close, far off and as players get it', () => {
    // (the checks above looked at the eight new styles as laid out; this one at all of them, in the far meshes too, and after the centimetre
    // rounding a save and the shared world's packed lots put every block through.)
    const bad: string[] = [];
    let n = 0;
    for (const r of [null, ...REGIONS.map((x) => x.key)]) {
      forceRegion(r);
      for (const size of SIZES) for (let s = 1; s <= 16; s++) {
        const b = plan(s * 31 + 7, size), key = styleKey(b) ?? '-';
        b.id = 600000 + n++;
        const back = roundTrip(b);
        back.id = 650000 + n;
        const say = `${r} ${key} ${size ?? 'medium'} seed ${s * 31 + 7}`;
        for (const f of faults(b)) bad.push(`${say}: ${f}`);
        if (zFights(b)) bad.push(`${say}: faces fight up close`);
        for (const level of [1, 2]) if (zFights(b, far(b, level))) bad.push(`${say}: faces fight in the far mesh ${level}`);
        if (zFights(back)) bad.push(`${say}: faces fight after the round trip`);
        if (JSON.stringify(faults(back)) !== JSON.stringify(faults(b))) bad.push(`${say}: the round trip changed it: ${faults(back).join('; ')}`);
        // On a corner lot (packing.ts cornerWing: a wing down the side street): all of it still there, and still sound.
        for (const su of [-1, 1] as const) {
          const c = JSON.parse(JSON.stringify(b)) as Building;
          c.id = 680000 + n * 2 + (su > 0 ? 1 : 0);
          cornerWing(c, su);
          if (mass(c) < mass(b) * 0.95) bad.push(`${say}: on a corner (${su}) it lost ${Math.round(100 - (100 * mass(c)) / mass(b))}% of what stands over 4 m`);
          for (const f of faults(c)) bad.push(`${say}: on a corner (${su}): ${f}`);
          if (zFights(c)) bad.push(`${say}: on a corner (${su}): faces fight`);
        }
      }
    }
    expect(bad.slice(0, 20)).toEqual([]);
  }, 240000);

  it('Manhattan draws nothing from elsewhere: its buildings are the ones it had', () => {
    forceRegion('usNortheast');
    setStyleKeepOut(() => true);
    const kept = SIZES.flatMap((size) => many(size, 120).map((b) => b.style ?? -1));
    // (every apartment style there is one of the older ones, and the region's own pick: as before the roaming styles)
    for (const id of kept) expect(id < 188 || id > 195, `style ${id}`).toBe(true);
  });

  it('costs what the apartments did: about as many triangles up close, no more far off', () => {
    let near = 0, far = 0, n = 0;
    for (const r of [null, ...REGIONS.map((x) => x.key)]) {
      forceRegion(r);
      for (const size of SIZES) for (let s = 1; s < 12; s++) {
        const b = plan(s, size);
        b.id = 700000 + n++;
        near += buildingChunk(b).P.length / 9;
        const geo = [...buildingParts([b]).values()][0].lod!(1) as unknown as { getAttribute(n: string): { count: number } };
        far += geo.getAttribute('position').count / 3;
      }
    }
    // (before this pass, on these lots: 1334 up close and 243 far off on average, over every region and size)
    expect(near / n).toBeLessThan(1334 * 1.1);
    expect(far / n).toBeLessThan(243 * 1.05);
  }, 60000);
});
