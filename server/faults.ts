/**
 * What has gone wrong in this process without bringing it down, for /health and for the last words in the log if it does
 * go down: promises that failed with nothing to catch them, handlers that threw, and the cities' last slow ticks.
 */

/** How many slow ticks (over a second, any city) are kept for the log when the server goes down. */
const SLOW_KEPT = 5;

export const faults = {
  /** Promises that failed with nothing to catch them (main.ts logs each, and the server carries on). */
  unhandledRejections: 0,
  /** Messages and requests whose handler threw (the player was told it didn't work). */
  handlerErrors: 0,
  /** The last few slow ticks: "<city> <time> Slow tick: ..." */
  slowTicks: [] as string[],
};

export function slowTick(city: string, line: string): void {
  faults.slowTicks.push(`${city} ${line}`);
  if (faults.slowTicks.length > SLOW_KEPT) faults.slowTicks.shift();
}

/**
 * Work done by the clock (a timer's callback), made safe: if it throws (a backup or a save with the disk full, say) it is
 * logged and counted, and the server carries on. Thrown from a timer there is nothing to catch it, and it ends the process.
 */
export function steady(what: string, work: () => void): () => void {
  return () => {
    try { work(); } catch (e) {
      faults.handlerErrors++;
      console.error(`${what} failed:`, e);
    }
  };
}

/** Run a promise for its effect, and log it if it fails rather than leave it to fail with nothing to catch it. */
export function carryOn(p: Promise<unknown>, what: string): void {
  p.catch((e: unknown) => console.error(`${what} failed:`, e));
}
