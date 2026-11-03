import fs from 'node:fs';
import path from 'node:path';

/**
 * What the generator has fetched and made, on disk, so a place asked for again touches no network. Under the server's
 * DATA_DIR (its volume, in production) unless told otherwise: TERRAIN_CACHE, or the option.
 *
 *   tiles/<z>/<x>/<y>.png      raw elevation tiles (a tile doesn't depend on the generator's version)
 *   osm/<key>.json             what Overpass said for a box
 *   ne/<name>.geojson          Natural Earth, whole
 *   terrain/<key>.json         the finished terrain
 */
export const defaultCacheDir = (): string => path.resolve(process.env.TERRAIN_CACHE ?? path.join(process.env.DATA_DIR ?? 'data', 'terrain-cache'));

export class TerrainCache {
  constructor(readonly dir: string) {}

  private file(rel: string): string {
    return path.join(this.dir, rel);
  }

  read(rel: string): Buffer | null {
    try { return fs.readFileSync(this.file(rel)); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }

  /** Written whole or not at all: a crash can't leave half a file that later reads as good. */
  write(rel: string, data: string | Uint8Array): void {
    const to = this.file(rel), tmp = `${to}.${process.pid}.${Date.now()}.tmp`;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, to);
  }

  /** The cached file, or else `make`'s bytes, written. */
  async through(rel: string, make: () => Promise<Uint8Array | string>): Promise<Buffer> {
    const had = this.read(rel);
    if (had) return had;
    const made = await make();
    this.write(rel, made);
    return Buffer.from(made as Uint8Array);
  }
}
