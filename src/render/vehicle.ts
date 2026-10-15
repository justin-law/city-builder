/**
 * Vehicle models as plain triangle lists, shared by the moving traffic
 * (carMesh.ts) and the parked scenery baked into lots (buildingMesh.ts).
 * Local frame: x forward, y up, z to the right; metres.
 */
type RGB = [number, number, number];

export interface VTri {
  p: [number[], number[], number[]];
  /** A fixed colour, or null for the vehicle's own paint. */
  color: RGB | null;
}

export const GLASS: RGB = [0.2, 0.27, 0.36];
const TYRE: RGB = [0.1, 0.1, 0.12], BED: RGB = [0.2, 0.2, 0.23], HEAD: RGB = [1, 0.96, 0.8], TAIL: RGB = [0.78, 0.13, 0.1], TRIM: RGB = [0.86, 0.86, 0.84];

class Shape {
  tris: VTri[] = [];

  /** Quad a-b-c-d, wound to face along `out`. */
  quad(a: number[], b: number[], c: number[], d: number[], out: number[], color: RGB | null): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    const facing = (uy * vz - uz * vy) * out[0] + (uz * vx - ux * vz) * out[1] + (ux * vy - uy * vx) * out[2];
    if (facing >= 0) this.tris.push({ p: [a, b, c], color }, { p: [a, c, d], color });
    else this.tris.push({ p: [a, d, c], color }, { p: [a, c, b], color });
  }

  /**
   * A box, or a frustum when the top rectangle (x2..x3, half-width w1) differs from the bottom (x0..x1, half-width w0).
   * `side` colours the four sides, `top` the top; faces listed in `skip` (t, b) are left out.
   */
  hull(x0: number, x1: number, w0: number, y0: number, x2: number, x3: number, w1: number, y1: number, side: RGB | null, top: RGB | null, skip = 'b'): void {
    const b = [[x0, y0, -w0], [x1, y0, -w0], [x1, y0, w0], [x0, y0, w0]], t = [[x2, y1, -w1], [x3, y1, -w1], [x3, y1, w1], [x2, y1, w1]];
    if (!skip.includes('t')) this.quad(t[0], t[1], t[2], t[3], [0, 1, 0], top);
    this.quad(b[1], b[2], t[2], t[1], [1, 0, 0], side); // front
    this.quad(b[3], b[0], t[0], t[3], [-1, 0, 0], side); // back
    this.quad(b[0], b[1], t[1], t[0], [0, 0, -1], side); // left
    this.quad(b[2], b[3], t[3], t[2], [0, 0, 1], side); // right
    if (!skip.includes('b')) this.quad(b[0], b[1], b[2], b[3], [0, -1, 0], side);
  }

  box(x0: number, x1: number, y0: number, y1: number, w: number, color: RGB | null, skip = 'b', top: RGB | null = color): void {
    this.hull(x0, x1, w, y0, x0, x1, w, y1, color, top, skip);
  }
}

/** Body styles. Every style has the same triangles in the same order, so the car shader can switch between them. */
export const CAR_STYLES = 3;
interface CarDims { L: number; W: number; belt: number; roof: number; cab: [number, number, number, number]; bed: [number, number] | null }
const DIMS: CarDims[] = [
  { L: 4.5, W: 1.8, belt: 0.92, roof: 1.44, cab: [-1.3, 0.95, -0.85, 0.4], bed: null }, // sedan
  { L: 4.7, W: 1.9, belt: 1.02, roof: 1.72, cab: [-2.2, 1.05, -2.05, 0.5], bed: null }, // SUV
  { L: 5.3, W: 1.95, belt: 1.04, roof: 1.74, cab: [-0.35, 1.3, -0.25, 0.8], bed: [-2.5, -0.5] }, // pickup
];

