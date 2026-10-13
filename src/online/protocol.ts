import type { NetSnapshot } from '../net/network';
import type { SimStats } from '../sim/traffic';
import type { Building } from '../world/buildings';
import type { GoalsView } from '../world/goals';
import type { Deal } from '../world/growth';
import type { Plots } from '../world/plots';
import type { Flow } from '../world/treasury';
import type { Stamp } from '../world/water';
import type { BusRoute } from '../world/world';
import type { Command } from './commands';

/** Messages between a player's browser and the server (JSON, except car positions, which are binary). */
export type ToServer =
  /** First message: the session token from signing in (POST /api/signin or /api/signup). */
  | { type: 'hello'; token: string }
  | { type: 'cmd'; cmd: Command }
  /** Take back my last edit (see Result.undo in commands.ts). */
  | { type: 'undo' }
  /** The patch of ground this player is looking at: only vehicles there are sent. */
  | { type: 'view'; x0: number; x1: number; y0: number; y1: number };

export type FromServer =
  | { type: 'welcome'; you: string; name: string; players: PlayerInfo[] }
  /** The token wasn't accepted: sign in again. */
  | { type: 'denied' }
  /** The road network and land, whole; buildings as changes since the last one this client was sent (`full` = start from nothing). */
  | { type: 'world'; full: boolean; net: NetSnapshot; netVersion: number; add: Building[]; remove: number[]; routes: BusRoute[]; plots: ReturnType<Plots['save']>; junctions: { nodes: number[]; control: number[]; heads: number[] } }
  | { type: 'result'; ok: boolean; text: string }
  | { type: 'news'; text: string }
  | { type: 'players'; players: PlayerInfo[] }
  | { type: 'tick'; stats: SimStats; approval: number; demand: { r: number; c: number; o: number; i: number }; influence: number; lights: number[]; money: Money }
  /** The corporate offers open to this player (sent when they change). */
  | { type: 'deals'; deals: Deal[] }
  /** This player's town: its tier, what the next one needs, and the residents' request (hourly, and when it changes). */
  | { type: 'goals'; goals: GoalsView }
  /** Terraforming: discs just filled or dug (`add`), or the whole list (`all`, on arrival and after an undo). */
  | { type: 'terrain'; add?: Stamp[]; all?: Stamp[] }
  /**
   * Every few seconds: how each road direction is flowing, in the order the lane graph lists them
   * (each segment forwards, then backwards if it is two-way). Speed as a share of the limit, 0-255;
   * cars on it now, in tenths. `netVersion` says which road network the list belongs to.
   */
  | { type: 'edges'; netVersion: number; speed: number[]; cars: number[] }
  /** Once a game hour: every home's income band and desirability, as [id, band, desirability] triples. */
  | { type: 'homes'; homes: number[] };

/** A player's treasury: what is in it, and what comes in and goes out in a real hour. */
export interface Money { cash: number; hour: Flow }

export interface PlayerInfo { id: string; name: string; online: boolean; plots: number; tier: string }

/**
 * Vehicles in view, binary: a Uint32 header [cars, trucks, buses], then five
 * Float32 per vehicle (id, x, height, z, heading), cars first.
 */
export const VEHICLE_FLOATS = 5;
