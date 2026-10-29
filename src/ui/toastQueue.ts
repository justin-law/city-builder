/**
 * The messages waiting for the toast strip. A burst of city news shouldn't keep the strip up for a
 * minute (on a phone it sits over the map): only the newest few wait, and a backlog goes by faster.
 * Everything is in the news log anyway.
 */
export const TOAST_KEEP = 3;

export class ToastQueue {
  private waiting: string[] = [];

  push(text: string): void {
    // (the same line twice in a row says nothing new)
    if (this.waiting[this.waiting.length - 1] === text) return;
    this.waiting.push(text);
    if (this.waiting.length > TOAST_KEEP) this.waiting.splice(0, this.waiting.length - TOAST_KEEP);
  }

  next(): string | undefined {
    return this.waiting.shift();
  }

  clear(): void {
    this.waiting.length = 0;
  }

  get length(): number {
    return this.waiting.length;
  }
}

/** How long a message stays up, in ms: shorter on a phone, and shorter still with more waiting behind it. */
export function toastMs(error: boolean, waiting: number, phone: boolean): number {
  const base = error ? 2600 : phone ? 2400 : 3200;
  return waiting > 0 ? Math.max(1400, base - 600) : base;
}
