// Drives audit/index.html in headless Chromium (vite dev server on 5181): node scripts/audit-render.cjs jobs.json outdir
// jobs: [{ name, region, kind, s, size?, views: [view...], fight?: bool, night?: bool, reversed?: bool }]
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
(async () => {
  const [jobsFile, outDir] = process.argv.slice(2);
  const jobs = JSON.parse(fs.readFileSync(jobsFile, 'utf8'));
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error') console.error('page:', m.text()); });
  page.on('pageerror', (e) => console.error('pageerror:', e.message));
  await page.goto('http://localhost:5181/audit/index.html');
  await page.waitForFunction(() => document.title === 'ready', null, { timeout: 120000 });
  const W = Number(process.env.W ?? 640), H = Number(process.env.H ?? 480);
  let rev = null;
  const results = [];
  for (const j of jobs) {
    const want = j.reversed ?? true;
    if (rev === null || rev.want !== want) rev = { want, got: await page.evaluate(([w, h, r]) => window.audit.setup(w, h, r), [W, H, want]) };
    let info;
    try { info = await page.evaluate((o) => window.audit.model(o), { region: j.region ?? null, kind: j.kind, s: j.s, size: j.size }); }
    catch (e) { results.push({ ...j, error: String(e) }); continue; }
    const shots = {};
    for (const v of j.views) {
      const r = j.fight ? await page.evaluate((o) => window.audit.fights(o), { view: v, dist: j.dist, eps: j.eps, probe: j.probe }) : await page.evaluate((o) => window.audit.shot(o), { view: v, night: !!j.night, dist: j.dist });
      if (j.save !== false && (!j.fight || r.fight > (j.min ?? 0) || j.saveAll)) {
        const f = path.join(outDir, `${j.name}-${v}${j.fight ? '-fight' : ''}.png`);
        fs.writeFileSync(f, Buffer.from(r.url.split(',')[1], 'base64'));
      }
      shots[v] = r.probe ? [r.fight, r.probe] : r.fight;
    }
    results.push({ ...j, info, fight: shots, reversed: rev.got.reversed });
    if (results.length % 25 === 0) console.error(results.length, '/', jobs.length);
  }
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 1));
  await browser.close();
})();
