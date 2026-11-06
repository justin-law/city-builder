/**
 * The data snapshot stress runs start from (../stress-data-live), made from a copy of a live data folder. It is player data
 * (accounts, what everyone built): it stays on this PC, outside the repository, and is never committed or uploaded.
 *
 *   node --import tsx scripts/stress/prepare-data.mts <a copy of a data folder> [../stress-data-live]
 *
 * A folder already on the plane (its shards.json gives New York a cell) is copied as it is, without backups. One from before the
 * plane is put back into the shape the server moves by itself (accounts.json and New York's region.json at the top), and the stress
 * server started on it once: it moves New York to the Earth's scale and then to its cell (a minute or two), and stops.
 * It never changes the folder it reads.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const REPO = path.resolve(HERE, '../..');
const [src, dst = path.resolve(REPO, '../stress-data-live')] = process.argv.slice(2).map((p) => path.resolve(p));
if (!src || !fs.existsSync(src)) { console.error('Usage: prepare-data.mts <a copy of a data folder> [target]'); process.exit(1); }
if (path.resolve(src) === path.resolve(dst)) { console.error('Write the snapshot somewhere else: this never changes the folder it reads.'); process.exit(1); }
fs.rmSync(dst, { recursive: true, force: true });
fs.mkdirSync(dst, { recursive: true });

const reg = (() => { try { return JSON.parse(fs.readFileSync(path.join(src, 'shards.json'), 'utf8')) as { shards: { id: string; map: { cell?: unknown }; save: string }[] }; } catch { return null; } })();
const nyc = reg?.shards.find((s) => s.id === 'nyc');
if (nyc?.map.cell) {
  fs.cpSync(src, dst, { recursive: true, filter: (f) => !/[\\/](backups|accounts-backups|terrain-cache)([\\/]|$)/.test(f) });
  console.log(`Copied ${src} (already on the plane) to ${dst}.`);
  process.exit(0);
}
const save = nyc ? path.join(src, nyc.save) : path.join(src, 'region.json');
if (!fs.existsSync(save)) { console.error(`No New York in ${src}: neither shards.json's nyc nor region.json.`); process.exit(1); }
fs.copyFileSync(path.join(src, 'accounts.json'), path.join(dst, 'accounts.json'));
fs.copyFileSync(save, path.join(dst, 'region.json'));
const log = path.join(path.dirname(save), 'actions.log');
if (fs.existsSync(log)) fs.copyFileSync(log, path.join(dst, 'actions.log'));
console.log(`Moving New York to the plane in ${dst} (a minute or two)...`);
const stop = path.join(dst, '.stop');
const server = spawn(process.execPath, ['--import', 'tsx', path.join(HERE, 'server.mts')], { cwd: REPO, env: { ...process.env, PORT: '0', DATA_DIR: dst, STOP_FILE: stop }, stdio: ['ignore', 'pipe', 'inherit'] });
server.stdout!.on('data', (d: Buffer) => {
  const s = String(d);
  process.stdout.write(s.split('\n').filter((l) => /Moving|Moved|READY|STOPP/.test(l)).map((l) => l + '\n').join(''));
  if (s.includes('STRESS SERVER READY')) fs.writeFileSync(stop, '');
});
server.on('exit', (code) => {
  fs.rmSync(stop, { force: true });
  for (const f of ['region.json', 'actions.log']) fs.rmSync(path.join(dst, f), { force: true }); // (the old files: the shard has its own now)
  console.log(code === 0 ? `Ready: ${dst}` : `The server stopped with ${code}: see above.`);
  process.exit(code ?? 1);
});
