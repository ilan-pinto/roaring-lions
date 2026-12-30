// GH-1761 (lead, 25 Nov 2026): the posture ladder's report-only cells. Every cell below is a LITERAL, never read back
// from `POSTURE_REPORT_ONLY`, except the stale sweep, which must cover every entry the list holds.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { missions } from '@lions/data/content';
import { SWEEP_SEEDS } from './passive-sweep';
import {
  allSeedsCell,
  CI_POSTURE_SEEDS,
  judgedCell,
  LADDER_VARIANTS,
  monotoneCell,
  NIGHTLY_POSTURE_SEEDS,
  POSTURE_REPORT_ONLY,
  postureSeedCount,
  postureVerdict,
  unjudgedExemptions,
  type ExemptionDepth,
  type LadderCell,
  type LadderCheck,
  type MonotoneWins,
  type PostureExemption,
} from './posture-ladder';

const FAIL = (plan: string, variant: string) => `${plan} [${variant}]: FAILED — the plan does not win on every ${variant} seed`;
// Standard is read on all 30 sweep seeds at both depths; Easier and Harder on the depth's own (`seeds`).
const rates = (easier: number, standard: number, harder: number, seeds = 30) => ({
  easier: { wins: easier, seeds },
  standard: { wins: standard, seeds: 30 },
  harder: { wins: harder, seeds },
});
// `won` is what the cell read. Left out it is "every game", for the cells whose entry is never consulted (unlisted, or passing).
const cell = (plan: string, variant: string, check: LadderCheck, failure: string | undefined, seeds = 30, won?: number | MonotoneWins): LadderCell => {
  if (check === 'all-seeds') return { plan, variant, check, failure, seeds, won: typeof won === 'number' ? won : seeds };
  const w = typeof won === 'object' ? won : { easier: seeds, standard: 30, harder: seeds };
  return { plan, variant, check, failure, seeds, won: rates(w.easier, w.standard, w.harder, seeds) };
};
const triple = (easier: number, standard: number, harder: number): MonotoneWins => ({ easier, standard, harder });

