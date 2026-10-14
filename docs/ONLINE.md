# Online play: the shared region

One server holds one region and simulates it: traffic, growth, pollution,
income. Players' browsers draw it and send commands. First version.

## Run it

```bash
npm install
npm run build
npm start
```

Then open `http://localhost:8787` and pick **Play online**. The server also
serves the game itself, so that one address is all players need.

- `PORT` sets the port (default 8787).
- `DATA_DIR` sets where the world is saved (default `./data`). The file is
  `region.json`; delete it to start a fresh region.
- `GET /health` reports players online, buildings, vehicles and step time.
- `GET /debug` reports what the growth model sees: demand, how much frontage
  is zoned and free per zone, building counts, utilities. No player ids.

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
   address is the game: open it and pick Play online.

No variables need setting: Railway provides `PORT`, and `DATA_DIR` defaults to
`/data` in the image. Keep it at one replica (two would be two separate
worlds). The starting region uses about 100 MB of memory.

### Anywhere else

The `Dockerfile` in the repository builds and runs it. Any host that runs a
container or a Node app with WebSockets and a persistent volume will do.
Serverless and static hosts will not: the simulation has to keep running.

## How it works

- **Commands** (`src/online/commands.ts`): claim a plot, build a road,
  bulldoze, zone, subdivide, add or remove a lane, set a junction's control,
  place a utility. The server checks each against the land rules for the
  player who sent it, applies it, and sends everyone the result. The browser
  does not apply edits itself.
- **World updates**: buildings are sent as additions and removals; the road
  network and plot ownership are sent whole, but only when they change.
- **Vehicles**: ten times a second, each player is sent the vehicles in
  their view, in a packed binary message (`packVehicles` in
  `src/online/protocol.ts`): moving ones every time, standing ones once, ten
  bytes each. A tab in the background says it is looking at nothing and is
  sent nothing until it is looked at again; the world it missed arrives then.
- **Bandwidth** is most of what the server costs to run. Besides the above:
  roads and plots are only re-sent when they change, text messages are
  compressed on the wire, and the game's files are gzipped and cached by the
  browser. The admin page shows bytes sent since the server started.
- **Clock**: the world runs at normal speed for everyone, all the time, with
  or without players. A game day takes 96 minutes.
- **Growth**: zoned land fills a little every ten game minutes (40 real
  seconds), with the fuller round of building once a game hour. A shared
  region always has people wanting to move to its suburbs; offices downtown
  follow the new workers. Lots sit side by side on a grid along each road.
  Developers never lay streets on a plot: its owner plans the roads.
- **Roads are cut at plot borders**, so the frontage along each plot is zoned
  separately. Inspect a road to see each side's zone, how much frontage is
  free, and what is holding building up.
- **Saving**: ten seconds after any change, every five minutes, at the end of
  each game day, and on shutdown.

## Accounts, money and undo

- **Accounts** (`server/accounts.ts`, saved in `DATA_DIR/accounts.json`): a
  name and a password. The server stores a salted scrypt hash, and a hash of
  each session token; the browser keeps the token (90 days). `POST
  /api/signup`, `/api/signin`, `/api/signout`; the WebSocket's first message
  carries the token. A player from before accounts moves across by creating an
  account in the browser they used: it takes over that browser's id, and so
  its plots and influence.
- **Money** (`src/world/treasury.ts`, `MONEY` in `src/world/plots.ts`): each
  player has a treasury, starting at $2M. Property and sales tax come from the
  buildings on your plots; you pay upkeep for the roads on them (shared roads
  are free), running costs for utilities on them and for bus routes you
  opened. All of it runs 40 times the single-player rate, because the shared
  clock can't be sped up. Roads, lanes, signals, roundabouts, interchanges,
  utilities, buses, buyouts and hand-placed businesses cost what they cost
  alone. Nothing can be built on credit.
- **Away**: a town keeps its books for 15 minutes after its mayor disconnects,
  then they freeze, income and costs alike, until the mayor is back. Nothing
  decays. Influence is still earned only while connected.
- **Undo** (Ctrl+Z, or the button): takes back your own last edit, up to 20 of
  them and for ten minutes each, with the money. Not claims, bulldozed roads,
  roundabouts or interchanges.
- **Corporate deals** are offered to whoever holds the land the site is on;
  the bonus goes to their treasury.

## Running the server: backups, the admin page, old saves

- **Backups** (`server/backups.ts`): `DATA_DIR/backups/` gets a copy of
  `region.json` and `accounts.json` every time the server starts (before it
  touches anything), once a day while it runs, and whenever asked from the
  admin page. The newest 5 start, 14 daily and 10 manual copies are kept.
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
  save, and restore a backup (the server restarts). **It is open to anyone
  with the address.** Set the environment variable `ADMIN_KEY` to lock it;
  the page is then `/cityhall?key=...`.
- **Goals** (`src/world/goals.ts`): tiers and requests are worked out on the
  server once a game hour for the players who are connected.

## To do

The ordered plan is in `docs/ROADMAP.md` (milestones M4 to M8); bugs are in
`docs/BUGS.md`. In short:

- Utilities traded between players.
- Upzoning petitions.
- Balancing the online economy and the goals with real players.
- Chat, moderation and rate limits before opening it to strangers.
- Rebuilding only the part of the lane graph an edit touches.

## What this version does not do

- **No e-mail on accounts**: a forgotten password is reset from the admin page.
- **Utilities are one pool** for the whole region, not traded between players.
- **No chat, no moderation, no rate limits** beyond sign-in. Fine among
  friends; not ready for strangers.
- Road edits pause traffic for a moment while the lane graph is rebuilt, and
  that pause grows with the size of the region.

## Connector roads

A road may leave your land: across plots nobody holds, or downtown, for 3
influence per 100 m off your land (`INFLUENCE.connector`, `Plots.roadPlan`).
It has to start from your land or from an existing road, and may never cross
another player's plot. Nobody pays its upkeep, and nobody can bulldoze it
unless they later claim the plot it is on.

## Giving a plot up

With the Land tool, click a plot of your own, then click it again to confirm.
Half the influence the last plot cost comes back (nothing for your only plot).
What stands on the plot stays, but it is nobody's: no tax or upkeep for you,
its zoning is cleared, the city stops building there, and anyone may claim it
as it stands. Undo takes it back unless somebody else has claimed it. Giving up
your only plot lets you start again elsewhere: the first plot is always free.
