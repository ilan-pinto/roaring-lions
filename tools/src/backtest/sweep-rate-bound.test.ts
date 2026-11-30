// GH-1360 S5b: the plan sweep's pinned lost-seed sets (sweep-rate-bound.ts). Every seed is a literal read off the sweep on the S5b head. The sweep is deterministic, so the pin
// is a SET of seeds, not a count: a different lost seed is a different fight and goes red. The "one notch tighter" cases are the proof that each pin is the measured one and not
// a loose ceiling: the same measured seeds fail against it.
import { describe, expect, it } from 'vitest';
import { GATE_PINNED_LATE, SWEEP_PINNED_MISSES, gateVerdict, sweepVerdict } from './sweep-rate-bound';

/** The sweep's seeds: 424242 and 1 to 29, thirty deep. */
const SEEDS: readonly number[] = [424242, ...Array.from({ length: 29 }, (_, i) => i + 1)];

/** The pinned 30-seed sweep on the S5b head: label -> seeds not won. */
const MEASURED: Readonly<Record<string, readonly number[]>> = {
  bir_tarsha_2_foothold: [16],
  bir_tarsha_4_clearance: [23],
  jurf_nadi_3_clearance: [5, 8],
  mina_sahil_3_clearance: [20],
};

describe('the plan sweep pins the lost seeds of four plans, and holds every other plan to every seed', () => {
  it('the tables are exactly the four missions and the one gate, with the measured seeds as literals', () => {
    expect(Object.fromEntries(Object.entries(SWEEP_PINNED_MISSES).map(([k, v]) => [k, [...v]]))).toEqual({
      bir_tarsha_2_foothold: [16],
      bir_tarsha_4_clearance: [23],
      jurf_nadi_3_clearance: [5, 8],
      mina_sahil_3_clearance: [20],
    });
    expect(Object.fromEntries(Object.entries(GATE_PINNED_LATE).map(([k, v]) => [k, [...v]]))).toEqual({ apc_kipod: [16] });
  });

  it.each(Object.entries(MEASURED))('%s: the measured lost seeds %j pass', (label, seeds) => {
    expect(sweepVerdict(label, seeds, SEEDS)).toEqual({ ok: true });
  });

  it.each(Object.entries(MEASURED))('%s: one notch tighter (a pinned seed removed) FAILS on the measured seeds', (label, seeds) => {
    const tighter = { ...SWEEP_PINNED_MISSES, [label]: seeds.slice(1) };
    const v = sweepVerdict(label, seeds, SEEDS, tighter);
    expect(v.ok).toBe(false);
  });

  it.each(Object.entries(MEASURED))('%s: a DIFFERENT lost seed is red even with the count unchanged, naming the seed', (label, seeds) => {
    const other = [...seeds.slice(1), 27]; // same number of misses, one of them a seed the plan is not pinned to lose
    const v = sweepVerdict(label, other, SEEDS);
    expect(v.ok).toBe(false);
    expect(v.failure).toContain('{27}');
    expect(v.failure).toContain('not in its pinned set');
  });

  it.each(Object.entries(MEASURED))('%s: the pinned seeds plus one more is red', (label, seeds) => {
    const v = sweepVerdict(label, [...seeds, 27], SEEDS);
    expect(v.ok).toBe(false);
    expect(v.failure).toContain('{27}');
  });

  it.each(Object.entries(MEASURED))('%s: a clean sweep is a STALE pin, red, naming the seeds (judged only on a sweep 30 deep)', (label, seeds) => {
    const v = sweepVerdict(label, [], SEEDS);
    expect(v.ok).toBe(false);
    expect(v.failure).toContain('stale pin');
    expect(v.failure).toContain(`{${seeds.join(', ')}}`);
    expect(sweepVerdict(label, [], SEEDS.slice(0, 12))).toEqual({ ok: true }); // a shallower sweep is not judged stale
  });

  it('jurf_nadi_3 losing only one of its two pinned seeds is stale for the other', () => {
    const v = sweepVerdict('jurf_nadi_3_clearance', [5], SEEDS);
    expect(v.ok).toBe(false);
    expect(v.failure).toContain('{8}');
  });

  it('a shallower sweep judges only the pinned seeds it played: seed 23 is not in a 12-seed sweep, so bir_tarsha_4 losing nothing there passes', () => {
    expect(sweepVerdict('bir_tarsha_4_clearance', [], SEEDS.slice(0, 12))).toEqual({ ok: true });
    expect(sweepVerdict('bir_tarsha_4_clearance', [9], SEEDS.slice(0, 12)).ok).toBe(false);
  });

  it('a sweep 30 deep over OTHER seeds never calls a pin stale for a seed it did not play (seeds 100 to 129 hold none of the pinned seeds)', () => {
    const other = Array.from({ length: 30 }, (_, i) => 100 + i);
    for (const label of Object.keys(MEASURED)) expect(sweepVerdict(label, [], other), label).toEqual({ ok: true });
    expect(gateVerdict('apc_kipod', [], 30, other)).toEqual({ ok: true });
  });

  it('a plan outside the table is held to every seed, as before', () => {
    expect(sweepVerdict('beit_sahwan_2_foothold', [], SEEDS)).toEqual({ ok: true });
    const v = sweepVerdict('beit_sahwan_2_foothold', [16], SEEDS);
    expect(v.ok).toBe(false);
    expect(v.failure).toBe('beit_sahwan_2_foothold: FAILED — the plan does not win on every seed');
  });

  it('an inherited name is not a pin (Object.hasOwn, not `in`)', () => {
    expect(sweepVerdict('toString', [16], SEEDS).ok).toBe(false);
    expect(sweepVerdict('constructor', [16], SEEDS).ok).toBe(false);
  });
});

describe('the apc_kipod gate opens one mission late on seed 16 and on no other seed, and no other gate may be late', () => {
  it('late on {16} passes; late on {17} fails; late on {16, 17} fails; late on nothing is stale', () => {
    expect(gateVerdict('apc_kipod', [16], 30, SEEDS)).toEqual({ ok: true });
    const other = gateVerdict('apc_kipod', [17], 30, SEEDS);
    expect(other.ok).toBe(false);
    expect(other.failure).toContain('{17}');
    expect(gateVerdict('apc_kipod', [16, 17], 30, SEEDS).ok).toBe(false);
    const stale = gateVerdict('apc_kipod', [], 30, SEEDS);
    expect(stale.ok).toBe(false);
    expect(stale.failure).toContain('stale pin');
    expect(stale.failure).toContain('{16}');
  });

  it('one notch tighter (no pinned seed) fails on the measured late seed', () => {
    const v = gateVerdict('apc_kipod', [16], 30, SEEDS, { apc_kipod: [] });
    expect(v.ok).toBe(false);
    expect(v.failure).toBe('gate apc_kipod: FAILED — does not open where it is pinned on every seed');
  });

  it('a gate that is not closed one mission earlier on every seed is red whatever is pinned', () => {
    expect(gateVerdict('apc_kipod', [16], 29, SEEDS).ok).toBe(false);
  });

  it('every other gate must open on time on every seed', () => {
    expect(gateVerdict('scout_shachaf', [], 30, SEEDS)).toEqual({ ok: true });
    expect(gateVerdict('scout_shachaf', [16], 30, SEEDS).ok).toBe(false);
  });

  it('a shallower sweep never calls the pin stale', () => {
    expect(gateVerdict('apc_kipod', [], 12, SEEDS.slice(0, 12))).toEqual({ ok: true });
  });
});
