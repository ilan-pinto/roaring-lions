import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BARRIER_LINE_LOSS_EXEMPT, barrierLineVerdict, LATER_LINE_SPECS, type BarrierLineSeed } from './barrier_line';

// GH-73 (B3): the playtest's barrier-line gate, on literals. Three seeds stand in for the sweep's thirty.
let next = 0;
const ok = (base: number, line: number, doneS = 40): BarrierLineSeed => ({ seed: ++next, baseWon: true, baseMinutes: base, lineWon: true, lineMinutes: line, doneS });

describe('barrierLineVerdict', () => {
  it('passes a sweep where every seed wins with the line, the median holds and the line completes in time', () => {
    const v = barrierLineVerdict([ok(5, 5.2), ok(6, 6.1), ok(7, 6.8)], 3);
    expect(v.failures).toEqual([]);
    expect(v.summary).toContain('3/3 wins with the line');
  });

  it('fails a seed lost with the line', () => {
    const v = barrierLineVerdict([ok(5, 5), ok(6, 6), { ...ok(7, 7), lineWon: false }], 3);
    expect(v.failures).toHaveLength(1);
    expect(v.failures[0]).toContain('2 won with the line');
  });

  it('fails a sweep that is missing a seed', () => {
    expect(barrierLineVerdict([ok(5, 5), ok(6, 6)], 3).failures[0]).toContain('2 of 3 seeds');
  });

  it('holds the median to +-15%, on both sides', () => {
    // Medians 6 and 6.88: +14.7%, inside. 6 and 6.96: +16%, outside. 6 and 5.04: -16%, outside.
    expect(barrierLineVerdict([ok(5, 5.9), ok(6, 6.88), ok(7, 7.9)], 3).failures).toEqual([]);
    expect(barrierLineVerdict([ok(5, 5.9), ok(6, 6.96), ok(7, 7.9)], 3).failures[0]).toContain('moved 16.0%');
    expect(barrierLineVerdict([ok(5, 4.5), ok(6, 5.04), ok(7, 6)], 3).failures[0]).toContain('moved -16.0%');
  });

  it('fails a line that never completed, or completed at the release', () => {
    expect(barrierLineVerdict([ok(5, 5), ok(6, 6, -1), ok(7, 7)], 3).failures[0]).toContain('never completed');
    expect(barrierLineVerdict([ok(5, 5), ok(6, 6, 150), ok(7, 7)], 3).failures[0]).toContain('release is 150 s');
    expect(barrierLineVerdict([ok(5, 5), ok(6, 6, 149.95), ok(7, 7)], 3).failures).toEqual([]);
  });

  it('a named exempt seed may lose, and only that seed', () => {
    const lostAt = (k: number, seeds: BarrierLineSeed[]): BarrierLineSeed[] => seeds.map((r, i) => (i === k ? { ...r, lineWon: false } : r));
    const three = (): BarrierLineSeed[] => [ok(5, 5), ok(6, 6), ok(7, 7)].map((r, i) => ({ ...r, seed: [1, 19, 2][i] }));
    expect(barrierLineVerdict(lostAt(1, three()), 3, [19]).failures).toEqual([]);
    expect(barrierLineVerdict(lostAt(0, three()), 3, [19]).failures.join(' ')).toContain('lost: 1');
  });

  it('demotion: an exempt seed that wins fails the verdict, and says to delete the exemption', () => {
    const three: BarrierLineSeed[] = [ok(5, 5), ok(6, 6), ok(7, 7)].map((r, i) => ({ ...r, seed: [1, 19, 2][i] }));
    const v = barrierLineVerdict(three, 3, [19]);
    expect(v.failures).toHaveLength(1);
    expect(v.failures[0]).toContain('seed 19 is exempt as a loss but won');
  });

  it('the shipped exemptions are Jurf Nadi II seed 19, and nothing else', () => {
    expect(BARRIER_LINE_LOSS_EXEMPT).toEqual({ jurf_nadi_2_foothold: [19] });
  });

  it('GH-73 B4: the later lines build each newly offered type, in a mission that offers it, and never the berm', () => {
    const types = LATER_LINE_SPECS.map((l) => l.spec.type);
    expect([...new Set(types)].sort()).toEqual(['concertina_wire', 'jersey_barrier']);
    for (const { mission, spec } of LATER_LINE_SPECS) {
      const m = JSON.parse(readFileSync(join(__dirname, '../../../../data/missions', `${mission}.json`), 'utf8')) as { field_works?: Record<string, number> };
      expect(m.field_works?.[spec.type] ?? 0, mission).toBeGreaterThanOrEqual(spec.len);
    }
  });

  it('never passes an empty sweep', () => {
    expect(barrierLineVerdict([], 3).failures.length).toBeGreaterThan(0);
    expect(barrierLineVerdict([], 0).failures.length).toBeGreaterThan(0);
  });
});
