import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { Backups, compressBackups } from '../server/backups';
import { capCaches, clearFoundingCache, diskLimit, freeBytes, makeRoom, onDisk, shortText, softLimit, usedBytes } from '../server/diskBudget';

const dirs: string[] = [];
const temp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'disk-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

/** A world file that compresses as a real one does. */
const world = (mb: number) => JSON.stringify({ save: { pad: 'road '.repeat(Math.round((mb * 1e6) / 5)) } });
const putBackup = (dir: string, name: string, mb: number, file = 'region.json') => { const p = path.join(dir, name); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, file), world(mb)); };

describe('backups', () => {
  it('that can\'t be written (the disk full) leave nothing behind, and tryTake carries on', () => {
    const d = temp(), b = new Backups(d);
    fs.writeFileSync(path.join(d, 'region.json'), world(1));
    const write = fs.writeFileSync, err = console.error;
    console.error = () => {};
    fs.writeFileSync = ((p: fs.PathOrFileDescriptor, ...rest: never[]) => {
      if (String(p).endsWith('.tmp')) { write(p, 'half'); throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); }
      return (write as (...a: unknown[]) => void)(p, ...rest);
    }) as typeof fs.writeFileSync;
    try {
      expect(() => b.take('start')).toThrow(/ENOSPC/);
      expect(b.tryTake('start')).toBeNull();
    } finally { fs.writeFileSync = write; console.error = err; }
    expect(fs.readdirSync(path.join(d, 'backups'))).toEqual([]);
    expect(b.tryTake('start')).not.toBeNull();
  });

  it('are compressed, and restore as they were', () => {
    const d = temp(), b = new Backups(d), text = world(2);
    fs.writeFileSync(path.join(d, 'region.json'), text);
    const name = b.take('manual')!;
    expect(fs.existsSync(path.join(d, 'backups', name, 'region.json.gz'))).toBe(true);
    expect(fs.existsSync(path.join(d, 'backups', name, 'region.json'))).toBe(false);
    expect(fs.statSync(path.join(d, 'backups', name, 'region.json.gz')).size).toBeLessThan(text.length / 10);
    expect(b.list().map((x) => x.name)).toEqual([name]);
    fs.writeFileSync(path.join(d, 'region.json'), 'something else');
    expect(b.restore(name)).toBe(true);
    expect(fs.readFileSync(path.join(d, 'region.json'), 'utf8')).toBe(text);
  });

  it('from before can still be restored, and are compressed where they lie', () => {
    const d = temp(), text = world(1), b = new Backups(d);
    fs.mkdirSync(path.join(d, 'backups/2026-01-01T00-00-00-000Z_daily'), { recursive: true });
    fs.writeFileSync(path.join(d, 'backups/2026-01-01T00-00-00-000Z_daily/region.json'), text);
    fs.writeFileSync(path.join(d, 'backups/2026-01-01T00-00-00-000Z_daily/accounts.json'), '{"a":1}');
    expect(b.list().length).toBe(1);
    compressBackups(path.join(d, 'backups'));
    expect(fs.existsSync(path.join(d, 'backups/2026-01-01T00-00-00-000Z_daily/region.json'))).toBe(false);
    expect(zlib.gunzipSync(fs.readFileSync(path.join(d, 'backups/2026-01-01T00-00-00-000Z_daily/accounts.json.gz'))).toString()).toBe('{"a":1}');
    expect(b.list().length).toBe(1);
    fs.writeFileSync(path.join(d, 'region.json'), 'x');
    expect(b.restore('2026-01-01T00-00-00-000Z_daily')).toBe(true);
    expect(fs.readFileSync(path.join(d, 'region.json'), 'utf8')).toBe(text);
  });
});

