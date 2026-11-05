# Highway tunnels under a downtown: a usability test

Played through by hand on a copy of New York, under midtown Manhattan, as a guest, with real mouse drags on desktop (1400 x 800) and real touch on an emulated phone (390 x 844). Not tested on a real phone.

## What got in the way, and what happened to it

| # | Friction | How bad | Now |
| --- | --- | --- | --- |
| 1 | Starting a tunnel on a street in the grid was refused outright, because a cutting would go through a building. In a downtown that is nearly everywhere. | Blocking | The tunnel starts underground and says so. It comes up further on. |
| 2 | At Ground the tunnel vanished, so the open end to draw from could not be found. | Blocking | Tunnels and their open ends show through with a road or the bulldozer in hand, and hovering an open end says to draw from it. |
| 3 | Removing a tunnel from the Roads menu took three steps: back, Bulldoze, Lower. | High | "Remove a tunnel" in the Roads menu goes straight there. |
| 4 | Where tunnels ran close together, a tap could pick someone else's and be refused. | High | A tap takes your own first, on the screen and on the server. |
| 5 | The same tunnel could be drawn again exactly on top of another, making (4) worse. | Medium | Refused: "There is already a tunnel there." Crossing one, or carrying on from its end, still works. |
| 6 | The bar's hint did not change with the height: it still described tunnels at Ground, on up to five lines. | Medium | It changes with the height at once. |
| 7 | "Name this place?" opened mid-job and covered the map. | Medium | It waits until the tool is put down. |
| 8 | Building a highway tunnel said only "Highway built". | Low | "Highway tunnel built". |

## Left as they are

- Picking a road up again starts at Ground, so a tunnel needs Lower again each time. Every road tool does this.
- Coming up among towers is still refused, with a message saying why and what to do. A cutting needs land.
- With the bulldozer at Surface, a tap on a building or road above a tunnel takes that, not the tunnel. Tunnels now show through to warn of it.
- Tunnels at the same depth can cross without joining.
- Roads stay a draft until Done is pressed on desktop, where it is easy to miss. Nothing was changed there.

## Pictures

`before-*` is main at aaa24cf, `after-*` this change.

| Pictures | What they show |
| --- | --- |
| `before-ground`, `after-ground` | At Ground: the tunnel and its ends. |
| `before-refused`, `after-from-a-street` | Starting from a street in the grid. |
| `before-menu`, `after-menu` | The Roads menu. |
| `after-box`, `after-box-done` | Part of a tunnel boxed and removed, the city above it untouched. |
| `after-phone-*` | The same on a phone. |
