# Architecture & Performance

The rule: **the CPU belongs to the traffic simulation.** Rendering is
designed to cost almost nothing on the main thread and very little on the
GPU, so the simulation can scale to tens of thousands of cars.

## 1. Stack

| Concern | Choice | Why |
|---|---|---|
| Language | TypeScript | Large simulation codebase |
| Build | Vite | Fast dev loop, first-class Web Worker support |
| Rendering | Three.js, orthographic camera | Arbitrary angles and stacked interchanges via the depth buffer; instancing |
| Simulation | Dedicated **Web Worker** | Never blocks rendering or input |
| Tests | Vitest | The simulation is pure TypeScript and runs headless |

## 2. Threads & data flow

```
 Main thread                                   Simulation worker
 ───────────                                   ─────────────────
 Input, tools, UI                              Lane graph (built from network)
 Road network (authoritative for editing)      Drivers, schedules, routing
 Static meshes (rebuilt on edit only)          Car following, junctions, parking
 Instanced car mesh ◄──── car buffer ───────── step(dt) at a fixed rate
          │              (transferable)
          └────────── returns buffer ─────────►  (double-buffered, zero-copy)
 Network edits ─────── "network" message ─────► rebuild lane graph, re-route
```

- The **main thread owns editing**: the road network and buildings live
  there, because tools need them every frame. Each edit sends a compact
  snapshot to the worker.
- The **worker owns the simulation**: it builds lanes and junctions from the
  snapshot and runs the cars. It sends back one `Float32Array` per tick with
  every car's position and heading, transferred (not copied) and returned
  after upload: a double-buffered ping-pong with no allocation.
- Statistics and per-road speeds are sent at a lower rate (about 1 Hz).

## 3. Performance budget (target hardware: a mid-range laptop)

| Budget | Target |
|---|---|
| Main thread per frame | **< 3 ms** (input, UI, one buffer upload, render submit) |
| Worker per sim step | up to ~10 ms at 10 steps/s for 10–20k drivers |
| Draw calls per frame | **about 60 zoomed out, up to ~140 zoomed in** (scenery and its ground shadows, cars, signs, and one pair per kind of tree per visible tile) |
| GPU | Flat shading with no lights or shadow maps; one full-screen pass; rendered at 2× the screen and filtered down (P turns that off) |
| Memory | Typed arrays for all per-car and per-lane data; no per-car objects |

## 4. Rendering techniques

**Look: Soft Diorama** (see `docs/ART_STYLE.md`). A 2:1 dimetric camera (30°
pitch) that rotates in quarter turns. The scene renders to a target at twice
the screen's resolution, and one full-screen pass turns it into the picture:
it tints the ground shadows, shades concave corners from the second difference
of depth, converts to sRGB, grades the colour and adds haze with distance. All
scenery uses a toon shader: a few flat tones per face from the normal (tops,
slopes and walls, each grading from shade to sun), with no lights evaluated.
Ground shadows need no shadow map: casters are drawn again, squashed onto the
ground along the sun's direction, writing only a flag into the alpha channel.
Trees come from a fixed hashed grid with value-noise forests, filtered by a
road and lot occupancy grid; zoomed out they are three instanced draws of
about a dozen triangles a tree, zoomed in they are 500 m tiles of fuller trees
with only the tiles in view drawn. Buildings carry windows, parapets and roof
plant in their cached static mesh.

Measured on the demo town (2560×1600 rendered, on the development machine): about 1 ms per
frame at any zoom; 1.3 to 1.9 million triangles including ground shadows and
21k trees.

1. **Static geometry is chunked and rebuilt only where it changed.** Roads
   (surface, markings, tunnel masks) and lots are cut into 500 m chunks
   (`src/render/chunks.ts`), a mesh each. Every segment and building keeps
   its own cached triangles; a chunk has a signature of what is in it, and
   an edit rebuilds only the chunks whose signature changed. Chunks off
   screen are not drawn. On a filled region (4,700 buildings, 900 road
   segments) an edit takes 10 to 40 ms on the main thread; as one merged
   mesh it took about 800 ms. The traffic and zone overlays are built only
   while they are showing. In the worker, the lane graph is still rebuilt
   whole after a road edit, but lanes of unchanged segments are reused
   (about 110 ms for that region, off the main thread).
