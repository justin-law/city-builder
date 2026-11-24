/**
 * Pictures of tunnel entrances, one road type per row on a blank map: each a road on the ground, then a tunnel, then
 * the ground again, so it has a portal at both ends. Saved at 1400 x 800 into <out>/tunnel-<label>-<type>-<view>.png.
 *
 *   node --import tsx scripts/capture/tunnel-shots.mts <label> <out dir> [--playwright <path to a node_modules/playwright(-core)>] [--types avenue,street]
 *
 * Starts its own Vite on port 5335. Chrome is the installed one (channel 'chrome').
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const argv = process.argv.slice(2);
const label = argv[0] ?? 'shot';
const out = path.resolve(argv[1] ?? '.');
const pw = argv.includes('--playwright') ? path.resolve(argv[argv.indexOf('--playwright') + 1]) : 'playwright';
const types = argv.includes('--types') ? argv[argv.indexOf('--types') + 1].split(',') : ['street', 'avenue', 'avenue4', 'stroad', 'stroad5', 'highway'];
const { chromium } = createRequire(import.meta.url)(pw) as typeof import('playwright');
fs.mkdirSync(out, { recursive: true });

const server = await createServer({ server: { host: '127.0.0.1', port: 5335, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
page.on('pageerror', (e) => console.log('page error:', e.message));
await page.addInitScript(() => { (globalThis as { __name?: unknown }).__name = (f: unknown) => f; });

await page.goto('http://127.0.0.1:5335/advanced?mode=blank');
await page.waitForFunction(() => !!(window as any).game?.world?.net, null, { timeout: 240_000 });
await page.waitForTimeout(2000);

/** Rows 160 m apart: ground 0..120, tunnel 120..520, ground 520..640 (x), each from a common origin. */
const rows = await page.evaluate((types) => {
  const g = (window as any).game, w = g.world;
  const st = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ p0: a, p1: { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 }, p2: { x: a.x + (2 * (b.x - a.x)) / 3, y: a.y + (2 * (b.y - a.y)) / 3 }, p3: b });
  const o = { x: -320, y: -400 }, said: Record<string, { y: number; segs: number; tunnels: number }> = {};
  types.forEach((name, i) => {
    const type = name.replace(/\d+$/, ''), lanes = /\d$/.test(name) ? +name.slice(-1) : undefined, y = o.y + i * 160;
    const P = (x: number) => ({ x: o.x + x, y });
    const add = (a: number, b: number, level: number) => (lanes ? w.addRoad(st(P(a), P(b)), type, level, 'auto', false, undefined, lanes) : w.addRoad(st(P(a), P(b)), type, level));
    add(0, 120, 0); add(120, 520, -1); add(520, 640, 0);
    const segs = [...w.net.segs.values()].filter((s: any) => Math.abs(w.net.cubic(s).p0.y - y) < 1);
    said[name] = { y, segs: segs.length, tunnels: segs.filter((s: any) => s.tunnel).length };
  });
  w.commit?.();
  g.daylight && (g.daylight.mode = 'day');
  return said;
}, types);
console.log(JSON.stringify(rows));
await page.waitForTimeout(3000);

const DEG = Math.PI / 180;
async function shot(name: string, x: number, y: number, zoom: number, pitch: number, yaw: number): Promise<void> {
  await page.evaluate(([x, y, zoom, pitch, yaw]) => {
    const v = (window as any).game.view;
    v.target = { x, y }; v.zoom = zoom; v.yaw = yaw; v.pitch = pitch; v.updateCamera();
  }, [x, y, zoom, pitch, yaw]);
  await page.waitForTimeout(1500);
  const png = await page.evaluate(() => { const v = (window as any).game.view; v.frame(true); return v.renderer.domElement.toDataURL('image/png') as string; });
  const file = `tunnel-${label}-${name}.png`;
  fs.writeFileSync(path.join(out, file), Buffer.from(png.split(',')[1], 'base64'));
  console.log('saved', file);
}

const ox = -320;
for (const [name, r] of Object.entries(rows)) {
  const px = ox + 120 + 35; // (just inside the west portal's cutting)
  await shot(`${name}-side`, px, r.y, 45, 50 * DEG, 30 * DEG);
  await shot(`${name}-portal`, ox + 115, r.y, 35, 25 * DEG, 270 * DEG); // (down the cutting, into the mouth)
}
await browser.close();
await server.close();
