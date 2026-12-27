// GH-1761 (lead, 25 Nov 2026): the posture ladder's report-only cells. Every cell below is a LITERAL, never read back
// from `POSTURE_REPORT_ONLY`, except the stale sweep, which must cover every entry the list holds.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { missions } from '@lions/data/content';
import { SWEEP_SEEDS } from './passive-sweep';
import {
  CI_POSTURE_SEEDS,
  judgedCell,
  LADDER_VARIANTS,
  NIGHTLY_POSTURE_SEEDS,
  POSTURE_REPORT_ONLY,
  postureSeedCount,
  postureVerdict,
  unjudgedExemptions,
  type ExemptionDepth,
  type LadderCheck,
  type PostureExemption,
} from './posture-ladder';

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

  it('a stale exemption fails: every entry, passing at a depth it holds for, is red and says so', () => {
    expect(POSTURE_REPORT_ONLY.length).toBeGreaterThan(0);
    for (const e of POSTURE_REPORT_ONLY) {
      const depths = e.depth === 'both' ? [8, 30] : e.depth === 'ci' ? [8] : [30];
      for (const seeds of depths) {
        const v = postureVerdict(cell(e.plan, e.variant, e.check, undefined, seeds));
        expect(v.red, `${e.plan} [${e.variant}] ${e.check} at ${seeds}`).toBe(true);
        expect(v.line).toMatch(/FAILED — stale exemption: .*delete its entry .*GH-(1761|1360|2857|3091|3158)/);
      }
    }
    // A literal one too, so the sweep above cannot pass on a list it rewrote.
    expect(postureVerdict(cell('wadi_halam_1_fords', 'harder', 'all-seeds', undefined, 30)).red).toBe(true);
  });

  // GH-3091: CI plays a posture on 8 seeds and the nightly on 30, and a cell may fail at one of them only. An entry names which.
  const entry = (depth: string): PostureExemption[] => [{ plan: 'p', variant: 'harder', check: 'all-seeds', depth: depth as ExemptionDepth, measured: 'm' }];
  const read = (depth: string, seeds: number, passes: boolean) => postureVerdict(cell('p', 'harder', 'all-seeds', passes ? undefined : 'p [harder]: FAILED — x', seeds), entry(depth));

  it('GH-3091: an entry for CI only holds nothing for the nightly: a failure at 30 seeds is red, and says the entry is for CI', () => {
    expect(read('ci', 8, false).red).toBe(false);
    const v = read('ci', 30, false);
    expect(v.red).toBe(true);
    expect(v.line).toBe('p [harder]: FAILED — x -- its entry in POSTURE_REPORT_ONLY holds for ci only, and this run is nightly');
  });
  it('GH-3091: an entry for both is stale when the cell passes at either depth', () => {
    for (const seeds of [8, 30]) {
      expect(read('both', seeds, false).red, `${seeds}`).toBe(false);
      const v = read('both', seeds, true);
      expect(v.red, `${seeds}`).toBe(true);
      expect(v.line).toMatch(new RegExp(`stale exemption: it passes on all ${seeds} seeds`));
    }
  });
  it('GH-3091: a stale entry is red at its own depth only, and at the other the pass is reported', () => {
    expect(read('ci', 8, true).red).toBe(true);
    expect(read('nightly', 30, true).red).toBe(true);
    expect(read('nightly', 8, false).red).toBe(true);
    for (const [depth, seeds] of [['ci', 30], ['nightly', 8]] as const) {
      const v = read(depth, seeds, true);
      expect(v.red, `${depth} at ${seeds}`).toBe(false);
      expect(v.line).toMatch(new RegExp(`passes on ${seeds} seeds; .* holds for ${depth} only \\(report only\\)`));
    }
  });
  it('GH-3091: a hand run at another depth is neither: an entry still parks a failure, and a pass is not stale', () => {
    for (const depth of ['ci', 'nightly', 'both']) {
      expect(read(depth, 16, false).red, depth).toBe(false);
      expect(read(depth, 16, true).red, depth).toBe(false);
    }
  });
  it('GH-3091: a depth word nobody runs is refused, and parks nothing', () => {
    const list = entry('weekly');
    const judged = new Set([judgedCell('p', 'harder', 'all-seeds')]);
    expect(unjudgedExemptions(judged, list)).toEqual(['p [harder] all-seeds: FAILED — unknown depth "weekly" in POSTURE_REPORT_ONLY; it must be one of ci, nightly, both']);
    for (const seeds of [8, 16, 30]) expect(read('weekly', seeds, false).red, `${seeds}`).toBe(true);
  });
  it('GH-3091: the two depths are the ones CI and the nightly run', () => {
    expect(postureSeedCount(undefined, SWEEP_SEEDS.length)).toBe(CI_POSTURE_SEEDS);
    expect(SWEEP_SEEDS.length).toBe(NIGHTLY_POSTURE_SEEDS);
    const nightly = readFileSync(new URL('../../../.github/workflows/playtest-postures-nightly.yml', import.meta.url), 'utf8');
    expect(nightly).toContain(`PT_POSTURE_SEEDS: '${NIGHTLY_POSTURE_SEEDS}'`);
  });

  // Cells that were parked once and are not now (GH-1360 S5b's readings, GH-2829, GH-3158): each passes, so its entry is gone and a failure there is red again.
  it('a cell whose entry was removed as stale is red again on a failure', () => {
    for (const [plan, variant, check] of [
      ['mina_sahil_1_buildup', 'easier', 'monotone'],
      ['mina_sahil_1_buildup', 'easier+relief', 'monotone'],
      ['bir_tarsha_3_clearance', 'easier', 'all-seeds'],
      ['bir_tarsha_3_clearance', 'easier', 'monotone'],
      ['beit_sahwan_4_subterranean', 'easier+relief', 'monotone'],
      ['beit_sahwan_4_subterranean', 'easier', 'all-seeds'],
      ['beit_sahwan_4_subterranean', 'easier', 'monotone'],
      // the first reading's cells: they pass CI's eight seeds, so a failure there is red at that depth (one, Bir Tarsha II's, is parked for the nightly, GH-3091)
      ['bir_tarsha_2_foothold', 'easier', 'monotone'],
      ['bir_tarsha_4_clearance', 'easier', 'monotone'],
      ['mina_sahil_3_clearance', 'easier+relief', 'monotone'],
      ['jurf_nadi_2_foothold', 'harder', 'all-seeds'],
    ] as const) {
      const f = `${plan} [${variant}]: FAILED — x`;
      expect(postureVerdict(cell(plan, variant, check, f, 8)).red, `${plan} [${variant}] ${check}`).toBe(true);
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
  // GH-3091: the cells read red on dev of 26 Dec 2026 that no earlier ruling covered, literals: the four of the nine that still fail on the save-epoch-11 tree
  // (27 Dec 2026). Each parks a nightly failure only, and names the lead's ruling of 27 Dec 2026.
  const NIGHTLY_ONLY: readonly (readonly [string, string, LadderCheck])[] = [
    ['bir_tarsha_2_foothold', 'easier', 'all-seeds'],
    ['bir_tarsha_2_foothold', 'easier', 'monotone'],
    ['bir_tarsha_2_foothold', 'harder', 'all-seeds'],
    ['khan_rafid_4_clearance', 'harder', 'all-seeds'],
  ];
  // Save epoch 11 (27 Dec 2026): ten cells dev of 26 Dec parked pass on this tree at the depth their entry held for, so the entries are gone, literals. Five are of the
  // nine above (Mina Sahil III at both Easier readings, Ein Qasab III at Harder), one is Qasr Liwan IV at Harder, four are GH-1360 S5b's.
  const PASS_ON_EPOCH_11: readonly (readonly [string, string, LadderCheck])[] = [
    ['mina_sahil_3_clearance', 'easier', 'all-seeds'],
    ['mina_sahil_3_clearance', 'easier', 'monotone'],
    ['mina_sahil_3_clearance', 'easier+relief', 'all-seeds'],
    ['mina_sahil_3_clearance', 'easier+relief', 'monotone'],
    ['ein_qasab_3_buildup', 'harder', 'all-seeds'],
    ['qasr_liwan_4_clearance', 'harder', 'all-seeds'],
    ['mina_sahil_1_buildup', 'easier', 'monotone'],
    ['mina_sahil_1_buildup', 'easier+relief', 'monotone'],
    ['bir_tarsha_3_clearance', 'easier', 'all-seeds'],
    ['bir_tarsha_3_clearance', 'easier', 'monotone'],
  ];
  it('save epoch 11: the ten cells that pass on its tree have no entry: a pass is silent at either depth, and a failure is red at either', () => {
    for (const [plan, variant, check] of PASS_ON_EPOCH_11) {
      const at = `${plan} [${variant}] ${check}`;
      const f = `${plan} [${variant}]: FAILED — x`;
      for (const seeds of [8, 30]) {
        expect(postureVerdict(cell(plan, variant, check, undefined, seeds)), `${at} at ${seeds}`).toEqual({ red: false });
        expect(postureVerdict(cell(plan, variant, check, f, seeds)), `${at} at ${seeds}`).toEqual({ red: true, line: f });
      }
    }
  });
  // Save epoch 11: Standard wins all 30 Jurf Nadi III seeds on its tree (28/30 on dev of 26 Dec), so CI's 8 Easier seeds against them are monotone and the two entries
  // hold for the nightly only. Jurf Nadi IV's two (GH-3158) are the other way round: Standard's pinned seed 15 breaks CI's depth, and at 30 seeds Harder's 29/30 mends it.
  it('save epoch 11: jurf_nadi_3_clearance monotone is parked for the nightly only, and jurf_nadi_4_subterranean monotone for CI only', () => {
    for (const variant of ['easier', 'easier+relief'] as const) {
      const f3 = `jurf_nadi_3_clearance [${variant}]: FAILED — win rate is not monotone`;
      expect(postureVerdict(cell('jurf_nadi_3_clearance', variant, 'monotone', f3, 30)).red, variant).toBe(false);
      expect(postureVerdict(cell('jurf_nadi_3_clearance', variant, 'monotone', f3, 8))).toMatchObject({ red: true });
      expect(postureVerdict(cell('jurf_nadi_3_clearance', variant, 'monotone', undefined, 8)).red, variant).toBe(false);
      expect(postureVerdict(cell('jurf_nadi_3_clearance', variant, 'monotone', undefined, 30)).line, variant).toMatch(/stale exemption/);
      const f4 = `jurf_nadi_4_subterranean [${variant}]: FAILED — win rate is not monotone`;
      const parked = postureVerdict(cell('jurf_nadi_4_subterranean', variant, 'monotone', f4, 8));
      expect(parked.red, variant).toBe(false);
      expect(parked.line).toContain('report-only (GH-3158');
      expect(postureVerdict(cell('jurf_nadi_4_subterranean', variant, 'monotone', f4, 30))).toMatchObject({ red: true });
      expect(postureVerdict(cell('jurf_nadi_4_subterranean', variant, 'monotone', undefined, 30)).red, variant).toBe(false);
      expect(postureVerdict(cell('jurf_nadi_4_subterranean', variant, 'monotone', undefined, 8)).line, variant).toMatch(/stale exemption/);
      // GH-73 B3: the barrier line's named Standard seed 19 breaks the cell at both depths.
      const fb = `jurf_nadi_2_foothold (barrier line) [${variant}]: FAILED — win rate is not monotone`;
      for (const seeds of [8, 30]) {
        const b = postureVerdict(cell('jurf_nadi_2_foothold (barrier line)', variant, 'monotone', fb, seeds));
        expect(b.red, `${variant} at ${seeds}`).toBe(false);
        expect(b.line).toContain('report-only (GH-2857');
        expect(postureVerdict(cell('jurf_nadi_2_foothold (barrier line)', variant, 'monotone', undefined, seeds)).line, `${variant} at ${seeds}`).toMatch(/stale exemption/);
      }
    }
  });
  // Save epoch 11 (GH-3091, the lead's second ruling of 27 Dec 2026): the eight cells of four plans that win every seed on dev and lose one game in 30 on this
  // tree, literals. Each parks a nightly failure only.
  const EPOCH_11_NIGHTLY: readonly (readonly [string, string, LadderCheck])[] = [
    ['umm_zeitoun_3_clearance', 'easier', 'all-seeds'],
    ['umm_zeitoun_3_clearance', 'easier', 'monotone'],
    ['bir_tarsha_3_clearance', 'easier+relief', 'all-seeds'],
    ['bir_tarsha_3_clearance', 'easier+relief', 'monotone'],
    ['jurf_nadi_2_foothold', 'easier+relief', 'all-seeds'],
    ['jurf_nadi_2_foothold', 'easier+relief', 'monotone'],
    ['wadi_halam_5_depot', 'harder', 'all-seeds'],
    ['wadi_halam_5_depot (bought)', 'harder', 'all-seeds'],
  ];
  it('save epoch 11: the eight cells the lead accepted on 27 Dec 2026 name that ruling, and the list holds 23 entries', () => {
    for (const [plan, variant, check] of EPOCH_11_NIGHTLY) {
      const v = postureVerdict(cell(plan, variant, check, `${plan} [${variant}]: FAILED — x`, 30));
      expect(v.line, `${plan} [${variant}] ${check}`).toContain('report-only (GH-3091, lead, 27 Dec 2026 ("Accept them"), on the four plans read on the save-epoch-11 tree; recorded ');
    }
    expect(POSTURE_REPORT_ONLY).toHaveLength(23);
  });
  // The ladder does not hold a reading against the recorded figure: an entry parks its cell whatever the count. Pinned so nobody reads `measured` as a floor.
  it('an entry parks its cell whatever the count: the recorded figure is a record, not a floor', () => {
    const worse = 'wadi_halam_5_depot [harder]: FAILED — the plan does not win on every harder seed';
    const v = postureVerdict(cell('wadi_halam_5_depot', 'harder', 'all-seeds', worse, 30));
    expect(v.red).toBe(false);
    expect(v.line).toContain('recorded 29/30, missed 18 (defeat)');
  });
  it('GH-3091: each nightly-only cell is report-only at 30 seeds, red at 8, stale when it passes at 30 and only reported when it passes at 8', () => {
    for (const [plan, variant, check] of [...NIGHTLY_ONLY, ...EPOCH_11_NIGHTLY]) {
      const at = `${plan} [${variant}] ${check}`;
      const f = `${plan} [${variant}]: FAILED — x`;
      const parked = postureVerdict(cell(plan, variant, check, f, 30));
      expect(parked.red, at).toBe(false);
      expect(parked.line).toContain('report-only (GH-3091, lead, 27 Dec 2026 ("Accept them")');
      expect(postureVerdict(cell(plan, variant, check, f, 8)).red, at).toBe(true);
      expect(postureVerdict(cell(plan, variant, check, undefined, 30)).line, at).toMatch(/stale exemption/);
      expect(postureVerdict(cell(plan, variant, check, undefined, 8)).red, at).toBe(false);
    }
  });

  it('GH-3091: wadi_halam_1_fords [harder] misses seed 7, one CI plays, so its entry holds at both depths', () => {
    const e = POSTURE_REPORT_ONLY.find((x) => x.plan === 'wadi_halam_1_fords' && x.variant === 'harder' && x.check === 'all-seeds');
    expect(e).toMatchObject({ depth: 'both', measured: '29/30, missed 7 (defeat)' });
  });

  it('an entry the ladder never judged is a stale exemption; with every cell judged there is none', () => {
    const all = new Set(POSTURE_REPORT_ONLY.map((e) => judgedCell(e.plan, e.variant, e.check)));
    expect(unjudgedExemptions(all)).toEqual([]);
    all.delete(judgedCell('khan_rafid_4_clearance', 'harder', 'all-seeds'));
    const out = unjudgedExemptions(all);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/^khan_rafid_4_clearance \[harder\] all-seeds: FAILED — stale exemption: the ladder never judged this cell/);
  });

  it('every entry names a shipped mission, a ladder reading and a depth, once', () => {
    const keys = new Set<string>();
    const readings = LADDER_VARIANTS.map((v) => v.key);
    for (const e of POSTURE_REPORT_ONLY) {
      // A mission's plan, or (GH-73 B3) its barrier-line plan, or its plan with a bought force, as the playtest labels it.
      expect(Object.keys(missions)).toContain(e.plan.replace(/ \((barrier line|bought)\)$/, ''));
      expect(readings).toContain(e.variant);
      if (e.check === 'monotone') expect(e.variant).toMatch(/^easier/); // monotone is judged once per Easier reading
      expect(['ci', 'nightly', 'both']).toContain(e.depth);
      const k = judgedCell(e.plan, e.variant, e.check);
      expect(keys.has(k), k).toBe(false);
      keys.add(k);
    }
  });
});
