/**
 * Art styles (draft): each one is a set of numbers for the shading tones, the
 * ground, paving colours, shadows and the final pass. Switching style changes
 * no geometry, so it is instant. `pixel` is the default (the original look).
 */
type RGB = [number, number, number];

export interface ArtStyle {
  id: string;
  name: string;
  blurb: string;
  /** Screen pixels per rendered pixel (2 = chunky pixel art, 1 = crisp), or 'smooth' = supersampled and filtered. */
  pixel: number | 'smooth';
  /** Direction towards the sun on the ground (three.js x, z) and its height above the horizon in degrees. */
  sun: [number, number];
  elevation: number;
  /** Multipliers on surface colour: tops, slopes (lit / shaded), walls (lit / shaded). soft: 0 = two hard tones, 1 = graded. */
  tones: { top: RGB; slope: RGB; slopeShade: RGB; sun: RGB; shade: RGB; soft: number };
  /** Asphalt and concrete colours (null keeps the meshes' own). */
  paving: { dark: string; light: string } | null;
  ground: { base: RGB; dark: RGB; light: RGB; speckle: number; patch: number; patchSoft: number };
  /** Colour beyond the map edge. */
  sky: string;
  outline: { strength: number; width: number; ink: string | null; wobble: number };
  /** Ground shadows: tint multiplied onto shadowed ground, edge softness in pixels, 0-1 pen hatching. */
  shadow: { tint: RGB; soft: number; hatch: number } | null;
  /** Contact shading in corners, 0-1. */
  ao: number;
  sat: number;
  contrast: number;
  bright: number;
  /** Wash towards a colour (pastel / paper), 0-1. */
  wash: { color: string; amount: number } | null;
  haze: { color: string; amount: number } | null;
  vignette: number;
  /** Tilt-shift blur at the top and bottom of the screen, in pixels. */
  tilt: number;
  paper: number;
  /** Colour levels per channel (0 = unlimited) and ordered-dither strength. */
  levels: number;
  dither: number;
}

