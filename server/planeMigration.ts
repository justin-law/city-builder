/**
 * New York's move to its cell of the plane (src/world/nycPlane.ts), on the server's first start with it, as the move to the
 * Earth's scale is (registry.ts seedRegistry). It reads the world and its records, and writes the moved copies to a folder beside
 * them. The registry saying the world is on the plane is the moment it has happened: stopped before that, the next start
 * does it all again from the same files; stopped after, the next start only finishes putting the copies in place.
 * What came out in neighbouring cells waits in DATA_DIR/cells/<id>/pieces.json, for when that cell has a shard (cells.ts).
 */
import fs from 'node:fs';
import path from 'node:path';
import { moveToPlane, planePlace, planeRecord } from '../src/world/nycPlane';
import { migrate, type SaveData } from '../src/world/save';
import { Backups } from './backups';
import { diskLimit, freeBytes, makeRoom } from './diskBudget';
import { moveRecordsTo } from './moveRecords';
import type { Registry, ShardEntry } from './registry';

const NEW = '.plane-new';
/** The files a world's folder holds about places, as moveRecordsTo writes them. */
const FILES = ['region.json', 'actions.log', 'moderation.json', 'photos.json'];

export const piecesFile = (dataDir: string, id: string): string => path.join(dataDir, 'cells', id, 'pieces.json');

/** Put the moved copies in place of the old files, and clear up. */
function finish(dir: string): void {
  const from = path.join(dir, NEW);
  if (!fs.existsSync(from)) return;
  for (const f of FILES) if (fs.existsSync(path.join(from, f))) fs.renameSync(path.join(from, f), path.join(dir, f));
  fs.rmSync(from, { recursive: true, force: true });
}

const needsMove = (e: ShardEntry) => e.map.id === 'nyc' && e.map.scale === 1 && !e.map.cell;

/** Move whatever in the registry isn't on the plane yet. A New York with no world yet just starts on the plane. */
export function moveWorldsToPlane(reg: Registry, dataDir: string): void {
  for (const e of reg.list()) {
    const save = path.join(dataDir, e.save), dir = path.dirname(save);
    if (e.map.cell) { finish(dir); continue; }
    if (!needsMove(e)) continue;
    if (!fs.existsSync(save)) { reg.setMap(e.id, planeRecord()); continue; }
    fs.rmSync(path.join(dir, NEW), { recursive: true, force: true });
    // Room first: the world and its log again, for a moment.
    const log = path.join(dir, 'actions.log'), need = fs.statSync(save).size * 1.05 + (fs.existsSync(log) ? fs.statSync(log).size * 1.05 : 0);
    const room = makeRoom(dataDir, need, diskLimit());
    if (!room.fits || freeBytes(dataDir) < need) throw new Error(`Not enough disk to move New York to the plane: ${Math.round(need / 1e6)} MB needed. Nothing has been changed.`);
    console.log('Moving New York to its cell of the plane...');
    const t0 = Date.now(), file = JSON.parse(fs.readFileSync(save, 'utf8')) as { save: SaveData };
    migrate(file.save);
    const report = moveToPlane(file.save);
    for (const w of report.warnings) console.warn(w);
    for (const [id, pieces] of report.out) {
      const f = piecesFile(dataDir, id);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f + '.tmp', JSON.stringify(pieces));
      fs.renameSync(f + '.tmp', f);
    }
    const to = path.join(dir, NEW);
    const r = moveRecordsTo(dir, to, planePlace);
    fs.writeFileSync(path.join(to, 'region.json'), JSON.stringify(file));
    new Backups(dir).take('before-plane');
    // (this is the moment: from here on, the moved copies are the world)
    reg.setMap(e.id, file.save.mapRecord);
    finish(dir);
    console.log(`Moved New York to the plane in ${Math.round((Date.now() - t0) / 1000)} s: the most anything moved is ${report.largestShift.toFixed(1)} m, the worst road stretched by ${(report.worstStretch * 100).toFixed(2)}%, ${report.cut} roads cut at the border, ${report.buildingsMoved} buildings gone to neighbours; ${r.actions} logged edits, ${r.reports} reports and ${r.photos} photos.`);
  }
}
