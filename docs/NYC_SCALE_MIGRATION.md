# New York at 1:1: migration design

New York is 40 km of map across 50 km of ground (scale 0.8). Every other city is 1:1. This is how New York's save
would move to 1:1. **Nothing here is implemented, and no save has been changed.** `nyc-scale-before-after.svg` beside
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

## Testing

1. Download the live world from City Hall (`/api/admin/save.json`), which needs `ADMIN_KEY`, and work on a copy.
2. Run the checks above on it, adding the kinds of data the fixture lacks to the fixture as well.
3. Check that every id survives, that each building is the same distance from its road, and that a player's work counts
   the same before and after.
4. Run it on a test server, with a browser and a phone, before and after an hour of growth.
5. Add it as save version 11, which also covers single-player New York saves in browsers.
