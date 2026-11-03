# Zoning rules: what was opened up, and how to put it back

Zoning was opened up in October 2026: by default, any zone and any building may go on any road in
any plot. The old rules were not deleted. They live on as a rule set called **'classic'**, beside
the new default, **'open'**.

## Tower zones

High-density land stops at `TOWER_CAP` (150 m, `src/world/sizes.ts`, measured by `heightOf`: roofs, not masts). The
tallest models (`size: 'tall'`) grow only on the two zones made for them, `res-tower` (residential towers) and
`com-tower` (CBD towers), and those two zones grow nothing else. Saves without the `towerZones` mark had skyscrapers
standing on `res-high` and `com-high`: the side of the road each stands on becomes the matching tower zone, whatever
the save's version (`moveToTowerZones`, `src/world/save.ts`). Office land is capped too, but what stands on it was left as it is.

## Choosing the rules

`src/world/rules.ts`:

```ts
export const ZONING_RULES: Record<'solo' | 'online', ZoningRules> = { solo: 'open', online: 'open' };
```

- **To bring the old rules back** for a way of playing, set it to `'classic'`. For example,
  `{ solo: 'classic', online: 'open' }` gives solo games the old rules and leaves online open.
- Solo games read `ZONING_RULES.solo` when the world is created (`World.zoningRules`). The server
  sets `world.zoningRules = ZONING_RULES.online` at startup (`server/main.ts`), and so does the
  browser of anyone playing online (`src/online/session.ts`), so its toolbar and messages agree
  with the server.
- The tier unlocks (`BY_TIER` in `src/world/unlocks.ts`) apply under both rule sets.

## Rules that 'open' removes ('classic' keeps them)

| Rule under 'classic' | Where it lives | Removed in |
|---|---|---|
| Industry may only face an avenue or stroad (not a street) in suburban plots | `Plots.zoneError` (src/world/plots.ts) | 76e28cb "Every zone works on a street" |
| Growth builds strip malls, fast food, gas stations, big stores, office parks, warehouses and factories only on avenue or stroad frontage (shop rows, small offices, flats and schools may use streets) | `Growth.placeCommercial`, the `types` set (src/world/growth.ts) | 76e28cb |
| On a suburban street, a player may place by hand only storefronts and shop rows; big stores, fast food and gas need an avenue or stroad | the `place` command in `applyCommand` (src/online/commands.ts) | 76e28cb (the limit itself came in cf9ce96, the Village fix) |
| Zoning messages say what won't build on a street ("nothing will build on a street: warehouses and factories need an avenue or stroad", "only small shop rows open", "office parks need an avenue or stroad") | `zoneNote` (src/world/zoning.ts) | 76e28cb |
| Road inspector: "Industry needs an avenue or stroad", "Only small shop rows open on a street", "Small offices open on a street"; noon news asks for industrial frontage "on an avenue or stroad" | `Growth.frontageReport` and `Growth.hour` (src/world/growth.ts) | 76e28cb |
| Tier hint for jobs before Village: "zone shops along your streets…"; from Village: "…or industry along an avenue" | `Goals.jobsHint` (src/world/goals.ts) | 76e28cb |
| Suburban plots take only houses, shops and industry: no flats (medium or high density) and no offices | `Plots.zoneError` | 636f83b "Zoning rule sets: 'open' (no bans) and 'classic'" |
| The inner ring stops at medium density: no apartments (high density) | `Plots.zoneError` | 636f83b |
| Farms only out past the inner ring | `Plots.zoneError` | 636f83b |
| Every building faces a road: nothing can be placed away from one | `World.planAt` (src/world/world.ts) | e26c683 "Wind farms, solar farms and parks need no road; dams find the bank themselves" |
| A hydro dam needs a road along the bank, and water within 40 m behind two of three points along its back | `World.planAt`, `siteError` (src/world/buildings.ts) | e26c683 |

### What 'open' allows instead

- **Any zone on any road, in any plot class.** `Plots.zoneError` returns no error.
- **Any business placed by hand on any road.**
- **Growth looks for frontage on streets for every kind.** Busier roads still score higher, and shop
  rows still prefer to keep off stroads. That is a preference, not a ban.
