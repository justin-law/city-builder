import { describe, expect, it } from 'vitest';
import { LayerReset } from '../src/ui/layerReset';
import { ToolViews } from '../src/ui/toolView';

describe('taking up a tool', () => {
  it('counts a build tool once, as it is taken up, and never the pointer', () => {
    const r = new LayerReset();
    expect(r.tookUp('inspect')).toBe(false);
    expect(r.tookUp('bulldoze')).toBe(true);
    expect(r.tookUp('bulldoze')).toBe(false); // (the same tool, refreshed)
    expect(r.tookUp('road')).toBe(true);
    expect(r.tookUp('inspect')).toBe(false);
  });
  it('counts nothing when turned off', () => {
    const r = new LayerReset(false);
    expect(r.tookUp('zone')).toBe(false);
  });
});

describe('views when a build tool is taken up', () => {
  it('puts a view picked by hand away for a tool with no view of its own', () => {
    const v = new ToolViews();
    expect(v.tool(null, 'income', true)).toBe('none');
  });
  it('shows the tool\'s own view instead, and the plain map once the tool is put down', () => {
    const v = new ToolViews();
    expect(v.tool('traffic', 'income', true)).toBe('traffic');
    expect(v.tool(null, 'traffic')).toBe('none');
  });
  it('keeps a view picked by hand that is the tool\'s own', () => {
    const v = new ToolViews();
    expect(v.tool('traffic', 'traffic', true)).toBeNull();
    expect(v.owns('traffic')).toBe(true);
    expect(v.tool(null, 'traffic')).toBe('none');
  });
  it('switches from one tool\'s view to the next as before', () => {
    const v = new ToolViews();
    v.tool('traffic', 'none', true);
    expect(v.tool('zones', 'traffic', true)).toBe('zones');
    expect(v.tool(null, 'zones', true)).toBe('none');
    expect(v.owns('none')).toBe(false);
  });
  it('does nothing on the plain map', () => {
    const v = new ToolViews();
    expect(v.tool(null, 'none', true)).toBeNull();
    expect(v.tool('zones', 'none', true)).toBe('zones');
  });
});
