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
- **Planted foliage** (the Terrain tray: Woods, Pines, Bushes, Flowers, Clear
  trees): the player paints discs, kept in `world/foliage.ts` as a list of
  stamps (saved, and sent online). Each 7 m cell takes the kind of the last
  stamp over it; the plants keep off roads, lots and water, stand on hills,
  and the wild trees give way under any stamp. Bushes and flower clumps are
  only drawn up close.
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

Northeast pieces for terraces and walk-ups (`rowhouseLayout` in `buildings.ts`, `walkupLayout` in `layouts/mainStreet.ts`): flat-roofed
terraces are often brownstones (a raised stone base, a stoop up to the parlour floor, a cornice); narrow walk-ups are now and then
triple-deckers (three painted wooden flats, porches stacked down one side); walk-ups carry iron fire escapes on the street face (a landing
a floor and ladders, `Block.fireEscape`) and, more often than not, a wooden water tank on legs (`Block.tank`), which mid-rises and the
pre-war blocks have too. Stoop steps, porch rails and fire escapes are only drawn up close (`Block.detail`). These are new blocks on new
buildings: what is standing keeps its saved blocks.

The low apartment types only appear on blocks of seven floors or fewer. Most styles come in two or three forms, picked per building: for example a Chicago block may be solid, a U round a light court, or have a stone attic; a pre-war apartment house may be a plain block, an H round an entrance court, or stepped back at the top; a tower in the park may be a slab, a cross, or two point blocks.

### Infill: buildings that fit the gap

Two kinds are built to whatever frontage is free, from about 10 m to 40 m,
and are what make a downtown street continuous:

- **Storefronts**: as many narrow fronts as fit (one per 9 m or so), each its
  own height and colour, shops below and flats above; sometimes a single
  storey under a tall sign.
- **Walk-up apartments**: three to six floors of brick, plain with a stoop,
  or with bays, or with fire escapes; wide ones are two or three in a row.

### The ground

City lots (homes and shops built to the street: apartments, walk-ups, rowhouses, towers, shop rows, storefronts, small offices, and the
tall services) draw their own ground from their layout (`src/render/lotGround.ts`), so nothing about it is saved or sent online:

- **Frontage**: from the sidewalk to the building line in the sidewalk's colour, so the street's paving runs up to the walls.
- **Forecourt**: concrete in front of a building set further back; a **plaza** of brick paving only in front of a tower.
- **Garden** behind homes: the ground itself, so lawn and bare earth are always the climate's colour, inside low brick walls (walk-ups,
  terraces) or hedges (apartment blocks), with a planted bed and now and then a tree.
