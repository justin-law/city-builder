import type { Tools } from '../input/tools';
import { RoadNetwork } from '../net/network';
import type { CarMesh } from '../render/carMesh';
import type { SignalMesh } from '../render/signalMesh';
import type { View } from '../render/view';
import type { Hud } from '../ui/hud';
import { Plots } from '../world/plots';
import type { World } from '../world/world';
import { Connection, Fleet } from './client';
import { VEHICLE_FLOATS, type FromServer, type PlayerInfo } from './protocol';

/** What the game hands over when it joins a shared region. */
export interface Game {
  world: World;
  view: View;
  hud: Hud;
  tools: Tools;
  signals: SignalMesh;
  /** The meshes for cars, trucks and buses, in that order. */
  fleets: [CarMesh, CarMesh, CarMesh];
  params: URLSearchParams;
  /** The loading screen's body, for saying what is wrong while joining. */
  bootBody: HTMLElement;
  /** New road speeds and volumes are in the HUD: recolour the traffic view if it is showing. */
  trafficChanged(): void;
  /** Has the game left the loading screen? */
  booted(): boolean;
  /** Apply a change to the world without demolition effects (the city appearing on arrival). */
  quietly(apply: () => void): void;
}

const stored = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const keep = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

/**
 * Online play: the world lives on a server. This browser draws what the server
 * sends and turns the player's clicks into commands for it; it runs no
 * simulation of its own. Resolves once the region has arrived.
 */
export function joinRegion(g: Game): Promise<void> {
  const { world, view, hud, tools, signals } = g;
  // Who we are: a random id kept in this browser, and a name. (Accounts are planned: see docs/ROADMAP.md, M1.)
  const id = stored('oml-id') ?? crypto.randomUUID();
  keep('oml-id', id);
  const name = (g.params.get('name') ?? stored('oml-name') ?? window.prompt('Your name, Mayor?', '') ?? '').trim().slice(0, 24) || 'Mayor';
  keep('oml-name', name);
  // The server also serves the game, so by default it is wherever this page came from (in development: port 8787).
  const url = g.params.get('server') ?? (location.port === '5181' ? `ws://${location.hostname}:8787` : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
  const fleets = [new Fleet(), new Fleet(), new Fleet()];
  let players: PlayerInfo[] = [], wasOk = false;
  world.economy.unlimited = true; // money isn't counted online yet
  document.body.classList.add('online');

  return new Promise((ready) => {
    const onMessage = (m: FromServer) => {
      if (m.type === 'world') {
        const arrive = () => {
          if (m.full) world.buildings.clear();
          world.net = RoadNetwork.fromSnapshot(m.net);
          world.net.version = m.netVersion;
          for (const gone of m.remove) world.buildings.delete(gone);
          for (const b of m.add) world.buildings.set(b.id, b);
          (world.plots ??= new Plots()).load(m.plots);
          world.plots.as(id);
          world.commit();
        };
        if (m.full) g.quietly(arrive); else arrive();
        world.living.survey(new Map());
        hud.setJunctions({ nodes: Int32Array.from(m.junctions.nodes), control: Uint8Array.from(m.junctions.control), heads: Float32Array.from(m.junctions.heads) });
        signals.setHeads(Float32Array.from(m.junctions.heads));
        ready();
      } else if (m.type === 'tick') {
        hud.stats = m.stats;
        world.economy.approval = m.approval;
        world.growth.demand = m.demand;
        if (world.plots) world.plots.influence = m.influence;
        if (signals.setLights(Uint8Array.from(m.lights))) view.invalidate();
      } else if (m.type === 'edges') {
        if (m.netVersion !== world.net.version) return; // for a road network we don't have (yet, or any more)
        hud.edgeRatio = Float32Array.from(m.speed, (v) => v / 255);
        hud.edgeVol = Float32Array.from(m.cars, (v) => v / 10);
        g.trafficChanged();
      } else if (m.type === 'homes') {
        const bands = [0, 0, 0];
        let sum = 0, n = 0;
        for (let k = 0; k < m.homes.length; k += 3) {
          const b = world.buildings.get(m.homes[k]);
          if (!b) continue;
          b.wealth = m.homes[k + 1] as 0 | 1 | 2; b.desire = m.homes[k + 2];
          bands[b.wealth] += b.households; sum += b.desire; n++;
        }
        world.living.bands = bands;
        if (n) world.living.desirability = sum / n;
      } else if (m.type === 'result') hud.onMessage(m.text, !m.ok);
      else if (m.type === 'news') hud.news(m.text);
      else if (m.type === 'players' || m.type === 'welcome') {
        const before = new Set(players.filter((p) => p.online).map((p) => p.id));
        players = m.players;
        if (m.type === 'players') for (const p of players) if (p.online && !before.has(p.id) && p.id !== id) hud.news(`${p.name} is here.`);
        hud.setPlayers(players, id);
      }
    };
    const conn = new Connection(url, id, name, {
      message: onMessage,
      vehicles: (data, counts) => {
        let from = 3;
        fleets.forEach((f, k) => { f.apply(data, from, counts[k]); from += counts[k] * VEHICLE_FLOATS; g.fleets[k].update(f.buf, f.n); });
        view.invalidate();
      },
      status: (ok) => {
        if (g.booted()) { if (ok !== wasOk) hud.onMessage(ok ? `Connected as ${name}.` : 'Lost the server. Trying again…', !ok); wasOk = ok; return; }
        wasOk = ok;
        // Still on the loading screen: say what is wrong instead of waiting in silence.
        if (!ok) g.bootBody.innerHTML = `<div class="loading">Can't reach the game server</div>
          <p class="tag" style="margin:8px 0 12px">Tried <b>${url.replace(/[<>&]/g, '')}</b>. Still trying every two seconds.<br>If you are running the game yourself, start the server with <b>npm start</b> in the project folder.</p>
          <div class="menu"><button onclick="location.search=''"><b>Back to the menu</b><span>Play on your own instead.</span></button></div>`;
        else g.bootBody.innerHTML = '<div class="loading">Joining the region…</div><div class="bar"><i></i></div>';
      },
    });
    tools.remote = (cmd) => conn.send({ type: 'cmd', cmd });
    // Tell the server what we are looking at, so it only sends the vehicles here.
    setInterval(() => conn.send({ type: 'view', ...view.groundBounds() }), 400);
  });
}
