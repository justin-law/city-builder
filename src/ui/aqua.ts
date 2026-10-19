/*
 * Window chrome for the Aqua look (aqua.css): a title bar with the three traffic
 * lights on every card. The cards' contents are rewritten wholesale (innerHTML)
 * every so often, so the bar is put back, as the first child, whenever it goes.
 */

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
}

const titleOf = (el: HTMLElement): string => el.querySelector(':scope > h2, :scope > h3, :scope > h4, :scope .head h4')?.textContent?.trim() ?? '';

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
    else w.el.classList.toggle('aqua-zoom');
  });
  b.addEventListener('pointerdown', (e) => e.stopPropagation());
  return b;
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
