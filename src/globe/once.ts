/**
 * An async thing made only once, however many ask while it is on its way (a pinch asks many times a second for the globe, whose code has yet
 * to load). If making it fails, the next to ask tries again.
 */
export function once<T>(make: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | null = null;
  return () => (made ??= make().catch((e: unknown) => { made = null; throw e; }));
}
