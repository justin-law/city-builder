// One model from the audit (scripts/audit-models.mts), its blocks and where its triangles of a colour are: region kind seed s [size] [colour]
import { straight } from '../src/net/geometry';
import { planBuilding, setNextBuildingId, type BuildingKind } from '../src/world/buildings';
import { forceRegion, styleKey } from '../src/world/regions';
import { World } from '../src/world/world';
import { buildingChunk } from '../src/render/buildingMesh';
import type { SizeId } from '../src/world/sizes';
const [region, kind, sArg, sizeArg, colour] = process.argv.slice(2);
forceRegion(region === 'default' ? null : region);
const w = new World();
w.addRoad(straight({ x: -6000, y: 40 }, { x: 6000, y: 40 }), 'avenue', 0);
w.addRoad(straight({ x: -6000, y: 900 }, { x: 6000, y: 900 }), 'street', 0);
w.commit();
const segs = [...w.net.segs.values()];
const s = Number(sArg), seed = s * 7919 + 13, seg = segs[s % 2], t = [0.5, 0.52, 0.62, 0.8, 0.95][s % 5], side = (s & 4 ? -1 : 1) as 1 | -1;
setNextBuildingId(1000 + s);
const b = planBuilding(w.net, kind as BuildingKind, seg, t, side, seed, undefined, (sizeArg && sizeArg !== '-' ? sizeArg : undefined) as SizeId | undefined);
console.log(kind, styleKey(b), 'lot', b.w.toFixed(1), b.d.toFixed(1));
b.blocks.forEach((k, i) => console.log(`#${i} ${k.color}${k.plain ? ' plain' : ''} u${k.u.toFixed(2)} v${k.v.toFixed(2)} ${k.w.toFixed(2)}x${k.d.toFixed(2)} y${(k.y0 ?? 0).toFixed(2)}+${k.h.toFixed(2)}${k.roof ? ' ' + k.roof : ''}${k.detail ? ' detail' : ''}`));
if (colour) {
  const ch = buildingChunk(b), P = ch.P, C = ch.C;
  const srgb = (x: number) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
  const dec = (r: number, g: number) => [r >= 4 ? (r - 4) % 2 / 0.999 : r, g >= 2 ? g - 2 : g];
  let n = 0; const U: number[] = [], V: number[] = [], Y: number[] = [];
  for (let o = 0; o < P.length; o += 9) {
    const [r, g] = dec(C[o], C[o + 1]);
    const hx = '#' + [r, g, C[o + 2]].map((x) => Math.round(Math.max(0, Math.min(1, srgb(x))) * 255).toString(16).padStart(2, '0')).join('');
    if (hx !== colour) continue;
    n++;
    for (let q = 0; q < 9; q += 3) { const dx = P[o + q] - b.ox, dy = -P[o + q + 2] - b.oy; U.push(dx * b.ux + dy * b.uy); V.push(dx * b.vx + dy * b.vy); Y.push(P[o + q + 1]); }
  }
  console.log(colour, n, 'tris; u', Math.min(...U).toFixed(2), Math.max(...U).toFixed(2), 'v', Math.min(...V).toFixed(2), Math.max(...V).toFixed(2), 'y', Math.min(...Y).toFixed(2), Math.max(...Y).toFixed(2));
}
