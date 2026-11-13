/**
 * Before-and-after pictures of lot packing (docs/ART_STYLE.md, "Lot packing"): on a blank map, a 3 x 3 grid of 120 m blocks of streets,
 * every side zoned, grown out (homes or shops, then the gap filling), and the middle block shot from straight above and at three
 * quarters, 1400 x 800, into data/terrain-out/screens/phase0/<label>-packing-<zone>-*.png. Point it at a checkout to shoot that one.
 *
 *   node --import tsx scripts/capture/packing-shots.mts <checkout> <label> [--playwright <path to a node_modules/playwright>]
 *
 * Starts that checkout's Vite on port 5323. Chrome is the installed one (channel 'chrome').
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const argv = process.argv.slice(2);
const root = path.resolve(argv[0] ?? '.'), label = argv[1] ?? 'shot';
const pw = argv.includes('--playwright') ? path.resolve(argv[argv.indexOf('--playwright') + 1]) : 'playwright';
const { chromium } = createRequire(import.meta.url)(pw) as typeof import('playwright');
const out = path.resolve('data/terrain-out/screens/phase0');
fs.mkdirSync(out, { recursive: true });

const server = await createServer({ root, configFile: path.join(root, 'vite.config.ts'), server: { host: '127.0.0.1', port: 5323, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
page.on('pageerror', (e) => console.log('page error:', e.message));
await page.addInitScript(() => { (globalThis as { __name?: unknown }).__name = (f: unknown) => f; });
const DEG = Math.PI / 180;

for (const zone of ['res-med', 'com-med']) {
  await page.goto('http://127.0.0.1:5323/advanced?mode=blank');
  await page.waitForFunction(() => !!(window as any).game?.world, null, { timeout: 120_000 });
  await page.waitForTimeout(3000);
  const n = await page.evaluate(async (zone) => {
    const { straight } = await import('/src/net/geometry.ts' as string), { setZone } = await import('/src/world/zoning.ts' as string);
    const w = (window as any).game.world, X0 = -1500, Y0 = -400, B = 120;
    for (let k = 0; k <= 3; k++) {
      w.addRoad(straight({ x: X0 + k * B, y: Y0 }, { x: X0 + k * B, y: Y0 + 3 * B }), 'street', 0);
      w.addRoad(straight({ x: X0, y: Y0 + k * B }, { x: X0 + 3 * B, y: Y0 + k * B }), 'street', 0);
    }
    w.commit();
    for (const s of w.net.segs.values()) setZone(s, 0, zone);
    w.commit();
    // Grown out as the growth pulse would, with demand to spare (see world/streetWall.ts growOut).
    const g = w.growth, place = zone === 'res-med' ? () => g.placeHome() : () => g.placeCommercial(w.buildings.size % 3 ? 'storefront' : 'shops');
    let n = 0;
    for (let round = 0; round < 12; round++) {
      g.demand.r = g.demand.c = 1;
      let added = 0;
      for (let miss = 0; miss < 30;) { if (place()) { added++; miss = 0; } else miss++; }
      for (let miss = 0; miss < 12;) { if (g.infill()) { added++; miss = 0; } else miss++; }
      n += added;
      if (!added) break;
    }
    w.commit();
    return n;
  }, zone);
  console.log(zone, 'buildings', n);
  for (const [name, pitch, zoom] of [['top', 89 * DEG, 95], ['34', 45 * DEG, 95], ['close', 40 * DEG, 40]] as const) {
    await page.evaluate(([pitch, zoom]) => { const v = (window as any).game.view; v.target = { x: -1320, y: -220 }; v.zoom = zoom; v.yaw = 30 * Math.PI / 180; v.pitch = pitch; v.updateCamera(); }, [pitch, zoom]);
    await page.waitForTimeout(8000);
    const png = await page.evaluate(() => { const v = (window as any).game.view; v.frame(true); return v.renderer.domElement.toDataURL('image/png') as string; });
    fs.writeFileSync(path.join(out, `${label}-packing-${zone}-${name}.png`), Buffer.from(png.split(',')[1], 'base64'));
    console.log('saved', `${label}-packing-${zone}-${name}.png`);
  }
}
await browser.close();
await server.close();
