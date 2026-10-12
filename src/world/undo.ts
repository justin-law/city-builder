import { RoadNetwork, type NetSnapshot } from '../net/network';
import type { Building } from './buildings';
import type { BusRoute, World } from './world';

/**
 * Undo / redo. A snapshot is taken after every change to the world; undoing
 * restores the one before the player's last edit (roads, buildings, routes,
 * money and deals). Buildings never change once placed, so snapshots share
 * them; only the road network and small state are copied. The clock keeps
 * running.
 */
export interface Snapshot {
  net: NetSnapshot;
  buildings: Building[];
  routes: BusRoute[];
  world: ReturnType<World['saveState']>;
  economy: ReturnType<World['economy']['save']>;
  growth: ReturnType<World['growth']['save']>;
  career: ReturnType<NonNullable<World['career']>['save']> | null;
}

export function snapshot(w: World, net: NetSnapshot = w.net.snapshot()): Snapshot {
  return {
    net,
    buildings: [...w.buildings.values()],
    routes: structuredClone(w.routes),
    world: structuredClone(w.saveState()),
    economy: structuredClone(w.economy.save()),
    growth: structuredClone(w.growth.save()),
    career: w.career ? structuredClone(w.career.save()) : null,
  };
}

/**
 * Put the world back to snapshot s, coming from snapshot `from`. Money: only the
 * difference between the two snapshots is refunded (or charged again), so income
 * earned in the meantime is kept; the rest of the economy (approval, ledgers) carries on.
 */
export function restore(w: World, s: Snapshot, from?: Snapshot | null): void {
  const version = w.net.version;
  w.net = RoadNetwork.fromSnapshot(s.net);
  w.net.version = version + 1; // never reuse a version number: caches and the sim key on it
  w.buildings = new Map(s.buildings.map((b) => [b.id, b]));
  w.routes = structuredClone(s.routes);
  w.loadState(structuredClone(s.world));
  if (from) w.economy.cash += s.economy.cash - from.economy.cash;
  else { const unlimited = w.economy.unlimited; w.economy.load(structuredClone(s.economy)); w.economy.unlimited = unlimited; } // the money option isn't an edit to undo
  w.growth.load(structuredClone(s.growth));
  if (s.career && w.career) w.career.load(structuredClone(s.career));
}

export class UndoHistory {
  private past: Snapshot[] = [];
  private future: Snapshot[] = [];
  private current: Snapshot | null = null;
  constructor(private limit = 40) {}

  /** Record the world after a change. Player edits become undoable; background changes (growth) don't. */
  record(s: Snapshot, undoable: boolean): void {
    if (undoable && this.current) {
      this.past.push(this.current);
      if (this.past.length > this.limit) this.past.shift();
      this.future = [];
    }
    this.current = s;
  }

  reset(s: Snapshot): void {
    this.past = []; this.future = []; this.current = s;
  }

  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }

  /** The snapshot to restore for an undo, and the one being left (or null). */
  undo(): { to: Snapshot; from: Snapshot | null } | null {
    const s = this.past.pop();
    if (!s) return null;
    const from = this.current;
    if (from) this.future.push(from);
    this.current = s;
    return { to: s, from };
  }

  redo(): { to: Snapshot; from: Snapshot | null } | null {
    const s = this.future.pop();
    if (!s) return null;
    const from = this.current;
    if (from) this.past.push(from);
    this.current = s;
    return { to: s, from };
  }
}
