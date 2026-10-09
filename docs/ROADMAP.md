# Roadmap

Each milestone ends with something playable and measurable.

| # | Milestone | Contents |
|---|---|---|
| **V0** ✅ | Foundation | Vite + TS + Three.js; worker plumbing; orthographic camera (pan, zoom, rotate); render-on-demand; perf overlay |
| **V1** ✅ | Roads | Curve-based network; straight & curve tools; snapping; auto-junctions; road types; elevation levels & overpasses; Add/Remove lane; bulldoze; merged road meshes |
| **V2** ✅ | Places & parking | Subdivisions with driveways; MegaMart, office park, strip mall, Burger Barn, Gulp Gas with parking lots; access points |
| **V3** ✅ | Traffic core | Lane graph & connections; IDM car following; first-come junctions with conflicts; A* routing; parking-to-parking trips; full-day schedules; instanced cars with GPU interpolation |
| **V4** ✅ | Feedback | Traffic data view; stats panel; induced demand; parking search & circling |
| V5 | Junctions | Priority roads, traffic signals, roundabouts; junction inspector |
| V6 | Highways | Highway tool that draws paired carriageways; interchange templates (diamond, parclo, cloverleaf, trumpet, stack) with rotate / mirror |
| V7 | Growth & economy | Sprawl growth AI; taxes, upkeep, corporate deals; approval |
| V8 | Moses mode | Pre-built city scenario; eminent domain; political capital |
| V9 | Transit & parking policy | Buses, lane changing (MOBIL), street parking, parking minimums, drive-through queues, gas stops |
| V10 | Scale | Level of detail for distant cars; save/load; 20k+ drivers |

**Status:** V0–V4 are done as a vertical slice.

Findings from the slice that shape the next milestones:
- Junctions, not lanes, are the bottleneck: widening the stroad and avenues
  raised rush-hour speed only from 21 to 24 km/h. Signals and interchanges
  (V5, V6) will be the stronger levers.
- Cars that wait 45 s at a junction re-route through another exit; proper
  priority rules (V5) will reduce this.
- Not built yet: priority/signals, interchange templates, money, saving, lane
  changing beyond simple gap checks, drive-through queues, fuel stops.
