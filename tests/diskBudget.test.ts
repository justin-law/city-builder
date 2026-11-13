import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { Backups, compressBackups } from '../server/backups';
import { clearFoundingCache, diskLimit, freeBytes, makeRoom, softLimit, usedBytes } from '../server/diskBudget';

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
    const disk = 84e6, free = () => disk - usedBytes(d);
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
    expect(usedBytes(d)).toBe(1000);
  });

  it('clears what founding fetched, but not Natural Earth', () => {
    const d = temp();
    for (const s of ['osm', 'tiles', 'terrain', 'ne']) { fs.mkdirSync(path.join(d, 'terrain-cache', s), { recursive: true }); fs.writeFileSync(path.join(d, 'terrain-cache', s, 'f'), 'x'); }
    clearFoundingCache(d);
    expect(fs.readdirSync(path.join(d, 'terrain-cache'))).toEqual(['ne']);
  });
});
