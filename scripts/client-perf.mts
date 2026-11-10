/**
 * What the browser's main thread spends online: the game in a real Chrome against a local server, through set phases, with
 * every WebSocket message timed by type (how long its handler held the thread), long tasks (over 50 ms), the gaps between
 * animation frames, and the JS heap. A table on the console, and the whole of it as JSON under perf-out/.
 *
 *   node --import tsx scripts/client-perf.mts --url http://127.0.0.1:8797 --kind desktop|phone --label baseline
 *
 * The phases (the same each run, from where a new browser comes down):
 *   idle       street zoom, the camera still, 20 s
 *   pan        street zoom, the camera going round a loop, 15 s
 *   build      street zoom, still, with another player (a bot on the world line) building a street in view every 6 s, 40 s
 *   pan4km     a view 4 km across, going round a bigger loop, 15 s
 *
 * desktop: 1400x800. phone: 390x844 at 3x with touch (so the game builds only what is near the view, as on a phone), and the
 * CPU slowed 4x through the DevTools protocol. Chrome is the installed one (channel 'chrome'), on the PC's GPU, headless.
 * Needs playwright, which the game doesn't depend on: npm install --no-save playwright (or use the test/stress branch's).
 * Never run it against the live server: the bot builds streets.
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type CDPSession, type Page } from 'playwright';
import WebSocket from 'ws';

const argv = process.argv.slice(2);
const opt = (name: string, def: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def; };
const URL_ = opt('url', 'http://127.0.0.1:8797').replace(/\/$/, ''), KIND = opt('kind', 'desktop'), LABEL = opt('label', 'run');
const ONLY = opt('phases', 'idle,pan,build,pan4km,zoomout').split(',');
/** --browsers N: as many browsers zoom out together in the zoomout phase (the others only join for it). */
const BROWSERS = Number(opt('browsers', '1'));
/** --profile build,pan: a CPU profile of those phases (best on an unminified build: npx vite build --minify false), its top functions printed. */
const PROFILE = opt('profile', '').split(',').filter(Boolean);
/** The game's own big calls, timed one by one in every phase (count, total and longest), to see which make the long tasks. */
const WRAPPED = ['world.onChange', 'world.living.survey', 'roads.frame', 'lots.frame', 'roads.pump', 'lots.pump', 'roads.update', 'lots.update', 'roads.cull', 'lots.cull', 'trees.frame', 'trees.update', 'view.frame', 'minimap.draw', 'freight.update', 'life.update', 'streetlights.update', 'baseMap.frame', 'realMap.frame', 'farRoads.frame', 'waterMesh.frame', 'hud.update', 'lowRes.frame'];
const phone = KIND === 'phone';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ip = () => `10.252.${phone ? 2 : 1}.${1 + Math.floor(Math.random() * 250)}`;
const guest = async () => {
  const g = (await (await fetch(`${URL_}/api/guest`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip() }, body: '{}' })).json()) as { ok: boolean; token?: string; error?: string };
  if (!g.ok || !g.token) throw new Error(`no guest: ${g.error}`);
  return g.token;
};

