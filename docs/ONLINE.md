# Online play: the shared region

> Since 2026-10-28 the online game is **the shared world** (docs/SHARED_WORLD.md): no plots, no money, energy off unless ENERGY=on, and moderation in City Hall. What is marked "plot rules" below runs only with WORLD_RULES=plots.

One server holds the world and simulates it: traffic, growth, pollution,
income. Players' browsers draw it and send commands.

## Run it

```bash
npm install
npm run build
npm start
```

Then open `http://localhost:8787`: someone new plays at once as a guest, on empty land of their own. The server also
serves the game itself, so that one address is all players need.

- `PORT` sets the port (default 8787).
- `DATA_DIR` sets where everything is saved (default `./data`): the accounts and
  bans there, and each city's files in `shards/<id>/` (see "Cities" below).
- `WORLD_MAP` picks the first city's map on an empty `DATA_DIR`: `nyc` (New York, at the
  Earth's scale: see `docs/NYC_SCALE_MIGRATION.md`, the default) or
  `region` (the 10 km region). A saved world stays on the map it was made on.
- `GET /health` reports players online and every city's state (`shards`), and for
  one city (`?shard=<id>`, or the first) the map (`map`, its id, and `mapRecord`, the
  whole record: see `src/world/maps.ts`), buildings, vehicles, the
  simulation step, and what a tick costs (`tickMs` smoothed, `tickMaxMs` the
  worst in the last ten seconds, `sendMs` the part spent sending, `syncMs`
  the rebuild after edits), memory, and bytes sent to each player. It answers 503
  only when every city has failed: cities sleep until someone wants them.
- `GET /debug` reports what the growth model sees in one city (`?shard=<id>`, or the
  first): demand, how much frontage is zoned and free per zone, building counts,
  utilities. No player ids.
- `GET /api/cities` lists the cities on the globe: `[{id, name, lon, lat}]`. The
  place is the city's downtown, where a player arrives, not the middle of its grid cell.

## Cities

Since the seamless world (`docs/SEAMLESS.md`), cities are cells on one plane and a browser's view can span several; that document takes
over wherever the two differ, and the live New York has moved onto the plane (`server/planeMigration.ts`).

One server, one port, any number of cities, each with its own map, world and
simulation. `server/main.ts` starts the **front** (`server/front.ts`), which owns
the port, the built game, the accounts, the energy bars and the bans; each city is
a **shard**: a `worker_threads` thread (`server/shardWorker.ts`, managed by
`server/shardPool.ts`) running one `createWorldHost` (`server/worldHost.ts`). A
thread each because the map, the water and the terraforming are module globals.

- **The registry**, `DATA_DIR/shards.json` (`server/registry.ts`): id, name, map
  record, save path, and the file of water for a generated map. Square maps in
  their own flat frames don't quite tile, so a seam overlaps a little at one end and leaves
  a wedge at the other. That much overlap is allowed (`seamTolerance`); more is refused.
  There is no no-build strip: players can build on those slivers, and sorting that out is
  left for a continuous world. Each city stays a separate world: a player is in one at a
  time, and roads, traffic and water don't cross a seam.
- **The grid** (`src/world/grid.ts`): a city on the globe fills one cell, 50 km across on
  the ground, at the Earth's own scale (half width 25000, scale 1: land at two scales could
  never be joined up). A cell is a tile, not a place: a real city falls wherever it falls,
  and a big one takes as many cells as it covers. Rows are bands of latitude 50 km tall, and
  each is cut into as many equal columns of longitude as fit round the Earth at that
  latitude, up to 80 degrees. New York's middle is row 0, column 0. `nearestCell` gives the
  cell for a place; a city off the grid is refused, with the middle to use instead.
- **Adding a city:** in City Hall, Found a city: a name, a latitude and a longitude. No restart is needed. On a machine with
  the data folder: `node --import tsx scripts/add-city.mts --lat 37.77 --lon -122.42 --name "San Francisco"`, then restart. That makes the water from the real place (`docs/TERRAIN_GEN.md`), or takes a `city.json` that holds
  it. The water is kept in `shards/<id>/terrain.json` and never made again. A new city starts empty unless its map's
  `shared` names a start (`buildStart` in `world/region.ts`). No hills yet: water only.
