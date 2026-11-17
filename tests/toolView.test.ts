import { describe, expect, it } from 'vitest';
import { ToolViews, viewForTool } from '../src/ui/toolView';

describe('the view that goes with a tool', () => {
  it('matches each tool to its view', () => {
    expect(viewForTool('busRoute')).toBe('transit');
    expect(viewForTool('metroLine')).toBe('transit');
    expect(viewForTool('stopAdd')).toBe('transit');
    expect(viewForTool('zone')).toBe('zones');
    expect(viewForTool('road')).toBe('traffic');
    expect(viewForTool('roundabout')).toBe('traffic');
    expect(viewForTool('power')).toBe('utilities');
    expect(viewForTool('waterworks')).toBe('utilities');
    // (what homes count by how near it is: that one service's reach)
    for (const t of ['police', 'park', 'school', 'primary', 'hospital', 'stadium', 'storefront'] as const) expect(viewForTool(t)).toBe('reach');
    expect(viewForTool('garage')).toBe('parking');
    expect(viewForTool('house')).toBe('desire');
  });
  it('has none for inspecting, bulldozing and shaping the land', () => {
    for (const t of ['inspect', 'bulldoze', 'fill', 'plant', 'claim', 'office'] as const) expect(viewForTool(t)).toBeNull();
  });
  it('shows Transit while a line is open in the Transit tray', () => {
    expect(viewForTool('inspect', true)).toBe('transit');
  });
});

describe('switching views with the tool', () => {
  it('turns the tool\'s view on, and back to the one before when the tool is put down', () => {
    const v = new ToolViews();
    expect(v.tool('transit', 'pollution')).toBe('transit');
    expect(v.tool(null, 'transit')).toBe('pollution');
  });
  it('goes back to no view at all if none was on', () => {
    const v = new ToolViews();
    expect(v.tool('zones', 'none')).toBe('zones');
    expect(v.tool(null, 'zones')).toBe('none');
  });
  it('remembers the first view through a change of tools', () => {
    const v = new ToolViews();
    v.tool('traffic', 'noise');
    expect(v.tool('transit', 'traffic')).toBe('transit');
    expect(v.tool(null, 'transit')).toBe('noise');
  });
  it('does nothing while the same tool (or view) stays in hand', () => {
    const v = new ToolViews();
    v.tool('transit', 'none');
    expect(v.tool('transit', 'transit')).toBeNull();
    expect(v.tool('transit', 'pollution')).toBeNull(); // (picked by hand meanwhile: left alone)
  });
  it('keeps a view picked by hand when the tool goes', () => {
    const v = new ToolViews();
    v.tool('transit', 'none');
    v.picked();
    expect(v.tool(null, 'income')).toBeNull();
  });
  it('leaves the view alone for tools that have none', () => {
    const v = new ToolViews();
    expect(v.tool(null, 'income')).toBeNull();
  });
  it('does not switch when the view is already showing, but still puts the old one back', () => {
    const v = new ToolViews();
    expect(v.tool('transit', 'transit')).toBeNull();
    expect(v.tool(null, 'transit')).toBeNull();
  });
});