describe('report-only posture cells (GH-1761)', () => {
  it('an exempt failure is printed, marked report-only (GH-1761), and is not red', () => {
    const v = postureVerdict(cell('jurf_nadi_3_clearance', 'easier', 'all-seeds', FAIL('jurf_nadi_3_clearance', 'easier'), 30, 28));
    expect(v.red).toBe(false);
    expect(v.line).toMatch(/^jurf_nadi_3_clearance \[easier\]: FAILED — .* -- report-only \(GH-1761/);
    const m = postureVerdict(cell('jurf_nadi_3_clearance', 'easier+relief', 'monotone', 'jurf_nadi_3_clearance [easier+relief]: FAILED — win rate is not monotone', 30, triple(29, 30, 29)));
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
  const entry = (depth: string): PostureExemption[] => [{ plan: 'p', variant: 'harder', check: 'all-seeds', depth: depth as ExemptionDepth, accepted: { ci: 7, nightly: 29 }, measured: 'm' }];
  // A failing read here is the accepted figure itself: what these tests judge is the depth, not the count.
  const read = (depth: string, seeds: number, passes: boolean) =>
    postureVerdict(cell('p', 'harder', 'all-seeds', passes ? undefined : 'p [harder]: FAILED — x', seeds, passes ? seeds : seeds === 8 ? 7 : 29), entry(depth));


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
  const NIGHTLY_ONLY: readonly (readonly [string, string, LadderCheck, number | MonotoneWins])[] = [
    ['bir_tarsha_2_foothold', 'easier', 'all-seeds', 29],
    ['bir_tarsha_2_foothold', 'easier', 'monotone', triple(29, 30, 29)],
    ['bir_tarsha_2_foothold', 'harder', 'all-seeds', 29],
    ['khan_rafid_4_clearance', 'harder', 'all-seeds', 28],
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
    for (const [variant, jurf3] of [['easier', triple(28, 30, 29)], ['easier+relief', triple(29, 30, 29)]] as const) {
      const f3 = `jurf_nadi_3_clearance [${variant}]: FAILED — win rate is not monotone`;
      expect(postureVerdict(cell('jurf_nadi_3_clearance', variant, 'monotone', f3, 30, jurf3)).red, variant).toBe(false);
      expect(postureVerdict(cell('jurf_nadi_3_clearance', variant, 'monotone', f3, 8))).toMatchObject({ red: true });
      expect(postureVerdict(cell('jurf_nadi_3_clearance', variant, 'monotone', undefined, 8)).red, variant).toBe(false);
      expect(postureVerdict(cell('jurf_nadi_3_clearance', variant, 'monotone', undefined, 30)).line, variant).toMatch(/stale exemption/);
      const f4 = `jurf_nadi_4_subterranean [${variant}]: FAILED — win rate is not monotone`;
      const parked = postureVerdict(cell('jurf_nadi_4_subterranean', variant, 'monotone', f4, 8, triple(8, 29, 8)));
      expect(parked.red, variant).toBe(false);
      expect(parked.line).toContain('report-only (GH-3158');
      expect(postureVerdict(cell('jurf_nadi_4_subterranean', variant, 'monotone', f4, 30))).toMatchObject({ red: true });
      expect(postureVerdict(cell('jurf_nadi_4_subterranean', variant, 'monotone', undefined, 30)).red, variant).toBe(false);
      expect(postureVerdict(cell('jurf_nadi_4_subterranean', variant, 'monotone', undefined, 8)).line, variant).toMatch(/stale exemption/);
      // GH-73 B3: the barrier line's named Standard seed 19 breaks the cell at both depths.
      const fb = `jurf_nadi_2_foothold (barrier line) [${variant}]: FAILED — win rate is not monotone`;
      for (const seeds of [8, 30]) {
        const b = postureVerdict(cell('jurf_nadi_2_foothold (barrier line)', variant, 'monotone', fb, seeds, seeds === 8 ? triple(8, 29, 8) : triple(30, 29, 30)));
        expect(b.red, `${variant} at ${seeds}`).toBe(false);
        expect(b.line).toContain('report-only (GH-2857');
        expect(postureVerdict(cell('jurf_nadi_2_foothold (barrier line)', variant, 'monotone', undefined, seeds)).line, `${variant} at ${seeds}`).toMatch(/stale exemption/);
      }
    }
  });
  // Save epoch 11 (GH-3091, the lead's second ruling of 27 Dec 2026): the eight cells of four plans that win every seed on dev and lose one game in 30 on this
  // tree, literals. Each parks a nightly failure only.
  const EPOCH_11_NIGHTLY: readonly (readonly [string, string, LadderCheck, number | MonotoneWins])[] = [
    ['umm_zeitoun_3_clearance', 'easier', 'all-seeds', 29],
    ['umm_zeitoun_3_clearance', 'easier', 'monotone', triple(29, 30, 30)],
    ['bir_tarsha_3_clearance', 'easier+relief', 'all-seeds', 29],
    ['bir_tarsha_3_clearance', 'easier+relief', 'monotone', triple(29, 30, 30)],
    ['jurf_nadi_2_foothold', 'easier+relief', 'all-seeds', 29],
    ['jurf_nadi_2_foothold', 'easier+relief', 'monotone', triple(29, 30, 30)],
    ['wadi_halam_5_depot', 'harder', 'all-seeds', 29],
    ['wadi_halam_5_depot (bought)', 'harder', 'all-seeds', 29],
  ];
  it('save epoch 11: the eight cells the lead accepted on 27 Dec 2026 name that ruling, and the list holds 23 entries', () => {
    for (const [plan, variant, check, won] of EPOCH_11_NIGHTLY) {
      const v = postureVerdict(cell(plan, variant, check, `${plan} [${variant}]: FAILED — x`, 30, won));
      expect(v.line, `${plan} [${variant}] ${check}`).toContain('report-only (GH-3091, lead, 27 Dec 2026 ("Accept them"), on the four plans read on the save-epoch-11 tree; recorded ');
    }
    expect(POSTURE_REPORT_ONLY).toHaveLength(23);
  });
  // GH-3220: an entry parks its cell at the recorded figure, not at any.
  it('GH-3220: a listed cell that loses one more game than recorded is red', () => {
    const worse = 'wadi_halam_5_depot [harder]: FAILED — the plan does not win on every harder seed';
    const v = postureVerdict(cell('wadi_halam_5_depot', 'harder', 'all-seeds', worse, 30, 28));
    expect(v.red).toBe(true);
    expect(v.line).toContain('worse than accepted: reads 28/30, accepted 29/30');
  });
  it('GH-3091: each nightly-only cell is report-only at 30 seeds, red at 8, stale when it passes at 30 and only reported when it passes at 8', () => {
    for (const [plan, variant, check, won] of [...NIGHTLY_ONLY, ...EPOCH_11_NIGHTLY]) {
      const at = `${plan} [${variant}] ${check}`;
      const f = `${plan} [${variant}]: FAILED — x`;
      const parked = postureVerdict(cell(plan, variant, check, f, 30, won));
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

  // GH-3220: an entry is accepted AT its figure. Synthetic entries, with CI and nightly figures that cannot be mistaken for each other.
  const F = 'p [harder]: FAILED — x';
  const wonList: PostureExemption[] = [{ plan: 'p', variant: 'harder', check: 'all-seeds', depth: 'both', accepted: { ci: 6, nightly: 28 }, measured: '28/30, missed 7, 9' }];
  const wonAt = (won: number, seeds: number) => postureVerdict(cell('p', 'harder', 'all-seeds', F, seeds, won), wonList);
  const AT_FIGURE = 'p [harder]: FAILED — x -- report-only (GH-1761, lead, 25 Nov 2026; recorded 28/30, missed 7, 9)';

  it('GH-3220: one more lost game than accepted is red, naming both figures, at the nightly depth and at CI', () => {
    expect(wonAt(27, 30)).toEqual({ red: true, line: `${F} -- worse than accepted: reads 27/30, accepted 28/30 (GH-1761, lead, 25 Nov 2026; recorded 28/30, missed 7, 9)` });
    expect(wonAt(5, 8)).toEqual({ red: true, line: `${F} -- worse than accepted: reads 5/8, accepted 6/8 (GH-1761, lead, 25 Nov 2026; recorded 28/30, missed 7, 9)` });
  });
  it('GH-3220: at the accepted figure the line is the one printed before', () => {
    expect(wonAt(28, 30)).toEqual({ red: false, line: AT_FIGURE });
    expect(wonAt(6, 8)).toEqual({ red: false, line: AT_FIGURE });
  });
  it('GH-3220: a better reading that still fails is reported, not red, so the entry can be raised or taken out', () => {
    expect(wonAt(29, 30)).toEqual({ red: false, line: `${AT_FIGURE} -- now reads 29/30, not the accepted 28/30, and no worse: update the figure or remove the entry` });
    expect(wonAt(7, 8)).toEqual({ red: false, line: `${AT_FIGURE} -- now reads 7/8, not the accepted 6/8, and no worse: update the figure or remove the entry` });
  });

  const monoList: PostureExemption[] = [
    { plan: 'p', variant: 'easier', check: 'monotone', depth: 'both', accepted: { ci: triple(7, 28, 8), nightly: triple(27, 28, 29) }, measured: 'Easier 27/30, Standard 28/30, Harder 29/30' },
  ];
  const mono = (won: MonotoneWins, seeds = 30) => postureVerdict(cell('p', 'easier', 'monotone', F, seeds, won), monoList);
  it.each([
    ['Easier loses a game', triple(26, 28, 29), 30],
    ['Standard loses a game', triple(27, 27, 29), 30],
    ['Harder loses a game', triple(27, 28, 28), 30],
    ['Harder wins one more: the gap over Standard grows', triple(27, 28, 30), 30],
    ['Standard wins one more: the gap over Easier grows', triple(27, 29, 29), 30],
    ['Easier loses a game at CI', triple(6, 28, 8), 8],
    ['Standard loses a game at CI', triple(7, 27, 8), 8],
  ] as const)('GH-3220: a monotone cell that reads worse is red (%s)', (_what, won, seeds) => {
    const v = mono(won, seeds);
    expect(v.red).toBe(true);
    expect(v.line).toContain(`-- worse than accepted: reads Easier ${won.easier}/${seeds}, Standard ${won.standard}/30, Harder ${won.harder}/${seeds}, accepted Easier ${seeds === 30 ? 27 : 7}/${seeds}, Standard 28/30, Harder ${seeds === 30 ? 29 : 8}/${seeds}`);
  });
  it('GH-3220: a monotone cell at its figures reads as before, and a better one that still fails is reported', () => {
    for (const [won, seeds] of [[triple(27, 28, 29), 30], [triple(7, 28, 8), 8]] as const) {
      const v = mono(won, seeds);
      expect(v.red, `${seeds}`).toBe(false);
      expect(v.line).toBe(`${F} -- report-only (GH-1761, lead, 25 Nov 2026; recorded Easier 27/30, Standard 28/30, Harder 29/30)`);
    }
    const better = mono(triple(28, 29, 29));
    expect(better.red).toBe(false);
    expect(better.line).toContain('now reads Easier 28/30, Standard 29/30, Harder 29/30, not the accepted Easier 27/30, Standard 28/30, Harder 29/30, and no worse');
  });
  it('GH-3220: an entry with no figure of the right kind for a depth it holds at is red, not parked', () => {
    const bare = (check: LadderCheck, accepted: PostureExemption['accepted']): PostureExemption[] => [{ plan: 'p', variant: 'easier', check, depth: 'both', accepted, measured: 'm' }];
    for (const list of [bare('all-seeds', { nightly: 28 }), bare('all-seeds', { ci: triple(7, 28, 8) })]) {
      const v = postureVerdict(cell('p', 'easier', 'all-seeds', F, 8, 7), list);
      expect(v.red).toBe(true);
      expect(v.line).toBe(`${F} -- its entry in POSTURE_REPORT_ONLY records no accepted figure for ci`);
    }
    expect(postureVerdict(cell('p', 'easier', 'monotone', F, 8, triple(7, 28, 8)), bare('monotone', { ci: 7 })).red).toBe(true);
  });

  it('GH-3220: the two cells are built from the counts the ladder read, not from the seeds it played', () => {
    expect(allSeedsCell('p', 'harder', { wins: 27, seeds: 30 })).toEqual({ plan: 'p', variant: 'harder', check: 'all-seeds', seeds: 30, won: 27, failure: 'p [harder]: FAILED — the plan does not win on every harder seed' });
    expect(allSeedsCell('p', 'harder', { wins: 8, seeds: 8 })).toEqual({ plan: 'p', variant: 'harder', check: 'all-seeds', seeds: 8, won: 8, failure: undefined });
    expect(monotoneCell('p', 'easier', rates(7, 30, 8, 8))).toEqual({
      plan: 'p', variant: 'easier', check: 'monotone', seeds: 8, won: rates(7, 30, 8, 8),
      failure: 'p [easier]: FAILED — win rate is not monotone: Easier 7/8, Standard 30/30, Harder 8/8',
    });
    expect(monotoneCell('p', 'easier', rates(30, 30, 30)).failure).toBeUndefined();
  });

  // The list itself. A figure is transcribed from the entry's own `measured` line; Wadi Halam I's CI figure from the missed seed it records, CI playing
  // 424242 and 1-7. None is re-measured here: the ladder itself is what tests them.
  it('GH-3220: every entry records a figure for exactly the depths it holds at, and each is the reading it quotes', () => {
    for (const e of POSTURE_REPORT_ONLY) {
      const at = `${e.plan} [${e.variant}] ${e.check}`;
      expect(Object.keys(e.accepted).sort(), at).toEqual(e.depth === 'both' ? ['ci', 'nightly'] : [e.depth]);
      const read = (re: RegExp) => re.exec(e.measured)?.slice(1).map(Number) ?? [];
      if (e.check === 'all-seeds') {
        if (e.accepted.nightly !== undefined) expect([e.accepted.nightly], at).toEqual(read(/^(\d+)\/30/));
        continue;
      }
      if (e.accepted.nightly !== undefined) {
        const [a, b, c] = read(/(?:^|nightly: )Easier (\d+)\/30, Standard (\d+)\/30, Harder (\d+)\/30$/);
        expect(e.accepted.nightly, at).toEqual(triple(a, b, c));
      }
      if (e.accepted.ci !== undefined) {
        const [a, b, c] = read(/(?:^|CI: )Easier (\d+)\/8, Standard (\d+)\/30, Harder (\d+)\/8(?:;|$)/);
        expect(e.accepted.ci, at).toEqual(triple(a, b, c));
      }
    }
  });
  it('GH-3220: the CI figures on the list, literals', () => {
    const ci = POSTURE_REPORT_ONLY.filter((e) => e.accepted.ci !== undefined).map((e) => [`${e.plan} [${e.variant}] ${e.check}`, e.accepted.ci]);
    expect(ci).toEqual([
      ['wadi_halam_1_fords [harder] all-seeds', 7],
      ['jurf_nadi_2_foothold (barrier line) [easier] monotone', triple(8, 29, 8)],
      ['jurf_nadi_2_foothold (barrier line) [easier+relief] monotone', triple(8, 29, 8)],
      ['jurf_nadi_4_subterranean [easier] monotone', triple(8, 29, 8)],
      ['jurf_nadi_4_subterranean [easier+relief] monotone', triple(8, 29, 8)],
    ]);
  });
  // ... and on today's list, one more lost game than accepted.
  it('GH-3220: on the list, one more lost game than recorded is red at both depths', () => {
    const f = FAIL('wadi_halam_1_fords', 'harder');
    expect(postureVerdict(cell('wadi_halam_1_fords', 'harder', 'all-seeds', f, 30, 28)).red).toBe(true);
    expect(postureVerdict(cell('wadi_halam_1_fords', 'harder', 'all-seeds', f, 8, 6)).red).toBe(true);
    expect(postureVerdict(cell('jurf_nadi_4_subterranean', 'harder', 'all-seeds', FAIL('jurf_nadi_4_subterranean', 'harder'), 30, 28)).red).toBe(true);
    expect(postureVerdict(cell('jurf_nadi_2_foothold (barrier line)', 'easier', 'monotone', 'x: FAILED', 8, triple(8, 28, 8))).red).toBe(true);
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
