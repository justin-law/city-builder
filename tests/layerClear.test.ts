import { describe, expect, it } from 'vitest';
import { clearLabel, escapeClears, layersOn } from '../src/ui/layerClear';

describe('what Clear turns off', () => {
  it('is nothing on the plain map', () => {
    expect(layersOn({ view: 'none', photos: false, tunnels: false })).toEqual([]);
  });
  it('counts the view and each map detail', () => {
    expect(layersOn({ view: 'traffic', photos: false, tunnels: false })).toEqual(['view']);
    expect(layersOn({ view: 'none', photos: true, tunnels: true })).toEqual(['photos', 'tunnels']);
    expect(layersOn({ view: 'zones', photos: true, tunnels: true })).toHaveLength(3);
  });
  it('says how many', () => {
    expect(clearLabel(2)).toBe('Clear (2)');
  });
});

describe('Escape', () => {
  const free = { layers: 2, toolInHand: false, panelOpen: false, street: false };
  it('clears the layers when it has nothing nearer to do', () => {
    expect(escapeClears(free)).toBe(true);
  });
  it('leaves them while a tool is in hand, a panel is open or in Street View', () => {
    expect(escapeClears({ ...free, toolInHand: true })).toBe(false);
    expect(escapeClears({ ...free, panelOpen: true })).toBe(false);
    expect(escapeClears({ ...free, street: true })).toBe(false);
  });
  it('does nothing with no layers on', () => {
    expect(escapeClears({ ...free, layers: 0 })).toBe(false);
  });
});
