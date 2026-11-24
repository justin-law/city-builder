/**
 * Apartment districts for the apartment variety pass (layouts/apartments.ts): on a blank map with ?region=<key>, two avenues of
 * apartments as they come (medium and large on the first, towers and small blocks on the second) and a row with one of each new style
 * the region builds (a seed found for each, medium on one side of the street and large or small across it). Shot from three angles,
 * close up along the row, then far away and back again (nothing left drawn where it was not), 1400 x 800 PNGs into <out>/<label>-<region>-*.png.
 * With --perf, the frame time and draw calls over the district at three quarters (the same lots and seeds in any checkout).
 *
 *   node --import tsx scripts/capture/apartment-shots.mts <checkout> <label> <out> [regions] [--perf] [--playwright <path>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const argv = process.argv.slice(2);
const root = path.resolve(argv[0] ?? '.'), label = argv[1] ?? 'shot', out = path.resolve(argv[2] ?? 'data/terrain-out/screens/apartments');
const regions = (argv[3] && !argv[3].startsWith('--') ? argv[3] : 'northAmerica').split(',');
const perf = argv.includes('--perf');
const pw = argv.includes('--playwright') ? path.resolve(argv[argv.indexOf('--playwright') + 1]) : 'playwright';
const { chromium } = createRequire(import.meta.url)(pw) as typeof import('playwright');
fs.mkdirSync(out, { recursive: true });
const port = 5331;

const server = await createServer({ root, configFile: path.join(root, 'vite.config.ts'), server: { host: '127.0.0.1', port, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
page.on('pageerror', (e) => console.log('page error:', e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('console:', m.text().slice(0, 200)); });
await page.addInitScript(() => { (globalThis as { __name?: unknown }).__name = (f: unknown) => f; });
const DEG = Math.PI / 180;

const look = async (pitch: number, zoom: number, x: number, y: number, yaw: number, wait = 9000) => {
  await page.evaluate(([pitch, zoom, x, y, yaw]) => { const v = (window as any).game.view; v.target = { x, y }; v.zoom = zoom; v.yaw = yaw * Math.PI / 180; v.pitch = pitch; v.updateCamera(); }, [pitch, zoom, x, y, yaw]);
  await page.waitForTimeout(wait);
};
const shot = async (name: string) => {
  const png = await page.evaluate(() => { const v = (window as any).game.view; v.frame(true); return v.renderer.domElement.toDataURL('image/png') as string; });
  fs.writeFileSync(path.join(out, `${label}-${name}.png`), Buffer.from(png.split(',')[1], 'base64'));
  console.log('saved', `${label}-${name}.png`);
};

for (const region of regions) {
  await page.goto(`http://127.0.0.1:${port}/advanced?mode=blank&region=${region}`);
  await page.waitForFunction(() => !!(window as any).game?.world, null, { timeout: 120_000 });
  await page.waitForTimeout(3000);
  const placed = await page.evaluate(async (perfOnly) => {
    const { straight } = await import('/src/net/geometry.ts' as string), { planBuilding } = await import('/src/world/buildings.ts' as string);
    const { styleKey } = await import('/src/world/regions.ts' as string);
    const w = (window as any).game.world, X0 = -4400, L = 700;
    const road = (y: number, type: string) => { w.addRoad(straight({ x: X0, y }, { x: X0 + L, y }), type, 0); w.commit(); return [...w.net.segs.values()].find((s: any) => Math.abs(w.net.pointAt(s, 0.5).y - y) < 1); };
    const styles: Record<string, number> = {};
    const put = (seg: any, side: 1 | -1, t: number, seed: number, variant?: string) => { const b = planBuilding(w.net, 'apartments', seg, t, side, seed, undefined, variant); w.place(b); const k = styleKey(b) ?? '-'; styles[k] = (styles[k] ?? 0) + 1; return b; };
    const row = (seg: any, side: 1 | -1, step: number, count: number, seed0: number, variant?: string) => { for (let k = 0; k < count; k++) { const t = (20 + step / 2 + k * step) / L; if (t > 0.97) break; put(seg, side, t, seed0 + k * 7919, variant); } };
    const a = road(0, 'avenue'); row(a, 1, 50, 13, 11); row(a, -1, 66, 10, 23, 'large');
    const c = road(260, 'avenue'); row(c, 1, 36, 18, 37, 'tall'); row(c, -1, 38, 17, 41, 'small');
    const NEW = ['artDeco', 'glassFlats', 'perimeterBlock', 'midCentury', 'stuccoBlock', 'japanMansion', 'pilotisSlab', 'brickMansard'];
    const row2: string[] = [];
    if (!perfOnly) { // one of each new style the region builds, a medium on the near side, a large (or a small) across
      const s = road(-280, 'avenue');
      // (a seed for each: a building planned aside, on the same lot, and only placed if it comes out in that style)
      const find = (side: 1 | -1, t: number, key: string, variant?: string) => { for (let seed = 1; seed < 4000; seed += 1) { const b = planBuilding(w.net, 'apartments', s, t, side, seed * 104729, undefined, variant); if (styleKey(b) === key) { w.place(b); return true; } } return false; };
      let k = 0;
      for (const key of NEW) {
        const t = (30 + k * 62) / L;
        if (t > 0.95) break;
        const m = find(1, t, key), o = find(-1, t, key, 'large') || find(-1, t, key, 'small');
        if (m || o) { row2.push(`${key}${m ? '' : '(no medium)'}`); k++; }
      }
    }
    w.commit();
    return { styles, row2 };
  }, perf);
  console.log(region, JSON.stringify(placed));
  if (perf) {
    await look(50 * DEG, 260, -4050, 130, 25, 12000);
    const r = await page.evaluate(() => {
      const v = (window as any).game.view, gl = v.renderer.getContext();
      for (let i = 0; i < 10; i++) v.frame(true);
      gl.finish();
      const t: number[] = [];
      for (let i = 0; i < 60; i++) { const t0 = performance.now(); v.frame(true); gl.finish(); t.push(performance.now() - t0); }
      t.sort((a, b) => a - b);
      const info = v.renderer.info.render;
      return { median: t[30], p90: t[54], calls: info.calls, triangles: info.triangles };
    });
    console.log('perf', region, JSON.stringify(r));
    continue;
  }
  await look(50 * DEG, 260, -4050, 130, 25); await shot(`${region}-district34`);
  await look(89 * DEG, 330, -4050, 130, 0); await shot(`${region}-districtTop`);
  await look(28 * DEG, 170, -4180, -60, -40); await shot(`${region}-districtLow`);
  await look(40 * DEG, 230, -4100, -280, 15); await shot(`${region}-row34`);
  await look(24 * DEG, 75, -4320, -320, 10); await shot(`${region}-close1`);
  await look(24 * DEG, 75, -4180, -320, -15); await shot(`${region}-close2`);
  await look(28 * DEG, 80, -4200, -240, 175); await shot(`${region}-close3`); // (from across the street, the large ones)
  // Far away and back: nothing drawn out there, and the district where it was.
  await look(89 * DEG, 900, 5000, 3000, 0); await shot(`${region}-farAway`);
  await look(50 * DEG, 260, -4050, 130, 25); await shot(`${region}-back34`);
}
await browser.close();
await server.close();
