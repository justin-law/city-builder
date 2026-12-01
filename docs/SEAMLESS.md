# One world, no cities

The world is one surface: zoom from a street to the globe, pan anywhere, build where you stop, and cross from one square of the map
to the next with no city list and no reload. It is live on main (since a337231, 2026-11-04). Pictures of it working
are in `docs/seamless/`.

## The pieces

- **The plane** (`src/world/plane.ts`). The Earth on the Web Mercator plane, in 607 equal columns round it, and rows of the same
  height, New York's middle in the middle of row 0, column 0. A cell's game metres are (plane point - its middle) * k, where k is the
  cosine of its row's latitude. A row shares one k, so east-west borders match exactly; rows differ by about 0.7%, and a
  point on a border still comes to the same plane point from both sides. A cell's side is 50 km at New York, 41 km at London, 66 km at the
  equator: that is what Mercator does, and how every window overlaps at most four cells.
- **New York on the plane** (`src/world/nycPlane.ts`, `server/planeMigration.ts`). Each point goes to its true place on Earth and then
  to the cell's frame. It runs once on a server's first start, after the live bridges step, and can be stopped at any moment.
  Roads, heights, bridges and tunnels keep every field but where they are.
- **Cells on demand** (`server/cells.ts`). Untouched (nothing stored), surveyed (water made and saved, in `DATA_DIR/cells/<id>`) or built (a
  shard in the registry). A cell is surveyed when a browser's view comes within 2.5 km of it, or ahead of the camera along its line (the
  next 90 s at its present speed; when it stands still, what is next to the view). One query at a time, for what is only ahead 1 s apart after
  a survey from Overture and 5 s after one from Overpass, longer after a failure, and dropped when nobody is heading there. What is surveyed
  and not built is capped at 50 MB, oldest looked at first to go.
- **Where the water comes from** (`server/terrain/overture.ts`, `generate.ts`). OpenStreetMap's water, read first from Overture Maps'
  GeoParquet release on S3 with DuckDB (the release is pinned in `OVERTURE_RELEASE`), then from Overpass if that fails or takes over 90 s,
  then Natural Earth if both do (and that survey is made again later, as before). The coast is `base/land`'s land polygons (OpenStreetMap's
  coastlines closed into land, in 1° tiles that overlap) joined and cut to the box, their outline broken where it runs along the box's edge;
  lakes and rivers are `base/water` rows with the same OpenStreetMap tags Overpass is asked for, and the same left out. It comes out as
  the same `RawWater`, so outlines, reconcile and bridges don't know which it was. A survey records which (`report.source.water`), and a
  cell or city already made never changes: a raw survey in the cache is used again whichever it came from, and only new surveys read Overture.
  DuckDB runs in a child process (`overtureChild.ts`), started for a survey and stopped a minute after the last, with its memory capped at
  96 MB (`DUCKDB_MEMORY`); `OVERTURE=off` goes straight to Overpass. `overtureFiles.json` lists each file of the release and the box its rows
  reach (`scripts/overture-index.mts` makes it for a new release), so a query opens 1 to 4 files rather than reading all 80 files' footers.
  Measured on this PC (50 km cells with the 2.3 km fetch margin, 2026-11-10):

  | | cold (new process) | next, nearby | Overpass, same box |
  |---|---|---|---|
  | New York | 14 s | 1.5 to 5 s | 36 s |
  | London | 13.5 s | 1.5 to 4.5 s | 40 s, or timed out at 120 s |
  | Lagos | 7 s | 0.7 s | 38 s |

  Overture gave the same water as Overpass for New York and Lagos (land share, outlines and channels all equal) and 3% fewer lakes in
  London (likely because the release is three weeks behind OpenStreetMap). The child's RSS is 130 to 250 MB while it works, back to nothing when it stops.
- **Nobody waits** (`world/reconcile.ts`). The first edit in a cell builds it, surveyed or not. Before its survey lands it stands on Natural
  Earth if the server has it, or plain land (`coarseTerrain`). When the survey lands, what was built is fitted to the real water: a road
  across a little water (up to 1.5 km) becomes a bridge by the game's own code, one running out into the water or across more is cut back to the
  shore, zoning and buildings in the water go, a bridge over land is a road again, and the energy comes back with a toast.
  At most six cells are awake: past that, the one looked at longest ago with nobody in it sleeps.
- **The window** (`src/online/planeConnection.ts`, `windowWater.ts`). The browser still has one world on one flat map. Underneath, it is a
  window on the plane, overlapping up to four cells. `PlaneConnection` speaks the messages of one server to the rest of the game, and
  holds a socket per built cell and one more, the world line (`?world`), to the front. A thing's number is `local + slot * 2^26`.
- **Moving on.** More than 10 km from the window's middle, it moves to the nearest point of a lattice 5,120 m apart in the window's
  own metres. That is a whole number of every grid the browser keeps (512 m scenery chunks, 512 m water and hill tiles, 64 m coarse
  water, 8 m trees), so along a row it is an exact shift: tiles and meshes stay and are renumbered (`TiledField.shift`, `ChunkLayer.shift`,
  `WaterMesh.shift`). Signs, street lights, people, trees and hills are carried along as they are, and made again a step a frame once the
  camera has stopped (`settleScenery` in `main.ts`). A window keeps its scale across rows, so crossing into one is a shift too, until the
  ground in its middle differs by 2% (about 3 rows at New York). Only then is it a whole new map, and by then what it held is out of sight.
