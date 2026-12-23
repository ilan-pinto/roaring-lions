/**
 * GH-2647: the M2 rock detail layer (`rock-detail.ts`).
 *
 * The oracles are LITERALS computed outside this code: a Python transcription of the throwaway mock's own GLSL
 * (`mock/gh2049-2051` f96dcdfb0, `visual-mock.ts`, `GENERIC` + `X2_EXTRAS`), run on the inputs below. Nothing here imports a number
 * from the file it checks except to drive it.
 *
 * Red first (the named mutation in the commit message): give the sand role the detail layer too (`DETAIL_LAYER_ROLES = ['rock',
 * 'sand']`). Run, it failed 7 of 49: all four arms of `decor-programs.test.ts` (sand no longer compiles dev's program), both
 * material-key tests in `decor-mesh.test.ts`, and "rocks only" below.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildDecorMesh, stripToBatchAttributes, type DecorGeometrySet } from './decor-mesh';
import type { DecorPlacement } from './decor-place';
import { DETAIL_LAYER_ROLES, takesDetailLayer } from './decor-role';
import {
  ROCK_DETAIL,
  ROCK_DETAIL_KEY,
  ROCK_HEIGHT_ATTRIBUTE,
  addRockHeightAttribute,
  makeRockDetailUniforms,
  patchRockDetail,
  rockDetailFragmentGlsl,
  rockDetailRgb,
  rockFbmOps,
  rockFunctionsGlsl,
  rockHashOps,
  rockNoiseOps,
  type RockDetailMaterial,
} from './rock-detail';
import { NUMBER_OPS } from '../fog-ops';
import { PORTED_MATERIAL_KEYS } from '../backend/unported';

const hash = (x: number, y: number, z: number): number => rockHashOps(NUMBER_OPS, x, y, z);
const noise = (x: number, y: number, z: number): number => rockNoiseOps(NUMBER_OPS, hash, x, y, z);
const fbm = (x: number, y: number, z: number, w = 0): number => rockFbmOps(NUMBER_OPS, noise, x, y, z, w);

function box(h: number): THREE.BufferGeometry {
  return stripToBatchAttributes(new THREE.BoxGeometry(1, h, 1).translate(0, h / 2, 0));
}
function set(): DecorGeometrySet {
  return {
    parts: new Map([
      ['rock_0', [{ role: 'rock' as const, geometry: box(0.4) }]],
      ['boulder_0', [{ role: 'rock' as const, geometry: box(2.5) }]],
      ['slab_0', [{ role: 'rock' as const, geometry: box(0.28) }]],
      ['bush_0', [{ role: 'foliage' as const, geometry: box(0.9) }, { role: 'trunk' as const, geometry: box(0.85) }]],
      ['sand_0', [{ role: 'sand' as const, geometry: box(0.06) }]],
    ]),
  };
}
const PLACED: DecorPlacement[] = (['rock', 'boulder', 'slab', 'bush', 'sand'] as const).map((family, i) => ({
  family,
  variant: 0,
  x: i * 3,
  z: i,
  y: 0,
  yawTurns: 0,
  scale: 1,
}));

describe('the mock`s numbers, verbatim (GH-1998: the lead picked the picture)', () => {
  it('pins every constant as a literal', () => {
    expect(ROCK_DETAIL.freq).toBe(6.0);
    expect(ROCK_DETAIL.fbm).toEqual([[0.5, 1.0], [0.3, 2.1], [0.2, 4.3]]);
    expect([ROCK_DETAIL.hashScale, ROCK_DETAIL.hashOffset, ROCK_DETAIL.hashGain]).toEqual([0.3183099, 0.1, 17.0]);
    expect([ROCK_DETAIL.grainBase, ROCK_DETAIL.grainGain]).toEqual([0.72, 0.56]);
    expect([ROCK_DETAIL.speckFreq, ROCK_DETAIL.speckOffset, ROCK_DETAIL.speckLo, ROCK_DETAIL.speckHi, ROCK_DETAIL.speckGain]).toEqual([3.7, 11.0, 0.62, 0.8, 1.25]);
    expect([ROCK_DETAIL.crackFreq, ROCK_DETAIL.crackWidth, ROCK_DETAIL.crackDark]).toEqual([1.3, 0.015, 0.35]);
    // GH-2647 review: the mock's edge chip read `fwidth(normal)`, exactly 0 on a faceted rock, so it never drew; it is gone.
    expect(Object.keys(ROCK_DETAIL).filter((k) => k.startsWith('edge'))).toEqual([]);
    expect([ROCK_DETAIL.fadeLo, ROCK_DETAIL.fadeHi, ROCK_DETAIL.crackWidthFloor]).toEqual([0.25, 0.5, 0.001]);
    expect([ROCK_DETAIL.footBand, ROCK_DETAIL.footTint, ROCK_DETAIL.footMix]).toEqual([0.16, [0.55, 0.47, 0.38], 0.65]);
    expect([ROCK_DETAIL.jitterFreq, ROCK_DETAIL.jitterBase, ROCK_DETAIL.jitterGain, ROCK_DETAIL.jitterTint]).toEqual([3.1, 0.9, 0.2, [0.92, 1.0, 1.06]]);
  });
});

describe('the noise, against literals from an independent transcription of the mock`s GLSL', () => {
  it('the hash', () => {
    expect(hash(1, 2, 3)).toBeCloseTo(0.3277690476943462, 9);
    expect(hash(-4, 0.5, 7.25)).toBeCloseTo(0.7769393832495552, 9);
    expect(hash(0, 0, 0)).toBeCloseTo(0.056300000000007344, 9);
  });
  it('the value noise and the fbm', () => {
    expect(noise(0.3, 1.7, -2.2)).toBeCloseTo(0.18643658221396506, 9);
    expect(fbm(0.3, 1.7, -2.2)).toBeCloseTo(0.36756993371058455, 9);
  });
  it('the whole layer at zero footprint: the mock`s colour for the same fragment, as the mock drew a faceted rock (no chip)', () => {
    // Mock inputs: rgb, pos, |fwidth(n)| = 0 (a faceted rock: departure 3), y, the map's tallest rock part, origin. y / ext is the
    // part fraction here.
    const a = rockDetailRgb({ rgb: [0.2, 0.18, 0.15], pos: [0.11, 0.05, -0.23], posRate: 0, height: 0.05 / 0.5, origin: [12.5, 0.4, 30.25], strength: 1 });
    [0.1840009275353582, 0.1692953002683121, 0.14224727633259115].forEach((v, i) => expect(a[i]).toBeCloseTo(v, 9));
    const b = rockDetailRgb({ rgb: [0.6, 0.55, 0.5], pos: [1.3, 2.0, 0.7], posRate: 0, height: 2.0 / 2.5, origin: [3, 0, 4], strength: 1 });
    [0.6322168890395807, 0.5992114663710585, 0.5581554135769458].forEach((v, i) => expect(b[i]).toBeCloseTo(v, 9));
  });
  it('the octave fade (review): literals from an independent transcription of the spec, small, mid and total footprints', () => {
    const a = (posRate: number): number[] => rockDetailRgb({ rgb: [0.2, 0.18, 0.15], pos: [0.11, 0.05, -0.23], posRate, height: 0.1, origin: [12.5, 0.4, 30.25], strength: 1 });
    [0.18401565579112913, 0.16930885142001856, 0.14225866243969723].forEach((v, i) => expect(a(0.01)[i]).toBeCloseTo(v, 9));
    [0.15828222518426835, 0.14563207478700352, 0.12236468438452543].forEach((v, i) => expect(a(0.03)[i]).toBeCloseTo(v, 9));
    const b = (posRate: number): number[] => rockDetailRgb({ rgb: [0.6, 0.55, 0.5], pos: [1.3, 2.0, 0.7], posRate, height: 0.8, origin: [3, 0, 4], strength: 1 });
    [0.6321567579724502, 0.5991544744976454, 0.5581023266043815].forEach((v, i) => expect(b(0.01)[i]).toBeCloseTo(v, 9));
    // Every octave gone: grain 1, no speckle, no crack (not a crack everywhere); the jitter and the foot alone remain.
    [0.627939924759288, 0.595157784663972, 0.554379477172673].forEach((v, i) => expect(b(1)[i]).toBeCloseTo(v, 9));
  });
  it('the speckle fades on its OWN footprint (GH-2647 F-2): a fragment speckled at zero footprint is unspeckled at posRate 0.01', () => {
    // The speckle reads fbm(q * 3.7 + 11), so its footprint is wq * 3.7. At pos (0.95, 0.45, -0.15) the oracle's speckle fbm is
    // 0.79499 at zero footprint (above speckLo 0.62: drawn, near full), 0.60296 at posRate 0.01 (below 0.62: gone), and would be
    // 0.79476 (still drawn) if the speckle were handed wq unscaled. Literals from the independent transcription (oracle file, `f2rgb`).
    const c = (posRate: number): number[] => rockDetailRgb({ rgb: [0.4, 0.37, 0.33], pos: [0.95, 0.45, -0.15], posRate, height: 0.9, origin: [7, 0, 2], strength: 1 });
    [0.6052645213242978, 0.574268793059031, 0.5218175179484025].forEach((v, i) => expect(c(0)[i]).toBeCloseTo(v, 9));
    [0.4844146373295595, 0.4596076580049942, 0.4176290444979679].forEach((v, i) => expect(c(0.01)[i]).toBeCloseTo(v, 9));
  });
  // Mutation, watched red: `fns.fbm(sx, sy, sz, o.mul(wq, lit(k.speckFreq)))` -> `fns.fbm(sx, sy, sz, wq)` in rockDetailOps.

  it('a faded fbm is its mean, and a footprint far past Nyquist leaves no octave', () => {
    expect(fbm(0.3, 1.7, -2.2, 10)).toBe(0.5);
    expect(fbm(0.3, 1.7, -2.2, 0)).toBeCloseTo(0.36756993371058455, 9);
  });
  it('strength 0 is the plain tone exactly (the debug layer hidden)', () => {
    const rgb: [number, number, number] = [0.2, 0.18, 0.15];
    expect(rockDetailRgb({ rgb, pos: [0.11, 0.05, -0.23], posRate: 0.02, height: 0.02, origin: [12.5, 0.4, 30.25], strength: 0 })).toEqual(rgb);
  });
});

describe('it stays mid-grey: the colour family holds over a field of fragments', () => {
  it('mean multiplier near 1, every term alive, no channel swing past the mock`s own bounds', () => {
    const tone: [number, number, number] = [0.2, 0.18, 0.15];
    let sum = 0;
    let min = Infinity;
    let max = -Infinity;
    const N = 4000;
    for (let k = 0; k < N; k++) {
      const s = k * 0.6180339;
      const out = rockDetailRgb({
        rgb: tone,
        pos: [(s % 1) * 2, ((s * 7) % 1) * 2, ((s * 13) % 1) * 2],
        posRate: 0,
        height: (k % 11) / 10,
        origin: [k % 37, 0, (k * 3) % 41],
        strength: 1,
      });
      const m = out[0] / tone[0];
      sum += m;
      min = Math.min(min, m);
      max = Math.max(max, m);
      // Hue family: the channels move together within the tints' own spread.
      expect(out[2] / out[0]).toBeGreaterThan((tone[2] / tone[0]) * 0.6);
      expect(out[2] / out[0]).toBeLessThan((tone[2] / tone[0]) * 1.25);
    }
    const mean = sum / N;
    expect(mean).toBeGreaterThan(0.8);
    expect(mean).toBeLessThan(1.15);
    expect(min).toBeLessThan(0.6); // the foot and the cracks darken
    expect(max).toBeGreaterThan(1.3); // the grain and the speckle lift
  });
});

describe('the generated GLSL is the body above', () => {
  it('three functions, in dependency order, each calling the level below', () => {
    const src = rockFunctionsGlsl();
    const at = (s: string): number => src.indexOf(s);
    expect(at('float rlRockHash(')).toBeGreaterThanOrEqual(0);
    expect(at('float rlRockHash(')).toBeLessThan(at('float rlRockNoise('));
    expect(at('float rlRockNoise(')).toBeLessThan(at('float rlRockFbm('));
    // The fbm takes its footprint as a fourth parameter (the octave fade).
    expect(src).toContain('float rlRockFbm( float x, float y, float z, float w )');
    expect(src.match(/rlRockHash\( /g)?.length).toBe(1 + 8); // its definition and the eight lattice corners
    expect(src.match(/rlRockNoise\( /g)?.length).toBe(1 + 3); // its definition and the three octaves
    for (const lit of ['0.3183099', '17.0', '2.1', '4.3']) expect(src).toContain(lit);
  });
  it('the fragment block: reads the varyings, the derivative and the strength, writes diffuseColor once', () => {
    const src = rockDetailFragmentGlsl();
    for (const s of ['vRockPos.x', 'vRockOrigin.z', 'vRockH', 'length( fwidth( vRockPos ) )', 'uRockDetail']) expect(src).toContain(s);
    // No chip: nothing reads a normal derivative, and the vertex stage no longer carries one.
    expect(src).not.toContain('vRockNrm');
    expect(src.match(/diffuseColor\.rgb = /g)?.length).toBe(1);
    expect(src.match(/rlRockFbm\( /g)?.length).toBe(3);
    expect(src.match(/rlRockHash\( /g)?.length).toBe(1);
    // No reversed smoothstep edges (undefined in GLSL and WGSL): the crack is 1 - smoothstep(0, w, x).
    // The width is 0.015 times the surviving amplitude (the fade), so edge1 is a temporary, never below edge0 (the floor).
    expect(src).toContain('0.015 * ');
    expect(src).toMatch(/smoothstep\( 0\.0, rlR\d+, rlR\d+ \)/);
  });
  it('splices after the three chunks it names, and throws when one is gone', () => {
    const std = THREE.ShaderLib.standard;
    const shader = { vertexShader: std.vertexShader, fragmentShader: std.fragmentShader };
    patchRockDetail(shader);
    expect(shader.vertexShader).toContain(`attribute float ${ROCK_HEIGHT_ATTRIBUTE};`);
    expect(shader.vertexShader.indexOf('vRockOrigin = batchingMatrix[ 3 ].xyz;')).toBeGreaterThan(shader.vertexShader.indexOf('#include <begin_vertex>'));
    expect(shader.fragmentShader.indexOf('uRockDetail')).toBeGreaterThan(shader.fragmentShader.indexOf('#include <common>'));
    expect(shader.fragmentShader.indexOf('diffuseColor.rgb = vec3(')).toBeGreaterThan(shader.fragmentShader.indexOf('#include <color_fragment>'));
    expect(() => patchRockDetail({ vertexShader: 'void main() {}', fragmentShader: std.fragmentShader })).toThrow(/#include <common>/);
  });
});

describe('the rock batch: zero added textures, zero added draws', () => {
  it('rocks only (the lead`s pick: no trees)', () => {
    expect(DETAIL_LAYER_ROLES).toEqual(['rock']);
    expect(['foliage', 'trunk', 'sand'].some(takesDetailLayer)).toBe(false);
  });
  it('one batch per role, as on dev: four draws, the rock batch holding every rock, slab and boulder', () => {
    const g = buildDecorMesh(PLACED, set());
    expect(g.children.map((c) => c.name).sort()).toEqual(['decor-foliage', 'decor-rock', 'decor-sand', 'decor-trunk']);
    expect(g.children.every((c) => (c as THREE.BatchedMesh).isBatchedMesh === true)).toBe(true);
    const rock = g.getObjectByName('decor-rock') as THREE.BatchedMesh;
    expect(rock.instanceCount).toBe(3);
  });
  it('the texture inventory: no material in the decor group holds a texture, and the detail program binds none', () => {
    const g = buildDecorMesh(PLACED, set());
    for (const c of g.children) {
      const m = (c as THREE.Mesh).material as THREE.MeshStandardMaterial;
      for (const v of Object.values(m)) expect((v as THREE.Texture | null)?.isTexture === true).toBe(false);
    }
    const rock = (g.getObjectByName('decor-rock') as THREE.Mesh).material as RockDetailMaterial;
    const std = THREE.ShaderLib.standard;
    const shader = { vertexShader: std.vertexShader, fragmentShader: std.fragmentShader, uniforms: THREE.UniformsUtils.clone(std.uniforms) };
    const before = new Set(Object.keys(shader.uniforms));
    const samplers = (src: string): number => src.match(/\bsampler\w*\b/g)?.length ?? 0;
    const stockSamplers = samplers(shader.fragmentShader) + samplers(shader.vertexShader);
    rock.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    expect(Object.keys(shader.uniforms).filter((k) => !before.has(k))).toEqual(['uRockDetail']);
    expect(typeof rock.rlRockDetail.strength.value).toBe('number');
    expect(samplers(shader.fragmentShader) + samplers(shader.vertexShader)).toBe(stockSamplers);
  });
  it('one detail program: every rock part shares the key, and the key is the census segment the node backend ports', () => {
    const g = buildDecorMesh(PLACED, set());
    const rock = (g.getObjectByName('decor-rock') as THREE.Mesh).material as THREE.Material;
    expect(rock.customProgramCacheKey()).toBe('rl-rock-detail');
    expect(ROCK_DETAIL_KEY).toBe('rl-rock-detail');
    expect(PORTED_MATERIAL_KEYS.has('rl-rock-detail')).toBe(true);
  });
  it('the strength is the renderer`s record by reference: a write lands on every rebuild`s rock program', () => {
    const rec = makeRockDetailUniforms();
    const a = (buildDecorMesh(PLACED, set(), undefined, undefined, false, rec).getObjectByName('decor-rock') as THREE.Mesh).material as RockDetailMaterial;
    const b = (buildDecorMesh(PLACED, set(), undefined, undefined, false, rec).getObjectByName('decor-rock') as THREE.Mesh).material as RockDetailMaterial;
    expect(a.rlRockDetail).toBe(rec);
    expect(b.rlRockDetail).toBe(rec);
    const std = THREE.ShaderLib.standard;
    const shader = { vertexShader: std.vertexShader, fragmentShader: std.fragmentShader, uniforms: THREE.UniformsUtils.clone(std.uniforms) };
    a.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    expect(shader.uniforms.uRockDetail).toBe(rec.strength);
  });
});

describe('rlRockH: the foot is each part`s own', () => {
  it('0 at the foot, 1 at the top of the key`s rock box, written once, rock parts only', () => {
    const rock = box(0.4);
    const bush = box(0.9);
    addRockHeightAttribute([{ role: 'rock', geometry: rock }, { role: 'foliage', geometry: bush }]);
    const h = rock.getAttribute(ROCK_HEIGHT_ATTRIBUTE);
    const pos = rock.getAttribute('position');
    for (let i = 0; i < pos.count; i++) expect(h.getX(i)).toBeCloseTo(pos.getY(i) / 0.4, 6);
    expect(bush.getAttribute(ROCK_HEIGHT_ATTRIBUTE)).toBeUndefined();
    const same = h;
    addRockHeightAttribute([{ role: 'rock', geometry: rock }]);
    expect(rock.getAttribute(ROCK_HEIGHT_ATTRIBUTE)).toBe(same);
  });
  it('a boulder and a pebble both get their foot in their own lowest 16%', () => {
    const g = buildDecorMesh(PLACED, set());
    const rock = g.getObjectByName('decor-rock') as THREE.BatchedMesh;
    const h = rock.geometry.getAttribute(ROCK_HEIGHT_ATTRIBUTE);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < h.count; i++) {
      lo = Math.min(lo, h.getX(i));
      hi = Math.max(hi, h.getX(i));
    }
    expect([lo, hi]).toEqual([0, 1]);
  });
});
