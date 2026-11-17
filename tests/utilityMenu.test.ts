import { describe, expect, it } from 'vitest';
import { buildCategories, categoryGrid, itemList } from '../src/ui/buildMenu';
import { modelKey, parseModelKey, serviceOf, UTILITY_SERVICES, utilityModels } from '../src/ui/utilityMenu';
import { isUtility, KINDS, type BuildingKind } from '../src/world/buildings';
import { BUILD_SECTIONS } from '../src/ui/hudData';
import { sizesOf } from '../src/world/sizes';

/** Utilities in the Build menu: Power, Water, Wastewater and Trash first, then each plant at each size as its own entry. */
describe('the Utilities menu', () => {
  it('lists every utility under exactly one service', () => {
    const all = (Object.keys(KINDS) as BuildingKind[]).filter(isUtility);
    for (const k of all) expect(UTILITY_SERVICES.filter((s) => s.kinds.includes(k)), k).toHaveLength(1);
    expect(UTILITY_SERVICES.map((s) => s.name)).toEqual(['Power', 'Water', 'Wastewater', 'Trash']);
    // (and the Build menu's Utilities section still holds them all)
    expect(new Set(BUILD_SECTIONS.find((s) => s.name === 'Utilities')!.kinds)).toEqual(new Set(all));
    expect(serviceOf('incinerator')!.id).toBe('trash');
    expect(serviceOf('house')).toBeNull();
  });

  it('has an entry for each plant at each size, with what it makes', () => {
    const power = utilityModels(UTILITY_SERVICES[0]);
    const n = UTILITY_SERVICES[0].kinds.reduce((a, k) => a + sizesOf(k).length, 0);
    expect(power).toHaveLength(n);
    const of = (key: string) => power.find((m) => m.key === key)!;
    expect(of('power@medium').makes).toBe(6000);
    expect(of('power@large').makes).toBeGreaterThan(4 * of('power@medium').makes);
    expect(of('power@small').makes).toBeLessThan(of('power@medium').makes);
    expect(of('power@large').name).toBe('Big power station');
    expect(of('nuclear@medium').name).toBe('Nuclear Plant');
    expect(of('nuclear@medium').makes).toBe(40000);
    const trash = utilityModels(UTILITY_SERVICES[3]);
    expect(trash.find((m) => m.key === 'incinerator@medium')!.also).toEqual([{ u: 'power', n: 1500 }]);
  });

  it('reads a model key back', () => {
    expect(parseModelKey(modelKey('landfill', 'large'))).toEqual({ kind: 'landfill', size: 'large' });
    expect(parseModelKey('landfill')).toBeNull();
    expect(parseModelKey('nothing@large')).toBeNull();
  });

  it('online: Utilities opens on the four services, and each on its plants, size and all', () => {
    const cats = buildCategories();
    const util = cats.find((c) => c.id === 'utilities')!;
    expect(util.items.map((i) => i.cat)).toEqual(['util-power', 'util-water', 'util-wastewater', 'util-trash']);
    const html = itemList(util, null);
    expect(html).toContain('data-cat="util-power"');
    expect(html).not.toContain('data-t=');
    const power = cats.find((c) => c.id === 'util-power')!;
    expect(power.parent).toBe('utilities');
    const big = power.items.find((i) => i.id === 'power@large')!;
    expect(big).toMatchObject({ tool: 'power', kind: 'power', size: 'large', label: 'Big power station' });
    expect(big.sub).toMatch(/^Power for [\d,]+ homes$/);
    expect(itemList(power, 'power@large')).toMatch(/data-t="power@large" class=" on"[^>]*data-pic="power@large"/);
    // The front page shows Utilities, not the four lists under it.
    const grid = categoryGrid(cats);
    expect(grid).toContain('data-cat="utilities"');
    expect(grid).not.toContain('data-cat="util-');
  });
});
