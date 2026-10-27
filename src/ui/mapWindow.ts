/*
 * The size of the Map window (the map of the region with the camera's buttons, aqua.ts): its grip, in the
 * bottom-left corner, drags it to any size between the small map and six tenths of the screen, the map
 * kept square; M, the button under the map and the green light flip between small and the last bigger size.
 * Phones keep their one size (styles.css): the grip is not shown there.
 */

import { moveWindow } from './aqua';
import { clampMap, dragMap, loadMap, MAP_ROW, saveMap, setMap, toggleMap } from './mapSize';
import type { Minimap } from './minimap';

export function mapWindow(corner: HTMLElement, minimap: Minimap): void {
  let sizes = loadMap();
  const view = () => ({ w: innerWidth, h: innerHeight });
  /** Lay the window out for a map `px` across (the canvas itself is drawn again only when `draw`: not on every step of a drag). */
  const show = (px: number, draw: boolean) => {
    document.documentElement.style.setProperty('--map', `${px}px`);
    corner.classList.toggle('big', px >= MAP_ROW);
    if (draw) minimap.setSize(px);
  };
  const apply = () => show(clampMap(sizes.size, view()), true);
  apply();
  window.addEventListener('resize', apply); // (a window opened hidden starts at no size at all)
  const toggle = () => { sizes = toggleMap(sizes, view()); saveMap(sizes); apply(); };
  document.getElementById('mapSize')!.addEventListener('click', toggle);
  window.addEventListener('keydown', (e: KeyboardEvent) => { if ((e.key === 'm' || e.key === 'M') && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) && !e.ctrlKey && !e.metaKey && document.getElementById('modal')?.classList.contains('hidden') !== false) toggle(); });

  // The grip. A window still in its corner grows up and to the left from there; one moved somewhere of its own
  // keeps its top-right corner where it is (as far as the screen allows), so the grip stays under the pointer.
  const grip = document.createElement('div');
  grip.className = 'aqua-grip';
  grip.title = 'Drag to make the map bigger or smaller';
  corner.append(grip);
  let drag: { id: number; x: number; y: number; size: number; right: number; top: number; px: number } | null = null;
  grip.addEventListener('pointerdown', (e) => {
    e.stopPropagation(); // (never a click on the map underneath)
    if (e.button !== 0) return;
    const r = corner.getBoundingClientRect();
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, size: clampMap(sizes.size, view()), right: r.right, top: r.top, px: 0 };
    drag.px = drag.size;
    grip.setPointerCapture(e.pointerId);
    document.body.classList.add('aqua-sizing');
    e.preventDefault();
  });
  grip.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    e.stopPropagation();
    const px = dragMap(drag.size, e.clientX - drag.x, e.clientY - drag.y, view());
    if (px === drag.px) return;
    drag.px = px;
    show(px, false);
    if (corner.classList.contains('aqua-free')) {
      const r = corner.getBoundingClientRect();
      moveWindow(corner, { x: drag.right - r.width, y: Math.max(0, Math.min(drag.top, innerHeight - r.height)) }, false);
    }
  });
  const end = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    e.stopPropagation();
    sizes = setMap(sizes, drag.px);
    saveMap(sizes);
    drag = null;
    document.body.classList.remove('aqua-sizing');
    apply();
    if (corner.classList.contains('aqua-free')) { const r = corner.getBoundingClientRect(); moveWindow(corner, { x: r.left, y: r.top }, true); }
  };
  grip.addEventListener('pointerup', end);
  grip.addEventListener('pointercancel', end);
  grip.addEventListener('lostpointercapture', end);
}
