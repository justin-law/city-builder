# Zoning: plan for review

Status: **Phase 1 (frontage zoning, option C) is built.** Phases 2 and 3 are still proposals.

**Industrial** was added later as a sixth zone: warehouses and factories on avenue and stroad frontage, about one
warehouse per 260 households and one factory per 420. They cluster, prefer land near a highway ramp, and new homes
avoid lots beside them. Each one bases two or three trucks at its loading docks; the trucks spend the day running
to docks elsewhere (MegaMarts built from now on have two, and other industrial sites) and back.

## Today

- **You place buildings by hand** from the Build menu: Subdivision, MegaMart,
  Office Park, Strip Mall, Fast Food, Gulp Gas.
- **The growth model (`src/world/growth.ts`) also builds on its own.** Every game
  hour it:
  - adds houses when there are spare jobs;
  - lays new subdivisions (pods of streets and cul-de-sacs);
  - builds offices or downtown towers when there are spare workers;
  - adds apartments near downtown;
  - adds retail in proportion to rooftops;
  - sends corporate deals (MegaMart, office parks) that you accept or decline.
- **The problem:** you can't say *where* growth goes or *what kind*. Your only
  levers are roads (frontage attracts buildings) and placing buildings yourself.

## Goal

You decide **what is allowed where**. The game decides **what gets built, when,
and in what form**, based on demand, land value and access. That matches the
game's theme: the rules you write (density limits, parking minimums, single-use
zoning) shape the city, and their side effects show up in the traffic.

## Zone types (shared by every option)

**Residential**
- Low: houses and pods.
- Medium: rowhouses and small apartments.
- High: apartment blocks.

**Commercial**: one group for all retail, as you asked.
- The game picks the format from the site:
  - Stroad corner → strip mall, fast food, gas.
  - Main street → shop rows.
  - Big lot near a highway ramp → MegaMart, via a deal.
- Density setting: Neighbourhood (shops, cafés), Corridor (strips, pads,
  drive-throughs), Regional (big boxes, power centres).

**Office**
- Office parks; towers once a downtown exists.

**Mixed use** (optional)
- Shops on the ground floor, apartments or offices above. Only on streets and
  avenues.

**Civic**
- Schools, parks. The game places them; you can protect land for them.

## Options

### A. Paint zones (SimCity style)

You pick a zone type and brush over land near roads. Parcels are carved out
along the frontage automatically. Each hour, demand meters (R / C / O) decide
how much grows. Each zoned parcel is scored by access, land value and its
neighbours, and the best ones get built. Unzoned land stays empty, apart from
farms and woods.

- **Pros:** familiar and very direct. "Why is nothing growing" is easy to show
  with demand meters.
- **Cons:** the most UI work (a brush, zone overlay rendering, parcel
  splitting). Can feel like micro-management on a 3 km map.
- **Effort:** large.

### B. Zone districts with rules (land-use plan)

You draw a district polygon (click corners) and pick a preset:
- Suburban Residential
- Commercial Corridor
- Downtown
- Office Park
- Mixed Use

Each preset has dials:
- density / height cap
- **parking minimum** (spaces per home or per 100 m²)
- setback
- lot size
- drive-throughs allowed

Developers fill the district over time, and their layouts follow the rules. A
parking minimum of 4 per 1000 ft² literally paves big lots; dropping it lets
buildings sit closer together and makes transit viable. You can see this
directly in the traffic.

- **Pros:** fewest clicks for a big map, and the strongest tie to the game's
  message. The dials give interesting trade-offs: tax base vs traffic vs
  approval.
- **Cons:** rules are more abstract than painting, so each dial needs clear
  feedback, such as a preview of a typical lot.
- **Effort:** medium-large.

### C. Zone road frontage

With a zone tool, click or drag along a road to zone both sides (or one side)
of it. Each road segment carries a zone tag per side. Growth only builds on
tagged frontage, and the tag picks the building family. Subdivision pods
inherit Residential-Low. New roads you draw come unzoned, or with a default you
choose.

- **Pros:** fits the current growth code best, since growth already works per
  road frontage (`frontage()` / `placeCommercial()`). Least new UI: the roads
  carry the zones, and the overlay is a coloured kerb stripe.
- **Cons:** can't zone the inside of a big block directly (that's done by
  zoning its streets). Less precise than painting.
- **Effort:** small-medium.

### D. Approve developer proposals

You don't paint anything. Developers send proposal cards ("Strip mall at Elm &
5th: 60 jobs, 220 parking spaces, +$12k/day tax") and you approve, reject or
counter. A counter could be "half the parking", "add a bus stop" or "make it
mixed use". This extends today's corporate deals to every project above a
house.

- **Pros:** very little UI, lots of character. It suits the political flavour
  of the Master Builder career.
- **Cons:** a lot of clicking as the city grows, and you don't directly control
  *where*. Best as a complement to A, B or C rather than on its own.
- **Effort:** small (the deal system exists).

## Recommendation

**C now, then the rules dials from B, with D for big projects.**

1. **Phase 1: frontage zoning.**
   - **Tool:** a Zone tool with Residential (Low/Med/High), Commercial, Office
     and Mixed. Click or drag along roads; right-click to unzone.
   - **Overlay:** a thin coloured kerb stripe, plus a zone view toggle like the
     traffic view.
   - **Growth:** only builds on matching zoned frontage. Commercial picks the
     format from the road type and nearby demand. Subdivision pods are
     Residential-Low.
   - **Menu:** the Build menu shrinks to Zone, Subdivision (developer street
     pattern) and Civic. MegaMart and office parks still arrive as deals, but
     only on Commercial-Regional or Office frontage.
   - **Demand meters** for R / C / O in the top bar.
2. **Phase 2: zoning rules.** Per-zone dials:
   - parking minimum
   - height / density cap
   - drive-throughs allowed
   - setbacks

   Layout functions read these, so parking lots shrink or grow and buildings
   change form. Approval and traffic respond.
3. **Phase 3: proposals.** Projects above a size threshold arrive as cards
   (today's deals, generalised), with counter-offers tied to the rules.

## Questions for you

1. Which option, or mix, do you want? Is the recommendation the right order?
2. Should hand-placing specific buildings stay as a "sandbox" option, or go
   entirely?
3. Do you want the policy dials (parking minimums etc.), or keep zoning purely
   about land use?
4. Should zoning cost money, or need approval in the Master Builder career, e.g.
   rezoning a neighbourhood costs political capital?
