import type { V2 } from '../net/geometry';
import { toLocal } from './geo';
import { waterFromOutlines } from './outlines';
import { cell, toCell } from './plane';
import type { WaterSource } from './water';

/**
 * New York: the harbour and the five boroughs, the Jersey side and the Sound, on a 40 km map.
 *
 * Scale: 0.8. A metre in the game is 1.25 m on the ground, so the map covers about 50 x 50 km: from
 * Newark and Elizabeth in the west to the Nassau line in the east, from the Lower Bay and the Rockaways
 * in the south to Yonkers and New Rochelle in the north. Manhattan is about 17 km long and 1.5 to 3 km
 * wide; Midtown, where downtown stands on day one, is 5 km north of the middle of the map.
 *
 * The land is drawn from a handful of polygons in longitude and latitude (traced by hand from the real
 * shorelines, a few hundred metres out at worst), with the narrow waters cut through as channels (the
 * Harlem River, the Kills, the lower East River) so they are always open to boats, and islands and
 * lakes drawn on top. The open sea reaches the map's edges in three places (see NYC_SEA_ENTRIES): the
 * Lower Bay and the Atlantic to the south and south-east, and Long Island Sound to the east.
 */
export const NYC_HALF = 20000;
/** Where the middle of the map is, and how a degree of longitude and latitude maps to the game's metres. */
const LON0 = -73.97, LAT0 = 40.7, SCALE = 0.8;
export const NYC_ORIGIN = { lat: LAT0, lon: LON0 }, NYC_SCALE = SCALE;
const MX = 111320 * Math.cos((LAT0 * Math.PI) / 180) * SCALE, MY = 110950 * SCALE;

/** A point given in longitude and latitude, in the game's metres (x east, y north). */
export const fromLonLat = (lon: number, lat: number): V2 => ({ x: (lon - LON0) * MX, y: (lat - LAT0) * MY });
/** And back. */
export const toLonLat = (p: V2): { lon: number; lat: number } => ({ lon: LON0 + p.x / MX, lat: LAT0 + p.y / MY });

