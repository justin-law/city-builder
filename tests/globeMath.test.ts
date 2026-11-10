import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dot, ease, fitAlt, carriedHeading, flyMs, flyPose, fromSphere, keptOffPole, MAX_LAT, nearestTurn, screenUp, turnBetween, turnedAbout, onNearSide, pickTarget, radPerPixel, slerp, toSphere, type Pose, type Vec3 } from '../src/globe/globeMath';
import { cityHref, loadCities, parseCities } from '../src/globe/cityIndex';
import { greatCircle, EARTH_RADIUS } from '../src/world/geo';

const NY = { lat: 40.7, lon: -73.97 }, TOKYO = { lat: 35.68, lon: 139.77 }, LONDON = { lat: 51.507, lon: -0.128 };
const len = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);
const angle = (a: Vec3, b: Vec3) => Math.acos(Math.max(-1, Math.min(1, dot(a, b))));

describe('places on the sphere', () => {
  it('puts the corners of an equirectangular picture where three.js wraps them', () => {
    // (SphereGeometry: x = -cos(phi) sin(theta), y = cos(theta), z = sin(phi) sin(theta), with phi = 2 pi u and theta = pi v)
    for (const [u, v] of [[0.1, 0.3], [0.5, 0.5], [0.75, 0.2], [0.93, 0.8]]) {
      const phi = u * 2 * Math.PI, theta = v * Math.PI;
      const three = [-Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta)];
      const mine = toSphere({ lat: 90 - v * 180, lon: u * 360 - 180 });
      mine.forEach((c, i) => expect(c).toBeCloseTo(three[i], 9));
    }
  });

  it('comes back to the same place', () => {
    for (const p of [NY, TOKYO, LONDON, { lat: -33.87, lon: 151.21 }, { lat: 0, lon: 179.9 }, { lat: 0, lon: -179.9 }]) {
      const q = fromSphere(toSphere(p));
      expect(q.lat).toBeCloseTo(p.lat, 9);
      expect(q.lon).toBeCloseTo(p.lon, 9);
    }
  });

  it('agrees with geo.ts on how far apart places are', () => {
    expect(angle(toSphere(NY), toSphere(TOKYO)) * EARTH_RADIUS).toBeCloseTo(greatCircle(NY, TOKYO), -1);
  });

  it('has east on the right of a camera looking down at the Earth with north up', () => {
    const at = toSphere({ lat: 0, lon: 0 }), east = toSphere({ lat: 0, lon: 10 });
    // The camera looks along -at with y up, so screen right is look x up.
    const look: Vec3 = [-at[0], -at[1], -at[2]], up: Vec3 = [0, 1, 0];
    const right: Vec3 = [look[1] * up[2] - look[2] * up[1], look[2] * up[0] - look[0] * up[2], look[0] * up[1] - look[1] * up[0]];
    expect(dot(east, right)).toBeGreaterThan(0);
  });

  it('knows the far side, and the horizon moves with the height', () => {
    const cam = toSphere(NY);
    expect(onNearSide(toSphere(NY), cam, 2)).toBe(true);
    expect(onNearSide(toSphere({ lat: -40.7, lon: 106.03 }), cam, 2)).toBe(false); // (the opposite point)
    // 70 degrees away is over the horizon from low down, in view from high up.
    const p: Vec3 = slerp(cam, toSphere(TOKYO), 70 / ((angle(cam, toSphere(TOKYO)) * 180) / Math.PI));
    expect(onNearSide(p, cam, 0.3)).toBe(false);
    expect(onNearSide(p, cam, 3)).toBe(true);
  });
});

