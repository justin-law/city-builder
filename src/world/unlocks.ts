import type { Command } from '../online/commands';
import { TIERS } from './goals';

/**
 * What a town has to grow into before it may use a tool. Every tool and every
 * command has a key ("road:highway", "ix:stack", "zone:res-high",
 * "place:megamart", "junction:roundabout"...); a key in the table opens at that
 * tier. Keys not in the table are always open. Only new building is locked:
 * nothing a town already has is taken away.
 *
 * Locks only apply in the shared region (online, and The Region alone), and
 * never with unlimited money: the sandbox keeps every tool. The server checks
 * them on every command, so a locked button is a courtesy, not the rule.
 */
export interface Unlock { tier: number }
export type UnlockTable = Readonly<Record<string, Unlock>>;

/**
 * What each tier opens, by tier name: the one place to change the pacing.
 * A town starts with streets, low-density homes, shops and industry,
 * roundabouts, and terraforming. (Lights, priority and stops are not built: see net/lanes junctionControl.)
 */
const BY_TIER: Record<string, string[]> = {
  Hamlet: ['transit:bus'],
  Village: ['road:avenue', 'zone:res-med', 'zone:farm'],
  Suburb: ['road:stroad', 'road:highway', 'road:ramp', 'ix:diamond', 'connect', 'zone:office'],
  Town: ['place:nuclear', 'place:watertreatment', 'place:sewageplant', 'place:wastepark', 'transit:metro', 'zone:res-high', 'zone:com-high', 'ix:parclo', 'ix:cloverleaf', 'ix:trumpet', 'ix:stack'],
  City: ['place:stadium', 'place:amusement', 'zone:res-tower', 'zone:com-tower'],
};

export const UNLOCKS: UnlockTable = Object.fromEntries(Object.entries(BY_TIER).flatMap(([name, keys]) => {
  const tier = TIERS.findIndex((t) => t.name === name);
  if (tier < 0) throw new Error(`Unlocks: no tier called ${name}`);
  return keys.map((k) => [k, { tier }]);
}));

/** Road building in all its forms: road types (ramps included), interchanges, Connect, and roundabouts. */
export const isRoadKey = (k: string) => k.startsWith('road:') || k.startsWith('ix:') || k === 'connect' || k.startsWith('junction:');
/**
 * Online, every kind of road is open from the start (a shared region needs its highways and interchanges
 * from day one); zoning, buildings and bus routes still open by tier. The server uses this table, and so
 * does the browser of anyone playing online.
 */
export const ONLINE_UNLOCKS: UnlockTable = Object.fromEntries(Object.entries(UNLOCKS).filter(([k]) => !isRoadKey(k)));

/** The key for a command, or null for commands that are never locked (claiming land, bulldozing, deals...). */
export function commandKey(cmd: Command): string | null {
  switch (cmd.t) {
    case 'road': return `road:${cmd.type}`;
    case 'interchange': return `ix:${cmd.kind}`;
    case 'connect': return 'connect';
    case 'zone': return cmd.zone ? `zone:${cmd.zone}` : null;
    case 'place': return `place:${cmd.kind}`;
    case 'subdivide': return 'place:subdivide';
    case 'roundabout': return cmd.lanes === 2 ? 'junction:bigRoundabout' : 'junction:roundabout';
    case 'route': return cmd.metro ? 'transit:metro' : 'transit:bus';
    case 'terrain': return 'terrain';
    case 'lanes': return cmd.d > 0 ? 'lanes' : null;
    case 'oneway': return 'oneway';
    default: return null;
  }
}

/**
 * The key for the tool in hand. `tool` is a tool id (src/input/tools.ts); the
 * road type, interchange and zone are the ones picked for that tool.
 */
export function toolKey(tool: string, o: { road?: string; ix?: string; zone?: string } = {}): string | null {
  switch (tool) {
    case 'inspect': case 'bulldoze': case 'claim': case 'stopAdd': case 'stopRemove': case 'removeLane': case 'plant': return null;
    case 'road': return `road:${o.road}`;
    case 'interchange': return `ix:${o.ix}`;
    case 'connect': return 'connect';
    case 'zone': return o.zone && o.zone !== 'none' ? `zone:${o.zone}` : null;
    case 'roundabout': case 'bigRoundabout': return `junction:${tool}`;
    case 'busRoute': return 'transit:bus';
    case 'metroLine': case 'railLine': return 'transit:metro';
    case 'fill': case 'dig': return 'terrain';
    case 'addLane': return 'lanes';
    case 'oneWay': return 'oneway';
    case 'move': return null;
    default: return `place:${tool}`; // a building kind, or subdivide
  }
}

/** The key for a tool tile in the tray, from its data attributes. */
export function tileKey(d: { road?: string; ix?: string; zone?: string; tool?: string }): string | null {
  if (d.road) return `road:${d.road}`;
  if (d.ix) return `ix:${d.ix}`;
  if (d.zone) return d.zone === 'none' ? null : `zone:${d.zone}`;
  if (d.tool) return toolKey(d.tool);
  return null;
}

/** Why a town at this tier may not use `key` yet, or null if it may. */
export function lockReason(key: string | null, tier: number, table: UnlockTable = UNLOCKS): string | null {
  const u = key ? table[key] : undefined;
  if (!u || tier >= u.tier) return null;
  const t = TIERS[Math.min(u.tier, TIERS.length - 1)];
  return `Not yet: this opens when your town becomes a ${t.name}.`;
}