type LL = [number, number];
/** Land: each a closed outline. They may overlap where a channel is cut between them. */
export const LAND: Record<string, LL[]> = {
  newJersey: [
    [-74.3, 40.96], [-73.925, 40.96], [-73.93, 40.925], [-73.947, 40.885], [-73.962, 40.851], [-73.978, 40.82], [-73.995, 40.795],
    [-74.012, 40.77], [-74.023, 40.752], [-74.027, 40.737], [-74.033, 40.722], [-74.036, 40.712], [-74.042, 40.702], [-74.05, 40.69],
    [-74.06, 40.68], [-74.065, 40.67], [-74.072, 40.66], [-74.072, 40.65], [-74.09, 40.6465], [-74.11, 40.6445], [-74.135, 40.6435],
    // Newark Bay: up the Bayonne side, across the top, down the Newark and Elizabeth side
    [-74.129, 40.656], [-74.12, 40.675], [-74.115, 40.695], [-74.115, 40.715], [-74.14, 40.708], [-74.145, 40.695], [-74.155, 40.68],
    [-74.165, 40.665], [-74.185, 40.65], [-74.195, 40.644],
    // down the Arthur Kill to Perth Amboy and the Raritan
    [-74.2, 40.63], [-74.205, 40.61], [-74.215, 40.59], [-74.23, 40.565], [-74.245, 40.545], [-74.26, 40.525], [-74.27, 40.51], [-74.28, 40.5], [-74.3, 40.5],
  ],
  statenIsland: [
    [-74.073, 40.644], [-74.09, 40.642], [-74.11, 40.64], [-74.14, 40.6385], [-74.165, 40.6385], [-74.185, 40.638],
    [-74.195, 40.63], [-74.2, 40.61], [-74.21, 40.59], [-74.225, 40.568], [-74.24, 40.548], [-74.248, 40.528], [-74.2525, 40.504],
    [-74.235, 40.5], [-74.215, 40.508], [-74.2, 40.516], [-74.18, 40.527], [-74.155, 40.533], [-74.135, 40.542], [-74.12, 40.552],
    [-74.1, 40.565], [-74.085, 40.577], [-74.065, 40.592], [-74.056, 40.605], [-74.065, 40.62], [-74.072, 40.63],
  ],
  manhattan: [
    [-74.017, 40.7003], [-74.0195, 40.706], [-74.018, 40.715], [-74.0135, 40.724], [-74.0125, 40.732], [-74.0105, 40.742], [-74.0095, 40.748],
    [-74.006, 40.756], [-74.001, 40.764], [-73.9945, 40.7715], [-73.99, 40.779], [-73.986, 40.786], [-73.977, 40.7985], [-73.967, 40.811],
    [-73.96, 40.8215], [-73.952, 40.8345], [-73.9465, 40.8515], [-73.938, 40.862], [-73.931, 40.8705], [-73.927, 40.878],
    // the Harlem River side (the river itself is a channel, below)
    [-73.92, 40.8772], [-73.9135, 40.8735], [-73.9147, 40.8665], [-73.9207, 40.858], [-73.9282, 40.848], [-73.9322, 40.84], [-73.9352, 40.829],
    [-73.9362, 40.82], [-73.9342, 40.811], [-73.9302, 40.804], [-73.9345, 40.796], [-73.9385, 40.788], [-73.9405, 40.78],
    // the East River side
    [-73.943, 40.776], [-73.949, 40.767], [-73.9585, 40.759], [-73.967, 40.748], [-73.971, 40.743], [-73.974, 40.735], [-73.974, 40.728],
    [-73.9745, 40.72], [-73.9795, 40.711], [-73.9935, 40.7075], [-74.0, 40.7065], [-74.006, 40.704], [-74.013, 40.701],
  ],
  bronx: [
    [-73.9, 40.96], [-73.903, 40.93], [-73.913, 40.9], [-73.923, 40.884], [-73.928, 40.88], [-73.92, 40.879], [-73.9108, 40.8755],
    [-73.9123, 40.8665], [-73.9183, 40.858], [-73.9258, 40.848], [-73.9298, 40.84], [-73.9328, 40.829], [-73.9338, 40.82], [-73.9318, 40.811],
    [-73.9278, 40.8045], [-73.92, 40.802], [-73.905, 40.8005], [-73.892, 40.801], [-73.879, 40.803], [-73.873, 40.808], [-73.865, 40.807],
    [-73.855, 40.804], [-73.846, 40.808], [-73.84, 40.807], [-73.83, 40.805], [-73.815, 40.806], [-73.795, 40.804], [-73.792, 40.811],
    [-73.8, 40.82], [-73.808, 40.835], [-73.81, 40.848], [-73.8, 40.85], [-73.795, 40.86], [-73.79, 40.87], [-73.795, 40.878],
    [-73.785, 40.888], [-73.772, 40.896], [-73.755, 40.91], [-73.74, 40.923], [-73.725, 40.94], [-73.71, 40.96],
  ],
  longIsland: [
    [-73.6, 40.855], [-73.69, 40.855], [-73.7, 40.83], [-73.715, 40.805], [-73.725, 40.83], [-73.74, 40.822], [-73.755, 40.8], [-73.762, 40.778],
    [-73.775, 40.79], [-73.78, 40.797], [-73.81, 40.796], [-73.845, 40.79], [-73.84, 40.775], [-73.846, 40.763], [-73.862, 40.768],
    [-73.866, 40.779], [-73.88, 40.7795], [-73.892, 40.776], [-73.905, 40.781], [-73.918, 40.777], [-73.924, 40.7775],
    // Astoria, Long Island City, Greenpoint, Williamsburg, the Navy Yard, Brooklyn Heights
    [-73.935, 40.772], [-73.942, 40.764], [-73.948, 40.757], [-73.959, 40.747], [-73.96, 40.742], [-73.9615, 40.737], [-73.962, 40.73],
    [-73.964, 40.718], [-73.966, 40.7115], [-73.972, 40.703], [-73.98, 40.703], [-73.99, 40.7025], [-73.998, 40.699],
    // Red Hook, Sunset Park, Bay Ridge, the Narrows, Gravesend Bay, Coney Island
    [-74.004, 40.69], [-74.012, 40.683], [-74.019, 40.676], [-74.02, 40.67], [-74.012, 40.665], [-74.02, 40.656], [-74.026, 40.646],
    [-74.04, 40.635], [-74.037, 40.62], [-74.035, 40.61], [-74.02, 40.602], [-74.005, 40.594], [-73.998, 40.587], [-74.012, 40.579],
    [-73.995, 40.572], [-73.965, 40.572], [-73.94, 40.576], [-73.93, 40.583], [-73.915, 40.586],
    // into Jamaica Bay: Floyd Bennett Field, Canarsie, Howard Beach, Kennedy, round to the Rockaways
    [-73.905, 40.596], [-73.895, 40.582], [-73.88, 40.585], [-73.875, 40.595], [-73.89, 40.605], [-73.9, 40.615], [-73.885, 40.63],
    [-73.86, 40.645], [-73.84, 40.65], [-73.825, 40.642], [-73.8, 40.628], [-73.775, 40.623], [-73.76, 40.615], [-73.75, 40.605],
    // the Rockaway peninsula: its bay side out to Breezy Point, and back along the ocean
    [-73.76, 40.6], [-73.79, 40.596], [-73.815, 40.59], [-73.84, 40.58], [-73.87, 40.57], [-73.9, 40.564], [-73.94, 40.554],
    [-73.93, 40.552], [-73.9, 40.556], [-73.86, 40.566], [-73.82, 40.578], [-73.78, 40.588], [-73.75, 40.592], [-73.72, 40.586],
    [-73.66, 40.585], [-73.6, 40.585],
  ],
};