// ---------------------------------------------------------------- what the page records
/** Runs in the page before the game: wraps every WebSocket's onmessage with a timer, and watches frames, long tasks and the heap. */
function instrument(token: string): void {
  localStorage.setItem('oml-token', token);
  type Rec = { n: number; ms: number; max: number; bytes: number; biggest: number };
  const P = {
    on: false,
    frames: [] as number[], long: [] as number[], msgs: {} as Record<string, Rec>,
    /** Each world message with road changes in it: when, and how long its handler took (for "another player's street"). */
    roads: [] as { at: number; ms: number }[],
    /** When each frame came (to find what was going on in the worst gap), and the timed calls over 20 ms: name, start, ms. */
    frameAt: [] as number[], spans: [] as [string, number, number][],
    /** Each WebSocket message over 20 ms: its kind, start, ms. */
    msgSpans: [] as [string, number, number][],
    reset() { P.frames = []; P.frameAt = []; P.spans = []; P.msgSpans = []; P.long = []; P.msgs = {}; P.roads = []; P.on = true; },
  };
  (window as unknown as { __perf: typeof P }).__perf = P;
  const kind = (d: unknown): string => {
    if (typeof d !== 'string') return 'vehicles';
    const t = /"type":"([A-Za-z]+)"/.exec(d.slice(0, 120))?.[1] ?? '?';
    if (t !== 'world') return t;
    return d.includes('"netDelta":[{') || d.includes('"net":{') ? 'world:roads' : 'world:buildings';
  };
  const desc = Object.getOwnPropertyDescriptor(WebSocket.prototype, 'onmessage')!;
  Object.defineProperty(WebSocket.prototype, 'onmessage', {
    configurable: true,
    get() { return desc.get!.call(this); },
    set(fn: ((e: MessageEvent) => void) | null) {
      desc.set!.call(this, fn && function (this: WebSocket, e: MessageEvent) {
        const t0 = performance.now();
        try { fn.call(this, e); } finally {
          if (P.on) {
            const ms = performance.now() - t0, k = kind(e.data), r = (P.msgs[k] ??= { n: 0, ms: 0, max: 0, bytes: 0, biggest: 0 });
            const size = typeof e.data === 'string' ? e.data.length : (e.data as ArrayBuffer).byteLength;
            r.n++; r.ms += ms; r.max = Math.max(r.max, ms); r.bytes += size; r.biggest = Math.max(r.biggest, size);
            if (k === 'world:roads') P.roads.push({ at: t0, ms });
            if (ms > 20) P.msgSpans.push([k, t0, ms]);
          }
        }
      });
    },
  });
  let last = 0;
  const tick = (t: number) => { if (P.on && last) { P.frames.push(t - last); P.frameAt.push(t); } last = t; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  new PerformanceObserver((l) => { if (P.on) for (const e of l.getEntries()) P.long.push(e.duration); }).observe({ type: 'longtask', buffered: false });
}

interface PhaseOut {
  phase: string; seconds: number; frames: number; p50: number; p99: number; worst: number;
  longTasks: number; longMax: number; longTotalMs: number; heapMb: number; viewWidthM: number;
  msgs: Record<string, { n: number; avgMs: number; maxMs: number; kb: number; biggestKb: number }>;
  calls?: Record<string, { n: number; totalMs: number; maxMs: number }>;
  /** The timed calls and messages over 20 ms inside the worst gap between frames. */
  inWorst?: string[];
  /** The zoomout phase: the front's memory as /health gave it meanwhile, and each extra browser's figures. */
  front?: { rssMb: number; heapMb: number; samples: number }; others?: PhaseOut[];
  roads?: { n: number; maxMs: number; avgMs: number; built: number; tried: number };
}
const q = (xs: number[], p: number) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const r1 = (v: number) => Math.round(v * 10) / 10;

// ---------------------------------------------------------------- the browser
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--enable-precise-memory-info'] });
const errors: string[] = [];
/** A browser of its own (a context: its own sign-in), in the game. */
async function openPage(): Promise<{ page: Page; cdp: CDPSession }> {
  const ctx = await browser.newContext(phone
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }
    : { viewport: { width: 1400, height: 800 } });
  // (tsx names the functions it compiles with a helper, __name, that the page doesn't have: a stand-in, first)
  await ctx.addInitScript('globalThis.__name = (f) => f;');
  await ctx.addInitScript(instrument, await guest());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  const cdp = await ctx.newCDPSession(page);
  if (phone) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.goto(`${URL_}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => { const g = (window as any).game; return !!g?.world?.buildings && g.world.buildings.size > 500 && !document.querySelector('#loading:not([hidden])'); }, null, { timeout: 180_000, polling: 500 });
  return { page, cdp };
}
const t0 = Date.now();
const { page, cdp } = await openPage();
if (PROFILE.length) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); }
const loadMs = Date.now() - t0;
const say = (s: string) => console.log(`[${Math.round((Date.now() - t0) / 1000)} s] ${s}`);
say('in the game');
const renderer = await page.evaluate(() => {
  const c = document.createElement('canvas').getContext('webgl2') as WebGL2RenderingContext | null;
  const d = c?.getExtension('WEBGL_debug_renderer_info');
  return d && c ? String(c.getParameter(d.UNMASKED_RENDERER_WEBGL)) : 'unknown';
});
const home = await page.evaluate(() => { const v = (window as any).game.view; return { x: v.target.x, y: v.target.y }; });
/** Wrap the calls in WRAPPED (as set on the game's objects now: world.onChange is assigned once, at the start). */
const wrapCalls = (pg: Page) => pg.evaluate((names) => {
  const g = (window as any).game, P = (window as any).__perf;
  P.calls = {};
  for (const name of names) {
    const parts = name.split('.'), key = parts.pop()!;
    const obj = parts.reduce((o: any, k: string) => o?.[k], g);
    const fn = obj?.[key];
    if (typeof fn !== 'function') continue;
    obj[key] = function (this: unknown, ...a: unknown[]) {
      const t = performance.now();
      try { return fn.apply(this, a); } finally {
        if (P.on) {
          const ms = performance.now() - t, c = (P.calls[name] ??= { n: 0, ms: 0, max: 0 }); c.n++; c.ms += ms; c.max = Math.max(c.max, ms);
          if (ms > 20) (P.spans ??= []).push([name, t, ms]);
        }
      }
    };
  }
}, WRAPPED);
if (opt('wrap', 'on') !== 'off') await wrapCalls(page);
await sleep(10_000); // (the first world drawn, and the scenery round it)

/** Put the camera here at this zoom; returns how wide the ground in view is. */
const camera = (x: number, y: number, zoom: number) => page.evaluate(([x, y, zoom]) => {
  const v = (window as any).game.view;
  v.target = { x, y }; v.zoom = zoom; v.updateCamera(); v.invalidate();
  const b = v.groundBounds();
  return b.x1 - b.x0;
}, [x, y, zoom] as const);
/** The zoom at which the ground in view is this wide. */
async function zoomFor(width: number): Promise<number> {
  let z = 300;
  for (let k = 0; k < 4; k++) z *= width / (await camera(home.x, home.y, z));
  return z;
}
/** Go round a loop for so many seconds (in the page, a step every frame, as a drag would). */
const loop = (seconds: number, ax: number, ay: number, period: number) => page.evaluate(([seconds, ax, ay, period, hx, hy]) => new Promise<void>((done) => {
  const v = (window as any).game.view, start = performance.now();
  const step = (t: number) => {
    const s = (t - start) / 1000, a = (2 * Math.PI * s) / period;
    v.target = { x: hx + ax * Math.sin(a), y: hy + ay * Math.sin(2 * a) };
    v.updateCamera(); v.invalidate();
    if (s < seconds) requestAnimationFrame(step); else done();
  };
  requestAnimationFrame(step);
}), [seconds, ax, ay, period, home.x, home.y] as const);

interface ProfNode { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; children?: number[] }
/** The functions a profile spent most in: by their own time, and by everything under them. */
function topOf(prof: { nodes: ProfNode[]; samples: number[]; timeDeltas: number[] }, name: string): void {
  const parent = new Map<number, number>(), byId = new Map(prof.nodes.map((n) => [n.id, n]));
  for (const n of prof.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const label = (n: ProfNode) => `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber + 1}`;
  const self = new Map<string, number>(), total = new Map<string, number>();
  prof.samples.forEach((id, k) => {
    const dt = (prof.timeDeltas[k] ?? 0) / 1000, n = byId.get(id)!;
    if (/^\((idle|program|garbage collector)\)/.test(n.callFrame.functionName)) { self.set(n.callFrame.functionName, (self.get(n.callFrame.functionName) ?? 0) + dt); return; }
    self.set(label(n), (self.get(label(n)) ?? 0) + dt);
    const seen = new Set<string>();
    for (let c: number | undefined = id; c !== undefined; c = parent.get(c)) { const l = label(byId.get(c)!); if (!seen.has(l)) { seen.add(l); total.set(l, (total.get(l) ?? 0) + dt); } }
  });
  const top = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([l, ms]) => `  ${Math.round(ms).toString().padStart(7)} ms  ${l}`).join('\n');
  console.log(`\nprofile ${name}: by own time\n${top(self)}\nby everything under them\n${top(total)}`);
}

async function phase(name: string, seconds: number, run: () => Promise<void>, width: number, pages: Page[] = [page]): Promise<PhaseOut> {
  say(`phase ${name}`);
  await Promise.all(pages.map((pg) => pg.evaluate(() => (window as any).__perf.reset())));
  const s0 = Date.now();
  const profiling = PROFILE.includes(name);
  if (profiling) await cdp.send('Profiler.start');
  await run();
  if (profiling) {
    const { profile } = await cdp.send('Profiler.stop') as unknown as { profile: { nodes: ProfNode[]; samples: number[]; timeDeltas: number[] } };
    fs.mkdirSync('perf-out', { recursive: true });
    fs.writeFileSync(path.join('perf-out', `${LABEL}-${KIND}-${name}.cpuprofile`), JSON.stringify(profile));
    topOf(profile, name);
  }
  const [first, ...rest] = await Promise.all(pages.map((pg) => figures(pg, name, Date.now() - s0, width)));
  return rest.length ? { ...first, others: rest } : first;
}
async function figures(pg: Page, name: string, ms: number, width: number): Promise<PhaseOut> {
  const d = await pg.evaluate(() => {
    const P = (window as any).__perf; P.on = false;
    const mem = (performance as any).memory;
    // (what was going on in the worst gap between frames)
    let worstAt = 0, worstGap = 0;
    (P.frames as number[]).forEach((g: number, k: number) => { if (g > worstGap) { worstGap = g; worstAt = P.frameAt[k]; } });
    const inWorst = [...(P.spans ?? []), ...P.msgSpans].filter(([, t, ms]: [string, number, number]) => t + ms > worstAt - worstGap && t < worstAt).map(([n, t, ms]: [string, number, number]) => `${n} ${Math.round(ms)} ms at +${Math.round(t - (worstAt - worstGap))}`);
    const calls = P.calls as Record<string, { n: number; ms: number; max: number }> | undefined;
    if (calls) P.calls = Object.fromEntries(Object.keys(calls).map((k) => [k, { n: 0, ms: 0, max: 0 }]));
    return { frames: P.frames as number[], long: P.long as number[], msgs: P.msgs as Record<string, { n: number; ms: number; max: number; bytes: number; biggest: number }>, roads: P.roads as { at: number; ms: number }[], heap: mem ? mem.usedJSHeapSize : 0, calls, inWorst };
  });
  const calls: PhaseOut['calls'] = {};
  for (const [k, c] of Object.entries(d.calls ?? {}).sort((a, b) => b[1].max - a[1].max)) if (c.n) calls[k] = { n: c.n, totalMs: Math.round(c.ms), maxMs: r1(c.max) };
  const msgs: PhaseOut['msgs'] = {};
  for (const [k, r] of Object.entries(d.msgs).sort((a, b) => b[1].max - a[1].max)) msgs[k] = { n: r.n, avgMs: r1(r.ms / r.n), maxMs: r1(r.max), kb: Math.round(r.bytes / 1000), biggestKb: Math.round(r.biggest / 1000) };
  return {
    phase: name, seconds: Math.round(ms / 1000), frames: d.frames.length, p50: r1(q(d.frames, 0.5)), p99: r1(q(d.frames, 0.99)), worst: r1(Math.max(0, ...d.frames)),
    longTasks: d.long.length, longMax: r1(Math.max(0, ...d.long)), longTotalMs: Math.round(d.long.reduce((a, b) => a + b, 0)), heapMb: Math.round(d.heap / 1e6), viewWidthM: Math.round(width),
    msgs, calls, inWorst: d.inWorst, ...(d.roads.length ? { roads: { n: d.roads.length, maxMs: r1(Math.max(...d.roads.map((x) => x.ms))), avgMs: r1(d.roads.reduce((a, b) => a + b.ms, 0) / d.roads.length), built: 0, tried: 0 } } : {}),
  };
}

// ---------------------------------------------------------------- another player: a bot on the world line
/** Open land near where the browser came down: no building or road within 150 m and no water, for the bot's streets. */
const openLand = () => page.evaluate(([hx, hy]) => {
  const g = (window as any).game, bs = [...g.world.buildings.values()] as { ox: number; oy: number }[];
  for (let r = 300; r <= 6000; r += 150) for (let a = 0; a < 2 * Math.PI; a += 150 / r) {
    const x = hx + r * Math.cos(a), y = hy + r * Math.sin(a);
    if (bs.some((b) => Math.abs(b.ox - x) < 150 && Math.abs(b.oy - y) < 150) || g.world.net.nearestSeg({ x, y }, 150)) continue;
    let dry = true;
    for (let dy = -120; dy <= 120 && dry; dy += 40) for (let dx = -150; dx <= 150 && dry; dx += 50) if (g.waterAt(x + dx, y + dy) > -3) dry = false;
    if (dry) return { x, y };
  }
  return null;
}, [home.x, home.y] as const);

async function builder(at: { x: number; y: number }, seconds: number, every: number): Promise<{ tried: number; built: number; texts: string[] }> {
  const w = await page.evaluate(() => { const g = (window as any).game, p = g.plane(); return p ? { x: p.window.x, y: p.window.y, k: p.window.k } : null; });
  if (!w) throw new Error('not on the plane');
  const token = await guest();
  const ws = new WebSocket(`${URL_.replace(/^http/, 'ws')}/?world`);
  const results: { ok: boolean; text: string }[] = [];
  let waiting: ((r: { ok: boolean; text: string }) => void) | null = null;
  ws.on('message', (data) => { const m = JSON.parse(String(data)) as { type: string; ok?: boolean; text?: string }; if (m.type === 'result' && waiting) { const f = waiting; waiting = null; f({ ok: !!m.ok, text: m.text ?? '' }); } });
  say('the bot is connecting');
  await new Promise<void>((r, no) => { ws.once('open', () => r()); ws.once('error', no); setTimeout(() => no(new Error('the bot could not connect')), 10_000); });
  ws.send(JSON.stringify({ type: 'hello', token }));
  await sleep(500);
  const t0 = Date.now();
  let n = 0;
  while (Date.now() - t0 < seconds * 1000) {
    // (streets 160 m long round the middle of the view, each a little further along: none on top of the last)
    const ox = at.x - 120 + (n % 4) * 60, oy = at.y - 90 + Math.floor(n / 4) * 45 + (n % 2) * 7, a = (n % 3) * 0.4;
    const dx = Math.cos(a) * 160, dy = Math.sin(a) * 160;
    const c = { p0: { x: ox, y: oy }, p1: { x: ox + dx / 3, y: oy + dy / 3 }, p2: { x: ox + (2 * dx) / 3, y: oy + (2 * dy) / 3 }, p3: { x: ox + dx, y: oy + dy } };
    const got = new Promise<{ ok: boolean; text: string }>((r) => { waiting = r; setTimeout(() => r({ ok: false, text: 'no answer' }), 8000); });
    ws.send(JSON.stringify({ type: 'edit', wx: w.x, wy: w.y, wk: w.k, cmd: { t: 'road', type: 'street', level: 0, bridge: 'auto', c } }));
    results.push(await got);
    say(`the bot's street ${n + 1}: ${results.at(-1)!.ok ? 'built' : results.at(-1)!.text}`);
    n++;
    await sleep(Math.max(0, t0 + n * every * 1000 - Date.now()));
  }
  ws.close();
  return { tried: results.length, built: results.filter((r) => r.ok).length, texts: [...new Set(results.filter((r) => !r.ok).map((r) => r.text))].slice(0, 5) };
}

