import type { BuildingKind } from '../world/buildings';
import type { NetSnapshot } from '../net/network';
import type { SupplyTotals } from './supply';

// The simulation's view of the world, and the figures it reports (see traffic.ts).

/** What a building is, as far as traffic cares (the same kinds the world has). */
export type SimKind = BuildingKind;

export interface SimBuilding {
  id: number;
  kind: SimKind;
  x: number;
  y: number;
  households: number;
  jobs: number;
  /** Share of households with a car, where it isn't the usual for that kind of home (terraces in a downtown: few). */
  cars?: number;
  /** truck: a loading dock (2 = home of one of the building's own trucks, 1 = for visiting trucks). */
  spaces: { x: number; y: number; a: number; hidden?: boolean; truck?: 1 | 2 }[];
  /** Drive-through slots, window first. */
  queue?: { x: number; y: number; a: number }[];
  access: { seg: number; t: number; side: 1 | -1; x: number; y: number } | null;
  /** Car parks next door (building ids) its visitors may use when its own spaces are full. */
  shares?: number[];
  /** In a district with free transit: rides to and from here cost nothing. */
  freeFare?: boolean;
  /** Farms, mines, logging camps and factories: how much they produce against the usual (a big farm or a large mine more, a failing harvest less). */
  output?: number;
  /** Where a road leaves this cell (world/gates.ts): nobody who lives here works here. */
  gate?: boolean;
  /** A port: whether ships can reach it from the open sea (see world/outside.ts). */
  linked?: boolean;
}

/** A bus or tram line: stops in order (the line loops back to the first). */
export interface SimRoute {
  id: number;
  stops: { x: number; y: number }[];
  /** Vehicles on the line (buses, or trams on a tram line). */
  buses: number;
  /** A tram line: longer vehicles that carry more, board faster, and that people would rather ride. */
  tram?: boolean;
  /**
   * A subway line: stations anywhere (not on a road), trains in tunnels that never meet the traffic. Its trains are
   * not vehicles on the road: a rider waits for the next one and arrives when the timetable says.
   */
  metro?: boolean;
  /** A railway: a subway line above ground (see world/trams.ts). Trains on any such line also carry freight between the yards on it. */
  rail?: boolean;
  /** A tram line's roads, by segment id (world/trams.ts tramSegs): its trams keep to them, where its rails are. */
  track?: number[];
  /** A subway line set to Line: two end stations and trains back and forth between them (no leg from the last back to the first). */
  shuttle?: boolean;
}

export interface WorldData {
  net: NetSnapshot;
  buildings: SimBuilding[];
  routes?: SimRoute[];
  /** The ways off the map (see world/outside.ts): a rail line with a station near a rail link runs off the map. */
  outside?: { mode: string; x: number; y: number }[];
  /** Road network edit counter: when it is unchanged, the lane graph and cars on the road are kept. */
  netVersion?: number;
}

export interface SimStats {
  clock: number;
  driving: number;
  parked: number;
  drivers: number;
  /** People with no car who live within a walk of a line, and go by transit (not counted in drivers). */
  carless?: number;
  tripsToday: number;
  /** Metres driven by every car since the game started (fuel tax). */
  metres: number;
  /** Metres driven on highways and ramps (tolls). */
  hwMetres: number;
  employed: number;
  jobs: number;
  avgTrip: number; // seconds of driving
  avgSpeed: number; // m/s of moving cars
  induced: number; // discretionary-trip multiplier
  failedParking: number;
  stepMs: number;
  /** Transit: rides completed (and how many of them were free), people riding or waiting now, taxi fallbacks. */
  rides: number;
  freeRides?: number;
  riding: number;
  waiting: number;
  taxis: number;
  buses: number;
  /** Trams running (absent from stats made before there were any), and subway trains. */
  trams?: number;
  trains?: number;
  trucks: number;
  /** The supply chain (see supply.ts): loads moved since the world was set, and shops with bare shelves now. */
  freight?: SupplyTotals & { bare: number; shops: number; calls: number };
}