/** Islands, drawn over the water and the channels. */
const ISLANDS: Record<string, LL[]> = {
  governors: [[-74.024, 40.686], [-74.017, 40.683], [-74.01, 40.688], [-74.011, 40.6935], [-74.018, 40.6935]],
  liberty: [[-74.0468, 40.6884], [-74.045, 40.6872], [-74.0422, 40.689], [-74.044, 40.6906]],
  ellis: [[-74.0415, 40.6985], [-74.038, 40.6985], [-74.0375, 40.7005], [-74.041, 40.701]],
  roosevelt: [[-73.9615, 40.7525], [-73.9595, 40.752], [-73.949, 40.7615], [-73.9395, 40.7715], [-73.9385, 40.7728], [-73.9405, 40.773], [-73.9505, 40.764], [-73.96, 40.7545]],
  randallsWards: [[-73.931, 40.786], [-73.924, 40.782], [-73.915, 40.785], [-73.912, 40.793], [-73.917, 40.799], [-73.927, 40.7975], [-73.932, 40.792]],
  rikers: [[-73.895, 40.788], [-73.885, 40.784], [-73.873, 40.788], [-73.872, 40.796], [-73.883, 40.798], [-73.893, 40.795]],
  city: [[-73.79, 40.838], [-73.783, 40.838], [-73.78, 40.85], [-73.783, 40.858], [-73.79, 40.856], [-73.7915, 40.846]],
  hart: [[-73.774, 40.846], [-73.768, 40.846], [-73.765, 40.858], [-73.771, 40.86]],
  broadChannel: [[-73.825, 40.596], [-73.816, 40.596], [-73.815, 40.615], [-73.822, 40.623], [-73.828, 40.615]],
  ruffleBar: [[-73.87, 40.6], [-73.855, 40.601], [-73.85, 40.608], [-73.865, 40.61]],
};

