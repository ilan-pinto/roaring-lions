// GH-1907: Bir Tarsha III's two authored `atgm_cell` placements carry `stance: { kind: "breach" }`, the order that cuts the six neutral
// walls round their posts on purpose. Until the breach rule was held to units with a goal, an unordered cell cut exactly these walls
// from tick 13 by accident, and the mission's plan (and the people it must bring out) were built through the openings. The ruling of
// the lead (30 Nov 2026): keep the openings, and say so in the data.
import { describe, expect, it } from 'vitest';
import { missionWorld } from './mission-harness';

/** The six panels, as tile coordinates (literals read off the map: the west cell's three and the east cell's three). */
const WALLS: readonly (readonly [number, number])[] = [
  [31, 17],
  [34, 17],
  [35, 17],
  [41, 21],
  [44, 21],
  [45, 21],
];

describe('bir_tarsha_3_clearance: the enemy cuts its own six walls on purpose (GH-1907)', () => {
  it('the six panels stand at tick 0, and every one is down within 1,000 ticks, with nobody ordered', () => {
    const w = missionWorld('bir_tarsha_3_clearance', {});
    for (const [x, y] of WALLS) expect(w.sim.structureAt(x, y), `(${x},${y}) stands at tick 0`).toBeGreaterThanOrEqual(0);
    for (let t = 0; t < 1000; t++) w.runtime.step(w.sim.tick());
    for (const [x, y] of WALLS) expect(w.sim.structureAt(x, y), `(${x},${y}) is down`).toBe(-1);
  });

  it('the first panel falls inside the first second and a half, as it did when the cut was an accident (tick 13)', () => {
    const w = missionWorld('bir_tarsha_3_clearance', {});
    let first = -1;
    for (let t = 0; t < 40 && first < 0; t++) {
      const events = w.sim.tick();
      if (first < 0 && events.some((e) => e.kind === 'structureDestroyed')) first = t;
      w.runtime.step(events);
    }
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(30);
  });
});
