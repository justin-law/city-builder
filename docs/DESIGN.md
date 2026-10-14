# One More Lane — Game Design

> *"Just one more lane and traffic will be fixed. Promise."*

A browser city builder about **car-centric sprawl**. You plan roads,
highways, strip malls and subdivisions for a booming post-war metro, and every
car on screen is a real person driving from one parking space to another. The
satire works because the model is honest: widening roads really does relieve
traffic, for a while, until the faster roads invite more and longer trips.

Working title: **One More Lane**.

> **Where this document stands.** This is the original vision, written before
> the game existed. Most of it is built; some has changed. The biggest change
> is direction: the game is now multiplayer first, a persistent shared region
> where each player builds a suburb around one downtown, with the
> single-player modes as sandbox and tutorial. For what exists and what is
> next, see `docs/ROADMAP.md`; for online play, `docs/ONLINE.md`. Things this
> document calls "later" that now exist: interchange templates, buses, freight
> trucks, zoning (the city, not the player, places most buildings), and
> multiplayer. Eras, advisors, rail and parking policy are still unbuilt.

---

## 1. Pillars

1. **Every car is someone's trip.** Individual drivers with daily schedules,
   real routes and real parking. Congestion is never faked.
2. **Layout is the game.** Free-form roads, curves, interchanges, lane
   counts, junction design and land-use placement are the main levers.
3. **One more lane.** Capacity relieves congestion in the short run; induced
   demand brings it back. The player can fight this with more asphalt, or
   learn the alternatives (connectivity, mixed use, transit) that the
   hyper-capitalist city resists.
4. **Hyper-capitalist parody.** Big-box stores, drive-throughs, gas stations,
   oceans of parking, billboards, corporate sponsorship. Bright, glossy,
   loud, and a little absurd.
5. **Simulation first, graphics second.** The CPU budget goes to traffic.
   Visuals are stylised and cheap so more cars can be simulated.

## 2. Tone & style

- **Era:** starts in the 1950s highway boom, runs through the 1990s. Eras
  unlock road types, store formats and transit cuts.
- **Look:** low-poly, flat-shaded, isometric-style orthographic camera.
  Saturated "brand" colours on commercial buildings, pastel suburbs, endless
  grey parking lots. Signs and billboards carry the jokes.
- **Brands are parodies** (no real trademarks):

| Parody | Is | Notes |
|---|---|---|
| **MegaMart Supercenter** | Big-box store | Huge lot; weekend rush |
| **Burger Barn** | Drive-through | Queue spills onto the road at lunch |
| **Gulp Gas** | Gas station | Every car needs fuel eventually |
| **Office Park** | Suburban offices | Commuter magnet with structured parking |
| **Strip-o-Rama** | Strip mall | Small shops along stroads |

- **Advisors:** a highway engineer ("Have you considered one more lane?"),
  a developer ("Parking minimums are good for business"), and a weary
  planner who is usually right and usually ignored.

## 3. Core loop

```
 Build roads & zone sprawl ──► Residents get cars and schedules
          ▲                               │
          │                               ▼
   Widen / add highway ◄── Congestion: slow trips, angry commuters,
          │                 growth slows, businesses complain
          ▼
   Trips get faster ──► Induced demand: more trips, longer trips,
                        new sprawl along the fast road ──┘
```

Congestion **never destroys** the city. It slows growth, lowers land value
near jams and drains approval. A casual player can keep paving; a thoughtful
player can build a city that actually flows.

## 4. Player verbs

| Verb | Tools |
|---|---|
| Lay out roads | Straight and curve tools, snapping, auto-junctions where roads cross, elevation levels for overpasses |
| Shape capacity | Road types; **Add lane / Remove lane**; one-way conversions; junction control (yield, stop, signals, roundabout) |
| Build highways | Multi-lane divided highways as paired carriageways; ramps; interchange templates (later) |
| Grow the city | Subdivisions, office parks, strip malls, MegaMart, drive-throughs, gas stations |
| Eminent domain | Route a highway straight through a neighbourhood: it gets condemned and bulldozed (Robert Moses mode) |
| Parking policy | Lot sizes, parking minimums, structured parking, street parking (later) |
| Transit (late game) | Buses and rail exist, but every era pressures you to cut them (later) |

## 5. Simulation summary

