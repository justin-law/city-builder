import * as THREE from 'three';
import { GROUND_PALETTE_GLSL, SEASON_DRY } from '../world/climate';

/**
 * The game's look ("Soft Diorama"): clean low-poly shapes, flat colour per
 * face, graded natural light, soft ground shadows, a little shading in
 * corners and a touch of haze with distance. No lights are evaluated (cheaper
 * than Lambert); every face takes one of a few tones from its normal.
 *
 * The sun direction and the tones are shared uniforms (LOOK), used by every
 * toon material and by the cars.
 */
export const SUN = new THREE.Vector2(-0.5, 0.87).normalize(); // direction towards the light on the ground (three.js x, z)
/** The sun's height above the horizon, in degrees (sets the length of the ground shadows). */
export const SUN_ELEVATION = 36;
/** Colour beyond the edge of the map. */
export const SKY = '#6aa6cc';

const v3 = (x: number, y: number, z: number) => ({ value: new THREE.Vector3(x, y, z) });

/** The share of the ground under snow over the window (render/ground.ts snowAt), 0 to 255, for roofs and tree tops to whiten with (SNOW). */
const SNOW_PX = 64;
/** For a look (?snow=0.8 on the address, or game.setSnow): this much snow everywhere, whatever the ground says. */
let FORCED_SNOW: number | null = typeof location === 'undefined' ? null : (() => { const s = new URLSearchParams(location.search).get('snow'); return s === null ? null : Number(s); })();
export function forceSnow(v: number | null): void { FORCED_SNOW = v; setSnow(new Float32Array(1), 1, 1); }
const SNOW_TEX = new THREE.DataTexture(new Uint8Array(SNOW_PX * SNOW_PX), SNOW_PX, SNOW_PX, THREE.RedFormat);
SNOW_TEX.magFilter = SNOW_TEX.minFilter = THREE.LinearFilter;
SNOW_TEX.needsUpdate = true;

/** Shared by every toon material (and the cars). */
export const LOOK = {
  uSun: { value: SUN },
  uToneTop: v3(1, 0.99, 0.95),
  uToneSlope: v3(1, 0.97, 0.9), // roofs and other slopes facing the sun
  uToneSlopeShade: v3(0.66, 0.7, 0.84), // ...and facing away
  uToneSun: v3(1, 0.95, 0.86), // sunlit walls: slightly warm
  uToneShade: v3(0.52, 0.57, 0.78), // shaded walls: cooler and bluer
  /** Paving: neutral dark surfaces (asphalt) and neutral light ones (concrete, sidewalks) take these colours. */
  uPaveDark: { value: new THREE.Color('#6c7078') },
  uPaveLight: { value: new THREE.Color('#e6e0d3') },
  /** 0 by day, 1 at night (see daylight.ts). */
  uNight: { value: 0 },
  /**
   * Windows (glowing faces on walls) are pushed out from their walls by this times the square of their distance from the eye: only in
   * Street View without a reversed depth buffer (see View.updateEye), where depth precision falls off with that square and windows a
   * few hundred metres off would otherwise flicker through the wall 7 cm behind them. 0 everywhere else.
   */
  uWinPush: { value: 0 },
  /** Of the windows in town, how many have a light on now (0..1; they only show after dark). */
  uWindows: { value: 0 },
  /** 0 normally; towards 1 the city fades to pale greys, so a map view's colours stand out (see MUTE_GLSL). */
  uMute: { value: 0 },
  /**
   * 1 at Low graphics (see View.setGraphics), 0 otherwise: walls shade themselves, darker at the foot and lighter
   * towards the top, in place of the final pass's corner shading and the ground shadows that Low leaves out.
   */
  uWallShade: { value: 0 },
  /** Snow on roofs and tree tops (materials made with `snow`): the window's snow, its half-width (m), and whether any lies in it. */
  tSnow: { value: SNOW_TEX },
  uSnowHalf: { value: 1 },
  uSnowOn: { value: 0 },
};

/**
 * This month's snow over the window (`px` x `px`, rows from the south, 0 to 1), its half-width in metres: what roofs and tree tops whiten
 * with. Every player's is their own ground's, from the cell's surveyed seasons, so the same town is as snowy on every screen.
 */
