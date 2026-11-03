/**
 * Move a copy of a New York world to the Earth's scale, keeping neighbourhoods tight (src/world/nycScale.ts).
 *
 *   node --import tsx scripts/migrate-nyc-scale.mts <in region.json> <out region.json> [--records <in folder> <out folder>] [--cap 3000] [--taper 2500] [--gap 120]
 *
 * It reads one file and writes another, and it will not write over the one it read. --records moves what else a world's
 * folder holds about places by the same offsets, into another folder: the action log, reports and photos.
 */
import fs from 'node:fs';
import path from 'node:path';
import { MAPS, setMap } from '../src/world/maps';
import { moveToTrueScale } from '../src/world/nycScale';
import { migrate, type SaveData } from '../src/world/save';
import { moveRecordsTo } from '../server/moveRecords';

const [from, to] = process.argv.slice(2);
if (!from || !to || from.startsWith('--') || to.startsWith('--')) { console.error('Usage: migrate-nyc-scale.mts <in> <out> [--cap m] [--taper m] [--gap m]'); process.exit(1); }
if (path.resolve(from) === path.resolve(to)) { console.error('Write the result to another file: this never changes the one it reads.'); process.exit(1); }
const num = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? { [name]: Number(process.argv[i + 1]) } : {}; };
const file = JSON.parse(fs.readFileSync(from, 'utf8')) as { save: SaveData };
migrate(file.save);
setMap(MAPS.nyc); // (the old map's water: lots across water from each other don't belong together)
const report = moveToTrueScale(file.save, { ...num('cap'), ...num('taper'), ...num('gap') });
fs.writeFileSync(to + '.tmp', JSON.stringify(file));
fs.renameSync(to + '.tmp', to);
const widths = report.pieces.map((p) => p.width).sort((a, b) => b - a);
console.log(`${report.pieces.length} pieces, widest ${widths.slice(0, 5).join(', ')} m; ${report.cuts} cuts across ${report.cutRoads} roads, ${report.cutLots} lots moved along their roads; ${report.whole} roads moved whole, ${report.links} laid afresh.`);
console.log(`${report.tries} tries, ${report.keptTogether} things kept together, ${report.overCap} pieces over the cap; ${report.groundAdded} patches of ground added at the shore, ${report.bridgesDropped} bridges now over no water.`);
const at = process.argv.indexOf('--records');
if (at >= 0) {
  const r = moveRecordsTo(process.argv[at + 1], process.argv[at + 2], report.place);
  console.log(`Moved ${r.actions} logged edits, ${r.reports} reports and ${r.photos} photos${r.skipped ? ` (${r.skipped} unreadable lines left out)` : ''}.`);
}
for (const w of report.warnings) console.warn(`Warning: ${w}`);
