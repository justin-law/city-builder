# New York at 1:1: migration design

Status: **done another way.** The live New York moved onto the plane (`docs/SEAMLESS.md`, `server/planeMigration.ts`); this design and its trial on a copy are kept as a record.

New York is 40 km of map across 50 km of ground (scale 0.8). Every other city is 1:1. This is how New York's save
would move to 1:1. `nyc-scale-before-after.svg` beside
this file shows the result at the same scale as today.

## The transform

Each position goes to its true place on Earth and back into flat metres: `toLonLat` (New York's old projection), then
`toLocal(origin, place, 1)` (`world/geo.ts`). That is about a 1.25 stretch, and it also retires New York's old
projection, which is up to 149 m from a plain stretch at the map's edge. Locally the stretch is 1.244 to 1.253, and a
road's direction turns by at most 0.19 degrees.

| In the save | What happens |
| --- | --- |
| Road nodes, curve controls (`c1`, `c2`, `whole.c`) | Transformed. Curves keep their shape with radii 25% longer. |
| Lanes, road widths, `port` offsets at ramps | Unchanged: real size. |
| Buildings: lot corner, parking spaces, queues, access point | Move together, by how far the point on their road (`access.seg`, `access.t`) moved. Same size, setback and turn. |
| Blocks, paving, yard trees | Unchanged: they are in the lot's own coordinates. |
| Zoning | Unchanged: it is per road side. There is simply more frontage. |
| Water | Same outlines, re-projected. Channel half widths and lake radii times 1.25. A new water name; the old one stays for old saves. |
| Terrain, hills, foliage stamps | Position transformed, radius times 1.25. Can exceed the brush maximums (60, 120, 80 m). |
| Plots held | New grid cells that fall on old holdings: more of them, and not reversible cell for cell. |
| Transit stops | Transformed. |
| Deals (`at`) | Transformed. |
| Traffic | Not saved: drivers wake at home on the new roads. |
| Map record | Half width 25000, scale 1, downtown transformed, inner ring times 1.25. |

Outside the save, these also hold positions: the city's `actions.log` and `moderation.json` (place card history and
reports), photos (`server/photos.ts` on main), and shared links (`/@x,y`). Old links would land in the wrong place.

## Measured on a copy of a seeded fixture

`scripts/seed-nyc.mts` with 10 towns and one game hour. This is **not** the live world. It has no terrain, hills,
foliage, transit routes, ramps with `port`, or stacked roads.

| | Before | After |
| --- | --- | --- |
| Buildings | 2548 | 2548 |
| Households / jobs | 8765 / 11282 | 8765 / 11282 |
| Road segments / nodes | 878 / 776 | 878 / 776 |
| Road length | 212.5 km | 265.7 km (+25%) |
| Zoned frontage still free | 36.3 km | 57.3 km (+58%) |
| Plots held | 19 | 31 |
| Buildings touching water or off the map | 0 | 0 |
| Overlapping building pairs | 9 | 0 |
| Road centrelines through a lot | 0 | 0 |
| Roads over water without a bridge, or bridges over no water | 0 | 0 |
| Drivers, after 5 simulated minutes | 6056 | 6056 |
| Average trip figure | 86 | 98 (+14%) |
| Simulation step | 0.45 ms | 0.49 ms |
| Save size | 5.41 MB | 5.53 MB |

Positions round-trip to within 2e-9 m.

## What breaks or distorts

- **Everything looks sparser.** Buildings stay their size while the ground under them grows 56%. Houses get gaps
  between them, and Midtown's packed blocks open up. This is the main cost: see the picture.
- **Growth will fill the gaps.** There is 58% more free zoned frontage, so building counts, and with them the
  simulation's cost, will climb after the migration.
- **Commutes get longer**, and with them traffic and the economy's figures.
- **Shores move slightly.** The wobble on shores comes from local coordinates, so it changes (up to about 14 m), which
  could put something near a shore into water. None did on the fixture.
- **Phones.** Map-wide structures (water, trees, minimap) cover 56% more ground. Not measured. The same applies to every
  new 1:1 city, so it needs measuring before any of this ships.
- **Code, more than data.** `SCALE` and `fromLonLat` feed `buildNYC`, `manhattan.ts` and `nycTransit.ts`, and a test pins
  a hash of New York's water. New worlds on New York would need redoing at 1:1, or a second record kept for old saves.
