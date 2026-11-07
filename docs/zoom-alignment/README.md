# Zooming between the map and the globe: nothing moves

Desktop screenshots at 1400 x 800, map in 2D (straight down), north up. `before-*` is main at f87ba33, `after-*` is this change. Both are the same walk on a fresh local server: the map at 75 km half height (its furthest zoom, `3-map-75km-last-map`), then the first frame of the globe as the game opens it (`4-globe-first-frame`).

## What was wrong

- **The handover.** The map draws the ground flat, in Web Mercator, at the scale of the ground in the middle of the view. The globe drew it on the sphere. At the middle they agreed, but away from it they did not, so on the frame the globe took over the coast and rivers jumped: up to 6.5 px at San Francisco, 7.6 px at New York and 8.7 px at London (further north, more Mercator stretch). Bands of red and cyan along the coasts in `*-before-handover-diff.png` show the jump.
- **City dots** were drawn 19 km above the ground (radius 1.003), while their names were placed on the ground. Off the middle of the view the dot slid away from its name and from the coast under it, by 8 to 16 px at 1,000 km up (`london-before-dots-globe-alt0.15.jpg`: W600 and N250). City marks sat 3 km up in the same way.

The map's own zoom levels already lined up with each other, and so did the globe's (checked by scaling one picture onto the next).

## What changed

Below the height of the map's furthest zoom, the globe now draws the Earth exactly as the map does: flat Mercator at the true scale in the middle of the view. Going up, the picture comes round smoothly to the sphere over six times that height (`globeMath.ts` `flatness`, `onGlobe`). Every layer on the globe uses the same function, and so does everything that reads a position back: the tiles, the cities' pictures, the far roads, the city marks, the dots, their names, and the point under a finger or the mouse pointer (`drawnUnder`) when dragging, pinching or zooming. Nothing can drift against anything else, and the handover changes nothing on screen. Dots and marks now sit on the ground.

## Measured

How far landmarks 60 km N/S, 100 km E/W and at the corners moved between the last map frame and the first globe frame:

| | before | after |
| --- | --- | --- |
| San Francisco 37.8 N | up to 6.5 px | 0.4 px |
| New York 40.7 N | up to 7.6 px | 0.5 px |
| London 51.5 N | up to 8.7 px | 0.5 px |

The half pixel left is the map snapping its camera to whole rendered pixels, the same at every landmark. Water that is in one picture and not the other (`*-handover-diff.png`: red map only, cyan globe only, grey both) went from 9.8% to 4.5% of the water at London and from 5.4% to 2.1% at New York. What's left is a 1 px fringe on both sides of each shore, from the two pictures' edge smoothing and tile detail, not a shift.

`london-after-globe-alt{0.06,0.4,1.2}.jpg` show the way up, mid-change and round.
