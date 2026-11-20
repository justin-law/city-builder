import type { ToolId } from '../input/tools';

/**
 * Every keyboard shortcut, for the on-screen list (? or /). Each has the tools it works with, if it
 * only works with some, so the list can put the ones for the tool in hand first. Keep this in step
 * with the key handlers in input/tools.ts, ui/hud.ts and main.ts.
 */
type Key = { keys: string; what: string; tools?: ToolId[] };
const DRAWING: ToolId[] = ['road'];
const IX: ToolId[] = ['interchange', 'connect'];
const TERRAIN: ToolId[] = ['fill', 'dig'];
const AREA: ToolId[] = ['bulldoze', 'zone'];

const GROUPS: { name: string; keys: Key[] }[] = [
  { name: 'Map', keys: [
    { keys: 'W A S D · arrows', what: 'Move the map (Shift: faster)' },
    { keys: 'Wheel', what: 'Zoom' },
    { keys: 'Q · E', what: 'Turn the view a quarter' },
    { keys: 'F · R (or J · K) · Alt wheel', what: 'Flatten or raise the camera angle (hold)' },
    { keys: 'V', what: 'Next map view' },
    { keys: 'Z', what: 'Zoning view on or off' },
    { keys: 'I', what: 'Income view on or off: where each income band lives' },
    { keys: 'M', what: 'Bigger or smaller region map' },
    { keys: 'P', what: 'Graphics: high, medium or low' },
    { keys: 'T', what: 'Day and night, always day, always night' },
    { keys: 'U', what: 'Next look for homes and shops (architecture theme)' },
  ] },
  { name: 'Tools', keys: [
    { keys: 'Esc', what: 'Stop drawing; again, put the tool down; again, close an open card; again, the menu' },
    { keys: 'Right-click', what: 'Stop drawing, or put the tool down' },
    { keys: 'Right-drag', what: 'Move the map with any tool in hand' },
    { keys: 'Y', what: 'Roads' },
    { keys: 'B', what: 'Bulldoze' },
    { keys: '1 – 9', what: 'Zones: houses, townhouses, apartments (1–3); corner shops, shops and malls (4–5); offices 6, downtown 7, industry 8, farms 9' },
    { keys: '+ · −', what: 'Add or remove a lane, then click a road (with a terrain brush: its size)' },
    { keys: 'Ctrl Z · Ctrl Y', what: 'Undo · redo' },
    { keys: 'Shift drag', what: 'A box of things at once (bulldoze, zoning, junctions)', tools: AREA },
    { keys: '[ · ]', what: 'Bulldozer underground, for tunnels, and back up', tools: ['bulldoze'] },
  ] },
  { name: 'Drawing roads', keys: [
    { keys: 'C', what: 'Curved road: start, bend, end', tools: DRAWING },
    { keys: '[ · ]', what: 'Lower or raise (overpass, tunnel)', tools: DRAWING },
    { keys: 'Page Up · Page Down', what: 'Raise or lower', tools: DRAWING },
    { keys: 'G', what: 'Bridge style', tools: DRAWING },
    { keys: 'X', what: 'Single, double or triple decker', tools: DRAWING },
    { keys: 'O', what: 'Highway: one carriageway', tools: DRAWING },
  ] },
  { name: 'Interchanges', keys: [
    { keys: 'X', what: 'Flip it', tools: IX },
    { keys: '[ · ]', what: 'Smaller or bigger', tools: IX },
    { keys: 'L', what: 'One or two ramp lanes', tools: IX },
    { keys: 'Enter', what: 'Build the connection', tools: ['connect'] },
  ] },
  { name: 'Terrain and buildings', keys: [
    { keys: '[ · ]', what: 'Brush size', tools: TERRAIN },
    { keys: 'N', what: 'Next building style' },
  ] },
  { name: 'Panels', keys: [
    { keys: 'Space', what: 'Pause or play' },
    { keys: 'H', what: 'Happiness: what people like and dislike' },
    { keys: '? · /', what: 'This list' },
    { keys: 'F3', what: 'Performance figures' },
  ] },
];

/** The shared world's junction sheet (ui/junctionPins.ts), open from a pin with the Highway tool. */
const SHARED_JUNCTIONS: { name: string; keys: Key[] } = { name: "Highway junctions (a pin's sheet open)", keys: [
  { keys: 'X', what: 'Flyovers or loops (two highways); on a junction sheet, the next layout', tools: DRAWING },
  { keys: 'L', what: 'One or two ramp lanes', tools: DRAWING },
  { keys: 'Enter', what: 'Build the junction picked', tools: DRAWING },
  { keys: 'Esc', what: 'Close the sheet', tools: DRAWING },
] };

const SHARED_H: Key = { keys: 'H', what: "Happiness: open or shut it on a home's or a town's card" };

/** What a finger does, for touchscreens. */
const TOUCH: Key[] = [
  { keys: 'Drag', what: 'Move the map (or use the tool in hand, in Draw)' },
  { keys: 'Two fingers', what: 'Move and pinch to zoom' },
  { keys: 'Twist two fingers', what: 'Turn the view a quarter' },
  { keys: 'Press and hold', what: 'What is here, with any tool in hand' },
];

/** The shortcut card: the keys for the tool in hand first, then the rest by group. */
export function shortcutsHtml(tool: ToolId, touch: boolean, shared = false): string {
  const row = (k: Key, on = false) => `<div class="row${on ? ' on' : ''}"><span>${k.what}</span><kbd>${k.keys}</kbd></div>`;
  // (the shared world has no Interchange or Connect tools: its ramps come with the Highway tool, from a junction's pin)
  // (and its happiness is on the cards: a home's or a town's)
  const list = shared ? GROUPS.flatMap((g) => (g.name === 'Interchanges' ? [SHARED_JUNCTIONS] : [g])).map((g) => ({ ...g, keys: g.keys.map((k) => (k.keys === 'H' ? SHARED_H : k)) })) : GROUPS;
  const now = list.flatMap((g) => g.keys).filter((k) => k.tools?.includes(tool));
  const groups = list.map((g) => ({ ...g, keys: g.keys.filter((k) => !k.tools?.includes(tool)) })).filter((g) => g.keys.length);
  return `<h3>Shortcuts</h3>
    ${touch ? `<h4>Fingers</h4>${TOUCH.map((k) => row(k)).join('')}` : ''}
    ${now.length ? `<h4>With this tool</h4>${now.map((k) => row(k, true)).join('')}` : ''}
    ${groups.map((g) => `<h4>${g.name}</h4>${g.keys.map((k) => row(k)).join('')}`).join('')}`;
}
