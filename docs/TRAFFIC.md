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
| Ring | 1 or 2 | 40 km/h | no | no | Built by the Roundabout tools (Large: two lanes, a wider ring), never drawn directly |

**Add lane / Remove lane** changes lanes per direction on any segment within
the type's limits (1–6), widening the road geometry. Lanes cost money to
build and maintain.

A street, avenue or stroad drawn **along one already there** is not built on
top of it but merged with it: a bigger kind drawn over a smaller one upgrades that
stretch (an avenue over a street), and the parts off the existing road are built, joined
to it where they meet it (`world/overlaps.ts`). It counts as along the road while
the middle line of either lies on the other (the wider one's half width, less a
metre): an avenue dragged a little aslant, or straight over a gently curving street,
upgrades it all the way. Saves from before this are
merged once on loading (save format 5): the narrower of two roads in one place
goes, its zoning passing to the other.

The **bulldozer** takes a long road a stretch at a time: about 100 m around
the click (all of a road up to 125 m), and on to the end where it would leave a
stub under 25 m. Hovering shows the stretch in red.

**Ramps meet highways the way real ones do** (`net/auxLanes.ts`). A ramp never
lies on its highway: where it leaves or joins, the highway gets a speed-change
lane (220 m before an exit, 260 m after an entry, as far as there is room), and
the ramp starts beside the through lanes at the gore. Lanes a highway gains or
loses taper over 120 m. Every tool builds ramps by the same rules
(`net/rampRules.ts`: lane lengths, tapers, grades, radii, spacing, terminals),
and the interchange lab checks them. Where a flyover climbs right beside a gore
there is no room for the lane, and that ramp keeps the old form (drawn over the
highway's outer lane); so do left-hand ramps, and an exit and entry sharing one point.

On a **ramp**, + Lane and − Lane change the whole ramp, from where it leaves to
where it joins. The Interchange and Connect tools build one- or two-lane ramps
(the Ramps button, L). The Highway tool's **One side** button (O) draws a
single carriageway the way you draw it, for putting back a side that was
removed: start or finish on a carriageway's open end and it joins it.

**One-way** makes a street, avenue or stroad one-way, the whole road from
junction to junction at once: click again to turn it round, and again for
two-way. The road keeps its width, so every lane, both sides' worth, runs the
same way (an avenue's 2 + 2 becomes 4); arrows are painted down each lane. A
dead end cannot be made one-way. Homes on either side keep their driveways.

### Lanes & connections

- Each segment direction has lanes, numbered from the centre outwards.
  Driving is on the right.
- At a node, **connections** join incoming lanes to outgoing lanes:
  right turns from the outermost lane, left turns from the innermost lane,
  straight-through from all lanes. One-lane roads allow every movement.
  Dead ends allow U-turns. When an approach has only one way on (a
  roundabout entry), every lane feeds it; a narrower road entering a two-lane
  ring feeds both its lanes. Only the ring's outer lane exits, so drivers going
  further round take the inner lane and move out before their exit.
- Every lane leads somewhere: a lane the rules leave with no way on (the outer
  lanes at a dead end, the middle of a wide road at a T, a lane dropped where
  the road narrows) carries on straight, or turns the way of its side.
- A car stuck in a lane with no connection to its next road (too late to
  change lanes) takes any open exit and re-routes.
- Each connection is a short Bézier path through the junction. Two
  connections **conflict** if their paths cross or they merge into the same
  outgoing lane.

## 2. Junction control

Every junction's control is automatic: it follows the roads that meet
there (net/lanes.ts `junctionControl`), so building, upgrading or
demolishing a road decides it again. Players don't pick it; to change a
junction, rebuild it as a roundabout.

| Control | Rule |
|---|---|
| Priority | Each movement has a priority: approach rank × 4 plus a turn bonus (right/straight 2, left 1, U-turn 0). A movement waits while a higher-priority conflicting car will arrive within 4 s (2 s for zip merges, 3 s for roundabout entries). Road ranks: street 0, ramp 1, avenue 2, stroad 3, highway 5, ring 6; a street with 2+ lanes each way ranks above a narrower one, and of the top-ranked approaches the straightest pair ranks above the rest (a T of equal streets: the stem gives way) |
| Traffic signals | Opposite approaches share a phase. Actuated: at least 7 s green, extended while cars keep arriving (2.5 s gap-out), at most 35 s when another phase is waiting; 3 s amber, 1.5 s all-red. Left turns on green yield to oncoming traffic |
| All-way stop | Every car stops at the line, then first come, first served |
| Roundabout | A one-lane, one-way ring (counter-clockwise). Ring traffic has the highest rank, so entries yield |

The rule ("arterial": an avenue, a stroad, or any road with 2+ lanes each way):

| Roads meeting | Control |
|---|---|
| A dead end, or two roads joining | None |
| Any highway or roundabout ring (merges, diverges, ring entries) | Priority |
| Five or more | Signals |
| Three or more arterial legs (two arterials crossing or meeting) | Signals |
| A ramp ending on an arterial | Signals |
| An arterial meeting smaller roads, or a ramp meeting streets | Priority |
| Streets only, four legs | All-way stop |
| Streets only, a T | Priority along the straight pair |

Every control also keeps these rules:

- **Conflicts:** a car never enters a connection that crosses one in use.
  For two paths merging into the same lane, only the last car on the other
  path matters, and only if it reaches the merge within the gap time.
- **Don't block the box:** the exit lane must have room.
- Cars announce when they will reach each connection (sent to the next
  step), so lower-priority movements can judge gaps. Cars that are held
  themselves don't announce, which avoids yield cycles.

Each junction tracks average wait per car and the current queue; the
inspector shows both.

**Measured in the demo town (06:00–10:00, trips completed):**

| Setup | Trips | Rush-hour speed |
|---|---|---|
| Old first-come junctions (no gaps) | 310 | 23.5 km/h |
| Auto (priority) | 295–307 | 22.5–24 km/h |
| Signals at the two stroad × avenue crossings | 267 | 20 km/h |
| Every junction an all-way stop | 199 | 14 km/h |
| Roundabouts at three avenue junctions | 221 | 15 km/h |

Signals cost time at these flows and only pay off where two busy roads
cross. Single-lane roundabouts suit balanced, moderate flows, and they
back up when one road is a stroad.

## 2b. Transit (V9)

- **Lines** are loops of stops placed on at-grade roads. Each stop snaps to
  the outside lane in both directions; buses route between consecutive stops
  with the same A* as cars and dwell 6 s + 0.6 s per boarding or alighting
  passenger, blocking the lane while they do.
- **Buses** are 12 m vehicles in the same arrays as cars (after the people),
  so they follow, queue, change lanes and obey junctions like everyone else.
  Capacity is 60.
- **Mode choice** at each departure: the bus is an option when stops lie
  within 450 m of both ends. Bus time is walk (1.4 m/s) + half a headway +
  ride (7 m/s) + 10 s per stop; car time is a straight-line estimate plus
  parking hassle (+500 s where jobs exceed twice the spaces, +500 s when the
  lot is over 90% full). Car culture: the bus must beat the car by 1.3×.
- A rider's car stays where they left it, so the trip back is by bus too.
  With no bus available, they get a lift (counted as a taxi). Riders who
  wait 15 minutes give up the same way.
- Transit state (bus positions, waiting and riding passengers) survives
  world rebuilds, keyed by stable ids.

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
  occupied lane that has a connection toward its next segment. Mid-segment,
  cars change lanes to overtake by the MOBIL rule (a gain for the driver,
  weighed against the braking it forces on the car behind).
- **Trucks** are 14 m long and keep a little under the limit. Each warehouse
  and factory bases two or three at its own loading docks; a truck makes
  about five runs a day to a dock elsewhere (other industry, MegaMarts) and
  back. Trucks only park at docks, cars never do, and trucks are not counted
  as drivers or in the average trip.
- **Buses** are 12 m long and run their line's loop in traffic (see 2b).

## 4. Routing

- Graph: directed segments (segment + direction). Transitions exist where a
  lane connection joins them.
- Cost: projected seconds, never distance. For each segment and the junction
  movement out of it, the longer of (a) length ÷ live travel speed (an
  exponential moving average of observed car speeds, so queues count) and
  (b) length ÷ speed limit plus what the junction costs on an empty road:
  the average wait at lights, a full stop at a stop sign, the gap a minor
  movement waits for, and the time lost slowing for the turn. Carrying
  straight on along a highway past a ramp costs nothing. So a highway that
  is out of the way wins whenever it is quicker, and a quiet avenue with a
  light every block is not mistaken for a fast road.
- **A\*** with a straight-line / top-speed heuristic. Routes are computed
  when a trip starts and when the network changes.

## 5. Parking

- Every building has **parking spaces** (driveways, surface lots, garages and
  underground parking for dense buildings, kerbside spaces on streets and
  avenues) and an **access point**: a segment, a position
  along it, and a side.
- A trip **starts at a space**: the car waits for a gap, then enters the
  road at the access point. A trip **ends at a space**: the car drives to the
  destination's access point and takes a free space.
- **How it is drawn:** the simulation moves a car between the road and its
  space (or a drive-through lane, or the next place in its queue) in one
  step. The picture draws that step out over a few seconds (`writePositions`
  in `src/sim/traffic.ts`): the car follows a curve that leaves along its old
  heading and arrives along the new one, at car-park speed, turning at a
  steady rate; a car bound for an underground garage drives to the ramp and
  then disappears. This is drawing only: the lane is free the moment the
  simulation says so, and the manoeuvre can pass through parked cars.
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

## 6b. Walking, and households without a car

- **Short trips are walked.** If a trip is shorter than the person's own
  limit (250 to 600 m as the crow flies, fixed per person), nobody drives: the
  person arrives after the walk and the car stays parked. A shop visited on
  foot still counts as a customer.
- **Half of apartment households keep no car.** Houses have one or two.
- **A household with no car within a walk of a line goes by transit** (450 m
  to a stop, 800 m to a station): one person each, who walks, rides or gets a
  lift (which touches no road), and never drives or parks. Further from a
  line they aren't simulated. They aren't counted as drivers (growth's
  workforce) or in the average trip. With them, the region's downtown went
  from 2,808 people to 5,921, and a railway and a bus loop through it from 2%
  and 7% full in their busiest hour to 18% and 87%.
- Together these are what let a dense downtown work. Measured on the shared
  region's downtown with nothing else on the map, 06:00 to 10:00:

| Downtown | Rush-hour speed | Notes |
|---|---|---|
| First design: towers stacked on the middle crossing, back streets, everybody drives | 6 km/h | Gridlock: 480 trips finished in 2.5 hours, 2,000 cars stuck |
| + walking, + car-free apartment households | 12 km/h | Moves, slowly |
| + two-lane streets | 20 km/h | |
| Current design (ring of stroads, avenues inside, offices spread, give-way crossings) | 33 km/h | 43 km/h by mid-morning |

  With suburbs feeding it (houses on plots along two of the avenues), the
  downtown itself stayed at 27 to 40 km/h up to twenty plots; the queues
  form on the regional avenues and at the suburbs' own junctions, which is
  where players can do something about them.
- A grid of signals at 150 m spacing was a third slower than give-way
  crossings at every load tried: downtown's junctions are set to priority.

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

## Between the rush hours

The day used to empty out: with six test suburbs, 20 cars were moving in the
whole region at 13:00. Now about one worker in six works a late shift, more
go out for lunch or run an errand in work time, and people at home go out
once or twice (`MIDDAY` in `sim/traffic.ts`). Same test: about 145 cars at
13:00, and the 08:00 peak is a little lighter (573 cars against 790).

Lunch is one worker in five, any time from 11:00 to 14:00 (`LUNCH`). At one in
three in a 90-minute window, the shared world's downtown had three times as
many cars driving at 14:00 as at 08:00, and no amount of extra lanes moved them:
the junctions there, 50 to 200 m apart, were the limit.

## Service vehicles

Police stations, fire stations, hospitals, cemeteries and landfills each have
bays for their own vehicles (`src/sim/fleets.ts`): patrol cars, fire engines,
ambulances, a hearse, garbage trucks. They are scheduled like haulage trucks,
each to its own pattern: garbage trucks do two rounds of the houses and tip
after each; police patrol round the clock; fire engines and ambulances go out
on a few calls a day and come back; the hearse collects from the hospital or
a home. On a call they take a free car space, or stop at the door if there is
none. They are traffic and jobs only: nothing in the city depends on them yet.
Every list of vehicles (worker to page, server to player) is one list per
fleet, in the order `FLEETS` gives.

## Weekends

Saturday and Sunday (`isWeekend`, `WEEKEND` in `src/sim/traffic.ts`): offices,
schools and industry are shut, so there is no rush hour. Shops, services and
leisure places are staffed as usual. Of the drivers with the day off, about a
third go shopping in the morning and about 60% go out: to a stadium (a game at
14:00, everyone arriving in the hour and a half before and leaving together), an
amusement park, a cinema, sports fields or a park, the bigger draws and the
nearer ones more often. Only places with parking are chosen. Visits pay sales
tax (amusement park $12, stadium $10, cinema $6, sports fields $2).

## Parking lots

Three kinds can be built (Build menu, Parking): a parking lot, a big lot and a
multi-storey garage. Placing one lays tarmac across to every lot beside or
behind it within 40 m (`padBetween`), and a building placed next to an existing
car park lays it too. A car whose destination has no free space parks in a
car park next door instead (`shares`, worked out in `World.simData`) and its
driver walks over; each use pays a $2-3 parking fee.
