/**
 * Do rooftop signs go when their buildings do, online? The game in a real Chrome against a local server (a COPY of a data
 * folder: this builds and bulldozes), offices placed along a new street beside where the browser comes down, then knocked down
 * each of the ways a player can, with a count each time of the signs still drawn where an office was.
 *
 *   node --import tsx scripts/sign-check.mts --url http://127.0.0.1:8797
 *
 * Needs playwright (see scripts/client-perf.mts). Exits 1 if a sign outlives its building.
 */
import { chromium, type Page } from 'playwright';

const argv = process.argv.slice(2);
const URL_ = (argv[argv.indexOf('--url') + 1] ?? 'http://127.0.0.1:8797').replace(/\/$/, '');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(), say = (s: string) => console.log(`[${Math.round((Date.now() - t0) / 1000)} s] ${s}`);
const guest = async () => ((await (await fetch(`${URL_}/api/guest`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.251.1.${1 + Math.floor(Math.random() * 250)}` }, body: '{}' })).json()) as { token: string }).token;

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 800 } });
await ctx.addInitScript('globalThis.__name = (f) => f;');
await ctx.addInitScript((token: string) => { localStorage.setItem('oml-token', token); }, await guest());
const page: Page = await ctx.newPage();
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)));
await page.goto(`${URL_}/`, { waitUntil: 'load' });
await page.waitForFunction(() => { const g = (window as any).game; return !!g?.world?.buildings && g.world.buildings.size > 500 && !document.querySelector('#loading:not([hidden])'); }, null, { timeout: 180_000, polling: 500 });
say('in the game');

let bad = 0;
// 0. Somewhere else altogether (ONLY=jump): from the city the browser comes down in to open country far away and on to more
//    of it, the camera still zooming as it lands (as coming down from the globe does), and what of the city is still drawn
//    round the camera each time: rooftop signs and streetlights, against the buildings the browser holds.
if (process.env.ONLY === 'jump') {
  const drawn = () => page.evaluate(() => {
    const g = (window as any).game, v = g.view.groundBounds();
    let signs = 0, lamps = 0;
    const up = (m: any) => { let y = 0; for (let o = m; o; o = o.parent) { if (o.visible === false) return false; y += o.position?.y ?? 0; } return y > -1000; };
    g.view.scene.traverse((m: any) => { if (m.isMesh && m.material?.map && m.material.type === 'MeshBasicMaterial' && m.geometry?.attributes?.position && up(m)) signs += m.geometry.attributes.position.count / 8; });
    g.streetlights.group.traverse((m: any) => { if (m.isInstancedMesh && up(m)) lamps = Math.max(lamps, m.count); });
    return { signs: Math.round(signs), lamps, buildings: g.world.buildings.size, withSigns: [...g.world.buildings.values()].filter((b: any) => b.sign).length, view: Math.round(v.x1 - v.x0) };
  });
  /** Land at a place with the camera on the move: it zooms for `ms` more, then rests. */
  const land = (lat: number, lon: number, ms = 1500) => page.evaluate(([lat, lon, ms]) => new Promise<void>((done) => {
    const g = (window as any).game, pl = g.plane(), z = g.view.zoom, t0 = performance.now();
    const nudge = () => { g.view.zoom = z * (1 + 0.02 * Math.sin((performance.now() - t0) / 60)); g.view.updateCamera(); g.view.invalidate(); };
    // (two frames of movement first, so that the game knows the camera is moving when the window lands)
    nudge();
    requestAnimationFrame(() => { nudge(); requestAnimationFrame(() => {
      const to = pl.goTo({ lat, lon });
      g.view.target = to; g.view.updateCamera(); pl.send({ type: 'view', ...g.view.groundBounds() });
      const more = () => { if (performance.now() - t0 > ms) { g.view.zoom = z; g.view.updateCamera(); g.view.invalidate(); done(); return; } nudge(); requestAnimationFrame(more); };
      more();
    }); });
  }), [lat, lon, ms] as const);
  let worst = 0;
  const watch = async (what: string, built = false) => {
    let line = '';
    for (const ms of [0, 500, 1000, 2000, 4000, 8000]) {
      await sleep(ms ? ms - [0, 500, 1000, 2000, 4000, 8000][[0, 500, 1000, 2000, 4000, 8000].indexOf(ms) - 1] : 0);
      const d = await drawn();
      line += `  +${ms / 1000} s ${d.signs} signs, ${d.lamps} lamps (${d.withSigns} of ${d.buildings} buildings have signs)`;
      if (!built) worst = Math.max(worst, d.signs, d.lamps);
    }
    say(`${what}:${line}`);
  };
  await sleep(4000);
  const before = await drawn();
  say(`in the city: ${before.signs} signs and ${before.lamps} streetlights drawn; ${before.buildings} buildings held, ${before.withSigns} with signs; the view is ${before.view} m across`);
  const from = await page.evaluate(() => { const g = (window as any).game; return g.plane().latLon(g.view.target); });
  // Trip after trip without a rest (off again before the camera has been still a second): the same signs at every landing.
  for (const [name, lat, lon] of [['Hormuz', 26.6, 56.3], ['the Sahara', 23.5, 12.0], ['the Pacific', -10.0, -140.0]] as const) {
    await land(lat, lon, 600);
    const d = await drawn();
    worst = Math.max(worst, d.signs, d.lamps);
    say(`a quick stop in ${name}: ${d.signs} signs, ${d.lamps} lamps drawn (${d.withSigns} of ${d.buildings} buildings have signs)`);
  }
  await land(from.lat, from.lon);
  await watch('back in the city', true);
  // (nothing built at any of these: the Strait of Hormuz, the Sahara, the Pacific, Patagonia)
  for (const [name, lat, lon] of [['Hormuz', 26.6, 56.3], ['the Sahara', 23.5, 12.0], ['the Pacific', -10.0, -140.0], ['Patagonia', -47.0, -70.5]] as const) { await land(lat, lon); await watch(`landed in ${name}`); }
  await land(from.lat, from.lon);
  await watch('back in the city', true);
  const back = await drawn();
  if (worst > 0) { bad++; say(`signs or streetlights were drawn where nothing is built: ${worst} at the most   <-- the city's, carried along`); }
  if (back.withSigns && back.signs < back.withSigns) { bad++; say('back in the city, its signs did not come back'); }
  console.log(errors.length ? `page errors: ${errors.slice(0, 5).join(' | ')}` : 'no page errors');
  await browser.close();
  process.exit(bad ? 1 : 0);
}
const home = await page.evaluate(() => { const v = (window as any).game.view; return { x: v.target.x, y: v.target.y }; });
const camera = (x: number, y: number, zoom?: number) => page.evaluate(([x, y, zoom]) => { const v = (window as any).game.view; v.target = { x, y }; if (zoom) v.zoom = zoom; v.updateCamera(); v.invalidate(); }, [x, y, zoom ?? 0] as const);
/** Open land round a spot, once the browser has what is built there: nothing within 300 m, and dry. */
const openLand = (hx: number, hy: number) => page.evaluate(([hx, hy]) => {
  const g = (window as any).game, bs = [...g.world.buildings.values()] as { ox: number; oy: number }[];
  for (let r = 0; r <= 1500; r += 150) for (let a = 0; a < 2 * Math.PI; a += 150 / Math.max(150, r)) {
    const x = hx + r * Math.cos(a), y = hy + r * Math.sin(a);
    if (bs.some((b) => Math.abs(b.ox - x) < 300 && Math.abs(b.oy - y) < 500) || g.world.net.nearestSeg({ x, y }, 450)) continue;
    let dry = true;
    for (let dy = -300; dy <= 700 && dry; dy += 50) for (let dx = -250; dx <= 250 && dry; dx += 50) if (g.waterAt(x + dx, y + dy) > -3) dry = false;
    if (dry) return { x, y };
  }
  return null;
}, [hx, hy] as const);
let land: { x: number; y: number } | null = null;
for (const [dx, dy] of [[6000, -6000], [-6000, -6000], [6000, 6000], [-6000, 6000], [0, -8000], [8000, 0], [-8000, 0], [0, 8000]].slice(Number(process.env.START ?? 0))) {
  await camera(home.x + dx, home.y + dy);
  await sleep(6000);
  land = await openLand(home.x + dx, home.y + dy);
  if (land) break;
}
if (!land) throw new Error('no open land near');
await camera(land.x, land.y);
await sleep(6000);
say(`building at ${Math.round(land.x)}, ${Math.round(land.y)}`);

/** An edit sent as the game sends it, and what the server said. */
const cmd = (c: object) => page.evaluate((c) => new Promise<{ ok: boolean; text: string }>((resolve) => {
  const g = (window as any).game, was = g.hud.onMessage;
  const t = setTimeout(() => { g.hud.onMessage = was; resolve({ ok: false, text: 'no answer' }); }, 6000);
  g.hud.onMessage = (text: string, bad?: boolean) => { clearTimeout(t); g.hud.onMessage = was; was.call(g.hud, text, bad); resolve({ ok: !bad, text }); };
  g.tools.remote(c);
}), c);
/** Offices the browser holds in the patch, and the signs drawn within 25 m of where each of these places is. */
const offices = () => page.evaluate(([x, y]) => [...(window as any).game.world.buildings.values()].filter((b: any) => Math.hypot(b.ox - x, b.oy - y) < 2500 && b.sign).map((b: any) => ({ id: b.id, kind: b.kind, x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2, sign: b.sign.text })), [land.x, land.y] as const);
const signsNear = (ps: { x: number; y: number }[]) => page.evaluate((ps) => {
  const scene = (window as any).game.view.scene, n = ps.map(() => 0);
  scene.traverse((m: any) => {
    if (!m.isMesh || !m.material?.map || m.material.type !== 'MeshBasicMaterial' || !m.geometry?.attributes?.position) return;
    const pos = m.geometry.attributes.position, ox = m.parent?.position?.x ?? 0, oz = m.parent?.position?.z ?? 0;
    for (let k = 0; k < pos.count; k++) { const x = pos.getX(k) + ox, y = -(pos.getZ(k) + oz); ps.forEach((p, i) => { if (Math.hypot(p.x - x, p.y - y) < 45) n[i]++; }); }
  });
  return n;
}, ps);

let row = 0;
/** A street with offices along it, a row further up each time; where they stand. */
async function build(): Promise<{ id: number; x: number; y: number }[]> {
  const y = land!.y - 200 + row++ * 260, x = land!.x - 150;
  const r = await cmd({ t: 'road', type: 'street', level: 0, bridge: 'auto', c: { p0: { x, y }, p1: { x: x + 100, y }, p2: { x: x + 200, y }, p3: { x: x + 300, y } } });
  if (!r.ok) throw new Error(`the street: ${r.text}`);
  const had = new Set((await offices()).map((o) => o.id));
  for (const [dx, side] of [[60, 1], [200, 1], [60, -1], [200, -1]]) { const p = await cmd({ t: 'place', kind: 'office', p: { x: x + dx, y: y + side * 25 } }); if (!p.ok) say(`an office: ${p.text}`); }
  await sleep(2500);
  const mine = (await offices()).filter((o) => !had.has(o.id));
  const drawn = await signsNear(mine);
  say(`${mine.length} offices built (${mine.map((o) => o.sign).join(', ')}), signs drawn at ${drawn.filter((n) => n > 0).length} of them`);
  // (only those whose sign was found where it was looked for: a big lot's sign can stand further off than that)
  const seen = mine.filter((_, k) => drawn[k] > 0);
  if (!seen.length) throw new Error('the offices or their signs did not appear: nothing to check');
  return seen;
}
async function check(what: string, at: { id: number; x: number; y: number }[], wait = 3000): Promise<void> {
  await sleep(wait);
  const held = new Set((await offices()).map((o) => o.id)), still = at.filter((o) => held.has(o.id)).length, signs = (await signsNear(at)).filter((n) => n > 0).length;
  say(`${what}: ${still} of ${at.length} offices still held, signs still drawn at ${signs}${signs > still ? '   <-- signs without their buildings' : ''}`);
  if (signs > still) bad++;
}
const knock = (o: { x: number; y: number }) => cmd({ t: 'bulldoze', p: { x: o.x, y: o.y } });

const GROWN_ONLY = !!process.env.ONLY;
if (!GROWN_ONLY) {
// 1. One at a time, the camera still.
let at = await build();
for (const o of at) { const r = await knock(o); if (!r.ok) say(`bulldoze: ${r.text}`); await sleep(400); }
await check('bulldozed one at a time', at);

// 2. All at once (as a drag over them does).
at = await build();
await Promise.all(at.map(knock));
await check('bulldozed together', at);

// 3. With the camera moving between each (a pan with the bulldozer in hand).
at = await build();
for (const [k, o] of at.entries()) { await camera(land.x + 40 * (k + 1), land.y + 30 * (k + 1)); await knock(o); await camera(land.x - 40 * (k + 1), land.y); }
await check('bulldozed while panning', at, 5000);
await camera(land.x, land.y);

// 4. Renamed, then bulldozed.
at = await build();
for (const [k, o] of at.entries()) { await cmd({ t: 'rename', p: { x: o.x, y: o.y }, name: `Office ${k}` }); await knock(o); }
await check('renamed and bulldozed', at);

// 5. Zoomed out to bulldoze, then back in.
at = await build();
const zoom = await page.evaluate(() => (window as any).game.view.zoom);
await camera(land.x, land.y, zoom * 6);
await sleep(2000);
for (const o of at) await knock(o);
await sleep(1500);
await camera(land.x, land.y, zoom);
await check('bulldozed zoomed out, then zoomed in', at, 5000);

// 6. Their street bulldozed from under them is not a demolition; a road drawn through them is.
at = await build();
const mid = at[1];
await cmd({ t: 'road', type: 'street', level: 0, bridge: 'auto', c: { p0: { x: mid.x, y: mid.y - 60 }, p1: { x: mid.x, y: mid.y - 20 }, p2: { x: mid.x, y: mid.y + 20 }, p3: { x: mid.x, y: mid.y + 60 } } });
await check('a road drawn through one', at);

}

// 11. Bulldozed just after a pan, and a road begun straight away (the way a block is cleared to build it again): with the
//     start of a road in hand the scenery waits, so nothing is redrawn under the pencil.
if (!process.env.ONLY || process.env.ONLY === 'road') {
  const screen = (p: { x: number; y: number }) => page.evaluate((p) => { const g = (window as any).game, r = g.view.host.getBoundingClientRect(), q = g.view.toScreen(p); return { x: q.x + r.left, y: q.y + r.top }; }, p);
  const at11 = await build();
  await camera(land!.x + 60, land!.y + 40);
  await sleep(100);
  await camera(land!.x, land!.y);
  await Promise.all(at11.map(knock));
  await page.evaluate(() => (window as any).game.tools.setTool('road'));
  const q = await screen({ x: land!.x - 220, y: at11[0].y });
  await page.mouse.click(q.x, q.y);
  say(`a road begun: ${await page.evaluate(() => (window as any).game.tools.busy())}`);
  await check('bulldozed just after a pan, a road begun at once (8 s on, the road still in hand)', at11, 8000);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await check('and with the road put down', at11, 4000);
}

// 10. The city's thread dies and comes back (KILL_FILE: touched, the server ends its cities' threads), the browser comes back
//     to it by itself, and then the offices are bulldozed.
if (process.env.KILL_FILE && (!process.env.ONLY || process.env.ONLY === 'kill')) {
  const at10 = await build();
  await sleep(11_000); // (so the offices are in the city's save: ten seconds after an edit)
  (await import('node:fs')).writeFileSync(process.env.KILL_FILE, '');
  say('the city thread is ended');
  await sleep(25_000);
  const back = (await offices()).filter((o) => at10.some((x) => Math.hypot(x.x - o.x, x.y - o.y) < 5));
  say(`after coming back the browser holds ${back.length} of the ${at10.length} offices, signs drawn at ${(await signsNear(at10)).filter((n) => n > 0).length}`);
  for (const o of back) { const r = await knock(o); if (!r.ok) say(`bulldoze: ${r.text}`); await sleep(300); }
  await sleep(4000);
  const held = (await offices()).filter((o) => at10.some((x) => Math.hypot(x.x - o.x, x.y - o.y) < 5)).length, signs = (await signsNear(at10)).filter((n) => n > 0).length;
  say(`bulldozed after the city came back: ${held} offices still held there, signs still drawn at ${signs}${signs > held ? '   <-- signs without their buildings' : ''}`);
  if (signs > held) bad++;
}

// 9. With the mouse, as a player does it: the bulldozer picked, then a box dragged over the offices and their street; and clicks.
if (!process.env.ONLY || process.env.ONLY === 'mouse') {
  const screen = (p: { x: number; y: number }) => page.evaluate((p) => { const g = (window as any).game, r = g.view.host.getBoundingClientRect(), q = g.view.toScreen(p); return { x: q.x + r.left, y: q.y + r.top }; }, p);
  let at9 = await build();
  await page.evaluate(() => (window as any).game.tools.setTool('bulldoze'));
  const xs = at9.map((o) => o.x), ys = at9.map((o) => o.y);
  const a = await screen({ x: Math.min(...xs) - 70, y: Math.min(...ys) - 70 }), b = await screen({ x: Math.max(...xs) + 70, y: Math.max(...ys) + 70 });
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 8 });
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
  await check('a box dragged over them with the bulldozer', at9, 4000);
  await check('the same, 10 s on', at9, 6000);
  at9 = await build();
  await page.evaluate(() => (window as any).game.tools.setTool('bulldoze'));
  for (const o of at9) { const q = await screen(o); await page.mouse.move(q.x, q.y, { steps: 4 }); await page.mouse.click(q.x, q.y); await sleep(350); }
  await check('clicked one after another with the bulldozer', at9, 4000);

}

// 8. The same with the town changing all the while (a city catching up on its growth, other players building): something
//    else changes every 300 ms, here the zoning of a street further up, from before the pan until well after.
if (!process.env.ONLY || process.env.ONLY === 'busy') {
  const at8 = await build();
  const y = land!.y - 200 + row++ * 260, x = land!.x - 150;
  await cmd({ t: 'road', type: 'street', level: 0, bridge: 'auto', c: { p0: { x, y }, p1: { x: x + 100, y }, p2: { x: x + 200, y }, p3: { x: x + 300, y } } });
  await page.evaluate(([x, y]) => { let k = 0; (window as any).__busy = setInterval(() => (window as any).game.tools.remote({ t: 'zone', p: { x: x + 150, y: y + 15 }, zone: k++ % 2 ? 'res-low' : 'com-low' }), 300); }, [x, y] as const);
  await sleep(1500);
  for (const [k, o] of at8.entries()) { await camera(land!.x + 40 * (k + 1), land!.y + 30 * (k + 1)); await knock(o); await camera(land!.x - 40 * (k + 1), land!.y); }
  await camera(land!.x, land!.y);
  await check('bulldozed after a pan, the town changing every 300 ms (6 s on)', at8, 6000);
  await check('the same, 12 s on', at8, 6000);
  await page.evaluate(() => clearInterval((window as any).__busy));
  await check('once the town is still again', at8, 5000);
}

// 7. Offices the city grew on zoned land, bulldozed: what regrows there is a building site for a while.
if (!process.env.ONLY || process.env.ONLY === 'grown') {
  const y = land!.y - 200 + row++ * 260, x = land!.x - 150;
  await cmd({ t: 'road', type: 'avenue', level: 0, bridge: 'auto', c: { p0: { x, y }, p1: { x: x + 100, y }, p2: { x: x + 200, y }, p3: { x: x + 300, y } } });
  const had = new Set((await offices()).map((o) => o.id));
  for (const dx of [40, 120, 200, 280]) for (const side of [18, -18]) await cmd({ t: 'zone', p: { x: x + dx, y: y + side }, zone: 'office' });
  let grown: Awaited<ReturnType<typeof offices>> = [];
  for (let k = 0; k < 40 && grown.length < 2; k++) { await sleep(3000); grown = (await offices()).filter((o) => !had.has(o.id)); }
  say(`${grown.length} grew with signs: ${grown.map((o) => `${o.kind} ${o.sign}`).join(', ')}`);
  await sleep(4000);
  for (const o of grown) { const r = await knock(o); if (!r.ok) say(`bulldoze: ${r.text}`); }
  for (const wait of [1500, 3000, 6000, 12000]) {
    await sleep(wait);
    const now = await page.evaluate(([x, y]) => { const g = (window as any).game; return [...g.world.buildings.values()].filter((b: any) => Math.abs(b.ox - x - 150) < 220 && Math.abs(b.oy - y) < 120).map((b: any) => ({ id: b.id, kind: b.kind, sign: !!b.sign, site: g.constructions.building.has(b.id) })); }, [x, y] as const);
    const signs = (await signsNear(grown)).filter((n) => n > 0).length, goneIds = grown.filter((o) => !now.some((b) => b.id === o.id)).length;
    say(`+${wait} ms: ${goneIds} of ${grown.length} gone; there now: ${now.map((b) => `${b.kind}${b.sign ? '*' : ''}${b.site ? ' (site)' : ''}`).join(', ') || 'nothing'}; signs near the old ones: ${signs}`);
  }
}

console.log(errors.length ? `page errors: ${errors.slice(0, 5).join(' | ')}` : 'no page errors');
await browser.close();
process.exit(bad ? 1 : 0);