export function setSnow(snow: Float32Array, px: number, half: number): void {
  if (FORCED_SNOW !== null) { snow = new Float32Array(px * px).fill(FORCED_SNOW); half = Math.max(half, 1e6); }
  const d = SNOW_TEX.image.data as Uint8Array;
  let any = 0;
  for (let j = 0; j < SNOW_PX; j++) for (let i = 0; i < SNOW_PX; i++) {
    const v = snow[Math.min(px - 1, Math.floor((j * px) / SNOW_PX)) * px + Math.min(px - 1, Math.floor((i * px) / SNOW_PX))];
    d[j * SNOW_PX + i] = Math.round(Math.max(0, Math.min(1, v)) * 255);
    if (v > 0.05) any = 1;
  }
  SNOW_TEX.needsUpdate = true;
  LOOK.uSnowHalf.value = half;
  LOOK.uSnowOn.value = any;
}
if (FORCED_SNOW !== null) setSnow(new Float32Array(1), 1, 1);

/** GLSL: wash a colour out towards a pale grey of the same lightness, by uMute (linear colour). */
export const MUTE_GLSL = /* glsl */ `
  uniform float uMute;
  vec3 mute(vec3 c) {
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    return mix(c, vec3(l * 0.55 + 0.3), uMute);
  }`;

/**
 * Faces that light up after dark (windows, lamps) carry their colour with the red channel raised by 4 + 2�j:
 * j = 1..15 sets how late in the evening this window's light comes on and goes off, j = 0 is lit all night.
 * The toon shader takes the code off again, so by day they draw in their own colour.
 */
export function glowing(color: string | THREE.Color, j: number): [number, number, number] {
  const c = typeof color === 'string' ? new THREE.Color(color) : color;
  return [4 + 2 * (Math.max(0, Math.min(15, Math.floor(j)))) + Math.min(c.r, 1) * 0.999, c.g, c.b];
}

/**
 * Flat ground that keeps its own colour where the paving would take it (gravel, brick paving, planted beds: see render/lotGround.ts): the
 * green channel raised by 2. The toon shader takes it off again and leaves the face out of the paving's recolouring.
 */
export function unpaved(color: string | THREE.Color): [number, number, number] {
  const c = typeof color === 'string' ? new THREE.Color(color) : color;
  return [c.r, c.g + 2, c.b];
}

/** GLSL: the tone for a face with world normal n (walls and slopes grade from shade to sun as they turn to the light). */
export const TONE_GLSL = /* glsl */ `
  ${MUTE_GLSL}
  uniform vec2 uSun;
  uniform float uNight, uWindows;
  uniform vec3 uToneTop, uToneSlope, uToneSlopeShade, uToneSun, uToneShade;
  vec3 toneFor(vec3 n) {
    float w = smoothstep(-0.35, 0.65, dot(n.xz, uSun) / max(1e-4, length(n.xz)));
    return n.y > 0.8 ? uToneTop : n.y > 0.3 ? mix(uToneSlopeShade, uToneSlope, w) : mix(uToneShade, uToneSun, w);
  }`;

