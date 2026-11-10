/**
 * The Overture files index (server/terrain/overtureFiles.json): each file of the types the server reads, and the box its rows reach,
 * so a survey opens only the files that reach its cell. Run it when OVERTURE_RELEASE changes:
 *   npx tsx scripts/overture-index.mts
 */
import fs from 'node:fs';
import { indexType, OVERTURE_RELEASE, overtureDb, type OvertureIndex } from '../server/terrain/overture';

const TYPES = ['base/land', 'base/water', 'divisions/division'];
const c = await overtureDb();
const out: OvertureIndex = { release: OVERTURE_RELEASE, types: {} };
for (const t of TYPES) {
  const t0 = Date.now(), [theme, type] = t.split('/');
  out.types[t] = await indexType(c, theme, type);
  console.log(`${t}: ${out.types[t].length} files in ${Math.round((Date.now() - t0) / 1000)} s`);
}
const round = (v: number) => Math.round(v * 1e4) / 1e4;
// (a little outward, so rounding never leaves out a file that reaches the box)
for (const files of Object.values(out.types)) for (const f of files) { f[1] = round(f[1] - 1e-4); f[2] = round(f[2] + 1e-4); f[3] = round(f[3] - 1e-4); f[4] = round(f[4] + 1e-4); }
const file = new URL('../server/terrain/overtureFiles.json', import.meta.url);
fs.writeFileSync(file, `{"release":${JSON.stringify(out.release)},"types":{\n${Object.entries(out.types).map(([k, v]) => `${JSON.stringify(k)}:[\n${v.map((f) => JSON.stringify(f)).join(',\n')}]`).join(',\n')}}}\n`);
console.log(`Wrote ${file.pathname}`);
