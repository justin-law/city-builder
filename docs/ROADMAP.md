# Roadmap

Each milestone ends with something playable and measurable.

| # | Milestone | Contents |
|---|---|---|
| **V0** ✅ | Foundation | Vite + TS + Three.js; worker plumbing; orthographic camera (pan, zoom, rotate); render-on-demand; perf overlay |
| **V1** ✅ | Roads | Curve-based network; straight & curve tools; snapping; auto-junctions; road types; elevation levels & overpasses; Add/Remove lane; bulldoze; merged road meshes |
| **V2** ✅ | Places & parking | Subdivisions with driveways; MegaMart, office park, strip mall, Burger Barn, Gulp Gas with parking lots; access points |
| **V3** ✅ | Traffic core | Lane graph & connections; IDM car following; first-come junctions with conflicts; A* routing; parking-to-parking trips; full-day schedules; instanced cars with GPU interpolation |
| **V4** ✅ | Feedback | Traffic data view; stats panel; induced demand; parking search & circling |
| **V5** ✅ | Junctions | Priority roads, traffic signals, roundabouts; junction inspector |
| **V6** ✅ | Highways | Highway tool that draws paired carriageways; interchange templates (diamond, parclo, cloverleaf, trumpet, stack) with flip (F); eminent domain clears buildings in the way |
| **V7** ✅ | Growth & economy | Sprawl growth AI; taxes, upkeep, corporate deals; approval |
| **V8** ✅ | Moses mode | Pre-built city scenario; eminent domain; political capital |
| **V9** ✅ | Transit & driver behaviour | Buses with mode choice, lane changing (MOBIL), drive-through queues, gas stops. (Street parking and parking minimums moved to the backlog.) |
| **V10** ✅ | Scale | Level of detail for distant cars; save/load; 20k+ drivers |
| **V11** ✅ | Look | Soft Diorama art style; new trees, vehicles and building detail; restyled interface and boot screen |
| **V12** ✅ | Zoning & industry | Frontage zoning (six zones); industrial buildings; trucks based at loading docks |
| **V13** ✅ | The Region | 10 km map with a standing downtown; scenery loaded by tile; plots, ownership and zoning by distance; influence |
| **V14** ✅ | Living conditions | Pollution carried by wind; desirability; income bands; power, water and waste |
| **V15** ✅ | Chunking | Roads and lots drawn as 500 m chunks; edits rebuild only what changed |
| **V16** ✅ | Online, first version | A server holding one shared region; commands checked server-side; deployed on Railway |
| **V17** ✅ | Accounts (was M1) | Name and password; sessions the server checks; land, influence and money tied to the account; browser-id players move across by creating an account in that browser |
| **V18** ✅ | Money online (was M2) | A treasury per player; building costs; property and sales tax from your own plots; upkeep of your own roads; utilities and buses paid by whoever builds them; books freeze 15 minutes after you leave |
| **V19** ✅ | The rest of the tools online (was M3) | Interchanges, roundabouts, bus routes, corporate deals, placing shops and industry by hand, bridge restyling, and undo of your own recent edits |
| **V20** ✅ | Safety net | Backups of the save files (at start, daily, by hand); save-format migration; password reset; the `/cityhall` admin page |
| **V21** ✅ | Terraforming | Fill water in, dig land out, by the brush; saved and shared online; water drawn in tiles |
| **V22** ✅ | Goals (was M6) | Town tiers (Homestead to City) and one request at a time from the residents; both pay money and influence |
| **V23** ✅ | New interface, phones | Resource strip, tool dock with trays, goals card, minimap; a layout for an upright phone; touch gestures |
| **V24** ✅ | Cheaper to run; a downtown that works | Vehicle stream cut by about 85%; short trips walked, half of apartment households car-free; downtown rebuilt with a ring, avenues and spread-out offices |
| **V25** ✅ | Built-up streets; whose traffic, whose smog | Storefronts and walk-ups in any width; growth and the downtown generator fill the gaps standard lots leave; map views that colour roads and bad air by the town they come from |
| **V26** ✅ | Cars that park | Vehicles are drawn driving into and out of parking spaces and through drive-throughs, instead of jumping |

**Status:** V0–V26 are done. The game's direction is now multiplayer first
(a persistent shared region), with single-player as a sandbox and tutorial.
What comes next is below; known bugs are in `docs/BUGS.md`; how online play
works and what it lacks is in `docs/ONLINE.md`.

## Next milestones

In the order I would build them. Nothing here is started unless it says so.

