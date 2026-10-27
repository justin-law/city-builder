/**
 * Turn playtest-out/<run>/summary.json files into one markdown report.
 *
 *   node --import tsx scripts/playtest/report.mts [out.md]
 *
 * Pacing is judged against TARGETS: for the first three tiers, minutes of
 * play; after that, real days since the player first joined (a town keeps
 * growing while its mayor is away).
 */
import fs from 'node:fs';
import path from 'node:path';

/** [tier, measure, low, high]: played minutes, or real days since joining. */
const TARGETS: [string, 'played' | 'days', number, number][] = [
  ['Hamlet', 'played', 3, 10],
  ['Village', 'played', 10, 30],
  ['Suburb', 'played', 60, 120],
  ['Town', 'days', 1.5, 3],
  ['City', 'days', 4, 7],
  ['Metropolis', 'days', 21, 42],
];

interface Summary {
  name: string; mode: string; days: number; minutes: number;
  bots: { id: string; persona: string; joinedH: number | null; playedMin: number; tier: string; tiers: { tier: string; realH: number; playedMin: number }[]; town: Record<string, unknown>; cash: number; refused: [string, number][]; view: { request?: string; objectives: string[]; badges: string[] } }[];
  bugs: { kind: string; text: string; realH: number; bot?: string }[];
}

const root = path.resolve('playtest-out');
const runs: Summary[] = fs.readdirSync(root).filter((d) => fs.existsSync(path.join(root, d, 'summary.json'))).map((d) => JSON.parse(fs.readFileSync(path.join(root, d, 'summary.json'), 'utf8')));
const lines: string[] = ['# Playtest report', ''];

const fmtT = (t: { realH: number; playedMin: number } | undefined, measure: 'played' | 'days', join: number) =>
  !t ? '—' : measure === 'played' ? `${t.playedMin} min` : `${((t.realH - join) / 24).toFixed(1)} d`;
const judge = (t: { realH: number; playedMin: number } | undefined, m: 'played' | 'days', lo: number, hi: number, join: number) => {
  if (!t) return '';
  const v = m === 'played' ? t.playedMin : (t.realH - join) / 24;
  return v < lo ? ' ⬇' : v > hi ? ' ⬆' : ' ✓';
};

for (const r of runs) {
  lines.push(`## ${r.name}`, '', `${r.mode}, ${r.days} real days, took ${r.minutes} min to run.`, '');
  lines.push(`| Persona | Played | Reached | ${TARGETS.map(([t, m, lo, hi]) => `${t} (${m === 'played' ? `${lo}–${hi} min` : `${lo}–${hi} d`})`).join(' | ')} | Households | Jobs | Desire | Cash |`);
  lines.push(`|---|---|---|${TARGETS.map(() => '---').join('|')}|---|---|---|---|`);
  for (const b of r.bots) {
    const join = b.joinedH ?? 0;
    const cells = TARGETS.map(([t, m, lo, hi]) => { const at = b.tiers.find((x) => x.tier === t); return fmtT(at, m, join) + judge(at, m, lo, hi, join); });
    lines.push(`| ${b.persona} | ${b.playedMin} min | ${b.tier} | ${cells.join(' | ')} | ${b.town.households} | ${b.town.jobs} | ${b.town.desire} | $${Math.round(b.cash / 1000)}k |`);
  }
  lines.push('', '✓ in range, ⬇ faster than the target, ⬆ slower.', '');
  if (r.bugs.length) {
    lines.push('**Issues**', '');
    const seen = new Map<string, number>();
    for (const g of r.bugs) { const k = `${g.kind}: ${g.text.slice(0, 220)}`; seen.set(k, (seen.get(k) ?? 0) + 1); }
    for (const [k, n] of seen) lines.push(`- ${k}${n > 1 ? ` (×${n})` : ''}`);
    lines.push('');
  }
  lines.push('**What the bots were refused most**', '');
  for (const b of r.bots) if (b.refused.length) lines.push(`- ${b.persona}: ${b.refused.slice(0, 3).map(([k, n]) => `${k} (×${n})`).join('; ')}`);
  lines.push('');
}
const outFile = process.argv[2] ?? path.join(root, 'REPORT.md');
fs.writeFileSync(outFile, lines.join('\n'));
console.log(`wrote ${outFile}`);
