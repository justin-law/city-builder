import { toolKey } from '../world/unlocks';
import { zoneWord } from '../world/growth';
import { setZone, zoneable, zoneNote, zoneOf, ZONE_DEPTH, ZONE_KEYS, ZONE_MAX, ZONES, zoneSpan, zoneStretch, type ZoneId } from '../world/zoning';
import { buildRoadGeometry, markingMaterial } from '../render/roadMesh';
import { toonMaterial } from '../render/toon';
import { PLOT as PLOT_SIZE, PLOT_CLASSES, plotsOnSharedRoads, SHARED_ROAD_LOCKED } from '../world/plots';
import { handPlacedOnly, laneNote, MIN_ROAD, roundaboutCost, type Command, type SculptMode } from '../online/commands';
import { isClick, PendingClicks, segState, type ZonePaint } from './pendingClicks';
import { dabWeight, lineVehicles, mayClearRoad, mayZone, plantBlocked, SCULPT, sculptBlocked, sculptSizes, STROKE_FULL, STROKE_MAX, STROKE_TOO_LONG } from '../online/shared';
import { strengthOf } from '../world/brush';
import * as THREE from 'three';
import { LEVEL_H, LEVEL_NAMES, MAX_LEVEL } from '../config';
import { boxBulldoze, payDowntown, wholeRoadCommand, type BoxBulldoze } from './boxBulldoze';
import { bendRoad, carryOnAt, type BendMode } from './roadBend';
import { bez, closest, cubicLength, minRadius, offsetCubic, quadToCubic, smoothstep, split, straight, tangent, type Cubic, type V2 } from '../net/geometry';
import type { RNode, RSeg } from '../net/network';
import { canStack, hasAccess, MAX_DECKS, ROAD_TYPES, roadWidth, highwaySpacing, stackError, type RoadTypeId } from '../net/roadTypes';
import { stackBlocked } from '../world/stackLinks';
import { BUILD_FAR_TEXT, BUILD_ZOOM_MAX, canBuildAt } from './buildZoom';
import { snapMove, type MoveSnap } from '../world/moveSnap';
import { applyMove, grabAt, moveText, planMove, type MoveGrab, type MovePlan } from '../world/moveRoad';
import { type Building, type BuildingKind, centreOf, handPlacedInWay, isTerminal, isUtility, KINDS, lotCorners } from '../world/buildings';
import { buildingChunk } from '../render/buildingMesh';
import { siteGhost } from '../render/construction';
import { joinChunks } from '../render/meshBuilder';
import type { World } from '../world/world';
import { INTERCHANGES, type InterchangeKind, type PlannedRamp } from '../world/interchange';
import { planConnection, type Connection } from '../world/autoInterchange'; // (connect: an experiment)
import { bridgeCost, fmt, roadCost, tunnelCost } from '../world/economy';
import { BRIDGES, BRIDGE_ORDER, type BridgeChoice } from '../net/bridges';
import { isWater, TERRAIN, waterSpans, wetShare } from '../world/water';
import { fade, FULL_SHARE, reachOf } from '../world/living';
import { modelName, sizeCost, sizesOf, type SizeId } from '../world/sizes';
import { hillHeight, HILLS } from '../world/hills';
import { FOLIAGE, FOLIAGE_KINDS, type FoliageKind } from '../world/foliage';
import { Districts } from '../world/districts';
import { CAREER } from '../world/career';
import { closesLoop, MODES, openLine, STATION_GAP, stationSite, transitRoad, vehicleWord } from '../world/trams';
import { checkMovements } from '../net/movements';
import { RAMP_RULES } from '../net/rampRules';
import type { View } from '../render/view';
import { keyPan, keyTilt, PAN_KEYS, typingIn } from './keyPan';
import { snapToRef } from './parallelSnap';
import { readoutLines, type Meet } from './roadReadout';
import { joinsRoads } from '../net/tieEnds';
import { snapToRoad, squareUp } from './squareUp';
import { FINGER_PX, fingerTarget, type TapAim } from './fingerTap';
import { edgeVelocity, mapFrame, roadPieces, type Frame } from './roadEdge';
import { roadToExtend } from './extendRoad';
import { FINGER_START, fingerPress, keepDot, tapDot } from './fingerRoad';
import { FingerGate, GRACE_MS } from './fingerZone';
import { UndergroundView } from '../render/underground';
import { pickUpLevel, roadLevelAt, stepLevel, undergroundViewOn } from './roadHeight';
import { cutSpans, roadLength, tunnelRun, tunnelSpans, whole, type TunnelSpan } from '../net/tunnelCut';
import { WheelSteps, wheelZoomFactor } from './wheelZoom';
import { inWay, junctionName, planRamps, previewRamps, type AlongResult, type Junction, type JunctionPlan, type JunctionStyle, type RampChoice } from '../online/junctions';

/** The longest road an online server builds in one go (online/commands.ts takes under 3 km): longer ones are sent in pieces. */
const ONLINE_MAX_ROAD = 2900;

/** What P says as it steps through the graphics levels (see View.graphics). */
const GRAPHICS_SAY = { high: 'Graphics: high (sharp, smooth edges)', medium: 'Graphics: medium (screen resolution)', low: 'Graphics: low (fastest: no shadows, plain scenery)' } as const;

/** Junction tools: rebuilding one as a roundabout. (Lights, priority and stops are not a tool: see net/lanes junctionControl.) */
export type JunctionTool = 'roundabout' | 'bigRoundabout';
/**
 * A draft line with its prices taken out, for a world without money: "151 m · 1 lane each way · $12k" becomes
 * "151 m · 1 lane each way"; "+ $40k to buy out 2 buildings" and "(after federal aid)" go with them.
 */
export function noMoney(text: string): string {
  const $ = String.raw`\$-?[\d.,]+[kM]?`;
  return text
    .replace(new RegExp(String.raw`\s\+\s${$}[^·]*`, 'g'), '') // " + $40k to buy out 2 buildings (...)"
    .replace(new RegExp(String.raw`,\s${$} of the price \([^)]*\)`, 'g'), '') // a bridge's share of the price
    .replace(new RegExp(String.raw`\s·\s${$}(\s\(after federal aid\))?(\sto clear)?`, 'g'), '') // " · $12k"
    .replace(new RegExp(String.raw`(,|:)\s${$}`, 'g'), '') // ", $3M" / ": ... , $80k"
    .replace(new RegExp(String.raw`\s?\(?${$}\)?`, 'g'), '') // anything left
    .replace(/\s+·\s*$/, '').trim();
}

export type ToolId = 'inspect' | 'fill' | 'dig' | 'raise' | 'lower' | 'flatten' | 'smooth' | 'plant' | 'district' | 'road' | 'interchange' | 'connect' | 'busRoute' | 'tramRoute' | 'metroLine' | 'railLine' | 'stopAdd' | 'stopRemove' | 'addLane' | 'removeLane' | 'oneWay' | 'move' | 'bulldoze' | 'subdivide' | 'zone' | 'claim' | JunctionTool | BuildingKind;
/** Add stop and Remove stop: a tap at a time on one line's stops, so they work at any zoom (see buildZoom.ts). */
const isStopTool = (t: ToolId): boolean => t === 'stopAdd' || t === 'stopRemove';
export const JUNCTION_TOOLS: Record<JunctionTool, { label: string; title: string }> = {
  roundabout: { label: 'Roundabout', title: 'Click a junction: replace it with a one-way ring. Entering traffic yields.' },
  bigRoundabout: { label: 'Large roundabout', title: 'Click a junction: a wider ring with two lanes. Drivers going further round use the inner lane; it needs more room, and buys out what is in the way.' },
};
const isJunctionTool = (t: ToolId): t is JunctionTool => t in JUNCTION_TOOLS;
/** Edge scrolling: how near the window's edge (CSS px) the mouse starts moving the map, and how fast at the very edge (px per ms, like the arrow keys). */
const EDGE = { margin: 18, speed: 0.8 };
/** One step of tilting the camera (T, Y, Alt and the wheel, the camera buttons). */
const TILT_STEP = THREE.MathUtils.degToRad(6);
/** Tools that draw or paint as the mouse is dragged (with any other, a drag moves the map). */
export const DRAG_DRAWS: ToolId[] = ['road', 'zone', 'fill', 'dig', 'raise', 'lower', 'flatten', 'smooth', 'plant', 'district'];
/** Tools that can take a box of things at once (see Tools.areaTool). */
const AREA_TOOLS: ToolId[] = ['bulldoze', 'zone'];
/** What each tool that is tapped on something is aimed at, for a finger that lands just beside it (fingerPoint). */
const TAP_AIM: Partial<Record<ToolId, TapAim>> = {
  inspect: 'thing', bulldoze: 'thing',
  roundabout: 'junction', bigRoundabout: 'junction',
  addLane: 'road', removeLane: 'road', oneWay: 'road', subdivide: 'road', busRoute: 'road', tramRoute: 'road', stopAdd: 'road', stopRemove: 'road',
};

/** A box dragged on the screen, in pixels. */
type Box = { x0: number; y0: number; x1: number; y1: number };
/** The tools painted with a round brush: land and water, hills, trees and districts. */
const isBrush = (t: ToolId) => t === 'fill' || t === 'dig' || isHillTool(t) || t === 'plant' || t === 'district';
/** How big the district brush may be. */
const DISTRICT_BRUSH = { minR: 25, maxR: 200 };
const isHillTool = (t: ToolId) => t === 'raise' || t === 'lower' || t === 'flatten' || t === 'smooth';
/** The shared world: how long the first dabs of a stroke wait before going to the server (see Tools.queueDab), in ms. */
const SCULPT_WAIT = 160;
/** A command's strength: left out at full strength, as stamps and old commands are. */
const strengthField = (k: number): { k?: number } => (k < 1 ? { k } : {});

export interface ToolEvents {
  onInfo(html: string | null): void;
  onMessage(text: string, error?: boolean): void;
  onToolChange(): void;
  /** Esc with nothing to cancel: open (or close) the menu. */
  onEscape?(): void;
  /** Zoning was painted (redraw the zone overlay). */
  onZones?(): void;
  /** Land was filled or dug (redraw the water). */
  onTerrain?(): void;
  /** Inspecting: was there a car under the click? (Its driver is followed if so.) */
  onPick?(p: V2): void;
}

