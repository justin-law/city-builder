# Game objectives: plan for review

Status: **a record.** The plot game below was built and now lives on only in Advanced mode's solo Region; online became the shared world (`docs/SHARED_WORLD.md`), and upzoning petitions are dropped.

## Where this is heading (latest steer)

- The game should work both **single-player and multiplayer**.
- **Multiplayer is the focus.** Single-player takes a back seat for now, as a
  sandbox and tutorial. It has an **unlimited money** option (Menu), which is
  built.
- Two multiplayer shapes are on the table: **rival suburbs** (G, a match with a
  winner) and a **persistent shared world** (H, one huge city everyone builds
  over weeks). They share most of their foundations, listed under H.
- Options A to F below were written for a single-player game. They still apply
  to the sandbox, but the "Mayor of Sprawlville" recommendation is no longer
  the plan of record.

### Decisions so far

- **Build G first, trimmed.** No score, no winner, no match clock, and nothing
  that the persistent world (H) would throw away. In practice that means
  building the parts G and H share.
- **The map is 10 km across** for now.
- **Downtown exists when the game starts.** Anyone may own downtown land, but
  every change there costs influence.

### Build order (the shared core of G and H)

| # | Step | State |
|---|---|---|
| 1 | **The region:** a 10 km map with a downtown already standing, roads out to the edges, scenery loaded tile by tile as the camera moves | **Built** ("The Region (preview)" on the start screen) |
| 2 | **Plots and ownership:** 500 m square plots; you can only build, zone and bulldoze on plots you hold; zoning allowed by distance from downtown; shared roads nobody owns | **Built** (the Plots tool, in The Region) |
| 3 | **Influence:** earned by playing; spent to claim plots, to change anything downtown, and to petition for upzoning | **Partly built:** earning (3 an hour of game time), plot costs and the downtown fee are in. Upzoning petitions are not |
| 4 | **Chunked roads, buildings and lane graph**, so an edit rebuilds one chunk instead of the map | **Built for what is drawn** (roads and lots in 500 m chunks; an edit went from about 800 ms to 10 to 40 ms on a filled region). The lane graph is faster but still rebuilt whole, in the worker |
| 5 | **Income bands, desirability, pollution, shared utilities** | **Built, first version** (see below). Sharing utilities between players waits for step 6 |
| 6 | **A server and several players** | **First version built** (see `docs/ONLINE.md`): one persistent region, players join by name, commands checked by the server. No accounts, money not counted online yet |

Left out on purpose: scoring and rankings, match length, computer-run rival
towns, sabotage balancing.

### How plots work now (your picks)

- **Plots are 500 m squares**, 400 in all. The four avenues and the highway
  run along plot edges and are shared: nobody owns them and nobody can
  bulldoze them.
- **Zoning by distance:** within about 700 m of downtown, anything; out to
  about 2 km, everything except apartments; beyond that, houses, plus shops
  and industry on avenues and stroads.
- **Getting land:** the first plot is free. Each one after costs 25 influence
  times the number you hold (double in the inner ring, triple downtown), and
  must touch a plot you hold or a shared road.
- **Downtown:** anyone may claim downtown plots; every change there costs 2
  influence on top.
- **The city only builds itself on land you hold**, and downtown.
- **Other players' plots are simply empty** until there is a server.

### How living conditions work now

- **Pollution** is a field over the map, recomputed each game hour. Factories,
  warehouses, power stations, landfills and busy highways feed it, and the
  wind carries it east. V cycles the map view: traffic, then pollution.
- **Desirability** of each home (0 to 100) comes from pollution, traffic on
  its street, the average commute, shops and a school nearby, and utilities.
- **Income:** each home is low, middle or high income and drifts one band at a
  time towards what its desirability supports. High-income homes pay 1.9 times
  the property tax, low-income 0.6 times. The top bar shows the high-income
  share.
- **Utilities** (The Region only): power, water and waste. Each plant serves a
  fixed number of households, costs money to build and to run, and the region
  starts with enough. Shortages lower desirability everywhere and slow growth.
  Power stations and landfills pollute.
- **Upzoning petitions are deferred** (design agreed in outline, not built).

The numbers (30 influence to start, 3 an hour, 25 a plot, 2 a downtown change)
are first guesses and need play to tune.

