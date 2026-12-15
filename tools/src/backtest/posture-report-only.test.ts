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
    const m = postureVerdict(cell('bir_tarsha_4_clearance', 'easier+relief', 'monotone', 'bir_tarsha_4_clearance [easier+relief]: FAILED — win rate is not monotone'));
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
      expect(v.line).toMatch(/FAILED — stale exemption: .*delete its entry .*GH-1761/);
    }
    // A literal one too, so the sweep above cannot pass on a list it rewrote.
    expect(postureVerdict(cell('wadi_halam_1_fords', 'harder', 'all-seeds', undefined, 30)).red).toBe(true);
  });

  it('below its measured depth a passing exempt cell is reported, not judged stale (CI plays 8 posture seeds)', () => {
    const v = postureVerdict(cell('wadi_halam_1_fords', 'harder', 'all-seeds', undefined, 8));
    expect(v.red).toBe(false);
    expect(v.line).toMatch(/passes on 8 seeds; .* judged at 30 \(report only\)/);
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
      expect(e.seeds).toBe(30);
      const k = judgedCell(e.plan, e.variant, e.check);
      expect(keys.has(k), k).toBe(false);
      keys.add(k);
    }
  });
});
