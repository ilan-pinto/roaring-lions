/**
 * @vitest-environment jsdom
 *
 * GH-943 P3 (T4) gates for the rain rim term of the node unit twin (`rain-rim.node.ts`), built by the backend's own factory body from
 * a REAL rim material (`applyRainRim`), and compiled by three's `GLSLNodeBuilder`. Each gate has a one-line falsification, run by
 * hand and listed in the commit message:
 *  - G1 the maths on numbers (`rimOps` through `NUMBER_OPS`): apply the contrast before the exposure in `treatedOps`;
 *  - G2 each input is wired: bind `uRimGain` by value (`const g = u.gain.value; renderUniform(() => g, ...)`); one per uniform;
 *  - G4 the orthographic view: use `T.positionViewDirection` unconditionally in `rimTerms`.
 */
import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { NUMBER_OPS } from '../fog-ops';
import { glslBranch, runGlsl } from './glsl-eval.test-support';
import { RAIN_LIGHTNESS_GLSL, RAIN_RIM_GLSL, applyRainRim, exposureCurve, rimOps, rimUniforms, setDuskRead, setRainRead, setRainRimPass, treatedAlbedo } from './rain-rim';
import { compile, laviMaterial, mainOf, runUpdate, taggedGeometry, uniformOf, unitDeps, unitFactory, type UnitDeps } from './unit-twin.test-support';

afterEach(() => {
  setRainRimPass(true);
  setRainRead({ rimGain: 0, rimPower: 3, exposure: 8, contrast: 1.5, chroma: 1.6, plainExposure: 6 });
  setDuskRead({ rimGain: 0, rimPower: 3, exposure: 2, contrast: 1 });
});

async function rimTwin(d: UnitDeps): Promise<{ twin: THREE.Material; mesh: THREE.Mesh }> {
  const fig = laviMaterial();
  applyRainRim(fig);
  const twin = unitFactory(d)(fig);
  return { twin, mesh: new THREE.Mesh(taggedGeometry(0), twin) };
}

describe('G1: the rim and the albedo treatment on numbers', () => {
  const base = { rimColor: [0.5, 0.25, 1] as const, gain: 0.4, power: 3, exposure: 6, contrast: 1.5, chroma: null };

  it('the exposure FIRST, then the contrast: 0.02 at exposure 6, contrast 1.5 is 0.12^1.5, and an albedo past the cap is 1', () => {
    const r = rimOps(NUMBER_OPS, { ...base, diffuse: [0.02, 0.3, 0.5], nDotV: 1 });
    expect(r.rgb[0]).toBeCloseTo(0.0415692, 6); // min(0.12, 1)^1.5, not (0.02^1.5) * 6 = 0.0170
    expect(r.rgb[1]).toBe(1); // min(1.8, 1)^1.5
    expect(r.rgb[2]).toBe(1);
    expect(treatedAlbedo(0.02, 6, 1.5)).toBeCloseTo(0.0415692, 6);
    expect(exposureCurve(0.3, 6)).toBe(1);
  });

  it('GH-3111: with a colour strength the treatment is the rain one, with none (dusk) the channel one', () => {
    const at = (chroma: number | null): number[] => rimOps(NUMBER_OPS, { ...base, exposure: 8, chroma, diffuse: [0.144128, 0.095307, 0.036889], nDotV: 1 }).rgb;
    [0.981067, 0.695527, 0.334221].forEach((v, i) => expect(at(1.6)[i]).toBeCloseTo(v, 4));
    [1, 0.665784, 0.160319].forEach((v, i) => expect(at(null)[i]).toBeCloseTo(v, 4));
  });

  it('the rim is rimColor x gain x (1 - saturate(n.v))^power: 0.5 gives an eighth of the gain, grazing the whole gain, facing nothing', () => {
    const em = (nDotV: number): number[] => rimOps(NUMBER_OPS, { ...base, diffuse: [0.1, 0.1, 0.1], nDotV }).emissive;
    const half = em(0.5);
    expect(half[0]).toBeCloseTo(0.025, 12);
    expect(half[1]).toBeCloseTo(0.0125, 12);
    expect(half[2]).toBeCloseTo(0.05, 12);
    expect(em(-0.3)).toEqual([0.2, 0.1, 0.4]); // saturate: behind the surface is the full rim
    expect(em(1)).toEqual([0, 0, 0]);
  });
});

