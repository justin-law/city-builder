/*
 * How far out the map may be zoomed with a building tool in hand. Past this the build tools are put away (the tool
 * in hand comes back on zooming in again), so a whole district of roads or zoning can't be swept across the map
 * from so far out that it is barely seen. One number, for every view of the map that zooms (Tools, the shared
 * world's shell, and any map that zooms further out than the city's own).
 */

/** The furthest zoom (the view's half height, in metres: render/view.ts `zoom`) that a building tool works at. */
export const BUILD_ZOOM_MAX = 2700;

/** Can the build tools be used at this zoom? */
export const canBuildAt = (zoom: number): boolean => zoom <= BUILD_ZOOM_MAX;

/** What a player is told when the build tools have been put away, or one is picked up from too far out. */
export const BUILD_FAR_TEXT = 'Zoom in to build';
