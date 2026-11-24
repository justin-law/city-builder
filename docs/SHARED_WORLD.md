# The shared world

The online game is one city on one map, built by everyone, never reset. It replaced the plot-based region
on 2026-10-28 and runs on the same world file and accounts (`WORLD_RULES=plots` brings the plot rules back).
Single-player with every tool lives at **/advanced**.

## The rules

- **No land ownership.** Anyone, guests included, builds on empty land.
- **Your own work only.** You bulldoze, rezone, widen or re-junction only what you made; signed in, you may change anything a guest made (bulldoze, rezone, widen, build over or through it), while guests can't touch anyone else's work. A guest's work stays a guest's after the account is forgotten (`forgotten` in accounts.json), and the server tells browsers who is a guest (`guests` message) so previews match its checks. You can join or cross
  someone else's road, and zone an empty side of it. Roads from the start of the map can't be removed.
  Wrecking other people's builds waits until moderation has been tried for a while.
- **Friend groups** (`server/groups.ts`, the ☰ menu's Friend group page, `src/ui/groupView.ts`; 2026-11-24). Friends in a group build
  together: each may bulldoze, rezone, widen, re-junction, restyle, rename and run the lines of what the others made, as their own,
  and a metro is open to its owners' groupmates. Every ownership check in `src/online/shared.ts` asks `ownWork(w, owner, who)` (own,
  or a groupmate's: `Plots.mates` on the server, `clientRules.friends` in the browser), never `owner === who`. What a member builds
  still carries their own name (moderation and rollback stay per account) and undo stays each player's own. One group per player,
  up to 12; whoever starts it owns it (remove members, new invite code); the owner leaving hands it to the longest-standing member,
  the last to leave ends it. Join by a 6-letter invite code (no 0/O/1/I; ten wrong tries a minute at most); guests may join, and a
  guest who signs in to an account hands it their place. The front keeps the groups for every city in `groups.json` beside
  accounts.json (backed up with it), sends each city the member lists (`People.groups`, the `groups` worker message), and each
  player their group (`group` message: on joining, whenever it changes, and when a member comes or goes). Asked with the `group`
  message (`ask`, `create`, `join`, `leave`, `kick`, `code`).
- **A metro is its owners'** (`src/world/metroLock.ts`, Justin's call 2026-11-11). Once a named town has grown into
  an urban area (see Towns in docs/SEAMLESS.md), its metro is kept for the players whose pins name the towns in it, if they are signed in to an account (a guest's town is anyone's, and a guest with a pin in a signed-in player's metro is kept out of it like any guest; making an account or signing in with the guest's work brings the protection; Justin's call 2026-11-13):
  nobody else builds, zones, places, plants, shapes the ground or changes a road anywhere inside it, and a road from
  outside that would run in is refused whole, as is a blueprint with any piece inside ("That's inside Annville's
  metro area. Only Ann can build there."). The metro is the area, the places with no name in its metro, and its
  outlying towns that are the same owners' (someone else's outlying town is their own metro), with the holes it has
  really grown round filled in: found by a flood from outside on 50 m squares, kept as runs along each row so no size
  of city is too big. What counts is what the survey counts (people and jobs), so a ring road claims nothing. A hole is
  filled only if it stays closed off with one square (`THIN_BAND`) peeled from every edge of what is built, so a ring
  of houses one lot deep, or a thin loop off a big city, closes nothing off; and only if it is at most `HOLE_SHARE`
  (half) of what is built (all the holes together too, smallest first), so a big city can have a big park and a
  thick ring round a huge empty middle still can't claim it. A bay open to the outside stays open, and nothing is
  rounded off. Each world and browser is sent only the part of a metro near it. Where two metros overlap (towns that had already grown
  into each other), either owner builds. Anyone may still bulldoze their own work inside someone else's metro, and
  undo their own last edits. The front works the metros out whenever the book of places changes and sends each world
  awake the ones near it (`metros`), which checks every command in `applyShared`: the places a command names first,
  then whatever it built (ramps, a ring, a lot), taken back if any is inside. Browsers get those near the cells they
  watch and refuse an edit before sending it. Accounts in `ADMIN_PLAYERS` (comma-separated ids) build anywhere; City
  Hall's tools are never held back. The card's Metro outline is the same solid shape. A metro follows the daily survey,
  so it lags what has just been built by up to a game day.
- **What you can build** (`SHARED_ROADS`, `SHARED_ZONES` and `SHARED_PLACE_COST` in `src/online/shared.ts`, which
  the Build menu reads too; everything in the menu can be built): streets, avenues, stroads and highways; every zone (homes, shops and offices at low, medium and high
  density, industry, farms), with no tiers to grow through; services (police, fire, hospitals, schools, a college,
  a cemetery), utilities (power, wind, solar, hydro, water, sewage, landfill, recycling, incinerator), leisure
  (parks, sports fields, cinemas, amusement parks, stadiums) and parking; single homes, shops, offices and industry
  placed by hand, on empty land beside a street (they also grow by themselves on zoned streets); ports, rail yards
  and airports; Subdivision (a street lined with houses, on the sides you may zone); bus routes, tram lines, subways
  and railways (up to 12 lines a player, 1 to 8 vehicles each; tap a stop, a bus or a railway's track for the line's card: + / − vehicle, Add stop, Remove stop, Discontinue. Changed only by whoever opened them, or, signed in, a guest's); Bulldoze. A big lot tapped near a
  junction slides along the street to where it fits. The server refuses everything else. Roads go on the ground,
  raised as overpasses (up to four levels) or in a tunnel, one deck at a time, up to 400 m an action. Raise and Lower
  buttons over the tool bar (or [ and ]) set the height; starting a road on another takes that road's height, unless
  the height was chosen by hand. A tunnel stays down at every point drawn, passing under what is there, and comes up
  only where a road on the ground is drawn from its end. Drawing one dims the surface and shows the tunnels and
  subway lines below (`src/render/underground.ts`); so does the Underground map detail in Layers. The bulldozer has the
  same Lower and Raise buttons ([ and ]). On the surface it never touches a tunnel; underground it touches nothing else,
  whatever stands above: a tap takes all of the tunnel, both carriageways, and a box takes the parts inside it, cut at
  its edge. One edit, with an undo (`src/online/tunnelClear.ts`, `src/net/tunnelCut.ts`).
- **No money, and energy is off** unless the server sets `ENERGY=on` (nothing costs any, and the bar is hidden; `server/energy.ts`). With it on: a bar of 100 points for an account and 50 for a guest, full to start with, one point back a
  minute (`ENERGY` in `src/online/shared.ts`: the size and the starting amount are set separately).
  A road costs 1 per 100 m, zoning 1, a bus route or tram line 3, a subway or railway 2 a station, Subdivision 3;
  a building by its size (`SHARED_PLACE_COST`): a house,
  corner store, park or car park 2; rowhouses, shops, fast food, a gas station, a small office or a sports field 3;
  a walk-up, police or fire station, primary school, cemetery or wind farm 4; a strip mall, cinema, parking garage,
  mine or logging camp 5; apartments, an office block, factory, warehouse, school, solar farm, waterworks, sewage
  plant, landfill or recycling centre 6; a tower, big-box store, data center, hospital, dam or incinerator 8;
  a college or power plant 10; an amusement park 12; a stadium, port or rail yard 15; an airport 20. Bulldozing your own work is free; undo gives the energy back. The bar is kept in the server's memory (a restart fills everyone's).
- **Terrain and planting brushes** (`SCULPT` and `FOLIAGE` in `src/online/shared.ts` and `src/world/foliage.ts`; strengths in `src/world/brush.ts`). Raise, Lower, Flatten,
  Smooth, Fill in and Dig, and Woods, Pines, Bushes, Flowers and Clear trees, in three sizes; shaping and planting also in three strengths (full strength is the most any brush
  does). A stroke goes as `sculpt` or `plants` commands of up to 16 dabs. The server holds size and strength to those steps, and each player to 360 dabs a minute; the client stops
  a stroke at 120 (a size above Medium counts for more in both). What is planted keeps off roads, lots and water where it is drawn, so the brush may sweep over them; a dab where
  nothing could grow is refused. A dab over what someone else planted, or the map's own parks, is skipped (signed in, you may change a guest's); wild trees are anyone's to clear.
  A player may have made 800 planting dabs, the region 6000 in all. Planting is marked with who made it (`FoliageStamp.by`), so City Hall's Undo a player takes it too; an area
  rollback does not. Hill stamps are marked the same way, with a limit of 600 a player and 4000 for the region; Fill and Dig stamps have no owner.
  The server makes room in those lists (`src/world/compact.ts`) every 15 minutes, and when a brush finds a list or a player's share nearly full. Only stamps that change nothing
  go: planting wholly repainted or cleared later by the same player, and hills raised and then taken back to the plain. Nothing made within the ten-minute undo window goes, and
  everyone is sent the new list, which draws the same. Ground painted once and left stays in the list, so the limits can still fill up.
