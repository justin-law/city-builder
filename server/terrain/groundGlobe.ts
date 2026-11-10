import { climateOf, flavourAt } from '../../src/world/climate';

/**
 * The whole Earth's ground, for the globe and for the map past the window (docs/LAND_COLOUR.md): the same four shares as a cell's
 * (terrain/cover.ts) and the same climate, on a latitude-longitude grid, row 0 at the north. Made once by scripts/bake-ground-globe.mts.
 */

/**
 * MODIS's land cover classes (IGBP, 1 to 17) folded into the four shares [bare, grass, trees, ice], as WorldCover's are: open shrubland and
 * savannas are mixtures. Null: not natural ground (built-up, water, unclassified).
 */
export function igbpShares(cls: number): [number, number, number, number] | null {
  switch (cls) {
    case 1: case 2: case 3: case 4: case 5: return [0, 0, 1, 0]; // forests
    case 6: return [0.1, 0.1, 0.8, 0]; // closed shrublands
    case 7: return [0.25, 0.5, 0.25, 0]; // open shrublands (grass and scrub with some bare ground: the climate says how dry)
    case 8: return [0, 0.5, 0.5, 0]; // woody savannas
    case 9: return [0, 0.8, 0.2, 0]; // savannas
    case 10: case 12: return [0, 1, 0, 0]; // grasslands, croplands
    case 11: case 14: return [0, 0.7, 0.3, 0]; // wetlands, cropland and natural mosaics
    case 15: return [0, 0, 0, 1]; // permanent snow and ice
    case 16: return [1, 0, 0, 0]; // barren
    default: return null; // 13 urban, 17 water, 18 unclassified
  }
}

/** Is this IGBP class land at all? (Built-up land is: it takes the shares of the land round it.) */
const isLand = (cls: number) => Number.isFinite(cls) && cls >= 1 && cls <= 16;

/**
 * The shares on a `width` x `height` grid of the Earth from a grid of IGBP classes (any size, the Earth from -180 to 180 and 90 to -90), each
 * texel from `sub` x `sub` samples. A texel's shares add up to how much of it is land, so the sea comes out as 0 and a coast in between.
 */
export function foldIgbp(src: { width: number; height: number; values: Float32Array }, width: number, height: number, sub = 5): Uint8Array {
  const out = new Float32Array(width * height * 4);
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const acc = [0, 0, 0, 0];
    let land = 0, natural = 0;
    for (let b = 0; b < sub; b++) for (let a = 0; a < sub; a++) {
      const x = Math.min(src.width - 1, Math.floor(((i + (a + 0.5) / sub) / width) * src.width)), y = Math.min(src.height - 1, Math.floor(((j + (b + 0.5) / sub) / height) * src.height));
      const cls = src.values[y * src.width + x];
      if (!isLand(cls)) continue;
      land++;
      const s = igbpShares(cls);
      if (!s) continue;
      natural++;
      for (let q = 0; q < 4; q++) acc[q] += s[q];
    }
    const o = (j * width + i) * 4, n = sub * sub;
    if (!land) continue;
    // (built-up samples take the natural ones' mix; all built-up is grass)
    const scale = natural ? land / natural / n : 0;
    const v = natural ? acc.map((x) => x * scale) : [0, land / n, 0, 0];
    for (let q = 0; q < 4; q++) out[o + q] = v[q];
  }
  // Softened over 3 x 3 texels where there is land (the sea stays sea), then in steps of 1/32: the globe can't tell finer, and the speckle of
  // single classes would make the file three times the size.
  const bytes = new Uint8Array(width * height * 4);
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const o = (j * width + i) * 4, land = out[o] + out[o + 1] + out[o + 2] + out[o + 3];
    if (!land) continue;
    const acc = [0, 0, 0, 0];
    let n = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const jj = j + dj, ii = (i + di + width) % width;
      if (jj < 0 || jj >= height) continue;
      const m = (jj * width + ii) * 4, l = out[m] + out[m + 1] + out[m + 2] + out[m + 3];
      if (!l) continue;
      for (let q = 0; q < 4; q++) acc[q] += out[m + q] / l;
      n++;
    }
    for (let q = 0; q < 4; q++) bytes[o + q] = Math.min(255, Math.round((acc[q] / n) * land * 32) * 8);
  }
  return bytes;
}

/**
 * The climate on a `width` x `height` grid of the Earth from a grid of Köppen classes: dryness, warmth and the bare ground's flavour (RGB, 0 to
 * 255) averaged over the land in each texel, and spread a few texels out to sea, so a coast doesn't fade to the default when the texture is
 * filtered. A is how far the woods have turned for autumn: 0 (the seasons, step 4, set it). Past that, a temperate place.
 */
