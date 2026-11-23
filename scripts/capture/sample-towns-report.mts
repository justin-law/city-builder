/**
 * The sample towns' report (scripts/capture/sample-towns.mts made the pictures and towns.json): one section a region, its overview and
 * two closer views, captioned with what was built in each zone. Writes <dir>/index.html (a whole page, to open from the folder) and
 * <dir>/page.html (the same, without the document's own skeleton, to publish as an artifact with the pictures beside it).
 *
 *   node --import tsx scripts/capture/sample-towns-report.mts <dir> [<before prefix> <notes.json>]
 *
 * With a before prefix (where the earlier pictures are, relative to the page) and notes (audit-notes.json: the real places each region was
 * compared with, what was fixed, what is left), each region shows its town before and after, and its notes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { REGIONS } from '../../src/world/regions';
import { modelName, type SizeId } from '../../src/world/sizes';
import { ZONES, type ZoneId } from '../../src/world/zoning';
import type { BuildingKind } from '../../src/world/buildings';

const dir = path.resolve(process.argv[2] ?? 'data/terrain-out/sample-towns');
const before = process.argv[3], notes = process.argv[4] ? JSON.parse(fs.readFileSync(process.argv[4], 'utf8')) as Record<string, { places?: string[]; fixed?: string[]; left?: string[] }> : null;
const towns = JSON.parse(fs.readFileSync(path.join(dir, 'towns.json'), 'utf8')) as { region: string; counts: Record<string, number> }[];
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const GROUPS: [string, ZoneId[]][] = [['Homes', ['res-low', 'res-med', 'res-high', 'res-tower']], ['Shops', ['com-low', 'com-med']], ['Jobs', ['office', 'com-high', 'com-tower', 'industrial']]];

function zoneLines(counts: Record<string, number>): string {
  const by = new Map<ZoneId, [string, number][]>();
  for (const [k, n] of Object.entries(counts)) {
    const [zone, model] = k.split(' ') as [ZoneId, string];
    const [kind, size] = model.split(':') as [BuildingKind, SizeId | undefined];
    (by.get(zone) ?? by.set(zone, []).get(zone)!).push([modelName(kind, size ?? 'medium'), n]);
  }
  return GROUPS.map(([group, zones]) => `<div class="group"><h4>${group}</h4><ul>${zones.filter((z) => by.has(z)).map((z) => {
    const models = by.get(z)!.sort((a, b) => b[1] - a[1]).map(([m, n]) => `${esc(m)} <span class="n">${n}</span>`).join(', ');
    return `<li><b>${esc(ZONES[z].name)}</b> <span class="code">${ZONES[z].short}</span>: ${models}</li>`;
  }).join('')}</ul></div>`).join('');
}

const sections = towns.map(({ region, counts }) => {
  const name = REGIONS.find((r) => r.key === region)?.name ?? region, total = Object.values(counts).reduce((a, b) => a + b, 0);
  return `<section id="${region}">
  <header class="rhead"><h2>${esc(name)}</h2><p class="meta">${total} buildings · every zone</p></header>
  ${notes?.[region] ? `<div class="notes"><p><b>Compared with</b> ${esc((notes[region].places ?? []).join(', '))}.</p><ul>${(notes[region].fixed ?? []).map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>` : ''}
  ${before ? `<div class="pair"><figure><img src="${before}${region}-town.jpg" alt="${esc(name)}: the town before the audit" loading="lazy" width="1600" height="900"><figcaption>Before the audit.</figcaption></figure><figure><img src="${region}-town.jpg" alt="${esc(name)}: the town after the audit" loading="lazy" width="1600" height="900"><figcaption>After.</figcaption></figure></div>` : ''}
  <figure class="wide"${before ? ' hidden' : ''}><img src="${region}-town.jpg" alt="${esc(name)}: the whole sample town from above at three quarters" loading="lazy" width="1600" height="900"><figcaption>The town. Front to back: houses; townhouses and corner shops; apartments and shops and malls; offices and downtown; apartment towers and office towers; industry.</figcaption></figure>
  <div class="pair">
    <figure><img src="${region}-homes.jpg" alt="${esc(name)}: the homes up close" loading="lazy" width="1600" height="900"><figcaption>Homes, with corner shops and the first apartments.</figcaption></figure>
    <figure><img src="${region}-centre.jpg" alt="${esc(name)}: offices, downtown and towers up close" loading="lazy" width="1600" height="900"><figcaption>The centre: offices, downtown, towers, and the shops and industry beside them.</figcaption></figure>
  </div>
  <div class="zones">${zoneLines(counts)}</div>
</section>`;
}).join('\n');

const nav = towns.map(({ region }) => `<a href="#${region}">${esc(REGIONS.find((r) => r.key === region)?.name ?? region)}</a>`).join('');
const body = `<title>Sample Towns by Region</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600&family=Inter:wght@400;500;600&display=swap">
<style>
/* Layout: one column of regions, a wrapping index of them at the top; each region a wide overview over two close views, then its zones. */
:root { --bg: #f3f5f2; --panel: #ffffff; --fg: #1e2520; --muted: #5d6a61; --line: #d5ddd6; --accent: #2f7a4a; --code: #e6ede7;
  --display: "Space Grotesk", "Segoe UI", system-ui, sans-serif; --text: "Inter", "Segoe UI", system-ui, sans-serif; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --bg: #141a16; --panel: #1c2420; --fg: #e4ebe5; --muted: #9aa89f; --line: #2e3a33; --accent: #6cc28b; --code: #26312b; color-scheme: dark } }
:root[data-theme="dark"] { --bg: #141a16; --panel: #1c2420; --fg: #e4ebe5; --muted: #9aa89f; --line: #2e3a33; --accent: #6cc28b; --code: #26312b; color-scheme: dark }
body { background: var(--bg); color: var(--fg); font: 15px/1.55 var(--text); padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); padding-block: 24px 48px; }
main { max-width: 1240px; margin: 0 auto; display: flex; flex-direction: column; gap: 40px; }
h1, h2, h4 { font-family: var(--display); text-wrap: balance; margin: 0; }
h1 { font-size: clamp(26px, 4vw, 38px); font-weight: 600; }
.intro { display: flex; flex-direction: column; gap: 10px; max-width: 70ch; }
.intro p { margin: 0; color: var(--muted); }
nav { display: flex; flex-wrap: wrap; gap: 6px; }
nav a { font-size: 13px; color: var(--fg); text-decoration: none; border: 1px solid var(--line); background: var(--panel); border-radius: 999px; padding: 3px 11px; }
nav a:hover, nav a:focus-visible { border-color: var(--accent); color: var(--accent); outline: none; }
section { display: flex; flex-direction: column; gap: 14px; padding-top: 22px; border-top: 1px solid var(--line); scroll-margin-top: 12px; }
.rhead { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 14px; }
h2 { font-size: 24px; font-weight: 600; }
.meta { margin: 0; color: var(--muted); font-size: 13px; letter-spacing: 0.02em; }
figure { margin: 0; display: flex; flex-direction: column; gap: 6px; min-width: 0; }
figure img { width: 100%; height: auto; border-radius: 6px; display: block; background: var(--code); }
figcaption { font-size: 13px; color: var(--muted); }
.pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); gap: 14px; }
.zones { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: 14px; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 14px 16px; }
.group { min-width: 0; }
.group h4 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--accent); margin-bottom: 4px; }
.group ul { margin: 0; padding-left: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; font-size: 13.5px; }
.code { font: 600 11px var(--text); background: var(--code); border-radius: 4px; padding: 0 5px; }
.n { color: var(--muted); font-variant-numeric: tabular-nums; }
.notes { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 12px 16px; font-size: 14px; max-width: 90ch; }
.notes p { margin: 0 0 6px; } .notes ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 3px; }
.all { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); gap: 14px; }
.all h3 { font: 600 15px var(--display); margin: 0 0 6px; } .all ul { margin: 0; padding-left: 18px; font-size: 14px; display: flex; flex-direction: column; gap: 3px; }
</style>
<main>
  <div class="intro">
    <h1>Sample Towns by Region</h1>
    <p>The same small town built in each of the game's ${towns.length} architecture regions: six avenues, each side zoned and built out with what its zone grows. Homes at every density, shops, offices, downtown, towers and industry. Each region builds its own designs, beside models shared across regions.${before ? ' Audited on 23 November: every model checked for floating, clipping and flicker, and each region compared with real places; the town before the audit beside the town after it.' : ''}</p>
    ${notes?._all ? `<div class="all notes"><div><h3>Fixed in every region</h3><ul>${(notes._all.fixed ?? []).map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div><div><h3>Still to do</h3><ul>${(notes._all.left ?? []).map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div></div>` : ''}
    <nav aria-label="Regions">${nav}</nav>
  </div>
${sections}
</main>`;
fs.writeFileSync(path.join(dir, 'page.html'), body);
fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${body.replace('<main>', '</head><body><main>')}</body></html>`);
console.log('wrote', path.join(dir, 'index.html'));
