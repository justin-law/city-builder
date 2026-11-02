# World resets (future feature, not built)

An idea for keeping the shared world alive for years: parts of the map get "nuked" now and then. Everything players
made there goes, the land returns to the map's default, and anyone can build there again. What was there lives on in
photos (the Photos layer, `docs/SHARED_WORLD.md`), whose pins stay after the place has changed.

Nothing here is built, and the rules below are proposals. Today the shared world never resets. There is no hurry:
it opened on 2026-10-28, so nothing is old enough to reset yet.

## The proposal

A reset works on one 1 km square at a time, the size of the chunks clients already load (`CHUNK` in
`src/online/interest.ts`). Map roads, and what the map started with, stay. Everything players made goes.

**Which squares, and when.** Two rules fit; the first is recommended.

| Rule | How it works | Good | Bad |
| --- | --- | --- | --- |
| Quiet squares (recommended) | A square with player work and no edits for 21 days gets a warning, then resets 72 hours later. An edit inside it during the warning cancels the reset. | Active towns live on; abandoned ones come back as fresh land. | No big shared moment. |
| Rotation | Each week the square with the oldest first build resets, announced a week ahead. | Everyone sees it coming. | Wipes busy, loved towns too. |

Either way: at most 2 squares a day, never Downtown, City Hall can protect a square, and a square with an open report
waits until City Hall has closed it.

**The warning.** A red outline on the map, a line on the place card ("This area resets in 2 days"), and a message for
anyone who built there when they next come online, with a nudge to take photos.

**The reset.**

1. Back the world up (a new `before-reset` kind in `server/backups.ts`).
2. Cut roads at the square's edge, so roads leaving it keep their outside part.
3. Take away the players' work, and fix up transit lines and terrain (see below).
4. Mark the square "Fresh land" on the map for a week.

## What it can reuse, and what is missing

`rollbackArea(world, box, since)` in `src/online/rollback.ts` already takes away the roads, buildings and zoning made
in a box since a time, and what grew along those roads. Map roads have no `made` stamp, so they are safe. Called with
the shared world's start as `since`, it is most of a reset. It falls short in these ways:

- **Roads over the edge:** it judges a road by its midpoint, so a road crossing the edge goes whole or stays whole.
- **Transit lines:** it never touches them. Lines need their stops inside the square taken out, and lines left with
  too few stops closed.
- **Terrain and foliage:** hill stamps carry no owner or time and are world-wide (`HILLS.maxStamps`, 4000). They need
  a time like roads have, or the square's heights rebuilt from the map's original terrain. Resets would also free up
  room under that cap.
- **What the map started with:** buildings that grew on map roads may have changed since the start, and whatever
  players bulldozed or zoned over needs a decision: leave it as it is now, or rebuild the map's original from
  `src/world/region.ts`.
- **Newer rules to check against:** what grows on land a player zoned now counts as theirs, and buildings left with no
  road come down after a day (`src/world/growth.ts`).

## Steps

1. **Manual resets from City Hall:** a "Reset this square" button with a preview of what goes, the fixes above, and a
   backup first. Justin runs a few by hand to see how it feels.
2. **Automatic resets:** the chosen rule, the warning, the Fresh land mark, protected squares.
3. **Optional, later:** a copy of the square kept at each reset (a "time capsule") that can be walked through read-only,
   beyond what photos show.

## Open questions

- Quiet squares or weekly rotation? How long counts as quiet?
- Do players keep anything from a reset area, such as a line on their stats?
- Is "nuked" literal, with a short visual moment, or a quiet reset?
- What happens to photos' Go to this view once a place has reset? It shows the place as it is now, with the photo as
  Then, which may be just right.