(Detail in [TRAFFIC.md](TRAFFIC.md).)

- **Full day:** a 24-hour clock with morning and evening peaks, lunch rush
  at drive-throughs, evening and weekend shopping.
- **Drivers** live in houses, own cars, work somewhere, and run errands.
  Each trip starts in a parking space and ends in one.
- **Parking is capacity.** A full lot means circling, which adds traffic.
- **Induced demand:** discretionary trips (shopping, fast food, gas)
  become more frequent and longer when average trip times fall; new sprawl
  appears where travel is fast.

## 6. Economy & growth (V7)

- **Income:** property tax ($45 a house, $9 a job per day), sales tax per
  real customer visit (MegaMart $22, Strip-o-Rama $12, Gulp Gas $9, Burger
  Barn $5), fuel tax ($0.50 per km actually driven), and corporate signing
  bonuses.
- **Spending:** construction (per metre per lane, more in the air),
  upkeep ($0.12 per lane-metre per day, ×2.5 per level up: lanes cost money
  forever), eminent-domain buyouts ($60k a home, up to $1.2M for an office
  park), signals and roundabouts. Developers build subdivision streets for
  free; the city maintains them.
- **Debt:** the treasury may go $1M into the red; then the bond market stops
  lending and nothing more can be built.
- **Approval** (0–100) = 45% commuters (average speed of moving cars) +
  30% neighbourhoods (homes within earshot of a highway, plus lasting grief
  for every home bulldozed) + 25% business (store lots neither empty nor
  full during opening hours). Below 25% the council blocks new highways and
  interchanges.
- **Growth:** every game hour developers add homes while there are jobs
  (plus a trickle of cheap-land sprawl near ramps), new cul-de-sac
  subdivisions when frontage runs out, offices when workers outnumber jobs,
  and stores as rooftops accumulate. Growth speed scales with traffic speed
  and approval; congestion slows it but never stops it.
- **Corporate deals:** most mornings MegaMart or SYNERGY PARK makes an
  offer: "build here if you add one more lane / an interchange within
  900 m". Accept, meet the condition within three days, and they build and
  pay a signing bonus.

## 7. Robert Moses mode: "Master Builder" career (V8)

A scenario mode (New game → Career): you inherit **Old Harbor**, a dense
pre-war grid of rowhouses, Main Street shops and downtown towers with
cramped garages, and no expressways. The career lasts 20 game days.

- **Eminent domain everywhere:** any road, highway or interchange drawn over
  buildings condemns them. The preview marks them in red and the draft line
  shows buyouts, households and capital.
- **Political capital** is the second currency. Condemning homes costs 1.2
  per household; ribbon cuttings pay 18 per km of new highway; happy
  commuters add a trickle every hour. A typical opening is to build
  expressway through empty land first, then spend the capital on a route
  through the city.
- **Federal aid** pays 90% of highway and interchange construction and 70%
  of buyouts, so money is rarely the limit. Capital and approval are.
- **Toll authority:** $0.25 per km driven on highways and ramps.
- **Protests:** about 90 recently displaced households bring protesters
  who freeze condemnations for a day, unless you call the governor (35
  capital).
- **Verdict:** at the end the historians judge your km of highway, traffic
  speed, households displaced and approval: The Power Broker, Master
  Builder, One More Lane, Consensus Planner, or Forgotten Bureaucrat.

Streetcars, and the transit you'd be pressured to cut, arrive with V9.

## 8. Out of scope (for now)

- Pedestrians and cyclists as agents (they exist as statistics).
- Terrain sculpting; the map is flat with a river.
- Mods.

## Services and leisure (desirability)

A home gains desirability from what it has in reach (`PERKS` in `src/world/living.ts`).
One of each kind counts; services are capped at +10 and leisure at +12.

| Building | Points | Within |
|---|---|---|
| Police station | +3 | 1.5 km |
| Fire station | +3 | 1.5 km |
| Hospital | +5 | 2.5 km |
| Cemetery | +1 | 500 m |
| Park | +5 | 400 m |
| Sports fields | +4 | 900 m |
| Cinema | +3 | 1.2 km |
| Amusement park | +4 | 2 km |
| Stadium | +4 | 2.5 km (and −6 within 300 m: noise, crowds) |

The home inspector lists what a home has in reach and what it lacks.
