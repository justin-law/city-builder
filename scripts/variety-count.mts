/**
 * How many different buildings a player can actually get, by zone and region (the "every zone has some variation in every region" check).
 *
 * For every region and every zone, builds N buildings of each model (kind and size) the zone grows (zoneAllows), with different seeds, on a
 * street downtown and one out in the outskirts, and sorts them three ways:
 *  - styles: the regional style picked (regions.ts pickStyle), or '-' where the kind has none (the one global layout);
 *  - shapes: the massing, colour and height left out (how many main masses, their roofs, tiers, pitched details): what reads as a
 *    different design from the air, not the same one taller;
 *  - looks: the shape with its height (in bands of two storeys) and its wall and roof colours, so a set whose variants are only recolours shows many looks but few shapes.
 * Each is given as an effective number (exp of the entropy): 4.0 is four equally common kinds; a rare one adds little.
 *
 *   node --import tsx scripts/variety-count.mts [out.md] [N]
 */
import { writeFileSync } from 'node:fs';
import { straight } from '../src/net/geometry';
import { planBuilding, type Building, type BuildingKind } from '../src/world/buildings';
import { forceRegion, REGIONS, styleKey } from '../src/world/regions';
import { sizesOf, type SizeId } from '../src/world/sizes';
import { World } from '../src/world/world';
import { zoneAllows, ZONES, type ZoneId } from '../src/world/zoning';

const out = process.argv[2], N = Number(process.argv[3] ?? 200);
const KINDS: BuildingKind[] = ['house', 'rowhouse', 'walkup', 'apartments', 'storefront', 'shops', 'burger', 'gas', 'strip', 'megamart', 'smalloffice', 'office', 'tower', 'warehouse', 'factory'];
const ZONE_LIST: ZoneId[] = ['res-low', 'res-med', 'res-high', 'res-tower', 'com-low', 'com-med', 'office', 'com-high', 'com-tower', 'industrial'];

const w = new World();
w.addRoad(straight({ x: -200, y: 40 }, { x: 200, y: 40 }), 'avenue', 0); // downtown
w.addRoad(straight({ x: -4800, y: 0 }, { x: -3000, y: 0 }), 'avenue', 0); // the outskirts
w.commit();
const segs = [...w.net.segs.values()];

const band = (x: number, step: number) => Math.round(x / step);
/** The massing, colour left out. */
function shapeOf(b: Building): string {
  const main = b.blocks.filter((k) => !k.plain && k.h > 1.5 && k.w > 2 && k.d > 2);
  const roofs = main.map((k) => `${k.roof ?? 'f'}${k.ridge ?? ''}${k.stepped ? 's' : ''}${k.timber ? 't' : ''}${k.tiles ? 'c' : ''}`).sort();
  const tiers = new Set(main.map((k) => band(k.y0 ?? 0, 3))).size;
  const extras = b.blocks.filter((k) => k.plain && !k.detail).length;
  // (masses by footprint, to 3 m: a tower stacked in pieces of one footprint is one mass, however tall)
  const prints = new Set(main.map((k) => `${band(k.w, 3)}x${band(k.d, 3)}`)).size;
  // (and whether the roofline or the front has small pieces of its own: dormers, bay windows, oriels; roof rooms count as masses)
  const small = b.blocks.some((k) => !k.plain && k.h > 0.5 && (k.w <= 2.6 || k.d <= 2)) ? 's' : '';
  return [Math.min(prints, 8), [...new Set(roofs)].join('') + small, Math.min(tiers, 3), Math.min(band(extras, 6), 3), b.form?.join('.') ?? ''].join('|');
}
function lookOf(b: Building): string {
  const main = b.blocks.filter((k) => !k.plain && k.h > 1.5), top = Math.max(0, ...b.blocks.map((k) => (k.y0 ?? 0) + k.h));
  const walls = [...new Set(main.map((k) => k.color))].sort().slice(0, 3).join(',');
  const roofs = [...new Set(main.map((k) => k.roofColor ?? ''))].sort().slice(0, 2).join(',');
  return `${shapeOf(b)}#${band(top, 6.4)}#${walls}#${roofs}`;
}
/** The effective number of kinds (exp of the Shannon entropy): what a player sees as that many equally common ones, so neither a rare jitter nor a long tail of colours skews it. */
const counted = (m: Map<string, number>) => { const t = [...m.values()].reduce((a, b) => a + b, 0); return t ? Math.exp(-[...m.values()].reduce((h, n) => h + (n / t) * Math.log(n / t), 0)) : 0; };
const f1 = (x: number) => x.toFixed(1);

