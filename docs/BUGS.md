# Known bugs

Logged for later. Newest first.

## Rendering

- **MegaMart sign reads backwards.** The sign faces the parking lot, so from the
  default camera angle we see its back, where the texture is mirrored. Fix: draw
  the back face with its own unmirrored texture (or a blank panel).
- **Creek loops.** Creeks are contour lines of a noise field, so some close into
  rings around a hill. Real creeks don't do that. Fix: drop contour components that
  never reach the map edge or a larger body of water, or trace creeks downhill.
- **Grass patches downtown.** Small grass gaps remain between plazas inside
  downtown blocks, because the urban paving grid (8 m cells, ≥3 dense lots within
  55 m) misses block interiors near the edge of the cluster. Fix: fill paved-cell
  holes enclosed by roads, or pave whole blocks bounded by streets.

## Gameplay

- **Schools can land on a stroad.** `Growth.addSchool` asks `placeCommercial`
  for avenue or stroad frontage within 700 m of a random house, so a school can
  end up next to a strip mall. Fix: score frontage by the number of houses within
  ~500 m, and prefer avenues.
- **Gaps at street ends.** `World.subdivide` leaves the first and last 13 m of each
  segment empty, so short spine pieces between cul-de-sacs lose a lot at each end.
  Fix: fill corners from the cross street, or shrink the margin where the
  neighbouring segment continues straight.