// ---------------------------------------------------------------- the run
const street = await zoomFor(phone ? 300 : 700), wide = await zoomFor(4000);
say(`zoom ${Math.round(street)} for the street, ${Math.round(wide)} for 4 km`);
const out: PhaseOut[] = [];
const streetW = await camera(home.x, home.y, street);
await sleep(5000);
if (ONLY.includes('idle')) out.push(await phase('idle', 20, () => sleep(20_000), streetW));
if (ONLY.includes('pan')) { out.push(await phase('pan', 15, () => loop(15, 500, 250, 20), streetW)); await camera(home.x, home.y, street); await sleep(5000); }
let built: Awaited<ReturnType<typeof builder>> | null = null;
if (ONLY.includes('build')) {
  const land = await openLand();
  if (!land) throw new Error('no open land near for the bot to build on');
  say(`the bot builds at ${Math.round(land.x)}, ${Math.round(land.y)} (${Math.round(Math.hypot(land.x - home.x, land.y - home.y))} m from the start)`);
  await camera(land.x, land.y, street);
  await sleep(8000);
  /** Road pieces the browser holds within 250 m of the bot's spot: its streets should be among them, once it has built. */
  const near = () => page.evaluate(([x, y]) => [...(window as any).game.world.net.segs.values()].filter((s: any) => { const n = (window as any).game.world.net.nodes.get(s.a); return n && Math.hypot(n.x - x, n.y - y) < 250; }).length, [land.x, land.y] as const);
  const before = await near();
  const p = await phase('build', 40, async () => { built = await builder(land, 40, 6); await sleep(2000); }, streetW);
  const after = await near();
  say(`the browser holds ${after - before} more road pieces round the bot's streets (${before} -> ${after})`);
  fs.mkdirSync('perf-out', { recursive: true });
  await page.screenshot({ path: path.join('perf-out', `${LABEL}-${KIND}-bot-streets.png`) });
  await camera(home.x, home.y, street);
  if (p.roads && built) { p.roads.built = built!.built; p.roads.tried = built!.tried; }
  out.push(p);
}
if (ONLY.includes('pan4km')) { const w4 = await camera(home.x, home.y, wide); await sleep(5000); out.push(await phase('pan4km', 15, () => loop(15, 4000, 2000, 20), w4)); }
if (ONLY.includes('zoomout')) {
  // From the street out to a view 24 km across (the most the server sends: INTEREST.cap), over 3 s, then 12 s there.
  const pages = [page];
  for (let k = 1; k < BROWSERS; k++) { say(`browser ${k + 1} joining`); pages.push((await openPage()).page); }
  const out24 = await zoomFor(24_000);
  for (const pg of pages) await pg.evaluate(([x, y, z]) => { const v = (window as any).game.view; v.target = { x, y }; v.zoom = z; v.updateCamera(); v.invalidate(); }, [home.x, home.y, street] as const);
  await sleep(10_000);
  const mem: { rssMb: number; heapMb: number }[] = [];
  let polling = true;
  const poll = (async () => {
    while (polling) {
      try { const h = (await (await fetch(`${URL_}/health?shard=nyc`, { signal: AbortSignal.timeout(2000) })).json()) as { front?: { rssMb: number; heapMb: number }; memoryMb?: number }; mem.push(h.front ?? { rssMb: h.memoryMb ?? 0, heapMb: 0 }); } catch { mem.push({ rssMb: -1, heapMb: -1 }); }
      await sleep(250);
    }
  })();
  const p = await phase('zoomout', 15, async () => {
    await Promise.all(pages.map((pg) => pg.evaluate(([from, to]) => new Promise<void>((done) => {
      const v = (window as any).game.view, start = performance.now();
      const step = (t: number) => { const s = Math.min(1, (t - start) / 3000); v.zoom = from * Math.pow(to / from, s); v.updateCamera(); v.invalidate(); if (s < 1) requestAnimationFrame(step); else done(); };
      requestAnimationFrame(step);
    }), [street, out24] as const)));
    await sleep(12_000);
  }, 24_000, pages);
  polling = false;
  await poll;
  const ok = mem.filter((m) => m.rssMb >= 0);
  p.front = { rssMb: Math.max(0, ...ok.map((m) => m.rssMb)), heapMb: Math.max(0, ...ok.map((m) => m.heapMb)), samples: mem.length };
  if (ok.length < mem.length) say(`/health did not answer ${mem.length - ok.length} of ${mem.length} times during the zoom-out`);
  out.push(p);
}
await browser.close().catch(() => {});

