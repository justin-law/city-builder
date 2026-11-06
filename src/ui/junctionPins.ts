import { LEVEL_H } from '../config';
import type { Tools } from '../input/tools';
import type { Command } from '../online/commands';
import { findJunctions, inWay, JUNCTION_STYLES, junctionName, previewJunction, rampsNear, styleInfo, type Junction, type JunctionKind, type JunctionPlan, type JunctionStyle } from '../online/junctions';
import { mayClearRoad } from '../online/shared';
import type { View } from '../render/view';
import { World } from '../world/world';

/**
 * The shared world's junction pins (sharedShell.ts): with the Highway tool in hand, a pin at every place a
 * highway crosses a road or another highway. A tap (a click) opens a sheet of picture cards (JUNCTION_STYLES:
 * Bridge only, Diamond, Roundabout, Partial cloverleaf, Cloverleaf; two highways: Bridge only, Flyovers, One loop,
 * Partial cloverleaf, Cloverleaf; a T: Flyovers, Trumpet); a card shows its ramps on the map in amber, and in red
 * whatever they would knock down (Tools.junctionPreview); Build sends the 'junction' command.
 * Keys while the sheet is open: X the next choice, L one- or two-lane ramps, Enter builds, Esc closes.
 */

/** Pins go when the map is zoomed out further than this (View.zoom, metres): too many, too small. */
export const PIN_ZOOM = 1400;

/** A loop in the corner of a picture, centred here. */
function CORNER(x: number, y: number): string { return `<circle cx="${x}" cy="${y}" r="3.3" stroke-width="1.6"/>`; }
/** The cards' pictures (24 x 24): a highway across, and the ramps of each kind. */
const PICTURES: Record<JunctionStyle, string> = {
  bridge: '<path d="M2 12h20" stroke-width="4"/><path d="M12 2v7.5M12 14.5V22" stroke-width="2.5"/>',
  diamond: '<path d="M2 12h20" stroke-width="4"/><path d="M12 2v20" stroke-width="2.5"/><path d="M5 10.5 12 6M19 10.5 12 6M5 13.5 12 18M19 13.5 12 18" stroke-width="1.6"/>',
  roundabout: '<path d="M2 12h20" stroke-width="4"/><path d="M12 2v20" stroke-width="2.5"/><circle cx="12" cy="5.5" r="2.4" stroke-width="1.6"/><circle cx="12" cy="18.5" r="2.4" stroke-width="1.6"/><path d="M5 10.5 9.8 6.5M19 10.5 14.2 6.5M5 13.5 9.8 17.5M19 13.5 14.2 17.5" stroke-width="1.6"/>',
  flyovers: '<path d="M2 12h20M12 2v20" stroke-width="3.5"/><path d="M4 9.5C9 9.5 14.5 4 14.5 2M20 14.5C15 14.5 9.5 20 9.5 22" stroke-width="1.6"/><path d="M14.5 22C14.5 16 8 9.5 2 9.5M9.5 2C9.5 8 16 14.5 22 14.5" stroke-width="1.6" stroke-dasharray="2 1.5"/>',
  oneloop: `<path d="M2 12h20M12 2v20" stroke-width="3.5"/>${CORNER(17, 17)}<path d="M4 9.5C9 9.5 14.5 4 14.5 2M14.5 22C14.5 16 8 9.5 2 9.5" stroke-width="1.6" stroke-dasharray="2 1.5"/>`,
  parclo: `<path d="M2 12h20" stroke-width="4"/><path d="M12 2v20" stroke-width="2.5"/>${CORNER(7, 7)}${CORNER(17, 17)}<path d="M19 10.5 13 6M5 13.5 11 18" stroke-width="1.6"/>`,
  cloverleaf: `<path d="M2 12h20M12 2v20" stroke-width="3.5"/>${CORNER(7, 7)}${CORNER(17, 7)}${CORNER(7, 17)}${CORNER(17, 17)}`,
  trumpet: '<path d="M2 16h20" stroke-width="3.5"/><path d="M12 2v8" stroke-width="3.5"/><circle cx="7.5" cy="11" r="3.3" stroke-width="1.6"/><path d="M13.5 9.5C15 13 18 14.5 21 14.5" stroke-width="1.6"/>',
  loops: `<path d="M2 12h20M12 2v20" stroke-width="3.5"/>${CORNER(7, 7)}${CORNER(17, 7)}${CORNER(7, 17)}${CORNER(17, 17)}`,
};
const PIN_ICON = '<svg viewBox="0 0 24 24" class="line"><path d="M3 12h18" stroke-width="3"/><path d="M12 4v16"/><path d="M6.5 9.5 12 7l5.5 2.5M6.5 14.5 12 17l5.5-2.5" stroke-width="1.6"/></svg>';

/** The junction in words: "the highway crosses a street", "one highway ends at another". */
const what = (j: Junction) => (j.kind === 'tee' ? 'one highway ends at another' : `the highway crosses ${junctionName(j)}`);

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export interface PinDeps { world: World; view: View; tools: Tools; send(cmd: Command): void; message(text: string, bad?: boolean): void }