/** Narrow waters, cut through whatever land is there: centreline points [lon, lat, half width in game metres]. */
const CHANNELS: Record<string, [number, number, number][]> = {
  harlemRiver: [[-73.932, 40.8785, 60], [-73.92, 40.878, 55], [-73.912, 40.8745, 55], [-73.9135, 40.8665, 60], [-73.9195, 40.858, 60], [-73.927, 40.848, 60],
    [-73.931, 40.84, 60], [-73.934, 40.829, 65], [-73.935, 40.82, 65], [-73.933, 40.811, 70], [-73.929, 40.804, 75], [-73.9325, 40.796, 80], [-73.936, 40.788, 90], [-73.938, 40.78, 110]],
  eastRiver: [[-74.006, 40.7, 220], [-73.997, 40.7035, 220], [-73.985, 40.7045, 220], [-73.974, 40.708, 230], [-73.969, 40.718, 240], [-73.968, 40.73, 230],
    [-73.9655, 40.74, 230], [-73.961, 40.748, 220], [-73.953, 40.759, 200], [-73.945, 40.768, 200], [-73.94, 40.776, 170], [-73.93, 40.7795, 110],
    [-73.92, 40.7805, 100], [-73.908, 40.783, 140], [-73.898, 40.786, 180]],
  bronxKill: [[-73.928, 40.803, 40], [-73.915, 40.8008, 35], [-73.9, 40.8005, 40]],
  killVanKull: [[-74.06, 40.6475, 150], [-74.09, 40.6445, 140], [-74.11, 40.6425, 140], [-74.135, 40.641, 130], [-74.16, 40.642, 130], [-74.18, 40.6425, 120]],
  arthurKill: [[-74.18, 40.6425, 110], [-74.196, 40.637, 100], [-74.1985, 40.62, 100], [-74.203, 40.606, 100], [-74.2125, 40.59, 100],
    [-74.2275, 40.5665, 110], [-74.2425, 40.5465, 110], [-74.2525, 40.53, 120], [-74.26, 40.515, 130], [-74.27, 40.495, 150]],
  hackensack: [[-74.115, 40.71, 120], [-74.105, 40.73, 90], [-74.095, 40.75, 80], [-74.088, 40.77, 70], [-74.08, 40.79, 60], [-74.065, 40.81, 50],
    [-74.05, 40.835, 40], [-74.042, 40.86, 30], [-74.035, 40.89, 25], [-74.03, 40.93, 20]],
  passaic: [[-74.12, 40.712, 110], [-74.14, 40.725, 80], [-74.16, 40.73, 70], [-74.17, 40.74, 60], [-74.165, 40.755, 55], [-74.155, 40.775, 50],
    [-74.15, 40.8, 45], [-74.155, 40.83, 40], [-74.17, 40.865, 35], [-74.2, 40.89, 30], [-74.175, 40.93, 30]],
  newtownCreek: [[-73.963, 40.7375, 40], [-73.95, 40.736, 35], [-73.935, 40.727, 30], [-73.925, 40.723, 25]],
  gowanus: [[-74.014, 40.666, 80], [-74.002, 40.672, 25], [-73.994, 40.678, 15], [-73.99, 40.683, 12]],
  bronxRiver: [[-73.871, 40.809, 50], [-73.874, 40.825, 25], [-73.876, 40.84, 20], [-73.873, 40.86, 15], [-73.868, 40.88, 12], [-73.862, 40.9, 12], [-73.85, 40.93, 12]],
  flushing: [[-73.848, 40.765, 60], [-73.84, 40.755, 40], [-73.838, 40.745, 30]],
  hutchinson: [[-73.81, 40.847, 60], [-73.817, 40.865, 30], [-73.82, 40.885, 20], [-73.812, 40.905, 15]],
  freshKills: [[-74.2, 40.59, 60], [-74.18, 40.585, 40], [-74.165, 40.575, 30]],
  coneyIslandCreek: [[-74.005, 40.585, 30], [-73.985, 40.58, 20]],
};

/** Lakes and reservoirs: [lon, lat, radius in game metres]. */
const LAKES: [number, number, number][] = [
  [-73.9625, 40.7855, 190], // the Central Park Reservoir
  [-73.971, 40.776, 70], // the Lake in Central Park
  [-73.966, 40.656, 120], // Prospect Park Lake
  [-73.893, 40.879, 210], // Jerome Park Reservoir
  [-73.887, 40.894, 90], // Van Cortlandt Lake
  [-73.84, 40.733, 190], // Meadow Lake
  [-73.835, 40.719, 100], // Willow Lake
  [-74.095, 40.627, 120], // Silver Lake
  [-74.208, 40.708, 150], // Weequahic Lake
];

