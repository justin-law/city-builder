/**
 * A top-down plan of a zoned, grown-out block (see measure-street-wall.mts) as a PNG: roads, lots, and the blocks standing on them,
 * the probe line of the street wall in red where it finds a gap. For looking at lot packing without the game.
 *
 *   node --import tsx scripts/plan-street-wall.mts <zone> <out.png> [block metres] --playwright <path to a node_modules/playwright>
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { curveSamples, localPoint, lotCorners } from '../src/world/buildings';
import { growOut, zonedGrid } from '../src/world/streetWall';
import type { ZoneId } from '../src/world/zoning';

const argv = process.argv.slice(2), zone = argv[0] as ZoneId, out = path.resolve(argv[1]), B = Number(argv[2] && !argv[2].startsWith('--') ? argv[2] : 120);
const pw = argv.includes('--playwright') ? path.resolve(argv[argv.indexOf('--playwright') + 1]) : 'playwright';
const w = zonedGrid(zone, B);
growOut(w, zone);
const X0 = -1500 + B * 0.5, Y0 = -400 + B * 0.5, S = B * 2, K = 1200 / S; // (the middle block and half of each round it)
const P = (p: { x: number; y: number }) => `${((p.x - X0) * K).toFixed(1)},${((Y0 + S - p.y) * K).toFixed(1)}`;
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200" style="background:#7fb25e">`;
for (const s of w.net.segs.values()) svg += `<polyline points="${curveSamples(w.net.cubic(s)).map(P).join(' ')}" stroke="#555" stroke-width="${(w.net.halfWidth(s) * 2 + 3.6) * K}" fill="none"/>`;
for (const b of w.buildings.values()) {
  svg += `<polygon points="${lotCorners(b).map(P).join(' ')}" fill="#cfc8b8" stroke="#333" stroke-width="1"/>`;
  for (const k of b.blocks) if ((k.y0 ?? 0) === 0 && k.h >= 2.5 && Math.min(k.w, k.d) >= 1) svg += `<polygon points="${[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, c]) => P(localPoint(b, k.u + (a * k.w) / 2, k.v + (c * k.d) / 2))).join(' ')}" fill="${k.color}" stroke="#000" stroke-width="0.5"/>`;
  svg += `<text x="${P(localPoint(b, 0, b.d / 2)).split(',')[0]}" y="${P(localPoint(b, 0, b.d / 2)).split(',')[1]}" font-size="11" fill="#000">${b.kind.slice(0, 4)}</text>`;
}
svg += '</svg>';
const { chromium } = createRequire(import.meta.url)(pw) as typeof import('playwright');
const browser = await chromium.launch({ channel: 'chrome' }), page = await browser.newPage({ viewport: { width: 1200, height: 1200 } });
await page.setContent(svg);
fs.writeFileSync(out, await page.screenshot());
await browser.close();
