/**
 * The places players have named (world/settlements.ts): DATA_DIR/settlements.json. The front keeps them, as a town can lie across
 * cells and a cell may be asleep when someone wants the list. A pin's size is added up from each world's count of the buildings
 * round it, and a world's count stays as it was while that world sleeps.
 */
import fs from 'node:fs';
import path from 'node:path';
import { badName } from '../src/online/moderation';
import { cleanName, NAME_MAX } from '../src/online/shared';
import { greatCircle, type LatLon } from '../src/world/geo';
import { MAX_LAT } from '../src/world/plane';
import { biggestFirst, PIN_GAP, PINS_MAX, PINS_PER_GUEST, PINS_PER_PLAYER, SAME_NAME_GAP, type Pin } from '../src/world/settlements';

export const PINS_FILE = 'settlements.json';

interface Stored extends Omit<Pin, 'size'> { made: number; /** buildings round it in each world */ parts: Record<string, number> }

const sizeOf = (s: Stored): number => Object.values(s.parts).reduce((a, b) => a + b, 0);
const view = (s: Stored): Pin => ({ id: s.id, name: s.name, lat: s.lat, lon: s.lon, size: sizeOf(s), owner: s.owner, by: s.by });

export class Pins {
  private all = new Map<string, Stored>();
  private readonly file: string;

  constructor(dataDir: string) {
    this.file = path.join(dataDir, PINS_FILE);
    if (!fs.existsSync(this.file)) return;
    for (const s of (JSON.parse(fs.readFileSync(this.file, 'utf8')) as { pins: Stored[] }).pins) this.all.set(s.id, s);
  }

  /** All of them, the biggest first. */
  list(): Pin[] { return [...this.all.values()].map(view).sort(biggestFirst); }
  get(id: string): Pin | null { const s = this.all.get(id); return s ? view(s) : null; }

  /** The nearest pin within this many metres. */
  near(at: LatLon, within: number): Pin | null {
    let best: Stored | null = null, d = within;
    for (const s of this.all.values()) { const e = greatCircle(s, at); if (e <= d) { d = e; best = s; } }
    return best ? view(best) : null;
  }

  /** May this player have another pin? */
  room(owner: string, guest: boolean): boolean {
    let n = 0;
    for (const s of this.all.values()) if (s.owner === owner) n++;
    return n < (guest ? PINS_PER_GUEST : PINS_PER_PLAYER) && this.all.size < PINS_MAX;
  }

  /** Why this name won't do here, or null. */
  private problem(name: string, at: LatLon, self?: string): string | null {
    if (!name) return 'Give it a name.';
    if ([...name].length > NAME_MAX) return `Too long: a name has up to ${NAME_MAX} letters.`;
    if (badName(name)) return 'Pick another name.';
    const low = name.toLowerCase();
    for (const s of this.all.values()) if (s.id !== self && s.name.toLowerCase() === low && greatCircle(s, at) < SAME_NAME_GAP) return `There is a ${s.name} close by already.`;
    return null;
  }

  /** A new pin, or why not. */
  add(who: { id: string; name: string; guest: boolean }, rawName: unknown, at: LatLon): Pin | string {
    if (!Number.isFinite(at.lat) || !Number.isFinite(at.lon) || Math.abs(at.lat) > MAX_LAT || Math.abs(at.lon) > 180) return 'That is nowhere on the map.';
    const name = cleanName(rawName) ?? '', why = this.problem(name, at);
    if (why) return why;
    const close = this.near(at, PIN_GAP);
    if (close) return `That is right next to ${close.name}. Try further off.`;
    if (!this.room(who.id, who.guest)) return this.all.size >= PINS_MAX ? 'The map has all the names it can hold just now.' : who.guest ? `A guest can name ${PINS_PER_GUEST} places. Make an account to name more.` : `You have named ${PINS_PER_PLAYER} places, the most there can be. Remove one to name another.`;
    let id: string;
    do id = Math.random().toString(36).slice(2, 10); while (this.all.has(id));
    const s: Stored = { id, name, lat: at.lat, lon: at.lon, owner: who.id, by: who.name, made: Date.now(), parts: {} };
    this.all.set(id, s);
    this.write();
    return view(s);
  }

  /** Its owner gives it another name. */
  rename(owner: string, id: string, rawName: unknown): Pin | string {
    const s = this.all.get(id);
    if (!s || s.owner !== owner) return 'Only whoever named a place can rename it.';
    const name = cleanName(rawName) ?? '', why = this.problem(name, s, id);
    if (why) return why;
    s.name = name;
    this.write();
    return view(s);
  }

  /** Gone: `owner` if it must be theirs (none: City Hall's say). */
  remove(id: string, owner?: string): boolean {
    const s = this.all.get(id);
    if (!s || (owner !== undefined && s.owner !== owner)) return false;
    this.all.delete(id);
    this.write();
    return true;
  }

  /** A guest has made an account: their pins carry the new name. Those changed. */
  renameOwner(owner: string, name: string): Pin[] {
    const out: Pin[] = [];
    for (const s of this.all.values()) if (s.owner === owner && s.by !== name) { s.by = name; out.push(view(s)); }
    if (out.length) this.write();
    return out;
  }

  /** What a world counted round each pin near it. Those whose size changed. */
  counted(world: string, counts: Record<string, number>): Pin[] {
    const out: Pin[] = [];
    for (const [id, n] of Object.entries(counts)) {
      const s = this.all.get(id);
      if (!s || (s.parts[world] ?? 0) === n) continue;
      s.parts[world] = n;
      out.push(view(s));
    }
    if (out.length) this.write();
    return out;
  }

  private write(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify({ pins: [...this.all.values()] }));
    fs.renameSync(this.file + '.tmp', this.file);
  }
}
