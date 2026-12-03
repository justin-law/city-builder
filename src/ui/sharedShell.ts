import { straight, type V2 } from '../net/geometry';
import type { Command } from '../online/commands';
import { FOUND_CELL, type FoundPlayer, type FromServer, type GroupInfo, type LineInfo, type PlaceInfo, type PlaceInfoMessage, type ToServer } from '../online/protocol';
import { Highlight } from '../render/highlight';
import type { Tools } from '../input/tools';
import { PITCH_MIN, type View } from '../render/view';
import { KINDS, centreOf, isUtility } from '../world/buildings';
import { modelKey } from './utilityMenu';
import { DOWNTOWN } from '../world/plots';
import { World } from '../world/world';
import { JunctionPins } from './junctionPins';
import { chipLabel, clearLabel, escapeClears, layersOn } from './layerClear';
import { layerThumb } from './layerThumbs';
import { phoneText } from './hud';
import { BULLDOZE, buildCategories, categoryGrid, fillPictures, isSculpt, itemList, type BuildItem } from './buildMenu';
import type { Blueprint } from './blueprint';
import { FirstSteps, tourDue, type TourSense } from './firstSteps';
import { resetGoals, StarterGoals, type GoalSense } from './starterGoals';
import { creditOf } from '../online/playerStats';
import { randomCityName } from '../world/cityNames';
import { NAME_MAX, SCULPT, SHARED_MAX_ROAD, blueprintPiece, sculptSizes } from '../online/shared';
import { BRUSH_STRENGTHS } from '../world/brush';
import { MODES } from '../world/trams';
import { SIZES, sizesOf } from '../world/sizes';
import { heightLabel, MIN_LEVEL } from '../input/roadHeight';
import type { PlaneConnection } from '../online/planeConnection';
import { greatCircle, type LatLon } from '../world/geo';
import { ASK_WITHIN, PIN_GAP, type Pin } from '../world/settlements';
import { pinRow, placeGroups, realRow, type RealPlace } from './searchRows';
import { PlaceNames } from './placeNames';
import { lockedLayer, outlineZoom, OUTLINE_ZOOM_MAX, placeHighlight, placesLayer } from './placeOverlay';
import { metroRefusal } from '../world/metroLock';
import type { PlaneRing } from '../world/placeBook';
import { MIN_HOUSEHOLDS, peopleOf } from '../world/places';
import { happyCardHtml, plantHtml } from './insight';
import { merc, planeToWindow } from '../world/plane';
import { MAX_LEVEL } from '../config';
import { BRIDGES, type BridgeStyle } from '../net/bridges';
import { sizeCaption } from './sizeMenu';
import type { BuildingKind } from '../world/buildings';
import { SideMenu } from './sideMenu';
import { LeaderboardPage } from './leaderboardView';
import { GroupPage } from './groupView';
import { PlayerStatsPage } from './playerStatsView';
import { builders } from './buildersView';
import { StreetView } from './streetView';
import { CAMERA_ICON, PhotoLayer } from './photoLayer';

/**
 * The shared world's screen, laid out like a map app: the map fills it, with a search bar on top, an energy
 * bar, a compass and a 2D / 3D button, one Build button, and a card that comes up when you tap something
 * (a bottom sheet on a phone, a panel on a desktop). The single-player HUD is hidden (body.shared, shared.css).
 *
 * The address bar holds the spot (/@x,y,zz, and the heading and tilt once turned: see spotFromUrl), so a
 * place can be shared as a link.
 */

/**
 * A road drawn with a finger (Tools.roadTail, input/roadEdge.ts): it scrolls the map near an edge, builds a long
 * stroke in pieces, and carries on from the blue dot where the last one ended; a tap puts the dot down, and a drag
 * anywhere else moves the map (input/fingerRoad.ts).
 */
const FINGER_ROAD_HINT = 'Tap where the road starts, then drag from the blue dot. Drag elsewhere to move the map.';
/** The same in the one line of a phone's tool bar (a tap on it shows the whole of it); with no dot yet, the draft line says to tap one. */
const FINGER_ROAD_SHORT = 'tap the start, drag from the blue dot';
/** What a terrain brush in hand says on a touchscreen: one finger paints, so moving the map takes two. */
const FINGER_BRUSH_HINT = 'drag one finger to paint; two fingers move the map.';

/** A phone, or anything with a finger: the tool bar is the one thing at the bottom, and says it all (see drawBar). */
const phone = () => matchMedia('(pointer: coarse), (max-width: 720px)').matches;

/** Map-app zoom (bigger is closer) from the view's half-height in metres, and back. */
export const zoomLevel = (zoom: number) => Math.round((26 - Math.log2(zoom)) * 100) / 100;
const zoomFromLevel = (z: number) => 2 ** (26 - z);