/** Triangles of a car. The first `CAR_LOD[0]` are the body alone, the first `CAR_LOD[1]` body and cabin. */
export function carTris(style: number): VTri[] {
  const d = DIMS[style % CAR_STYLES], s = new Shape(), h = d.L / 2, w = d.W / 2;
  s.box(-h, h, 0.3, d.belt, w, null);
  // Cabin: glass all round, leaning in towards a painted roof.
  s.hull(d.cab[0], d.cab[1], w - 0.07, d.belt, d.cab[2], d.cab[3], w - 0.24, d.roof, GLASS, null);
  // Wheels: two dark blocks under the body, poking out at the sides.
  for (const x of [h - 0.95, -h + 0.95]) s.box(x - 0.36, x + 0.36, 0, 0.7, w + 0.05, TYRE, 'tb');
  // Head and tail lights.
  s.quad([h + 0.02, d.belt - 0.32, -w + 0.12], [h + 0.02, d.belt - 0.32, w - 0.12], [h + 0.02, d.belt - 0.1, w - 0.12], [h + 0.02, d.belt - 0.1, -w + 0.12], [1, 0, 0], HEAD);
  s.quad([-h - 0.02, d.belt - 0.3, -w + 0.12], [-h - 0.02, d.belt - 0.3, w - 0.12], [-h - 0.02, d.belt - 0.1, w - 0.12], [-h - 0.02, d.belt - 0.1, -w + 0.12], [-1, 0, 0], TAIL);
  // A pickup's open bed (tucked away inside the cabin on the other styles).
  const [b0, b1] = d.bed ?? [d.cab[2] + 0.2, d.cab[2] + 0.3], by = d.bed ? d.belt + 0.02 : d.belt + 0.1, bw = d.bed ? w - 0.16 : 0.1;
  s.quad([b0, by, -bw], [b1, by, -bw], [b1, by, bw], [b0, by, bw], [0, 1, 0], BED);
  return s.tris;
}
export const CAR_LOD = [10, 20];

/** A 12 m city bus. The first `BUS_LOD[0]` triangles are the body, the first `BUS_LOD[1]` add the windows. */
export function busTris(): VTri[] {
  const s = new Shape(), h = 5.8, w = 1.25;
  s.box(-h, h, 0.4, 3.05, w, null, 'b', TRIM);
  s.box(-h + 0.5, h - 1.1, 1.75, 2.7, w + 0.03, GLASS, 'tb'); // window band
  s.box(h - 0.4, h + 0.03, 1.35, 2.75, w - 0.12, GLASS, 'tb'); // windscreen
  for (const x of [h - 2.3, -h + 2.6]) s.box(x - 0.5, x + 0.5, 0, 0.95, w + 0.05, TYRE, 'tb');
  s.box(-2.2, 1.2, 3.05, 3.35, 0.8, TRIM); // roof unit
  s.quad([h + 0.04, 0.7, -w + 0.15], [h + 0.04, 0.7, w - 0.15], [h + 0.04, 0.95, w - 0.15], [h + 0.04, 0.95, -w + 0.15], [1, 0, 0], HEAD);
  s.quad([-h - 0.02, 0.8, -w + 0.15], [-h - 0.02, 0.8, w - 0.15], [-h - 0.02, 1.1, w - 0.15], [-h - 0.02, 1.1, -w + 0.15], [-1, 0, 0], TAIL);
  return s.tris;
}
export const BUS_LOD = [10, 26];

/**
 * A 24 m tram: two cars joined at a bellows, painted below a long window band, pantograph on the roof.
 * The first `TRAM_LOD[0]` triangles are the two bodies, the first `TRAM_LOD[1]` add the windows.
 */
export function tramTris(): VTri[] {
  const s = new Shape(), h = 12, w = 1.3, BELLOWS: RGB = [0.25, 0.26, 0.29];
  s.box(0.5, h, 0.35, 3.2, w, null, 'b', TRIM);
  s.box(-h, -0.5, 0.35, 3.2, w, null, 'b', TRIM);
  s.box(1, h - 1.2, 1.4, 2.75, w + 0.03, GLASS, 'tb');
  s.box(-h + 1.2, -1, 1.4, 2.75, w + 0.03, GLASS, 'tb');
  s.box(h - 0.45, h + 0.03, 1.2, 2.8, w - 0.12, GLASS, 'tb'); // windscreen
  s.box(-h - 0.03, -h + 0.45, 1.2, 2.8, w - 0.12, GLASS, 'tb'); // the cab at the other end
  s.box(-0.5, 0.5, 0.5, 3.0, w - 0.15, BELLOWS, 'tb');
  for (const x of [h - 2.5, 3, -3, -h + 2.5]) s.box(x - 0.9, x + 0.9, 0, 0.5, w - 0.1, TYRE, 'tb'); // bogies
  s.box(2.5, 5.5, 3.2, 3.5, 0.7, TRIM); // roof equipment
  s.box(3.6, 4.4, 3.5, 4.5, 0.06, BELLOWS, 'b'); // pantograph
  s.quad([h + 0.04, 0.7, -w + 0.15], [h + 0.04, 0.7, w - 0.15], [h + 0.04, 0.95, w - 0.15], [h + 0.04, 0.95, -w + 0.15], [1, 0, 0], HEAD);
  s.quad([-h - 0.04, 0.7, -w + 0.15], [-h - 0.04, 0.7, w - 0.15], [-h - 0.04, 0.95, w - 0.15], [-h - 0.04, 0.95, -w + 0.15], [-1, 0, 0], TAIL);
  return s.tris;
}
export const TRAM_LOD = [20, 52];