describe('the disk budget', () => {
  it('leaves everything alone with room to spare', () => {
    const d = temp();
    putBackup(path.join(d, 'backups'), '2026-01-01_daily', 1);
    const r = makeRoom(d, 0, 50e6);
    expect(r.fits).toBe(true);
    expect(fs.existsSync(path.join(d, 'backups/2026-01-01_daily/region.json'))).toBe(true);
  });

  it('compresses backups before giving any up', () => {
    const d = temp();
    for (const k of [1, 2, 3, 4, 5, 6]) putBackup(path.join(d, 'backups'), `2026-01-0${k}_daily`, 2);
    fs.writeFileSync(path.join(d, 'region.json'), world(2));
    const r = makeRoom(d, 0, 5e6);
    expect(r.fits).toBe(true);
    expect(fs.readdirSync(path.join(d, 'backups')).length).toBe(6);
    expect(r.used).toBeLessThan(5e6);
  });

  it('caps how many of each kind it keeps', () => {
    const d = temp(), b = new Backups(d);
    fs.writeFileSync(path.join(d, 'region.json'), '{}');
    for (let k = 0; k < 6; k++) { fs.mkdirSync(path.join(d, `backups/2026-01-0${k + 1}_start`), { recursive: true }); fs.writeFileSync(path.join(d, `backups/2026-01-0${k + 1}_start/region.json.gz`), 'x'); }
    b.prune();
    expect(fs.readdirSync(path.join(d, 'backups'))).toEqual(['2026-01-05_start', '2026-01-06_start']);
  });

  it('has a limit of 480 MB, soft at 90%, and reads the disk', () => {
    expect(diskLimit()).toBe(480e6);
    expect(softLimit()).toBe(432e6);
    expect(freeBytes(temp())).toBeGreaterThan(0);
  });

  it('never gives up the last backup of a folder', () => {
    const d = temp(), r = () => Buffer.from(Array.from({ length: 1_000_000 }, () => Math.floor(Math.random() * 256)));
    for (const k of [1, 2, 3]) { const p = path.join(d, `backups/2026-01-0${k}_daily`); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, 'region.json.gz'), r()); }
    expect(makeRoom(d, 0, 1000).fits).toBe(false);
    expect(fs.readdirSync(path.join(d, 'backups'))).toEqual(['2026-01-03_daily']);
  });

  it('gives up downloads, then the oldest backups, and never a world', () => {
    const d = temp(), city = path.join(d, 'shards/nyc'), random = () => Buffer.from(Array.from({ length: 1_000_000 }, () => Math.floor(Math.random() * 256)));
    fs.mkdirSync(city, { recursive: true });
    fs.writeFileSync(path.join(city, 'region.json'), world(1));
    fs.mkdirSync(path.join(d, 'terrain-cache/osm'), { recursive: true });
    fs.mkdirSync(path.join(d, 'terrain-cache/ne'), { recursive: true });
    fs.writeFileSync(path.join(d, 'terrain-cache/osm/x.json'), random());
    fs.writeFileSync(path.join(d, 'terrain-cache/ne/land.geojson'), 'kept');
    for (const k of [1, 2, 3, 4, 5]) { const p = path.join(city, `backups/2026-01-0${k}_daily`); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, 'region.json.gz'), random()); }
    const r = makeRoom(d, 0, 3.5e6);
    expect(fs.existsSync(path.join(d, 'terrain-cache/osm'))).toBe(false);
    expect(fs.readFileSync(path.join(d, 'terrain-cache/ne/land.geojson'), 'utf8')).toBe('kept');
    expect(fs.readdirSync(path.join(city, 'backups'))).toEqual(['2026-01-04_daily', '2026-01-05_daily']);
    expect(fs.existsSync(path.join(city, 'region.json'))).toBe(true);
    expect(r.fits).toBe(true);
  });

  it('keeps the disk\'s own reserve free, however little the files add up to (the volume full at 405 MB, 2026-11-13)', () => {
    const d = temp(), random = () => Buffer.from(Array.from({ length: 1_000_000 }, () => Math.floor(Math.random() * 256)));
    for (const k of [1, 2, 3, 4]) { const p = path.join(d, `backups/2026-01-0${k}_daily`); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, 'region.json.gz'), random()); }
    // (a disk 84 MB big: 80 MB free with the four backups on it, and 2 MB more wanted, so two of them must go)
    const disk = 84.05e6, free = () => disk - usedBytes(d); // (and a little: each file takes whole blocks)
    expect(makeRoom(d, 0, 1e9, () => 1e9).fits).toBe(true);
    expect(fs.readdirSync(path.join(d, 'backups')).length).toBe(4);
    const r = makeRoom(d, 2e6, 1e9, free);
    expect(r.fits).toBe(true);
    expect(fs.readdirSync(path.join(d, 'backups'))).toEqual(['2026-01-03_daily', '2026-01-04_daily']);
  });

  it('says so when even that isn\'t enough, and deletes no world', () => {
    const d = temp();
    fs.writeFileSync(path.join(d, 'region.json'), world(2));
    expect(makeRoom(d, 0, 1e6).fits).toBe(false);
    expect(fs.existsSync(path.join(d, 'region.json'))).toBe(true);
  });

  it('counts a file with two names once', () => {
    const d = temp();
    fs.writeFileSync(path.join(d, 'a'), Buffer.alloc(1000));
    fs.linkSync(path.join(d, 'a'), path.join(d, 'b'));
    expect(usedBytes(d)).toBe(onDisk(fs.statSync(path.join(d, 'a'))));
  });

  it('counts what a file takes on the disk, its whole blocks, where the disk says', () => {
    const st = (size: number, blocks?: number) => ({ size, blocks }) as fs.Stats;
    expect(onDisk(st(100, 8))).toBe(4096);
    expect(onDisk(st(100, undefined))).toBe(100);
    expect(onDisk(st(0, 0))).toBe(0);
  });

  it('clears what founding fetched, but not Natural Earth', () => {
    const d = temp();
    for (const s of ['osm', 'tiles', 'terrain', 'ne']) { fs.mkdirSync(path.join(d, 'terrain-cache', s), { recursive: true }); fs.writeFileSync(path.join(d, 'terrain-cache', s, 'f'), 'x'); }
    clearFoundingCache(d);
    expect(fs.readdirSync(path.join(d, 'terrain-cache'))).toEqual(['ne']);
  });

  const random = (n = 1_000_000) => Buffer.from(Array.from({ length: n }, () => Math.floor(Math.random() * 256)));
  /** A cache file, `ageS` seconds old. */
  const cached = (d: string, rel: string, bytes: number, ageS: number) => {
    const p = path.join(d, 'terrain-cache', rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, random(bytes));
    const t = new Date(Date.now() - ageS * 1000);
    fs.utimesSync(p, t, t);
    return p;
  };

  it('gives up the ground and landcover caches, oldest first, before any backup', () => {
    const d = temp();
    for (const k of [1, 2, 3]) { const p = path.join(d, `backups/2026-01-0${k}_daily`); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, 'region.json.gz'), random()); }
    const old = cached(d, 'ground/a_v3.json', 1_000_000, 300), oldCover = cached(d, 'cover/T/0-100.bin', 1_000_000, 200);
    const recent = cached(d, 'gibs/x/1.png', 1_000_000, 10), koppen = cached(d, 'koppen/k.tif', 100_000, 1000);
    // (3 MB of backups, 3.1 MB of caches: room for 4.5 MB means the two oldest of the caches' files go, and no backup)
    const r = makeRoom(d, 0, 4.5e6);
    expect(r.fits).toBe(true);
    expect(fs.existsSync(old)).toBe(false);
    expect(fs.existsSync(oldCover)).toBe(false);
    expect(fs.existsSync(recent)).toBe(true);
    expect(fs.existsSync(koppen)).toBe(true);
    expect(fs.readdirSync(path.join(d, 'backups')).length).toBe(3);
    // (and the folders they left empty are gone)
    expect(fs.existsSync(path.join(d, 'terrain-cache/cover'))).toBe(false);
  });

  it('gives up backups only once the caches are all gone', () => {
    const d = temp();
    for (const k of [1, 2, 3]) { const p = path.join(d, `backups/2026-01-0${k}_daily`); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, 'region.json.gz'), random()); }
    cached(d, 'ground/a_v3.json', 1_000_000, 300);
    const r = makeRoom(d, 0, 2.5e6);
    expect(r.fits).toBe(true);
    expect(fs.existsSync(path.join(d, 'terrain-cache/ground'))).toBe(false);
    expect(fs.readdirSync(path.join(d, 'backups'))).toEqual(['2026-01-02_daily', '2026-01-03_daily']);
  });

  it('keeps each remakeable cache under its cap, oldest first, whatever room the disk has', () => {
    const d = temp();
    const g = [0, 1, 2, 3].map((k) => cached(d, `ground/c${k}_v3.json`, 100_000, 100 - k * 10));
    const c = [0, 1].map((k) => cached(d, `cover/T${k}/0-1.bin`, 100_000, 100 - k * 10));
    const ne = cached(d, 'ne/ne_10m_land.geojson', 500_000, 1000);
    const gone = capCaches(d, 250_000);
    // (ground: four of 100 KB, two go; cover: two, under the cap, both stay; Natural Earth isn't one)
    expect(g.map((p) => fs.existsSync(p))).toEqual([false, false, true, true]);
    expect(c.map((p) => fs.existsSync(p))).toEqual([true, true]);
    expect(fs.existsSync(ne)).toBe(true);
    expect(gone).toBeGreaterThanOrEqual(200_000);
    expect(capCaches(d, 250_000)).toBe(0);
  });

  it('says which it was: the files over the limit, or too little free on the disk', () => {
    const d = temp();
    fs.writeFileSync(path.join(d, 'region.json'), random(2_000_000));
    const files = makeRoom(d, 0, 1e6, () => 1e9);
    expect(files.why).toBe('files');
    expect(shortText(files)).toMatch(/over the limit of 1 MB/);
    const reserve = makeRoom(d, 0, 1e9, () => 47e6);
    expect(reserve.fits).toBe(false);
    expect(reserve.why).toBe('reserve');
    expect(reserve.free).toBe(47e6);
    expect(shortText(reserve)).toBe('Only 47 MB free on the disk, under the reserve of 80 MB kept for saves, with nothing more that can go');
    const fine = makeRoom(d, 0, 1e9, () => 1e9);
    expect(fine.why).toBeNull();
    expect(shortText(fine)).toBe('');
  });
});
