import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { busGeometry, CarMesh, carMixOf } from '../src/render/carMesh';

const styles = (m: CarMesh) => {
  const a = (m as unknown as { geo: THREE.BufferGeometry }).geo.getAttribute('aColor');
  const n: Record<string, number> = {};
  for (let i = 0; i < a.count; i++) n[a.getW(i)] = (n[a.getW(i)] ?? 0) + 1;
  return Object.fromEntries(Object.entries(n).map(([k, v]) => [k, v / a.count]));
};

describe("a region's cars", () => {
  it('the Americas as always; Europe and Japan many small cars; the Gulf SUVs; only cars change', () => {
    const cars = new CarMesh();
    const before = styles(cars);
    expect(before['0.25']).toBeUndefined();
    expect(cars.setRegion('northAmerica')).toBe(true);
    expect(styles(cars)).toEqual(before);
    expect(cars.setRegion('northAmerica')).toBe(false);
    cars.setRegion('japanKorea');
    expect(styles(cars)['0.25']).toBeGreaterThan(0.45);
    cars.setRegion('mena');
    expect(styles(cars)['1']).toBeGreaterThan(0.3);
    expect(styles(cars)['0.25'] ?? 0).toBeLessThan(0.1);
    expect(carMixOf('westernEurope').small).toBeGreaterThan(0.3);
    expect(carMixOf(undefined)).toBe(carMixOf('usNortheast'));
    expect(new CarMesh(busGeometry(), ['#f08a24']).setRegion('nordic')).toBe(false);
  });
});
