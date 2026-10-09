# Traffic Simulation

Every car is an agent with a route from one parking space to another, driving
a full day. This document describes the model the simulation implements, and
what comes later.

## 1. Road network

### Nodes & segments

- **Node:** a point where segments meet (junction, dead end, or a bend
  joint). Has a position and an elevation level.
- **Segment:** a cubic Bézier curve between two nodes with a road type and a
  lane count per direction. Straight roads are Béziers with collinear
  control points; the curve tool sets the control points.
- Crossing segments at the same elevation are split and joined by a new
  junction node. Different elevations pass over each other.

### Road types

| Type | Lanes / dir (default) | Speed | Two-way | Building access | Notes |
|---|---|---|---|---|---|
| Street | 1 | 40 km/h | yes | yes | Subdivisions |
| Avenue | 2 | 60 km/h | yes | yes | Collector |
| Stroad | 3 | 70 km/h | yes | yes | Strip-mall land; dangerous and slow in practice |
| Highway | 3 (one carriageway) | 110 km/h | **no** | no | Drawn as two parallel carriageways |
| Ramp | 1 | 60 km/h | no | no | Connects highways to roads |

**Add lane / Remove lane** changes lanes per direction on any segment within
the type's limits (1–6), widening the road geometry. Lanes cost money to
build and maintain.

### Lanes & connections

- Each segment direction has lanes, numbered from the centre outwards.
  Driving is on the right.
- At a node, **connections** join incoming lanes to outgoing lanes:
  right turns from the outermost lane, left turns from the innermost lane,
  straight-through from all lanes. One-lane roads allow every movement.
  Dead ends allow U-turns.
- Each connection is a short Bézier path through the junction. Two
  connections **conflict** if their paths cross or they merge into the same
  outgoing lane.

## 2. Junction control

| Control | Status | Rule |
|---|---|---|
| Yield (first come, first served) | **Implemented** | A car may enter a connection only if no conflicting connection is occupied, and its exit lane has room ("don't block the box") |
| Priority roads | Planned | Higher road class has right of way |
| Traffic signals | Planned | Phases per approach, green split by demand |
| Roundabouts | Planned | Yield to circulating traffic |

## 3. Vehicles

Car following uses the **Intelligent Driver Model (IDM)**:

```
a = a_max · [ 1 − (v / v0)^4 − (s* / s)^2 ]
s* = s0 + v·T + v·Δv / (2·√(a_max·b))
```

| Parameter | Value |
|---|---|
| Desired speed v0 | road speed limit × driver factor (0.9–1.1) |
| Max acceleration a_max | 1.5 m/s² |
| Comfortable braking b | 2.5 m/s² |
| Minimum gap s0 | 2 m |
| Time headway T | 1.2 s |
| Car length | 4.5 m |

- The **leader** is the next car ahead on the same lane, or the last car on
  the next lane or connection in the car's plan.
- Junction rules act as a stop line (a virtual stopped leader).
- Cars slow for curves: desired speed is capped by curvature
  (`v ≤ √(a_lat · R)`).
- **Lane choice** happens on entering a segment: the car picks the least
  occupied lane that has a connection toward its next segment. Lane changing
  mid-segment (MOBIL) is planned.

## 4. Routing

- Graph: directed segments (segment + direction). Transitions exist where a
  lane connection joins them.
- Cost: segment length ÷ live travel speed (an exponential moving average
  of observed car speeds), plus a junction penalty.
- **A\*** with a straight-line / top-speed heuristic. Routes are computed
  when a trip starts and when the network changes.

## 5. Parking

- Every building has **parking spaces** (driveways, surface lots; later
  garages and street parking) and an **access point**: a segment, a position
  along it, and a side.
- A trip **starts at a space**: the car waits for a gap, then enters the
  road at the access point. A trip **ends at a space**: the car drives to the
  destination's access point and takes a free space.
- **Full lots:** the car circles: it drives on to a nearby segment and tries
  again. After several attempts it tries another building of the same kind,
  then gives up and goes home. Circling is real traffic.
- Parked cars are drawn in their spaces, so full lots are visible.

## 6. Drivers & the daily schedule

Each household in a house has 1–2 drivers. Each driver has a **workplace**
(a building with jobs, chosen when the driver moves in, weighted by
distance) and a daily schedule:

| Time | Activity |
|---|---|
| 06:30–09:00 | Commute to work (departure spread around a personal start time) |
| 11:45–13:30 | Some workers drive to a drive-through and back |
| 16:00–18:30 | Commute home, sometimes via MegaMart or a gas station |
| 18:30–21:00 | Evening errands: shopping, fast food |
| Night | Parked |

- Destinations for errands are chosen by a **gravity model** over travel
  time: `P(dest) ∝ attractiveness · exp(−β · time)`.
- Fuel: cars burn fuel with distance; a low tank adds a gas station stop.
  (Planned.)

## 7. Induced demand

The city remembers how long recent trips took. When the average trip gets
faster than the reference time, **discretionary trips become more frequent
and longer** (elasticity ≈ 0.5); when it gets slower they become rarer.
Later, sprawl growth also prefers land near fast roads. Adding a lane
therefore helps at first, then attracts traffic until it is congested again.

## 8. Metrics

- Cars driving, cars parked, trips completed.
- Average trip time and speed; hours lost to congestion.
- Per-segment speed ÷ free-flow speed (the **Traffic** data view).
- Parking occupancy per lot; failed parking searches.

## 9. Scale targets

| Scenario | Drivers | Simultaneously driving |
|---|---|---|
| Vertical slice | 2,000–5,000 | 500–2,000 |
| Mid game | 10,000 | 3,000–5,000 |
| Late game | 20,000+ | 8,000+ (with level of detail) |
