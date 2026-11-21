/**
 * Rows of one region's homes, for the variety check (scripts/variety-count.mts): on a blank map with ?region=<key>, avenues out in the
 * outskirts lined with apartment blocks of every size (medium and large on the first, towers and small blocks on the second) and three
 * streets of houses packed as growth packs them, each street side its own row; shot at three quarters and from above, 1400 x 800, into
 * data/terrain-out/screens/variety/<label>-<region>-*.png.
 *
 *   node --import tsx scripts/capture/variety-shots.mts <checkout> <label> [regions, comma-separated] [--playwright <path>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const argv = process.argv.slice(2);
const root = path.resolve(argv[0] ?? '.'), label = argv[1] ?? 'shot';
const regions = (argv[2] && !argv[2].startsWith('--') ? argv[2] : 'southeastAsia').split(',');
const pw = argv.includes('--playwright') ? path.resolve(argv[argv.indexOf('--playwright') + 1]) : 'playwright';
const { chromium } = createRequire(import.meta.url)(pw) as typeof import('playwright');
const out = path.resolve('data/terrain-out/screens/variety');
fs.mkdirSync(out, { recursive: true });

const server = await createServer({ root, configFile: path.join(root, 'vite.config.ts'), server: { host: '127.0.0.1', port: 5326, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
page.on('pageerror', (e) => console.log('page error:', e.message));
await page.addInitScript(() => { (globalThis as { __name?: unknown }).__name = (f: unknown) => f; });
const DEG = Math.PI / 180;

for (const region of regions) {
  await page.goto(`http://127.0.0.1:5326/advanced?mode=blank&region=${region}`);
  await page.waitForFunction(() => !!(window as any).game?.world, null, { timeout: 120_000 });
  await page.waitForTimeout(3000);
  const n = await page.evaluate(async () => {
    const { straight } = await import('/src/net/geometry.ts' as string), { planBuilding } = await import('/src/world/buildings.ts' as string);
    const w = (window as any).game.world, X0 = -4400, L = 700;
    const road = (y: number, type: string) => { w.addRoad(straight({ x: X0, y }, { x: X0 + L, y }), type, 0); w.commit(); return [...w.net.segs.values()].find((s: any) => Math.abs(w.net.pointAt(s, 0.5).y - y) < 1); };
    let n = 0;
    const row = (seg: any, side: 1 | -1, kind: string, step: number, count: number, seed0: number, variant?: string, size?: { w: number; d: number }) => {
      for (let k = 0; k < count; k++) {
        const t = (20 + step / 2 + k * step) / L;
        if (t > 0.97) break;
        const b = planBuilding(w.net, kind, seg, t, side, seed0 + k * 7919, size, variant);
        w.place(b); n++;
      }
    };
    const a = road(0, 'avenue'); row(a, 1, 'apartments', 50, 13, 11); row(a, -1, 'apartments', 66, 10, 23, 'large');
    const c = road(260, 'avenue'); row(c, 1, 'apartments', 36, 18, 37, 'tall'); row(c, -1, 'apartments', 38, 17, 41, 'small');
    for (const [k, y] of [440, 560, 680].entries()) { const s = road(y, 'street'); row(s, 1, 'house', 7.2, 90, 101 + k * 13, undefined, { w: 7.1, d: 20 }); row(s, -1, 'house', 7.2, 90, 211 + k * 17, undefined, { w: 7.1, d: 20 }); }
    w.commit();
    return n;
  });
  console.log(region, 'buildings', n);
  const shots = [['apts34', 50 * DEG, 260, -4050, 120, 25], ['aptsTop', 89 * DEG, 330, -4050, 130, 0], ['houses34', 45 * DEG, 160, -4150, 560, 25], ['housesClose', 35 * DEG, 45, -4250, 450, 20]] as const;
  for (const [name, pitch, zoom, x, y, yaw] of shots) {
    await page.evaluate(([pitch, zoom, x, y, yaw]) => { const v = (window as any).game.view; v.target = { x, y }; v.zoom = zoom; v.yaw = yaw * Math.PI / 180; v.pitch = pitch; v.updateCamera(); }, [pitch, zoom, x, y, yaw]);
    await page.waitForTimeout(9000);
    const png = await page.evaluate(() => { const v = (window as any).game.view; v.frame(true); return v.renderer.domElement.toDataURL('image/png') as string; });
    fs.writeFileSync(path.join(out, `${label}-${region}-${name}.png`), Buffer.from(png.split(',')[1], 'base64'));
    console.log('saved', `${label}-${region}-${name}.png`);
  }
}
await browser.close();
await server.close();