- **Buildings that need no road.** `ROADLESS` in src/world/buildings.ts lists wind farms, solar
  farms and parks.
  - They are chosen because nobody drives to them, workers don't need to reach them for the city to
    work, and no vehicle is based at them.
  - Placed away from roads they have no access. The simulation already leaves such buildings out of
    trips, jobs and deliveries (`TrafficSim`: `bLane` is −1, so they never become a destination).
  - Everything with visitors, deliveries or vehicles still needs a road: services, landfills,
    recycling and incinerators (trucks), industry, shops, schools, homes and car parks.
  - Farms aren't placed by hand, only grown on farmland zoning, so they still face a road.
  - The game has no separate water towers, pumps or power lines to free up.
- **Forgiving dams.**
  - A dam uses a road along the bank if one fits where it is put.
  - Otherwise `damSiteNear` (src/world/buildings.ts) finds the nearest dry spot within 200 m with
    water just behind it, and turns the dam to back onto the water. No road is needed.
  - The water test is looser: one of three points within 60 m behind the dam, not two within 40 m.
  - With no bank in reach, it says so: "there is no clear bank within 200 m of here".

## Commercial density zones

Commercial zoning comes in three densities, like housing. They sit beside the homes in the Zones tray
and on the number keys.

| Zone | Key | Builds | Opens |
|---|---|---|---|
| Commercial: low (`com-low`), "Corner shops" | 4 | shop rows, storefronts, fast food, gas stations | from the start |
| Commercial: medium (`com-med`), "Shops & offices" | 5 | everything the single Commercial zone built (shop rows, storefronts, strip malls, fast food, gas, MegaMarts by deal) and small offices | from the start (commercial was never locked) |
| Commercial: high (`com-high`), "CBD" | 6 | towers and big office buildings only | at Town |

- **What each zone builds** is decided by `zoneAllows` in src/world/zoning.ts.
- **One commercial meter (C) drives all three.**
  - Shops grow on low and medium frontage as before.
  - The CBD gets towers and office buildings both from the commercial meter and from the existing hunt
    for office space when there are more workers than jobs (`Growth.hour`, src/world/growth.ts).
  - The road inspector says what each will get.
- **Old saves:** frontage zoned `commercial` becomes `com-med`, which builds everything it did before.
  This is the step from save format 7 to 8 in `MIGRATIONS` (src/world/save.ts).
- **Under 'classic' rules** the CBD is treated like apartments. It is allowed downtown only: not in the
  inner ring or the suburbs (`Plots.zoneError`). Under 'open' it is allowed anywhere, like every zone.
- **The other number keys:** 1–3 are housing low, medium and high, 7 is office, 8 industrial and
  9 farmland. That is the tray's order, `ZONE_ORDER`.

**Changing the tier gates:** the CBD's gate is `'zone:com-high'` in the `Town` list of `BY_TIER`
(src/world/unlocks.ts).
- Move the key to another tier's list to open it earlier or later. Delete it to open it from the start.
- Add `'zone:com-med'` or `'zone:com-low'` to a tier's list to lock those too.
- The same table applies online, where only road keys are opened up (`ONLINE_UNLOCKS`).
- The tests in tests/commercialDensity.test.ts check the gate, the kinds each zone builds, and the
  migration.

## Online: every road from the start

This one isn't part of the zoning rule set. It is a separate unlock table.

| Rule before | Where it lives | Changed in |
|---|---|---|
| Online, roads unlocked by tier like everything else: avenues at Village; stroads, highways, ramps and diamonds at Suburb; the other interchanges and Connect at Town; traffic lights at Hamlet | `UNLOCKS` / `BY_TIER` (src/world/unlocks.ts) | 1212f7a "Online, every road is open from the start" |

- Online, the server and the browser use `ONLINE_UNLOCKS`. That is `UNLOCKS` with every road key
  taken out: `road:*`, `ix:*`, `connect`, `junction:*`.
- Zoning, buildings and bus routes still open by tier.
- The Region played alone keeps the road unlocks.
- **To put roads back behind tiers online:** set `world.unlocks = UNLOCKS` instead of
  `ONLINE_UNLOCKS` in `server/main.ts` and `src/online/session.ts`.
- **To lock only some roads again:** narrow `isRoadKey` in src/world/unlocks.ts.

## Tests

Both rule sets have tests, so neither rots:
- tests/plots.test.ts: 'open' vs 'classic' zoning by plot class and road.
- tests/online.test.ts: zoning flats in a suburb under each.
- tests/progression.test.ts: a suburban town reaching Village; 'classic' street limits.
- tests/roadless.test.ts: road-free buildings and dams under each.
- tests/foundations.test.ts: online road unlocks, and The Region keeping them.
