import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (f: string) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

describe('the "building now" chip', () => {
  it('hides while any of the shared shell\'s panels is open', () => {
    const shell = read('src/ui/sharedShell.ts'), css = read('src/shared.css');
    // (every dialog in the shell's markup, and the You menu: whatever can open over the map)
    const panels = [...shell.matchAll(/<div class="(sw-[a-z]+) hidden" role="dialog"/g)].map((m) => m[1]).concat('sw-menu');
    expect(panels).toEqual(expect.arrayContaining(['sw-sheet', 'sw-card', 'sw-layerpop']));
    const rule = css.match(/#sw:has\(([^)]*(?:\([^)]*\)[^)]*)*)\) \.sw-now \{ display: none; \}/);
    expect(rule).not.toBeNull();
    for (const p of panels) expect(rule![1]).toContain(`.${p}:not(.hidden)`);
    expect(css).toMatch(/#sw\.searching \.sw-now/);
  });
});
