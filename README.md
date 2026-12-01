# One More Lane

**A multiplayer city builder on a map of the whole Earth, where every car is a real driver and "just one more lane" always fixes traffic. For a while.**

Everyone builds on one persistent shared world that never resets. Draw streets, avenues and highways, zone them, and the city grows
by itself: homes, shops, offices and towers go up, and thousands of simulated drivers commute, run errands, look for parking and jam
the roads you gave them. Name your town, grow it into a metro, run buses, trams and subways, and watch it from street level or from
orbit. It runs in the browser (desktop and phone), with no install.

### ▶ [Play it live](https://city-builder-production-ec35.up.railway.app)

New players start at once as a guest on empty land of their own; making an account keeps what you built.

## Screenshots

All taken on the live server.

![Midtown New York, a dense grid of towers and blocks](docs/screenshots/new-york.jpg)
*New York: downtown grown from zoned streets, with towers clustering where the city is busiest.*

![Brooklyn across the East River from Lower Manhattan, with bridges and a park](docs/screenshots/brooklyn.jpg)
*Brooklyn and Williamsburg across the East River from Downtown Manhattan: thousands of rowhouse lots, bridges and highways.*

![Hong Kong island's waterfront skyline with Kowloon across the harbour](docs/screenshots/hong-kong.jpg)
*Hong Kong and Kowloon: tower districts on real coastlines, with a highway interchange on the waterfront.*

![The globe with player-named cities marked](docs/screenshots/globe.jpg)
*Zoom out and the map becomes the globe, with every player-named city on it; zoom back in anywhere to build.*

![The Build menu open over New York](docs/screenshots/build-menu.jpg)
*The Build menu: start with a street and some zones, then on to transit, services, utilities, leisure and hand-placed buildings.*

## What's in it

**The shared world** ([docs/SHARED_WORLD.md](docs/SHARED_WORLD.md))

- One map of the whole Earth, at real scale, built by everyone and never reset. Land, coastlines, rivers and ground colour come from
  open map data (OpenStreetMap, Overture Maps, ESA WorldCover), surveyed on demand as players reach new places.
- Seamless zoom from street level out to the globe and back; Street View walks the streets at eye level.
- No land to own and no money: you build on empty land and can change only your own work. Name a town, and once it grows into an
  urban area its metro is kept for its owners. Friend groups build together.
- A leaderboard of towns by population and built-up area, a place search, and shareable links to any spot (`/@lat,lon,zoom`).
- Moderation through an admin page (City Hall): reports, bans, rollbacks and in-game feedback.

**The simulation**

- Free-form Bézier roads: streets, avenues, stroads, highways (two one-way carriageways) and ramps; automatic junctions where roads
  cross at the same height, overpasses, tunnels and bridges in six styles where they don't.
- A lane graph with turn rules, merges and diverges; junctions with priority and gap acceptance, actuated signals, all-way stops and
  roundabouts; interchange templates (diamond, parclo, cloverleaf, trumpet, stack) and hand-drawn ramps.
- Individual drivers with daily schedules (commute, lunch, errands, evening trips), A* routing on live travel times, IDM
  car-following, MOBIL lane changes, parking-to-parking trips, circling when a lot is full, and induced demand.
- Zoning on road frontage (homes, shops and offices at three densities, downtown towers, industry, farms); developers build where
  there is demand, with building styles that follow the region of the world they are in.
- Transit: buses, trams on their own rails, subways and railways, with per-trip mode choice (parking scarcity is what makes people
  ride). Freight: mines, farms and logging camps supply factories, factories supply warehouses, trucks stock the shops; ports, rail
  yards and airports trade with the rest of the world.
- Living conditions: pollution on the wind, desirability, three income bands, and services (police, fire, hospitals, schools, parks)
  that wealthier households expect nearby.

**Advanced mode** (single player, at [`/advanced`](https://city-builder-production-ec35.up.railway.app/advanced)) keeps every tool
offline: a sandbox city, a Master Builder career with eminent domain and an end-of-career verdict, a blank map, New York, and The
Region with plots, tiers and money. Saves go to the browser or to a file.

## How it's built

| Part | Choice |
|---|---|
| Language | TypeScript throughout, client and server |
| Rendering | Three.js: instanced cars with GPU interpolation, roads and lots drawn as chunks so an edit rebuilds only what it touches, a globe that hands over to the map at the same scale |
| Simulation | Pure TypeScript, run in a Web Worker in single player and on the server online |
| Server | Node.js with `ws`: one front process for accounts, places and the world map, and a worker thread per city (`server/`) |
| Map data | Overture Maps water read with DuckDB, OpenStreetMap/Overpass as a fallback, a real-places gazetteer for search |
| Build and tests | Vite, Vitest (280+ test files), `tsc` type checking |
| Hosting | Docker on Railway, redeployed from `main`, with the world saved on a persistent volume |

More: [DESIGN](docs/DESIGN.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) · [TRAFFIC](docs/TRAFFIC.md) · [ART STYLE](docs/ART_STYLE.md) ·
[ONLINE](docs/ONLINE.md) · [SHARED WORLD](docs/SHARED_WORLD.md) · [SEAMLESS](docs/SEAMLESS.md) · [ROADMAP](docs/ROADMAP.md) · [BUGS](docs/BUGS.md)

## Run it locally

Needs Node.js 24 (what the Docker image uses).

```bash
npm install
npm run dev        # the game alone (Advanced mode) at http://localhost:5181
npm start          # the online server, serving the built game, at http://localhost:8787 (run npm run build first)
npm test           # the test suite (Vitest)
npm run typecheck  # tsc --noEmit
npm run build      # type check, then build the game into dist/
npm run compare    # Sprawlville and Model City side by side, after a game day each
```

Online play, the server's settings and deploying it: [docs/ONLINE.md](docs/ONLINE.md). The server keeps its world in `DATA_DIR`
(default `./data`); the admin page needs `ADMIN_KEY` set in the environment.

## Controls

<details>
<summary>Advanced mode's keyboard and mouse controls (the shared world's screen is described in docs/SHARED_WORLD.md)</summary>

| Action | Input |
|---|---|
| Pan | Drag with Inspect, right-drag, WASD or arrows (Shift: faster) |
| Zoom / rotate / tilt | Mouse wheel · Q / E (quarter turns) · hold F / R (or J / K) to flatten or raise the camera |
| Picture quality | P switches between sharp (smooth edges) and fast (for slower graphics cards) |
| Day and night | T: day and night follow the clock, always day, or always night |
| Building look | U steps through architecture themes for homes and shops (only on your screen) |
| Draw a road | Pick a road type, click start, click end (keeps chaining) |
| Curved road | C, then click start → bend point → end |
| Bridge style | G cycles Auto / Concrete beam / Stone arch / Cast-iron truss / Suspension / Cable-stayed; inspect a bridge to rebuild it in another style |
| Height | `[` / `]` while drawing: tunnel, ground, elevated, high. Tunnels pass under roads, rivers and buildings; only the portal cuttings clear land |
| Stop drawing | Right-click or Esc |
| Add / remove a lane | `+` / `−`, then click a road |
| Zone frontage | Pick a zone (Residential low/medium/high, Commercial, Office, Industrial) and click or drag along roads: the side under the cursor, or both sides near the middle. Unzone clears. Developers build there when there's demand (meters in the top bar). Z shows zones |
| Rotate the view | Q / E or the ⟲ ⟳ buttons (quarter turns) |
| Undo / redo | Ctrl+Z / Ctrl+Y |
| Line a road with houses | Subdivision, then click a road |
| Place a MegaMart etc. | Pick it, click near a road |
| Interchange | Pick Diamond, Parclo, Cloverleaf, Trumpet or Stack; click where a highway crosses a road (X flips, `[` `]` resize) |
| Custom ramps | Ramp tool: click on (or near) a highway, then the road. Ramps leave and join in the direction of traffic, on the right carriageway, with arrows in the preview |
| Check an interchange | Inspect a highway or ramp, then "Check interchange here": which movements work and which are missing |
| Plots (The Region) | Plots tool: click a plot to claim it. You can only build on land you hold; what may be zoned depends on the distance from downtown |
| Utilities (The Region) | Power station, Water works, Landfill: pick one, click near a road on your land |
| Supply chain | Build, Industry: a Mine or Logging camp (farms grow on farmland) sends raw materials by truck to the factories; factories send goods to the warehouses; warehouse trucks stock the shops. Shops with bare shelves turn customers away and pay no sales tax. Inspect any of them for its stock |
| Ports, rail yards, airports | Build, Terminals. A Cargo port goes on a road along a shore ships can reach from the sea; ships take away what trucks bring and bring in what the town lacks. A Freight rail yard trades along a Railway (Transit, Railway: a subway line above ground) with a station within 400 m of it: off the map if a station is near the edge, else with the other yards on the line. People drive to all three to go away for the day |
| Menu | Save (autosaves daily), load, export/import a save file, unlimited money, or start a new game: Sandbox (Sprawlville), Career: Master Builder (Old Harbor), The Region, New York, or a blank map. The shared world is the front page, `/` |
| Budget | Click the treasury for the daily ledger; corporate offers appear on the left |
| Bus route | Bus route tool: click stops along roads, then the first stop again; inspect a stop to add buses |
| Junction control | Junctions tools (lights, priority, all-way stop, roundabout), or Inspect a junction |
| Map views | Views lists them; V steps through: traffic, whose traffic, pollution, whose smog, zones. The two "whose" views colour roads and bad air by the town they come from (plots only; whose traffic doesn't work in the solo Region) |
| Terraform | Terrain: Fill land or Dig water, then click or drag; `[` `]` change the brush |
| Goals (The Region) | The card on the left: your town's tier, what the next one needs, and what the residents are asking for |
| Touchscreen | Drag to move, pinch to zoom. With a tool in hand, the Build / Move switch (by the camera buttons) decides what one finger does: Build uses the tool (tap, or press, slide to see the preview and price, and lift; zones and terrain paint as you slide); Move drags the map while the tool aims at the crosshair in the middle, and Place builds there. Two fingers always move and zoom. Every keyboard option has a button in the tool tray |
| Map of the region | Bottom right (the map button on a phone): click to go there |
| Pause | Space |

</details>

## Performance (as measured during development, on one desktop PC)

| Scenario | Result |
|---|---|
| Sprawlville: 3,346 vehicles, about 1,100 driving at rush hour | 0.34 ms per simulation step (10 steps a second at normal speed) |
| A filled Region: 4,600 buildings, 14,800 vehicles, 1,800 driving | 0.8 ms per step |
| Grid city: 4,983 buildings, 20,406 drivers, 13,000 driving at peak | 5.3 ms per step (measured at V10) |
| An edit on the filled Region | 10 to 40 ms on the main thread; about 110 ms in the worker to rebuild the lane graph |
| A frame at 2560×1600 | 1 to 6 ms, 60 to 500 draw calls depending on zoom |
| The online server with the starting Region | about 100 MB of memory, 1 to 3 ms per step |
