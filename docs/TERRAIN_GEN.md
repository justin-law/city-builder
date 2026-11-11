# Terrain from real places

`server/terrain/` turns a place on Earth into a map: water from OpenStreetMap, on flat land. It runs on demand for one grid
cell at a time and keeps everything on disk. `scripts/add-city.mts` uses it to found a city. Real hills from elevation tiles
are there behind `--hills`, off by default: they aren't ready for a whole cell (see "Hills" below).

```bash
node --import tsx scripts/gen-terrain.mts --lat 37.77 --lon -122.42 --name "San Francisco"
```

```bash
node --import tsx scripts/gen-terrain.mts --cell -7,551 --scale 1
```

```bash
node --import tsx scripts/gen-terrain.mts --lat 47.267 --lon 11.393 --name Innsbruck --hills
```

```bash
node --import tsx scripts/terrain-seam.mts data/terrain-out/a.json data/terrain-out/b.json
```

The first prints the place asked for, the cell's middle and how far apart they are, then what came out, and writes
`<name>.json` and a `<name>.png` preview to `data/terrain-out` (`--out`). The third measures how two made cities meet.

## What comes out

`GeneratedTerrain` (`src/world/terrainMap.ts`), plain JSON:

- **`map`**: a `MapRecord`. Its `water` is `terrain:<key>`, `shared` and `sea` are `none`, so a new city starts empty.
- **`outlines`**: what `waterFromOutlines` takes (`land`, `water`, `islands`, `channels`, `exact`). Rings are open.
- **`stamps`**: the hills, as `HillStamp`s in the map's metres. Empty unless `--hills`. **Extra to what the shard host's `add-city` reads.**
- **`sea`**: whether any of the water is sea, for beaches. Extra too.
- **`report`**: where it came from, the stats and the warnings. Not needed to play.

`{ map, outlines }` is exactly what the shard host's `scripts/add-city.mts` takes.

## One function of the place

Cities sit edge to edge on the grid (the live world now uses plane cells, `plane: true`: `docs/SEAMLESS.md`), so nothing depends on which cell asks:

