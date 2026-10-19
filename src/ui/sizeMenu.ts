import { type BuildingKind, isTerminal, isUtility, KINDS } from '../world/buildings';
import { fmt } from '../world/economy';
import { PERKS, SUPPLY, UTILITIES, type Utility } from '../world/living';
import { SIZES, sizesOf, type SizeId } from '../world/sizes';
import type { Tools } from '../input/tools';

const scaled = (n: number, size: SizeId) => (n ? Math.max(1, Math.round(n * SIZES[size].mult)) : 0);
const distance = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`);

/** What a Build menu tile says under its name at a size: the price of a utility or terminal, otherwise its homes or jobs. */
export function sizeCaption(kind: BuildingKind, size: SizeId): string {
  const info = KINDS[kind], n = scaled(info.households, size);
  return isUtility(kind) || isTerminal(kind) ? `$${fmt(Math.round(info.cost * SIZES[size].cost))}` : n ? `${n} ${n === 1 ? 'home' : 'homes'}` : `${scaled(info.jobs, size)} jobs`;
}

/** One line on a size for the drop-down: its lot, and what it holds, supplies or reaches. */
export function sizeDetail(kind: BuildingKind, size: SizeId): string {
  const info = KINDS[kind], z = SIZES[size], perk = PERKS[kind];
  const parts = [`${Math.round(info.w * z.span)} × ${Math.round(info.d * z.span)} m`];
  const supply = (Object.entries(SUPPLY[kind] ?? {}) as [Utility, number][]).map(([u, n]) => `${UTILITIES[u].name.toLowerCase()} for ${fmt(Math.round(n * z.mult))}`);
  if (supply.length) parts.push(...supply);
  else if (isTerminal(kind)) parts.push(`${scaled(info.jobs, size)} jobs`);
  if (isUtility(kind) || isTerminal(kind)) parts.push(`$${fmt(Math.round(info.cost * z.cost))}`);
  else parts.push(sizeCaption(kind, size));
  if (perk) parts.push(`reaches ${distance(perk.within * z.reach)}`);
  return parts.join(' · ');
}

/**
 * The drop-down a Build menu tile opens from the strip along its bottom: the sizes its building comes in,
 * the one in hand ticked, as an Aqua pop-up menu. It hangs off the page (not the tile: the shelf scrolls and
 * would clip it), over the strip, and closes on a pick, a click elsewhere, Escape or a scroll.
 */
export class SizeMenu {
  private el: HTMLDivElement;
  private kind: BuildingKind | null = null;
  private anchor: HTMLElement | null = null;

  constructor(private tools: Tools) {
    this.el = document.createElement('div');
    this.el.id = 'sizeMenu';
    this.el.className = 'hidden';
    this.el.setAttribute('role', 'menu');
    document.body.appendChild(this.el);
    this.el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-size]');
      if (b) this.pick(b.dataset.size as SizeId);
    });
    document.addEventListener('pointerdown', (e) => {
      const t = e.target as Node;
      if (this.isOpen && !this.el.contains(t) && !this.anchor?.contains(t)) this.close();
    }, true);
    document.addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      const items = [...this.el.querySelectorAll<HTMLButtonElement>('button[data-size]')], at = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'Escape') this.close();
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
      else return;
      e.preventDefault();
      e.stopPropagation(); // (Escape here closes the menu, not the tool in hand)
    }, true);
    document.addEventListener('scroll', (e) => { if (this.isOpen && !this.el.contains(e.target as Node)) this.close(); }, true);
    window.addEventListener('resize', () => this.close());
  }

  get isOpen(): boolean {
    return !this.el.classList.contains('hidden');
  }

  /** Open the menu for a kind from its tile's strip, or close it if it is already open for that kind. */
  toggle(kind: BuildingKind, anchor: HTMLElement): void {
    if (this.isOpen && this.kind === kind) { this.close(); return; }
    this.open(kind, anchor);
  }

  open(kind: BuildingKind, anchor: HTMLElement): void {
    this.kind = kind;
    this.anchor?.classList.remove('open');
    this.anchor = anchor;
    anchor.classList.add('open');
    const now = this.tools.sizeFor(kind);
    this.el.innerHTML = `<div class="head">${KINDS[kind].name}</div>` + sizesOf(kind).map((s) =>
      `<button data-size="${s}" role="menuitemradio" aria-checked="${s === now}" class="${s === now ? 'on' : ''}"><i></i><b>${SIZES[s].name}</b><span>${sizeDetail(kind, s)}</span></button>`).join('');
    this.el.classList.remove('hidden');
    // Over the strip, centred on it, kept on screen; under it if there is no room above.
    const r = anchor.getBoundingClientRect(), w = this.el.offsetWidth, h = this.el.offsetHeight;
    const top = r.top - h - 4 >= 8 ? r.top - h - 4 : Math.min(window.innerHeight - h - 8, r.bottom + 4);
    this.el.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
    this.el.style.top = `${Math.max(8, top)}px`;
    this.el.querySelector<HTMLButtonElement>('button.on')?.focus({ preventScroll: true });
  }

  close(): void {
    this.el.classList.add('hidden');
    this.anchor?.classList.remove('open');
    this.anchor = null;
    this.kind = null;
  }

  /** Take up the kind at this size, and show the size on its tile. */
  private pick(size: SizeId): void {
    const kind = this.kind;
    this.close();
    if (!kind) return;
    this.tools.setSize(kind, size);
    SizeMenu.label(kind, this.tools.sizeFor(kind));
  }

  /** A tile shows the size in hand on its strip, and what that size holds under its name. */
  static label(kind: BuildingKind, size: SizeId): void {
    const tile = document.querySelector<HTMLElement>(`#placeTools button[data-tool="${kind}"]`);
    if (!tile) return;
    const strip = tile.querySelector('.size-strip > span'), small = tile.querySelector('small');
    if (strip) strip.textContent = SIZES[size].name;
    if (small) small.textContent = sizeCaption(kind, size);
    tile.classList.toggle('resized', size !== 'medium');
  }
}
