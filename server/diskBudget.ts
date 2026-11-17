/**
 * The server's disk is small (a Railway volume of 500 MB), and running out would stop saves. DISK_LIMIT_MB (480) is the most
 * DATA_DIR may hold. Over 90% of that, the soft limit: it gives up what matters least, which is what was downloaded for founding
 * cities, then the ground and landcover caches (made again when a cell wants them), then the oldest backups, down to the newest of
 * each folder; and new cities and new photos are refused. Worlds, accounts, logs, the newest backups and the rollback copy from before
 * New York moved (DATA_DIR/region.json) are never touched. Sizes are what the files take on the disk (whole blocks), not their lengths.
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

/** What a file takes on the disk: its whole blocks (a 100-byte file takes 4 KB), or its length where the disk doesn't say (Windows). */
export const onDisk = (st: fs.Stats): number => (typeof st.blocks === 'number' && st.blocks > 0 ? st.blocks * 512 : st.size);

/** Bytes under a folder, as the disk counts them (onDisk). (A file with two names counts once.) */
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
        total += onDisk(st);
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

/**
 * The caches that are only ever a copy of what can be fetched or made again, under DATA_DIR/terrain-cache: each cell's ground
 * (cover.ts cellGround), WorldCover's pieces and NASA's season tiles. A file gone is fetched or made again the next time it's wanted.
 * Each is kept under its own size (CACHE_CAP_MB, 30), the files looked at longest ago going first.
 */
export const REMAKEABLE = ['ground', 'cover', 'gibs'];
export const cacheCap = (): number => Number(process.env.CACHE_CAP_MB ?? 30) * 1e6;

interface CacheFile { p: string; bytes: number; at: number }
function cacheFiles(data: string, sub: string): CacheFile[] {
  const out: CacheFile[] = [];
  const walk = (d: string) => {
    let names: fs.Dirent[];
    try { names = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of names) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      try { const st = fs.statSync(p); out.push({ p, bytes: onDisk(st), at: st.mtimeMs }); } catch { /* (gone since it was listed) */ }
    }
  };
  walk(path.join(data, 'terrain-cache', sub));
  return out;
}

/** Folders left empty under a cache, gone (the top one too). */
function dropEmpty(d: string): void {
  let names: fs.Dirent[];
  try { names = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
  for (const e of names) if (e.isDirectory()) dropEmpty(path.join(d, e.name));
  try { if (fs.readdirSync(d).length === 0) fs.rmdirSync(d); } catch { /* (written to meanwhile) */ }
}

/**
 * Give up the remakeable caches' files, oldest first (across all of them), until `enough()` says so or none are left. Returns
 * the bytes given up. `enough` is told what has been given up so far.
 */
export function trimRemakeable(data: string, enough: (gone: number) => boolean): number {
  const all = REMAKEABLE.flatMap((s) => cacheFiles(data, s)).sort((a, b) => a.at - b.at);
  let gone = 0;
  for (const f of all) {
    if (enough(gone)) break;
    try { fs.rmSync(f.p, { force: true }); gone += f.bytes; } catch { /* (in use: left) */ }
  }
  for (const s of REMAKEABLE) dropEmpty(path.join(data, 'terrain-cache', s));
  return gone;
}

/** The standing cap: each remakeable cache down to `cap` bytes, oldest first, whatever room the disk has. Returns the bytes given up. */
export function capCaches(data: string, cap = cacheCap()): number {
  let gone = 0;
  for (const s of REMAKEABLE) {
    const files = cacheFiles(data, s).sort((a, b) => a.at - b.at);
    let total = files.reduce((m, f) => m + f.bytes, 0);
    if (total <= cap) continue;
    for (const f of files) {
      if (total <= cap) break;
      try { fs.rmSync(f.p, { force: true }); total -= f.bytes; gone += f.bytes; } catch { /* (in use: left) */ }
    }
    dropEmpty(path.join(data, 'terrain-cache', s));
  }
  return gone;
}

/**
 * Why there wasn't room: 'files', DATA_DIR's files over the limit; 'reserve', too little free on the disk itself (whatever the files
 * add up to). Null: there was.
 */
export type Short = 'files' | 'reserve' | null;
export interface Room { used: number; limit: number; freed: number; fits: boolean; why: Short; free: number | null }

/**
 * Make sure `need` more bytes fit under the limit, with the disk's reserve still free after them: compressing old backups, then
 * giving things up as the note above says. `free`: the disk's free space (for tests).
 */
export function makeRoom(data: string, need = 0, limit = softLimit(), free = (): number => freeBytes(data)): Room {
  const before = usedBytes(data);
  let used = before;
  const freeNow = (): number | null => { try { return free(); } catch { return null; } };
  const roomy = () => { const f = freeNow(); return f === null || f - need >= diskReserve(); }; // (a disk that can't say: by the files alone)
  const fits = () => used + need <= limit && roomy();
  if (!fits()) { for (const d of backupFolders(data)) compressBackups(d); used = usedBytes(data); }
  if (!fits()) { clearFoundingCache(data); used = usedBytes(data); }
  if (!fits()) {
    // (counted as they go, rather than walking the whole folder after each: there can be thousands)
    const was = used;
    trimRemakeable(data, (gone) => { used = was - gone; return fits(); });
    used = usedBytes(data);
  }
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
  const ok = fits(), f = freeNow();
  return { used, limit, freed: before - used, fits: ok, why: ok ? null : used + need > limit ? 'files' : 'reserve', free: f };
}

/** Why there's no room, for the log. */
export function shortText(r: Room): string {
  if (r.why === 'files') return `The files are over the limit of ${Math.round(r.limit / 1e6)} MB, with nothing more that can go`;
  if (r.why === 'reserve') return `Only ${Math.round((r.free ?? 0) / 1e6)} MB free on the disk, under the reserve of ${Math.round(diskReserve() / 1e6)} MB kept for saves, with nothing more that can go`;
  return '';
}

/** What founding fetched and has no more use for: a city keeps its own water. Natural Earth stays, for the next city. */
export function clearFoundingCache(data: string): void {
  for (const sub of ['overture', 'osm', 'tiles', 'terrain']) fs.rmSync(path.join(data, 'terrain-cache', sub), { recursive: true, force: true });
}
