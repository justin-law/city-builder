/**
 * The Feedback tab on the right edge of the shared world: a bug, an idea or anything else, sent to the server (POST
 * /api/feedback, server/feedback.ts) with where the player was, what they play on and, if they leave it ticked, a
 * screenshot of the map as it was when they opened the form. Read in City Hall's Feedback section.
 *
 * It costs nothing a frame: a button and, while open, a panel. The screenshot is drawn once, when the form opens.
 */
import type { View } from '../render/view';

/** The longest description (the server's FEEDBACK.textMax). */
const TEXT_MAX = 2000;
/** The screenshot's longest side, and the most it may weigh (the server takes up to 700 KB). */
const SHOT_SIDE = 1280, SHOT_BYTES = 650_000;

export interface FeedbackDeps {
  api: string;
  token: string;
  view: View;
  /** The city the player is in (a shard's id), if any. */
  city: () => string | undefined;
  /** The address of the view now (a /@... link into the game). */
  link: () => string;
  /** The frame rate as last shown. */
  perf: () => { fps: number; slowMs: number } | null;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export class FeedbackTab {
  readonly tab: HTMLButtonElement;
  readonly panel: HTMLDivElement;
  private shot: { blob: Blob; url: string } | null = null;
  private sending = false;

  constructor(private readonly d: FeedbackDeps) {
    this.tab = document.createElement('button');
    this.tab.type = 'button';
    this.tab.id = 'fb-tab';
    this.tab.title = 'Found a bug, or have an idea? Tell the developer';
    this.tab.innerHTML = '<svg viewBox="0 0 24 24" class="line" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/><path d="M12 8v3.5M12 13.6v.1"/></svg><span>Feedback</span>';
    this.tab.addEventListener('click', () => (this.isOpen ? this.close() : void this.open()));
    this.panel = document.createElement('div');
    this.panel.id = 'fb-panel';
    this.panel.className = 'hidden';
    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-label', 'Send feedback');
    document.body.append(this.tab, this.panel);
    // (typing in the form is not playing: no game keys, and Escape closes it)
    this.panel.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') this.close(); });
    this.panel.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.panel.addEventListener('wheel', (e) => e.stopPropagation());
  }

  get isOpen(): boolean {
    return !this.panel.classList.contains('hidden');
  }

  async open(): Promise<void> {
    if (this.isOpen) return;
    this.dropShot();
    this.shot = await this.takeShot();
    this.panel.innerHTML = `<button type="button" class="fb-x" title="Close (Esc)" aria-label="Close">×</button>
      <h3>Send feedback</h3>
      <p class="fb-sub">Something broken, confusing or missing? It goes straight to the developer, with where you are on the map.</p>
      <form autocomplete="off">
        <div class="fb-kinds" role="radiogroup" aria-label="What kind">
          <label><input type="radio" name="kind" value="bug" checked><span>Bug</span></label>
          <label><input type="radio" name="kind" value="idea"><span>Idea</span></label>
          <label><input type="radio" name="kind" value="other"><span>Other</span></label>
        </div>
        <textarea name="text" maxlength="${TEXT_MAX}" rows="5" placeholder="What happened, and what did you expect? Steps to make it happen again help a lot." aria-label="Your feedback" required></textarea>
        ${this.shot ? `<label class="fb-shot"><input type="checkbox" name="shot" checked><img src="${this.shot.url}" alt="A screenshot of the map now"><span>Include this screenshot</span></label>` : ''}
        <p class="fb-err" hidden></p>
        <div class="fb-acts"><button type="button" class="fb-cancel">Cancel</button><button type="submit" class="fb-send">Send</button></div>
      </form>`;
    this.panel.querySelector('.fb-x')!.addEventListener('click', () => this.close());
    this.panel.querySelector('.fb-cancel')!.addEventListener('click', () => this.close());
    this.panel.querySelector('form')!.addEventListener('submit', (e) => { e.preventDefault(); void this.send(); });
    this.panel.classList.remove('hidden');
    this.tab.classList.add('on');
    this.panel.querySelector('textarea')!.focus();
  }

  close(): void {
    this.panel.classList.add('hidden');
    this.tab.classList.remove('on');
    this.panel.innerHTML = '';
    this.dropShot();
  }

  /** The map as it is now, as a JPEG small enough to send (the buttons over the map are not on it). */
  private async takeShot(): Promise<{ blob: Blob; url: string } | null> {
    try {
      const v = this.d.view, gl = v.renderer.domElement;
      // (drawn and copied at once: the 3D canvas keeps no picture once the frame is shown)
      v.frame(true);
      const k = Math.min(1, SHOT_SIDE / Math.max(gl.width, gl.height, 1));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(gl.width * k));
      c.height = Math.max(1, Math.round(gl.height * k));
      c.getContext('2d')!.drawImage(gl, 0, 0, c.width, c.height);
      const jpeg = (q: number) => new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', q));
      let blob = await jpeg(0.75);
      for (const q of [0.6, 0.45]) if (blob && blob.size > SHOT_BYTES) blob = await jpeg(q);
      return blob && blob.size <= SHOT_BYTES ? { blob, url: URL.createObjectURL(blob) } : null;
    } catch { return null; }
  }

