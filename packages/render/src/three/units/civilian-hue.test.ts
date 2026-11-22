/**
 * @vitest-environment jsdom
 *
 * GH-1438 E14 (lead ruling 22 Nov, option 1): the clothing hue and chroma shift, its maths, its bounds, its one-program hook, its
 * clone carry, and its node twin. Falsifications, run by hand and listed in the commit message:
 *  - luma: change a luma weight in `civilianHueOps` -> the preservation spec goes red;
 *  - span: widen a `CLOTH` step past 25 degrees -> the bounds spec goes red;
 *  - hook: drop `carryCivilianHue` from `beginMeshDeathFade` -> the fade spec goes red.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  CIVILIAN_HUE_BOUNDS,
  CIVILIAN_HUE_PROGRAM_KEY,
  CIVILIAN_HUE_STEPS,
  NEUTRAL_HUE,
  applyCivilianHue,
  carryCivilianHue,
  civilianHueAB,
  civilianHueOf,
  civilianHueSteps,
  hueAngleDeg,
  hueChroma,
  hueLuma,
  patchCivilianHue,
  shiftRgb,
} from './civilian-hue';
import { CIVILIAN_HUE_SEGMENT, hookSegments } from '../material-names';
import { liftWoundedMaterial } from './wounded-read';
import { beginMeshDeathFade } from './mesh-death';
import { nodeUnitBindings } from './unit-material.node';
import { adoptUnits, compile, laviMaterial, mainOf, runUpdate, taggedGeometry, uniformOf, unitDeps } from './unit-twin.test-support';

/** Bake-like linear colours with real chroma and no channel near 0 or 1 (so the clamp never bites): cloth blue, skin, olive, red. */
const BAKES: ReadonlyArray<[number, number, number]> = [
  [0.4, 0.5, 0.65],
  [0.45, 0.32, 0.26],
  [0.33, 0.35, 0.24],
  [0.5, 0.3, 0.3],
];

const wrap = (d: number): number => ((((d + 180) % 360) + 360) % 360) - 180;

describe('the shift: luma-preserving, bounded, identity at the middle step', () => {
  it('the middle step is exactly the identity, for either band', () => {
    for (const role of ['uniform', 'keffiyeh', 'face']) {
      const { a, b } = civilianHueAB(role, NEUTRAL_HUE);
      expect(a).toBe(1);
      expect(b).toBe(0);
      for (const c of BAKES) shiftRgb(c, a, b).forEach((v, i) => expect(v).toBeCloseTo(c[i], 2));
    }
  });

  it('every step of every role keeps the luminance, and rotates by its angle and scales by its chroma', () => {
    for (const role of ['uniform', 'face']) {
      const band = role === 'face' ? 'skin' : 'cloth';
      civilianHueSteps(band).forEach((step, k) => {
        const { a, b } = civilianHueAB(role, k);
        for (const c of BAKES) {
          const out = shiftRgb(c, a, b);
          expect(Math.min(...out), 'the fixture stays in gamut, so the clamp does not move the maths').toBeGreaterThan(0);
          expect(hueLuma(out), `${role} step ${k}`).toBeCloseTo(hueLuma(c), 2);
          expect(wrap(hueAngleDeg(out) - hueAngleDeg(c)), `${role} step ${k} angle`).toBeCloseTo(step.deg, 0);
          expect(hueChroma(out) / hueChroma(c), `${role} step ${k} chroma`).toBeCloseTo(step.chroma, 1);
        }
      });
    }
  });

  it('the tables stay inside the lead\'s bounds: cloth and scarf +-25 degrees and +-25% chroma, skin +-8 and +-15%; five distinct steps', () => {
    for (const band of ['cloth', 'skin'] as const) {
      const { maxDeg, maxChroma } = CIVILIAN_HUE_BOUNDS[band];
      const steps = civilianHueSteps(band);
      expect(steps).toHaveLength(CIVILIAN_HUE_STEPS);
      expect(new Set(steps.map((s) => `${s.deg}/${s.chroma}`)).size).toBe(CIVILIAN_HUE_STEPS);
      for (const s of steps) {
        expect(Math.abs(s.deg)).toBeLessThanOrEqual(maxDeg);
        expect(Math.abs(s.chroma - 1)).toBeLessThanOrEqual(maxChroma + 1e-9);
      }
      // The span is used (not a table of near-zeros that would pass the bound).
      expect(Math.max(...steps.map((s) => Math.abs(s.deg)))).toBe(maxDeg);
    }
    // The bounds themselves are the ruling's literals.
    expect(CIVILIAN_HUE_BOUNDS.cloth).toEqual({ maxDeg: 25, maxChroma: 0.25 });
    expect(() => civilianHueAB('boot', 0)).toThrow(/takes no hue/);
  });
});