const vertex = /* glsl */ `
  ${TONE_GLSL}
  #ifdef PAVING
    uniform vec3 uPaveDark, uPaveLight;
    uniform float uPaveMaxY;
  #endif
  uniform float uWinPush;
  #ifdef SNOW
    uniform sampler2D tSnow;
    uniform float uSnowHalf, uSnowOn;
  #endif
  varying vec3 vC;
  varying vec2 vWall; // (how much of a wall this is, its height above the ground)
  #ifdef CLIP
    varying float vY;
  #endif
  void main() {
    vec3 c = vec3(1.0);
    float glow = -1.0; // a window or lamp: which (see glowing())
    #ifdef USE_COLOR
      c = color;
      if (c.r > 3.5) { float x = c.r - 4.0; glow = floor(x / 2.0); c.r = x - 2.0 * glow; }
      bool keep = c.g > 1.5; // (unpaved(): ground in its own colour)
      if (keep) c.g -= 2.0;
    #else
      bool keep = false;
    #endif
    #ifdef USE_INSTANCING_COLOR
      // Vertex colours above 1 mark parts that keep their own colour (tree trunks) instead of taking the instance's.
      c = c.r > 1.5 ? c - 2.0 : c * instanceColor;
    #endif
    vec4 p = vec4(position, 1.0);
    vec3 n = normal;
    #ifdef USE_INSTANCING
      p = instanceMatrix * p;
      n = mat3(instanceMatrix) * n;
    #endif
    n = normalize(mat3(modelMatrix) * n);
    vec4 wp = modelMatrix * p;
    if (glow >= 0.0 && uWinPush > 0.0 && abs(n.y) < 0.5) { vec3 e = wp.xyz - cameraPosition; wp.xyz += n * (uWinPush * dot(e, e)); }
    #ifdef PAVING
      // Flat surfaces in neutral colours are paving: asphalt and concrete take the look's colours.
      if (n.y > 0.9 && wp.y < uPaveMaxY && !keep) {
        float hi = max(c.r, max(c.g, c.b)), lo = min(c.r, min(c.g, c.b));
        float neutral = 1.0 - smoothstep(0.42, 0.55, (hi - lo) / max(hi, 1e-4));
        float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(c, mix(uPaveDark, uPaveLight, smoothstep(0.15, 0.4, lum)), neutral);
      }
    #endif
    vC = c * toneFor(n);
    #ifdef SNOW
      // Snow on what faces up (roofs, slopes, tree tops) and on the lawns and beds of lots (green, or the ground's own colours), not their
      // paving, as much as lies on the ground round it this month.
      if (uSnowOn > 0.5 && n.y > 0.3 && glow < 0.0 && (wp.y > 0.7 || keep || (c.g > c.r * 1.08 && c.g > c.b * 1.08))) {
        float s = texture2D(tSnow, vec2(wp.x, -wp.z) / (2.0 * uSnowHalf) + 0.5).r;
        vC = mix(vC, vec3(0.93, 0.95, 0.98) * toneFor(n), smoothstep(0.12, 0.55, s) * smoothstep(0.3, 0.55, n.y) * 0.92);
      }
    #endif
    if (glow >= 0.0) {
      // Lights on after dark: windows in their turn (a warm lamp, or now and then a cool office light), lamps always.
      float on = glow < 0.5 ? 1.0 : step(glow / 16.0, uWindows);
      vec3 light = mod(glow, 5.0) < 1.0 && glow > 0.5 ? vec3(0.78, 0.86, 1.0) : vec3(1.0, 0.78, 0.45);
      vC = mix(vC, light, on * smoothstep(0.25, 0.9, uNight));
    }
    vC = mute(vC);
    vWall = vec2(1.0 - smoothstep(0.3, 0.8, n.y), wp.y);
    #ifdef CLIP
      vY = wp.y;
    #endif
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

// (per pixel, not per vertex: a box's wall has corners only at its foot and its top)
const fragment = /* glsl */ `
  uniform float uWallShade;
  varying vec2 vWall;
  varying vec3 vC;
  void main() {
    // Low graphics: a darker foot where a wall meets the ground (as the corner shading draws it) and a little light
    // gathering up the wall, so no wall is one flat colour.
    float k = mix(0.84, 1.05, smoothstep(0.0, 60.0, vWall.y)) * (1.0 - 0.28 * (1.0 - smoothstep(0.0, 5.0, vWall.y)));
    vec3 c = vC * mix(1.0, k, uWallShade * vWall.x);
    gl_FragColor = vec4(c, 1.0);
  }
