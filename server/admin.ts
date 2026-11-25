/**
 * The admin page (GET /cityhall) and its API (/api/admin/...): a look inside
 * the running server, and the levers for sorting out a world or an account.
 *
 * It is locked. With ADMIN_KEY set in the server's environment, the page needs
 * /cityhall?key=... and every API call the same key (as ?key= or an X-Admin-Key
 * header). Without ADMIN_KEY it opens only to a browser on the server's own
 * machine (npm start at home), never through a host's proxy: a shared world is
 * only as safe as its moderator's tools, and anyone who reached them could
 * reset passwords and take accounts over.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';

export interface AdminContext {
  /** One city's page (?shard=): wakes it. */
  state(url: URL): unknown;
  /** The whole server at a glance: wakes nothing. */
  overview(url: URL): unknown;
  /** Carry out an action; returns a line to show, or throws with a reason. */
  act(a: Record<string, unknown>, url: URL): string | Promise<string>;
  /** The save file, for downloading. */
  saveFile(url: URL): string | Promise<string>;
  /** A feedback screenshot's file (feedback.ts), by its id, or null. */
  feedbackShot?(id: string): string | null;
}

const KEY = process.env.ADMIN_KEY ?? '';
/** The last few hundred lines the server printed. */
export const serverLog: string[] = [];
/**
 * A line as kept: at most 2000 characters, and a string of its own. Text cut from a longer one (`slice`) and text joined
 * from others are kept by V8 as pointers into them: "Big message: ... ({"type":"world",...)" kept the whole 3 MB world
 * message it was cut from, and the log kept 300 lines.
 */
export function keptLine(line: string): string {
  return Buffer.from(line.length > 2000 ? `${line.slice(0, 2000)}...` : line, 'utf8').toString('utf8');
}
for (const k of ['log', 'error', 'warn'] as const) {
  const orig = console[k].bind(console);
  console[k] = (...a: unknown[]) => {
    serverLog.push(keptLine(`${new Date().toISOString().slice(5, 19).replace('T', ' ')} ${k === 'log' ? '' : k.toUpperCase() + ' '}${a.map((x) => (x instanceof Error ? x.stack ?? x.message : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}`));
    if (serverLog.length > 300) serverLog.shift();
    orig(...a);
  };
}

/** May this request use City Hall? */
export function allowed(req: http.IncomingMessage, url: URL, key = KEY): boolean {
  if (key) {
    const given = url.searchParams.get('key') ?? String(req.headers['x-admin-key'] ?? '');
    return given.length === key.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(key));
  }
  // (no key: only from this machine, and not passed on by a proxy, which would say who it was really from)
  const ip = req.socket.remoteAddress ?? '';
  return (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1') && !req.headers['x-forwarded-for'] && !req.headers['x-real-ip'];
}

/** Handle an admin request. Returns false if the address isn't one of ours. */
export function handleAdmin(req: http.IncomingMessage, res: http.ServerResponse, url: URL, ctx: AdminContext): boolean {
  const p = url.pathname;
  if (p !== '/cityhall' && !p.startsWith('/api/admin/')) return false;
  if (!allowed(req, url)) { res.statusCode = 403; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end(KEY ? 'Locked: add ?key=... (the server has ADMIN_KEY set).' : "Locked: set ADMIN_KEY in the server's environment, then open /cityhall?key=... (without it, City Hall opens only on the server's own machine)."); return true; }
  res.setHeader('Cache-Control', 'no-store');
  if (p === '/cityhall') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(fs.readFileSync(path.resolve('server/admin.html'), 'utf8'));
  } else if (p === '/api/admin/state') {
    res.setHeader('Content-Type', 'application/json');
    void (async () => ctx.state(url))().then((s) => res.end(JSON.stringify(s)), (e: unknown) => { res.statusCode = 503; res.end(JSON.stringify({ error: String(e) })); });
  } else if (p === '/api/admin/overview') {
    res.setHeader('Content-Type', 'application/json');
    void (async () => ctx.overview(url))().then((s) => res.end(JSON.stringify(s)), (e: unknown) => { res.statusCode = 503; res.end(JSON.stringify({ error: String(e) })); });
  } else if (p === '/api/admin/save.json') {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', 'attachment; filename="region.json"');
    void (async () => ctx.saveFile(url))().then((s) => res.end(s), (e: unknown) => { res.statusCode = 503; res.end(JSON.stringify({ error: String(e) })); });
  } else if (p.startsWith('/api/admin/feedback/') && p.endsWith('.jpg')) {
    const f = ctx.feedbackShot?.(p.slice('/api/admin/feedback/'.length, -4)) ?? null;
    if (!f) { res.statusCode = 404; res.end('Not found'); return true; }
    res.setHeader('Content-Type', 'image/jpeg');
    // (a screenshot never changes, and the page redraws every 5 s: kept, not fetched again)
    res.setHeader('Cache-Control', 'private, max-age=604800, immutable');
    fs.createReadStream(f).pipe(res);
  } else if (p === '/api/admin/do' && req.method === 'POST') {
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 65536) req.destroy(); });
    req.on('end', async () => {
      res.setHeader('Content-Type', 'application/json');
      try {
        const a = JSON.parse(body) as Record<string, unknown>;
        const text = await ctx.act(a, url);
        console.log(`admin: ${String(a.act)}${a.id ? ' ' + String(a.id).slice(0, 8) : ''} -> ${text.replace(/password: .*/, 'password: (shown on the page)')}`);
        res.end(JSON.stringify({ ok: true, text }));
      } catch (e) { res.end(JSON.stringify({ ok: false, text: e instanceof Error ? e.message : String(e) })); }
    });
  } else { res.statusCode = 404; res.end('Not found'); }
  return true;
}