Everything else in G and H is ideation: nothing beyond steps 1 to 3 above is built.

## The problem today

- **Sprawlville (the main mode) has no goal.** You start with a finished town
  and $4M. There is no way to win, and the only way to "lose" is that the bond
  market stops lending at $1M of debt.
- **The city doesn't tell you what's wrong.** It grows and jams on its own, but
  nothing points at the jam, asks for anything, or says whether you fixed it.
- **No number is "the score".** The top bar shows drivers, average trip,
  speed, induced demand, treasury, approval and demand meters. None of them is
  framed as the thing to care about.
- **Only Master Builder has an arc:** 20 days, political capital, and a verdict
  from the historians at the end.

So a new player can't answer two questions: *what should I do next?* and *am I
doing well?*

## What a good answer needs

1. **The next five minutes:** one specific thing to fix or build.
2. **This session (30–60 minutes):** a milestone to reach.
3. **The whole game:** an ending, and a judgement on how you got there.
4. **Pressure:** something that gets worse if you do nothing, and a way to fail.
5. **One headline number** you can read at a glance.

The simulation already provides the pressure for free: the city grows, and its
own growth jams it. What's missing is the framing around that.

## Shared by every option: the Commute Grade

Whatever structure we pick, I'd make **average commute time** the headline
number, shown large and graded A to F (for example A under 8 minutes, F over
25). It is the one figure that every road, zone and bus line you build moves,
and it is the honest punchline of the game's title: adding a lane improves the
grade, then growth takes it away again.

## Options

### A. City tiers (a milestone ladder)

**Pitch:** grow from a village to a metropolis. Each tier is a level.

- **How it plays:** a card shows the next tier and what it needs, e.g. *"City:
  2,500 homes, commute grade C or better, budget in surplus."* Reaching it pays
  a grant and unlocks tools.
- **Unlocks could follow the joke.** Village: streets and avenues. Town:
  stroads, traffic lights, MegaMart deals. Suburb: highways and diamond
  interchanges, buses. City: every interchange, tunnels, grand bridges. Metro:
  highways may have *one more lane* at each tier, up to ten.
- **Reuses:** zoning, growth, demand meters, the economy. Needs a smaller
  starting town (or the blank map) so there is somewhere to grow from.
- **Strengths:** familiar, gives the sandbox a direction without removing
  freedom, and difficulty rises naturally because bigger cities jam more.
- **Risks:** generic on its own; locking tools can annoy experienced players
  (an "everything unlocked" sandbox should stay).
- **Effort:** medium.

### B. Mayor's term (elections and promises)

**Pitch:** you are the mayor. Keep your approval up or lose the next election.

- **How it plays:** every few game days there is an election, decided by
  approval. At the start of each term you pick two of three campaign promises,
  such as *"average commute under 12 minutes"*, *"no homes bulldozed"*, *"land
  a MegaMart"* or *"500 daily bus riders"*. Kept promises raise approval and
  pay out; broken ones cost you.
- **Reuses:** approval (already split into commuters, neighbourhoods and
  business), deals, the day ledger.
- **Strengths:** a clear rhythm, real choices about what kind of mayor to be,
  a proper lose condition, replayable, and it suits the political satire.
- **Risks:** needs a good pool of promises and careful balance; a lost election
  must feel fair.
- **Effort:** medium.

### C. Challenge scenarios (traffic puzzles)

**Pitch:** short, hand-built problems with star ratings.

- **How it plays:** *"Cut the average commute from 28 to 15 minutes with
  $2M."* *"Connect the new suburb across the river."* *"MegaMart opens Friday:
  don't let the queue block the stroad."* Bronze, silver and gold for money
  spent, time taken and homes left standing. Ten to twenty minutes each.
- **Reuses:** everything in the sim, saves (a scenario is a saved city plus a
  goal), and the interchange movement checker.
- **Strengths:** shows off the traffic simulation, which is the game's most
  distinctive part; goals could not be clearer; the first five double as the
  tutorial.
- **Risks:** every scenario has to be authored and tested; less of the
  "build my own city" appeal.
- **Effort:** small per scenario, medium for the framework.

### D. City Hall inbox (requests generated by the simulation)

