/**
 * The report of a stress run (all.mts): stress-out/<time>/report.md and summary.csv, from what each part wrote.
 *
 *   node --import tsx scripts/stress/report.mts stress-out/<time>
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const PASS = 'tick p95 < 50 ms; worst tick < 250 ms; process RSS < 800 MB and not still climbing; any city heap < 500 MB; median per-player bandwidth < 50 KB/s; p95 edit latency < 500 ms; no lost edits; Chrome median fps >= 50 and slowest 1% < 50 ms';
const LINES: [string, string][] = [['tick p95', 'tick p95 < 50 ms'], ['worst tick', 'worst tick < 250 ms'], ['RSS', 'RSS < 800 MB'], ['RSS still climbing', 'RSS not climbing'], ['city heap', 'city heap < 500 MB'], ['median', 'bandwidth < 50 KB/s'], ['edit p95', 'edit p95 < 500 ms'], ['lost edits', 'no lost edits'], ['client median fps', 'client fps >= 50'], ['client slowest', 'client slowest 1% < 50 ms']];

const read = (f: string): any => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }; // eslint-disable-line @typescript-eslint/no-explicit-any
const n = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : '–');

function table(rows: Row[], label = (r: Row) => String(r.players)): string {
  const head = '| players | pass | tick med / p95 / worst ms | step / send / sync ms | sync worst ms | RSS MB | city heap MB | server CPU % | KB/s per player med / max | edit med / p95 ms | edits ok / refused / lost | seen by others med ms | join ms | desktop fps / slow ms | phone fps / slow ms | fails |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|';
  const body = rows.map((r) => `| ${label(r)}${r.rerun ? ' (again)' : ''} | ${r.pass ? 'yes' : 'no'}${r.pcLimited ? ' (PC-limited)' : ''} | ${n(r.tickMs?.median, 1)} / ${n(r.tickMs?.p95, 1)} / ${n(r.tickMaxMs?.max)} | ${n(r.stepMs?.median, 1)} / ${n(r.sendMs?.median, 1)} / ${n(r.syncMs?.median)} | ${n(r.syncMs?.max)} | ${n(r.rssMb?.max)} | ${n(r.heapMb?.max)} | ${n(r.serverCpuPct?.median)} | ${n(r.wireKBps?.median, 1)} / ${n(r.wireKBps?.max, 1)} | ${n(r.edits?.ms?.median)} / ${n(r.edits?.ms?.p95)} | ${r.edits?.ok ?? 0} / ${r.edits?.refused ?? 0} / ${r.edits?.lost ?? 0} | ${n(r.seenByOthersMs?.median)} | ${n(r.joinWorldMs?.median)} | ${n(r.client?.desktopFps)} / ${n(r.client?.desktopSlowMs)} | ${n(r.client?.phoneFps)} / ${n(r.client?.phoneSlowMs)} | ${(r.fails ?? []).join('; ') || '–'} |`);
  return [head, ...body].join('\n');
}
function firstFails(rows: Row[]): string {
  return LINES.map(([key, name]) => {
    // ("RSS 812 MB" and "RSS still climbing" are two lines; "3 lost edits" starts with its count)
    const hit = (f: string) => (key === 'RSS' ? /^RSS \d/.test(f) : key === 'lost edits' ? /^\d+ lost edits/.test(f) : f.startsWith(key));
    const r = rows.find((x) => (x.fails ?? []).some(hit));
    return `- ${name}: ${r ? `first failed at **${r.players}** players (${r.fails.find(hit)})` : 'passed at every step run'}`;
  }).join('\n');
}
/** What a step's time and bytes went on, largest first. */
function costs(r: Row): string {
  const out: string[] = [];
  out.push(`- Tick: median ${n(r.tickMs?.median, 1)} ms of the 100 ms budget; the simulation step ${n(r.stepMs?.median, 1)} ms and sending vehicles ${n(r.sendMs?.median, 1)} ms of it. Rebuilds after edits and growth took ${n(r.syncMs?.median)} ms (worst ${n(r.syncMs?.max)} ms), inside the tick, ${r.perShard ? Object.values(r.perShard).reduce((a: number, s: any) => a + (s.syncs ?? 0), 0) : '?'} times in the measured time.`); // eslint-disable-line @typescript-eslint/no-explicit-any
  const k = r.KBps ?? {};
  out.push(`- Bytes per player (median, decompressed): vehicles ${n(k.vehicles?.median, 1)} KB/s, world updates ${n(k.world?.median, 1)} KB/s (p95 ${n(k.world?.p95, 1)}), other messages ${n(k.other?.median, 1)} KB/s; on the wire ${n(r.wireKBps?.median, 1)} KB/s.`);
  out.push(`- Server process: ${n(r.serverCpuPct?.median)}% of one core (median, p95 ${n(r.serverCpuPct?.p95)}%), RSS ${n(r.rssMb?.median)}-${n(r.rssMb?.max)} MB; the PC ${n(r.pcCpuPct?.median)}% busy; bot processes ${n(r.botCpuPct?.max)}% of a core at most.`);
  if (r.events) out.push(`- Log: ${r.events.slowTicks} slow-tick lines (over 1 s, at most one a minute), ${r.events.bigMessages} big-message lines (over 2 MB to one player), ${r.events.memory} memory warnings.`);
  const reasons = Object.entries(r.edits?.reasons ?? {}).sort((a: any, b: any) => b[1] - a[1]).slice(0, 4); // eslint-disable-line @typescript-eslint/no-explicit-any
  if (reasons.length) out.push(`- Edits refused, most often: ${reasons.map(([t, c]) => `"${t}" (${c})`).join('; ')}.`);
  return out.join('\n');
}
/** The fixes the figures point to, biggest first. */
function fixes(limit: Row | null): string {
  if (!limit) return '- (no full-mix step to go by)';
  const found: [number, string][] = [];
  const sync = limit.syncMs?.max ?? 0, send = limit.sendMs?.median ?? 0, step = limit.stepMs?.median ?? 0, world = limit.KBps?.world?.p95 ?? 0;
  if (sync > 100) found.push([sync, `**Take the traffic rebuild out of the tick.** A rebuild after an edit (or after the city grows) runs inside the 100 ms tick and took up to ${n(sync)} ms, so every edit stalls everyone's cars and messages for that long. Doing it in the background (a second worker, or in slices over several ticks), or rebuilding only the drivers whose routes the edit touched, would remove most of the worst ticks.`]);
  if (send > 5) found.push([send * 10, `**Make sending vehicles cheaper per player.** ${n(send, 1)} ms of each tick goes on the vehicle stream (median, at ${limit.players} players), and it grows with players. Ideas: build the vehicle grid once per tick only over the cells someone is looking at, share packed chunks between players looking at the same place, and send standing cars less often.`]);
  if (step > 10) found.push([step * 10, `**Fewer vehicles simulated in full.** The simulation step takes ${n(step, 1)} ms of each tick with ~${limit.perShard ? Object.values(limit.perShard).map((s: any) => s.vehicles).join('/') : '?'} vehicles; traffic nobody is near already steps every 8th tick. Stepping more of it less often, or capping parked and idle vehicles, buys headroom.`]); // eslint-disable-line @typescript-eslint/no-explicit-any
  if (world > 20) found.push([world * 5, `**Smaller world messages.** World updates reach ${n(world, 1)} KB/s for the busiest players (p95), and a single world message on joining was megabytes (see the big-message lines). Sending a newcomer the nearby chunks first and the rest after, and leaving out junction layouts nobody nearby needs, would cut the join stall and the bytes.`]);
  found.push([1, '**Keep growth from rebuilding everything.** With nobody editing, the city still grows a building every half a minute or so, and each one triggers a full rebuild (see ramp 1).']);
  return found.sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, t], i) => `${i + 1}. ${t}`).join('\n');
}

