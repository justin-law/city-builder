import type { World } from '../world/world';

/**
 * The tutorial: a card of steps, one at a time. Each step says what to do,
 * points at the button to press (a pulsing ring), and is ticked off when the
 * world shows it has been done, so the player learns by doing the real thing
 * with the real tools. It ends with a few cards about playing online, which
 * has rules a town on its own does not (land, money, influence).
 */
interface Seen { streets: number; homes: number; zones: Set<string>; signals: number; routes: number; ramps: number; x: number; y: number; zoom: number }
interface Step {
  title: string;
  /** What to do, in a sentence or two (HTML). */
  text: string;
  /** The same for a touchscreen, where it differs beyond "click" becoming "tap". */
  touch?: string;
  /** Buttons to point at: the first of these selectors that is on screen is ringed ("phone:" ones only on a phone). */
  spots?: string[];
  /** Done? `now` is the world as it is, `was` as it was when the step began. Info cards have none (they wait for Next). */
  done?: (now: Seen, was: Seen) => boolean;
}

const tray = (sec: string) => `#tray .sec.on[data-sec="${sec}"]`;
/** A phone-sized screen (its own layout), and a touchscreen (fingers, not a mouse and keys). */
const phone = () => window.matchMedia('(max-width: 720px)').matches;
const touch = () => phone() || window.matchMedia('(pointer: coarse)').matches;
const STEPS: Step[] = [
  { title: 'Look around', text: 'Drag the map to move. Scroll (or pinch) to zoom. <b>Q</b> and <b>E</b> turn the view.',
    touch: 'Drag the map with one finger to move it, and pinch to zoom. The <b>compass</b> button on the right holds the buttons that turn and zoom the view.',
    spots: ['phone:#camToggle'],
    done: (n, w) => Math.hypot(n.x - w.x, n.y - w.y) > 50 || Math.abs(n.zoom / w.zoom - 1) > 0.12 },
  { title: 'Draw a street', text: 'Open <b>Roads</b> and pick <b>Street</b>. Press on the avenue, drag a couple of hundred metres away, and let go. While drawing, drag with the right button (or use WASD) to move the map; a right-click or Esc puts the tool down.',
    touch: 'Open <b>Roads</b> and pick <b>Street</b>. Put a finger on the avenue, drag a couple of hundred metres away, and lift it. <b>Cancel</b> puts the tool down. (With a tool in hand, two fingers move the map.)',
    spots: [`${tray('roads')} [data-road="street"]`, '#dock [data-cat="roads"]'], done: (n, w) => n.streets > w.streets },
  { title: 'Zone it for homes', text: 'You do not place houses: you zone land and people build. Open <b>Zones</b>, pick <b>Low density</b>, and drag along your street.',
    spots: [`${tray('zones')} [data-zone="res-low"]`, '#dock [data-cat="zones"]'], done: (n) => n.zones.has('res-low') },
  { title: 'Let the town grow', text: 'Homes take a few game hours to arrive, so press the <b>fastest</b> speed button (the last one beside the clock) and watch. They come while there are jobs to drive to: the <b>R</b> bar in the demand meter shows how keen people are to move in.',
    touch: 'Homes take a few game hours to arrive, so tap the <b>speed</b> button beside the clock and pick the <b>fastest</b> (the last one). They come while there are jobs to drive to: the <b>R</b> bar in the demand meter shows how keen people are to move in.',
    spots: ['[data-speed="32"]:not(.on)', 'phone:#topbar .time:not(.open) [data-speed].on:not([data-speed="32"])', '#demand'], done: (n, w) => n.homes >= w.homes + 3 },
  { title: 'Zone some shops', text: 'Put the clock back to normal speed if you like. Residents want somewhere to spend money: pick <b>Corner shops</b> (low-density commercial) in Zones and drag along the avenue. (One stroke zones about 200 m; keep dragging for more.) Empty frontage is best: if you rezone where homes already stand, they stay until developers buy them out for shops.',
    spots: [`${tray('zones')} [data-zone="com-low"]`, '#dock [data-cat="zones"]'], done: (n) => n.zones.has('com-low') || n.zones.has('com-med') || n.zones.has('com-high') },
  { title: 'Control a junction', text: 'Where your street meets the avenue, cars take turns as best they can. Open <b>Junctions</b>, pick <b>Traffic lights</b>, and click that crossing.',
    spots: [`${tray('junctions')} [data-tool="signal"]`, '#dock [data-cat="junctions"]'], done: (n, w) => n.signals > w.signals },
  { title: 'Run a bus', text: 'Open <b>Transit</b> and pick <b>Bus route</b>. Click three or four stops along your roads, then the first stop again to close the loop.',
    spots: [`${tray('transit')} [data-tool="busRoute"]`, '#dock [data-cat="transit"]'], done: (n, w) => n.routes > w.routes },
  { title: 'Connect the highway', text: 'The highway passes over the avenue without touching it. In <b>Roads</b> pick <b>Connect</b>, click the highway, click the avenue, then press <b>Build</b>.',
    spots: ['#ixBuild:not(.hidden)', `${tray('roads')} [data-tool="connect"]`, '#dock [data-cat="roads"]'], done: (n, w) => n.ramps > w.ramps },
  { title: 'Online: your land', text: 'Online, everyone builds in one shared region around a downtown. You start by claiming a <b>plot</b> (500 m square) with the <b>Land</b> button; your first is free. You may only build on plots you hold. Click a plot of your own twice with the same button to give it up.' },
  { title: 'Online: money and influence', text: 'Each mayor has a treasury: taxes come in from the buildings on your plots, and roads and buses cost upkeep. <b>Influence</b> trickles in while you are online; it buys more plots, and lets you draw a road across land nobody holds (3 per 100 m) to link towns up.' },
  { title: 'Online: sharing the region', text: 'Downtown and the <b>shared roads</b> (the long avenues, and in the region the highway, that the map starts with) belong to nobody: nobody can remove them, their upkeep is free, and your traffic uses them like everyone else\'s. Any plot a shared road runs along may be claimed, even far from your land, and your first plot has to be one of them. Roads players build, avenues and highways included, are never shared. Your town keeps earning for 15 minutes after you leave, then waits for you. Residents send requests, and growing through the town tiers pays rewards.' },
];

