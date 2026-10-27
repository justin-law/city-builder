/**
 * A small local game server for Claude playtesters. Each player gets a region
 * of their own (solo play: nobody else's traffic or land) and plays it with
 * three calls, as text a model can read:
 *
 *   GET  /observe?p=NAME                          what the player would see on screen
 *   POST /command?p=NAME   body: a Command (JSON) do one thing, as the browser would
 *   POST /wait?p=NAME&minutes=30                  let game time pass (10 to 240 game minutes)
 *
 *   node --import tsx scripts/playtest/serve.mts [--port 8790] [--turns 60]
 *
 * Every call counts as a turn; after --turns the player is told to stop and
 * write up. Everything is logged to playtest-out/claude-NAME/log.jsonl.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { Command } from '../../src/online/commands';
import { junctionInfo } from '../../src/sim/report';
import { advise } from '../../src/ui/advisor';
import { unlockLabel } from '../../src/ui/hudData';
import { KINDS } from '../../src/world/buildings';
import { demandWhy } from '../../src/world/growth';
import { PLOT } from '../../src/world/plots';
import { perRealHour } from '../../src/world/treasury';
import { Host } from './host';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const PORT = Number(arg('port', '8790')), TURNS = Number(arg('turns', '60'));

interface Player { host: Host; turns: number; last: string[]; dir: string; joined: number }
const players = new Map<string, Player>();

function player(name: string): Player {
  let p = players.get(name);
  if (!p) {
    const host = new Host({ startHour: 8 });
    host.join(name, name);
    const dir = path.resolve('playtest-out', `claude-${name}`);
    fs.mkdirSync(dir, { recursive: true });
    p = { host, turns: 0, last: [], dir, joined: Date.now() };
    players.set(name, p);
  }
  return p;
}

const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
const clockText = (t: number) => { const d = Math.floor(t / 86400), h = Math.floor((t % 86400) / 3600), m = Math.floor((t % 3600) / 60); return `day ${d + 1}, ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`; };

function observe(name: string, p: Player): string {
  const { host } = p, w = host.world, plots = host.plots.as(name), g = w.goals.view(name, host.now()), t = g.town;
  const f = host.treasury.flowOf(name), L: string[] = [];
  L.push(`Game time ${clockText(host.clock)}. Real time played: ${Math.round(host.real / 60)} min. Turns left: ${TURNS - p.turns}.`);
  L.push(`Treasury ${money(plots.cashOf(name))}. Per real hour: property tax ${money(perRealHour(f.property))}, sales ${money(perRealHour(f.sales))}, fares ${money(perRealHour(f.fares))}, road upkeep -${money(perRealHour(f.upkeep))}, utilities -${money(perRealHour(f.utilities))}, transit -${money(perRealHour(f.transit))}. Influence ${Math.floor(plots.influenceOf(name))}.`);
  L.push(`Town: ${g.name}. ${t.households} households, ${t.jobs} jobs, ${t.shops} shops, desirability ${t.desire}/100, traffic flow ${t.flow ?? 'not measured yet'}${t.flow !== null ? '%' : ''}, ${t.routes} bus routes.`);
  if (g.next) L.push(`Next tier ${g.next.name} (reward ${money(g.next.cash)}, ${g.next.influence} influence) needs: ${g.next.needs.map((n) => `${n.label} ${n.have}/${n.want}`).join(', ')}. It opens: ${g.next.opens.map(unlockLabel).join(', ') || 'nothing new'}.`);
  if (g.request) L.push(`Residents ask: "${g.request.text}" (${g.request.have}/${g.request.want}; reward ${money(g.request.cash)}, ${g.request.influence} influence). You may pass on it with {"t":"skip"}.`);
  L.push(`Objectives: ${g.objectives.map((o) => `${o.label} ${o.have ?? '-'}/${o.want}${o.households ? ` (counts from ${o.households} households)` : ''} → ${money(o.cash)}`).join(' | ') || 'all done'}`);
  if (g.challenges.length) L.push(`Challenges: ${g.challenges.map((c) => `${c.period}: ${c.text} ${c.have}/${c.want}${c.done ? ' (done)' : ''}`).join(' | ')}`);
  L.push(`Badges: ${g.badges.filter((b) => b.earned).map((b) => b.name).join(', ') || 'none yet'}`);
  // Land and what is on it.
  const mine = [...plots.owned];
  if (!mine.length) {
    const free: string[] = [];
    for (const x of [-3750, -3250, -2750, -1250, 250, 750, 1750, 2750]) for (const y of [250, -250]) { const k = plots.at({ x, y }); if (!plots.owner.has(k)) free.push(`plot ${k} (${plots.classOf(k)}, x ${plots.corner(k).x}..${plots.corner(k).x + PLOT}, y ${plots.corner(k).y}..${plots.corner(k).y + PLOT})`); }
    L.push(`You hold no land. Plots beside the east-west avenue (y = 0) you could claim with {"t":"claim","plot":N}: ${free.join('; ')}. Downtown is around x -500, y 0. The avenue north-south runs along x = -500; a highway runs along x = -2000 (only reachable by its interchange at y = 0).`);
  } else {
    L.push(`Your land: ${mine.map((k) => `plot ${k} (${plots.classOf(k)}, x ${plots.corner(k).x}..${plots.corner(k).x + PLOT}, y ${plots.corner(k).y}..${plots.corner(k).y + PLOT})`).join('; ')}.`);
    const next: string[] = [];
    for (const k of mine) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const c = plots.corner(k), n = plots.at({ x: c.x + PLOT / 2 + dx * PLOT, y: c.y + PLOT / 2 + dy * PLOT });
      if (n >= 0 && !plots.owner.has(n) && !next.some((s) => s.startsWith(`plot ${n} `))) next.push(`plot ${n} (${plots.classOf(n)}, costs ${plots.claimCost(n)} influence${plots.claimError(n) ? `: ${plots.claimError(n)}` : ''})`);
    }
    L.push(`Next to it: ${next.join('; ')}`);
    const roads: string[] = [];
    for (const s of w.net.segs.values()) {
      const a = w.net.nodes.get(s.a)!, b = w.net.nodes.get(s.b)!, m = w.net.pointAt(s, 0.5);
      if (!plots.owns(m, 30)) continue;
      const z = s.zones ? ` zoned ${s.zones.l ?? '-'}/${s.zones.r ?? '-'}` : '';
      roads.push(`${s.type} (${Math.round(a.x)},${Math.round(a.y)})→(${Math.round(b.x)},${Math.round(b.y)})${s.lanes > 1 ? ` ${s.lanes} lanes` : ''}${z}`);
    }
    L.push(`Roads on or along your land (${roads.length}): ${roads.slice(0, 40).join('; ')}${roads.length > 40 ? ' …' : ''}`);
    const kinds = new Map<string, number>();
    for (const b of w.buildings.values()) if (plots.ownerAt({ x: b.ox, y: b.oy }) === name) kinds.set(KINDS[b.kind].name, (kinds.get(KINDS[b.kind].name) ?? 0) + 1);
    L.push(`Buildings on your land: ${[...kinds].map(([k, n]) => `${n} ${k}`).join(', ') || 'none'}.`);
  }
  const why = demandWhy(w.buildings.values(), host.sim.stats().drivers, true, w.living.education.workforce);
  L.push(`Demand meters (region): R ${w.growth.demand.r.toFixed(2)} C ${w.growth.demand.c.toFixed(2)} O ${w.growth.demand.o.toFixed(2)} I ${w.growth.demand.i.toFixed(2)}. Shops short: ${why.retail.map((x) => `${x.short} ${x.kind}`).join(', ') || 'none'}; industry short: ${why.industry.map((x) => `${x.short} ${x.kind}`).join(', ') || 'none'}.`);
  const u = w.living.utilities;
  L.push(`Utilities (region, supply/demand): power ${u.power.supply}/${Math.round(u.power.demand)}, water ${u.water.supply}/${Math.round(u.water.demand)}, sewage ${u.sewage.supply}/${Math.round(u.sewage.demand)}, waste ${u.waste.supply}/${Math.round(u.waste.demand)}.`);
  if (host.sim.g) try {
    const sim = host.sim, j = junctionInfo(sim).info;
    const ratio = Float32Array.from(sim.g.edges, (e, i) => sim.edgeSpeed[i] / e.speed);
    const tips = advise(w, { edgeRatio: ratio, edgeVol: sim.edgeVol, edges: sim.g.edges.map((e) => ({ seg: e.seg, dir: 0 })), jNodes: j.nodes, jDelay: sim.jDelay, jQueue: sim.jQueue, mood: w.economy.mood(), cash: plots.cashOf(name), rate: null });
    if (tips.length) L.push(`Advisor: ${tips.slice(0, 3).map((a) => `${a.title}: ${a.text}`).join(' | ')}`);
  } catch (e) { L.push(`(advisor unavailable: ${e instanceof Error ? e.message : e})`); }
  const news = host.log.filter((e) => (e.kind === 'goal' || e.kind === 'news') && (!e.player || e.player === name)).slice(-6).map((e) => e.text);
  if (news.length) L.push(`Recent news: ${news.join(' | ')}`);
  return L.join('\n');
}

function log(p: Player, entry: unknown) { fs.appendFileSync(path.join(p.dir, 'log.jsonl'), JSON.stringify(entry) + '\n'); }

http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x'), name = (url.searchParams.get('p') ?? '').replace(/[^\w-]/g, '').slice(0, 24);
  const reply = (code: number, text: string) => { res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8' }); res.end(text + '\n'); };
  if (!name) return reply(400, 'Add ?p=YOURNAME');
  const p = player(name);
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (p.turns >= TURNS) return reply(200, 'Out of turns. Stop playing and write your playtest notes.');
    p.turns++;
    const route = url.pathname;
    try {
      if (route === '/observe') { const o = observe(name, p); log(p, { turn: p.turns, observe: true, clock: p.host.clock }); return reply(200, o); }
      if (route === '/command') {
        let cmd: Command;
        try { cmd = JSON.parse(body); } catch { return reply(400, 'The body must be one command as JSON, e.g. {"t":"claim","plot":123}'); }
        const r = p.host.command(name, cmd);
        log(p, { turn: p.turns, cmd, ok: r.ok, text: r.text, clock: p.host.clock });
        return reply(200, `${r.ok ? 'OK' : 'Refused'}: ${r.text || '(no message)'}`);
      }
      if (route === '/wait') {
        const minutes = Math.max(10, Math.min(240, Number(url.searchParams.get('minutes') ?? 30)));
        const from = p.host.log.length;
        p.host.advance(minutes * 60);
        const news = p.host.log.slice(from).filter((e) => e.kind !== 'join').map((e) => e.text);
        log(p, { turn: p.turns, wait: minutes, clock: p.host.clock, news });
        return reply(200, `${minutes} game minutes passed (${(minutes / 15).toFixed(1)} real minutes).${news.length ? ` News: ${news.slice(-8).join(' | ')}` : ' Nothing to report.'}`);
      }
      return reply(404, 'Use /observe, /command or /wait');
    } catch (e) {
      log(p, { turn: p.turns, crash: String(e) });
      return reply(500, `Server error: ${e instanceof Error ? e.message : e}`);
    }
  });
}).listen(PORT, '127.0.0.1', () => console.log(`playtest server on http://127.0.0.1:${PORT} (${TURNS} turns per player)`));