describe('G2: each rim input is wired, on program text and by reference', () => {
  it('the fragment reads uRimColor, uRimGain, uRimPower, uRainExposure and uRainContrast, in the exposure and rim expressions', async () => {
    const d = await unitDeps();
    const { twin, mesh } = await rimTwin(d);
    const built = compile(d, mesh, twin);
    for (const name of ['uRimColor', 'uRimGain', 'uRimPower', 'uRainExposure', 'uRainContrast', 'uRainChroma']) {
      expect(built.usedFragment.has(uniformOf(twin, name)), `${name} is bound but the fragment never reads it`).toBe(true);
    }
    const frag = mainOf(built.fragment);
    // GH-3111: the exposure runs on the texel's luminance, not on each channel.
    expect(frag).not.toContain('rlUnitColorMap.x * uRainExposure');
    expect(frag).toContain('0.0001 ), uRainContrast )');
    expect(frag).toContain('uRimGain * pow( ( 1.0 - clamp( dot( normalize( normalView ),');
    expect(frag).toContain('uRimPower )');
    expect(frag).toContain('uRimColor.x *');
    // The exposure runs on the colour before lighting, the rim lands in the emissive.
    expect(frag).toContain('DiffuseColor = rlUnitColorRain;');
    expect(frag).toMatch(/EmissiveColor = .*uRimColor\.x/);
  });

  it('every uniform follows rimUniforms() on a render update (a write between frames), and the unit-surface layer zeroes the pass', async () => {
    const d = await unitDeps();
    const { twin } = await rimTwin(d);
    const u = rimUniforms();
    setRainRead({ rimGain: 0.7, rimPower: 2, exposure: 4, contrast: 1.25, chroma: 1.3, plainExposure: 5 });
    for (const [name, want] of [['uRimGain', 0.7], ['uRimPower', 2], ['uRainExposure', 4], ['uRainContrast', 1.25], ['uRainChroma', 1.3]] as const) {
      const n = uniformOf(twin, name);
      runUpdate(n);
      expect(n.value, name).toBe(want);
    }
    const colour = uniformOf(twin, 'uRimColor');
    u.colour.value.setRGB(1, 0, 0);
    runUpdate(colour);
    expect((colour.value as THREE.Color).toArray()).toEqual([1, 0, 0]);
    setRainRimPass(false);
    for (const [name, want] of [['uRimGain', 0], ['uRainExposure', 1], ['uRainContrast', 1], ['uRainChroma', 1]] as const) {
      const n = uniformOf(twin, name);
      runUpdate(n);
      expect(n.value, name).toBe(want);
    }
  });
});

describe('G4: the rim\'s view vector follows the camera type', () => {
  it('an OrthographicCamera uses (0, 0, 1); a PerspectiveCamera uses the position\'s view direction', async () => {
    const d = await unitDeps();
    const { twin, mesh } = await rimTwin(d);
    const ortho = mainOf(compile(d, mesh, twin, new THREE.OrthographicCamera()).fragment);
    expect(ortho).toContain('dot( normalize( normalView ), vec3( 0.0, 0.0, 1.0 ) )');
    const persp = mainOf(compile(d, mesh, twin, new THREE.PerspectiveCamera()).fragment);
    expect(persp).not.toContain('dot( normalize( normalView ), vec3( 0.0, 0.0, 1.0 ) )');
    expect(persp).toContain('dot( normalize( normalView ), positionViewDirection )');
  });
});