// ---------------------------------------------------------------- the table
console.log(`\n${LABEL} (${KIND}, ${renderer}), loaded in ${Math.round(loadMs / 1000)} s`);
console.log('phase   | view m | frames | p50 ms | p99 ms | worst ms | long>50 | long max | long total | heap MB | slowest messages (max ms, n)');
for (const p of out) {
  const top = Object.entries(p.msgs).slice(0, 4).map(([k, m]) => `${k} ${m.maxMs}/${m.n}`).join(', ');
  console.log(`${p.phase.padEnd(7)} | ${String(p.viewWidthM).padStart(6)} | ${String(p.frames).padStart(6)} | ${String(p.p50).padStart(6)} | ${String(p.p99).padStart(6)} | ${String(p.worst).padStart(8)} | ${String(p.longTasks).padStart(7)} | ${String(p.longMax).padStart(8)} | ${String(p.longTotalMs).padStart(10)} | ${String(p.heapMb).padStart(7)} | ${top}`);
}
for (const p of out.filter((x) => x.phase === 'zoomout')) {
  const all = [p, ...(p.others ?? [])], biggest = Math.max(...all.flatMap((x) => Object.values(x.msgs).map((m) => m.biggestKb)));
  console.log(`zoom-out, ${all.length} browser(s): biggest message ${biggest} KB; world:buildings handler max ${all.map((x) => x.msgs['world:buildings']?.maxMs ?? 0).join(' / ')} ms; long tasks max ${all.map((x) => x.longMax).join(' / ')} ms; worst frame ${all.map((x) => x.worst).join(' / ')} ms; front peak rss ${p.front?.rssMb} MB (all its threads), heap ${p.front?.heapMb} MB (${p.front?.samples} samples)`);
}
console.log('the game\'s own calls, by the longest one (ms longest / ms in all / times):');
for (const p of out) console.log(`  ${p.phase.padEnd(7)} ${Object.entries(p.calls ?? {}).slice(0, 7).map(([k, c]) => `${k} ${c.maxMs}/${c.totalMs}/${c.n}`).join(', ')}\n          in the worst gap (${p.worst} ms): ${p.inWorst?.join(', ') || 'none of them'}`);
const b = out.find((p) => p.phase === 'build');
if (b) console.log(`another player's street: ${b.roads ? `${b.roads.n} road messages, handler max ${b.roads.maxMs} ms, avg ${b.roads.avgMs} ms; ${b.roads.built}/${b.roads.tried} built` : `no road messages arrived (${JSON.stringify(built)})`}`);
if (errors.length) console.log(`page errors: ${errors.slice(0, 5).join(' | ')}`);
fs.mkdirSync('perf-out', { recursive: true });
const file = path.join('perf-out', `${LABEL}-${KIND}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
fs.writeFileSync(file, JSON.stringify({ label: LABEL, kind: KIND, url: URL_, renderer, loadMs, home, phases: out, built, errors: errors.slice(0, 20) }, null, 1));
console.log(`saved ${file}`);
process.exit(0);