describe('the great circle', () => {
  const a = toSphere(NY), b = toSphere(TOKYO);

  it('runs from one end to the other on the unit sphere, at an even rate', () => {
    expect(slerp(a, b, 0)[0]).toBeCloseTo(a[0], 9);
    expect(slerp(a, b, 1)[2]).toBeCloseTo(b[2], 9);
    const whole = angle(a, b);
    for (let t = 0.1; t < 1; t += 0.1) {
      const p = slerp(a, b, t);
      expect(len(p)).toBeCloseTo(1, 9);
      expect(angle(a, p)).toBeCloseTo(whole * t, 6);
    }
  });

  it('stays in the plane of the two ends', () => {
    const n: Vec3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    for (let t = 0; t <= 1; t += 0.05) expect(dot(n, slerp(a, b, t))).toBeCloseTo(0, 9);
  });

  it('copes with the same place and with exact opposites', () => {
    expect(slerp(a, a, 0.5)).toEqual(a);
    const anti: Vec3 = [-a[0], -a[1], -a[2]], mid = slerp(a, anti, 0.5);
    expect(len(mid)).toBeCloseTo(1, 9);
    expect(dot(mid, a)).toBeCloseTo(0, 9);
    expect(mid.every(Number.isFinite)).toBe(true);
    const pole: Vec3 = [0, 1, 0], q = slerp(pole, [0, -1, 0], 0.5);
    expect(q.every(Number.isFinite)).toBe(true);
    expect(len(q)).toBeCloseTo(1, 9);
  });

  it('eases with no jolt: 0 to 1, monotonic, flat at both ends', () => {
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(-3)).toBe(0);
    expect(ease(3)).toBe(1);
    expect(ease(0.5)).toBeCloseTo(0.5, 9);
    for (let t = 0; t < 1; t += 0.01) expect(ease(t + 0.01)).toBeGreaterThanOrEqual(ease(t));
    expect(ease(0.01)).toBeLessThan(1e-4);
  });
});

describe('the flight', () => {
  const overview: Pose = { dir: toSphere(LONDON), alt: 2.4 }, hover: Pose = { dir: toSphere(NY), alt: 0.3 };

  it('starts and ends exactly where it should', () => {
    const s = flyPose(overview, hover, 0), e = flyPose(overview, hover, 1);
    expect(s.alt).toBeCloseTo(2.4, 9);
    s.dir.forEach((c, i) => expect(c).toBeCloseTo(overview.dir[i], 9));
    expect(e.alt).toBeCloseTo(0.3, 9);
    e.dir.forEach((c, i) => expect(c).toBeCloseTo(hover.dir[i], 9));
  });

  it('closes on the target without ever turning back, and only comes down from high up', () => {
    let lastAngle = Infinity, lastAlt = Infinity;
    for (let t = 0; t <= 1; t += 0.02) {
      const p = flyPose(overview, hover, t), g = angle(p.dir, hover.dir);
      expect(len(p.dir)).toBeCloseTo(1, 9);
      expect(g).toBeLessThanOrEqual(lastAngle + 1e-9);
      expect(p.alt).toBeLessThanOrEqual(lastAlt + 1e-9);
      lastAngle = g;
      lastAlt = p.alt;
    }
  });

  it('is over the place before it is down', () => {
    const p = flyPose(overview, hover, 0.75);
    expect(angle(p.dir, hover.dir)).toBeLessThan(1e-6);
    expect(p.alt).toBeGreaterThan(0.3 * 1.2);
  });

  it('climbs for a long hop that starts low, and comes back down', () => {
    const near: Pose = { dir: toSphere(NY), alt: 0.3 }, far: Pose = { dir: toSphere(TOKYO), alt: 0.3 };
    expect(flyPose(near, far, 0.5).alt).toBeGreaterThan(1);
    expect(flyPose(near, far, 1).alt).toBeCloseTo(0.3, 9);
  });

  it('takes longer the further it goes', () => {
    expect(flyMs(hover, { dir: toSphere(TOKYO), alt: 0.3 })).toBeGreaterThan(flyMs(hover, { dir: toSphere(LONDON), alt: 0.3 }));
    expect(flyMs(overview, hover)).toBeLessThan(3500);
  });
});

