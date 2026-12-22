/**
 * GH-3063: when Qarn Hadid I opens, the player's own units see at least three of the "four people stopped on the pass road" its briefing
 * names, as they did before the fog followed the ground (GH-3054), and none of them sees the rocket battery the player is asked to find.
 *
 * The oracle is the sim's own answer, `Sim.canObserve`, which is what the fog draws.
 */
import { describe, expect, it } from 'vitest';
import { missionWorld } from './mission-harness';

describe('Qarn Hadid I opens with the people on the pass road in sight', () => {
  const { sim } = missionWorld('qarn_hadid_1_recon', {});
  const st = sim.state;
  const ids = Array.from({ length: sim.entityCount }, (_, i) => i);
  const seen = (i: number): boolean => ids.some((u) => st.side[u] === 0 && sim.canObserve(u, st.posX[i], st.posY[i]));

  it('four people stand on the road, and at least three are in sight at tick 0', () => {
    const people = ids.filter((i) => st.side[i] === 2);
    expect(people).toHaveLength(4);
    expect(people.filter(seen).length).toBeGreaterThanOrEqual(3);
  });

  it('and the battery in the hollow is not: finding it is an objective', () => {
    const battery = ids.filter((i) => sim.unitTypes[st.typeIdx[i]].id === 'rocket_battery');
    expect(battery).toHaveLength(1);
    expect(battery.filter(seen)).toEqual([]);
  });
});
