/**
 * Frame rate on a slow computer, as near as this one can act it: the game in headless Chrome against a local server, the same place
 * every run (the busiest half kilometre of the city that loads), the CPU slowed and/or the picture drawn in software.
 *
 *   node --import tsx scripts/fps-bench.mts --url http://127.0.0.1:8803 --graphics low --cpu 4 [--angle swiftshader] [--touch] [--auto 0]
 *
 * Phases: street (still, 700 m across), pan (round a loop there), pan4km (round a bigger loop, a view 4 km across). No profiler runs.
 * Never run it against the live server. Needs playwright (npm install --no-save playwright).
 */
import { chromium } from 'playwright';

const argv = process.argv.slice(2);
const opt = (name: string, def: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def; };
const URL_ = opt('url', 'http://127.0.0.1:8803'), cpu = Number(opt('cpu', '1')), level = opt('graphics', 'low');
const soft = opt('angle', '') === 'swiftshader', touch = argv.includes('--touch'), SECS = Number(opt('secs', '12'));
const PHASES = opt('phases', 'street,pan,pan4km').split(',');
const r = await (await fetch(`${URL_}/api/guest`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.251.1.${1 + Math.floor(Math.random() * 250)}` }, body: '{}' })).json() as { token?: string };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...(soft ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist']), '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
const ctx = await browser.newContext(touch ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1400, height: 800 } });
await ctx.addInitScript('globalThis.__name = (f) => f;');
await ctx.addInitScript(([token, g, auto]) => { localStorage.setItem('oml-token', token); localStorage.setItem('graphicsPick', g); localStorage.setItem('autoQuality', auto); }, [r.token!, level, opt('auto', '1')] as [string, string, string]);
const page = await ctx.newPage(), errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text().slice(0, 200)); });
await page.goto(`${URL_}/`);
await page.waitForFunction(() => (window as any).game?.world?.buildings?.size > 500 && !document.querySelector('#loading:not([hidden])'), null, { timeout: 240_000, polling: 500 });
const place = await page.evaluate(() => {
  const { world, view } = (window as any).game, n = new Map<string, number>();
  for (const b of world.buildings.values()) { const k = `${Math.floor(b.ox / 500)},${Math.floor(b.oy / 500)}`; n.set(k, (n.get(k) ?? 0) + 1); }
  const [k, count] = [...n].sort((a, b) => b[1] - a[1])[0], [i, j] = k.split(',').map(Number);
  view.target = { x: (i + 0.5) * 500, y: (j + 0.5) * 500 }; view.zoom = 200; view.updateCamera(); view.invalidate();
  return { k, count };
});
await page.waitForTimeout(25_000);
await page.evaluate(() => {
  const W = window as any, G = W.game;
  W.__b = { on: false, gaps: [], long: [], calls: {} };
  let last = 0;
  const tick = (t: number) => { if (W.__b.on && last) W.__b.gaps.push(t - last); last = t; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  new PerformanceObserver((l) => { if (W.__b.on) for (const e of l.getEntries()) W.__b.long.push(e.duration); }).observe({ type: 'longtask' });
  for (const name of ['view.frame', 'waterMesh.frame', 'trees.frame', 'hud.update', 'minimap.draw', 'roads.cull', 'lots.cull', 'lots.pump', 'roads.pump', 'lots.pumpDetail', 'lots.pumpLod', 'lots.update', 'roads.update', 'world.onChange', 'baseMap.frame', 'farRoads.frame', 'realMap.frame']) {
    const [o, f] = name.split('.'), obj = G[o], fn = obj?.[f];
    if (typeof fn !== 'function') continue;
    obj[f] = function (...a: any[]) {
      const t = performance.now();
      try { return fn.apply(this, a); } finally {
        if (W.__b.on) { const ms = performance.now() - t, c = (W.__b.calls[name] ??= [0, 0, 0]); c[0]++; c[1] += ms; c[2] = Math.max(c[2], ms); }
      }
    };
  }
});
const cdp = await ctx.newCDPSession(page);
if (cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
console.log(`${level} cpu/${cpu} ${soft ? 'software' : 'gpu'} ${touch ? 'touch' : 'desktop'} at ${JSON.stringify(place)}`);
for (const phase of PHASES) {
  const out = await page.evaluate(async ([phase, secs]) => {
    const W = window as any, v = W.game.view, B = W.__b, at = { ...v.target }, wide = phase === 'pan4km' ? 4000 : 700;
    v.zoom = wide / 2 / (innerWidth / innerHeight); v.updateCamera(); v.invalidate();
    await new Promise((done) => setTimeout(done, 8000));
    const R = phase === 'pan4km' ? 900 : 250, still = phase === 'street', was = v.frame, t0 = performance.now();
    let drawn = 0, calls = 0, tris = 0;
    v.frame = function (f: boolean) { const d = was.call(this, f); if (d) { drawn++; const i = v.renderer.info.render; calls += i.calls; tris += i.triangles; } return d; };
    Object.assign(B, { on: true, gaps: [], long: [], calls: {} });
    await new Promise<void>((done) => {
      let px = 0, py = 0;
      const step = (t: number) => {
        const s = (t - t0) / 1000;
        if (s >= secs) return done();
        if (!still) {
          const a = (s / secs) * Math.PI * 2, nx = Math.sin(a) * R, ny = (1 - Math.cos(a)) * R;
          v.target = { x: v.target.x + nx - px, y: v.target.y + ny - py };
          px = nx; py = ny;
          v.updateCamera(); v.invalidate();
        }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    B.on = false; v.frame = was; v.target = at; v.updateCamera();
    const s = [...B.gaps].sort((a: number, b: number) => a - b), q = (p: number) => +(s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0).toFixed(1);
    return {
      fps: +(s.length / secs).toFixed(1), drawnFps: +(drawn / secs).toFixed(1), p50: q(0.5), p95: q(0.95), p99: q(0.99), worst: q(1), over34: s.filter((x: number) => x > 34).length,
      long: B.long.length, longTotal: Math.round(B.long.reduce((a: number, b: number) => a + b, 0)), draws: Math.round(calls / Math.max(1, drawn)), tris: Math.round(tris / Math.max(1, drawn)),
      px: `${v.renderer.domElement.width}x${v.renderer.domElement.height}`, gfx: v.graphics, quality: W.game.auto?.step,
      calls: Object.fromEntries(Object.entries(B.calls as Record<string, number[]>).filter(([, c]) => c[1] > 40 || c[2] > 8).sort((a, b) => b[1][1] - a[1][1]).map(([k, c]) => [k, `${Math.round(c[1])} (max ${Math.round(c[2])}, n ${c[0]})`])),
    };
  }, [phase, SECS] as [string, number]);
  console.log(phase, JSON.stringify(out));
  if (phase === 'street') {
    // What is asked of the graphics card, layer by layer: each hidden in turn for one picture.
    const layers = await page.evaluate(() => {
      const G = (window as any).game, v = G.view, out: Record<string, number> = {};
      const count = () => { v.invalidate(); v.frame(true); return v.renderer.info.render.triangles as number; };
      const full = (out.all = count());
      const without = (o: any, name: string) => { if (!o.visible) return 0; o.visible = false; const d = full - count(); o.visible = true; if (d > 1000) out[name] = d; return d; };
      v.scene.children.forEach((o: any, i: number) => {
        const name = Object.keys(G).find((k) => G[k] && (G[k] === o || G[k].group === o || G[k].mesh === o)) ?? `${i}:${o.type}/${o.material?.type ?? o.children.length}`;
        if (without(o, name) > 20000 && /^\d/.test(name)) o.children.forEach((c: any, k: number) => without(c, `${name}[${k}]`));
      });
      return out;
    });
    console.log('triangles', JSON.stringify(layers));
  }
}
if (opt('shot', '')) await page.screenshot({ path: opt('shot', '') });
if (errors.length) console.log('errors', [...new Set(errors)].slice(0, 5));
await browser.close();
