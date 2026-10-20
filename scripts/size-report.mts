// What each kind is at each size: its lot, floor area (or land), what it holds, and whether its drawing stays on its lot.
//   node --import tsx scripts/size-report.mts [kind ...]
import { KINDS, previewSize, type Building, type BuildingKind } from '../src/world/buildings';
import { BUILD_SECTIONS } from '../src/ui/hudData';
import { capacityMeasure, floorArea, isMass, measureOf, sizesOf, storeys } from '../src/world/sizes';
import { reachOf } from '../src/world/living';

const menu = [...new Set(BUILD_SECTIONS.flatMap((c) => c.kinds))].filter((k): k is BuildingKind => k !== 'subdivide');
const kinds = process.argv.slice(2).length ? (process.argv.slice(2) as BuildingKind[]) : menu;
/** How far the drawing sticks out past the lot's sides and back (metres; 0 = within it). */
const overhang = (b: Building) => Math.max(0, ...b.blocks.map((k) => Math.max(Math.abs(k.u) + k.w / 2 - b.w / 2, k.v + k.d / 2 - b.d, -(k.v - k.d / 2))));
const pad = (s: unknown, n: number) => String(s).padStart(n);
console.log(`${'kind'.padEnd(13)} ${'size'.padEnd(6)} ${pad('lot', 11)} ${pad('masses', 6)} ${pad('tallest', 7)} ${pad('floors m2', 10)} ${pad('measure', 8)} ${pad('scale', 6)} ${pad('jobs', 5)} ${pad('homes', 5)} ${pad('spaces', 6)} ${pad('docks', 5)} over`);
for (const kind of kinds) {
  if (!KINDS[kind]) { console.log(`${kind}: no such kind`); continue; }
  for (const seed of [1, 7]) for (const size of sizesOf(kind)) {
    const b = previewSize(kind, size, seed), masses = b.blocks.filter(isMass);
    const tallest = Math.max(0, ...masses.map((k) => (k.y0 ?? 0) + k.h)), reach = reachOf(kind, b.scale);
    console.log(`${kind.padEnd(13)} ${size.padEnd(6)} ${pad(`${Math.round(b.w)}x${Math.round(b.d)}`, 11)} ${pad(masses.length, 6)} ${pad(`${Math.round(tallest)}m/${Math.max(0, ...masses.map((k) => storeys(k) + Math.round((k.y0 ?? 0) / 3.5)))}`, 7)} ${pad(Math.round(floorArea(b)), 10)} ${pad(measureOf(kind), 8)} ${pad((b.scale ?? 1).toFixed(2), 6)} ${pad(b.jobs, 5)} ${pad(b.households, 5)} ${pad(b.spaces.filter((s) => !s.truck).length, 6)} ${pad(b.spaces.filter((s) => s.truck === 2).length, 5)} ${overhang(b).toFixed(1)}${reach === null ? '' : `  reach ${Math.round(reach)} m`}  seed ${seed}`);
    void capacityMeasure;
  }
}