- **Files:** `shards/<id>/region.json` (the world), `terrain.json`, `backups/`, `moderation.json`
  and `actions.log`. Reports and the action log are the city's; the bans (top-level
  `moderation.json`) and accounts (`accounts.json`, with its own `accounts-backups/`)
  are everyone's.
- **Joining:** the page's `?shard=<id>` goes on the WebSocket (none: the first city).
  The front checks the token, then relays. A generated map's water comes first, as an
  `outlines` message with `sea` (so riverbanks don't become beaches), because the browser can't play a map whose water it can't name.
- **Commands** are paid for at the front (`pay`): with `ENERGY=on` it takes the energy, and
  the city gives it back if the command fails or is undone.
- **City Hall** (`server/admin.html`) opens on the whole server (`/api/admin/overview`, which wakes no
  city): Overview, Cities, People, Friend groups, Towns & metros, Moderation (the reports and photos of every
  city awake) and Health & log. A city's own page (`#city/<id>`, from `/api/admin/state?shard=<id>`) wakes it
  only when asked. Kicks, bans, password resets, Give to account, groups, named places and deleting an account
  are the front's, and cover every city. Undo all, rollback and a restore are that city's world only.
- **A thread that stops** takes only its own city down: its players' browsers
  reconnect, and it is started again (at once after a restore; after a crash with a
  growing pause). One whose world won't load stays down until the server restarts,
  and the file is left for a person to look at.
- **Sizing** (measured 2026-11-03 on a copy of the live world): the front about 50 MB; an empty city about 45 MB and no CPU; a
  city the size of today's New York about 550 MB and 30% of a core while it runs.
- **Idle cities** (Justin, 2026-11-03): a city with nobody in it doesn't run, so it uses no memory or CPU, and its clock and growth
  stop. It starts asleep, saves and stops 5 minutes after the last player leaves, and wakes when someone joins (New York takes about
  10 seconds) or City Hall asks about it.
- **Disk** (`server/diskBudget.ts`): `DISK_LIMIT_MB` (480) is the most `DATA_DIR` may hold. Over 90% of it, old backups and downloads are given up,
  oldest first, down to the newest of each folder, and new cities and photos are refused. City Hall and `/health` show the figure. Backups are compressed
  to about a tenth, and capped at 2 start, 3 daily and 3 manual per city. Nothing touches worlds, accounts, logs or `DATA_DIR/region.json`, the rollback copy.
- **Memory** (Railway's 1 GB was used up twice in an hour on 5 November 2026, and the host killed the server without a word in the log):
  each city's thread may hold `CITY_HEAP_MB` (1536) of heap, and one past it is stopped and started again from its last save, with a
  line in the log. Over 80% of the container's limit (or `MEMORY_MB`), cities with nobody in them go to sleep early, one at a time.
  The front's heap is capped at 256 MB in the Dockerfile. Once a minute the log gets a `Health:` line (memory, browsers, each city's
  tick, heap, vehicles and buildings), and slow ticks (over 1 s), messages over 2 MB and the reason the server stopped are logged too.
- **Stopping** (SIGTERM, SIGINT): every city is told to save, and the front waits up to
  25 seconds for them all before it exits. `railway.json` gives it 40 seconds before Railway kills it (`drainingSeconds`).
- **From before cities:** a `DATA_DIR/region.json` becomes the first city on the first
  start, from a copy; the old file and old `backups/` stay where they are, unused.

While developing, run `npm run dev` as well: the game on port 5181 connects to
a server on port 8787. `?mode=online&name=Ann&server=ws://host:port` skips the
menu and the name prompt.

## Deploying

It is one Node process (Node 20 or newer) that needs:

- a port open for HTTP and WebSocket on the same address (behind HTTPS, the
  game uses `wss://` by itself);
- a disk that survives restarts for `DATA_DIR`, or the region resets on every
  deploy;
- one CPU core and a few hundred MB of memory (the starting region uses about 100 MB).

### Railway

The repository is set up for it (`railway.json`, `Dockerfile`):

1. New Project, Deploy from GitHub repo, pick this repository. It builds from
   the `Dockerfile` and waits for `/health` to answer.
2. On the service, add a **Volume** with the mount path `/data`. Without it
   the region resets on every deploy.
3. In the service's Settings, under Networking, **Generate Domain**. That
   address is the game: open it and you are playing.

Railway provides `PORT`, and `DATA_DIR` defaults to `/data` in the image. The one
variable to set is `ADMIN_KEY`, to reach City Hall. Keep it at one replica (two would be two separate
worlds). The starting region uses about 100 MB of memory.

The image installs the CA certificates and DuckDB's `httpfs` and `spatial` extensions when it is built (Debian, so DuckDB's prebuilt
glibc binary runs): surveys read their water from Overture Maps on S3. If the extensions couldn't be installed then, the first survey
downloads them, and if that fails too the water comes from Overpass, as it did before. `OVERTURE=off` skips Overture altogether.