`;

/**
 * paving: 'ground' recolours neutral flat surfaces near the ground (lots, plazas);
 * 'all' recolours them at any height (roads, including elevated decks).
 * clip: nothing above this height (world metres) is drawn (buildings going up, see construction.ts).
 * snow: roofs and tree tops whiten with the snow on the ground round them this month (setSnow).
 * tint: the vertex colours times this shared colour (the water's, by the climate: render/water.ts WATER_TINT).
 */
export function toonMaterial(opts: { color?: THREE.ColorRepresentation; opacity?: number; paving?: 'ground' | 'all'; clip?: { value: number }; snow?: boolean; tint?: { value: THREE.Color } } = {}): THREE.ShaderMaterial {
  const tinted = opts.color !== undefined, alpha = opts.opacity ?? 1;
  let frag = tinted || opts.tint ? `uniform vec3 uTint;\n${fragment.replace('vec4(c, 1.0)', 'vec4(c * uTint, 1.0)')}` : fragment;
  if (alpha < 1) frag = frag.replace(', 1.0)', `, ${alpha.toFixed(3)})`);
  if (opts.clip) frag = `uniform float uClip;\nvarying float vY;\n${frag.replace('void main() {', 'void main() {\n  if (vY > uClip) discard;')}`;
  const defines: Record<string, string> = {};
  if (opts.paving) defines.PAVING = '';
  if (opts.clip) defines.CLIP = '';
  if (opts.snow) defines.SNOW = '';
  return new THREE.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: frag,
    defines,
    uniforms: { ...LOOK, uTint: opts.tint ?? { value: new THREE.Color(opts.color ?? '#ffffff') }, uPaveMaxY: { value: opts.paving === 'all' ? 1e6 : 0.6 }, uClip: opts.clip ?? { value: 0 } },
    vertexColors: !tinted, // a plain-coloured mesh uses the tint instead of vertex colours
    transparent: alpha < 1,
    depthWrite: alpha >= 1,
  });
}

/**
 * Tunnel cuttings: drawn right after the ground, this paints the cutting's
 * footprint dark and resets its depth to "far", so the sunken road, walls and
 * cars in the cutting show through the ground instead of being hidden by it.
 */
export function holeMaterial(): THREE.ShaderMaterial {
  const m = new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `void main() { gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `void main() {
      gl_FragColor = vec4(0.07, 0.07, 0.09, 1.0);
      #ifdef USE_REVERSED_DEPTH_BUFFER
        gl_FragDepth = 0.0; // (far, in a reversed depth buffer)
      #else
        gl_FragDepth = 1.0;
      #endif
    }`,
    // Depth test on but always passing: with the test off, WebGL also skips the depth write.
    depthTest: true,
    depthFunc: THREE.AlwaysDepth,
    depthWrite: true,
    side: THREE.DoubleSide,
  });
  // With a reversed depth buffer three.js flips every depth function, and its table sends Always to Never: the
  // cuttings were never drawn at all (since Street View's reversed depth, 11-17), and the grass covered them.
  // Never is what it flips to Always.
  m.onBeforeRender = (renderer) => { m.depthFunc = holeDepthFunc(renderer.capabilities.reversedDepthBuffer); };
  return m;
}

/** The depth function that passes everywhere, as three.js must be told it (reversed: it flips Never to Always). */
export function holeDepthFunc(reversed: boolean): THREE.DepthModes {
  return reversed ? THREE.NeverDepth : THREE.AlwaysDepth;
}

const GRASS_BASE = new THREE.Vector3(0.47, 0.67, 0.34), GRASS_WARM = new THREE.Vector3(0.06, 0.02, -0.02), GRASS_COOL = new THREE.Vector3(-0.04, -0.03, -0.01), GRASS_MOTTLE_K = 0.45;
const GRASS_MOTTLE_MEAN = GRASS_WARM.clone().lerp(GRASS_COOL, GRASS_MOTTLE_K).multiplyScalar(0.8);
/** The whole Earth's ground (render/ground.ts loads it): shared by the map's grass and the globe. */
export const GROUND_WORLD_UNIFORMS = {
  tGroundWorld: { value: null as THREE.Texture | null }, tGroundWorldClimate: { value: null as THREE.Texture | null },
  uGroundWorldOn: { value: 0 },
  /** The seasons' atlas (12 months), and for the north and the south this month's place in it (x, y) and how far temperate woods have turned (z). */
  tGroundSeason: { value: null as THREE.Texture | null }, uSeasonOn: { value: 0 },
  uSeasonN: { value: new THREE.Vector3() }, uSeasonS: { value: new THREE.Vector3() },
};
/**
 * GLSL: the ground's colour from what it is made of (`s`: shares of bare, grass, trees and ice, adding up to 1) and its climate (`cl`: dryness,
 * warmth, the bare ground's flavour, how far the woods have turned): one colour for an area, not patches (the shares come smoothed over
 * kilometres). Grass in the climate's colour with its own faint mottling, a little darker where woods cover much of it, sand only where it
 * is dry (dunes close up, `near` 1), and snow, in soft drifts by the noise `n`. In the screen's colour: groundLinear() takes it to the light's. And the whole Earth's ground at a latitude and
 * longitude (0 to 1, north 1), from the textures in GROUND_WORLD_UNIFORMS (pictures as they come: row 0 at the north).
 */
