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
| Draw calls per frame | **< 20** (roads 1–2, buildings 1–2, cars 1, signs a few) |
| GPU | Flat shading, no shadows, no post-processing; pixel ratio capped at 1.5 |
| Memory | Typed arrays for all per-car and per-lane data; no per-car objects |

## 4. Rendering techniques

1. **Static geometry is merged and rebuilt only on edits.** All road
   surfaces, markings and junction plates are one or two `BufferGeometry`s
   with vertex colours. Buildings are another. They are not touched while
   the simulation runs.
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

## 5. Simulation techniques

(Model details in [TRAFFIC.md](TRAFFIC.md).)

- **Structure-of-arrays** for drivers and cars (`Float32Array` positions,
  speeds; `Int32Array` lane ids, route cursors).
- **Per-lane car lists** rebuilt each step with a counting sort, giving
  O(n) leader lookup.
- **Routing:** A* over directed road segments with live travel-time costs;
  routes are computed once per trip (re-routed only when the network
  changes).
- **Fixed time step** (0.1 s of simulated time) for stability and
  determinism; game speed runs more steps per tick.
- **Time compression:** cars drive at real speeds, but the day clock runs
  30× faster (`CLOCK_SCALE`), so a day lasts 48 real minutes at normal speed.
  As in most city builders, a 2-minute drive therefore spans about an hour of
  the clock.
- **Level of detail (later):** cars far from the camera or on uncongested
  links can be advanced with a cheaper mesoscopic model.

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
