/**
 * GH-3063 (the lead, 22 Dec 2026: "Yes, show the wells"): when Umm Zeitoun I opens, one of the player's own units sees each of the three
 * people at the wells the briefing talks about. The fog follows the ground (GH-3054) and the force starts behind the rim, so without the
 * rifle squad on the rim nobody sees into the basin and the wells open dark.
 *
 * The oracle is the sim's own answer, `Sim.canObserve`, which is what the fog draws.
 */
import { describe, expect, it } from 'vitest';
import { missionWorld } from './mission-harness';

describe('Umm Zeitoun I opens with the wells in sight', () => {
  const { sim } = missionWorld('umm_zeitoun_1_recon', {});
  const st = sim.state;
  const own: number[] = [];
  const people: number[] = [];
  for (let i = 0; i < sim.entityCount; i++) (st.side[i] === 0 ? own : st.side[i] === 2 ? people : []).push(i);

  it('three people stand at the wells, and a unit of the player sees each of them at tick 0', () => {
    expect(people).toHaveLength(3);
    for (const p of people) expect(own.filter((u) => sim.canObserve(u, st.posX[p], st.posY[p])).length, `person ${p}`).toBeGreaterThan(0);
  });
});
