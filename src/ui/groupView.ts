import type { GroupInfo, ToServer } from '../online/protocol';
import type { SideSection } from './sideMenu';

/**
 * Friend groups, a page of the side menu (sideMenu.ts): friends who build together, each free to change what the others made
 * (server/groups.ts, online/shared.ts ownWork). In none: start one, or join one with a friend's invite code. In one: its name,
 * the code to pass on (with a copy button), who is in it and who is here now, and Leave; its owner can also remove someone and
 * make a new code. The server decides everything and answers with a `result` (shown as any other) and the group as it is now.
 */
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** As the server has them (server/groups.ts). */
const NAME_MAX = 24, CODE_LENGTH = 6;

export class GroupPage implements SideSection {
  readonly id = 'group';
  readonly title = 'Friend group';
  readonly icon = '<svg viewBox="0 0 24 24" class="line"><circle cx="9" cy="8" r="3.2"/><path d="M3 19.5c.6-3.3 3-5.2 6-5.2s5.4 1.9 6 5.2"/><circle cx="17" cy="9" r="2.5"/><path d="M16.5 14.2c2.4.1 4 1.7 4.5 4.3"/></svg>';
  private info: GroupInfo | null = null;
  private body: HTMLElement | null = null;
  /** A tap on Leave waits for a second one (or a member's ×, for the owner). */
  private confirming: string | null = null;

  constructor(private readonly d: { send(m: ToServer): void; me(): string; message(text: string, bad?: boolean): void }) {}

  get blurb(): string { return this.info ? `${this.info.name} · ${this.info.members.length} in it` : 'Build together: start a group or join a friend\'s'; }

  render(body: HTMLElement): void {
    this.body = body;
    this.confirming = null;
    body.addEventListener('click', (e) => this.click(e));
    body.addEventListener('submit', (e) => this.submit(e));
    this.draw();
    this.d.send({ type: 'group', act: 'ask' });
  }

  leave(): void { this.body = null; }

  /** The group from the server (null: in none). */
  update(g: GroupInfo | null): void {
    const changed = (g?.id ?? null) !== (this.info?.id ?? null);
    this.info = g;
    if (changed) this.confirming = null;
    // (a form being typed in stays as it is: only a page with a group on it is drawn again)
    if (this.body && (g || changed)) this.draw();
  }

  private submit(e: Event): void {
    const f = (e.target as HTMLElement).closest<HTMLFormElement>('form[data-g]');
    if (!f) return;
    e.preventDefault();
    const v = (f.elements.namedItem('v') as HTMLInputElement).value.trim();
    if (f.dataset.g === 'create') {
      if (!v) { this.d.message('Give your group a name.', true); return; }
      this.d.send({ type: 'group', act: 'create', name: v });
    } else {
      if (!v) { this.d.message('Type the invite code your friend gave you.', true); return; }
      this.d.send({ type: 'group', act: 'join', code: v });
    }
  }