export const GROUND_WORLD_GLSL = /* glsl */ `
  uniform sampler2D tGroundWorld, tGroundWorldClimate, tGroundSeason;
  uniform float uGroundWorldOn, uSeasonOn;
  uniform vec3 uSeasonN, uSeasonS;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = p - i, u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  ${GROUND_PALETTE_GLSL}
  const vec3 GRASS_MOTTLE_MEAN = vec3(${GRASS_MOTTLE_MEAN.toArray().map((x) => x.toFixed(5)).join(', ')});
  const vec3 GRASS_FALLBACK = vec3(${GRASS_BASE.toArray().map((x) => x.toFixed(5)).join(', ')}) + GRASS_MOTTLE_MEAN;
  vec3 groundColour(vec4 s, vec4 cl, vec3 mottle, float near, float n, vec2 p) {
    // One colour for the area, from its climate and the kind of land that covers it (shares smoothed over kilometres): grass in the
    // climate's colour, a little darker where woods cover much of it, sand only where it is dry, and snow.
    vec3 grass = groundGrass(cl.rg) + mottle;
    float bareShare = s.r * smoothstep(0.35, 0.75, cl.r);
    vec3 bare = groundBare(cl.rg, cl.b);
    // (in hot sand deserts, close up, dunes: ripples about 60 m apart, bending with the noise)
    float dunes = smoothstep(0.85, 0.97, cl.r) * smoothstep(0.7, 0.85, cl.g) * smoothstep(0.5, 0.8, s.r) * near;
    if (dunes > 0.0) bare *= 1.0 + 0.05 * dunes * sin(dot(p, vec2(0.09, 0.055)) + n * 9.0);
    // (the land under the snow is the rest of the shares, as a whole: not darkened as the snow's share grows, which drew dark rims round it)
    vec3 g = (grass * (s.g + s.r - bareShare) + bare * bareShare + mix(grass, groundTrees(cl.rg, cl.a) + mottle, 0.45) * s.b) / max(1.0 - s.a, 1e-3);
    // (snow as much as there is, so it fades into the land round it over the kilometres its share does; close up, a little broken into drifts)
    float drift = clamp(s.a + (n - 0.5) * 0.2 * near * s.a * (1.0 - s.a) * 4.0, 0.0, 1.0);
    return mix(g, GROUND_SNOW, drift * (1.0 - 0.3 * s.b));
  }
  vec3 groundLinear(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)) / vec3(1.0, 0.99, 0.95); }
  vec4 worldShares(vec2 ll) { return texture2D(tGroundWorld, vec2(ll.x, 1.0 - ll.y)); }
  vec4 worldClimate(vec2 ll) { return texture2D(tGroundWorldClimate, vec2(ll.x, 1.0 - ll.y)); }
  /**
   * This month at a place of the whole Earth, as the window's ground does it (world/groundMap.ts seasonal, addSnow): the grass drier as the
   * plants brown, temperate woods turning, and snow over grass and bare ground, less through trees. The shares, s, add up to 1.
   */
  void worldSeason(vec2 ll, inout vec4 s, inout vec4 cl) {
    if (uSeasonOn < 0.5) return;
    vec3 at = ll.y >= 0.5 ? uSeasonN : uSeasonS;
    vec2 tile = vec2(0.25, 1.0 / 3.0), edge = vec2(0.5 / 2048.0, 0.5 / 768.0);
    vec2 bs = texture2D(tGroundSeason, at.xy + clamp(vec2(ll.x, 1.0 - ll.y) * tile, edge, tile - edge)).rg;
    float deciduous = smoothstep(0.25, 0.4, cl.g) * (1.0 - smoothstep(0.7, 0.85, cl.g)) * (1.0 - smoothstep(0.4, 0.7, cl.r));
    cl.a = max(cl.a, at.z * deciduous);
    cl.r += (1.0 - cl.r) * bs.x * ${SEASON_DRY};
    float moved = (s.r + s.g) * bs.y + s.b * bs.y * 0.7;
    s.r *= 1.0 - bs.y; s.g *= 1.0 - bs.y; s.b *= 1.0 - bs.y * 0.7; s.a += moved;
  }
  /**
   * THE ground colour at a latitude and longitude (0 to 1, north 1), the one sum every zoom draws it with: the map from the street to 75 km
   * (GRASS_GLSL) and the globe's tiles and sphere (groundFar). In the screen's colour; fallback where the Earth's ground isn't known or it is
   * all water, blended in over thin coasts. mottle, near, n and p only add close-up wobble that averages out to nothing.
   */
  vec3 groundAtLL(vec2 ll, vec3 fallback, vec3 mottle, float near, float n, vec2 p) {
    if (uGroundWorldOn < 0.5) return fallback;
    vec4 s = worldShares(ll);
    float land = s.r + s.g + s.b + s.a;
    if (land <= 0.02) return fallback;
    vec4 sn = s / land, cl = worldClimate(ll);
    worldSeason(ll, sn, cl);
    return mix(fallback, groundColour(sn, cl, mottle, near, n, p), smoothstep(0.02, 0.3, land));
  }
  /** The whole Earth's ground from far off, in linear colour before the light; and in land, how much of it is land. */
  vec3 groundFar(vec2 ll, out float land) {
    vec4 s = worldShares(ll);
    land = s.r + s.g + s.b + s.a;
    // (where MODIS has water and the tiles have land, as round the shrunken Aral Sea: the grass the map has there too, not black)
    return groundLinear(groundAtLL(ll, GRASS_FALLBACK, GRASS_MOTTLE_MEAN, 0.0, 0.5, vec2(0.0)));
  }`;
