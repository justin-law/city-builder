# Cities from far off

What a cell looks like once it has been surveyed or built, from the map zoomed out to the whole globe. Desktop screenshots at 1400 x 800, of a copy of New York.

| Pictures | What they show |
| --- | --- |
| `1` to `5` | The detailed city, from the street out to the 16 km draw limit. |
| `6` to `9` | Past the limit: the cell's picture and its simplified roads, out to 150 km of view. |
| `a` to `d` | The globe: at the handover, then from 500 km, 2,000 km and 6,000 km. |
| `e` to `g` | The same heights at night, with the city lit. |
| `h` | Back on the map at night. |

How it works:

- The world writes its roads and buildings beside its save when it saves, at most every three minutes.
- A thread that ends when it is done paints the cell's three images. Nothing here wakes a sleeping cell.
- The images hold water, how built up each pixel is, and what kind of building. The browser colours them, so one image serves the map and the globe by day and by night.
- Roads stay as vector lines on top, so they stay sharp at any zoom.
