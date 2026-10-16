import type { RoadTypeId } from '../net/roadTypes';

/**
 * Which zoning rules a game plays by (what each one allows, and what was removed when, is in
 * docs/zoning-rules.md):
 *
 * - 'open': any zone, and any business placed by hand, may face any road (a quiet street included) on
 *   any plot. Only the tier unlocks and the land a player holds limit building.
 * - 'classic': the rules before they were opened up. Industry, big stores, fast food, gas and office
 *   parks need an avenue or stroad; suburban plots take only houses, shops and industry (no flats or
 *   offices); the inner ring stops at medium density; farms only out past the inner ring.
 */
export type ZoningRules = 'open' | 'classic';

/** The rules each way of playing uses. To bring the old rules back for one of them, set it to 'classic'. */
export const ZONING_RULES: Record<'solo' | 'online', ZoningRules> = { solo: 'open', online: 'open' };

/** The roads 'classic' rules call big enough for industry, big stores and office parks. */
export const bigRoad = (road: RoadTypeId | undefined) => road === 'avenue' || road === 'stroad';
