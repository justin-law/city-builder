import { describe, expect, it } from 'vitest';
import { noMoney } from '../src/input/tools';

describe('the draft line in a world without money', () => {
  it('leaves the prices out and keeps the rest', () => {
    expect(noMoney('Straight · 151 m · 1 lane each way · $12k')).toBe('Straight · 151 m · 1 lane each way');
    expect(noMoney('151 m · 2 lanes · $1.25M (after federal aid) + $40k buyouts (2 buildings, 3 households)')).toBe('151 m · 2 lanes');
    expect(noMoney('300 m · 1 lane each way · 80 m bridge, $2.10M of the price (auto, G) · $3.4M')).toBe('300 m · 1 lane each way · 80 m bridge');
    expect(noMoney('Roundabout · $150k + $20k to buy out 1 building')).toBe('Roundabout');
    expect(noMoney('Bulldoze the park · $5,000 to clear')).toBe('Bulldoze the park');
    expect(noMoney('Bulldoze the house · free (the city built it)')).toBe('Bulldoze the house · free (the city built it)');
    expect(noMoney('3 stops · click the first stop again to open it: 2 buses, $60k')).toBe('3 stops · click the first stop again to open it: 2 buses');
  });
});