/** A 14 m articulated truck, drawn rigid: a white box trailer behind a painted cab. First the trailer, then the cab, then the rest. */
export function truckTris(): VTri[] {
  const s = new Shape(), w = 1.28, BOX: RGB = [0.92, 0.93, 0.93], FRAME: RGB = [0.22, 0.23, 0.26];
  s.box(-7, 3.7, 1.25, 4.05, w, BOX);
  s.box(4.3, 7, 0.75, 3.2, w - 0.04, null);
  s.box(6.6, 7.03, 1.9, 3.0, w - 0.14, GLASS, 'tb'); // windscreen
  s.box(5.2, 6.6, 1.9, 2.95, w - 0.01, GLASS, 'tb'); // side windows
  s.box(-6.6, 4.6, 0.75, 1.25, 0.55, FRAME, 'tb'); // chassis
  for (const x of [5.6, 2.9, -4.6, -5.9]) s.box(x - 0.52, x + 0.52, 0, 1.04, w + 0.03, TYRE, 'tb');
  s.quad([7.04, 0.95, -w + 0.15], [7.04, 0.95, w - 0.15], [7.04, 1.25, w - 0.15], [7.04, 1.25, -w + 0.15], [1, 0, 0], HEAD);
  s.quad([-7.02, 1.3, -w + 0.1], [-7.02, 1.3, w - 0.1], [-7.02, 1.55, w - 0.1], [-7.02, 1.55, -w + 0.1], [-1, 0, 0], TAIL);
  return s.tris;
}
export const TRUCK_LOD = [10, 20];

const WHITE: RGB = [0.95, 0.95, 0.94], RED: RGB = [0.82, 0.13, 0.11], BLUE: RGB = [0.13, 0.33, 0.85], BLACK: RGB = [0.09, 0.09, 0.11], STEEL: RGB = [0.72, 0.74, 0.77];

/** A box between two sides (z0..z1), for things that are not down the middle of the vehicle. */
function boxAt(s: Shape, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: RGB): void {
  const b = [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], t = [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]];
  s.quad(t[0], t[1], t[2], t[3], [0, 1, 0], color);
  s.quad(b[1], b[2], t[2], t[1], [1, 0, 0], color);
  s.quad(b[3], b[0], t[0], t[3], [-1, 0, 0], color);
  s.quad(b[0], b[1], t[1], t[0], [0, 0, -1], color);
  s.quad(b[2], b[3], t[3], t[2], [0, 0, 1], color);
}

/** Red and blue lights across a roof at x, from y up. */
function lightBar(s: Shape, x: number, y: number, w: number): void {
  boxAt(s, x - 0.14, x + 0.14, y, y + 0.2, -w, -0.04, RED);
  boxAt(s, x - 0.14, x + 0.14, y, y + 0.2, 0.04, w, BLUE);
}

function lamps(s: Shape, front: number, back: number, y: number, w: number): void {
  s.quad([front, y, -w], [front, y, w], [front, y + 0.25, w], [front, y + 0.25, -w], [1, 0, 0], HEAD);
  s.quad([back, y, -w], [back, y, w], [back, y + 0.25, w], [back, y + 0.25, -w], [-1, 0, 0], TAIL);
}

/** The services' vehicles. Each starts with its main body (ten triangles) and then its cab, for the far-off levels of detail. */
export const SERVICE_LOD = [10, 20];

/** A 9 m rear-loading garbage truck: a painted hopper behind a white cab. */
export function garbageTruckTris(): VTri[] {
  const s = new Shape(), w = 1.25;
  s.box(-4.0, 1.7, 1.0, 3.3, w, null);
  s.box(2.0, 4.5, 0.7, 2.9, w - 0.05, WHITE);
  s.hull(-4.5, -4.0, w, 1.0, -4.5, -4.0, w - 0.1, 2.7, BLACK, BLACK); // the loading hopper at the back
  s.box(4.2, 4.53, 1.7, 2.7, w - 0.16, GLASS, 'tb');
  s.box(2.9, 4.2, 1.7, 2.7, w - 0.02, GLASS, 'tb');
  s.box(-4.2, 4.3, 0.6, 1.0, 0.6, [0.22, 0.23, 0.26], 'tb');
  for (const x of [3.2, -1.9, -3.1]) s.box(x - 0.5, x + 0.5, 0, 1.0, w + 0.03, TYRE, 'tb');
  lamps(s, 4.54, -4.52, 0.95, w - 0.2);
  return s.tris;
}

