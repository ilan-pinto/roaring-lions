// GH-1360 S5b: the plan sweep's pinned lost-seed sets (sweep-rate-bound.ts). Every seed is a literal read off the sweep on the S5b head over origin/dev of 15 Dec 2026. The sweep is
// deterministic, so the pin is a SET of seeds, not a count: a different lost seed is a different fight and goes red. The "one notch tighter" cases are the proof that each pin is
// the measured one and not a loose ceiling: the same measured seeds fail against it.
import { describe, expect, it } from 'vitest';
import { SWEEP_PINNED_MISSES, sweepVerdict } from './sweep-rate-bound';

/** The sweep's seeds: 424242 and 1 to 29, thirty deep. */
const SEEDS: readonly number[] = [424242, ...Array.from({ length: 29 }, (_, i) => i + 1)];

/** The pinned 30-seed sweep on the S5b head: label -> seeds not won. GH-3113 (24 Dec 2026, the Aid Post's admit radius): jurf_nadi_3 now wins seed 8, {5, 8} -> {5},
 *  read on the dev tip 90c57af4e. */
const MEASURED: Readonly<Record<string, readonly number[]>> = {
  jurf_nadi_3_clearance: [5],
  mina_sahil_1_buildup: [9],
};

describe('the plan sweep pins the lost seeds of two plans, and holds every other plan to every seed', () => {
  it('the table is exactly the two missions, with the measured seeds as literals', () => {
    expect(Object.fromEntries(Object.entries(SWEEP_PINNED_MISSES).map(([k, v]) => [k, [...v]]))).toEqual({
      jurf_nadi_3_clearance: [5],
      mina_sahil_1_buildup: [9],
    });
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

  it('jurf_nadi_3 losing seed 8 again (pinned until GH-3113) is red, naming it', () => {
    const v = sweepVerdict('jurf_nadi_3_clearance', [5, 8], SEEDS);
    expect(v.ok).toBe(false);
    expect(v.failure).toContain('{8}');
    expect(v.failure).toContain('not in its pinned set');
  });

  it('a shallower sweep judges only the pinned seeds it played: seed 9 is not in an 8-seed sweep, so mina_sahil_1 losing nothing there passes', () => {
    const eight = SEEDS.slice(0, 8); // 424242 and 1 to 7
    expect(sweepVerdict('mina_sahil_1_buildup', [], eight)).toEqual({ ok: true });
    expect(sweepVerdict('mina_sahil_1_buildup', [3], eight).ok).toBe(false);
  });

  it('a sweep 30 deep over OTHER seeds never calls a pin stale for a seed it did not play (seeds 100 to 129 hold none of the pinned seeds)', () => {
    const other = Array.from({ length: 30 }, (_, i) => 100 + i);
    for (const label of Object.keys(MEASURED)) expect(sweepVerdict(label, [], other), label).toEqual({ ok: true });
  });

  it('a plan outside the table is held to every seed, as before (the four plans the first reading pinned among them)', () => {
    expect(sweepVerdict('beit_sahwan_2_foothold', [], SEEDS)).toEqual({ ok: true });
    for (const label of ['beit_sahwan_2_foothold', 'bir_tarsha_2_foothold', 'bir_tarsha_4_clearance', 'mina_sahil_3_clearance']) {
      const v = sweepVerdict(label, [16], SEEDS);
      expect(v.ok, label).toBe(false);
      expect(v.failure).toBe(`${label}: FAILED — the plan does not win on every seed`);
    }
  });

  it('an inherited name is not a pin (Object.hasOwn, not `in`)', () => {
    expect(sweepVerdict('toString', [16], SEEDS).ok).toBe(false);
    expect(sweepVerdict('constructor', [16], SEEDS).ok).toBe(false);
  });
});