- **Edits** (`src/online/windowEdit.ts`, `front.ts`). The browser sends them in window metres; the front cuts them up by cell on the
  plane. Every world tries its piece (`prepare`), then all commit or all take it back. Undo takes back every piece, and energy is
  paid once. Each half's end on the border is marked (`RNode.border`), and in the browser the two become one junction.
- **Traffic at a border** (`src/world/gates.ts`). Each cell's simulation is its own, so a border end is a place people come from and go to,
  and vanish at as if into a garage. It is not the same car on the other side. A road running on into empty land ends somewhere,
  and that end is a place to go too, so a new road has cars from the start.
- **Lines across a border** (`src/online/lineSpan.ts`, `windowEdit.ts` routeEdit, `shared.ts` applyRoute, `planeConnection.ts`). A bus route,
  tram, subway or railway can go across borders. The player draws one line; the front cuts it where its legs (straight, stop to stop)
  cross a border, and each cell it goes through gets its runs of it, every piece or none. All the pieces have one key, name and colour
  (`BusRoute.span`), and each has a stop on the border: for a bus or tram, at the end of the street across the border nearest where the
  line crosses (within 2 km, or the line is refused and the player is told to build one), and for a subway or railway, at the crossing
  itself. Each piece runs end to end and back (a railway's, out and back as a loop), so the vehicles of one side turn round at the
  border stop. Riders change there: each cell's traffic is its own, so nobody rides through. Each side starts with vehicles for its own
  length; one more or one fewer goes on the piece with the fewest or the most. The browser joins the pieces in view into one line
  (its stops, vehicles and rides added up), and a change to it (a stop added or taken away, Loop or Line, discontinuing it) goes as
  the whole line again in place of the old one (`relink`), which the front takes to every cell it was in or is now in. A stop added
  to a line of one cell on the other side of a border makes it a line across. Undo takes the change back in every cell.
- **One zoom** (`globeScreen.ts`, `globeView.ts`). Zooming out past the widest view fades to the globe at the same place and heading. Zooming
  all the way in on any point comes down there, with no reload.

- **Named places** (`src/world/settlements.ts`, `server/pins.ts`, `src/ui/placeNames.ts`). Players name what they build: building where nothing within
  5 km has a name asks for one, and the place card has "Name this place". The names are the front's (`DATA_DIR/settlements.json`), not any cell's, and
  come down the world line. They are in the search bar wherever you are, and are what the globe shows: New York has no pin of its own any more. A pin's size is its population, the people in its town (see Towns, below); a sleeping world's last count stands. The biggest names show first,
  each only if it fits on screen, up to a number that grows as you zoom in (`pickLabels`), so from far out only the biggest show. On the map they are page
  elements, at most 12 on a phone, moved only while the camera moves. City Hall removes a name from the admin page. The search bar stays over the globe,
  and what it finds is come down to; the way back from the globe is to zoom in, search, or press Escape.
- **Towns** (src/world/places.ts, src/world/placeBook.ts, server/places.ts, src/ui/placeOverlay.ts). Where a named place stops is worked out from what is built, not drawn: people plus jobs per 100 m square, in at 8 per hectare and out under 4, gaps of up to 200 m closed unless water or a bare highway is in them, connected patches of 50 homes or more, and each patch's squares to the nearest pin in it or within 1 km. Each world does this once a game day (or when the pins near it change, or a card opened on it hasn't looked for two minutes) and tells the front, which keeps the reports in DATA_DIR/places.json, joins patches that meet across a border into one urban area, and sets each pin's size to its people. A world asleep keeps its last report. The card has three counts: the town, the urban area (shared by every town in the patch), and the metro (the urban area and the smaller places sending it a quarter or more of their workers, within one world's traffic). Two towns merge only when the smaller town's owner says yes, however long that takes; the smaller name becomes a neighbourhood, and either owner can undo it while they touch. The Places map view (off until it is picked in Layers) draws every town near the camera in its own colour, as one wash and one outline. Tapping a name on the globe comes down there and opens the same card; names on the globe are drawn in four sizes by population.

## What it does not do yet

- A blueprint or a connection stays on one side of a border, and says so. A line goes across (see above), but nobody rides through:
  riders change at the border stop, and only the pieces of a line in view are joined into one on the map. A road that crosses the same border twice in one
  stroke has to be drawn in two.
- A highway has no gate: traffic doesn't come and go at its border end.
- New York's coast is hand-drawn and its neighbours' are OpenStreetMap, so the shore has a step at New York's border.
- A built cell's socket opens when the view comes within 2.5 km, so what is on it pops in as the view reaches it.
- A pan faster than a cell every 5 to 15 s (Overture; a cell every 40 s when it falls back on Overpass) outruns the surveys. That land is
  still built on, on coarse water, until they catch up.
- Hills at the far edges of the window, and trees, are made again when the camera stops, not while it moves.
- Single-player New York, and any world with no `cell` in its map, carry on as they were.
