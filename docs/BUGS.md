# Known bugs and rough edges

Logged for later. Planned features are in `docs/ROADMAP.md`; what online play
does not do yet is in `docs/ONLINE.md`.

## Online

- **The admin page is open to anyone who finds it** (`/cityhall`, linked from
  the version number on the main menu). It can reset passwords, delete
  accounts, change treasuries and restore backups. That is as asked, for a
  server among friends; set `ADMIN_KEY` in the server's environment to lock
  it. It must be locked before strangers are let in.
- **Restoring a backup relies on the host restarting the server** (Railway
  does). Run by hand, the server just stops and has to be started again.
- **Backups live on the same volume as the save.** They guard against a bad
  deploy or a bad edit, not against losing the volume.
- **Each terraforming stroke online is one command per disc**, and a dragged
  stroke can send dozens. There is no rate limit.

- **A browser player can be taken over by whoever asks first.** Players from
  before accounts are ids that every client can see; creating an account with
  that id (which the game does from the browser that holds it) takes its land.
  Once taken it can't be taken again. Fine among friends.
- **No password reset.** Whoever runs the server can delete the account's
  entry in `accounts.json`; the land stays under the old id.
- **The sign-in throttle trusts the forwarded address**, so it can be dodged.
- **The online economy is unbalanced by design guess**: see the backlog in
  `docs/ROADMAP.md`. A two-bus route costs more to run than a street of
  houses pays.
- **Treasuries can go negative** while online if running costs exceed taxes;
  the only consequence is that nothing can be built.
- **Everyone's treasury is sent to every client** with the plot data.
- **Vehicles vanish when zoomed out.** They are only sent when the view is
  narrower than 4.5 km, and at most 4,000 moving ones at once.
- **A car waiting at a red light counts as standing**, so it is re-sent each
  time it stops (ten bytes). Harmless; noted because it looks odd in a trace.
- **The whole road network is sent whenever any road, zone or junction
  changes** (not for buildings any more). Fine at this size. Fix: differences.
- **Vehicle updates are still ten a second.** Five, with the browser smoothing
  between them, would halve what is left of the bandwidth.
- **Every road edit pauses traffic briefly** while the lane graph is rebuilt
  for the whole map (about 0.1 s on a 900-segment region, growing with size).
- **Undo online is kept in memory**: a server restart forgets what could be
  undone. It refuses when the road has been cut by a later one.
- **An undone road leaves the junction points** it cut into the roads it met.
- **Nothing reclaims the plots of a player who never returns.**

## Plots and the region

- **A saved region gets the current downtown once, automatically**, when the
  server starts (roads and buildings inside the grid are replaced; nothing
  else). It is skipped, with a line in the log, if a player holds a plot
  inside downtown.
- **Only two kinds of building come in any size** (storefronts and walk-up
  apartments, 10 to 40 m wide), and only the downtown generator builds them
  to fit a gap. Growth on zoned land still places them at their standard
  20 m, so a leftover strip narrower than that stays empty.
- **Regional avenues jam before downtown does.** By design, but the default
  control where a suburb's avenue meets a regional avenue is traffic lights,
  which is the first thing to clog. Players can change it to priority.
- **People who walk are not drawn**, and a walker whose next trip is a long
  one is given a lift with their car, as bus riders are.
- **Approval still expects 40 km/h**, which a downtown of 150 m blocks never
  reaches at rush hour; a region with few suburbs sits near 60 to 70%.

- **An interchange only checks that its centre is on your land**, so its
  ramps can be built across a neighbour's plot (single-player Region; online
  every ramp is checked).
- **Lane changes, junction controls and bus routes are allowed on any road**
  in the single-player Region, whoever holds the land.
- **Other players' plots are empty in the single-player Region**: there is
  nobody else there.
- **Streets developers laid on plots before this was stopped are still
  there** in older online worlds. Their owner can bulldoze them.
- **A player's own road across two of their plots is one piece**, zoned as
  one; only roads that cross a border are cut there when the region is built
  or loaded, not roads built later.
- **Lots on a grid can leave an unused strip** at the end of a road, up to a
  lot's width.

## Living conditions

- **Pollution is drawn in 100 m squares**, so the smog view is blocky up
  close, and a plume's lean with the wind is hard to see.
- **Utilities are one pool for the whole region**: where a plant stands only
  matters for its pollution, not for who it serves.
- **Old saves start every home at middle income** and drift from there.
- **Income drift has only been seen in tests**, not over a long play session.

## Vehicles