export function writeReport(dir: string): string {
  const plan = read(path.join(dir, 'plan.json')) ?? {};
  const parts = fs.readdirSync(dir).filter((p) => fs.existsSync(path.join(dir, p, 'summary.json')));
  const get = (p: string): Row[] => read(path.join(dir, p, 'summary.json')) ?? [];
  const cfg = (p: string) => read(path.join(dir, p, 'config.json')) ?? {};
  const ramp1 = get('ramp1'), ramp2 = get('ramp2');
  const baseline = (read(path.join(dir, 'ramp1', 'baseline', 'summary.json')) ?? read(path.join(dir, 'ramp2', 'baseline', 'summary.json')) ?? []).filter(Boolean);
  const passing = (rows: Row[]) => rows.filter((r) => !r.pcLimited && (r.fails ?? []).every((f: string) => f.startsWith('worst tick')));
  const best = (rows: Row[]) => { const p = passing(rows); return p.length ? Math.max(...p.map((r) => r.players)) : null; };
  const limit = ramp2.length ? ramp2[ramp2.length - 1] : null;
  const safe2 = best(ramp2);
  const cpu = os.cpus();
  const main = parts.find((p) => !p.startsWith('compare-')) ?? parts[0] ?? '';
  const md: string[] = [];
  md.push(`# Online stress test${plan.quick ? ' (quick check)' : ''}`, '');
  md.push(`Run ${path.basename(dir)}, started ${plan.started ?? '?'}. Harness ${plan.commit ?? '?'}; server ${cfg(main).commit ?? '?'} (${cfg(main).branch ?? '?'}).`, '');
  md.push('## Setup', '');
  md.push(`- PC: ${cpu[0]?.model.trim()} (${cpu.length} threads), ${Math.round(os.totalmem() / 1e9)} GB RAM, Node ${process.version}. The server, the bots and the Chrome probes all share it.`);
  md.push(`- Server: scripts/stress/server.mts (the real front, server/front.ts) on port 8790, MEMORY_MB=${cfg(main).memoryMb ?? 1024} (Railway's limit), CITY_HEAP_MB 640, surveys offline (unsurveyed cells are built on plain land). Each part starts it on a fresh copy of ../stress-data-live: the live New York of 3 November moved to the plane (about 6,800 buildings, 75,000 vehicles).`);
  md.push('- Bots (scripts/stress/bots.mts) play as browsers do: a guest each from its own address, the ?world line for edits and cells, a socket per built cell in view, the view sent every 0.4 s. Roles: sightseers pan, zoom and jump; builders lay streets up to 350 m every 10-20 s, zone beside them and undo one in five; zoners zone a road in view every 8 s and bulldoze every ~24 s; heavy editors build a highway with ramps, a road across a cell border or a blueprint every 30 s.');
  md.push(`- Each step: bots join (five a second), ${plan.settle ?? '?'} s to settle, ${plan.measure ?? '?'} s measured. /health of every awake city every 2 s, the server's CPU and RSS every 2 s, every edit timed to its own result and to when other players see it.`);
  md.push(`- Chrome probes (scripts/stress/probe.mts): the game in the installed Chrome, headless on the PC's GPU, reading its own frame rate counter; desktop 1600x900, and phone-sized (390x844 at 3x) with the CPU slowed 4x. The phone probe tests the CPU side only: the GPU is still the PC's.`);
  md.push(`- Pass lines: ${PASS}. The worst-tick line is recorded but a ramp does not stop on it: the city's own growth fails it with nobody building (see ramp 1).`, '');
  if (baseline.length) md.push(`Idle-server client baseline: ${baseline.map((b: Row) => `${b.kind} ${b.fpsMedian} fps, slowest 1% ${b.slowMsMedian} ms`).join('; ')}.`, '');
  if (ramp1.length) md.push('## Ramp 1: sightseers only', '', table(ramp1), '', firstFails(ramp1), '');
  if (ramp2.length) md.push('## Ramp 2: full mix (40% sightseers, 30% builders, 20% zoners, 10% heavy editors)', '', table(ramp2), '', firstFails(ramp2), '');
  if (limit) md.push(`## What costs the most at the limit (ramp 2, ${limit.players} players)`, '', costs(limit), '');
  const extras = [['crowded', 'Crowded: everyone within 1.5 km'], ['join-spike', 'Join spike: everyone joins within 10 s'], ['spread', 'Spread over 9 cells (past the 6 awake)'], ['slow-readers', '4 slow readers among them']] as const;
  const ex = extras.flatMap(([p, label]) => get(p).map((r) => ({ ...r, label })));
  if (ex.length) {
    md.push('## Extras', '', table(ex, (r) => `${r.label}: ${r.players}`), '');
    const sp = get('spread')[0];
    if (sp) md.push(`- Spread: ${Object.keys(sp.perShard ?? {}).length} cities awake at some point (${Object.entries(sp.perShard ?? {}).map(([id, s]: [string, any]) => `${id} ${s.players}p heap ${n(s.heapMb?.max)} MB`).join(', ')}); ${sp.events?.memory ?? 0} memory-guard warnings.`); // eslint-disable-line @typescript-eslint/no-explicit-any
    const js = get('join-spike')[0];
    if (js) md.push(`- Join spike: ${js.joined}/${js.players} in ${js.joinSecs} s; time to the first world: median ${n(js.joinWorldMs?.median)} ms, p95 ${n(js.joinWorldMs?.p95)} ms, worst ${n(js.joinWorldMs?.max)} ms.`);
    md.push('');
  }
  const hold = get('hold')[0];
  if (hold) {
    const cpuCsv = fs.readFileSync(path.join(dir, 'hold', fs.readdirSync(path.join(dir, 'hold')).find((d) => d.startsWith('step-'))!, 'cpu.csv'), 'utf8').trim().split('\n').slice(1).map((l) => l.split(','));
    const perMin = cpuCsv.filter((_, i) => i % 30 === 0).map((c) => `${c[0].slice(11, 16)} ${c[2]} MB`);
    md.push(`## Hold: ${hold.players} players for ${Math.round(hold.seconds / 60)} min`, '', table([hold]), '', `- RSS ${hold.rssMb.start} MB at the start, ${hold.rssMb.end} MB at the end (medians of the first and last thirds): ${hold.rssMb.climbing ? '**still climbing**' : 'level'}. Each minute: ${perMin.join(', ')}.`, ...Object.entries(hold.perShard ?? {}).map(([id, s]: [string, any]) => `- ${id}: road pieces ${s.roads?.start ?? '?'} -> ${s.roads?.end ?? '?'} (each piece kept costs a city about 20-25 KB), buildings ${s.buildings}.`), ''); // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  const cmpPart = parts.find((p) => p.startsWith('compare-'));
  if (cmpPart) {
    const c = get(cmpPart)[0], same = ramp2.find((r) => r.players === c?.players && !r.rerun);
    md.push(`## Compared with ${cmpPart.slice(8)} (before the leak fixes)`, '', table([...(same ? [{ ...same, players: `${same.players} (this build)` }] : []), { ...c, players: `${c?.players} (${cmpPart.slice(8)})` }]), '', '- Watch the RSS and the front heap: the leak fixes also stop the log keeping whole world messages alive (the big-message lines).', '');
  }
  md.push('## Recommendation', '');
  if (safe2 !== null) md.push(`- The most players that passed the full mix here: **${safe2}** (every line but the worst tick). Railway's CPU is slower and shared, and this PC also ran the bots, so leave half of it as margin: **about ${Math.max(5, Math.floor(safe2 / 2))} players at once** on Railway as it is, watching tick time and RSS in its Health lines.`);
  else md.push('- No full-mix step passed every line but the worst tick: see the tables for which line failed first.');
  md.push('', '### The fixes that would raise it', '', fixes(limit), '');
  md.push('## Files', '', `Everything is in ${dir}: each part's run.log, server.log and events.log, and per step health.csv, cpu.csv, bots.json, summary.json and the probes' JSON. summary.csv has one row per step of every part.`, '');
  const out = path.join(dir, 'report.md');
  fs.writeFileSync(out, md.join('\n'));
  // (every part's steps in one table)
  const csv = parts.flatMap((p) => { const f = path.join(dir, p, 'summary.csv'); if (!fs.existsSync(f)) return []; const [h, ...rows] = fs.readFileSync(f, 'utf8').trim().split('\n'); return [{ h, rows: rows.map((r) => `${p},${r}`) }]; });
  if (csv.length) fs.writeFileSync(path.join(dir, 'summary.csv'), [`part,${csv[0].h}`, ...csv.flatMap((c) => c.rows)].join('\n') + '\n');
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]).replace(/\\/g, '/').endsWith('scripts/stress/report.mts')) console.log(writeReport(path.resolve(process.argv[2] ?? '.')));
