import * as THREE from 'three';

/**
 * Flat-colour shading in a few tones per face (tops bright, sun-side walls
 * lighter, shade-side walls darker). No lights are evaluated, so it is cheaper
 * than Lambert. Works with vertex colours, instancing and instance colours.
 *
 * The tones, the sun direction and the paving colours are shared uniforms
 * (LOOK), so an art style can restyle every material at once (see style.ts).
 */
export const SUN = new THREE.Vector2(0.55, 0.83).normalize(); // direction towards the light on the ground (three.js x, z)

const v3 = (x: number, y: number, z: number) => ({ value: new THREE.Vector3(x, y, z) });

/** Shared by every toon material (and the cars): changing a value here restyles the whole scene. */
export const LOOK = {
  uSun: { value: SUN },
  uToneTop: v3(1, 1, 1),
  uToneSlope: v3(0.95, 0.93, 0.88), // roofs and other slopes facing the sun
  uToneSlopeShade: v3(0.95, 0.93, 0.88), // ...and facing away
  uToneSun: v3(0.9, 0.84, 0.74), // sunlit walls: slightly warm
  uToneShade: v3(0.5, 0.56, 0.74), // shaded walls: cooler and bluer
  /** 0 = two hard tones (lit / shade); 1 = tone follows how squarely the face meets the sun. */
  uSoft: { value: 0 },
  /** Paving recolour: neutral dark surfaces (asphalt) and neutral light ones (concrete, sidewalks). */
  uPaveDark: { value: new THREE.Color('#4a4e5c') },
  uPaveLight: { value: new THREE.Color('#d6d0c2') },
  uPaveMix: { value: 0 },
};

const vertex = /* glsl */ `
  uniform vec2 uSun;
  uniform vec3 uToneTop, uToneSlope, uToneSlopeShade, uToneSun, uToneShade;
  uniform float uSoft;
  #ifdef PAVING
    uniform vec3 uPaveDark, uPaveLight;
    uniform float uPaveMix, uPaveMaxY;
  #endif
  varying vec3 vC;
  void main() {
    vec3 c = vec3(1.0);
    #ifdef USE_COLOR
      c = color;
    #endif
    #ifdef USE_INSTANCING_COLOR
      c *= instanceColor;
    #endif
    vec4 p = vec4(position, 1.0);
    vec3 n = normal;
    #ifdef USE_INSTANCING
      p = instanceMatrix * p;
      n = mat3(instanceMatrix) * n;
    #endif
    n = normalize(mat3(modelMatrix) * n);
    vec4 wp = modelMatrix * p;
    #ifdef PAVING
      // Flat ground-level surfaces in neutral colours are paving: asphalt and concrete take the style's colours.
      if (n.y > 0.9 && wp.y < uPaveMaxY && uPaveMix > 0.0) {
        float hi = max(c.r, max(c.g, c.b)), lo = min(c.r, min(c.g, c.b));
        float neutral = 1.0 - smoothstep(0.42, 0.55, (hi - lo) / max(hi, 1e-4));
        float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(c, mix(uPaveDark, uPaveLight, smoothstep(0.15, 0.4, lum)), uPaveMix * neutral);
      }
    #endif
    // Tops full colour; walls and slopes lit or shaded by the sun's direction.
    float d = dot(n.xz, uSun);
    float hard = d > 0.0 ? 1.0 : 0.0;
    float w = mix(hard, smoothstep(-0.35, 0.65, d / max(1e-4, length(n.xz))), uSoft);
    vec3 tone = n.y > 0.8 ? uToneTop : n.y > 0.3 ? mix(uToneSlopeShade, uToneSlope, w) : mix(uToneShade, uToneSun, w);
    vC = c * tone;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const fragment = /* glsl */ `
  varying vec3 vC;
  void main() { gl_FragColor = vec4(vC, 1.0); }
