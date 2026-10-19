import { LANE_W, LEVEL_NAMES, MAX_LEVEL } from '../config';

export type RoadTypeId = 'street' | 'avenue' | 'stroad' | 'highway' | 'ramp' | 'ring';

export interface RoadType {
  id: RoadTypeId;
  name: string;
  /** Default lanes per direction. */
  lanes: number;
  minLanes: number;
  maxLanes: number;
  /** Speed limit, m/s. */
  speed: number;
  oneWay: boolean;
  /** Buildings may connect directly. */
  access: boolean;
  median: number;
  shoulder: number;
  /** Construction cost per metre per lane. */
  cost: number;
  /** Default elevation level the tool uses. */
  level: number;
  /** Right-of-way rank at priority junctions (higher goes first). */
  rank: number;
  /** Hidden from the road palette (built by other tools). */
  hidden?: boolean;
  blurb: string;
}

const kmh = (v: number) => v / 3.6;

export const ROAD_TYPES: Record<RoadTypeId, RoadType> = {
  street: { id: 'street', name: 'Street', lanes: 1, minLanes: 1, maxLanes: 2, speed: kmh(40), oneWay: false, access: true, median: 0, shoulder: 1.5, cost: 40, level: 0, rank: 0, blurb: 'Quiet suburban street. Houses and driveways.' },
  avenue: { id: 'avenue', name: 'Avenue', lanes: 2, minLanes: 1, maxLanes: 4, speed: kmh(60), oneWay: false, access: true, median: 1, shoulder: 1.5, cost: 70, level: 0, rank: 2, blurb: 'Collector road with a painted median.' },
  stroad: { id: 'stroad', name: 'Stroad', lanes: 3, minLanes: 2, maxLanes: 6, speed: kmh(70), oneWay: false, access: true, median: 3.5, shoulder: 1.5, cost: 90, level: 0, rank: 3, blurb: 'Half street, half road, all parking lots. Strip malls love it.' },
  highway: { id: 'highway', name: 'Highway', lanes: 3, minLanes: 2, maxLanes: 10, speed: kmh(110), oneWay: true, access: false, median: 0, shoulder: 3, cost: 160, level: 1, rank: 5, blurb: 'Divided highway, drawn as two carriageways. No driveways: use ramps.' },
  ramp: { id: 'ramp', name: 'Ramp', lanes: 1, minLanes: 1, maxLanes: 2, speed: kmh(60), oneWay: true, access: false, median: 0, shoulder: 1.5, cost: 120, level: 0, rank: 1, blurb: 'One-way link between highways and roads.' },
  ring: { id: 'ring', name: 'Roundabout', lanes: 1, minLanes: 1, maxLanes: 2, speed: kmh(40), oneWay: true, access: false, median: 0, shoulder: 1.2, cost: 80, level: 0, rank: 6, hidden: true, blurb: 'One-way ring. Entering traffic yields to traffic already circulating.' },
};

/**
 * Does traffic on this segment go one way only? Highways, ramps and rings always do; any other road
 * may be made one-way (RSeg.oneWay), and then every lane, both sides' worth, runs the same way.
 */
export const isOneWay = (s: { type: RoadTypeId; oneWay?: 1 | -1 }) => ROAD_TYPES[s.type].oneWay || !!s.oneWay;
/**
 * Can buildings front onto this road (driveways, zoning, lots)? Only roads of a kind that allows it, and of a
 * stacked road only the bottom deck: the ones above it are out of reach overhead.
 */
export const hasAccess = (s: { type: RoadTypeId; deck?: number }) => ROAD_TYPES[s.type].access && !s.deck;
/** Lanes in each direction it carries traffic. */
export const dirLanes = (s: { lanes: number; oneWay?: 1 | -1 }) => (s.oneWay ? s.lanes * 2 : s.lanes);

/** Total paved width of a road. */
export function roadWidth(t: RoadType, lanes: number): number {
  return t.oneWay ? lanes * LANE_W + t.shoulder * 2 : lanes * 2 * LANE_W + t.median + t.shoulder * 2;
}

/** Gap between the two carriageways of a highway (centreline to centreline). */
export function highwaySpacing(lanes: number): number {
  return roadWidth(ROAD_TYPES.highway, lanes) + 4;
}

/** Most decks a stacked road can have. */
export const MAX_DECKS = 3;

/** The roads that can be built double- or triple-decker. */
const STACKABLE = new Set<RoadTypeId>(['street', 'avenue', 'highway']);
export const canStack = (t: RoadTypeId) => STACKABLE.has(t);

/**
 * A stacked road with more than this many lanes each way gets links between its decks (see world/stackLinks):
 * an inner lane that climbs to the deck above, or drops to the one below, inside the road's own width.
 */
export const LINK_LANES = 2;

/** Why a road (of this type, if given) can't be stacked `decks` high from `level` (null if it can). */
export function stackError(level: number, decks: number, type?: RoadTypeId): string | null {
  if (decks <= 1) return null;
  if (type && !canStack(type)) return `Only streets, avenues and highways can be stacked: a ${ROAD_TYPES[type].name.toLowerCase()} is built single-deck`;
  if (decks > MAX_DECKS) return `At most ${MAX_DECKS} decks`;
  if (level < 0) return 'Tunnels can\'t be stacked: draw the decks at ground level or above';
  if (level + decks - 1 > MAX_LEVEL) return `Too high to stack ${decks} decks: lower the road (the top deck would be above ${LEVEL_NAMES[MAX_LEVEL]})`;
  return null;
}
