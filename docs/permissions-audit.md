# Permission refusals on your own work: audit (2026-12-01)

Justin asked for a deep dive: "for a guest or regular user, you should never see permission issues for things you placed yourself."

## What was checked

The audit traced every place an owner is written and every place one is checked, on the server and in the browser.

**Where owners are written:**
- `RSeg.owner` and `made` on roads, and `RSeg.zoneBy` for each zoned side.
- `Building.owner`, `BusRoute.owner` and districts.
- Hill and foliage stamps (`.by`), and photos (`.by`).
- Undo stacks and pins.

**Where owners are checked:**
- The central rules in `src/online/shared.ts`: `ownWork`, `mayClear`, `mayClearRoad`, `mayClearBuilding`, `buildingOwner`, `mayZone` and `lineLock`.
- The metro lock: `src/world/metroLock.ts` and `src/world/ownWork.ts`.
- The browser's own checks: `src/online/planeConnection.ts`, `src/input/tools.ts`, and the cards.
- The ids themselves: `server/accounts.ts`, `server/front.ts`, `server/worldHost.ts`, `src/online/mergeOwner.ts` and `src/online/session.ts`.
- The plane: `src/online/windowEdit.ts` and `front.ts`'s `edit`.
- Every road edit that makes new pieces: splitting, tying ends, tidying short pieces, upgrading in place, moving, ramps, roundabouts and bridges.

**Owner checks themselves are sound.** Every "is it theirs" check already went through `ownWork`, including friend groups. Splitting a road keeps the owner on both halves (`RoadNetwork.splitSeg`). Undo puts back the very objects, owners included.

**What goes wrong is everything around those checks:**
- The id a player has changes.
- A piece of their work ends up under someone else's name, or nobody's.
- A check looks at the wrong road, or at the wrong cell.
- The browser and the server see different work.