interface Cell { styles: Map<string, number>; shapes: Map<string, number>; looks: Map<string, number>; n: number; models: string[] }
const rows: { zone: ZoneId; region: string; cell: Cell }[] = [];
for (const r of REGIONS) {
  forceRegion(r.key);
  for (const zone of ZONE_LIST) {
    const cell: Cell = { styles: new Map(), shapes: new Map(), looks: new Map(), n: 0, models: [] };
    for (const kind of KINDS) for (const size of sizesOf(kind) as SizeId[]) {
      if (!zoneAllows(zone, kind, size)) continue;
      cell.models.push(`${kind}${size === 'medium' ? '' : ':' + size}`);
      for (let s = 1; s <= N; s++) {
        const seg = segs[s % 2];
        const b = planBuilding(w.net, kind, seg, 0.5, 1, s * 7919 + 13, undefined, size === 'medium' ? undefined : size);
        const tag = (k: string) => `${kind}${size === 'medium' ? '' : ':' + size}/${k}`;
        const add = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
        add(cell.styles, tag(styleKey(b) ?? '-')); add(cell.shapes, tag(shapeOf(b))); add(cell.looks, tag(lookOf(b)));
        cell.n++;
      }
    }
    rows.push({ zone, region: r.key, cell });
  }
}
forceRegion(null);

// Per zone and region: styles, shapes, looks; and per model, for the residential ones (where a zone of one model per region shows thin).
const THIN = 3;
const lines: string[] = [];
lines.push(`# Building variety by zone and region`, '', `${N} buildings of each model a zone grows, per region (half downtown, half in the outskirts). ` +
  `Styles: regional styles picked ('-' = the kind's one global layout). Shapes: distinct massings, colour and height left out. ` +
  `Looks: shape, height and colours. Shapes and looks are effective numbers (exp of the entropy: 4.0 = four equally common). Thin is **bold** (zones: under ${THIN} shapes; models: under 2).`, '');
lines.push(`| Region | ${ZONE_LIST.map((z) => `${ZONES[z].name} (${ZONES[z].short})`).join(' | ')} |`);
lines.push(`|---|${ZONE_LIST.map(() => '---').join('|')}|`);
for (const r of REGIONS) {
  const cells = ZONE_LIST.map((z) => {
    const c = rows.find((x) => x.zone === z && x.region === r.key)!.cell;
    const st = [...c.styles.keys()].filter((k) => !k.endsWith('/-')).length, sh = counted(c.shapes), lk = counted(c.looks);
    const s = `${st}/${f1(sh)}/${f1(lk)}`;
    return sh < THIN ? `**${s}**` : s;
  });
  lines.push(`| ${r.key} | ${cells.join(' | ')} |`);
}
lines.push('', 'Each cell: regional styles / shapes / looks.', '');
// Per model, the residential zones in detail (shapes per model).
lines.push('## Homes, per model (shapes / looks)', '');
const resModels = ['house:small', 'house', 'house:large', 'rowhouse', 'walkup:small', 'walkup', 'walkup:large', 'apartments:small', 'apartments', 'apartments:large', 'apartments:tall'];
lines.push(`| Region | ${resModels.join(' | ')} |`, `|---|${resModels.map(() => '---').join('|')}|`);
for (const r of REGIONS) {
  const all = ZONE_LIST.filter((z) => z.startsWith('res-')).map((z) => rows.find((x) => x.zone === z && x.region === r.key)!.cell);
  const cells = resModels.map((m) => {
    const c = all.find((x) => x.models.includes(m));
    if (!c) return '';
    const pick = (mp: Map<string, number>) => new Map([...mp].filter(([k]) => k.split('/')[0] === m));
    const sh = counted(pick(c.shapes)), lk = counted(pick(c.looks));
    const styles = [...pick(c.styles).keys()].map((k) => k.split('/')[1]).join(',');
    return `${sh < 2 ? `**${f1(sh)}**` : f1(sh)} / ${f1(lk)} (${styles})`;
  });
  lines.push(`| ${r.key} | ${cells.join(' | ')} |`);
}
// Per kind, the shops and the jobs (every size of a kind together): shapes / looks, and the styles picked ('-': the shared layout as it is).
lines.push('', '## Shops and jobs, per kind (shapes / looks, all sizes together)', '');
const workKinds = ['storefront', 'shops', 'burger', 'gas', 'strip', 'megamart', 'smalloffice', 'office', 'tower', 'warehouse', 'factory'];
lines.push(`| Region | ${workKinds.join(' | ')} |`, `|---|${workKinds.map(() => '---').join('|')}|`);
for (const r of REGIONS) {
  const all = ZONE_LIST.filter((z) => !z.startsWith('res-')).map((z) => rows.find((x) => x.zone === z && x.region === r.key)!.cell);
  const cells = workKinds.map((kind) => {
    const model = (k: string) => k.slice(0, k.indexOf('/')), rest = (k: string) => k.slice(k.indexOf('/') + 1);
    const merged = (f: (c: Cell) => Map<string, number>) => {
      const m = new Map<string, number>(), seen = new Set<string>();
      for (const c of all) for (const md of c.models) {
        if (md.split(':')[0] !== kind || seen.has(md)) continue;
        seen.add(md);
        for (const [k, n] of f(c)) if (model(k) === md) m.set(rest(k), (m.get(rest(k)) ?? 0) + n);
      }
      return m;
    };
    const sh = counted(merged((c) => c.shapes)), lk = counted(merged((c) => c.looks));
    return `${f1(sh)} / ${f1(lk)} (${[...merged((c) => c.styles).keys()].join(',')})`;
  });
  lines.push(`| ${r.key} | ${cells.join(' | ')} |`);
}
const text = lines.join('\n') + '\n';
if (out) writeFileSync(out, text);
console.log(text);
