import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Moderation, rotateLog } from '../server/moderation';

const dirs: string[] = [];
const temp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'alog-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const DAY = 86400_000, NOW = Date.UTC(2026, 10, 17);
/** A log of `perDay` edits a day for `days` days up to `now`, each line about `pad` bytes longer than its fields. */
function writeLog(file: string, days: number, perDay: number, pad = 200, now = NOW): void {
  const out: string[] = [];
  for (let d = days; d >= 0; d--) for (let k = 0; k < perDay; k++) out.push(JSON.stringify({ at: now - d * DAY + k, by: 'p', what: 'road', pad: 'x'.repeat(pad) }));
  fs.writeFileSync(file, out.join('\n') + '\n');
}
const ats = (file: string) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => (JSON.parse(l) as { at: number }).at);
const O = { at: 200_000, min: 100_000, max: 500_000, days: 30 };
const quietly = <T>(f: () => T): T => { const log = console.log; console.log = () => {}; try { return f(); } finally { console.log = log; } };

describe('the action log', () => {
  it('is left alone while it is small', () => {
    const f = path.join(temp(), 'actions.log');
    writeLog(f, 60, 5);
    const before = fs.readFileSync(f, 'utf8');
    expect(rotateLog(f, NOW, { ...O, at: 10e6 })).toBe(0);
    expect(fs.readFileSync(f, 'utf8')).toBe(before);
  });

  it('keeps the last 30 days once it is over the size', () => {
    const f = path.join(temp(), 'actions.log');
    writeLog(f, 90, 20); // (about 250 B a line: 450 KB, of which the last 30 days are 155 KB)
    expect(quietly(() => rotateLog(f, NOW, O))).toBeGreaterThan(0);
    const a = ats(f);
    expect(Math.min(...a)).toBeGreaterThanOrEqual(NOW - 30 * DAY);
    expect(a[a.length - 1]).toBe(NOW + 19);
    expect(a.length).toBe(31 * 20);
  });

  it('keeps no less than the minimum, from the end', () => {
    const f = path.join(temp(), 'actions.log');
    writeLog(f, 400, 3); // (the last 30 days are only 23 KB)
    quietly(() => rotateLog(f, NOW, O));
    const size = fs.statSync(f).size;
    expect(size).toBeGreaterThanOrEqual(O.min);
    expect(size).toBeLessThan(O.min + 1000);
    expect(ats(f).at(-1)).toBe(NOW + 2);
  });

  it('goes down to the last week when 30 days are still too big, and never less', () => {
    const f = path.join(temp(), 'actions.log');
    writeLog(f, 40, 200); // (50 KB a day: 30 days are 1.5 MB, over the 500 KB most)
    quietly(() => rotateLog(f, NOW, O));
    const a = ats(f);
    expect(Math.min(...a)).toBeGreaterThanOrEqual(NOW - 7 * DAY);
    expect(Math.min(...a)).toBeLessThan(NOW - 6 * DAY);
  });

  it('keeps a half-written last line, and shortens around one it cannot read', () => {
    const f = path.join(temp(), 'actions.log');
    writeLog(f, 90, 20);
    fs.appendFileSync(f, '{"at":12');
    quietly(() => rotateLog(f, NOW, O));
    const text = fs.readFileSync(f, 'utf8');
    expect(text.endsWith('{"at":12\n')).toBe(true);
  });

  it('is shortened when a city starts, and the week in memory is all there', () => {
    const d = temp(), f = path.join(d, 'actions.log'), now = Date.now();
    writeLog(f, 60, 50, 1000, now); // (3 MB: over the 2 MB at which it is shortened)
    const m = quietly(() => new Moderation(d));
    expect(fs.statSync(f).size).toBeLessThan(2e6);
    expect(Math.min(...ats(f))).toBeGreaterThanOrEqual(now - 30 * DAY - 1000);
    // (the last 7 days, and some or all of the eighth day back's, which lie within milliseconds of the week's start)
    expect(m.actions.length).toBeGreaterThanOrEqual(7 * 50);
    expect(m.actions.length).toBeLessThanOrEqual(8 * 50);
  });
});
