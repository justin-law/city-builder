/**
 * Pictures of trams on their street track: Model City's tram avenues (a straight, the crossing at the middle) and a
 * line added that turns the corner there, each caught with a tram on it, 1400 x 800, into <out>/tram-tracks-<label>-*.png.
 *
 *   node --import tsx scripts/capture/tram-shots.mts <label> <out dir> [--playwright <path to a node_modules/playwright>]
 *
 * Starts its own Vite on port 5331. Chrome is the installed one (channel 'chrome').
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const argv = process.argv.slice(2);
const label = argv[0] ?? 'shot';
const out = path.resolve(argv[1] ?? '.');
const pw = argv.includes('--playwright') ? path.resolve(argv[argv.indexOf('--playwright') + 1]) : 'playwright';
const { chromium } = createRequire(import.meta.url)(pw) as typeof import('playwright');
fs.mkdirSync(out, { recursive: true });

const server = await createServer({ server: { host: '127.0.0.1', port: 5331, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
page.on('pageerror', (e) => console.log('page error:', e.message));
await page.addInitScript(() => { (globalThis as { __name?: unknown }).__name = (f: unknown) => f; });

await page.goto('http://127.0.0.1:5331/advanced?mode=model');
await page.waitForFunction(() => (window as any).game?.world?.routes?.length > 0 && (window as any).game?.world?.buildings?.size > 50, null, { timeout: 240_000 });
// A tram line that turns the corner at the middle crossing (both ways round), and the trams' places as the worker sends them.
await page.evaluate(() => {
  const g = (window as any).game, o = { x: -1300, y: -2600 }, P = (x: number, y: number) => ({ x: o.x + x, y: o.y + y });
  g.world.addRoute([P(-300, 0), P(0, 300)], 3, true);
  g.world.commit?.();
  (window as any).__trams = [];
  // (ahead of the game's own handler, which hands the buffer back to the worker)
  const own = g.worker.onmessage;
  g.worker.onmessage = (e: MessageEvent) => {
    const m = e.data;
    if (m.type !== 'cars') return own(e);
    const all = new Float32Array(m.buf, 0, m.n * 4), from = m.ends[m.ends.length - 2], to = m.ends[m.ends.length - 1], t: number[][] = [];
    for (let i = from; i < to; i++) if (all[i * 4 + 1] > -100) t.push([all[i * 4], -all[i * 4 + 2], all[i * 4 + 3]]);
    (window as any).__trams = t;
    own(e);
  };
  g.worker.postMessage({ type: 'speed', speed: 3 });
});
await page.waitForTimeout(40000); // (the trams well under way, off from where they start)
await page.evaluate(() => (window as any).game.worker.postMessage({ type: 'speed', speed: 1 }));

const DEG = Math.PI / 180;
/** Wait for a tram within r of (x, y), centre the camera on it, let it come a little further, and save the canvas. */
async function shot(name: string, x: number, y: number, r: number, zoom: number, pitch: number, yaw: number): Promise<void> {
  let at: number[] | null = null;
  for (let k = 0; k < 600 && !at; k++) {
    at = await page.evaluate(([x, y, r]) => ((window as any).__trams as number[][]).find((t) => Math.hypot(t[0] - x, t[1] - y) < r) ?? null, [x, y, r]);
    if (!at) await page.waitForTimeout(200);
  }
  if (!at) { console.log('no tram came near', name); return; }
  await page.evaluate(([x, y, zoom, pitch, yaw]) => {
    const g = (window as any).game, v = g.view;
    g.worker.postMessage({ type: 'speed', speed: 0 });
    v.target = { x, y }; v.zoom = zoom; v.yaw = yaw; v.pitch = pitch; v.updateCamera();
  }, [x, y, zoom, pitch, yaw]);
  await page.waitForTimeout(2500);
  const png = await page.evaluate(() => { const v = (window as any).game.view; v.frame(true); return v.renderer.domElement.toDataURL('image/png') as string; });
  fs.writeFileSync(path.join(out, `tram-tracks-${label}-${name}.png`), Buffer.from(png.split(',')[1], 'base64'));
  console.log('saved', `tram-tracks-${label}-${name}.png`, 'tram at', at.map((v) => v.toFixed(1)).join(', '));
  await page.evaluate(() => (window as any).game.worker.postMessage({ type: 'speed', speed: 1 }));
}

const o = { x: -1300, y: -2600 };
await shot('straight', o.x - 220, o.y, 40, 28, 50 * DEG, 30 * DEG);
await shot('junction', o.x, o.y, 14, 45, 60 * DEG, 30 * DEG);
await shot('turn', o.x - 8, o.y + 8, 14, 30, 75 * DEG, 0);
await browser.close();
await server.close();
