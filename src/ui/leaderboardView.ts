import { boardList, type Board, type BoardRow, type BoardSort } from '../world/leaderboard';
import type { SideSection } from './sideMenu';

/**
 * The leaderboard, a page of the side menu (sideMenu.ts), and what the trophy on the globe opens: the shared world's
 * towns ranked by people or by size (built-up land), the player's own lit up, and theirs further down after the top
 * ones. The server ranks them (world/leaderboard.ts): the page asks when it opens and now and then while it stays
 * open. A row goes to that town, from the map or the globe.
 */
/** How often the open page asks for fresh figures (ms): a town's figures change with the census, once a game day at most. */
const REFRESH = 15000;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (n: number) => Math.round(n).toLocaleString();
const area = (km2: number) => (km2 <= 0 ? '–' : km2 < 10 ? `${km2.toFixed(2)} km²` : `${km2.toFixed(km2 < 100 ? 1 : 0)} km²`);

export class LeaderboardPage implements SideSection {
  readonly id = 'board';
  readonly title = 'Leaderboard';
  readonly blurb = 'The biggest towns, by people or by size';
  readonly icon = '<svg viewBox="0 0 24 24" class="line"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3"/></svg>';
  private board: Board | null = null;
  private sort: BoardSort = 'people';
  private body: HTMLElement | null = null;
  private timer = 0;

  /** `ask`: send the server a request for the board (it comes back through update). `go`: take the player to a town. */
  constructor(private readonly ask: () => void, private readonly go: (id: string) => void) {}

  render(body: HTMLElement): void {
    this.body = body;
    body.addEventListener('click', (e) => {
      const t = e.target as HTMLElement, s = t.closest<HTMLElement>('[data-bsort]'), r = t.closest<HTMLElement>('[data-town]');
      if (s) { this.sort = s.dataset.bsort as BoardSort; this.draw(); body.scrollTop = 0; }
      else if (r) this.go(r.dataset.town!);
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

  /** The board from the server. */
  update(board: Board): void {
    this.board = board;
    this.draw();
  }

  private draw(): void {
    const body = this.body;
    if (!body) return;
    const tab = (k: BoardSort, label: string) => `<button type="button" data-bsort="${k}" aria-pressed="${this.sort === k}">${label}</button>`;
    const tabs = `<div class="sw-boardtabs" role="group" aria-label="Rank by">${tab('people', 'Population')}${tab('km2', 'Size')}</div>`;
    const b = this.board;
    if (!b) { body.innerHTML = `${tabs}<p class="sw-statnote">Counting…</p>`; return; }
    if (!b.rows.length) { body.innerHTML = `${tabs}<p class="sw-statnote">No town has anyone living in it yet. Name a place where you build, and it joins the board as it grows.</p>`; return; }
    const { top, mine } = boardList(b.rows, this.sort), people = this.sort === 'people';
    const row = (r: BoardRow) => `<button type="button" class="sw-boardrow${r.mine ? ' me' : ''}" data-town="${esc(r.id)}" title="Go to ${esc(r.name)}">
        <span class="sw-boardrank">${people ? r.rp : r.rk}</span>
        <span class="sw-boardname"><b>${esc(r.name)}</b><small>${r.mine ? 'Yours' : `by ${esc(r.by)}`}</small></span>
        <span class="sw-boardfig"><b>${people ? num(r.people) : area(r.km2)}</b><small>${people ? area(r.km2) : `${num(r.people)} people`}</small></span>
      </button>`;
    const best = [...top, ...mine].find((r) => r.mine);
    const you = best ? ` · your best, ${esc(best.name)}, is <b>#${people ? best.rp : best.rk}</b>` : '';
    const y = body.scrollTop;
    body.innerHTML = `${tabs}<p class="sw-statnote">${b.towns.toLocaleString()} town${b.towns === 1 ? '' : 's'} ranked by ${people ? 'people' : 'built-up land'}${you}. Tap one to go there.</p>
      <div class="sw-board">${top.map(row).join('')}${mine.length ? `<p class="sw-boardgap">Yours further down</p>${mine.map(row).join('')}` : ''}</div>
      <p class="sw-statnote">Size is the land a town has built on, its neighbourhoods' too. Figures come from each town's last count, about once a game day.</p>`;
    body.scrollTop = y;
  }
}
