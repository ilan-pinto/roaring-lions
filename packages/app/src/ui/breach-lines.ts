// GH-3300: the two breach lines read off the sim as it ticks (the lead's ruling of 23 Dec 2026). Read-only: no DOM, and
// nothing here writes to the sim.
//
// "coming out the far side": the men thrown out are the enemy's, so it is said only where this screen's own fog shows
// one of them. A line about men nobody can see would tell the player where they went.
//
// "breach interrupted": a team of this screen's whose clock was running has lost it and still holds the order.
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

export interface BreachClocks {
  readonly entityCount: number;
  readonly state: {
    readonly side: ArrayLike<number>;
    readonly demoTarget: ArrayLike<number>;
    readonly posX: ArrayLike<number>;
    readonly posY: ArrayLike<number>;
  };
  breachOrderOf(id: number): number;
}

/**
 * Call once after every sim tick, quiet or not: it returns how many of `viewer`'s breaches were interrupted on that tick.
 * One is interrupted when its clock ran on a building last tick, is stopped now, and `breachOrderOf` still names that
 * building. So a halt, another order, a rout, a death and the charge firing say nothing, and a team held down says it
 * once: it is not counted again until its clock has run again.
 *
 * Nor is a team that is no longer where its clock started: the sim keeps the order but never walks it back (a field work
 * staked under it, a carrier it was working from driving off), so it does not start again.
 */
export function createBreachWatch(world: BreachClocks, viewer: number): () => number {
  /** Unit id to the building its breach clock was running on at the last call, and where it stood when it started. */
  const running = new Map<number, { on: number; x: number; y: number }>();
  return () => {
    let cut = 0;
    for (let id = 0; id < world.entityCount; id++) {
      if (!isOwnSide(world.state.side[id], viewer)) continue;
      // `demoTarget` is the building a clock is running on, -1 when none is. Automatic demolition runs one too.
      const on = world.state.demoTarget[id];
      const order = world.breachOrderOf(id);
      const was = running.get(id);
      const x = world.state.posX[id];
      const y = world.state.posY[id];
      if (on < 0 && was !== undefined && was.on === order && was.x === x && was.y === y) cut++;
      if (on < 0 || order !== on) running.delete(id);
      else if (was?.on !== on) running.set(id, { on, x, y });
    }
    return cut;
  };
}