export const ART_STYLES: ArtStyle[] = [
  {
    id: 'pixel', name: 'Pixel Tycoon', blurb: 'The current look: chunky pixels, inked edges, dithered 90s palette.',
    pixel: 2, sun: [0.55, 0.83], elevation: 50,
    tones: { top: [1, 1, 1], slope: [0.95, 0.93, 0.88], slopeShade: [0.95, 0.93, 0.88], sun: [0.9, 0.84, 0.74], shade: [0.5, 0.56, 0.74], soft: 0 },
    paving: null,
    ground: { base: [0.37, 0.62, 0.25], dark: [0.31, 0.55, 0.22], light: [0.45, 0.70, 0.30], speckle: 1, patch: 1, patchSoft: 0 },
    sky: '#3d6b8f',
    outline: { strength: 1, width: 1, ink: null, wobble: 0 },
    shadow: null, ao: 0, sat: 1.25, contrast: 1.06, bright: 0.01, wash: null, haze: null, vignette: 0, tilt: 0, paper: 0, levels: 16, dither: 0.6,
  },
  {
    id: 'cartoon', name: 'Crisp Cartoon', blurb: 'Same bright colours and ink lines, but sharp instead of pixelated, with cast shadows.',
    pixel: 'smooth', sun: [-0.42, 0.91], elevation: 46,
    tones: { top: [1, 1, 1], slope: [1, 0.97, 0.9], slopeShade: [0.74, 0.76, 0.86], sun: [1, 0.95, 0.85], shade: [0.62, 0.66, 0.84], soft: 0 },
    paving: { dark: '#666b79', light: '#e4decf' },
    ground: { base: [0.43, 0.65, 0.31], dark: [0.37, 0.58, 0.27], light: [0.5, 0.72, 0.36], speckle: 0, patch: 0.9, patchSoft: 0 },
    sky: '#4b86b5',
    outline: { strength: 1, width: 1.7, ink: '#1c2233', wobble: 0 },
    shadow: { tint: [0.58, 0.62, 0.84], soft: 0.5, hatch: 0 }, ao: 0, sat: 1.12, contrast: 1.05, bright: 0.01,
    wash: null, haze: null, vignette: 0, tilt: 0, paper: 0, levels: 0, dither: 0,
  },
  {
    id: 'diorama', name: 'Soft Diorama', blurb: 'Clean low-poly: no outlines, natural light, soft shadows, a little haze. A modern city-builder look.',
    pixel: 'smooth', sun: [-0.5, 0.87], elevation: 36,
    tones: { top: [1, 0.99, 0.95], slope: [1, 0.97, 0.9], slopeShade: [0.66, 0.7, 0.84], sun: [1, 0.95, 0.86], shade: [0.56, 0.61, 0.8], soft: 1 },
    paving: { dark: '#6c7078', light: '#e6e0d3' },
    ground: { base: [0.47, 0.67, 0.34], dark: [0.42, 0.62, 0.3], light: [0.52, 0.72, 0.38], speckle: 0, patch: 0.8, patchSoft: 1 },
    sky: '#6aa6cc',
    outline: { strength: 0, width: 1, ink: null, wobble: 0 },
    shadow: { tint: [0.56, 0.61, 0.82], soft: 1, hatch: 0 }, ao: 0.38, sat: 1.08, contrast: 1.04, bright: 0.02,
    wash: null, haze: { color: '#d6e8f4', amount: 0.2 }, vignette: 0.14, tilt: 0, paper: 0, levels: 0, dither: 0,
  },
  {
    id: 'miniature', name: 'Toy Miniature', blurb: 'Golden-hour light, long shadows and a tilt-shift blur, like a photo of a model railway.',
    pixel: 'smooth', sun: [-0.8, 0.6], elevation: 23,
    tones: { top: [1, 0.93, 0.78], slope: [1, 0.9, 0.72], slopeShade: [0.5, 0.52, 0.74], sun: [1, 0.85, 0.63], shade: [0.42, 0.46, 0.72], soft: 1 },
    paving: { dark: '#625f66', light: '#ecdcc0' },
    ground: { base: [0.5, 0.64, 0.27], dark: [0.44, 0.58, 0.24], light: [0.56, 0.7, 0.3], speckle: 0, patch: 0.9, patchSoft: 1 },
    sky: '#5d8fb5',
    outline: { strength: 0, width: 1, ink: null, wobble: 0 },
    shadow: { tint: [0.42, 0.45, 0.74], soft: 1, hatch: 0 }, ao: 0.32, sat: 1.32, contrast: 1.1, bright: 0,
    wash: null, haze: { color: '#ffdcae', amount: 0.24 }, vignette: 0.36, tilt: 7, paper: 0, levels: 0, dither: 0,
  },
  {
    id: 'flat', name: 'Flat Minimal', blurb: 'Pastel map colours, pale roads, flat faces and crisp long shadows. Calm and very readable.',
    pixel: 'smooth', sun: [-0.72, 0.69], elevation: 38,
    tones: { top: [1, 1, 1], slope: [0.98, 0.98, 0.97], slopeShade: [0.9, 0.9, 0.93], sun: [0.96, 0.96, 0.95], shade: [0.84, 0.85, 0.9], soft: 0 },
    paving: { dark: '#fffdf8', light: '#ece4d3' },
    ground: { base: [0.8, 0.86, 0.71], dark: [0.8, 0.86, 0.71], light: [0.8, 0.86, 0.71], speckle: 0, patch: 1.1, patchSoft: 1 },
    sky: '#b9d6e6',
    outline: { strength: 0, width: 1, ink: null, wobble: 0 },
    shadow: { tint: [0.72, 0.74, 0.84], soft: 0, hatch: 0 }, ao: 0, sat: 0.92, contrast: 0.98, bright: 0.02,
    wash: { color: '#fff7e6', amount: 0.16 }, haze: null, vignette: 0, tilt: 0, paper: 0, levels: 0, dither: 0,
  },
  {
    id: 'ink', name: 'Ink & Watercolour', blurb: 'A sketchbook city: wobbly pen lines, washed colours, hatched shadows on paper.',
    pixel: 'smooth', sun: [-0.5, 0.87], elevation: 44,
    tones: { top: [1, 1, 1], slope: [0.98, 0.96, 0.92], slopeShade: [0.8, 0.8, 0.87], sun: [0.97, 0.94, 0.88], shade: [0.72, 0.74, 0.85], soft: 0 },
    paving: { dark: '#9a9690', light: '#f0e8d8' },
    ground: { base: [0.66, 0.77, 0.5], dark: [0.66, 0.77, 0.5], light: [0.66, 0.77, 0.5], speckle: 0, patch: 1.2, patchSoft: 1 },
    sky: '#dde8ee',
    outline: { strength: 1, width: 1.1, ink: '#2b2622', wobble: 0.8 },
    shadow: { tint: [0.6, 0.62, 0.72], soft: 0, hatch: 1 }, ao: 0, sat: 0.82, contrast: 1, bright: 0.01,
    wash: { color: '#f6eedd', amount: 0.17 }, haze: null, vignette: 0.18, tilt: 0, paper: 0.12, levels: 0, dither: 0,
  },
];

export const styleById = (id: string | null | undefined): ArtStyle => ART_STYLES.find((s) => s.id === id) ?? ART_STYLES[0];
