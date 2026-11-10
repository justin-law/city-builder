import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Accounts } from '../server/accounts';
import { faults, steady } from '../server/faults';

/**
 * A write that fails (the disk full, say) inside a timer has nothing to catch it: left to node it ends the server, and
 * every city with it. What is saved on a timer carries on instead, and tries again.
 */
describe('a save that fails on a timer', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('leaves the accounts in memory, the server up, and is tried again', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-')), file = path.join(dir, 'accounts.json');
    vi.useFakeTimers();
    const a = new Accounts(file);
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    const g = a.guest('1.2.3.4');
    expect(g.ok).toBe(true);
    // The disk won't take the file (here: its folder is in the way of the temporary file's name).
    fs.mkdirSync(file + '.tmp');
    expect(() => vi.advanceTimersByTime(5000)).not.toThrow();
    expect(said).toHaveBeenCalled();
    expect(fs.existsSync(file)).toBe(false);
    expect(g.ok && a.check(g.token)?.id).toBe(g.ok && g.id);
    // It takes it again: the save that was owed is made, without waiting for the next change.
    fs.rmdirSync(file + '.tmp');
    vi.advanceTimersByTime(120_000);
    expect(fs.existsSync(file)).toBe(true);
    expect(g.ok && new Accounts(file).check(g.token)?.id).toBe(g.ok && g.id);
    vi.useRealTimers();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('is logged and counted, where the server does its housekeeping by the clock', () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {}), was = faults.handlerErrors;
    let ran = 0;
    const work = steady('The daily backup', () => { ran++; throw new Error('ENOSPC: no space left on device'); });
    expect(() => work()).not.toThrow();
    expect(ran).toBe(1);
    expect(faults.handlerErrors).toBe(was + 1);
    expect(String(said.mock.calls[0][0])).toMatch(/The daily backup failed/);
  });
});
