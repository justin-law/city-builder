/**
 * The search bar's place results (sharedShell.ts search()), as HTML: what players have built and named first, under "On the map",
 * then real places on Earth under "Real-world locations". A real place is only somewhere to go: nobody has built it in the game, so
 * it is never called a city and its real population is never shown (the server doesn't even send it: server/realPlaces.ts).
 */
import { continentOf, type Pin } from '../world/settlements';

/** A real place found in search, as GET /api/places sends it. */
export interface RealPlace {
  kind: 'country' | 'region' | 'town' | 'hood';
  name: string;
  /** Its name in its own script, or its English one, whichever isn't `name`. */
  other?: string;
  /** Where it is: "Ontario, Canada". */
  context: string;
  lat: number;
  lon: number;
  /** How far out to show it (half height on screen, metres): a country whole, a town by its size. */
  reach: number;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** A city built by players (a tower block) and a spot on Earth (a globe), drawn in the text colour. */
const BUILT_ICON = '<svg class="sw-ricon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 21V9l5-3v15M9 21V3l7 4v14M16 21v-9l4 2v7M3 21h18M12 9h1M12 12h1M12 15h1"/></svg>';
const REAL_ICON = '<svg class="sw-ricon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/></svg>';

/** A guest's name, as the server gives them ("Guest 1234"): a guest's town is anyone's to build in (world/metroLock.ts). */
const GUEST_NAME = /^Guest \d+$/;

/**
 * Is this someone else's grown town, which only they build in (world/metroLock.ts)? Only a signed-in player's town is kept, and only
 * once people live there; the browser doesn't hold every metro, so this is the search's best guess, said as "look only".
 */
export function lookOnly(p: Pin, me: string): boolean {
  return !!me && p.owner !== me && p.size > 0 && !GUEST_NAME.test(p.by);
}

/** A place players have named: a city on the map, with how many live there in the game. `me`: who is searching, to say "look only" of another player's town. */
export function pinRow(p: Pin, sameNameElsewhere: boolean, me = ''): string {
  const where = sameNameElsewhere ? ` · ${continentOf(p.lat, p.lon)}` : '';
  const only = lookOnly(p, me) ? `<em class="sw-lookonly" title="Only ${esc(p.by)} builds here">Look only</em>` : '';
  return `<button type="button" class="sw-built" data-pin="${esc(p.id)}">${BUILT_ICON}<span><b>${esc(p.name)}${only}</b><small>Player city · named by ${esc(p.by)}${where}${p.size ? ` · ${p.size.toLocaleString()} living here` : ''}</small></span></button>`;
}

/** What a real place is called in its row: a town is only a location, never a city; the rest say what they are (a state and its city share a name). */
const REAL_LABEL: Record<RealPlace['kind'], string> = { town: 'Real-world location', hood: 'Real-world neighbourhood', region: 'Real-world region', country: 'Real-world country' };

/** A real place on Earth, by its number in the list: where it is, and nothing about its size. */
export function realRow(p: RealPlace, k: number): string {
  return `<button type="button" class="sw-real" data-real="${k}">${REAL_ICON}<span><b>${esc(p.name)}${p.other ? ` <i class="sw-other">${esc(p.other)}</i>` : ''}</b><small>${REAL_LABEL[p.kind]}${p.context ? ` · ${esc(p.context)}` : ''}</small></span></button>`;
}

/** The place results, grouped: headers only when there are both kinds. */
export function placeGroups(built: string[], real: string[]): string {
  if (built.length && real.length) return `<h5 class="sw-rhead">On the map</h5>${built.join('')}<h5 class="sw-rhead">Real-world locations</h5>${real.join('')}`;
  if (real.length) return `<h5 class="sw-rhead">Real-world locations</h5>${real.join('')}`;
  return built.join('');
}
