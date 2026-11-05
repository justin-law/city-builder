/** Draw a lab world to an SVG (top view): highways grey, ramps coloured by height, avenues tan; failed movements red dashes. */
import { writeFileSync } from 'node:fs';
import { bez, type V2 } from '../../src/net/geometry';
import type { World } from '../../src/world/world';
import type { Connection } from '../../src/world/autoInterchange';

export function drawSvg(w: World, center: V2, file: string, opts: { half?: number; title?: string; connection?: Connection | string; picks?: V2[] } = {}) {
  const H = opts.half ?? 900, S = 900 / (2 * H);
  const X = (p: V2) => ((p.x - center.x + H) * S).toFixed(1), Y = (p: V2) => ((H - (p.y - center.y)) * S).toFixed(1);
  const colour: Record<string, string> = { highway: '#6b7280', ramp: '#2563eb', avenue: '#c2a36b', stroad: '#c2a36b', street: '#d6c7a1' };
  const levelCol = ['#0ea5e9', '#2563eb', '#7c3aed', '#db2777', '#ea580c'];
  const out: string[] = [];
  const segs = [...w.net.segs.values()].sort((a, b) => w.net.levelAt(a, 0.5) - w.net.levelAt(b, 0.5));
  for (const s of segs) {
    const c = w.net.cubic(s), pts: string[] = [];
    for (let i = 0; i <= 24; i++) { const p = bez(c, i / 24); pts.push(`${X(p)},${Y(p)}`); }
    const lv = Math.round(w.net.levelAt(s, 0.5));
    const col = s.type === 'ramp' ? levelCol[Math.max(0, Math.min(4, lv))] : colour[s.type] ?? '#999';
    const width = Math.max(1.5, w.net.halfWidth(s) * 2 * S);
    out.push(`<polyline points="${pts.join(' ')}" fill="none" stroke="#fff" stroke-width="${(width + 2).toFixed(1)}" stroke-linecap="round"/>`);
    out.push(`<polyline points="${pts.join(' ')}" fill="none" stroke="${col}" stroke-width="${width.toFixed(1)}" stroke-linecap="round" opacity="0.9"/>`);
  }
  const con = opts.connection;
  if (con && typeof con !== 'string') for (const f of con.failed) out.push(`<polyline points="${f.path.map((p) => `${X(p)},${Y(p)}`).join(' ')}" fill="none" stroke="#dc2626" stroke-width="3" stroke-dasharray="8 6"/>`);
  for (const p of opts.picks ?? []) out.push(`<circle cx="${X(p)}" cy="${Y(p)}" r="6" fill="none" stroke="#16a34a" stroke-width="3"/>`);
  const said = typeof con === 'string' ? con : con ? con.skipped.join('; ') : '';
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  out.push(`<text x="10" y="22" font-family="sans-serif" font-size="16" font-weight="bold">${esc(opts.title ?? '')}</text>`);
  if (said) out.push(`<text x="10" y="886" font-family="sans-serif" font-size="12" fill="#b91c1c">${esc(said.slice(0, 150))}</text>`);
  writeFileSync(file, `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900" viewBox="0 0 900 900"><rect width="900" height="900" fill="#eef2e6"/>${out.join('')}</svg>`);
}
