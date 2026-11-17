/**
 * The little pictures on the shared world's Layers menu (sharedShell.ts), one for each map view and map type:
 * a few blocks and streets, coloured the way that view colours the map, like the tiles on a map app's layers
 * picker. Each is an inline SVG, 48 by 48.
 */

const LAND = '#ebe8df', STREET = '#ffffff';

/** The nine blocks between the streets, left to right, top to bottom, in these colours. */
const blocks = (fill: string[]) => fill.map((c, k) => `<rect x="${(k % 3) * 16 + 2}" y="${Math.floor(k / 3) * 16 + 2}" width="12" height="12" rx="1.5" fill="${c}"/>`).join('');
const plain = blocks(Array(9).fill(LAND));
/** The four streets (two down, two across), in these colours. */
const streets = (c: [string, string, string, string], w = 3) =>
  `<path d="M16 0v48" stroke="${c[0]}" stroke-width="${w}"/><path d="M32 0v48" stroke="${c[1]}" stroke-width="${w}"/><path d="M0 16h48" stroke="${c[2]}" stroke-width="${w}"/><path d="M0 32h48" stroke="${c[3]}" stroke-width="${w}"/>`;
const blob = (id: string, x: number, y: number, r: number, c: string) =>
  `<defs><radialGradient id="${id}"><stop offset="0" stop-color="${c}" stop-opacity="0.85"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient></defs><circle cx="${x}" cy="${y}" r="${r}" fill="url(#${id})"/>`;
/** A round badge with a symbol in it, like a map pin's. */
const badge = (x: number, y: number, bg: string, inner: string) => `<circle cx="${x}" cy="${y}" r="8" fill="${bg}" stroke="#fff" stroke-width="1.5"/>${inner}`;

