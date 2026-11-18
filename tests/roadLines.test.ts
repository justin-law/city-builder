import { afterEach, describe, expect, it } from 'vitest';
import { markingMaterial } from '../src/render/roadMesh';
import { MAPS, setMap } from '../src/world/maps';
import { forceRegion, regionIdOf, yellowLines } from '../src/world/regions';

describe('centre lines by region', () => {
  afterEach(() => { forceRegion(null); setMap('region'); });

  it('yellow in the Americas, white elsewhere, by the world region every player has', () => {
    expect(yellowLines()).toBe(true); // (a made-up map: North America)
    for (const key of ['usNortheast', 'sunBelt', 'latinAmerica'] as const) expect(yellowLines({ id: regionIdOf(key), from: 'survey' }), key).toBe(true);
    for (const key of ['nordic', 'britishIsles', 'japanKorea', 'mena', 'oceania'] as const) expect(yellowLines({ id: regionIdOf(key), from: 'survey' }), key).toBe(false);
    setMap({ ...MAPS.region, region: { id: regionIdOf('westernEurope'), country: 'FR', from: 'survey' } });
    expect(yellowLines()).toBe(false);
    forceRegion('sunBelt');
    expect(yellowLines()).toBe(true);
    expect(markingMaterial.uniforms.uWhiteLines).toBeDefined();
  });
});
