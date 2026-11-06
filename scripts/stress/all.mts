/**
 * The whole stress plan, end to end (docs/STRESS-TEST.md):
 *
 *   npm run stress          both ramps, the extras at the most players that passed, an hour's hold, and a step on e631e74 to compare
 *   npm run stress:quick    5 and 10 players for a minute each, with the Chrome probes: a few minutes, to see that it all works
 *
 * Each part is a run of run.mts (its own server on a fresh copy of ../stress-data-live, port 8790, MEMORY_MB=1024), into
 * stress-out/<time>/<part>/. Then report.mts writes stress-out/<time>/report.md and copies it to stress-out/latest/.
 * Ctrl+C stops the part running (its bots and server, saving what was measured) and writes the report from what there is.
 *
 *   --skip ramp1,ramp2,extras,hold,compare     leave parts out
 *   --players 5,10,...                         the ramp's steps (5,10,25,50,100,150,200,300)
 */
import { spawn, execSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { writeReport } from './report.mts';

const argv = process.argv.slice(2);
const opt = (name: string, def: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] ? argv[i + 1] : def; };
const QUICK = argv.includes('--quick');
const SKIP = new Set(opt('skip', '').split(',').filter(Boolean));
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const REPO = path.resolve(HERE, '../..');
const LIVE = path.resolve(REPO, '../stress-data-live');
/** The commit before the leak fixes, for one step to compare with. */
const COMPARE_AT = 'e631e74', COMPARE_DIR = path.resolve(REPO, '../city-builder-v2-stress-e631e74');
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + (QUICK ? '-quick' : '');
const OUT = path.join(REPO, 'stress-out', stamp);
fs.mkdirSync(OUT, { recursive: true });

const RAMP = opt('players', QUICK ? '5,10' : '5,10,25,50,100,150,200,300');
const SETTLE = QUICK ? 20 : 60, MEASURE = QUICK ? 60 : 300, HOLD = 3600;
const t0 = Date.now();
const mins = (s: number) => `${Math.round(s / 60)} min`;
const say = (s: string) => { const line = `[stress ${new Date().toLocaleTimeString()}, ${mins((Date.now() - t0) / 1000)} in] ${s}`; console.log(line); fs.appendFileSync(path.join(OUT, 'progress.log'), line + '\n'); };

