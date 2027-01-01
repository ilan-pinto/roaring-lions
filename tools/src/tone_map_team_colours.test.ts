// GH-3317: the report's own arithmetic. It gates the READING (the curve, the grade stage, what is listed and counted), not how
// far apart the team colours should be. One row's figures are pinned, to show each grade is applied: a retune of those colours or of
// a grade moves them, and they are then read off the report again.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ABOVE_ONE_LABEL, ACES_INPUT, ACES_OUTPUT, EXPOSURE, GATE_LABELS, GRADE_NAMES, READING_LEVELS, RING_GAIN, RRT, acesFilmic, isPlayersView, listed, reading, report,
  summarise, withNumbers, type Row, SCREEN_ROLES, SCREEN_STRENGTHS, screenFailures, screenReadings, screenSets,
} from './tone_map_team_colours';
import { paletteTeamColors, type ColorVisionVariant } from '@lions/data';
import { LEVELS, TEAM_SETS, worstPair } from './grade_team_colours';

describe('the ACES curve used (GH-3317)', () => {
  // Three values worked by hand from three r186's GLSL, not by running it:
  // grey 0.6: x = 1 on every channel, a/b = 1.024488063 / 1.654761 = 0.619115; the output rows sum to 1.
  // grey 0.3: x = 0.5, a/b = 0.262198763 / 0.70048875 = 0.374308.
  // red 0.6:  x = (1,0,0), the input matrix's first column (0.59719, 0.076, 0.0284) fits to (0.438038, 0.027302, 0.005630),
  //           and the output matrix gives (0.688028, -0.014495 clamped to 0, 0.002639).
  it.each([
    { in: [0.6, 0.6, 0.6], out: [0.619115, 0.619115, 0.619109] },
    { in: [0.3, 0.3, 0.3], out: [0.374308, 0.374308, 0.374305] },
    { in: [0.6, 0, 0], out: [0.688028, 0, 0.002639] },
  ] as const)('maps $in', ({ in: input, out }) => {
    acesFilmic(input).forEach((v, i) => expect(v).toBeCloseTo(out[i], 5));
  });

  it("is the curve in the three the game loads, at the exposure the renderer sets", () => {
    const three = dirname(createRequire(new URL('../../packages/render/package.json', import.meta.url)).resolve('three'));
    const glsl = readFileSync(join(three, '../src/renderers/shaders/ShaderChunk/tonemapping_pars_fragment.glsl.js'), 'utf8');
    const body = glsl.slice(glsl.indexOf('vec3 RRTAndODTFit'), glsl.indexOf('// Matrices for rec 2020'));
    const numbers = (text: string): number[] => (text.match(/-?\s?\d+\.\d+/g) ?? []).map((t) => Number(t.replace(/\s/g, '')));
    const block = (name: string): number[] => numbers(body.slice(body.indexOf(`const mat3 ${name}`)).split(');')[0]);
    const columns = (m: typeof ACES_INPUT): number[] => [0, 1, 2].flatMap((c) => m.map((row) => row[c]));
    expect(block('ACESInputMat')).toEqual(columns(ACES_INPUT));
    expect(block('ACESOutputMat')).toEqual(columns(ACES_OUTPUT));
    for (const literal of [`v + ${RRT.a}`, `- 0.000090537`, `${RRT.c} * v + 0.4329510`, `+ ${RRT.e}`, `toneMappingExposure / ${RRT.scale}`]) {
      expect(body, literal).toContain(literal);
    }
    const renderer = readFileSync(new URL('../../packages/render/src/three/ThreeRenderer.ts', import.meta.url), 'utf8');
    expect(renderer).toMatch(/toneMapping = THREE\.ACESFilmicToneMapping;\s*r\.toneMappingExposure = 1\.0;/);
    expect(EXPOSURE).toBe(1);
  });
});

