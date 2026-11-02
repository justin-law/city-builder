/**
 * The game server: one shared region (worldHost.ts), served to browsers from here.
 *
 *   npm run build && npm start        (PORT, default 8787; DATA_DIR, default ./data)
 *
 * It serves the built game (dist/) and a WebSocket on the same port, keeps the accounts and the energy bars, and
 * hands each player that signs in over to the world.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { WebSocketServer, type WebSocket } from 'ws';
import type { FromServer, ToServer } from '../src/online/protocol';
import { energyCost } from '../src/online/shared';
import { Accounts } from './accounts';
import { handleAdmin, serverLog, type AdminContext } from './admin';
import { Energy } from './energy';
import { Moderation } from './moderation';
import { createWorldHost, type ToHost } from './worldHost';

const PORT = Number(process.env.PORT ?? 8787);
const SHARED = process.env.WORLD_RULES !== 'plots';
const DATA = path.resolve(process.env.DATA_DIR ?? 'data');
const DIST = path.resolve('dist');

interface Conn { ws: WebSocket; id: string; guest: boolean; energySent: string }
const conns = new Set<Conn>();
const raw = (ws: WebSocket, m: FromServer) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };
const moderation = (fs.mkdirSync(DATA, { recursive: true }), new Moderation(DATA));
const host = createWorldHost({ dataDir: DATA, moderation, refund(id, n) { energy.spend(id, -n); for (const c of conns) if (c.id === id) sendEnergy(c); } });
const accounts = new Accounts(path.join(DATA, 'accounts.json'));
const energy = new Energy();
setInterval(() => accounts.forgetGuests(), 6 * 3600_000);
function sendEnergy(c: Conn, first = false): FromServer | undefined {
  if (!SHARED) return undefined;
  const e = energy.of(c.id, c.guest), key = `${e.now}/${e.max}`;
  if (key === c.energySent && e.next > 0) return undefined;
  c.energySent = key;
  const m: FromServer = { type: 'energy', ...e, ...(energy.unlimited ? { unlimited: true } : {}) };
  if (!first) raw(c.ws, m);
  return m;
}
setInterval(() => { for (const c of conns) sendEnergy(c); }, 1000);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { host.save(); accounts.flush(); process.exit(0); });

let filesSent = 0;
const zipped = new Map<string, Buffer>();
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
/** POST /api/signup, /api/signin, /api/signout: JSON in, JSON out. (Open to other origins: no cookies are involved.) */
function api(req: http.IncomingMessage, res: http.ServerResponse, what: string): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'OPTIONS') { res.end(); return; }
  if (req.method !== 'POST') { res.statusCode = 405; res.end('{}'); return; }
  let body = '';
  req.on('data', (d) => { body += d; if (body.length > 4096) req.destroy(); });
  req.on('end', () => {
    let m: Record<string, unknown>;
    try { m = JSON.parse(body) as Record<string, unknown>; } catch { res.statusCode = 400; res.end('{}'); return; }
    const from = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
    if (what === 'signout') { accounts.signOut(m.token); res.end('{"ok":true}'); return; }
    // A player from before accounts (an id kept in their browser) can be taken over, once, by the account made in that browser.
    // A guest: an account made on the spot with no password (accounts.ts). It lives as long as the browser keeps its
    // session, and is forgotten after a month unused (what it built stays on the map either way).
    if (moderation.bannedFrom(from)) { res.end(JSON.stringify({ ok: false, error: 'This network is banned from the shared world.' })); return; }
    if (what === 'upgrade') {
      const u = accounts.upgrade(m.token, m.name, m.password, from);
      if (u.ok) {
        for (const c of conns) if (c.id === u.id) { c.guest = false; c.energySent = ''; sendEnergy(c); }
        host.upgraded(u.id, u.name);
        console.log(`A guest became ${u.name}`);
      }
      res.end(JSON.stringify(u));
      return;
    }
    const r = what === 'guest' ? accounts.guest(from) : what === 'signup'
      ? accounts.signUp(m.name, m.password, from, m.adopt, host.knows)
      : accounts.signIn(m.name, m.password, from);
    if (r.ok) { if (what === 'guest') console.log(`New guest: ${r.name}`); if (what === 'signup') console.log(`New account: ${r.name}${r.id === m.adopt ? ' (took over a browser player)' : ''}`); }
    res.end(JSON.stringify(r));
  });
}