**Pitch:** the city tells you what's wrong and pays you to fix it.

- **How it plays:** two or three live requests at a time, each with a place on
  the map, a target, a deadline and a reward. They come from data the sim
  already tracks:
  - *"Elm & Commerce: drivers wait 70 seconds. Get it under 25."* (junction delay)
  - *"Fox Run has one way out."* (a subdivision with a single exit)
  - *"Burger Barn's drive-through is backing onto the stroad."* (queue length)
  - *"Downtown workers can't park."* (failed parking)
  - *"Whispering Pines can hear the expressway."* (homes near a highway)
  - *"Shops want to open but nothing is zoned commercial."* (demand with no land)
  - The existing corporate deals become one kind of request.
- **Reuses:** junction and parking statistics, deals, the "Show site" highlight.
- **Strengths:** always answers *"what next?"*; each fix is a small, satisfying
  before-and-after; it teaches the tools one problem at a time.
- **Risks:** no long-term arc by itself, so it needs pairing with A or B;
  requests must be solvable and not repeat too often.
- **Effort:** medium.

### E. Master Builder campaign (extend what exists)

**Pitch:** the Robert Moses story across several eras.

- **How it plays:** today's 20-day career becomes chapters: the 1950s highway
  money, urban renewal, the freeway revolts, the oil crisis. Each has a mandate
  and a twist; the final verdict judges the whole legacy.
- **Strengths:** the strongest theme and the most distinctive mode.
- **Risks:** the most writing and content; a narrower way to play.
- **Effort:** large.

### F. Score attack

**Pitch:** the same city, three game days, highest score wins.

- **How it plays:** a fixed starting city and a score such as trips completed ×
  speed − money spent − homes demolished. Local best scores, a "city of the
  week".
- **Strengths:** cheap, replayable. **Risks:** thin on its own.
- **Effort:** small.

### G. Rival suburbs (multiplayer) — draft

**Pitch:** several players each run a suburb around one shared downtown, and
compete to be the place people most want to live. You can win by making your
own town better, or by making your neighbours' worse.

**The map**

- **Downtown** sits in the middle and belongs to nobody. Nobody can build
  there. It holds most of the jobs, so every morning each suburb's residents
  drive into it and every evening they drive home.
- **Each player owns a wedge of land** with a fixed city limit. You can only
  build roads, zone and bulldoze inside your own border.
- **Shared roads cross the borders:** the highways and arterials into downtown,
  and whatever local roads players choose to connect to each other. These are
  where the players meet.

**What you're competing for**

- Households come in income bands. **High-income households are the prize:**
  they pay far more property tax and count most towards your score, and they
  are the pickiest about where they live.
- A household picks a town by its **desirability**, built from things the
  simulation already measures or nearly does:
  - commute time to downtown (the big one);
  - through-traffic on residential streets;
  - noise and pollution (highways, industry, truck routes);
  - schools, parks and shops nearby;
  - tax rate.
- Residents can **move away**. If your town gets worse, your best taxpayers
  leave for the neighbour's, and that is how the scoreboard moves.

**Improving your own town**

Everything the game has now: lanes, junctions, interchanges, buses, zoning.
The new part is that it is judged against the other towns, not against a fixed
target.

**Making the neighbours worse**

- **Divert traffic.** Calm or close your through streets so your commuters and
  everyone else's cut through the next town. Add a ramp that dumps downtown
  traffic onto their arterial. Refuse to widen your half of a shared road.
- **Export pollution.** Zone industry and truck routes along the border.
  Pollution and noise spread a set distance with the wind, so a factory on
  your edge lowers land values on their side while you keep the jobs and tax.
- **Poach.** Undercut their tax rate, or land the MegaMart just inside your
  border so they get the traffic and you get the sales tax.
- **Free-ride.** Leave the bridge or interchange everyone needs for someone
  else to pay for.

**Keeping it from being pure griefing**

- Every hostile move should cost its owner something: closing streets
  lengthens your own residents' trips; border industry still needs road access
  through your town; low taxes shrink your budget.
- **Downtown's capacity is shared.** If everyone dumps traffic on the core, it
  jams and every town's commute suffers. This is the tension that makes
  cooperation sometimes worth it.
