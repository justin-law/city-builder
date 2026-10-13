# One More Lane

A browser city builder about car-centric sprawl, where every car is a real
driver going from one parking space to another, and "just one more lane"
always fixes traffic. For a while.

Design docs: [DESIGN](docs/DESIGN.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) ·
[TRAFFIC](docs/TRAFFIC.md) · [ART STYLE](docs/ART_STYLE.md) · [ONLINE](docs/ONLINE.md)

What's next: [ROADMAP](docs/ROADMAP.md) · Known problems: [BUGS](docs/BUGS.md)

```bash
npm install
npm run dev      # http://localhost:5181
npm test         # network, lane graph and traffic simulation tests
npm run build
```

## Controls

| Action | Input |
|---|---|
| Pan | Drag with Inspect, right-drag, WASD |
| Zoom / rotate | Mouse wheel · Q / E (quarter turns) |
| Picture quality | P switches between sharp (smooth edges) and fast (for slower graphics cards) |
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
| Interchange | Pick Diamond, Parclo, Cloverleaf, Trumpet or Stack; click where a highway crosses a road (F flips, `[` `]` resize) |
| Custom ramps | Ramp tool: click on (or near) a highway, then the road. Ramps leave and join in the direction of traffic, on the right carriageway, with arrows in the preview |
| Check an interchange | Inspect a highway or ramp, then "Check interchange here": which movements work and which are missing |
| Menu | Save (autosaves daily), load, export/import a save file, or start a new game: Sandbox (Sprawlville), Career: Master Builder (Old Harbor), or a blank map |
| Budget | Click the treasury for the daily ledger; corporate offers appear bottom right |
| Bus route | Bus route tool: click stops along roads, then the first stop again; inspect a stop to add buses |
| Junction control | Junctions tools (lights, priority, all-way stop, roundabout), or Inspect a junction |
| Traffic view | V |
| Pause | Space |

## What's in the game so far (roadmap V0–V10)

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
- Simulation in a Web Worker; cars drawn in one instanced call with GPU
  interpolation; static meshes cached per road and building.

## Performance (measured in the browser)

| Scenario | Result |
|---|---|
| Demo town, 417 drivers | ~0.03 ms per sim step on average |
| 1,440 houses, 2,757 drivers, 1,355 driving at peak | **0.37 ms** per sim step |
| Editing the 2,757-driver city | 20–33 ms per road edit |
| Frame | ≈ 7–30 draw calls, 0.3 ms render submit |
| Grid city, 4,983 buildings, **20,406 drivers**, 13,000 driving at peak | 5.3 ms per sim step; about 54 ms of sim per 100 ms tick at 8× in the browser |
