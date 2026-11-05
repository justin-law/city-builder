# One More Lane

A browser city builder about car-centric sprawl, where every car is a real
driver going from one parking space to another, and "just one more lane"
always fixes traffic. For a while.

Online it is one shared world: one map built by everyone, never reset, with no
land to own and no money ([SHARED WORLD](docs/SHARED_WORLD.md)). Playing alone
with every tool (a sandbox city, a career, a blank map, the Region with its
plots, tiers and money) is Advanced mode, at `/advanced`.

Design docs: [DESIGN](docs/DESIGN.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) ·
[TRAFFIC](docs/TRAFFIC.md) · [ART STYLE](docs/ART_STYLE.md) · [ONLINE](docs/ONLINE.md) · [SHARED WORLD](docs/SHARED_WORLD.md)

What's next: [ROADMAP](docs/ROADMAP.md) · Known problems: [BUGS](docs/BUGS.md)

```bash
npm install
npm run dev      # the game alone, at http://localhost:5181
npm test
npm run build
npm start        # the online server (and the built game) at http://localhost:8787
npm run compare  # Sprawlville and Model City side by side, after a game day each
```

Online play, the server and deploying it: [docs/ONLINE.md](docs/ONLINE.md).

## Controls

These are Advanced mode's; the shared world's screen is described in [docs/SHARED_WORLD.md](docs/SHARED_WORLD.md).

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

## What's in the game so far (roadmap V0–V26)

- Free-form Bézier roads: street, avenue, stroad, highway (drawn as two
  one-way carriageways) and ramps; automatic junctions where roads cross at
  the same height, overpasses where they don't; viaducts with pillars.
- Lane graph with turn rules, merges and diverges, and conflict detection.
- Individual drivers with daily schedules (commute, lunch, errands, evening
  trips), A* routing on live travel times, IDM car-following, lane choice and
  lane changes, first-come junction control, parking-to-parking trips,
  circling when a lot is full, and induced demand.
- Junction control: priority by road class with gap acceptance, actuated
  traffic signals (drawn as signal heads that change colour), all-way stops,
  and one-lane roundabouts. The junction inspector shows control, average
  wait and queue.
- Interchange templates: diamond, parclo, cloverleaf, trumpet (for a road
  ending at a highway) and a four-level stack (highway × highway). They fit
  themselves to the crossing, preview their cost and the buildings in the way,
  and take those buildings by eminent domain. The demo town uses diamonds.
- Economy and growth: taxes from real visits and distance driven, upkeep
  for every lane, buyouts, debt limit, approval (commuters, neighbourhoods,
  business), a city that sprawls on its own, and corporate deals that
  demand one more lane.
- Master Builder career: Old Harbor, a pre-war city with no expressways;
  eminent domain for every road; political capital, ribbon cuttings,
  protests, federal aid, tolls and an end-of-career verdict.
- Transit and driver behaviour: bus lines with real buses in traffic and
  per-trip mode choice (parking scarcity is what makes people ride), MOBIL
  overtaking, Burger Barn drive-through queues that spill onto the road,
  fuel and gas stops.
- Scale and persistence: 20k+ drivers within the simulation budget, vehicle
  level of detail, save games in the browser and as files.
- Downtowns: six tower styles (stepped, slab, twin, spire, Art Deco, glass
  box) with rooftop detail and heights that grow with the city, mid-rise
  apartments, and growth that clusters towers around downtown. Sprawlville
  has an uptown east of the interchange.
- Small shops in five forms (shop rows, shops with flats above, a corner cafe
  with a patio, a neighbourhood market, standalone stores) and small offices
  in four (a brick professional building, a glass low-rise, houses turned
  into practices, a walk-in clinic), for streets as well as avenues.
- Zoning: six zones painted on road frontage (three residential densities,
  commercial, office, industrial); the city decides what to build there.
  Every zone works on any road, a quiet street included.
- Industry and freight: warehouses and factories with loading docks, and
  trucks that run deliveries from them all day.
- The Region: a 10 km map with a downtown already standing, divided into
  500 m plots. Claim land with influence (earned by playing); zoning is
  limited by distance from downtown; the main avenues and the highway are
  shared.
- Living conditions: pollution carried by the wind, a desirability score for
  every home, three income bands that pay different taxes, and power, water
  and waste plants the region has to keep up with.
- Online: one server simulates one persistent world, which everyone builds
  together: the shared world, with no plots or money.
- A soft low-poly look with ground shadows, and an interface in the same
  colours.
- Simulation in a Web Worker (or on the server); cars drawn in one instanced
  call with GPU interpolation; roads and lots drawn as 500 m chunks, so an
  edit rebuilds only what it touches.

## Performance (as measured during development, on one desktop PC)

| Scenario | Result |
|---|---|
| Sprawlville: 3,346 vehicles, about 1,100 driving at rush hour | 0.34 ms per simulation step (10 steps a second at normal speed) |
| A filled Region: 4,600 buildings, 14,800 vehicles, 1,800 driving | 0.8 ms per step |
| Grid city: 4,983 buildings, 20,406 drivers, 13,000 driving at peak | 5.3 ms per step (measured at V10) |
| An edit on the filled Region | 10 to 40 ms on the main thread; about 110 ms in the worker to rebuild the lane graph |
| A frame at 2560×1600 | 1 to 6 ms, 60 to 500 draw calls depending on zoom |
| The online server with the starting Region | about 100 MB of memory, 1 to 3 ms per step |
