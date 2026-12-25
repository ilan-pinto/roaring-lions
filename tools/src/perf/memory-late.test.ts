import { describe, expect, it } from 'vitest';
import { lateProblem, type LateReport } from './memory-late';

const ok: LateReport = { vehicles: ['jeep'], infantry: ['rifles'], fell: ['wall'], ruins: ['wall'], aircraft: ['barrage', 'strike'], unseen: [], missing: [], wrecksReady: true };

describe('GH-3173: a late reading that is not one is refused', () => {
  it('takes a whole report', () => expect(lateProblem(ok)).toBeNull());
  it('takes a mission on foot', () => expect(lateProblem({ ...ok, vehicles: [] })).toBeNull());
  it.each([
    [{ vehicles: [], infantry: [] }, /no unit type/],
    [{ fell: [] }, /no building fell/],
    [{ ruins: [] }, /no ruin/],
    [{ wrecksReady: false }, /failed to load/],
    [{ aircraft: ['barrage'] }, /only 1 of the two/],
    [{ unseen: ['camp ruin: map'] }, /1 picture.*camp ruin: map/],
    [{ missing: ['jeep: normalMap'] }, /1 picture.*jeep: normalMap/],
  ])('%o', (over, why) => expect(lateProblem({ ...ok, ...over })).toMatch(why));
});
