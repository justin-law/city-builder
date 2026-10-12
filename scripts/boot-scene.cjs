// Generates the little diorama on the boot screen: an isometric slab of the game's world as inline SVG.
//
//   node scripts/boot-scene.cjs scene.svg
//
// Paste the result over the <svg class="scene"> element in index.html (it has to be inline: the boot
// screen shows before any script or stylesheet has loaded).
const S = 20; // pixels per unit
const P = (x, y, z = 0) => [(x - y) * S, (x + y) * S * 0.5 - z * S * 0.9];
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const mul = (c, m) => '#' + hex(c).map((v, i) => Math.max(0, Math.min(255, Math.round(v * m[i]))).toString(16).padStart(2, '0')).join('');
const TOP = [1, 1, 0.98], LIT = [0.94, 0.9, 0.84], SHADE = [0.62, 0.66, 0.84];
const items = []; // { depth, svg }
const poly = (pts, fill, extra = '') => `<polygon points="${pts.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ')}" fill="${fill}"${extra}/>`;

function shadow(x, y, w, d, h, depth) {
  // The sun is to the left: shadows fall towards +x, a little towards -y.
  const sx = 0.75 * h, sy = -0.3 * h;
  const pts = [[x, y + d], [x + w, y + d], [x + w + sx, y + d + sy], [x + w + sx, y + sy], [x + sx, y + sy], [x, y]];
  items.push({ depth: depth - 100, svg: poly(pts.map((p) => P(p[0], p[1])), '#36427a', ' opacity="0.22"') });
}

function box(x, y, w, d, z0, h, color, opts = {}) {
  const z1 = z0 + h, depth = opts.depth ?? x + w + y + d;
  let s = '';
  s += poly([P(x, y + d, z0), P(x + w, y + d, z0), P(x + w, y + d, z1), P(x, y + d, z1)], mul(opts.side ?? color, LIT));
  s += poly([P(x + w, y, z0), P(x + w, y + d, z0), P(x + w, y + d, z1), P(x + w, y, z1)], mul(opts.side ?? color, SHADE));
  if (!opts.noTop) s += poly([P(x, y, z1), P(x + w, y, z1), P(x + w, y + d, z1), P(x, y + d, z1)], mul(opts.top ?? color, TOP));
  // Windows: rows of small panes on both visible walls.
  if (opts.win) {
    const [cols, rows, glass] = opts.win;
    for (let r = 0; r < rows; r++) {
      const a = z0 + (h * (r + 0.3)) / rows, b = z0 + (h * (r + 0.75)) / rows;
      for (let c = 0; c < cols; c++) {
        const u0 = (c + 0.25) / cols, u1 = (c + 0.75) / cols;
        s += poly([P(x + w * u0, y + d, a), P(x + w * u1, y + d, a), P(x + w * u1, y + d, b), P(x + w * u0, y + d, b)], mul(glass, LIT));
        s += poly([P(x + w, y + d * u0, a), P(x + w, y + d * u1, a), P(x + w, y + d * u1, b), P(x + w, y + d * u0, b)], mul(glass, SHADE));
      }
    }
  }
  items.push({ depth, svg: s });
  if (opts.cast !== false && z0 === 0) shadow(x, y, w, d, h, depth);
}

function flat(x, y, w, d, color, z = 0.01, depth = -50) {
  items.push({ depth, svg: poly([P(x, y, z), P(x + w, y, z), P(x + w, y + d, z), P(x, y + d, z)], color) });
}

function house(x, y, w, d, wall, roof) {
  const h = 0.75, r = 0.6, depth = x + w + y + d;
  box(x, y, w, d, 0, h, wall, { noTop: true, win: [3, 1, '#46597a'], depth });
  const e = 0.12, x0 = x - e, x1 = x + w + e, y0 = y - e, y1 = y + d + e, yc = y + d / 2;
  const A = [x0 + d / 2, yc, h + r], B = [x1 - d / 2, yc, h + r];
  let s = '';
  s += poly([P(x0, y0, h), P(x1, y0, h), P(...B), P(...A)], mul(roof, [0.8, 0.82, 0.9]));
  s += poly([P(x1, y0, h), P(x1, y1, h), P(...B)], mul(roof, SHADE));
  s += poly([P(x0, y1, h), P(x1, y1, h), P(...B), P(...A)], mul(roof, TOP));
  items.push({ depth: depth + 0.01, svg: s });
}