| # | Milestone | Contents | Why it is next |
|---|---|---|---|
| **M4** | Playing together | Shared utilities by contract between players; cross-border effects made visible (whose traffic, whose pollution); a regional council for shared projects | The cooperation and rivalry the mode is for |
| **M5** | Upzoning petitions | Raise a plot's zoning class by petition: costs influence, nearby residents vote, takes days (design agreed in outline) | Deferred on request |
| **M7** | Open to strangers | Chat, moderation, rate limits, name rules, abandoned-plot policy, backups of the save file | Today it is safe among friends only |
| **M8** | Scale | Rebuild only the part of the lane graph an edit touches; send parked cars once instead of every tick; world updates as differences; several simulation threads | A full 10 km region will outgrow one whole-graph rebuild and one core |

## Backlog (not scheduled)

Left over from goals, terraforming and the new interface:

- Tier unlocks beyond money and influence (a civic building, a zoning allowance): a natural home for upzoning (M5).
- More kinds of request (parks, schools, commute time), which need new buildings or figures first.
- Goals balance: the tier thresholds and rewards are first guesses.
- Terraforming: raising and lowering land (hills), not just land against water; beaches and trees growing back on filled land.
- The interface on a real phone: it was laid out and tested in an emulated 390 px window, not on a device.
- Lock the admin page by default before the server is opened to strangers (M7).

Left over from accounts, money and the online tools:

- Password reset (needs e-mail, or an admin command); changing a name or password.
- Balance of the online economy: taxes run 40 times the single-player rate
  (`MONEY.pace`), a newcomer starts with $2M, buses are dear next to a young
  town's income. All first guesses, untested with real players.
- A player in debt online just can't build; nothing else happens.
- Undo online does not cover claims, bulldozed roads, roundabouts or interchanges.
- Per-route ridership and parking figures in the online inspector.

- Tuning by play: influence earned and plot prices; desirability weights and
  income thresholds; utility capacities and costs; households per warehouse
  and factory; truck runs per day; how fast zoned land fills online.
- Single-player: a tutorial; the smaller "start from a small town" idea;
  zoning phases 2 and 3 (`docs/ZONING_PLAN.md`).
- Industry with consequences beyond jobs (approval, budget).
- Articulated trucks; freight to shops other than MegaMart.
- **Connect (in).** Pick a highway and the roads or highways to join to it;
  the ramps are worked out at any angle (`src/world/autoInterchange.ts`):
  diamond, partial cloverleaf, cloverleaf, stack, trumpet, directional T, Y,
  slip ramps between parallel highways, a highway ending at a road. Its
  yardstick is the interchange lab: `npm run lab` builds every layout in
  `scripts/lab/scenarios.ts` and says what is wrong with each
  (`scripts/lab/check.ts`); `scripts/lab/page.ts` builds them in the game
  for contact sheets. Add a layout there before changing the planner.
  Known limits are in BUGS.md.
- **Interchanges first, roads after.** Today an interchange can only be
  dropped where a highway already crosses a road. The other way round should
  work too: place an interchange on open land as a free-standing piece with
  stubs (two for the highway each way, two or more for the cross road), then
  draw highways and roads out from the stubs, snapping to them. Needs: an
  interchange plan that doesn't depend on an existing crossing (it lays its
  own short lengths of highway and cross road); stubs the road tool
  recognises as ends to continue from, for both carriageways at once;
  rotation and size while placing; the land rules for something that may sit
  across several plots; and the price shown before anything connects to it.
- A generated map (river, lakes, coast from a seed) instead of the fixed one.
- Street parking, parking minimums, bus route paths drawn along roads,
  transit cuts in the career.
- Shadows cast onto other buildings.

Left over from town figures and boundaries (docs/SEAMLESS.md, "Towns"):

- Population history: a daily snapshot per town, a chart of the last 90 game days, and growth over 7 game days on the card.
- Traffic flow score per town: `CityStats.measureFlow`, keyed by town instead of player.
- Commuters in and out, on the card's Metro view.
- Unnamed places on the map: "Unnamed, 1,240 homes", with a button to name it (worked out and stored today, but not shown).
- A better name prompt: asking once an unnamed patch reaches 50 households, instead of building 5 km from any name.
- Commuting across cell borders: each cell runs its own traffic, so a metro stops at the border.
- Splitting twin towns by distance along roads, not in a straight line.

## To do from recent plans