export class Tutorial {
  private el = document.getElementById('tutorial')!;
  private at = 0;
  private was: Seen;
  private ringed: Element | null = null;

  constructor(private world: World, private view: { target: { x: number; y: number }; zoom: number }) {
    this.was = this.see();
    this.el.classList.remove('hidden');
    this.el.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-next]')) this.next();
      if (t.closest('[data-online]')) location.search = '?mode=online';
      if (t.closest('[data-end]')) this.finish();
    });
    this.draw();
    // (the camera is still being put in place as the game starts: take stock once it has settled)
    setTimeout(() => { this.was = this.see(); setInterval(() => this.tick(), 300); }, 1200);
  }

  private see(): Seen {
    const w = this.world, zones = new Set<string>();
    let streets = 0, signals = 0, ramps = 0, homes = 0;
    for (const s of w.net.segs.values()) {
      if (s.type === 'street') streets++;
      if (s.type === 'ramp') ramps++;
      if (s.type === 'ring') signals++;
      if (s.zones?.l) zones.add(s.zones.l);
      if (s.zones?.r) zones.add(s.zones.r);
    }
    for (const n of w.net.nodes.values()) if (n.control === 'signal' || n.control === 'priority' || n.control === 'yield') signals++;
    for (const b of w.buildings.values()) if (b.households > 0) homes++;
    return { streets, homes, zones, signals, routes: w.routes.length, ramps, x: this.view.target.x, y: this.view.target.y, zoom: this.view.zoom };
  }

  private tick(): void {
    const step = STEPS[this.at];
    if (!step) return;
    if (step.done?.(this.see(), this.was)) { this.next(true); return; }
    // Point at the first of the step's buttons that can be seen.
    const spot = (step.spots ?? []).filter((q) => phone() || !q.startsWith('phone:')).map((q) => document.querySelector(q.replace(/^phone:/, ''))).find((e) => e && (e as HTMLElement).getClientRects().length) ?? null;
    if (spot !== this.ringed) {
      this.ringed?.classList.remove('tut-ring');
      spot?.classList.add('tut-ring');
      this.ringed = spot;
      // (a row of tiles scrolls sideways on a phone: bring the one meant into view)
      if (spot?.closest('#tray, #dock')) spot.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    }
  }

  private next(earned = false): void {
    this.ringed?.classList.remove('tut-ring');
    this.ringed = null;
    this.at++;
    this.was = this.see();
    this.draw(earned);
  }

  private finish(): void {
    this.ringed?.classList.remove('tut-ring');
    this.at = STEPS.length + 1;
    this.el.classList.add('hidden');
  }

  private draw(earned = false): void {
    const step = STEPS[this.at], n = STEPS.length;
    if (!step) {
      this.el.innerHTML = `<h4>Tutorial</h4><div class="head"><b>That is the game</b></div>
        <p>Keep building here for as long as you like (money is unlimited in this town), or take what you know to the shared region.</p>
        <div class="acts"><button data-online class="on">Play online</button><button data-end>Keep playing here</button></div>`;
      return;
    }
    this.el.innerHTML = `<h4>Tutorial · ${this.at + 1} of ${n}</h4>
      <div class="bar"><i style="width:${(this.at / n) * 100}%"></i></div>
      ${earned ? '<div class="tick">Done. Next:</div>' : ''}
      <div class="head"><b>${step.title}</b></div><p>${touch() ? step.touch ?? step.text.replace(/\bClick\b/g, 'Tap').replace(/\bclick\b/g, 'tap') : step.text}</p>
      <div class="acts">${step.done ? '<button data-next>Skip</button>' : '<button data-next class="on">Next</button>'}<button data-end>Close</button></div>`;
  }
}
