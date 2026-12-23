// GH-1761 (lead, 25 Nov 2026): the posture ladder's report-only cells. Every cell below is a LITERAL, never read back
// from `POSTURE_REPORT_ONLY`, except the stale sweep, which must cover every entry the list holds.
import { describe, expect, it } from 'vitest';
import { missions } from '@lions/data/content';
import { judgedCell, LADDER_VARIANTS, POSTURE_REPORT_ONLY, postureVerdict, unjudgedExemptions, type LadderCheck } from './posture-ladder';

const FAIL = (plan: string, variant: string) => `${plan} [${variant}]: FAILED — the plan does not win on every ${variant} seed`;
const cell = (plan: string, variant: string, check: LadderCheck, failure: string | undefined, seeds = 30) => ({ plan, variant, check, failure, seeds });

describe('report-only posture cells (GH-1761)', () => {
  it('an exempt failure is printed, marked report-only (GH-1761), and is not red', () => {
    const v = postureVerdict(cell('jurf_nadi_3_clearance', 'easier', 'all-seeds', FAIL('jurf_nadi_3_clearance', 'easier')));
    expect(v.red).toBe(false);
    expect(v.line).toMatch(/^jurf_nadi_3_clearance \[easier\]: FAILED — .* -- report-only \(GH-1761/);
    const m = postureVerdict(cell('jurf_nadi_3_clearance', 'easier+relief', 'monotone', 'jurf_nadi_3_clearance [easier+relief]: FAILED — win rate is not monotone'));
    expect(m.red).toBe(false);
    expect(m.line).toMatch(/report-only \(GH-1761/);
  });

  it('a non-exempt failure still fails: an unlisted plan, a listed plan at another reading, a listed reading at the other check', () => {
    for (const c of [
      cell('beit_sahwan_2_foothold', 'harder', 'all-seeds', FAIL('beit_sahwan_2_foothold', 'harder')),
      cell('wadi_halam_1_fords', 'easier', 'all-seeds', FAIL('wadi_halam_1_fords', 'easier')),
      cell('jurf_nadi_4_subterranean', 'easier+relief', 'all-seeds', FAIL('jurf_nadi_4_subterranean', 'easier+relief')),
      cell('mina_sahil_3_clearance', 'harder', 'monotone', 'mina_sahil_3_clearance [harder]: FAILED — win rate is not monotone'),
      cell('jurf_nadi_3_clearance', 'harder', 'monotone', 'jurf_nadi_3_clearance [harder]: FAILED — win rate is not monotone'),
    ]) {
      const v = postureVerdict(c);
      expect(v.red, `${c.plan} [${c.variant}] ${c.check}`).toBe(true);
      expect(v.line).toBe(c.failure);
    }
    // And a passing cell nobody listed is silent.
    expect(postureVerdict(cell('beit_sahwan_2_foothold', 'harder', 'all-seeds', undefined))).toEqual({ red: false });
  });

  it('a stale exemption fails: every entry, passing at its measured depth, is red and says so', () => {
    expect(POSTURE_REPORT_ONLY.length).toBeGreaterThan(0);
    for (const e of POSTURE_REPORT_ONLY) {
      const v = postureVerdict(cell(e.plan, e.variant, e.check, undefined, e.seeds));
      expect(v.red, `${e.plan} [${e.variant}] ${e.check}`).toBe(true);
      expect(v.line).toMatch(/FAILED — stale exemption: .*delete its entry .*GH-(1761|1360)/);
    }
    // A literal one too, so the sweep above cannot pass on a list it rewrote.
    expect(postureVerdict(cell('wadi_halam_1_fords', 'harder', 'all-seeds', undefined, 30)).red).toBe(true);
  });

  it('below its measured depth a passing exempt cell is reported, not judged stale (CI plays 8 posture seeds)', () => {
    const v = postureVerdict(cell('wadi_halam_1_fords', 'harder', 'all-seeds', undefined, 8));
    expect(v.red).toBe(false);
    expect(v.line).toMatch(/passes on 8 seeds; .* judged at 30 \(report only\)/);
  });

  // GH-1360 S5b (VEHICLE_TO_INFANTRY_GAP 1 -> 2), re-read on origin/dev of 15 Dec 2026: six cells, literals, judged at the CI ladder's 8 seeds; four remain. `mina_sahil_1_buildup` loses a
  // pinned Standard seed (29/30 against the ladder's 8/8 at Easier and Harder); `bir_tarsha_3_clearance` loses one Easier seed while Standard wins 30/30. `beit_sahwan_4_subterranean`'s two
  // Easier cells went with GH-2829 (GH-7 S6), whose plan wins all 8 Easier seeds: they are red again on a failure, below.
  const S5B_CELLS: readonly (readonly [string, string, 'monotone' | 'all-seeds', string])[] = [
    ['mina_sahil_1_buildup', 'easier', 'monotone', 'win rate is not monotone: Easier 8/8, Standard 29/30, Harder 8/8'],
    ['mina_sahil_1_buildup', 'easier+relief', 'monotone', 'win rate is not monotone: Easier 8/8, Standard 29/30, Harder 8/8'],
    ['bir_tarsha_3_clearance', 'easier', 'all-seeds', 'the plan does not win on every easier seed'],
    ['bir_tarsha_3_clearance', 'easier', 'monotone', 'win rate is not monotone: Easier 7/8, Standard 30/30, Harder 8/8'],
  ];
  it('GH-1360 S5b: the four cells the re-read adds are report-only, naming GH-1360 and that the lead has yet to rule on them', () => {
    for (const [plan, variant, check, why] of S5B_CELLS) {
      const v = postureVerdict(cell(plan, variant, check, `${plan} [${variant}]: FAILED — ${why}`, 8));
      expect(v.red, `${plan} [${variant}] ${check}`).toBe(false);
      expect(v.line).toContain('report-only (GH-1360');
      expect(v.line).toContain('pending the lead');
    }
  });
  it('GH-1360 S5b: their neighbours stay red (the other reading, the other check, another plan, and the five cells of the first reading), and a pass at 8 seeds is judged stale', () => {
    for (const [plan, variant, check] of [
      ['mina_sahil_1_buildup', 'harder', 'monotone'],
      ['mina_sahil_1_buildup', 'easier', 'all-seeds'],
      ['bir_tarsha_3_clearance', 'harder', 'all-seeds'],
      ['bir_tarsha_3_clearance', 'easier+relief', 'all-seeds'],
      ['beit_sahwan_4_subterranean', 'easier+relief', 'monotone'],
      // GH-2829 (GH-7 S6): the pilot's two Easier cells, parked by S5b, are gone with their entries
      ['beit_sahwan_4_subterranean', 'easier', 'all-seeds'],
      ['beit_sahwan_4_subterranean', 'easier', 'monotone'],
      // the first reading's cells: they pass on today's dev, so their entries are gone and a failure there is red again
      ['bir_tarsha_2_foothold', 'easier', 'monotone'],
      ['bir_tarsha_4_clearance', 'easier', 'monotone'],
      ['mina_sahil_3_clearance', 'easier+relief', 'monotone'],
      ['jurf_nadi_2_foothold', 'harder', 'all-seeds'],
    ] as const) {
      const f = `${plan} [${variant}]: FAILED — x`;
      expect(postureVerdict(cell(plan, variant, check, f, 8)).red, `${plan} [${variant}] ${check}`).toBe(true);
    }
    for (const [plan, variant, check] of S5B_CELLS) {
      const v = postureVerdict(cell(plan, variant, check, undefined, 8));
      expect(v.red, `${plan} [${variant}] ${check}: a pass at its measured depth`).toBe(true);
      expect(v.line).toMatch(/stale exemption/);
    }
  });
  // GH-3091: Mina Sahil III at Harder wins all 30 seeds on dev (23 Dec 2026; the nightly called its entry stale), so the entry is gone. Both halves are red with the entry put
  // back: a pass at 30 seeds is then a stale exemption, and a failure is then report-only.
  it('GH-3091: mina_sahil_3_clearance [harder] all-seeds has no entry: a pass at 30 seeds is silent, and a failure there is red', () => {
    expect(postureVerdict(cell('mina_sahil_3_clearance', 'harder', 'all-seeds', undefined, 30))).toEqual({ red: false });
    const f = FAIL('mina_sahil_3_clearance', 'harder');
    expect(postureVerdict(cell('mina_sahil_3_clearance', 'harder', 'all-seeds', f, 30))).toEqual({ red: true, line: f });
  });
  // GH-3091: Bir Tarsha IV at Easier with the relief wins all 30 seeds on dev (23 Dec 2026; seed 23, the recorded miss, in 2.7 min), and so do Easier, Standard and Harder, so
  // both of its entries are gone. Each half is red with its entry put back.
  it('GH-3091: bir_tarsha_4_clearance [easier+relief] has no entry at either check: a pass at 30 seeds is silent, and a failure there is red', () => {
    for (const check of ['all-seeds', 'monotone'] as const) {
      expect(postureVerdict(cell('bir_tarsha_4_clearance', 'easier+relief', check, undefined, 30)), check).toEqual({ red: false });
      const f = `bir_tarsha_4_clearance [easier+relief]: FAILED — ${check}`;
      expect(postureVerdict(cell('bir_tarsha_4_clearance', 'easier+relief', check, f, 30)), check).toEqual({ red: true, line: f });
    }
  });
  it('GH-1360 S5b: wadi_halam_1_fords [harder] keeps its entry and records the S5b head\'s 8-seed reading beside the nightly\'s', () => {
    const e = POSTURE_REPORT_ONLY.find((x) => x.plan === 'wadi_halam_1_fords' && x.variant === 'harder' && x.check === 'all-seeds');
    expect(e?.measured).toBe('29/30, missed 18 (defeat); S5b head at 8 seeds 7/8, missed 7 (defeat)');
  });

  it('an entry the ladder never judged is a stale exemption; with every cell judged there is none', () => {
    const all = new Set(POSTURE_REPORT_ONLY.map((e) => judgedCell(e.plan, e.variant, e.check)));
    expect(unjudgedExemptions(all)).toEqual([]);
    all.delete(judgedCell('qasr_liwan_4_clearance', 'harder', 'all-seeds'));
    const out = unjudgedExemptions(all);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/^qasr_liwan_4_clearance \[harder\] all-seeds: FAILED — stale exemption: the ladder never judged this cell/);
  });

  it('every entry names a shipped mission and a ladder reading, once, measured at 30 seeds', () => {
    const keys = new Set<string>();
    const readings = LADDER_VARIANTS.map((v) => v.key);
    for (const e of POSTURE_REPORT_ONLY) {
      expect(Object.keys(missions)).toContain(e.plan);
      expect(readings).toContain(e.variant);
      if (e.check === 'monotone') expect(e.variant).toMatch(/^easier/); // monotone is judged once per Easier reading
      expect(e.seeds).toBe(e.issue === undefined ? 30 : 8); // GH-1761's are measured at the nightly's 30; GH-1360 S5b's at the CI ladder's 8
      const k = judgedCell(e.plan, e.variant, e.check);
      expect(keys.has(k), k).toBe(false);
      keys.add(k);
    }
  });
});