### Anywhere else

The `Dockerfile` in the repository builds and runs it. Any host that runs a
container or a Node app with WebSockets and a persistent volume will do.
Serverless and static hosts will not: the simulation has to keep running.

## Searching real places

The search bar finds real places on Earth as well as what players have named: countries, regions, towns and cities of 2,000 people or
more and neighbourhoods of 5,000 (120,000 places), from Overture Maps' divisions (© OpenStreetMap contributors and others).

- `scripts/build-places.mts` makes the gazetteer, `server/realPlaces.tsv.gz` (3 MB, committed), with DuckDB: a place's own name if it is
  in Latin letters, else its English one (and a country or region by its English name), the other kept to show and to be found by
  ("München" finds "munich"), and a context line ("Ontario, Canada"). Run it again for a new Overture release.
- `src/world/placeSearch.ts` searches it: ported from tinyworlds (MIT; the notice is in the file). Accents and case don't matter, number
  words and ordinals read as digits, abbreviations ("st", "mt", "ft") and whole queries ("nyc", "uk") stand for their words, initials find a
  name ("slc"), and a typo is forgiven ("londn", "tokio"). Best match first: the name itself, then names it starts, names whose words it
  starts, then the rest; within each, by size (log of people; a country before a town of its name, a city before the region named after
  it). Every word of every name is kept once with the places it is in, so a query looks only at places that could match: 0 to 50 ms
  over 120,000 places, where judging them all took a second with typos.
- The server keeps it in a thread (`server/realPlacesWorker.ts`), started by the first search and stopped after ten minutes with none:
  it takes a second to read and 40 MB, off the front's heap. `GET /api/places?q=lond&near=lat,lon` answers the best six; `near` (the
  camera) lifts places within 500 km a little, enough to settle near ties (the Springfields), not to put London, Ontario before London.
  120 searches a minute from one address, then 429.
- A real place is only somewhere to go: nobody lives there in the game until players build it. So its population is never sent (it only
  ranks it and sets how far out to show it, `reach`), and it is never called a city. The results come in two groups (`src/ui/searchRows.ts`):
  **On the map**, the cities players have named ("Player city · named by Ana · 1,250 living here", a tower-block icon), then
  **Real-world locations** ("Real-world location · England, United Kingdom", or region, country, neighbourhood; a quieter globe icon).
  A player city and a real place of the same name both show, each in its group.
- The browser asks 180 ms after the typing stops. Picking one goes there as a city picked on the
  globe does, with no reload: from the globe it comes down, on the map it flies, from as high as a country needs to a town's size.

## How it works

- **Commands** (`src/online/commands.ts`): build a road,
  bulldoze, zone, subdivide, add or remove a lane, set a junction's control,
  place a utility. The server checks each against the rules for the
  player who sent it, applies it, and sends everyone the result. The browser
  does not apply edits itself.
- **World updates**: buildings are sent as additions and removals; the road
  network is sent whole once, then as differences.