- A **regional council** could let players vote on shared projects (widen the
  highway, build a transit line) and on sanctions against a town that goes too
  far. That gives a place for deals, alliances and betrayals.

**Cooperating: shared utilities**

Towns need power, water and waste handling, and none of them is cheap to build
alone. This gives players a reason to work together as well as against each
other.

- **Plants are big and lumpy.** A power station, a water works or a landfill
  serves far more homes than one young town has, and costs more than it can
  afford. Two or three towns sharing one is the sensible deal.
- **Contracts between towns:** "I build the power station, you buy 40% of its
  output at this price for ten days." The seller gets income, the buyer skips
  the capital cost. Either side can fail to deliver.
- **Nobody wants to host.** Plants and landfills pollute and lower land values
  nearby, so the argument over whose border it sits on is part of the game.
  It ties straight into the pollution mechanic above.
- **Leverage.** A town that depends on a neighbour's water can be squeezed:
  raise the price, or threaten to cut it off. A regional council could cap
  prices or make cut-offs costly.
- **Shortfalls show.** A town short of power or water loses desirability
  (brownouts, hosepipe bans), so utilities feed the same score as traffic.

**Winning**

A fixed number of game days. Score at the end from high-income households,
average land value and budget health; show the ranking live so players can see
who is ahead and whom to gang up on.

**What exists and what's missing**

| Exists | Missing |
|---|---|
| Traffic simulation with real routes, so diversion works by itself | Players, borders and per-town budgets, scores and build permissions |
| Zoning, demand and growth | Income bands, desirability, households moving between towns |
| Highway noise (homes already avoid it), industry and trucks | Pollution as a field that spreads, and land value |
| Economy, approval, corporate deals | Tax rates you can set; parks and other amenities |
| Save format for the whole world | Networking: a server (or host) that runs the simulation, and syncing each player's edits |

**Risks**

- **Multiplayer is the largest single piece of work on this list.** The
  simulation is deterministic-ish but not built for lockstep; the simplest
  sound design is one authoritative simulation with players sending edits.
- **Pacing.** A game day takes 3 to 12 minutes; a match needs to fit a sitting,
  and everyone shares one clock (no pausing).
- **Balance.** If sabotage is cheaper than building, every match becomes a race
  to the bottom. The costs above need tuning by play.
- It needs opponents to be any fun, so it can't be the only mode.

**A way to stage it**

1. **Single-player first: you against two or three computer-run suburbs.** This
   needs borders, income bands, desirability, pollution and scoring, but no
   networking. It tests whether the idea is fun, and the rivals don't need to
   be clever: they can follow simple rules (grow, widen what's jammed, put
   industry on a border).
2. **Hot-seat or pass-the-save** between friends, if step 1 is fun.
3. **Live multiplayer** over the network.

**Effort:** step 1 large; live multiplayer very large.