// ------------------------------------------------------------ before anything: is everything here?
function check(): void {
  const problems: string[] = [];
  if (!fs.existsSync(path.join(LIVE, 'shards.json'))) problems.push(`No data snapshot at ${LIVE}. Make one: node --import tsx scripts/stress/prepare-data.mts <a copy of the live data folder>`);
  if (!fs.existsSync(path.join(REPO, 'dist', 'index.html'))) problems.push('The game is not built: npm run build (or npx vite build).');
  if (!fs.existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe') && !fs.existsSync('C:/Program Files (x86)/Google/Chrome/Application/chrome.exe')) problems.push('Google Chrome is not installed: the frame rate probes use it.');
  if (!fs.existsSync(path.join(REPO, 'node_modules', 'playwright'))) problems.push('Playwright is missing: npm install.');
  if (problems.length) { for (const p of problems) console.error(`Not ready: ${p}`); process.exit(1); }
}
const portFree = (port: number) => new Promise<boolean>((res) => { const s = net.createServer().once('error', () => res(false)).once('listening', () => s.close(() => res(true))).listen(port, '127.0.0.1'); });

// ------------------------------------------------------------ the parts
let current: ChildProcess | null = null, interrupted = false;
process.on('SIGINT', () => {
  if (interrupted) return;
  interrupted = true;
  say('Ctrl+C: stopping the part running (its bots and server); then the report from what was measured.');
  // (the run gets the Ctrl+C itself, in the same console: it stops its bots and saves and stops its server)
});
function run(part: string, args: string[], extra: Record<string, string> = {}): Promise<void> {
  if (interrupted) return Promise.resolve();
  say(`${part}: node scripts/stress/run.mts ${args.join(' ')}`);
  return new Promise((resolve) => {
    current = spawn(process.execPath, ['--import', 'tsx', path.join(HERE, 'run.mts'), ...args, '--out', path.join(OUT, part)], { cwd: REPO, stdio: 'inherit', env: { ...process.env, ...extra } });
    current.on('exit', (code) => { say(`${part}: finished${code ? ` (exit ${code})` : ''}`); current = null; resolve(); });
  });
}
const stepSecs = (steps: number) => steps * (SETTLE + MEASURE + 30);
/** The most players a ramp's step passed with (every line but the worst tick, which the city's own growth fails), not PC-limited. */
function bestPassing(part: string): number | null {
  try {
    const rows = JSON.parse(fs.readFileSync(path.join(OUT, part, 'summary.json'), 'utf8')) as { players: number; fails: string[]; pcLimited: boolean }[];
    const ok = rows.filter((r) => !r.pcLimited && r.fails.every((f) => f.startsWith('worst tick'))).map((r) => r.players);
    return ok.length ? Math.max(...ok) : null;
  } catch { return null; }
}

/** e631e74 in a worktree of its own (once), with this checkout's packages, built game and stress server. */
function compareTree(): boolean {
  try {
    if (!fs.existsSync(COMPARE_DIR)) execSync(`git worktree add --detach "${COMPARE_DIR}" ${COMPARE_AT}`, { cwd: REPO, stdio: 'ignore' });
    if (!fs.existsSync(path.join(COMPARE_DIR, 'node_modules'))) execSync(`cmd /c mklink /J "${path.join(COMPARE_DIR, 'node_modules')}" "${path.join(REPO, 'node_modules')}"`, { stdio: 'ignore' });
    fs.cpSync(path.join(REPO, 'dist'), path.join(COMPARE_DIR, 'dist'), { recursive: true });
    fs.mkdirSync(path.join(COMPARE_DIR, 'scripts', 'stress'), { recursive: true });
    fs.copyFileSync(path.join(HERE, 'server.mts'), path.join(COMPARE_DIR, 'scripts', 'stress', 'server.mts'));
    return true;
  } catch (e) { say(`could not set up ${COMPARE_AT} to compare with: ${(e as Error).message}`); return false; }
}
/** The comparison worktree goes again: its packages are a junction, which must go first (removing the folder would empty this checkout's). */
function dropCompareTree(): void {
  try {
    if (fs.existsSync(path.join(COMPARE_DIR, 'node_modules'))) execSync(`cmd /c rmdir "${path.join(COMPARE_DIR, 'node_modules')}"`, { stdio: 'ignore' });
    execSync(`git worktree remove --force "${COMPARE_DIR}"`, { cwd: REPO, stdio: 'ignore' });
  } catch (e) { say(`could not remove ${COMPARE_DIR}: ${(e as Error).message}`); }
}

/**
 * Keep the PC from going to sleep while this runs (it went to sleep for twelve hours in the middle of a check once): a PowerShell that
 * holds SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) until it is stopped, when Windows goes back to its own settings.
 * The screen may still turn off; that doesn't matter.
 */
function keepAwake(): ChildProcess {
  const ps = "$t = Add-Type -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);' -Name Power -Namespace Stress -PassThru; while ($true) { [void]$t::SetThreadExecutionState([uint32]'0x80000001'); Start-Sleep -Seconds 30 }";
  const p = spawn('powershell', ['-NoProfile', '-Command', ps], { stdio: 'ignore' });
  process.on('exit', () => p.kill());
  return p;
}

// ------------------------------------------------------------ the plan
check();
const awake = keepAwake();
if (!(await portFree(8790))) { console.error('Port 8790 is in use: stop whatever is on it first (an earlier run?).'); process.exit(1); }
const steps = RAMP.split(',').length;
const plan = QUICK
  ? `quick check: ${RAMP} players with the full mix, ${SETTLE} s to settle and ${MEASURE} s measured each, Chrome probes: about ${mins(stepSecs(steps) + 90)}`
  : `ramp 1 (sightseers) and ramp 2 (full mix) at ${RAMP} players, each step ${SETTLE} s to settle and ${MEASURE / 60} min measured, stopping at the first step that fails twice: up to ${mins(2 * stepSecs(steps) + 120)}; ` +
    `then four extras (crowded, join spike, spread over 9 cells, slow readers) ~${mins(4 * stepSecs(1))}, an hour's hold ~${mins(HOLD + 120)}, and one step on ${COMPARE_AT} ~${mins(stepSecs(1))}. ` +
    `Total: up to about ${Math.round((2 * stepSecs(steps) + 4 * stepSecs(1) + HOLD + stepSecs(1) + 600) / 360) / 10} hours (less if the ramps stop early).`;
say(`Results in ${OUT}. Plan: ${plan}`);
say('The PC is busy meanwhile: the server, the bots and two Chrome windows (headless) share its CPU, and it is kept from going to sleep. Close other heavy programs for clean figures. Ctrl+C stops it cleanly.');
fs.writeFileSync(path.join(OUT, 'plan.json'), JSON.stringify({ quick: QUICK, ramp: RAMP, settle: SETTLE, measure: MEASURE, hold: HOLD, compareAt: COMPARE_AT, started: new Date().toISOString(), commit: execSync('git rev-parse --short HEAD', { cwd: REPO }).toString().trim() }, null, 1));

const common = ['--settle', String(SETTLE), '--seconds', String(MEASURE), '--data', 'live'];
const ramp = ['--players', RAMP, '--probe', 'both', '--stop-on-fail', '--stop-ignore', 'worst tick'];
if (QUICK) {
  await run('ramp2', [...common, '--players', RAMP, '--probe', 'both', '--mix', '40,30,20,10', '--baseline', '--radius', '2000']);
} else {
  if (!SKIP.has('ramp1')) await run('ramp1', [...common, ...ramp, '--mix', '100,0,0,0', '--baseline']);
  if (!SKIP.has('ramp2')) await run('ramp2', [...common, ...ramp, '--mix', '40,30,20,10', ...(SKIP.has('ramp1') ? ['--baseline'] : [])]);
  const n = bestPassing('ramp2') ?? bestPassing('ramp1') ?? 25;
  say(`the extras and the hold at ${n} players (the most that passed the full mix)`);
  fs.writeFileSync(path.join(OUT, 'extras-players.txt'), String(n));
  if (!SKIP.has('extras')) {
    await run('crowded', [...common, '--players', String(n), '--radius', '1500', '--probe', 'both']);
    await run('join-spike', [...common, '--players', String(n), '--join-spike', '--settle', '30', '--probe', 'both']);
    await run('spread', [...common, '--players', String(n), '--spread', '9', '--probe', 'both']);
    await run('slow-readers', [...common, '--players', String(n), '--slow', '4', '--probe', 'both']);
  }
  if (!SKIP.has('hold')) await run('hold', ['--settle', '60', '--seconds', String(HOLD), '--data', 'live', '--players', String(n), '--probe', 'desktop']);
  if (!SKIP.has('compare') && !interrupted && compareTree()) {
    await run(`compare-${COMPARE_AT}`, [...common, '--players', '50', '--probe', 'both', '--server-repo', COMPARE_DIR]);
    dropCompareTree();
  }
}
const report = writeReport(OUT);
const latest = path.join(REPO, 'stress-out', 'latest');
fs.rmSync(latest, { recursive: true, force: true });
fs.mkdirSync(latest, { recursive: true });
for (const f of ['report.md', 'summary.csv']) if (fs.existsSync(path.join(OUT, f))) fs.copyFileSync(path.join(OUT, f), path.join(latest, f));
fs.writeFileSync(path.join(latest, 'FROM.txt'), OUT + '\n');
fs.rmSync(path.resolve(REPO, '../stress-data'), { recursive: true, force: true }); // (the throwaway copy the server ran on)
awake.kill();
say(`done${interrupted ? ' (interrupted)' : ''}: ${report}, copied to ${latest}`);
process.exit(interrupted ? 130 : 0);