describe('the hook: one program, a value per material', () => {
  it('patches a real meshphysical fragment shader once, after the map chunk', () => {
    const frag = patchCivilianHue(THREE.ShaderLib.physical.fragmentShader);
    expect(frag.match(/uniform vec2 uCivHue;/g)).toHaveLength(1);
    expect(frag.indexOf('#include <map_fragment>')).toBeLessThan(frag.indexOf('rlI2'));
    expect(frag.indexOf('rlI2')).toBeLessThan(frag.indexOf('#include <color_fragment>'));
    expect(() => patchCivilianHue('void main() {}')).toThrow(/map_fragment/);
  });

  it('25 hued materials share ONE program key, each hands the program its own uniform value, and the neutral one is unhooked', () => {
    const keys = new Set<string>();
    const values = new Set<string>();
    for (let k = 0; k < CIVILIAN_HUE_STEPS; k++) {
      const m = new THREE.MeshStandardMaterial();
      const { a, b } = civilianHueAB('uniform', k);
      applyCivilianHue(m, a, b);
      keys.add(m.customProgramCacheKey());
      const shader = { uniforms: {} as Record<string, { value: THREE.Vector2 }>, fragmentShader: THREE.ShaderLib.physical.fragmentShader, vertexShader: '' };
      m.onBeforeCompile(shader as never, null as never);
      if (k === NEUTRAL_HUE) {
        expect(shader.uniforms.uCivHue).toBeUndefined(); // the identity takes no hook at all
        continue;
      }
      const u = shader.uniforms.uCivHue;
      expect(u.value.x).toBeCloseTo(a, 9);
      expect(u.value.y).toBeCloseTo(b, 9);
      values.add(`${u.value.x},${u.value.y}`);
      expect(shader.fragmentShader).toContain('uCivHue');
    }
    // 4 hued + 1 neutral (no hook, the stock key): two programs in all, however many materials.
    expect(keys.size).toBe(2);
    expect([...keys].filter((key) => key.endsWith(CIVILIAN_HUE_PROGRAM_KEY))).toHaveLength(1);
    expect(values.size).toBe(4);
  });

  it('a clone carries the hue (and the key); a wounded copy chains it and keeps the pair; the fade of a hued figure keeps it', () => {
    const src = new THREE.MeshStandardMaterial();
    applyCivilianHue(src, 0.9, 0.2);
    const clone = src.clone();
    expect(civilianHueOf(clone)).toEqual({ a: 0.9, b: 0.2 }); // userData rides clone()...
    expect(clone.customProgramCacheKey()).not.toContain(CIVILIAN_HUE_PROGRAM_KEY); // ...but the hook and the key do not
    carryCivilianHue(clone, src);
    expect(clone.customProgramCacheKey()).toBe(src.customProgramCacheKey());
    carryCivilianHue(clone, src); // idempotent
    expect(clone.customProgramCacheKey().split(CIVILIAN_HUE_PROGRAM_KEY)).toHaveLength(2);

    const lifted = liftWoundedMaterial(src);
    expect(hookSegments(lifted)).toEqual([CIVILIAN_HUE_PROGRAM_KEY, 'rl-wounded-floor']);
    const shader = { uniforms: {} as Record<string, unknown>, fragmentShader: THREE.ShaderLib.physical.fragmentShader, vertexShader: '' };
    lifted.onBeforeCompile(shader as never, null as never);
    expect(shader.uniforms.uCivHue).toBeDefined();
    expect(shader.uniforms.uWoundedFloor).toBeDefined();

    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), lifted);
    const root = new THREE.Group().add(mesh);
    const fade = beginMeshDeathFade(root)[0]?.fade as THREE.MeshStandardMaterial;
    expect(civilianHueOf(fade)).toEqual({ a: 0.9, b: 0.2 });
    expect(hookSegments(fade)).toContain(CIVILIAN_HUE_PROGRAM_KEY);
  });

  it('a material that is not hued is left alone by the carry', () => {
    const plain = new THREE.MeshStandardMaterial();
    const clone = plain.clone();
    carryCivilianHue(clone, plain);
    expect(clone.customProgramCacheKey()).toBe(plain.customProgramCacheKey());
  });
});

describe('the node twin: the segment is a unit hook with a term, read per drawn object', () => {
  it('rl-civ-hue is a unit hook segment, drawn (not unported), reading each object\'s own pair', async () => {
    expect(CIVILIAN_HUE_SEGMENT).toBe(CIVILIAN_HUE_PROGRAM_KEY);
    const d = await unitDeps();
    const m = laviMaterial();
    applyCivilianHue(m, 0.8, -0.3);
    expect(hookSegments(m)).toEqual([CIVILIAN_HUE_PROGRAM_KEY]);
    const mesh = new THREE.Mesh(taggedGeometry(0), m);
    const scene = new THREE.Scene().add(new THREE.Group().add(mesh));
    adoptUnits(d, scene);
    const twin = mesh.material as THREE.Material;
    expect(nodeUnitBindings(twin)?.applied).toEqual([CIVILIAN_HUE_PROGRAM_KEY]);
    expect((twin.userData as { rlUnportedTerms?: string[] }).rlUnportedTerms).toEqual([]);
    const hue = uniformOf(twin, 'uCivHue');
    runUpdate(hue, mesh);
    expect((hue.value as THREE.Vector2).x).toBeCloseTo(0.8, 9);
    expect((hue.value as THREE.Vector2).y).toBeCloseTo(-0.3, 9);
    const frag = mainOf(compile(d, mesh, twin).fragment);
    expect(frag).toContain('rlUnitColorHue');
    expect(frag).toContain('uCivHue');
  });
});