2. **Cars are one instanced draw call.** A custom shader reads per-instance
   `prev` and `curr` positions and **interpolates on the GPU** between
   simulation ticks, so the sim can step at 10 Hz while the screen renders at
   60 Hz with smooth motion and zero per-car JavaScript work on the main thread.
3. **Parked cars are the same instances.** Every driver has a slot; parked
   drivers sit at their parking space. Full parking lots are part of the
   look and cost nothing extra.
4. **Render on demand.** If the camera is still and the simulation is
   paused, nothing is drawn.
5. **No per-frame allocation** in the render loop.
6. **Vehicle level of detail:** beyond zoom 1,200 m, cars and buses draw only
   their body box (a draw range on the same instanced geometry), halving
   vehicle triangles.
7. **Buses** are a second instanced mesh reading the tail of the same
   position buffer.

## 5. Simulation techniques

(Model details in [TRAFFIC.md](TRAFFIC.md).)

- **Structure-of-arrays** for drivers and cars (`Float32Array` positions,
  speeds; `Int32Array` lane ids, route cursors).
- **Per-lane car lists** rebuilt each step with a counting sort, giving
  O(n) leader lookup.
- **Routing:** A* over directed road segments with live travel-time costs;
  routes are computed once per trip (re-routed when stuck or when a lot is
  full). Search arrays are reused between calls with a generation stamp, and
  the heuristic uses the network's actual top speed, which keeps searches
  tight in cities without highways.
- **Per-step budgets:** at most 40 departure route searches and 15 stuck
  re-routes per step, so a jam or rush hour never stalls a tick.
- **JIT-friendly hot loop:** the per-vehicle update is its own method
  (`moveCar`). When V8 deoptimises on a newly taken branch, it costs one call
  instead of dropping the whole 20k-car loop into the interpreter (this
  removed 100–250 ms warm-up spikes).
- **Precomputed lookups:** per-kind building lists for errands and gas;
  bounding-box rejection before curve intersection when adding roads (35×
  faster editing in big cities).
- **Fixed time step** (0.1 s of simulated time) for stability and
  determinism; game speed runs more steps per tick.
- **Time compression:** cars drive at real speeds, but the day clock runs
  30× faster (`CLOCK_SCALE`), so a day lasts 48 real minutes at normal speed.
  As in most city builders, a 2-minute drive therefore spans about an hour of
  the clock.
- **Measured scale (V10),** for a 27×27-block grid city with 4,983 buildings
  and 20,406 drivers:

| What | Result |
|---|---|
| Peak | 13,000 cars driving at once |
| Sim step (Node, steady) | 5.3 ms average, worst under 40 ms (one 140 ms step at the daily schedule rebuild) |
| In the browser at 8× | about 54 ms of sim per 100 ms tick; main thread 7–10 ms per frame; 4 draw calls |
| Lane graph and driver rebuild after an edit | about 350 ms in the worker (the sim pauses; the main thread doesn't) |
| Main-thread commit after an edit | about 120 ms (cached meshes); the first build is 1.3 s |

- **Save games** are the world as versioned JSON (roads, buildings, bus
  routes, economy, career, deals and the clock) in IndexedDB, with an
  autosave every game day and export/import as a file. Drivers aren't
  saved: they wake up at home and pick up their schedules at the saved time.

## 6. Coordinates

- World units are **metres**. The map is 3 km × 3 km.
- Simulation and network use 2D `(x, y)` with y pointing north. Three.js
  maps this to `(x, height, −y)`.
- Elevation is in levels (0 = ground, 1 = 8 m, 2 = 16 m) and interpolated
  along segments, so ramps slope between levels.

## 7. Code layout

```
src/
  config.ts          constants
  net/               road network: geometry, road types, network editing, lane graph
  world/             buildings, parking lots, placement
  sim/               traffic simulation (pure; runs in the worker and in tests)
  render/            Three.js scene, road/building/car meshes
  input/             tools: roads, lanes, buildings, camera
  ui/                HTML HUD
tests/               headless simulation and geometry tests
docs/                design documents
```
