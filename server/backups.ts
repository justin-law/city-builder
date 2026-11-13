/**
 * Backups of the save files, compressed (a world is a tenth the size), kept beside them in DATA_DIR/backups: one when the
 * server starts, one a day while it runs, and one before anything risky (a restore). Only the newest few of each kind are kept:
 * the disk is small (diskBudget.ts).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const KEEP: Record<string, number> = { start: 2, daily: 3, manual: 3 };
const KEEP_OTHER = 2;
const FILES = ['region.json', 'accounts.json'];

/** Write a file's contents compressed, as a whole or not at all. */
function writeCompressed(from: string, to: string): void {
  // (a disk gone full: no half file left behind, taking up what room there is)
  try { fs.writeFileSync(to + '.tmp', zlib.gzipSync(fs.readFileSync(from))); } catch (e) { fs.rmSync(to + '.tmp', { force: true }); throw e; }
  fs.renameSync(to + '.tmp', to);
}

/** Compress any backup in a folder that isn't yet (from before they were, or left by a start that stopped half way). */
export function compressBackups(dir: string): void {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    const d = path.join(dir, name);
    if (!fs.statSync(d).isDirectory()) continue;
    for (const f of fs.readdirSync(d)) {
      if (f.endsWith('.gz') || f.endsWith('.tmp')) continue;
      writeCompressed(path.join(d, f), path.join(d, f + '.gz'));
      fs.rmSync(path.join(d, f));
    }
  }
}

export class Backups {
  private readonly dir: string;
  private readonly files: string[];
  /** The file without which there is no backup. */
  private readonly main: string;

  /** A world's backups, by default; `files` and `dir` make it other files and another folder. */
  constructor(private readonly data: string, o: { files?: string[]; dir?: string } = {}) {
    this.dir = path.join(data, o.dir ?? 'backups');
    this.files = o.files ?? FILES;
    this.main = this.files[0];
  }

  /** Copy the save files as they are on disk now. Returns the backup's name, or null if there is nothing to copy. */
  take(kind: string): string | null {
    if (!fs.existsSync(path.join(this.data, this.main))) return null;
    const name = `${new Date().toISOString().replace(/[:.]/g, '-')}_${kind}`;
    const to = path.join(this.dir, name);
    fs.mkdirSync(to, { recursive: true });
    try {
      for (const f of this.files) if (fs.existsSync(path.join(this.data, f))) writeCompressed(path.join(this.data, f), path.join(to, f + '.gz'));
    } catch (e) { fs.rmSync(to, { recursive: true, force: true }); throw e; } // (half a backup is none: it goes, and its room with it)
    this.prune();
    return name;
  }

  /** take(), but a backup that can't be made (the disk full) is said in the log and is no reason to stop: null then. */
  tryTake(kind: string): string | null {
    try { return this.take(kind); } catch (e) { console.error(`Could not take the ${kind} backup in ${this.dir}.`, e); return null; }
  }

  /** The main file of a backup, compressed or from before they were. */
  private mainOf(name: string): string | null {
    for (const f of [this.main + '.gz', this.main]) { const p = path.join(this.dir, name, f); if (fs.existsSync(p)) return p; }
    return null;
  }

  list(): { name: string; kind: string; at: number; bytes: number }[] {
    if (!fs.existsSync(this.dir)) return [];
    return fs.readdirSync(this.dir).filter((n) => /^[\w-]+$/.test(n) && this.mainOf(n)).map((name) => {
      const st = fs.statSync(this.mainOf(name)!);
      return { name, kind: name.split('_')[1] ?? '', at: st.mtimeMs, bytes: st.size };
    // (by the date in the name: compressing an old one later must not make it the newest)
    }).sort((a, b) => (a.name < b.name ? 1 : -1));
  }

  /** Keep only the newest few of each kind. */
  prune(): void {
    const seen: Record<string, number> = {};
    for (const b of this.list()) {
      seen[b.kind] = (seen[b.kind] ?? 0) + 1;
      if (seen[b.kind] > (KEEP[b.kind] ?? KEEP_OTHER)) fs.rmSync(path.join(this.dir, b.name), { recursive: true, force: true });
    }
  }

  /** Put a backup's files back in place of the live ones. The caller restarts the server afterwards. */
  restore(name: string): boolean {
    if (!/^[\w-]+$/.test(name) || !this.mainOf(name)) return false;
    const from = path.join(this.dir, name);
    for (const f of this.files) {
      const gz = path.join(from, f + '.gz'), raw = path.join(from, f), to = path.join(this.data, f);
      if (fs.existsSync(gz)) { fs.writeFileSync(to + '.tmp', zlib.gunzipSync(fs.readFileSync(gz))); fs.renameSync(to + '.tmp', to); } else if (fs.existsSync(raw)) fs.copyFileSync(raw, to);
    }
    return true;
  }
}