/** What the bulldozer says on the ground over a tunnel, with nothing else there. */
const TUNNEL_BELOW = 'That is a tunnel, below the ground: Lower ([) takes the bulldozer underground.';
const GOOD = 0x58c4ff, BAD = 0xff5544, HILITE = 0xffe066, TUNNEL = 0xb07cff;
/** Blend a see-through material's colour but leave the picture's alpha (the ground-shadow mask, see render/shadows.ts) alone. */
function keepAlpha<M extends THREE.Material>(m: M): M {
  Object.assign(m, {
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  return m;
}
/** Touchscreens: how long a still finger is held before it shows what is there, and how far two fingers twist to turn the view. */
const HOLD_MS = 550, TWIST = 0.5;

/** Mouse & keyboard: camera control and every building tool, with live previews. */
export class Tools {
  tool: ToolId = 'inspect';
  /** The road in hand: the one picked, or the one being carried on from its open end. */
  get roadType(): RoadTypeId { return this.carried?.type ?? this.pickedRoad; }
  set roadType(t: RoadTypeId) { this.pickedRoad = t; this.carried = null; }
  private pickedRoad: RoadTypeId = 'avenue';
  /** A road carried on from its open end, and the height in hand before it took that road's (see carryOn). */
  private carried: { type: RoadTypeId; lanes: number; level: number } | null = null;
  /** Lanes the road in hand is built with. */
  private get roadLanes(): number { return this.carried?.lanes ?? ROAD_TYPES[this.roadType].lanes; }
  curve = false;
  level = 0;
  /** Only ordinary roads, one deck (the shared world: sharedShell.ts sets this). */
  oneDeck = false;
  /** Decks (X): 1 for an ordinary road, 2 or 3 for the same road stacked that many levels high from `level` up. */
  deckChoice = 1;
  /** Decks the road in hand is built with: the choice, for the kinds that can be stacked (see canStack). */
  get decks(): number {
    return canStack(this.roadType) && !this.oneDeck ? this.deckChoice : 1;
  }
  ixKind: InterchangeKind = 'diamond';
  ixFlip = false;
  /** Interchange template size ([ and ] while placing). */
  ixScale = 1;
  /** Zone the Zone tool paints ('none' clears zoning). */
  zoneType: ZoneId | 'none' = 'res-low';
  /** Which look (or brand) the building in hand will have: the preview shows it, Next style moves on. */
  style = (Math.random() * 1000) | 0;
  nextStyle(): void { this.style++; this.refresh(); }
  /** The size picked for each kind in the Build menu's drop-downs (medium unless one was picked). */
  private sizes = new Map<BuildingKind, SizeId>();
  sizeFor(kind: BuildingKind): SizeId { return this.sizes.get(kind) ?? 'medium'; }
  /** Pick the size a kind is built at, and take it up. */
  setSize(kind: BuildingKind, size: SizeId): void {
    if (!sizesOf(kind).includes(size)) return;
    this.sizes.set(kind, size);
    if (this.tool === kind) { this.refresh(); this.ev.onToolChange(); } else this.setTool(kind);
  }
  private zonePainted = 0;
  /** Radius of the Fill and Dig brushes, in metres ([ and ] change it). */
  brush = 24;
  /** What the Plant tool puts down ('clear' takes trees away, planted or wild). */
  foliage: FoliageKind | 'clear' = 'woods';
  /** Take up the Plant tool with this kind of foliage (or to clear). */
  setPlantTool(kind: FoliageKind | 'clear'): void {
    this.foliage = kind;
    this.setTool('plant');
    this.setBrush(this.brush);
  }
  /** How hard the terrain and planting brushes work: one of the steps of world/brush.ts (full strength unless picked). */
  strength = 1;
  setStrength(k: number): void {
    this.strength = strengthOf(k);
    this.ev.onToolChange();
    this.refresh();
  }
  /** Does the brush in hand come in strengths? (Water is dug or it isn't; a tree is cleared or it isn't.) */
  get hasStrength(): boolean {
    return isHillTool(this.tool) || (this.tool === 'plant' && this.foliage !== 'clear');
  }
  private lastStamp: V2 | null = null;
  /** What the stroke under way has used of SCULPT.perStroke, and whether it has run out. */
  private strokeDabs = 0;
  private strokeFull = false;
  /** The height Flatten levels to: the ground where the stroke began. */
  private levelTo = 0;
  /** The shared world sends terrain strokes as 'sculpt' commands, a run of dabs at a time (queueDab). */
  sculptBatch = false;
  private sculptQueue: { cmd: Extract<Command, { t: 'sculpt' | 'plants' }>; timer: ReturnType<typeof setTimeout> } | null = null;
  private terrainNote: { spent: number; refused: string | null; n: number } = { spent: 0, refused: null, n: 0 };
  /** Online play: edits are sent to the server as commands instead of being made here. */
  /** Is something being drawn on the map, whose places have to stay as they are? */
  busy(): boolean { return this.pts.length > 0 || !!this.drag; }
  /**
   * Is a press on the map under way: a road being pulled out, a box being dragged, the map held by a finger? Not a road
   * begun and waiting for its next click, which can wait as long as the tool is in hand (a road built leaves its end to carry on from).
   */
  pressed(): boolean { return !!this.drag || !!this.box; }
  /** The ground has been renumbered by this much (the window has moved on): what is selected is where it was. */
  shiftBy(dx: number, dy: number): void {
    if (this.moveHold) { const m = this.moveHold; m.from = { x: m.from.x - dx, y: m.from.y - dy }; m.to = { x: m.to.x - dx, y: m.to.y - dy }; this.movePlanned = null; }
    if (this.selectedAt) this.selectedAt = { x: this.selectedAt.x - dx, y: this.selectedAt.y - dy };
    if (this.mouse) this.mouse = { x: this.mouse.x - dx, y: this.mouse.y - dy };
    if (this.roadTail) this.roadTail = { ...this.roadTail, x: this.roadTail.x - dx, y: this.roadTail.y - dy };
  }
  remote: ((cmd: Command) => void) | null = null;
  /** Is what the tools make going into a blueprint, not to the server? (sharedShell.ts) */
  drafting: (() => boolean) | null = null;
  /** What has been clicked and not yet changed on the map: clicking it again sends nothing. */
  private clicks = new PendingClicks((id) => this.world.net.segs.get(id), (id) => this.world.buildings.has(id));
  /** Online: ask the server to take back this player's last edit. */
  remoteUndo: (() => void) | null = null;
  /** Why a tool (by its unlock key: world/unlocks.ts) can't be used yet, or null; set by the interface. */
  locked: ((key: string | null) => string | null) | null = null;
  /** Zoomed out past what the build tools work at (buildZoom.ts): nothing but Inspect until the map is zoomed in again. */
  farOut = false;
  /** The tool put away on zooming out, picked up again on zooming back in (unless another has been picked since). */
  private heldFar: ToolId | null = null;
  private lastZoneSent = '';
  /** The kind of road last zoned in this stroke (for the note about what will build there). */
  private zonedRoad: RoadTypeId = 'street';
  /** Why the last zoning stroke painted nothing (not your land, or not allowed this far out). */
  private zoneRefused: string | null = null;
  /** The plot under the cursor while claiming land (-1 = none). */
  hoverPlot = -1;
  /** The plot of yours that has been clicked once with the Land tool: a second click gives it up. */
  private givingUp = -1;
  /** Roads to point out (e.g. the road a corporate deal wants widened); cleared on the next click. */
  highlight: { segs: number[]; at: V2; text: string } | null = null;
  /** Bridge style for new roads over water. */
  bridge: BridgeChoice = 'auto';
  private pts: V2[] = []; // clicked points of the road being drawn
  /** A road under way with the road tool (not the C curve tool, which has its own words). */
  get drawingRoad(): boolean {
    return this.tool === 'road' && !this.curve && this.pts.length > 0;
  }
  private mouse: V2 | null = null;
  /** The Move tool: what was grabbed, where, and where it has been dragged to (see world/moveRoad.ts). */
  private moveHold: { grab: MoveGrab; from: V2; to: V2 } | null = null;
  private movePlanned: { key: string; plan: MovePlan | string } | null = null;
  private drag: { x: number; y: number; moved: boolean; button: number; touch?: boolean; /** turning and tilting the camera (freeCamera) */ orbit?: boolean } | null = null;
  private readonly preview = new THREE.Group();
  private readonly ghostMat = new THREE.MeshBasicMaterial({ color: GOOD, transparent: true, opacity: 0.45, depthTest: false });
  private keys = new Set<string>();
  /** Selected object for the inspector. */
  selected: { seg?: number; building?: number; node?: number; route?: number; district?: number; citizen?: string } | null = null;
  /** Where the inspector was last clicked (for checks around that spot). */
  selectedAt: V2 | null = null;

  constructor(private readonly world: World, private readonly view: View, private readonly ev: ToolEvents) {
    view.scene.add(this.preview);
    this.preview.renderOrder = 10;
    view.scene.add(this.underground.group);
    const el = view.renderer.domElement;
    el.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', (e) => { this.endHold(); this.endZoneFinger(); this.stopEdge(); this.touches.delete(e.pointerId); if (this.touches.size < 2) this.pinch = null; this.drag = null; this.moveHold = null; this.refresh(); });
    // The wheel zooms; with Alt held it tilts the camera (down lowers it towards street level).
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      // (a trackpad's stream of small events adds up to a notch rather than each being one: see wheelZoom.ts)
      if (e.altKey) { const n = this.tiltSteps.take(e); if (n) this.tiltView(n > 0 ? -1 : 1); }
      else { view.zoomAt(wheelZoomFactor(e, 1.15, window.innerHeight), e.clientX, e.clientY); this.refresh(); }
    }, { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => { this.keys.clear(); this.edge = null; });
    // (a hidden tab may never hear the keyup: let go of everything rather than leave the map drifting)
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.keys.clear(); });
    // (the mouse leaving the window stops edge scrolling: relatedTarget is null when it goes off the page)
    document.addEventListener('mouseout', (e) => { if (!e.relatedTarget) this.edge = null; });
  }

  /** Say why a tool can't be picked up yet, if it can't. */
  private refused(key: string | null): boolean {
    const why = this.locked?.(key) ?? null;
    if (why) this.ev.onMessage(why, true);
    return !!why;
  }

  setTool(t: ToolId): void {
    if (this.farOut && !isStopTool(t)) {
      if (t !== 'inspect') { this.ev.onMessage(`${BUILD_FAR_TEXT}.`, true); return; }
      this.heldFar = null; // (Inspect picked by hand: nothing to pick up again on zooming in)
    }
    if (this.refused(toolKey(t, { road: this.roadType, ix: this.ixKind, zone: this.zoneType }))) return;
    if (t !== this.tool) { this.areaMode = false; this.parallelRef = null; this.digging = false; }
    if (!keepDot(this.tool, t)) this.roadTail = null; // (another road type carries on from the same blue dot)
    this.dropCarried();
    this.tool = t;
    this.moveHold = null;
    this.givingUp = -1;
    this.pts = [];
    this.levelChosen = false;
    if (t !== 'road') this.curve = false;
    // (each brush has sizes of its own: a hill is wider than the smallest fill, so the tray never shows a size the tool won't use)
    if (isBrush(t)) { const lim = t === 'district' ? DISTRICT_BRUSH : isHillTool(t) ? HILLS : t === 'plant' ? FOLIAGE : TERRAIN; this.brush = Math.max(lim.minR, Math.min(lim.maxR, this.brush)); }
    // (an inspector card left open would show a road or building the new tool is not about)
    if (t !== 'inspect' && t !== 'stopAdd' && t !== 'stopRemove' && this.selected) { this.selected = null; this.ev.onInfo(null); }
    this.refresh();
    this.ev.onToolChange();
  }

  /** Online, the zoning painted and not yet back from the server, to draw meanwhile; `zonePaintVersion` goes up when it changes. */
  zonePaint(): ZonePaint[] { return this.clicks.painted(); }
  get zonePaintVersion(): number { this.clicks.prune(); return this.clicks.version; }

  setZoneTool(z: ZoneId | 'none'): void {
    if (this.refused(toolKey('zone', { zone: z }))) return;
    this.zoneType = z;
    this.setTool('zone');
  }

  /** The road side under p for the Zone tool: side 0 (both) near the centreline. */
  private zoneTarget(p: V2): { seg: RSeg; side: 1 | -1 | 0; hit: { pt: V2; t: number } } | null {
    const net = this.world.net;
    const hit = net.nearestSeg(p, 30, zoneable);
    if (!hit) return null;
    const tg = tangent(net.cubic(hit.seg), hit.t);
    const d = (p.x - hit.pt.x) * tg.y - (p.y - hit.pt.y) * tg.x; // + to the right of travel
    return { seg: hit.seg, side: Math.abs(d) < net.halfWidth(hit.seg) ? 0 : d > 0 ? 1 : -1, hit };
  }

  /** Paint zoning on the road side under p (drag to paint along roads). */
  private paintZone(p: V2): void {
    const tgt = this.zoneTarget(p);
    if (!tgt) return;
    const zone = this.zoneType === 'none' ? null : this.zoneType;
    const sides = tgt.side === 0 ? ([1, -1] as const) : ([tgt.side] as const);
    if (sides.every((s) => (zoneOf(tgt.seg, s) ?? null) === zone)) return;
    if (this.remote) {
      const span = zoneSpan(this.world.net, tgt.seg, tgt.hit.t), key = `${tgt.seg.id}:${span[0]}:${tgt.side}:${zone}`;
      if (key === this.lastZoneSent || this.clicks.zoning(key)) return;
      this.lastZoneSent = key;
      // (and drawn straight away, until the server's answer is on the map: see zonePaint)
      if (!this.drafting?.()) this.clicks.add({ kind: 'zone', key, seg: tgt.seg.id, was: segState(tgt.seg), paint: { seg: tgt.seg.id, span, side: tgt.side, zone } });
      this.remote({ t: 'zone', p, zone });
      return;
    }
    const plots = this.world.plots;
    if (plots) {
      // The frontage on each side has to be your land, and the zone one that is allowed that far from downtown.
      const net = this.world.net, tg = tangent(net.cubic(tgt.seg), tgt.hit.t), off = net.halfWidth(tgt.seg) + 15;
      for (const s of sides) {
        const q = { x: tgt.hit.pt.x + tg.y * s * off, y: tgt.hit.pt.y - tg.x * s * off };
        const err = plots.landError(q) ?? (zone ? plots.zoneError(q, zone, tgt.seg.type, this.world.zoningRules) : null) ?? plots.downtownFee(q);
        if (err) { this.zoneRefused = err; return; }
      }
    }
    const stretch = zoneStretch(this.world.net, tgt.seg, tgt.hit.t); // (a long road: only the stretch under the cursor)
    setZone(stretch, tgt.side, zone);
    for (const s of sides) this.zoneStroke.add(`${stretch.id}:${s}`);
    this.zonedRoad = tgt.seg.type;
    this.zonePainted++;
    this.ev.onZones?.();
  }

  setBrush(r: number): void {
    const lim = this.tool === 'district' ? DISTRICT_BRUSH : isHillTool(this.tool) ? HILLS : this.tool === 'plant' ? FOLIAGE : TERRAIN;
    this.brush = Math.max(lim.minR, Math.min(lim.maxR, Math.round(r / 4) * 4));
    this.ev.onToolChange();
    this.refresh();
  }

  // ------------------------------------------------------------ districts

  /** The district the District tool paints (null: it rubs districts out). */
  districtId: number | null = null;
  /** Take up the District tool, painting district `id` (null: erasing). */
  setDistrictTool(id: number | null): void {
    this.districtId = id;
    if (this.brush < DISTRICT_BRUSH.minR * 2) this.brush = 60;
    this.setTool('district');
    this.selected = id === null ? null : { district: id };
    this.refresh();
  }

  /** Paint the district in hand under p (or rub it out). */
  private paintDistrict(p: V2): void {
    const w = this.world, note = this.terrainNote, r = Math.max(DISTRICT_BRUSH.minR, Math.min(DISTRICT_BRUSH.maxR, this.brush));
    if (this.remote) { this.remote({ t: 'district', act: 'paint', id: this.districtId, p, r }); return; }
    // (in the shared region, only on your own land)
    const may = w.plots ? (cell: number) => !w.plots!.landError(Districts.centre(cell)) : undefined;
    const n = w.paintDistrict(p, r, this.districtId, may);
    if (n) { note.n += n; this.ev.onZones?.(); } else if (w.plots) note.refused = 'Districts go on your own land.';
  }

  /**
   * Fill in or dig out the disc under p (drag to keep going). A drag stamps evenly along the way from the
   * last stamp, half a brush apart, however far the pointer jumped between two moves, so the stroke has no gaps.
   */
  private paintTerrain(p: V2): void {
    const from = this.lastStamp;
    if (!from) { this.lastStamp = p; this.levelTo = hillHeight(p.x, p.y); this.strokeDabs = 0; this.strokeFull = false; if (this.spendDab()) this.stampBrush(p); return; }
    // (planting needs no overlap to look whole, and half the stamps go further towards the region's limit)
    const step = this.brush * (this.tool === 'plant' ? 1 : 0.5), len = Math.hypot(p.x - from.x, p.y - from.y);
    if (len < step) return;
    const n = Math.min(200, Math.floor(len / step)), ux = (p.x - from.x) / len, uy = (p.y - from.y) / len;
    for (let k = 1; k <= n; k++) {
      const q = { x: from.x + ux * step * k, y: from.y + uy * step * k };
      this.lastStamp = q;
      if (!this.spendDab()) return;
      this.stampBrush(q);
    }
  }

  /** May the stroke under way go one dab further? One stroke goes only so far (SCULPT.perStroke), less with a large brush. */
  private spendDab(): boolean {
    if (this.tool === 'district') return true;
    const M = this.tool === 'plant' ? SCULPT.plant.M : sculptSizes(this.tool as SculptMode).M;
    this.strokeDabs += dabWeight(this.brush, M);
    if (this.strokeDabs <= SCULPT.perStroke) return true;
    if (!this.strokeFull) { this.strokeFull = true; this.ev.onMessage(STROKE_FULL); }
    return false;
  }

  private stampBrush(p: V2): void {
    if (this.tool === 'district') { this.paintDistrict(p); return; }
    if (this.tool === 'plant') { this.paintFoliage(p); return; }
    const w = this.world, fill = this.tool === 'fill', note = this.terrainNote, hill = isHillTool(this.tool), raise = this.tool === 'raise';
    const level = this.tool === 'flatten' ? 'flat' : this.tool === 'smooth' ? 'smooth' : null, k = this.strength;
    if (this.remote && this.sculptBatch) { this.queueDab(p); return; }
    if (this.remote) { if (!level) this.remote(hill ? { t: 'hill', p, r: this.brush, raise, ...strengthField(k) } : { t: 'terrain', p, r: this.brush, fill }); return; }
    const plan = level ? w.levelPlan(p, this.brush, level, this.levelTo, k) : hill ? w.hillPlan(p, this.brush, raise, k) : w.terraformPlan(p, this.brush, fill);
    if ('error' in plan) { note.refused = plan.error; return; }
    const land = w.plots ? [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].map(([a, b]) => w.plots!.landError({ x: p.x + a * this.brush, y: p.y + b * this.brush })).find((e) => e) : null;
    const err = land ?? w.economy.trySpend(plan.cost, 'construction');
    if (err) { note.refused = err; return; }
    if (level) w.levelHill(p, this.brush, level, this.levelTo, k); else if (hill) w.shapeHill(p, this.brush, raise, k); else w.terraform(p, this.brush, fill);
    note.spent += plan.cost; note.n++;
    this.ev.onTerrain?.();
  }

  /**
   * The shared world: a dab joins the ones waiting to go to the server as one 'sculpt' command, sent when there
   * are SCULPT.maxPts of them, when the stroke ends, or a moment after the first (SCULPT_WAIT). Waiting that
   * moment means a finger that turns out to be the first of two (moving the map) has sent nothing yet. Planting
   * goes the same way, as 'plants' commands.
   */
  private queueDab(p: V2): void {
    const mode = this.tool as SculptMode, r = this.brush, plants = this.tool === 'plant', kind = this.foliage;
    const k = strengthField(plants && kind === 'clear' ? 1 : this.strength);
    const was = this.sculptQueue?.cmd;
    if (was && ((was.t === 'plants' ? !plants || was.kind !== kind : plants || was.mode !== mode) || was.r !== r || was.k !== k.k)) this.flushSculpt();
    this.sculptQueue ??= { cmd: plants ? { t: 'plants', kind, r, pts: [], ...k } : { t: 'sculpt', mode, r, pts: [], ...(mode === 'flatten' ? { h: Math.round(this.levelTo * 10) / 10 } : {}), ...k }, timer: setTimeout(() => this.flushSculpt(), SCULPT_WAIT) };
    const pts = this.sculptQueue.cmd.pts;
    pts.push({ x: Math.round(p.x), y: Math.round(p.y) });
    if (pts.length >= SCULPT.maxPts) this.flushSculpt();
  }

  /** Send the dabs waiting (see queueDab). */
  flushSculpt(): void {
    const q = this.sculptQueue;
    if (!q) return;
    clearTimeout(q.timer);
    this.sculptQueue = null;
    if (q.cmd.pts.length) this.remote?.(q.cmd);
  }

  /** Plant (or clear) the disc under p (drag to keep going). Trees take only where nothing is built. */
  private paintFoliage(p: V2): void {
    const w = this.world, note = this.terrainNote, kind = this.foliage, k = this.strength;
    if (this.remote && this.sculptBatch) { this.queueDab(p); return; }
    if (this.remote) { this.remote({ t: 'foliage', p, r: this.brush, kind, ...strengthField(k) }); return; }
    const plan = w.foliagePlan(p, this.brush, kind, k);
    if ('error' in plan) { note.refused = plan.error; return; }
    const land = w.plots ? [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].map(([a, b]) => w.plots!.landError({ x: p.x + a * this.brush, y: p.y + b * this.brush })).find((e) => e) : null;
    const err = land ?? w.economy.trySpend(plan.cost, 'construction');
    if (err) { note.refused = err; return; }
    w.plantFoliage(p, this.brush, kind, k);
    note.spent += plan.cost; note.n++;
    this.ev.onTerrain?.();
  }

  setInterchange(k: InterchangeKind): void {
    if (this.refused(toolKey('interchange', { ix: k }))) return;
    this.ixKind = k;
    this.setTool('interchange');
  }

  setRoadType(t: RoadTypeId): void {
    if (this.refused(toolKey('road', { road: t }))) return;
    this.roadType = t;
    const was = this.level;
    this.level = ROAD_TYPES[t].level;
    this.setTool('road');
    // (highways start up on a viaduct: say so, or the price and the pillars come as a surprise)
    if (this.level !== was && this.level > 0) this.ev.onMessage(`${ROAD_TYPES[t].name}s are drawn ${LEVEL_NAMES[this.level].toLowerCase()} to start with, over the roads below. [ and ] change the height.`);
  }

  /** What is under the ground, shown while a road is drawn down there. */
  private readonly underground = new UndergroundView();
  private undergroundSaid = false;
  /** The bulldozer underground (its Lower button, or [): it reaches only tunnels, and what stands over them stays. */
  digging = false;
  /** The Underground map detail: tunnels and subway lines show with any tool in hand. */
  undergroundLayer = false;

  /** Per-frame keyboard panning and tilting. */
  update(dtMs: number): void {
    this.clicks.prune(); // (every frame: an edit that came and was undone between two clicks mustn't look as if it never came)
    // (adding or taking away a line's stops is a tap at a time, not a sweep: it stays in hand however far out the map is)
    const far = !this.view.street && !canBuildAt(this.view.zoom) && !isStopTool(this.tool);
    if (far !== this.farOut) this.setFarOut(far);
    const under = undergroundViewOn(this.tool, this.level, this.digging || this.undergroundLayer) && !this.view.street;
    if (under && this.tool === 'road' && !this.undergroundSaid) { this.undergroundSaid = true; this.ev.onMessage('Underground view: tunnels and subway lines show through the ground. Change the height to come back up.'); }
    // (a road or the bulldozer in hand at ground level: what is below shows faintly, so that its open ends can be found)
    const faint = !under && !this.view.street && !far && (this.tool === 'road' || this.tool === 'bulldoze');
    this.underground.frame(under || faint, this.world, this.view, faint);
    const { dx, dy } = keyPan(this.keys, dtMs);
    if (dx || dy) this.view.pan(dx, dy);
    // (held F / R, J / K: the same eased tilt as the buttons and Alt wheel, within the same limits; at a limit, say so once per hold)
    const tilt = keyTilt(this.keys, dtMs);
    if (!tilt) this.tiltStuck = false;
    else if (this.view.tilt(tilt)) this.tiltStuck = false;
    else if (!this.tiltStuck) { this.tiltStuck = true; this.tiltLimit(tilt < 0 ? -1 : 1); }
    // Edge scrolling: a mouse resting near the edge of the window moves the map that way, faster the closer it is.
    const m = this.edge;
    if (m && !this.drag && document.hasFocus()) {
      const r = this.view.renderer.domElement.getBoundingClientRect(), E = EDGE.margin;
      const push = (v: number, lo: number, hi: number) => (v < lo + E ? (lo + E - v) / E : v > hi - E ? -(v - (hi - E)) / E : 0);
      const ex = push(m.x, r.left, r.right), ey = push(m.y, r.top, r.bottom);
      if (ex || ey) this.view.pan(Math.max(-1, Math.min(1, ex)) * dtMs * EDGE.speed, Math.max(-1, Math.min(1, ey)) * dtMs * EDGE.speed);
    }
    this.placeReadout(); // (the map may have moved under the road being drawn)
  }

  /** The road being drawn's length, heading and angles (roadReadout.ts), and where on the map its label goes. */
  private readout: { end: V2; mid: V2; h: number; text: string } | null = null;
  private readoutEl: HTMLDivElement | null = null;
  /** The label's size, measured when its text changes (not every frame), and where it was last put. */
  private readoutBox = { w: 0, h: 0, x: NaN, y: NaN };
  private readonly coarse = globalThis.matchMedia?.('(pointer: coarse)');
  private readonly readoutV = new THREE.Vector3();

  /** What the road being drawn meets at p: the open end it carries on, or the road it starts or ends on. */
  private meetAt(p: V2): Meet | null {
    const net = this.world.net, n = net.nearestNode(p, 0.5), at = n ? net.segsAt(n.id) : [];
    if (n && at.length === 1) {
      const s = at[0], c = net.cubic(s), t = s.a === n.id ? tangent(c, 0) : tangent(c, 1);
      return { dir: s.a === n.id ? { x: -t.x, y: -t.y } : t, name: ROAD_TYPES[s.type].name.toLowerCase(), carries: true };
    }
    const hit = net.nearestSeg(p, 1.5);
    return hit ? { dir: tangent(net.cubic(hit.seg), hit.t), name: ROAD_TYPES[hit.seg.type].name.toLowerCase() } : null;
  }

  /** Set the label for the road c being drawn. */
  private setReadout(c: Cubic): void {
    const len = cubicLength(c);
    this.readout = len >= 1 ? {
      end: c.p3, mid: bez(c, 0.5), h: Math.max(0, this.level) * LEVEL_H,
      text: readoutLines(len, tangent(c, 0), tangent(c, 1), { x: c.p3.x - c.p0.x, y: c.p3.y - c.p0.y }, this.meetAt(c.p0), this.meetAt(c.p3)).join('\n'),
    } : null;
    if (!this.readout && !this.readoutEl) return;
    if (!this.readoutEl) {
      this.readoutEl = document.createElement('div');
      this.readoutEl.id = 'roadReadout';
      document.body.appendChild(this.readoutEl);
    }
    const el = this.readoutEl, text = this.readout?.text ?? '';
    if (el.textContent !== text) {
      el.textContent = text;
      this.readoutBox.w = el.offsetWidth; this.readoutBox.h = el.offsetHeight;
    }
    this.placeReadout();
  }

  /**
   * Put the label beside the road being drawn: off the cursor's lower right with a mouse, above the middle of the
   * road on a touchscreen (where the finger, at its end, does not cover it); always on the screen.
   */
  private placeReadout(): void {
    const el = this.readoutEl, r = this.readout, box = this.readoutBox;
    if (!el) return;
    const show = !!r && this.tool === 'road' && this.pts.length > 0 && !this.farOut && !this.view.street;
    if (!show) { if (el.style.display !== 'none') el.style.display = 'none'; box.x = NaN; return; }
    const touch = !!this.coarse?.matches, q = touch ? r!.mid : r!.end;
    const v = this.readoutV.set(q.x, r!.h, -q.y).project(this.view.camera), rc = this.view.renderer.domElement.getBoundingClientRect();
    const sx = rc.left + ((v.x + 1) / 2) * rc.width, sy = rc.top + ((1 - v.y) / 2) * rc.height;
    const x0 = touch ? sx - box.w / 2 : sx + 22, y0 = touch ? sy - box.h - 56 : sy + 22;
    const x = Math.round(Math.max(8, Math.min(innerWidth - box.w - 8, x0))), y = Math.round(Math.max(8, Math.min(innerHeight - box.h - 8, y0)));
    if (el.style.display !== 'block') el.style.display = 'block';
    if (x === box.x && y === box.y) return;
    box.x = x; box.y = y;
    el.style.transform = `translate(${x}px, ${y}px)`;
  }

  /** Has the held tilt key already been told the camera is at its limit? */
  private tiltStuck = false;

  /** Where a mouse is resting over the map (for edge scrolling), or null: off the window, over a panel, or not a mouse. */
  private edge: { x: number; y: number } | null = null;

  // ------------------------------------------------------------ pointer

  /**
   * Touchscreens, with a tool in hand: in 'build' a finger uses the tool (press, slide to aim with the
   * preview and price under the finger, lift to place; the painting tools paint as it slides); in 'move'
   * a finger moves the map and nothing is built. Two fingers always move and zoom.
   */
  touchMode: 'build' | 'move' = 'build';
  /** Has a finger ever touched the map? (The Build / Move switch appears once one has.) */
  touched = false;

  setTouchMode(m: 'build' | 'move'): void {
    this.touchMode = m;
    this.ev.onToolChange();
    this.refresh();
  }

  /**
   * Aiming: in Move mode with a tool in hand, the tool points at the crosshair in the middle of the
   * screen. Dragging the map moves the ground under it, the preview and price follow, and Place builds there.
   */
  get aiming(): boolean {
    return this.touchMode === 'move' && this.tool !== 'inspect' && (this.touched || window.innerWidth <= 720);
  }

  /** Where the crosshair is on the screen: the middle of the map that the interface leaves showing. */
  aimPoint(): { x: number; y: number } {
    const r = this.view.renderer.domElement.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height * 0.44 };
  }

  /** A stroke of zoning is over: commit it as one undo step and say what will build there (or why nothing was zoned). */
  private endZoneStroke(): void {
    if (this.zonePainted) {
      this.world.commit();
      // What stood there already stays: say so, or it looks as if the new zoning did nothing.
      const g = this.world.growth;
      let old = 0, homes = 0;
      for (const b of this.world.buildings.values()) if (b.access && this.zoneStroke.has(`${b.access.seg}:${b.access.side}`) && g.misfit(b)) { old++; homes += b.households ? 1 : 0; }
      const zone = this.zoneType === 'none' ? null : this.zoneType;
      const note = zone ? zoneNote(zone, this.zonedRoad, this.world.zoningRules) : 'Zoning cleared.';
      this.ev.onMessage(zone && old
        ? `${note} ${old} ${homes === old ? (old === 1 ? 'home' : 'homes') : old === 1 ? 'building' : 'buildings'} already stand${old === 1 ? 's' : ''} on it: developers buy them out when the city wants more ${zoneWord(zone)}, or bulldoze them to start sooner.`
        : note);
    } else if (this.zoneRefused) this.ev.onMessage(this.zoneRefused, true);
    this.zonePainted = 0;
    this.zoneRefused = null;
    this.zoneStroke.clear();
  }
  /** The frontage this stroke of zoning covered ("seg:side"), to find what already stands on it. */
  private zoneStroke = new Set<string>();

  /** A stroke of filling or digging is over: one undo step, and the bill. */
  private endTerrainStroke(): void {
    this.flushSculpt();
    const note = this.terrainNote;
    if (note.n) {
      this.world.commit();
      if (this.tool === 'district') {
        this.world.commit();
        const d = this.districtId === null ? null : this.world.districts.get(this.districtId);
        this.ev.onMessage(d ? `${d.name}: ${this.world.districts.cellsOf(d.id).length * 0.25} hectares.` : 'District rubbed out there.');
        this.terrainNote = { spent: 0, refused: null, n: 0 };
        return;
      }
      const planted = this.foliage === 'clear' ? 'Trees cleared' : `${FOLIAGE_KINDS.find((f) => f.id === this.foliage)?.name ?? 'Trees'} planted`;
      const did = { fill: 'Land filled in', dig: 'Water dug out', raise: 'Ground raised', lower: 'Ground lowered', flatten: 'Ground flattened', smooth: 'Ground smoothed', plant: planted } as Record<string, string>;
      this.ev.onMessage(`${did[this.tool] ?? 'Done'} for $${fmt(note.spent)}.${this.strokeFull ? ` ${STROKE_FULL}` : this.tool === 'raise' ? ' Click again to build it higher.' : ''}`);
    } else if (note.refused) this.ev.onMessage(note.refused, true);
    this.terrainNote = { spent: 0, refused: null, n: 0 };
  }

  /** Use the tool at the crosshair (the Place button). */
  placeAtAim(): void {
    const a = this.aimPoint();
    const p = this.pickWorld(a.x, a.y);
    if (!p) return;
    if (this.tool === 'zone') {
      this.zonePainted = 0; this.zoneRefused = null; this.lastZoneSent = '';
      this.paintZone(p);
      this.endZoneStroke();
    } else if (isBrush(this.tool)) {
      this.terrainNote = { spent: 0, refused: null, n: 0 };
      this.lastStamp = null;
      this.paintTerrain(p);
      this.endTerrainStroke();
    } else this.click(p);
    this.refresh();
  }

  // ------------------------------------------------------------ a box of things at once

  /** Use the tool on everything in a box dragged on the screen (Shift and drag, or the Area switch): bulldoze, zone, junction controls. */
  get areaTool(): boolean {
    return AREA_TOOLS.includes(this.tool);
  }
  /** The Area switch: a drag draws a box instead of panning or painting (for fingers, and for anyone without Shift). */
  areaMode = false;
  setAreaMode(on: boolean): void {
    this.areaMode = on;
    this.ev.onToolChange();
  }
  /** The box being dragged, in screen pixels. */
  private box: Box | null = null;
  private boxEl: HTMLDivElement | null = null;

  private drawBox(): void {
    const b = this.box;
    if (!this.boxEl) {
      this.boxEl = document.createElement('div');
      this.boxEl.id = 'areaBox';
      document.body.appendChild(this.boxEl);
    }
    const el = this.boxEl;
    el.style.display = b ? 'block' : 'none';
    if (!b) return;
    el.classList.toggle('bad', this.tool === 'bulldoze');
    Object.assign(el.style, { left: `${Math.min(b.x0, b.x1)}px`, top: `${Math.min(b.y0, b.y1)}px`, width: `${Math.abs(b.x1 - b.x0)}px`, height: `${Math.abs(b.y1 - b.y0)}px` });
  }

  /** Is a point on the map (at height h) inside the box, as seen on the screen? */
  private inBox(b: Box, p: V2, h = 0): boolean {
    const v = new THREE.Vector3(p.x, h, -p.y).project(this.view.camera), r = this.view.renderer.domElement.getBoundingClientRect();
    const x = r.left + ((v.x + 1) / 2) * r.width, y = r.top + ((1 - v.y) / 2) * r.height;
    return x >= Math.min(b.x0, b.x1) && x <= Math.max(b.x0, b.x1) && y >= Math.min(b.y0, b.y1) && y <= Math.max(b.y0, b.y1);
  }

  /**
   * The zoning a box would paint: every stretch of road (a short road whole, a long one ZONE_MAX at a time, as a
   * stroke zones it) whose middle is in the box, with the sides that would change. Online, only the sides this
   * player may zone (shared.ts mayZone): the rest would only be refused.
   */
  private zoneBoxTargets(b: Box): { seg: RSeg; span: [number, number]; p: V2; sides: (1 | -1)[] }[] {
    const net = this.world.net, zone = this.zoneType === 'none' ? null : this.zoneType, out: ReturnType<Tools['zoneBoxTargets']> = [];
    const who = this.remote && this.sculptBatch ? this.player?.() ?? this.world.plots?.me ?? null : null; // (the shared world's rules)
    for (const s of net.segs.values()) {
      if (!zoneable(s)) continue;
      const n = Math.max(1, Math.round(cubicLength(net.cubic(s)) / ZONE_MAX));
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n, span = zoneSpan(net, s, t), mid = (span[0] + span[1]) / 2, p = net.pointAt(s, mid);
        if (!this.inBox(b, p, net.levelAt(s, mid) * LEVEL_H)) continue;
        const sides = ([1, -1] as const).filter((side) => (zoneOf(s, side) ?? null) !== zone && (who === null || mayZone(this.world, s, side, who, zone)));
        if (sides.length) out.push({ seg: s, span, p, sides });
      }
    }
    return out;
  }

  /**
   * What the tool in hand would take in the box: buildings (by their middle), roads (whole, both ends inside), junctions.
   * The bulldozer's is the one answer for both the box lit while dragging and what goes when it is let go (boxBulldoze.ts):
   * what would only be refused is left out (`refused` says why), so that what is lit is exactly what goes.
   */
  private areaTargets(b: Box): BoxBulldoze & { nodes: RNode[] } {
    const net = this.world.net;
    this.view.camera.updateMatrixWorld(); // (as the screen shows it, even before the next frame is drawn)
    if (this.tool === 'bulldoze') return { ...boxBulldoze(this.world, (p, h) => this.inBox(b, p, h), { shared: this.sharedWho(), lockedAt: this.lockedAt }), nodes: [] };
    return { buildings: [], segs: [], refused: [], nodes: [...net.nodes.values()].filter((n) => net.segsAt(n.id).length >= 3 && !net.segsAt(n.id).some((s) => s.type === 'ring') && this.inBox(b, n, Math.max(0, n.level) * LEVEL_H)) };
  }

  /** In the shared world, who is playing (whose rules a preview goes by); elsewhere null. */
  private sharedWho(): string | null {
    return this.remote && this.sculptBatch ? this.player?.() ?? this.world.plots?.me ?? '' : null;
  }

  /** The shared world: why a metro keeps this player from building at p, or null (sharedShell.ts sets it from the plane's metros). */
  lockedAt: ((p: V2) => string | null) | null = null;

  private previewArea(b: Box): void {
    const net = this.world.net;
    if (this.tool === 'zone') { // (each side that would change, as far back as a lot goes)
      this.view.camera.updateMatrixWorld();
      const color = this.zoneType === 'none' ? BAD : parseInt(ZONES[this.zoneType].color.slice(1), 16);
      for (const z of this.zoneBoxTargets(b)) {
        const c = net.cubic(z.seg), hw = net.halfWidth(z.seg);
        for (const side of z.sides) this.ribbon(offsetCubic(c, side * (hw + 2.2 + ZONE_DEPTH / 2)), ZONE_DEPTH, 0, color, z.seg, z.span);
      }
      return;
    }
    if (this.digging) {
      for (const z of this.boxTunnels(b)) this.ribbon(net.cubic(z.seg), net.halfWidth(z.seg) * 2 + 2, 0, BAD, undefined, [z.t0, z.t1]);
      return;
    }
    const t = this.areaTargets(b);
    const color = this.tool === 'bulldoze' ? BAD : HILITE;
    for (const x of t.buildings) this.lot(x, color);
    for (const s of t.segs) this.ribbon(net.cubic(s), net.halfWidth(s) * 2 + 2, 0, color, s);
    for (const n of t.nodes) this.marker(n, Math.max(0, n.level) * LEVEL_H, color, 12);
  }

  private applyArea(b: Box): void {
    if (this.tool === 'zone') {
      // Every stretch of every road in the box, as if painted along (each one checked like a stroke would be):
      // on the road for both sides, or just off it for one.
      this.view.camera.updateMatrixWorld();
      const net = this.world.net, targets = this.zoneBoxTargets(b);
      this.zonePainted = 0; this.zoneRefused = null; this.lastZoneSent = '';
      for (const z of targets) {
        if (z.sides.length === 2) { this.paintZone(z.p); continue; }
        const tg = tangent(net.cubic(z.seg), (z.span[0] + z.span[1]) / 2), off = (net.halfWidth(z.seg) + 3) * z.sides[0];
        this.paintZone({ x: z.p.x + tg.y * off, y: z.p.y - tg.x * off });
      }
      if (this.remote) this.ev.onMessage(targets.length ? `Zoning ${targets.length} stretch${targets.length === 1 ? '' : 'es'} of road.` : 'Nothing in the box you can zone: drag it over your own streets, or empty sides of the roads the map started with.', !targets.length);
      else if (!targets.length) this.ev.onMessage('No roads in the box to zone (or they are zoned that way already).', true);
      this.endZoneStroke();
      return;
    }
    if (this.digging) { this.digBox(b); return; }
    // Bulldoze: everything lit in the box (areaTargets: the same answer the preview drew), and nothing else.
    const t = this.areaTargets(b), w = this.world, net = w.net, { buildings, segs, refused } = t;
    if (!buildings.length && !segs.length) { this.ev.onMessage(refused[0] ?? 'Nothing in the box to bulldoze.', true); return; }
    // Online, the server takes each piece in turn (and checks each): each road named by its ends, to go whole, as lit
    // (a click's point would take only a stretch of a long road, or the road nearest it: a ramp or a deck over it).
    if (this.remote) {
      for (const x of buildings) this.sendClearBuilding(x, centreOf(x), this.remote);
      for (const s of segs) this.sendClearWhole(s, this.remote);
      return;
    }
    const price = this.clearCost(buildings);
    const err = buildings.length ? this.clearAndPay(buildings) : null;
    if (err) { this.ev.onMessage(err, true); return; }
    payDowntown(w, t); // (downtown's influence, paid now that it has all gone: boxBulldoze lit only as much as there is to pay with)
    let metres = 0;
    for (const s of segs) { metres += cubicLength(net.cubic(s)); net.removeSeg(s.id); }
    w.commit();
    const parts = [buildings.length ? `${buildings.length} building${buildings.length === 1 ? '' : 's'} ${price ? `cleared for $${fmt(price)}` : 'cleared (free: the city built them)'}` : '', segs.length ? `${Math.round(metres).toLocaleString()} m of road` : ''].filter(Boolean);
    this.ev.onMessage(`Bulldozed: ${parts.join(' and ')}.${refused.length ? ` Some was left: ${refused[0]}` : ''}`);
  }

  /** The box on the map, as the screen shows it: its corners on the ground. */
  private boxOutline(b: Box): V2[] | null {
    const c = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].map(([x, y]) => this.view.pick(x, y, 0));
    return c.every((q) => q) ? c as V2[] : null;
  }

  /** May the bulldozer underground take this piece of tunnel? In single player, any. Online the server decides: this only says what it would. */
  private readonly mayDig = (s: RSeg): boolean => !this.remote || mayClearRoad(this.world, s.owner, this.player?.() ?? this.world.plots?.me ?? '');

  /** The parts of tunnels the bulldozer underground would take in a box. */
  private boxTunnels(b: Box): TunnelSpan[] {
    this.view.camera.updateMatrixWorld();
    const poly = this.boxOutline(b);
    return poly ? tunnelSpans(this.world.net, poly, this.mayDig) : [];
  }

  /** The tunnel a tap at p means: wide of it by a finger's width, as a tunnel is only a line on the map from further out. */
  private tunnelAt(p: V2): { seg: RSeg; pt: V2 } | null {
    // (your own first, where another runs in the same place)
    const r = Math.max(4, this.metresPerPx(FINGER_PX)), net = this.world.net;
    return net.nearestSeg(p, r, (s) => !!s.tunnel && this.mayDig(s)) ?? net.nearestSeg(p, r, (s) => !!s.tunnel);
  }

  private digBox(b: Box): void {
    const spans = this.boxTunnels(b), poly = this.boxOutline(b);
    if (!spans.length || !poly) { this.ev.onMessage('No tunnel of yours in the box.', true); return; }
    if (this.remote) {
      this.remote({ t: 'bulldoze', under: true, area: poly, p: { x: poly.reduce((m, q) => m + q.x, 0) / poly.length, y: poly.reduce((m, q) => m + q.y, 0) / poly.length } });
      return;
    }
    this.digSpans(spans);
  }

  /** Single player: take these parts of tunnels away. */
  private digSpans(spans: TunnelSpan[]): void {
    const w = this.world, plots = w.plots, err = plots ? spans.map((s) => plots.landError(bez(w.net.cubic(s.seg), (s.t0 + s.t1) / 2))).find((e) => e) : null;
    if (err) { this.ev.onMessage(err, true); return; }
    const len = roadLength(w.net, spans);
    cutSpans(w.net, spans);
    w.commit();
    this.ev.onMessage(`${Math.round(len).toLocaleString()} m of tunnel removed.`);
  }

  /** Fingers on the map (touchscreens): one moves or acts, two move and zoom. */
  private touches = new Map<number, { x: number; y: number }>();
  private pinch: { d: number; cx: number; cy: number; a: number } | null = null;
  private readonly tiltSteps = new WheelSteps();
  /**
   * The shared world's map-app camera: two fingers twist the view round freely and, dragged up or down
   * together, tilt it; a right-drag (or Ctrl and drag) turns and tilts it with a mouse. Elsewhere twisting turns
   * a quarter at a time and a right-drag moves the map.
   */
  freeCamera = false;
  /** Two fingers on the map: not yet known whether they tilt or pinch, twist and move (see twoFingers). */
  private gesture: { mode: 'new' | 'tilt' | 'free'; cx: number; cy: number; d: number; a: number } | null = null;
  /** How far two fingers have twisted since the view last turned (radians): a quarter turn once it passes TWIST. */
  private twist = 0;
  /** A finger held still on the map: after HOLD_MS it shows what is there, whatever tool is in hand. */
  private hold: { timer: number; x: number; y: number } | null = null;

  private endHold(): void {
    if (this.hold) clearTimeout(this.hold.timer);
    this.hold = null;
  }

  /** Two fingers: pinch to zoom, drag both to move. Returns true while it has the gesture. */
  private twoFingers(e: PointerEvent, phase: 'down' | 'move' | 'up'): boolean {
    if (e.pointerType !== 'touch') return false;
    if (phase === 'up') {
      this.touches.delete(e.pointerId);
      if (this.pinch && this.touches.size < 2) { this.pinch = null; this.gesture = null; this.drag = null; return true; } // the finger left behind doesn't click
      return false;
    }
    if (phase === 'down' && e.target !== this.view.renderer.domElement) return false;
    if (phase === 'move' && !this.touches.has(e.pointerId)) return false;
    this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.touches.size < 2) return false;
    const [a, b] = [...this.touches.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, ang = Math.atan2(b.y - a.y, b.x - a.x);
    if (this.pinch && this.freeCamera) {
      // Which gesture: both fingers going up or down together, the same distance apart, tilt; anything else moves, zooms and turns.
      const g = (this.gesture ??= { mode: 'new', cx, cy, d, a: ang });
      if (g.mode === 'new') {
        const dx = cx - g.cx, dy = cy - g.cy, dd = Math.abs(d - g.d);
        let da = Math.abs(ang - g.a); if (da > Math.PI) da = 2 * Math.PI - da;
        if (Math.hypot(dx, dy) > 10 || dd > 10 || da > 0.08) g.mode = Math.abs(dy) > 2 * Math.abs(dx) && dd < Math.abs(dy) * 0.5 && da < 0.1 ? 'tilt' : 'free';
      }
      if (g.mode === 'tilt') this.view.tiltNow((cy - this.pinch.cy) * 0.006);
      else if (g.mode === 'free') {
        this.view.pan(cx - this.pinch.cx, cy - this.pinch.cy);
        this.view.zoomAt(this.pinch.d / d, cx, cy);
        let da = ang - this.pinch.a;
        if (da > Math.PI) da -= 2 * Math.PI; else if (da < -Math.PI) da += 2 * Math.PI;
        this.view.turnNow(da);
      }
      this.refresh();
    } else if (this.pinch) {
      this.view.pan(cx - this.pinch.cx, cy - this.pinch.cy);
      this.view.zoomAt(this.pinch.d / d, cx, cy);
      // Twisting turns the view a quarter at a time (the city is drawn for four angles), the way the fingers turn.
      let da = ang - this.pinch.a;
      if (da > Math.PI) da -= 2 * Math.PI; else if (da < -Math.PI) da += 2 * Math.PI;
      this.twist += da;
      if (Math.abs(this.twist) > TWIST) { this.view.rotate(Math.sign(this.twist) * Math.PI / 2); this.twist = 0; }
      this.refresh();
    } else { // a second finger arrived:
      this.moveHold = null; // (a road being dragged stays where it was)
      // whatever the first was doing (a stroke of zoning, a road point, a press and hold, a box) is off
      if (this.box) { this.box = null; this.drawBox(); }
      // (a road the first finger had begun: not drawn, but its start stays marked to carry on from once the map has moved)
      if (this.roadDrag && this.pts.length) this.roadTail = { ...this.pts[0] };
      if (this.roadFrom || this.roadDrag) { this.roadFrom = null; this.roadDrag = false; if (!this.curve) this.pts = []; }
      this.stopEdge();
      if (this.drag) this.drag.moved = true;
      // (zoning: what the first finger held back is dropped, it was the hand moving the map; a stroke it had been
      // painting a while was meant, and ends here as one undo step)
      if (this.zoneFinger) { this.zoneFinger.gate.second(); this.endZoneFinger(); }
      if (this.tool === 'zone') this.endZoneStroke(); else this.zonePainted = 0;
      if (this.sculptQueue) { clearTimeout(this.sculptQueue.timer); this.sculptQueue = null; } // (nor the dabs it had begun: see queueDab)
      this.twist = 0;
      this.gesture = null;
      this.endHold();
    }
    this.pinch = { d, cx, cy, a: ang };
    return true;
  }

  /**
   * A finger held still: show what is under it, and let the lift that follows do nothing (it is not a tap,
   * so no road point, no building, no zoning). The tool stays in hand.
   */
  private held(x: number, y: number): void {
    this.hold = null;
    if (!this.drag || this.drag.moved || this.touches.size > 1) return;
    const p = this.pickWorld(x, y);
    if (!p) return;
    this.drag.moved = true;
    this.roadFrom = null;
    this.zonePainted = 0;
    this.inspectAt(p);
    if (!this.selected) this.ev.onMessage('Nothing here to inspect.');
    navigator.vibrate?.(15);
    this.refresh();
  }

  /** A bus, tram, subway or railway tool in hand. */
  private get lineTool(): boolean {
    return this.tool === 'busRoute' || this.tool === 'tramRoute' || this.tool === 'metroLine' || this.tool === 'railLine';
  }

  /** A transit line under way with two stops or more, which Finish (or a tap on its first stop again) opens. */
  get lineReady(): boolean {
    return this.lineTool && this.pts.length >= 2;
  }

  /** Open the line under way, as a tap on its first stop again does, without having to find that stop on the map. */
  finishLine(): void {
    if (this.lineReady) this.click(this.pts[0]);
    this.refresh();
  }

  /** Take back the last stop of a line under way (nothing is built until it opens). False if there is none to take back. */
  undoLineStop(): boolean {
    if (!this.lineTool || !this.pts.length) return false;
    this.pts.pop();
    this.refresh();
    return true;
  }

  /**
   * The map has been zoomed out past what the build tools work at (or back in): put the tool in hand away (anything
   * being drawn with it is dropped), and pick it up again on coming back in if no other has been picked meanwhile.
   */
  private setFarOut(far: boolean): void {
    if (far) {
      const was = this.tool;
      if (this.box) { this.box = null; this.drawBox(); }
      if (was !== 'inspect') this.setTool('inspect');
      this.heldFar = was !== 'inspect' ? was : null;
      this.farOut = true;
    } else {
      this.farOut = false;
      const back = this.heldFar;
      this.heldFar = null;
      if (back && this.tool === 'inspect') this.setTool(back);
    }
    document.body.classList.toggle('build-far', far);
    this.ev.onToolChange();
  }

  /** Stop what is in hand: the road being drawn, or else the tool (what Esc and right-click do). */
  cancel(): void {
    this.parallelRef = null;
    if (this.moveHold) { this.moveHold = null; this.refresh(); return; }
    this.dropCarried();
    if (this.pts.length) this.pts = [];
    else if (this.tool !== 'inspect') this.setTool('inspect');
    this.refresh();
  }

  /** Put the tool down altogether, with whatever is being drawn or dragged (off to the globe: nothing to pick up again on coming back down). */
  putDown(): void {
    this.heldFar = null;
    this.parallelRef = null;
    this.roadFrom = null;
    this.roadDrag = false;
    this.roadTail = null;
    if (this.box) { this.box = null; this.drawBox(); }
    if (this.tool !== 'inspect') this.setTool('inspect');
    else { this.dropCarried(); this.pts = []; }
    this.refresh();
  }

  // ------------------------------------------------------------ connect (an experiment: see world/autoInterchange.ts)

  private connectMemo: { key: string; value: Connection | string } | null = null;
  /** Lanes on the ramps the Interchange and Connect tools build (L). */
  rampLanes: 1 | 2 = 1;
  /**
   * One-way (O): a highway is drawn as one carriageway, any other road with all its lanes one way, traffic going
   * the way it is drawn. (Ramps and roundabouts are one-way anyway.)
   */
  oneSide = false;

  setRampLanes(n: 1 | 2): void {
    this.rampLanes = n;
    this.connectMemo = null;
    this.ev.onToolChange();
    this.ev.onMessage(n === 2 ? 'Two-lane ramps: they carry about twice as many cars' : 'One-lane ramps');
    this.refresh();
  }

  toggleOneSide(): void {
    this.oneSide = !this.oneSide;
    this.pts = this.pts.slice(0, 1);
    this.ev.onToolChange();
    const hw = this.roadType === 'highway';
    this.ev.onMessage(this.oneSide ? (hw ? 'One-way: draws a single carriageway, traffic going the way you draw. Start or finish on a carriageway end to join it.' : 'One-way: every lane goes the way you draw it. Give it a way in and a way out.') : hw ? 'Both sides: draws the whole highway' : 'Two-way');
    this.refresh();
  }
  /** The ramps that would join the roads picked so far (`pts`), or why there are none. */
  connection(): Connection | string {
    const key = `${this.world.net.version}|${this.pts.map((p) => `${p.x},${p.y}`).join()}|${this.ixFlip}|${this.ixScale}|${this.rampLanes}`;
    if (this.connectMemo?.key !== key) this.connectMemo = { key, value: planConnection(this.world.net, this.pts, this.ixFlip, this.ixScale, this.rampLanes) };
    return this.connectMemo.value;
  }

  /** Take up the Connect tool with this highway already picked (the inspector's button). */
  connectFrom(seg: number): void {
    const s = this.world.net.segs.get(seg);
    if (!s) return;
    this.setTool('connect');
    if (this.tool !== 'connect') return; // (locked: setTool said why)
    this.pickForConnection(this.world.net.pointAt(s, 0.5));
  }

  private pickForConnection(p: V2): void {
    const hit = this.world.net.nearestSeg(p, 30, (s) => s.type !== 'ramp' && s.type !== 'ring');
    if (!hit) { this.ev.onMessage('Click a highway, or a road to connect to it', true); return; }
    this.pts.push(hit.pt);
    const c = this.connection();
    this.ev.onMessage(typeof c === 'string' ? c : `${c.plan.ramps.length} ramps planned. Pick more roads, or Build (Enter).`);
    this.ev.onToolChange();
  }

  /** Build what the Connect tool has planned. */
  buildConnection(): void {
    const w = this.world, c = this.connection();
    if (typeof c === 'string') { this.ev.onMessage(c, true); return; }
    if (this.remote) this.remote({ t: 'connect', picks: this.pts, loops: this.ixFlip, scale: this.ixScale, lanes: this.rampLanes });
    else {
      const X = c.plan.site.X, land = w.plots ? w.plots.landError(X) ?? w.plots.downtownFee(X) : null;
      if (land) { this.ev.onMessage(land, true); return; }
      const problem = w.interchangeProblem(c.plan, false);
      if (problem) { this.ev.onMessage(problem, true); return; }
      const price = w.interchangePrice(c.plan);
      const err = this.condemnAndPay(price.victims, price.build, true, false);
      if (err) { this.ev.onMessage(err, true); return; }
      w.buildInterchange(c.plan, false);
      w.commit();
      this.ev.onMessage(`${c.plan.ramps.length} ramps built for $${fmt(price.build)}${c.note ? `, ${c.note}` : ''}${c.skipped.length ? `. Left out: ${c.skipped.join('; ')}` : ''}.`);
    }
    this.pts = [];
    this.ev.onToolChange();
    this.refresh();
  }

  // ------------------------------------------------------------ editing a bus route

  /** The route whose stops the Add stop and Remove stop tools change. */
  editRoute = -1;
  /** `say`: tell the player how (the shared world's tool bar says it itself). */
  setStopTool(route: number, add: boolean, say = true): void {
    this.editRoute = route;
    this.setTool(add ? 'stopAdd' : 'stopRemove');
    // (picked from far out, e.g. after the whole line was framed: in as far as the build tools work, so a street or a stop can be hit)
    if (this.tool === (add ? 'stopAdd' : 'stopRemove') && !this.view.street && !canBuildAt(this.view.zoom)) {
      this.view.zoom = BUILD_ZOOM_MAX;
      this.view.updateCamera();
      this.view.invalidate();
    }
    if (say) this.ev.onMessage(add ? 'Click a road to add a stop there. Esc when done.' : 'Click a stop to remove it. Esc when done.');
  }

  private editStop(p: V2): void {
    const w = this.world, r = w.routes.find((x) => x.id === this.editRoute), add = this.tool === 'stopAdd';
    if (!r) { this.setTool('inspect'); return; }
    if (this.remote) { this.remote({ t: 'stop', route: r.id, p, add }); return; }
    const err = w.editStop(r, p, add);
    if (err) { this.ev.onMessage(err, true); return; }
    w.commit();
    this.ev.onToolChange(); // (its tile in the tray counts the stops)
    this.ev.onMessage(`${r.name}: ${r.stops.length} stops now.`);
  }

  flipInterchange(): void {
    this.ixFlip = !this.ixFlip;
    this.ev.onMessage(this.tool === 'connect' ? (this.ixFlip ? 'Left turns between highways by loops' : 'Left turns between highways by flyovers') : this.ixFlip ? 'Flipped: loops on the exits' : 'Loops on the entries');
    this.ev.onToolChange();
    this.refresh();
  }

  sizeInterchange(step: number): void {
    this.ixScale = Math.round(Math.max(0.7, Math.min(1.6, this.ixScale + step)) * 10) / 10;
    this.ev.onToolChange();
    this.refresh();
  }

  /** Where the press that may become a dragged road began, and whether it has become one. */
  private roadFrom: V2 | null = null;
  private roadDrag = false;
  /**
   * Fingers draw a road per drag, so where the last one ended (or a tapped start) stays marked: a drag that
   * starts on the mark carries the road on from there, a drag anywhere else moves the map (to bring the next
   * stretch into view), and a tap moves the mark, to start a new road there. Before the first road, a tap puts the
   * mark down and a drag moves the map (fingerRoad.ts).
   * (A mouse chains roads by clicking instead.)
   */
  private roadTail: V2 | null = null;
  /**
   * The longest road piece the server builds (the shared world's limit), or null for no limit. A longer road is
   * sent, once the finger lifts, as one command of pieces end to end (roadEdge.ts roadPieces): one undo step.
   */
  roadPieceMax: number | null = null;
  /** The shared world: what a highway being drawn gets where it crosses roads and highways (the Ramps chip in the bar). */
  rampChoice: RampChoice = 'ramps';
  /** The shared world: makes the scratch world ramps are worked out in for a preview (sharedShell.ts sets it). */
  scratchWorld: (() => World) | null = null;
  /** Who is playing (the shared world has no Plots on the client to say so): whose work ramps may knock down. */
  player: (() => string) | null = null;
  /** A junction's sheet (its pin, with the Highway tool): the choice being looked at, worked out, drawn on the map. */
  junctionPreview: { j: Junction; style: JunctionStyle; plan: JunctionPlan | string } | null = null;
  private rampMemo: { key: string; value: ReturnType<typeof previewRamps> | null } | null = null;

  /** The ramps a highway drawn along c would get (the shared world, with Ramps on), worked out as the server will. */
  rampsPreview(c: Cubic): ReturnType<typeof previewRamps> | null {
    if (!this.scratchWorld || this.tool !== 'road' || this.roadType !== 'highway' || this.rampChoice !== 'ramps' || !this.roadPieceMax) return null;
    const pieces = roadPieces(c, this.roadPieceMax), w = this.world;
    const key = `${w.net.version}:${w.buildingsKey()}:${this.single}:${this.level}:${pieces.map((p) => [p.p0, p.p1, p.p2, p.p3].map((q) => `${Math.round(q.x)},${Math.round(q.y)}`).join(' ')).join(';')}`;
    if (this.rampMemo?.key !== key) {
      let value: ReturnType<typeof previewRamps> | null = null;
      try { value = previewRamps(w, pieces, this.level, this.single, this.player?.() ?? w.plots?.me ?? '', this.scratchWorld); } catch (e) { console.warn('ramp preview failed', e); }
      this.rampMemo = { key, value };
    }
    return this.rampMemo.value;
  }

  /** Junction plans on the map: the ramps in amber (in red where they can't be built), and in red what makes way for them. */
  private drawJunctions(plans: JunctionPlan[], refused: (jp: JunctionPlan) => boolean): void {
    for (const jp of plans) {
      const bad = refused(jp);
      this.ghost(planRamps(jp), !bad, false, true);
      for (const b of jp.victims) this.lot(b, BAD);
      for (const cut of jp.cuts) this.ribbon(cut.c, 12, cut.level * LEVEL_H, BAD);
      for (const c of jp.removed) this.ribbon(c, 9, 0, BAD);
      for (const p of jp.rings) this.marker(p, 0, bad ? BAD : 0xffb52e, 16); // (a roundabout interchange: where its two rings go)
    }
  }

  /** The draft's words about its junctions: "Crosses a street: overpass + 4 ramps". */
  private rampsLine(r: AlongResult): string {
    const what = (j: Junction) => (j.kind === 'end' ? `ends on ${junctionName(j)}` : j.kind === 'tee' ? 'ends at a highway' : `crosses ${junctionName(j)}`);
    // (one crossing in words; several counted, as a long highway over a grid crosses a dozen)
    const n = (k: number) => `${k} crossing${k > 1 ? 's' : ''}`;
    const parts = [
      ...(r.built.length > 2 ? [`${n(r.built.length)}: ${r.built.reduce((m, b) => m + b.ramps, 0)} ramps`] : r.built.map((b) => `${what(b.j)}: ${b.j.kind === 'road' ? 'overpass + ' : ''}${b.ramps} ramps`)),
      ...(r.left.length > 2 ? [`${n(r.left.length)} without ramps (${r.left[0].why.replace(/\.$/, '')}, ...)`] : r.left.map((l) => `${what(l.j)}: no ramps (${l.why.replace(/\.$/, '')})`)),
    ];
    const victims = r.plans.reduce((m, jp) => m + jp.victims.length, 0), cuts = r.plans.reduce((m, jp) => m + jp.cuts.length, 0);
    const inway = victims || cuts ? ` · ${inWay(victims, cuts)} in the way (red)` : '';
    return parts.length ? ` · ${parts.join(' · ').replace(/^./, (x) => x.toUpperCase())}${inway}` : '';
  }
  /** Online: where the last road sent to the server began (the server's answer comes later: see roadRefused). */
  private sentFrom: V2 | null = null;

  /**
   * Online, the server turned down a command. If it was the road just drawn, it ends where it began: a finger
   * still drawing carries on from there, and after a lift the blue dot goes back there.
   */
  roadRefused(): void {
    this.clicks.clear(); // (whatever it was can be asked again)
    if (this.tool !== 'road' || !this.sentFrom) return;
    if (this.roadDrag) { if (this.pts.length === 1) this.pts = [{ ...this.sentFrom }]; }
    else if (this.roadTail) this.roadTail = { ...this.sentFrom };
    this.sentFrom = null;
    this.refresh();
  }
  /** A finger drawing a road near the edge of the map scrolls it (roadEdge.ts): where it is, and since when. */
  private fingerEdge: { x: number; y: number; frame: Frame; since: number; last: number; raf: number } | null = null;
  /** A finger painting zoning: its first moments held back in case it is the first of two (fingerZone.ts). */
  private zoneFinger: { gate: FingerGate<V2>; timer: number } | null = null;

  /** Paint the points a zoning finger's gate lets through. */
  private paintFinger(ps: V2[]): void {
    if (!ps.length) return;
    for (const p of ps) this.paintZone(p);
    this.refresh();
  }

  private endZoneFinger(): void {
    if (this.zoneFinger) clearTimeout(this.zoneFinger.timer);
    this.zoneFinger = null;
  }

  /** How many metres `px` screen pixels span, around the middle of the map. */
  private metresPerPx(px: number): number {
    const r = this.view.renderer.domElement.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const a = this.view.pick(x, y, 0), b = this.view.pick(x + px, y, 0);
    return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : px;
  }

  /** Is the finger at (x, y) on the end of the road last drawn? (Half again a fingertip of slack: it is a target to aim for.) */
  private onTail(x: number, y: number): boolean {
    if (!this.roadTail) return false;
    const s = this.view.toScreen(this.roadTail, Math.max(0, this.level) * LEVEL_H);
    return Math.hypot(s.x - x, s.y - y) <= FINGER_PX * 1.6;
  }

  /** A finger drawing a road is at (x, y): near an edge of the map, keep it moving that way. */
  private edgeScroll(x: number, y: number): void {
    const e = (this.fingerEdge ??= { x, y, frame: mapFrame(this.view.renderer.domElement), since: 0, last: 0, raf: 0 });
    e.x = x; e.y = y;
    if (!e.raf) e.raf = requestAnimationFrame(this.fingerEdgeTick);
  }

  private fingerEdgeTick = (now: number): void => {
    const e = this.fingerEdge;
    if (!e) return;
    e.raf = 0;
    const zoning = !!this.zoneFinger?.gate.live;
    if (!this.roadDrag && !zoning) { this.fingerEdge = null; return; }
    const near = edgeVelocity(e.x, e.y, e.frame, 1);
    if (!near.vx && !near.vy) { e.since = 0; e.last = 0; return; } // (away from the edges: the next move of the finger looks again)
    if (!e.since) e.since = now;
    const v = edgeVelocity(e.x, e.y, e.frame, (now - e.since) / 1000);
    const dt = e.last ? Math.min(0.05, (now - e.last) / 1000) : 1 / 60;
    e.last = now;
    this.view.pan(-v.vx * dt, -v.vy * dt);
    this.mouse = this.pickWorld(e.x, e.y);
    if (zoning && this.mouse) this.paintZone(this.mouse); // (the finger zones the roads the map brings under it)
    this.refresh();
    e.raf = requestAnimationFrame(this.fingerEdgeTick);
  };

  private stopEdge(): void {
    if (this.fingerEdge?.raf) cancelAnimationFrame(this.fingerEdge.raf);
    this.fingerEdge = null;
  }

  private onDown = (e: PointerEvent) => {
    if (this.twoFingers(e, 'down')) return;
    // A box of things at once: Shift and drag, or any drag with the Area switch on.
    // (the bulldozer boxes on any drag with a mouse: dragging it across the map to clear things is what people try)
    if (e.button === 0 && e.target === this.view.renderer.domElement && this.areaTool && (e.shiftKey || this.areaMode || (this.tool === 'bulldoze' && e.pointerType === 'mouse'))) {
      this.box = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY };
      this.drag = null;
      try { (e.target as Element).setPointerCapture?.(e.pointerId); } catch { /* (gone) */ }
      this.drawBox();
      return;
    }
    this.drag = { x: e.clientX, y: e.clientY, moved: false, button: e.button, touch: e.pointerType === 'touch', orbit: this.freeCamera && e.pointerType === 'mouse' && (e.button === 2 || (e.button === 0 && (e.ctrlKey || e.metaKey))) };
    if (e.pointerType === 'touch' && !this.touched) { this.touched = true; this.ev.onToolChange(); }
    try { (e.target as Element).setPointerCapture?.(e.pointerId); } catch { /* (a pointer the browser no longer knows: nothing to capture) */ }
    if (e.pointerType === 'touch' && e.target === this.view.renderer.domElement) this.mouse = this.pickWorld(e.clientX, e.clientY);
    this.endHold();
    if (e.pointerType === 'touch' && e.target === this.view.renderer.domElement) {
      const { clientX: x, clientY: y } = e;
      this.hold = { x, y, timer: window.setTimeout(() => this.held(x, y), HOLD_MS) };
    }
    // The Move tool: a press on a road (or a junction) takes hold of it, to be dragged; anywhere else the map moves.
    this.moveHold = null;
    if (this.tool === 'move' && e.button === 0 && e.target === this.view.renderer.domElement && !(e.pointerType === 'touch' && this.touchMode === 'move')) {
      const p = this.pickWorld(e.clientX, e.clientY), grab = p && this.moveGrabAt(p);
      if (p && grab) { this.moveHold = { grab, from: p, to: p }; this.endHold(); }
    }
    // Roads are drawn by pressing where they start, dragging, and letting go where they end.
    this.roadFrom = this.tool === 'road' && !this.curve && e.button === 0 && e.target === this.view.renderer.domElement && !(e.pointerType === 'touch' && this.touchMode === 'move') ? this.pickWorld(e.clientX, e.clientY) : null;
    this.roadDrag = false;
    this.stopEdge();
    if (this.roadFrom && e.pointerType === 'touch') {
      // (a finger on the blue dot draws from it; anywhere else it moves the map, so the next stretch can be brought
      // into view without drawing a stray road: a tap puts the dot down)
      this.roadFrom = fingerPress(!!this.roadTail, this.onTail(e.clientX, e.clientY)) === 'draw' ? { ...this.roadTail! } : null;
      if (!this.curve) this.pts = [];
    }
    if (this.tool === 'zone' && e.button === 0 && e.target === this.view.renderer.domElement) {
      this.zonePainted = 0;
      this.lastZoneSent = ''; // (a new press: it is only within a stroke that the same stretch needn't go twice. After a refusal or an undo, this one was being dropped)
      const p = this.view.pick(e.clientX, e.clientY, 0);
      if (p && e.pointerType !== 'touch') this.paintZone(p); // (a finger paints once it moves, or on lifting: it may be the first of two)
      this.endZoneFinger();
      if (e.pointerType === 'touch' && this.touchMode === 'build') {
        const gate = new FingerGate<V2>(performance.now());
        // (a finger that slid and then stopped inside the grace: what it covered is painted once the grace is over)
        this.zoneFinger = { gate, timer: window.setTimeout(() => { if (this.zoneFinger?.gate === gate) this.paintFinger(gate.tick(performance.now())); }, GRACE_MS + 10) };
      }
    }
    if (isBrush(this.tool) && e.button === 0 && e.target === this.view.renderer.domElement) {
      this.terrainNote = { spent: 0, refused: null, n: 0 };
      this.lastStamp = null;
      const p = this.view.pick(e.clientX, e.clientY, 0);
      if (p && e.pointerType !== 'touch') this.paintTerrain(p);
    }
  };

  private onMove = (e: PointerEvent) => {
    this.edge = e.pointerType === 'mouse' && e.target === this.view.renderer.domElement ? { x: e.clientX, y: e.clientY } : null;
    if (this.twoFingers(e, 'move')) return;
    if (this.box) { this.box.x1 = e.clientX; this.box.y1 = e.clientY; this.drawBox(); this.refresh(); return; }
    if (this.hold && Math.hypot(e.clientX - this.hold.x, e.clientY - this.hold.y) > 9) this.endHold();
    if (this.moveHold && this.drag) {
      const q = this.pickWorld(e.clientX, e.clientY);
      if (q) { this.moveHold.to = q; this.mouse = q; }
      if (Math.hypot(e.clientX - this.drag.x, e.clientY - this.drag.y) > 4) this.drag.moved = true;
      this.refresh();
      return;
    }
    if (this.drag?.orbit) { // (a right-drag, or Ctrl and drag: across turns the view, up and down tilts it)
      const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
      if (this.drag.moved || Math.hypot(dx, dy) > 4) {
        this.drag.moved = true;
        this.view.turnNow(-dx * 0.006);
        this.view.tiltNow(dy * 0.005);
        this.drag.x = e.clientX;
        this.drag.y = e.clientY;
      }
      return;
    }
    if (this.drag) {
      const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
      // A mouse moves the map with the right button (or the left, while inspecting). A finger moves it while
      // inspecting or in Move mode; in Build mode it aims the tool instead (see touchMode).
      // (with a mouse, a tool that is used by clicking (a building, a junction control, the bulldozer...) moves the map when dragged too:
      // only the tools that draw or paint as they are dragged keep the left button to themselves)
      const panning = this.drag.button === 1 || this.drag.button === 2 || (this.drag.button === 0 && (this.tool === 'inspect' || (!!this.drag.touch && this.touchMode === 'move') || (!this.drag.touch && !DRAG_DRAWS.includes(this.tool))
        || (!!this.drag.touch && ((this.tool === 'road' && !this.roadFrom && !this.curve) || (this.tool === 'move' && !this.moveHold))))); // (a finger off the blue dot, or with none yet: see onDown)
      if (panning && (this.drag.moved || Math.hypot(dx, dy) > (this.drag.touch ? 9 : 4))) {
        this.drag.moved = true;
        this.view.pan(dx, dy);
        this.drag.x = e.clientX;
        this.drag.y = e.clientY;
      }
    }
    if (this.drag && this.roadFrom && !this.roadDrag && Math.hypot(e.clientX - this.drag.x, e.clientY - this.drag.y) > (this.drag.touch ? 9 : 5)) {
      this.roadDrag = true;
      this.dragPath = [];
      this.drag.moved = true;
      if (!this.pts.length) this.click(this.roadFrom); // (the first point; a road already begun with a click carries on from there)
    }
    if (e.target !== this.view.renderer.domElement && !this.drag) return;
    this.mouse = this.pickWorld(e.clientX, e.clientY);
    if (this.roadDrag && this.mouse) this.dragPath.push(this.mouse);
    if (this.roadDrag && this.drag?.touch) this.edgeScroll(e.clientX, e.clientY); // (nothing is built until the finger lifts)
    const painting = this.drag && this.drag.button === 0 && this.mouse && !(this.drag.touch && this.touchMode === 'move');
    if (painting && this.tool === 'zone') {
      this.drag!.moved = true;
      if (this.drag!.touch && this.zoneFinger) {
        this.paintFinger(this.zoneFinger.gate.move(this.mouse!, performance.now()));
        if (this.zoneFinger.gate.live) this.edgeScroll(e.clientX, e.clientY); // (near an edge the map moves on under the finger, which zones as it goes)
      } else this.paintZone(this.mouse!);
    }
    if (painting && (isBrush(this.tool))) { this.drag!.moved = true; this.paintTerrain(this.mouse!); }
    this.refresh();
  };

  private onUp = (e: PointerEvent) => {
    this.endHold();
    if (this.twoFingers(e, 'up')) return;
    if (this.box) {
      const b = this.box;
      this.box = null;
      this.drawBox();
      // (no drag: a click, where it was pressed. A hand that wandered a little on the way still meant one: as a box it would hold nothing, and nothing would happen)
      const clicked = this.tool === 'bulldoze' && isClick(b.x1 - b.x0, b.y1 - b.y0, e.shiftKey || this.areaMode);
      if (clicked) { const p = this.pickWorld(b.x0, b.y0); if (p) this.click(p); }
      else if (Math.abs(b.x1 - b.x0) > 6 || Math.abs(b.y1 - b.y0) > 6) this.applyArea(b);
      this.refresh();
      return;
    }
    if (this.moveHold) {
      const m = this.moveHold;
      this.moveHold = null;
      this.drag = null;
      this.finishMove(m.grab, m.from, this.pickWorld(e.clientX, e.clientY) ?? m.to);
      this.refresh();
      return;
    }
    const d = this.drag;
    this.drag = null;
    if (d?.orbit && (d.moved || d.button === 0)) return; // (turning the camera, or a Ctrl-click: nothing to build)
    if (d?.touch && this.touchMode === 'move' && this.tool !== 'inspect') { // Move mode: a finger never builds
      if (!d.moved) this.ev.onMessage('Move mode: line the crosshair up, then press Place. (Or switch to Draw and tap.)');
      this.zonePainted = 0;
      this.terrainNote = { spent: 0, refused: null, n: 0 };
      return;
    }
    if (this.zoneFinger) { // (one finger all along: what it held back is painted)
      const gate = this.zoneFinger.gate;
      this.endZoneFinger();
      this.stopEdge();
      if (d?.touch && d.moved) this.paintFinger(gate.lift());
    }
    if (d?.touch && !d.moved && e.target === this.view.renderer.domElement) { // a tap with a painting tool
      const p = this.view.pick(e.clientX, e.clientY, 0);
      if (p && this.tool === 'zone') this.paintZone(p);
      if (p && (isBrush(this.tool))) this.paintTerrain(p);
    }
    if (this.roadDrag) { // letting go finishes the road (each drag is a road of its own)
      this.roadDrag = false;
      this.stopEdge();
      const p = this.pickWorld(e.clientX, e.clientY);
      if (p && this.bendPointNext) this.pts.push(this.dragBend(this.snap(p))); // (a Curve drag bends the way it was drawn)
      if (p && this.pts.length) this.click(p);
      // (a finger's road ends here, marked, for the next drag to carry on from; if it couldn't be built, its start is)
      if (d?.touch && this.pts.length) this.roadTail = { ...this.pts[0] };
      else this.dropCarried();
      this.pts = [];
      this.refresh();
      return;
    }
    if (this.tool === 'zone' && d?.button === 0) { this.endZoneStroke(); return; }
    if (isBrush(this.tool) && d?.button === 0) { this.endTerrainStroke(); return; }
    if (!d || d.moved) return;
    if (d.button === 2) { this.cancel(); return; } // a right-click: stop drawing, or with nothing drawn, put the tool down
    if (d.button !== 0) return;
    const p = this.pickWorld(e.clientX, e.clientY);
    if (p && d.touch && this.tool === 'road' && !this.curve) { // (a finger's tap: where the next road starts, marked, rather than an unseen first point)
      const was = this.roadTail;
      this.roadTail = tapDot(this.roadTail, this.onTail(e.clientX, e.clientY), this.snap(p));
      if (this.roadTail !== was) this.startOn(this.roadTail); // (a tap on a road: carry on at its height)
      this.refresh();
      return;
    }
    if (p) this.click(d.touch ? this.fingerPoint(p, e.clientX, e.clientY) : p);
  };

  private onKey = (e: KeyboardEvent) => {
    if (typingIn(e.target)) return;
    const k = e.key.toLowerCase();
    // (behind the menu, only Esc: it closes the menu)
    if (k !== 'escape' && document.getElementById('modal')?.classList.contains('hidden') === false) return;
    // (not the map keys with Ctrl, Cmd or Alt: Ctrl S and the like are the browser's, and a Mac never sends their keyup)
    if (!(PAN_KEYS.has(k) && (e.ctrlKey || e.metaKey || e.altKey))) this.keys.add(k);
    if (k === 'escape') {
      this.parallelRef = null;
      // One step back at a time: stop drawing, then put the tool down, and only then the menu (see Hud.toggleMenu).
      if (this.pts.length) { this.pts = []; this.levelChosen = false; }
      else if (this.tool !== 'inspect') this.setTool('inspect');
      else this.ev.onEscape?.();
      this.refresh();
    }
    else if (/^[1-9]$/.test(k) && !e.ctrlKey && !e.metaKey && !e.altKey && ZONE_KEYS[+k - 1]) this.setZoneTool(ZONE_KEYS[+k - 1]); // (the zones, in the tray's order)
    else if (k === 'n' && this.tool in KINDS) { this.nextStyle(); this.ev.onToolChange(); }
    else if (k === 'c' && this.tool === 'road') { this.curve = !this.curve; this.pts = this.pts.slice(0, 1); this.ev.onToolChange(); this.refresh(); }
    else if ((k === ']' || k === '[') && (this.tool === 'interchange' || this.tool === 'connect')) this.sizeInterchange(k === ']' ? 0.1 : -0.1);
    else if (k === 'enter' && this.tool === 'connect') this.buildConnection();
    else if ((k === ']' || k === '[') && (isBrush(this.tool))) this.setBrush(this.brush + (k === ']' ? 4 : -4));
    else if ((k === 'pageup' || k === ']') && (this.tool === 'road' || this.tool === 'bulldoze')) this.stepLevel(1);
    else if ((k === 'pagedown' || k === '[') && (this.tool === 'road' || this.tool === 'bulldoze')) this.stepLevel(-1);
    else if (k === 'x' && !e.ctrlKey && !e.metaKey && (this.tool === 'interchange' || this.tool === 'connect')) this.flipInterchange();
    else if (k === 'l' && (this.tool === 'interchange' || this.tool === 'connect')) this.setRampLanes(this.rampLanes === 1 ? 2 : 1);
    else if (k === 'o' && this.tool === 'road' && !ROAD_TYPES[this.roadType].oneWay) this.toggleOneSide();
    else if (k === 'g' && this.tool === 'road') { this.cycleBridge(); }
    else if (k === 'x' && this.tool === 'road') this.cycleDecks();
    else if (k === 'p') { const g = this.view.nextGraphics(); this.ev.onMessage(GRAPHICS_SAY[g]); }
    else if (k === 'q') this.view.rotate(Math.PI / 2); // quarter turns, like RCT
    else if (k === 'e') this.view.rotate(-Math.PI / 2);
    else if (k === 'y' && !e.ctrlKey && !e.metaKey) this.setRoadType(this.roadType); // (Ctrl Y is redo: main.ts)
    else if (k === 'b') this.setTool('bulldoze');
    // (with a brush in hand, + and − size it, as its tray's buttons do; otherwise they pick the lane tools)
    else if ((k === '=' || k === '+' || k === '-') && isBrush(this.tool)) this.setBrush(this.brush + (k === '-' ? -4 : 4));
    else if (k === '=' || k === '+') this.setTool('addLane');
    else if (k === '-') this.setTool('removeLane');
  };

  // ------------------------------------------------------------ picking

  /**
   * A finger's tap at screen (sx, sy), which picked p: the point on the junction, road or building just beside
   * it that the tool in hand works on, if p itself missed (fingerTap.ts). Tools that place or draw keep p.
   */
  fingerPoint(p: V2, sx: number, sy: number): V2 {
    const aim: TapAim | undefined = TAP_AIM[this.tool];
    if (!aim || this.digging) return p; // (underground, what is on the map is not what a finger means)
    const a = this.view.pick(sx, sy, 0), b = this.view.pick(sx + FINGER_PX, sy, 0);
    return a && b ? fingerTarget(this.world, p, Math.min(60, Math.hypot(b.x - a.x, b.y - a.y)), aim) : p;
  }

  /**
   * The point on the map under a screen position. Roads run at several
   * heights and the view looks down at an angle, so "under the cursor" depends
   * on the height meant: the top-most road deck the cursor is over, if any
   * (so an elevated road can be clicked where it is seen), else the ground.
   * The road tool draws on the plane of its own height, but starts from, and
   * finishes on the end of, whatever road the cursor is over.
   */
  private pickWorld(sx: number, sy: number): V2 | null {
    const road = this.tool === 'road';
    const plane = this.view.pick(sx, sy, road ? Math.max(0, this.level) * LEVEL_H : 0);
    if (this.tool === 'zone' || isBrush(this.tool) || this.tool === 'claim') return plane;
    const net = this.world.net;
    let top: { p: V2; lv: number } | null = null;
    for (let L = MAX_LEVEL; L >= 0 && !top; L -= 0.5) {
      const q = this.view.pick(sx, sy, L * LEVEL_H);
      if (!q) continue;
      const near = (s: RSeg) => { const a = net.nodes.get(s.a)!.level, b = net.nodes.get(s.b)!.level; return !s.tunnel && L >= Math.min(a, b) - 0.75 && L <= Math.max(a, b) + 0.75; };
      // (a few metres beyond the deck's edge still counts: the gap between a highway's two carriageways is the highway too)
      // (when drawing; other tools have to be on the deck itself, or things beside a viaduct could not be clicked)
      const hit = net.nearestSeg(q, road ? 6 : 0, near);
      if (!hit) continue;
      const lv = net.levelAt(hit.seg, hit.t);
      if (Math.abs(lv - L) > 0.3) continue;
      // (again, at the deck's exact height)
      const exact = this.view.pick(sx, sy, lv * LEVEL_H);
      if (exact && net.nearestSeg(exact, road ? 7 : 0.5, (s) => s === hit.seg)) top = { p: exact, lv };
    }
    if (!top) return plane;
    if (!road) return top.p;
    if (Math.abs(top.lv - Math.max(0, this.level)) < 0.05) return plane;
    // Drawing: a ramp always ends on a road; other roads only take a road at another height by its open end.
    const end = net.nearestNode(top.p, 24);
    const open = !!end && net.segsAt(end.id).length === 1 && Math.abs(end.level - top.lv) < 0.5;
    return !this.pts.length || this.roadType === 'ramp' || open ? top.p : plane;
  }

  // ------------------------------------------------------------ snapping

  /** Snap a road point to an existing node or onto a road centreline. */
  private snap(p: V2): V2 {
    // (a tunnel starts from a road on the ground or another's open end: the middle of one it would only pass under)
    return snapToRoad(this.world.net, p, this.tool !== 'road' ? 'any' : this.level >= 0 ? 'surface' : this.pts.length ? 'under' : 'down', this.tool === 'road' ? this.roadType : undefined);
  }

  /**
   * Starting a road on one that is already there (carrying a highway on from its end, say): take its height, so
   * the new road carries on level with it. It climbs or drops only if the height is changed after that.
   */
  private matchLevel(p: V2): void {
    // (nothing there, or partway up a slope; a height chosen by hand, or a tunnel, whose portal starts from a road on the ground)
    const lv = pickUpLevel(roadLevelAt(this.world, p, this.roadType === 'highway' && !this.single, this.level, this.roadType), this.level, this.levelChosen);
    if (lv === null) return;
    this.level = lv;
    this.ev.onToolChange();
    this.ev.onMessage(`Height set to ${lv < 0 ? 'a tunnel' : LEVEL_NAMES[lv]}, level with the road you started on (change it to climb or drop)`);
  }

  /**
   * A road's first point: take the kind and height of the road it starts on, unless it starts from the blue dot,
   * which took them when it was put down (a height or road type changed since, to carry on differently, stands).
   */
  private startLevel(p: V2): void {
    const dot = this.roadTail;
    if (!dot || Math.hypot(p.x - dot.x, p.y - dot.y) > 1) this.startOn(p);
  }

  /** A road starts at p: carry on the road whose open end is there, at its height. */
  private startOn(p: V2): void {
    const note = this.carryOn(p);
    this.matchLevel(p);
    if (note) this.ev.onMessage(note);
    else if (this.level < 0 && this.world.net.nearestSeg(p, 5, (s) => !!s.tunnel) && !this.world.net.nearestSeg(p, 5, (s) => !s.tunnel) && !this.world.net.nearestNode(p, 14, undefined, (n) => this.world.net.segsAt(n.id).length === 1)) this.ev.onMessage('A tunnel joins another only at its open end: this one will pass under it.');
  }

  /**
   * Starting from a road's open end: the new road is that road, with the lanes it has, whichever road is picked.
   * Anywhere else: back to the road picked. Returns what to tell the player, if it isn't the road they had in hand.
   */
  private carryOn(p: V2): string | null {
    const had = this.roadType, hadLanes = this.roadLanes;
    this.dropCarried();
    const on = roadToExtend(this.world, p);
    if (!on || this.locked?.(toolKey('road', { road: on.type }))) return null;
    this.carried = { ...on, level: this.level };
    this.ev.onToolChange();
    if (on.type === had && on.lanes === hadLanes) return null;
    const t = ROAD_TYPES[on.type];
    return `Carrying on the ${t.name.toLowerCase()}: ${on.lanes} lane${on.lanes > 1 ? 's' : ''}${on.type === 'highway' || !t.oneWay ? ' each way' : ''}. To change road here, draw towards this end from elsewhere.`;
  }

  /** Done carrying a road on: the road picked is in hand again, at its own height if the other road changed that. */
  private dropCarried(): void {
    const c = this.carried;
    if (!c) return;
    this.carried = null;
    if (c.type !== this.pickedRoad) this.level = c.level;
    this.ev.onToolChange();
  }

  /** The height was changed by hand since this drawing began: it stands until the player changes it or stops drawing. */
  private levelChosen = false;

  /** Raise (+1) or lower (-1) the road in hand: the [ and ] keys, and the shared world's buttons. */
  stepLevel(d: 1 | -1): void {
    if (this.tool === 'bulldoze') {
      this.digging = d < 0;
      if (!this.digging) this.areaMode = false;
      this.ev.onToolChange();
      if (this.digging) this.ev.onMessage('Bulldozer underground: tap a tunnel to take all of it, or box part of it. What stands above stays. Raise to come back up.');
      this.refresh();
      return;
    }
    this.level = stepLevel(this.level, d);
    this.levelChosen = true;
    this.ev.onToolChange();
    this.refresh();
  }

  /** Pick up the bulldozer, underground already: the way to take a tunnel away from the Roads menu. */
  digTool(): void {
    this.setTool('bulldoze');
    if (this.tool === 'bulldoze' && !this.digging) this.stepLevel(-1);
  }

  /** Why the current draft can't be built (e.g. a wrong-way merge), shown in red. */
  private draftErr: string | null = null;

  /**
   * Smart ramp: an end on a highway (or ramp) takes that carriageway's direction
   * of travel, picking the nearby carriageway that runs the right way if needed,
   * so exits peel off and on-ramps merge in smoothly. Other ends point along the chord.
   */
  private smartRamp(a: V2, b: V2, angle = true): Cubic {
    const net = this.world.net;
    const chord = { x: b.x - a.x, y: b.y - a.y }, L = Math.hypot(chord.x, chord.y) || 1;
    const cd = { x: chord.x / L, y: chord.y / L };
    const oneWay = (s: RSeg) => ROAD_TYPES[s.type].oneWay;
    // Ends on one-way roads: choose the carriageway (within 40 m) whose travel direction agrees with the ramp.
    const end = (p: V2, isStart: boolean): { p: V2; t: V2 | null; err?: string } => {
      const near = net.nearestSeg(p, 1.5, oneWay);
      if (!near) return { p, t: null };
      let best: { p: V2; t: V2; d: number } | null = null;
      for (const s of net.segs.values()) {
        if (!oneWay(s)) continue;
        const c = net.cubic(s), h = closest(c, p);
        if (h.d > 40) continue;
        const tg = tangent(c, h.t);
        if (tg.x * cd.x + tg.y * cd.y < 0.05) continue; // runs against the ramp
        if (!best || h.d < best.d) best = { p: h.pt, t: tg, d: h.d };
      }
      if (!best) return { p, t: tangent(net.cubic(near.seg), near.t), err: isStart ? 'An exit has to leave in the direction of traffic' : 'This would merge against traffic: aim for the other carriageway' };
      return { p: best.p, t: best.t };
    };
    const A = end(a, true), B = end(b, false);
    this.draftErr = A.err ?? B.err ?? null;
    // On a highway, leave or join at a slight angle from the outside (so the ramp visibly meets the carriageway edge).
    const angled = (t: V2, from: V2, toward: V2, leaving: boolean): V2 => {
      const side = Math.sign(t.x * (toward.y - from.y) - t.y * (toward.x - from.x)) || 1;
      const phi = (leaving ? side : -side) * (10 * Math.PI) / 180;
      return { x: t.x * Math.cos(phi) - t.y * Math.sin(phi), y: t.x * Math.sin(phi) + t.y * Math.cos(phi) };
    };
    const onHw = (q: V2) => angle && !!net.nearestSeg(q, 1.5, (s) => s.type === 'highway');
    let tA = A.t ? (onHw(A.p) ? angled(A.t, A.p, B.p, true) : A.t) : cd;
    let tB = B.t ? (onHw(B.p) ? angled(B.t, B.p, A.p, false) : B.t) : cd;
    // An end on an ordinary road meets it at a junction, never shallower than a junction allows (RAMP_RULES.terminalAngle):
    // drawn nearly along the road (a road beside a highway), it is turned to meet it at 70 degrees, leaning the way it goes.
    this.angleNote = '';
    const square = (p: V2, t: V2, arriving: boolean): V2 => {
      if (this.keys.has('shift')) return t;
      const hit = net.nearestSeg(p, 1.5, (s) => !oneWay(s) && s.type !== 'ring');
      if (!hit) return t;
      const rt = tangent(net.cubic(hit.seg), hit.t);
      if (Math.abs(t.x * rt.y - t.y * rt.x) >= Math.sin(((RAMP_RULES.terminalAngle + 5) * Math.PI) / 180)) return t;
      const along = t.x * rt.x + t.y * rt.y >= 0 ? rt : { x: -rt.x, y: -rt.y };
      // (into the road when arriving, out of it when leaving: towards the side the ramp's other end is on)
      const other = arriving ? A.p : B.p, from = arriving ? B.p : A.p;
      let n = { x: -along.y, y: along.x };
      if ((other.x - from.x) * n.x + (other.y - from.y) * n.y > 0 === arriving) n = { x: -n.x, y: -n.y };
      const a = (70 * Math.PI) / 180;
      this.angleNote = 'meets the road at 70°';
      return { x: along.x * Math.cos(a) + n.x * Math.sin(a), y: along.y * Math.cos(a) + n.y * Math.sin(a) };
    };
    if (angle) { tA = square(A.p, tA, false); tB = square(B.p, tB, true); }
    const k = Math.hypot(B.p.x - A.p.x, B.p.y - A.p.y) * 0.42;
    return { p0: A.p, p1: { x: A.p.x + tA.x * k, y: A.p.y + tA.y * k }, p2: { x: B.p.x - tB.x * k, y: B.p.y - tB.y * k }, p3: B.p };
  }

  private draftCurve(end: V2): Cubic | null {
    const c = this.draftCurveRaw(end);
    if (c && this.roadType === 'highway' && !this.single) {
      // The inner carriageway would fold over itself on a bend tighter than this.
      const need = highwaySpacing(ROAD_TYPES.highway.lanes) * 2.2;
      if (minRadius(c) < need && !this.draftErr) this.draftErr = `Too tight for a highway: bends need a radius of at least ${Math.round(need)} m`;
    }
    // (a click or two in the same place is no road at all: say so only once it is something you can see)
    if (c && !this.draftErr && cubicLength(c) >= 1 && cubicLength(c) < MIN_ROAD && !joinsRoads(this.world.net, c)) this.draftErr = `Too short: a road has to be at least ${MIN_ROAD} m long`;
    // (the shared world builds a stroke of up to STROKE_MAX pieces at once: say so before it is sent, not after)
    if (c && !this.draftErr && this.roadPieceMax && roadPieces(c, this.roadPieceMax).length > STROKE_MAX) this.draftErr = STROKE_TOO_LONG;
    if (c && !this.draftErr) this.draftErr = this.world.hillError(c, this.level);
    if (c && !this.draftErr) this.draftErr = stackError(this.level, this.decks, this.roadType);
    // (adding decks never knocks anything down: a stacked road with buildings in its way is not built)
    if (c && !this.draftErr && this.decks > 1) this.draftErr = stackBlocked(this.world.roadVictims(c, this.roadType, false, this.single).length);
    return c;
  }

  private draftCurveRaw(end: V2): Cubic | null {
    const pts = this.pts;
    this.draftErr = null;
    if (!pts.length) return null;
    const a = pts[0];
    if (this.roadType === 'ramp' && !this.curve) return this.smartRamp(a, end);
    if (this.single && !this.curve) return this.smartRamp(a, end, false); // (one carriageway: joins others the way their traffic goes)
    if (this.curve) {
      if (pts.length === 1) return straight(a, end);
      return quadToCubic(a, pts[1], end);
    }
    // Curve (and not Shift): carrying on from the end of a road, bend smoothly out of it. Straight: a straight road.
    const curve = this.bendNow === 'curve';
    this.angleNote = '';
    this.parallelOn = false;
    // (an end snapped onto an open road end stays there: joining it matters more than squaring up)
    const n = this.world.net.nearestNode(end, 0.5), onEnd = !!n && this.world.net.segsAt(n.id).length === 1;
    // (with no road to bend out of, the bend goes through the point clicked second, or the way a drag went: see bendPointNext)
    if (curve && pts.length === 2) return quadToCubic(a, pts[1], end);
    if (curve && this.roadDrag && this.bendPointNext) return quadToCubic(a, this.dragBend(end), end);
    return bendRoad(curve ? 'curve' : 'straight', a, end, curve ? this.bendFrom(a) : null, (e) => (onEnd ? e : this.snapAngle(a, e)));
  }

  /** The end of the road last drawn and the way it was heading there, for carrying on before the server has built it. */
  private drawnTo: { at: V2; dir: V2 } | null = null;
  /** The way a Curve road starting at `a` bends out of: the road end it carries on from, or (online) the road just sent to there. */
  private bendFrom(a: V2): V2 | null {
    const d = this.drawnTo;
    return carryOnAt(this.world.net, a) ?? (d && !this.world.net.nearestNode(a, 0.5) && Math.hypot(d.at.x - a.x, d.at.y - a.y) < 0.5 ? d.dir : null);
  }
  /** Curve, from open ground or partway along a road (nothing to bend out of): the next click is where the road bends, not its end. */
  private get bendPointNext(): boolean {
    return this.bendNow === 'curve' && !this.curve && this.roadType !== 'ramp' && !this.single && this.pts.length === 1 && !this.bendFrom(this.pts[0]);
  }
  /** The pointer's way since a road drag began (for a Curve drag with nothing to bend out of). */
  private dragPath: V2[] = [];
  /** The bend of a Curve drag from pts[0] to `end`: the curve passes through the point of the drag furthest off the straight line. */
  private dragBend(end: V2): V2 {
    const a = this.pts[0], d = { x: end.x - a.x, y: end.y - a.y }, L = Math.hypot(d.x, d.y) || 1;
    let far = { x: (a.x + end.x) / 2, y: (a.y + end.y) / 2 }, off = 2; // (wobbles under 2 m off the line: a straight road)
    for (const q of this.dragPath) {
      const o = Math.abs((q.x - a.x) * d.y - (q.y - a.y) * d.x) / L;
      if (o > off) { off = o; far = q; }
    }
    // (a quadratic's middle is a quarter of each end and half its control point)
    return { x: 2 * far.x - (a.x + end.x) / 2, y: 2 * far.y - (a.y + end.y) / 2 };
  }
  /** Note the end of a road just drawn, to bend out of with the next. */
  private drew(c: Cubic): void {
    this.drawnTo = { at: { x: c.p3.x, y: c.p3.y }, dir: tangent(c, 1) };
  }

  /**
   * The Loop / Line switch for a new bus route, tram line or subway: a loop (the last stop joins back to the first)
   * unless the player picks Line, which runs from the first stop to the last and back.
   */
  shuttle = false;
  /** A tool in hand that draws a line which may be a Line rather than a Loop (anything but a railway). */
  get shapeTool(): boolean {
    return this.tool === 'busRoute' || this.tool === 'tramRoute' || this.tool === 'metroLine';
  }
  /** A Line rather than a Loop, for the line being drawn. */
  private get drawShuttle(): boolean {
    return this.shuttle && this.shapeTool;
  }
  setShuttle(on: boolean): void {
    this.shuttle = on;
    this.refresh();
    this.ev.onToolChange();
  }

  /** The Straight / Curve switch for new roads (roadBend.ts). Straight unless the player picks Curve. */
  bendMode: BendMode = 'straight';
  /** How the road being drawn goes: Shift (with a mouse) makes a Curve road straight, the old Shift-means-plain habit. */
  get bendNow(): BendMode {
    return this.bendMode === 'curve' && !this.keys.has('shift') ? 'curve' : 'straight';
  }
  setBendMode(m: BendMode): void {
    this.bendMode = m;
    this.pts = this.pts.slice(0, 1);
    this.refresh();
    this.ev.onToolChange();
  }

  /** Last angle snap applied to the draft (shown in the tooltip). */
  private angleNote = '';
  /** The last road pointed at with the road tool: drawing near its angle (or square to it) snaps onto it. */
  private parallelRef: { seg: number; dir: V2 } | null = null;
  /** Whether the draft is snapped to parallelRef (that road is then lit up). */
  private parallelOn = false;

  /**
   * Pointing at a road takes its direction as the one to draw parallel to. Not the road being drawn from (that
   * one squares up on its own), and not a road the draft only crosses or ends on while it is lined up already.
   */
  private pickParallelRef(p: V2): void {
    const net = this.world.net, a = this.pts[0];
    if (a && Math.hypot(p.x - a.x, p.y - a.y) < 15) return;
    const hit = net.nearestSeg(p, 30);
    if (!hit || hit.d > net.halfWidth(hit.seg) + 2 || hit.seg.id === this.parallelRef?.seg) return;
    if (a && net.nearestSeg(a, 5, (s) => s === hit.seg)) return;
    if (a && this.parallelRef && !this.curve && !this.keys.has('shift') && net.segs.has(this.parallelRef.seg) && snapToRef(a, this.snap(p), this.parallelRef.dir)) return;
    this.parallelRef = { seg: hit.seg.id, dir: tangent(net.cubic(hit.seg), hit.t) };
  }

  /** Square up a straight road (squareUp.ts). Shift turns this off. */
  private snapAngle(a: V2, end: V2): V2 {
    this.angleNote = '';
    this.parallelOn = false;
    if (this.keys.has('shift')) return end;
    const s = squareUp(this.world.net, a, end, this.parallelRef);
    this.angleNote = s.note;
    this.parallelOn = s.parallel;
    return s.pt;
  }

  private hoverSeg(filter?: (s: RSeg) => boolean) {
    return this.mouse ? this.world.net.nearestSeg(this.mouse, 6, filter) : null;
  }

  // ------------------------------------------------------------ actions

  /** Show what is at p in the inspector: a building, a bus route, a junction, a road or a district. */
  private inspectAt(p: V2): void {
    const w = this.world;
    const b = w.buildingAt(p);
    const rt = b ? null : w.routeAt(p);
    const j = b || rt ? null : w.junctionAt(p);
    const s = b || rt || j ? null : w.net.nearestSeg(p, 4);
    const dz = b || rt || j || s ? undefined : w.districts.at(p.x, p.y);
    this.selected = b ? { building: b.id } : rt ? { route: rt.id } : j ? { node: j.id } : s ? { seg: s.seg.id } : dz ? { district: dz.id } : null;
    if (!b) this.ev.onPick?.(p); // (a car under the click wins over the road: see main.ts)
    this.selectedAt = p;
    if (!this.selected) this.ev.onInfo(null);
  }

  private click(p: V2): void {
    const w = this.world;
    if (this.highlight) { this.highlight = null; this.refresh(); }
    if (this.tool === 'connect') { this.pickForConnection(p); this.refresh(); return; }
    if (this.tool === 'stopAdd' || this.tool === 'stopRemove') { this.editStop(p); this.refresh(); return; }
    if (this.remote && this.tool !== 'inspect') { this.clickOnline(p, this.remote); this.refresh(); return; }
    switch (this.tool) {
      case 'inspect': this.inspectAt(p); break;
      case 'road': {
        const sp = this.snap(p);
        if (!this.pts.length) { this.pts = [sp]; this.startLevel(sp); break; }
        if ((this.curve && this.pts.length === 1) || this.bendPointNext) { this.pts.push(p); break; }
        const c = this.draftCurve(sp)!;
        if (cubicLength(c) < 1) break;
        if (this.draftErr) { this.ev.onMessage(this.draftErr, true); break; }
        const plan = w.plots?.roadPlan(c, !!w.net.nearestSeg(c.p0, 2) || !!w.net.nearestSeg(c.p3, 2), this.roadType === 'highway' || this.roadType === 'ramp');
        const land = plan && 'error' in plan ? plan.error : plan?.influence ? null : w.plots?.downtownFee(bez(c, 0.5), true) ?? null;
        if (land) { this.ev.onMessage(land, true); break; }
        const share = this.newShare(c);
        if (share <= 0) { this.ev.onMessage(`There's already ${ROAD_TYPES[this.roadType].name === 'Avenue' ? 'an avenue' : `a ${ROAD_TYPES[this.roadType].name.toLowerCase()}`} there`, true); this.pts = [{ x: c.p3.x, y: c.p3.y }]; break; }
        const cost = this.stackCost(c) * w.constructionShare(this.roadType);
        const victims = w.roadVictims(c, this.roadType, this.level < 0, this.single);
        const err = this.condemnAndPay(victims, cost, this.roadType === 'highway');
        if (err) { this.ev.onMessage(err, true); break; }
        const ids = w.addStacked(c, this.roadType, this.level, this.decks, this.bridge, this.single || this.oneWayRoad, this.roadLanes);
        if (ids.length || w.lastMerged) {
          if (w.plots && plan && 'influence' in plan && plan.influence) w.plots.influence -= plan.influence; else w.plots?.downtownFee(bez(c, 0.5));
          let note = plan && 'influence' in plan && plan.influence ? ` ${plan.influence} influence spent crossing land you do not hold.` : '';
          if (this.roadType === 'highway' && w.career) note = ` Ribbon cutting: +${Math.round(w.career.ribbon(cubicLength(c) / 1000))} capital.`;
          w.commit();
          const merged = w.lastMerged ? ` ${Math.round(w.lastMerged)} m of the road there made ${ROAD_TYPES[this.roadType].name.toLowerCase()}.` : '';
          // (a one-way road left open at either end: traffic driving into it can't get out)
          if (this.oneWayRoad && [c.p0, c.p3].some((q) => { const n = w.net.nearestNode(q, 2); return !!n && w.net.segsAt(n.id).length < 2; })) note += ' One-way roads need a way in and a way out: join both ends to other roads.';
          this.ev.onMessage(`${ROAD_TYPES[this.roadType].name}${this.level < 0 ? ' tunnel' : ''}${this.decks > 1 ? `, ${this.decks} decks,` : ''} built (${Math.round(cubicLength(c))} m, $${fmt(cost)})${victims.length ? `. ${victims.length} building${victims.length > 1 ? 's' : ''} condemned.` : '.'}${merged}${note}${w.connectHint(c, this.roadType)}`);
        }
        this.drew(c);
        this.pts = [{ x: c.p3.x, y: c.p3.y }]; // keep drawing from the end
        break;
      }
      case 'addLane':
      case 'removeLane': {
        const hit = w.net.nearestSeg(p, 6);
        if (!hit) break;
        const adding = this.tool === 'addLane', ch = w.laneChange(hit.seg.id, adding ? 1 : -1);
        if ('error' in ch) { this.ev.onMessage(ch.error, true); break; }
        if (ch.cost) {
          const err = w.economy.trySpend(ch.cost, 'construction');
          if (err) { this.ev.onMessage(err, true); break; }
        }
        ch.apply();
        w.commit();
        this.ev.onMessage(laneNote(hit.seg.type, ch.lanes, adding, ch.cost ? ` ($${fmt(ch.cost)})` : ''));
        break;
      }
      case 'oneWay': {
        const hit = w.net.nearestSeg(p, 6);
        if (!hit) break;
        const at = w.net.pointAt(hit.seg, 0.5), land = w.plots && !w.plots.shared(at) ? w.plots.landError(at) : null;
        if (land) { this.ev.onMessage(land, true); break; }
        const r = w.cycleOneWay(hit.seg.id);
        if ('error' in r) { this.ev.onMessage(r.error, true); break; }
        w.commit();
        this.ev.onMessage(r.text);
        break;
      }
      case 'bulldoze': {
        if (this.digging) {
          const under = this.tunnelAt(p);
          if (under) this.digSpans(whole(tunnelRun(w.net, under.seg)));
          else this.ev.onMessage('No tunnel there: they show in purple.', true);
          break;
        }
        const b = w.buildingAt(p);
        if (w.plots) {
          const hitRoad = b ? null : this.roadToClear(p);
          const span = hitRoad ? w.bulldozeSpan(hitRoad.seg, hitRoad.t) : null;
          const at = b ? centreOf(b) : hitRoad && span ? w.net.pointAt(hitRoad.seg, (span[0] + span[1]) / 2) : null;
          if (!at) break;
          const err = (hitRoad && w.plots.shared(at) ? SHARED_ROAD_LOCKED : null) ?? w.plots.landError(at) ?? w.plots.downtownFee(at);
          if (err) { this.ev.onMessage(err, true); break; }
        }
        if (b) {
          const price = this.clearCost([b]);
          const err = this.clearAndPay([b]);
          if (err) { this.ev.onMessage(err, true); break; }
          w.commit();
          this.ev.onMessage(handPlacedOnly(b.kind) ? `${KIND_NAMES[b.kind] ?? 'Building'} bulldozed${price ? ` ($${fmt(price)} to clear)` : ''}.` : `${KIND_NAMES[b.kind] ?? 'Home'} bought out for $${fmt(price)} and bulldozed. The neighbours noticed.`);
          break;
        }
        const hit = this.roadToClear(p);
        if (!hit && w.net.nearestSeg(p, 4)) this.ev.onMessage(TUNNEL_BELOW, true);
        if (hit) {
          // (a long road goes a stretch at a time: see bulldozeSpan)
          const [t0, t1] = w.bulldozeSpan(hit.seg, hit.t), piece = w.bulldozePiece(hit.seg, hit.t), len = cubicLength(w.net.cubic(piece));
          w.net.removeSeg(piece.id);
          w.commit();
          this.ev.onMessage(`${Math.round(len)} m of road removed${t0 > 0 || t1 < 1 ? '. Click again for more, or drag a box over all of it' : ''}.`);
        }
        break;
      }
      case 'subdivide': {
        const hit = w.net.nearestSeg(p, 6, (s) => hasAccess(s));
        if (!hit) { this.ev.onMessage('Click a street, avenue or stroad to line it with houses', true); break; }
        if (w.plots) {
          const tg = tangent(w.net.cubic(hit.seg), hit.t), off = w.net.halfWidth(hit.seg) + 15;
          const sides = [1, -1].map((s) => ({ x: hit.pt.x + tg.y * s * off, y: hit.pt.y - tg.x * s * off }));
          const err = sides.map((q) => w.plots!.landError(q)).find((e) => e) ?? w.plots.downtownFee(hit.pt);
          if (err) { this.ev.onMessage(err, true); break; }
        }
        const n = w.subdivide(hit.seg);
        setZone(hit.seg, 0, 'res-low');
        if (n) { w.commit(); this.ev.onMessage(`${n} houses built. Every one comes with a two-car driveway.`); }
        else this.ev.onMessage('No room for houses here', true);
        break;
      }
      case 'busRoute': case 'tramRoute': {
        const tram = this.tool === 'tramRoute';
        if (closesLoop(this.pts, p, this.loopReach(), false)) {
          // Closing the loop: buy enough vehicles for one every few minutes (and, for a tram, the track).
          const { vehicles: buses, cost } = openLine(this.pts, tram, w.net, this.drawShuttle);
          const err = w.economy.trySpend(cost, 'construction');
          if (err) { this.ev.onMessage(err, true); break; }
          const r = w.addRoute(this.pts, buses, tram, false, false, this.drawShuttle);
          this.pts = [];
          w.commit();
          this.ev.onToolChange();
          this.ev.onMessage(`${r.name} opened: ${r.stops.length} stops, ${buses} ${vehicleWord(tram, buses)}${r.shuttle ? ' back and forth between its two ends' : ''} ($${fmt(cost)}${tram ? ' with the track' : ''}). ${tram ? 'The streetcar is back.' : "The car dealers' association is concerned."}`);
          break;
        }
        const hit = w.net.nearestSeg(p, 12, transitRoad);
        if (!hit) { this.ev.onMessage(`${tram ? 'Tram' : 'Bus'} stops go on streets, avenues and stroads`, true); break; }
        this.pts.push(hit.pt);
        this.ev.onMessage(this.pts.length === 1 ? `First stop placed. Add more stops, then click the first stop again (ringed in white), or Finish, to ${this.drawShuttle ? 'open the line from this end to the last' : 'close the loop'}.` : `Stop ${this.pts.length} placed`);
        break;
      }
      case 'metroLine': case 'railLine': {
        // A subway (or a railway, the same above ground): stations anywhere on land, 150 m apart or more; click the
        // first again to close the loop.
        const rail = this.tool === 'railLine', shuttle = this.drawShuttle;
        if (closesLoop(this.pts, p, this.loopReach(), true)) {
          const { vehicles, cost } = openLine(this.pts, rail ? 'rail' : 'metro', undefined, shuttle);
          const err = w.economy.trySpend(cost, 'construction');
          if (err) { this.ev.onMessage(err, true); break; }
          const r = w.addRoute(this.pts, vehicles, false, true, rail, shuttle);
          this.pts = [];
          w.commit();
          this.ev.onMessage(`${r.name} opened: ${r.stops.length} stations, ${vehicles} trains${shuttle ? ' back and forth between its two ends' : ''} ($${fmt(cost)} with the ${rail ? 'track' : 'tunnels'}). People within 800 m of a station leave the car at home${rail ? '; freight rail yards near a station send goods along it' : ''}.`);
          break;
        }
        const site = this.stationAt(p);
        if (typeof site === 'string') { this.ev.onMessage(site, true); break; }
        this.pts.push(site);
        this.ev.onMessage(this.pts.length === 1 ? `First station placed. Put stations where people live and work, then click the first one again (ringed in white), or Finish, to ${shuttle ? 'open the line from this end to the last' : 'close the loop'}.` : `Station ${this.pts.length} placed`);
        break;
      }
      case 'interchange': {
        const fit = w.fitInterchange(this.ixKind, p, this.ixFlip, this.ixScale, this.rampLanes);
        if (!('plan' in fit)) { this.ev.onMessage(fit.error, true); break; }
        const plan = fit.plan;
        const land = w.plots ? w.plots.landError(plan.site.X) ?? w.plots.downtownFee(plan.site.X) : null;
        if (land) { this.ev.onMessage(land, true); break; }
        if (fit.adjusted) { this.ixScale = fit.scale; this.ixFlip = fit.flip; }
        const problem = w.interchangeProblem(plan);
        if (problem) { this.ev.onMessage(problem, true); break; }
        const price = w.interchangePrice(plan);
        const err = this.condemnAndPay(price.victims, price.build, true, false);
        if (err) { this.ev.onMessage(err, true); break; }
        const gone = w.buildInterchange(plan);
        if (typeof gone === 'string') { this.ev.onMessage(gone, true); break; }
        w.commit();
        const mv = checkMovements(w.net.snapshot(), plan.site.X, 420 * this.ixScale + 80);
        this.ev.onMessage(`${INTERCHANGES[this.ixKind].name} built for $${fmt(price.build)}${gone ? `, ${gone} building${gone > 1 ? 's' : ''} taken ($${fmt(price.buyouts)})` : ''}. Connects ${mv.possible} of ${mv.total} movements${mv.missing.length ? `; missing ${mv.missing[0]}${mv.missing.length > 1 ? ` and ${mv.missing.length - 1} more` : ''}` : ''}.`);
        break;
      }
      case 'roundabout':
      case 'bigRoundabout': {
        const j = w.junctionAt(p);
        if (!j) { this.ev.onMessage('Click a junction where three or more roads meet', true); break; }
        this.applyJunction(j, this.tool);
        break;
      }
      case 'zone': case 'fill': case 'dig': case 'raise': case 'lower': case 'flatten': case 'smooth': case 'plant': case 'district': break; // painting happens on pointer down/move
      case 'claim': {
        const plots = w.plots;
        if (!plots) break;
        const k = plots.at(p);
        if (plots.owned.has(k)) { // your own: the second click gives it up
          if (this.givingUp !== k) { this.givingUp = k; break; }
          this.givingUp = -1;
          const refund = plots.giveUpRefund(k);
          plots.giveUp(k);
          plots.clearUnheldZones(w.net);
          w.commit();
          this.ev.onMessage(`Plot given up${refund ? `: ${refund} influence back` : ''}. What stands on it stays, but it is nobody's now.`);
          break;
        }
        this.givingUp = -1;
        const cost = plots.claimCost(k), err = plots.claim(k);
        if (err) { this.ev.onMessage(err, true); break; }
        w.commit();
        this.ev.onMessage(`${PLOT_CLASSES[plots.classOf(k)].name} plot claimed${cost ? ` for ${cost} influence` : ' (your first is free)'}. ${PLOT_CLASSES[plots.classOf(k)].blurb}`);
        break;
      }
      default: {
        const plan = w.planAt(this.tool as BuildingKind, p, this.style, true, this.sizeFor(this.tool as BuildingKind));
        if (!plan) { this.ev.onMessage('Must face a street, avenue or stroad', true); break; }
        if (!plan.ok) { this.ev.onMessage(plan.why ?? 'Blocked by a road or another lot', true); break; }
        const centre = centreOf(plan.b);
        const land = w.plots ? w.plots.landError(centre) ?? w.plots.downtownFee(centre) : null;
        if (land) { this.ev.onMessage(land, true); break; }
        if (isUtility(plan.b.kind) || isTerminal(plan.b.kind)) { // utilities and terminals are public works: the city pays to build them
          const pay = w.economy.trySpend(KINDS[plan.b.kind].cost * sizeCost(plan.b) + (plan.fill?.cost ?? 0), 'construction');
          if (pay) { this.ev.onMessage(pay, true); break; }
        }
        plan.b.handPlaced = true;
        w.place(plan.b, plan.fill);
        this.style++; // (the next one differs)
        w.commit();
        this.ev.onMessage(`${plan.b.sign?.text ?? plan.b.kind}${plan.b.size ? ` (${modelName(plan.b.kind, plan.b.size).toLowerCase()})` : ''} opened with ${plan.b.spaces.length} parking spaces${plan.fill ? `, on ground filled in from the water ($${fmt(plan.fill.cost)} of it)` : ''}`);
      }
    }
    this.refresh();
  }

  /** What a press with the Move tool at p takes hold of (a junction or end near it, or else the road). */
  /** Where a drag settles (moveSnap.ts). Shift: just where it is. */
  private moveSnapped(grab: MoveGrab, from: V2, to: V2): MoveSnap {
    const d = { x: to.x - from.x, y: to.y - from.y };
    if (this.keys.has('shift') || Math.hypot(d.x, d.y) < 1) return { d: { x: Math.round(d.x * 2) / 2, y: Math.round(d.y * 2) / 2 }, note: '', guides: [] };
    const tol = Math.min(14, Math.max(4, this.metresPerPx(this.touched ? 16 : 10)));
    const key = `${JSON.stringify(grab)}:${d.x}:${d.y}:${tol}:${this.world.net.version}`;
    if (this.moveSnapAt?.key === key) return this.moveSnapAt.snap;
    const s = snapMove(this.world, grab, d, tol);
    const snap = s.note ? s : { ...s, d: { x: Math.round(d.x * 2) / 2, y: Math.round(d.y * 2) / 2 } };
    this.moveSnapAt = { key, snap };
    return snap;
  }
  private moveSnapAt: { key: string; snap: MoveSnap } | null = null;

  private moveGrabAt(p: V2): MoveGrab | null {
    return grabAt(this.world, p, Math.min(20, Math.max(6, this.metresPerPx(this.touched ? FINGER_PX : 6))));
  }

  /** The move a drag from `from` to `to` would make (worked out again only when the drag gets somewhere new). */
  private movePlan(grab: MoveGrab, from: V2, to: V2): MovePlan | string {
    const { d } = this.moveSnapped(grab, from, to);
    const key = `${JSON.stringify(grab)}:${d.x}:${d.y}:${this.world.net.version}`;
    if (this.movePlanned?.key !== key) this.movePlanned = { key, plan: planMove(this.world, grab, d) };
    return this.movePlanned.plan;
  }

  /** Let go of what the Move tool held: moved here (single player), or asked of the server. */
  private finishMove(grab: MoveGrab, from: V2, to: V2): void {
    const w = this.world, plan = this.movePlan(grab, from, to);
    this.movePlanned = null;
    this.ev.onInfo(null);
    if (Math.hypot(to.x - from.x, to.y - from.y) < 1) { this.ev.onMessage('Press on a road and drag it to where it should go. Press on a junction or a dead end to move just that point.'); return; }
    if (typeof plan === 'string') { this.ev.onMessage(plan, true); return; }
    if (this.drafting?.()) { this.ev.onMessage("Moving roads isn't part of a blueprint: put the blueprint away first.", true); return; }
    if (this.remote) {
      // (named by where it was grabbed: a node by itself, a road by the point on it under the press)
      const at = 'node' in grab ? w.net.nodes.get(grab.node)! : w.net.nearestSeg(from, 30, (s) => s.id === grab.seg)?.pt ?? from;
      this.remote({ t: 'move', p: { x: at.x, y: at.y }, d: plan.d, ...('node' in grab ? { node: true } : {}) });
      return;
    }
    const price = this.clearCost(plan.victims);
    if (price > w.economy.cash && !w.economy.unlimited) { this.ev.onMessage(`That costs $${fmt(price)} in buyouts, and the city hasn't got it.`, true); return; }
    const r = applyMove(w, plan);
    if (typeof r === 'string') { this.ev.onMessage(r, true); return; }
    if (price) w.economy.trySpend(price, 'construction');
    w.commit();
    this.ev.onMessage(moveText(plan, r) + (price ? ` (${fmt(price)} in buyouts.)` : ''));
  }

  /** The Move tool's preview: what is held and where it would go, or (nothing held) what a press would take. */
  private previewMove(p: V2 | null): void {
    const w = this.world, net = w.net, h = this.moveHold;
    if (!h) {
      const grab = p && this.moveGrabAt(p);
      if (!grab) return;
      if ('node' in grab) { const n = net.nodes.get(grab.node)!; this.marker(n, 0, HILITE, Math.max(4, this.metresPerPx(10))); for (const s of net.segsAt(n.id)) this.ribbon(net.cubic(s), net.halfWidth(s) * 2 + 2, 0, HILITE, s); }
      else for (const { seg } of net.stretch(grab.seg)) this.ribbon(net.cubic(seg), net.halfWidth(seg) * 2 + 2, 0, HILITE, seg);
      return;
    }
    const plan = this.movePlan(h.grab, h.from, h.to);
    if (typeof plan === 'string') {
      this.marker(h.to, 0, BAD, Math.max(4, this.metresPerPx(10)));
      if ('seg' in h.grab) for (const { seg } of net.stretch(h.grab.seg)) this.ribbon(net.cubic(seg), net.halfWidth(seg) * 2 + 2, 0, BAD, seg);
      this.ev.onInfo(`<p class="hint">${plan}</p>`);
      return;
    }
    const snap = this.moveSnapped(h.grab, h.from, h.to);
    this.ev.onInfo(snap.note ? `<p class="hint">Snapped: ${snap.note} <small>(Shift: free)</small></p>` : null);
    for (const [a, b] of snap.guides) if (Math.hypot(b.x - a.x, b.y - a.y) > 1) this.ribbon(straight(a, b), Math.max(1, this.metresPerPx(2)), 0.4, HILITE);
    // (where it was, faint; where it goes, and what bends with it, in blue; what it lands on in red; what goes with it, at its new place)
    for (const { seg } of plan.pieces) this.ribbon(net.cubic(seg), net.halfWidth(seg) * 2, 0, HILITE, seg);
    for (const { seg, c } of plan.pieces) this.ribbon(c, net.halfWidth(seg) * 2 + 2, 0.3, GOOD);
    for (const { seg, c } of plan.bent) this.ribbon(c, net.halfWidth(seg) * 2 + 1, 0.3, GOOD);
    for (const id of plan.moves.keys()) this.marker(plan.moves.get(id)!, 0.3, GOOD, Math.max(3, this.metresPerPx(7)));
    for (const b of plan.victims) this.lot(b, BAD);
    if (plan.follow.length <= 300) for (const [b, nb] of plan.follow) if (Math.hypot(nb.ox - b.ox, nb.oy - b.oy) > 0.5) this.lot(nb, GOOD);
  }

  /** The road the bulldozer would take at p: what it lights is what a click takes (and further out, the further out the view). */
  private roadToClear(p: V2) {
    return this.world.net.nearestSeg(p, Math.min(20, Math.max(6, this.metresPerPx(6))), (s) => !s.tunnel);
  }

  /** Ask the server to clear this building, unless it has been asked already and the map doesn't show the answer yet. */
  private sendClearBuilding(b: Building, p: V2, send: NonNullable<Tools['remote']>): void {
    if (this.clicks.buildingGoing(b.id)) return;
    this.clicks.add({ kind: 'building', id: b.id });
    send({ t: 'bulldoze', p });
  }

  /** The same for the stretch of this road at t. `at`, on the line of the road, is where the server can't miss it. */
  private sendClearRoad(s: RSeg, t: number, at: V2, send: NonNullable<Tools['remote']>): void {
    if (this.clicks.roadGoing(s.id, t)) return;
    this.clicks.add({ kind: 'road', seg: s.id, span: this.world.bulldozeSpan(s, t), was: segState(s) });
    send({ t: 'bulldoze', p: at });
  }

  /** A box's road: all of this one, named by its ends (shared.ts isWholeRoad), so the server takes what the box lit. */
  private sendClearWhole(s: RSeg, send: NonNullable<Tools['remote']>): void {
    if (this.clicks.roadGoing(s.id, 0.5)) return;
    this.clicks.add({ kind: 'road', seg: s.id, span: [0, 1], was: segState(s) });
    send(wholeRoadCommand(this.world, s));
  }

  /** Online: turn a click into a command for the server (which checks it, does it and tells everyone). */
  private clickOnline(p: V2, send: (cmd: Command) => void): void {
    switch (this.tool) {
      case 'road': {
        const sp = this.snap(p);
        if (!this.pts.length) { this.pts = [sp]; this.startLevel(sp); return; }
        if ((this.curve && this.pts.length === 1) || this.bendPointNext) { this.pts.push(p); return; }
        const c = this.draftCurve(sp)!;
        if (cubicLength(c) < 1) return;
        if (this.draftErr) { this.ev.onMessage(this.draftErr, true); return; }
        // (a road longer than the server builds at once goes as pieces, end to end, rather than an error: in the
        // shared world as one command, built and undone all together; elsewhere as a command each)
        const pieces = roadPieces(c, this.roadPieceMax ?? ONLINE_MAX_ROAD), road = { t: 'road' as const, type: this.roadType, level: this.level, bridge: this.bridge, single: this.single || this.oneWayRoad, ...(this.roadLanes !== ROAD_TYPES[this.roadType].lanes ? { lanes: this.roadLanes } : {}), ...(this.decks > 1 ? { decks: this.decks } : {}), ...(this.roadType === 'highway' && this.roadPieceMax ? { ramps: this.rampChoice } : {}) };
        if (this.roadPieceMax) send({ ...road, c: pieces[0], ...(pieces.length > 1 ? { then: pieces.slice(1) } : {}) });
        else for (const piece of pieces) send({ ...road, c: piece });
        this.sentFrom = { x: c.p0.x, y: c.p0.y };
        this.drew(c);
        this.pts = [{ x: c.p3.x, y: c.p3.y }]; // keep drawing from the end
        return;
      }
      case 'addLane': send({ t: 'lanes', p, d: 1 }); return;
      case 'oneWay': send({ t: 'oneway', p }); return;
      case 'removeLane': send({ t: 'lanes', p, d: -1 }); return;
      case 'bulldoze': {
        if (this.digging) {
          const under = this.tunnelAt(p);
          if (under) send({ t: 'bulldoze', p: under.pt, under: true });
          else this.ev.onMessage('No tunnel there: they show in purple.', true);
          return;
        }
        // (clicked again while the first is still on its way: it would take whatever is next at that spot)
        const b = this.world.buildingAt(p), road = b ? null : this.roadToClear(p);
        if (b) { this.sendClearBuilding(b, p, send); return; }
        if (road) { this.sendClearRoad(road.seg, road.t, road.pt, send); return; }
        send({ t: 'bulldoze', p }); // (nothing this browser can see: the server says what is, or isn't, there)
        return;
      }
      case 'subdivide': send({ t: 'subdivide', p }); return;
      case 'claim': {
        const plots = this.world.plots;
        if (!plots) return;
        const k = plots.at(p);
        if (!plots.owned.has(k)) { this.givingUp = -1; send({ t: 'claim', plot: k }); }
        else if (this.givingUp !== k) this.givingUp = k; // (asks first: see draftInfo)
        else { this.givingUp = -1; send({ t: 'unclaim', plot: k }); }
        return;
      }
      case 'inspect': case 'zone': case 'fill': case 'dig': case 'raise': case 'lower': case 'flatten': case 'smooth': case 'plant': case 'district': return; // painting happens on pointer down/move
      case 'roundabout': case 'bigRoundabout': send({ t: 'roundabout', p, lanes: this.tool === 'bigRoundabout' ? 2 : 1 }); return;
      case 'interchange': {
        const fit = this.world.fitInterchange(this.ixKind, p, this.ixFlip, this.ixScale, this.rampLanes);
        if (!('plan' in fit)) { this.ev.onMessage(fit.error, true); return; }
        if (fit.adjusted) { this.ixScale = fit.scale; this.ixFlip = fit.flip; }
        send({ t: 'interchange', kind: this.ixKind, p, flip: this.ixFlip, scale: this.ixScale, lanes: this.rampLanes });
        return;
      }
      case 'metroLine': case 'railLine': {
        if (closesLoop(this.pts, p, this.loopReach(), true)) { send({ t: 'route', stops: this.pts, metro: true, ...(this.tool === 'railLine' ? { rail: true } : {}), ...(this.drawShuttle ? { shuttle: true } : {}) }); this.pts = []; return; }
        const site = this.stationAt(p);
        if (typeof site === 'string') { this.ev.onMessage(site, true); return; }
        this.pts.push(site);
        this.ev.onMessage(this.pts.length === 1 ? `First station placed. Put stations where people live and work, then tap the first one again (ringed in white), or Finish, to ${this.drawShuttle ? 'open the line from this end to the last' : 'close the loop'}.` : `Station ${this.pts.length} placed`);
        return;
      }
      case 'busRoute': case 'tramRoute': {
        const tram = this.tool === 'tramRoute';
        if (closesLoop(this.pts, p, this.loopReach(), false)) { send({ t: 'route', stops: this.pts, ...(tram ? { tram } : {}), ...(this.drawShuttle ? { shuttle: true } : {}) }); this.pts = []; return; }
        const hit = this.world.net.nearestSeg(p, 12, transitRoad);
        if (!hit) { this.ev.onMessage(`${tram ? 'Tram' : 'Bus'} stops go on streets, avenues and stroads`, true); return; }
        this.pts.push(hit.pt);
        this.ev.onMessage(this.pts.length === 1 ? `First stop placed. Add more stops, then tap the first stop again (ringed in white), or Finish, to ${this.drawShuttle ? 'open the line from this end to the last' : 'close the loop'}.` : `Stop ${this.pts.length} placed`);
        return;
      }
      default: { const size = this.sizeFor(this.tool as BuildingKind); send({ t: 'place', kind: this.tool as BuildingKind, p, seed: this.style++, ...(size === 'medium' ? {} : { size }) }); }
    }
  }

  /**
   * Where a station clicked at p goes (beside the road, if p is on one: see stationSite), or why it can't (in the
   * water, no clear ground by the road, or too close to the last one).
   */
  private stationAt(p: V2): V2 | string {
    const q = stationSite(this.world.net, p);
    if (!q) return 'Stations go beside the road, not on it: there is no room here.';
    if (isWater(q.x, q.y)) return 'Stations go on land (the tunnels may run under water).';
    if (this.pts.some((s) => Math.hypot(s.x - q.x, s.y - q.y) < STATION_GAP)) return `Too close to another station: put them ${STATION_GAP} m apart or more.`;
    return q;
  }

  /** How far from a line's first stop a tap still lands on it: a fingertip on the screen, in metres (closesLoop). */
  private loopReach(): number {
    return this.metresPerPx(FINGER_PX);
  }

  /**
   * The stops of the line being drawn, the size of a fingertip whatever the zoom (a subway's stations are under
   * the ground, out of sight), the first in white with a ring round it: a tap inside the ring (or Finish) opens the
   * line, and the ring goes blue when the tap would. With them, the stops of the lines already running (in their
   * colours: a subway's or railway's stations with those tools, bus and tram stops with theirs).
   */
  private lineStops(station: boolean, closing: boolean): void {
    const px = this.metresPerPx(1), dot = Math.max(station ? 8 : 5, 9 * px);
    // (solid, with a dark edge, to stand out on any ground)
    const stop = (q: V2, color: number, r: number, order: number) => { this.marker(q, 0, 0x1d2733, r + Math.max(1.5, 2.5 * px), order, 0.9); this.marker(q, 0, color, r, order + 1, 0.95); };
    for (const r of this.world.routes) if (!!r.metro === station) for (const q of r.stops) stop(q, parseInt(r.color.slice(1), 16), dot * 0.8, 12);
    this.pts.forEach((q, k) => stop(q, k ? HILITE : 0xffffff, k ? dot : dot * 1.3, 14));
    if (this.pts.length < 2) return;
    const reach = Math.max(this.loopReach(), station ? 40 : 20);
    this.ring(this.pts[0], reach, closing ? GOOD : 0xffffff, Math.max(2, 4 * px), closing ? 0.95 : 0.85);
  }

  private ring(p: V2, r: number, color: number, width: number, opacity: number): void {
    const mat = this.ghostMat.clone();
    Object.assign(mat, { opacity, side: THREE.DoubleSide });
    mat.color.set(color);
    const m = new THREE.Mesh(new THREE.RingGeometry(Math.max(0, r - width), r, 48), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(p.x, 1.2, -p.y);
    m.renderOrder = 16;
    this.preview.add(m);
  }

  /**
   * The one way to build over people: check the money (and, in a career, the
   * political capital), then pay construction and buyouts and clear the land.
   */
  private condemnAndPay(victims: Building[], build: number, highway: boolean, remove = true): string | null {
    const w = this.world, e = w.economy;
    const kept = handPlacedInWay(victims); // (what was placed by hand goes only when bulldozed)
    if (kept) return kept;
    const buyouts = w.buyoutCost(victims);
    const money = e.canSpend(build + buyouts, highway);
    if (money) return money;
    if (w.career) { const pc = w.career.condemn(victims, e.clock); if (pc) return pc; }
    if (build) e.trySpend(build, 'construction', highway);
    if (buyouts) e.trySpend(buyouts, 'buyouts');
    if (remove) for (const b of victims) w.removeBuilding(b.id);
    return null;
  }

  /**
   * What bulldozing these buildings costs: a buyout for what developers built, but what the city placed itself
   * (a police station, a power plant, a park) never costs more to clear than it cost to build.
   */
  private clearCost(bs: Building[]): number {
    const w = this.world;
    return bs.reduce((m, b) => m + (handPlacedOnly(b.kind) ? Math.min(w.buyoutCost([b]), isUtility(b.kind) || isTerminal(b.kind) ? KINDS[b.kind].cost * sizeCost(b) : 0) : w.buyoutCost([b])), 0);
  }

  /** Bulldoze buildings, paying clearCost (and, in a career, the political price of homes): why not, or null. */
  private clearAndPay(bs: Building[]): string | null {
    const w = this.world, e = w.economy, cost = this.clearCost(bs);
    const money = e.canSpend(cost, false);
    if (money) return money;
    const homes = bs.filter((b) => !handPlacedOnly(b.kind));
    if (w.career && homes.length) { const pc = w.career.condemn(homes, e.clock); if (pc) return pc; }
    if (cost) e.trySpend(cost, 'buyouts');
    for (const b of bs) w.removeBuilding(b.id);
    return null;
  }

  /** Rebuild a junction as a roundabout. */
  applyJunction(j: RNode, kind: JunctionTool): void {
    const w = this.world;
    const lanes = kind === 'bigRoundabout' ? 2 : 1;
    if (this.remote) { this.remote({ t: 'roundabout', p: { x: j.x, y: j.y }, lanes }); return; }
    const victims = w.roundaboutVictims(j.id, lanes), cost = roundaboutCost(lanes) + w.buyoutCost(victims);
    const pay = w.economy.trySpend(cost, 'construction');
    if (pay) { this.ev.onMessage(pay, true); return; }
    const err = w.makeRoundabout(j.id, lanes);
    if (err) { w.economy.cash += cost; w.economy.today.construction -= cost; } // refund
    if (err) { this.ev.onMessage(err, true); return; }
    if (this.selected?.node === j.id) this.selected = null;
    this.ev.onInfo(null);
    w.commit();
    this.ev.onMessage(`${lanes === 2 ? 'Large roundabout' : 'Roundabout'} built ($${fmt(cost)}${victims.length ? ` with ${victims.length} building${victims.length > 1 ? 's' : ''} bought out` : ''}). Yield to traffic already on the ring.`);
  }

  // ------------------------------------------------------------ previews

  /** Rebuild the preview ghost for the current tool and mouse position. */
  refresh(): void {
    if (this.aiming) { const a = this.aimPoint(); this.mouse = this.pickWorld(a.x, a.y); }
    for (const c of [...this.preview.children]) { (c as THREE.Mesh).geometry?.dispose(); this.preview.remove(c); }
    this.view.invalidate();
    this.readout = null; // (until the road tool sets it again below: the next frame hides the label otherwise)
    const w = this.world;
    if (this.box) { this.previewArea(this.box); return; }
    if (this.highlight) {
      for (const id of this.highlight.segs) {
        const s = w.net.segs.get(id);
        if (s) this.ribbon(w.net.cubic(s), w.net.halfWidth(s) * 2 + 4, 0, HILITE, s);
      }
      this.marker(this.highlight.at, 0, HILITE, 8);
    }
    // Inspecting a police station, a park, a school...: how far its good reaches, and the homes inside that.
    const sb = this.tool === 'inspect' && this.selected?.building !== undefined ? w.buildings.get(this.selected.building) : undefined;
    if (sb) this.reach(sb.kind, centreOf(sb), sb.scale);
    if (this.tool === 'connect') {
      const c = this.connection();
      for (const q of this.pts) this.marker(q, 0, HILITE, 9);
      if (typeof c !== 'string') {
        this.ghost(c.plan.ramps, true); // (the ramps that fit, in blue)
        for (const b of w.interchangeVictims(c.plan)) this.lot(b, BAD);
        // The movements that did not fit, in red: the way a driver would want to go, through the crossing.
        for (const f of c.failed) {
          const [a, x, b] = f.path, h = (f.level + 0.5) * LEVEL_H;
          this.ribbon(quadToCubic(a, { x: 2 * x.x - (a.x + b.x) / 2, y: 2 * x.y - (a.y + b.y) / 2 }, b), 7, h, BAD);
        }
      }
      const hit = this.mouse && w.net.nearestSeg(this.mouse, 30, (s) => s.type !== 'ramp' && s.type !== 'ring');
      if (hit) this.ribbon(w.net.cubic(hit.seg), w.net.halfWidth(hit.seg) * 2 + 2, 0, HILITE, hit.seg);
      return;
    }
    if (this.tool === 'road' && this.junctionPreview && typeof this.junctionPreview.plan !== 'string') {
      const jp = this.junctionPreview.plan;
      this.drawJunctions([jp], () => jp.theirs.buildings.length + jp.theirs.cuts.length > 0);
      return;
    }
    if (this.tool === 'road' && this.roadTail && !this.pts.length) this.marker(this.roadTail, Math.max(0, this.level) * LEVEL_H, GOOD, Math.max(3, this.metresPerPx(FINGER_PX * 0.6)));
    const p = this.mouse;
    if (this.tool === 'move') { this.previewMove(p); return; }
    if (!p) { if (this.lineTool) this.lineStops(this.tool === 'metroLine' || this.tool === 'railLine', false); return; }
    if (this.tool === 'road') {
      const sp = this.snap(p);
      this.pickParallelRef(p);
      this.marker(sp, Math.max(0, this.level) * LEVEL_H, GOOD);
      const c = this.draftCurve(this.curve && this.pts.length === 1 ? sp : sp);
      if (c && this.parallelOn) {
        const rs = w.net.segs.get(this.parallelRef!.seg);
        if (rs) this.ribbon(w.net.cubic(rs), w.net.halfWidth(rs) * 2 + 2, 0, HILITE, rs);
      }
      if (c) {
        this.setReadout(c);
        for (const b of w.roadVictims(c, this.roadType, this.level < 0, this.single)) this.lot(b, BAD);
        const width = this.roadType === 'highway' && !this.single ? highwaySpacing(ROAD_TYPES.highway.lanes) + roadWidth(ROAD_TYPES.highway, 3) : roadWidth(ROAD_TYPES[this.roadType], this.roadLanes);
        if (this.level < 0) this.ribbon(c, width, 0, this.draftErr ? BAD : TUNNEL); // (a tunnel is out of sight: its line on the ground)
        else {
          // A ghost of the road itself: its surface, lanes, deck and pillars, see-through (red if it cannot be built).
          const lv = this.level, lanes = this.roadLanes;
          const curves = this.roadType === 'highway' && !this.single ? (() => { const [fwd, back] = w.highwayCarriageways(c); return [...fwd, ...back]; })() : [c];
          // (at its ends, the height of what it joins there: it climbs or drops from that to the height chosen)
          const L0 = w.net.levelNear(c.p0, lv, undefined, false, this.roadType), L1 = w.net.levelNear(c.p3, lv, undefined, false, this.roadType), lvAt = (q: V2) => (Math.hypot(q.x - c.p0.x, q.y - c.p0.y) < 30 ? L0 : Math.hypot(q.x - c.p3.x, q.y - c.p3.y) < 30 ? L1 : lv);
          // (a stacked road's upper decks stay at their own heights, end to end)
          const decks = Array.from({ length: this.decks - 1 }, (_, d) => ({ type: this.roadType, lanes, pieces: curves.map((k) => ({ c: k, l0: lv + d + 1, l1: lv + d + 1, free0: true, free1: true })) }));
          this.ghost([{ type: this.roadType, lanes, pieces: curves.map((k) => ({ c: k, l0: lvAt(k.p0), l1: lvAt(k.p3), free0: true, free1: true })) }, ...decks], !this.draftErr, true);
        }
        const ramps = this.draftErr ? null : this.rampsPreview(c);
        if (ramps) this.drawJunctions(ramps.result.plans, (jp) => ramps.result.left.some((l) => l.j === jp.j));
        if (ROAD_TYPES[this.roadType].oneWay || this.single || this.oneWayRoad) this.arrows(c, Math.max(0, this.level) * LEVEL_H + 0.8, this.draftErr ? BAD : 0xffffff);
        if (this.pts.length === 2) this.marker(this.pts[1], Math.max(0, this.level) * LEVEL_H, HILITE);
      }
      return;
    }
    if (this.tool === 'addLane' || this.tool === 'removeLane' || this.tool === 'bulldoze' || this.tool === 'subdivide' || this.tool === 'oneWay') {
      if (this.digging) { // (all of the tunnel that a tap would take, on the plan of the underground view)
        const under = this.tunnelAt(p);
        if (under && this.mayDig(under.seg)) for (const s of tunnelRun(w.net, under.seg, this.mayDig)) this.ribbon(w.net.cubic(s), w.net.halfWidth(s) * 2 + 2, 0, BAD);
        return;
      }
      if (this.tool === 'bulldoze') {
        const b = w.buildingAt(p);
        if (b) { this.lot(b, BAD); return; }
      }
      const hit = this.tool === 'bulldoze' && this.mouse ? this.roadToClear(this.mouse) : this.hoverSeg(this.tool === 'subdivide' ? (s) => hasAccess(s) : this.tool === 'oneWay' ? (s) => !ROAD_TYPES[s.type].oneWay : undefined);
      if (hit && this.tool === 'oneWay') {
        // The whole road changes, so light it all up, with the way traffic would go after this click.
        const next = !hit.seg.oneWay ? 1 : hit.seg.oneWay === 1 ? -1 : 0;
        for (const { seg, flip } of w.net.stretch(hit.seg.id, this.remote ? this.mayDig : undefined)) {
          const c = w.net.cubic(seg);
          this.ribbon(c, w.net.halfWidth(seg) * 2 + 2, 0, HILITE, seg);
          if (next) this.arrows((next === 1) !== flip ? c : { p0: c.p3, p1: c.p2, p2: c.p1, p3: c.p0 }, 0.8, 0xffffff);
        }
      } else if (hit) {
        // (+ Lane and − Lane change a ramp all along: light all of it)
        const all = (this.tool === 'addLane' || this.tool === 'removeLane') && hit.seg.type === 'ramp' ? w.net.stretch(hit.seg.id).map((x) => x.seg) : [hit.seg];
        // (the bulldozer takes a long road a stretch at a time: light just that stretch)
        for (const s of all) this.ribbon(w.net.cubic(s), w.net.halfWidth(s) * 2 + 2, 0, this.tool === 'bulldoze' ? BAD : HILITE, s, this.tool === 'bulldoze' ? w.bulldozeSpan(s, hit.t) : [0, 1]);
      }
      return;
    }
    if (this.tool === 'stopAdd' || this.tool === 'stopRemove') {
      const r = w.routes.find((x) => x.id === this.editRoute);
      if (!r) return;
      for (const q of r.stops) this.marker(q, 0, HILITE, 4);
      if (this.tool === 'stopAdd') {
        const hit = w.net.nearestSeg(p, 12, (s) => s.type !== 'highway' && s.type !== 'ramp');
        this.marker(hit ? hit.pt : p, 0, hit ? GOOD : BAD, 5);
      } else {
        const q = r.stops.reduce((b, s) => (Math.hypot(s.x - p.x, s.y - p.y) < Math.hypot(b.x - p.x, b.y - p.y) ? s : b));
        if (Math.hypot(q.x - p.x, q.y - p.y) < 25) this.marker(q, 0, BAD, 7);
      }
      return;
    }
    if (this.tool === 'metroLine' || this.tool === 'railLine') {
      // (on the first station again: the line drawn closed, and no new station; a Line is not closed, its last station its end)
      const closing = closesLoop(this.pts, p, this.loopReach(), true);
      const chain = closing ? (this.drawShuttle ? this.pts : [...this.pts, this.pts[0]]) : [...this.pts, p];
      for (let k = 1; k < chain.length; k++) this.ribbonLevels(straight(chain[k - 1], chain[k]), 3, 0, 0, GOOD);
      if (!closing) {
        const site = this.stationAt(p);
        this.marker(typeof site === 'string' ? p : site, 0, typeof site === 'string' ? BAD : GOOD, 6);
        // (the ring a station's riders walk from)
        this.marker(p, 0, GOOD, 800);
      }
      this.lineStops(true, closing);
      return;
    }
    if (this.tool === 'busRoute' || this.tool === 'tramRoute') {
      const closing = closesLoop(this.pts, p, this.loopReach(), false);
      const hit = closing ? null : w.net.nearestSeg(p, 12, transitRoad);
      const stop = closing ? this.pts[0] : hit ? hit.pt : p;
      // (a Line is not closed: its last stop is its end)
      const chain = closing && this.drawShuttle ? this.pts : [...this.pts, stop];
      for (let k = 1; k < chain.length; k++) this.ribbonLevels(straight(chain[k - 1], chain[k]), 2, 0, 0, GOOD);
      if (!closing) this.marker(stop, 0, hit ? GOOD : BAD, 4);
      this.lineStops(false, closing);
      return;
    }
    if (this.tool === 'district') {
      const d = this.districtId === null ? null : w.districts.get(this.districtId);
      this.marker(p, 0, d ? new THREE.Color(d.color).getHex() : BAD, this.brush);
      return;
    }
    if (this.tool === 'plant') {
      const plan = w.foliagePlan(p, this.brush, this.foliage, this.strength);
      // (the shared world: red, too, over what someone else planted, which the server leaves as it is)
      const theirs = this.sculptBatch && !!w.plots && plantBlocked(w, p, this.brush, w.plots.me);
      this.marker(p, 0, 'error' in plan || theirs ? BAD : this.foliage === 'clear' ? 0xd9c58a : 0x6fbf4a, this.brush);
      return;
    }
    if (isBrush(this.tool)) {
      const level = this.tool === 'flatten' ? 'flat' : this.tool === 'smooth' ? 'smooth' : null;
      const plan = level ? w.levelPlan(p, this.brush, level, this.lastStamp ? this.levelTo : hillHeight(p.x, p.y), this.strength) : isHillTool(this.tool) ? w.hillPlan(p, this.brush, this.tool === 'raise', this.strength) : w.terraformPlan(p, this.brush, this.tool === 'fill');
      // (the shared world: red, too, over someone else's work, which the server leaves as it is)
      const theirs = this.sculptBatch && !!w.plots && sculptBlocked(w, p, this.brush, w.plots.me);
      this.marker(p, 0, 'error' in plan || theirs ? BAD : this.tool === 'fill' || this.tool === 'raise' ? 0xd9c58a : GOOD, this.brush);
      return;
    }
    if (this.tool === 'zone') {
      const tgt = this.zoneTarget(p);
      if (tgt) {
        // (what one stroke will zone: all of a short road, a stretch of a long one)
        const [t0, t1] = zoneSpan(w.net, tgt.seg, tgt.hit.t), whole = w.net.cubic(tgt.seg), upTo = t1 < 1 ? split(whole, t1)[0] : whole;
        const c = t0 > 0 ? split(upTo, t0 / t1)[1] : upTo, hw = w.net.halfWidth(tgt.seg);
        const color = this.zoneType === 'none' ? BAD : parseInt(ZONES[this.zoneType].color.slice(1), 16);
        // (red on a side that is not your land, or where that zone is not allowed: the click would only refuse)
        const plots = w.plots, tg = tangent(whole, tgt.hit.t), off = hw + 15, zone = this.zoneType === 'none' ? null : this.zoneType;
        const refused = (side: number) => {
          if (!plots) return false;
          const q = { x: tgt.hit.pt.x + tg.y * side * off, y: tgt.hit.pt.y - tg.x * side * off };
          return !!(plots.landError(q) ?? (zone ? plots.zoneError(q, zone, tgt.seg.type, w.zoningRules) : null));
        };
        for (const side of tgt.side === 0 ? [1, -1] : [tgt.side]) this.ribbon(offsetCubic(c, side * (hw + 2.2 + ZONE_DEPTH / 2)), ZONE_DEPTH, 0, refused(side) ? BAD : color);
      }
      return;
    }
    if (this.tool === 'interchange') {
      // A translucent copy of the real ramps (red where it can't be built), so you can see how it fits.
      const fit = w.fitInterchange(this.ixKind, p, this.ixFlip, this.ixScale, this.rampLanes);
      const ramps = 'plan' in fit ? fit.plan.ramps : fit.ghost;
      this.ghost(ramps, 'plan' in fit);
      if ('plan' in fit) for (const b of w.interchangeVictims(fit.plan)) this.lot(b, BAD);
      else this.marker(p, 0, BAD, 6);
      return;
    }
    if (isJunctionTool(this.tool)) {
      const j = w.junctionAt(p);
      if (j) this.marker(j, j.level * LEVEL_H, HILITE, 12);
      // (a roundabout buys out what is in the way of its ring: show that before the click, as roads do)
      if (j && (this.tool === 'roundabout' || this.tool === 'bigRoundabout')) for (const b of w.roundaboutVictims(j.id, this.tool === 'bigRoundabout' ? 2 : 1)) this.lot(b, BAD);
      return;
    }
    if (this.tool !== 'inspect' && this.tool !== 'claim') {
      const plan = w.planAt(this.tool as BuildingKind, p, this.style, true, this.sizeFor(this.tool as BuildingKind));
      // (red off your land too: the click would only refuse)
      if (plan) this.buildingGhost(plan.b, plan.ok && !(w.plots && w.plots.landError(centreOf(plan.b))));
      if (plan?.ok) this.reach(this.tool as BuildingKind, centreOf(plan.b), plan.b.scale);
    }
  }

  /**
   * Two rings for how far a building's good reaches homes (see world/living.ts): inside the inner one a home
   * gets all of it, between the two less and less, beyond the outer nothing. The homes it helps light up,
   * brighter where they get it all.
   */
  private reach(kind: BuildingKind, at: V2, scale?: number): void {
    const r = reachOf(kind, scale);
    if (r === null) return;
    for (const [radius, opacity] of [[r, 0.9], [r * FULL_SHARE, 0.55]]) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(radius - Math.max(4, r * 0.012), radius, 128), this.ghostMat.clone());
      (ring.material as THREE.MeshBasicMaterial).color.set(HILITE);
      (ring.material as THREE.MeshBasicMaterial).opacity = opacity;
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(at.x, 1.2, -at.y);
      this.preview.add(ring);
    }
    const full: number[] = [], part: number[] = [];
    for (const b of this.world.buildings.values()) {
      if (!b.households) continue;
      const c = centreOf(b), f = Math.abs(c.x - at.x) > r || Math.abs(c.y - at.y) > r ? 0 : fade(Math.hypot(c.x - at.x, c.y - at.y), r);
      if (f <= 0) continue;
      const q = lotCorners(b);
      (f >= 1 ? full : part).push(...[q[0], q[1], q[2], q[0], q[2], q[3]].flatMap((v) => [v.x, 1, -v.y]));
    }
    for (const [pos, opacity] of [[full, 0.55], [part, 0.25]] as const) if (pos.length) this.flat(pos, HILITE, opacity);
  }

  /** A flat see-through mesh of triangles (x, height, -y per corner) in one colour, added to the preview. */
  private flat(pos: number[], color: number, opacity?: number): void {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const m = new THREE.Mesh(g, this.ghostMat.clone()), mat = m.material as THREE.MeshBasicMaterial;
    mat.color.set(color);
    if (opacity !== undefined) mat.opacity = opacity;
    mat.side = THREE.DoubleSide;
    this.preview.add(m);
  }

  private ghostOk = toonMaterial({ color: '#8fd6ff', opacity: 0.65 });
  private ghostBad = toonMaterial({ color: '#ff6a5a', opacity: 0.55 });
  /** Ramps that will be built with a highway, or at a junction (the shared world). */
  private ghostAmber = toonMaterial({ color: '#ffb52e', opacity: 0.7 });
  /** A road being drawn: its own colours, see-through. */
  private ghostRoad = toonMaterial({ opacity: 0.72, paving: 'all' });

  /** Translucent ramps, built with the real road mesh code (decks, lanes, pillars). */
  private ghost(ramps: PlannedRamp[], ok: boolean, plain = false, amber = false): void {
    const nodes: RNode[] = [], segs: RSeg[] = [];
    let id = 1;
    const node = (p: V2, level: number) => {
      const n = nodes.find((q) => Math.hypot(q.x - p.x, q.y - p.y) < 0.5 && Math.abs(q.level - level) < 0.3);
      if (n) return n.id;
      nodes.push({ id: id++, x: p.x, y: p.y, level });
      return id - 1;
    };
    for (const r of ramps) for (const pc of r.pieces) {
      const a = node(pc.c.p0, pc.l0), b = node(pc.c.p3, pc.l1);
      if (a !== b) segs.push({ id: id++, a, b, c1: pc.c.p1, c2: pc.c.p2, type: r.type, lanes: r.lanes });
    }
    if (!segs.length) return;
    const g = buildRoadGeometry({ nodes, segs }, { cache: false, plates: false });
    const m = new THREE.Mesh(g, !ok ? this.ghostBad : plain ? this.ghostRoad : amber ? this.ghostAmber : this.ghostOk);
    m.renderOrder = 5;
    m.position.y = 0.15;
    this.preview.add(m);
    // (its lane lines too: they are a mesh of their own)
    const marks = g.userData.marks as THREE.BufferGeometry | undefined;
    if (plain && ok && marks?.getAttribute('position')?.count) { const l = new THREE.Mesh(marks, markingMaterial); l.renderOrder = 6; l.position.y = 0.17; this.preview.add(l); }
  }

  /** A flat band `width` wide along part of a curve (`span`), at the height `heightAt` gives for each t. */
  private band(c: Cubic, width: number, color: number, span: [number, number], heightAt: (t: number) => number): void {
    const n = Math.max(8, Math.ceil((cubicLength(c) * (span[1] - span[0])) / 4));
    const pos: number[] = [];
    for (let i = 0; i < n; i++) {
      const pts = [i / n, (i + 1) / n].map((u) => {
        const t = span[0] + (span[1] - span[0]) * u;
        return { q: bez(c, t), tg: tangent(c, t), h: heightAt(t) };
      });
      const L = (o: { q: V2; tg: V2; h: number }, s: number) => [o.q.x + o.tg.y * s * width / 2, o.h + 0.6, -(o.q.y - o.tg.x * s * width / 2)];
      const a = L(pts[0], -1), b = L(pts[0], 1), cc = L(pts[1], 1), d = L(pts[1], -1);
      pos.push(...a, ...b, ...cc, ...a, ...cc, ...d);
    }
    this.flat(pos, color);
  }

  /** A band along a road or draft: at `height`, or along a segment's own levels. */
  private ribbon(c: Cubic, width: number, height: number, color: number, seg?: RSeg, span: [number, number] = [0, 1]): void {
    const net = this.world.net;
    this.band(c, width, color, span, (t) => (seg ? net.levelAt(seg, t) * LEVEL_H : height));
  }

  /** A band climbing (or falling) from level l0 to l1 the way a road between them would. */
  private ribbonLevels(c: Cubic, width: number, l0: number, l1: number, color: number): void {
    this.band(c, width, color, [0, 1], (t) => (l0 + (l1 - l0) * smoothstep(t)) * LEVEL_H);
  }

  /** Chevrons along a one-way draft, pointing the way traffic will flow. */
  private arrows(c: Cubic, h: number, color: number): void {
    const n = Math.max(1, Math.floor(cubicLength(c) / 22));
    const pos: number[] = [];
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, q = bez(c, t), tg = tangent(c, t), r = { x: tg.y, y: -tg.x };
      const tip = [q.x + tg.x * 3, h, -(q.y + tg.y * 3)], l = [q.x - tg.x * 2 + r.x * 2.2, h, -(q.y - tg.y * 2 + r.y * 2.2)], rr = [q.x - tg.x * 2 - r.x * 2.2, h, -(q.y - tg.y * 2 - r.y * 2.2)];
      pos.push(...tip, ...l, ...rr);
    }
    this.flat(pos, color, 0.9);
  }

  private marker(p: V2, h: number, color: number, r = 2.5, order = 0, opacity?: number): void {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.6, 28), this.ghostMat.clone());
    (m.material as THREE.MeshBasicMaterial).color.set(color);
    if (opacity !== undefined) (m.material as THREE.MeshBasicMaterial).opacity = opacity;
    m.position.set(p.x, h + 0.8, -p.y);
    m.renderOrder = order;
    this.preview.add(m);
  }

  /** See-through materials for the building in hand: as its building site, or red where it can't go. Neither touches the shadow mask (alpha). */
  private readonly houseGhost = keepAlpha(toonMaterial({ paving: 'ground', opacity: 0.72 }));
  private readonly houseGhostBad = keepAlpha(toonMaterial({ color: '#ff5a48', opacity: 0.55 }));
  private readonly lotLine = [new THREE.LineBasicMaterial({ color: BAD, transparent: true, opacity: 0.9 }), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 })].map(keepAlpha);

  /** The building in hand at the cursor, as its building site: its true footprint and height under netting, with a crane (red if it can't go there), and its lot's outline. */
  private buildingGhost(b: Building, ok: boolean): void {
    const m = new THREE.Mesh(joinChunks([siteGhost(b, buildingChunk(b))]), ok ? this.houseGhost : this.houseGhostBad);
    m.position.y = 0.06;
    m.renderOrder = 11;
    this.preview.add(m);
    const c = lotCorners(b);
    const g = new THREE.BufferGeometry().setFromPoints(c.map((q) => new THREE.Vector3(q.x, 0.4, -q.y)));
    this.preview.add(new THREE.LineLoop(g, this.lotLine[ok ? 1 : 0]));
  }

  private lot(b: Building, color: number): void {
    const c = lotCorners(b);
    this.flat([c[0], c[1], c[2], c[0], c[2], c[3]].flatMap((q) => [q.x, 1, -q.y]), color);
  }

  /** Is there money in this world? The shared world has none (sharedShell.ts sets this): the draft then leaves the prices out. */
  money = true;

  /** Cost estimate shown while drawing roads or placing an interchange (without the prices where there is no money). */
  draftInfo(): string | null {
    this.draftHw = '';
    const t = this.draftText(), out = t && !this.money ? noMoney(t) : t;
    return out && this.draftHw ? out + this.draftHw : out;
  }

  /** What the draft says about a highway's junctions (draftText sets it; it goes after the prices are taken out). */
  private draftHw = '';

  private draftText(): string | null {
    const plots = this.world.plots;
    this.hoverPlot = this.tool === 'claim' && plots && this.mouse ? plots.at(this.mouse) : -1;
    if (this.tool === 'claim' && plots) {
      if (this.hoverPlot < 0) return 'Click a plot to claim it (orange: the shared roads)';
      if (plots.owned.has(this.hoverPlot)) {
        const back = plots.giveUpRefund(this.hoverPlot), gets = back ? `${back} influence back` : 'nothing back for your only plot';
        if (this.givingUp !== this.hoverPlot) { this.givingUp = -1; return `Your land · click twice to give it up (${gets})`; }
        return `Give this plot up? Click again to confirm · ${gets} · its buildings and roads stay, but stop paying you tax, and anyone may claim it`;
      }
      const cls = PLOT_CLASSES[plots.classOf(this.hoverPlot)], err = plots.claimError(this.hoverPlot), cost = plots.claimCost(this.hoverPlot);
      const c = plots.corner(this.hoverPlot), PS = PLOT_SIZE, wet = wetShare(c.x + PS / 2, c.y + PS / 2, PS / 2);
      const water = wet > 0.5 ? ' · mostly water: fill it in to build on it, or bridge across' : '';
      const road = plotsOnSharedRoads().has(this.hoverPlot) ? ' · on a shared road (orange)' : '';
      return err ?? `${cls.name} plot${road} · ${cost ? `${cost} influence` : 'free (your first)'} · ${cls.blurb}${water}`;
    }
    if (this.tool === 'busRoute' || this.tool === 'tramRoute' || this.tool === 'metroLine' || this.tool === 'railLine') {
      // What closing the loop will buy (vehicles to run every few minutes, and for anything but a bus the track), before the click spends it.
      const mode = this.tool === 'busRoute' ? 'bus' : this.tool === 'tramRoute' ? 'tram' : this.tool === 'metroLine' ? 'metro' : 'rail';
      const stop = MODES[mode].stop;
      if (!this.pts.length) return `Click the first ${stop}`;
      if (this.pts.length < 2) return `Click the next ${stop}`;
      const line = openLine(this.pts, mode, this.world.net, this.drawShuttle);
      // (the shared world: the vehicles its server opens the line with, nothing to pay)
      if (!this.money) { const n = lineVehicles(this.pts, mode, this.world.net, this.drawShuttle); return `${this.pts.length} ${stop}s · Finish, or tap the ringed first ${stop}, to open it with ${n} ${vehicleWord(mode, n)}`; }
      return `${this.pts.length} ${stop}s · Finish, or click the ringed first ${stop}, to open it: ${line.vehicles} ${vehicleWord(mode, line.vehicles)}${line.track ? ` and the ${mode === 'metro' ? 'tunnels' : 'track'}` : ''}, $${fmt(line.cost)}`;
    }
    if ((this.tool === 'roundabout' || this.tool === 'bigRoundabout') && this.mouse) {
      const j = this.world.junctionAt(this.mouse);
      if (!j) return 'Click a junction where three or more roads meet';
      const lanes = this.tool === 'bigRoundabout' ? 2 : 1, victims = this.world.roundaboutVictims(j.id, lanes);
      const homes = victims.reduce((m, b) => m + b.households, 0);
      return `${lanes === 2 ? 'Large roundabout' : 'Roundabout'} · $${fmt(roundaboutCost(lanes))}${victims.length ? ` + $${fmt(this.world.buyoutCost(victims))} to buy out ${victims.length} building${victims.length > 1 ? 's' : ''}${homes ? ` (${homes} household${homes > 1 ? 's' : ''})` : ''}` : ''}`;
    }
    if (this.tool === 'road' && this.level >= 0 && this.mouse && !this.pts.length) {
      const net = this.world.net, end = net.nearestNode(this.mouse, Math.max(20, this.metresPerPx(FINGER_PX)), undefined, (n) => net.tunnelNode(n) && net.segsAt(n.id).length === 1);
      if (end) return 'A tunnel\'s open end · draw from here to bring it up';
    }
    if (this.tool === 'bulldoze' && this.digging && this.mouse) {
      const under = this.tunnelAt(this.mouse), net = this.world.net;
      if (!under) return 'Underground · tap a tunnel to take all of it · box part of it';
      if (!this.mayDig(under.seg)) return 'Someone else built this tunnel';
      const run = tunnelRun(net, under.seg, this.mayDig);
      return `Remove this tunnel · ${Math.round(roadLength(net, whole(run))).toLocaleString()} m${under.seg.type === 'highway' ? ', both ways' : ''} · Undo brings it back · box part of it`;
    }
    if (this.tool === 'bulldoze' && this.mouse) {
      const b = this.world.buildingAt(this.mouse);
      if (b) {
        const cost = this.clearCost([b]), name = KIND_NAMES[b.kind] ?? 'Building';
        return handPlacedOnly(b.kind) ? `Bulldoze the ${name.toLowerCase()} · ${cost ? `$${fmt(cost)} to clear` : 'free (the city built it)'}` : `Buy out and bulldoze the ${name.toLowerCase()} · $${fmt(cost)}${b.households ? ` · ${b.households} household${b.households > 1 ? 's' : ''} move out` : ''}`;
      }
      const hit = this.roadToClear(this.mouse);
      if (!hit && this.world.net.nearestSeg(this.mouse, 4)) return TUNNEL_BELOW;
      if (hit) {
        const [t0, t1] = this.world.bulldozeSpan(hit.seg, hit.t), len = cubicLength(this.world.net.cubic(this.world.net.segs.get(hit.seg.id)!)) * (t1 - t0);
        return `Remove ${Math.round(len)} m of ${ROAD_TYPES[hit.seg.type].name.toLowerCase()} · free${t0 > 0 || t1 < 1 ? ' · a long road goes a stretch at a time' : ''} · drag a box to clear more`;
      }
      return null;
    }
    if (this.tool === 'district') {
      const d = this.districtId === null ? null : this.world.districts.get(this.districtId);
      return d ? `Paint ${d.name} · ${this.brush * 2} m brush · drag to keep going` : `Rub districts out · ${this.brush * 2} m brush`;
    }
    if (this.tool === 'plant' && this.mouse) {
      const plan = this.world.foliagePlan(this.mouse, this.brush, this.foliage, this.strength);
      const what = this.foliage === 'clear' ? 'Clear trees' : `Plant ${FOLIAGE_KINDS.find((f) => f.id === this.foliage)?.name.toLowerCase()}`;
      return 'error' in plan ? plan.error : `${what}, ${this.brush * 2} m across · $${fmt(plan.cost)} · drag to keep going ([ and ] for size)`;
    }
    if ((this.tool === 'flatten' || this.tool === 'smooth') && this.mouse) {
      const flat = this.tool === 'flatten', plan = this.world.levelPlan(this.mouse, this.brush, flat ? 'flat' : 'smooth', this.lastStamp ? this.levelTo : hillHeight(this.mouse.x, this.mouse.y), this.strength);
      return 'error' in plan ? plan.error : `${flat ? 'Flatten' : 'Smooth'} the ground, ${this.brush * 2} m across · $${fmt(plan.cost)} · drag to keep going`;
    }
    if (isHillTool(this.tool) && this.mouse) {
      const plan = this.world.hillPlan(this.mouse, this.brush, this.tool === 'raise', this.strength);
      return 'error' in plan ? plan.error : `${this.tool === 'raise' ? 'Raise' : 'Lower'} the ground ${HILLS.step * this.strength} m, ${this.brush * 2} m across · $${fmt(plan.cost)} · click again for more`;
    }
    if (isBrush(this.tool) && this.mouse) {
      const plan = this.world.terraformPlan(this.mouse, this.brush, this.tool === 'fill');
      return 'error' in plan ? plan.error : `${this.tool === 'fill' ? 'Fill in' : 'Dig out'} ${this.brush * 2} m across · $${fmt(plan.cost)} · drag to keep going`;
    }
    if (this.tool === 'connect') {
      if (!this.pts.length) return 'Click a highway, then each road or highway to connect to it. For a T: stop one highway 200 to 400 m short of the other, pointing at it, then click both.';
      const c = this.connection();
      if (typeof c === 'string') return c;
      const price = this.world.interchangePrice(c.plan);
      const inf = this.world.plots?.offLandInfluence(c.plan.ramps.flatMap((r) => r.pieces.map((pc) => pc.c))) ?? 0;
      return `${c.plan.ramps.length} ramps · $${fmt(price.build)}${inf ? ` + ${inf} influence (off your land)` : ''}${price.victims.length ? ` + $${fmt(price.buyouts)} to buy out ${price.victims.length}` : ''}${c.note ? ` · ${c.note}` : ''}${c.skipped.length ? ` · left out: ${c.skipped[0]}` : ''} · Enter builds · X: ${this.ixFlip ? 'loops' : 'flyovers'} · L: ${this.rampLanes}-lane ramps · size ${Math.round(this.ixScale * 100)}% ([ ])`;
    }
    if (this.tool === 'interchange' && this.mouse) {
      const fit = this.world.fitInterchange(this.ixKind, this.mouse, this.ixFlip, this.ixScale, this.rampLanes);
      if (!('plan' in fit)) return `Can't build here: ${fit.error}`;
      const plan = fit.plan;
      const price = this.world.interchangePrice(plan);
      const inf = this.world.plots?.offLandInfluence(plan.ramps.flatMap((r) => r.pieces.map((pc) => pc.c))) ?? 0;
      const note = (inf ? ` · ${inf} influence (off your land)` : '') + (fit.adjusted ? ` (fitted: ${Math.round(fit.scale * 100)}%${fit.flip !== this.ixFlip ? ', flipped' : ''})` : '');
      return `${INTERCHANGES[this.ixKind].name}${note} · $${fmt(price.build)}${price.victims.length ? ` + $${fmt(price.buyouts)} to buy out ${price.victims.length} building${price.victims.length > 1 ? 's' : ''}` : ''} · L: ${this.rampLanes}-lane ramps · size ${Math.round(this.ixScale * 100)}% ([ ]) · X flips`;
    }
    if (this.tool === 'road' && !this.curve && !this.pts.length && !this.roadTail && globalThis.matchMedia?.('(pointer: coarse)').matches) return FINGER_START;
    if (this.tool !== 'road' || !this.pts.length || !this.mouse) return null;
    const c = this.draftCurve(this.snap(this.mouse));
    if (!c) return null;
    if (this.draftErr) return this.draftErr;
    const t = ROAD_TYPES[this.roadType];
    const snapNote = this.angleNote ? ` · ${this.angleNote} (Shift: free)` : '';
    const len = cubicLength(c);
    // (counted the way the lane tools count them: each way, or one way)
    const oneWay = (t.oneWay && this.roadType !== 'highway') || this.single || this.oneWayRoad;
    const lanes = `${this.roadLanes} lane${this.roadLanes > 1 ? 's' : ''} ${oneWay ? 'one way' : 'each way'}`;
    const victims = this.world.roadVictims(c, this.roadType, this.level < 0);
    const homes = victims.reduce((m, b) => m + b.households, 0);
    const condemn = victims.length ? ` + $${fmt(this.world.buyoutCost(victims))} buyouts (${victims.length} building${victims.length > 1 ? 's' : ''}${homes ? `, ${homes} household${homes > 1 ? 's' : ''}` : ''}${this.world.career && homes ? `, ${Math.ceil(homes * CAREER.perHousehold)} capital` : ''})` : '';
    const share = this.world.constructionShare(this.roadType);
    // Across land you do not hold: what it takes in influence, or why not.
    const land = this.world.plots?.roadPlan(c, !!this.world.net.nearestSeg(c.p0, 2) || !!this.world.net.nearestSeg(c.p3, 2), this.roadType === 'highway' || this.roadType === 'ramp');
    if (land && 'error' in land) return land.error;
    const fee = land?.influence ? ` · ${land.influence} influence (off your land)` : '';
    const wet = this.level < 0 ? 0 : waterSpans(c).reduce((m, s) => m + s.len, 0);
    const bridge = this.level < 0 ? ' · tunnel' : wet ? ` · ${Math.round(wet)} m bridge, $${fmt(bridgeCost(c, this.roadType, this.roadLanes, this.bridge) * (this.single ? 0.5 : 1) * share)} of the price (${this.bridge === 'auto' ? 'auto' : BRIDGES[this.bridge].name}, G)` : '';
    // Along a road already there: that part is not built (or paid for) again.
    const fresh = this.newShare(c);
    if (fresh <= 0) return `There's already ${t.name === 'Avenue' ? 'an avenue' : `a ${t.name.toLowerCase()}`} there`;
    const swap = this.world.mergeShare(c, this.roadType, this.level);
    const along = (fresh < 1 ? ` · ${Math.round(len * (1 - fresh))} m along the road already there` : '') + (swap > 0.02 ? ` (${Math.round(len * swap)} m of it becomes ${t.name.toLowerCase()})` : '');
    const stack = this.decks > 1 ? ` × ${this.decks} decks` : '';
    // (a highway in the shared world: what it gets where it crosses roads)
    this.draftHw = this.roadType === 'highway' && this.roadPieceMax ? (this.rampChoice === 'bridge' ? ' · Bridge only: no ramps' : ((r) => (r ? this.rampsLine(r.result) : ''))(this.rampsPreview(c))) : '';
    return `${Math.round(len)} m${snapNote} · ${lanes}${stack}${bridge}${along} · $${fmt(this.stackCost(c) * share)}${share < 1 ? ' (after federal aid)' : ''}${condemn}${fee}`;
  }

  /** Quarter-turn the camera (1 = like Q, -1 = like E). */
  /** Tilt the camera a step: -1 lowers it towards the street, 1 raises it towards overhead. */
  tiltView(dir: 1 | -1): void {
    if (!this.view.tilt(dir * TILT_STEP)) this.tiltLimit(dir);
  }

  private tiltLimit(dir: 1 | -1): void {
    this.ev.onMessage(dir < 0 ? 'The camera is as low as it goes. (R or K raises it.)' : 'The camera is as high as it goes. (F or J flattens it.)');
    this.view.invalidate();
  }

  rotateView(dir: 1 | -1): void {
    this.view.rotate((dir * Math.PI) / 2);
  }

  cycleBridge(): void {
    this.bridge = BRIDGE_ORDER[(BRIDGE_ORDER.indexOf(this.bridge) + 1) % BRIDGE_ORDER.length];
    this.ev.onToolChange();
    this.ev.onMessage(this.bridge === 'auto' ? 'Bridges: auto (picked for the road and span)' : `Bridges: ${BRIDGES[this.bridge].name}. ${BRIDGES[this.bridge].blurb}`);
    this.refresh();
  }

  cycleDecks(): void {
    if (this.oneDeck) { this.ev.onMessage('Stacked roads are for single player. Raise or lower the road to build over or under another.', true); return; }
    if (!canStack(this.roadType)) { this.ev.onMessage(stackError(0, 2, this.roadType)!, true); return; }
    this.deckChoice = (this.deckChoice % MAX_DECKS) + 1;
    this.ev.onToolChange();
    this.ev.onMessage(this.decks === 1 ? 'One deck: an ordinary road' : `${this.decks === 2 ? 'Double' : 'Triple'}-decker: the road is built ${this.decks} levels high, each deck its own road. With more than two lanes each way, inner lanes link the decks; otherwise ramps take traffic from one to another.`);
    this.refresh();
  }

  /** Road, bridge or tunnel construction cost before federal aid (of one deck, at `level`). */
  private buildCost(c: Cubic, level = this.level): number {
    const half = this.single ? 0.5 : 1;
    if (level < 0) return roadCost(c, this.roadType, 0, this.roadLanes, this.single) + tunnelCost(c, this.roadType, this.roadLanes) * half;
    return roadCost(c, this.roadType, level, this.roadLanes, this.single) + bridgeCost(c, this.roadType, this.roadLanes, this.bridge) * half;
  }

  /** What a road drawn along c costs before federal aid: each of its decks, less what is already there on each. */
  private stackCost(c: Cubic): number {
    let sum = 0;
    for (let k = 0; k < this.decks; k++) sum += this.buildCost(c, this.level + k) * this.world.newRoadShare(c, this.roadType, this.level + k);
    return sum;
  }

  /** How much of a road drawn along c is new (0 to 1), on whichever of its decks has most. */
  private newShare(c: Cubic): number {
    let most = 0;
    for (let k = 0; k < this.decks; k++) most = Math.max(most, this.world.newRoadShare(c, this.roadType, this.level + k));
    return most;
  }

  /** Drawing a single carriageway of highway (see oneSide). */
  get single(): boolean {
    return this.oneSide && this.roadType === 'highway';
  }

  /** Drawing a street, avenue or stroad one-way (see oneSide). */
  get oneWayRoad(): boolean {
    return this.oneSide && this.roadType !== 'highway' && !ROAD_TYPES[this.roadType].oneWay;
  }
}

