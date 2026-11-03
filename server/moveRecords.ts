/**
 * What a world's folder holds about places, moved along with the world when New York goes to the Earth's scale
 * (src/world/nycScale.ts): the action log, reports and photos. `place` is the migration's own: each point goes where the
 * neighbourhood it stands in went. It reads one folder and writes another. Pictures don't change, so they are linked, not copied:
 * a second name for the same bytes, on a small disk.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { V2 } from '../src/net/geometry';
import type { PhotoMeta } from '../src/online/photos';
import type { Action, Report } from './moderation';

export interface MovedRecords { actions: number; reports: number; photos: number; skipped: number }

/** A log's edits at their new places, as whole metres like the rest of the log. Lines it can't read (a half-written last one) are left out. */
export function moveActions(text: string, place: (p: V2) => V2): { text: string; moved: number; skipped: number } {
  const out: string[] = [];
  let skipped = 0;
  for (const line of text.split('\n')) {
    if (!line) continue;
    try {
      const a = JSON.parse(line) as Action, q = place(a);
      out.push(JSON.stringify({ ...a, x: Math.round(q.x), y: Math.round(q.y) }));
    } catch { skipped++; }
  }
  return { text: out.length ? out.join('\n') + '\n' : '', moved: out.length, skipped };
}

export const moveReports = (reports: Report[], place: (p: V2) => V2): Report[] => reports.map((r) => ({ ...r, ...place(r) }));

/** A photo's pin, the camera and the eye in Street View all go together, so it still looks at what it was taken of. */
export function movePhotos(photos: PhotoMeta[], place: (p: V2) => V2): PhotoMeta[] {
  return photos.map((p) => {
    const pin = place(p), dx = pin.x - p.x, dy = pin.y - p.y;
    return { ...p, ...pin, cam: { ...p.cam, x: p.cam.x + dx, y: p.cam.y + dy, ...(p.cam.street ? { street: { ...p.cam.street, x: p.cam.street.x + dx, y: p.cam.street.y + dy } } : {}) } };
  });
}

/** A log, a line at a time, however long it is: written whole to `to`, or not at all. Returns how many lines moved and were left out. */
export function moveLogFile(from: string, to: string, place: (p: V2) => V2): { moved: number; skipped: number } {
  const fd = fs.openSync(from, 'r'), out = fs.openSync(to + '.tmp', 'w'), buf = Buffer.alloc(1 << 20);
  let rest = '', moved = 0, skipped = 0;
  const lines = (text: string) => { const m = moveActions(text, place); moved += m.moved; skipped += m.skipped; if (m.text) fs.writeSync(out, m.text); };
  try {
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (!n) break;
      const text = rest + buf.toString('latin1', 0, n), end = text.lastIndexOf('\n');
      // (read as bytes and kept as bytes: the log's ids and kinds pass through whole)
      if (end < 0) { rest = text; continue; }
      lines(Buffer.from(text.slice(0, end), 'latin1').toString('utf8'));
      rest = text.slice(end + 1);
    }
    if (rest) lines(Buffer.from(rest, 'latin1').toString('utf8'));
  } finally { fs.closeSync(fd); fs.closeSync(out); }
  fs.renameSync(to + '.tmp', to);
  return { moved, skipped };
}

/** A second name for each file in a folder (a copy, on a disk that can't). */
function linkFolder(from: string, to: string): void {
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(from)) {
    const a = path.join(from, f), b = path.join(to, f);
    if (fs.existsSync(b)) continue;
    try { fs.linkSync(a, b); } catch { fs.copyFileSync(a, b); }
  }
}

/** Copy a world's records to another folder, moved. Whatever isn't there is skipped. Bans stay as they are: they have no place. */
export function moveRecordsTo(from: string, to: string, place: (p: V2) => V2): MovedRecords {
  if (path.resolve(from) === path.resolve(to)) throw new Error('Write the records to another folder: this never changes the ones it reads.');
  fs.mkdirSync(to, { recursive: true });
  const read = (f: string) => { const p = path.join(from, f); return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null; };
  const done: MovedRecords = { actions: 0, reports: 0, photos: 0, skipped: 0 };
  if (fs.existsSync(path.join(from, 'actions.log'))) {
    const m = moveLogFile(path.join(from, 'actions.log'), path.join(to, 'actions.log'), place);
    done.actions = m.moved; done.skipped = m.skipped;
  }
  const mod = read('moderation.json');
  if (mod !== null) {
    const d = JSON.parse(mod) as { reports?: Report[] };
    d.reports = moveReports(d.reports ?? [], place);
    fs.writeFileSync(path.join(to, 'moderation.json'), JSON.stringify(d));
    done.reports = d.reports.length;
  }
  const pics = read('photos.json');
  if (pics !== null) {
    const list = movePhotos(JSON.parse(pics) as PhotoMeta[], place);
    fs.writeFileSync(path.join(to, 'photos.json'), JSON.stringify(list));
    done.photos = list.length;
    if (fs.existsSync(path.join(from, 'photos'))) linkFolder(path.join(from, 'photos'), path.join(to, 'photos'));
  }
  return done;
}
