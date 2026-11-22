/**
 * A sample town in every architecture region, showing the buildings of every zone (the variety check's report, 22 November): on a blank map
 * with ?region=<key>, six avenues out past the inner ring, each side built out with the models its zone grows (zoning.ts zoneAllows), as
 * growth would pick them (sizes at random, houses on the region's lots), then shot at three quarters over the whole town and closer over
 * its homes and its centre, 1600 x 900 JPEG, into <out>/<region>-{town,homes,centre}.jpg, with an index.html of them all.
 *
 *   node --import tsx scripts/capture/sample-towns.mts <checkout> <out dir> [regions, comma-separated] [--playwright <path>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const argv = process.argv.slice(2);
const root = path.resolve(argv[0] ?? '.'), out = path.resolve(argv[1] ?? 'data/terrain-out/sample-towns');
const ALL = ['northAmerica', 'usNortheast', 'sunBelt', 'latinAmerica', 'mediterranean', 'westernEurope', 'centralEurope', 'nordic', 'britishIsles', 'easternEurope', 'mena', 'southAsia', 'china', 'japanKorea', 'southeastAsia', 'subSaharan', 'oceania'];
const regions = argv[2] && !argv[2].startsWith('--') ? argv[2].split(',') : ALL;
const pw = argv.includes('--playwright') ? path.resolve(argv[argv.indexOf('--playwright') + 1]) : 'playwright';
const { chromium } = createRequire(import.meta.url)(pw) as typeof import('playwright');
fs.mkdirSync(out, { recursive: true });

/** The avenues, south to north: [y, zone on the north side, zone on the south side]. */
const AVENUES: [number, string, string][] = [[0, 'res-low', 'res-low'], [190, 'res-med', 'com-low'], [380, 'res-high', 'com-med'], [580, 'office', 'com-high'], [780, 'res-tower', 'com-tower'], [1010, 'industrial', 'industrial']];
const L = 760;

