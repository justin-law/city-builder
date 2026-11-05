import { bez, quadToCubic, straight, type Cubic, type V2 } from '../../src/net/geometry';
import type { RoadTypeId } from '../../src/net/roadTypes';
import { waterDepth } from '../../src/world/water';

/**
 * The interchange lab: real-life interchange situations, each set up as the
 * roads a player would have drawn and the picks they would make with the
 * Connect tool. `npm run lab` builds every one and checks it (see check.ts);
 * the game page can build them side by side for a look (see page.ts).
 */
export interface Road { c: Cubic; type: RoadTypeId; level: number; /** Lanes each way, if not the usual number. */ lanes?: number }
export interface Scenario {
  name: string;
  /** What it is in real life, and what the tool ought to make of it. */
  about: string;
  roads(o: V2): Road[];
  picks(o: V2): V2[];
  loops?: boolean;
  scale?: number;
  /** Radius of the circle the movements are counted across (default 700). */
  radius?: number;
  /** The plan is expected to be refused, with a reason matching this. */
  refuse?: RegExp;
  /** Movements that cannot exist here (so are not counted as missing), matched against "from → to". */
  allow?: RegExp;
}

const at = (o: V2, x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
const line = (o: V2, x0: number, y0: number, x1: number, y1: number): Cubic => straight(at(o, x0, y0), at(o, x1, y1));
const bend = (o: V2, a: [number, number], c: [number, number], b: [number, number]): Cubic => quadToCubic(at(o, ...a), at(o, ...c), at(o, ...b));
/** A straight road through the middle at an angle (degrees from east), from -len to +len. */
const through = (o: V2, deg: number, len: number, from = -len): Cubic => {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return line(o, c * from, s * from, c * len, s * len);
};
const along = (o: V2, deg: number, d: number, side = 0): V2 => {
  const a = (deg * Math.PI) / 180;
  return at(o, Math.cos(a) * d + Math.sin(a) * side, Math.sin(a) * d - Math.cos(a) * side);
};
const hw = (c: Cubic, level: number, lanes?: number): Road => ({ c, type: 'highway', level, lanes });
const road = (c: Cubic, level = 0, type: RoadTypeId = 'avenue'): Road => ({ c, type, level });

export const SCENARIOS: Scenario[] = [
  // ------------------------------------------------------------ a highway and a road
  { name: 'diamond', about: 'Diamond: elevated highway over an avenue, square on. Four ramps to two junctions on the avenue.',
    roads: (o) => [hw(through(o, 0, 1200), 1), road(through(o, 90, 800))], picks: (o) => [along(o, 0, -400), along(o, 90, 350)] },
  { name: 'diamond-skew', about: 'Diamond on a road crossing at 50 degrees (most real ones are not square).',
    roads: (o) => [hw(through(o, 0, 1200), 1), road(through(o, 50, 900), 0, 'stroad')], picks: (o) => [along(o, 0, -400), along(o, 50, 350)] },
  { name: 'diamond-road-over', about: 'Diamond with the road on a bridge over a ground-level highway (the usual rural layout).',
    roads: (o) => [hw(through(o, 0, 1200), 0), road(through(o, 90, 800), 1)], picks: (o) => [along(o, 0, -400), along(o, 90, 350)] },
  { name: 'diamond-bends', about: 'Diamond where the highway is on a long bend and the road curves across it.',
    roads: (o) => [hw(bend(o, [-1200, -180], [0, 200], [1200, -180]), 1), road(bend(o, [-250, -800], [120, 0], [-150, 800]))], picks: (o) => [at(o, -500, -22), at(o, -130, -400)] },
  { name: 'road-ends-short', about: 'A road that stops 220 m short of a ground-level highway: carried over it, then a diamond.',
    roads: (o) => [hw(through(o, 0, 1200), 0), road(line(o, 0, -900, 0, -220))], picks: (o) => [along(o, 0, 300), at(o, 0, -500)], allow: /Avenue northbound|→ Avenue southbound$/ },
  { name: 'road-ends-under', about: 'A road that stops short of an elevated highway: carried under it, then a diamond.',
    roads: (o) => [hw(through(o, 0, 1200), 1), road(line(o, 150, -900, 0, -260))], picks: (o) => [along(o, 0, 300), at(o, 100, -650)] },
  { name: 'two-roads', about: 'One highway, two roads across it 600 m apart, picked together: two diamonds that must not tangle.',
    roads: (o) => [hw(through(o, 0, 1500), 1), road(line(o, -300, -800, -300, 800)), road(line(o, 300, -800, 300, 800), 0, 'stroad')], picks: (o) => [at(o, -700, 0), at(o, -300, 400), at(o, 300, -400)], radius: 900 },

  { name: 'parclo', about: 'Partial cloverleaf: the diamond again with loops asked for, so each side gets a loop on-ramp as well.',
    roads: (o) => [hw(through(o, 0, 1200), 1), road(through(o, 90, 800))], picks: (o) => [along(o, 0, -400), along(o, 90, 350)], loops: true },
  { name: 'parclo-skew', about: 'Partial cloverleaf on a stroad crossing at 60 degrees, under a ground-level highway? No: over it.',
    roads: (o) => [hw(through(o, 0, 1200), 0), road(through(o, 60, 900), 1, 'stroad')], picks: (o) => [along(o, 0, -400), along(o, 60, 350)], loops: true },
  { name: 'terminus', about: 'The end of the line: an elevated highway that stops 180 m short of an avenue and comes down to one junction on it.',
    roads: (o) => [hw(line(o, 0, -1200, 0, -180), 1), road(line(o, -800, 0, 800, 0))], picks: (o) => [at(o, 0, -600), at(o, 300, 0)], allow: /Avenue (east|west)bound → Avenue/ },
  { name: 'terminus-skew', about: 'A ground-level highway ending at a stroad it meets at an angle.',
    roads: (o) => [hw(line(o, -500, -1100, -70, -150), 0), road(line(o, -800, 0, 800, 0), 0, 'stroad')], picks: (o) => [at(o, -300, -660), at(o, 300, 0)], allow: /Stroad (east|west)bound → Stroad/ },

  { name: 'alongside', about: 'An avenue running parallel to an elevated highway, 150 m off it: slip ramps to it from both sides, the far side\'s passing under the highway.',
    roads: (o) => [hw(through(o, 0, 1500), 1), road(line(o, -1500, 150, 1500, 150))], picks: (o) => [along(o, 0, -300), at(o, 100, 150)], radius: 900 },
  { name: 'alongside-close', about: 'An avenue only 70 m from an elevated highway (a frontage road).',
    roads: (o) => [hw(through(o, 0, 1500), 1), road(line(o, -1500, -70, 1500, -70))], picks: (o) => [along(o, 0, 300), at(o, 0, -70)], radius: 900 },
  { name: 'alongside-ground', about: 'A stroad 250 m from a ground-level highway: the far side\'s ramps climb over the highway.',
    roads: (o) => [hw(through(o, 0, 1500), 0), road(line(o, -1500, 250, 1500, 250), 0, 'stroad')], picks: (o) => [along(o, 0, -300), at(o, 0, 250)], radius: 1000 },
  { name: 'alongside-converging', about: 'An avenue at 12 degrees to an elevated highway, picked where it is 160 m away (it crosses far off, too shallow for a diamond).',
    roads: (o) => [hw(through(o, 0, 1600), 1), road(through(o, 12, 1600, -1600))].map((r, i) => (i ? { ...r, c: line(o, -1500, 160 - 1500 * Math.tan((12 * Math.PI) / 180) + 0, 1500, 160 + 1500 * Math.tan((12 * Math.PI) / 180)) } : r)), picks: (o) => [along(o, 0, -300), at(o, 0, 160)], radius: 900 },

  // ------------------------------------------------------------ two highways crossing
  { name: 'stack', about: 'Four-level stack: two highways crossing square, every left turn on a flyover.',
    roads: (o) => [hw(through(o, 0, 1300), 1), hw(through(o, 90, 1300), 0)], picks: (o) => [along(o, 0, -500), along(o, 90, -500)] },
  { name: 'stack-60', about: 'Stack where the highways cross at 60 degrees.',
    roads: (o) => [hw(through(o, 0, 1300), 1), hw(through(o, 60, 1300), 0)], picks: (o) => [along(o, 0, -500), along(o, 60, -500)] },
  { name: 'stack-high', about: 'Stack between highways on the first and second levels, with a street grid on the ground beneath.',
    roads: (o) => [hw(through(o, 0, 1300), 2), hw(through(o, 90, 1300), 1), road(line(o, -700, -260, 700, -260), 0, 'street'), road(line(o, 260, -700, 260, 700), 0, 'street')], picks: (o) => [along(o, 0, -500), along(o, 90, -500)], allow: /Street/ },
  { name: 'cloverleaf', about: 'Cloverleaf: two highways crossing square, left turns by loops, no flyovers.',
    roads: (o) => [hw(through(o, 0, 1300), 1), hw(through(o, 90, 1300), 0)], picks: (o) => [along(o, 0, -500), along(o, 90, -500)], loops: true },
  { name: 'cloverleaf-70', about: 'Cloverleaf on highways crossing at 70 degrees.',
    roads: (o) => [hw(through(o, 0, 1300), 1), hw(through(o, 70, 1300), 0)], picks: (o) => [along(o, 0, -500), along(o, 70, -500)], loops: true },
  { name: 'cross-bends', about: 'Two curving highways crossing (a system interchange on real terrain).',
    roads: (o) => [hw(bend(o, [-1300, -250], [0, 250], [1300, -250]), 1), hw(bend(o, [-300, -1300], [300, 0], [-300, 1300]), 0)], picks: (o) => [at(o, -600, -53), at(o, -64, -600)] },
  { name: 'stack-small', about: 'Stack at the smallest size (70%).',
    roads: (o) => [hw(through(o, 0, 1300), 1), hw(through(o, 90, 1300), 0)], picks: (o) => [along(o, 0, -500), along(o, 90, -500)], scale: 0.7 },
  { name: 'stack-large', about: 'Stack at the largest size (160%).',
    roads: (o) => [hw(through(o, 0, 1500), 1), hw(through(o, 90, 1500), 0)], picks: (o) => [along(o, 0, -500), along(o, 90, -500)], scale: 1.6, radius: 950 },

  // ------------------------------------------------------------ three-way
  { name: 'tee', about: 'Directional T: one highway ends at another, both elevated. Two direct ramps, two flyovers.',
    roads: (o) => [hw(through(o, 0, 1300), 1), hw(line(o, 0, -1100, 0, -260), 1)], picks: (o) => [along(o, 0, -500), at(o, 0, -700)] },
  { name: 'tee-ground', about: 'T where the ending highway is on the ground and the through one is elevated.',
    roads: (o) => [hw(through(o, 0, 1300), 1), hw(line(o, 0, -1100, 0, -260), 0)], picks: (o) => [along(o, 0, -500), at(o, 0, -700)] },
  { name: 'tee-60', about: 'T where the ending highway arrives at 60 degrees.',
    roads: (o) => [hw(through(o, 0, 1300), 1), hw(line(o, -480, -1090, -130, -480 + 255), 1)], picks: (o) => [along(o, 0, -500), at(o, -360, -880)] },
  { name: 'wye', about: 'Y: a highway that ends at a shallow angle beside another, like a branch joining a trunk.',
    roads: (o) => [hw(through(o, 0, 1400), 1), hw(line(o, -1300, -620, -260, -150), 1)], picks: (o) => [along(o, 0, 400), at(o, -800, -390)], radius: 900, allow: /eastbound → Highway westbound|westbound → Highway westbound/ },
  { name: 'tee-trumpet', about: 'Trumpet: the T again, asking for loops instead of flyovers.',
    roads: (o) => [hw(through(o, 0, 1300), 1), hw(line(o, 0, -1100, 0, -260), 0)], picks: (o) => [along(o, 0, -500), at(o, 0, -700)], loops: true },

  { name: 'tee-near', about: 'T where the ending highway stops only 170 m short: little room for anything.',
    roads: (o) => [hw(through(o, 0, 1300), 1), hw(line(o, 0, -1100, 0, -170), 1)], picks: (o) => [along(o, 0, -500), at(o, 0, -700)] },
  { name: 'tee-tight', about: 'T where the ending highway stops 110 m short, both at the same height: the flyovers have to start climbing before its end.',
    roads: (o) => [hw(through(o, 0, 1300), 1), hw(line(o, 0, -900, 0, -110), 1)], picks: (o) => [along(o, 0, -500), at(o, 0, -500)] },
  { name: 'tee-short', about: 'T onto a through highway only 450 m long either side (its own ends must not be taken for the junction).',
    roads: (o) => [hw(through(o, 0, 450), 1), hw(line(o, 0, -700, 0, -250), 1)], picks: (o) => [along(o, 0, -200), at(o, 0, -450)], radius: 440 },
  { name: 'tee-far', about: 'T where the ending highway stops 430 m short.',
    roads: (o) => [hw(through(o, 0, 1300), 1), hw(line(o, 0, -1250, 0, -430), 1)], picks: (o) => [along(o, 0, -500), at(o, 0, -800)] },
  { name: 'tee-over', about: 'T where the through highway is on the ground and the one that ends is elevated.',
    roads: (o) => [hw(through(o, 0, 1300), 0), hw(line(o, 0, -1100, 0, -260), 1)], picks: (o) => [along(o, 0, -500), at(o, 0, -700)] },
  { name: 'tee-bend', about: 'T on a bend: the through highway curves, the other arrives on a curve of its own.',
    roads: (o) => [hw(bend(o, [-1300, 150], [0, -150], [1300, 150]), 1), hw(bend(o, [-500, -1200], [-60, -800], [0, -300]), 1)], picks: (o) => [at(o, -600, 22), at(o, -200, -900)] },

  // ------------------------------------------------------------ other widths and heights
  { name: 'stack-wide', about: 'Stack between highways widened to four lanes each way (ramps must still meet the outer lane).',
    roads: (o) => [hw(through(o, 0, 1300), 1, 4), hw(through(o, 90, 1300), 0, 4)], picks: (o) => [along(o, 0, -500), along(o, 90, -500)] },
  { name: 'diamond-narrow', about: 'Diamond on a two-lane highway.',
    roads: (o) => [hw(through(o, 0, 1200), 1, 2), road(through(o, 90, 800))], picks: (o) => [along(o, 0, -400), along(o, 90, 350)] },
  { name: 'cloverleaf-high', about: 'Cloverleaf between highways on the second and first levels.',
    roads: (o) => [hw(through(o, 0, 1300), 2), hw(through(o, 90, 1300), 1)], picks: (o) => [along(o, 0, -500), along(o, 90, -500)], loops: true },
  { name: 'stack-two-apart', about: 'Stack between a ground-level highway and one two levels up.',
    roads: (o) => [hw(through(o, 0, 1300), 2), hw(through(o, 90, 1300), 0)], picks: (o) => [along(o, 0, -500), along(o, 90, -500)] },
  { name: 'cross-35', about: 'Highways crossing at 35 degrees: only the easy turns exist (the sharp ones would be U-turns).',
    roads: (o) => [hw(through(o, 0, 1500), 1), hw(through(o, 35, 1500), 0)], picks: (o) => [along(o, 0, -600), along(o, 35, -600)], radius: 1000, allow: /eastbound → Highway (west|south)bound|(west|south)bound → Highway eastbound|westbound → Highway (east|north)bound|(east|north)bound → Highway westbound|northbound → Highway southbound|southbound → Highway northbound/ },

  // ------------------------------------------------------------ awkward angles (scripts/angle-sweep.mts runs the whole range)
  { name: 'wye-15', about: 'A branch joining a trunk at 15 degrees: both movements, the far one on a flyover across the trunk.',
    roads: (o) => [hw(through(o, 0, 2400), 1), hw(line(o, -1005 - 1063, -260 - 285, -1005, -260), 1)], picks: (o) => [at(o, -1005, 0), at(o, -1005 - 483, -260 - 129)], radius: 1300, allow: /eastbound → Highway westbound|westbound → Highway (east|west)bound|Highway eastbound → Highway (west|south)bound/ },
  { name: 'skew-20-near', about: 'An avenue crossing at 20 degrees, picked right by the crossing: the slip ramps go where it has drawn clear of the highway.',
    roads: (o) => [hw(through(o, 0, 2800), 1), road(through(o, 20, 2100))], picks: (o) => [along(o, 20, 150), along(o, 0, -150)], radius: 1600 },
  { name: 'curves-far', about: 'Two curving highways, each picked 600 m short of where they cross.',
    roads: (o) => [hw(bend(o, [-1800, -350], [0, 350], [1800, -350]), 1), hw(bend(o, [-300, -1240], [300, 260], [-300, 1760]), 0)],
    picks: (o) => [bez(bend(o, [-1800, -350], [0, 350], [1800, -350]), 0.5 - 600 / 3600), bez(bend(o, [-300, -1240], [300, 260], [-300, 1760]), 0.5 - 860 / 3000)], radius: 1000 },
  { name: 'road-ends-30', about: 'An avenue that stops 220 m short of a ground-level highway, arriving at 30 degrees: carried over it, then a diamond.',
    roads: (o) => [hw(through(o, 0, 2200), 0), road(line(o, -381 - 779, -220 - 450, -381, -220))], picks: (o) => [at(o, -381, 0), at(o, -381 - 346, -220 - 200)], radius: 900, allow: /Avenue (north|east)bound|→ Avenue (south|west)bound$/ },

  // ------------------------------------------------------------ odd ones
  { name: 'parallel', about: 'Two highways running side by side 220 m apart (a bypass beside the old road): slip ramps between them.',
    roads: (o) => [hw(through(o, 0, 1700), 1), hw(line(o, -1700, -220, 1700, -220), 1)], picks: (o) => [along(o, 0, -300), at(o, 300, -220)], radius: 1250, allow: /westbound → Highway eastbound|eastbound → Highway westbound/ },
  { name: 'stack-and-road', about: 'A stack with an avenue crossing one of the highways 650 m from it: three picks.',
    roads: (o) => [hw(through(o, 0, 1700), 1), hw(line(o, -350, -1300, -350, 1300), 0), road(line(o, 650, -800, 650, 800))], picks: (o) => [at(o, 200, 0), at(o, -350, 500), at(o, 650, 300)], radius: 1250 },
  { name: 'level-crossing', about: 'Two highways drawn at the same height: there is nothing the tool can do but say so.',
    roads: (o) => [hw(through(o, 0, 1000), 1), hw(through(o, 90, 1000), 1)], picks: (o) => [along(o, 0, -500), along(o, 90, 500)], refuse: /over or under|Nothing fits/ },
];

/** The most central spot on the map with no water within `r` metres (roads over water become bridges, which is not what is being tested). */
export function drySite(r = 1300): V2 {
  let best: V2 = { x: 0, y: 0 }, bd = Infinity;
  for (let gy = -3600; gy <= 3600; gy += 200) for (let gx = -3600; gx <= 3600; gx += 200) {
    if (Math.max(Math.abs(gx), Math.abs(gy)) >= bd) continue;
    let dry = true;
    for (let dx = -r; dx <= r && dry; dx += 100) for (let dy = -r; dy <= r; dy += 100) if (waterDepth(gx + dx, gy + dy) > -4) { dry = false; break; }
    if (dry) { best = { x: gx, y: gy }; bd = Math.max(Math.abs(gx), Math.abs(gy)); }
  }
  return best;
}
