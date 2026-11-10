# The colour of the land

The ground takes its colour from where it is on Earth: sand in deserts, straw in savanna and steppe, olive moss on tundra, deep green in the
wet tropics, and today's green in temperate wet places like New York. The plan this follows is the "Real-world land colour plan"
(https://claude.ai/artifact/85BtzcaDEXrEMUo1bVzfLA).

## Data

| What | Where | Licence | Size |
|---|---|---|---|
| Köppen-Geiger classes, 1991-2020, 1 km (Beck et al. 2023, V3) | https://www.gloh2o.org/koppen/ (figshare 10.6084/m9.figshare.21789074, file `koppen_geiger_tif.zip`, https://ndownloader.figshare.com/files/61012822) | CC BY 4.0 ("Freely use, adapt, and share these maps under CC BY 4.0, with attribution to Beck et al. (2023)") | 130 MB archive; the one entry used, `1991_2020/koppen_geiger_0p00833333.tif`, is 7.4 MB packed, 12.5 MB on disk |

Credit: "ESA WorldCover, Beck et al. Köppen-Geiger, NASA" is on the map's attribution line (`lowres/lowRes.ts` ATTRIBUTION).

Beck, H.E., T.R. McVicar, N. Vergopolan, A. Berg, N.J. Lutsko, A. Dufour, Z. Zeng, X. Jiang, A.I.J.M. van Dijk, D.G. Miralles (2023).
High-resolution (1 km) Köppen-Geiger maps for 1901-2099 based on constrained CMIP6 projections. Scientific Data 10, 724.

## How it works

- **Climate** (`src/world/climate.ts`). Each Köppen class is a point in a square of dryness (0 rainforest, 1 desert) and warmth (0 ice cap,
  1 tropics). Grass, bare ground and trees each have a few anchor colours across that square, mixed smoothly, so neighbouring classes blend.
  The same sums are written as GLSL (`GROUND_PALETTE_GLSL`) for the shaders.
- **Köppen on the server** (`server/terrain/koppen.ts`). The archive is never downloaded whole: its directory and the one entry are read by
  byte range, once per server, into the terrain cache as `koppen/koppen_1991_2020_1km.tif`. `server/terrain/tiff.ts` reads it (LZW, tiled).
- **GET /api/ground/<cell>** (`server/ground.ts`): a cell's climate, from 5 x 5 places over it.
- **In the browser** (`src/render/ground.ts`): the cell under the middle of the window tints the grass (`uBase` in `GRASS_UNIFORMS`). A map
  with no place on Earth, or the sea, keeps today's green.