function tree(x, y, s = 1, green = '#4a9a3b') {
  const [bx, by] = P(x, y), [tx, ty] = P(x, y, 0.75 * s);
  let g = `<line x1="${bx.toFixed(1)}" y1="${by.toFixed(1)}" x2="${tx.toFixed(1)}" y2="${ty.toFixed(1)}" stroke="#7d5c3e" stroke-width="${(2.6 * s).toFixed(1)}" stroke-linecap="round"/>`;
  const r = 9.5 * s;
  g += `<circle cx="${tx.toFixed(1)}" cy="${(ty - r * 0.55).toFixed(1)}" r="${r.toFixed(1)}" fill="${mul(green, [0.8, 0.84, 0.9])}"/>`;
  g += `<circle cx="${(tx - r * 0.18).toFixed(1)}" cy="${(ty - r * 0.75).toFixed(1)}" r="${(r * 0.78).toFixed(1)}" fill="${green}"/>`;
  g += `<circle cx="${(tx - r * 0.32).toFixed(1)}" cy="${(ty - r * 0.98).toFixed(1)}" r="${(r * 0.42).toFixed(1)}" fill="${mul(green, [1.16, 1.12, 1.1])}"/>`;
  items.push({ depth: x + y + 0.3, svg: g });
  const [sx, sy] = P(x + 0.55 * s, y - 0.2 * s);
  items.push({ depth: -40, svg: `<ellipse cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" rx="${(11 * s).toFixed(1)}" ry="${(5 * s).toFixed(1)}" fill="#36427a" opacity="0.2"/>` });
}

function car(x, y, color) {
  box(x, y, 0.62, 0.3, 0.04, 0.14, color, { cast: false, depth: x + y + 1 });
  box(x + 0.12, y + 0.03, 0.34, 0.24, 0.18, 0.11, '#3a4a61', { cast: false, top: color, depth: x + y + 1.01 });
}

// ---- the scene, on a 10 x 10 slab
const N = 10;
items.push({ depth: -1000, svg: `<ellipse cx="0" cy="${(N * S * 0.5 + 26).toFixed(1)}" rx="${N * S * 0.92}" ry="${N * S * 0.4}" fill="#36427a" opacity="0.2"/>` });
box(0, 0, N, N, -0.7, 0.7, '#b9976d', { top: '#78ab57', cast: false, depth: -900 });
// The road: sidewalks, asphalt, a dashed centre line.
flat(0, 4.05, N, 2.1, '#e6e0d3');
flat(0, 4.35, N, 1.5, '#6c7078', 0.012);
for (let x = 0.4; x < N - 0.3; x += 1.2) flat(x, 5.06, 0.6, 0.08, '#f0dc6a', 0.014);
// Driveways.
flat(1.6, 3.3, 0.6, 0.8, '#e6e0d3');
flat(4.4, 3.3, 0.6, 0.8, '#e6e0d3');
house(0.9, 1.5, 2.0, 1.7, '#f0e4c8', '#6e655c');
house(3.7, 1.4, 2.1, 1.8, '#c98a6b', '#5b5f66');
// Downtown corner: a glass tower, a brick mid-rise with a parapet, a low shop.
box(6.9, 0.7, 1.9, 1.9, 0, 5.4, '#7fb8dc', { win: [3, 9, '#3f6f9f'], top: '#cfcbc0' });
box(6.5, 6.9, 2.4, 1.9, 0, 2.2, '#b9694c', { win: [4, 3, '#3d4d6b'], top: '#cfcbc0' });
box(3.2, 7.0, 2.2, 1.6, 0, 1.0, '#e9c46a', { win: [3, 1, '#5f7aa0'], top: '#d8d4ca' });
flat(2.9, 6.7, 6.3, 2.5, '#e6e0d3', 0.008, -60);
// Trees and traffic.
tree(0.7, 0.6, 1.1, '#3a8a35'); tree(2.0, 0.5, 0.9); tree(5.9, 0.6, 1.0, '#5ea544'); tree(9.2, 3.0, 0.9, '#3a8a35');
tree(0.8, 7.2, 1.15); tree(1.6, 8.6, 0.95, '#5ea544'); tree(0.7, 9.1, 0.8, '#2c7a40'); tree(9.2, 9.2, 0.9); tree(5.9, 3.3, 0.8, '#5ea544');
car(2.3, 4.5, '#d2473b'); car(4.4, 5.3, '#f4f2ec'); car(8.2, 4.5, '#eebf3f');

items.sort((a, b) => a.depth - b.depth);
// Paint and shadows on the ground stay on the slab.
const ground = items.filter((i) => i.depth > -900 && i.depth < 0), rest = items.filter((i) => i.depth >= 0), base = items.filter((i) => i.depth <= -900);
const clip = `<clipPath id="slab">${poly([P(0, 0), P(N, 0), P(N, N), P(0, N)], '#000')}</clipPath>`;
const body = clip + base.map((i) => i.svg).join('') + `<g clip-path="url(#slab)">${ground.map((i) => i.svg).join('')}</g>` + rest.map((i) => i.svg).join('');
const w = N * S * 2 + 24, top = 5.4 * S * 0.9 + 14, hgt = top + N * S + 0.7 * S + 46;
const svg = `<svg class="scene" viewBox="${-w / 2} ${-top} ${w} ${hgt.toFixed(0)}" role="img" aria-label="A small model city: houses, a road with cars, trees and a tower">${body}</svg>`;
require('fs').writeFileSync(process.argv[2], svg);
console.log(svg.length + ' bytes');