Each numbered issue below has a test in `tests/ownPermissions.test.ts` (issue 4's is in `tests/guestMerge.test.ts`). Each test was checked to fail without its fix.

## The issues

### Ids

**3. Sessions ran out 90 days after they were made, however often they were used.** Fixed.
- Code: `server/accounts.ts` `check`.
- `expires` was set once, when the session was made, and never moved on.
- When it passed, the front answered `denied`. The browser forgot the token, and `autoGuest` made a brand-new guest with a new id (`src/online/session.ts`, `denied`). Everything the player had built was now someone else's.
- Results:
  - A guest, or a signed-in player, can't bulldoze their own road ("Someone else built that road…").
  - A former guest can't change their own line ("A guest opened this line…").
  - A former guest's work can't be merged back, because the old guest token is gone.
- Reproduce: play on one browser for more than 90 days from the first visit.
- Fix: a session in use is renewed. Once less than half of its 90 days is left, it gets a fresh 90 days from now. One unused for 90 days still runs out.

**4. A sign-up that brought a guest's work never told the running cities the new account was signed in.** Fixed.
- Code: `server/front.ts`, the `signup` handler.
- When `takeGuest` merged a guest, the handler returned before `toAll({ t: 'person', guest: false })`. Every awake city went on taking the new account for a guest until it restarted.
- Results:
  - Any signed-in player could bulldoze all of the new account's work, the merged roads and everything built after.
  - Cards called it a guest's.
- This is the same id mismatch, seen from the other side.
- Reproduce: build as a guest, then use the menu's "Create account". A second signed-in player can now bulldoze your road.
- Fix: the cities hear `person` before the merge calls go out.

**5. Photos stayed under the guest's id after the guest joined an account.** Fixed.
- Code: `server/photos.ts`, and `server/worldHost.ts` `merge`.
- Photos record `by: who.id`. Only that id may take a photo down, and the browser shows the take-down only when `by === me`.
- `mergeOwners` moved everything else but never touched photos.
- Reproduce: post a photo as a guest, then sign in. The take-down button is gone, and a `photoDelete` is ignored.
- Fix: `Photos.moveOwners` runs in `merge`, and again as a world wakes, for guests merged while it was asleep.

### Metros and cell borders

**1. In a metro, a side of the map's road you zoned, and the buildings that grew on it, did not count as your work.** Fixed.
- Code: `src/world/ownWork.ts` `workIn`.
- `workIn` counted only `RSeg.owner` and `Building.owner`. A grown building has no owner of its own: it is whoever zoned its frontage (`buildingOwner`). A zoned side of a map road has no road owner either.
- So in someone else's metro, the land round your zoned frontage was not opened for you.
- Reproduce: zone a side of a map road, and let it grow. After a metro takes the area in, rezoning that side, or building beside those homes, is refused with "That's inside X's metro area…".
- Fix: `workIn` counts each road's zoners along it, and counts a grown building as its `buildingOwner`.

**6. Own work just over a cell border never counted on the server.** Fixed.
- Code: `src/online/shared.ts` `applyShared` / `metroKeeps`, and `server/front.ts` `edit`.
- Each cell's world knows only its own roads and buildings. The browser's metro check looks at the whole window, and sees both sides of a border.
- Reproduce:
  1. Your street is in cell B, within 150 m of the border.
  2. Someone else's metro covers both cells.
  3. You build in cell A right beside your street.
  4. The browser lets it through, and cell A refuses: "That's inside X's metro area. Only Y can build there."
  - A road drawn across the border was refused whole the same way.
- Fix:
  - For an edit near a border where a metro is near, the front asks the neighbouring cells that are awake for the work near it: a new `work` call, `worldHost.work`.
  - It sends that work along with `prepare`.
  - The cell counts it with its own (`World.borderWork`, `shared.ts` `workNear`).
  - Cells asleep are not woken for it.

**7. Players who build in any metro (`ADMIN_PLAYERS`) were refused by the browser first.** Fixed.
- Code: `src/online/planeConnection.ts` `lockOf`.
- The server exempts them (`METRO_ADMINS`). The browser's lock had no admins, and refused before sending.
- Fix: the world line's `welcome` carries `metroAdmin`, and the browser's lock lets that player through.

**8. A tap near a border went to the cell under the pointer, not the cell of the road or building tapped.** Fixed.
- Code: `src/online/windowEdit.ts` `routeEdit`, and `planeConnection.ts` `edit`.
- Zoning sends the pointer, which can be up to 30 m off the road. The bulldozer sends the tap point.
- When that point fell just over a border, the neighbouring cell found its own nearest road instead. That was often someone else's ("Someone else built that road, so zoning it is up to them…"), or nothing ("Zones go along streets…").
- Fix:
  - The browser works out which cell the road or building it picked is in (`tapCell`), and names that cell.
  - The front sends the command there, even when the tap is up to `TAP_SLACK` (40 m) over the border.
  - This covers only the tap commands: zone, bulldoze, lanes, one-way, subdivide and rename.

**10. Clearing your own zoning inside a metro was checked as if it built something.** Fixed.
- Code: `src/online/metroFootprint.ts`.
- `shared.ts` treats clearing zoning as always yours (`metroKeeps(..., !cmd.zone)`). But the zone command's footprint (the tap point) was checked first, in `applyShared` and in the browser.
- It was refused beside the metro owner's lots.
- Fix: clearing zoning has no footprint, as the bulldozer has none.

**17. The red metro wash ignored friend groups.** Fixed.
- Code: `src/world/ownWork.ts` `withoutOwn`.
- The lock opens the land round a friend's work (`opens(..., mates)`), but the wash left it red. The player was shown a refusal that wouldn't happen.
- Fix: `withoutOwn` takes the friends and opens round their work too.

### Roads

**9. One-way on your own street was refused when it carried straight on from someone else's.** Fixed.
- Code: `src/online/shared.ts` `oneway`, `RoadNetwork.stretch`, `World.cycleOneWay`.
- One-way changes the whole stretch between junctions. A street drawn on from the dead end of someone else's street is in the same stretch as theirs.
- Refused: "Part of that road is someone else's, so it stays as it is."
- Fix: the stretch stops where the road stops being the player's to change. Only their part turns one-way. The browser's highlight shows the same stretch.

**11. A short link drawn from the end of the map's road was taken into the map's road.** Fixed.
- Code: `src/net/network.ts` `tidyShort` / `absorbShort`.
- A new piece has no owner yet while it is being built, and the map's roads have none either, so they "matched".
- A link under 8 m carrying straight on was absorbed into the map road. Then:
  - It was nobody's.
  - The road command owned nothing.
  - Undo did nothing.
- Refused: "That road came with the map: sign in to bulldoze or change it."
- Fix: a piece just drawn is never absorbed into one that was there (or the other way round).

**12. At a junction, the "nearest road" was whichever came first.** Fixed.
- Code: `RoadNetwork.nearestSeg`, and the "runs along" check in `shared.ts`.
- `nearestSeg` measures to a road's edge and stops at 0 on its surface, so inside a junction every road there scored 0.
- Tapping your own road there could pick the other road: a bulldozer, lanes or one-way gave "Someone else built that road…".
- An avenue drawn over your own street, through a junction with someone else's, could also be refused: "That runs along a road someone else built…".
- Fix:
  - Ties go to the road whose middle line is nearer.
  - The "runs along" check now looks at the roads the new one really runs along (`roadsUnder`: by direction as well as distance, every few metres), not the nearest road to the middle of the stretch.

**13. Drawing a road past the end of someone else's welded their dead end onto yours.** Fixed.
- Code: `src/net/tieEnds.ts`.
- Any dead end within about 10 m was stretched to meet the new road, and stubs of crossed roads were cut off, whoever's they were.
- Your road then had their road joined to it, and the player didn't ask for that join. Moving your road was refused ("Someone else built that road, or one joined to it there…"), and so was a roundabout there.
- It also changed someone else's road without asking.
- Fix: tidying touches only roads the player may change (`World.mayChangeRoad`, set by the shared world's road and move commands). Your own ends still tie onto anything.

**14. Moving your road along someone else's merged it into theirs.** Fixed.
- Code: `src/online/shared.ts` `moveShared`, and `src/world/moveRoad.ts`.
- The move re-adds the road with `World.addRoad`, which merges a road drawn along another into it.
- Your piece and its zoning were gone. The houses that moved with it were reattached to their road, and so became theirs ("Someone else made that…").
- Fix:
  - A move that would land along a road the player may not change is refused, as drawing one there is.
  - `applyMove` also drops pieces that were tidied away, instead of failing on them.

**15. Ramps built onto someone else's ramp took over the halves of theirs.** Fixed.
- Code: `src/online/junctions.ts` `buildJunction` and `applyConnect`.
- Every new piece of type `ramp` was given to the builder, including the two halves of an existing ramp that a new ramp end was joined onto.
- Fix: pieces cut from a road that was there before (`RoadNetwork.halves`, `cutting` / `halfOf`) keep their owner.

**16. Rebuilding your bridge in another style was refused when someone else's road carried on from it as a bridge.** Fixed.
- Code: `src/online/shared.ts` `restyle`.
- `bridgeCrossing` follows any next piece of the same style, whoever's it is. Restyle then required every piece to be yours.
- Fix: the pieces of the crossing that are yours are rebuilt, and theirs stay as they are.

### Noticed, not changed

**2. Undo is lost on a world-line reconnect.**
- The front keeps each edit's undo on the socket (`front.ts` `Line.undo`), so a network blip forgets them: "Nothing to undo".
- With two tabs open, an undo can take back the other tab's edit in a cell.
- Neither is a permission refusal. They are left for a separate change.

**Other things noticed:**
- An account whose session ran out before this fix comes back as a new guest. Signing in from the menu brings that guest's work along, as it always has. What they built before the session ran out stays on the account.
- The one-time New York neighbour hand-over (`pieces.json`) is taken in after the wake-time guest merge. Any guest ids in it stay as they were.
- `applyJunction` never checks who owns a highway that ends at a T, and `rampsAlong` can remove the player's own ramps from an earlier crossing. Neither refuses your own work. Both change things the player didn't ask for, and are left as they are.
