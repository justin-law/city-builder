import type { V2 } from '../net/geometry';

/**
 * Places on Earth, and the flat metres a map is played in. A map has an origin (a latitude and longitude); round it
 * the ground is laid flat by an azimuthal equidistant projection on a sphere: every point keeps its true distance and
 * bearing from the origin, and distances between other points are out by a few parts in a million at 50 km.
 *
 * Plain 64-bit numbers throughout: degrees here, and only small metres (which 32-bit floats can hold) leave.
 * The sphere is what the globe is drawn on, so the two agree; the real ellipsoid differs by up to half a percent
 * on a surveyor's tape, which nothing in the game can tell.
 *
 * New York does not use this yet: nyc.ts has its own fromLonLat, and its coastline stays where that puts it.
 */
export interface LatLon { lat: number; lon: number }

/** The sphere with the WGS84 ellipsoid's mean radius, in metres. */
export const EARTH_RADIUS = 6371008.8;

const RAD = Math.PI / 180;
/** Longitude brought back to -180..180. */
const wrapLon = (lon: number) => lon - 360 * Math.round(lon / 360);

/** How far apart two places are along the ground, in metres. */
export function greatCircle(a: LatLon, b: LatLon): number {
  const dLat = (b.lat - a.lat) * RAD, dLon = wrapLon(b.lon - a.lon) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * A place as flat metres from `origin` (x east, y north). `scale` is the map's metres to a real metre: 1 on the globe,
 * 0.8 on New York.
 */
export function toLocal(origin: LatLon, p: LatLon, scale = 1): V2 {
  const dLon = wrapLon(p.lon - origin.lon) * RAD;
  const sin0 = Math.sin(origin.lat * RAD), cos0 = Math.cos(origin.lat * RAD), sin1 = Math.sin(p.lat * RAD), cos1 = Math.cos(p.lat * RAD);
  // (the angle across the Earth by the haversine, which stays exact for short distances where the cosine rule does not)
  const dLat = (p.lat - origin.lat) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + cos0 * cos1 * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  if (c < 1e-12) return { x: 0, y: 0 };
  const k = (EARTH_RADIUS * scale * c) / Math.sin(c);
  return { x: k * cos1 * Math.sin(dLon), y: k * (cos0 * sin1 - sin0 * cos1 * Math.cos(dLon)) };
}

/** And back: flat metres from `origin` as a place on Earth. */
export function fromLocal(origin: LatLon, p: V2, scale = 1): LatLon {
  const x = p.x / (EARTH_RADIUS * scale), y = p.y / (EARTH_RADIUS * scale), c = Math.hypot(x, y);
  if (c < 1e-12) return { lat: origin.lat, lon: origin.lon };
  const sin0 = Math.sin(origin.lat * RAD), cos0 = Math.cos(origin.lat * RAD), sinC = Math.sin(c), cosC = Math.cos(c);
  const lat = Math.atan2(cosC * sin0 + (y * sinC * cos0) / c, Math.hypot(cosC * cos0 - (y * sinC * sin0) / c, (x * sinC) / c));
  const lon = origin.lon * RAD + Math.atan2(x * sinC, c * cos0 * cosC - y * sin0 * sinC);
  return { lat: lat / RAD, lon: wrapLon(lon / RAD) };
}