const KIND_NAMES: Record<string, string> = { house: 'Home', rowhouse: 'Rowhouse block', apartments: 'Apartment block', megamart: 'Supercenter', office: 'Office park', tower: 'Office tower', strip: 'Strip mall', shops: 'Shop row', burger: 'Fast food', gas: 'Gas station', school: 'High school', warehouse: 'Warehouse', factory: 'Factory', datacenter: 'Data center', mine: 'Mine', forestry: 'Logging camp', seaport: 'Cargo port', railyard: 'Freight rail yard', airport: 'Airport', power: 'Power station', waterworks: 'Water works', landfill: 'Landfill', sewage: 'Sewage works', wind: 'Wind farm', solar: 'Solar farm', hydro: 'Hydro dam', recycling: 'Recycling centre', incinerator: 'Waste-to-energy plant', primary: 'Elementary school', college: 'Community college', farm: 'Farm', smalloffice: 'Small offices', storefront: 'Storefronts', walkup: 'Walk-up apartments', police: 'Police station', fire: 'Fire station', hospital: 'Hospital', cemetery: 'Cemetery', park: 'Park', sportsfield: 'Sports fields', stadium: 'Stadium', cinema: 'Cinema', amusement: 'Amusement park', parking: 'Parking lot', parkinglarge: 'Big parking lot', garage: 'Parking garage' };
