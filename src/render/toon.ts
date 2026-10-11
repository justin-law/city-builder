import * as THREE from 'three';

/**
 * RollerCoaster Tycoon-style shading: flat colours in three tones per face
 * (tops bright, sun-side walls lighter, shade-side walls darker). No lights
 * are evaluated, so it is cheaper than Lambert. Works with vertex colours,
 * instancing and instance colours.
 */
export const SUN = new THREE.Vector2(0.55, 0.83).normalize(); // light comes from world +x, -z (screen upper left at the default view)

const vertex = /* glsl */ `
  uniform vec2 uSun;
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
    // Pixel-art shading: tops full colour, sunlit walls slightly warm, shaded walls cooler and bluer.
    vec3 tone = n.y > 0.8 ? vec3(1.0) : n.y > 0.3 ? vec3(0.95, 0.93, 0.88)
      : dot(n.xz, uSun) > 0.0 ? vec3(0.9, 0.84, 0.74) : vec3(0.5, 0.56, 0.74);
    vC = c * tone;
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * p;
  }
`;

const fragment = /* glsl */ `
  varying vec3 vC;
  void main() { gl_FragColor = vec4(vC, 1.0); }
`;

export function toonMaterial(opts: { color?: THREE.ColorRepresentation; opacity?: number } = {}): THREE.ShaderMaterial {
  const tinted = opts.color !== undefined, alpha = opts.opacity ?? 1;
  let frag = tinted ? `uniform vec3 uTint;\n${fragment.replace('vec4(vC, 1.0)', 'vec4(vC * uTint, 1.0)')}` : fragment;
  if (alpha < 1) frag = frag.replace(', 1.0)', `, ${alpha.toFixed(3)})`);
  return new THREE.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: frag,
    uniforms: { uSun: { value: SUN }, uTint: { value: new THREE.Color(opts.color ?? '#ffffff') } },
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

/** Pixel-grass ground: speckled greens in world space (stable while panning), fading out when zoomed far. */
export function grassMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uZoom: { value: 300 }, uCell: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vW;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uZoom, uCell;
      varying vec2 vW;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = p - i, u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
      }
      void main() {
        vec2 cell = floor(vW / uCell); // about two screen pixels per speckle at any zoom
        float h = hash(cell);
        float k = clamp(1.6 - uZoom / 400.0, 0.0, 1.0); // speckles fade out when zoomed far out
        vec3 base = vec3(0.37, 0.62, 0.25);
        vec3 dark = vec3(0.31, 0.55, 0.22);
        vec3 light = vec3(0.45, 0.70, 0.30);
        // Field patches a couple of hundred metres across: lush, dry (Texas summer) and mown.
        float n = vnoise(vW / 230.0) * 0.7 + vnoise(vW / 70.0 + 13.0) * 0.3;
        vec3 tone = n < 0.38 ? vec3(0.06, 0.02, -0.02) : n > 0.66 ? vec3(-0.04, -0.03, -0.01) : vec3(0.0);
        base += tone; dark += tone; light += tone;
        vec3 c = h < 0.12 ? mix(base, dark, k) : h > 0.9 ? mix(base, light, k) : base;
        gl_FragColor = vec4(pow(c, vec3(2.2)), 1.0);
      }`,
  });
}

/**
 * Final pass: dark edges where depth changes sharply (silhouettes and creases),
 * plus a light ordered dither and colour quantisation. Runs on the low-resolution
 * image, so it costs a fraction of a full-resolution pass.
 */
export function postMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      tColor: { value: null }, tDepth: { value: null },
      uTexel: { value: new THREE.Vector2() }, uRange: { value: 8000 }, uEdge: { value: 1 }, uOutline: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tColor, tDepth;
      uniform vec2 uTexel;
      uniform float uRange, uEdge, uOutline;
      varying vec2 vUv;
      float d(vec2 o) { return texture2D(tDepth, vUv + o * uTexel).x * uRange; }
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
        vec3 c = texture2D(tColor, vUv).rgb;
        float z = d(vec2(0.0));
        // Second difference of depth: flat and sloped surfaces cancel out, edges don't.
        float lx = abs(d(vec2(-1.0, 0.0)) + d(vec2(1.0, 0.0)) - 2.0 * z);
        float ly = abs(d(vec2(0.0, -1.0)) + d(vec2(0.0, 1.0)) - 2.0 * z);
        // Only outline the nearer side of an edge, so lines stay one pixel wide.
        float nearer = step(z, max(max(d(vec2(-1.0, 0.0)), d(vec2(1.0, 0.0))), max(d(vec2(0.0, -1.0)), d(vec2(0.0, 1.0)))) - uEdge * 0.5);
        float edge = step(uEdge, max(lx, ly)) * nearer * uOutline;
        // Outlines are a deep, saturated version of the colour underneath, not grey.
        vec3 ink = c * c * 0.9;
        c = mix(c, ink, edge);
        c = pow(max(c, vec3(0.0)), vec3(1.0 / 2.2)); // the scene renders in linear colour; the screen wants sRGB
        // Vibrance: push saturation and a touch of contrast.
        float l = dot(c, vec3(0.299, 0.587, 0.114));
        c = mix(vec3(l), c, 1.25);
        c = (c - 0.5) * 1.06 + 0.51;
        c = clamp(c, 0.0, 1.0);
        // A touch of ordered dither, then quantise to 16 levels per channel (a limited, slightly crunchy palette).
        c = floor(c * 16.0 + 0.5 + bayer(gl_FragCoord.xy) * 0.6) / 16.0;
        gl_FragColor = vec4(c, 1.0);
      }`,
    depthTest: false,
    depthWrite: false,
  });
}
