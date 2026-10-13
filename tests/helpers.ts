import type { RoadNetwork } from '../src/net/network';
import type { WorldData } from '../src/sim/traffic';
import { reattach, type Building } from '../src/world/buildings';

/** What the simulation is given: the network and the buildings, attached to their roads. */
export function toWorld(net: RoadNetwork, buildings: Building[]): WorldData {
  reattach(net, buildings);
  return {
    net: net.snapshot(),
    buildings: buildings.map((b) => ({ id: b.id, kind: b.kind, x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2, households: b.households, jobs: b.jobs, spaces: b.spaces, access: b.access })),
  };
}
