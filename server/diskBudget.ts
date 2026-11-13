/**
 * The server's disk is small (a Railway volume of 500 MB), and running out would stop saves. DISK_LIMIT_MB (480) is the most
 * DATA_DIR may hold. Over 90% of that, the soft limit: it gives up what matters least, which is what was downloaded for founding
 * cities and then the oldest backups, down to the newest of each folder; and new cities and new photos are refused. Worlds,
 * accounts, logs, the newest backups and the rollback copy from before New York moved (DATA_DIR/region.json) are never touched.
 */
import fs from 'node:fs';
import path from 'node:path';
import { compressBackups } from './backups';

export const diskLimit = (): number => Number(process.env.DISK_LIMIT_MB ?? 480) * 1e6;
export const softLimit = (): number => diskLimit() * 0.9;
/**
 * Free space kept on the disk itself (DISK_RESERVE_MB, 80), whatever DATA_DIR's files add up to: room for a big world's save and its
 * copy as it is written. The files can't say it alone: on 2026-11-13 the 500 MB volume ran out with them at about 405 MB (each small
 * file takes a whole block, and the disk keeps some for itself), and New York's saves failed, then its start backup and the city with it.
 */
export const diskReserve = (): number => Number(process.env.DISK_RESERVE_MB ?? 80) * 1e6;

/** Bytes under a folder. (A file with two names counts once.) */
export function usedBytes(dir: string): number {
  const seen = new Set<string>();
  let total = 0;
  const walk = (d: string) => {
    let names: fs.Dirent[];
    try { names = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of names) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      try {
        const st = fs.statSync(p), key = `${st.dev}:${st.ino}`;
        if (st.ino && seen.has(key)) continue;
        seen.add(key);
        total += st.size;
      } catch { /* (gone since it was listed) */ }
    }
  };
  walk(dir);
  return total;
}

/** Free space on the disk itself, in bytes. */
export function freeBytes(dir: string): number {
  const s = fs.statfsSync(dir);
  return Number(s.bavail) * Number(s.bsize);
}

/** Every folder of backups under a data folder. */
function backupFolders(data: string): string[] {
  const out = [path.join(data, 'backups'), path.join(data, 'accounts-backups')], shards = path.join(data, 'shards');
  if (fs.existsSync(shards)) for (const id of fs.readdirSync(shards)) out.push(path.join(shards, id, 'backups'));
  return out.filter((d) => fs.existsSync(d));
}

export interface Room { used: number; limit: number; freed: number; fits: boolean }

/**
 * Make sure `need` more bytes fit under the limit, with the disk's reserve still free after them: compressing old backups, then
 * giving things up as the note above says. `free`: the disk's free space (for tests).
 */
export function makeRoom(data: string, need = 0, limit = softLimit(), free = (): number => freeBytes(data)): Room {
  const before = usedBytes(data);
  let used = before;
  const roomy = () => { try { return free() - need >= diskReserve(); } catch { return true; } }; // (a disk that can't say: by the files alone)
  const fits = () => used + need <= limit && roomy();
  if (!fits()) { for (const d of backupFolders(data)) compressBackups(d); used = usedBytes(data); }
  if (!fits()) { clearFoundingCache(data); used = usedBytes(data); }
  if (!fits()) {
    // Oldest first, by the date each backup's name starts with, keeping the newest of each folder.
    const spare = backupFolders(data).flatMap((d) => fs.readdirSync(d).sort().slice(0, -1).map((name) => ({ name, p: path.join(d, name) }))).sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const b of spare) {
      if (fits()) break;
      fs.rmSync(b.p, { recursive: true, force: true });
      console.warn(`Disk: over the limit, so removed the old backup ${path.relative(data, b.p)}.`);
      used = usedBytes(data);
    }
  }
  return { used, limit, freed: before - used, fits: fits() };
}

/** What founding fetched and has no more use for: a city keeps its own water. Natural Earth stays, for the next city. */
export function clearFoundingCache(data: string): void {
  for (const sub of ['overture', 'osm', 'tiles', 'terrain']) fs.rmSync(path.join(data, 'terrain-cache', sub), { recursive: true, force: true });
}
