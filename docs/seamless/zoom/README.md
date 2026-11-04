# Zooming from the street to the Earth

Desktop screenshots at 1400 x 800. `before-*` is main at a337231 and `after-*` is this branch, both on the same walk from the Florida coast at 28.0, -80.6.

| Pictures | What they show |
| --- | --- |
| `before-2`, `after-2` | The map at the same zoom (7.4 km half height). All-identical grass before, the real coast after. |
| `before-3`, `before-4`, `after-3`, `after-4` | The globe taking over. Before: 4 more notches, then a flight out to the whole Earth. After: 18 more notches, the same place and scale, and no flight. |
| `before-5`, `after-5` | The globe at about 1,000 km. The blurry level before, sharp tiles after. |
| `before-6`, `after-6` | The globe at about 3,000 km. |
| `handover-{day,night}-{map,globe}` | The last map picture and the first globe picture. |
| `florida-*` | Florida from the globe, then just back on the map. |
| `no-tiles-fallback` | Map tiles blocked: Natural Earth from our own server. Coast only. |

Average colour either side of the handover, measured from the handover pictures:

| | Map land | Globe land | Map sea | Globe sea |
| --- | --- | --- | --- | --- |
| Day | 126, 179, 88 | 126, 179, 88 | 50, 137, 206 | 51, 138, 206 |
| Night | 75, 110, 71 | 75, 111, 70 | 31, 84, 149 | 32, 84, 149 |
