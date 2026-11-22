/**
 * @vitest-environment jsdom
 *
 * GH-1438 E14 (lead ruling 22 Nov, option 1): the clothing hue and chroma shift, its maths, its bounds, its one-program hook, its
 * clone carry, and its node twin. Falsifications, run by hand and listed in the commit message:
 *  - luma: change a luma weight in `civilianHueOps` -> the preservation spec goes red;
 *  - span: widen a `CLOTH` step past 25 degrees -> the bounds spec goes red;
 *  - fade: set `HUE_FADE.y0/y1` huge (or the chroma smoothstep to 1) so w is always 1 -> the pale-texel spec goes red;
 *  - gamut: put the per-channel `max(.,0)` back in place of the desaturate -> the saturated-luma spec goes red;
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
  HUE_FADE,
  patchCivilianHue,
  shiftRgb,
} from './civilian-hue';
import { CIVILIAN_HUE_SEGMENT, hookSegments } from '../material-names';
import { liftWoundedInPlace, liftWoundedMaterial } from './wounded-read';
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

    // The in-place lift (a civilian look's, GH-1438 E14) is the copy's twin: the same key, the same compile hook output, no second material.
    const inPlace = src.clone();
    carryCivilianHue(inPlace, src);
    liftWoundedInPlace(inPlace);
    liftWoundedInPlace(inPlace); // idempotent
    expect(inPlace.customProgramCacheKey()).toBe(lifted.customProgramCacheKey());
    expect(hookSegments(inPlace)).toEqual([CIVILIAN_HUE_PROGRAM_KEY, 'rl-wounded-floor']);
    const shaderB = { uniforms: {} as Record<string, unknown>, fragmentShader: THREE.ShaderLib.physical.fragmentShader, vertexShader: '' };
    inPlace.onBeforeCompile(shaderB as never, null as never);
    expect(shaderB.fragmentShader).toBe(shader.fragmentShader);
    expect(Object.keys(shaderB.uniforms).sort()).toEqual(Object.keys(shader.uniforms).sort());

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

/** CIELAB (D65) of a LINEAR rgb, for a ΔE76 reading of how far a texel moved. */
function lab(rgb: readonly [number, number, number]): [number, number, number] {
  const [r, g, b] = rgb;
  const xyz = [
    0.4124 * r + 0.3576 * g + 0.1805 * b,
    0.2126 * r + 0.7152 * g + 0.0722 * b,
    0.0193 * r + 0.1192 * g + 0.9505 * b,
  ];
  const wp = [0.95047, 1, 1.08883];
  const f = (t: number): number => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const [fx, fy, fz] = xyz.map((v, k) => f(v / wp[k]));
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
const deltaE = (p: readonly [number, number, number], q: readonly [number, number, number]): number => {
  const a = lab(p);
  const b = lab(q);
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
};

/** The pale cream of the ruling (a hat or scarf, linear). */
const CREAM: [number, number, number] = [0.75, 0.7, 0.55];
/** The bound: a pale texel at the WORST step (+25 degrees, x1.25) moves by no more than this ΔE76. */
const PALE_MAX_DELTA_E = 0.5;

describe('the fade: pale and near-neutral texels are barely shifted, mid-tone cloth keeps the full effect', () => {
  const worst = civilianHueAB('uniform', 4 - 0); // +25 deg, x0.75: the table's far hue end
  const gain = { a: 1.25 * Math.cos((25 * Math.PI) / 180), b: 1.25 * Math.sin((25 * Math.PI) / 180) }; // +25 deg AND x1.25 (the ruling's corner)

  it('a cream texel at +25 degrees and x1.25 moves by no more than the bound (and without the fade it moved far more)', () => {
    const moved = deltaE(CREAM, shiftRgb(CREAM, gain.a, gain.b));
    expect(moved).toBeLessThanOrEqual(PALE_MAX_DELTA_E);
    for (const sgn of [1, -1]) expect(deltaE(CREAM, shiftRgb(CREAM, gain.a, sgn * gain.b))).toBeLessThanOrEqual(PALE_MAX_DELTA_E);
    expect(deltaE(CREAM, shiftRgb(CREAM, worst.a, worst.b))).toBeLessThanOrEqual(PALE_MAX_DELTA_E);
    // The same cream with the fade switched off (the pre-ruling maths) is the control: it must be well above the bound.
    const ii = 0.596 * CREAM[0] - 0.274 * CREAM[1] - 0.322 * CREAM[2];
    const qq = 0.211 * CREAM[0] - 0.523 * CREAM[1] + 0.312 * CREAM[2];
    const y = hueLuma(CREAM);
    const i2 = gain.a * ii - gain.b * qq;
    const q2 = gain.b * ii + gain.a * qq;
    const unfaded: [number, number, number] = [y + 0.95617069 * i2 + 0.62143257 * q2, y - 0.2726886 * i2 - 0.64681324 * q2, y - 1.10374408 * i2 + 1.70062309 * q2];
    expect(deltaE(CREAM, unfaded)).toBeGreaterThan(3 * PALE_MAX_DELTA_E);
  });

  it('a near-neutral grey and a white are left alone, at any step', () => {
    for (const c of [[0.5, 0.5, 0.5], [0.9, 0.9, 0.9], [0.3, 0.301, 0.299]] as Array<[number, number, number]>) {
      for (const k of [0, 1, 3, 4]) {
        const { a, b } = civilianHueAB('uniform', k);
        expect(deltaE(c, shiftRgb(c, a, b)), `${c} step ${k}`).toBeLessThan(0.5);
      }
    }
  });

  it('mid-tone cloth still reaches the full +-25 degrees and the full chroma gain', () => {
    for (const c of BAKES.slice(0, 4)) {
      expect(HUE_FADE.y0).toBeGreaterThan(hueLuma(c));
      const hi = shiftRgb(c, gain.a, gain.b);
      expect(wrap(hueAngleDeg(hi) - hueAngleDeg(c))).toBeCloseTo(25, 0);
      expect(hueChroma(hi) / hueChroma(c)).toBeCloseTo(1.25, 1);
      const lo = shiftRgb(c, gain.a, -gain.b);
      expect(wrap(hueAngleDeg(lo) - hueAngleDeg(c))).toBeCloseTo(-25, 0);
    }
  });

  it('a saturated texel that would clip keeps its luma (desaturated toward Y, not clipped per channel)', () => {
    const sat: [number, number, number] = [0.9, 0.02, 0.02];
    const { a, b } = civilianHueAB('uniform', 0);
    const out = shiftRgb(sat, a, b);
    expect(Math.min(...out)).toBeGreaterThanOrEqual(0);
    expect(hueLuma(out)).toBeCloseTo(hueLuma(sat), 4);
  });
});

describe('GLSL and node maths agree: the spliced GLSL text, evaluated, equals civilianHueOps on a grid', () => {
  const spliced = patchCivilianHue("void main() {\n#include <map_fragment>\n}");
  const body = spliced.slice(spliced.indexOf("#include <map_fragment>\n{") + "#include <map_fragment>\n{".length, spliced.lastIndexOf("}\n}"));
  const make = new Function(
    'rgb',
    'uCivHue',
    `const smoothstep=(e0,e1,x)=>{const t=Math.min(1,Math.max(0,(x-e0)/(e1-e0)));return t*t*(3-2*t);};
     const mix=(a,b,t)=>a+(b-a)*t;
     const vec3=(x,y=x,z=x)=>[x,y,z]; const vec2=(x,y)=>[x,y];
     const dot=(p,q)=>p[0]*q[0]+p[1]*q[1]+p[2]*q[2];
     const length=(v)=>Math.hypot(...v);
     const min=Math.min;
     const max=(p,q)=>Array.isArray(p)?p.map((v,i)=>Math.max(v,q[i])):Math.max(p,q);
     const diffuseColor={rgb};
     ${body.replace(/\bfloat /g, 'const ')}
     return diffuseColor.rgb;`
  ) as (rgb: number[], u: { x: number; y: number }) => number[];

  it('the extracted GLSL is the whole block (guards the extraction itself)', () => {
    expect(body).toContain('rlK');
    expect(body).toContain('diffuseColor.rgb =');
  });

  it('matches on a grid of 7^3 colours (pale, mid, saturated, grey, dark) at every step of both bands', () => {
    const levels = [0.0, 0.02, 0.15, 0.33, 0.55, 0.75, 1.0];
    let n = 0;
    for (const r of levels) for (const g of levels) for (const b of levels) {
      for (const role of ['uniform', 'face']) {
        for (let k = 0; k < CIVILIAN_HUE_STEPS; k++) {
          const ab = civilianHueAB(role, k);
          const want = shiftRgb([r, g, b], ab.a, ab.b);
          const got = make([r, g, b], { x: ab.a, y: ab.b });
          for (let c = 0; c < 3; c++) expect(got[c], `${[r, g, b]} ${role} ${k} got=${got} want=${want}`).toBeCloseTo(want[c], 6);
          n++;
        }
      }
    }
    expect(n).toBe(7 * 7 * 7 * 2 * CIVILIAN_HUE_STEPS);
  });
});