**How it fits the other options:** it replaces the "whole game" layer (B,
elections) with a scoreboard against rivals, and it can reuse the City Hall
inbox (D) for the minute-to-minute goals ("Oakmont is routing trucks down
Elm Street"). Income bands and desirability would also improve the
single-player options, so they are worth building whichever way this goes.

### H. Persistent shared world — draft

**Pitch:** one very large map that stays up all the time. Every player builds
their part of the same city, and the traffic between them is real.

**Land**

- The map is divided into **plots**. A player claims a plot and builds on it;
  more plots are earned over time.
- **Where a plot is decides what it can be.** Downtown plots allow high
  density (towers, apartments). Plots further out are suburbs: single-family
  homes only.
- **Upzoning is possible but hard**, on purpose. It stands in for NIMBYism.
  Ways it could work, from simplest to richest:
  - a high, rising cost in some slow-earned currency (influence);
  - neighbours get a say: the owners of adjacent plots vote, or residents'
    approval on the block has to be above a bar, and existing homeowners
    object by default;
  - conditions: the plot must already have road capacity, transit or
    utilities to carry the extra people;
  - time: a petition runs for real days before it passes.

  A mix of the first two is probably enough: it costs influence, and the
  neighbours can block it unless you win them over (or pay them).

**Rewarding play without punishing absence**

- **Nothing decays.** A city left alone keeps running exactly as built:
  residents commute, taxes come in, roads don't crumble. An inactive player's
  plot is frozen in working order, not ruined.
- **Activity earns the means to do more, not the right to keep what you
  have.** Playing earns influence (or build points): for time spent, for
  improving your commute grade, for completing requests. Influence buys new
  plots, upzoning petitions and big projects.
- **Offline income is capped**, e.g. the treasury fills for up to a day or two
  and then stops, so a year away isn't a year of interest but also costs
  nothing.
- **Neighbours can't wreck an absent player's plot.** Other players can only
  affect it through the simulation (traffic, pollution), within limits, and
  never by editing it. An absent player could be given an automatic "city
  manager" that makes safe fixes only (signal timing, not bulldozing).
- Catch-up: plots near active areas get busier and more valuable from the
  neighbours' work, so returning players come back to more, not less.

**Rivalry and cooperation carry over from G:** traffic and pollution cross plot
borders; utilities are shared by contract; a downtown everyone commutes to.
The difference is there is no final whistle. Standings could run in seasons
(best commute grade this month, most-improved district) without wiping the
map.

**Risks**

- **Griefing and abandonment** are the classic problems of shared builders.
  The rules above (no editing others' plots, no decay, limits on cross-border
  harm) are aimed at them, and need testing with real players.
- **Land rush:** if downtown plots are best, early players take them all.
  Options: downtown is common land run by votes; plots are leased, not owned;
  or new downtowns appear as the region grows.
- **Cost to run:** a server that simulates the world around the clock.
- **Moderation**, accounts, and what happens to a plot whose owner never
  returns.

**Effort:** very large. It is G's networking plus a persistent server, plots
and accounts, and the engine work below.

### Can the whole world be simulated at once, with real traffic?

**Yes, with engine work, and chunking is the right idea.** Measured today on
Sprawlville (3 km square, 1,268 buildings, 3,346 vehicles), on one CPU core:

- **0.34 ms per simulation step at rush hour**, with about 1,100 cars on the
  road. The simulation takes 10 steps a second at normal speed.
- So normal speed uses about **0.3% of one core**. The same core could step
  roughly 300 times as many moving cars before falling behind: in the order
  of **300,000 cars on the road at once**, or a region of about a million
  residents, if cost stayed proportional. It won't quite, so call it a few
  hundred thousand vehicles in total as a safe target per core.
- A shared world runs at one speed for everyone, so the fast-forward speeds
  (which are what strain a big city today) don't apply.

What would not survive a much bigger map as built, and what replaces it:

| Today | Problem at 30 km | Needed |
|---|---|---|
| Any road edit rebuilds the lane graph for the whole map (87 ms now) | Seconds per edit, with many players editing | Rebuild only the chunk that changed |
| One merged mesh each for roads and buildings, rebuilt on every change | Too big to rebuild or to hold in view | A mesh per chunk; load chunks near the camera, drop far ones (trees already work this way) |
| Routes found by searching the whole road graph | Slow across a metropolis | Two-level routing: highways and arterials between districts, local search at each end |
| Every car's position sent to the screen every tick | Too much data per player | Send only the cars in the chunks a player is looking at |
| The simulation runs in the player's browser | Can't be shared | Runs on a server; browsers draw and send edits |
| One thread | One core's worth of city | Split the map into regions, one thread each, handing cars over at the borders |

Two honest limits:

- **Far-away traffic doesn't need to be drawn, but it does need to exist**, or
  commutes into your plot wouldn't be real. Chunks out of everyone's view can
  still be simulated car by car (the numbers above say that is affordable), or
  switched to a cheaper flow model per road and turned back into cars when
  someone looks. I would start with every car real and only add the cheaper
  model if the numbers demand it.
- **"Very large" needs a number.** 10 x 10 km (about ten Sprawlvilles) is a
  comfortable first target. 30 x 30 km is plausible with all the rows above
  done. Beyond that the limit becomes the server bill, not the technique.

Looking at it from the player's side: zooming out over a city that size and
seeing every car is achievable, because from far away cars can be drawn as
dots or as coloured flow on the roads, and the detailed models only appear
when you zoom in.

**Shared foundations for G and H, in a sensible order**

1. Chunked world: per-chunk lane graph, meshes and loading. Useful in
   single-player too, and it is what makes a big map possible at all.
2. Move the simulation behind a message boundary that could be a server (it
   already runs in a worker and talks by messages, which is most of the way).
3. Plots, ownership and build permissions.
4. Income bands, desirability, pollution, utilities.
5. A server, accounts and syncing edits.

## Recommendation: "Mayor of Sprawlville"

Combine three of them, one for each time horizon:

| Horizon | What gives the goal | Option |
|---|---|---|
| Next five minutes | City Hall inbox: fix this junction, connect that subdivision | D |
| This session | City tiers: reach the next size with a passing commute grade | A |
| The whole game | Elections every few days, and a final verdict | B |

Challenge scenarios (C) come later, with the first few as the tutorial. Master
Builder stays as it is. An "everything unlocked, no elections" sandbox remains
for free play.

### What a first hour would look like

1. **Start** in a small town of about 150 homes with a river to cross. The goal
   card reads *"Town: 400 homes, commute grade C."* The inbox has one item:
   *"Zone some land: people want to move here."*
2. **You zone.** Homes arrive. The inbox reports a queue at the one junction on
   the main avenue. You add traffic lights, the wait drops, and you're paid.
3. **Town reached.** Stroads and MegaMart deals unlock. MegaMart offers to
   open if you widen the avenue. You take the money. Traffic gets worse.
4. **First election.** Approval is 58%. You promise a commute under 12 minutes
   and no bulldozed homes, which rules out the easy highway route.
5. **Suburb reached.** Highways unlock. The grade has slipped to D. You can
   keep your promise with a bridge and a second way across the river, or break
   it and push an expressway through Maple Heights.

That last choice is the game: the quick fix and the good fix differ, and both
have a price.

### Winning, losing and endings

- **Win:** reach Metropolis. You can keep playing afterwards.
- **Lose:** lose an election (approval under 50% on election day), or stay at
  the debt limit for three days.
- **Verdict:** reuse the historians from Master Builder, judging how you got
  there rather than only whether you did:
  - *The Power Broker:* most highway, most homes displaced.
  - *One More Lane:* a ten-lane highway and a commute that's still an F.
  - *The Planner:* short commutes, real bus ridership, few demolitions.
  - *The Dealmaker:* every corporate deal signed, sales tax through the roof.
  - *The Caretaker:* survived every election, changed little.

### What it would take, in order

1. **Goal card, commute grade and tiers.** Also the smaller starting town and
   the two ways to lose. This alone gives the game a direction.
2. **City Hall inbox.** Start with four request types (junction delay, single
   exit, parking, unzoned demand) and fold the corporate deals in.
3. **Elections and promises,** then the verdict screen.
4. **Challenge scenarios,** starting with a five-step tutorial.

## Things worth doing whichever option you choose

- **An end-of-day report card:** grade, money, what changed, what's next.
- **Pause on important events** (election, deal, tier reached) so nothing is
  missed at high speed.
- **Pacing.** A game day now takes 12 minutes at ▶▶▶ and 3 minutes at ⏩.
  Terms and deadlines should be set with that in mind: an election every 5 days
  is about an hour at ▶▶▶.

## Questions for you

1. Which shape appeals most: the combined "Mayor of Sprawlville", or mainly one
   of the options (for example, puzzle scenarios only)?
2. Should tools be locked behind tiers, or is everything available from the
   start with tiers only as goals?
3. Should the main game start from a small town, the blank map, or today's
   full Sprawlville?
4. Can you lose? Or should a lost election just cost you (a budget cut, a
   hostile council) and let you continue?
5. How long should a full game be: one sitting (an hour or two), or a city you
   come back to over several days?
6. Rival suburbs (G): is this the main game you want, or one mode beside a
   single-player one? If it is the main game, the recommendation above changes:
   I would build income bands, desirability and borders first, and try it
   against computer-run suburbs before any networking.
7. For G, how many players, and would you play live together or take turns?
8. G or H first? A match of rival suburbs is much smaller to build and tests
   the rivalry and cooperation mechanics; the persistent world needs all of
   that plus a permanent server. I would build G on the chunked engine and
   grow it into H.
9. For H, how big is "very large" to you: 10 km across, 30 km, more?
10. For H, who owns downtown: individual players, or everyone jointly?