/**
 * Where ships come in from the open sea: points just inside the map's edge, in water that reaches the
 * harbour, with the heading into the map (radians, 0 = east, counter-clockwise). From the Ambrose Channel
 * a ship reaches the Upper Bay through the Narrows, the Hudson piers, the Kill Van Kull and Port Newark /
 * Elizabeth in Newark Bay; from the Sound it comes down the East River through Hell Gate.
 */
export const NYC_SEA_ENTRIES: { name: string; lon: number; lat: number; heading: number }[] = [
  { name: 'Ambrose Channel (Lower Bay)', lon: -73.96, lat: 40.478, heading: Math.PI / 2 },
  { name: 'Atlantic, off the Rockaways', lon: -73.677, lat: 40.53, heading: Math.PI },
  { name: 'Long Island Sound', lon: -73.677, lat: 40.885, heading: Math.PI },
  { name: 'Raritan Bay', lon: -74.2, lat: 40.478, heading: Math.PI / 2 },
];

/** The roads nobody owns that a new world starts with (see region.ts, buildNYC): [lon, lat] polylines. */
export const NYC_SHARED_ROADS: { name: string; pts: LL[] }[] = [
  // Broadway: the Battery up through Midtown (downtown's south and north gates) to Inwood and on up the Bronx.
  { name: 'Broadway south', pts: [[-74.013, 40.704], [-73.995, 40.71], [-73.9848, 40.714], [-73.9848, 40.7513]] },
  { name: 'Broadway north', pts: [[-73.9848, 40.7614], [-73.9848, 40.768], [-73.97, 40.79], [-73.955, 40.81], [-73.942, 40.835], [-73.933, 40.855], [-73.922, 40.87], [-73.912, 40.8745], [-73.905, 40.885], [-73.899, 40.92]] },
  // West from downtown under (well, over) the Hudson to the Jersey shore, across the Meadowlands to Newark.
  { name: 'Crosstown west', pts: [[-73.9915, 40.7563], [-74.04, 40.7563], [-74.07, 40.75], [-74.17, 40.735], [-74.255, 40.73]] },
  // East from downtown over the East River and out along Queens Boulevard to Jamaica and the Nassau line.
  { name: 'Crosstown east', pts: [[-73.9781, 40.7563], [-73.93, 40.748], [-73.87, 40.735], [-73.8, 40.715], [-73.7, 40.71], [-73.68, 40.71]] },
  // Over the East River from lower Manhattan, out along Atlantic Avenue, and down through Bay Ridge, over the Narrows and across Staten Island to the Jersey shore.
  { name: 'Brooklyn', pts: [[-73.995, 40.71], [-73.99, 40.698], [-73.975, 40.685], [-73.9, 40.675], [-73.835, 40.685]] },
  { name: 'Narrows', pts: [[-73.975, 40.685], [-74.0, 40.65], [-74.03, 40.615], [-74.06, 40.6], [-74.1, 40.605], [-74.15, 40.59], [-74.2, 40.56], [-74.245, 40.525], [-74.263, 40.53]] },
  // The Bronx: from Washington Heights over the Harlem River, east to Pelham and up to New Rochelle.
  { name: 'Bronx', pts: [[-73.942, 40.835], [-73.925, 40.835], [-73.88, 40.845], [-73.83, 40.85], [-73.8, 40.875], [-73.78, 40.9], [-73.75, 40.92]] },
  // Queens to the Bronx over the Whitestone.
  { name: 'Whitestone', pts: [[-73.87, 40.735], [-73.83, 40.765], [-73.83, 40.85]] },
  // The Jersey side: up the Palisades, and down through Jersey City and Bayonne and over the Kill to Staten Island.
  { name: 'Jersey north', pts: [[-74.04, 40.7563], [-74.02, 40.8], [-73.99, 40.85], [-73.97, 40.915]] },
  { name: 'Jersey south', pts: [[-74.04, 40.7563], [-74.05, 40.72], [-74.07, 40.69], [-74.095, 40.66], [-74.13, 40.62], [-74.15, 40.59]] },
];

