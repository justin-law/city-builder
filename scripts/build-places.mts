/**
 * The gazetteer the search bar finds real places in (server/realPlaces.ts): countries, regions, towns and cities of 2,000 people or
 * more, and neighbourhoods of 5,000 or more, from Overture Maps' divisions (OpenStreetMap and others; ODbL). Run it when
 * OVERTURE_RELEASE changes:
 *   npx tsx scripts/build-places.mts [min people in a town, default 2000]
 *
 * It writes server/realPlaces.tsv.gz, one place a line: kind, name, other name, context, lon, lat, people. A town's name is its own
 * if it is written in Latin letters, else its English one if it has one (the own then goes in "other name", for show); a Latin name
 * with an English one that differs keeps that as its other name, to be found by ("München", "Munich"). A country or region goes by
 * its English name ("Switzerland", not "Schweiz/Suisse/Svizzera/Svizra"), with its own as the other. The context says where it
 * is: its town (for a neighbourhood), region and country, in English where Overture has it ("Bavaria, Germany").
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { OVERTURE_BASE, overtureDb, overtureFiles } from '../server/terrain/overture';

const MIN_TOWN = Number(process.argv[2] ?? 2000), MIN_HOOD = 5000;
const c = await overtureDb();
const t0 = Date.now();
const D = `read_parquet(${overtureFiles('divisions', 'division', { west: -180, east: 180, south: -90, north: 90 })})`;
console.log(`Reading ${OVERTURE_BASE} divisions...`);

const latin = (s: string) => /^[\p{Script=Latin}\p{N}\p{P}\p{S}\p{Zs}\p{M}]+$/u.test(s);
/** What a place is called here, and the other name it has, if any. A country or a region by its English name, if it has one. */
function naming(primary: string | null, en: string | null, english = false): [string, string] {
  const p = (primary ?? '').trim(), e = (en ?? '').trim();
  if (!p) return [e, ''];
  if (english && e) return [e, e !== p ? p : ''];
  if (latin(p)) return [p, e && e !== p ? e : ''];
  return e ? [e, p] : [p, ''];
}
const clean = (s: string) => s.replace(/[\t\r\n]+/g, ' ');

type Row = { id: string; subtype: string; primary: string | null; en: string | null; population: number | null; lon: number; lat: number; h: { division_id: string; subtype: string; name: string }[] | null };
const read = async (where: string): Promise<Row[]> => (await c.runAndReadAll(`
  SELECT id, subtype, names.primary AS "primary", names.common['en'] AS en, population, ST_X(geometry) AS lon, ST_Y(geometry) AS lat, hierarchies[1] AS h
  FROM ${D} WHERE ${where}`)).getRowObjectsJS() as unknown as Row[];

// Countries and regions first: their English names make every place's context.
const tops = await read(`subtype IN ('country', 'dependency', 'region')`);
const nameOf = new Map(tops.map((r) => [r.id, naming(r.primary, r.en, true)[0]]));
console.log(`${tops.length} countries and regions (${Math.round((Date.now() - t0) / 1000)} s)`);
const rest = await read(`(subtype = 'locality' AND population >= ${MIN_TOWN}) OR (subtype IN ('macrohood', 'neighborhood') AND population >= ${MIN_HOOD})`);
console.log(`${rest.length} towns and neighbourhoods (${Math.round((Date.now() - t0) / 1000)} s)`);

const KIND: Record<string, string> = { country: 'country', dependency: 'country', region: 'region', locality: 'town', macrohood: 'hood', neighborhood: 'hood' };
const lines: string[] = [];
let skipped = 0;
for (const r of [...tops, ...rest]) {
  const [name, other] = naming(r.primary, r.en, r.subtype !== 'locality' && r.subtype !== 'macrohood' && r.subtype !== 'neighborhood');
  if (!name || !Number.isFinite(r.lon) || !Number.isFinite(r.lat)) { skipped++; continue; }
  const up = (sub: string) => { const h = r.h?.find((x) => x.subtype === sub && x.division_id !== r.id); return h ? nameOf.get(h.division_id) ?? h.name : ''; };
  const town = r.subtype === 'macrohood' || r.subtype === 'neighborhood' ? (r.h?.find((x) => x.subtype === 'locality')?.name ?? '') : '';
  const context = [town, r.subtype === 'region' || r.subtype === 'country' ? '' : up('region'), r.subtype === 'country' ? '' : up('country')].filter((s, k, a) => s && s !== name && a.indexOf(s) === k).join(', ');
  lines.push([KIND[r.subtype], clean(name), clean(other), clean(context), r.lon.toFixed(4), r.lat.toFixed(4), r.population ?? ''].join('\t'));
}
// (biggest first: a reader that stops early has the places that matter)
const people = (l: string) => Number(l.slice(l.lastIndexOf('\t') + 1)) || 0, order = ['country', 'region', 'town', 'hood'];
lines.sort((a, b) => order.indexOf(a.slice(0, a.indexOf('\t'))) - order.indexOf(b.slice(0, b.indexOf('\t'))) || people(b) - people(a));
const out = zlib.gzipSync(`# Overture Maps divisions ${OVERTURE_BASE.split('/').pop()}: © OpenStreetMap contributors (ODbL) and others. kind, name, other name, context, lon, lat, people\n${lines.join('\n')}\n`, { level: 9 });
fs.writeFileSync(new URL('../server/realPlaces.tsv.gz', import.meta.url), out);
console.log(`${lines.length} places (${skipped} without a name or a place), ${(out.length / 1e6).toFixed(2)} MB gzipped, in ${Math.round((Date.now() - t0) / 1000)} s`);
process.exit(0);
