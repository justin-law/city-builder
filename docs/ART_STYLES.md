# Art styles: drafts for review

Status: **draft, uncommitted.** The game still starts in the current look.

## How to try them

- In the game, use the style picker at the bottom left, next to the rotate
  buttons. Your choice is remembered in this browser.
- Or add `?style=<id>` to the address, e.g. `?mode=sandbox&style=diorama`.
- Comparison images are in `recordings/art-styles/` (not in git).

## The styles

| Id | Name | What it is |
|---|---|---|
| `pixel` | Pixel Tycoon | The current look: chunky 2× pixels, inked edges, dithered 16-level colour. |
| `cartoon` | Crisp Cartoon | The same bright colours and ink lines, but sharp instead of pixelated, with cast shadows and a lit and a shaded side to every building. |
| `diorama` | Soft Diorama | Clean low-poly: no outlines, graded natural light, soft shadows, shading in corners, a little haze with distance. |
| `miniature` | Toy Miniature | Golden-hour light, long shadows, strong colour, and a tilt-shift blur at the top and bottom of the screen. |
| `flat` | Flat Minimal | Pastel map colours on pale ground, near-white roads, flat faces, crisp shadows. |
| `ink` | Ink & Watercolour | Slightly wobbly pen lines, washed colours, hatched shadows, paper grain. |

## What changes and what doesn't

All six use the same models. A style is a set of numbers in
`src/render/style.ts`:

- **Resolution:** chunky pixels, or sharp (rendered at 2× and filtered down).
- **Light:** sun direction and height, and the tones for tops, slopes and walls.
- **Ground shadows** (`src/render/shadows.ts`): buildings, trees, bridges and
  cars cast shadows on the ground. They don't fall on other buildings' walls
  or roofs.
- **Ground and paving colours:** grass, asphalt and concrete.
- **Final pass** (`src/render/toon.ts`): outlines, corner shading, colour
  grade, haze, paper wash and grain, vignette, tilt-shift, dither.

Because no geometry changes, switching is instant.

## Known rough edges

- **Flat Minimal:** parking-stall lines and white lane lines disappear on the
  near-white paving.
- **Toy Miniature:** the blur makes the top and bottom of the screen harder to
  read while building.
- **Sharp styles** render four times the screen's pixels, which is sixteen
  times what the current look draws. On the development machine a frame still
  takes about 1.5 ms; a weak integrated GPU will notice it more.
- **A road being demolished** shows its old asphalt colour during the
  animation, and the road-drawing preview colours are the same in every style.

## If one is chosen

The models were made for the pixel look. Whichever direction wins, the next
step is to refine them for it: for example rounder trees and car shapes for
the diorama, simpler roofs and bolder colour blocks for the flat style, or
window detail that reads at full resolution. Unused styles and their shader
branches would then be removed.