- **Tabs left open** on an older page cannot play the new water. They need a reload.

## Reversing it

- Positions: exact, by the inverse transform.
- Plots and stamp radii: not exact.
- In practice: a city takes a `start` backup before it touches anything, so going back means restoring that file and
  losing what was built since.

## Options

1. **Stretch only.** As above. Nothing lost, simple, everything sparser, and growth fills it in over time.
2. **Stretch, and rebuild the map's own Midtown.** Player work as in 1. The day-one downtown nobody built is laid out
   again at 1:1 (as `rebuildDowntown` does, leaving land players hold). Midtown stays dense; player neighbourhoods get
   gaps. Recommended.
3. **Keep neighbourhoods tight.** Move each cluster of player work as one piece, stretching only the roads between
   clusters. Best look, and the most risk: clusters joined by roads have no clean borders, and needs its own design.
4. **Start New York fresh at 1:1 and move only player work.** Cleanest map, but loses anything that isn't clearly a
   player's, and growth since day one.
5. **Leave New York at 0.8.** No risk now. New York could not join a seamless world without this same work later.

## Option 3 in detail: keep neighbourhoods tight

Justin's pick (2026-11-03). The land still has to grow 25% each way. Instead of spreading that evenly, it goes between
neighbourhoods: each one moves as a single piece to its true place, and the new ground opens up around it.

### Finding neighbourhoods

- Two lots belong together if they are within a set distance of each other (about 120 m, to be tuned on the prototype)
  or front the same road piece, unless water or a bridge lies between them. Single lots count as very small neighbourhoods.
- Every road piece that a lot fronts joins its neighbourhood, with both of its ends. So do short dead ends off it.
- A piece may be at most a set width across (about 2 km to start). A bigger one is cut along its emptiest line.
  This is the main dial: a piece of width W opens a gap of about W / 4 at its edge, and its edges sit up to W / 8 from
  their true place. At 2 km that is a 500 m gap and 250 m out.

### Moving things

- **A neighbourhood:** one offset for everything in it, the one that puts its middle at its true place (the transform
  from earlier in this document). Distances, angles and lot sizes inside it do not change at all. It does not turn: the
  worst turn anywhere is 0.19 degrees.
- **Everything else:** nodes outside neighbourhoods go to their true place, blended near a neighbourhood towards its
  offset over a taper at least as wide as the piece (and no less than about 600 m). Within a piece the blend is exactly
  its offset, so there is no jump. The taper is what keeps the land from folding over itself: the offset changes by at
  most a quarter of the distance travelled.

### Reshaping roads

- **Inside a neighbourhood:** moved whole. Same shape, same length.
- **Between neighbourhoods (links):** ends go where their nodes go, and the curve turns and scales with the line between
  its ends, so a straight road stays straight and a curve keeps its shape. Junction angles can change slightly where a link
  meets a neighbourhood, and a road running past a piece picks up a gentle S-bend. The sharpest change gets measured.
- **A road piece cut by a neighbourhood boundary:** lots stay with their side, and the gap opens along the road between
  them. Each of those lots gets a new place on its road (`access.t`), and its setback stays as it was.
- **Highways over a neighbourhood:** these may no longer clear what they used to pass over, so each is checked.
- Ids, lanes, widths, zoning, bridges, levels, owners and dates are unchanged. No road is added or removed, so the graph
  drivers use is the same.

### The new ground

It stays open: plain land with its trees, no zoning, no new roads. Links that were zoned keep their zoning, so growth can
fill those by itself; other land waits for players. Water and shores are in their true places. Nothing is invented on
anyone's behalf.

### Player work and transit

- Player work is treated like any other: it keeps owners, dates and ids, so moderation, undoing a player and search all work.
- Rollback and place cards read `actions.log` and reports by position, so those move by the same offsets. So do photos.
- Terrain, hill and foliage stamps go with their neighbourhood at the same radius, or with the blend at 1.25 times it.
- Transit stops go with their neighbourhood or the blend. Lines then run on the reshaped roads. Tunnel and rail legs need
  checking, since stations on either side of a gap get further apart.
- Plots held: every new grid cell on land a player held. Only for the old plot rules.

### Risks