/** The spot in the address bar: /@x,y,zz (and ,Nh for the heading in degrees, ,Nt for the tilt). Also #@... */
/** A spot in an address on a server on the plane, where x and y are a latitude and a longitude: they have a point in them, or are far too small to be metres from the middle of anything worth linking to. */
export function planeSpotFromUrl(loc: { pathname: string; hash: string } = location): { lat: number; lon: number } | null {
  const s = spotFromUrl(loc);
  return s && Math.abs(s.x) <= 90 && Math.abs(s.y) <= 180 && /\./.test(decodeURIComponent(loc.pathname + loc.hash)) ? { lat: s.x, lon: s.y } : null;
}
/** How a place reads in an address: set on a server on the plane (a place on Earth, not this window's metres). */
export const spotPlace: { of: ((p: { x: number; y: number }) => string) | null } = { of: null };
/** With the globe over the map, going somewhere is coming down there: says whether it was, and so nothing else need be done (set on a server on the plane). */
export const globeLink: { landAt: ((at: LatLon, halfHeight: number, then?: () => void) => boolean) | null; /** A place's card, by its id. */ openPlace: ((id: string) => void) | null } = { landAt: null, openPlace: null };
export function spotFromUrl(loc: { pathname: string; hash: string } = location): { x: number; y: number; zoom: number; yaw?: number; pitch?: number } | null {
  const s = decodeURIComponent(loc.pathname.startsWith('/@') ? loc.pathname.slice(2) : loc.hash.startsWith('#@') ? loc.hash.slice(2) : '');
  if (!s) return null;
  const parts = s.split(',');
  const x = Number(parts[0]), y = Number(parts[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const out: { x: number; y: number; zoom: number; yaw?: number; pitch?: number } = { x, y, zoom: 260 };
  for (const p of parts.slice(2)) {
    const n = Number(p.slice(0, -1));
    if (!Number.isFinite(n)) continue;
    if (p.endsWith('z')) out.zoom = Math.max(25, Math.min(20000, zoomFromLevel(n)));
    else if (p.endsWith('h')) out.yaw = (n * Math.PI) / 180;
    else if (p.endsWith('t')) out.pitch = (n * Math.PI) / 180;
  }
  return out;
}

/** The address of what the view shows now. */
export function spotUrl(view: View): string {
  const deg = (r: number) => Math.round(((r * 180) / Math.PI % 360 + 360) % 360);
  const h = deg(view.yaw), t = Math.round((view.pitch * 180) / Math.PI);
  return `/@${spotPlace.of ? spotPlace.of(view.target) : `${Math.round(view.target.x)},${Math.round(view.target.y)}`},${zoomLevel(view.zoom)}z${h ? `,${h}h` : ''}${t !== 45 ? `,${t}t` : ''}`;
}

/** Looking straight down (2D) and the usual 3D tilt. */
const FLAT = (89 * Math.PI) / 180, TILTED = Math.PI / 4;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** The name shuffler beside a place's name field: a die, filling the field with a made-up town name (see wireDice). */
const DICE = `<button type="button" class="sw-dice" title="Random name" aria-label="Random name"><svg viewBox="0 0 24 24" class="line"><rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="0.6"/><circle cx="15" cy="15" r="0.6"/><circle cx="12" cy="12" r="0.6"/></svg></button>`;
/** The die in `form` fills `input` with a new made-up name (never the one there now), as if typed. */
function wireDice(form: HTMLElement, input: HTMLInputElement): void {
  form.querySelector('.sw-dice')?.addEventListener('click', () => {
    input.value = randomCityName(Math.random, input.value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  });
}
const ago = (t?: number) => {
  if (!t) return '';
  const s = (Date.now() - t) / 1000;
  return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
};
/** Offer blueprints (draft a plan, place it all at once: blueprint.ts) in the Build menu? Put away for now. */
const BLUEPRINTS = false;

const VERBS: Record<string, string> = { blueprint: 'built a blueprint', road: 'built a road', zone: 'zoned', place: 'placed a building', subdivide: 'lined a street with houses', bulldoze: 'bulldozed', route: 'opened a transit line', stop: 'changed a stop', bus: 'changed a transit line', lanes: 'changed the lanes', oneway: 'made a road one-way', move: 'moved a road', control: 'changed a junction', rename: 'renamed a building', roundabout: 'built a roundabout', restyle: 'rebuilt a bridge' };

export interface ShellDeps {
  world: World;
  view: View;
  tools: Tools;
  /** The blueprint being drafted (blueprint.ts). */
  blueprint: Blueprint;
  /** The connection to the whole plane, on a server that has one: named places need a place on Earth. */
  plane?: Pick<PlaneConnection, 'window' | 'latLon' | 'goTo' | 'whereIs' | 'lockedAt' | 'lockedRegions' | 'metrosVersion'>;
  /** The server's address for its HTTP API ('' for this page's): real places are searched there. */
  api?: string;
  send(m: ToServer): void;
  /** Who is playing (their id). */
  me(): string;
  message(text: string, bad?: boolean): void;
  /** `keepGuest`: a guest leaving to sign in to an account, whose work goes with them. */
  signOut(keepGuest?: boolean): void;
  /** A guest becomes an account, keeping what it built: resolves with an error, or null. */
  upgrade(name: string, password: string): Promise<string | null>;
  /** The map views, for the Layers menu: the ones there are, the one showing, and showing another ('none' for none). */
  layers: { list(): { id: string; name: string; blurb: string }[]; now(): string; pick(id: string): void };
}

/** What the tool bar says while the bulldozer is underground. */
const DIG_HINT = 'Underground: tap a tunnel to take all of it, or box part of it. What stands above stays.';
/** What the tool bar says while a tunnel is drawn. */
const TUNNEL_HINT = 'Tunnel: passes under everything. To bring it up, go back to Ground and draw on from its open end, where there is room.';

/** The Layers menu's sections, like a map app's "map details"; a view not listed here goes in the last. */
const LAYER_GROUPS: { title: string; ids: string[] }[] = [
  { title: 'Getting around', ids: ['traffic', 'trafficBy', 'transit', 'parking'] },
  { title: 'The city', ids: ['builders', 'places', 'zones', 'density', 'income', 'desire'] },
  { title: 'Living here', ids: ['reach', 'services', 'leisure', 'utilities', 'pollution', 'pollutionBy', 'ground', 'noise'] },
];

/** How far out a named place picked in search is shown (half height on screen, metres). */
const PIN_ZOOM = 1500;
/** The wait after a keystroke before real places are asked for: typing on doesn't ask for every letter. */
const REAL_WAIT_MS = 180;
/** How often the Places layer asks again while it is on. */
const PLACES_ASK_MS = 60_000;
/** Places this browser was asked to name and said "Not now" to: it isn't asked there again. */
const DECLINED = 'oml-pins-declined';
const declined = (): LatLon[] => { try { const v = JSON.parse(localStorage.getItem(DECLINED) ?? '[]') as LatLon[]; return Array.isArray(v) ? v : []; } catch { return []; } };
const rememberDeclined = (at: LatLon): void => { try { localStorage.setItem(DECLINED, JSON.stringify([...declined(), at].slice(-40))); } catch { /* storage off */ } };

export class SharedShell {
  private root = document.createElement('div');
  private card: HTMLElement;
  private energyEl: HTMLElement;
  private toolbar: HTMLElement;
  private sheet: HTMLElement;
  private results: HTMLElement;
  private input: HTMLInputElement;
  private compass: HTMLElement;
  private dim: HTMLButtonElement;
  private layerPop: HTMLElement;
  private me = { name: '', guest: true, players: 0 };
  private energy = { now: 0, max: 0, next: 0, at: 0 };
  /** Energy is off on the server: nothing costs any, so no bar, chip, costs or waits are shown. */
  private unlimited = false;
  /** The spot the card is about. */
  private cardAt: V2 | null = null;
  /** What the open place card shows (once the server has said). */
  private cardInfo: PlaceInfo | null = null;
  /** Is the happiness section of a home's or a town's card open (H, or its heading)? It stays as it was from card to card. */
  private happyOpen = false;
  /** Adding or removing stops (the tap-on-map mode a line's card starts): the line, and where its card was. */
  private stopEdit: { line: number; at: V2 } | null = null;
  private activeTool: string | null = null;
  /** Who is building now, as last heard (the "happening now" chip under the search bar). */
  private activity: Extract<FromServer, { type: 'activity' }> | null = null;
  /** Real places the server found for what is in the search bar (and the text they were found for), and the wait before asking. */
  private real: { q: string; list: RealPlace[] } = { q: '', list: [] };
  private realTimer?: ReturnType<typeof setTimeout>;
  /** Players the server found for what is in the search bar (and the text it was found for). */
  private found: { q: string; players: FoundPlayer[] } = { q: '', players: [] };
  /** The search result shown on the map: a player's builds, or a ring round a place. */
  private readonly highlight: Highlight;
  /** The places players have named, and their names on the map (none on a server with no plane). */
  private names: PlaceNames | null = null;
  /** Asking the player to name a place they have just built in: where it is. */
  private nameAsk: LatLon | null = null;
  private nameCard: HTMLElement;
  private nameLater: LatLon | null = null;
  /** The named place whose card is open: which, what to count, and what the front said. */
  private placeOpen: { id: string; scope: 'town' | 'area' | 'metro'; info: PlaceInfoMessage | null; seen?: string } | null = null;
  /** The Build menu's categories, and the one open in it (null: the front page). */
  private cats = buildCategories();
  private buildCat: string | null = null;
  private bpBar: HTMLElement;
  /** A blueprint sent to be built, waiting for the server's answer. */
  private placing = false;
  /** The energy was short of the blueprint's cost when last looked at (to say so once it is enough). */
  private bpShort = false;
  /** With the Highway tool: a pin at each junction, and the sheet of ramps for one (junctionPins.ts). */
  private pins: JunctionPins;
  /** The tool bar's line: the tool's hint, the live draft (a phone), and a message for a few seconds (a phone). */
  private bar = { hint: '', full: '', draft: '', msg: '', bad: false, timer: 0 };
  /** The side menu (the ☰ in the search bar): player stats, and room for more (sideMenu.ts). */
  private side: SideMenu;
  private stats: PlayerStatsPage;
  /** The towns ranked: in the side menu, and behind the trophy on the globe. */
  private board: LeaderboardPage;
  private friends: GroupPage;
  /** The Photos layer and the camera button (photoLayer.ts). */
  readonly photos: PhotoLayer;
  /** The Player builds view's key on the map (buildersView.ts), and the timer that keeps its names fresh while it shows. */
  private bkey: HTMLElement;
  private bkeyTimer = 0;
  private bkeyHtml = '';
  private lkey: HTMLElement;
  /** Street View: the Pegman button drops you into the street (streetView.ts). */
  readonly street: StreetView;

  constructor(private readonly d: ShellDeps) {
    document.body.classList.add('shared');
    d.tools.freeCamera = true;
    d.tools.money = false; // (the shared world has no money: no prices in the draft)
    d.tools.roadPieceMax = SHARED_MAX_ROAD;
    d.tools.oneDeck = true; // (raised and tunnel roads, one deck at a time: the server builds no stacked roads)
    d.tools.sculptBatch = true; // (terrain strokes go as runs of dabs: shared.ts SCULPT)
    d.view.pitchMax = FLAT;
    this.highlight = new Highlight(d.view.scene);
    const r = this.root;
    r.id = 'sw';
    r.innerHTML = `
      <div class="sw-top">
        <form class="sw-search" autocomplete="off">
          <button type="button" class="sw-burger" title="Menu: player stats and more" aria-label="Menu"><svg viewBox="0 0 24 24" class="line"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>
          <svg viewBox="0 0 24 24" class="line sw-glass"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>
          <span class="sw-where" title="Where you are. Tap to search places and players."><b>Search places and players</b></span>
          <input type="search" placeholder="Search places, players, or x, y" aria-label="Search">
          <button type="button" class="sw-trophy" title="Leaderboard: the biggest towns" aria-label="Leaderboard"><svg viewBox="0 0 24 24" class="line"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3"/></svg></button>
          <button type="button" class="sw-clear" title="Clear the search, and what it showed on the map" aria-label="Clear the search"><svg viewBox="0 0 24 24" class="line"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
          <button type="button" class="sw-me" title="You">?</button>
        </form>
        <div class="sw-results hidden"></div>
        <button type="button" class="sw-now hidden" title="Go to where people are building"></button>
      </div>
      <button class="sw-energy" type="button" title="Energy: each edit uses some, and it fills up again by itself"><svg viewBox="0 0 24 24"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg><span class="bar"><i></i></span><b>–</b><small></small></button>
      <div class="sw-controls">
        <button type="button" class="sw-dim" title="2D or 3D">2D</button>
        <button type="button" class="sw-compass" title="Face north"><svg viewBox="0 0 24 24"><path d="M12 3 15.5 12h-7z" fill="#d9483b"/><path d="M12 21 8.5 12h7z" fill="#9aa3b1"/></svg></button>
        <button type="button" class="sw-zoom nomobile" data-z="in" title="Zoom in">+</button>
        <button type="button" class="sw-zoom nomobile" data-z="out" title="Zoom out">−</button>
        <button type="button" class="sw-peg" title="Street View: drag the little person onto a road, or tap here and then tap a road" aria-label="Street View"><svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="3"/><path d="M8.5 9.5h7a1.5 1.5 0 0 1 1.5 1.5v4.5h-2.2V22H9.2v-6.5H7V11a1.5 1.5 0 0 1 1.5-1.5z"/></svg></button>
        <span class="sw-lwrap"><button type="button" class="sw-lchip hidden" title="Turn off every map layer showing (Esc)"><svg viewBox="0 0 24 24" class="line"><path d="M6 6l12 12M18 6 6 18"/></svg><span></span></button><button type="button" class="sw-layers" title="Layers: traffic, zones, photos, and more"><svg viewBox="0 0 24 24" class="line"><path d="M12 3 3 7.5 12 12l9-4.5z"/><path d="m3 12 9 4.5 9-4.5"/><path d="m3 16.5 9 4.5 9-4.5"/></svg></button></span>
        <button type="button" class="sw-cam" title="Take a photo of this view, to pin on the map or keep" aria-label="Take a photo">${CAMERA_ICON}</button>
      </div>
      <div class="sw-bopts hidden" role="group" aria-label="Size and look"></div>
      <div class="sw-bopts sw-heights hidden" role="group" aria-label="Road height">
        <button type="button" class="sw-look" data-h="-1" title="Lower the road a level: down to the ground, then into a tunnel ([)" aria-label="Lower"><svg viewBox="0 0 24 24" class="line"><path d="M12 5v14M6 13l6 6 6-6"/></svg><span>Lower</span></button>
        <b class="sw-level" aria-live="polite">Ground</b>
        <button type="button" class="sw-look" data-h="1" title="Raise the road a level: an overpass, over the roads below (])" aria-label="Raise"><svg viewBox="0 0 24 24" class="line"><path d="M12 19V5M6 11l6-6 6 6"/></svg><span>Raise</span></button>
        <button type="button" class="sw-look sw-digbox hidden" title="Drag a box over part of a tunnel, instead of moving the map">Box</button>
      </div>
      <div class="sw-toolbar hidden"><span class="sw-tenergy hidden" title="Energy"><svg viewBox="0 0 24 24"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg><b>–</b></span><span class="sw-hint"></span><button type="button" class="sw-bend hidden"></button><button type="button" class="sw-hbtn hidden" title="Bridges and tunnels: raise or lower the road ([ and ])" aria-pressed="false"><svg viewBox="0 0 24 24" class="line"><path d="M3 17h18M6 17v-5h12v5M9 12V8M15 12V8"/></svg><span>Height</span></button><button type="button" class="sw-ramps hidden"></button><button type="button" class="sw-shape hidden"></button><button type="button" class="sw-connect hidden" title="Build the ramps shown in blue">Build ramps</button><button type="button" class="sw-finish hidden" title="Open the line through the stops placed so far (or tap its first stop again)">Finish</button><button type="button" class="sw-undo" title="Undo your last edit" aria-label="Undo"><svg viewBox="0 0 24 24" class="line"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg><span>Undo</span></button><button type="button" class="sw-done">Done</button></div>
      <div class="sw-far" role="status">Zoom in to build</div>
      <button type="button" class="sw-build"><svg viewBox="0 0 24 24" class="line"><path d="M12 5v14M5 12h14"/></svg><span>Build</span></button>
      <div class="sw-sheet hidden" role="dialog" aria-label="Build">
        <div class="sw-grab"></div>
        <div class="sw-shead"></div>
        <p class="sw-bphead hidden"><b>Drafting a blueprint.</b> Draw roads, zones and buildings: nothing is built or spent until you place it.</p>
        <div class="sw-sbody"></div>
        <div class="sw-sfoot">
        <button type="button" class="sw-row" data-t="bulldoze" data-nodraft><span class="sw-pic"><span class="sw-dot" style="background:#5f6b7d"><svg viewBox="0 0 24 24" class="line"><rect x="1.5" y="15" width="15" height="6" rx="3"/><path d="M3 15v-4.5h7.5L13 15"/><path d="M5 10.5V5h4.5l1 5.5"/><path d="M16.5 13.5H19"/><path d="M19 8.5l3.5 1v11.5H18"/></svg></span></span><span class="sw-itext"><b>Bulldoze</b></span></button>
        <button type="button" class="sw-bpopen"><svg viewBox="0 0 24 24" class="line"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 3v18M15 9v12"/></svg><span><b>Blueprint</b><small>Plan it first, then build it all at once</small></span></button>
        <p class="sw-rules">Build on empty land; you can bulldoze only your own work and, signed in, a guest's. No hate, no slurs, no harassment.</p>
        </div>
      </div>
      <div class="sw-bp hidden" role="group" aria-label="Blueprint">
        <svg viewBox="0 0 24 24" class="line"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 3v18M15 9v12"/></svg>
        <span class="sw-bpsum"></span>
        <button type="button" class="sw-bpplace">Place</button>
        <button type="button" class="sw-bpclear" title="Throw the blueprint away">Clear</button>
        <button type="button" class="sw-x sw-bpclose" title="Close the blueprint (it is kept for later)">×</button>
      </div>
      <div class="sw-card hidden" role="dialog"></div>
      <div class="sw-layerpop hidden" role="dialog" aria-label="Layers"></div>
      <form class="sw-nameit hidden" role="dialog" aria-label="Name this place" autocomplete="off">
        <b>Name this place?</b>
        <p>Nothing near here has a name yet. Everyone will see the name you give it, on the map and the globe.</p>
        <div><input name="name" maxlength="${NAME_MAX}" placeholder="Name" enterkeyhint="done" aria-label="Name">${DICE}<button type="submit">Name it</button></div>
        <button type="button" class="sw-notnow">Not now</button>
      </form>
      <div class="sw-menu hidden"></div>
      <div class="sw-bkey hidden" role="group" aria-label="Player builds"></div>
      <div class="sw-bkey sw-lkey hidden" role="group" aria-label="Map key"></div>`;
    document.body.appendChild(r);
    const $ = <T extends HTMLElement>(s: string) => r.querySelector<T>(s)!;
    this.card = $('.sw-card');
    this.energyEl = $('.sw-energy');
    this.toolbar = $('.sw-toolbar');
    this.sheet = $('.sw-sheet');
    this.results = $('.sw-results');
    this.input = $<HTMLInputElement>('.sw-search input');
    this.compass = $('.sw-compass');
    this.dim = $<HTMLButtonElement>('.sw-dim');
    this.layerPop = $('.sw-layerpop');
    this.bpBar = $('.sw-bp');
    this.stats = new PlayerStatsPage(() => d.send({ type: 'stats' }));
    this.bkey = $('.sw-bkey');
    this.lkey = $('.sw-lkey');
    this.lkey.addEventListener('click', (e) => {
      if (!(e.target as HTMLElement).closest('.sw-bkx')) return;
      d.layers.pick('none');
      if (!this.layerPop.classList.contains('hidden')) this.drawLayers();
    });
    this.board = new LeaderboardPage(() => d.send({ type: 'leaderboardAsk' }), (id) => { this.side.close(); this.goToPin(id); });
    this.friends = new GroupPage({ send: d.send, me: d.me, message: d.message });
    this.side = new SideMenu(r, [this.board, this.friends, this.stats, {
      id: 'builds', title: 'Player builds map', blurb: 'Colour the map by who built what: yours in blue',
      icon: '<svg viewBox="0 0 24 24" class="line"><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/></svg>',
      toggle: { on: () => d.layers.now() === 'builders', set: (on) => d.layers.pick(on ? 'builders' : 'none') },
    }, {
      id: 'photos', title: 'Photos', blurb: 'Pictures players took, pinned where they took them',
      icon: '<svg viewBox="0 0 24 24" class="line"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 16 5-5 4 4 3-3 6 6"/><circle cx="16" cy="9" r="1.5"/></svg>',
      toggle: { on: () => this.photos.on, set: (on) => this.photos.set(on) },
    }]);
    this.photos = new PhotoLayer(r, {
      view: d.view, tools: d.tools, send: d.send, me: d.me, message: d.message,
      closePanels: () => this.closePanels(),
      link: (cam) => spotUrl({ target: { x: cam.x, y: cam.y }, zoom: cam.zoom, yaw: cam.yaw, pitch: cam.pitch } as View),
      changed: () => { if (!this.layerPop.classList.contains('hidden')) this.drawLayers(); },
      street: {
        pose: () => { const e = d.view.street; return e ? { x: e.x, y: e.y, h: e.heading, pitch: e.look } : null; },
        enter: (s) => { if (!this.street.enter(s, s.h)) return false; d.view.setStreet({ heading: s.h, look: s.pitch }); return true; },
        exit: () => this.street.exit(),
      },
    });
    builders.onKey = () => this.drawBuildersKey();
    this.bkey.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-bk]');
      if (!b) return;
      if (b.dataset.bk === 'off') { d.layers.pick('none'); if (!this.layerPop.classList.contains('hidden')) this.drawLayers(); return; }
      // (a player's name picks out just their builds; again, or another's, changes that)
      builders.focus = builders.focus === b.dataset.bk ? null : b.dataset.bk!;
      builders.changed();
    });
    $('.sw-burger').addEventListener('click', (e) => { e.stopPropagation(); if (this.side.isOpen) this.side.close(); else { this.closePanels(); this.side.open(); } });
    // (on the globe, where the ☰ goes: the leaderboard alone, over the Earth)
    $('.sw-trophy').addEventListener('click', (e) => { e.stopPropagation(); if (this.side.isOpen) this.side.close(); else { this.closePanels(); this.side.open('board'); } });

    // Drafting a blueprint: what the building tools make goes into it instead of to the server.
    const send = d.tools.remote;
    d.tools.remote = (cmd) => {
      if (!d.blueprint.drafting || !blueprintPiece(cmd)) { send?.(cmd); return; }
      // (a long stroke goes into the blueprint a piece at a time, as the blueprint draws and counts them)
      const pieces: Command[] = cmd.t === 'road' && cmd.then ? [cmd.c, ...cmd.then].map((c) => ({ ...cmd, c, then: undefined })) : [cmd];
      for (const p of pieces) {
        const why = d.blueprint.add(p);
        if (why) { d.message(why, true); break; }
      }
      this.drawBlueprint();
    };
    $('.sw-bpopen').addEventListener('click', () => this.draftBlueprint(true));
    $('.sw-bpclose').addEventListener('click', () => this.draftBlueprint(false));
    $('.sw-bpclear').addEventListener('click', () => {
      if (d.blueprint.items.length && !confirm('Throw this blueprint away?')) return;
      d.blueprint.clear();
      this.drawBlueprint();
    });
    $('.sw-bpplace').addEventListener('click', () => this.placeBlueprint());

    $('.sw-build').addEventListener('click', () => this.toggleSheet());
    this.sheet.addEventListener('click', (e) => this.sheetClick(e));
    // (a transit line under way with two stops or more opens first, as Finish would: Done never throws the stops away)
    $('.sw-done').addEventListener('click', () => { d.tools.finishLine(); this.putDown(); });
    $('.sw-finish').addEventListener('click', () => d.tools.finishLine());
    // (the Connect tool builds when asked: there is no Enter key on a phone)
    const connectBtn = $<HTMLButtonElement>('.sw-connect');
    connectBtn.addEventListener('click', () => d.tools.buildConnection());
    // (ramps or bridge only, where a highway being drawn crosses roads: tools.ts rampChoice, junctions.ts)
    d.tools.scratchWorld = () => new World();
    d.tools.player = () => d.me();
    // (a box of bulldozing lights only what the server will take: not what a metro keeps)
    d.tools.lockedAt = (p) => { const r = d.plane?.lockedAt(p); return r ? metroRefusal(r) : null; };
    d.tools.drafting = () => d.blueprint.drafting;
    this.pins = new JunctionPins(r, { world: d.world, view: d.view, tools: d.tools, send: (cmd) => this.send(cmd), message: (t, bad) => d.message(t, bad) });
    $('.sw-ramps').addEventListener('click', () => {
      const ramps = d.tools.rampChoice !== 'ramps';
      d.tools.rampChoice = ramps ? 'ramps' : 'bridge';
      d.tools.refresh();
      this.drawRamps();
      const text = ramps ? 'Ramps: where the highway crosses a road it goes over it, with a diamond of ramps; across a highway, flyovers' : 'Bridge only: the highway passes over the roads it crosses, with no ramps';
      if (!this.barMessage(text, false, 2500)) d.message(text);
    });
    // (a line being drawn: Loop, back round to the first stop, or Line, from one end to the other and back)
    $('.sw-shape').addEventListener('click', () => {
      const on = !d.tools.shuttle;
      d.tools.setShuttle(on);
      this.drawShape();
      const text = on ? 'Line: two ends, the first stop and the last, with vehicles back and forth between them' : 'Loop: the last stop joins back to the first, and vehicles run round';
      if (!this.barMessage(text, false, 2500)) d.message(text);
    });
    $('.sw-bend').addEventListener('click', () => {
      const curve = d.tools.bendMode !== 'curve';
      d.tools.setBendMode(curve ? 'curve' : 'straight');
      this.drawBend();
      if (!this.barMessage(curve ? 'Curved: roads bend smoothly out of the road you carry on from' : 'Straight: roads go in a straight line', false, 2000)) d.message(curve ? 'Curved roads: they bend smoothly out of the road you carry on from; from open ground, click where it bends, then its end (hold Shift for a straight one)' : 'Straight roads');
    });
    // (a phone's one line cuts the hint short: a tap shows all of it, and a tap on a message puts it away)
    $('.sw-hint').addEventListener('click', () => {
      if (!phone()) return;
      if (this.bar.msg) this.clearBarMessage(); else if (this.bar.full) this.barMessage(this.bar.full, false);
    });
    $('.sw-tenergy').addEventListener('click', () => this.energyEl.click());
    // (the height bar is for bridges and tunnels: kept out of a newcomer's way until asked for, or a key changes the height)
    $('.sw-hbtn').addEventListener('click', () => { this.heightsAsked = !this.heightsAsked; this.drawHeight(); });
    $('.sw-heights').addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.sw-digbox')) { d.tools.setAreaMode(!d.tools.areaMode); this.drawHeight(); return; }
      const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-h]');
      if (!b) return;
      d.tools.stepLevel(b.dataset.h === '1' ? 1 : -1);
      this.drawHeight();
    });
    $('.sw-undo').addEventListener('click', () => {
      if (!d.blueprint.drafting) { if (!d.tools.undoLineStop()) d.tools.remoteUndo?.(); return; } // (a line's stops are not built yet: they go first)
      if (d.blueprint.removeLast()) this.drawBlueprint(); else d.message('The blueprint is empty.');
    });
    $('.sw-compass').addEventListener('click', () => d.view.turnTo(0));
    this.dim.addEventListener('click', () => d.view.tiltTo(d.view.pitch > (TILTED + FLAT) / 2 ? TILTED : FLAT));
    r.querySelectorAll<HTMLElement>('.sw-zoom').forEach((b) => b.addEventListener('click', () => {
      const c = d.view.renderer.domElement.getBoundingClientRect();
      d.view.zoomAt(b.dataset.z === 'in' ? 1 / 1.5 : 1.5, c.left + c.width / 2, c.top + c.height / 2);
    }));
    $('.sw-layers').addEventListener('click', () => this.toggleLayers());
    $('.sw-lchip').addEventListener('click', (e) => { e.stopPropagation(); this.clearLayers(); });
    this.street = new StreetView({ world: d.world, view: d.view, message: d.message, photo: () => void this.photos.take(), onChange: (on) => { if (on) { this.closePanels(); if (d.tools.tool !== 'inspect') this.putDown(); } } });
    this.pegman($('.sw-peg'));
    $('.sw-cam').addEventListener('click', () => void this.photos.take());
    this.layerPop.addEventListener('click', (e) => this.layerClick(e));
    this.energyEl.addEventListener('click', () => d.message(`Energy: ${this.energy.now} of ${this.energy.max}. Each edit uses some (a road 1 for every 100 m, zoning 1, a park 2, a bus route 3; bulldozing is free), and one comes back every minute.${this.me.guest ? ' Sign in for a bigger bar.' : ''}`));
    $('.sw-me').addEventListener('click', (e) => { e.stopPropagation(); this.toggleMenu(); });
    document.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (!t.closest('.sw-menu') && !t.closest('.sw-me')) $('.sw-menu').classList.add('hidden');
      if (!t.closest('.sw-top')) this.results.classList.add('hidden');
      // (a tap on the map closes Layers in the pointerup below, so that dragging the map leaves it open)
      // (the path, not closest(): a tile's click redraws the menu, so the tile is no longer in it by now)
      const path = e.composedPath();
      if (t === d.view.renderer.domElement) return;
      if (!path.includes(this.layerPop) && !t.closest('.sw-layers')) this.hideLayers();
      if (!path.includes(this.sheet) && !t.closest('.sw-build') && !t.closest('.sw-bp')) this.hideSheet();
    });

    // Search: as you type, places to go. Until then the bar says where you are (and on a phone it shrinks to fit that).
    const form = $<HTMLFormElement>('.sw-search');
    this.input.addEventListener('input', () => { this.search(); this.searching(); });
    this.input.addEventListener('focus', () => { this.root.classList.add('searching'); this.search(); });
    this.input.addEventListener('blur', () => setTimeout(() => this.searching(), 150));
    form.addEventListener('click', (e) => { if (!(e.target as HTMLElement).closest('.sw-me, .sw-clear, .sw-burger, .sw-trophy') && !this.root.classList.contains('searching')) { this.root.classList.add('searching'); this.input.focus(); } });
    $('.sw-clear').addEventListener('click', (e) => { e.stopPropagation(); this.clearSearch(); });
    $('.sw-now').addEventListener('click', () => {
      const h = this.activity?.hot;
      if (!h) return;
      this.highlight.ring(h, 150);
      d.view.invalidate();
      this.cleared();
      this.fly(h, 260);
      d.message(`${h.n} edit${h.n === 1 ? '' : 's'} here in the last ten minutes, most of them by ${h.name}.`);
    });
    form.addEventListener('submit', (e) => { e.preventDefault(); this.results.querySelector<HTMLElement>('[data-pin], [data-real], [data-x], [data-player]')?.click(); });
    this.results.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pin], [data-real], [data-x], [data-player]');
      if (!b) return;
      if (b.dataset.pin) this.goToPin(b.dataset.pin);
      else if (b.dataset.real) this.goToReal(Number(b.dataset.real));
      else if (b.dataset.player) this.showPlayer(b.dataset.player);
      else {
        const p = { x: Number(b.dataset.x), y: Number(b.dataset.y) };
        this.highlight.ring(p, 45);
        this.cleared();
        d.view.invalidate();
        this.fly(p);
        this.input.value = b.querySelector('b')?.textContent ?? this.input.value;
      }
      this.results.classList.add('hidden');
      this.input.blur();
    });

    // Named places: their names on the map, and the question when a player builds where nothing near has a name.
    if (d.plane) {
      this.names = new PlaceNames(r, d.view, d.plane);
      this.names.changed = (m) => {
        if (document.activeElement === this.input) this.search(false);
        // (somebody has got there first, or this is the answer to the question)
        if (this.nameAsk && m.add?.some((p) => greatCircle(p, this.nameAsk!) < ASK_WITHIN)) this.askNoMore();
      };
    }
    this.nameCard = $('.sw-nameit');
    const nameInput = this.nameCard.querySelector('input')!;
    nameInput.addEventListener('keydown', (e) => e.stopPropagation()); // (typing a name isn't a keyboard shortcut)
    wireDice(this.nameCard, nameInput);
    this.nameCard.addEventListener('submit', (e) => {
      e.preventDefault();
      if (this.nameAsk) d.send({ type: 'pinAdd', ...this.nameAsk, name: nameInput.value });
    });
    $('.sw-notnow').addEventListener('click', () => {
      if (this.nameAsk) rememberDeclined(this.nameAsk);
      this.askNoMore();
    });

    // A tap on the map with no tool in hand: the place card for what is there.
    const el = d.view.renderer.domElement;
    let down: { x: number; y: number; t: number; id: number } | null = null, fingers = 0;
    el.addEventListener('pointerdown', (e) => { fingers++; down = fingers === 1 && e.button === 0 && !e.ctrlKey && !e.metaKey ? { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId } : null; });
    window.addEventListener('pointerup', (e) => {
      fingers = Math.max(0, fingers - 1);
      const dn = down;
      down = null;
      if (!dn || dn.id !== e.pointerId || d.tools.tool !== 'inspect') return;
      if (Math.hypot(e.clientX - dn.x, e.clientY - dn.y) > 8 || performance.now() - dn.t > 600) return;
      // (a place's name: its card, whatever was open)
      const named = this.names?.at(e.clientX, e.clientY, e.pointerType === 'touch' ? 10 : 2);
      if (named) { this.openPlace(named); return; }
      if (this.panelOpen()) { this.closePanels(); return; }
      const p = d.view.pick(e.clientX, e.clientY);
      // (a finger just beside a road or a building means it: see fingerTap.ts)
      if (p) this.ask(e.pointerType === 'touch' ? d.tools.fingerPoint(p, e.clientX, e.clientY) : p);
    });
    window.addEventListener('pointercancel', () => { fingers = 0; down = null; });
    // (a mouse over a place's name: it can be clicked)
    if (d.plane && matchMedia('(hover: hover)').matches) el.addEventListener('pointermove', (e) => { if (!e.buttons) el.classList.toggle('sw-on-name', d.tools.tool === 'inspect' && !!this.names?.at(e.clientX, e.clientY)); });
    globeLink.openPlace = (id) => this.openPlace(id);
    if (d.plane) {
      const pl = d.plane;
      placeHighlight.toWindow = (q) => planeToWindow(pl.window, q);
      placeHighlight.windowKey = () => `${pl.window.x},${pl.window.y},${pl.window.k}`;
      // The Places layer: what is near comes when it is turned on, again now and then while it stays on, and as the window moves on.
      let timer = 0;
      const ask = () => d.send({ type: 'placesAsk', ...pl.latLon(d.view.target) });
      placesLayer.onToggle = (on) => {
        clearInterval(timer);
        if (!on) return;
        ask();
        timer = window.setInterval(ask, PLACES_ASK_MS);
      };
      placesLayer.onMoved = ask;
    }
    this.card.addEventListener('click', (e) => this.cardClick(e));
    // (toggle doesn't bubble)
    this.card.addEventListener('toggle', (e) => { if ((e.target as HTMLElement).classList?.contains('sw-happy')) this.happyOpen = (e.target as HTMLDetailsElement).open; }, true);
    // H: open or shut the happiness of the home or town whose card is open.
    window.addEventListener('keydown', (e) => {
      if (e.key.toLowerCase() !== 'h' || e.ctrlKey || e.metaKey || e.altKey || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const h = this.card.classList.contains('hidden') ? null : this.card.querySelector<HTMLDetailsElement>('.sw-happy');
      if (!h) { this.d.message('Click a home or a town for its happiness.'); return; }
      h.open = !h.open;
      if (h.open) h.scrollIntoView({ block: 'nearest' });
    });
    // (a card open: Escape closes it and that is all. Ahead of the tools, for which Escape with nothing in hand is the game's menu.)
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || this.side.isOpen || !this.layerPop.classList.contains('hidden') || this.card.classList.contains('hidden')) return;
      this.hideCard();
      e.stopImmediatePropagation();
    }, true);
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (this.side.isOpen) this.side.close();
      else if (!this.layerPop.classList.contains('hidden')) this.hideLayers();
      else if (!this.card.classList.contains('hidden')) this.hideCard();
      else if (!this.sheet.classList.contains('hidden') && !this.docked) this.hideSheet();
    });
    // Blueprints are put away for now (Justin, 2026-10-30): the Build menu doesn't offer them. BLUEPRINTS brings them back.
    r.classList.toggle('no-blueprints', !BLUEPRINTS);
    // A desktop: the Build menu docked open from the start (and as the window crosses into or out of desktop size).
    // A first visit starts with it folded, the map clear, until the tour's second step rings the Build button.
    try { if (tourDue('shared') && localStorage.getItem('oml-build-folded') === null) this.folded = true; } catch { /* (private browsing) */ }
    this.applyDock();
    this.dockMedia.addEventListener('change', () => this.applyDock());
    // The first-time tour watches what this player makes, and can draw the first street for them; the starter goals follow it.
    FirstSteps.sense = () => this.tourSense();
    FirstSteps.actions = { street: () => this.starterStreet() };
    FirstSteps.onEnd = (where) => {
      if (where !== 'shared') return;
      StarterGoals.show(() => this.goalSense());
      // (folded only for the tour's sake: back to the usual docked menu, unless the player chose otherwise)
      try { if (localStorage.getItem('oml-build-folded') === null && this.folded) { this.folded = false; this.applyDock(); } } catch { /* (private browsing) */ }
    };

    // The compass turns with the view, the 2D / 3D button says where it goes, the energy bar counts down, and the address bar follows the map.
    let lastUrl = '';
    const layersBtn = $('.sw-layers');
    const tick = () => {
      this.compass.querySelector('svg')!.style.transform = `rotate(${(-d.view.yaw * 180) / Math.PI}deg)`;
      this.dim.textContent = d.view.pitch > (TILTED + FLAT) / 2 ? '3D' : '2D';
      this.drawEnergy();
      if (d.blueprint.drafting) this.drawBlueprint();
      layersBtn.classList.toggle('on', d.layers.now() !== 'none');
      this.drawLayerChip();
      this.syncHeld();
      const connecting = d.tools.tool === 'connect';
      connectBtn.classList.toggle('hidden', !connecting);
      connectBtn.classList.toggle('ready', connecting && typeof d.tools.connection() !== 'string');
      this.drawHeight(); // (the [ and ] keys change it too, and so does starting a road on another)
      this.drawLocked(mouse);
    };
    setInterval(tick, 250);
    // The bar's "where you are": what is under the mouse, with one over the map (a desktop), else the middle of
    // the map (a phone, or the mouse away); asked for once that spot has settled somewhere new.
    let whereAt = { x: NaN, y: NaN }, stillSince = 0, lastT = { x: NaN, y: NaN }, mouse: { x: number; y: number } | null = null;
    const canvas = d.view.renderer.domElement;
    canvas.addEventListener('pointermove', (e) => { mouse = e.pointerType === 'mouse' ? { x: e.clientX, y: e.clientY } : null; if (mouse && this.activeTool) this.drawLocked(mouse); });
    canvas.addEventListener('pointerleave', () => { mouse = null; });
    setInterval(() => {
      const t = (mouse && d.view.pick(mouse.x, mouse.y)) || d.view.target;
      if (Math.hypot(t.x - lastT.x, t.y - lastT.y) > 1) { lastT = { x: t.x, y: t.y }; stillSince = performance.now(); return; }
      if (performance.now() - stillSince < (mouse ? 200 : 400) || Math.hypot(t.x - whereAt.x, t.y - whereAt.y) < (mouse ? 15 : 40)) return;
      whereAt = { x: t.x, y: t.y };
      d.send({ type: 'where', x: Math.round(t.x), y: Math.round(t.y) });
    }, 250);
    setInterval(() => {
      const u = spotUrl(d.view);
      if (u === lastUrl) return;
      lastUrl = u;
      try { history.replaceState(null, '', u + location.search); } catch { /* (a sandboxed page) */ }
    }, 1000);
    // The view starts north up, tilted, like a map (unless the link said otherwise: main.ts).
    tick();
  }

  /** What this player has made so far, near enough to be in this browser's world: for the tour and the starter goals. */
  private mine(): { roads: number; zoned: Set<string>; homes: number; parks: number; schools: number; lines: number } {
    const w = this.d.world, me = this.d.me(), zoned = new Set<string>();
    let roads = 0, homes = 0, parks = 0, schools = 0;
    if (!me) return { roads, zoned, homes, parks, schools, lines: 0 };
    for (const s of w.net.segs.values()) {
      if (s.owner === me) roads++;
      if (s.zones?.l && s.zoneBy?.l?.[0] === me) zoned.add(s.zones.l);
      if (s.zones?.r && s.zoneBy?.r?.[0] === me) zoned.add(s.zones.r);
    }
    for (const b of w.buildings.values()) {
      if (b.owner === me) { if (b.kind === 'park') parks++; if (b.kind === 'school' || b.kind === 'primary') schools++; }
      if (b.households > 0 && creditOf(w, b) === me) homes += b.households;
    }
    return { roads, zoned, homes, parks, schools, lines: w.routes.filter((r) => r.owner === me).length };
  }

  private tourSense(): TourSense {
    const v = this.d.view, m = this.mine();
    return { x: v.target.x, y: v.target.y, zoom: v.zoom, roads: m.roads, homesZoned: [...m.zoned].some((z) => z.startsWith('res')), homes: m.homes, parks: m.parks };
  }

  private goalSense(): GoalSense {
    const m = this.mine(), z = [...m.zoned];
    return { homes: m.homes, shopsZoned: z.some((k) => k.startsWith('com-low') || k.startsWith('com-med')), jobsZoned: z.some((k) => k === 'office' || k === 'industrial' || k === 'com-high' || k === 'com-tower' || k === 'farm'), schools: m.schools, lines: m.lines };
  }

  /** The tour's "Draw one for me": a street of about 300 m across the middle of the screen, built as the player's own. */
  private starterStreet(): void {
    const v = this.d.view, t = this.d.tools, half = Math.min(150, Math.max(60, v.zoom * 0.45));
    const a = { x: v.target.x - half, y: v.target.y }, b = { x: v.target.x + half, y: v.target.y };
    t.remote?.({ t: 'road', type: 'street', level: 0, bridge: 'auto', c: straight(a, b) });
  }

  /** Tools that build or change something: these are the ones a locked metro stops (not the bulldozer or looking about). */
  private building(): boolean {
    const t = this.d.tools.tool;
    return !!this.activeTool && t !== 'inspect' && t !== 'bulldoze';
  }

  /**
   * With a build tool in hand: shade the metros this player can't build in, and say so over the tool bar when the spot under the
   * mouse (or, with no mouse, the middle of the map) is in one, with a way to find empty land.
   */
  private lockNote: HTMLElement | null = null;
  /** The road height bar was asked for (the Height button, or a level other than the ground). */
  private heightsAsked = false;
  private drawLocked(mouse: { x: number; y: number } | null): void {
    const pl = this.d.plane, on = this.building() && !!pl;
    lockedLayer.show(on ? pl!.lockedRegions() : null);
    const v = this.d.view, at = on ? (mouse && v.pick(mouse.x, mouse.y)) || v.target : null, r = at ? pl!.lockedAt(at) : null;
    if (!r) { this.lockNote?.classList.add('hidden'); return; }
    if (!this.lockNote) {
      this.lockNote = document.createElement('div');
      this.lockNote.className = 'sw-lock hidden';
      this.lockNote.setAttribute('role', 'status');
      this.lockNote.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('[data-empty]')) void this.findEmptyLand(); });
      this.root.appendChild(this.lockNote);
    }
    const text = `<span><b>You can't build here.</b> ${esc(metroRefusal(r))}</span><button type="button" data-empty>Find empty land</button>`;
    if (this.lockNote.dataset.key !== r.key) { this.lockNote.innerHTML = text; this.lockNote.dataset.key = r.key; }
    this.lockNote.classList.remove('hidden');
  }

  /** Somewhere new to build: the server picks empty land far from everyone, the way it places a new guest (server/spawn.ts). */
  private async findEmptyLand(): Promise<void> {
    const pl = this.d.plane;
    if (!pl || this.d.api === undefined) return;
    this.d.message('Looking for empty land…');
    try {
      const r = await (await fetch(`${this.d.api}/api/emptyLand`)).json() as { at?: LatLon };
      if (!r.at) { this.d.message('No empty land came back just now. Try again in a moment.', true); return; }
      this.putDown();
      this.closePanels();
      const zoom = 190;
      if (globeLink.landAt?.(r.at, zoom)) return;
      this.fly(pl.goTo(r.at), zoom);
    } catch { this.d.message('Can\'t reach the server just now.', true); }
  }

  /** The server has said who this is. */
  welcome(name: string, guest: boolean, newGuest = false): void {
    this.me.name = name;
    this.me.guest = guest;
    const b = this.root.querySelector<HTMLElement>('.sw-me')!;
    b.textContent = guest ? 'G' : (name.trim()[0] ?? '?').toUpperCase();
    b.classList.toggle('guest', guest);
    b.title = guest ? `${name} (a guest)` : name;
    // (the first visit from this browser, or a guest just made, on land of their own: a quick tour of the Build menu;
    // after it, the starter goals, which a returning player still has until they are done or put away)
    if (newGuest || tourDue('shared')) FirstSteps.once('shared', 1500, newGuest);
    else window.setTimeout(() => { if (!FirstSteps.showing) StarterGoals.show(() => this.goalSense()); }, 1500);
  }

  /** The player's friend group, from the server (null: in none). */
  group(g: GroupInfo | null): void {
    this.friends.update(g);
  }

  players(n: number): void {
    this.me.players = n;
  }

  /** A message from the server for the shell: the energy bar, a place card, a ban. */
  handle(m: FromServer): boolean {
    if (m.type === 'photos') { this.photos.update(m); if (!this.layerPop.classList.contains('hidden')) this.drawLayers(); return true; }
    if (m.type === 'energy') { this.energy = { now: m.now, max: m.max, next: m.next, at: performance.now() }; this.unlimited = !!m.unlimited; this.root.classList.toggle('no-energy', this.unlimited); this.drawEnergy(); return true; }
    if (m.type === 'place') { if (this.cardAt && Math.hypot(this.cardAt.x - m.x, this.cardAt.y - m.y) < 1) this.showCard(m.info); return true; }
    if (m.type === 'pins') { this.names?.update(m); return true; }
    if (m.type === 'pinAsk') { this.askName(m); return true; }
    if (m.type === 'placeInfo') { if (this.placeOpen?.id === m.id) this.showPlace(m); return true; }
    if (m.type === 'leaderboard') { this.board.update(m); return true; }
    if (m.type === 'placesMap') { if (placesLayer.on) placesLayer.show(m.towns); return true; }
    if (m.type === 'where') {
      const el = this.root.querySelector<HTMLElement>('.sw-where')!;
      el.innerHTML = `<b>${esc(m.label)}</b>${m.by ? `<small> · built by ${esc(m.by)}</small>` : ''}`;
      return true;
    }
    if (m.type === 'activity') {
      this.activity = m;
      const b = this.root.querySelector<HTMLElement>('.sw-now')!;
      b.classList.toggle('hidden', !m.builders || !m.hot);
      b.innerHTML = `<i class="sw-pulse"></i><b>${m.builders} building now</b>${m.near ? `<small> · ${m.near === m.builders ? (m.builders === 1 ? '' : 'all ') : `${m.near} `}near you</small>` : ''}`;
      return true;
    }
    if (m.type === 'stats') {
      this.stats.update(m.you, m.rows);
      // (the Player builds key's names and order: redrawn only if they changed)
      const was = builders.stats?.map((r) => `${r.id}:${r.name}`).join(), now = m.rows.map((r) => `${r.id}:${r.name}`).join();
      builders.stats = m.rows;
      if (builders.me !== m.you || was !== now) { builders.me = m.you; builders.changed(); }
      return true;
    }
    if (m.type === 'found') {
      if (m.q.toLowerCase() !== this.input.value.trim().toLowerCase()) return true; // (typed on since)
      this.found = { q: m.q.toLowerCase(), players: m.players };
      if (document.activeElement === this.input) this.search(false);
      return true;
    }
    if (m.type === 'result' && this.placing) {
      // (the blueprint's answer: built, so it is done with; or not, and it stays to be changed)
      this.placing = false;
      if (m.ok) { this.d.blueprint.clear(); this.draftBlueprint(false); }
    }
    return false;
  }

  private drawEnergy(): void {
    const e = this.energy;
    if (!e.max) return;
    // (energy off: no number anywhere; the pill and the drawing bar's chip stay hidden)
    if (this.unlimited) { this.toolbar.querySelector('.sw-tenergy')!.classList.add('hidden'); return; }
    const next = e.next ? Math.max(0, e.next - (performance.now() - e.at)) : 0;
    this.energyEl.querySelector('b')!.textContent = String(e.now);
    this.energyEl.querySelector<HTMLElement>('.bar i')!.style.width = `${(100 * e.now) / e.max}%`;
    const s = Math.ceil(next / 1000);
    this.energyEl.querySelector('small')!.textContent = e.now >= e.max ? `/${e.max}` : `+1 in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    this.energyEl.classList.toggle('low', e.now < 3);
    const chip = this.toolbar.querySelector<HTMLElement>('.sw-tenergy')!;
    chip.classList.remove('hidden');
    chip.querySelector('b')!.textContent = String(e.now);
    chip.classList.toggle('low', e.now < 3);
  }

  // ------------------------------------------------------------ the tool bar

  /** The live draft's line (Hud.onDraft). On a phone it is the bar's line, in place of the separate box. */
  draft(text: string): void {
    // (shorter, for one line: the lit road is there to see, and "2 lanes" is each way unless it says one way)
    const t = text.replace(/ to the lit road/, '').replace(/ each way/, '');
    if (t === this.bar.draft) return;
    this.bar.draft = t;
    this.drawBar();
  }

  /**
   * A message while the bar is up on a phone (Hud.messageSink): it shows in the bar's line for a few seconds, red
   * for an error, rather than in a toast that would sit behind the bar. False (a toast, as ever) otherwise.
   */
barMessage(text: string, bad: boolean, ms = bad ? 5000 : 4000): boolean {
    if (!phone() || !this.activeTool || this.panelOpen()) return false;
    clearTimeout(this.bar.timer);
    this.bar.msg = text;
    this.bar.bad = bad;
    this.bar.timer = window.setTimeout(() => this.clearBarMessage(), ms);
    this.drawBar();
    return true;
  }

  private clearBarMessage(): void {
    clearTimeout(this.bar.timer);
    this.bar.msg = '';
    this.bar.bad = false;
    this.drawBar();
  }

  /** What the live draft starts with while a road is under way (Hud.draftPrefix), so the words match the Straight / Curve switch. */
  draftPrefix(): string {
    const t = this.d.tools;
    return t.drawingRoad ? (t.bendNow === 'curve' ? 'Curve · ' : 'Straight · ') : '';
  }

  /** The Straight / Curve switch in the bar: its picture is the way roads go now. */
  private drawBend(): void {
    const curve = this.d.tools.bendMode === 'curve', b = this.toolbar.querySelector<HTMLElement>('.sw-bend')!;
    const label = curve ? 'Curved roads' : 'Straight roads';
    b.title = curve ? 'Curved roads: they bend smoothly out of the road you carry on from, or from open ground through the point clicked second (or the way you drag). Tap for straight ones.' : 'Straight roads. Tap for curved ones, which bend smoothly out of the road you carry on from.';
    b.setAttribute('aria-label', label);
    b.innerHTML = `<svg viewBox="0 0 24 24" class="line">${curve ? '<path d="M5 20C5 11 11 5 20 5"/>' : '<path d="M5 19 19 5"/>'}<circle cx="5" cy="${curve ? 20 : 19}" r="1.6" fill="currentColor"/></svg><span>${curve ? 'Curve' : 'Straight'}</span>`;
  }

  /** The Raise / Lower buttons over the bar while a road is in hand, and the height between them. */
  private drawHeight(): void {
    const el = this.root.querySelector<HTMLElement>('.sw-heights')!, t = this.d.tools;
    const drawing = !!this.activeTool && !!this.item(this.activeTool)?.road && t.tool === 'road', dozing = t.tool === 'bulldoze';
    if (drawing && t.level !== 0) this.heightsAsked = true; // ([ or ], or a road started on a bridge: show where it is)
    const on = (drawing && this.heightsAsked) || dozing, hbtn = this.toolbar.querySelector<HTMLElement>('.sw-hbtn')!;
    hbtn.classList.toggle('hidden', !drawing);
    hbtn.classList.toggle('on', drawing && this.heightsAsked);
    hbtn.setAttribute('aria-pressed', String(drawing && this.heightsAsked));
    el.classList.toggle('hidden', !on);
    this.root.classList.toggle('heights-on', on);
    if (!on) return;
    this.drawBar();
    // (just over the bar, however tall its hint has made it)
    const top = this.toolbar.getBoundingClientRect().top, bottom = `${Math.round(innerHeight - top + 8)}px`;
    if (top > 0 && el.style.bottom !== bottom) {
      el.style.bottom = bottom;
      document.body.style.setProperty('--sw-over', `${Math.round(innerHeight - top + 64)}px`); // (the draft box, over it: shared.css)
    }
    const down = el.querySelector<HTMLButtonElement>('[data-h="-1"]')!, up = el.querySelector<HTMLButtonElement>('[data-h="1"]')!, box = el.querySelector<HTMLElement>('.sw-digbox')!;
    // (the bulldozer has two heights: what is on the map, and the tunnels below. Only a finger needs the Box: a mouse boxes on any drag)
    box.classList.toggle('hidden', !t.digging || !matchMedia('(pointer: coarse)').matches);
    box.classList.toggle('on', t.areaMode);
    this.toolbar.querySelector('.sw-ramps')!.classList.toggle('hidden', !drawing || t.roadType !== 'highway' || t.level < 0); // (a tunnel passes under what it crosses)
    down.title = dozing ? 'Take the bulldozer underground: only tunnels, and what stands above them stays ([)' : 'Lower the road a level: down to the ground, then into a tunnel ([)';
    up.title = dozing ? 'Back up to what is on the map (])' : 'Raise the road a level: an overpass, over the roads below (])';
    if (dozing) {
      const word = t.digging ? 'Underground' : 'Surface', tag = el.querySelector<HTMLElement>('.sw-level')!;
      if (tag.textContent !== word) tag.textContent = word;
      el.classList.toggle('below', t.digging);
      el.classList.remove('above');
      down.disabled = t.digging;
      up.disabled = !t.digging;
      return;
    }
    const label = el.querySelector<HTMLElement>('.sw-level')!, text = heightLabel(t.level);
    if (label.textContent !== text) label.textContent = text;
    el.classList.toggle('below', t.level < 0);
    el.classList.toggle('above', t.level > 0);
    el.querySelector<HTMLButtonElement>('[data-h="-1"]')!.disabled = t.level <= MIN_LEVEL;
    el.querySelector<HTMLButtonElement>('[data-h="1"]')!.disabled = t.level >= MAX_LEVEL;
  }

  /** The Loop / Line switch in the bar (a bus, tram or subway in hand): its picture is the shape the line will open as. */
  private drawShape(): void {
    const on = this.d.tools.shuttle, b = this.toolbar.querySelector<HTMLElement>('.sw-shape')!;
    b.title = on ? 'Line: vehicles run from the first stop to the last and back. Tap for a loop.' : 'Loop: the last stop joins back to the first. Tap for a line with two ends.';
    b.setAttribute('aria-label', on ? 'Line with two ends' : 'Loop');
    b.innerHTML = `<svg viewBox="0 0 24 24" class="line">${on ? '<path d="M4 18 10 8l5 7 5-9"/><circle cx="4" cy="18" r="2" fill="currentColor"/><circle cx="20" cy="6" r="2" fill="currentColor"/>' : '<path d="M5 17 9 6l10 3-2 9z"/><circle cx="5" cy="17" r="2" fill="currentColor"/>'}</svg><span>${on ? 'Line' : 'Loop'}</span>`;
  }

  /** The Ramps / Bridge only switch in the bar (a highway in hand): what it gets where it crosses roads. */
  private drawRamps(): void {
    const ramps = this.d.tools.rampChoice === 'ramps', b = this.toolbar.querySelector<HTMLElement>('.sw-ramps')!;
    b.title = ramps ? 'Ramps where the highway crosses roads and highways (in amber as you draw). Tap for bridge only.' : 'Bridge only: no ramps where the highway crosses roads. Tap for ramps.';
    b.setAttribute('aria-label', ramps ? 'Ramps at crossings' : 'Bridge only at crossings');
    b.setAttribute('aria-pressed', String(ramps));
    b.classList.toggle('on', ramps);
    b.innerHTML = `<svg viewBox="0 0 24 24" class="line"><path d="M2 12h20" stroke-width="3"/><path d="M12 3v6M12 15v6"/>${ramps ? '<path d="M5 10 12 6.5 19 10M5 14l7 3.5 7-3.5" stroke-width="1.6"/>' : ''}</svg><span>${ramps ? 'Ramps' : 'Bridge only'}</span>`;
  }

  /** The bar's line: a message, else (on a phone) the live draft, else the tool's hint. */
  private drawBar(): void {
    const b = this.bar, line = this.toolbar.querySelector<HTMLElement>('.sw-hint')!, p = phone();
    const tunnel = this.d.tools.tool === 'road' && this.d.tools.level < 0 ? TUNNEL_HINT : this.d.tools.digging ? DIG_HINT : '';
    const text = b.msg || (p && b.draft) || tunnel || b.hint;
    if (line.textContent !== text) line.textContent = text;
    line.title = p && !b.msg ? b.full : '';
    line.classList.toggle('msg', !!b.msg);
    // (a transit line with two stops or more: Finish opens it, with no need to find its first stop on the map)
    this.toolbar.querySelector('.sw-finish')!.classList.toggle('hidden', !this.d.tools.lineReady);
    this.toolbar.classList.toggle('bad', !!b.msg && b.bad);
  }

  // ------------------------------------------------------------ layers

  /** The Player builds view's key: each player's colour (tap one to see only theirs), and an × to turn the view off. */
  private drawBuildersKey(): void {
    const key = builders.key;
    if (!key) {
      clearInterval(this.bkeyTimer); this.bkeyTimer = 0;
      builders.focus = null;
      this.bkey.classList.add('hidden');
      this.bkeyHtml = '';
      return;
    }
    if (!this.bkeyTimer) {
      // (the names come from the stats list: asked for now, and now and then while the view is on)
      if (!builders.me) builders.me = this.d.me();
      this.d.send({ type: 'stats' });
      this.bkeyTimer = window.setInterval(() => this.d.send({ type: 'stats' }), 15000);
    }
    const f = builders.focus;
    const html = `<div class="sw-bkhead"><b>Player builds</b><button type="button" class="sw-bkx" data-bk="off" title="Turn the Player builds map off" aria-label="Turn the Player builds map off"><svg viewBox="0 0 24 24" class="line"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
      <div class="sw-bkrows">${key.rows.map((r) => `<button type="button" data-bk="${esc(r.id)}" class="${r.id === f ? 'on' : f ? 'dim' : ''}" aria-pressed="${r.id === f}" title="${r.id === f ? "Show everyone's again" : `Show only ${r.mine ? 'yours' : `${esc(r.name)}'s`}`}"><i style="background:${r.colour}"></i>${r.mine ? 'You' : esc(r.name)}</button>`).join('')}${key.others ? `<span class="sw-bkmore">+${key.others} other${key.others === 1 ? '' : 's'}</span>` : ''}<span class="sw-bknone"><i></i>Nobody's</span></div>`;
    if (html === this.bkeyHtml) return;
    this.bkeyHtml = html;
    this.bkey.innerHTML = html;
    this.bkey.classList.remove('hidden');
  }

  /** The key to the map view showing (made by the HUD), with an × to turn the view off. Empty: no key. */
  drawViewKey(html: string): void {
    this.lkey.innerHTML = html && `<button type="button" class="sw-bkx" title="Turn this map off" aria-label="Turn this map off"><svg viewBox="0 0 24 24" class="line"><path d="M6 6l12 12M18 6 6 18"/></svg></button>${html}`;
    this.lkey.classList.toggle('hidden', !html);
  }

  /** What is showing that Clear would turn off: the map view, Photos, Tunnels (layerClear.ts). */
  private layersOn(): ReturnType<typeof layersOn> {
    return layersOn({ view: this.d.layers.now(), photos: this.photos.on, tunnels: this.d.tools.undergroundLayer });
  }

  /** Every map layer off at once: the view, and the map details over it. */
  private clearLayers(): void {
    const on = this.layersOn();
    if (on.includes('view')) this.d.layers.pick('none');
    if (on.includes('photos')) this.photos.set(false);
    if (on.includes('tunnels')) this.d.tools.undergroundLayer = false;
    if (!this.layerPop.classList.contains('hidden')) this.drawLayers();
    this.drawLayerChip();
  }

  /** The chip by the Layers button while the menu is shut: how many layers are showing, and a tap clears them. */
  private drawLayerChip(): void {
    const chip = this.root.querySelector<HTMLElement>('.sw-lchip')!, n = this.layersOn().length;
    const show = n > 0 && this.layerPop.classList.contains('hidden');
    chip.classList.toggle('hidden', !show);
    if (!show) return;
    const names = this.layersOn().map((k) => (k === 'photos' ? 'Photos' : k === 'tunnels' ? 'Tunnels' : this.d.layers.list().find((v) => v.id === this.d.layers.now())?.name ?? ''));
    const text = chipLabel(names);
    if (chip.lastElementChild!.textContent !== text) { chip.lastElementChild!.textContent = text; chip.setAttribute('aria-label', n === 1 ? text : `Clear ${n} map layers`); }
  }

  /**
   * Escape with nothing in hand (Hud.toggleMenu asks, ahead of its own map view and menu): with Layers open, it is
   * left to close (the keydown below); otherwise, with no panel open and not in Street View, the layers are cleared.
   */
  escapeLayers(): boolean {
    if (!this.layerPop.classList.contains('hidden')) return true;
    const street = !!this.d.view.street || document.body.classList.contains('street-pick');
    if (!escapeClears({ layers: this.layersOn().length, toolInHand: this.d.tools.tool !== 'inspect', panelOpen: this.panelOpen(), street })) return false;
    this.clearLayers();
    return true;
  }

  /** The Layers menu, like a map app's: a tile with a picture for each map view, and the map type (2D or 3D). A popover beside the button on a desktop, a bottom sheet on a phone. */
  private toggleLayers(): void {
    if (!this.layerPop.classList.contains('hidden')) { this.hideLayers(); return; }
    this.closePanels();
    this.drawLayers();
    this.layerPop.classList.remove('hidden');
    this.root.classList.add('layers-open');
  }

  private hideLayers(): void {
    this.layerPop.classList.add('hidden');
    this.root.classList.remove('layers-open');
  }

  /** `flat`: the map type being turned to (the tilt takes a moment). */
  private drawLayers(flat = this.d.view.pitch > (TILTED + FLAT) / 2): void {
    const views = this.d.layers.list().filter((v) => v.id !== 'none' && (v.id !== 'places' || this.d.plane)), now = this.d.layers.now(), on = this.layersOn();
    const groups = LAYER_GROUPS.map((g) => ({ title: g.title, views: g.ids.flatMap((id) => views.filter((v) => v.id === id)) }));
    groups[groups.length - 1].views.push(...views.filter((v) => !LAYER_GROUPS.some((g) => g.ids.includes(v.id))));
    const tile = (attr: string, id: string, name: string, on: boolean, blurb: string) =>
      `<button type="button" ${attr} class="sw-tile${on ? ' on' : ''}" title="${esc(blurb)}" aria-pressed="${on}"><span class="sw-thumb">${layerThumb(id)}</span><b>${esc(name)}</b></button>`;
    this.layerPop.innerHTML = `<div class="sw-grab"></div>
      <div class="sw-lhead"><h3>Layers</h3>${on.length ? `<button type="button" class="sw-lclear" data-l="clear" title="Turn off every map layer showing (Esc)">${clearLabel(on.length)}</button>` : ''}<button type="button" class="sw-x" data-l="close" title="Close">×</button></div>
      ${groups.filter((g) => g.views.length).map((g) => `<section><h4>${g.title}</h4><div class="sw-tiles">${g.views.map((v) => tile(`data-view="${v.id}"`, v.id, v.name, v.id === now, v.blurb)).join('')}</div></section>`).join('')}
      <section><h4>Map details</h4><div class="sw-tiles">${tile('data-detail="underground"', 'underground', 'Tunnels', this.d.tools.undergroundLayer, 'Tunnels and subway lines, shown through the ground')}${tile('data-detail="photos"', 'photos', 'Photos', this.photos.on, `Pictures players took, pinned where they took them (${this.photos.count}). Take one with the camera button.`)}</div></section>
      <section><h4>Map type</h4><div class="sw-tiles">${tile('data-type="flat"', 'flat', '2D', flat, 'Straight down, like a paper map')}${tile('data-type="tilted"', 'tilted', '3D', !flat, 'Tilted, so the buildings stand up')}</div></section>`;
  }

  private layerClick(e: MouseEvent): void {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.l === 'close') { this.hideLayers(); return; }
    if (b.dataset.l === 'clear') { this.clearLayers(); return; }
    // (a view's tile again turns it off, as on a map app)
    if (b.dataset.view) {
      const v = b.dataset.view === this.d.layers.now() ? 'none' : b.dataset.view;
      this.d.layers.pick(v);
      // (the Transit view brings its list of lines, which opens where this menu is: the menu goes, so the list is seen)
      if (v === 'transit') this.hideLayers(); else this.drawLayers();
    }
    else if (b.dataset.type) { this.d.view.tiltTo(b.dataset.type === 'flat' ? FLAT : TILTED); this.drawLayers(b.dataset.type === 'flat'); }
    // (a map detail is on or off by itself, over whichever view is showing)
    else if (b.dataset.detail === 'photos') this.photos.set(!this.photos.on);
    else if (b.dataset.detail === 'underground') { this.d.tools.undergroundLayer = !this.d.tools.undergroundLayer; this.drawLayers(); }
  }

  // ------------------------------------------------------------ building

  /** Is the Build menu, Layers, the place card, the You menu or the side menu open? */
  private panelOpen(): boolean {
    if (this.side.isOpen || this.photos.isOpen) return true;
    // (the Build menu docked on a desktop is part of the screen, not a panel to close: a tap on the map still opens a place card)
    return [this.sheet, this.layerPop, this.card, this.root.querySelector('.sw-menu')!].some((p) => !p.classList.contains('hidden') && !(p === this.sheet && this.docked));
  }

  /** Close them all: one opening closes the others, and a tap on the map closes whichever is open. */
  /**
   * The Pegman button: drag it onto a road to drop into Street View there (a ghost of it follows the pointer), or tap
   * it and then tap a road.
   */
  private pegman(btn: HTMLElement): void {
    const ghost = document.createElement('div');
    ghost.className = 'sw-pegghost hidden';
    ghost.innerHTML = btn.innerHTML;
    this.root.appendChild(ghost);
    let down: { id: number; x: number; y: number; moved: boolean } | null = null;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try { btn.setPointerCapture(e.pointerId); } catch { /* (a pointer already gone) */ }
      down = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    });
    btn.addEventListener('pointermove', (e) => {
      if (!down || down.id !== e.pointerId) return;
      if (!down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 8) return;
      down.moved = true;
      ghost.classList.remove('hidden');
      ghost.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      // (over a road it shows it will land; elsewhere, not)
      const p = this.d.view.pick(e.clientX, e.clientY);
      ghost.classList.toggle('ok', !!p && !!this.d.world.net.nearestSeg(p, 25, (s) => !s.tunnel));
    });
    const up = (e: PointerEvent) => {
      if (!down || down.id !== e.pointerId) return;
      const was = down;
      down = null;
      ghost.classList.add('hidden');
      if (e.type !== 'pointerup') return;
      if (!was.moved) { this.street.pick(); return; }
      // (let go over the map, not over a button or a panel)
      if (document.elementFromPoint(e.clientX, e.clientY) === this.d.view.renderer.domElement) this.street.dropAtScreen(e.clientX, e.clientY);
    };
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
  }

  private closePanels(): void {
    this.hideSheet();
    this.hideLayers();
    this.hideCard();
    this.root.querySelector('.sw-menu')!.classList.add('hidden');
    this.side.close();
    if (this.photos.isOpen) this.photos.close();
  }

  /**
   * On a desktop the Build menu stays open, docked down the left under the search bar (shared.css #sw.docked):
   * picking a tool, opening Layers or a place card, or clicking the map leaves it there. Its × folds it away
   * into the Build button, and the Build button docks it again (the choice is remembered in this browser).
   */
  private readonly dockMedia = matchMedia('(min-width: 900px) and (min-height: 560px) and (hover: hover) and (pointer: fine)');
  private folded = (() => { try { return localStorage.getItem('oml-build-folded') === '1'; } catch { return false; } })();
  private get docked(): boolean { return this.dockMedia.matches && !this.folded; }

  /** Dock the Build menu, or not, as the screen and the fold say. */
  private applyDock(): void {
    const on = this.docked;
    this.root.classList.toggle('docked', on);
    if (on) { this.drawSheet(); this.sheet.classList.remove('hidden'); this.root.classList.remove('sheet-open'); }
    else if (this.dockMedia.matches) this.sheet.classList.add('hidden');
  }

  private fold(folded: boolean): void {
    this.folded = folded;
    try { localStorage.setItem('oml-build-folded', folded ? '1' : '0'); } catch { /* (private browsing) */ }
    this.applyDock();
  }

  private toggleSheet(): void {
    if (this.dockMedia.matches) { this.fold(!this.folded); return; }
    if (!this.sheet.classList.contains('hidden')) { this.hideSheet(); return; }
    this.openSheet();
  }

  private openSheet(): void {
    clearTimeout(this.hideSoon);
    if (this.dockMedia.matches) { if (this.folded) this.fold(false); return; }
    this.closePanels();
    this.drawSheet();
    this.sheet.classList.remove('hidden');
    this.root.classList.add('sheet-open');
  }

  /** A floating Build menu waiting to close after a pick (hold). */
  private hideSoon = 0;

  /** Close the Build menu (when it floats: docked, it stays). */
  private hideSheet(): void {
    if (this.docked) return;
    this.sheet.classList.add('hidden');
    this.root.classList.remove('sheet-open');
  }

  /** The Build menu: the category circles, or one category's list (with a back arrow). */
  private drawSheet(): void {
    const c = this.cats.find((x) => x.id === this.buildCat) ?? null;
    this.sheet.querySelector('.sw-shead')!.innerHTML = c
      ? `<button type="button" class="sw-back" data-back title="Back"><svg viewBox="0 0 24 24" class="line"><path d="M19 12H5M11 6l-6 6 6 6"/></svg></button><h3>${c.name}</h3><button type="button" class="sw-x" data-close title="Close">×</button>`
      : '<h3>Build</h3><button type="button" class="sw-x" data-close title="Close">×</button>';
    const body = this.sheet.querySelector<HTMLElement>('.sw-sbody')!;
    body.innerHTML = c ? itemList(c, this.activeTool) : categoryGrid(this.cats);
    body.scrollTop = 0;
    this.sheet.classList.toggle('in-cat', !!c);
    if (c) fillPictures(body, c);
    this.markTool();
  }

  private sheetClick(e: MouseEvent): void {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b || !this.sheet.contains(b)) return;
    if (b.dataset.close !== undefined) { if (this.docked) this.fold(true); else this.hideSheet(); }
    else if (b.dataset.back !== undefined) { this.buildCat = this.cats.find((x) => x.id === this.buildCat)?.parent ?? null; this.drawSheet(); }
    else if (b.dataset.cat) { this.buildCat = b.dataset.cat; this.drawSheet(); }
    else if (b.dataset.t) this.pick(b.dataset.t);
  }

  private item(id: string | null): BuildItem | undefined {
    return id === BULLDOZE.id ? BULLDOZE : this.cats.flatMap((c) => c.items).find((i) => i.id === id);
  }

  private pick(id: string): void {
    const t = this.item(id), tools = this.d.tools;
    if (!t) return;
    if (!t.allowed) { this.d.message(`${t.label} isn't in the shared world yet.`, true); return; }
    if (t.noDraft && this.d.blueprint.drafting) { this.d.message(`${t.label} isn't part of a blueprint. Close the blueprint (×) to use it.`, true); return; }
    if (t.road) { tools.roadType = t.road; tools.bendMode = 'straight'; tools.level = 0; tools.setTool('road'); } // (every road tool starts out straight, on the ground)
    else if (t.zone) tools.setZoneTool(t.zone);
    else if (t.foliage) tools.setPlantTool(t.foliage);
    else if (t.dig) tools.digTool();
    else if (t.tool) { if (t.kind && t.size) tools.setSize(t.kind, t.size); tools.setTool(t.tool); }
    // (refused, by a lock: the tool has said why, and the menu stays open)
    if (tools.tool !== (t.road ? 'road' : t.zone ? 'zone' : t.tool)) return;
    this.hold(id, t);
  }

  /** The tool bar for a tool in hand, with its hint and its options. `t`: its item in the Build menu, if it has one. */
  private hold(id: string, t?: BuildItem): void {
    this.activeTool = id;
    // (a floating menu shows the pick, ticked, for a moment before it goes: on a phone that is all the feedback a tap gets)
    clearTimeout(this.hideSoon);
    if (this.docked || this.sheet.classList.contains('hidden')) this.hideSheet();
    else this.hideSoon = window.setTimeout(() => this.hideSheet(), 220);
    this.toolbar.classList.remove('hidden');
    this.toolbar.querySelector('.sw-bend')!.classList.toggle('hidden', !t?.road);
    if (t?.road) this.drawBend();
    this.toolbar.querySelector('.sw-ramps')!.classList.toggle('hidden', t?.road !== 'highway');
    if (t?.road === 'highway') this.drawRamps();
    // (any line but a railway may be a Line)
    const shape = t?.tool === 'metroLine' || t?.tool === 'busRoute' || t?.tool === 'tramRoute';
    this.toolbar.querySelector('.sw-shape')!.classList.toggle('hidden', !shape);
    if (shape) this.drawShape();
    this.toolHeld(true);
    const coarse = matchMedia('(pointer: coarse)').matches, finger = !!t?.road && coarse, brush = isSculpt(t?.tool) || t?.tool === 'plant';
    this.bar.full = !t ? 'Done puts this tool down.' : `${t.label}: ${finger ? FINGER_ROAD_HINT : brush && coarse ? `${FINGER_BRUSH_HINT} ${phoneText(t.hint).replace(/^Drag to [^.]*\. /, '')}` : phoneText(t.hint)}`;
    this.bar.hint = !t ? this.bar.full : finger ? `${t.label}: ${FINGER_ROAD_SHORT}` : brush && coarse ? `${t.label}: ${FINGER_BRUSH_HINT}` : this.bar.full;
    this.clearBarMessage();
    this.markTool();
    this.hideCard();
    this.buildingOptions(t?.kind ?? null);
    this.drawHeight();
    if (isSculpt(t?.tool)) this.brushOptions(sculptSizes(t!.tool));
    else if (t?.tool === 'plant') this.brushOptions(SCULPT.plant);
    if (t?.zone) this.zoneOptions(t.hint);
  }

  /** The Build menu's item for the tool in hand. (A road carried on as another type is still the road that was picked.) */
  private heldId(): string {
    const t = this.d.tools;
    if (t.tool === 'road') return this.activeTool?.startsWith('road:') ? this.activeTool : `road:${t.roadType}`;
    if (t.tool === 'zone') return `zone:${t.zoneType}`;
    if (t.tool === 'plant') return `plant-${t.foliage}`;
    // (a utility is listed once per size: utilityMenu.ts)
    if (t.tool in KINDS && isUtility(t.tool as BuildingKind)) return modelKey(t.tool as BuildingKind, t.sizeFor(t.tool as BuildingKind));
    return t.tool;
  }

  /** Keep the bar on the tool in hand, however it was picked up or put down (the keys B, + and − and 1 to 9 skip the menu). */
  private syncHeld(): void {
    const tools = this.d.tools;
    if (tools.tool === 'inspect') { if (this.activeTool) this.putAway(); return; }
    const id = this.heldId();
    if (id === this.activeTool) return;
    const t = this.item(id);
    if (t && !t.allowed) { this.d.message(`${t.label} isn't in the shared world yet.`, true); this.putDown(); return; }
    this.hold(id, t);
  }

  /**
   * A zone in hand: Paint (along the streets, as dragged) or Box (drag a box: every street in it zoned at once), over
   * the tool bar. With a finger, Box is the only way a one-finger drag draws a box; with a mouse, Shift and drag
   * does it too.
   */
  private zoneOptions(paintHint: string): void {
    const el = this.root.querySelector<HTMLElement>('.sw-bopts')!, tools = this.d.tools, coarse = matchMedia('(pointer: coarse)').matches;
    this.root.classList.add('bopts-on');
    el.classList.remove('hidden');
    const label = this.item(this.activeTool)?.label ?? 'Zone';
    const draw = () => {
      const box = tools.areaMode;
      el.innerHTML = `<span class="sw-sizes sw-brush" role="group" aria-label="How to zone">${[
        [false, 'Paint', 'Along streets', 'Paint along a street, as you drag'],
        [true, 'Box', 'Every street in it', `Drag a box over the map: every street in it is zoned at once${coarse ? '' : ' (or hold Shift and drag)'}`],
      ].map(([on, name, sub, title]) => `<button type="button" data-box="${on ? 1 : 0}"${on === box ? ' class="on" aria-pressed="true"' : ''} title="${title}"><b>${name}</b><small>${sub}</small></button>`).join('')}</span>`;
      this.bar.full = `${label}: ${box ? `Drag a box over the map: every street in it is zoned at once.${coarse ? ' Two fingers move the map.' : ''}` : phoneText(paintHint)}${box || coarse ? '' : ' Shift and drag: a box of streets at once.'}`;
      this.bar.hint = this.bar.full;
      this.clearBarMessage();
    };
    draw();
    el.onclick = (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-box]');
      if (!b) return;
      tools.setAreaMode(b.dataset.box === '1');
      draw();
    };
  }

  /** A terrain or planting brush in hand: its three sizes and how hard it works, big enough for a thumb, over the tool bar (where a building's sizes go). */
  private brushOptions(sizes: { S: number; M: number; L: number }): void {
    const el = this.root.querySelector<HTMLElement>('.sw-bopts')!, tools = this.d.tools;
    const steps = ['S', 'M', 'L'] as const;
    if (!steps.some((k) => sizes[k] === tools.brush)) tools.setBrush(sizes.M);
    this.root.classList.add('bopts-on');
    el.classList.remove('hidden');
    const name = { S: 'Small', M: 'Medium', L: 'Large' };
    const draw = () => {
      el.innerHTML = `<span class="sw-sizes sw-brush" role="group" aria-label="Brush size">${steps.map((k) => `<button type="button" data-r="${sizes[k]}"${sizes[k] === tools.brush ? ' class="on" aria-pressed="true"' : ''} title="${name[k]} brush: ${sizes[k] * 2} m across"><b>${k}</b><small>${sizes[k] * 2} m</small></button>`).join('')}</span>${tools.hasStrength ? `<span class="sw-sizes sw-brush sw-strength" role="group" aria-label="${tools.tool === 'plant' ? 'How thickly' : 'Strength'}">${BRUSH_STRENGTHS.map((s) => `<button type="button" data-k="${s.k}"${s.k === tools.strength ? ' class="on" aria-pressed="true"' : ''} title="${tools.tool === 'plant' ? `Plant: ${s.plant.toLowerCase()}` : `Strength: ${s.name.toLowerCase()}`}"><b>${tools.tool === 'plant' ? s.plant : s.name}</b></button>`).join('')}</span>` : ''}`;
    };
    draw();
    el.onclick = (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-r], button[data-k]');
      if (!b) return;
      if (b.dataset.k) tools.setStrength(Number(b.dataset.k)); else tools.setBrush(Number(b.dataset.r));
      draw();
    };
  }

  /**
   * A building in hand: its sizes (each with what it holds) and another look, over the tool bar. The ghost on the
   * map follows; what is placed is the size and look shown.
   */
  private buildingOptions(kind: BuildingKind | null): void {
    const el = this.root.querySelector<HTMLElement>('.sw-bopts')!, tools = this.d.tools;
    this.root.classList.toggle('bopts-on', !!kind);
    el.classList.toggle('hidden', !kind);
    if (!kind) return;
    const draw = () => {
      const sizes = sizesOf(kind), now = tools.sizeFor(kind);
      el.innerHTML = `${sizes.length > 1 && !isUtility(kind) ? `<span class="sw-sizes">${sizes.map((s) => `<button type="button" data-size="${s}"${s === now ? ' class="on" aria-pressed="true"' : ''} title="${esc(sizeCaption(kind, s, tools.style))}"><b>${SIZES[s].name}</b><small>${esc(sizeCaption(kind, s, tools.style))}</small></button>`).join('')}</span>` : ''}
        <button type="button" class="sw-look" title="Another look for it (N)"><svg viewBox="0 0 24 24" class="line"><path d="M4 12a8 8 0 0 1 13.7-5.6L20 9"/><path d="M20 4v5h-5"/><path d="M20 12a8 8 0 0 1-13.7 5.6L4 15"/><path d="M4 20v-5h5"/></svg><span>Another look</span></button>`;
    };
    draw();
    el.onclick = (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!b) return;
      if (b.dataset.size) tools.setSize(kind, b.dataset.size as Parameters<Tools['setSize']>[1]);
      else { tools.nextStyle(); this.d.view.invalidate(); }
      draw();
    };
  }

  // ------------------------------------------------------------ blueprints

  /** Open the blueprint (the building tools draft into it) or close it (it is kept, for later). */
  private draftBlueprint(on: boolean): void {
    const bp = this.d.blueprint;
    bp.setOpen(on);
    this.root.classList.toggle('drafting', on);
    this.sheet.querySelector('.sw-bphead')!.classList.toggle('hidden', !on);
    this.sheet.querySelector('.sw-bpopen')!.classList.toggle('hidden', on);
    if (on) {
      if (this.activeTool && this.item(this.activeTool)?.noDraft) this.putDown();
      this.openSheet();
      this.d.message(bp.items.length ? 'Your blueprint is back on the map. Pick a tool to add to it.' : 'Pick a tool and draw: it goes into the blueprint, and nothing is built until you place it.');
    } else this.putDown();
    this.bpShort = false;
    this.drawBlueprint();
  }

  /** The blueprint bar: how many pieces, what it costs, and whether the energy is there yet. */
  private drawBlueprint(): void {
    const bp = this.d.blueprint, on = bp.drafting;
    this.bpBar.classList.toggle('hidden', !on);
    const b = this.root.querySelector<HTMLElement>('.sw-bpopen b')!;
    b.textContent = bp.items.length ? `Blueprint (${bp.items.length} piece${bp.items.length === 1 ? '' : 's'})` : 'Blueprint';
    if (!on) return;
    const n = bp.items.length, cost = bp.cost, e = this.energy, bad = bp.outcome?.failed.length ?? 0;
    const short = n > 0 && cost > e.now, tooBig = n > 0 && e.max > 0 && cost > e.max;
    const wait = short && !tooBig ? Math.max(0, (cost - e.now - 1) * 60 + Math.ceil(Math.max(0, e.next - (performance.now() - e.at)) / 1000)) : 0;
    this.bpBar.querySelector('.sw-bpsum')!.innerHTML = !n ? 'Blueprint: empty. Pick a tool and draw.'
      : this.unlimited ? `Blueprint: ${n} piece${n === 1 ? '' : 's'}${bad ? ` · <em>${bad} can't go</em>` : ''}`
      : `Blueprint: ${n} piece${n === 1 ? '' : 's'} · <b>${cost}</b> energy${bad ? ` · <em>${bad} can't go</em>` : ''}${tooBig ? ` · <em>more than your bar holds (${e.max})</em>` : short ? ` · ready in ${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, '0')}` : ''}`;
    const place = this.bpBar.querySelector<HTMLButtonElement>('.sw-bpplace')!;
    place.classList.toggle('ready', n > 0 && !short && !bad);
    place.textContent = this.placing ? 'Placing…' : 'Place';
    this.bpBar.querySelector<HTMLElement>('.sw-bpclear')!.classList.toggle('hidden', !n);
    // (the moment there is enough to place it)
    if (this.bpShort && n && !short && !bad) this.d.message(`You have the energy for your blueprint now: ${cost}. Place it when you're ready.`);
    this.bpShort = short;
  }

  private placeBlueprint(): void {
    const bp = this.d.blueprint, cost = bp.cost, e = this.energy;
    if (this.placing) return;
    if (!bp.items.length) { this.d.message('Draw something first: pick a tool from Build.', true); return; }
    const bad = bp.outcome?.failed[0];
    if (bad) { this.d.message(`Piece ${bad.k + 1} can't go there any more: ${bad.why} Undo it, or clear the blueprint.`, true); return; }
    if (e.max && cost > e.max) { this.d.message(`This blueprint takes ${cost} energy, more than your bar holds (${e.max}). Take some pieces off and place it in parts.`, true); return; }
    if (cost > e.now) { this.d.message(`This blueprint takes ${cost} energy; you have ${e.now}. One comes back every minute.`, true); return; }
    const doomed = bp.outcome?.doomed.length ?? 0;
    if (doomed && !confirm(`Placing this blueprint bulldozes ${doomed === 1 ? 'a building' : `${doomed} buildings`} (in red). Go ahead?`)) return;
    this.placing = true;
    this.send({ t: 'blueprint', items: bp.items });
    this.drawBlueprint();
  }

  /** Straight to the server, past the drafting. */
  private send(cmd: Command): void {
    this.d.send({ type: 'cmd', cmd });
  }

  private markTool(): void {
    this.sheet.querySelectorAll<HTMLElement>('[data-t]').forEach((b) => { const on = b.dataset.t === this.activeTool; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    this.root.querySelector('.sw-build')!.classList.toggle('busy', !!this.activeTool);
  }

  private putDown(): void {
    this.d.tools.setTool('inspect');
    this.putAway();
  }

  /** The tool has been put down (by Done, or by the tools themselves): the bar goes. */
  private putAway(): void {
    // (done adding or removing stops: back to the line's card, with its new count)
    const back = this.stopEdit;
    this.stopEdit = null;
    if (back) {
      this.card.innerHTML = '<div class="sw-grab"></div><p class="sw-loading">Looking…</p>';
      this.card.classList.remove('hidden');
      this.root.classList.add('card-open');
      this.lineId = back.line;
      this.askLine(back.line, back.at);
    }
    this.activeTool = null;
    if (this.nameLater) this.askName(this.nameLater);
    this.pins.close();
    this.toolbar.classList.add('hidden');
    this.buildingOptions(null);
    this.drawHeight();
    this.toolHeld(false);
    this.bar.draft = '';
    this.clearBarMessage();
    this.markTool();
  }

  /** A tool in hand: on a phone the bar is then the only thing at the bottom (no Build, energy pill or draft box: shared.css). */
  private toolHeld(on: boolean): void {
    this.root.classList.toggle('tool-on', on);
    document.body.classList.toggle('sw-tool', on);
  }

  // ------------------------------------------------------------ search

  /**
   * What matches what is typed: places players have named, real places on Earth (the server's gazetteer, on the plane), players by
   * name (the server looks them up: picking one shows what they built), a spot (x, y), downtown, and businesses and landmarks the
   * browser has loaded. `ask`: ask the server about players and real places.
   */
  private search(ask = true): void {
    const q = this.input.value.trim().toLowerCase(), out: { name: string; sub: string; p: V2 }[] = [];
    if (!q) { this.highlight.clear(); this.d.view.invalidate(); }
    this.cleared();
    if (ask && q.length >= 2 && q !== this.found.q) this.d.send({ type: 'find', q });
    if (ask && q.length >= 2 && q !== this.real.q) this.askReal(q);
    const real = q.length >= 2 && this.real.q === q ? this.real.list : [];
    const realRows = real.map(realRow);
    const players = q.length >= 2 && this.found.q === q ? this.found.players : [];
    const people = players.map((p) => {
      const made = p.roads + p.buildings ? `${p.roads} road${p.roads === 1 ? '' : 's'}${p.buildings ? `, ${p.buildings} building${p.buildings === 1 ? '' : 's'}` : ''}` : 'Nothing built yet';
      return `<button type="button" data-player="${esc(p.id)}"${p.cells.length ? '' : ' disabled'}><b><i class="sw-online${p.online ? ' on' : ''}"></i>${esc(p.name)}</b><small>Player · ${made}${p.last ? ` · last built ${ago(p.last)}` : ''}</small></button>`;
    }).join('');
    const xy = /^(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)$/.exec(q);
    if (xy) out.push({ name: `${xy[1]}, ${xy[2]}`, sub: 'Go to this spot', p: { x: Number(xy[1]), y: Number(xy[2]) } });
    // (the world's named places, wherever they are: nothing here has to be loaded to find them. On the plane there is no one downtown.)
    const places = (q ? this.names?.find(q) : this.names?.top(5)) ?? [];
    // (players' cities first, then real places on Earth: see searchRows.ts)
    const placeList = placeGroups(places.map((p) => pinRow(p, this.names!.shared(p), this.d.me())), realRows);
    if (!this.d.plane && (!q || 'downtown'.includes(q))) out.push({ name: 'Downtown', sub: 'Where the city began', p: DOWNTOWN });
    if (q.length >= 2) {
      const seen = new Set<string>(), t = this.d.view.target, found: { name: string; sub: string; p: V2; d: number }[] = [];
      for (const b of this.d.world.buildings.values()) {
        const kind = KINDS[b.kind].name, name = b.sign?.text ?? kind;
        if (!name.toLowerCase().includes(q) && !kind.toLowerCase().includes(q)) continue;
        const p = centreOf(b), key = `${name}:${Math.round(p.x / 300)}:${Math.round(p.y / 300)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        found.push({ name, sub: name === kind ? `${Math.round(Math.hypot(p.x - t.x, p.y - t.y))} m away` : `${kind} · ${Math.round(Math.hypot(p.x - t.x, p.y - t.y))} m away`, p, d: Math.hypot(p.x - t.x, p.y - t.y) });
      }
      out.push(...found.sort((a, b) => a.d - b.d).slice(0, 7));
    }
    this.results.innerHTML = out.length || people || placeList ? placeList + people + out.map((o) => `<button type="button" data-x="${o.p.x}" data-y="${o.p.y}"><b>${esc(o.name)}</b><small>${esc(o.sub)}</small></button>`).join('') : q ? `<p>Nothing by that name nearby. Try ${this.d.plane ? 'a place someone has named, ' : ''}a player, a business, a landmark (hospital, stadium), or x, y.</p>` : '';
    this.results.classList.toggle('hidden', !this.results.innerHTML);
  }

  /** The X: shown while there is a search, or anything it put on the map (a player's builds, a ring). */
  private cleared(): void {
    this.root.classList.toggle('has-search', !!this.input.value || this.highlight.shown);
  }

  /** The X pressed: the search gone, and with it the highlights and rings it drew; back to saying where you are. */
  private clearSearch(): void {
    this.input.value = '';
    this.highlight.clear();
    this.d.view.invalidate();
    this.results.classList.add('hidden');
    this.input.blur();
    this.root.classList.remove('searching');
    this.cleared();
  }

  /** Searching while the search box has focus or holds something (a highlight on the map); else the bar says where you are. */
  private searching(): void {
    this.root.classList.toggle('searching', document.activeElement === this.input || !!this.input.value);
  }

  /** A player picked in search: light up the squares they built in, and bring them all into view. */
  private showPlayer(id: string): void {
    const p = this.found.players.find((x) => x.id === id);
    if (!p || !p.cells.length) return;
    this.highlight.cells(p.cells, FOUND_CELL);
    this.input.value = p.name;
    this.cleared();
    // (into view: every square, unless they are spread over the map; then the busiest stretch of it)
    const box = (cs: V2[]) => cs.reduce((b, c) => ({ x0: Math.min(b.x0, c.x), y0: Math.min(b.y0, c.y), x1: Math.max(b.x1, c.x + FOUND_CELL), y1: Math.max(b.y1, c.y + FOUND_CELL) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
    let b = box(p.cells);
    if (Math.max(b.x1 - b.x0, b.y1 - b.y0) > 6000) { const top = p.cells[0]; b = box(p.cells.filter((c) => Math.hypot(c.x - top.x, c.y - top.y) < 2500)); }
    const el = this.d.view.renderer.domElement, aspect = el.clientWidth && el.clientHeight ? el.clientWidth / el.clientHeight : 1.5;
    this.fly({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }, Math.min(6000, Math.max(180, 0.6 * Math.max(b.y1 - b.y0, (b.x1 - b.x0) / aspect))));
    this.d.message(`What ${p.name} built: ${p.roads} road${p.roads === 1 ? '' : 's'}${p.buildings ? ` and ${p.buildings} building${p.buildings === 1 ? '' : 's'}` : ''}, in blue. Tap × in the search bar to clear it.`);
  }

  /** Real places for what is typed, from the server, a moment after the typing stops; shown when they come, if it is still what is typed. */
  private askReal(q: string): void {
    clearTimeout(this.realTimer);
    const pl = this.d.plane;
    if (!pl || this.d.api === undefined) return;
    this.realTimer = setTimeout(() => {
      const at = pl.latLon(this.d.view.target), near = `${at.lat.toFixed(3)},${at.lon.toFixed(3)}`;
      fetch(`${this.d.api}/api/places?q=${encodeURIComponent(q)}&near=${near}`)
        .then((r) => (r.ok ? (r.json() as Promise<RealPlace[]>) : []))
        .then((list) => {
          if (!Array.isArray(list) || this.input.value.trim().toLowerCase() !== q) return;
          this.real = { q, list };
          this.search(false);
        })
        .catch(() => { /* (no real places this time: the rest of the search still shows) */ });
    }, REAL_WAIT_MS);
  }

  /** A real place picked in search: go there, however far off it is, the way a city picked on the globe is gone to. */
  private goToReal(k: number): void {
    const p = this.real.list[k], pl = this.d.plane;
    if (!p || !pl) return;
    this.input.value = p.name;
    this.real = { q: p.name.toLowerCase(), list: [p] };
    this.cleared();
    this.results.classList.add('hidden');
    this.input.blur();
    const at = { lat: p.lat, lon: p.lon }, zoom = p.reach;
    if (globeLink.landAt?.(at, zoom)) return;
    this.fly(pl.goTo(at), zoom);
  }

  /** A named place picked in search: go there, however far off it is. */
  private goToPin(id: string): void {
    const pin = this.names?.get(id), pl = this.d.plane;
    if (!pin || !pl) return;
    this.input.value = pin.name;
    this.cleared();
    // (from the globe: once the street is there, or the card would bring into view what the flight is about to move)
    if (globeLink.landAt?.(pin, PIN_ZOOM, () => this.openPlace(id))) return;
    this.openPlace(id);
    this.fly(pl.goTo(pin), PIN_ZOOM);
  }

  // ------------------------------------------------------------ a named place's card

  /** Open a named place's card: its figures come from the front, and its outline on the map with them. */
  private openPlace(id: string): void {
    this.closePanels();
    this.placeOpen = { id, scope: 'town', info: null };
    this.card.innerHTML = '<div class="sw-grab"></div><p class="sw-loading">Looking…</p>';
    this.card.classList.remove('hidden');
    this.root.classList.add('card-open');
    this.d.send({ type: 'placeAsk', id });
  }

  private showPlace(info: PlaceInfoMessage): void {
    const open = this.placeOpen!, pin = this.names?.get(info.id), pl = this.d.plane;
    open.info = info;
    if (pin && pl) this.cardAt = planeToWindow(pl.window, merc(pin));
    const s = info.scopes, scope = open.scope, shown = s ? s[scope] : null;
    placeHighlight.show(shown && shown.rings.length ? shown.rings : null);
    this.d.view.invalidate();
    const ord = (n: number) => { const t = n % 100, u = n % 10; return `${n}${t >= 11 && t <= 13 ? 'th' : u === 1 ? 'st' : u === 2 ? 'nd' : u === 3 ? 'rd' : 'th'}`; };
    const rank = info.rank && info.people > 0 ? `<p class="sw-by">${info.rank === 1 ? 'The biggest' : `${ord(info.rank)} biggest`} of ${info.ranked.toLocaleString()} place${info.ranked === 1 ? '' : 's'}</p>` : '';
    const row = (name: string, value: string) => `<div><dt>${name}</dt><dd>${value}</dd></div>`;
    let body = '';
    if (s && shown) {
      const p = shown.people, pct = (x: number) => `${Math.round(x * 100)}%`, [lo, mid, hi] = shown.incomes;
      const title = scope === 'area' ? `${esc(s.area.name)}${s.area.towns > 1 ? ` · ${s.area.towns} towns` : ''}` : scope === 'metro' ? `${esc(s.metro.name)}${s.metro.of ? ` · ${esc(info.name)} is an outlying part of it` : s.metro.towns > 1 ? ` · ${s.metro.towns} places` : ' · nowhere else commutes in yet'}` : '';
      body = `<div class="sw-scope" role="group" aria-label="What to count">${(['town', 'area', 'metro'] as const).map((k) => `<button type="button" data-act="pscope" data-scope="${k}" class="${k === scope ? 'on' : ''}" aria-pressed="${k === scope}">${{ town: 'Town', area: 'Urban area', metro: 'Metro' }[k]}</button>`).join('')}</div>
        ${title ? `<p class="sw-scopename">${title}</p>` : ''}
        <p class="sw-people"><b>${p.toLocaleString()}</b> ${p === 1 ? 'person' : 'people'}</p>
        <dl class="sw-figures">
          ${row('Jobs', shown.jobs.toLocaleString())}
          ${row('Jobs per resident', p ? (shown.jobs / p).toFixed(2) : '–')}
          ${row('Area', `${shown.km2.toLocaleString(undefined, { maximumFractionDigits: 2 })} km²`)}
          ${row('Density', shown.km2 ? `${Math.round(p / shown.km2).toLocaleString()} per km²` : '–')}
          ${row('Commute', shown.commute === null ? 'No trips yet' : `${shown.commute} min`)}
        </dl>
        ${shown.happy === null ? '' : happyCardHtml({ title: `${{ town: 'Town', area: 'Urban area', metro: 'Metro' }[scope]} happiness`, of: `${esc(scope === 'area' ? s.area.name : scope === 'metro' ? s.metro.name : info.name)} · the average of all its homes, out of 100`, score: shown.happy, why: shown.why, open: this.happyOpen })}
        ${lo + mid + hi > 0 ? `<h4>Income</h4><div class="sw-incomes" role="img" aria-label="Low ${pct(lo)}, middle ${pct(mid)}, high ${pct(hi)}"><i style="flex-grow:${lo}"></i><i style="flex-grow:${mid}"></i><i style="flex-grow:${hi}"></i></div><p class="sw-incomekey"><span>Low ${pct(lo)}</span><span>Middle ${pct(mid)}</span><span>High ${pct(hi)}</span></p>` : ''}
        ${shown.builders.length ? `<h4>Built by</h4><ul class="sw-builtby">${shown.builders.map((b) => `<li><b>${esc(b.name)}</b> <small>${b.n.toLocaleString()} building${b.n === 1 ? '' : 's'}</small></li>`).join('')}${shown.moreBuilders ? `<li><small>and ${shown.moreBuilders.toLocaleString()} other${shown.moreBuilders === 1 ? '' : 's'}</small></li>` : ''}</ul>` : ''}`;
    } else {
      body = info.people > 0
        ? `<p class="sw-people"><b>${info.people.toLocaleString()}</b> ${info.people === 1 ? 'person' : 'people'} so far</p><p class="sw-by">Not a town yet: a place needs ${peopleOf(MIN_HOUSEHOLDS).toLocaleString()} people, close together.</p>`
        : '<p class="sw-people"><b>Not built yet</b></p><p class="sw-by">Figures come once homes are built close together here.</p>';
    }
    const merge: string[] = [];
    if (info.of) merge.push(`<p>A neighbourhood of <button type="button" class="sw-linkbtn" data-act="placeopen" data-pin="${esc(info.of.id)}">${esc(info.of.name)}</button>.</p>${info.canUndo ? `<div class="sw-acts"><button type="button" data-act="pmerge" data-do="undo" data-pin="${esc(info.id)}">Undo the merge</button></div>` : ''}`);
    if (info.offer) merge.push(`<p><b>${esc(info.offer.by)}</b> has offered to merge ${esc(info.name)} into ${esc(info.offer.name)}. Your name stays on the map, zoomed in, and your figures join theirs. Nothing changes unless you say yes.</p><div class="sw-acts"><button type="button" data-act="pmerge" data-do="accept" data-pin="${esc(info.id)}">Yes, merge</button><button type="button" data-act="pmerge" data-do="decline" data-pin="${esc(info.id)}">No</button></div>`);
    for (const o of info.waiting) merge.push(`<p>Waiting for the owner of ${esc(o.name)} to answer your offer.</p><div class="sw-acts"><button type="button" data-act="pmerge" data-do="withdraw" data-pin="${esc(o.id)}">Take it back</button></div>`);
    for (const o of info.offerTo) merge.push(`<div class="sw-acts"><button type="button" data-act="pmerge" data-do="offer" data-pin="${esc(o.id)}" data-into="${esc(info.id)}">Offer to merge ${esc(o.name)} into ${esc(info.name)}</button></div>`);
    if (info.hoods.length) merge.push(`<h4>Neighbourhoods</h4><ul class="sw-builtby">${info.hoods.map((h) => `<li><button type="button" class="sw-linkbtn" data-act="placeopen" data-pin="${esc(h.id)}">${esc(h.name)}</button> <small>${h.people.toLocaleString()} people</small></li>`).join('')}</ul>`);
    this.card.innerHTML = `<div class="sw-grab"></div>
      <button type="button" class="sw-x" data-act="close" title="Close">×</button>
      <h3>${esc(info.name)}</h3>
      <p class="sw-by">Founded by ${info.mine ? 'you' : `<b>${esc(info.by)}</b>`}${info.made ? `, ${ago(info.made)}` : ''}</p>
      ${rank}
      ${body}
      ${merge.length ? `<div class="sw-merge">${merge.join('')}</div>` : ''}
      <div class="sw-acts">${info.mine ? `<button type="button" data-act="pinrename" data-pin="${esc(info.id)}">Rename</button><button type="button" data-act="pinremove" data-pin="${esc(info.id)}">Remove</button>` : `<button type="button" data-act="report" data-pin="${esc(info.id)}" class="sw-report">Report name</button>`}</div>`;
    // (once for each thing shown, or a town would jump back whenever its figures came in again)
    const seen = `${info.id}:${scope}`;
    if (shown && shown.rings.length && open.seen !== seen) { open.seen = seen; this.showOutline(shown.rings); }
  }

  /** Bring an outline into the part of the screen the card leaves free, if it isn't there already, at a zoom where it can be seen (outlineZoom). */
  private showOutline(rings: PlaneRing[]): void {
    const v = this.d.view, pl = this.d.plane;
    if (!pl) return;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const r of rings) for (let k = 0; k + 1 < r.pts.length; k += 2) {
      const p = planeToWindow(pl.window, { x: r.pts[k], y: r.pts[k + 1] });
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    }
    // What the card leaves: the top of the screen over a phone's sheet, the side away from a desktop's.
    const c = this.card.getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight, sheet = c.width > W * 0.7;
    const free = { x0: !sheet && c.left < W / 2 ? c.right : 0, x1: !sheet && c.left >= W / 2 ? c.left : W, y0: 72, y1: sheet ? c.top : H };
    const seen = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].every(([x, y]) => { const s = v.toScreen({ x, y }, 0); return s.x >= free.x0 && s.x <= free.x1 && s.y >= free.y0 && s.y <= free.y1; });
    const fit = Math.max((x1 - x0) / (free.x1 - free.x0), (y1 - y0) / (free.y1 - free.y0)) * (H / 2) * 1.2, pin = this.names?.get(this.placeOpen?.id ?? ''), zoom = outlineZoom(v.zoom, fit);
    if (seen && zoom === v.zoom) return;
    // (too wide to see all of it, as a metro can be: the place itself, rather than whatever empty land is in the middle)
    const mid = fit > OUTLINE_ZOOM_MAX && pin ? planeToWindow(pl.window, merc(pin)) : { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
    v.target = { x: mid.x, y: mid.y };
    v.zoom = zoom;
    v.updateCamera();
    // (the outline's middle where the free part's middle is, however the camera is turned and tilted)
    const g = v.pick((free.x0 + free.x1) / 2, (free.y0 + free.y1) / 2);
    if (g) { v.target.x += mid.x - g.x; v.target.y += mid.y - g.y; v.updateCamera(); }
    this.d.tools.refresh();
    this.d.send({ type: 'view', ...v.groundBounds() });
  }

  /** The player has just built where nothing near has a name. It doesn't take the keyboard: they may well be drawing the next road. */
  private askName(at: LatLon): void {
    if (declined().some((d) => greatCircle(d, at) < ASK_WITHIN)) return;
    // (in the middle of a job it would only be in the way: when the tool is put down)
    if (this.activeTool) { this.nameLater = at; return; }
    this.nameLater = null;
    this.nameAsk = { lat: at.lat, lon: at.lon };
    this.nameCard.classList.remove('hidden');
  }

  private askNoMore(): void {
    this.nameAsk = null;
    this.nameCard.classList.add('hidden');
    this.nameCard.querySelector('input')!.value = '';
  }

  /** The place card's say on names: the place this spot is in, or the button to name it. */
  private pinPart(p: V2): { row: string; button: string } {
    const pl = this.d.plane;
    if (!pl || !this.names) return { row: '', button: '' };
    const at = pl.latLon(p), pin = this.names.near(at, Math.max(PIN_GAP, this.d.view.metresPerPixel * 60));
    if (!pin) return { row: '', button: pl.whereIs(p)?.state === 'built' ? `<button type="button" data-act="pinname"><svg viewBox="0 0 24 24" class="line"><path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.500C5 14.800 12 21 12 21z"/><circle cx="12" cy="9.500" r="2.500"/></svg>Name this place</button>` : '' };
    const mine = pin.owner === this.d.me();
    return {
      button: '',
      row: `<div class="sw-pinrow"><p><b>${esc(pin.name)}</b><small>Named by ${mine ? 'you' : esc(pin.by)}${pin.size ? ` · Pop. ${pin.size.toLocaleString()}` : ''}</small></p>
        <button type="button" data-act="placeopen" data-pin="${esc(pin.id)}">Stats</button>
        ${mine ? `<button type="button" data-act="pinrename" data-pin="${esc(pin.id)}">Rename</button><button type="button" data-act="pinremove" data-pin="${esc(pin.id)}">Remove</button>` : `<button type="button" data-act="report" data-pin="${esc(pin.id)}" class="sw-report">Report name</button>`}</div>`,
    };
  }

  /** The form for a place's name, on the place card: a new one, or `pin`'s. */
  private pinForm(b: HTMLElement, p: V2, pin: Pin | null): void {
    b.closest('.sw-pinrow, .sw-acts')!.insertAdjacentHTML('afterend', `<form class="sw-renameform">
      <div><input name="name" maxlength="${NAME_MAX}" value="${esc(pin?.name ?? '')}" placeholder="Name" autocomplete="off" enterkeyhint="done" aria-label="Name">${DICE}<button type="submit">${pin ? 'Save' : 'Name it'}</button></div>
      <p>Everyone sees the name you give it, on the map and the globe.</p></form>`);
    b.remove();
    const f = this.card.querySelector<HTMLFormElement>('.sw-renameform')!, input = f.querySelector('input')!, at = this.d.plane!.latLon(p);
    input.addEventListener('keydown', (ev) => ev.stopPropagation()); // (typing a name isn't a keyboard shortcut)
    wireDice(f, input);
    input.focus();
    input.select();
    f.addEventListener('submit', (ev) => {
      ev.preventDefault();
      this.d.send(pin ? { type: 'pinEdit', id: pin.id, name: input.value } : { type: 'pinAdd', ...at, name: input.value });
      this.hideCard();
    });
  }

  /** Go to a spot, close in. */
  fly(p: V2, zoom = 180): void {
    if (this.d.plane && globeLink.landAt?.(this.d.plane.latLon(p), zoom)) return;
    const v = this.d.view;
    v.target = { x: p.x, y: p.y };
    v.zoom = zoom;
    if (v.pitch < PITCH_MIN + 0.01) v.tiltTo(TILTED);
    v.updateCamera();
    this.d.tools.refresh();
    this.d.send({ type: 'view', ...v.groundBounds() }); // (the server starts on what is there now, not on the next heartbeat)
  }

  // ------------------------------------------------------------ the place card

  private ask(p: V2): void {
    this.closePanels();
    this.cardAt = p;
    this.card.innerHTML = '<div class="sw-grab"></div><p class="sw-loading">Looking…</p>';
    this.card.classList.remove('hidden');
    this.root.classList.add('card-open');
    this.d.send({ type: 'place', x: p.x, y: p.y });
  }

  private showCard(info: PlaceInfo): void {
    this.cardInfo = info;
    if (info.line) { this.showLine(info, info.line); return; }
    const by = info.kind === 'ground' ? '' : info.friend && info.by ? `Built by <b>${esc(info.by)}</b> · your group${info.made ? `, ${ago(info.made)}` : ''}` : info.mine ? `Built by you${info.made ? `, ${ago(info.made)}` : ''}` : info.by ? `Built by <b>${esc(info.by)}</b>${info.guest ? ' (a guest)' : ''}${info.made ? `, ${ago(info.made)}` : ''}` : 'Here from the start';
    const pinned = this.cardAt ? this.pinPart(this.cardAt) : { row: '', button: '' };
    // (a bridge: yours, its type to pick from; anyone else's, its type in the line under the name)
    const br = info.bridge && Object.hasOwn(BRIDGES, info.bridge.style) ? BRIDGES[info.bridge.style] : null;
    const detail = [info.detail, br && !info.mine ? `${br.name} bridge` : ''].filter(Boolean).join(' · ');
    const bridges = br && info.mine ? `<div class="sw-bridges"><h4>Bridge type</h4><div role="group" aria-label="Bridge type">${(Object.keys(BRIDGES) as BridgeStyle[]).map((k) => { const on = k === info.bridge!.style; return `<button type="button" data-act="bridge" data-style="${k}" class="${on ? 'on' : ''}" aria-pressed="${on}" title="${esc(BRIDGES[k].blurb)}">${esc(BRIDGES[k].name)}</button>`; }).join('')}</div><p>${esc(br.blurb)} The whole crossing is rebuilt.</p></div>` : '';
    this.card.innerHTML = `<div class="sw-grab"></div>
      <button type="button" class="sw-x" data-act="close" title="Close">×</button>
      <h3>${esc(info.what)}${br ? ' bridge' : ''}</h3>
      <p class="sw-by">${info.usual ? `${esc(info.usual)} · ` : ''}${by}${detail ? `<span> · ${esc(detail)}</span>` : ''}</p>
      ${info.happy ? happyCardHtml({ title: 'Household happiness', of: `${info.detail ? `${esc(info.detail.split(' · ')[0])} in this home` : 'This home'}, out of 100`, score: info.happy.score, why: info.happy.why, open: this.happyOpen, wealthy: info.happy.wealthy }) : ''}
      ${info.plant?.length ? plantHtml(info.plant, true) : ''}
      ${pinned.row}
      ${bridges}
      <div class="sw-acts">
        <button type="button" data-act="share"><svg viewBox="0 0 24 24" class="line"><path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 13v7h14v-7"/></svg>Share</button>
        ${pinned.button}
        ${info.mine && info.kind === 'building' ? '<button type="button" data-act="rename"><svg viewBox="0 0 24 24" class="line"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/></svg>Rename</button>' : ''}
        ${info.move ? '<button type="button" data-act="moveroad" title="Drag this road somewhere else"><svg viewBox="0 0 24 24" class="line"><path d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3"/></svg>Move</button>' : ''}
        ${info.bulldoze ?? info.mine ? '<button type="button" data-act="bulldoze"><svg viewBox="0 0 24 24" class="line"><rect x="1.5" y="15" width="15" height="6" rx="3"/><path d="M3 15v-4.5h7.5L13 15"/><path d="M5 10.5V5h4.5l1 5.5"/><path d="M16.5 13.5H19"/><path d="M19 8.5l3.5 1v11.5H18"/></svg>Bulldoze</button>' : ''}
        ${info.kind !== 'ground' && !info.mine ? '<button type="button" data-act="report" class="sw-report"><svg viewBox="0 0 24 24" class="line"><path d="M5 21V4h11l-2 4 2 4H5"/></svg>Report</button>' : ''}
      </div>
      ${info.history.length ? `<h4>Lately, round here</h4><ul class="sw-history">${info.history.map((h) => `<li><b>${esc(h.name)}</b> ${VERBS[h.t] ?? h.t} <small>${ago(h.at)}</small></li>`).join('')}</ul>` : ''}`;
  }

  /**
   * A transit line's card: its vehicles with − and + either side, Add stop and Remove stop (a tap-on-map mode with a
   * Done button), and Discontinue (which asks first). Only for a line this player may change (the server says:
   * their own, or signed in, a guest's); for anyone else's, why not.
   */
  private showLine(info: PlaceInfo, l: LineInfo): void {
    const m = MODES[l.mode], n = l.vehicles, word = n === 1 ? m.one : m.many;
    // (a line's card, however it came, a stop tapped or the list: the line is picked out on the map while it is open)
    this.lineId = l.id;
    this.d.tools.selected = { route: l.id };
    const by = info.friend && info.by ? `Opened by <b>${esc(info.by)}</b> · your group` : info.mine ? 'Opened by you' : info.by ? `Opened by <b>${esc(info.by)}</b>${info.guest ? ' (a guest)' : ''}` : 'Here from the start';
    this.card.innerHTML = `<div class="sw-grab"></div>
      <button type="button" class="sw-x" data-act="close" title="Close">×</button>
      <h3><i class="sw-swatch" style="background:${esc(l.color)}"></i>${esc(l.name)}</h3>
      <p class="sw-by">${m.line[0].toUpperCase()}${m.line.slice(1)} · ${l.stops} ${m.stop}s · ${by}</p>
      ${l.edit ? `<div class="sw-line">
        ${l.mode !== 'rail' ? `<div class="sw-scope sw-shapes" role="group" aria-label="How the ${m.many} run">${(['loop', 'shuttle'] as const).map((k) => { const on = (k === 'shuttle') === !!l.shuttle; return `<button type="button" data-act="shape" data-shape="${k}" class="${on ? 'on' : ''}" aria-pressed="${on}" title="${k === 'loop' ? `The last ${m.stop} joins back to the first, and the ${m.many} run round` : `Two ends, the first ${m.stop} and the last: the ${m.many} run back and forth between them`}">${k === 'loop' ? 'Loop' : 'Line'}</button>`; }).join('')}</div>` : ''}
        <div class="sw-stepper">
          <button type="button" data-act="fewer" aria-label="One ${m.one} fewer" title="One ${m.one} fewer"${n <= 1 ? ' disabled' : ''}>−</button>
          <span aria-live="polite"><b>${n}</b> ${word}</span>
          <button type="button" data-act="more" aria-label="One more ${m.one}" title="One more ${m.one}"${n >= l.max ? ' disabled' : ''}>+</button>
        </div>
        <div class="sw-acts">
          <button type="button" data-act="addstop"><svg viewBox="0 0 24 24" class="line"><path d="M12 5v14M5 12h14"/></svg>Add ${m.stop}</button>
          <button type="button" data-act="removestop"${l.stops <= 2 ? ` disabled title="A line needs two ${m.stop}s"` : ''}><svg viewBox="0 0 24 24" class="line"><path d="M5 12h14"/></svg>Remove ${m.stop}</button>
          <button type="button" data-act="discontinue" class="sw-danger"><svg viewBox="0 0 24 24" class="line"><path d="M6 6l12 12M18 6 6 18"/></svg>Discontinue</button>
        </div></div>`
      : `<p class="sw-why">${n} ${word}. ${esc(l.why ?? '')}</p>`}
      <div class="sw-acts">
        <button type="button" data-act="share"><svg viewBox="0 0 24 24" class="line"><path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 13v7h14v-7"/></svg>Share</button>
        ${info.by && !info.mine ? '<button type="button" data-act="report" class="sw-report"><svg viewBox="0 0 24 24" class="line"><path d="M5 21V4h11l-2 4 2 4H5"/></svg>Report</button>' : ''}
      </div>
      ${info.history.length ? `<h4>Lately, round here</h4><ul class="sw-history">${info.history.map((h) => `<li><b>${esc(h.name)}</b> ${VERBS[h.t] ?? h.t} <small>${ago(h.at)}</small></li>`).join('')}</ul>` : ''}`;
  }

  /** Open a transit line's card (a line picked in the Transit view's list): `at` is its first stop. */
  openLine(line: number, at: V2): void {
    this.closePanels();
    this.card.innerHTML = '<div class="sw-grab"></div><p class="sw-loading">Looking…</p>';
    this.card.classList.remove('hidden');
    this.root.classList.add('card-open');
    // (picked out on the map while its card is open: closing the card above let go of any line picked before)
    this.d.tools.selected = { route: line };
    this.d.tools.selectedAt = at;
    this.lineId = line;
    this.askLine(line, at);
  }

  /** The line whose card is open (null: none, or another kind of card). */
  private lineId: number | null = null;
  /** Is this line's card open, or its stops being changed? Only then is it picked out on the map (Hud.pickedLine). */
  showsLine(line: number): boolean {
    return this.stopEdit?.line === line || (this.lineId === line && !this.card.classList.contains('hidden'));
  }

  /** Ask again for the line's card (the server answers in order: after the change just sent). */
  private askLine(line: number, p: V2): void {
    this.cardAt = p;
    this.d.send({ type: 'place', x: p.x, y: p.y, line });
  }

  /** Add or remove stops by tapping the map, with the tool bar's Done to go back to the line's card. */
  private editStops(l: LineInfo, add: boolean, at: V2): void {
    const tools = this.d.tools, m = MODES[l.mode];
    // (set first: taking up the stop tool closes the card, and the line stays picked out on the map while its stops change)
    this.stopEdit = { line: l.id, at };
    tools.setStopTool(l.id, add, false);
    if (tools.tool !== (add ? 'stopAdd' : 'stopRemove')) { this.stopEdit = null; return; }
    this.hideCard();
    this.activeTool = add ? 'stopAdd' : 'stopRemove';
    this.toolbar.classList.remove('hidden');
    this.toolbar.querySelector('.sw-bend')!.classList.add('hidden');
    this.toolbar.querySelector('.sw-shape')!.classList.add('hidden');
    this.toolHeld(true);
    this.bar.full = add ? `${l.name}: tap a street to add a ${m.stop} there (it joins the line where it adds least to the trip). Tap Done when you have finished.` : `${l.name}: tap one of its ${m.stop}s to take it away. Tap Done when you have finished.`;
    this.bar.hint = add ? `${l.name}: tap to add a ${m.stop}` : `${l.name}: tap a ${m.stop} to remove it`;
    this.clearBarMessage();
    this.markTool();
  }

  private cardClick(e: MouseEvent): void {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!b) return;
    // (a named place's card, which may be open before the answer has come to say where it is)
    if (b.dataset.act === 'pscope') { const o = this.placeOpen; if (o?.info) { o.scope = b.dataset.scope as 'town' | 'area' | 'metro'; this.showPlace(o.info); } return; }
    if (b.dataset.act === 'placeopen') { this.openPlace(b.dataset.pin ?? ''); return; }
    if (b.dataset.act === 'pmerge') { this.d.send({ type: 'pinMerge', act: b.dataset.do as 'offer', id: b.dataset.pin ?? '', ...(b.dataset.into ? { into: b.dataset.into } : {}) }); return; }
    if (b.dataset.act === 'close' && !this.cardAt) { this.hideCard(); return; }
    if (!this.cardAt) return;
    const p = this.cardAt, l = this.cardInfo?.line;
    switch (b.dataset.act) {
      case 'more': case 'fewer':
        if (!l) break;
        this.d.tools.remote?.({ t: 'bus', route: l.id, act: b.dataset.act === 'more' ? 'add' : 'remove' });
        this.askLine(l.id, p);
        break;
      case 'shape': {
        const on = b.dataset.shape === 'shuttle';
        if (!l || on === !!l.shuttle) break;
        this.d.tools.remote?.({ t: 'bus', route: l.id, act: on ? 'shuttle' : 'loop' });
        this.askLine(l.id, p);
        break;
      }
      case 'addstop': case 'removestop': if (l) this.editStops(l, b.dataset.act === 'addstop', p); break;
      case 'discontinue': {
        if (!l || this.card.querySelector('.sw-confirm')) break;
        const m = MODES[l.mode], one = l.vehicles === 1;
        this.card.querySelector('.sw-line')!.insertAdjacentHTML('beforeend', `<div class="sw-confirm">
          <p><b>Discontinue ${esc(l.name)}?</b> ${one ? `Its ${m.one} comes` : `Its ${l.vehicles} ${m.many} come`} off the road and its ${m.stop}s go. Undo brings it back.</p>
          <div class="sw-acts"><button type="button" data-act="keep">Keep it</button><button type="button" data-act="discontinued" class="sw-yes">Discontinue</button></div></div>`);
        break;
      }
      case 'keep': this.card.querySelector('.sw-confirm')?.remove(); break;
      case 'discontinued': if (l) this.d.tools.remote?.({ t: 'bus', route: l.id, act: 'delete' }); this.hideCard(); break;
      case 'close': this.hideCard(); break;
      case 'share': {
        const url = `${location.origin}/@${spotPlace.of ? spotPlace.of(p) : `${Math.round(p.x)},${Math.round(p.y)}`},${zoomLevel(Math.min(this.d.view.zoom, 200))}z`;
        const done = () => this.d.message('Link copied: paste it anywhere to show people this spot.');
        if (navigator.share && matchMedia('(pointer: coarse)').matches) navigator.share({ title: 'One More Lane', url }).catch(() => {});
        else navigator.clipboard?.writeText(url).then(done, () => prompt('Copy this link:', url));
        break;
      }
      case 'moveroad': this.hideCard(); this.pick('move'); break;
      case 'bulldoze': this.d.tools.remote?.({ t: 'bulldoze', p }); this.hideCard(); break;
      case 'bridge': {
        const br = this.cardInfo?.bridge, style = b.dataset.style as BridgeStyle;
        if (!br || style === br.style || !Object.hasOwn(BRIDGES, style)) break;
        this.d.tools.remote?.({ t: 'restyle', seg: br.seg, style });
        this.ask(p); // (the server answers in order: the card comes back with the new type)
        break;
      }
      case 'pinname': this.pinForm(b, p, null); break;
      case 'pinrename': { const pin = this.names?.get(b.dataset.pin ?? ''); if (pin) this.pinForm(b, p, pin); break; }
      case 'pinremove': this.d.send({ type: 'pinEdit', id: b.dataset.pin ?? '', remove: true }); this.hideCard(); break;
      case 'rename': {
        const info = this.cardInfo;
        if (!info) break;
        this.card.querySelector('.sw-acts')!.insertAdjacentHTML('afterend', `<form class="sw-renameform">
          <div><input name="name" maxlength="${NAME_MAX}" value="${esc(info.usual ? info.what : '')}" placeholder="${esc(info.usual ?? info.what)}" autocomplete="off" enterkeyhint="done" aria-label="Name"><button type="submit">Save</button></div>
          <p>Everyone sees the name you give it. Leave it empty for its usual name.</p></form>`);
        b.remove();
        const f = this.card.querySelector<HTMLFormElement>('.sw-renameform')!, input = f.querySelector('input')!;
        input.addEventListener('keydown', (ev) => ev.stopPropagation()); // (typing a name isn't a keyboard shortcut)
        input.focus();
        input.select();
        f.addEventListener('submit', (ev) => {
          ev.preventDefault();
          this.d.tools.remote?.({ t: 'rename', p, name: input.value });
          this.ask(p); // (the server answers in order: the card comes back with the new name)
        });
        break;
      }
      case 'report': {
        const reported = this.names?.get(b.dataset.pin ?? '');
        this.card.querySelector('.sw-acts')!.insertAdjacentHTML('afterend', `<form class="sw-reportform">
          <p>What's wrong here? City Hall will look, and can undo it.</p>
          <div class="sw-chips">${['A hate symbol or a slur', 'Harassing someone', 'Something else'].map((c, k) => `<label><input type="radio" name="why" value="${esc(c)}"${k ? '' : ' checked'}>${esc(c)}</label>`).join('')}</div>
          <input name="note" maxlength="200" placeholder="Anything else? (optional)">
          <button type="submit">Send report</button></form>`);
        b.remove();
        const f = this.card.querySelector<HTMLFormElement>('.sw-reportform')!;
        f.addEventListener('submit', (ev) => {
          ev.preventDefault();
          const fd = new FormData(f), note = `${reported ? `The place name "${reported.name}", by ${reported.by}: ` : ''}${fd.get('why')}${fd.get('note') ? `: ${fd.get('note')}` : ''}`;
          this.d.send({ type: 'report', x: p.x, y: p.y, note });
          this.hideCard();
        });
        break;
      }
    }
  }

  private hideCard(): void {
    this.card.classList.add('hidden');
    this.root.classList.remove('card-open');
    this.cardAt = null;
    this.lineId = null;
    // (a line picked in the Transit view's list is drawn on the map for as long as its card is open, whatever the view:
    // the card closed by ×, Esc, a tap on the map or Discontinue, the line goes too. Not while its stops are being changed.)
    if (!this.stopEdit && this.d.tools.selected?.route !== undefined) {
      this.d.tools.selected = null;
      this.d.tools.selectedAt = null;
      this.d.view.invalidate();
    }
    if (this.placeOpen) {
      this.placeOpen = null;
      placeHighlight.show(null);
      this.d.view.invalidate();
    }
  }

  // ------------------------------------------------------------ you

  private toggleMenu(): void {
    const m = this.root.querySelector<HTMLElement>('.sw-menu')!;
    if (!m.classList.contains('hidden')) { m.classList.add('hidden'); return; }
    this.closePanels();
    m.innerHTML = `<p><b>${esc(this.me.name)}</b>${this.me.guest ? `<br><small>${this.unlimited ? 'Playing as a guest. Make an account to keep your name and what you build.' : 'Playing as a guest, with a smaller energy bar. Sign in or make an account for a bigger one.'}</small>` : ''}</p>
      <p><small>${this.me.players} player${this.me.players === 1 ? '' : 's'} here now.</small></p>
      ${this.me.guest ? `<form class="sw-up"><p><b>Keep what you build:</b> pick a name and a password.</p>
        <input name="name" placeholder="Name" maxlength="20" autocomplete="username"><input name="password" type="password" placeholder="Password (8 or more)" maxlength="200" autocomplete="new-password">
        <p class="sw-err" hidden></p><button type="submit">Make my account</button></form>` : ''}
      <button type="button" data-m="signout" class="${this.me.guest ? 'sw-quiet' : ''}">${this.me.guest ? 'Sign in to another account' : 'Sign out'}</button>
      <button type="button" data-m="tour" class="sw-quiet">Quick tour: roads, zones, buildings</button>
      <a href="/advanced" class="sw-adv"><b>Advanced mode</b><small>Single player, every tool, your own map. Saves to a file.</small></a>
      <p class="sw-rules">The rules: build anything, but no hate, no slurs, no harassment. You build on empty land and can bulldoze only your own work and, signed in, a guest's. Tap anything to see who made it, and report what breaks the rules.</p>`;
    m.classList.remove('hidden');
    const up = m.querySelector<HTMLFormElement>('.sw-up');
    up?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(up), err = up.querySelector<HTMLElement>('.sw-err')!;
      const why = await this.d.upgrade(String(f.get('name') ?? ''), String(f.get('password') ?? ''));
      if (why) { err.textContent = why; err.hidden = false; return; }
      m.classList.add('hidden');
      this.d.message(`Your account is made: everything you built is yours under your new name${this.unlimited ? '' : ', with a bigger energy bar'}.`);
    });
    m.querySelector('[data-m="signout"]')!.addEventListener('click', () => {
      if (this.me.guest && !confirm('Sign in to another account? What you built moves to the account you sign in to or create next.')) return;
      this.d.signOut(this.me.guest);
    });
    m.querySelector('[data-m="tour"]')!.addEventListener('click', () => { m.classList.add('hidden'); resetGoals(); new FirstSteps('shared'); });
  }
}