- **Highway junctions** (`src/online/junctions.ts`, `src/ui/junctionPins.ts`). A highway drawn with Ramps (the
  default; the bar's chip switches to Bridge only) goes over the streets, avenues and stroads it crosses with a
  diamond of ramps at each, gets flyovers (or loops) where it crosses another highway (a level above or below it
  there), and joins a road it stops on by ramps if they fit; elsewhere it keeps the height it was drawn at, but is
  never on the ground over a road. Highway and ramps are one undo step. With the Highway tool in hand, each
  crossing has a pin: Bridge only / Diamond / Roundabout (two highways: Bridge only /
  Flyovers / Loops), built by the `junction` command. Ramps come from the solo planners (the Interchange tool's
  diamond, the Connect tool's planner). Whatever is in their way (buildings, and roads they cross at their own
  height) shows red in the preview and is knocked down on Build, but only if it is the player's to bulldoze
  (`mayClear`, Justin's call 2026-10-30): ramps that would knock down someone else's work or the map's own are left
  out of a highway (and named in the result), or refused at a pin.
- Old plot-era towns: roads keep their builder (`RSeg.owner`), so their players can still bulldoze them and the
  buildings the city grew along them. Who held which plot is kept in the save, unused.

## The screen (`src/ui/sharedShell.ts`, `src/shared.css`)

A map app: search (places players have named, real places on Earth from the server's gazetteer: see "Searching real places" in
ONLINE.md, players, a spot as `x, y`, Downtown, businesses and landmarks), the energy bar with `ENERGY=on`, a compass (tap: north up),
a 2D / 3D button, Layers (the map views), zoom buttons on a desktop, one Build button (its menu: `src/ui/buildMenu.ts`), and a
place card when you tap something: what it is, who built it and when, the last edits nearby, Share, Bulldoze
(yours) and Report (anyone else's). A phone gets the card as a bottom sheet.

- **Touch:** one finger pans, pinch zooms, twist turns freely, two fingers dragged up or down tilt.
- **Mouse:** wheel zooms, right-drag or Ctrl-drag turns (across) and tilts (up and down), Alt-wheel tilts.
- **Links:** the address bar follows the map, `/@x,y,17.5z` plus `,40h` (heading) and `,60t` (tilt) when turned.
- **Side menu** (the ☰ at the left of the search bar, `src/ui/sideMenu.ts`): a panel from the left for the smaller things, a list of sections ({ id, title, render }). First, **Player stats** (`src/ui/playerStatsView.ts`): every player side by side (people, jobs, buildings, zoned frontage, road, lines, stops, last built), sortable by any column, yours lit up. The server counts it (`src/online/playerStats.ts`, the `stats` message): a grown building counts for whoever zoned its side of the street, else whoever built the street.
- **Player builds map** (a switch in the side menu, and a tile in Layers: the `builders` map view, `src/ui/buildersView.ts`): roads, zoned frontage and building lots tinted in the colour of whoever made them, by the same credit rules as the stats (`src/online/builders.ts`); yours in blue, nobody's grey. A key on the map lists the players there (you first, then by population), and its × turns the view off; tapping a name greys out everyone else's. Nothing extra is sent for it: the owners come with the roads and buildings each browser already holds, and the names from the `stats` list.
- **No city news:** the toast says only what happened to your own actions (built, refused, not enough energy).
- Guests can make an account from the round button and keep everything they built (`POST /api/upgrade`).
- A guest who picks "Sign in to another account" brings their work along: the browser keeps the guest's token (`oml-guest-token`) and sends it as `guest` with the next sign-in or sign-up. The server (`Accounts.takeGuest`, `mergeGuest` in front.ts) deletes the guest and moves its roads, zoning, buildings, lines, districts, planting, hills and named places to the account; worlds awake do it at once, worlds asleep as they wake (`merged` in accounts.json, `src/online/mergeOwner.ts`). The account keeps its own energy and goals; the guest's undo goes; named places all move, even past an account's limit of 10 (it can't name more until some go). A banned guest, a token that isn't a live guest's, or an account sending its own token moves nothing. Playing as a new guest instead leaves the old one behind, signed out.
- **Photos:** the camera button takes a picture of the view, to pin on the map or save to the device. The Photos layer (Layers, Map details, or the ☰ menu; on or off over any map view; it starts off, and the browser remembers only the player's own choice, so posting a photo or opening a link to one turns it on for that visit alone) shows everyone's as round pins; close ones stand as one with a count. A pin opens the photo: who took it and when, Go to this view (the same camera, with the photo kept small in a corner as Then), Share (a link that opens it), Take down (yours) or Report. Up to 12 a day (4 for a guest), the newest 60 a player, 5000 in all (`PHOTOS` in `src/online/photos.ts`). The pictures are in `DATA_DIR/photos/`, what is known about them in `DATA_DIR/photos.json`; neither is in the backups.
- **Street View:** the little person's button drops you onto a road (`src/ui/streetView.ts`). Its camera button takes photos too; the pin stands where the eye stood, and Go to this view goes back into the street.

## Moderation (Justin alone at launch)

Everything is in **City Hall** (`/cityhall?key=...`). It is locked: with `ADMIN_KEY` set in the server's
environment it needs the key; without one it opens only on the server's own machine, never through a host's proxy.
**Set ADMIN_KEY on Railway** (Variables), then open `https://<server>/cityhall?key=<it>`.
Its pages (2026-11-24): **Overview** (who is online and where, cities awake, open reports, memory and disk), **Cities**
(each one's state, players and tick; tap one to open it: a sleeping city wakes only on Wake and open), **People** (every
account and guest across all cities, filtered by online, guests, groups or banned, with Kick, Give to account, Reset
password, Take out of group, Ban and Delete), **Friend groups**, **Towns & metros** (named places with their counts,
merges and pending offers, and the metros with whom they are kept for), **Moderation** (reports and photos from every
city awake, and the bans) and **Health & log**. Nothing but a city's own page wakes a city.

- **Action log:** every accepted edit (who, what, where, when) in `DATA_DIR/actions.log`, the last week in memory.
- **Reports** (`DATA_DIR/moderation.json`): from the Report button and from the automatic drawing check. Each lists
  who built within 200 m in the two days before. One tap: **Undo all by X** (everything that account ever made),
  **Roll back here** (everything anyone made within 200 m since just before the first suspect's first edit),
  **Ban** (the account plus the addresses and devices it played from), **Close**. Undo and rollback back the world
  up first (Backups on City Hall restores one).
- **Automatic checks** (`src/online/moderation.ts`): names (sign-up, guest upgrade) with slurs or hate slogans are
  refused, however they are spelled; and when one player lays 8 or more road pieces with 4 or more loose ends within
  250 m in half an hour (the shape of a symbol or letters), a report is filed for City Hall. Nothing is hidden
  automatically.
- Since nobody can change what someone else made, a vandal's damage is all their own work: undoing it puts the
  place back.
- **Photos** are pictures sent by the player's browser, so anything could be sent by someone who bypasses the game (only JPEGs are taken, and captions go through the name check). City Hall lists the newest with Take down; a reported photo shows in its report; Undo all by X takes their photos too.
- An address ban can catch other people behind the same network (a school, a phone carrier): prefer the account
  and device, and unban from City Hall if it hits the wrong people.

## Not done yet (from the plan)

- An image check of the far-zoom pictures for hate symbols (the drawing check above stands in).
- Hiding flagged work from the public map until reviewed.
- Heritage costs for wrecking, chunks with two levels of traffic, the timelapse, crews, events, naming roads, wardens.
- World resets (parts of the map going back to default, open to anyone): a future feature, see `docs/WORLD_RESETS.md`.

## To do: review the page routes and menus

The game's structure has changed (the shared world is the front page, single player is /advanced, the plot rules
are off), and the routes and menus have not all caught up. Go through each and make sure it fits:

- **Routes:** `/`, `/@x,y,zz`, `/advanced` and its `?mode=` / `?load=` / `?scenario=` / `?map=` links, `?blank`,
  `/cityhall`; and what a refresh brings back (main.ts, `refreshedInto`).
- **The landing page** (sign in, Advanced mode: someone new skips it and plays at once as a guest, see server/spawn.ts) and the shared world's You menu.
- **The Advanced main menu** (main.ts, `mainMenu`): "The Region, alone" still says "try plots" and "claim plots beside
  it and grow a town up the tiers"; "Other game modes" and its map picker.
- **The Esc menu** (hud.ts, `newGameMenu`). In the shared world it is now Resume and Settings (graphics, detail,
  frame rate) only; a phone has no way to open it, so its settings may belong in the You menu. In Advanced mode:
  New game still lists "The Region: the map the shared world uses", and the online foot ("Your town carries on
  for 15 minutes after you leave") is plot-era.
- **Keys the shared world still answers** that belong to single player: Space (pause), H (happiness), M (region
  map), and the road keys for levels and decks, which the server then refuses.
