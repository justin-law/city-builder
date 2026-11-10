import type { V2 } from '../net/geometry';

/*
 * The figures shown beside a road being drawn: how long it is, which way it heads, and the angle it makes with
 * the roads it starts from and ends on. Pure maths here; tools.ts finds the roads and places the label.
 * The map's +y is north and +x east (yaw 0 is north up), so a bearing is measured from +y, clockwise.
 */

const DEG = 180 / Math.PI;
const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

/** Compass bearing of a direction, in degrees: 0 north, 90 east, 180 south, 270 west (0 to under 360). */
export function bearing(d: V2): number {
  const b = Math.atan2(d.x, d.y) * DEG;
  return b < 0 ? b + 360 : b;
}

/** A bearing as the readout writes it: three digits and the nearest of the eight compass points, "042° NE". */
export function compass(deg: number): string {
  const r = ((Math.round(deg) % 360) + 360) % 360;
  return `${String(r).padStart(3, '0')}° ${POINTS[Math.round(r / 45) % 8]}`;
}

/** The angle between two directions, 0 to 180 degrees: how far one has to turn to go the other's way. */
export function turnAngle(a: V2, b: V2): number {
  const la = Math.hypot(a.x, a.y), lb = Math.hypot(b.x, b.y);
  if (la < 1e-9 || lb < 1e-9) return 0;
  return Math.acos(Math.max(-1, Math.min(1, (a.x * b.x + a.y * b.y) / (la * lb)))) * DEG;
}

/** The angle at which two roads cross, whichever way each was drawn: 0 (alongside) to 90 (square). */
export function crossAngle(a: V2, b: V2): number {
  const t = turnAngle(a, b);
  return t > 90 ? 180 - t : t;
}

/** What the road meets at one of its ends. */
export interface Meet {
  /** The way the road met runs there (any length). */
  dir: V2;
  /** Its kind, as the readout names it: "street", "avenue"... */
  name: string;
  /**
   * The road met ends there and the new one carries it on: `dir` then points out of its open end, and the angle
   * is the turn from it (0, straight on, to 180) rather than a crossing angle.
   */
  carries?: boolean;
}

/**
 * The readout's lines for a road from p0 to p3: its length (along the curve), its heading (start to end, and
 * where a bend turns it, the heading it leaves and the one it ends on), and its angle to the roads at either end.
 * `d0` and `d1` are the road's own direction at its start and its end, both pointing the way it is drawn.
 */
export function readoutLines(len: number, d0: V2, d1: V2, chord: V2, at0: Meet | null, at1: Meet | null): string[] {
  const bent = turnAngle(d0, d1) >= 2;
  const heading = bent ? `${compass(bearing(d0))} → ${compass(bearing(d1))}` : compass(bearing(chord));
  const lines = [`${Math.round(len).toLocaleString()} m${bent ? ' along the bend' : ''} · ${heading}`];
  const meet = (m: Meet, d: V2, end: boolean): string => {
    if (m.carries) {
      const t = Math.round(turnAngle(m.dir, d));
      return t === 0 ? `straight on ${end ? 'into' : 'from'} the ${m.name}` : `turns ${t}° ${end ? 'into' : 'off'} the ${m.name}`;
    }
    return `${end ? 'ends' : 'starts'} ∠ ${Math.round(crossAngle(m.dir, d))}° to the ${m.name}`;
  };
  // (arriving at an open end, carrying it on means heading into it: the turn is measured against its way in)
  const parts = [at0 && meet(at0, d0, false), at1 && meet(at1.carries ? { ...at1, dir: { x: -at1.dir.x, y: -at1.dir.y } } : at1, d1, true)].filter(Boolean) as string[];
  if (parts.length) lines.push(parts.join(' · '));
  return lines;
}
