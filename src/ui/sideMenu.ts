/**
 * The shared world's side menu (the ☰ in the search bar): a panel that slides in from the left, a home for the
 * smaller things and the figures that have no button of their own. Its front page lists the sections; each opens
 * one level deeper, with a back arrow. A section is { id, title, render }: add one to the list SharedShell gives
 * it and it appears here. A section with `toggle` is a switch instead (a map view, say): no page, on or off from the
 * front page. It closes on its ×, a tap beside it, or Escape.
 */
export interface SideSection {
  id: string;
  title: string;
  /** A line under the title on the front page. */
  blurb?: string;
  /** An icon for the front page (SVG markup, drawn with the line style). */
  icon: string;
  /** Fill the section's page (each time it is opened). */
  render?(body: HTMLElement): void;
  /** A switch instead of a page: whether it is on, and turning it on or off (turning it on closes the menu, to show the map). */
  toggle?: { on(): boolean; set(on: boolean): void };
  /** The page is going (the back arrow, or the menu closing): stop anything it keeps running. */
  leave?(): void;
}

const X = '<svg viewBox="0 0 24 24" class="line"><path d="M6 6l12 12M18 6 6 18"/></svg>';
const BACK = '<svg viewBox="0 0 24 24" class="line"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>';
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export class SideMenu {
  readonly el = document.createElement('aside');
  private readonly back = document.createElement('div');
  private page: SideSection | null = null;

  constructor(parent: HTMLElement, private readonly sections: SideSection[]) {
    this.el.className = 'sw-side hidden';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'Menu');
    this.back.className = 'sw-sideback hidden';
    parent.append(this.back, this.el);
    this.back.addEventListener('click', () => this.close());
    this.el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-side]');
      if (!b) return;
      const act = b.dataset.side!;
      if (act === 'close') this.close();
      else if (act === 'home') this.home();
      else if (this.sections.find((x) => x.id === act)?.toggle) this.flip(act);
      else this.show(act);
    });
  }

  get isOpen(): boolean { return !this.el.classList.contains('hidden'); }

  /** Open on the front page, or straight on a section. */
  open(id?: string): void {
    this.el.classList.remove('hidden');
    this.back.classList.remove('hidden');
    if (id) this.show(id); else this.home();
    this.el.querySelector<HTMLElement>('[data-side="close"]')?.focus({ preventScroll: true });
  }

  close(): void {
    if (!this.isOpen) return;
    this.leave();
    this.el.classList.add('hidden');
    this.back.classList.add('hidden');
  }

  toggle(): void { if (this.isOpen) this.close(); else this.open(); }

  private leave(): void {
    this.page?.leave?.();
    this.page = null;
  }

  private home(): void {
    this.leave();
    this.el.innerHTML = `<div class="sw-sidehead"><h3>Menu</h3><button type="button" class="sw-sidex" data-side="close" title="Close" aria-label="Close">${X}</button></div>
      <nav class="sw-sidelist">${this.sections.map((s) => `<button type="button" data-side="${s.id}"${s.toggle ? ` role="switch" aria-checked="${s.toggle.on()}"` : ''}><span class="sw-sideicon">${s.icon}</span><span><b>${esc(s.title)}</b>${s.blurb ? `<small>${esc(s.blurb)}</small>` : ''}</span>${s.toggle ? '<i class="sw-switch" aria-hidden="true"></i>' : ''}</button>`).join('')}</nav>`;
  }

  /** A switch on the front page: on closes the menu (to show the map), off stays to say so. */
  private flip(id: string): void {
    const t = this.sections.find((x) => x.id === id)!.toggle!, on = !t.on();
    t.set(on);
    if (on) this.close(); else this.home();
  }

  private show(id: string): void {
    const s = this.sections.find((x) => x.id === id);
    if (!s) return;
    this.leave();
    this.page = s;
    this.el.innerHTML = `<div class="sw-sidehead"><button type="button" class="sw-sidex" data-side="home" title="Back" aria-label="Back">${BACK}</button><h3>${esc(s.title)}</h3><button type="button" class="sw-sidex" data-side="close" title="Close" aria-label="Close">${X}</button></div><div class="sw-sidebody"></div>`;
    s.render?.(this.el.querySelector<HTMLElement>('.sw-sidebody')!);
  }
}