export class JunctionPins {
  private layer = document.createElement('div');
  private sheet = document.createElement('div');
  private pins = new Map<string, HTMLButtonElement>();
  private list: { version: number; js: Junction[]; has: Set<string> } = { version: -1, js: [], has: new Set() };
  /** The junction whose sheet is open, its choices worked out, the one being looked at, and the ramp lanes. */
  private open: { j: Junction; plans: Map<JunctionStyle, JunctionPlan | string>; style: JunctionStyle | null; lanes: 1 | 2 } | null = null;
  private raf = 0;

  constructor(root: HTMLElement, private readonly d: PinDeps) {
    this.layer.className = 'sw-pins';
    this.sheet.className = 'sw-jsheet hidden';
    this.sheet.setAttribute('role', 'dialog');
    this.sheet.setAttribute('aria-label', 'Highway junction');
    root.append(this.layer, this.sheet);
    this.layer.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-j]');
      const j = b && this.list.js.find((x) => x.key === b.dataset.j);
      if (j) this.show(j);
    });
    this.sheet.addEventListener('click', (e) => this.sheetClick(e));
    // (the sheet's keys come first: X and L mean other things to the road tool)
    window.addEventListener('keydown', (e) => {
      if (!this.open || (e.target as HTMLElement)?.closest?.('input, textarea')) return;
      const k = e.key.toLowerCase();
      if (k === 'x') { const ss = JUNCTION_STYLES[this.open.j.kind as Exclude<JunctionKind, 'end'>]; this.pick(ss[(ss.indexOf(this.open.style ?? ss[0]) + 1) % ss.length]); }
      else if (k === 'l') this.setLanes(this.open.lanes === 1 ? 2 : 1);
      else if (k === 'enter') this.build();
      else if (k === 'escape') this.close();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
    const loop = () => { this.frame(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }

  private me(): string {
    return this.d.tools.player?.() ?? this.d.world.plots?.me ?? '';
  }

  /** Is the Highway tool in hand (and not in the middle of a road)? */
  private get active(): boolean {
    const t = this.d.tools;
    return t.tool === 'road' && t.roadType === 'highway' && !t.drawingRoad;
  }

  /** The crossings, worked out again when the roads change. */
  junctions(): Junction[] {
    const net = this.d.world.net;
    if (this.list.version !== net.version) {
      const js = findJunctions(net).filter((j) => j.kind !== 'end');
      this.list = { version: net.version, js, has: new Set(js.filter((j) => rampsNear(net, j).length).map((j) => j.key)) };
    }
    return this.list.js;
  }

  /** Each frame: the pins over the map where their junctions are (none when zoomed far out, or another tool is in hand). */
  private frame(): void {
    const on = this.active && this.d.view.zoom <= PIN_ZOOM;
    if (!this.active && this.open) this.close();
    this.layer.classList.toggle('hidden', !on);
    if (!on) return;
    const seen = new Set<string>(), w = window.innerWidth, h = window.innerHeight;
    for (const j of this.junctions()) {
      const s = this.d.view.toScreen(j.at, LEVEL_H);
      if (s.x < -30 || s.y < -30 || s.x > w + 30 || s.y > h + 30 || seen.size > 80) continue;
      seen.add(j.key);
      let b = this.pins.get(j.key);
      if (!b) {
        b = document.createElement('button');
        b.type = 'button';
        b.className = 'sw-pin';
        b.dataset.j = j.key;
        b.title = `Junction: ${what(j)}. Tap for ramps.`;
        b.setAttribute('aria-label', b.title);
        b.innerHTML = `<span>${PIN_ICON}</span>`;
        this.layer.appendChild(b);
        this.pins.set(j.key, b);
      }
      b.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px)`;
      b.classList.toggle('on', this.open?.j.key === j.key);
      b.classList.toggle('has', this.list.has.has(j.key));
    }
    for (const [k, b] of this.pins) if (!seen.has(k)) { b.remove(); this.pins.delete(k); }
  }

  /** Open a junction's sheet, with every choice worked out (the current one picked, if it is one). */
  show(j: Junction): void {
    this.open = { j, plans: new Map(), style: null, lanes: this.open?.j.key === j.key ? this.open.lanes : 1 };
    this.plan();
    // (start on the first choice that can be built, after Bridge only, so the map shows something straight away)
    const first = JUNCTION_STYLES[j.kind as Exclude<JunctionKind, 'end'>].find((s) => s !== 'bridge' && typeof this.open!.plans.get(s) !== 'string');
    this.open.style = null;
    this.draw();
    this.sheet.classList.remove('hidden');
    document.getElementById('sw')?.classList.add('jsheet-open');
    if (first) this.pick(first);
  }

  private plan(): void {
    const o = this.open!, me = this.me();
    for (const s of JUNCTION_STYLES[o.j.kind as Exclude<JunctionKind, 'end'>]) {
      let p: JunctionPlan | string;
      try { p = previewJunction(this.d.world, o.j, s, me, o.lanes, () => new World()); } catch (e) { console.warn('junction preview failed', e); p = 'That could not be worked out here.'; }
      o.plans.set(s, p);
    }
  }

  close(): void {
    this.open = null;
    this.sheet.classList.add('hidden');
    document.getElementById('sw')?.classList.remove('jsheet-open');
    this.d.tools.junctionPreview = null;
    this.d.tools.refresh();
  }

  private pick(style: JunctionStyle): void {
    const o = this.open;
    if (!o) return;
    o.style = style;
    const plan = o.plans.get(style)!;
    this.d.tools.junctionPreview = { j: o.j, style, plan };
    this.d.tools.refresh();
    this.draw();
  }

  private setLanes(lanes: 1 | 2): void {
    const o = this.open;
    if (!o) return;
    o.lanes = lanes;
    this.plan();
    if (o.style) this.pick(o.style); else this.draw();
  }

  /** What a choice would do, in a few words. */
  private status(style: JunctionStyle, p: JunctionPlan | string): { text: string; bad: boolean } {
    if (typeof p === 'string') return { text: p, bad: true };
    const theirs = inWay(p.theirs.buildings.length, p.theirs.cuts.length);
    if (theirs) return { text: `Would knock down ${theirs} someone else made (red), so it can't be built.`, bad: true };
    const gone = inWay(p.victims.length, p.cuts.length);
    if (style === 'bridge') return { text: `Takes away your ${p.removed.length} ramp piece${p.removed.length === 1 ? '' : 's'} here (red).`, bad: false };
    const n = p.plan?.ramps.length ?? 0;
    return { text: `${n} ramp${n === 1 ? '' : 's'}${p.removed.length ? ', in place of yours here' : ''}.${gone ? ` ${gone[0].toUpperCase()}${gone.slice(1)} in the way: knocked down (red).` : ''}${p.note ? ` (${p.note})` : ''}`, bad: false };
  }

  private draw(): void {
    const o = this.open;
    if (!o) return;
    const styles = JUNCTION_STYLES[o.j.kind as Exclude<JunctionKind, 'end'>], now = o.style ? o.plans.get(o.style) : undefined;
    const st = o.style && now !== undefined ? this.status(o.style, now) : null;
    const theirs = rampsNear(this.d.world.net, o.j).some((s) => !mayClearRoad(this.d.world, s.owner, this.me()));
    this.sheet.innerHTML = `<div class="sw-grab"></div>
      <div class="sw-jhead"><b>Junction</b><span>${esc(what(o.j)[0].toUpperCase() + what(o.j).slice(1))}${rampsNear(this.d.world.net, o.j).length ? `, with ramps${theirs ? ' someone else built' : ''}` : ''}.</span>
        <button type="button" class="sw-x" data-close title="Close (Esc)" aria-label="Close">×</button></div>
      <div class="sw-jcards">${styles.map((s) => {
        const p = o.plans.get(s)!, bad = typeof p === 'string' || p.theirs.buildings.length + p.theirs.cuts.length > 0;
        return `<button type="button" class="sw-jcard${o.style === s ? ' on' : ''}${bad ? ' bad' : ''}" data-style="${s}" aria-pressed="${o.style === s}">
          <svg viewBox="0 0 24 24" class="line">${PICTURES[s]}</svg><b>${styleInfo(s, o.j.kind).name}</b><small>${esc(styleInfo(s, o.j.kind).blurb)}</small></button>`;
      }).join('')}</div>
      <p class="sw-jstatus${st?.bad ? ' bad' : ''}">${st ? esc(st.text) : 'Pick one to see it on the map.'}</p>
      <div class="sw-jfoot">
        <button type="button" class="sw-jlanes" data-lanes title="One- or two-lane ramps (L)">${o.lanes}-lane ramps</button>
        <button type="button" class="sw-jbuild" data-build${!st || st.bad ? ' disabled' : ''} title="Build it (Enter)">${o.style === 'bridge' ? 'Take the ramps away' : 'Build'}</button>
      </div>`;
  }

  private sheetClick(e: Event): void {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b || !this.open) return;
    if (b.dataset.close !== undefined) this.close();
    else if (b.dataset.style) this.pick(b.dataset.style as JunctionStyle);
    else if (b.dataset.lanes !== undefined) this.setLanes(this.open.lanes === 1 ? 2 : 1);
    else if (b.dataset.build !== undefined) this.build();
  }

  private build(): void {
    const o = this.open;
    if (!o?.style) return;
    const p = o.plans.get(o.style)!, st = this.status(o.style, p);
    if (st.bad) { this.d.message(st.text, true); return; }
    this.d.send({ t: 'junction', p: o.j.at, style: o.style, lanes: o.lanes });
    this.close();
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.layer.remove();
    this.sheet.remove();
  }
}
