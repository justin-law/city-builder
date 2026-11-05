/**
 * Angle sweep: the Connect tool on two roads crossing (or meeting) at every
 * angle, at several map orientations, with and without loops. Prints one line
 * per case that is not clean.
 *
 *   node --import tsx scripts/angle-sweep.mts [filter]
 */
import { checkScenario } from './lab/check';
import { drySite, type Road, type Scenario } from './lab/scenarios';
import { bez, quadToCubic, straight, type V2 } from '../src/net/geometry';

export const o = drySite(1500);
const only = process.argv[2];
const R = (deg: number) => (deg * Math.PI) / 180;
const pt = (deg: number, d: number, side = 0): V2 => ({ x: o.x + Math.cos(R(deg)) * d + Math.sin(R(deg)) * side, y: o.y + Math.sin(R(deg)) * d - Math.cos(R(deg)) * side });
const thru = (deg: number, len: number, from = -len) => straight(pt(deg, from), pt(deg, len));
/** A bend through the origin heading `deg` there, bowing `bow` metres sideways at ±len. */
const arc = (deg: number, len: number, bow: number, shift = 0) => quadToCubic(pt(deg, shift - len, bow), pt(deg, shift, -bow), pt(deg, shift + len, bow));
const hw = (c: Road['c'], level: number): Road => ({ c, type: 'highway', level });
const av = (c: Road['c'], level = 0): Road => ({ c, type: 'avenue', level });

/** Smallest angle between the two lines. */
const acute = (t: number) => Math.min(t % 180, 180 - (t % 180));
export const cases: { sc: Scenario; expectMissing: number; tag: string; center?: V2 }[] = [];
const ANG = [10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 110, 120, 130, 135, 140, 145, 150, 155, 160, 165, 170];
const BASE = [0, 37, 200];
const pickOff = Number(process.env.PICK_OFF ?? 0); // where the through highway is picked, from beside the end of the other
for (const base of BASE) for (const th of ANG) for (const loops of [false, true]) {
  const a = acute(th), uturns = a <= 40.5 ? 4 : 0; // two of each road's four turns double back more than 140 degrees
  cases.push({ tag: 'hw-x-hw', expectMissing: uturns, sc: { name: `hwhw b${base} θ${th}${loops ? ' loops' : ''}`, about: '', loops, radius: 1000,
    roads: () => [hw(thru(base, 1800), 1), hw(thru(base + th, 1800), 0)], picks: () => [pt(base, -600), pt(base + th, -600)] } });
  cases.push({ tag: 'hw-x-av', expectMissing: 0, sc: { name: `hwav b${base} θ${th}${loops ? ' loops' : ''}`, about: '', loops, radius: 1600,
    roads: () => [hw(thru(base, 2800), 1), av(thru(base + th, 2100))], picks: () => [pt(base, -500), pt(base + th, 350)] } });
  cases.push({ tag: 'hw0-x-av1', expectMissing: 0, sc: { name: `hw0av1 b${base} θ${th}${loops ? ' loops' : ''}`, about: '', loops, radius: 1600,
    roads: () => [hw(thru(base, 2800), 0), av(thru(base + th, 2100), 1)], picks: () => [pt(base, -500), pt(base + th, 350)] } });
  // A T: the second highway comes in at θ to the first and stops 260 m short of it.
  if (th < 180) cases.push({ tag: 'hw-tee', expectMissing: uturns / 2, center: pt(base, (130 / Math.sin(R(th))) * Math.cos(R(th + 180))), sc: { name: `tee b${base} θ${th}${loops ? ' loops' : ''}`, about: '', loops, radius: 1300,
    roads: () => { const s = 260 / Math.sin(R(th)); return [hw(thru(base, 1800), 1), hw(straight(pt(base + th + 180, s + 1100), pt(base + th + 180, s)), 1)]; },
    picks: () => { const e = 260 / Math.sin(R(th)); return [pt(base, e * Math.cos(R(th + 180)) + pickOff), pt(base + th + 180, e + 500)]; } } });
  // Curvy: the first highway on a bend (bowing 250 m over ±1500) crossed at θ.
  cases.push({ tag: 'curve-x-hw', expectMissing: uturns, sc: { name: `curvehw b${base} θ${th}${loops ? ' loops' : ''}`, about: '', loops, radius: 1000,
    roads: () => [hw(arc(base, 1800, 300), 1), hw(thru(base + th, 1500), 0)], picks: () => [bez(arc(base, 1800, 300), 0.5 - 600 / 3600), pt(base + th, -600)] } });
  cases.push({ tag: 'curve-x-av', expectMissing: 0, sc: { name: `curveav b${base} θ${th}${loops ? ' loops' : ''}`, about: '', loops, radius: 1600,
    roads: () => [hw(arc(base, 2800, 450), 1), av(thru(base + th, 2100))], picks: () => [bez(arc(base, 2800, 450), 0.5 - 500 / 5600), pt(base + th, 350)] } });
}


