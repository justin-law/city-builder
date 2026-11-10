# The colour of the land

The ground takes its colour from where it is on Earth: sand in deserts, straw in savanna and steppe, olive moss on tundra, deep green in the
wet tropics, and today's green in temperate wet places like New York. The plan this follows is the "Real-world land colour plan"
(https://claude.ai/artifact/85BtzcaDEXrEMUo1bVzfLA).

## Data

| What | Where | Licence | Size |
|---|---|---|---|
| Köppen-Geiger classes, 1991-2020, 1 km (Beck et al. 2023, V3) | https://www.gloh2o.org/koppen/ (figshare 10.6084/m9.figshare.21789074, file `koppen_geiger_tif.zip`, https://ndownloader.figshare.com/files/61012822) | CC BY 4.0 ("Freely use, adapt, and share these maps under CC BY 4.0, with attribution to Beck et al. (2023)") | 130 MB archive; the one entry used, `1991_2020/koppen_geiger_0p00833333.tif`, is 7.4 MB packed, 12.5 MB on disk |
| Land cover, ESA WorldCover 2021 v200, 10 m | https://esa-worldcover.org/en/data-access ; cloud-optimised GeoTIFFs at https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ (AWS Open Data, no requester pays) | CC BY 4.0 ("provided free of charge, without restriction of use ... Creative Commons Attribution 4.0 International") | 3 x 3 degree files of 36000 px, deflate, with overviews. Only the third overview (1/3000 degree, about 37 m) is read, by byte range: 4 to 12 tiles of 1024 px a cell, 1 to 4 MB |

Credit: "ESA WorldCover, Beck et al. Köppen-Geiger, NASA" is on the map's attribution line (`lowres/lowRes.ts` ATTRIBUTION). ESA asks
published maps to say "© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover
consortium"; the short line points to it here.

Beck, H.E., T.R. McVicar, N. Vergopolan, A. Berg, N.J. Lutsko, A. Dufour, Z. Zeng, X. Jiang, A.I.J.M. van Dijk, D.G. Miralles (2023).
High-resolution (1 km) Köppen-Geiger maps for 1901-2099 based on constrained CMIP6 projections. Scientific Data 10, 724.

## How it works

- **Climate** (`src/world/climate.ts`). Each Köppen class is a point in a square of dryness (0 rainforest, 1 desert) and warmth (0 ice cap,
  1 tropics). Grass, bare ground and trees each have a few anchor colours across that square, mixed smoothly, so neighbouring classes
  blend. Bare ground where it rains is earth rather than sand. The same sums are written as GLSL (`GROUND_PALETTE_GLSL`) for the shaders.
  Which bare ground (pale sand, red iron-rich, dark laterite) comes from a small table of latitude and longitude boxes (`flavourAt`), until
  places have a region id.
- **Köppen on the server** (`server/terrain/koppen.ts`). The archive is never downloaded whole: its directory and the one entry are read by
  byte range, once per server, into the terrain cache as `koppen/koppen_1991_2020_1km.tif`. `server/terrain/tiff.ts` reads it (LZW, tiled).
- **What the ground is made of** (`server/terrain/cover.ts`). WorldCover's 11 classes fold into four shares: bare ground and sand (red);
  grass, crops, wetland herbs, moss and lichen (green); trees, shrubs and mangroves (blue); lasting snow and ice (alpha). A cell is
  512 x 512 squares of its square of the plane (about 100 m each on the ground at 40 degrees, less towards the poles), plus an apron of 4
  squares of its neighbours' all round, in a 520 x 520 RGBA PNG. Each square takes 3 x 3 samples. The lattice is the plane's own, so two
  cells' squares are the same squares, and each is worked out from the place alone: `tests/landColour.test.ts` checks that neighbours east
  and north agree exactly on the squares they share.
- **Built-up land and water** have no shares of their own, so a real city's footprint doesn't stain the ground: they take the shares of
  the natural land round them, spreading one square a step for up to 32 steps (about 3 km), then blurred three times over 5 x 5 squares
  so they don't keep the streaks of how they spread. Further than that from any land (open sea, the middle of a very big city), the
  Köppen class says: grass, bare in deserts, ice on ice caps. The working area is 40 squares bigger all round than the picture, as far as
  anything in the apron depends on, so neighbours still agree.
- **The climate across a cell**: 8 x 8 squares, each from 4 x 4 Köppen classes: dryness and warmth averaged (so classes blend), the bare
  ground's flavour, and the commonest class.
- **GET /api/ground/<cell>** (`server/ground.ts`): the PNG as base64 and the climate, as JSON, gzipped. Made on demand and kept in the
  terrain cache (`ground/<cell>_v<GROUND_VERSION>.json`). It is cosmetic, so unlike a cell's water it isn't frozen with what is built on it,
  and it is made again when `GROUND_VERSION` goes up. `scripts/gen-terrain.mts --plane --ground` adds it to a generated terrain as `ground`
  and `groundVersion` (`GeneratedTerrain`, kept in `terrain/<key>.json`) and draws `<name>-ground.png` in the palette's colours.
- **In the browser** (`src/render/ground.ts`, `src/world/groundMap.ts`). Each cell the window overlaps is fetched once. Their pictures are
  put together into one 128 x 128 texture over the window (about 400 m a texel), smoothed twice over 13 texels (about 5 km), so the ground
  is one colour over a large area, and one 64 x 64 of the climate, a slice of 64 rows a frame; until a new one is whole, the old one is moved to stay where it was on the ground. The PNG is decoded by hand (`decodeRgbaPng`,
  with the browser's DecompressionStream): a canvas premultiplies by alpha, which here is the share of ice, mostly 0.
- **The shader** (`GRASS_GLSL` in `src/render/toon.ts`, used by the ground and the low-resolution tiles). Two texture reads in the window,
  two outside it. One colour per area (Justin, 2026-11-10: "the terrain land should be one color representing the land color"): grass in
  the climate's colour with its old faint mottling, a little darker where woods cover much of the area (45% of the way to the woods'
  colour, never patches), bare ground only where the climate is dry (in a wet climate a field or a building site is too small to colour an
  area), and snow in soft drifts. The wild trees still stand where the real woods are, as trees. Where nothing is known (outside the window, before a cell's ground comes), the grass is tinted
  by the climate of the cell under the window's middle.

## Cache

Under the terrain cache (`TERRAIN_CACHE`, or `DATA_DIR/terrain-cache`):

```
koppen/koppen_1991_2020_1km.tif             the Köppen map (12.5 MB)
cover/<WorldCover file>/<offset>-<len>.bin  WorldCover's bytes as read: its layout, and each overview tile
cover/<WorldCover file>/missing             no such file: open sea
ground/<cell>_v<version>.json               a cell's ground, as sent
```

## Sizes and timings (desktop, 2026-11-10)

| Cell | Köppen (commonest) | Made in | PNG |
|---|---|---|---|
| San Francisco | Csb | 1.6 s | 140 kB |
| Innsbruck | Dfc | 1.3 s | 169 kB |
| Chicago | Dfa | 1.4 s | 106 kB |
| Phoenix | BWh | 2.2 s | 399 kB |
| Singapore | Af | 2.3 s | 304 kB |
| Helsinki | Dfb | 2.6 s | 183 kB |
| Riyadh | BWh | 1.5 s | 86 kB |

Made again from the cached tiles: about 0.5 s. A window overlaps up to four cells, so a browser fetches 0.4 to 1.6 MB of ground when it
arrives somewhere new. Putting the window's textures together: about 10 ms on a desktop, over 3 frames; at a phone-sized viewport with the CPU slowed 4 times, 30 to 40 ms in all and 17 to 19 ms in the worst frame, only when the window moves on or a cell's ground comes in. Drawing the ground costs no measurable time on this desktop's GPU (1.5 to 3 ms a frame with or without it, within noise); a real phone was not measured.
## The whole Earth (the globe, and the map past the window)

`scripts/bake-ground-globe.mts` bakes one map of the whole Earth into `src/globe/` (about 20 s, everything it fetches kept in the cache):

| File | What | Size |
|---|---|---|
| `ground-cover-4096.png`, `ground-cover-2048.png` | The same four shares, latitude-longitude, row 0 north. Their sum is how much of a texel is land, so the sea is 0. Softened over 3 x 3 texels and kept in steps of 1/32, which halves the file | 1.8 MB, 553 kB |
| `ground-climate.png` | Dryness, warmth and flavour (RGB), 1024 x 512, spread a few texels out to sea; alpha is for the seasons | 142 kB |

The land cover is NASA's MODIS land cover (MCD12Q1, IGBP classes, 2024), read from NASA GIBS
(`MODIS_Combined_L3_IGBP_Land_Cover_Type_Annual`, zoom 4 of the EPSG:4326 grid, 200 tiles of 512 px, 0.035 degree), whose colour map turns
each pixel back into its class (`server/terrain/gibs.ts`). IGBP's classes fold into the shares like WorldCover's (`igbpShares`); open
shrubland and savannas are mixtures. The climate is the 0.1 degree Köppen map from the same archive as the 1 km one.

GIBS needs no login ("Fees: none, AccessConstraints: none" in its capabilities). NASA's data is free and open; NASA asks for this
acknowledgement: "We acknowledge the use of imagery provided by services from NASA's Global Imagery Browse Services (GIBS), part of NASA's
Earth Science Data and Information System (ESDIS)." (NASA NEO, which the plan named, was shut down in September 2026.)

- **In the browser** (`src/render/groundWorld.ts`): loaded once, as ImageBitmaps with no premultiplying, 4096 wide on a big screen and 2048
  on a phone. The same textures serve the map and the globe (`GROUND_WORLD_UNIFORMS`, `GROUND_WORLD_GLSL` in `render/toon.ts`).
- **The map** reads it past the window, before a cell's ground comes, and from far off: the window's own ground fades out over its edge
  and as the map zooms out from 8 km to 40 km half height (`uGroundFar`), so by the time the globe takes over (75 km) the map shows exactly
  what the globe does. No colour jump at the handover (checked at Phoenix: the last map frame and the first globe frame match).
- **The globe**: its tiles colour land with `groundFar()` in place of the old flat grass and the Earth picture's relief; the tiles' own
  woods lie on it at 40%, since the ground has its own. The sphere under them does the same, with the sea. `earth-*.jpg` stay as the
  fallback if the ground can't be loaded.

To bake again (new year of land cover, new palette sums don't need it): `node --import tsx scripts/bake-ground-globe.mts [--year 2024]`.

## Seasons and snow

| What | Where | Licence |
|---|---|---|
| Greenness: MODIS Terra monthly NDVI (MOD13C2) | NASA GIBS `MODIS_Terra_L3_NDVI_Monthly`, colour map `MODIS_L3_NDVI` | NASA open data, no login; GIBS acknowledgement above |
| Snow: MODIS Terra monthly average snow cover (MOD10CM) | NASA GIBS `MODIS_Terra_L3_Snow_Cover_Monthly_Average_Pct`, colour map `MODIS_NDSI_Snow_Cover` | as above |

- **On the server** (`groundSeasons` and `monthlyLookups` in `server/terrain/cover.ts`): for each of a cell's 8 x 8 climate squares and each
  month of 2024 (a month GIBS lacks is taken from 2023), from 4 x 4 samples at GIBS zoom 3 (0.07 degree, about 8 km): `brown`, how far the
  plants are below their greenest month (as a share of it), and `snow`, the share of the ground under snow. They go out with the ground as
  `season` (`GROUND_VERSION` 4). Tiles are kept in the cache under `gibs/<layer>/<month>/`; 24 to 48 tiles the first time in a region,
  which takes 5 to 7 s, and none after (a tile is 36 degrees across, so a whole region shares them).
- **The setting**: `SEASON` on the server, `auto` (the default: the real month), `summer` or `winter` (the middle of it wherever it is, so
  July in the north and January in the south for summer). `GET /api/world` says which, with the server's month, so every browser shows the
  same. `?season=winter`, `?season=summer` or `?season=1` .. `12` on the address overrides it for a look.
- **In the browser** (`monthFor`, `seasonal`, `addSnow` in `src/world/groundMap.ts`): the grass's dryness goes up with `brown` (green to
  straw in a dry season or a winter), temperate and continental woods turn to an autumn colour in October and a little either side (April in
  the south; not boreal conifers, the tropics or dry scrub), and snow moves the shares of grass and bare ground to snow, and less than half
  as much of the trees'. The shader breaks snow into drifts with the existing noise and keeps it thinner under trees. All of it is worked out
  when the window's textures are put together, so it costs the shader nothing.
- **For roofs and trees later**: `Ground.snowAt(p)` gives the snow share at a point of the window this month (not used yet).

- **On the globe and the whole-Earth map**: `ground-season.png` (673 kB, baked with the rest) holds the 12 months, 4 across and 3 down, 512 x 256
  each: red the browning, green the snow, from the same NASA layers at GIBS zoom 1 (0.28 degree). The shader (`worldSeason` in
  `GROUND_WORLD_GLSL`) does to it what the window does, for this month in the north and the south (`setWorldSeason`), so the snow and the
  autumn carry on out to the globe. Where MODIS has water and the map tiles have land (round the shrunken Aral Sea), the globe shows grass,
  not black.
- **Window and world agree**: the window's ground fades out over its outer fifth and from 8 km to 40 km half height, so the difference between
  WorldCover and MODIS (WorldCover sees more forest round Helsinki, say) is a soft change, not a box.

Not done: extra snow with the game's own hill height (the ground plane's shader doesn't know the hills).

## Character (step 5, in part)

- **Dunes**: in hot sand deserts, close up and where the ground is mostly bare, the sand has ripples about 60 m apart, bent by the noise
  (one more sine in the shader, only where it applies). Riyadh: `data/terrain-out/screens/land-colour/riyadh-700m.png`.
- **Woods** (`setWoodsAt` in `render/trees.ts`, fed by `Ground.woodsAt`): the wild trees, which stood along made-up creeks and in copses, now
  stand where the land has trees: up to 0.3 a 7 m cell in full woods, a quarter of the old chance on open land, next to none on bare ground
  or ice, and few in a dry climate, where WorldCover's trees are mostly scrub (so Phoenix's desert lost its green creek belts). No 500 m
  tile holds more than 1,200 trees (the busiest was 1,159 before), or 700 on a phone, thinned evenly. Far off they are the existing one-shape
  trees. A cell's ground coming in replants the tiles planted so far, three a frame, each swapped for its new self.
  Measured at a phone-sized viewport (390 x 844 at 2x, Low graphics) on this desktop's GPU, the same view with and without: New York 3,313 to
  5,600 trees in view, 188k to 213k triangles, 1.7 to 1.9 ms a frame (2.7 to 2.9 ms with the CPU slowed 4 times); Helsinki 2,385 to 5,477
  trees, 227k to 270k triangles, 1.7 to 1.8 ms (2.3 to 2.5). Not measured on a real phone.
- **Not done**: bare rock on steep dry slopes (only where hills exist, and hills are still off on generated cells).

## Screenshots

`data/terrain-out/screens/land-colour/` (desktop, 1400 x 800, by day, server month November unless the name says): New York (and in July and
October), Phoenix, Riyadh, Singapore, Innsbruck, Helsinki in summer and winter, and Phoenix zoomed from the map through the handover to the
globe (`globe-phoenix-*`, `globe-helsinki-winter-*`), and a phone-sized view of Helsinki in November with the woods and without (`phone-helsinki-november-woods-*`).

## Version 2: one colour per area (2026-11-10)

Justin's feedback on the first version: zoomed out and on the globe everything looked brown except snow; the land should be one colour for a
large area, not splotches of forest; and the Himalayas went from snow to dirt with a hard edge. Before and after:
`data/terrain-out/screens/land-colour/v2/` (`before-*`, `after-*`: North America, Europe, the Amazon, India, Africa, the Himalayas; the
globe, 30 km and build zoom; November, July (`-7-`) and January (`-1-`)).

- **The brown** had three causes. The grass turned to straw far too early (a Mediterranean climate was 60% of the way to straw; now grass
  stays green until dryness 0.3 and is straw only in steppe and desert, `DRY_FROM`/`DRY_TO`). The seasons were strong (up to 70% of the way
  to a desert in the brownest month; now 30%, `SEASON_DRY`), and a month with no NDVI reading (cloud, the polar night, the monsoon) counted
  as fully dormant, so a quarter of all land was more than half brown in November and India was brown in July; now such a month changes
  nothing. And MODIS's open shrubland (much of Canada, Australia and Central Asia) counted half bare; now a quarter, and bare ground only
  colours an area where the climate is dry.
- **One colour per area**: the window's shares are smoothed over about 5 km (128 px, two box blurs of 13 texels), the per-cover detail and
  sharpening are gone, and woods only darken an area's colour 45% of the way. The globe and far map use the same colour sums.
- **Snow**: it shows as much as its share, so it fades over the kilometres its share does, with only gentle drifts close up; the land under
  it is the rest of the shares as a whole (it was darkened as the snow's share grew, which drew dark rims round every snowfield). The
  season atlas is softened over about 3 degrees. Cold desert is a muted grey-tan (`#aaa293`), as the Tibetan plateau looks from above.

## Version 3: the same colour at every zoom (2026-11-10)

Justin: "I don't think the terrain color matches at every zoom level." Measured with a zoom walk (`data/scratch/shots/zoomcolour.cjs` in the
worktree: for eight spots it steps from 60 m through build zoom, 2, 5, 10, 20, 40 and 75 km onto the globe, and takes the median colour of a
60 px patch at the middle of the screen). Strips of the sampled colours and the numbers: `data/terrain-out/screens/land-colour/v3/`
(`before-*`, `after-*`, `*-report.json`).

The differences came from:
- **Two maps of the land.** Round the window the colour came from WorldCover (made per cell), and from 8 to 40 km it faded over to the whole
  Earth's MODIS map, which sees forest and fields differently: Paris drifted 8.4 (CIE76 delta E) from the street to the globe, New York 5.
  Now the whole Earth's map is the land's colour at every zoom (`groundAtLL` in `GROUND_WORLD_GLSL`, the one sum the map's grass and the globe's
  tiles both call). A cell's own ground still decides where the wild trees stand and the snow share near by.
- **The tiles' own woods and sand**, laid over the ground once the low-resolution tiles had loaded (the Sahara brightened at 2 km): off.
- **Close-up detail that didn't average out**: the grass's mottling and the snow's drifts are now wobbles round the far-off colour, and the
  mottling is a little fainter.

After: between neighbouring steps at most 2.6 at every spot from the street to 75 km and the handover, the same colour (to within 1) from 2 km
to the globe; street to globe 1.2 to 5.7. The street-level samples cover about 12 m, one patch of the grass's mottling or one dune, so they
differ a little by design. Further out on the globe (0.6 Earth radii up) the patch spans hundreds of km and takes in what is round the spot:
Helsinki's takes in the Baltic.
