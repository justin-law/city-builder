/**
 * A number for every vehicle (by its key in the traffic sim, e.g. "1234:0:1", "truck:88:2", "bus:5:0") that stays the
 * same for as long as the server runs, so a browser can follow it from one update to the next.
 *
 * The vehicles of buildings long gone are forgotten (their keys name building ids that never come back, so keeping
 * them grew with every household that ever lived in the city); their numbers are never given out again.
 */
export class VehicleIds {
  private ids = new Map<string, number>();
  private next = 1;

  /** The numbers of these vehicles, in their order. */
  of(keys: readonly string[]): Int32Array<ArrayBuffer> {
    const out = Int32Array.from(keys, (k) => this.ids.get(k) ?? this.ids.set(k, this.next++).get(k)!);
    if (this.ids.size > 2 * keys.length + 1000) this.ids = new Map(keys.map((k, i) => [k, out[i]]));
    return out;
  }

  /** Keys remembered (for tests and the health figures). */
  get size(): number {
    return this.ids.size;
  }
}