- **Parking manoeuvres are drawn, not simulated.** A car pulling in crosses
  the lot in a smooth curve and may pass through parked cars or the corner of
  a building; nothing waits for it. Checked by measurement and by plotting
  the paths, not by watching it live in the game.
- **A car leaving a space slides to its lane** rather than reversing out and
  turning: its position closes on the moving car while its heading swings
  round.
- **Lane changes are still a sideways step** in the simulation (the picture
  smooths them a little).

## Industry and trucks

- **MegaMarts in saves made before trucks have no loading docks**, so trucks
  there only run between industrial sites until a new MegaMart is built.
- **Trucks are drawn rigid**: the trailer doesn't articulate on corners.
- **Industry affects nothing but jobs** (and, since V14, pollution): no
  approval or budget consequences.

## Interface

- **Whose traffic is online only.** The server knows where each car lives;
  the single-player worker doesn't report it.
- **Whose smog blames the land a source stands on**, and for a highway
  whoever's cars are on it. Ordinary roads make no pollution in this model, so
  a town's commuters only show in the smog view where they use a highway.
- **A road with no cars on it is drawn white** in the whose-traffic view.

- **Touch has only been tried in an emulated phone window.** With a tool in
  hand a Build / Move switch appears: in Build a finger uses the tool (tap,
  or press, slide and lift); in Move it drags the map, the tool aims at a
  crosshair in the middle of the screen, and Place builds there. Two fingers
  always move and zoom.
- **Explanations (influence, approval, demand) open on hover or on a tap**;
  on a phone they stay until something else is tapped.
- **The minimap is north-up while the camera is turned 45 degrees**, so the
  white rectangle is the camera's bounding box, not its true outline.
- **On a phone the cards share the lower third of the screen** and can cover
  an open tray; close one to see the other.
- **Requests never expire** and are only checked once a game hour (four real
  minutes), so the reward can arrive a little after the deed.
- **Filled land stays bare**: no trees grow back on it.

- **The road-drawing preview and the traffic overlay keep their old colours**,
  which don't match the Soft Diorama palette.

## Highways and the Connect tool

Checked by the interchange lab (`npm run lab`, and the same checks as unit
tests): 36 real-life layouts, each built by the planner and tested for every
movement being drivable, dead ends, kinks and steps at joins, grades, decks
sharing space, and room to weave. Two of them are also driven by a morning's
simulated commuters. Known limits:

- Left turns between two highways are either all loops or all flyovers; the
  tool does not mix them (a real "cloverstack").
- U-turns are never built: at a shallow crossing (under 40 degrees) or a Y,
  only the easy turns exist.
- A trumpet's loop is 42 m in radius (about 25 km/h); a cloverleaf's 38 m.
- Three or more picks are solved a pair at a time, so a crowded site can
  leave movements out (the tool says which).
- Ramps are checked against roads and each other, not against water or
  buildings other than to price the buyouts.
- A highway narrowing into a ramp at its end is drawn as a plain taper with
  no lane lines on it.
- Hand-drawn ramps (the Ramp road type) leave a highway at 10 degrees and
  climb from the first metre; only the tool's ramps stay level until clear.
- Not checked on a phone, nor online against the live server.

## Rendering

- **Shadows fall on the ground only.** A tower does not shade its neighbour's
  wall or roof. Fix: shadow maps, or accept it.
- **Trees pop in** when a tile is first planted (a few tiles per frame as the
  camera moves), and disappear altogether when zoomed far out.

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

- **Schools can land on a stroad.** `Growth.addSchool` asks `placeCommercial`
  for any frontage within 700 m of a random house (busier roads score higher), so a school can
  end up next to a strip mall. Fix: score frontage by the number of houses within
  ~500 m, and prefer avenues.
- **Gaps at street ends.** `World.subdivide` leaves the first and last 13 m of each
  segment empty, so short spine pieces between cul-de-sacs lose a lot at each end.
  Fix: fill corners from the cross street, or shrink the margin where the
  neighbouring segment continues straight.

## Buildings

- **The newer small shops and small offices have not been looked at on
  screen.** Their layouts are checked by tests (inside the lot, parking, a
  mesh that builds), but details such as cafe umbrellas, upper windows and
  signs on hip roofs may need adjusting once seen.

## Tests and tooling

- **The whole-city save test takes about four seconds** since the map grew to
  10 km (its limit is now 20 s).
- **The Docker image has only ever been built on Railway**, never locally.
- **Visual checks are done by script in a hidden browser pane**
  (`scripts/capture/`), so hover states, transitions and real mouse input are
  largely untested by hand.
