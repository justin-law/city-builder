/*
 * The map view that goes with the tool in hand: taking up a transit tool shows the Transit view, a power plant
 * the Utilities view, a school or a hospital or a park its Service reach view, the Zone tool the Zones view, and so on. Putting the tool down puts back whatever view was
 * showing before. A view picked by hand while a tool is out is the player's: it stays when the tool goes.
 */

import type { ToolId } from '../input/tools';
import { isParking, isUtility, type BuildingKind } from '../world/buildings';
import { isRanged } from '../world/serviceCoverage';
import type { MapView } from './towns';

const HOMES = new Set<string>(['subdivide', 'house', 'rowhouse', 'walkup', 'apartments']);

/** The view for a tool (null: none in particular). `editingRoute`: the Transit tray is open on one of the lines. */
export function viewForTool(tool: ToolId, editingRoute = false): MapView | null {
  switch (tool) {
    case 'inspect': return editingRoute ? 'transit' : null;
    case 'road': case 'addLane': case 'removeLane': case 'oneWay': case 'move': case 'interchange': case 'connect':
    case 'roundabout': case 'bigRoundabout': return 'traffic';
    case 'zone': case 'district': return 'zones';
    case 'busRoute': case 'tramRoute': case 'metroLine': case 'railLine': case 'stopAdd': case 'stopRemove': return 'transit';
    case 'fill': case 'dig': case 'raise': case 'lower': case 'flatten': case 'smooth': case 'plant': case 'claim': case 'bulldoze': return null;
  }
  // (anything homes count by how near it is, a school, a hospital, a park, shops: that service's reach, see reachView.ts)
  if (isRanged(tool)) return 'reach';
  if (HOMES.has(tool)) return 'desire';
  if (isUtility(tool as BuildingKind)) return 'utilities';
  if (isParking(tool as BuildingKind)) return 'parking';
  return null;
}

/** Which view to show as the tool changes, and the one to go back to. */
export class ToolViews {
  /** The view the last tool asked for. */
  private want: MapView | null = null;
  /** The view showing before a tool's view took over (null: no tool's view is showing). */
  private before: MapView | null = null;

  /**
   * The tool in hand (or its view) is now `want`, with `current` showing: the view to switch to, or null to leave it.
   * `fresh`: a build tool has just been taken up and views turn off by themselves (layerReset.ts). A view picked by
   * hand goes now, unless it is the tool's own, and the plain map is what comes back when the tool is put down.
   */
  tool(want: MapView | null, current: MapView, fresh = false): MapView | null {
    if (fresh && (this.before !== null || current !== 'none')) {
      this.want = want;
      this.before = want ? 'none' : null;
      const to = want ?? 'none';
      return to === current ? null : to;
    }
    if (want === this.want) return null; // (the same tool, or another with the same view: nothing to do)
    this.want = want;
    if (want) {
      if (this.before === null) this.before = current;
      return want === current ? null : want;
    }
    const back = this.before;
    this.before = null;
    return back === null || back === current ? null : back;
  }

  /** The player picked a view: it stays, whatever the tool does next. */
  picked(): void {
    this.before = null;
  }

  /** Is `current` the view of the tool in hand (left alone by the idle and Esc resets)? */
  owns(current: MapView): boolean {
    return this.want !== null && this.want === current;
  }
}
