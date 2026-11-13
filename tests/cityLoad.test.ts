import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { CHUNK, chunkOf, ChunkLayer, type ChunkPart } from '../src/render/chunks';
import { addStamp, setTerrain, waterDepth, type Stamp } from '../src/world/water';
import { World } from '../src/world/world';

afterEach(() => setTerrain([])); // the water is one map for the whole process

/** A row of ten chunks along x, each part a triangle at its chunk's middle. */
const row = () => {
  const parts = new Map<number, ChunkPart>();
  for (let i = 0; i < 10; i++) {
    const x = i * CHUNK + CHUNK / 2, y = CHUNK / 2;
    parts.set(chunkOf(x, y), {
      sig: i + 1,
      build: () => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([x, 0, -y, x + 1, 0, -y, x, 0, -y - 1], 3)); return [g]; },
    });
  }
  return parts;
};
/** A view over chunk i of the row, well inside it. */
const over = (i: number) => ({ x0: i * CHUNK + 200, x1: i * CHUNK + 300, y0: 200, y1: 300 });
/** The x of each chunk drawn in the scene (only those over the view, and its margin, are). */
const drawn = (l: ChunkLayer) => l.group.children.map((m) => Math.floor(((m as THREE.Mesh).geometry.boundingSphere!.center.x) / CHUNK)).sort((a, b) => a - b);

describe('a city flown into: what is over the view goes up first', () => {
  it('an update spends its budget on chunks over the view; the rest wait for pump', () => {
    const l = new ChunkLayer([{ material: new THREE.MeshBasicMaterial() }]);
    l.budgetMs = 6;
    l.cull(over(7));
    l.update(row());
    // (the chunk under the view and those within the margin a tall building leans in from)
    expect(l.chunks).toBe(3);
    expect(drawn(l)).toEqual([6, 7, 8]);
    expect(l.pending).toBe(7);
    // Before the game has booted (an infinite budget) everything is built at once, wherever the view is.
    const all = new ChunkLayer([{ material: new THREE.MeshBasicMaterial() }]);
    all.cull(over(7));
    all.update(row());
    expect(all.chunks).toBe(10);
  });

  it('pump builds the chunks over the view before the others, however late they came', () => {
    const l = new ChunkLayer([{ material: new THREE.MeshBasicMaterial() }]);
    l.budgetMs = 0; // (every new chunk is left to pump)
    l.update(row());
    expect(l.chunks).toBe(0);
    l.cull(over(9));
    // A tiny budget builds one chunk a call: one over the view, though it came last.
    expect(l.pump(1e-9)).toBe(true);
    expect(drawn(l)).toHaveLength(1);
    expect(drawn(l)[0]).toBeGreaterThanOrEqual(8);
    // Over the view only: once those are up, nothing more.
    while (l.pump(1e-9, true));
    expect(drawn(l)).toEqual([8, 9]);
    expect(l.chunks).toBe(2);
    expect(l.pump(0, true)).toBe(false); // (no budget, nothing done)
    // Then the rest, the nearest the view first.
    l.pump(1e-9);
    expect(l.chunks).toBe(3);
    l.cull(over(7));
    expect(drawn(l)).toEqual([7, 8]); // (7 came next; 6 is still to come, and 9 is too far off now to be drawn)
    while (l.pump(Infinity));
    expect(l.chunks).toBe(10);
  });
});

describe('stamps pressed into the water as each tile is first asked for', () => {
  // A lake round (-1080, -960) on the plain map (see terrain.test.ts); a dug disc over water already dug goes deeper, so a stamp
  // pressed twice would show.
  const stamps: Stamp[] = [
    { x: -1080, y: -960, r: 30, fill: true },
    { x: -1000, y: -960, r: 40, fill: false },
    { x: -990, y: -950, r: 30, fill: false },
    { x: 3000, y: 3600, r: 24, fill: false },
    { x: 3010, y: 3610, r: 24, fill: false },
  ];
  const more: Stamp = { x: 3020, y: 3600, r: 20, fill: false };
  const points = () => {
    const out: number[] = [];
    for (const [cx, cy] of [[-1040, -960], [3000, 3600]]) for (let dy = -90; dy <= 90; dy += 7) for (let dx = -90; dx <= 90; dx += 7) out.push(waterDepth(cx + dx, cy + dy));
    return out;
  };

  it('a whole set of stamps (a city arriving) comes out as pressing them one by one did, and one more after it too', () => {
    new World(); // (the plain map's water)
    setTerrain([]);
    for (const s of stamps) addStamp(s);
    const oneByOne = points();
    addStamp(more);
    const oneMore = points();

    setTerrain([]);
    setTerrain(stamps);
    expect(points()).toEqual(oneByOne);
    // (a tile first asked for by the new stamp has the stamps before it pressed in, and the new one once)
    setTerrain([]);
    setTerrain(stamps);
    addStamp(more);
    expect(points()).toEqual(oneMore);
    expect(oneMore).not.toEqual(oneByOne);
  });
});