const nameOf = (id: string) => accounts.nameOf(id) ?? id.slice(0, 8);
const admin: AdminContext = {
  state() {
    const s = host.state(accounts.list());
    s.server.sent.files = filesSent;
    return { ...s, world: { ...s.world, accounts: accounts.count }, log: [...serverLog], bans: { ...moderation.bans, accounts: accounts.list().filter((a) => a.banned).map((a) => ({ id: a.id, name: a.name, ...a.banned! })) } };
  },
  saveFile: () => host.saveFile(),
  /** What is about an account is done here; what is about the world, by the world. */
  act(a) {
    const id = String(a.id ?? ''), name = nameOf(id);
    const close = () => { for (const c of conns) if (c.id === id) c.ws.close(); };
    switch (a.act) {
      case 'kick': close(); return `${name} disconnected (they can come straight back).`;
      case 'reset': { const pw = accounts.resetPassword(id); if (!pw) throw new Error('No such account.'); close(); return `${name}'s new password: ${pw}`; }
      case 'delete': if (!accounts.remove(id)) throw new Error('No such account.'); close(); return `${name}'s account deleted. What they built is still on the map under their id.`;
      case 'ban': case 'unban': {
        const on = a.act === 'ban';
        if (!accounts.ban(id, on ? String(a.why ?? 'Broke the rules of the shared world.').slice(0, 200) : null)) throw new Error('No such account.');
        moderation.banPlaces(id, on);
        if (on) for (const c of conns) if (c.id === id) { raw(c.ws, { type: 'banned', why: String(a.why ?? 'Broke the rules of the shared world.') }); c.ws.close(); }
        return on ? `${name} is banned, with the addresses and devices they played from.` : `${name} may play again.`;
      }
    }
    return host.act(a);
  },
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (handleAdmin(req, res, url, admin)) return;
  if (url.pathname.startsWith('/api/')) { api(req, res, url.pathname.slice(5)); return; }
  if (url.pathname === '/debug') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ ...host.debug(), accounts: accounts.count }, null, 1)); return; }
  if (url.pathname === '/health') { res.end(JSON.stringify(host.health())); return; }
  // The page's own addresses (/advanced, a shared spot like /@1200,-340,16z) are the game too.
  const page = url.pathname === '/' || url.pathname === '/advanced' || url.pathname.startsWith('/@');
  const file = path.join(DIST, path.normalize(page ? 'index.html' : url.pathname));
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; res.end('Not found'); return; }
  const ext = path.extname(file);
  res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream');
  // Files with a fingerprint in their name never change: browsers keep them. The page itself is always asked for again.
  res.setHeader('Cache-Control', url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
  // Text is sent compressed (each file is compressed once, then kept).
  if (/^\.(html|js|css|svg|json)$/.test(ext) && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
    const st = fs.statSync(file), key = `${file}:${st.mtimeMs}`;
    const z = zipped.get(key) ?? zipped.set(key, zlib.gzipSync(fs.readFileSync(file), { level: 9 })).get(key)!;
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    filesSent += z.length;
    res.end(z);
    return;
  }
  filesSent += fs.statSync(file).size;
  fs.createReadStream(file).pipe(res);
});
// Text messages (the world, road speeds) are compressed on the wire; the vehicle stream is already as small as it gets.
const wss = new WebSocketServer({ server, maxPayload: 1 << 20, perMessageDeflate: { threshold: 512, serverNoContextTakeover: true, clientNoContextTakeover: true } });
// A quiet connection (a tab in the background) is kept open with a ping, or the host's proxy would drop it.
setInterval(() => { for (const c of conns) if (c.ws.readyState === c.ws.OPEN) c.ws.ping(); }, 25_000);

/**
 * May this command go ahead? Each edit in the shared world takes energy (shared.ts, energyCost), and the shared world
 * does only so much. Takes the energy if so, and returns how much (the world gives it back if the command fails);
 * if not, tells the player why and returns null.
 */
function pay(c: Conn, cmd: unknown): number | null {
  const cost = SHARED && cmd && typeof cmd === 'object' ? energyCost(cmd as Parameters<typeof energyCost>[0]) : 0;
  const no = (text: string) => { raw(c.ws, { type: 'result', ok: false, text }); return null; };
  if (cost === null) return no('The shared world does not do that. Advanced mode (single player) has every tool.');
  if (cost > 0) {
    const e = energy.of(c.id, c.guest);
    if (cost > e.max) return no(`That takes ${cost} energy, more than your bar holds (${e.max}). Build it in parts${c.guest ? ', or sign in for a bigger bar' : ''}.`);
    if (e.now < cost) { no(`That takes ${cost} energy; you have ${e.now}. One comes back every minute${c.guest ? ' (sign in for a bigger bar)' : ''}.`); sendEnergy(c); return null; }
    energy.spend(c.id, cost);
    sendEnergy(c);
  }
  return cost;
}

wss.on('connection', (ws, req) => {
  let c: Conn | null = null, player: ReturnType<typeof host.connect> | null = null;
  const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
  // (a socket error, such as a message over the size limit, is that player's problem: unhandled, it ends the server)
  ws.on('error', (e) => { console.warn(`socket error: ${e.message}`); ws.terminate(); });
  ws.on('message', (data) => {
    let m: ToServer;
    try { m = JSON.parse(String(data)) as ToServer; } catch { return; }
    if (!m || typeof m !== 'object' || typeof m.type !== 'string') return; // ('null' parses too)
    if (m.type === 'hello') {
      if (c) return;
      const who = accounts.check(m.token);
      if (!who) { ws.send(JSON.stringify({ type: 'denied' } satisfies FromServer)); ws.close(); return; }
      const device = typeof m.device === 'string' ? m.device.slice(0, 64) : '';
      moderation.saw(who.id, ip, device);
      if (who.banned || moderation.bannedFrom(ip, device)) { ws.send(JSON.stringify({ type: 'banned', why: who.banned?.why ?? 'This device or network is banned from the shared world.' } satisfies FromServer)); ws.close(); return; }
      c = { ws, id: who.id, guest: who.guest, energySent: '' };
      conns.add(c);
      player = host.connect(ws, who, sendEnergy(c, true));
      return;
    }
    if (!c || !player) return;
    if (m.type === 'cmd') {
      const cost = pay(c, m.cmd);
      if (cost !== null) host.message(player, { ...m, cost });
    } else host.message(player, m as ToHost);
  });
  ws.on('close', () => {
    if (!c || !player) return;
    conns.delete(c);
    host.disconnect(player);
  });
});
server.listen(PORT, () => console.log(`One More Lane server on http://localhost:${PORT}`));