  private dropShot(): void {
    if (this.shot) URL.revokeObjectURL(this.shot.url);
    this.shot = null;
  }

  private async send(): Promise<void> {
    if (this.sending) return;
    const form = this.panel.querySelector('form')!, err = this.panel.querySelector<HTMLElement>('.fb-err')!, btn = this.panel.querySelector<HTMLButtonElement>('.fb-send')!;
    const data = new FormData(form), text = String(data.get('text') ?? '').trim();
    if (text.length < 3) { err.textContent = 'Say a little about what happened.'; err.hidden = false; return; }
    this.sending = true;
    btn.disabled = true;
    btn.textContent = 'Sending…';
    err.hidden = true;
    try {
      const v = this.d.view, st = v.street, perf = this.d.perf();
      const shot = this.shot && data.get('shot') ? await blobBase64(this.shot.blob) : undefined;
      const body = {
        token: this.d.token, kind: String(data.get('kind') ?? 'bug'), text,
        city: this.d.city(), link: this.d.link(),
        where: st ? { x: st.x, y: st.y, zoom: v.zoom, street: true } : { x: v.target.x, y: v.target.y, zoom: v.zoom },
        build: (() => { try { return new URL(import.meta.url).pathname.split('/').pop() ?? ''; } catch { return ''; } })(),
        ua: navigator.userAgent, screen: `${innerWidth}x${innerHeight} @${Math.round((devicePixelRatio || 1) * 100) / 100}x${matchMedia('(pointer: coarse)').matches ? ' touch' : ''}`,
        graphics: v.graphics,
        ...(perf ? { fps: Math.round(perf.fps * 10) / 10, slowMs: Math.round(perf.slowMs) } : {}),
        ...(shot ? { shot } : {}),
      };
      // (plain text: no preflight, from wherever the page was served)
      const r = await (await fetch(`${this.d.api}/api/feedback`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) })).json() as { ok: boolean; text?: string };
      if (!r.ok) throw new Error(r.text ?? 'That did not go through.');
      this.panel.innerHTML = `<button type="button" class="fb-x" title="Close" aria-label="Close">×</button><h3>Thank you!</h3><p class="fb-sub">${esc(r.text ?? 'Your feedback was sent.')}</p><div class="fb-acts"><button type="button" class="fb-send">Close</button></div>`;
      for (const b of this.panel.querySelectorAll('button')) b.addEventListener('click', () => this.close());
      this.dropShot();
    } catch (e) {
      err.textContent = e instanceof Error && e.message !== 'Failed to fetch' ? e.message : 'The server did not answer. Try again in a moment.';
      err.hidden = false;
      btn.disabled = false;
      btn.textContent = 'Send';
    } finally { this.sending = false; }
  }
}

function blobBase64(b: Blob): Promise<string> {
  return new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => no(r.error);
    r.readAsDataURL(b);
  });
}
