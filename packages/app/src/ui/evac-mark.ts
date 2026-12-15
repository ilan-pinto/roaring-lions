/**
 * GH-1946: where the wounded are taken, drawn on the field.
 *
 * A map's `wounded_evac` marker is side 0's drop-off (GH-707 D4), and until now only the sim knew it: a medic
 * carrying a man had nowhere on screen to carry him. The mark reuses the renderer's rally line (`rallyMarks`, no
 * new art, no band of its own) and is ON DEMAND like the rally: only while an own rescuer (a medic, or a carrier
 * of the wounded) is selected, so no captured frame carries one. Presentation only: nothing here is read by the sim.
 */
import type { RallyMarkView } from '@lions/render';

export interface TilePoint {
  x: number;
  y: number;
}

/** The marker's tile pair, as the map file writes it, as the point the sim draws it at (the tile's centre). */
export function evacPoint(markers: Readonly<Record<string, readonly number[] | undefined>>): TilePoint | null {
  const m = markers['wounded_evac'];
  if (m === undefined || m.length < 2) return null;
  return { x: m[0] + 0.5, y: m[1] + 0.5 };
}

/** One line from each selected rescuer to the evac point, or null when there is nothing to say. */
export function evacMarks(evac: TilePoint | null, rescuers: readonly TilePoint[]): RallyMarkView[] | null {
  if (evac === null || rescuers.length === 0) return null;
  return rescuers.map((from) => ({ from, to: evac }));
}
