/**
 * Photos in the shared world: a player takes a picture of the map (or of a street, in Street View) and it is pinned
 * where it was taken, for everyone, on the Photos layer. Tapping a pin shows the picture, who took it and when,
 * and goes back to the same view, so a place can be seen as it was even after it has changed.
 *
 * The server keeps the pictures (server/photos.ts); this file is what the browser and the server share.
 */

/** Where the camera was: the map's camera (as in a share link), or a spot on a street in Street View. */
export interface PhotoCamera {
  x: number; y: number; zoom: number; yaw: number; pitch: number;
  /** Taken in Street View: where the eye stood and which way it looked (radians, as streetWalk.ts heading). */
  street?: { x: number; y: number; h: number; pitch: number };
}

export interface PhotoMeta {
  id: string;
  /** Who took it (their id) and their name then. */
  by: string; name: string;
  /** When (ms since 1970). */
  at: number;
  /** Where the pin stands: what the camera looked at. */
  x: number; y: number;
  cam: PhotoCamera;
  caption?: string;
  /** The picture's size in pixels. */
  w: number; h: number;
}

export const PHOTOS = {
  /** The largest picture accepted (bytes of JPEG): a phone screen at 1280 px is about 150-300 KB. */
  maxBytes: 700_000,
  /** The longest side a picture is sent at. */
  maxSide: 1280,
  /** Photos a player may post in a day (a guest fewer). */
  perDay: 12, perDayGuest: 4,
  /** Photos kept per player: the oldest go to make room. */
  keepPerPlayer: 60,
  /** Photos kept in all: the oldest go to make room. */
  keepAll: 5000,
  captionMax: 80,
} as const;

/** Where the server serves a photo's picture. */
export const photoUrl = (id: string): string => `/photos/${id}.jpg`;

/** A photo id as the server makes them (also all a URL may ask for). */
export const PHOTO_ID = /^[a-z0-9]{6,24}$/;

/** A camera sent by a browser, checked and rounded; null if it isn't one. */
export function cleanCamera(c: unknown): PhotoCamera | null {
  if (!c || typeof c !== 'object') return null;
  const o = c as Record<string, unknown>, n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
  const out: PhotoCamera = { x: Math.round(n(o.x)), y: Math.round(n(o.y)), zoom: Math.round(n(o.zoom)), yaw: +n(o.yaw).toFixed(4), pitch: +n(o.pitch).toFixed(4) };
  if (![out.x, out.y, out.zoom, out.yaw, out.pitch].every(Number.isFinite) || out.zoom <= 0) return null;
  const s = o.street as Record<string, unknown> | undefined;
  if (s && typeof s === 'object') {
    const st = { x: +n(s.x).toFixed(1), y: +n(s.y).toFixed(1), h: +n(s.h).toFixed(4), pitch: +n(s.pitch).toFixed(4) };
    if ([st.x, st.y, st.h, st.pitch].every(Number.isFinite)) out.street = st;
  }
  return out;
}
