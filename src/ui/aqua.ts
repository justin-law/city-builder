/*
 * Window chrome for the Aqua look (aqua.css): a title bar with the three traffic
 * lights on every card. The cards' contents are rewritten wholesale (innerHTML)
 * every so often, so the bar is put back, as the first child, whenever it goes.
 *
 * The title bar also moves the window: drag it anywhere (a double-click puts it back in its usual place).
 * Each window is remembered where it was left, by its id, through closing and opening it and between
 * visits (windowPos.ts). Phones keep the fixed layout: there is no room there to put windows anywhere else.
 */

import { clampPos, loadPositions, savePosition, type Pos } from './windowPos';

/** What the red button does for a window; none and it is drawn greyed out, as Aqua does for a window that cannot close. */
export type AquaClose = ((el: HTMLElement) => void) | null;

export interface AquaWindow {
  el: HTMLElement;
  /** The title, if not the text of the window's first heading. */
  title?: string;
  /** 'metal' for the brushed-metal (Tiger) flavour; pinstripe otherwise. */
  flavour?: 'metal' | 'pinstripe';
  close: AquaClose;
  /** The yellow button: fold the window up to its title bar (default: an aqua-shade class that hides the rest). */
  minimise?: (el: HTMLElement) => void;
  /** The green button (default: an aqua-zoom class that widens the window). */
  zoom?: (el: HTMLElement) => void;
  /** False for a window that stays where it is (a dialog in the middle of the screen). */
  movable?: boolean;
}

const titleOf = (el: HTMLElement): string => el.querySelector(':scope > h2, :scope > h3, :scope > h4, :scope .head h4')?.textContent?.trim() ?? '';

/** The narrow layout (styles.css, theme.css): every window has its set place there. */
const phone = typeof matchMedia === 'function' ? matchMedia('(max-width: 720px)') : null;
const saved: Record<string, Pos> = loadPositions();
const movers: (() => void)[] = [];

/** Put a window at a place of its own (null: back where the stylesheet puts it), kept where its title bar can be reached. */
function place(el: HTMLElement, bar: HTMLElement, p: Pos | null): void {
  if (!p || phone?.matches) {
    el.classList.remove('aqua-free');
    el.style.left = el.style.top = '';
    return;
  }
  el.classList.add('aqua-free');
  const r = el.getBoundingClientRect();
  // (a closed window has no size: it is put back in reach when it opens, see the ResizeObserver below)
  const q = r.width ? clampPos(p, { w: r.width, h: r.height }, { w: innerWidth, h: innerHeight }, bar.offsetHeight || 24) : p;
  el.style.left = `${q.x}px`;
  el.style.top = `${q.y}px`;
}

function bar(w: AquaWindow): HTMLElement {
  const b = document.createElement('div');
  b.className = 'aqua-titlebar';
  b.innerHTML = `<span class="lights"><button type="button" class="light close" title="Close" aria-label="Close"${w.close ? '' : ' disabled'}>×</button><button type="button" class="light min" title="Fold up" aria-label="Fold up">−</button><button type="button" class="light zoom" title="Wider" aria-label="Wider">+</button></span><span class="title"></span>`;
  // (the buttons do their work on click, and stop it there, so the card's own click handlers never see it)
  b.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest('.light');
    e.stopPropagation();
    if (!t) return;
    if (t.classList.contains('close')) w.close?.(w.el);
    else if (t.classList.contains('min')) (w.minimise ?? ((el) => el.classList.toggle('aqua-shade')))(w.el);
    else (w.zoom ?? ((el) => el.classList.toggle('aqua-zoom')))(w.el);
  });
  // (nothing that starts on a title bar reaches the map underneath: no building, no panning)
  b.addEventListener('pointerdown', (e) => e.stopPropagation());
  if (w.movable !== false && w.el.id) movable(w.el, b);
  return b;
}

/** Drag the window by its title bar (mouse, pen or finger), and remember where it was let go. */
function movable(el: HTMLElement, b: HTMLElement): void {
  const id = el.id;
  b.classList.add('aqua-grab');
  let drag: { id: number; x: number; y: number; left: number; top: number; moved: boolean } | null = null;
  b.addEventListener('pointerdown', (e) => {
    if (phone?.matches || e.button !== 0 || (e.target as HTMLElement).closest('.light')) return;
    const r = el.getBoundingClientRect();
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: r.left, top: r.top, moved: false };
    b.setPointerCapture(e.pointerId);
    e.preventDefault(); // (no text selected on the way)
  });
  b.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    e.stopPropagation(); // (the map's own listeners are on the window: they never hear of this drag)
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    if (!drag.moved) document.body.classList.add('aqua-dragging');
    drag.moved = true;
    place(el, b, { x: drag.left + dx, y: drag.top + dy });
  });
  const end = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    e.stopPropagation();
    if (drag.moved) {
      saved[id] = { x: parseFloat(el.style.left), y: parseFloat(el.style.top) };
      savePosition(id, saved[id]);
      document.body.classList.remove('aqua-dragging');
    }
    drag = null;
  };
  b.addEventListener('pointerup', end);
  b.addEventListener('pointercancel', end);
  b.addEventListener('lostpointercapture', (e) => { if (drag?.moved) end(e); else drag = null; });
  b.addEventListener('dblclick', (e) => {
    if ((e.target as HTMLElement).closest('.light') || phone?.matches) return;
    delete saved[id];
    savePosition(id, null);
    place(el, b, null);
  });
  // Where it was left, and in reach whenever it opens, grows or the screen changes size.
  const put = () => place(el, b, saved[id] ?? null);
  movers.push(put);
  put();
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (el.classList.contains('aqua-free') && !drag) put(); }).observe(el);
}

/** Move a window that has a place of its own (one still in its usual place stays there), and remember it there if `remember`. */
export function moveWindow(el: HTMLElement, p: Pos, remember: boolean): void {
  const b = el.querySelector<HTMLElement>(':scope > .aqua-titlebar');
  if (!b || !el.classList.contains('aqua-free')) return;
  place(el, b, p);
  saved[el.id] = { x: parseFloat(el.style.left), y: parseFloat(el.style.top) };
  if (remember) savePosition(el.id, saved[el.id]);
}

if (typeof window !== 'undefined') {
  window.addEventListener('resize', () => movers.forEach((f) => f()));
  phone?.addEventListener('change', () => movers.forEach((f) => f()));
}

/** Give each window its title bar, and keep it there. */
export function aquaWindows(list: AquaWindow[]): void {
  for (const w of list) {
    const el = w.el, b = bar(w), title = b.querySelector<HTMLElement>('.title')!;
    el.classList.add('aqua-window', w.flavour === 'metal' ? 'aqua-metal' : 'aqua-pinstripe');
    const fit = () => {
      if (el.firstElementChild !== b) el.prepend(b);
      const t = w.title ?? titleOf(el);
      if (title.textContent !== t) title.textContent = t;
    };
    fit();
    new MutationObserver(fit).observe(el, { childList: true });
  }
}