describe('GH-3111: the two renderers draw one khaki, read off both program texts', () => {
  type V = [number, number, number];
  /** The legacy albedo lines (the rim line left out), run on one colour. */
  const legacy = (glsl: string, c: V, k: Record<string, number>): number[] =>
    runGlsl(glslBranch(glsl.slice(0, glsl.indexOf('totalEmissiveRadiance')), ['USE_MAP']), { ...k, diffuseColor: c }).diffuseColor as number[];
  /** The node program's lines from the colour the twin sampled to the treated one, run on the same colour. */
  const node = (main: string, c: V, k: Record<string, number>): number[] => {
    const end = main.indexOf(';', main.indexOf('rlUnitColorRain = ')) + 1;
    const start = main.indexOf(';', main.indexOf('rlUnitColorMap = ')) + 1;
    return runGlsl(main.slice(start, end), { ...k, rlUnitColorMap: [...c, 1] }).rlUnitColorRain as number[];
  };
  const COLOURS: V[] = [];
  for (const r of [0, 0.0005, 0.02, 0.144128, 0.6, 1]) for (const g of [0, 0.001, 0.022, 0.095307, 0.5, 1]) for (const b of [0, 0.0002, 0.01, 0.036889, 0.3, 1]) COLOURS.push([r, g, b]);

  it('216 colours, at the shipped values, with the layer off and at another setting: the same to a sixth of a display level', async () => {
    const d = await unitDeps();
    const { twin, mesh } = await rimTwin(d);
    const main = mainOf(compile(d, mesh, twin).fragment);
    for (const k of [
      { uRainExposure: 8, uRainContrast: 1.5, uRainChroma: 1.6 },
      { uRainExposure: 1, uRainContrast: 1, uRainChroma: 1 },
      { uRainExposure: 4, uRainContrast: 1.2, uRainChroma: 0.5 },
    ]) {
      let worst = 0;
      for (const c of COLOURS) {
        const a = legacy(RAIN_LIGHTNESS_GLSL, c, k);
        const b = node(main, c, k);
        for (const i of [0, 1, 2]) worst = Math.max(worst, Math.abs((a[i] as number) - (b[i] as number)));
        // The layer off is the dry colour, on both.
        if (k.uRainExposure === 1) for (const i of [0, 1, 2]) expect([a[i], b[i]]).toEqual([Math.fround(c[i] as number), Math.fround(c[i] as number)]);
      }
      expect(worst, JSON.stringify(k)).toBeLessThan(5e-5); // the darkest display step is 3e-4 of linear light
    }
  });

  it('and it is the approved colour: the Rifle Squad uniform and a green, as literals computed outside this code', async () => {
    const d = await unitDeps();
    const { twin, mesh } = await rimTwin(d);
    const main = mainOf(compile(d, mesh, twin).fragment);
    const k = { uRainExposure: 8, uRainContrast: 1.5, uRainChroma: 1.6 };
    for (const [dry, wet] of [
      [[0.144128, 0.095307, 0.036889], [0.981067, 0.695527, 0.334221]],
      [[0.076185, 0.088656, 0.039546], [0.50338, 0.574594, 0.294631]],
    ] as [V, V][]) {
      for (const i of [0, 1, 2]) {
        expect(legacy(RAIN_LIGHTNESS_GLSL, dry, k)[i]).toBeCloseTo(wet[i] as number, 4);
        expect(node(main, dry, k)[i]).toBeCloseTo(wet[i] as number, 4);
      }
    }
  });

  it('a part with no texture reads its own brightness on both, and never the texture one', async () => {
    const d = await unitDeps();
    const fig = laviMaterial();
    fig.map = null;
    applyRainRim(fig);
    const twin = unitFactory(d)(fig);
    const main = mainOf(compile(d, new THREE.Mesh(taggedGeometry(0), twin), twin).fragment);
    expect(main).not.toContain('uRainExposure');
    const k = { uRainPlainExposure: 6, uRainContrast: 1.5, uRainChroma: 1.6 };
    const start = main.indexOf(';', main.indexOf('rlUnitColorMap = ')) + 1;
    const lines = main.slice(start, main.indexOf(';', main.indexOf('rlUnitColorRain = ')) + 1);
    const plain = glslBranch(RAIN_LIGHTNESS_GLSL.slice(0, RAIN_LIGHTNESS_GLSL.indexOf('totalEmissiveRadiance')), []);
    for (const c of [[0.107023, 0.122139, 0.114435], ...COLOURS] as V[]) {
      const a = runGlsl(plain, { ...k, diffuseColor: c }).diffuseColor as number[];
      const b = runGlsl(lines, { ...k, rlUnitColorMap: [...c, 1] }).rlUnitColorRain as number[];
      for (const i of [0, 1, 2]) expect(Math.abs((a[i] as number) - (b[i] as number))).toBeLessThan(5e-5);
    }
    setRainRead({ rimGain: 0, rimPower: 3, exposure: 8, contrast: 1.5, chroma: 1.6, plainExposure: 4 });
    const n = uniformOf(twin, 'uRainPlainExposure');
    runUpdate(n);
    expect(n.value).toBe(4);
    setRainRimPass(false);
    runUpdate(n);
    expect(n.value).toBe(1);
  });

  it('dusk: the per-channel lines on both, with no colour strength in either program', async () => {
    const d = await unitDeps();
    const fig = laviMaterial();
    applyRainRim(fig, 'dusk');
    const twin = unitFactory(d)(fig);
    const main = mainOf(compile(d, new THREE.Mesh(taggedGeometry(0), twin), twin).fragment);
    expect(main).not.toContain('uRainChroma');
    expect(main).toContain('min( ( rlUnitColorMap.x * uRainExposure ), 1.0 )');
    const k = { uRainExposure: 2, uRainContrast: 1.2 };
    for (const c of COLOURS) {
      const a = runGlsl(RAIN_RIM_GLSL.slice(0, RAIN_RIM_GLSL.indexOf('totalEmissiveRadiance')), { ...k, diffuseColor: c }).diffuseColor as number[];
      node(main, c, k).slice(0, 3).forEach((v, i) => expect(v).toBeCloseTo(a[i] as number, 6));
    }
  });

  it('the node program holds the treatment once, not once a channel', async () => {
    const d = await unitDeps();
    const { twin, mesh } = await rimTwin(d);
    expect(mainOf(compile(d, mesh, twin).fragment).split('0.4122214708').length - 1).toBe(1);
  });
});

describe('GH-1403: a dusk figure read material\'s twin reads the DUSK set, never the rain one', () => {
  it('its uniforms follow setDuskRead, and a rain write moves none of them', async () => {
    // Falsification: read `maths.rimUniforms()` (no flavour) in `rimTerms`, and this goes red.
    const d = await unitDeps();
    const fig = laviMaterial();
    applyRainRim(fig, 'dusk');
    const twin = unitFactory(d)(fig);
    setDuskRead({ rimGain: 0.3, rimPower: 2.5, exposure: 2.25, contrast: 1.1 });
    setRainRead({ rimGain: 0.9, rimPower: 4, exposure: 7, contrast: 2, chroma: 1.2, plainExposure: 5 });
    for (const [name, want] of [['uRimGain', 0.3], ['uRimPower', 2.5], ['uRainExposure', 2.25], ['uRainContrast', 1.1]] as const) {
      const n = uniformOf(twin, name);
      runUpdate(n);
      expect(n.value, name).toBe(want);
    }
  });
});
