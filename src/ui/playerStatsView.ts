import { sortStats, type PlayerStat, type StatKey } from '../online/playerStats';
import type { SideSection } from './sideMenu';

/**
 * Player stats, a page of the side menu (sideMenu.ts): every player side by side, one row each, yours lit up.
 * A column's heading sorts by it (again: the other way); it starts with the most populous. The server counts it
 * (online/playerStats.ts): the page asks for it when it opens and every few seconds while it stays open. On a
 * phone the table scrolls sideways inside the menu, the names staying put.
 */
const COLUMNS: { key: StatKey; label: string; title: string }[] = [
  { key: 'population', label: 'Pop.', title: 'People living in their buildings' },
  { key: 'jobs', label: 'Jobs', title: 'Jobs in their buildings' },
  { key: 'buildings', label: 'Bldgs', title: 'Buildings: placed by hand, or grown on their zoning or their streets' },
  { key: 'zoned', label: 'Zoned', title: 'Street frontage they zoned (each side counts)' },
  { key: 'road', label: 'Roads', title: 'Road they built' },
  { key: 'lines', label: 'Lines', title: 'Bus, tram, subway and rail lines they run' },
  { key: 'stops', label: 'Stops', title: 'Stops and stations on their lines' },
  { key: 'last', label: 'Last built', title: 'When they last built something still standing' },
];
/** How often the open page asks for fresh figures (ms). */
const REFRESH = 3000;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (n: number) => Math.round(n).toLocaleString();
const metres = (m: number) => (m <= 0 ? '0' : m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`);
const ago = (t: number) => {
  if (!t) return '–';
  const s = (Date.now() - t) / 1000;
  return s < 90 ? 'now' : s < 5400 ? `${Math.round(s / 60)} min` : s < 129600 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`;
};
const cell = (r: PlayerStat, k: StatKey): string => k === 'road' || k === 'zoned' ? metres(r[k]) : k === 'last' ? ago(r.last) : num(r[k] as number);

export class PlayerStatsPage implements SideSection {
  readonly id = 'stats';
  readonly title = 'Player stats';
  readonly blurb = 'Everyone\'s city side by side: people, jobs, roads, lines';
  readonly icon = '<svg viewBox="0 0 24 24" class="line"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>';
  private rows: PlayerStat[] | null = null;
  private you = '';
  private sort: { key: StatKey; dir: 1 | -1 } = { key: 'population', dir: -1 };
  private body: HTMLElement | null = null;
  private timer = 0;

  /** `ask`: send the server a request for the figures (they come back through update). */
  constructor(private readonly ask: () => void) {}

  render(body: HTMLElement): void {
    this.body = body;
    body.addEventListener('click', (e) => {
      const h = (e.target as HTMLElement).closest<HTMLElement>('[data-sort]');
      if (!h) return;
      const key = h.dataset.sort as StatKey;
      // (a new column starts biggest first, names A to Z; the same one again turns round)
      this.sort = this.sort.key === key ? { key, dir: this.sort.dir === 1 ? -1 : 1 } : { key, dir: key === 'name' ? 1 : -1 };
      this.draw();
    });
    this.draw();
    this.ask();
    clearInterval(this.timer);
    this.timer = window.setInterval(() => this.ask(), REFRESH);
  }

  leave(): void {
    clearInterval(this.timer);
    this.body = null;
  }

  /** Figures from the server. */
  update(you: string, rows: PlayerStat[]): void {
    this.you = you;
    this.rows = rows;
    this.draw();
  }

  private draw(): void {
    const body = this.body;
    if (!body) return;
    if (!this.rows) { body.innerHTML = '<p class="sw-statnote">Counting…</p>'; return; }
    const rows = sortStats(this.rows, this.sort.key, this.sort.dir);
    const byPop = sortStats(this.rows, 'population', -1), rank = byPop.findIndex((r) => r.id === this.you) + 1;
    const head = (key: StatKey, label: string, title: string) => {
      const on = this.sort.key === key, dir = on ? (this.sort.dir === 1 ? 'ascending' : 'descending') : 'none';
      return `<th scope="col" aria-sort="${dir}"${on ? ' class="on"' : ''}><button type="button" data-sort="${key}" title="${esc(title)}. Sort by it.">${label}<i>${on ? (this.sort.dir === 1 ? '▲' : '▼') : ''}</i></button></th>`;
    };
    // (redrawn every few seconds: keep where the table was scrolled to)
    const wrap = body.querySelector<HTMLElement>('.sw-statwrap'), left = wrap?.scrollLeft ?? 0, top = body.scrollTop;
    body.innerHTML = `<p class="sw-statnote">${this.rows.length} player${this.rows.length === 1 ? '' : 's'}${rank ? ` · you're <b>#${rank}</b> by population` : ''}. Tap a heading to sort.</p>
      <div class="sw-statwrap"><table class="sw-stats">
        <thead><tr>${head('name', 'Player', 'Their name')}${COLUMNS.map((c) => head(c.key, c.label, c.title)).join('')}</tr></thead>
        <tbody>${rows.map((r) => `<tr${r.id === this.you ? ' class="me"' : ''}><th scope="row"><i class="sw-online${r.online ? ' on' : ''}" title="${r.online ? 'Here now' : 'Away'}"></i>${esc(r.name)}${r.id === this.you ? ' <small>(you)</small>' : r.guest ? ' <small>(guest)</small>' : ''}</th>${COLUMNS.map((c) => `<td>${cell(r, c.key)}</td>`).join('')}</tr>`).join('')}</tbody>
      </table></div>
      <p class="sw-statnote">A building counts for whoever placed it, or whoever zoned the street it grew on.</p>`;
    body.querySelector<HTMLElement>('.sw-statwrap')!.scrollLeft = left;
    body.scrollTop = top;
  }
}
