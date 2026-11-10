/**
 * One look at a message from a browser before anything acts on it: what no real browser sends is turned away whole, so the
 * code past this never meets a number that isn't one, a string a megabyte long or an array of a million things.
 * What a message means is still each handler's to check (a road's points, a pin's name): this is only the shape.
 */

/** The longest string a message may hold (a name, a caption, a note), and the longest of all: a photo's picture, as base64. */
export const MAX_STRING = 2000, MAX_PICTURE = 1_500_000;
/** The most things in one array (a blueprint's pieces, a brush stroke's points), in one message all told, and how deep it may nest. */
export const MAX_ARRAY = 20_000, MAX_NODES = 200_000, MAX_DEPTH = 12;
/** A view's bounds may be numbers that aren't: a tab in the background says so (NaN), and the host takes it as no view at all. */
const VIEW_BOUNDS = new Set(['x0', 'x1', 'y0', 'y1']);

/** Why this message is turned away, or null if its shape is fine. */
export function insane(m: unknown): string | null {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return 'not an object';
  const type = (m as { type?: unknown }).type;
  if (typeof type !== 'string' || type.length > 32) return 'no type';
  // (a command is the one thing that goes deep into the world: it at least says what it is)
  if (type === 'cmd' || type === 'edit') { const cmd = (m as { cmd?: { t?: unknown } }).cmd; if (!cmd || typeof cmd !== 'object' || typeof cmd.t !== 'string') return 'no command'; }
  let nodes = 0;
  const walk = (v: unknown, depth: number, key: string): string | null => {
    if (++nodes > MAX_NODES) return 'too big';
    switch (typeof v) {
      case 'number': return Number.isFinite(v) || (type === 'view' && depth === 1 && VIEW_BOUNDS.has(key)) ? null : `${key} is not a number`;
      case 'string': return v.length <= (type === 'photo' && key === 'jpg' ? MAX_PICTURE : MAX_STRING) ? null : `${key} is too long`;
      case 'boolean': return null;
      case 'object': {
        if (v === null) return null;
        if (depth >= MAX_DEPTH) return 'nested too deep';
        if (Array.isArray(v)) {
          if (v.length > MAX_ARRAY) return `${key} is too long`;
          for (const x of v) { const bad = walk(x, depth + 1, key); if (bad) return bad; }
          return null;
        }
        for (const k in v) {
          if (k.length > 64) return 'a key is too long';
          const bad = walk((v as Record<string, unknown>)[k], depth + 1, k);
          if (bad) return bad;
        }
        return null;
      }
      default: return `${key} is not data`;
    }
  };
  return walk(m, 0, 'message');
}
