/**
 * Each world's last survey of its towns (world/places.ts), kept on the front in DATA_DIR/places.json, and what they come to when put
 * together (world/placeBook.ts). A sleeping world's report stands until it wakes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { placeScopes, stitchPlaces, type BookPin, type PlaceBook, type PlaceScopes, type WorldReport } from '../src/world/placeBook';
import type { PlaceReport } from '../src/world/places';
import { metroRegions, type MetroRegion, type PinOwner } from '../src/world/metroLock';

export const PLACES_FILE = 'places.json';

export class Places {
  private reports = new Map<string, WorldReport>();
  private stitched: PlaceBook | null = null;
  /** The metros kept for their owners, as of `metrosOf` (worked out again when the book is). */
  private metroList: MetroRegion[] = [];
  private metrosOf: PlaceBook | null = null;
  private metrosFor = '';
  private readonly file: string;

  constructor(dataDir: string) {
    this.file = path.join(dataDir, PLACES_FILE);
    if (!fs.existsSync(this.file)) return;
    try {
      for (const r of (JSON.parse(fs.readFileSync(this.file, 'utf8')) as { reports: WorldReport[] }).reports) this.reports.set(r.world, r);
    } catch (e) {
      // (only ever a day's figures: the worlds report again)
      console.warn(`Could not read ${this.file}: starting without it.`, e);
    }
  }

  /** The worlds that have said anything. */
  worlds(): string[] { return [...this.reports.keys()]; }

  /** What a player is called, as a world said. */
  nameOf(id: string): string {
    for (const r of this.reports.values()) { const n = r.report.names?.[id]; if (n) return n; }
    return 'A player';
  }

  /** What a world has found. */
  report(world: string, cell: { row: number; col: number }, report: PlaceReport): void {
    this.reports.set(world, { world, row: cell.row, col: cell.col, report });
    this.stitched = null;
  }

  /** A pin has come, gone, changed its name or merged: the book has to be put together again. */
  stale(): void { this.stitched = null; }

  book(pins: Iterable<BookPin>): PlaceBook {
    return (this.stitched ??= stitchPlaces(this.reports.values(), pins));
  }

  /** The metros only their owners build in (world/metroLock.ts), solid. `owners`: each pin's. */
  metros(pins: Iterable<BookPin>, owners: ReadonlyMap<string, PinOwner>): MetroRegion[] {
    // (and again when whose they are changes: a guest who has made an account)
    const book = this.book(pins), key = [...owners].map(([id, o]) => `${id}:${o.owner}:${o.by}`).sort().join();
    if (this.metrosOf !== book || this.metrosFor !== key) { this.metroList = metroRegions(book, owners); this.metrosOf = book; this.metrosFor = key; }
    return this.metroList;
  }

  scopes(id: string, pins: Iterable<BookPin>, nameOf: (player: string) => string, owners?: ReadonlyMap<string, PinOwner>): PlaceScopes | null {
    const list = [...pins];
    return placeScopes(this.book(list), id, nameOf, owners ? this.metros(list, owners) : undefined);
  }

  write(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify({ reports: [...this.reports.values()] }));
    fs.renameSync(this.file + '.tmp', this.file);
  }
}