| Risk | Check |
| --- | --- |
| Lots end up in water: a piece can sit on a bay or lake whose shore moves | Buildings in water, and water between split pieces |
| Waterfront work ends up inland (piers, ports, ferries): a piece keeps its size while its shore moves outward | Waterfront lots, how far their water went |
| Moved roads hit other pieces, as pieces are not convex | Roads through lots, overlapping lots, by level |
| Kinks in fast roads, or ramps at odd angles | Sharpest change at each node, by road type |
| The answer depends on the world's shape: a dense live world could be one huge piece that gets cut | Piece count and sizes on the live save, and the gaps it opens |
| Different runs give different pieces | The transform must give the same result each time, and one run decides it |
| More code than a stretch | Keep it in one pure function, covered by tests |

### Validating

The same before and after numbers as the stretch, and the same picture, plus: every piece's internal distances unchanged,
setbacks unchanged, how far each lot is from its true place, gap sizes, sharpest junction change, and transit stops still
on roads. A real run needs the live save.

### Prototype results

A throwaway script, on a copy of the seeded fixture, with a test bus line and some hill and foliage stamps added.
Not in the code. `nyc-tight-before-after.svg` is the picture.

| | Before | After |
| --- | --- | --- |
| Buildings | 2548 | 2548 |
| Households / jobs | 8765 / 11282 | 8765 / 11282 |
| Road segments / nodes | 878 / 776 | 878 / 776 |
| Road length | 212.5 km | 255.1 km |
| Zoned frontage still free | 36.3 km | 38.8 km (a stretch gave 57.3) |
| Buildings touching water or off the map | 0 | 0 |
| Overlapping building pairs | 9 | 9 (the same as before: spacing is kept) |
| Road centrelines through a lot | 0 | 0 |
| Roads over water without a bridge, or bridges over no water | 0 | 0 |
| Bus stops over 60 m from a road | 0 | 0 |
| Drivers, after 5 simulated minutes | 6056 | 6056 |
| Average trip figure | 93 | 108 |

- 19 neighbourhoods, the widest 1164 m. None was cut. The same input gives the same pieces.
- Inside a piece, distances change by under a nanometre, and setbacks by nothing.
- Lots are on average 53 m from their true place, and 161 m at worst.
- 337 road pieces moved whole and 541 were reshaped. Direction changed under 1 degree on 770 of 878, and over 10 degrees on
  3 (the worst 19.7). Those are short pieces of avenue beside a neighbourhood. An avenue passing one gets a visible bend.
- The first version of the taper flipped short roads, by 175 degrees, where two pieces are close. The nearest piece now
  dominates, which fixed it. Any real version needs that check as a test.

**Cutting is not sound yet.** Nothing on this fixture needed cutting, so it was forced with a 300 m limit. Inside each piece
all stayed exact, but cuts through the middle of a road broke the rest: setbacks changed by up to 85 m, roads ran through
lots (69 samples), and roads turned up to 64 degrees. Cuts need to follow existing cross streets, and lots on a cut road
need to stay attached to it. Whether the live world needs cuts at all depends on how far its built-up areas join up, which
the live save will show.

Not covered yet: ramps with `port`, stacked roads, terraforming, rail and subway legs, waterfront work, and phones.

### On a copy of the live world (2026-11-03)

`src/world/nycScale.ts`, run by hand with `scripts/migrate-nyc-scale.mts`. Never on loading a world. The copy was taken from
the live server at format 11, and tower zones came through. What changed from the design above:

- **Roads carry the turn.** Along a road between junctions, the offset changes gradually over its whole length, and handles
  at a joint are set in one line. So a joint becomes a curve.
- **It checks its own work.** Anything a try would twist (over 30 degrees, or badly stretched or squashed), overlap by more than
  a quarter of a metre, or run a road through, is kept in one piece, and it tries again. It took 18 tries and 47 s.
- **Cuts avoid lots.** A cut costs by the lots on the roads it crosses, and never crosses a ramp or a deck, or what must stay
  together. If it can't, the piece stays whole, wider than the cap.
- **The shore settles last.** Lots or roads the water reached get ground under them; a bridge over no water becomes a road.

| | Before | After |
| --- | --- | --- |
| Buildings | 6753 | 6753 |
| Households / jobs | 78944 / 81864 | 78944 / 81864 |
| Road segments / nodes | 2799 / 2410 | 2799 / 2410 |
| Road length | 464.5 km | 518.7 km |
| Zoned frontage still free | 133.5 km | 133.7 km |
| Buildings touching water | 2 | 0 |
| Overlapping building pairs | 78 | 87 (the 9 new ones are wall to wall, moved 0.1 m) |
| Roads through lots | 17 | 17 (none new) |
| Roads over water without a bridge | 2 | 0 |
| Bus stops over 60 m from a road | 0 of 64 | 0 of 64 |
| Drivers, after 5 simulated minutes | 41237 | 41237 |
| Employed | 63447 | 63339 |
| Average trip figure | 191 | 194 |

