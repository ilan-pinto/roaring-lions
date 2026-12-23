import { describe, expect, it } from 'vitest';
import { DEBUG_LAYERS } from '../../../packages/render/src/three/debug-layers';
import { patchSunGlint } from '../../../packages/render/src/three/units/sun-glint';
import { BREAKDOWN_LAYERS, GLINT_ARMS, GLINT_ESTIMATE_MS, GLINT_PROGRAM_EDIT, glintVerdict, pairStats, parseCostArgs } from './fx-cost-plan';

describe('GH-2954: the single-map breakdown hides the glint layer', () => {
  it('times exactly these layers, each hiding the layer it is named for', () => {
    expect(BREAKDOWN_LAYERS).toEqual([
      ['units', 'units'],
      ['buildings', 'buildings'],
      ['decals', 'decals'],
      ['scatter', 'scatter'],
      ['decor', 'decor'],
      ['props', 'props'],
      ['overlays', 'overlays'],
      ['ground-albedo', 'ground-albedo'],
      ['macro', 'macro'],
      ['roads', 'roads'],
      ['haze', 'haze'],
      ['glint', 'glint'],
    ]);
  });

  it('names only layers the renderer has', () => {
    for (const [, layer] of BREAKDOWN_LAYERS) expect(DEBUG_LAYERS as readonly string[]).toContain(layer);
  });
});

describe('GH-2954: the lobe compiled out, which hiding the layer does not do', () => {
  const patched = patchSunGlint('#include <lights_physical_pars_fragment>\nvoid main() {}');
  const [find, by] = GLINT_PROGRAM_EDIT;

  it('finds its one anchor in the shader the renderer really builds', () => {
    expect(patched.split(find)).toHaveLength(2);
  });

  it('hands the direct light back to the stock BRDF, so the lobe is dead code', () => {
    const out = patched.replace(find, by);
    expect(out).toContain('#define RE_Direct RE_Direct_Physical\n');
    expect(out).not.toContain('#define RE_Direct RE_Direct_Glint');
  });

  it('times a null arm and a same-shader recompile beside the two glint arms', () => {
    expect(GLINT_ARMS).toEqual(['null', 'glint', 'glint-program', 'glint-same']);
  });
});

describe('GH-2954: --glint-pairs', () => {
  it('is off unless asked for', () => {
    expect(parseCostArgs(['--breakdown']).glintPairs).toBeNull();
  });

  it('reads <blocks>x<frames> on a single map', () => {
    expect(parseCostArgs(['--breakdown', '--map=ein_qasab', '--glint-pairs=24x20']).glintPairs).toEqual({ blocks: 24, frames: 20 });
  });

  it('refuses what it would otherwise ignore or divide by', () => {
    expect(() => parseCostArgs(['--glint-pairs=24x20'])).toThrow(/--glint-pairs is a --breakdown option/);
    expect(() => parseCostArgs(['--breakdown', '--maps=ein_qasab', '--glint-pairs=24x20'])).toThrow(/--glint-pairs takes --map, not --maps/);
    for (const bad of ['1x20', '24x0', '24', 'x']) {
      expect(() => parseCostArgs(['--breakdown', `--glint-pairs=${bad}`])).toThrow(/--glint-pairs wants <blocks>x<frames>/);
    }
  });

  it('summarises the paired differences as median, quartiles, mean and its 95% half-width', () => {
    const s = pairStats([5, 1, 4, 2, 3, 8, 7, 6]);
    expect([s.q1, s.median, s.q3, s.n, s.mean]).toEqual([3, 5, 7, 8, 4.5]);
    // 1.96 * sqrt(6) / sqrt(8): the sample variance of 1..8 is 6.
    expect(s.half).toBeCloseTo(1.697, 3);
  });
});

describe('GH-2954: the verdict against the design estimate, written before the run', () => {
  const arm = (mean: number, half: number) => ({ mean, half });
  const quiet = [arm(0.005, 0.01), arm(-0.004, 0.01)];

  it('holds the design estimate', () => {
    expect(GLINT_ESTIMATE_MS).toBe(0.05);
  });

  it('calls under or over only when the whole interval clears the estimate', () => {
    expect(glintVerdict(arm(0.02, 0.01), quiet)).toBe('under 0.05 ms');
    expect(glintVerdict(arm(0.09, 0.02), quiet)).toBe('over 0.05 ms');
    expect(glintVerdict(arm(0.06, 0.02), quiet)).toBe('not resolved against 0.05 ms');
    expect(glintVerdict(arm(0.04, 0.02), quiet)).toBe('not resolved against 0.05 ms');
  });

  it('calls nothing when a control arm reads a cost of its own', () => {
    expect(glintVerdict(arm(0.09, 0.02), [arm(0.005, 0.01), arm(0.03, 0.01)])).toBe('not resolved: a control arm reads nonzero');
    expect(glintVerdict(arm(0.09, 0.02), [arm(-0.03, 0.01)])).toBe('not resolved: a control arm reads nonzero');
  });
});