/** A patrol car: white with black doors, lights on the roof. */
export function policeCarTris(): VTri[] {
  const s = new Shape(), h = 2.45, w = 0.92;
  s.box(-h, h, 0.3, 0.94, w, null);
  s.hull(-1.35, 0.95, w - 0.07, 0.94, -0.9, 0.4, w - 0.24, 1.46, GLASS, null);
  s.box(-0.95, 0.75, 0.34, 0.92, w + 0.02, BLACK, 'tb'); // the doors
  lightBar(s, -0.2, 1.46, 0.5);
  for (const x of [h - 0.95, -h + 0.95]) s.box(x - 0.36, x + 0.36, 0, 0.7, w + 0.05, TYRE, 'tb');
  lamps(s, h + 0.02, -h - 0.02, 0.64, w - 0.12);
  return s.tris;
}

/** A 10 m fire engine: red, a white stripe, a ladder along the roof. */
export function fireEngineTris(): VTri[] {
  const s = new Shape(), w = 1.25;
  s.box(-5, 1.9, 0.9, 3.0, w, null);
  s.box(1.9, 5, 0.7, 2.9, w, null);
  s.box(4.7, 5.03, 1.7, 2.7, w - 0.14, GLASS, 'tb');
  s.box(2.6, 4.7, 1.7, 2.7, w + 0.01, GLASS, 'tb');
  s.box(-5.02, 5.02, 1.25, 1.5, w + 0.02, WHITE, 'tb');
  s.box(-4.7, 1.5, 3.0, 3.28, 0.42, STEEL); // ladder
  for (let x = -4.2; x < 1.4; x += 0.9) s.box(x, x + 0.12, 3.28, 3.34, 0.42, [0.5, 0.52, 0.55], 'b');
  lightBar(s, 3.6, 2.9, 0.9);
  for (const x of [3.6, -2.4, -3.6]) s.box(x - 0.52, x + 0.52, 0, 1.04, w + 0.03, TYRE, 'tb');
  lamps(s, 5.04, -5.02, 0.95, w - 0.2);
  return s.tris;
}

/** An ambulance: a white box body on a van cab, a red stripe down each side. */
export function ambulanceTris(): VTri[] {
  const s = new Shape(), w = 1.08;
  s.box(-3.3, 1.0, 0.75, 2.85, w, null);
  s.box(1.0, 3.3, 0.6, 2.05, w - 0.08, null);
  s.box(2.6, 3.33, 1.35, 1.95, w - 0.2, GLASS, 'tb');
  s.box(1.5, 2.6, 1.35, 1.95, w - 0.06, GLASS, 'tb');
  s.box(-3.32, 1.02, 1.4, 1.72, w + 0.02, RED, 'tb');
  s.box(-1.6, -0.9, 1.95, 2.55, w + 0.03, RED, 'tb'); // the cross, more or less
  lightBar(s, 0.6, 2.85, 0.8);
  for (const x of [2.3, -2.1]) s.box(x - 0.42, x + 0.42, 0, 0.84, w + 0.03, TYRE, 'tb');
  lamps(s, 3.34, -3.32, 0.8, w - 0.2);
  return s.tris;
}

/** A hearse: long, black, glass most of the way back, chrome along the sill. */
export function hearseTris(): VTri[] {
  const s = new Shape(), h = 2.9, w = 0.94;
  s.box(-h, h, 0.3, 0.98, w, null);
  s.hull(-2.75, 1.25, w - 0.06, 0.98, -2.6, 0.7, w - 0.2, 1.62, GLASS, null);
  s.box(-h - 0.01, h + 0.01, 0.9, 0.98, w + 0.02, STEEL, 'tb');
  s.box(-2.55, -1.0, 1.05, 1.5, w - 0.1, [0.82, 0.8, 0.74], 'tb'); // curtains
  for (const x of [h - 0.95, -h + 1.0]) s.box(x - 0.36, x + 0.36, 0, 0.7, w + 0.05, TYRE, 'tb');
  lamps(s, h + 0.02, -h - 0.02, 0.62, w - 0.12);
  return s.tris;
}
