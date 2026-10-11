# Known bugs

Logged for later. Newest first.

## Rendering

- **MegaMart sign reads backwards.** The sign faces the parking lot, so from the
  default camera angle we see its back, where the texture is mirrored. Fix: draw
  the back face with its own unmirrored texture (or a blank panel).
- **Creek loops.** Creeks are contour lines of a noise field, so some close into
  rings around a hill. Real creeks don't do that. Fix: drop contour components that
  never reach the map edge or a larger body of water, or trace creeks downhill.
- **Grass patches downtown.** Small grass gaps remain between plazas inside
  downtown blocks, because the urban paving grid (8 m cells, ≥3 dense lots within
  55 m) misses block interiors near the edge of the cluster. Fix: fill paved-cell
  holes enclosed by roads, or pave whole blocks bounded by streets.

- **No animation when a bridge is restyled.** Rebuilding a bridge from the
  inspector keeps the segment id, so `demolish()` in `main.ts` sees nothing
  removed and the old structure just swaps out. Fix: in `Hud.restyle`, feed the
  old segment's chunk (`segmentChunk`) to `Demolitions.add` before
  `restyleBridge`.

## Tunnels

- **Junctions near tunnel portals.** A tunnel skips crossing detection when it's
  built, but a road drawn across it later goes through `firstCrossing`, which
  compares heights with `levelAt`. Near a portal, where the tunnel is still
  shallow, the heights are close enough to make a junction. The tunnel segment is
  then split, and each half gets its own full dip profile. Fix: never junction
  with a `tunnel` segment except at its end nodes, or reject roads that cross a
  portal ramp.
- **Portals can be placed in water.** Nothing checks that a tunnel's ramps are on
  dry land, so a portal can open in the river. Fix: in the road tool's draft
  check, set `draftErr` when `waterDepth` is above about -3 along the first or
  last `TUNNEL_RAMP` metres of the curve.
- **Trees over tunnels are approximate.** `Trees.update` lets woods grow over the
  middle 60% of a tunnel's samples rather than exactly over the bore beyond the
  portals. Fix: use `portalSamples` (as `blocked()` does).

## Bridges and water

- **Splitting a bridge doubles its hump.** A junction made in the middle of a
  bridge splits the segment; both halves keep `bridge` and each climbs and falls
  on its own. Fix: like tunnels, only allow junctions at bridge end nodes, or put
  the bridge profile on a span id shared by its pieces.
- **Interchange ramps don't become bridges.** `buildInterchange` calls
  `net.addRoad` directly, bypassing `World.spanWater`, so a ramp over water stays
  flat on the surface. Fix: run `spanWater` on the new ramp segments (or reject
  interchange plans that put ramps in water).
- **The water map is fixed.** The river, lakes and coast are hard-coded in
  `src/world/water.ts`, so every new game has the same geography. Fix: generate
  the river path and lakes from the game seed, and save the seed.

## Gameplay

- **Demo city gridlocks by mid-morning.** A headless run of the demo shows
  average speed falling from 25 km/h at 06:30 to about 5 km/h by 11:00, with
  roughly 1,700 cars still on the road. The worst links are the avenues: Elm
  Avenue (x ≈ -110), the uptown avenues (x = 790 and 1010), and the avenue
  leading to the estuary suspension bridge, all running at 1–5% of their speed
  limit. This was already the case before the parking and carry-over changes;
  those raised completed trips from 320 to 730 by 11:00. Likely causes:
  spillback deadlock at junctions, plus every commuter funnelling across a few
  river crossings. Fix: find the first jammed junction, check gap acceptance
  and spillback rules, and consider a deadlock breaker.
- **Schools can land on a stroad.** `Growth.addSchool` asks `placeCommercial`
  for avenue or stroad frontage within 700 m of a random house, so a school can
  end up next to a strip mall. Fix: score frontage by the number of houses within
  ~500 m, and prefer avenues.
- **Gaps at street ends.** `World.subdivide` leaves the first and last 13 m of each
  segment empty, so short spine pieces between cul-de-sacs lose a lot at each end.
  Fix: fill corners from the cross street, or shrink the margin where the
  neighbouring segment continues straight.
