/**
 * Errors in a player's browser, online, sent to the server (POST /api/clientError: server/front.ts writes one line to its log
 * for each). Only the first few of a page load: one error repeated every frame would say nothing more the hundredth time.
 */

/** The most errors one page load sends. */
const MAX_SENT = 5;

/** Where the player is, as the beacon puts it: which city, and how far out the view is. */
export interface BeaconContext { city: string; zoom: number }

export function startErrorBeacon(api: string, context: () => BeaconContext): void {
  let sent = 0;
  // (the page's script has a fingerprint in its name: which build this was)
  const build = (() => { try { return new URL(import.meta.url).pathname.split('/').pop() ?? ''; } catch { return ''; } })();
  const report = (message: string, stack: string) => {
    if (sent >= MAX_SENT) return;
    sent++;
    let where: BeaconContext = { city: '', zoom: 0 };
    try { where = context(); } catch { /* (what failed may be what tells us where we are) */ }
    const body = JSON.stringify({ message: message.slice(0, 500), stack: stack.slice(0, 2048), build, city: where.city, zoom: Math.round(where.zoom * 100) / 100, userAgent: navigator.userAgent, online: true });
    // (keepalive: an error as the page is closing still goes. Plain text: no preflight, from wherever the page was served)
    fetch(`${api}/api/clientError`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body, keepalive: true }).catch(() => {});
  };
  window.addEventListener('error', (e) => {
    const err = e.error as Error | undefined;
    report(err?.message ?? e.message ?? 'error', err?.stack ?? `${e.filename}:${e.lineno}:${e.colno}`);
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason as unknown;
    report(r instanceof Error ? r.message : String(r), r instanceof Error ? r.stack ?? '' : '');
  });
}
