/**
 * The game in a real Chrome, while the bots load the server: signs in as a guest, turns on the frame rate counter (the game's own,
 * hud.ts: frames a second and the slowest 1% of frames), pans and zooms about, and reads the counter every second.
 *
 *   node --import tsx scripts/stress/probe.mts --url http://localhost:8790 --kind desktop|phone --seconds 60 --out probe.json
 *
 * desktop: 1600x900. phone: an iPhone 13's screen (390x844 at 3x, touch), with the CPU slowed 4x through the DevTools protocol, as a
 * mid-range phone is. Chrome is the installed one (channel 'chrome'), on the PC's GPU (ANGLE on D3D11), headless.
 */
import fs from 'node:fs';
import { chromium } from 'playwright';

const argv = process.argv.slice(2);
const opt = (name: string, def: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def; };
const URL_ = opt('url', 'http://localhost:8790').replace(/\/$/, ''), KIND = opt('kind', 'desktop'), SECONDS = Number(opt('seconds', '60')), OUT = opt('out', 'probe.json');
const phone = KIND === 'phone';
const q = (xs: number[], p: number) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return +s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))].toFixed(1); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const t0 = Date.now();
// (an address of its own, as each bot has: the guest limit is per address)
const g = (await (await fetch(`${URL_}/api/guest`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.251.${phone ? 2 : 1}.${Math.floor(Math.random() * 250)}` }, body: '{}' })).json()) as { ok: boolean; token?: string; error?: string };
if (!g.ok || !g.token) throw new Error(`no guest: ${g.error}`);

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
const ctx = await browser.newContext(phone
  ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' }
  : { viewport: { width: 1600, height: 900 } });
await ctx.addInitScript((token) => { localStorage.setItem('oml-token', token); localStorage.setItem('fps', '1'); }, g.token);
const page = await ctx.newPage();
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
if (phone) { const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 }); }
await page.goto(`${URL_}/`, { waitUntil: 'load' });
// (in: the loading screen has gone and the counter is showing)
const inAt = Date.now();
await page.waitForFunction(() => /fps/.test(document.getElementById('perf')?.textContent ?? ''), null, { timeout: 120_000 }).catch(() => errors.push('the frame rate counter never showed'));
const loadMs = Date.now() - t0;
const renderer = await page.evaluate(() => {
  const c = document.createElement('canvas').getContext('webgl2') as WebGL2RenderingContext | null;
  const d = c?.getExtension('WEBGL_debug_renderer_info');
  return d && c ? String(c.getParameter(d.UNMASKED_RENDERER_WEBGL)) : 'unknown';
});
await sleep(5000); // (the first world drawn)

// Look about: drag the map a little each second, and zoom in and out now and then.
const W = phone ? 390 : 1600, H = phone ? 844 : 900, cx = W / 2, cy = H / 2;
const samples: { t: number; fps: number; slowMs: number; text: string }[] = [];
const m0 = Date.now();
for (let k = 0; Date.now() - m0 < SECONDS * 1000; k++) {
  const dx = Math.cos(k * 0.7) * W * 0.12, dy = Math.sin(k * 0.5) * H * 0.08;
  if (!phone) {
    await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + dx, cy + dy, { steps: 8 }); await page.mouse.up();
    if (k % 7 === 3) await page.mouse.wheel(0, k % 14 === 3 ? 400 : -400);
  } else {
    // (a touch drag, through the protocol: the page reads pointer events)
    await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + dx, cy + dy, { steps: 6 }); await page.mouse.up();
  }
  await sleep(1000 - ((Date.now() - m0) % 1000));
  const text = (await page.textContent('#perf').catch(() => '')) ?? '';
  const f = /(\d+)\s*fps/.exec(text), s = /slowest 1%:\s*(\d+)\s*ms/.exec(text);
  if (f) samples.push({ t: Date.now(), fps: Number(f[1]), slowMs: s ? Number(s[1]) : NaN, text: text.slice(0, 160) });
}
await browser.close();
const fps = samples.map((s) => s.fps), slow = samples.map((s) => s.slowMs).filter(Number.isFinite);
const out = { kind: KIND, url: URL_, loadMs, totalMs: Date.now() - inAt, renderer, samples: samples.length, fpsMedian: q(fps, 0.5), fpsP5: q(fps, 0.05), slowMsMedian: q(slow, 0.5), slowMsMax: slow.length ? Math.max(...slow) : null, last: samples.at(-1)?.text ?? '', errors: errors.slice(0, 20) };
fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
console.log(JSON.stringify(out));
process.exit(0);
