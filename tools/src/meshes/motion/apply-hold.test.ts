import { describe, expect, it } from 'vitest';
import { denseTimes, heldBones } from './apply-hold';

function expectTimes(actual: number[], expected: number[]): void {
  expect(actual.length, `[${actual.join(', ')}]`).toBe(expected.length);
  for (let k = 0; k < expected.length; k++) expect(Math.abs(actual[k]! - expected[k]!), `key ${k} of [${actual.join(', ')}]`).toBeLessThan(1e-12);
}

describe('denseTimes, the held clip keys', () => {
  it('splits a 0.1 s gap into three 1/30 s steps: four keys', () => {
    expectTimes(denseTimes([0, 0.1]), [0, 1 / 30, 2 / 30, 0.1]);
  });

  it('adds no key to a gap of exactly 1/30 s, or less', () => {
    expectTimes(denseTimes([0, 1 / 30]), [0, 1 / 30]);
    expectTimes(denseTimes([0, 0.02]), [0, 0.02]);
  });

  it('does not split a whole number of steps that floating point reads a hair over (the 1e-9 epsilon)', () => {
    // On a 30 fps grid: (0.1 - 2/30) over 1/30 is 1.0000000000000002 steps, and (0.4 - 0.3) over 1/30 is 3.000000000000001.
    expectTimes(denseTimes([2 / 30, 0.1]), [2 / 30, 0.1]);
    expectTimes(denseTimes([0.3, 0.4]), [0.3, 10 / 30, 11 / 30, 0.4]);
  });

  it('splits a gap of 1.5 steps into two equal halves, and each gap of a longer clip on its own', () => {
    expectTimes(denseTimes([0, 0.05]), [0, 0.025, 0.05]);
    expectTimes(denseTimes([0, 0.05, 0.1]), [0, 0.025, 0.05, 0.075, 0.1]);
  });

  it('returns no keys for none, and a single key as it is', () => {
    expect(denseTimes([])).toEqual([]);
    expect(denseTimes([0.4])).toEqual([0.4]);
  });
});

describe('heldBones', () => {
  it('names the seven bones the hold writes for a figure, in solve order', () => {
    expect(heldBones('f1')).toEqual(['f1_spine', 'f1_neck', 'f1_head', 'f1_upperarm_L', 'f1_forearm_L', 'f1_upperarm_R', 'f1_forearm_R']);
  });
});