const PICTURES: Record<string, () => string> = {
  flat: () => blocks([LAND, LAND, '#c5e3b5', LAND, LAND, LAND, '#bfdcf2', LAND, LAND]) + streets([STREET, STREET, STREET, STREET]),
  tilted: () => {
    // Three boxes seen from above at a slant.
    const box = (x: number, y: number, h: number, c: string, s: string) =>
      `<path d="M${x} ${y}l8 4v${-h}l-8-4z" fill="${s}"/><path d="M${x + 8} ${y + 4}l8-4v${-h}l-8 4z" fill="${c}" opacity="0.8"/><path d="M${x} ${y - h}l8 4 8-4-8-4z" fill="${c}"/>`;
    return `<rect width="48" height="48" fill="${LAND}"/><path d="M0 34 48 10M0 48 48 24" stroke="${STREET}" stroke-width="3"/>`
      + box(6, 36, 10, '#c9cfdb', '#a6aec0') + box(22, 30, 20, '#b9c4d8', '#8d99b2') + box(30, 42, 8, '#d6d0c2', '#b3aa98');
  },
  traffic: () => plain + streets(['#3fbf5f', '#e2483a', '#f29b1d', '#3fbf5f'], 3.5),
  trafficBy: () => plain + streets(['#e4572e', '#2e86de', '#f2a30f', '#8e5bd0'], 3.5),
  transit: () => blocks(Array(9).fill(LAND)) + streets([STREET, STREET, STREET, STREET])
    + '<path d="M6 40 16 32h16V6" fill="none" stroke="#e2483a" stroke-width="3" stroke-linejoin="round"/><path d="M0 16h48" stroke="#1a73e8" stroke-width="3"/>'
    + '<g fill="#fff" stroke="#1f2733" stroke-width="1.3"><circle cx="16" cy="32" r="2.6"/><circle cx="32" cy="16" r="2.6"/><circle cx="8" cy="16" r="2.6"/><circle cx="42" cy="16" r="2.6"/></g>',
  underground: () => '<rect width="48" height="48" fill="#2a2f3a"/><path d="M6 38C16 26 32 28 42 10" fill="none" stroke="#c79dff" stroke-width="5" stroke-linecap="round"/><circle cx="6" cy="38" r="4" fill="#7dff9e"/><circle cx="42" cy="10" r="4" fill="#fff"/>',
  pollution: () => plain + streets([STREET, STREET, STREET, STREET]) + blob('lt-pol', 28, 22, 22, '#8a6d4a'),
  pollutionBy: () => plain + streets([STREET, STREET, STREET, STREET]) + blob('lt-polA', 16, 18, 18, '#e4572e') + blob('lt-polB', 34, 32, 18, '#2e86de'),
  ground: () => blocks([LAND, '#c9a77c', '#a77b4f', LAND, '#c9a77c', '#c9a77c', LAND, LAND, LAND]) + streets([STREET, STREET, STREET, STREET]),
  noise: () => plain + streets([STREET, STREET, STREET, '#f29b1d'], 4)
    + '<g fill="none" stroke="#8e5bd0" stroke-width="2" stroke-linecap="round"><path d="M18 26a8 8 0 0 1 12 0"/><path d="M13 21a15 15 0 0 1 22 0" opacity="0.7"/><path d="M8 16a22 22 0 0 1 32 0" opacity="0.4"/></g>',
  parking: () => plain + streets([STREET, STREET, STREET, STREET])
    + '<rect x="14" y="14" width="20" height="20" rx="5" fill="#1a73e8" stroke="#fff" stroke-width="1.5"/><path d="M21 29V19h4a3 3 0 0 1 0 6h-4" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/>',
  zones: () => blocks(['#7cc576', '#7cc576', '#5d9be8', '#7cc576', '#5d9be8', '#a77fe0', '#f2c94c', '#f2c94c', '#a77fe0']) + streets([STREET, STREET, STREET, STREET]),
  density: () => blocks(['#efe6f7', '#d3bdeb', '#b08ad9', '#d3bdeb', '#8a5cc6', '#6b3aa8', '#b08ad9', '#6b3aa8', '#4b2380']) + streets([STREET, STREET, STREET, STREET]),
  desire: () => blocks(['#3fbf5f', '#8fd16a', '#e8d24f', '#8fd16a', '#e8d24f', '#f29b1d', '#e8d24f', '#f29b1d', '#e2483a']) + streets([STREET, STREET, STREET, STREET]),
  income: () => blocks(['#e8590c', '#f7b267', '#f6f1e3', '#f7b267', '#f6f1e3', '#5aa9e6', '#f6f1e3', '#5aa9e6', '#0b3d91']) + streets([STREET, STREET, STREET, STREET]),
  services: () => plain + streets([STREET, STREET, STREET, STREET]) + '<circle cx="24" cy="24" r="17" fill="#3fbf5f" opacity="0.28"/>'
    + badge(24, 24, '#e2483a', '<path d="M24 19.5v9M19.5 24h9" stroke="#fff" stroke-width="2.6"/>'),
  leisure: () => plain + streets([STREET, STREET, STREET, STREET]) + '<circle cx="24" cy="24" r="17" fill="#3fbf5f" opacity="0.28"/>'
    + badge(24, 24, '#2e9d4f', '<path d="M24 18.5l4.5 6.5h-9z M24 28.5v1.5" fill="#fff" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/>'),
  // (Service reach: green round a pin, a red desert beyond)
  reach: () => blocks(['#3fbf5f', '#8fd16a', '#e2483a', '#3fbf5f', '#3fbf5f', '#8fd16a', '#8fd16a', '#8fd16a', '#e2483a']) + streets([STREET, STREET, STREET, STREET])
    + '<circle cx="18" cy="18" r="15" fill="none" stroke="#2e9d4f" stroke-width="1.5"/>' + badge(18, 18, '#1a73e8', '<circle cx="18" cy="18" r="2.6" fill="#fff"/>'),
  // (the Photos layer: round picture pins)
  photos: () => plain + streets([STREET, STREET, STREET, STREET])
    + [[14, 15, '#7fb7e8'], [33, 21, '#f2a65a'], [21, 34, '#8fcf7a']].map(([x, y, c]) => `<circle cx="${x}" cy="${y}" r="7.5" fill="${c}" stroke="#fff" stroke-width="2"/><path d="M${+x - 4} ${+y + 3}l3-3.5 2 2 1.5-1.5 2.5 3z" fill="#fff"/>`).join(''),
  builders: () => blocks(['#1a73e8', '#1a73e8', '#e4572e', '#1a73e8', LAND, '#e4572e', '#17a589', '#17a589', '#8e5bd0']) + streets(['#1a73e8', '#e4572e', '#1a73e8', '#17a589']),
  places: () => plain + streets([STREET, STREET, STREET, STREET]) + '<path d="M6 8h15v13l-6 7H6z" fill="#e4572e" fill-opacity="0.45" stroke="#e4572e" stroke-width="1.5"/><path d="M26 22l9-8h7v22H26z" fill="#2e86de" fill-opacity="0.45" stroke="#2e86de" stroke-width="1.5"/>',
  utilities: () => plain + streets([STREET, STREET, STREET, STREET]) + badge(17, 17, '#f2b51d', '<path d="M18 12l-4.5 6h3.5l-1 5 4.5-6h-3.5z" fill="#fff"/>')
    + badge(31, 31, '#2e86de', '<path d="M31 25.5c2.5 3.2 3.6 5 3.6 6.3a3.6 3.6 0 0 1-7.2 0c0-1.3 1.1-3.1 3.6-6.3z" fill="#fff"/>'),
};

/** The picture for a map view (or 'flat' / 'tilted' for the map types); a plain bit of map for one without its own. */
export function layerThumb(id: string): string {
  const inner = (PICTURES[id] ?? (() => plain + streets([STREET, STREET, STREET, STREET])))();
  return `<svg viewBox="0 0 48 48" aria-hidden="true">${inner}</svg>`;
}
