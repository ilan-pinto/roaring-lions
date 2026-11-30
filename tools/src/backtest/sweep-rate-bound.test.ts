// GH-1360 S5b: the plan sweep's rate bounds (sweep-rate-bound.ts). Every number is a literal read off the sweep on the S5b head; the "one notch
// tighter" cases are the proof that each bound is the measured one and not a loose ceiling: the same measured counts fail against it.
import { describe, expect, it } from 'vitest';
import { GATE_LATE_ALLOWANCE, SWEEP_MISS_ALLOWANCE, gateVerdict, sweepVerdict } from './sweep-rate-bound';

/** The pinned 30-seed sweep on the S5b head: label -> seeds not won. */
const MEASURED_MISSES: Readonly<Record<string, number>> = {
  bir_tarsha_2_foothold: 1, // seed 16
  bir_tarsha_4_clearance: 1, // seed 23
  jurf_nadi_3_clearance: 2, // seeds 5, 8
  mina_sahil_3_clearance: 1, // seed 20
};

describe('the plan sweep holds four plans to a miss allowance, and every other plan to every seed', () => {
  it('the table is exactly the four missions, with the measured allowances as literals', () => {
    expect({ ...SWEEP_MISS_ALLOWANCE }).toEqual({ bir_tarsha_2_foothold: 1, bir_tarsha_4_clearance: 1, jurf_nadi_3_clearance: 2, mina_sahil_3_clearance: 1 });
    expect({ ...GATE_LATE_ALLOWANCE }).toEqual({ apc_kipod: 1 });
  });

  it.each(Object.entries(MEASURED_MISSES))('%s: the measured %i miss(es) of 30 pass', (label, misses) => {
    expect(sweepVerdict(label, misses, 30)).toEqual({ ok: true });
  });

  it.each(Object.entries(MEASURED_MISSES))('%s: one notch tighter (an allowance one lower) FAILS on the measured count', (label, misses) => {
    const tighter = { ...SWEEP_MISS_ALLOWANCE, [label]: misses - 1 };
    const v = sweepVerdict(label, misses, 30, tighter);
    expect(v.ok).toBe(false);
    expect(v.failure).toContain(label);
  });

  it.each(Object.entries(MEASURED_MISSES))('%s: one more miss than measured is red, naming the allowance', (label, misses) => {
    const v = sweepVerdict(label, misses + 1, 30);
    expect(v.ok).toBe(false);
    expect(v.failure).toContain(`its allowance is ${misses}`);
  });

  it.each(Object.entries(MEASURED_MISSES))('%s: a clean sweep is a STALE allowance, red, naming the entry to delete (judged only on a sweep 30 deep)', (label) => {
    const v = sweepVerdict(label, 0, 30);
    expect(v.ok).toBe(false);
    expect(v.failure).toContain('stale allowance');
    expect(sweepVerdict(label, 0, 12)).toEqual({ ok: true }); // a shallower sweep is not judged stale
  });

  it('a plan outside the table is held to every seed, as before', () => {
    expect(sweepVerdict('beit_sahwan_2_foothold', 0, 30)).toEqual({ ok: true });
    const v = sweepVerdict('beit_sahwan_2_foothold', 1, 30);
    expect(v.ok).toBe(false);
    expect(v.failure).toBe('beit_sahwan_2_foothold: FAILED — the plan does not win on every seed');
  });

  it('an inherited name is not an allowance (Object.hasOwn, not `in`)', () => {
    expect(sweepVerdict('toString', 1, 30).ok).toBe(false);
    expect(sweepVerdict('constructor', 1, 30).ok).toBe(false);
  });
});

describe('the apc_kipod gate may open one mission late on one seed, and no other gate may', () => {
  it('29 of 30 on time passes; 28 fails; 30 is stale', () => {
    expect(gateVerdict('apc_kipod', 29, 30, 30)).toEqual({ ok: true });
    expect(gateVerdict('apc_kipod', 28, 30, 30).ok).toBe(false);
    const stale = gateVerdict('apc_kipod', 30, 30, 30);
    expect(stale.ok).toBe(false);
    expect(stale.failure).toContain('stale allowance');
  });

  it('one notch tighter fails on the measured 29 of 30', () => {
    const v = gateVerdict('apc_kipod', 29, 30, 30, { apc_kipod: 0 });
    expect(v.ok).toBe(false);
    expect(v.failure).toBe('gate apc_kipod: FAILED — does not open where it is pinned on every seed');
  });

  it('a gate that opens EARLY on a seed (not closed one mission before) is red whatever the allowance', () => {
    expect(gateVerdict('apc_kipod', 29, 29, 30).ok).toBe(false);
  });

  it('every other gate must open on time on every seed', () => {
    expect(gateVerdict('scout_shachaf', 30, 30, 30)).toEqual({ ok: true });
    expect(gateVerdict('scout_shachaf', 29, 30, 30).ok).toBe(false);
  });
});
