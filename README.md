# One More Lane

A browser city builder about car-centric sprawl, where every car is a real
driver going from one parking space to another, and "just one more lane"
always fixes traffic. For a while.

Design docs: [DESIGN](docs/DESIGN.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) ·
[TRAFFIC](docs/TRAFFIC.md) · [ROADMAP](docs/ROADMAP.md)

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
| Zoom / rotate | Mouse wheel · Q / E |
| Draw a road | Pick a road type, click start, click end (keeps chaining) |
| Curved road | C, then click start → bend point → end |
| Overpass height | `[` / `]` while drawing (ground, elevated, high) |
| Stop drawing | Right-click or Esc |
| Add / remove a lane | `+` / `−`, then click a road |
| Line a road with houses | Subdivision, then click a road |
| Place a MegaMart etc. | Pick it, click near a road |
| Traffic view | V |
| Pause | Space |

## What's in this slice (roadmap V0–V4)

- Free-form Bézier roads: street, avenue, stroad, highway (drawn as two
  one-way carriageways) and ramps; automatic junctions where roads cross at
  the same height, overpasses where they don't; viaducts with pillars.
- Lane graph with turn rules, merges and diverges, and conflict detection.
- Individual drivers with daily schedules (commute, lunch, errands, evening
  trips), A* routing on live travel times, IDM car-following, lane choice and
  lane changes, first-come junction control, parking-to-parking trips,
  circling when a lot is full, and induced demand.
- Simulation in a Web Worker; cars drawn in one instanced call with GPU
  interpolation; static meshes cached per road and building.

## Performance (measured in the browser)

| Scenario | Result |
|---|---|
| Demo town, 417 drivers | ~0.03 ms per sim step on average |
| 1,440 houses, 2,757 drivers, 1,355 driving at peak | **0.37 ms** per sim step |
| Editing the 2,757-driver city | 20–33 ms per road edit |
| Frame | ≈ 7–30 draw calls, 0.3 ms render submit |
