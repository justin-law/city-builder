import { MODES } from '../world/trams';
import { fmt } from '../world/economy';
import { lineTotals, trendLabel, type LineRow } from './lineStats';
import './linePanel.css';

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);
const KIND: Record<LineRow['mode'], string> = { bus: 'Bus', tram: 'Tram', metro: 'Subway', rail: 'Rail' };
const SHUT_KEY = 'oml-lines-shut';
const RESORT_MS = 8000;

/**
 * The Transit view's list of lines: every line with its colour, kind, rides a day (and how that is trending), its
 * vehicles and stops, how full they are, and playing alone what it takes in fares and costs to run. Busiest first.
 * A side panel on a desktop; on a phone a bottom sheet that folds down to its title. Tapping a line picks it out.
 */
export class LinePanel {
  readonly el = document.createElement('section');
  private list: HTMLElement;
  private head: HTMLElement;
  private shut = false;
  private ids = '';
  private sortedAt = 0;
  private rows = new Map<number, HTMLElement>();
  private headHtml = '';

  constructor(private readonly pick: (id: number) => void) {
    this.el.id = 'lines';
    this.el.className = 'hidden';
    this.el.setAttribute('aria-label', 'Transit lines');
    this.el.innerHTML = `<button type="button" class="ln-head" aria-expanded="true"></button><div class="ln-list" role="list"></div>`;
    this.head = this.el.querySelector('.ln-head')!;
    this.list = this.el.querySelector('.ln-list')!;
    try { this.shut = localStorage.getItem(SHUT_KEY) === '1'; } catch { /* (no storage: open) */ }
    this.head.addEventListener('click', () => this.fold(!this.shut));
    this.list.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-line]');
      if (!b) return;
      this.pick(+b.dataset.line!);
      // (on a phone the line's card comes up from the bottom where the list is: the list folds out of its way)
      if (matchMedia('(max-width: 720px)').matches) this.fold(true);
    });
    document.body.appendChild(this.el);
  }

  /** Fold the panel down to its title (or open it again). */
  fold(shut: boolean): void {
    this.shut = shut;
    this.el.classList.toggle('shut', shut);
    this.head.setAttribute('aria-expanded', String(!shut));
    try { localStorage.setItem(SHUT_KEY, shut ? '1' : '0'); } catch { /* (remembered for this visit only) */ }
  }

  /** Show these lines (null: hide the panel), with `picked` marked. Rows are kept and their figures updated in place. */
  update(rows: LineRow[] | null, picked?: number): void {
    const was = !this.el.classList.contains('hidden');
    this.el.classList.toggle('hidden', !rows);
    if (!rows) return;
    // (coming into view: a moment's glow, so that it is seen to have come)
    if (!was) { this.el.classList.remove('ln-new'); void this.el.offsetWidth; this.el.classList.add('ln-new'); }
    // (playing alone, a desktop has it in the left column, under the town card, clear of the inspector on the right;
    // the shared world, which has no left column, as a panel of its own)
    const home = document.body.classList.contains('shared') ? document.body : document.getElementById('leftcol') ?? document.body;
    if (this.el.parentElement !== home) home.appendChild(this.el);
    this.el.classList.toggle('shut', this.shut);
    const t = lineTotals(rows);
    const head = `<span class="ln-title">Transit lines <small>${rows.length}</small></span>
      <span class="ln-sum">${rows.length ? `${fmt(t.riders)} rides/day${t.load !== null ? ` · ${Math.round(t.load * 100)}% full at the busiest` : ''}` : ''}</span>
      <svg viewBox="0 0 24 24" class="ln-chev" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>`;
    if (head !== this.headHtml) { this.head.innerHTML = head; this.headHtml = head; }
    // (the same lines in a new order are put in it no more than every few seconds: two lines neck and neck would
    // otherwise swap places under a finger about to tap one)
    const ids = rows.map((r) => r.id).join(), same = ids.split(',').sort().join() === this.ids.split(',').sort().join();
    if (!rows.length || ids !== this.ids && (!same || performance.now() - this.sortedAt > RESORT_MS)) {
      this.ids = ids;
      this.sortedAt = performance.now();
      this.rows.clear();
      this.list.innerHTML = rows.length ? '' : '<p class="ln-empty">No lines yet. Open Transit to start a bus route, a tram line or a subway.</p>';
      for (const r of rows) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ln-row';
        b.dataset.line = String(r.id);
        b.setAttribute('role', 'listitem');
        this.list.appendChild(b);
        this.rows.set(r.id, b);
      }
    }
    for (const r of rows) {
      const b = this.rows.get(r.id), html = rowHtml(r);
      if (!b) continue;
      b.classList.toggle('on', r.id === picked);
      if (b.dataset.html !== html) { b.innerHTML = html; b.dataset.html = html; }
    }
  }
}

function rowHtml(r: LineRow): string {
  const m = MODES[r.mode], v = r.vehicles === 1 ? m.one : m.many;
  const trend = r.trend === null ? '' : `<span class="ln-trend ${Math.abs(r.trend) < 0.02 ? '' : r.trend > 0 ? 'up' : 'down'}" title="Against the day before">${trendLabel(r.trend)}</span>`;
  const load = r.load === null ? '' : `<span class="ln-load${r.load > 0.9 ? ' full' : ''}" title="How full its ${m.many} are ${r.busiest ? 'in the busiest hour' : 'now'}"><i style="width:${Math.min(100, Math.round(r.load * 100))}%"></i></span><span>${Math.round(r.load * 100)}% full${r.busiest ? ' at the busiest' : ''} · ${fmt(r.aboard ?? 0)} aboard</span>`;
  const facts = [`${r.vehicles} ${v}`, `${r.stops} ${m.stop}s`, ...(r.waiting ? [`${fmt(r.waiting)} waiting`] : [])].join(' · ');
  const money = r.fares !== undefined && r.upkeep !== undefined ? `<span class="ln-money"><b class="${r.fares >= r.upkeep ? 'up' : 'down'}">${r.fares >= r.upkeep ? '+' : '−'}$${fmt(Math.abs(r.fares - r.upkeep))}/day</b> · $${fmt(r.fares)} fares, $${fmt(r.upkeep)} to run</span>` : '';
  return `<i class="ln-swatch" style="background:${esc(r.color)}"></i>
    <span class="ln-name"><b>${esc(r.name)}</b><small>${KIND[r.mode]}</small></span>
    <span class="ln-rides"><b>${fmt(r.riders)}</b><small>${r.partial ? 'today so far' : 'rides/day'}</small>${trend}</span>
    <span class="ln-main">
      <span class="ln-facts">${facts}</span>
      ${load ? `<span class="ln-meter">${load}</span>` : ''}
      ${money}
    </span>`;
}
