/**
 * Backups of the save files, kept beside them in DATA_DIR/backups: one when
 * the server starts, one a day while it runs, and one before anything risky
 * (a restore). The newest few of each kind are kept; older ones are deleted.
 */
import fs from 'node:fs';
import path from 'node:path';

const KEEP: Record<string, number> = { start: 5, daily: 14, manual: 10, 'before-restore': 5 };
const FILES = ['region.json', 'accounts.json'];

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
    for (const f of this.files) if (fs.existsSync(path.join(this.data, f))) fs.copyFileSync(path.join(this.data, f), path.join(to, f));
    this.prune();
    return name;
  }

  list(): { name: string; kind: string; at: number; bytes: number }[] {
    if (!fs.existsSync(this.dir)) return [];
    return fs.readdirSync(this.dir).filter((n) => /^[\w-]+$/.test(n) && fs.existsSync(path.join(this.dir, n, this.main))).map((name) => {
      const st = fs.statSync(path.join(this.dir, name, this.main));
      return { name, kind: name.split('_')[1] ?? '', at: st.mtimeMs, bytes: st.size };
    }).sort((a, b) => b.at - a.at);
  }

  private prune(): void {
    const seen: Record<string, number> = {};
    for (const b of this.list()) {
      seen[b.kind] = (seen[b.kind] ?? 0) + 1;
      if (seen[b.kind] > (KEEP[b.kind] ?? 5)) fs.rmSync(path.join(this.dir, b.name), { recursive: true, force: true });
    }
  }

  /** Put a backup's files back in place of the live ones. The caller restarts the server afterwards. */
  restore(name: string): boolean {
    if (!/^[\w-]+$/.test(name)) return false;
    const from = path.join(this.dir, name);
    if (!fs.existsSync(path.join(from, this.main))) return false;
    for (const f of this.files) if (fs.existsSync(path.join(from, f))) fs.copyFileSync(path.join(from, f), path.join(this.data, f));
    return true;
  }
}