/**
 * The NYC shared roads in game metres. With offManhattan, without the pieces over the island and its crossings
 * (NYC_MANHATTAN_PIECES): a New York with the full Manhattan lays its own there (manhattan.ts).
 */
export function nycSharedRoads(offManhattan = false): V2[][] {
  const out: V2[][] = [];
  const piece = (a: LL, b: LL) => NYC_MANHATTAN_PIECES.some((line) => line.some((p, i) => i + 1 < line.length && p[0] === a[0] && p[1] === a[1] && line[i + 1][0] === b[0] && line[i + 1][1] === b[1]));
  for (const r of NYC_SHARED_ROADS) {
    let run: LL[] = [r.pts[0]];
    for (let i = 1; i < r.pts.length; i++) {
      if (offManhattan && piece(r.pts[i - 1], r.pts[i])) { if (run.length > 1) out.push(run.map(([lon, lat]) => fromLonLat(lon, lat))); run = [r.pts[i]]; } else run.push(r.pts[i]);
    }
    if (run.length > 1) out.push(run.map(([lon, lat]) => fromLonLat(lon, lat)));
  }
  return out;
}

/**
 * The pieces of the shared roads above that the street-by-street Manhattan (2026-10-16 to 10-18) took up and
 * laid its own streets and crossings in place of: Broadway down the middle of the island, and the crosstown
 * avenues and the Brooklyn and Bronx roads from Midtown, Chinatown and Washington Heights to the first waypoint
 * off the island. A world saved with that Manhattan as its New York gets them back (see region.ts,
 * restoreFirstManhattan); a New York built with the full Manhattan goes without them (nycSharedRoads).
 */
export const NYC_MANHATTAN_PIECES: LL[][] = [
  [[-74.013, 40.704], [-73.995, 40.71], [-73.9848, 40.714], [-73.9848, 40.7513]],
  [[-73.9848, 40.7614], [-73.9848, 40.768], [-73.97, 40.79], [-73.955, 40.81], [-73.942, 40.835], [-73.933, 40.855], [-73.922, 40.87], [-73.912, 40.8745], [-73.905, 40.885]],
  [[-73.9915, 40.7563], [-74.04, 40.7563]],
  [[-73.9781, 40.7563], [-73.93, 40.748]],
  [[-73.995, 40.71], [-73.99, 40.698]],
  [[-73.942, 40.835], [-73.925, 40.835]],
];

/**
 * The bridges and tunnels that Manhattan had to the other boroughs and New Jersey, from the island's shore to
 * where each met the shared roads (or ended): taken up with it (see region.ts, restoreFirstManhattan).
 */
export const NYC_MANHATTAN_CROSSINGS: LL[][] = [
  [[-73.99234, 40.70583], [-73.99, 40.698]], // Brooklyn Bridge
  [[-73.97962, 40.71028], [-73.984, 40.6928]], // Manhattan Bridge
  [[-73.97666, 40.71341], [-73.958, 40.7105], [-73.95, 40.708]], // Williamsburg Bridge
  [[-73.95775, 40.75795], [-73.9535, 40.7575], [-73.9405, 40.7505], [-73.93, 40.748]], // Queensboro Bridge
  [[-73.97531, 40.74631], [-73.9505, 40.7445], [-73.93, 40.748]], // Queens-Midtown Tunnel
  [[-73.92938, 40.8006], [-73.925, 40.797], [-73.915, 40.772]], // Triborough Bridge
  [[-73.925, 40.797], [-73.918, 40.807]],
  [[-73.93505, 40.80547], [-73.926, 40.808]], // Third Avenue Bridge
  [[-73.93441, 40.82754], [-73.928, 40.829], [-73.925, 40.835]], // Macombs Dam Bridge
  [[-73.94604, 40.85396], [-73.9889, 40.8535]], // George Washington Bridge
  [[-73.92739, 40.8461], [-73.9255, 40.8465]], // Washington Bridge
  [[-73.99652, 40.75774], [-74.022, 40.7655], [-74.04, 40.7563]], // Lincoln Tunnel
  [[-74.01278, 40.72426], [-74.034, 40.7275], [-74.0479, 40.7275]], // Holland Tunnel
  [[-74.01372, 40.70624], [-74.008, 40.683], [-73.975, 40.685]], // Brooklyn-Battery Tunnel
  [[-73.9151, 40.86988], [-73.91121, 40.87378], [-73.905, 40.885]], // Broadway, over the Broadway Bridge to the Bronx
];

