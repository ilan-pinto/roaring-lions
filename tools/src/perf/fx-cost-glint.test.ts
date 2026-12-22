import { describe, expect, it } from 'vitest';
import { DEBUG_LAYERS } from '../../../packages/render/src/three/debug-layers';
import { patchSunGlint } from '../../../packages/render/src/three/units/sun-glint';
import { BREAKDOWN_LAYERS, GLINT_ARMS, GLINT_PROGRAM_EDIT, pairStats, parseCostArgs } from './fx-cost-plan';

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

  it('times a null arm beside the two glint arms', () => {
    expect(GLINT_ARMS).toEqual(['null', 'glint', 'glint-program']);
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

  it('summarises the paired differences as median and quartiles', () => {
    expect(pairStats([5, 1, 4, 2, 3, 8, 7, 6])).toEqual({ q1: 3, median: 5, q3: 7, n: 8 });
  });
});