describe('the screen', () => {
  it('fits the whole Earth on any shape of screen', () => {
    for (const aspect of [0.46, 1, 2]) {
      const fov = 40, d = 1 + fitAlt(fov, aspect, 0.8);
      const half = (fov * Math.PI) / 360, narrow = aspect < 1 ? Math.atan(Math.tan(half) * aspect) : half;
      // (the disc's edge is the tangent from the camera: its angle off the middle must fit inside the narrow side)
      expect(Math.asin(1 / d)).toBeLessThan(narrow);
      expect(Math.tan(Math.asin(1 / d)) / Math.tan(narrow)).toBeCloseTo(0.8, 6);
    }
  });

  it('moves the ground with the finger: less per pixel the lower the camera', () => {
    expect(radPerPixel(0.3, 40, 800)).toBeLessThan(radPerPixel(2, 40, 800));
    expect(radPerPixel(1, 40, 800) * 800).toBeCloseTo(2 * Math.tan((20 * Math.PI) / 180), 9);
  });

  it('picks the nearest dot in reach, ignores the far side, and counts a tap on a name', () => {
    const dots = [{ x: 100, y: 100, labelW: 60 }, null, { x: 130, y: 100 }];
    expect(pickTarget(dots, 104, 100, 30)).toBe(0);
    expect(pickTarget(dots, 128, 100, 30)).toBe(2);
    expect(pickTarget(dots, 300, 300, 30)).toBe(-1);
    expect(pickTarget([{ x: 100, y: 100, labelW: 80 }], 170, 104, 18)).toBe(0); // (well along the name, past the dot's reach)
    expect(pickTarget([{ x: 100, y: 100 }], 170, 104, 18)).toBe(-1);
    // Towns next door, from far out: the biggest, whose name is the one showing, and not whichever is a pixel nearer.
    expect(pickTarget([{ x: 100, y: 100, labelW: 80 }, { x: 101, y: 100 }, { x: 100, y: 101 }], 125, 104, 34)).toBe(0);
  });
});

