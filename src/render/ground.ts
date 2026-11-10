import { climateOf, grassColour } from '../world/climate';
import { cellAt, cellId, type PlaneWindow } from '../world/plane';
import { GRASS_UNIFORMS } from './toon';

/**
 * The ground's colour from where it is on Earth (docs/LAND_COLOUR.md): the climate of the cell under the middle of the window tints the grass,
 * so a desert city stands on sand-coloured ground and a city in the tropics on deep green. Without a place on Earth the grass is as it was.
 */
export class Ground {
  private asked = '';
  private had = new Map<string, number[] | null>();

  constructor(private readonly api: string, private readonly changed: () => void) {}

  /** Each frame, on the plane: the window, from which the cell in its middle. */
  frame(w: PlaneWindow): void {
    const id = cellId(cellAt({ x: w.x, y: w.y }));
    if (id === this.asked) return;
    this.asked = id;
    const had = this.had.get(id);
    if (had !== undefined) { this.tint(had); return; }
    void fetch(`${this.api}/api/ground/${id}`)
      .then((r) => (r.ok ? r.json() as Promise<{ koppen?: number }> : null))
      .then((g) => {
        // (the sea, or no data: today's green)
        const tint = g?.koppen ? grassColour(climateOf(g.koppen)) : null;
        this.had.set(id, tint);
        if (this.asked === id) this.tint(tint);
      })
      .catch(() => {});
  }

  private tint(c: number[] | null): void {
    const to = c ?? DEFAULT_TINT;
    GRASS_UNIFORMS.uBase.value.set(to[0], to[1], to[2]);
    this.changed();
  }
}

/** Today's green: the grass as it was before it had a place on Earth (a temperate wet place, Cfb). */
export const DEFAULT_TINT = [0.47, 0.67, 0.34];
