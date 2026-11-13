/**
 * Before-and-after pictures of the ground between buildings (docs/ART_STYLE.md, "The ground"): a dense block of Manhattan, a suburb of The
 * Region, and the same suburb and town in a hot desert's colours (Phoenix: the desert ground and dry-climate yards, forced, since a single-player
 * map has no place on Earth). Each from straight above and at three quarters, 1400 x 800, into data/terrain-out/screens/phase0/<label>-*.png.
 *
 *   node --import tsx scripts/capture/ground-shots.mts <label> [--playwright <path to a node_modules/playwright>]
 *
 * Starts its own Vite on port 5321. Chrome is the installed one (channel 'chrome'). Playwright isn't one of the game's dependencies:
 * npm install --no-save playwright, or point --playwright at another checkout's.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const argv = process.argv.slice(2);
const label = argv[0] ?? 'shot';
const pw = argv.includes('--playwright') ? path.resolve(argv[argv.indexOf('--playwright') + 1]) : 'playwright';
const { chromium } = createRequire(import.meta.url)(pw) as typeof import('playwright');
const out = path.resolve('data/terrain-out/screens/phase0');
fs.mkdirSync(out, { recursive: true });

const server = await createServer({ server: { host: '127.0.0.1', port: 5321, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
page.on('pageerror', (e) => console.log('page error:', e.message));
(globalThis as { __name?: unknown }).__name ??= (f: unknown) => f;
await page.addInitScript(() => { (globalThis as { __name?: unknown }).__name = (f: unknown) => f; });

const DEG = Math.PI / 180;
async function open(url: string): Promise<void> {
  await page.goto(`http://127.0.0.1:5321${url}`);
  await page.waitForFunction(() => (window as any).game?.world?.buildings?.size > 50, null, { timeout: 240_000 });
  await page.waitForTimeout(4000);
}
/** Point the camera and let the chunks build (full detail at street zoom), then save the canvas. */
async function shot(name: string, x: number, y: number, zoom: number, pitch: number, yaw = 45 * DEG): Promise<void> {
  await page.evaluate(([x, y, zoom, pitch, yaw]) => {
    const g = (window as any).game, v = g.view;
    v.target = { x, y }; v.zoom = zoom; v.yaw = yaw; v.pitch = pitch; v.updateCamera();
  }, [x, y, zoom, pitch, yaw]);
  await page.waitForTimeout(6000); // (the frame loop builds the chunks in view: plain boxes, then full detail)
  const png = await page.evaluate(() => { const v = (window as any).game.view; v.frame(true); return v.renderer.domElement.toDataURL('image/png') as string; });
  fs.writeFileSync(path.join(out, `${label}-${name}.png`), Buffer.from(png.split(',')[1], 'base64'));
  console.log('saved', `${label}-${name}.png`);
}
/** The middle of the 160 m square with the most lots of these kinds. */
const densest = (kinds: string[]) => page.evaluate((kinds) => {
  const n = new Map<string, { c: number; x: number; y: number }>();
  for (const b of (window as any).game.world.buildings.values()) {
    if (!kinds.includes(b.kind)) continue;
    const x = b.ox + b.vx * b.d / 2, y = b.oy + b.vy * b.d / 2, k = `${Math.floor(x / 160)},${Math.floor(y / 160)}`;
    const e = n.get(k) ?? { c: 0, x: 0, y: 0 };
    e.c++; e.x += x; e.y += y; n.set(k, e);
  }
  const best = [...n.values()].sort((a, b) => b.c - a.c)[0];
  return { x: best.x / best.c, y: best.y / best.c, lots: best.c };
}, kinds);
/** A hot desert's ground (Phoenix): the grass's base to the desert's bare ground, and the yards to their dry-climate materials. */
const desert = () => page.evaluate(async () => {
  const climate = await import('/src/world/climate.ts' as string), toon = await import('/src/render/toon.ts' as string);
  const c = climate.bareColour(climate.climateOf(4), 0); // BWh
  toon.GRASS_UNIFORMS.uBase.value.set(c[0], c[1], c[2]);
  try { (await import('/src/render/lotGround.ts' as string)).setDryness(1); } catch { /* (before the ground treatment: no yards to change) */ }
  (window as any).game.view.invalidate?.();
});

const TOP = 89 * DEG, THREE_Q = 45 * DEG;
// A dense block of Manhattan: walk-ups, rowhouses, apartments and towers.
await open('/advanced?mode=region&map=nyc');
console.log('kinds', await page.evaluate(() => { const n: Record<string, number> = {}; for (const b of (window as any).game.world.buildings.values()) n[b.kind] = (n[b.kind] ?? 0) + 1; return n; }));
const ny = await densest(['walkup', 'apartments', 'storefront', 'tower']);
console.log('Manhattan block at', ny);
await shot('ne-top', ny.x, ny.y, 120, TOP);
await shot('ne-34', ny.x, ny.y, 120, THREE_Q);
await shot('ne-close', ny.x, ny.y, 45, THREE_Q, 20 * DEG); // (up close: stoops, fire escapes, tanks)
// ...and the densest core of towers and apartment blocks.
const core = await densest(['apartments', 'tower']);
console.log('Manhattan core at', core);
await shot('core-top', core.x, core.y, 140, TOP);
await shot('core-34', core.x, core.y, 140, THREE_Q);
// A suburb of The Region, and its downtown.
await open('/advanced?mode=model');
console.log('kinds', await page.evaluate(() => { const n: Record<string, number> = {}; for (const b of (window as any).game.world.buildings.values()) n[b.kind] = (n[b.kind] ?? 0) + 1; return n; }));
const sub = await densest(['house']);
const town = await densest(['tower', 'apartments', 'shops', 'walkup', 'storefront']);
console.log('suburb at', sub, 'town at', town);
await shot('suburb-top', sub.x, sub.y, 120, TOP);
await shot('suburb-34', sub.x, sub.y, 120, THREE_Q);
await shot('town-top', town.x, town.y, 120, TOP);
await desert();
await shot('phoenix-suburb-top', sub.x, sub.y, 120, TOP);
await shot('phoenix-suburb-34', sub.x, sub.y, 120, THREE_Q);
await shot('phoenix-town-34', town.x, town.y, 120, THREE_Q);
await browser.close();
await server.close();