- **Vehicles**: ten times a second, each player is sent the vehicles in
  their view, in a packed binary message (`packVehicles` in
  `src/online/protocol.ts`), ten bytes each: moving ones in the middle of the
  view every time, further out every second time (the browser fills in the
  one missed), standing ones once, and crawling ones further out in turn
  (`src/online/vehicleStream.ts`). A tab in the background says it is looking at nothing and is
  sent nothing until it is looked at again; the world it missed arrives then.
- **Bandwidth** is most of what the server costs to run. Besides the above:
  roads are only sent when they change, text messages are
  compressed on the wire, and the game's files are gzipped and cached by the
  browser. The admin page shows bytes sent since the server started.
- **Clock**: a city runs at normal speed for everyone while it is awake (see
  "Idle cities" above). A game day takes 96 minutes.
- **Growth**: zoned land fills a little every ten game minutes (40 real
  seconds), with the fuller round of building once a game hour. A shared
  region always has people wanting to move to its suburbs; offices downtown
  follow the new workers. Lots sit side by side on a grid along each road.
- **Roads are cut at plot borders** (plot rules), so the frontage along each
  plot is zoned separately. Inspect a road to see each side's zone, how much frontage is
  free, and what is holding building up.
- **Saving**: ten seconds after a player's edit, every five minutes, at the end of
  each game day, and on shutdown.

## Accounts, money and undo

- **Accounts** (`server/accounts.ts`, saved in `DATA_DIR/accounts.json`): a
  name and a password. The server stores a salted scrypt hash, and a hash of
  each session token; the browser keeps the token (90 days). `POST
  /api/signup`, `/api/signin`, `/api/signout`; the WebSocket's first message
  carries the token. A player from before accounts moves across by creating an
  account in the browser they used: it takes over that browser's id.
- **Money** (plot rules; `src/world/treasury.ts`, `MONEY` in `src/world/plots.ts`): each
  player has a treasury, starting at $2M. Property and sales tax come from the
  buildings on your plots; you pay upkeep for the roads on them (shared roads
  are free), running costs for utilities on them and for bus routes you
  opened. All of it runs 40 times the single-player rate, because the shared
  clock can't be sped up. Roads, lanes, signals, roundabouts, interchanges,
  utilities, buses, buyouts and hand-placed businesses cost what they cost
  alone. Nothing can be built on credit.
- **Away** (plot rules): a town keeps its books for 15 minutes after its mayor disconnects,
  then they freeze, income and costs alike, until the mayor is back. Nothing
  decays. Influence is still earned only while connected.
- **Undo** (Ctrl+Z, or the button): takes back your own last edit, up to 20 of
  them and for ten minutes each, with any energy or money it cost. Not bulldozed
  roads, roundabouts or interchanges.
- **Corporate deals** (plot rules) are offered to whoever holds the land the site is on;
  the bonus goes to their treasury.

## Running the server: backups, the admin page, old saves

- **Backups** (`server/backups.ts`): each city's `backups/` gets a copy of its
  `region.json` every time it starts (before it touches anything), once a day
  while it runs, and whenever asked from the admin page; `accounts-backups/` gets
  `accounts.json`, on start and once a day. The newest 2 start, 3 daily and 3
  manual copies are kept.
- **Old saves** (`migrate` in `src/world/save.ts`): the save file carries a
  format number. An older file is brought up to date step by step when it is
  loaded. A file that cannot be loaded stops the server with a message and is
  left untouched: the server never starts a fresh world over a broken one.
- **The admin page** (`server/admin.ts`, `server/admin.html`): `/cityhall`,
  reached from the version number at the foot of the main menu. It shows the
  server, the world, what growth sees, every player (town, treasury, when last
  seen, account) and the server's log, and can: set a treasury or influence,
  reset a password (it shows a new random one, once), kick, free a player's
  plots, delete an account, announce to everyone, save, back up, download the
  save, and restore a backup (that city restarts). It is locked: with the
  environment variable `ADMIN_KEY` set the page is `/cityhall?key=...`; without
  it, the page opens only on the server's own machine.
- **Goals** (`src/world/goals.ts`): tiers and requests are worked out on the
  server once a game hour for the players who are connected.

## New York, and one world for many players