  private click(e: Event): void {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-gact]');
    if (!b) return;
    const act = b.dataset.gact!;
    if (act === 'copy') { this.copy(); return; }
    if (act === 'code') { this.d.send({ type: 'group', act: 'code' }); return; }
    if (act === 'leave' || act === 'kick') {
      const key = act === 'kick' ? `kick:${b.dataset.id}` : 'leave';
      if (this.confirming !== key) { this.confirming = key; this.draw(); return; }
      this.confirming = null;
      this.d.send(act === 'kick' ? { type: 'group', act: 'kick', id: b.dataset.id } : { type: 'group', act: 'leave' });
      return;
    }
    if (act === 'cancel') { this.confirming = null; this.draw(); }
  }

  private copy(): void {
    const g = this.info;
    if (!g) return;
    const text = g.code, done = () => this.d.message(`Invite code ${g.code} copied. Send it to a friend: they join from this menu.`);
    const fallback = () => {
      // (no clipboard to write to, an http page or an old browser: the code is selected, for the player to copy)
      const el = this.body?.querySelector<HTMLElement>('.sw-gcode b');
      if (!el) return;
      const r = document.createRange();
      r.selectNodeContents(el);
      const s = window.getSelection();
      s?.removeAllRanges();
      s?.addRange(r);
      this.d.message(`Your invite code is ${g.code}: copy it and send it to a friend.`);
    };
    try { navigator.clipboard.writeText(text).then(done, fallback); } catch { fallback(); }
  }

  private draw(): void {
    const body = this.body;
    if (!body) return;
    const g = this.info;
    if (!g) {
      body.innerHTML = `<p class="sw-statnote">Friends in a group build together: each of you can bulldoze, change and build on what the others made, as on your own. What you build still says it's yours.</p>
        <form class="sw-gform" data-g="join" autocomplete="off">
          <label for="sw-gjoin">Join a friend's group</label>
          <div><input id="sw-gjoin" name="v" maxlength="${CODE_LENGTH + 4}" placeholder="Invite code" autocapitalize="characters" spellcheck="false" enterkeyhint="go"><button type="submit">Join</button></div>
        </form>
        <form class="sw-gform" data-g="create" autocomplete="off">
          <label for="sw-gname">Or start a group of your own</label>
          <div><input id="sw-gname" name="v" maxlength="${NAME_MAX}" placeholder="Group name" enterkeyhint="done"><button type="submit">Start</button></div>
        </form>
        <p class="sw-statnote">A player is in one group at a time, of up to 12.</p>`;
      return;
    }
    const me = this.d.me(), owner = g.owner === me, y = body.scrollTop;
    const here = g.members.filter((m) => m.online).length;
    const row = (m: GroupInfo['members'][number]) => {
      const kick = owner && m.id !== me
        ? this.confirming === `kick:${m.id}`
          ? `<span class="sw-gconfirm"><button type="button" data-gact="kick" data-id="${esc(m.id)}" class="sw-gdanger">Remove</button><button type="button" data-gact="cancel">Keep</button></span>`
          : `<button type="button" class="sw-gx" data-gact="kick" data-id="${esc(m.id)}" title="Remove ${esc(m.name)} from the group" aria-label="Remove ${esc(m.name)}"><svg viewBox="0 0 24 24" class="line"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`
        : '';
      return `<div class="sw-gmember${m.id === me ? ' me' : ''}">
          <i class="sw-gdot${m.online ? ' on' : ''}" title="${m.online ? 'Here now' : 'Away'}"></i>
          <span><b>${esc(m.name)}${m.id === me ? ' (you)' : ''}</b><small>${[m.id === g.owner ? 'Owner' : '', m.guest ? 'Guest' : '', m.online ? 'Here now' : 'Away'].filter(Boolean).join(' · ')}</small></span>
          ${kick}
        </div>`;
    };
    const leave = this.confirming === 'leave'
      ? `<div class="sw-gconfirm sw-gleave"><span>Leave ${esc(g.name)}?${owner && g.members.length > 1 ? ' It passes to whoever has been in it longest.' : ''}</span><button type="button" data-gact="leave" class="sw-gdanger">Leave</button><button type="button" data-gact="cancel">Stay</button></div>`
      : '<button type="button" class="sw-gbtn sw-gleave" data-gact="leave">Leave the group</button>';
    body.innerHTML = `<div class="sw-ghead"><b>${esc(g.name)}</b><small>${g.members.length} of ${g.max} · ${here} here now</small></div>
      <div class="sw-gcode"><span>Invite code</span><b>${esc(g.code)}</b><button type="button" class="sw-gbtn" data-gact="copy">Copy</button>${owner ? '<button type="button" class="sw-gbtn" data-gact="code" title="Make a new code: the old one stops working">New code</button>' : ''}</div>
      <p class="sw-statnote">Anyone with the code can join. Everyone in the group can bulldoze, change and build on what the others made.</p>
      <div class="sw-gmembers">${g.members.map(row).join('')}</div>
      ${leave}`;
    body.scrollTop = y;
  }
}
