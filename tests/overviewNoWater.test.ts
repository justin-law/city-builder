import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { overviewIndex } from '../server/overview';
import { NO_WATER_FILE, paintPictures } from '../server/paintJob';
import { coarseTerrain } from '../server/terrain/generate';
import type { CellEntry } from '../src/lowres/farRoads';
import { boxOf, waterBoxes } from '../src/lowres/realLook';
import { cellOf, cellId, fromCell } from '../src/world/plane';

// A road built near Manaus before its survey came in: the cell's water is the server's coarse guess, plain land with no Amazon in it. Its picture
// was painted from that and the tiles left their own water out under it, so the far map showed a square of land over the river.
const manaus = cellOf({ lat: -3.1, lon: -60.0 }), id = cellId(manaus);
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

/** A picture's red (water) at the middle of the cell, from its smallest size. */
function waterInMiddle(dir: string): number {
  const png = fs.readFileSync(path.join(dir, 'real-2.png')), size = png.readUInt32BE(16), stride = size * 3;
  const at0 = png.indexOf('IDAT') + 4, len = png.readUInt32BE(at0 - 8), raw = zlib.inflateSync(png.subarray(at0, at0 + len)), row = new Uint8Array(stride);
  for (let j = 0; j <= size / 2; j++) for (let i = 0; i < stride; i++) row[i] = raw[j * (stride + 1) + 1 + i] + (raw[j * (stride + 1)] === 2 ? row[i] : 0);
  return row[(size / 2) * 3];
}

describe('a cell built on before its survey, from far off', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'no-water-'));
  dirs.push(dir);
  const terrain = path.join(dir, 'terrain.json'), job = { dir, half: manaus.half, terrain, nyc: false };
  const guess = coarseTerrain(manaus, path.join(dir, 'no-cache'));
  fs.writeFileSync(path.join(dir, 'real-input.json.gz'), zlib.gzipSync(JSON.stringify([[0, -10, -10, 10, -10, 10, 10, -10, 10]])));

  it('has a picture that says it has no water yet, so the tiles keep their river there', () => {
    expect(guess.coarse).toBe(true);
    fs.writeFileSync(terrain, JSON.stringify(guess));
    paintPictures(job);
    expect(fs.existsSync(path.join(dir, NO_WATER_FILE))).toBe(true);
    const [e] = overviewIndex([{ id, dir, built: true }]);
    expect(e.real).toBeTruthy();
    expect(e.noWater).toBe(true);
    // (the map and the globe leave the tiles' water alone under it)
    expect(waterBoxes([{ ...e, cell: manaus }])).toEqual([]);
  });

  it('draws the survey\'s water once it comes in, and the tiles keep out of it again', () => {
    // (the river through the middle of the cell, east to west)
    const r = manaus.half + 2000, ring = [[-r, -3000], [r, -3000], [r, 3000], [-r, 3000]].map(([x, y]) => { const p = fromCell(manaus, { x, y }); return [p.lon, p.lat]; });
    const { coarse: _, ...survey } = { ...guess, outlines: { ...guess.outlines, water: [ring] } };
    fs.writeFileSync(terrain, JSON.stringify(survey));
    paintPictures(job);
    expect(fs.existsSync(path.join(dir, NO_WATER_FILE))).toBe(false);
    expect(waterInMiddle(dir)).toBeGreaterThan(200);
    const [e] = overviewIndex([{ id, dir, built: true }]);
    expect(e.noWater).toBeUndefined();
    expect(waterBoxes([{ ...e, cell: manaus } as CellEntry])).toEqual([boxOf(manaus)]);
  });
});