`;

/**
 * paving: 'ground' recolours neutral flat surfaces near the ground (lots, plazas);
 * 'all' recolours them at any height (roads, including elevated decks).
 */
export function toonMaterial(opts: { color?: THREE.ColorRepresentation; opacity?: number; paving?: 'ground' | 'all' } = {}): THREE.ShaderMaterial {
  const tinted = opts.color !== undefined, alpha = opts.opacity ?? 1;
  let frag = tinted ? `uniform vec3 uTint;\n${fragment.replace('vec4(vC, 1.0)', 'vec4(vC * uTint, 1.0)')}` : fragment;
  if (alpha < 1) frag = frag.replace(', 1.0)', `, ${alpha.toFixed(3)})`);
  return new THREE.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: frag,
    defines: opts.paving ? { PAVING: '' } : {},
    uniforms: { ...LOOK, uTint: { value: new THREE.Color(opts.color ?? '#ffffff') }, uPaveMaxY: { value: opts.paving === 'all' ? 1e6 : 0.6 } },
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
    fragmentShader: /* glsl */ `void main() { gl_FragColor = vec4(0.07, 0.07, 0.09, 1.0); gl_FragDepth = 1.0; }`,
    // Depth test on but always passing: with the test off, WebGL also skips the depth write.
    depthTest: true,
    depthFunc: THREE.AlwaysDepth,
    depthWrite: true,
    side: THREE.DoubleSide,
  });
  return m;
}

/**
 * The ground: greens in world space (stable while panning) with large field
 * patches, and optional pixel speckles that fade out when zoomed far. Colours,
 * speckle and patch strength come from the art style.
 */
export function grassMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uZoom: { value: 300 }, uCell: { value: 1 },
      uG0: v3(0.37, 0.62, 0.25), uG1: v3(0.31, 0.55, 0.22), uG2: v3(0.45, 0.70, 0.30),
      uSpeckle: { value: 1 }, uPatch: { value: 1 }, uPatchSoft: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vW;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uZoom, uCell, uSpeckle, uPatch, uPatchSoft;
      uniform vec3 uG0, uG1, uG2;
      varying vec2 vW;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = p - i, u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
      }
      void main() {
        vec2 cell = floor(vW / uCell); // about two screen pixels per speckle at any zoom
        float h = hash(cell);
        float k = clamp(1.6 - uZoom / 400.0, 0.0, 1.0) * uSpeckle; // speckles fade out when zoomed far out
        vec3 base = uG0, dark = uG1, light = uG2;
        // Field patches a couple of hundred metres across: lush, dry (Texas summer) and mown.
        float n = vnoise(vW / 230.0) * 0.7 + vnoise(vW / 70.0 + 13.0) * 0.3;
        vec3 warm = vec3(0.06, 0.02, -0.02), cool = vec3(-0.04, -0.03, -0.01);
        vec3 stepped = n < 0.38 ? warm : n > 0.66 ? cool : vec3(0.0);
        vec3 tone = mix(stepped, mix(warm, cool, smoothstep(0.25, 0.8, n)), uPatchSoft) * uPatch;
        base += tone; dark += tone; light += tone;
        vec3 c = h < 0.12 ? mix(base, dark, k) : h > 0.9 ? mix(base, light, k) : base;
        gl_FragColor = vec4(pow(max(c, vec3(0.0)), vec3(2.2)), 1.0);
      }`,
  });
}

/**
 * Final pass over the rendered image. Everything is driven by the art style:
 * - outlines where depth changes sharply (silhouettes and creases), optionally wobbly ink;
 * - ground shadows (the scene's alpha channel is the shadow mask), solid or hatched;
 * - contact shading in concave corners;
 * - colour grade, haze with distance, a paper wash and grain, vignette, tilt-shift blur;
 * - ordered dither and colour quantisation for the pixel-art look.
 */
