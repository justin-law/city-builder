# Art style: Soft Diorama

The game looks like a clean low-poly model of a city: flat colour on every
face, soft natural light, no outlines, soft shadows on the ground, a little
shading in corners and a touch of haze with distance. The interface uses the
same colours.

Five other looks were drafted alongside this one (Pixel Tycoon, Crisp Cartoon,
Toy Miniature, Flat Minimal, Ink & Watercolour). They, and the switchable
style system they lived in, are in git at commit `36f08b9`.

## Where the look lives

| What | Where |
|---|---|
| Sun direction and height, face tones, paving colours, sky | `src/render/toon.ts` (`SUN`, `SUN_ELEVATION`, `LOOK`, `SKY`) |
| Ground colour | `grassMaterial` in `src/render/toon.ts` |
| Ground shadows | `src/render/shadows.ts` |
| Shadow tint, corner shading, colour grade, haze, vignette | `postMaterial` in `src/render/toon.ts` |
| Render resolution | `View.resize` in `src/render/view.ts` |
| Interface colours and font | `:root` in `src/styles.css`; the boot screen's copies are inline in `index.html` |

## How it is drawn

- **Tones, not lights.** Every face takes one of a few tones from its normal:
  tops are brightest, slopes and walls grade from a cool shade to a warm sunlit
  tone as they turn towards the sun. Nothing is lit per pixel.
- **Paving.** Meshes still carry their original asphalt and concrete greys.
  The shader recolours flat, neutral surfaces to the look's two paving colours,
  so roads, lots and plazas always agree.
- **Ground shadows without shadow maps.** Anything that stands up is drawn a
  second time, squashed onto the ground along the sun's direction. That copy
  writes only "shadow here" into the picture's alpha channel, and the final
  pass tints those pixels. Shadows fall on the ground only, not on other
  buildings.
- **Smooth edges.** The picture is rendered at twice the screen's resolution
  and filtered down. **P** switches to one rendered pixel per screen pixel for
  slow graphics hardware.

## Models

- **Trees** (`src/render/trees.ts`, `src/render/foliage.ts`): three kinds, a
  spreading broadleaf, a tall broadleaf and a tiered conifer, built from
  20-sided leafy blobs and cones with brown trunks. The map is cut into 500 m
  tiles; a tile is planted the first time the camera comes near it, and only
  tiles on screen are drawn. Up close each tree is 30 to 70 triangles, further
  out a dozen, and from very far away (smaller than a pixel) none are drawn.
  Yard, street and median trees use the same leafy blob.
- **Vehicles** (`src/render/vehicle.ts`): one model with three body shapes
  (sedan, SUV, pickup) sharing the same triangles, so the car shader can give
  each car a shape as well as a colour. Sloped glass, wheels, head and tail
  lights; a bus with a window band and roof unit. Wheels and lights drop out
  when zoomed out, cabins when zoomed far out. Parked scenery cars use the same
  model.
- **Buildings** (`src/render/buildingMesh.ts`): flat roofs have a roofing-grey
  deck inside a parapet, with air-conditioning units where nothing else stands
  on the roof and skylights on big-box stores. Coloured roof slabs became
  coloured parapets. Tall buildings have a glazed lobby. Houses have painted
  window frames and chimneys. Signs read the right way round from both sides.

All of these are built in the mesh code from the same building data as
before, so saved cities get the new models too.

### Downtown buildings, by period

Towers and apartment blocks are each drawn from a period, so a skyline reads
as a city that grew over a century (`towerLayout`, `apartmentLayout` in
`src/world/buildings.ts`).

| Offices | | Apartments | |
|---|---|---|---|
| Chicago School, 1890s | brick base, shaft, heavy cornice | Tenement row, 1900 | narrow brick walk-ups, fire escapes, roof tanks |
| Beaux-Arts, 1910s | block, slender tower, copper pyramid | Pre-war house, 1925 | brick on a limestone base, penthouse, water tower |
| Art Deco, 1930 | stone tiers, crown, mast | Garden apartments, 1930s | stucco U round a court, tiled roof |
| Setback tiers, 1930s | three broad steps | Tower in the park, 1955 | plain brick slab on a lawn |
| International Style, 1950s | glass slab on a podium | Brutalist, 1970 | concrete, a balcony to every floor, stair core |
| Miesian, 1960s | dark box over a recessed lobby | Painted slab, 1980s | slab, wing, coloured parapet |
| Brutalist, 1970 | concrete, top-heavy, service core | Postmodern, 1990 | brick, pale bays, stepped skyline |
| Twin towers on a podium, 1970s | | Podium and tower, 2010 | glass flats over a stone base |
| Postmodern, 1985 | granite, gabled top | Five-over-one, 2015 | coloured panels over a concrete ground floor |
| Glass and spire, 1990s | | | |
| Corporate glass box, 2000s | | | |
| Tapering glass, 2010s | stages shrinking to a blade | | |
| Stacked boxes, 2015 | offset volumes, dark gaps | | |

The low apartment types only appear on blocks of seven floors or fewer. Most styles come in two or three forms, picked per building: for example a Chicago block may be solid, a U round a light court, or have a stone attic; a pre-war apartment house may be a plain block, an H round an entrance court, or stepped back at the top; a tower in the park may be a slab, a cross, or two point blocks.

### Infill: buildings that fit the gap

Two kinds are built to whatever frontage is free, from about 10 m to 40 m,
and are what make a downtown street continuous:

- **Storefronts**: as many narrow fronts as fit (one per 9 m or so), each its
  own height and colour, shops below and flats above; sometimes a single
  storey under a tall sign.
- **Walk-up apartments**: three to six floors of brick, plain with a stoop,
  or with bays, or with fire escapes; wide ones are two or three in a row.

The ground between city buildings is paved, not grass (`src/render/urban.ts`).

## Interface

The city is a soft diorama; the interface round it is a city engineer's
console in daylight (`src/theme.css` skins it; `src/styles.css` lays it out):

- **Chrome**: frosted glass, pale blue-grey with a white rim, the map blurred
  behind it. SimCity 4's translucent chrome, made as light as the SimCity
  that followed it. (A first version in dark steel blue was too heavy.)
- **Read-outs**: every figure sits in its own inset window, like an
  instrument; money is green, losses red.
- **Tools**: round glossy azure buttons in the dock; white plates in the trays.
- **On**: whatever is switched on is a green highway guide sign with a white
  border. The bulldozer is stop-sign red.
- **Lettering**: Barlow and Barlow Condensed, drawn from California's road
  signs and number plates; labels in condensed capitals.
- **Dark things**: only the news strip, the label that follows the tool, and
  explanations, so that they read over glass and grass alike.
- **Demand** has its own meter at the left of the dock (R, C, O, I).

## Known rough edges

- Shadows fall on the ground only: a tower does not shade its neighbour's wall.
- The road-drawing preview and the traffic overlay keep their own colours.
- On a weak integrated GPU the sharp picture (four times the screen's pixels)
  is the first thing to turn off: press **P**.

## Checking how it looks

`scripts/capture/` holds a small screenshot receiver and page helpers for
capturing the canvas, or the canvas plus the interface, at full resolution.
See the comment at the top of `scripts/capture/receiver.cjs`.