One server, one persistent world, everybody in it. (This is the New York map
as first built; the live world has since moved onto the plane: `docs/SEAMLESS.md`.) The New York map
(`src/world/nyc.ts`) is 40 km a side: sixteen times the region, at 0.8 scale
(a game metre is 1.25 m on the ground, so it covers about 50 x 50 km: Newark
to the Nassau line, the Lower Bay and the Rockaways to Yonkers and New
Rochelle). The land is traced from the real shorelines; the Harlem River,
the Kills and the lower East River are cut through as channels so they are
always navigable. A new New York world starts with Midtown built as
downtown and ten regional avenues nobody owns (Broadway, crosstown to
Newark and to Jamaica, Brooklyn and the Narrows to Staten Island and the
Jersey shore, the Bronx, the Whitestone, the Jersey waterfront), bridging
the rivers. It plays alone too: Other game modes, New York, alone.

**Ships from beyond the map**: `seaEntries()` in `src/world/maps.ts` lists
where the open sea reaches the map's edge, with a heading into the map:
for New York the Ambrose Channel (Lower Bay), the Atlantic off the
Rockaways, Long Island Sound and Raritan Bay; for the region, the sea along
its east edge. From every entry, water a ship can float in
(`waterDepth > 20`) reaches the Upper Bay, Port Newark, the Hudson piers,
the East River and Jamaica Bay (tested in `tests/nyc.test.ts`). The cargo
ports' ships use them: they are the sea links of `src/world/outside.ts`, and
on a map this big the way in is found on the coarse 64 m copy of the water.

**What each player is sent** (`src/online/interest.ts`):

- the map is cut into 1 km chunks; a player is sent the buildings and road
  speeds of the chunks round their view (a margin of 1.5 km or half the
  view), and forgets chunks once they are 3.5 km past it. Nobody is sent
  more than 24 km a side at once;
- vehicles are bucketed by 500 m cell once a tick, so finding the ones in a
  player's view costs the vehicles there, not every vehicle in the world;
- the road network is sent whole once, then as deltas (the segments and
  junctions that changed), with a check so a browser that got out of step
  asks for it whole again;
- the same message to everyone is turned into text once; the list of
  players is sent at most twice a second, and lists those here and those
  who hold land, not every guest who ever looked in.

**Edits**: rebuilding the simulation after an edit (the lane graph and the
drivers) still costs in proportion to the whole world: about half a second
on the busy test world below. So edits are gathered up: after a rebuild that
took t ms the next waits up to 4t (three seconds at most), and one rebuild
takes everybody's edits since. Finding the roads near an edit uses a grid
index (`RoadNetwork.segsIn`), so the edit itself costs the same on any map.

**Persistence** is as before: one `region.json`, saved ten seconds after a
player's edit, every five minutes, at the end of each game day and on shutdown; it
records its map, so a restart comes back to the same world.

### Measured

`scripts/seed-nyc.mts` builds a New York world with 60 towns spread over the
map (15,800 buildings, 23,000 drivers); `scripts/load-test.mts` connects
guests that look about the map, half of them laying a street every 15
seconds or so. `SYNC=all` runs the server the old way (everything to
everyone, every vehicle checked for every player, every edit rebuilt at
once) for comparison. One machine (the development laptop), server and
players together:

| Players (half building) | Sync | Tick, average | Tick, worst | Sending, per tick | Sent to each player | Server memory |
|---|---|---|---|---|---|---|
| 50 (25) | before: everything to everyone | 244 ms | 1,657 ms | 7 ms | 607 KB/s | 956 MB |
| 50 (25) | interest | 67 ms | 1,378 ms | 6 ms | 16 KB/s | 786 MB |
| 150 (75) | interest | 73 ms | 1,669 ms | 10 ms | 17 KB/s | 825 MB |

Players only looking about (no edits, so no rebuilds):

| Players | Sync | Tick, average | Tick, worst | Sending, per tick | Sent to each player | Server memory |
|---|---|---|---|---|---|---|
| 50 | interest | 14 ms | 259 ms | 5 ms | 9 KB/s | 425 MB |
| 150 | interest | 19 ms | 362 ms | 10 ms | 8 KB/s | 494 MB |
| 300 | interest | 29 ms | 571 ms | 18 ms | 9 KB/s | 604 MB |
| 150 | everything to everyone | 48 ms | 542 ms | 38 ms | 655 KB/s | 668 MB |