/**
 * The grass's own uniforms, the same wherever it is drawn. `uFlat`: how far off it is seen from (View). Its colour is the whole Earth's ground
 * (GROUND_WORLD_UNIFORMS, placed by `uGroundWorld`), the same at every zoom as the globe's; or, until that has loaded or where it has no land, the
 * grass tinted by the climate (`uBase`, render/ground.ts).
 */
export const GRASS_UNIFORMS = {
  uBase: { value: GRASS_BASE }, uFlat: { value: 0 },
  /** The window's middle on the plane, as a share of the way round (x) and in Earth radii (y); and a window metre in each. */
  uGroundWorld: { value: new THREE.Vector4(0, 0, 0, 0) },
  ...GROUND_WORLD_UNIFORMS,
};
/** GLSL: the ground at a point (x east, y south: three.js's x and z), in linear colour before the light. */
export const GRASS_GLSL = /* glsl */ `
  uniform vec3 uBase;
  uniform float uFlat;
  uniform vec4 uGroundWorld;
  ${GROUND_WORLD_GLSL}
  vec3 grassAt(vec2 w) {
    float n = vnoise(w / 230.0) * 0.7 + vnoise(w / 70.0 + 13.0) * 0.3;
    vec3 warm = vec3(0.06, 0.02, -0.02), cool = vec3(-0.04, -0.03, -0.01);
    // (close up the grass is mottled warmer and cooler in patches round its average, which is all there is from far off: the same colour at
    // every zoom, as the globe draws it)
    vec3 mottle = GRASS_MOTTLE_MEAN + (mix(warm, cool, smoothstep(0.25, 0.8, n)) - mix(warm, cool, float(${GRASS_MOTTLE_K}))) * 0.45 * (1.0 - uFlat);
    vec2 p = vec2(w.x, -w.y);
    float my = uGroundWorld.y + p.y * uGroundWorld.w;
    vec2 ll = vec2(fract(uGroundWorld.x + p.x * uGroundWorld.z + 0.5), (2.0 * atan(exp(my)) - 1.5707963) / 3.1415927 + 0.5);
    return groundLinear(groundAtLL(ll, uBase + mottle, mottle, 1.0 - uFlat, n, p));
  }`;
/** The grass's colour on average, in linear colour before the light: what the globe draws for it where the Earth's ground isn't known. */
export const GRASS_MEAN = (): THREE.Vector3 => {
  const c = GRASS_BASE.clone().add(GRASS_MOTTLE_MEAN);
  return new THREE.Vector3(c.x ** 2.2, c.y ** 2.2 / 0.99, c.z ** 2.2 / 0.95);
};

/**
 * The ground: one green, drifting warmer and cooler in soft patches a couple
 * of hundred metres across (lush, dry and mown). World space, so it stays put
 * while panning.
 */
export function grassMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...GRASS_UNIFORMS, uToneTop: LOOK.uToneTop, uMute: LOOK.uMute },
    vertexShader: /* glsl */ `
      varying vec2 vW;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uToneTop;
      ${MUTE_GLSL}
      ${GRASS_GLSL}
      varying vec2 vW;
      void main() {
        gl_FragColor = vec4(mute(grassAt(vW) * uToneTop), 1.0); // lit like the tops of things: as designed by day, dim and blue at night
      }`,
  });
}

