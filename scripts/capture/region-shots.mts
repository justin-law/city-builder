/**
 * The same zoned blocks built out in several architecture regions (world/regions.ts), for comparing their looks: on a blank map with
 * ?region=<key>, a 4 x 3 grid of 120 m blocks out past the inner ring, its rows zoned for houses, terraces and walk-ups, apartments and shops, each grown out,
 * then shot from straight above, at three quarters and up close, 1400 x 800, into data/terrain-out/screens/regions/<label>-<region>-*.png.
 *
 *   node --import tsx scripts/capture/region-shots.mts <checkout> <label> [regions, comma-separated] [--playwright <path>]
 *
 * Starts that checkout's Vite on port 5324. Chrome is the installed one (channel 'chrome').
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const argv = process.argv.slice(2);
const root = path.resolve(argv[0] ?? '.'), label = argv[1] ?? 'shot';
const regions = (argv[2] && !argv[2].startsWith('--') ? argv[2] : 'usNortheast,sunBelt,nordic,mediterranean').split(',');
const pw = argv.includes('--playwright') ? path.resolve(argv[argv.indexOf('--playwright') + 1]) : 'playwright';
const { chromium } = createRequire(import.meta.url)(pw) as typeof import('playwright');
const out = path.resolve('data/terrain-out/screens/regions');
fs.mkdirSync(out, { recursive: true });

const server = await createServer({ root, configFile: path.join(root, 'vite.config.ts'), server: { host: '127.0.0.1', port: 5324, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
page.on('pageerror', (e) => console.log('page error:', e.message));
await page.addInitScript(() => { (globalThis as { __name?: unknown }).__name = (f: unknown) => f; });
const DEG = Math.PI / 180;

for (const region of regions) {
  await page.goto(`http://127.0.0.1:5324/advanced?mode=blank&region=${region}${process.env.SHOT_QUERY ?? ""}`);
  await page.waitForFunction(() => !!(window as any).game?.world, null, { timeout: 120_000 });
  await page.waitForTimeout(3000);
  const n = await page.evaluate(async () => {
    const { straight } = await import('/src/net/geometry.ts' as string), { setZone } = await import('/src/world/zoning.ts' as string);
    const w = (window as any).game.world, X0 = -4200, Y0 = -400, B = 120, cols = 4, rows = 3; // (out past the inner ring: the outskirts, 70% local)
    for (let k = 0; k <= cols; k++) w.addRoad(straight({ x: X0 + k * B, y: Y0 }, { x: X0 + k * B, y: Y0 + rows * B }), 'street', 0);
    for (let k = 0; k <= rows; k++) w.addRoad(straight({ x: X0, y: Y0 + k * B }, { x: X0 + cols * B, y: Y0 + k * B }), 'street', 0);
    w.commit();
    // (by the middle of each road: the bottom row houses, the middle terraces and walk-ups, the top apartments; the right column shops)
    const zoneAt = (x: number, y: number) => (x > X0 + 3 * B + 1 ? 'com-med' : y < Y0 + B + 1 ? 'res-low' : y < Y0 + 2 * B + 1 ? 'res-med' : 'res-high');
    for (const s of w.net.segs.values()) { const m = w.net.pointAt(s, 0.5); setZone(s, 0, zoneAt(m.x, m.y)); }
    w.commit();
    const g = w.growth;
    let n = 0;
    for (const place of [() => g.placeHome(), () => g.placeCommercial('apartments'), () => g.placeCommercial(w.buildings.size % 3 ? 'storefront' : 'shops')]) {
      for (let round = 0; round < 10; round++) {
        g.demand.r = g.demand.c = 1;
        let added = 0;
        for (let miss = 0; miss < 40;) { if (place()) { added++; miss = 0; } else miss++; }
        for (let miss = 0; miss < 12;) { if (g.infill()) { added++; miss = 0; } else miss++; }
        n += added;
        if (!added) break;
      }
    }
    w.commit();
    return n;
  });
  console.log(region, 'buildings', n);
  for (const [name, pitch, zoom, x, y] of [['top', 89 * DEG, 200, -3960, -220], ['34', 45 * DEG, 200, -3960, -220], ['close', 38 * DEG, 60, -4080, -280]] as const) {
    await page.evaluate(([pitch, zoom, x, y]) => { const v = (window as any).game.view; v.target = { x, y }; v.zoom = zoom; v.yaw = 30 * Math.PI / 180; v.pitch = pitch; v.updateCamera(); }, [pitch, zoom, x, y]);
    await page.waitForTimeout(9000);
    const png = await page.evaluate(() => { const v = (window as any).game.view; v.frame(true); return v.renderer.domElement.toDataURL('image/png') as string; });
    fs.writeFileSync(path.join(out, `${label}-${region}-${name}.png`), Buffer.from(png.split(',')[1], 'base64'));
    console.log('saved', `${label}-${region}-${name}.png`);
  }
}
await browser.close();
await server.close();