- **Cells**: `src/world/grid.ts`, a byte-for-byte copy of the shard host's. A place snaps to `nearestCell`, which may be
  far from the real city (San Francisco's middle is 33 km off): it isn't moved back.
- **Elevation** (with hills): one zoom (12) and one resampling for every cell.
- **Ground level**: `Elevation.regionalBase`, a low share of the ground round fixed corners of the zoom 10 tile grid
  (about 25 km apart), smooth between them, with the sea floor counted as sea level.
- **Height**: `groundHeight` in `stamps.ts`, one curve from metres above that level to game metres, the same everywhere.
- **Hills**: domes on one lattice fixed to the Earth (625 m apart, 1136 m radius), each dome's height from its own place.
  A city takes every dome that reaches its square, including those centred past its edge, so neighbours add up the same
  domes. All raise-only, so no clamp in `hills.ts` makes the order matter.
- **Water**: each way is thinned by itself; what to keep is judged on the whole outline, never the part in the cell.
  Outlines are `exact`: the game's shore wobble is worked out in a map's own metres and would differ from map to map.
- **Clipping**: every cell cuts at the square plus the same `CLIP_MARGIN`. Not at the square itself: `outlines.ts` counts
  any edge of an outline as a shore, so a cut there would draw a beach along every border.

### Why not "sea level = 0" everywhere

A single scale from sea level can't work with the game's rules. Ground above `HILLS.flat` (0.6 m) can't be built on, so a
valley floor at 573 m would be a hill in any mapping that also fits the Alps under `HILLS.maxH`. The regional level is
the same at a place whichever city samples it, which is what seams need, while valleys and plains stay flat. The price:
ground a little above a regional level that is high in mountains flattens too (Innsbruck's level is 731 m where the valley
floor is about 570 m), and a place's height does not follow from its real altitude alone.

### What still differs between cells

- **The squares don't tile.** Each map is flat in its own frame, and frames turn against each other, so neighbours
  overlap at one end of a seam and leave a wedge at the other: 129 m at 38 N, 256 m at 47 N for 50 km cells. Water and
  height agree wherever both draw the same place; the wedge is drawn by neither. Only borders in latitude and longitude
  would close it.
- **Rows slide like bricks**: a cell has two neighbours above and two below, all of which meet it cleanly.
- **Data changes.** A neighbour made later sees later OpenStreetMap edits, and one that fell back to Natural Earth has a
  much coarser shore. A warning says so.
- Keeping only the biggest `MAX_OUTLINES` outlines, and the all-sea test when no coast is within about 2 km, look at one
  cell. Neither has fired on the places tried.

A city's copy of its terrain has to stay with the city: regenerating moves the shore under what is built on it.
That is why the generator's version is in the water's name.

## Water

OpenStreetMap's coastlines, `natural=water`, `waterway=riverbank`, `landuse=reservoir` and `waterway=river`, within a box 2.3 km
larger than the cell all round: read from Overture Maps' copy with DuckDB first (`server/terrain/overture.ts`; see "Where the water
comes from" in SEAMLESS.md), from the Overpass API if that fails, and from Natural Earth if both do. Tests that stand in for the network
(`fetch`) get no Overture unless they pass `overture` as well. Coast ways join into chains with land on their left, and each part crossing the box
continues round its edge, anticlockwise. Multipolygons make water with islands; intermittent water, culverts and wastewater
are left out.

Water never depends on heights: the water field comes from the outlines alone, every shore is at the game's one water level,
and hills taper to nothing at a shore. On flat land all water stays, however high it is in real life. Only with hills is
anything left out: water where the ground would stand over 8 m, unless it is a lake over 1 km², as it would sit in a pit.
So a water-only cell and a `--hills` cell can differ about those, and neighbours should be made the same way.

Natural Earth 10m stands in where OpenStreetMap can't say: if Overture and Overpass both fail, if a coast clearly disagrees
with it about where the sea is, and to tell open sea from land when no coast comes within about 2 km (with hills, the
elevation answers the last two). `ne_10m_land` is downloaded once (10 MB) into the cache, the first time it is needed, and
`ne_10m_lakes` (5 MB) if it has to supply the water. If it can't be had, a cell with no coast near counts as land, with a warning.

## Cache

`TERRAIN_CACHE`, or `DATA_DIR/terrain-cache`, or `--cache`:

```
tiles/<z>/<x>/<y>.png     raw tiles
overture/<key>.json       what Overture said, as RawWater
osm/<key>.json            what Overpass said
ne/<name>.geojson         Natural Earth
terrain/<key>.json        the finished terrain
```

The key is the cell, the scale, water or hills, and the generator's version: `r15_c128_x1000_water_v3`. Any place in a cell is
the same entry, and a repeat touches no network. Two asking at once share one set of downloads. A water-only cell takes
one Overture query (1 to 4 of its files, the parts that reach the box) or one Overpass query (4 to 23 MB), and no tiles; hills add around 130 tiles (about 12 MB).

## Joined to the shard host

1. **Water** reaches the browser as the `outlines` message before `welcome`, with `sea`, and both ends build it with
   `terrainWater` (`terrainMap.ts`). `outlines.exact` is plain data, so it goes along.
2. **A city's copy** is `shards/<id>/terrain.json` (`server/foundCity.ts`). A running server reads that, and never calls the
   generator or needs the network, so a failed download can't stop it or touch another city.
3. **Founding** makes the water again, not reusing a finished cell from the cache, so founding after a failed download
   tries the download again. A cell that came out as land for want of Natural Earth is frozen that way once added: read the warning.
4. **Hills are off.** `buildStart` calls `setHills([])`, and `addCity` refuses a city with stamps, as neighbours must be made
   the same way. With hills, a new city would need `setHills(stamps)` once on founding; the world's save and the `hills`
   message carry them from then on. Adding hills to a city later would raise ground under what is built, and change what
   water it should have.
5. `src/world/grid.ts` must stay identical to the shard host's.

## Hills

Off by default. Everything above about them works and is tested, but these stand in the way of shipping them on a whole
cell. Measured at 1:1 on cells of 50 km, on a desktop in Node:

| Cell | Stamps | `setHills` | Hill triangles | Buildable land |
|---|---|---|---|---|
| Innsbruck | 6353 | 23 s | 67 million | 16% |
| San Francisco | 3142 | 12 s | 34 million | 49% |
| Chicago | 558 | 2 s | 9.5 million | 93% |

- **Hills can't be shipped on a cell yet.** `render/hillMesh.ts` draws two triangles per 8 m cell of raised ground with no
  far detail, and builds every tile at once: in the browser 237 stamps made 3.9 million triangles in 1.7 s. A phone can't
  do this, and neither can most desktops at the full cell. `hills.ts` keeps an 8 m grid (up to 156 MB for 50 km of hills) and
  `setHills` replays every stamp on it, which also blocks the shard's worker thread when a world loads. Hills at this size
  need far detail levels in the mesh, a coarser field, and tiles built round the view.
- **`HILLS.maxStamps` (4000)** counts the map's own stamps with the player's, so a mountainous cell leaves the player unable to
  raise or lower anything. It should count the player's only. Stamps can't be thinned for one cell without making a seam.
- **At 1:1 hills hardly show.** `HILLS.maxH` is 48 m on a 50 km map: the Alps come out at 36 m, as gentle swells. Real relief
  would need a much higher cap, which `hills.ts`, roads and rendering all assume is small.
- **Most mountain land can't be built on**, since nothing is built on a hill.

## Water at this size

Water is fine: up to 86000 edge pieces and 47000 river samples, a build of 0.1 to 0.6 s, the largest ring 23000
pieces (`Math.min(...)` spreads stay far under the limit), and 450 to 720 kB of JSON (Chicago's 1600 ponds are most of its).
`waterMesh.buildAll` over the whole map takes 22 s, but the game builds tiles round the view.