/**
 * Final pass over the rendered image:
 * - soft ground shadows (the scene's alpha channel is the shadow mask, see shadows.ts);
 * - contact shading in concave corners, from the depth buffer;
 * - colour grade, haze with distance and a light vignette.
 */
export function postMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      tColor: { value: null }, tDepth: { value: null },
      uTexel: { value: new THREE.Vector2() }, uRange: { value: 8000 }, uEdge: { value: 1 }, uPx: { value: 2 }, uZoom: { value: 300 }, uDist: { value: 3000 },
      uShadow: v3(0.49, 0.54, 0.77), uAO: { value: 0.38 }, // (see daylight.ts SHADOW_DAY)
      uSat: { value: 1.08 }, uContrast: { value: 1.04 }, uBright: { value: 0.02 },
      uHaze: { value: 0.2 }, uHazeColor: { value: new THREE.Color('#d6e8f4').convertLinearToSRGB() }, // applied in screen colour
      uVignette: { value: 0.14 },
      uPersp: { value: 0 }, uNear: { value: 0.5 }, uFar: { value: 1400 }, uRev: { value: 0 }, // (Street View draws in perspective: see View.updateEye)
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tColor, tDepth;
      uniform vec2 uTexel;
      uniform float uRange, uEdge, uPx, uZoom, uDist;
      uniform vec3 uShadow, uHazeColor;
      uniform float uAO, uSat, uContrast, uBright, uHaze, uVignette, uPersp, uNear, uFar, uRev;
      varying vec2 vUv;
      // Depth in metres from the camera: straight from the depth buffer for the map's orthographic camera, and undone
      // from a perspective one's 1/z (Street View).
      float d(vec2 o) {
        float r = texture2D(tDepth, vUv + o * uTexel).x;
        if (uRev > 0.5) r = 1.0 - r; // (a reversed depth buffer: 1 near, 0 far, see View)
        return uPersp > 0.5 ? uNear * uFar / (uFar - r * (uFar - uNear)) : r * uRange;
      }
      void main() {
        vec4 t = texture2D(tColor, vUv);
        vec3 c = t.rgb;
        float z = d(vec2(0.0));
      #ifndef CHEAP
        // Ground shadows: alpha is 0 where one falls. Soften the edge over about a screen pixel.
        vec2 s = uPx * uTexel;
        float lit = (t.a * 2.0 + texture2D(tColor, vUv + vec2(s.x, 0.0)).a + texture2D(tColor, vUv - vec2(s.x, 0.0)).a
          + texture2D(tColor, vUv + vec2(0.0, s.y)).a + texture2D(tColor, vUv - vec2(0.0, s.y)).a) / 6.0;
        c *= mix(uShadow, vec3(1.0), lit);
        // Contact shading: darken concave corners (where a wall meets the ground) and just behind silhouettes.
        // Second difference of depth: flat and sloped surfaces cancel out, corners don't.
        float R = 3.0 * uPx;
        float cav = max(0.0, 2.0 * z - d(vec2(-R, 0.0)) - d(vec2(R, 0.0))) + max(0.0, 2.0 * z - d(vec2(0.0, -R)) - d(vec2(0.0, R)));
        // (in perspective one rendered pixel spans more metres further off: uEdge is per metre of depth there)
        c *= 1.0 - uAO * clamp(cav / ((uPersp > 0.5 ? uEdge * z : uEdge) * R * 2.0), 0.0, 1.0);
      #endif

        c = pow(max(c, vec3(0.0)), vec3(1.0 / 2.2)); // the scene renders in linear colour; the screen wants sRGB
        // Grade: saturation, contrast, brightness.
        float l = dot(c, vec3(0.299, 0.587, 0.114));
        c = mix(vec3(l), c, uSat);
        c = clamp((c - 0.5) * uContrast + 0.5 + uBright, 0.0, 1.0);
        // Haze towards the far side of the view (the camera sits uDist metres from the centre of the screen).
        c = mix(c, uHazeColor, uHaze * smoothstep(-0.4, 1.0, (z - uDist) / (1.73 * uZoom)));
        c *= 1.0 - uVignette * smoothstep(0.3, 0.8, distance(vUv, vec2(0.5)));
        gl_FragColor = vec4(c, 1.0);
      }`,
    depthTest: false,
    depthWrite: false,
  });
}
