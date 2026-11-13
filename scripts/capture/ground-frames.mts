/**
 * Frame time over dense Manhattan, on a phone-sized page (390 x 844 at 3x, touch, CPU slowed 4x): the cost of the
 * ground treatment (docs/ART_STYLE.md, "The ground"). Point it at a checkout to measure that checkout, before and after.
 *
 *   node --import tsx scripts/capture/ground-frames.mts <checkout> [--playwright <path to a node_modules/playwright>]
 *
 * Each view: the chunks built, then 40 frames drawn one after another, each waited for (a pixel read back). On the PC's GPU, headless:
 * the comparison is what counts, not the figures, which are not a phone's.
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const argv = process.argv.slice(2);
const root = path.resolve(argv[0] ?? '.');
const pw = argv.includes('--playwright') ? path.resolve(argv[argv.indexOf('--playwright') + 1]) : 'playwright';
const { chromium, devices } = createRequire(import.meta.url)(pw) as typeof import('playwright');

const server = await createServer({ root, configFile: path.join(root, 'vite.config.ts'), server: { host: '127.0.0.1', port: 5322, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] });
const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
const page = await ctx.newPage();
await page.addInitScript(() => { (globalThis as { __name?: unknown }).__name = (f: unknown) => f; });
(await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 4 });
await page.goto('http://127.0.0.1:5322/advanced?mode=region&map=nyc');
await page.waitForFunction(() => (window as any).game?.world?.buildings?.size > 50, null, { timeout: 300_000 });
await page.waitForTimeout(5000);

const views: [string, number, number, number][] = [['walk-ups', -715, 7287, 120], ['core', -716, 3600, 140], ['core 600 m', -716, 3600, 600], ['core 1.5 km', -716, 3600, 1500]];
const rows: Record<string, unknown>[] = [];
for (const [name, x, y, zoom] of views) {
  await page.evaluate(([x, y, zoom]) => { const v = (window as any).game.view; v.target = { x, y }; v.zoom = zoom; v.pitch = 45 * Math.PI / 180; v.updateCamera(); }, [x, y, zoom]);
  await page.waitForTimeout(20_000); // (a phone builds the chunks a few a frame)
  rows.push({ view: name, ...(await page.evaluate(() => {
    const v = (window as any).game.view, gl = v.renderer.getContext() as WebGL2RenderingContext, px = new Uint8Array(4), ms: number[] = [];
    for (let k = 0; k < 45; k++) { const t = performance.now(); v.frame(true); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); if (k >= 5) ms.push(performance.now() - t); }
    ms.sort((a, b) => a - b);
    return { medianMs: Math.round(ms[ms.length >> 1] * 10) / 10, p90Ms: Math.round(ms[Math.floor(ms.length * 0.9)] * 10) / 10 }; // (triangles: see scripts/bench-ground.mts; renderer.info counts only the last pass)
  })) });
}
console.table(rows);
await browser.close();
await server.close();