const server = await createServer({ root, configFile: path.join(root, 'vite.config.ts'), server: { host: '127.0.0.1', port: 5327, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('page error:', e.message));
await page.addInitScript(() => { (globalThis as { __name?: unknown }).__name = (f: unknown) => f; });
const DEG = Math.PI / 180;
const made: { region: string; counts: Record<string, number> }[] = [];

for (const region of regions) {
  await page.goto(`http://127.0.0.1:5327/advanced?mode=blank&region=${region}`);
  await page.waitForFunction(() => !!(window as any).game?.world, null, { timeout: 120_000 });
  await page.waitForTimeout(2500);
  const { counts, X0, Y0 } = await page.evaluate(async ([AVENUES, L]) => {
    const { straight } = await import('/src/net/geometry.ts' as string), { planBuilding } = await import('/src/world/buildings.ts' as string);
    const { zoneAllows, setZone } = await import('/src/world/zoning.ts' as string), { sizesOf } = await import('/src/world/sizes.ts' as string);
    const { houseLots } = await import('/src/world/regions.ts' as string), { waterDepth } = await import('/src/world/water.ts' as string);
    // (on dry land: the nearest spot to the outskirts' usual one where the whole town, a margin round it, is clear of water)
    const half = (await import('/src/world/maps.ts' as string)).currentMap().half - 250; // (and inside the map, well clear of its edge)
    const dry = (x0: number, y0: number) => { if (x0 - 90 < -half || x0 + L + 90 > half || y0 - 140 < -half || y0 + 1240 > half) return false; for (let y = y0 - 140; y <= y0 + 1240; y += 35) for (let x = x0 - 90; x <= x0 + L + 90; x += 35) if (waterDepth(x, y) > -3) return false; return true; };
    let X0 = -4300, Y0 = 0;
    search: for (let r = 0; r <= 12; r++) for (let i = -r; i <= r; i++) for (const [dx, dy] of [[i, -r], [i, r], [-r, i], [r, i]]) if (dry(-4300 + dx * 450, dy * 450)) { X0 = -4300 + dx * 450; Y0 = dy * 450; break search; }
    const w = (window as any).game.world;
    let seed = 1;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const KINDS = ['house', 'rowhouse', 'walkup', 'apartments', 'storefront', 'shops', 'burger', 'gas', 'strip', 'megamart', 'smalloffice', 'office', 'tower', 'warehouse', 'factory'];
    const FLEX: Record<string, [number, number, number]> = { rowhouse: [24, 36, 26], storefront: [14, 30, 15], walkup: [14, 30, 22] }; // [min w, max w, d]
    const counts: Record<string, number> = {};
    // Cross streets every 190 m (not built on: they make the blocks).
    for (let x = X0; x <= X0 + L + 1; x += 190) w.addRoad(straight({ x, y: Y0 - 60 }, { x, y: Y0 + 1100 }), 'street', 0);
    w.commit();
    for (const [dy, north, south] of AVENUES as [number, string, string][]) {
      const y = Y0 + dy;
      w.addRoad(straight({ x: X0, y }, { x: X0 + L, y }), 'avenue', 0);
      w.commit();
      for (const seg of [...w.net.segs.values()].filter((s: any) => { const a = w.net.pointAt(s, 0.1), b = w.net.pointAt(s, 0.9); return Math.abs(a.y - y) < 1 && Math.abs(b.y - y) < 1; })) {
        const len = Math.hypot(w.net.pointAt(seg, 1).x - w.net.pointAt(seg, 0).x, w.net.pointAt(seg, 1).y - w.net.pointAt(seg, 0).y);
        for (const side of [1, -1] as const) {
          // (side 1 is the right of a west-to-east segment: south; the left, north)
          const dir = w.net.pointAt(seg, 1).x > w.net.pointAt(seg, 0).x ? 1 : -1, zone = (side === 1) === (dir === 1) ? south : north;
          setZone(seg, side, zone);
          const models: [string, string | undefined][] = [];
          for (const k of KINDS) for (const z of sizesOf(k)) if (zoneAllows(zone, k, z)) models.push([k, z === 'medium' ? undefined : z]);
          let s = 14;
          while (s < len - 14) {
            const [kind, size] = models[(rnd() * models.length) | 0];
            const lots = kind === 'house' ? houseLots() : undefined;
            const flex = FLEX[kind];
            const lot = lots ? { w: lots.minW + rnd() * (lots.maxW - lots.minW), d: lots.minD } : flex && !size ? { w: flex[0] + rnd() * (flex[1] - flex[0]), d: flex[2] } : undefined;
            const sd = (seed = (seed * 7 + 13) >>> 0) % 100000;
            let b = planBuilding(w.net, kind, seg, Math.min(0.99, (s + 10) / len), side, sd, lot, size);
            if (s + b.w > len - 10) { s += 6; if (models.every(([k]) => k === kind)) break; continue; }
            b = planBuilding(w.net, kind, seg, (s + b.w / 2) / len, side, sd, lot, size);
            try { w.place(b); counts[`${zone} ${kind}${size ? ':' + size : ''}`] = (counts[`${zone} ${kind}${size ? ':' + size : ''}`] ?? 0) + 1; } catch { /* (a lot it won't take) */ }
            s += b.w + (kind === 'house' && lots ? 0.05 : kind === 'rowhouse' || kind === 'storefront' || kind === 'walkup' ? 0.1 : 3);
          }
        }
      }
      w.commit();
    }
    w.commit();
    return { counts, X0, Y0 };
  }, [AVENUES, L] as const);
  made.push({ region, counts });
  console.log(region, 'at', X0, Y0);
  console.log(region, Object.values(counts).reduce((a, b) => a + b, 0), 'buildings');
  const shots = [['town', 52 * DEG, 560, X0 + L / 2, Y0 + 520, 18], ['homes', 40 * DEG, 190, X0 + 250, Y0 + 150, 22], ['centre', 44 * DEG, 230, X0 + 380, Y0 + 660, 20]] as const;
  for (const [name, pitch, zoom, x, y, yaw] of shots) {
    await page.evaluate(([pitch, zoom, x, y, yaw]) => { const v = (window as any).game.view; v.target = { x, y }; v.zoom = zoom; v.yaw = yaw * Math.PI / 180; v.pitch = pitch; v.updateCamera(); }, [pitch, zoom, x, y, yaw]);
    await page.waitForTimeout(name === 'town' ? 12000 : 8000);
    const jpg = await page.evaluate(() => { const v = (window as any).game.view; v.frame(true); return v.renderer.domElement.toDataURL('image/jpeg', 0.72) as string; });
    fs.writeFileSync(path.join(out, `${region}-${name}.jpg`), Buffer.from(jpg.split(',')[1], 'base64'));
  }
  fs.writeFileSync(path.join(out, 'towns.json'), JSON.stringify(made, null, 1));
}
await browser.close();
await server.close();