- **Service yard** behind shops and offices: concrete, or gravel where the climate is dry (`setDryness`, from the place's Köppen class).
- **Parking**: the layout's own paving, as before.

The materials are one table (`GROUND_MATERIALS`) for regions to recolour. Neutral greys take the look's paving colours like the sidewalks;
brick, gravel and beds keep their own (`unpaved` in `toon.ts`). Walls, beds and trees are only drawn up close.

Inside a block (`src/render/urban.ts`), ground that two or more lots reach (40 m behind each, 8 m to its sides) takes the kind they ask
for: gardens where a third or more of them are homes, a plaza among towers, a service yard otherwise. The yards are drawn squared to the
lots they lie behind, not as 8 m cells. Houses are as they were: fenced gardens and a street tree out front.

### Lot packing

Terraces, walk-ups, storefronts, shop rows and apartment blocks build wall to wall (`src/world/packing.ts`); detached houses keep
their side yards. Along each side of a street the free frontage is a few runs, each ending at a neighbour's lot or a cross street.
A new lot goes against one end of the run it lands in, as wide as the run or an even share of it (terraces are as many houses of
about 10 m as fit), and as deep as the block allows, to meet the lots from the street behind (never past its holder's plot). At a
cross street it is a corner lot: its end unit comes forward to the corner and a wing runs along the side street to the back of
the lot, and the side street's lots start behind it. A gap too narrow for the zone's standard building is filled exactly by its
filler (a walk-up, a storefront). Only new lots are packed: buildings already standing are never moved.

`scripts/measure-street-wall.mts` grows a zoned grid and measures the street wall round the middle block (`src/world/streetWall.ts`);
`scripts/plan-street-wall.mts` draws it as a plan.

### Regions

Every world has an architecture region (`src/world/regions.ts`, the Regional architecture and looks plan): seventeen, by append-only
id (the plan's sixteen and the US Sun Belt). A cell of the plane is looked up when it is surveyed: the country and subdivision at its
middle, from the nearest of Overture's named places (`lookupDivision` in `server/terrain/overture.ts`, 1-2 s a cell), mapped by a
country table with subdivisions where a country splits (the US Northeast and Midwest, the Sun Belt; north Italy with Western Europe;
south China with Southeast Asia; the south of France with the Mediterranean). It is kept on the cell's map record (`MapRecord.region`),
saved with the world and sent in `welcome`. Without one, latitude and longitude say roughly (`bandRegion`); The Region and single
player are North America, and New York is the Northeast. Worlds built before regions are looked up when the server starts.

Kinds that come in several styles pick one by their seed (`pickStyle`): a style has a weight in each region (`'*'` everywhere), and
downtown leans global (30% local in the core, 70% past the inner ring). The style is stored on the building (`Building.style`, also
append-only), and with its blocks, so a later change to the table never repaints a city. The Northeast pieces are its styles:
brownstone terraces, brick walk-ups with fire escapes and more tanks, triple-deckers.

Borders blend (`regionAt`): a cell's survey also looks up the regions just across its four edges (`RegionInfo.edges`,
`server/terrain/regionLookup.ts`), and a building within 5 km of an edge with another region across it takes its local styles from
that region as often as not at the border and less so further in, in patches (value noise over the plane, so they carry on across
the border), by its seed. The global styles ignore borders. `scripts/plan-region-blend.mts` draws it.

`?region=nordic` (or `game.setRegion('nordic')`) builds new buildings in another region, for a look, and on a map with no place on
Earth paints the grass, yards and trees in its typical climate (`TYPICAL_CLIMATE`); `FORCE_REGION=nordic` does it on a server.

The regions with styles of their own so far (`src/world/layouts/regional.ts`; the pilot's from the palettes of the old themes):

| | Nordic | Mediterranean |
|---|---|---|
| Houses | half a storey and a half of painted timber (Falu red, ochre, white) under a steep dark gable, a porch, a shed, no garage; or two storeys of boards with a glazed veranda; or a Danish bungalow of yellow brick under black glazed tiles, a carport, a beech hedge. A white picket fence, a flagpole with the country's pennant now and then, birches and a spruce | stucco under a low hip of clay tiles, shutters, a walled garden, a car port; a third of them stone farmhouses under a long low tiled gable, a pergola, a dry-stone wall; cypresses either side of the gate on half; whitewashed cubes with blue shutters now and then |
| Terraces | painted timber, steep dark gables, a canopy over each door, a picket fence | stucco, low tiled gables, shutters, an iron balcony at each house's first floor |
| Walk-ups, shopfronts | rendered walls under mansards; half of the walk-ups lamellhus, under a low gable with a stack of balconies down the front; a painted fascia over each shop | stucco and shutters, balconies up the front, solar water heaters on the roof now and then; taller shopfronts under tiles, canvas awnings over the shops |
| Apartments | a city block to the street round a court, granite base, mansard of tin or copper, now and then a corner tower | the same block in warm stucco, shutters, a balcony at each floor, a tiled hip |
| Wild trees | spruce and pine stands with birch | umbrella pines, cypresses, olives, a few broadleaves |

| | Western Europe | Low countries and Germany |
|---|---|---|
| Houses | a pavillon of pale render under a hip of slate or tiles, shutters, a low wall and hedge with a painted iron portail, a garage; three in ten Breton longères (one long storey of granite or render under a steep slate gable, a dormer, white shutters, a low stone wall); Alpine chalets (half in Switzerland) | white render under a steep gable of red tiles, half-timbered now and then, a garage, a hedge; Dutch brick houses gable end to the street under black glazed or orange tiles, a door canopy, a clipped hedge, a birch (most in the Netherlands and Denmark); Alpine chalets (half in Austria): render below, dark timber above, a low wide gable, a balcony with geraniums |
| Terraces | render under slate gables, shutters, iron railings to the street | brick, gables to the street, stepped, a clipped hedge |
| Walk-ups, shopfronts | stone under slate mansards, shutters, iron balconies up the front on most; café awnings and painted fascias over the shops | render under steep tiled hips (half-timbered now and then), balconies on some; shopfronts in brick with stepped gables and painted fascias |
| Apartments | Haussmann: cream stone, slate mansard, the long iron balconies of the second floor and the top | render under a steep hip of red tiles |
| Wild trees | oak and beech, planes and poplars, pine stands | mixed broadleaf, spruce stands, birches |

| | British Isles | Japan and Korea |
|---|---|---|
| Houses | semis of brick or pebbledash under slate or tile hips, a bay up both floors, a coloured front door, a chimney with pots, a brick wall and privet to the street; three in ten of the rest bungalows; whitewashed or harled cottages under a slate gable with a stack on each end and a dry-stone wall (nearly half in Ireland, Scotland and Wales) | two storeys of pale siding close to the street under a low hip of grey-blue tiles, a parking space in front, block walls; modern flat-roofed boxes in white, grey or black with a steel car port; old houses of dark boards under a taller tiled hip behind a clipped hedge, a garden pine |
| Terraces | brick under slate gables, a painted bay, a coloured front door and a chimney stack with pots to each house, a low wall along the front | pale siding under low tiled gables, a canopy over each door, a block wall to the street |
| Walk-ups, shopfronts | brick under slate hips and gables, balconies on some walk-ups; painted fascias over the shops | small flats with a balcony and rail along every upper floor; pencil-thin shops of three to six floors with sign blades, a vending machine by most doors |
| Apartments | a red-brick mansion block on a stone base under a slate hip | a slab of ten to fifteen floors, a balcony along every floor, a lift tower |
| Wild trees | oak and ash, a few conifer plantations | cedar and cypress forest, pines, broadleaves with cherry blossom now and then |

| | US Northeast and Midwest cores |
|---|---|
| Houses | New England colonials (two storeys of clapboard under a side gable, black shutters, a pediment over the door), Cape Cods (a storey and a half of grey shingle or white clapboard, a steep gable, two dormers), Victorians (painted sage, mustard, plum, gable end to the street, a porch along the front); a drive to a detached garage behind, a white picket fence, a maple |
| Terraces | brownstones (as Manhattan has them), and Philadelphia's and Baltimore's red-brick rows with a door canopy to each house |
| Walk-ups, shopfronts | brick walk-ups with fire escapes and water tanks, triple-deckers (as Manhattan has them); a main street of brick and paint with awnings and painted fascias |
| Apartments | pre-war court apartments: four to six storeys of brick in a U round a planted court open to the street, a pale cornice, a canopy over the door, a wooden water tank |
| Wild trees | maples and oaks, white pine stands, birches |

The Northeast's newer styles (ids 89 to 92) keep off Manhattan (`setStyleKeepOut`, set by world/manhattan.ts), whose buildings stay as designed.

| | US Sun Belt |
|---|---|
| Houses | ranch houses: one storey of stucco under a low hip of clay tiles, a garage wing, a block-walled back yard with a pool more often than not, palms; gravel front yards in the desert (AZ, NM, NV). In Arizona and New Mexico, Pueblo revival as often: flat-roofed adobe, a storey stepped up now and then, vigas, a walled court, a ramada |
| Terraces, walk-ups, shopfronts | stucco under low tiled hips |
| Apartments | garden apartments of three or four storeys round a pool, stucco and tiles, palms |
| Strip malls | stucco, a tiled pent roof along the front of each shop, palms down the lot's sides (elsewhere strip malls are as they were, style `stripMall`) |
| Wild trees | live oaks, southern pines, palms |

| | Latin America | Middle East and North Africa |
|---|---|---|
| Houses | painted block in bright colours built to the street and the lot's sides, one storey or two, a gate for the car, a black water tank on the roof, often a storey going up in bare block or hollow brick with rebar out | a courtyard house: a high wall to the street and round the lot, a door in it, rooms round a paved court on two sides, flat roofs, a tank, a palm in the court |
| Terraces, walk-ups, shopfronts | painted, every roof flat, tanks here and there | sand and cream render, every roof flat, white tanks |
| Apartments | a concrete slab of six to twelve floors, pale paint, a balcony along every floor, three tanks on the roof | the same of five to nine floors in sand render |
| Wild trees | tropical broadleaf, palms | date palms, olives, cypresses |

| | South Asia | China |
|---|---|---|
| Houses | painted concrete (pinks, yellows, turquoise) of two or three storeys just back from the street behind a low wall and a gate, a balcony at each upper floor, a stair cabin and a black tank on the flat roof, rebar now and then | white tile and blue glass, two or three storeys, balconies, a little hipped pavilion of red or grey tiles on the roof now and then, a wall and a red gate to the street |
| Terraces, walk-ups, shopfronts | painted, flat roofs, tanks, sign blades on some shops | grey-brick lanes under low tiled gables; walk-ups and shops in white tile with blue glass, red and yellow sign blades |
| Apartments | painted concrete slabs of five to ten floors | a point tower of fifteen to nineteen floors on a podium of shops |
| Wild trees | banyan and neem, palms | pines on the hills, poplars and planes |

| | Southeast Asia | Oceania |
|---|---|---|
| Houses | a storey of teak-brown boards or pale paint raised on posts, the car in the shade under it, a steep gable of clay tiles or painted metal, palms | half Queenslanders (weatherboard on stumps under a hip of corrugated iron, a verandah with its rail and stairs, a carport), half red-brick bungalows under terracotta hips |
| Terraces, walk-ups, shopfronts | shophouses in pastel paint under clay-tile gables with shutters; tube houses, narrow and each its own height, with signs | terraces of brick or weatherboard under iron hips; red-brick walk-ups under tiled hips; painted shops |
| Apartments | pastel concrete slabs of eight to fifteen floors, tanks | pale slabs of four to eight floors, no tanks |
| Wild trees | palms, rainforest | gums, pine plantations, palms in the north |

| | Sub-Saharan Africa | Central and Eastern Europe |
|---|---|---|
| Houses | a storey of rendered block in ochre, cream or a bright colour under a low roof of corrugated iron (bare, rusted, painted), a compound wall to the street with a painted steel gate; three in ten colonial bungalows, white, an iron hip out over a verandah | half cube houses under a pyramid of tin or tiles, half a storey and a half under a steep gable; pale render, a picket fence |
| Terraces, walk-ups, shopfronts | painted, under low iron gables or flat with tanks; shops with signs | baroque old towns: ochre, pink, mint and cream under tall roofs of red tiles |
| Apartments | painted concrete slabs, tanks | panel blocks of five or nine storeys, their section joints, a stack of glazed balconies now and then |
| Wild trees | flat-topped acacias, palms, broadleaf | spruce and pine, birch, broadleaf |

Roof parts: `Block.roof = 'mansard'` (the same ten triangles near and far), `Block.ridge = 'v'` (a gable end to the street) and
`Block.stepped` (stepped, up close only), `Block.timber` (half-timbering, up close only), `Block.tiles` (four courses up each long slope, up close
only), `Block.shutters` (a panel behind each window on the street face, up close only). A regional building is within a fifth of its
kind's triangles. Palms: wild tree kind 7, and `trees[].palm` on a lot (five fronds, drawn from above and below). A lot's other trees can
be `trees[].sp` 'conifer', 'cypress' (the crown drawn tall and narrow) or 'birch' (a white trunk, a light crown). Makeovers (`MAKEOVERS`)
can add awnings, fascias, balconies, a lamellhus's gable, solar heaters, door canopies and a front fence (`dressUp`).
Snow: roofs, tree tops and lot lawns whiten with the share of the ground under snow this month (`Ground` hands its window's snow to
`toon.ts setSnow`; materials made with `snow: true`, in the vertex shader, nothing when no snow lies in the window). `?snow=0.8` or
`game.setSnow(0.8)` for a look. Flat-roof regions' parts (layouts/regional.ts roofClutter): `Block.tank` with short legs for plastic tanks,
rebar as four thin up-close stubs; MAKEOVERS `flat`/`tanks`/`rebar`.
Road paint: centre lines (and the highway's inner edge) yellow in the Americas, white elsewhere (`regions.ts yellowLines`, the marking
shader's `uWhiteLines`; set each frame from the world's region).
Water: the bands' colours times `water.ts WATER_TINT`, by the climate under the view (the Earth's, or the region's typical one): a cold
sea darker steel blue, a tropical one turquoise, a dry land's teal; the water and the creeks share it (`toonMaterial({ tint })`).
Sun and sky: the midday sun's height goes by the view's latitude and the month the ground shows (`daylight.ts noonElevation`: low all day
in a northern winter, high in the tropics); the haze and sky by the climate (dusty and paler where dry, thicker and whiter where humid,
clear and deeper where cold). A made-up map keeps the light as designed. `?lat=` for a look.
Cars: each region's paint and body mix (`carMesh.ts CAR_MIX`): the Americas as always; Europe, Japan and South Asia many small cars (the
sedan drawn shorter and narrower in the shader, body code 0.25), white-heavy paint in Japan, China and the Gulf, SUVs in the Gulf. By
the car's slot, so every screen agrees. Parked lot cars (layoutParts PARKED) are not regional yet. The wild trees' crowns are tinted by the climate (`treeColour`), boreal darker and dry olive-drab.

## Time of day

`src/render/daylight.ts` moves the light with the game clock. The sun rises
in the south-east at 06:00, stands where the look was designed (`SUN`,
`SUN_ELEVATION`) in the early afternoon and sets at 20:00. Shadows swing round
and lengthen with it (never from a sun lower than 16 degrees; they fade out
instead), the light turns golden when the sun is low, and after dusk the city
goes a moonlit blue that stays readable. All of it is the shared uniforms
(`LOOK`, `SHADOW`, the final pass), so nothing is rebuilt as the hours pass.

After dark:

- **Windows** light up a few at a time through the evening and go dark in the
  small hours, warm lamps mostly and now and then a cool office light. A face
  that lights up carries a code in its vertex colour (`glowing()` in
  `toon.ts`); the toon shader takes it off again, so by day it draws as before.
  Glass walls are cut into an office per floor, so towers light in a pattern.
- **Streetlights** (`streetlights.ts`) stand along every road but in tunnels,
  and throw a warm pool onto the road. Shopfronts and lobbies stay lit.
- **Cars** show head and tail lights.

**T** switches between the clock, always day (the designed look) and always
night, remembered on that computer.

## Things moving about

- **Construction** (`construction.ts`): a new building is left out of the lot
  meshes while it goes up. Scaffolding with a walkway and netting climbs a
  storey ahead of it, a tower crane slews beside anything over about 22 m, and
  the scaffolding comes down when it is done. Not for loads, undo, or more than
  60 buildings at once.
- **People** (`life.ts`) pace the sidewalks, a few on quiet streets and crowds
  where the blocks hold many homes and jobs. **Boats** run up and down the
  rivers and lakes (a few on the open sea), with a wake. **Smoke** drifts from
  factory and power station chimneys. All are moved in the vertex shader from
  one time uniform, which only runs while the game does.

## Architecture themes

`src/render/themes.ts` repaints homes, rowhouses, walk-ups, shops and small
offices in one of six palettes: Classic American (as built), Mediterranean,
Nordic, Southwest adobe, Seaside pastel and Brownstone. Each original colour on
a building maps to one theme colour, so matching parts still match. Towers and
big buildings keep their period designs. **U** steps through them; it is only
how that screen draws the city, so nothing is saved.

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
