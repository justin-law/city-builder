import type { NetSnapshot } from '../net/network';
import type { SimStats } from '../sim/traffic';
import type { Building } from '../world/buildings';
import type { Plots } from '../world/plots';
import type { Command } from './commands';

/** Messages between a player's browser and the server (JSON, except car positions, which are binary). */
export type ToServer =
  | { type: 'hello'; id: string; name: string }
  | { type: 'cmd'; cmd: Command }
  /** The patch of ground this player is looking at: only vehicles there are sent. */
  | { type: 'view'; x0: number; x1: number; y0: number; y1: number };

export type FromServer =
  | { type: 'welcome'; you: string; players: PlayerInfo[] }
  /** The road network and land, whole; buildings as changes since the last one this client was sent (`full` = start from nothing). */
  | { type: 'world'; full: boolean; net: NetSnapshot; netVersion: number; add: Building[]; remove: number[]; plots: ReturnType<Plots['save']>; junctions: { nodes: number[]; control: number[]; heads: number[] } }
  | { type: 'result'; ok: boolean; text: string }
  | { type: 'news'; text: string }
  | { type: 'players'; players: PlayerInfo[] }
  | { type: 'tick'; stats: SimStats; approval: number; demand: { r: number; c: number; o: number; i: number }; influence: number; lights: number[] }
  /**
   * Every few seconds: how each road direction is flowing, in the order the lane graph lists them
   * (each segment forwards, then backwards if it is two-way). Speed as a share of the limit, 0-255;
   * cars on it now, in tenths. `netVersion` says which road network the list belongs to.
   */
  | { type: 'edges'; netVersion: number; speed: number[]; cars: number[] }
  /** Once a game hour: every home's income band and desirability, as [id, band, desirability] triples. */
  | { type: 'homes'; homes: number[] };

export interface PlayerInfo { id: string; name: string; online: boolean; plots: number }

/**
 * Vehicles in view, binary: a Uint32 header [cars, trucks, buses], then five
 * Float32 per vehicle (id, x, height, z, heading), cars first.
 */
export const VEHICLE_FLOATS = 5;