describe('the reading', () => {
  const rows = reading();

  it('covers four sets, four levels, three pairs, plain and simulated, under day and both grades', () => {
    expect(GRADE_NAMES).toEqual(['none', 'dawn', 'dusk']);
    expect(READING_LEVELS.map((l) => l.label)).toEqual(['0.5', '0.75', '1', `${RING_GAIN} linear`]);
    expect(RING_GAIN).toBeGreaterThan(1);
    // the default is read plainly; each of the three colour-vision sets plainly and under its own simulation
    expect(rows).toHaveLength((1 + 3 * 2) * 4 * 3);
    expect(new Set(rows.map((r) => r.set))).toEqual(new Set(['default', 'deuteranopia', 'protanopia', 'tritanopia']));
    for (const r of rows) {
      expect(r.after).toHaveLength(3);
      for (const d of [r.before, ...r.after]) expect(Number.isFinite(d) && d >= 0).toBe(true);
    }
  });

  it('"before" at the gate\'s levels is the gate\'s own ungraded figure', () => {
    for (const set of TEAM_SETS) {
      for (const level of LEVELS) {
        const mine = rows.filter((r) => r.set === set.name && r.level === String(level) && isPlayersView(r));
        expect(mine).toHaveLength(3);
        expect(Math.min(...mine.map((r) => r.before)), `${set.name} ${level}`).toBeCloseTo(worstPair(set, level, (c) => c).delta, 10);
      }
    }
  });

  it('with no mapper at all, "after" is "before"', () => {
    const plain = reading((c) => c.map((v) => Math.min(1, v)) as unknown as typeof c);
    for (const r of plain) expect(r.after[0]).toBeCloseTo(r.before, 10);
    expect(summarise(plain, 'none').lostOverATenth).toBe(0);
  });

  it('a mapper that greys everything has every pair listed, under the floor', () => {
    const grey = reading((c) => {
      const y = (c[0] + c[1] + c[2]) / 30;
      return [y, y, y];
    });
    expect(listed(grey)).toHaveLength(grey.length);
    const s = summarise(grey, 'none');
    expect(s.pushedUnder + s.alreadyUnder).toBe(s.readings);
    expect(s.readings).toBe(4 * 4 * 3);
  });

  const row = (before: number, ...after: number[]): Row => ({ set: 'default', level: '1', pair: 'a/b', vision: null, before, after });

  it('lists a pair under the floor of 25, or with more than a tenth gone, and no other', () => {
    const under = row(26, 26, 24.9, 26);
    const lost = row(100, 100, 100, 89.9);
    expect(listed([under, lost, row(100, 90.1, 130, 100), row(26, 25, 25, 25)])).toEqual([under, lost]);
  });

  // The report's headline reading: a deuteranope's hostile against neutral at full level. ACES alone, then dawn, then dusk, each a
  // different figure, so a reading that skips the grade (or takes the other one) cannot pass.
  it('applies each grade after the mapper (one row, as the report prints it)', () => {
    const headline = rows.filter(
      (r) => r.set === 'deuteranopia' && r.vision === 'deuteranopia' && r.level === '1' && r.pair === 'hostile/neutral'
    );
    expect(headline).toHaveLength(1);
    expect(headline[0].before).toBeCloseTo(34.49, 1);
    expect(headline[0].after[0]).toBeCloseTo(39.69, 1);
    expect(headline[0].after[1]).toBeCloseTo(30.51, 1);
    expect(headline[0].after[2]).toBeCloseTo(35.39, 1);
  });

  // Hand-made rows, so that every count is a different number. Only the dawn column (the second) moves.
  it('counts each thing under its own name, in the grade asked for', () => {
    const dawn = (before: number, after: number): Row => row(before, before, after, before);
    const made = [dawn(30, 20), dawn(20, 10), dawn(20, 15), dawn(100, 101), dawn(100, 102), dawn(100, 103), dawn(100, 104)];
    expect(summarise(made, 'dawn')).toEqual({ readings: 7, pushedUnder: 1, alreadyUnder: 2, lostOverATenth: 3, gained: 4 });
  });

  it('counts the gate levels and the above-1 level apart', () => {
    expect(summarise(rows, 'none', GATE_LABELS).readings).toBe(4 * 3 * 3);
    expect(summarise(rows, 'none', [ABOVE_ONE_LABEL]).readings).toBe(4 * 3);
  });

  it('the note keeps its hand-written head and replaces only the numbers', () => {
    const first = withNumbers('# Title\n\nVerdict.\n', report(rows));
    expect(first.startsWith('# Title\n\nVerdict.\n\n<!-- numbers: generated below -->')).toBe(true);
    expect(withNumbers(first, report(rows))).toBe(first);
  });
});

// GH-3326: the gate. The grade gate next door never applies the tone mapper, so it passed a warning yellow that a deuteranope
// could not tell from the enemy colour at dawn. LITERALS: the floor is 25, and today's yellow is typed, not read off the palette.
describe('on screen, the four colours a player has to tell apart (GH-3326)', () => {
  const civilian = (name: string): string => paletteTeamColors(name as ColorVisionVariant)[2];
  const sets = TEAM_SETS.map((s, i) => screenSets(civilian(s.name))[i]);

  it('reads every pair of own, enemy, civilian and warning, in every set, at three levels, by day and under each grade', () => {
    expect(sets.map((s) => s.name)).toEqual(['default', 'deuteranopia', 'protanopia', 'tritanopia']);
    for (const s of sets) expect(s.colors.civilian, s.name).toBe('#F2E8D5');
    expect(SCREEN_ROLES).toEqual(['own', 'enemy', 'civilian', 'warning']);
    expect(SCREEN_STRENGTHS).toEqual([1, 1.5]);
    // 4 sets x 3 levels x 6 pairs x (day + dawn and dusk at two strengths)
    expect(screenReadings(sets)).toHaveLength(4 * 3 * 6 * 5);
  });

  it('keeps them apart on screen: the floor of 25, or, for a shaded pair that starts under it, nine tenths of what it had', () => {
    expect(screenFailures(sets)).toEqual([]);
  });

  it('REFUSES the yellow the deuteranopia set had (#F0E442): the enemy colour, at dawn, at both strengths', () => {
    const before = sets.map((s) => (s.name === 'deuteranopia' ? { ...s, colors: { ...s.colors, warning: '#F0E442' } } : s));
    expect(screenFailures(before).map((f) => f.split(' is ')[0])).toEqual([
      'deuteranopia level 1 dawn@1: enemy/warning',
      'deuteranopia level 1 dawn@1.5: enemy/warning',
    ]);
  });

  it.each(['enemy', 'civilian'] as const)('REFUSES a warning colour identical to the %s colour, in every set, by day and under each grade', (role) => {
    for (const s of sets) {
      const same = { ...s, colors: { ...s.colors, warning: s.colors[role] } };
      const refused = screenFailures([same]).map((f) => f.split(' is ')[0]);
      for (const stage of ['day', 'dawn@1', 'dawn@1.5', 'dusk@1', 'dusk@1.5']) expect(refused).toContain(`${s.name} level 1 ${stage}: ${role}/warning`);
    }
  });
});
