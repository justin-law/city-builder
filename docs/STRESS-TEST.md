# Stress test: many players online

How many players can the online server take before it gets slow? `npm run stress` finds out on this PC: it starts the real server on a
copy of the live New York, brings on more and more bots that play as browsers do, measures the server and the game in Chrome at each
step, and writes a report.

## Before the first run

1. **The data snapshot**, `../stress-data-live` (next to the repository folder, never inside it: it holds player accounts). It is the live
   New York, moved to the plane. Make it from a copy of a data folder from the live server (or any data folder):

   ```powershell
   node --import tsx scripts/stress/prepare-data.mts <a copy of a data folder>
   ```

   A folder already on the plane is copied as it is. One from before the plane is moved by starting the stress server on it once (a minute
   or two). It never changes the folder it reads. The snapshot on Justin's PC was made from the live data of 3 November (6,800 buildings,
   75,000 vehicles).
2. **Packages and the built game**: `npm install`, then `npm run build` (or `npx vite build`): the server serves the game from `dist/`,
   and the Chrome probes load it from there.
3. **Google Chrome**, installed as usual: the probes drive it through Playwright (`channel: 'chrome'`, so no browser download).
4. Port **8790** free. Close other heavy programs (games, video, other test servers) for clean figures.

## Running it

```powershell
cd C:\Users\Justin\Desktop\repos\city-builder-v2-stress
npm run stress:quick
```

A few minutes: 5 and 10 players with the full mix of roles, and the Chrome probes. It shows that everything works.

```powershell
cd C:\Users\Justin\Desktop\repos\city-builder-v2-stress
npm run stress
```

The whole plan, up to about 3.5 hours:

| part | what | time |
|---|---|---|
| ramp 1 | sightseers only, at 5, 10, 25, 50, 100, 150, 200, 300 players | up to 55 min |
| ramp 2 | the full mix (40% sightseers, 30% builders, 20% zoners, 10% heavy editors), same steps | up to 55 min |
| extras | at the most players ramp 2 passed with: everyone crowded within 1.5 km; everyone joining within 10 s; spread over 9 cells (past the 6 that can be awake); 4 slow readers among them | about 25 min |
| hold | the same number for an hour, memory sampled throughout | about 62 min |
| compare | 50 players on `e631e74`, before the leak fixes (in a worktree of its own, removed after) | about 6 min |

Each step: the bots join (five a second), a minute to settle, five minutes measured. A ramp stops at the first step that fails a pass line
twice (it runs a failing step once more to make sure), so it is usually shorter than the table says. Leave parts out with
`npm run stress -- --skip ramp1,extras,hold,compare`, or choose the steps with `npm run stress -- --players 5,25,100`.

**Ctrl+C** stops it cleanly: the bots and the probes go, the server saves and stops, and the report is written from what was measured.

### What the PC does meanwhile

Everything runs on this PC: the server (one process, a thread per city), the bots (child processes of up to 100 each, so they never
run out of CPU before the server does), and two headless Chrome windows on the GPU. The PC is kept from going to sleep for the run
(and goes back to its own settings after). Every part gets its own server on a fresh copy of the snapshot (`../stress-data`, deleted at the end),
so nothing from one part carries into the next. Nothing touches the live server on Railway. The server's surveys of new land stay offline:
a cell nobody has surveyed is built on plain land, as one is before its survey comes in.

## Results

`stress-out/<time>/` (not committed):

- `report.md`: setup, a table per ramp, the first step that failed each pass line, what costs the most at the limit, the extras, the hold,
  the comparison, a recommended player count for Railway, and the fixes that would raise it.
- `summary.csv`: one row per step of every part.
- per part (`ramp1/`, `ramp2/`, `crowded/`, ...): `run.log`, `server.log`, `events.log` (the server's Health, slow-tick, big-message and
  memory lines), and per step `health.csv` (every awake city's `/health` every 2 s), `cpu.csv` (the server's CPU and RSS every 2 s),
  `bots.json` (what each bot measured), `summary.json`, and the probes' JSON.

`stress-out/latest/` has a copy of the last report and summary.csv.

## Pass lines

A step passes when all of these hold:

- tick p95 under 50 ms, and the worst tick under 250 ms (one tick is due every 100 ms);
- the server's RSS under 800 MB (Railway gives it 1 GB) and not still climbing, and no city's heap over 500 MB (the cap is 640 MB);
- median bandwidth per player under 50 KB/s;
- edits answered within 500 ms (p95), and none lost (no answer in 10 s);
- the game in Chrome at 50 fps or more (median), its slowest 1% of frames under 50 ms.

The worst-tick line is reported but a ramp does not stop on it: the city's own growth rebuilds the traffic inside the tick, so an idle
server already fails it. A step is marked **PC-limited** when the PC as a whole was over 85% busy, or a bot process was: its figures say
more about this PC than about the server.

## What is measured, and how

- **Bots** (`scripts/stress/bots.mts`): each signs in as a guest from an address of its own (the server allows ten a minute per address),
  holds the `?world` line for edits and cells and a `?shard=` socket for each built cell in view, as `online/planeConnection.ts` does, and
  sends its view every 0.4 s. Sightseers pan, zoom and now and then jump or zoom out past the distance cars are sent at. Builders lay a
  street (up to 350 m, some curved, some raised) every 10-20 s, zone beside it and undo one in five. Zoners zone a road in view every 8 s
  and bulldoze every 24 s or so. Heavy editors build a highway with ramps, a road across a cell border, or a blueprint, every 30 s.
- **Edits**: each is timed to its own answer on the world line, and to when another bot looking at the place first gets the change.
  Refusals are counted by reason. Many are refused on purpose ("someone else made that"): that is real load too.
- **Server**: `/health?shard=` of every awake city every 2 s (tick, the step, sending, rebuilds, heap, vehicles, buildings), and the
  server process's CPU and RSS from Windows every 2 s. The log lines that matter are kept in `events.log`.
- **Bytes**: per bot, on the wire (compressed), and decompressed by kind (vehicles, world updates, cells, the rest).
- **Client** (`scripts/stress/probe.mts`): the game in Chrome reading its own frame rate counter (hud.ts) every second while it pans
  and zooms; desktop 1600x900, and phone-sized 390x844 with the CPU slowed 4x. The GPU is the PC's, so the phone probe shows the CPU
  side of a phone only.

The parts can be run alone with `node --import tsx scripts/stress/run.mts`; its options are listed at the top of `run.mts`
(`--players`, `--seconds`, `--settle`, `--mix`, `--spread`, `--slow`, `--join-spike`, `--radius`, `--probe`, `--cpu-prof`, ...), and
`node --import tsx scripts/stress/report.mts stress-out/<time>` writes a report again.
