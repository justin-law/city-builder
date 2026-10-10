# Roadmap

Each milestone ends with something playable and measurable.

| # | Milestone | Contents |
|---|---|---|
| **V0** ✅ | Foundation | Vite + TS + Three.js; worker plumbing; orthographic camera (pan, zoom, rotate); render-on-demand; perf overlay |
| **V1** ✅ | Roads | Curve-based network; straight & curve tools; snapping; auto-junctions; road types; elevation levels & overpasses; Add/Remove lane; bulldoze; merged road meshes |
| **V2** ✅ | Places & parking | Subdivisions with driveways; MegaMart, office park, strip mall, Burger Barn, Gulp Gas with parking lots; access points |
| **V3** ✅ | Traffic core | Lane graph & connections; IDM car following; first-come junctions with conflicts; A* routing; parking-to-parking trips; full-day schedules; instanced cars with GPU interpolation |
| **V4** ✅ | Feedback | Traffic data view; stats panel; induced demand; parking search & circling |
| **V5** ✅ | Junctions | Priority roads, traffic signals, roundabouts; junction inspector |
| **V6** ✅ | Highways | Highway tool that draws paired carriageways; interchange templates (diamond, parclo, cloverleaf, trumpet, stack) with flip (F); eminent domain clears buildings in the way |
| **V7** ✅ | Growth & economy | Sprawl growth AI; taxes, upkeep, corporate deals; approval |
| **V8** ✅ | Moses mode | Pre-built city scenario; eminent domain; political capital |
| **V9** ✅ | Transit & driver behaviour | Buses with mode choice, lane changing (MOBIL), drive-through queues, gas stops. (Street parking and parking minimums moved to the backlog.) |
| **V10** ✅ | Scale | Level of detail for distant cars; save/load; 20k+ drivers |

**Status:** V0–V10 are done. Next: the backlog below.

Findings from the slice that shape the next milestones:
- Junctions, not lanes, are the bottleneck: widening the stroad and avenues
  raised rush-hour speed only from 21 to 24 km/h. Signals and interchanges
  (V5, V6) will be the stronger levers.
- Cars that wait 45 s at a junction re-route through another exit.
- V5 findings: realistic gap acceptance costs some throughput compared with
  the old first-come rule. Signals only help where two busy roads cross, and
  single-lane roundabouts are undersized for stroads. Two-lane roundabouts
  need lane choice through the ring (V9, with MOBIL).
- V6 findings: in the demo town (with exurbs reached over the highway),
  swapping the central diamond for a cloverleaf raised trips completed by
  10:00 from 380 to 450 in one test (later runs vary by ±10%). The diamond's
  ramp junctions are where the queues form.
- Interchanges orient themselves to the highway, so there is no separate
  rotate; flip swaps entry loops for exit loops.
- V7 findings: in the demo town, property tax dominates (about $35k of
  $45k a day), upkeep takes about a quarter, and the town grows by about
  100 homes a day until jobs run out. Growth needs no player input, so
  congestion arrives on its own.
- V8 findings: in Old Harbor one 1.6 km crosstown expressway displaces
  about 100 households (44 rowhouse blocks), more than the starting capital
  allows, so players build out of town first and come back with ribbons.
  Routing through downtown towers is ruinous even with federal aid.
- V9 findings: MOBIL lane changes added about 5% throughput in the demo
  town. Buses only win where parking is scarce: in Sprawlville nobody
  rides; in Old Harbor a three-bus downtown loop fills up by 08:00 and
  needs about twice as many buses. Drive-through queues spill onto the
  stroad at lunch.
- V10 findings: the 20k-driver grid runs at about 5 ms per step. The hot
  spots were V8 deopts in the big per-car loop, A* allocation with a loose
  heuristic, O(buildings) errand scans, and O(n²) road crossing checks.
  The remaining cost is rebuilding the whole lane graph on each edit
  (about 350 ms at 20k), which an incremental rebuild could fix.
- Post-V10: easier interchange design (smart ramps that follow traffic
  direction and pick the right carriageway, direction arrows, template
  sizing, a movement checker that names missing movements) and a richer
  downtown (tower styles, apartments, clustering growth).
- Backlog: incremental lane-graph rebuilds, street parking, parking minimums (needs variable lot layouts),
  route paths drawn along the roads, transit cuts in the career.
- Not built yet: saving, lane changing beyond
  simple gap checks, drive-through queues, fuel stops.