What the plans of late October and early November have left to build, checked against the code on 2026-11-02
(`origin/main` a8940ab, and the `global-map` and `globe-view` branches). Nothing here is started unless it says so.
The plans marked "doc" are private Claude Docs on claude.ai, not files in this repo.

### Directions

- Google Maps-style directions from location A to location B, with a choice of transit modes (walk, car, bus, subway,
  etc.), showing route and time per mode.

### Global map

Plan: [Global shared world map](https://claude.ai/artifact/PgZfi6ykKz9j2EUUgBrCsX) (doc), with its
[review](https://claude.ai/artifact/Nf8KxZQb5UD2pztQGDA8id) (doc), whose five-step proof of concept this follows.

- **Started, not on main:** finish the globe (step 3). `globe-view` holds a work-in-progress commit (392525d); the
  sphere, city dots, fly-to and the cut to a city still need finishing and merging.
- **Done but not on main:** merge the data-driven map (step 1, 916143c and d547308 on `global-map`). Check that the
  one-off migrations do nothing on a generated map: `rebuildDowntown` is limited to the region, but
  `restoreFirstManhattan` and `addMissingServices` run on every start.
- Shard registry and front process (step 2): `shards.json`, one worker per shard, the front process owning accounts,
  bans and sockets, every worker saving before a deploy stops it. Check Railway's memory limit first.
- `/@lat,lon,zoom` links, and zooming out past the map edge to reach the globe (part of step 3).
- Found a city anywhere (step 4): a button on the globe, an overlap and spacing check, a default city size, water from
  a coarse coastline dataset (Natural Earth).
- Move New York to its real place at 1:1 (step 5, last): an offline job over the save file, with a backup.
- Later, after the proof of concept: elevation data, pre-generated terrain, parking idle cities, panning and edits
  across borders, tiles on a CDN, Postgres, a real directory.

### Desktop banner ads

Plan: [Desktop banner ad monetization plan](https://claude.ai/artifact/VWoDjbfLQHrgz9rpKmvgx5) (doc). None of it is
built. Under $1 a month at today's traffic, so only the groundwork is for now; phones get no ads.

- Groundwork: a custom domain on Railway; a `public/` folder with About and How to play pages, a privacy policy and a
  placeholder `ads.txt`; `.txt` in the server's `MIME` table; an `ADS=off|start|all` switch, off by default; a count of
  daily players.
- At about 100 daily players: apply to AdSense with the tag on the start screen only, and set up its consent message.
- Start-screen ad on desktop, watched for two weeks.
- At about 1,000 daily players: the in-game 300×250 rectangle for half of players, then everyone if it costs no more
  than 1 ms of main thread and return rates hold.

### World resets and saved views

Plans: [`docs/WORLD_RESETS.md`](WORLD_RESETS.md) and
[World resets and saved views](https://claude.ai/artifact/5RF3fTBKnt9ZUuMeTxY4pJ) (doc). The camera button, photo pins
and going back to a photo's view are in (dcf3a64). The reset rule and its other open questions are still Justin's to
decide.

- Manual resets from City Hall: "Reset this square" with a preview and a `before-reset` backup; cut roads at the edge,
  take out transit stops, put the terrain back.
- Automatic resets: the chosen rule, the warning outline and messages, the Fresh land mark, protected squares.
- Time capsules: a read-only copy of a 1 km square, with Then / Now and Street View inside, kept at each reset.
- Saved views with numbers: area stats at the moment of saving and a then/now card (photos have no stats).
- Photo extras: a caption strip with the place, date and builder; a 2x size for desktop.

### Manhattan gridlock

Source: project thread "Diagnose Manhattan gridlock online" (2026-11-02), no plan file. Already in: changing between
lines (a8940ab) and 12 lines a player (ec531b6).

- Make riders prefer the subway more. `METRO.bias` is still 1.0. In a sandbox test, treating a subway trip as costing
  half the drive took rush-hour cars from 5,285 to 2,302 and speed from 27 to 36 km/h, with 42 subway lines.
- Bus lanes, or a jam bonus, so buses don't sit in car traffic and block lanes at stops; reconsider the 450 m walk
  (`WALK`) at each end of a bus trip.
- Find out why the Traffic layer showed downtown green while `/debug` said 12 km/h (live server, 2026-11-02).
- Low priority, likely won't do, since demand stays at 1 on purpose: count carless households as workers in residential
  demand; let a city-wide jam stop growth (no new homes below 15 km/h).

### Transit seats

Source: transit line findings in the project thread (2026-11-02), no plan file. Already in: carless riders and the
busiest-hour figure (a8aa51b), transfers (a8940ab).

- Too many seats for the people simulated: Manhattan has about 544,000 train seats (604 trains of 900) for about
  45,700 people, and the middle line peaks at 3.5%. Run fewer trains on the map, or count each person as several
  riders. Lowering `METRO.cap` alone mostly changes the percentage.
- Find out why five of Manhattan's lines carry nobody.
- Profile the rebuild and the slowdown at high line counts (`makeLine` is the likely cause), and add a world-wide limit,
  ideally on vehicles: 120 added lines did not finish a test run, and nothing limits the world's total.
- Decide whether a trip with a change should pay both line owners in the shared world; the town's own books charge one fare.

### Online build costs

Plan: [Online build costs](https://claude.ai/artifact/B3Ux95aczatmbj7gfHJZt7) (doc). Energy is off for now, so this
needs `ENERGY=on`.

- Price zoning in energy, based on how many people a zone adds and how much road and transit capacity is left nearby.
- Towers stay allowed everywhere, but are cheap only near subways and good avenues.
- Phase 2: give each city food and green-space needs, so farms and parks are worth building.

### Phones

Review: [One More Lane on Phones](https://claude.ai/artifact/8ukB1Jg1arjNM9jumNMiZo) (doc, Oct 27). Already in: the
start screen scrolls, finger-sized taps (`src/input/fingerTap.ts`), and in the shared world touch-sized buttons, a
sideways layout, place cards as bottom sheets and the new Build menu (5ea9f65, 6a456f1). What is left is mostly
Advanced mode, and was found by reading the code, not by playing it again on a phone.

- Advanced mode: 44 px hit areas and 12 px text on touch, and a landscape layout (the touch and short-screen rules are
  only in `src/shared.css`).
- Advanced mode: inspect card as a bottom sheet beside what you picked; buildings first in the Build tray; the dock
  fitting one screen (five tools plus More).
- Say "tap" instead of "click" on touch screens (`src/input/tools.ts`: the junction hints and errors).
- Tutorial as a one-line strip on phones, with the camera framing each step's target.
- Keep the blocked ghost readable over red coverage maps: an outline with hatching, a small legend chip.
- Preview then confirm for tools you tap, a two-part Pan / Draw switch, and a loupe above the finger when drawing roads.
- An undo message after each build, and a second tap to confirm costly builds.

### Playtests

Reviews: [Playtest findings](https://claude.ai/artifact/XH6z3hGn7JhqDdmzHp3r6E) and
[One More Lane Playtest Review](https://claude.ai/artifact/MHMnN3UycehHh4GL8aCBhT) (docs, Oct 27 to 28). Already in: the
admin lock (`server/admin.ts`), guests with no hashing that expire after 30 days (`server/accounts.ts`), riders per line
(0edb414), map legends, first steps for solo modes (d5a7c69). Left out because the plot rules are off: downtown plots,
a veto on highways through your plot, per-town demand online, and the plot grid on first join. Money items are for
Advanced mode; the shared world has no money.

- Make money matter: halve request, objective and challenge cash (a weekly challenge still pays $400k); running costs
  for services, utilities and roads by lane; debt with consequences; make sales tax worth zoning for; charge for
  subdividing.
- Show the full price and its breakdown before you commit, including buildings bought out, bridges, tunnels and elevated
  roads.
- Break the Suburb wall: solo towns sit at desirability 45 to 50 against Town's 55. Score commute per town, soften its
  curve, and lower the bar to 50 only if that isn't enough.
- Upzoning: keep the old homes until the new ones start.
- One growth unlock per tier with a "now try this", and explain influence prices up front.
- Show what a change did: this hour against the same hour yesterday, and a before/after card on the changed road.
- Make induced demand visible ("trips on this corridor +18% since you added a lane").
- Tie the Transit champion badge to riders (`src/world/achievements.ts`: it is awarded for running three routes).
- Make the jam advisor name the jammed street and fly to it (check first: `src/ui/advisor.ts` may already do part).
- Sign-in: the address check takes the first `x-forwarded-for` entry, which a client can set (`server/main.ts`); hash
  passwords off the main thread (`scryptSync` in `server/accounts.ts`).
- Check whether undo still fails once a road is zoned ("That road has been changed since", `src/online/commands.ts`).
- Server CPU: sample about 40 sites in the growth lot search and cache "no lot"; despawn cars stuck for an hour. (Rebuilds
  after an edit are in M8.)
- Browser: precompile the day and night shaders; cache a built Manhattan in IndexedDB; smaller saves (round coordinates,
  store hidden parking spaces as a count); move the hourly rounds to the worker.
- Advanced mode tablets and phones: the top bar running off between 820 and 907 px, the notch at the top and sides, window
  close and fold buttons of 13 to 16 px. (Not re-tested.)
- Tools: a trumpet interchange building away from the click; bridge "Auto" picking a dearer style; bus routes on the map
  window; district policy tooltips and renaming districts; Sandbox's starting camera. (Not re-tested.)

### One World extras

Plan: [One World](https://claude.ai/artifact/9nLQFx66Y9Wg51Sue6kUai) (doc, Oct 28). Only what "Not done yet" in
`docs/SHARED_WORLD.md` and the Directions item above don't already list.

- Sign-in with Google, Apple, Discord or email.
- New or low-trust accounts build only near where they started, with a smaller bar.
- Map layers for age (old places glow gold) and recent changes, and an activity glow at the far zoom that flies you there.
- Place pins with short, filtered notes, in place of free-text chat.
- Add land to the world in steps as the player count rises.

### Older plans, not audited

- [Casual Online Mode Plan](https://claude.ai/artifact/2VXxV9fQK22S1QTqttgbQE) (doc).
- [Approval and desirability review](https://claude.ai/artifact/TjqKqvVPhxUxhEzVWTmYYW) (doc).

[Highway Building on Mobile](https://claude.ai/artifact/FWnnRLuqkH1Zuu8BC7qrLT) (doc) has nothing left: ramps as you draw
and junction pins (679a8fc), pins hidden when zoomed out (`PIN_ZOOM`), the X and L keys, the Highway row's text, and the
shortcuts list gone (603bc5a).

## Findings from earlier milestones


- Junctions, not lanes, are the bottleneck: widening the stroad and avenues
  raised rush-hour speed only from 21 to 24 km/h. Signals and interchanges
  (V5, V6) will be the stronger levers.
- Cars that wait 45 s at a junction re-route through another exit.
- V5 findings: realistic gap acceptance costs some throughput compared with
  the old first-come rule. Signals only help where two busy roads cross, and
  single-lane roundabouts are undersized for stroads. Two-lane roundabouts
  need lane choice through the ring (V9, with MOBIL).
- V6 findings: in the demo town (with exurbs reached over the highway),
  swapping the central diamond for a cloverleaf raised trips completed by
  10:00 from 380 to 450 in one test (later runs vary by ±10%). The diamond's
  ramp junctions are where the queues form.
- Interchanges orient themselves to the highway, so there is no separate
  rotate; flip swaps entry loops for exit loops.
- V7 findings: in the demo town, property tax dominates (about $35k of
  $45k a day), upkeep takes about a quarter, and the town grows by about
  100 homes a day until jobs run out. Growth needs no player input, so
  congestion arrives on its own.
- V8 findings: in Old Harbor one 1.6 km crosstown expressway displaces
  about 100 households (44 rowhouse blocks), more than the starting capital
  allows, so players build out of town first and come back with ribbons.
  Routing through downtown towers is ruinous even with federal aid.
- V9 findings: MOBIL lane changes added about 5% throughput in the demo
  town. Buses only win where parking is scarce: in Sprawlville nobody
  rides; in Old Harbor a three-bus downtown loop fills up by 08:00 and
  needs about twice as many buses. Drive-through queues spill onto the
  stroad at lunch.
- V10 findings: the 20k-driver grid runs at about 5 ms per step. The hot
  spots were V8 deopts in the big per-car loop, A* allocation with a loose
  heuristic, O(buildings) errand scans, and O(n²) road crossing checks.
  The remaining cost is rebuilding the whole lane graph on each edit
  (about 350 ms at 20k), which an incremental rebuild could fix.
- Post-V10: easier interchange design (smart ramps that follow traffic
  direction and pick the right carriageway, direction arrows, template
  sizing, a movement checker that names missing movements) and a richer
  downtown (tower styles, apartments, clustering growth).
- V12 to V16 findings: an edit on a filled region cost about 800 ms as one
  merged mesh and 10 to 40 ms chunked. The simulation uses about 0.35 ms per
  step for 1,100 moving cars, so one core has room for a few hundred thousand
  vehicles. Zoned land online looked dead until building ran every ten game
  minutes and the region had standing demand for homes. The server's memory
  with the starting region is about 100 MB.
