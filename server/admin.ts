/**
 * The admin page (GET /cityhall) and its API (/api/admin/...): a look inside
 * the running server, and the levers for sorting out a world or an account.
 *
 * It is open to anyone who has the address, on purpose: the server is run
 * among friends, and the page is linked, quietly, from the main menu. To lock
 * it, set ADMIN_KEY in the server's environment; the page then needs
 * /cityhall?key=... and every API call the same key.
 */
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';

export interface AdminContext {
  /** Everything the page shows. */
  state(): unknown;
  /** Carry out an action; returns a line to show, or throws with a reason. */
  act(a: Record<string, unknown>): string;
  /** The save file, for downloading. */
  saveFile(): string;
}

const KEY = process.env.ADMIN_KEY ?? '';
/** The last few hundred lines the server printed. */
export const serverLog: string[] = [];
for (const k of ['log', 'error', 'warn'] as const) {
  const orig = console[k].bind(console);
  console[k] = (...a: unknown[]) => {
    serverLog.push(`${new Date().toISOString().slice(5, 19).replace('T', ' ')} ${k === 'log' ? '' : k.toUpperCase() + ' '}${a.map((x) => (x instanceof Error ? x.stack ?? x.message : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}`);
    if (serverLog.length > 300) serverLog.shift();
    orig(...a);
  };
}

/** Handle an admin request. Returns false if the address isn't one of ours. */
export function handleAdmin(req: http.IncomingMessage, res: http.ServerResponse, url: URL, ctx: AdminContext): boolean {
  const p = url.pathname;
  if (p !== '/cityhall' && !p.startsWith('/api/admin/')) return false;
  if (KEY && url.searchParams.get('key') !== KEY) { res.statusCode = 403; res.end('Locked: add ?key=... (the server has ADMIN_KEY set).'); return true; }
  res.setHeader('Cache-Control', 'no-store');
  if (p === '/cityhall') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(fs.readFileSync(path.resolve('server/admin.html'), 'utf8'));
  } else if (p === '/api/admin/state') {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(ctx.state()));
  } else if (p === '/api/admin/save.json') {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', 'attachment; filename="region.json"');
    res.end(ctx.saveFile());
  } else if (p === '/api/admin/do' && req.method === 'POST') {
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 8192) req.destroy(); });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      try {
        const a = JSON.parse(body) as Record<string, unknown>;
        const text = ctx.act(a);
        console.log(`admin: ${String(a.act)}${a.id ? ' ' + String(a.id).slice(0, 8) : ''} -> ${text.replace(/password: .*/, 'password: (shown on the page)')}`);
        res.end(JSON.stringify({ ok: true, text }));
      } catch (e) { res.end(JSON.stringify({ ok: false, text: e instanceof Error ? e.message : String(e) })); }
    });
  } else { res.statusCode = 404; res.end('Not found'); }
  return true;
}
