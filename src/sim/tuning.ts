import type { SimKind } from './types';

// The traffic simulation's tuning: vehicles, trips, transit, weekends and junctions (see traffic.ts).

// Transit
export const BUS_LEN = 12;
// Freight
export const TRUCK_LEN = 14;
/** Minutes a truck spends loading or unloading, and waits before looking again when there is nothing to move. */
export const TRUCK_DWELL = [15, 30], TRUCK_IDLE = 25;
/** Chance a day that someone goes away for the day (by plane, ship or train, on business or not) when there is a terminal, and hours away. */
export const TRAVEL = 0.03, AWAY = [4, 12];
export const BUS_CAP = 60;
/** Trams: a 24 m two-car set that holds three busloads and boards through every door. */
export const TRAM_LEN = 24, TRAM_CAP = 180;
export const WALK = 450; // metres people will walk to a stop
export const WALK_SPEED = 1.4;
/** Apartment households with a car, out of ten. */
export const APARTMENT_CARS = 5;
/** How quickly the Parking view forgets cars that found no space (game seconds for the tally to halve). */
export const PARK_MISS_HALF_LIFE = 2 * 3600;
/** Trips between the rush hours (chances per person per day): lunch out, an errand in work time, and people at home going out once, or again. */
export const MIDDAY = { lunch: 0.2, errand: 0.25, home: 0.85, again: 0.5 };
/** Lunch is taken any time from 11:00 to 14:00 (hours), so the midday peak is real but not one crush. */
export const LUNCH = [11, 14] as const;
export const WALK_TRIP_MIN = 250, WALK_TRIP_MAX = 600; // how far people will walk a whole trip (it varies by person)
export const BUS_SPEED = 7; // average, including stops
export const TRANSIT_BIAS = 1.3; // car culture: a bus trip must beat the car by this factor
export const TRAM_SPEED = 8; // a tram keeps its own lane through the stops and boards quickly
export const TRAM_BIAS = 1.1; // people who would never take the bus will take a tram
/** Subway: average speed between stations including stops, the stop itself, how far people walk to a station, and how much they like it. */
export const METRO = { speed: 14, dwell: 20, walk: 800, bias: 1.0, cap: 900 };
/** Changing lines: how far people will walk between two stops or stations, and what the change feels like on top of the walk and the wait (seconds). */
export const TRANSFER = { walk: 200, penalty: 120 };
export const FREE_FARE = 0.8; // a free ride: transit only has to come within this share of its usual margin over the car
/** Seconds a haulage truck counts against each road in a heavy traffic ban (enough to send through traffic round). */
export const TRUCK_BAN = 240;
/** Seconds a tram counts against a road off its line's track (so it keeps to its rails unless there is no other way). */
export const OFF_TRACK = 3600;
/** Seconds a tram counts against changing ends at a stop to go back the way it came (world/trams.ts REVERSE_M is the same in metres). */
export const TRAM_REVERSE = 25;
export const WAIT_MAX = 900; // seconds before a waiting rider gives up and calls a taxi
export const SERVICE = 18; // simulated seconds per car at a drive-through window
export const THRU_SHARE = 0.7; // Burger Barn customers who stay in the car
export const TANK_KM = 60; // a full tank, in (game-scaled) km
export const LOW_FUEL_KM = 10;
/**
 * Metres: nobody drives further than this for lunch, an errand or gas. (Without it, a region whose only burger
 * bars and gas stations stood in one player's town sent downtown's workers 2 km out there at lunchtime, and the
 * one avenue in locked up until 2 am.)
 */
export const ERRAND_REACH = 1200;
export const HOLD_MAX = 40; // seconds a car will block the road waiting to join a full drive-through
/**
 * Weekends (Saturday and Sunday): offices and industry are shut, so there is no rush hour, and people go out.
 * `out`: the share of drivers who make a leisure trip; `pull`: how much each kind of place draws, before distance;
 * `stay`: how long they stay, in minutes. A stadium has a game on at two o'clock, and everyone arrives for it.
 */
export const WEEKEND = {
  out: 0.6, reach: 3000, kickoff: 14,
  pull: { stadium: 4, amusement: 3, cinema: 2, sportsfield: 1.5, park: 1 } as Partial<Record<SimKind, number>>,
  stay: { stadium: [150, 180], amusement: [150, 240], cinema: [120, 150], sportsfield: [80, 150], park: [45, 90] } as Partial<Record<SimKind, [number, number]>>,
};
/** Places that are open, and staffed, at the weekend. */
export const WEEKEND_WORK = new Set<SimKind>(['megamart', 'strip', 'shops', 'storefront', 'burger', 'gas', 'police', 'fire', 'hospital', 'cemetery', 'park', 'sportsfield', 'stadium', 'cinema', 'amusement', 'power', 'waterworks', 'landfill']);
export const isWeekend = (gameTime: number) => Math.floor(gameTime / 86400) % 7 >= 5;
export const REF_TRIP = 210; // seconds; trips faster than this induce extra demand

// Junction control (simulated seconds)
export const GAP = 4; // a minor movement needs this much time before a major car arrives
export const MERGE_GAP = 2; // zip merges accept a shorter gap
export const RING_GAP = 3; // roundabout entries: circulating traffic is slow and close
export const SIG = { minGreen: 7, maxGreen: 35, amber: 3, allRed: 1.5, gapOut: 2.5 } as const;