export function postMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      tColor: { value: null }, tDepth: { value: null },
      uTexel: { value: new THREE.Vector2() }, uRange: { value: 8000 }, uEdge: { value: 1 }, uPx: { value: 0.5 }, uZoom: { value: 300 },
      uOutline: { value: 1 }, uLine: { value: 1 }, uInk: v3(0, 0, 0), uInkMix: { value: 0 }, uWobble: { value: 0 },
      uShadow: v3(1, 1, 1), uShadowSoft: { value: 0 }, uHatch: { value: 0 },
      uAO: { value: 0 },
      uSat: { value: 1.25 }, uContrast: { value: 1.06 }, uBright: { value: 0.01 },
      uWash: v3(1, 1, 1), uLift: { value: 0 },
      uHaze: { value: 0 }, uHazeColor: v3(1, 1, 1),
      uVignette: { value: 0 }, uTilt: { value: 0 }, uPaper: { value: 0 },
      uLevels: { value: 16 }, uDither: { value: 0.6 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tColor, tDepth;
      uniform vec2 uTexel;
      uniform float uRange, uEdge, uPx, uZoom;
      uniform float uOutline, uLine, uInkMix, uWobble;
      uniform vec3 uInk, uShadow, uWash, uHazeColor;
      uniform float uShadowSoft, uHatch, uAO;
      uniform float uSat, uContrast, uBright, uLift, uHaze, uVignette, uTilt, uPaper, uLevels, uDither;
      varying vec2 vUv;
      float d(vec2 o) { return texture2D(tDepth, vUv + o * uTexel).x * uRange; }
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = p - i, u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
      }
      float bayer(vec2 p) {
        vec2 q = mod(floor(p), 4.0);
        int i = int(q.x + q.y * 4.0);
        // 4x4 Bayer matrix, normalised to [-0.5, 0.5)
        float m[16];
        m[0]=0.;m[1]=8.;m[2]=2.;m[3]=10.;m[4]=12.;m[5]=4.;m[6]=14.;m[7]=6.;m[8]=3.;m[9]=11.;m[10]=1.;m[11]=9.;m[12]=15.;m[13]=7.;m[14]=13.;m[15]=5.;
        for (int k = 0; k < 16; k++) if (k == i) return m[k] / 16.0 - 0.5;
        return 0.0;
      }
      void main() {
        vec2 px = gl_FragCoord.xy / uPx; // position in screen (CSS) pixels, whatever the render resolution
        vec4 t = texture2D(tColor, vUv);
        vec3 c = t.rgb;
        float lit = t.a; // 0 where a ground shadow falls

        // Tilt-shift: blur the top and bottom of the picture, like a photo of a model.
        if (uTilt > 0.0) {
          float r = uTilt * uPx * smoothstep(0.17, 0.5, abs(vUv.y - 0.5));
          if (r > 0.5) {
            vec4 acc = t;
            for (int k = 0; k < 12; k++) {
              float a = float(k) * 2.399963, rr = r * sqrt((float(k) + 0.5) / 12.0);
              acc += texture2D(tColor, vUv + vec2(cos(a), sin(a)) * rr * uTexel);
            }
            acc /= 13.0;
            c = acc.rgb; lit = acc.a;
          }
        }
        if (uShadowSoft > 0.0) {
          vec2 s = uShadowSoft * uPx * uTexel;
          lit = (lit * 2.0 + texture2D(tColor, vUv + vec2(s.x, 0.0)).a + texture2D(tColor, vUv - vec2(s.x, 0.0)).a
            + texture2D(tColor, vUv + vec2(0.0, s.y)).a + texture2D(tColor, vUv - vec2(0.0, s.y)).a) / 6.0;
        }
        // Ground shadows: a solid tint, or pen hatching.
        float hatch = uHatch > 0.0 ? mix(1.0, step(0.45, fract((px.x + px.y) / 5.0)), uHatch) : 1.0;
        c *= mix(vec3(1.0), uShadow, (1.0 - lit) * hatch);

        // Outlines. Second difference of depth: flat and sloped surfaces cancel out, edges don't.
        // (whole pixels only: the depth taps either side must stay symmetric, or sloping ground reads as an edge)
        vec2 wob = uWobble > 0.0 ? floor((vec2(vnoise(px / 16.0), vnoise(px / 16.0 + 31.7)) - 0.5) * 2.0 * uWobble * uPx + 0.5) : vec2(0.0);
        float z = d(wob);
        float dl = d(wob + vec2(-uLine, 0.0)), dr = d(wob + vec2(uLine, 0.0)), dd = d(wob + vec2(0.0, -uLine)), du = d(wob + vec2(0.0, uLine));
        float th = uEdge * uLine;
        // Only outline the nearer side of an edge, so lines stay one step wide.
        float nearer = step(z, max(max(dl, dr), max(dd, du)) - th * 0.5);
        float edge = step(th, max(abs(dl + dr - 2.0 * z), abs(dd + du - 2.0 * z))) * nearer * uOutline;
        if (uWobble > 0.0) edge *= 0.7 + 0.3 * smoothstep(0.15, 0.4, vnoise(px / 4.0)); // a pen line that thins out here and there
        // Contact shading: darken concave corners (where a wall meets the ground) and just behind silhouettes.
        if (uAO > 0.0) {
          float R = 3.0 * uPx, z0 = d(vec2(0.0));
          float cav = max(0.0, 2.0 * z0 - d(vec2(-R, 0.0)) - d(vec2(R, 0.0))) + max(0.0, 2.0 * z0 - d(vec2(0.0, -R)) - d(vec2(0.0, R)));
          c *= 1.0 - uAO * clamp(cav / (uEdge * R * 2.0), 0.0, 1.0);
        }
        // Ink: a fixed colour, or a deep, saturated version of the colour underneath.
        c = mix(c, mix(c * c * 0.9, uInk, uInkMix), edge);

        c = pow(max(c, vec3(0.0)), vec3(1.0 / 2.2)); // the scene renders in linear colour; the screen wants sRGB
        // Grade: saturation, contrast, brightness.
        float l = dot(c, vec3(0.299, 0.587, 0.114));
        c = mix(vec3(l), c, uSat);
        c = (c - 0.5) * uContrast + 0.5 + uBright;
        c = clamp(c, 0.0, 1.0);
        // Haze towards the far side of the view (the camera sits 3000 m from the centre of the screen).
        if (uHaze > 0.0) c = mix(c, uHazeColor, uHaze * smoothstep(-0.4, 1.0, (z - 3000.0) / (1.73 * uZoom)));
        // Wash towards a paper colour (pastel), paper grain, vignette.
        c = mix(c, uWash, uLift);
        if (uPaper > 0.0) c *= 1.0 + uPaper * (vnoise(px / 1.4) * 0.8 + vnoise(px / 90.0) * 0.35 - 0.6);
        c *= 1.0 - uVignette * smoothstep(0.3, 0.8, distance(vUv, vec2(0.5)));
        // A touch of ordered dither, then quantise to a few levels per channel (a limited, slightly crunchy palette).
        if (uLevels > 0.0) c = floor(c * uLevels + 0.5 + bayer(gl_FragCoord.xy) * uDither) / uLevels;
        gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
      }`,
    depthTest: false,
    depthWrite: false,
  });
}
