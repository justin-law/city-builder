import type { Tools } from '../input/tools';
import { PHOTOS, photoUrl, type PhotoCamera, type PhotoMeta } from '../online/photos';
import type { ToServer } from '../online/protocol';
import type { View } from '../render/view';

/**
 * The shared world's Photos layer (online/photos.ts): the camera button takes a picture of the map as it is now
 * (or of the street, in Street View), and once posted it is pinned where it was taken, for everyone. The layer
 * starts off; with it on (Layers, or the ☰ menu), each photo is a round picture pin; pins close together on screen stand as
 * one with a count. Tapping one opens it: who took it and when, and "Go to this view", which puts the camera
 * back where it was, with the photo kept small in a corner so then and now can be compared. Tapping the picture in
 * the card shows it full screen (tap anywhere, ×, or Esc to close; ‹ › and the arrow keys step through a pin's photos).
 */

export interface PhotoDeps {
  view: View;
  tools: Tools;
  send(m: ToServer): void;
  /** Who is playing (their id). */
  me(): string;
  message(text: string, bad?: boolean): void;
  /** Close the shell's other panels (one open at a time). */
  closePanels(): void;
  /** A link to a camera (as the address bar holds it). */
  link(cam: PhotoCamera): string;
  /** The layer was turned on or off (the Layers menu and the ☰ menu redraw). */
  changed(): void;
  /** Street View: where the eye is while it is on (null when not), going back to a spot there, and leaving for the map. */
  street: { pose(): PhotoCamera['street'] | null; enter(s: NonNullable<PhotoCamera['street']>): boolean; exit(): void };
}

