// GH-3300: the breach's one line read off the tick's events (the lead's ruling of 23 Dec 2026). The men thrown out are
// the enemy's, so it is said only where this screen's own fog shows one of them: a line about men nobody can see would
// tell the player where they went. Pure and read-only: no DOM, no sim.
//
// The ruling's other line, "breach interrupted — the team starts again", is not here. The sim drops a breach's clock
// both when the order survives (a pinned or shoved team) and when it ends (a new order, a rout), and publishes neither
// the order nor its mode.
import { isOwnSide } from '@lions/render';
import type { SimEvent } from '@lions/sim';

/** The narrow slice of the world the line needs, so a test can describe a screen instead of building one. */
export interface BreachSight {
  /** The side this screen commands. */
  readonly viewer: number;
  side(id: number): number;
  pos(id: number): { x: number; y: number };
  isVisible(x: number, y: number): boolean;
}

/** How many of one tick's breaches put at least one enemy out where this screen can see him. Whose breach it was needs no
 *  asking: the other side's throws out this side's own men, and those are not "they". */
export function breachesSeenEmptied(events: readonly SimEvent[], sight: BreachSight): number {
  let n = 0;
  for (const e of events) {
    if (e.kind !== 'structureBreached') continue;
    const seen = events.some((o) => {
      if (o.kind !== 'garrison' || o.entered || o.structure !== e.structure) return false;
      if (isOwnSide(sight.side(o.entity), sight.viewer)) return false;
      const at = sight.pos(o.entity);
      return sight.isVisible(at.x, at.y);
    });
    if (seen) n++;
  }
  return n;
}