A tick has 100 ms. The simulation step itself is 4 to 7 ms for the 23,000
drivers whatever the number of players; what a player costs is what they are
sent, about 0.06 ms a tick each. The worst ticks are the rebuilds after edits
(above). Before the player list was fixed, 300 players joining at once ran the
server out of memory (every arrival sent every player the list of everyone who
had ever played).

In the browser (the same laptop), the new renderer on New York against the
old one on a 40 km map: ready in 2.8 s (5.3 s before; the old one built all
2,575 water tiles at the start), 400 MB of memory (568 MB), and zoomed right
out over the whole map 458 draw calls and 2.5 ms a frame (2,360 calls and
8.3 ms, 40 ms at the 90th percentile). Close up it is 1 to 2 ms a frame either
way.

### The peaks (November 2026)

Profiled on the seeded world above (60 towns, 15,700 buildings, 23,000
vehicles; the city's worker thread under `node --cpu-prof`, which
`shardPool.ts` passes on to the threads) with one player looking about, the
tick averaged 18 ms but peaked at 600 to 860 ms every few seconds. None of it
was the player: it was the city growing on its own.

- The growth pulse (every 200 game seconds) took about 460 ms: each candidate
  lot asked for the buildings within 300 m by scanning all of them, forty
  times per kind placed, and the frontage in use was added up again for every
  call. Growth now asks an index of the buildings by 250 m cell
  (`world/buildingIndex.ts`), rebuilt only when a building has come or gone
  (`World.buildingsStamp`). About 50 ms.
- The rebuild of the simulation after it (same roads) took about 600 ms, most
  of it `assignJobs`: every driver without a job weighed every workplace in the
  city, exp and hypot each, and in a city short of jobs the same 1,500 asked
  again at every rebuild. Only the workplaces with jobs free are weighed now
  (a full one weighed nothing), and whether someone commutes is decided once.
  About 100 ms.
- Ten seconds after every growth change the world was written out, 400 ms
  of `JSON.stringify` on the tick. Saves now follow player edits, the
  five-minute timer, the game day and shutdown; growth alone doesn't call one.

After: peaks of 120 to 140 ms with a player building, the same 17 ms average.
What is left of a tick is the step itself (`findRoute` for departures and
`moveCar`), about 2.5 ms writing every vehicle's position, and what is sent.

## To do

The ordered plan is in `docs/ROADMAP.md` (milestones M7 and M8); bugs are in
`docs/BUGS.md`. In short:

- Chat and more rate limits before opening it to strangers.
- Rebuilding only the part of the lane graph an edit touches (and the drivers
  only for the buildings that changed): the rebuild after an edit is the one cost that still grows with the
  world (see "Edits" above).

## What this version does not do

- **No e-mail on accounts**: a forgotten password is reset from the admin page.
- **Utilities are one pool** for the whole region.
- **No chat, and no rate limits** beyond sign-in and the terrain and planting
  brushes. Moderation is in City Hall.
- Road edits pause traffic for a moment while the lane graph is rebuilt, and
  that pause grows with the size of the world (half a second on a busy New
  York); edits made close together share one rebuild.

## Connector roads (plot rules)

A road may leave your land: across plots nobody holds, or downtown, for 3
influence per 100 m off your land (`INFLUENCE.connector`, `Plots.roadPlan`).
It has to start from your land or from an existing road, and may never cross
another player's plot. Nobody pays its upkeep, and nobody can bulldoze it
unless they later claim the plot it is on.

## Giving a plot up (plot rules)

With the Land tool, click a plot of your own, then click it again to confirm.
Half the influence the last plot cost comes back (nothing for your only plot).
What stands on the plot stays, but it is nobody's: no tax or upkeep for you,
its zoning is cleared, the city stops building there, and anyone may claim it
as it stands. Undo takes it back unless somebody else has claimed it. Giving up
your only plot lets you start again elsewhere: the first plot is always free.