/** Pins closer than this on screen (px) stand as one. */
const CELL = 52;
/** At most this many pins on screen. */
const MAX_PINS = 120;
/** The player's own choice of on or off. (Not 'oml-photos': that was also saved as "on" by posting a photo or opening a link to one, so the layer stayed on for good.) */
export const STORE = 'oml-photos-choice';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const when = (t: number) => {
  const d = new Date(t), s = (Date.now() - t) / 1000;
  const ago = s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })} (${ago})`;
};
const ICON = {
  go: '<svg viewBox="0 0 24 24" class="line"><circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>',
  share: '<svg viewBox="0 0 24 24" class="line"><path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 13v7h14v-7"/></svg>',
  bin: '<svg viewBox="0 0 24 24" class="line"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  report: '<svg viewBox="0 0 24 24" class="line"><path d="M5 21V4h11l-2 4 2 4H5"/></svg>',
  save: '<svg viewBox="0 0 24 24" class="line"><path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 19h14"/></svg>',
  pin: '<svg viewBox="0 0 24 24" class="line"><path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/></svg>',
};
export const CAMERA_ICON = '<svg viewBox="0 0 24 24" class="line"><path d="M4 8h3l1.6-2.4h6.8L17 8h3v11H4z"/><circle cx="12" cy="13.2" r="3.6"/></svg>';

export class PhotoLayer {
  private photos = new Map<string, PhotoMeta>();
  private layer = document.createElement('div');
  private sheet = document.createElement('div');
  /** The photo full screen, over everything (tap the picture in the card). */
  private full = document.createElement('div');
  /** The photo kept small in a corner after "Go to this view". */
  private then = document.createElement('button');
  private pins = new Map<string, HTMLButtonElement>();
  /** Each pin on screen (by its newest photo's id) and the photos standing with it, newest first. */
  private groups = new Map<string, string[]>();
  /** The photos open in the viewer (a pin's group), and which one is showing. */
  private open: { ids: string[]; k: number } | null = null;
  /** A photo just taken, not yet posted. */
  private draft: { blob: Blob; url: string; w: number; h: number; cam: PhotoCamera } | null = null;
  /** A photo asked for by the address (?photo=id), opened once the photos arrive. */
  private wanted: string | null = null;
  private shown = false;
  private raf = 0;
  on = false;

  constructor(root: HTMLElement, private readonly d: PhotoDeps) {
    this.layer.className = 'sw-pins sw-ppins hidden';
    this.sheet.className = 'sw-card sw-photo hidden';
    this.sheet.setAttribute('role', 'dialog');
    this.full.className = 'sw-pfull hidden';
    this.full.setAttribute('role', 'dialog');
    this.full.setAttribute('aria-modal', 'true');
    this.full.setAttribute('aria-label', 'Photo, full screen');
    this.then.type = 'button';
    this.then.className = 'sw-pthen hidden';
    root.append(this.layer, this.sheet, this.then, this.full);
    try { this.on = localStorage.getItem(STORE) === 'on'; } catch { /* storage off */ }
    try { this.wanted = new URLSearchParams(location.search).get('photo'); } catch { /* no address */ }
    this.layer.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-ph]');
      const ids = b && this.groups.get(b.dataset.ph!);
      if (ids) this.show(ids, 0);
    });
    this.sheet.addEventListener('click', (e) => this.sheetClick(e));
    this.full.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-f]');
      if (b?.dataset.f === 'prev') this.step(-1);
      else if (b?.dataset.f === 'next') this.step(1);
      else this.closeFull(); // (the × or anywhere else, the picture too)
    });
    this.then.addEventListener('click', (e) => {
      const id = this.then.dataset.id;
      if ((e.target as HTMLElement).closest('[data-x]')) { this.then.classList.add('hidden'); return; }
      if (id && this.photos.has(id)) this.show([id], 0);
    });
    window.addEventListener('keydown', (e) => {
      if (this.sheet.classList.contains('hidden') || (e.target as HTMLElement)?.closest?.('input, textarea')) return;
      if (e.key === 'Escape') { if (this.isFull) this.closeFull(); else this.close(); }
      else if (this.open && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) this.step(e.key === 'ArrowLeft' ? -1 : 1);
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
    const loop = () => { this.frame(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }

  /** The player turned the layer on or off (remembered in this browser; it starts off until they choose). */
  set(on: boolean): void {
    this.on = on;
    try { localStorage.setItem(STORE, on ? 'on' : 'off'); } catch { /* storage off */ }
    if (!on) this.then.classList.add('hidden');
    this.d.changed();
  }

  /** Turn the layer on for this visit, to show a photo the player did not choose the layer for (not remembered). */
  private reveal(): void {
    if (this.on) return;
    this.on = true;
    this.d.changed();
  }

  get count(): number {
    return this.photos.size;
  }

  get isFull(): boolean {
    return !this.full.classList.contains('hidden');
  }

  get isOpen(): boolean {
    return !this.sheet.classList.contains('hidden');
  }

  /** The server's 'photos' message: all of them (on joining), or the ones posted and taken down since. */
  update(m: { all?: PhotoMeta[]; add?: PhotoMeta[]; remove?: string[] }): void {
    if (m.all) this.photos = new Map(m.all.map((p) => [p.id, p]));
    for (const p of m.add ?? []) this.photos.set(p.id, p);
    for (const id of m.remove ?? []) {
      this.photos.delete(id);
      if (this.then.dataset.id === id) this.then.classList.add('hidden');
    }
    if (this.open) {
      const ids = this.open.ids.filter((id) => this.photos.has(id));
      if (!ids.length) this.close(); else if (ids.length !== this.open.ids.length) this.show(ids, Math.min(this.open.k, ids.length - 1));
    }
    // (a shared link to a photo: open it, with the layer on for this visit)
    if (this.wanted && this.photos.has(this.wanted)) {
      const p = this.photos.get(this.wanted)!;
      this.wanted = null;
      this.reveal();
      this.show([p.id], 0);
    }
  }

  /** Each frame: the pins over the map, close ones standing as one. */
  private frame(): void {
    const show = this.on && this.photos.size > 0 && !this.d.view.street;
    if (show !== this.shown) { this.shown = show; this.layer.classList.toggle('hidden', !show); }
    if (!show) return;
    const v = this.d.view, w = window.innerWidth, h = window.innerHeight, reach = Math.max(600, v.zoom * 4);
    const cells = new Map<string, string[]>(), at = new Map<string, { x: number; y: number }>();
    const list = [...this.photos.values()].sort((a, b) => b.at - a.at);
    for (const p of list) {
      if (Math.abs(p.x - v.target.x) > reach || Math.abs(p.y - v.target.y) > reach) continue;
      const s = v.toScreen(p, 0);
      if (s.x < -30 || s.y < -30 || s.x > w + 30 || s.y > h + 30) continue;
      const key = `${Math.floor(s.x / CELL)},${Math.floor(s.y / CELL)}`, g = cells.get(key);
      if (g) { g.push(p.id); continue; }
      if (cells.size >= MAX_PINS) continue;
      cells.set(key, [p.id]);
      at.set(p.id, s);
    }
    this.groups = new Map([...cells.values()].map((ids) => [ids[0], ids]));
    const openId = this.open ? this.open.ids[this.open.k] : '';
    for (const [lead, ids] of this.groups) {
      let b = this.pins.get(lead);
      if (!b) {
        const p = this.photos.get(lead)!;
        b = document.createElement('button');
        b.type = 'button';
        b.className = 'sw-pin sw-ppin';
        b.dataset.ph = lead;
        b.innerHTML = `<span><img src="${photoUrl(lead)}" alt="" loading="lazy" decoding="async"></span><i></i>`;
        b.title = `Photo by ${p.name}${p.caption ? `: ${p.caption}` : ''}`;
        b.setAttribute('aria-label', b.title);
        this.layer.appendChild(b);
        this.pins.set(lead, b);
      }
      const s = at.get(lead)!, n = String(ids.length > 1 ? ids.length : '');
      b.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px)`;
      const i = b.querySelector('i')!;
      if (i.textContent !== n) i.textContent = n;
      b.classList.toggle('on', ids.includes(openId));
    }
    for (const [k, b] of this.pins) if (!this.groups.has(k)) { b.remove(); this.pins.delete(k); }
  }

  // ------------------------------------------------------------ the viewer

  /** Open these photos (a pin's), showing the k-th. */
  show(ids: string[], k: number): void {
    const p = this.photos.get(ids[k]);
    if (!p) return;
    if (!this.isOpen) this.d.closePanels();
    this.dropDraft();
    this.open = { ids, k };
    const mine = p.by === this.d.me(), n = ids.length;
    const ratio = p.w && p.h ? `${p.w} / ${p.h}` : '16 / 10';
    this.sheet.setAttribute('aria-label', 'Photo');
    this.sheet.innerHTML = `<div class="sw-grab"></div>
      <button type="button" class="sw-x" data-p="close" title="Close (Esc)" aria-label="Close">×</button>
      <h3>${p.caption ? esc(p.caption) : 'Photo'}</h3>
      <p class="sw-by">Taken by ${mine ? 'you' : `<b>${esc(p.name)}</b>`} · ${esc(when(p.at))}${n > 1 ? ` · ${k + 1} of ${n} here` : ''}</p>
      <div class="sw-pview" style="aspect-ratio:${ratio}">
        <img src="${photoUrl(p.id)}" alt="${esc(p.caption ?? `Photo by ${p.name}`)}" data-p="full" title="Full screen">
        ${n > 1 ? `<button type="button" class="sw-pstep" data-p="prev" aria-label="Newer photo" title="Newer (←)"${k === 0 ? ' disabled' : ''}>‹</button><button type="button" class="sw-pstep next" data-p="next" aria-label="Older photo" title="Older (→)"${k === n - 1 ? ' disabled' : ''}>›</button>` : ''}
      </div>
      <div class="sw-acts">
        <button type="button" data-p="go">${ICON.go}Go to this view</button>
        <button type="button" data-p="share">${ICON.share}Share</button>
        ${mine ? `<button type="button" data-p="delete" class="sw-danger">${ICON.bin}Take down</button>` : `<button type="button" data-p="report" class="sw-report">${ICON.report}Report</button>`}
      </div>`;
    this.sheet.classList.remove('hidden');
    document.getElementById('sw')?.classList.add('card-open');
    if (this.isFull) this.fullscreen();
  }

  /** Show the card's picture full screen (the open photo, or the one just taken), with ‹ › for a pin's others. */
  private fullscreen(): void {
    const img = this.sheet.querySelector<HTMLImageElement>('.sw-pview img');
    if (!img) return;
    const o = this.open, n = o ? o.ids.length : 1, k = o ? o.k : 0;
    this.full.innerHTML = `<img src="${img.src}" alt="${esc(img.alt)}">
      <button type="button" class="sw-pfx" data-f="close" title="Close (Esc)" aria-label="Close full screen">×</button>
      ${n > 1 ? `<button type="button" class="sw-pstep" data-f="prev" aria-label="Newer photo" title="Newer (←)"${k === 0 ? ' disabled' : ''}>‹</button><button type="button" class="sw-pstep next" data-f="next" aria-label="Older photo" title="Older (→)"${k === n - 1 ? ' disabled' : ''}>›</button><span class="sw-pfn">${k + 1} of ${n}</span>` : ''}`;
    this.full.classList.remove('hidden');
    this.full.querySelector<HTMLElement>('[data-f="close"]')?.focus({ preventScroll: true });
  }

  private closeFull(): void {
    this.full.classList.add('hidden');
    this.full.innerHTML = '';
  }

  private step(by: number): void {
    const o = this.open;
    if (!o) return;
    const k = Math.max(0, Math.min(o.ids.length - 1, o.k + by));
    if (k !== o.k) this.show(o.ids, k);
  }

  close(): void {
    this.closeFull();
    this.open = null;
    this.dropDraft();
    this.sheet.classList.add('hidden');
    document.getElementById('sw')?.classList.remove('card-open');
  }

  /** Put the camera where the photo was taken (Street View, if it was taken there and there is one). */
  goTo(cam: PhotoCamera): void {
    if (cam.street && this.d.street.enter(cam.street)) return;
    this.d.street.exit();
    const v = this.d.view;
    v.target = { x: cam.x, y: cam.y };
    v.zoom = cam.zoom;
    v.yaw = cam.yaw;
    v.pitch = Math.max(0.2, Math.min(v.pitchMax, cam.pitch));
    v.updateCamera();
    v.invalidate();
    this.d.tools.refresh();
  }

  private sheetClick(e: Event): void {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-p]');
    if (!b) return;
    const p = this.open ? this.photos.get(this.open.ids[this.open.k]) : undefined;
    switch (b.dataset.p) {
      case 'close': this.close(); break;
      case 'full': this.fullscreen(); break;
      case 'prev': this.step(-1); break;
      case 'next': this.step(1); break;
      case 'go': {
        if (!p) break;
        this.close();
        this.goTo(p.cam);
        // (the photo stays small in a corner: then, against the map now)
        this.then.dataset.id = p.id;
        this.then.innerHTML = `<img src="${photoUrl(p.id)}" alt=""><span><b>Then</b><small>${esc(new Date(p.at).toLocaleDateString([], { day: 'numeric', month: 'short' }))}</small></span><i data-x title="Hide" aria-label="Hide">×</i>`;
        this.then.title = 'The photo, as it was then: tap to open it';
        this.then.classList.remove('hidden');
        break;
      }
      case 'share': {
        if (!p) break;
        const url = `${location.origin}${this.d.link(p.cam)}?photo=${p.id}`;
        if (navigator.share && matchMedia('(pointer: coarse)').matches) navigator.share({ title: p.caption ?? 'A photo from One More Lane', url }).catch(() => {});
        else navigator.clipboard?.writeText(url).then(() => this.d.message('Link copied: it opens this photo and its view.'), () => prompt('Copy this link:', url));
        break;
      }
      case 'delete': {
        if (!p || this.sheet.querySelector('.sw-confirm')) break;
        this.sheet.querySelector('.sw-acts')!.insertAdjacentHTML('afterend', `<div class="sw-confirm"><p><b>Take this photo down?</b> It goes from the map for everyone.</p>
          <div class="sw-acts"><button type="button" data-p="keep">Keep it</button><button type="button" data-p="deleted" class="sw-yes">Take down</button></div></div>`);
        break;
      }
      case 'keep': this.sheet.querySelector('.sw-confirm')?.remove(); break;
      case 'deleted': if (p) this.d.send({ type: 'photoDelete', id: p.id }); break;
      case 'report': {
        if (!p || this.sheet.querySelector('.sw-confirm')) break;
        this.sheet.querySelector('.sw-acts')!.insertAdjacentHTML('afterend', `<div class="sw-confirm"><p><b>Report this photo to City Hall?</b> For hate, slurs, harassment or anything else that breaks the rules.</p>
          <div class="sw-acts"><button type="button" data-p="keep">Cancel</button><button type="button" data-p="reported" class="sw-yes">Report</button></div></div>`);
        break;
      }
      case 'reported': if (p) { this.d.send({ type: 'report', x: p.x, y: p.y, note: '', photo: p.id }); this.sheet.querySelector('.sw-confirm')?.remove(); } break;
      case 'post': this.post(); break;
      case 'save': this.saveDraft(); break;
    }
  }

  // ------------------------------------------------------------ taking a photo

  /** The camera button: a picture of the map as it is now, to post (or keep). */
  async take(): Promise<void> {
    const v = this.d.view, gl = v.renderer.domElement;
    // (drawn and copied at once: the 3D canvas keeps no picture once the frame is shown, and the buttons over the map are not on it)
    v.frame(true);
    const k = Math.min(1, PHOTOS.maxSide / Math.max(gl.width, gl.height, 1));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(gl.width * k));
    c.height = Math.max(1, Math.round(gl.height * k));
    c.getContext('2d')!.drawImage(gl, 0, 0, c.width, c.height);
    const street = this.d.street.pose();
    const cam: PhotoCamera = { x: Math.round(street?.x ?? v.target.x), y: Math.round(street?.y ?? v.target.y), zoom: street ? 180 : Math.round(v.zoom), yaw: +v.yaw.toFixed(4), pitch: +v.pitch.toFixed(4), ...(street ? { street } : {}) };
    const jpeg = (q: number) => new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', q));
    let blob = await jpeg(0.85);
    for (const q of [0.7, 0.55]) if (blob && blob.size > PHOTOS.maxBytes * 0.95) blob = await jpeg(q);
    if (!blob || blob.size > PHOTOS.maxBytes) { this.d.message('That picture could not be made here.', true); return; }
    this.d.closePanels();
    this.open = null;
    this.dropDraft();
    this.draft = { blob, url: URL.createObjectURL(blob), w: c.width, h: c.height, cam };
    this.sheet.setAttribute('aria-label', 'New photo');
    this.sheet.innerHTML = `<div class="sw-grab"></div>
      <button type="button" class="sw-x" data-p="close" title="Close (Esc)" aria-label="Close">×</button>
      <h3>New photo</h3>
      <div class="sw-pview" style="aspect-ratio:${c.width} / ${c.height}"><img src="${this.draft.url}" alt="The photo just taken" data-p="full" title="Full screen"></div>
      <form class="sw-renameform sw-pform"><div><input name="caption" maxlength="${PHOTOS.captionMax}" placeholder="Add a caption (optional)" autocomplete="off" enterkeyhint="done" aria-label="Caption"></div></form>
      <div class="sw-acts">
        <button type="button" data-p="post" class="sw-pprimary">${ICON.pin}Pin it on the map</button>
        <button type="button" data-p="save">${ICON.save}Save to device</button>
      </div>
      <p class="sw-pnote">Everyone sees the photos you pin, where you took them, on the Photos layer. You can take yours down later.</p>`;
    const input = this.sheet.querySelector<HTMLInputElement>('input')!;
    input.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Escape') { if (this.isFull) this.closeFull(); else this.close(); } });
    this.sheet.querySelector('form')!.addEventListener('submit', (ev) => { ev.preventDefault(); this.post(); });
    this.sheet.classList.remove('hidden');
    document.getElementById('sw')?.classList.add('card-open');
  }

  private post(): void {
    const dr = this.draft;
    if (!dr) return;
    const caption = this.sheet.querySelector<HTMLInputElement>('input')?.value.trim() ?? '';
    const r = new FileReader();
    r.onload = () => {
      const jpg = String(r.result).replace(/^data:[^,]*,/, '');
      this.d.send({ type: 'photo', jpg, w: dr.w, h: dr.h, cam: dr.cam, ...(caption ? { caption } : {}) });
      // (the layer on for this visit, so the player sees their pin go up)
      this.reveal();
    };
    r.readAsDataURL(dr.blob);
    this.close();
  }

  /** Keep the photo on this device: the share sheet on a phone, a download elsewhere. */
  private saveDraft(): void {
    const dr = this.draft;
    if (!dr) return;
    const name = `one-more-lane ${dr.cam.x},${dr.cam.y} ${new Date().toISOString().slice(0, 10)}.jpg`, file = new File([dr.blob], name, { type: 'image/jpeg' });
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) { navigator.share({ files: [file] }).catch(() => {}); return; }
    const a = document.createElement('a');
    a.href = dr.url;
    a.download = name;
    a.click();
  }

  private dropDraft(): void {
    if (this.draft) URL.revokeObjectURL(this.draft.url);
    this.draft = null;
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.dropDraft();
    this.layer.remove();
    this.sheet.remove();
    this.then.remove();
    this.full.remove();
  }
}
