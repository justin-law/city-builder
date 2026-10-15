import type { BuildingKind } from '../world/buildings';

/**
 * The kinds of vehicle, in the order the simulation numbers them: residents'
 * cars, then everything based at a dock (haulage trucks, then each service's
 * own vehicles), then buses, then trams. Every list of vehicles sent anywhere
 * (worker to page, server to player) is one list per fleet, in this order.
 */
export const FLEETS = ['car', 'truck', 'garbage', 'police', 'fire', 'ambulance', 'hearse', 'bus', 'tram'] as const;
export const N_FLEETS = FLEETS.length;
export const TRUCK_FLEET = 1, BUS_FLEET = N_FLEETS - 2, TRAM_FLEET = N_FLEETS - 1;

/** Services: the fleet a building's home docks belong to, and how long its vehicles are (m). */
export const SERVICE: Partial<Record<BuildingKind, { fleet: number; len: number }>> = {
  landfill: { fleet: 2, len: 9 },
  police: { fleet: 3, len: 4.9 },
  fire: { fleet: 4, len: 10 },
  hospital: { fleet: 5, len: 6.6 },
  cemetery: { fleet: 6, len: 5.8 },
};

/** Which fleet vehicle i is in, given where each fleet ends. */
export function fleetOf(ends: ArrayLike<number>, i: number): number {
  let k = 0;
  while (k < ends.length - 1 && i >= ends[k]) k++;
  return k;
}
