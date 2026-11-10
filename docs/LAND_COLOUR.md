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
  put together into one 512 x 512 texture over the window (about 100 m a texel) and one 64 x 64 of the climate, a slice of 128 rows a
  frame; until a new one is whole, the old one is moved to stay where it was on the ground. The PNG is decoded by hand (`decodeRgbaPng`,
  with the browser's DecompressionStream): a canvas premultiplies by alpha, which here is the share of ice, mostly 0.
- **The shader** (`GRASS_GLSL` in `src/render/toon.ts`, used by the ground and the low-resolution tiles). Two texture reads in the window,
  none outside it. The lookup wanders by about 60 m of noise, so edges between kinds of ground aren't squares; close up the shares are
  sharpened towards the commonest. Grass keeps its old warm and cool mottling, bare ground has a fine speckle, trees darker patches, and
  snow comes in drifts, thinner under trees. Where nothing is known (outside the window, before a cell's ground comes), the grass is tinted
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
arrives somewhere new. Putting the window's textures together: about 40 ms on a desktop, in slices of a quarter.
