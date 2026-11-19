import { afterAll, describe, expect, it } from 'vitest';
import { BOOT_WAIT_MS, PlaneConnection } from '../src/online/planeConnection';
import type { FromServer } from '../src/online/protocol';
import { setMap } from '../src/world/maps';
import { cellAt, cellId, placement, windowAt, windowToPlane } from '../src/world/plane';

/**
 * The loading screen waits for the city under the camera to send its world. A city that was asleep loads its save and gets
 * its simulation going first (Jeorjiya took over three minutes on 2026-11-19): past a short wait, the land comes up without
 * it, and its roads and buildings follow when they come.
 */
function plane(state: 'built' | 'surveyed', arrived: boolean, welcomedAgo: number) {
  const win = windowAt({ x: 0, y: 0 }), c = cellAt(windowToPlane(win, { x: 0, y: 0 })), said: FromServer[] = [];
  const link = { cell: c, id: cellId(c), slot: 1, m: placement(c, win), state, arrived, leftAt: 0 };
  const p = Object.create(PlaneConnection.prototype) as Record<string, unknown>;
  Object.assign(p, {
    links: new Map([[link.id, link]]), window: win, welcomed: true, booted: false, bootWait: 0, welcomedAt: performance.now() - welcomedAgo, lastView: null, startAt: { x: 0, y: 0 },
    on: { message: (m: FromServer) => said.push(m), vehicles: () => {}, status: () => {} },
    // (what booting does with the cells' worlds: only whether it happened matters here)
    sendStamps: () => {}, noteStamps: () => {}, composeWorld: () => said.push({ type: 'world', full: true, netVersion: 1, add: [], remove: [], routes: [] }), allPhotos: () => [],
  });
  const boot = () => (p as unknown as { tryBoot(): void }).tryBoot();
  const done = () => { if (p.bootWait) clearTimeout(p.bootWait as ReturnType<typeof setTimeout>); };
  return { p, boot, said, done };
}

describe('the loading screen and a city waking up', () => {
  afterAll(() => { setMap('region'); });

  it('waits a little for the city under the camera to send its world', () => {
    const t = plane('built', false, 0);
    t.boot();
    expect(t.p.booted).toBe(false);
    expect(t.p.bootWait).not.toBe(0); // (and looks again when the wait is up)
    t.done();
  });

  it('shows the land without it once the wait is up, and says the city is waking', () => {
    const t = plane('built', false, BOOT_WAIT_MS + 10);
    t.boot();
    expect(t.p.booted).toBe(true);
    expect(t.said.some((m) => m.type === 'world')).toBe(true);
    expect(t.said.some((m) => m.type === 'result' && /waking up/.test(m.text))).toBe(true);
    t.done();
  });

  it('goes straight in when the city has sent its world, or there is no city there', () => {
    for (const t of [plane('built', true, 0), plane('surveyed', false, 0)]) {
      t.boot();
      expect(t.p.booted).toBe(true);
      expect(t.said.some((m) => m.type === 'result')).toBe(false);
      t.done();
    }
  });

  it('looks again by itself when the wait is up', async () => {
    const t = plane('built', false, BOOT_WAIT_MS - 40);
    t.boot();
    expect(t.p.booted).toBe(false);
    await new Promise((r) => setTimeout(r, 200));
    expect(t.p.booted).toBe(true);
    t.done();
  });
});