// ---- harder: where the player clicks, both highways curved, roads that end at the other at an angle
for (const base of [0, 137]) for (const th of ANG) {
  const a = acute(th), uturns = a <= 40.5 ? 4 : 0;
  for (const d of [150, 680]) {
    cases.push({ tag: 'pick-near-far', expectMissing: uturns, sc: { name: `pick${d} hwhw b${base} θ${th}`, about: '', radius: 1000,
      roads: () => [hw(thru(base, 1800), 1), hw(thru(base + th, 1500), 0)], picks: () => [pt(base, d), pt(base + th, -d)] } });
    cases.push({ tag: 'pick-near-far', expectMissing: 0, sc: { name: `pick${d} hwav b${base} θ${th}`, about: '', radius: 1600,
      roads: () => [hw(thru(base, 2800), 1), av(thru(base + th, 2100))], picks: () => [pt(base + th, d), pt(base, -d)] } });
  }
  cases.push({ tag: 'both-curved', expectMissing: uturns, sc: { name: `bothcurve b${base} θ${th}`, about: '', radius: 1000,
    roads: () => [hw(arc(base, 1800, 350), 1), hw(arc(base + th, 1500, -300, 260), 0)], picks: () => [bez(arc(base, 1800, 350), 0.5 - 600 / 3600), bez(arc(base + th, 1500, -300, 260), 0.5 - 860 / 3000)] } });
  cases.push({ tag: 'both-curved', expectMissing: uturns, sc: { name: `bothcurve loops b${base} θ${th}`, about: '', radius: 1000, loops: true,
    roads: () => [hw(arc(base, 1800, 350), 1), hw(arc(base + th, 1500, -300, 260), 0)], picks: () => [bez(arc(base, 1800, 350), 0.5 - 600 / 3600), bez(arc(base + th, 1500, -300, 260), 0.5 - 860 / 3000)] } });
  // An avenue that stops 220 m short of a highway, arriving at θ: carried across, then a diamond.
  const e = 220 / Math.sin(R(th));
  cases.push({ tag: 'av-ends-short', expectMissing: -1, center: pt(base, e * Math.cos(R(th + 180)) * 0.5), sc: { name: `avshort b${base} θ${th}`, about: '', radius: 900,
    roads: () => [hw(thru(base, 2200), 0), av(straight(pt(base + th + 180, e + 900), pt(base + th + 180, e)))], picks: () => [pt(base, e * Math.cos(R(th + 180))), pt(base + th + 180, e + 400)] } });
  // A highway that stops 180 m short of an avenue, arriving at θ (the end of the line).
  const f = 180 / Math.sin(R(th));
  cases.push({ tag: 'terminus', expectMissing: -1, center: pt(base, f * Math.cos(R(th + 180)) * 0.5), sc: { name: `terminus b${base} θ${th}`, about: '', radius: 900,
    roads: () => [av(thru(base, 2200)), hw(straight(pt(base + th + 180, f + 1100), pt(base + th + 180, f)), 1)], picks: () => [pt(base, f * Math.cos(R(th + 180))), pt(base + th + 180, f + 500)] } });
  // A curved highway ending at a straight one (a T on a bend).
  const g = 260 / Math.sin(R(th));
  cases.push({ tag: 'curved-tee', expectMissing: uturns / 2, center: pt(base, (130 / Math.sin(R(th))) * Math.cos(R(th + 180))), sc: { name: `curvedtee b${base} θ${th}`, about: '', radius: 1300,
    roads: () => { const A = pt(base + th + 180, g + 1100, 250), B = pt(base + th + 180, g + 550, -120), C = pt(base + th + 180, g); return [hw(thru(base, 2400), 1), hw(quadToCubic(A, B, C), 1)]; },
    picks: () => [pt(base, g * Math.cos(R(th + 180))), bez(quadToCubic(pt(base + th + 180, g + 1100, 250), pt(base + th + 180, g + 550, -120), pt(base + th + 180, g)), 0.5)] } });
}

if (process.argv[1]?.endsWith('angle-sweep.mts')) run();
function run() {
const counts = new Map<string, { n: number; bad: number }>();
for (const { sc, expectMissing, tag, center } of cases) {
  if (only && !sc.name.includes(only)) continue;
  const r = checkScenario(sc, center ?? o);
  const c = counts.get(tag) ?? { n: 0, bad: 0 }; c.n++;
  const mv = String(r.info.movements ?? '');
  const [got, tot] = mv.split('/').map(Number);
  const missing = Number.isFinite(got) ? tot - got : NaN;
  const probs = r.problems.filter((p) => !p.startsWith('cannot drive') && !p.startsWith('...and'));
  const bad = probs.length > 0 || !(missing <= Math.max(0, expectMissing));
  if (bad) { c.bad++; console.log(`FAIL ${sc.name.padEnd(26)} mv ${mv} (expect ≤${expectMissing} missing)  ${r.problems.join(' | ')}`); }
  counts.set(tag, c);
}
for (const [k, v] of counts) console.log(`${k.padEnd(12)} ${v.n - v.bad}/${v.n} clean`);
}