// ------------------------------------------------------------------ the water field

let water: WaterSource | null = null;
/** New York's water, from its outlines (outlines.ts) and placed the way everything else here is. */
export function nycWater(): WaterSource {
  return (water ??= waterFromOutlines({ half: NYC_HALF, origin: NYC_ORIGIN, scale: NYC_SCALE }, {
    project: fromLonLat,
    land: Object.values(LAND), islands: Object.values(ISLANDS), channels: Object.values(CHANNELS), lakes: LAKES,
    // The ocean beaches: Coney Island, the Rockaways and Staten Island's south shore; every other shore is a bank.
    beach: (x, y) => y < fromLonLat(0, 40.59).y && x > fromLonLat(-74.26, 0).x,
  }));
}

/** New York at the Earth's own scale, once a world has moved (nycScale.ts): half its width, and a place on it. */
export const NYC_TRUE_HALF = 25000;
const trueMetres = (lon: number, lat: number): V2 => toLocal(NYC_ORIGIN, { lat, lon }, 1);
/** Where ships come in, on that map. */
export const nycTrueSeaEntries = () => NYC_SEA_ENTRIES.map((e) => ({ name: e.name, ...trueMetres(e.lon, e.lat), heading: e.heading }));
/** New York's cell of the plane (world/plane.ts): the same outlines, in that frame. */
const planeMetres = (lon: number, lat: number): V2 => toCell(cell(0, 0), { lat, lon });
export const nycPlaneSeaEntries = () => NYC_SEA_ENTRIES.map((e) => ({ name: e.name, ...planeMetres(e.lon, e.lat), heading: e.heading }));
let planeWater: WaterSource | null = null;
export function nycPlaneWater(): WaterSource {
  return (planeWater ??= waterFromOutlines({ half: cell(0, 0).half, origin: NYC_ORIGIN, scale: 1 }, {
    exact: true, project: planeMetres,
    land: Object.values(LAND), islands: Object.values(ISLANDS),
    channels: Object.values(CHANNELS).map((c) => c.map(([lon, lat, h]): [number, number, number] => [lon, lat, h / NYC_SCALE])),
    lakes: LAKES.map(([lon, lat, r]): [number, number, number] => [lon, lat, r / NYC_SCALE]),
    beach: (x, y) => y < planeMetres(LON0, 40.59).y && x > planeMetres(-74.26, LAT0).x,
  }));
}
let trueWater: WaterSource | null = null;
/** The same outlines at their true places, with no wobble: a neighbour draws the same shore. */
export function nycTrueWater(): WaterSource {
  return (trueWater ??= waterFromOutlines({ half: NYC_TRUE_HALF, origin: NYC_ORIGIN, scale: 1 }, {
    exact: true,
    land: Object.values(LAND), islands: Object.values(ISLANDS),
    channels: Object.values(CHANNELS).map((c) => c.map(([lon, lat, h]): [number, number, number] => [lon, lat, h / NYC_SCALE])),
    lakes: LAKES.map(([lon, lat, r]): [number, number, number] => [lon, lat, r / NYC_SCALE]),
    beach: (x, y) => y < trueMetres(LON0, 40.59).y && x > trueMetres(-74.26, LAT0).x,
  }));
}

/** Is p on Staten Island (its outline as drawn, before the shore's wobble)? */
export function onStatenIsland(p: V2): boolean {
  const ring = LAND.statenIsland.map(([lon, lat]) => fromLonLat(lon, lat));
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