describe('the list of cities', () => {
  const reply = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
  const quiet = vi.spyOn(console, 'warn');
  beforeEach(() => { quiet.mockImplementation(() => {}); });

  it('turns /api/cities into dots', async () => {
    const list = await loadCities('', reply([{ id: 'nyc', name: 'New York', lon: -73.97, lat: 40.7 }, { id: 'london', name: 'London', lon: -0.128, lat: 51.507 }]));
    expect(list.problem).toBeUndefined();
    expect(list.cities).toEqual([{ id: 'nyc', name: 'New York', at: { lat: 40.7, lon: -73.97 } }, { id: 'london', name: 'London', at: { lat: 51.507, lon: -0.128 } }]);
  });

  it('asks the server it is given, or this page', async () => {
    const asked: string[] = [];
    const get = (async (u: string) => { asked.push(u); return new Response('[]'); }) as typeof fetch;
    await loadCities('', get);
    await loadCities('http://localhost:8787', get);
    expect(asked).toEqual(['/api/cities', 'http://localhost:8787/api/cities']);
  });

  it('says so when there are none', async () => {
    const list = await loadCities('', reply([]));
    expect(list.cities).toEqual([]);
    expect(list.problem).toBeTruthy();
  });

  it('says so when the list cannot be had, and does not throw', async () => {
    for (const get of [reply({}, 500), (async () => new Response('<html>')) as typeof fetch, (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch]) {
      const list = await loadCities('', get);
      expect(list.cities).toEqual([]);
      expect(list.problem).toBeTruthy();
    }
  });

  it('skips what is not a city', () => {
    expect(parseCities({ error: 'no' })).toEqual([]);
    expect(parseCities([null, 3, { id: 'a' }, { id: 'b', name: 'B', lat: 95, lon: 0 }, { id: 'c', name: 'C', lat: '1', lon: 0 }, { id: 'd', name: 'D', lat: 1, lon: 2 }])).toEqual([{ id: 'd', name: 'D', at: { lat: 1, lon: 2 } }]);
  });

  it('makes a city\'s address from the page\'s, keeping how the page connects', () => {
    expect(new URL(cityHref('https://x.io/?shard=nyc&globe', 'london')).search).toBe('?shard=london&globe=land');
    expect(cityHref('https://x.io/', 'sao')).toBe('https://x.io/?shard=sao&globe=land');
    expect(new URL(cityHref('http://h/?server=ws%3A%2F%2Fh%3A8787&name=Ann', 'a')).searchParams.get('server')).toBe('ws://h:8787');
    expect(new URL(cityHref('https://x.io/@1200,-340,16z', 'a')).pathname).toBe('/'); // (that spot is in the city being left)
  });
});

describe('nearestTurn', () => {
  it('unwinds a heading the short way round, however many turns it has wound up', () => {
    const t = Math.PI * 2;
    expect(nearestTurn(0)).toBe(0);
    expect(nearestTurn(0.3)).toBeCloseTo(0.3, 12);
    expect(nearestTurn(-(t - 0.1))).toBeCloseTo(0.1, 12); // (a map turned just short of a full turn is nearly north up)
    expect(nearestTurn(t - 0.1)).toBeCloseTo(-0.1, 12);
    expect(nearestTurn(3 * t + 0.2)).toBeCloseTo(0.2, 12);
    expect(nearestTurn(-5 * t - 0.2)).toBeCloseTo(-0.2, 12);
    for (let a = -40; a <= 40; a += 0.37) expect(Math.abs(nearestTurn(a))).toBeLessThanOrEqual(Math.PI + 1e-12);
  });
});

describe('round the poles', () => {
  const near = (a: { lat: number; lon: number }) => toSphere(a);
  it('stops a drag over the pole at the limit on the near side, not round the far side', () => {
    const from = near({ lat: 84, lon: 10 }), over = near({ lat: 86, lon: 190 }), r = keptOffPole(from, over), p = fromSphere(r.dir);
    expect(r.limited).toBe(true);
    expect(p.lat).toBeCloseTo(MAX_LAT, 3);
    expect(Math.abs(p.lon - 10)).toBeLessThan(1);
  });
  it('slides round the pole against the limit, and leaves anything short of it alone', () => {
    const r = keptOffPole(near({ lat: 85, lon: 0 }), near({ lat: 86, lon: 20 }));
    expect(r.limited).toBe(true);
    expect(fromSphere(r.dir).lat).toBeCloseTo(MAX_LAT, 6);
    expect(fromSphere(r.dir).lon).toBeCloseTo(20, 6);
    const free = near({ lat: 80, lon: 33 });
    expect(keptOffPole(near({ lat: 79, lon: 30 }), free)).toEqual({ dir: free, limited: false });
    expect(fromSphere(keptOffPole(near({ lat: -84, lon: 0 }), near({ lat: -89, lon: 170 })).dir).lat).toBeCloseTo(-MAX_LAT, 3);
  });
  it('keeps the screen from spinning as the middle goes round near a pole', () => {
    // (round the 84th parallel: north-up would turn the picture a whole turn; carried, what is up on screen hardly moves)
    let h = 0, at = near({ lat: 84, lon: 0 });
    const up0 = screenUp(at, h), steps = 360;
    let turned = 0;
    for (let i = 1; i <= steps; i++) {
      const next = near({ lat: 84, lon: (i * 360) / steps }), was = screenUp(at, h);
      h = carriedHeading(at, next, h);
      const now = screenUp(next, h), t = turnBetween(at, next), carried = turnedAbout(was, t.axis, t.angle);
      const l = Math.hypot(...now) * Math.hypot(...carried);
      turned = Math.max(turned, Math.acos(Math.min(1, dot(now, carried) / l)));
      at = next;
    }
    expect(turned).toBeLessThan(1e-6);
    expect(Math.hypot(...up0)).toBeGreaterThan(0);
  });
  it('leaves north up away from the poles', () => {
    expect(carriedHeading(near({ lat: 40, lon: 0 }), near({ lat: 42, lon: 30 }), 0.25)).toBe(0.25);
  });
});