- **Neighbourhoods:** 50, the biggest 2785 lots across 4.16 km. Three are over the 3 km cap because a cut would break something.
  One cut was made, across 9 roads, and 16 lots slid along their roads, with setbacks unchanged.
- **True place:** lots are 244 m from it on average and 566 m at worst, and road nodes 233 m and 658 m.
- **Joints:** of 1372 joints between two roads, none got more than 1 degree sharper. Whole road pieces: 109 changed direction by
  over 5 degrees, and 3 by over 20. Four road pieces have a tighter curve, the tightest two a 100 m highway piece now 160 m,
  with a 17 m radius.
- **Ramps, speed-change lanes, decks:** all 234 unchanged in length. Tunnels unchanged. 13 of 36 bridges now cross no water
  and became roads.
- **Terrain:** 77 patches of ground added, for 3398 stamps of 6000. Stamps outside a piece grew by 1.25: 2822 of 3321 terrain,
  720 of 843 hills (same height), 71 of 95 foliage.
- **Transit:** all stops on their roads. Of 10 lines, 8 are the same length, and 2 longer (the longest metro from 5.9 to 6.6 km).
- **Waterfront:** of 202 lots within 40 m of water, 125 still are. The worst is now about 1240 m from it. None of the 77 depends on
  water: the live world has no cargo ports, its one hydro dam kept its water and still passes `siteError`, and nothing in
  growth, the economy or desirability reads distance to water. A port placed before the move would need checking on another world.

**Records:** `--records` on the script moves `actions.log`, reports and photos (pin, camera and Street View eye together) by the
same offsets, into another folder. Nothing else in `moderation.json` has a place. A photo's picture is unchanged, so it may show
surroundings that have since opened up.

**The first start** on a server with no registry does all this by itself (`seedRegistry`): it reads `DATA_DIR/region.json`, writes the moved
world and records to `shards/nyc`, and writes the registry last, so a start that stops half way does it again. The old files stay.

**A new New York** on the shard host starts at 1:1: `buildStart` builds it as ever and moves it the same way (`nyc-true` in
`region.ts`), so new and migrated worlds match. A New York saved at 0.8 stays that way until moved, which the registry allows.

**Single player:** a new New York (`?mode=nyc`) is built and moved the same way (`buildTrueNYC`). The full Manhattan (the modes played on New
York) is stretched evenly instead: it is so dense that it would be one piece 15.5 km wide, up to 2 km from its true place, with 49 bridges no longer
over water and 378 patches of river filled in. It has no player work to keep tight, so its buildings stand further apart instead, with growth to fill
in. A city already saved in a browser stays on the map it was made on, at 0.8.

**New worlds get bridges, not fill:** where the water reaches a road, `buildTrueNYC` (`bridges`, then `World.bridgeCrossings`) puts in a bridge, in one
style across the crossing, if the water is at least 5 m deep and no lot's door is within 60 m of it. Shallower water, ramps and those roads still get
ground. Moving a saved world (the server's first start, `scripts/migrate-nyc-scale.mts`) still fills, as the live world's move did.

**The live world's strips:** `server/liveBridges.ts` runs once on starting, marked by `shards/nyc/bridges-done.json` (delete it to run it again). It knows
the move's patches because each stands exactly on a road's curve. A run with zoning, a lot's door, a building, another road or a stop on it stays, and the
log says why. The world before it is kept in `shards/nyc/pre-bridges.json.gz`, outside the backups, so it is not pruned: restore by unzipping it over
`region.json` with the server stopped. If it fails, the world is untouched and the server starts.

**Not done:** old shared links.

## Testing

1. Download the live world from City Hall (`/api/admin/save.json`), which needs `ADMIN_KEY`, and work on a copy.
2. Run the checks above on it, adding the kinds of data the fixture lacks to the fixture as well.
3. Check that every id survives, that each building is the same distance from its road, and that a player's work counts
   the same before and after.
4. Run it on a test server, with a browser and a phone, before and after an hour of growth.
5. Add it as save version 11, which also covers single-player New York saves in browsers.
