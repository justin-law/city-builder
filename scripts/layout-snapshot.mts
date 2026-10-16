// Every kind's layout for a few seeds on a straight avenue, as JSON (to check a refactor changes nothing).
import { straight } from '../src/net/geometry';
import { KINDS, planBuilding, setNextBuildingId, forceNextStyle, type BuildingKind } from '../src/world/buildings';
import { World } from '../src/world/world';
const w = new World();
w.addRoad(straight({ x: -2000, y: 0 }, { x: 2000, y: 0 }), 'avenue', 0);
w.commit();
const seg = [...w.net.segs.values()][0];
const out: unknown[] = [];
for (const kind of Object.keys(KINDS) as BuildingKind[]) for (const seed of [1, 7, 42, 99, 1234]) for (const side of [1, -1] as const) {
  setNextBuildingId(1);
  out.push([kind, seed, side, planBuilding(w.net, kind, seg, 0.5, side, seed)]);
}
void forceNextStyle;
process.stdout.write(JSON.stringify(out));