export function climateGrid(koppenAt: (lat: number, lon: number) => number, width: number, height: number, sub = 4, spread = 8): Uint8Array {
  const out = new Float32Array(width * height * 3), has = new Uint8Array(width * height);
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    let d = 0, w = 0, n = 0;
    for (let b = 0; b < sub; b++) for (let a = 0; a < sub; a++) {
      const k = koppenAt(90 - ((j + (b + 0.5) / sub) / height) * 180, -180 + ((i + (a + 0.5) / sub) / width) * 360);
      if (!k) continue;
      const c = climateOf(k);
      d += c.dryness; w += c.warmth; n++;
    }
    if (!n) continue;
    const o = (j * width + i) * 3;
    out[o] = d / n; out[o + 1] = w / n; out[o + 2] = flavourAt({ lat: 90 - ((j + 0.5) / height) * 180, lon: -180 + ((i + 0.5) / width) * 360 });
    has[j * width + i] = 1;
  }
  for (let pass = 0; pass < spread; pass++) {
    const was = has.slice(), from = out.slice();
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
      const k = j * width + i;
      if (was[k]) continue;
      const acc = [0, 0, 0];
      let n = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const jj = j + dj, ii = (i + di + width) % width;
        if (jj < 0 || jj >= height || !was[jj * width + ii]) continue;
        for (let q = 0; q < 3; q++) acc[q] += from[(jj * width + ii) * 3 + q];
        n++;
      }
      if (!n) continue;
      for (let q = 0; q < 3; q++) out[k * 3 + q] = acc[q] / n;
      has[k] = 1;
    }
  }
  const fallback = climateOf(0), rgba = new Uint8Array(width * height * 4);
  for (let k = 0; k < width * height; k++) {
    const v = has[k] ? [out[k * 3], out[k * 3 + 1], out[k * 3 + 2]] : [fallback.dryness, fallback.warmth, 0];
    for (let q = 0; q < 3; q++) rgba[k * 4 + q] = Math.round(Math.max(0, Math.min(1, v[q])) * 255);
    rgba[k * 4 + 3] = 0;
  }
  return rgba;
}

/** The months in the season atlas: 4 across and 3 down, January at the top left. */
export const ATLAS_COLS = 4, ATLAS_ROWS = 3;

/**
 * The whole Earth's seasons as one picture of 12 months (ATLAS_COLS x ATLAS_ROWS of them, each `width` x `height` of the Earth, row 0 at the
 * north): red how far the plants are from their greenest month, green the share under snow, as a cell's season says (terrain/cover.ts
 * groundSeasons). From NASA's monthly NDVI and snow, one grid of each a month, any size.
 */
export function seasonAtlas(ndvi: { width: number; height: number; values: Float32Array }[], snow: { width: number; height: number; values: Float32Array }[], width: number, height: number, sub = 2): Uint8Array {
  const W = width * ATLAS_COLS, out = new Uint8Array(W * height * ATLAS_ROWS * 4);
  const mean = (g: { width: number; height: number; values: Float32Array }, i: number, j: number, missing: number) => {
    let s = 0, n = 0;
    for (let b = 0; b < sub; b++) for (let a = 0; a < sub; a++) {
      const x = Math.min(g.width - 1, Math.floor(((i + (a + 0.5) / sub) / width) * g.width)), y = Math.min(g.height - 1, Math.floor(((j + (b + 0.5) / sub) / height) * g.height));
      const v = g.values[y * g.width + x];
      if (Number.isFinite(v)) { s += v; n++; } else if (Number.isFinite(missing)) { s += missing; n++; }
    }
    return n ? s / n : NaN;
  };
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const green = ndvi.map((g) => mean(g, i, j, NaN)), top = Math.max(...green.filter(Number.isFinite));
    for (let m = 0; m < 12; m++) {
      const x = green[m], brown = !Number.isFinite(top) || !Number.isFinite(x) ? 0 : Math.max(0, Math.min(1, (top - x) / Math.max(top, 0.15)));
      const white = Math.max(0, Math.min(1, mean(snow[m], i, j, 0) / 100));
      const o = (((Math.floor(m / ATLAS_COLS) * height + j) * W) + (m % ATLAS_COLS) * width + i) * 4;
      out[o] = Math.round(brown * 255); out[o + 1] = Math.round(white * 255); out[o + 3] = 255;
    }
  }
  // Each month softened over 5 x 5 texels, twice (about 3 degrees), within its own tile: snow and the seasons change over hundreds of km, and
  // MODIS's months come with streaks and specks that would show as blotches.
  for (let m = 0; m < 12; m++) for (let pass = 0; pass < 2; pass++) for (const along of ['x', 'y'] as const) {
    const x0 = (m % ATLAS_COLS) * width, y0 = Math.floor(m / ATLAS_COLS) * height, n = along === 'x' ? width : height, lines = along === 'x' ? height : width;
    for (let line = 0; line < lines; line++) for (let q = 0; q < 2; q++) {
      const at = (k: number) => { const c = along === 'x' ? (k + n) % n : Math.max(0, Math.min(n - 1, k)); return ((along === 'x' ? (y0 + line) * W + x0 + c : (y0 + c) * W + x0 + line)) * 4 + q; };
      const was = Array.from({ length: n }, (_, k) => out[at(k)]);
      for (let k = 0; k < n; k++) { let s = 0; for (let d = -2; d <= 2; d++) s += was[along === 'x' ? (k + d + n) % n : Math.max(0, Math.min(n - 1, k + d))]; out[at(k)] = Math.round(s / 5); }
    }
  }
  return out;
}
