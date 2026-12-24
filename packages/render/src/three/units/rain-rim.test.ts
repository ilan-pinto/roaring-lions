/**
 * The rain rim on KDF figures (GH-871 P4 PR 914, the lead's ruling 1, replacing the flat S-L2 lift):
 * which template builds carry it, what the compiled fragment source is, and what shares what.
 *
 * The pure half (the clone, its cache key, the debug toggle) is in `unit-surface.test.ts`; the
 * calibration model is `tools/src/wet-unit-rim.test.ts`. Oracles here are LITERALS: overcast.1 is
 * `#9FA9B5`, linear (0.34670, 0.39676, 0.46207); the shipped provisional gain 0.4; the power 3.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { buildMeshUnitTemplate } from './mesh-unit';
import { buildVehicleMeshTemplate } from './mesh-vehicle';
import { SURFACE_PARAMS, WET_SURFACE_PARAMS, figureRimFor, setUnitSurfacePass, surfaceTableFor } from './unit-surface';
import { patchSunGlint } from './sun-glint';
import { glslBranch, runGlsl, type GlslValue } from './glsl-eval.test-support';
import { liftWoundedTemplate } from './wounded-read';
import { RAIN_KDF_CHROMA, RAIN_KDF_CONTRAST, RAIN_KDF_EXPOSURE, RAIN_KDF_PLAIN_EXPOSURE, RAIN_KDF_RIM_GAIN, RAIN_KDF_RIM_POWER } from '../weather';
import { exposureCurve, patchRainRim, rainAlbedo, rainReadNow, rimFactor, rimUniforms, setRainRead, setRainRimGain, treatedAlbedo } from './rain-rim';

/** The rim line, as a literal (not read from the module). */
const RIM_ONLY_LINE =
  'totalEmissiveRadiance += uRimColor * uRimGain * pow( 1.0 - saturate( dot( normalize( normal ), isOrthographic ? vec3( 0.0, 0.0, 1.0 ) : normalize( vViewPosition ) ) ), uRimPower );';
/** The treatment lines that precede it under rain (GH-3111: the curve on lightness), as a literal. */
const EXPOSURE_LINES = [
  '#ifdef USE_MAP',
  'float rlLift = uRainExposure;',
  '#else',
  'float rlLift = uRainPlainExposure;',
  '#endif',
  'float rlY = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );',
  'float rlY0 = max( rlY, 0.0001 );',
  'float rlYt = pow( max( min( rlY * rlLift, 1.0 ), 0.0001 ), uRainContrast );',
  'vec3 rlU = pow( max( vec3( dot( vec3( 0.4122214708, 0.5363325363, 0.0514459929 ), diffuseColor.rgb ), dot( vec3( 0.2119034982, 0.6806995451, 0.1073969566 ), diffuseColor.rgb ), dot( vec3( 0.0883024619, 0.2817188376, 0.6299787005 ), diffuseColor.rgb ) ), vec3( 0.0 ) ), vec3( 1.0 / 3.0 ) );',
  'float rlL0 = dot( vec3( 0.2104542553, 0.793617785, -0.0040720468 ), rlU );',
  'vec3 rlV = rlU + ( uRainChroma - 1.0 ) * ( rlU - rlL0 ) + ( pow( rlYt, 1.0 / 3.0 ) - pow( rlY0, 1.0 / 3.0 ) );',
  'vec3 rlD = rlV * rlV * rlV - rlU * rlU * rlU;',
  'vec3 rlLit = max( diffuseColor.rgb + vec3( dot( vec3( 4.0767416621, -3.3077115913, 0.2309699292 ), rlD ), dot( vec3( -1.2684380046, 2.6097574011, -0.3413193965 ), rlD ), dot( vec3( -0.0041960863, -0.7034186147, 1.707614701 ), rlD ) ), vec3( 0.0 ) );',
  'rlLit /= max( max( rlLit.r, max( rlLit.g, rlLit.b ) ), 1.0 );',
  'diffuseColor.rgb = rlYt < rlY ? diffuseColor.rgb * ( rlYt / rlY0 ) : rlLit;',
  '',
].join('\n');
const RIM_LINE = EXPOSURE_LINES + RIM_ONLY_LINE;
const RIM_DECL = 'uniform vec3 uRimColor;\nuniform float uRimGain;\nuniform float uRimPower;\nuniform float uRainExposure;\nuniform float uRainContrast;\nuniform float uRainChroma;\nuniform float uRainPlainExposure;';

afterEach(() => {
  setUnitSurfacePass(true);
  setRainRead({ rimGain: 0, rimPower: 3, exposure: 8, contrast: 1.5, chroma: 1.6, plainExposure: 6 });
});

/** A `GLTFLoader`-shaped result, one mesh per part (the `textured-infantry.test.ts` shape). */
function sceneOf(parts: { role: string; map?: THREE.Texture; name?: string }[]): {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
} {
  const scene = new THREE.Group();
  for (const part of parts) {
    const material = new THREE.MeshStandardMaterial({ color: 0x336699 });
    if (part.map) material.map = part.map;
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    mesh.name = part.name ?? part.role;
    mesh.userData = { rl_role: part.role };
    scene.add(mesh);
  }
  return { scene, animations: [] };
}

// GH-1361: a gunmetal clone (the weapon) now also carries the sun-glint hook, so "has a hook" no longer means "has the rim": ask the rim's own key.
const hasRim = (m: THREE.Material): boolean => m.customProgramCacheKey().includes('rl-unit-rain-rim');
/** The `userData` a material carries apart from the sun glint's mark (which only the glass and gunmetal classes take). */
const marksOf = (m: THREE.Material): Record<string, unknown> => {
  const rest = { ...(m.userData as Record<string, unknown>) };
  delete rest.rlSunGlint;
  return rest;
};
/** A key without the glint segment, which a weapon's clone appends after the rim's. */
const withoutGlint = (key: string): string => key.replace(/\|rl-sun-glint$/, '');
const emissiveOf = (m: THREE.Material): number[] => (m as THREE.MeshStandardMaterial).emissive.toArray();
const PARTS = [{ role: 'uniform' }, { role: 'boot' }, { role: 'weapon' }, { role: 'webbing' }];

/** What the program would be compiled from: three's own meshphysical fragment, then the material's hook. */
function compile(m: THREE.Material): { fragmentShader: string; uniforms: Record<string, { value: unknown }> } {
  const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '', fragmentShader: THREE.ShaderChunk.meshphysical_frag };
  m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  return { fragmentShader: shader.fragmentShader, uniforms: shader.uniforms };
}

describe('which template builds carry the rain rim', () => {
  it('a KDF figure on the wet table: every classified role material is a rim variant, none is lifted', () => {
    const t = buildMeshUnitTemplate(sceneOf(PARTS), 'kdf', 'x.glb', false, undefined, undefined, WET_SURFACE_PARAMS);
    expect(t.materials).toHaveLength(4);
    for (const m of t.materials) {
      expect(hasRim(m)).toBe(true);
      expect(marksOf(m)).toEqual({ rlRainRim: true });
      // The flat lift is gone: the emissive is the base's own (black).
      expect(emissiveOf(m)).toEqual([0, 0, 0]);
    }
  });

  it('a KDF figure with a baked texture (the Meshy camouflage path) takes it too, and the loader\'s own material stays plain', () => {
    const map = new THREE.Texture();
    const gltf = sceneOf([{ role: 'uniform', map }, { role: 'boot', map }, { role: 'weapon' }]);
    const loadedMaterials: THREE.Material[] = [];
    gltf.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && (m.material as THREE.MeshStandardMaterial).map) loadedMaterials.push(m.material as THREE.Material);
    });
    expect(loadedMaterials).toHaveLength(2);
    const t = buildMeshUnitTemplate(gltf, 'kdf', 'inf_squad.glb', true, undefined, undefined, WET_SURFACE_PARAMS);
    // Two loader bases, their two role clones, and the weapon's ramp material.
    expect(t.materials).toHaveLength(5);
    const rimmed = t.materials.filter((m) => !loadedMaterials.includes(m));
    expect(rimmed).toHaveLength(3);
    for (const m of rimmed) expect(hasRim(m)).toBe(true);
    expect(rimmed.filter((m) => (m as THREE.MeshStandardMaterial).map === map)).toHaveLength(2);
    for (const m of loadedMaterials) expect(hasRim(m)).toBe(false);
  });

  it('an enemy and a civilian figure on the wet table are NOT rimmed (the ruling is KDF infantry)', () => {
    for (const faction of ['enemy', 'civilian'] as const) {
      const t = buildMeshUnitTemplate(sceneOf(PARTS), faction, 'x.glb', false, undefined, undefined, WET_SURFACE_PARAMS);
      for (const m of t.materials) {
        expect(hasRim(m)).toBe(false);
        expect(marksOf(m)).toEqual({});
      }
      // ...but they DO take the wet roughness: the table reached them.
      expect((t.materials[0] as THREE.MeshStandardMaterial).roughness).toBe(0.8);
    }
  });

  it('a KDF figure on the shipped table, or the default, or surfaceTableFor(clear), is built exactly as today', () => {
    for (const table of [undefined, SURFACE_PARAMS, surfaceTableFor('clear'), surfaceTableFor(undefined)]) {
      const t = buildMeshUnitTemplate(sceneOf(PARTS), 'kdf', 'x.glb', false, undefined, undefined, table);
      for (const m of t.materials) {
        const std = m as THREE.MeshStandardMaterial;
        expect(hasRim(std)).toBe(false);
        expect(emissiveOf(std)).toEqual([0, 0, 0]);
        expect(std.emissiveIntensity).toBe(1);
        expect(std.emissiveMap).toBeNull();
        expect(marksOf(std)).toEqual({});
        // Compiling it changes nothing: the dry source is three's own (a weapon's, three's own plus the sun-glint splice and nothing of the rim).
        const own = THREE.ShaderChunk.meshphysical_frag;
        expect(compile(std).fragmentShader).toBe(std.userData.rlSunGlint === true ? patchSunGlint(own) : own);
      }
      const byRole = new Map(t.materials.map((m, i) => [PARTS[i].role, m as THREE.MeshStandardMaterial]));
      // today's literals: cloth 0.92, leather 0.7, gunmetal 0.42 / 0.45, gear 0.8
      expect(byRole.get('uniform')!.roughness).toBe(0.92);
      expect(byRole.get('boot')!.roughness).toBe(0.7);
      expect(byRole.get('weapon')!.roughness).toBe(0.42);
      expect(byRole.get('weapon')!.metalness).toBe(0.45);
      expect(byRole.get('webbing')!.roughness).toBe(0.8);
    }
  });

  it('a vehicle on the wet table is NOT rimmed (it takes the wet roughness only)', () => {
    const gltf = sceneOf([
      { role: 'hull', name: 'hull_hull' },
      { role: 'metal', name: 'turret_metal' },
    ]);
    const t = buildVehicleMeshTemplate(gltf, 'mbt_lavi', false, undefined, WET_SURFACE_PARAMS);
    expect(t.materials.length).toBeGreaterThan(0);
    for (const m of t.materials) {
      expect(hasRim(m)).toBe(false);
      expect(emissiveOf(m)).toEqual([0, 0, 0]);
    }
    expect(
      t.materials.some((m) => (m as THREE.MeshStandardMaterial).roughness === 0.52),
      'the wet armour roughness reached the hull'
    ).toBe(true);
  });
});

describe('the compiled fragment source', () => {
  it('three\'s meshphysical fragment has the chunks the patch relies on, in the order it relies on', () => {
    const src = THREE.ShaderChunk.meshphysical_frag;
    expect(src).toContain('varying vec3 vViewPosition;');
    const normalAt = src.indexOf('#include <normal_fragment_begin>');
    const emissiveAt = src.indexOf('#include <emissivemap_fragment>');
    const outgoingAt = src.indexOf('vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;');
    expect(normalAt).toBeGreaterThan(0);
    expect(emissiveAt).toBeGreaterThan(normalAt);
    expect(outgoingAt).toBeGreaterThan(emissiveAt);
  });

  it('the wet KDF variant carries the rim lines; strip them and it equals the dry source', () => {
    const t = buildMeshUnitTemplate(sceneOf(PARTS), 'kdf', 'x.glb', false, undefined, undefined, WET_SURFACE_PARAMS);
    const dry = THREE.ShaderChunk.meshphysical_frag;
    for (const m of t.materials) {
      const wet = compile(m).fragmentShader;
      expect(wet).not.toBe(dry);
      expect(wet).toContain(RIM_LINE);
      expect(wet).toContain(RIM_DECL);
      // (A weapon's clone also carries the sun-glint splice, GH-1361: the dry source it strips back to is three's own plus that.)
      const stripped = wet.replace(`\n${RIM_DECL}`, '').replace(`\n${RIM_LINE}`, '');
      expect(stripped).toBe(m.userData.rlSunGlint === true ? patchSunGlint(dry) : dry);
      expect(wet).toContain(EXPOSURE_LINES);
      // The rim line sits right after the emissive map chunk and before the lights sum into outgoingLight.
      expect(wet.indexOf(RIM_LINE)).toBeGreaterThan(wet.indexOf('#include <emissivemap_fragment>'));
      expect(wet.indexOf(RIM_LINE)).toBeLessThan(wet.indexOf('vec3 outgoingLight'));
    }
  });

  it('patchRainRim throws, naming the chunk, when three\'s source has no place for the rim', () => {
    expect(() => patchRainRim('void main() {}')).toThrow(/#include <common>/);
    expect(() => patchRainRim('#include <common>\nvoid main() {}')).toThrow(/#include <emissivemap_fragment>/);
  });

  it('the rim variant has its own program key, distinct from a plain wet clone\'s and the dry one\'s', () => {
    const rim = buildMeshUnitTemplate(sceneOf(PARTS), 'kdf', 'x.glb', false, undefined, undefined, WET_SURFACE_PARAMS);
    const plain = buildMeshUnitTemplate(sceneOf(PARTS), 'enemy', 'x.glb', false, undefined, undefined, WET_SURFACE_PARAMS);
    const dry = buildMeshUnitTemplate(sceneOf(PARTS), 'kdf', 'x.glb', false, undefined, undefined, SURFACE_PARAMS);
    const keys = new Set([...rim.materials, ...plain.materials, ...dry.materials].map((m) => m.customProgramCacheKey()));
    // The rim and the plain/dry clones of the three non-gunmetal roles are two keys; the weapon adds its glint variant of each (GH-1361): four.
    expect(keys.size).toBe(4);
    for (const m of rim.materials) expect(withoutGlint(m.customProgramCacheKey()).endsWith('|rl-unit-rain-rim')).toBe(true);
  });
});

describe('the shared uniforms', () => {
  it('every rim material compiles with the SAME uniform objects, so one write moves them all', () => {
    const a = buildMeshUnitTemplate(sceneOf(PARTS), 'kdf', 'a.glb', false, undefined, undefined, WET_SURFACE_PARAMS);
    const b = buildMeshUnitTemplate(sceneOf(PARTS), 'kdf', 'b.glb', false, undefined, undefined, WET_SURFACE_PARAMS);
    const all = [...a.materials, ...b.materials].map((m) => compile(m).uniforms);
    expect(all).toHaveLength(8);
    for (const u of all) {
      expect(u.uRimGain).toBe(all[0].uRimGain);
      expect(u.uRimColor).toBe(all[0].uRimColor);
      expect(u.uRimPower).toBe(all[0].uRimPower);
    }
    expect(all[0].uRimGain).toBe(rimUniforms().gain);
    expect(all[0].uRimGain.value).toBe(0);
    setRainRimGain(0.9);
    for (const u of all) expect(u.uRimGain.value).toBe(0.9);
  });

  it('carries overcast.1 in linear, the shipped gain 0 (the rim is OFF since the 1 Nov ruling; 0.6 was look 4) and power 3 (literals)', () => {
    const u = rimUniforms();
    expect(u.colour.value.r).toBeCloseTo(0.3467, 4);
    expect(u.colour.value.g).toBeCloseTo(0.39676, 4);
    expect(u.colour.value.b).toBeCloseTo(0.46207, 4);
    // The constants themselves (the afterEach above restores 0, so the uniform alone would not catch a default that moved).
    expect(RAIN_KDF_RIM_GAIN).toBe(0);
    expect(RAIN_KDF_RIM_POWER).toBe(3);
    expect(u.gain.value).toBe(0);
    expect(u.power.value).toBe(3);
  });

  it('gain 0 is no rim contribution: the debug layer off writes 0 into every compiled program\'s uniform', () => {
    const t = buildMeshUnitTemplate(sceneOf(PARTS), 'kdf', 'x.glb', false, undefined, undefined, WET_SURFACE_PARAMS);
    const gains = t.materials.map((m) => compile(m).uniforms.uRimGain);
    setUnitSurfacePass(false);
    for (const g of gains) expect(g.value).toBe(0);
    setUnitSurfacePass(true);
    setRainRimGain(0.6);
    for (const g of gains) expect(g.value).toBe(0.6);
  });
});

describe('the wounded copy keeps the rim', () => {
  it('a wounded KDF copy under rain carries the rim AND the floor, with both program keys and the shared uniforms', () => {
    const t = buildMeshUnitTemplate(sceneOf(PARTS), 'kdf', 'x.glb', false, undefined, undefined, WET_SURFACE_PARAMS);
    const rimmed = t.materials.map((m) => compile(m).uniforms.uRimGain);
    const copies = liftWoundedTemplate(t.root);
    expect(copies).toHaveLength(4);
    for (const c of copies) {
      const { fragmentShader, uniforms } = compile(c);
      expect(fragmentShader).toContain(RIM_LINE);
      expect(fragmentShader).toContain('uniform float uWoundedFloor;');
      expect(uniforms.uRimGain).toBe(rimmed[0]);
      expect(uniforms.uWoundedFloor).toBeDefined();
      const key = c.customProgramCacheKey();
      expect(key).toContain('|rl-unit-rain-rim|');
      expect(key.endsWith('|rl-wounded-floor')).toBe(true);
    }
  });

  it('a wounded copy of a DRY figure has the floor and no rim', () => {
    const t = buildMeshUnitTemplate(sceneOf(PARTS), 'kdf', 'x.glb', false, undefined, undefined, SURFACE_PARAMS);
    for (const c of liftWoundedTemplate(t.root)) {
      const { fragmentShader, uniforms } = compile(c);
      expect(fragmentShader).not.toContain('uRimGain');
      expect(uniforms.uRimGain).toBeUndefined();
      expect(fragmentShader).toContain('uniform float uWoundedFloor;');
      expect(c.customProgramCacheKey()).not.toContain('rl-unit-rain-rim');
    }
  });
});

describe('the view vector: orthographic like three\'s own lights', () => {
  it('the game camera is orthographic and three uses (0, 0, 1) for it: the rim line uses the same expression', () => {
    expect(THREE.ShaderChunk.lights_fragment_begin).toContain('( isOrthographic ) ? vec3( 0, 0, 1 ) : normalize( vViewPosition )');
    expect(RIM_ONLY_LINE).toContain('isOrthographic ? vec3( 0.0, 0.0, 1.0 ) : normalize( vViewPosition )');
    const t = buildMeshUnitTemplate(sceneOf(PARTS), 'kdf', 'x.glb', false, undefined, undefined, WET_SURFACE_PARAMS);
    for (const m of t.materials) expect(compile(m).fragmentShader).toContain('isOrthographic ? vec3( 0.0, 0.0, 1.0 ) : normalize( vViewPosition )');
  });

  it('three declares `uniform bool isOrthographic;` in both the vertex and the fragment prefix (so the fragment can use it)', () => {
    const src = readFileSync(new URL('../../../node_modules/three/src/renderers/webgl/WebGLProgram.js', import.meta.url), 'utf8');
    expect(src.split('uniform bool isOrthographic;').length - 1).toBe(2);
  });

  it('orthographic: the factor at one normal is the same at view-space x = 0 and x = 40 (literal 0.008 = 0.2^3)', () => {
    const n: [number, number, number] = [0.6, 0, 0.8];
    expect(rimFactor(n, [0, 0, 120], true, 3)).toBeCloseTo(0.008, 9);
    expect(rimFactor(n, [40, 0, 120], true, 3)).toBeCloseTo(0.008, 9);
    expect(rimFactor(n, [-40, 25, 120], true, 3)).toBe(rimFactor(n, [0, 0, 120], true, 3));
  });

  it('perspective: the view vector is normalize(vViewPosition), so the same normal DOES depend on x (literal 1.35e-4 at x = 40)', () => {
    const n: [number, number, number] = [0.6, 0, 0.8];
    expect(rimFactor(n, [0, 0, 120], false, 3)).toBeCloseTo(0.008, 9);
    expect(rimFactor(n, [40, 0, 120], false, 3)).toBeCloseTo(1.35e-4, 6);
  });

  it('the silhouette edge is 1, a face-on normal 0, and the dot is clamped (a back-facing normal is 1)', () => {
    expect(rimFactor([1, 0, 0], [0, 0, 120], true, 3)).toBe(1);
    expect(rimFactor([0, 0, 1], [0, 0, 120], true, 3)).toBe(0);
    expect(rimFactor([0, 0, -1], [0, 0, 120], true, 3)).toBe(1);
  });
});

describe('the exposure and contrast (the readability treatment)', () => {
  it('ship 8, 1.5 and 1.6 (GH-3111, the lead\'s light khaki), and the uniforms carry them (literals: the afterEach restores them, so the uniform alone would not catch a default that moved)', () => {
    expect(RAIN_KDF_EXPOSURE).toBe(8);
    expect(RAIN_KDF_CONTRAST).toBe(1.5);
    expect(RAIN_KDF_CHROMA).toBe(1.6);
    expect(RAIN_KDF_PLAIN_EXPOSURE).toBe(6);
    const u = rimUniforms();
    expect(u.exposure.value).toBe(8);
    expect(u.contrast.value).toBe(1.5);
    expect(u.chroma.value).toBe(1.6);
    expect(u.plainExposure.value).toBe(6);
  });

  it('the exposure: 1 is the identity, a dark albedo gains k, and nothing passes 1 (literals)', () => {
    expect(exposureCurve(0.3, 1)).toBeCloseTo(0.3, 12);
    expect(exposureCurve(0.02, 8)).toBeCloseTo(0.16, 12);
    expect(exposureCurve(0.5, 8)).toBe(1);
    expect(exposureCurve(1, 8)).toBe(1);
    for (const a of [0.001, 0.05, 0.3, 0.9, 1]) expect(exposureCurve(a, 8)).toBeLessThanOrEqual(1);
    // Monotone: the camouflage keeps its ORDER (up to the cap).
    expect(exposureCurve(0.02, 8)).toBeLessThan(exposureCurve(0.05, 8));
    expect(exposureCurve(0.05, 8)).toBeLessThan(exposureCurve(0.1, 8));
  });

  it('the contrast puts the darks back: at k = 8, gamma 1.5 darkens a dark albedo by more than a bright one (literals)', () => {
    expect(treatedAlbedo(0.02, 8, 1.5)).toBeCloseTo(0.16 ** 1.5, 12);
    expect(treatedAlbedo(0.02, 8, 1.5) / exposureCurve(0.02, 8)).toBeLessThan(treatedAlbedo(0.1, 8, 1.5) / exposureCurve(0.1, 8));
    expect(treatedAlbedo(0.3, 1, 1)).toBeCloseTo(0.3, 12);
  });

  it('the debug layer off is neutral: gain 0, exposure 1, contrast 1, colour strength 1 in every compiled program; on, the shipped values', () => {
    const t = buildMeshUnitTemplate(sceneOf(PARTS), 'kdf', 'x.glb', false, undefined, undefined, WET_SURFACE_PARAMS);
    const us = t.materials.map((m) => compile(m).uniforms);
    setUnitSurfacePass(false);
    for (const u of us) {
      expect(u.uRimGain.value).toBe(0);
      expect(u.uRainExposure.value).toBe(1);
      expect(u.uRainContrast.value).toBe(1);
      expect(u.uRainChroma.value).toBe(1);
      expect(u.uRainPlainExposure.value).toBe(1);
    }
    setUnitSurfacePass(true);
    for (const u of us) {
      expect(u.uRimGain.value).toBe(0);
      expect(u.uRainExposure.value).toBe(8);
      expect(u.uRainContrast.value).toBe(1.5);
      expect(u.uRainChroma.value).toBe(1.6);
      expect(u.uRainPlainExposure.value).toBe(6);
    }
  });

  it('setRainRead moves every figure at once, reads back, and refuses a value out of range', () => {
    const t = buildMeshUnitTemplate(sceneOf(PARTS), 'kdf', 'x.glb', false, undefined, undefined, WET_SURFACE_PARAMS);
    const us = t.materials.map((m) => compile(m).uniforms);
    setRainRead({ rimGain: 0.2, rimPower: 1.5, exposure: 4, contrast: 1, chroma: 1.2, plainExposure: 5 });
    for (const u of us) {
      expect(u.uRimGain.value).toBe(0.2);
      expect(u.uRimPower.value).toBe(1.5);
      expect(u.uRainExposure.value).toBe(4);
      expect(u.uRainContrast.value).toBe(1);
      expect(u.uRainChroma.value).toBe(1.2);
      expect(u.uRainPlainExposure.value).toBe(5);
    }
    expect(rainReadNow()).toEqual({ rimGain: 0.2, rimPower: 1.5, exposure: 4, contrast: 1, chroma: 1.2, plainExposure: 5 });
    expect(() => setRainRead({ rimGain: 0.2, rimPower: 3, exposure: 0, contrast: 1, chroma: 1, plainExposure: 5 })).toThrow(/exposure/);
    expect(() => setRainRead({ rimGain: 0.2, rimPower: 3, exposure: 4, contrast: Number.NaN, chroma: 1, plainExposure: 5 })).toThrow(/contrast/);
  });

  it('a figure that is not a rim figure (an enemy, a vehicle, a dry KDF) has no exposure uniform', () => {
    for (const [faction, table] of [['enemy', WET_SURFACE_PARAMS], ['kdf', SURFACE_PARAMS]] as const) {
      const t = buildMeshUnitTemplate(sceneOf(PARTS), faction, 'x.glb', false, undefined, undefined, table);
      for (const m of t.materials) {
        const { fragmentShader, uniforms } = compile(m);
        expect(fragmentShader).not.toContain('uRainExposure');
        expect(uniforms.uRainExposure).toBeUndefined();
      }
    }
  });
});

describe('the edges of the treatment (the survivors of the first review)', () => {
  it('setRainRead accepts the largest exposure (16) and contrast (3) and the smallest exposure (0.25), and refuses a hair past each', () => {
    expect(() => setRainRead({ rimGain: 0, rimPower: 3, exposure: 16, contrast: 3, chroma: 3, plainExposure: 5 })).not.toThrow();
    expect(() => setRainRead({ rimGain: 0, rimPower: 3, exposure: 0.25, contrast: 0.1, chroma: 0, plainExposure: 5 })).not.toThrow();
    expect(() => setRainRead({ rimGain: 0, rimPower: 3, exposure: 16.01, contrast: 1, chroma: 1, plainExposure: 5 })).toThrow(/exposure/);
    expect(() => setRainRead({ rimGain: 0, rimPower: 3, exposure: 0.24, contrast: 1, chroma: 1, plainExposure: 5 })).toThrow(/exposure/);
    expect(() => setRainRead({ rimGain: 0, rimPower: 3, exposure: 6, contrast: 3.01, chroma: 1, plainExposure: 5 })).toThrow(/contrast/);
    expect(() => setRainRead({ rimGain: 0, rimPower: 3, exposure: 6, contrast: 0, chroma: 1, plainExposure: 5 })).toThrow(/contrast/);
    expect(() => setRainRead({ rimGain: 0, rimPower: 3, exposure: 6, contrast: 1, chroma: 3.01, plainExposure: 5 })).toThrow(/chroma/);
    expect(() => setRainRead({ rimGain: 0, rimPower: 3, exposure: 6, contrast: 1, chroma: -0.01, plainExposure: 5 })).toThrow(/chroma/);
    expect(() => setRainRead({ rimGain: 0, rimPower: 3, exposure: 6, contrast: 1, chroma: 1, plainExposure: 16.01 })).toThrow(/plainExposure/);
    expect(() => setRainRead({ rimGain: 0, rimPower: 3, exposure: 6, contrast: 1, chroma: 1, plainExposure: 0.24 })).toThrow(/plainExposure/);
    // A rejected write moves nothing.
    expect(rainReadNow().exposure).toBe(0.25);
  });

  it('treatedAlbedo floors an albedo of 0 at 0.0001 before the gamma (the shader\'s max), so black stays a hair above 0', () => {
    expect(treatedAlbedo(0, 6, 1.5)).toBeCloseTo(0.0001 ** 1.5, 15);
    expect(treatedAlbedo(0, 6, 1.5)).toBeGreaterThan(0);
    expect(treatedAlbedo(0, 1, 1)).toBeCloseTo(0.0001, 15);
  });

  it('a rim material first built while the unit-surface layer is OFF starts neutral: gain 0, exposure 1, contrast 1, colour strength 1', async () => {
    vi.resetModules();
    const fresh = await import('./rain-rim');
    fresh.setRainRimPass(false);
    const u = fresh.rimUniforms();
    expect([u.gain.value, u.exposure.value, u.contrast.value, u.chroma.value, u.plainExposure.value]).toEqual([0, 1, 1, 1, 1]);
    fresh.setRainRimPass(true);
    expect([u.gain.value, u.exposure.value, u.contrast.value, u.chroma.value, u.plainExposure.value]).toEqual([0, 8, 1.5, 1.6, 6]);
  });
});

describe('GH-3111: under rain the curve moves lightness, and the colour keeps its hue', () => {
  type V = [number, number, number];
  const srgb = (c: number): number => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  const lin = (r: number, g: number, b: number): V => [srgb(r), srgb(g), srgb(b)];
  /** OKLab, this file's own copy. */
  const lab = ([r, g, b]: V): V => {
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const hue = (c: V): number => (Math.atan2(lab(c)[2], lab(c)[1]) * 180) / Math.PI;
  /** A Meshy uniform's dry mean (the Rifle Squad's bake), a green, a face, a weapon's ramp grey-blue, a pale cloth. */
  const SAMPLES: V[] = [lin(106, 87, 54), lin(78, 84, 56), lin(150, 110, 85), lin(58, 62, 66), lin(170, 160, 130)];

  it('the Rifle Squad uniform, a green, a face and a shaded fold as they ship, as literals computed outside this code', () => {
    const want: [V, V][] = [
      [[0.144128, 0.095307, 0.036889], [0.981067, 0.695527, 0.334221]],
      [[0.076185, 0.088656, 0.039546], [0.50338, 0.574594, 0.294631]],
      [[0.304987, 0.155926, 0.090842], [1, 0.540746, 0.33454]],
      [[0.03, 0.022, 0.01], [0.104073, 0.074859, 0.031805]],
    ];
    for (const [dry, wet] of want) rainAlbedo(dry, 8, 1.5, 1.6).forEach((v, i) => expect(v).toBeCloseTo(wet[i] as number, 4));
  });

  it('OKLab a and b are the dry ones times the colour strength, on every sample that needs no fitting', () => {
    let read = 0;
    for (const chroma of [1, 1.6]) {
      for (const c of SAMPLES) {
        const out = rainAlbedo(c, 4, 1.5, chroma);
        if (Math.max(...out) > 0.999999) continue;
        read++;
        expect(lab(out)[1]).toBeCloseTo(lab(c)[1] * chroma, 6);
        expect(lab(out)[2]).toBeCloseTo(lab(c)[2] * chroma, 6);
        expect(lab(out)[0]).toBeGreaterThan(lab(c)[0]);
      }
    }
    expect(read).toBeGreaterThanOrEqual(6);
  });

  it('where the per-channel curve turned the uniform by more than 4 degrees of hue, this one does not turn it', () => {
    const c = SAMPLES[0] as V;
    const channel = c.map((v) => treatedAlbedo(v, 8, 1.5)) as V;
    expect(Math.abs(hue(channel) - hue(c))).toBeGreaterThan(4);
    expect(Math.abs(hue(rainAlbedo(c, 8, 1.5, 1.6)) - hue(c))).toBeLessThan(0.01);
  });

  it('a grey comes out exactly as the per-channel curve made it, so the colour strength adds no tint', () => {
    for (const v of [0.02, 0.1, 0.5]) for (const out of rainAlbedo([v, v, v], 8, 1.5, 1.6)) expect(out).toBeCloseTo(treatedAlbedo(v, 8, 1.5), 5);
  });

  it('nothing passes 1: a colour that would has all three channels divided by the largest, not each cut at 1', () => {
    const out = rainAlbedo([0.6, 0.12, 0.02], 8, 1.5, 1.6);
    [1, 0.211812, 0.042619].forEach((v, i) => expect(out[i]).toBeCloseTo(v, 4));
  });

  it('a texel the curve darkens keeps its channel ratios', () => {
    const dark: V = [0.0015, 0.001, 0.0005];
    const out = rainAlbedo(dark, 8, 1.5, 1.6);
    expect(out[0]).toBeLessThan(dark[0]);
    expect(out[1] / out[0]).toBeCloseTo(2 / 3, 9);
    expect(out[2] / out[0]).toBeCloseTo(1 / 3, 9);
  });

  it('neutral knobs are an exact identity, black included', () => {
    for (const c of [...SAMPLES, [0, 0, 0] as V, [1, 1, 1] as V]) expect(rainAlbedo(c, 1, 1, 1)).toEqual(c);
  });
});

describe('GH-3111: a part with no texture keeps its own, lower brightness', () => {
  /** The compiled albedo lines of one material, run on a colour with the shipped knobs. `mapMix` is a merged team's per-vertex number. */
  const drawn = (m: THREE.Material, dry: [number, number, number], mapMix?: number): number[] => {
    const { fragmentShader, uniforms } = compile(m);
    const main = fragmentShader.slice(fragmentShader.indexOf('#include <emissivemap_fragment>') + 31);
    const lines = glslBranch(main.slice(0, main.indexOf('totalEmissiveRadiance')), (m as THREE.MeshStandardMaterial).map ? ['USE_MAP'] : []);
    const env: Record<string, GlslValue> = { diffuseColor: dry };
    for (const n of ['uRainExposure', 'uRainContrast', 'uRainChroma', 'uRainPlainExposure']) env[n] = uniforms[n].value as number;
    if (mapMix !== undefined) env.vRlLook = [0.5, 0, 1, mapMix];
    return runGlsl(lines, env).diffuseColor as number[];
  };
  /** The gunmetal of a rifle, a pouch or a radio with no bake: `#5C625F`. */
  const GUNMETAL: [number, number, number] = [0.107023, 0.122139, 0.114435];

  it('a flat rifle is the pale grey rain draws today, not near-white; the same grey on a texture takes the khaki lift', () => {
    const flat = buildMeshUnitTemplate(sceneOf(PARTS), 'kdf', 'x.glb', false, undefined, undefined, WET_SURFACE_PARAMS);
    for (const m of flat.materials) [0.546352, 0.617758, 0.581367].forEach((v, i) => expect(drawn(m, GUNMETAL)[i]).toBeCloseTo(v, 3));
    const baked = buildMeshUnitTemplate(sceneOf([{ role: 'weapon', map: new THREE.Texture() }]), 'kdf', 'x.glb', true, undefined, undefined, WET_SURFACE_PARAMS);
    const rimmed = baked.materials.filter(hasRim);
    expect(rimmed).toHaveLength(1);
    [0.856, 0.947, 0.897].forEach((v, i) => expect(Math.abs((drawn(rimmed[0] as THREE.Material, GUNMETAL)[i] as number) - v)).toBeLessThan(0.02));
  });

  it('a merge that holds both decides it a vertex at a time, on the number that already says whether the part samples the bake', () => {
    const src = `#include <common>\nvarying vec4 vRlLook;\nvoid main() {\n#include <emissivemap_fragment>\n}`;
    const patched = patchRainRim(src);
    expect(patched).toContain('float rlLift = mix( uRainPlainExposure, uRainExposure, vRlLook.w );');
    const lines = glslBranch(patched.slice(patched.indexOf('<emissivemap_fragment>') + 23, patched.indexOf('totalEmissiveRadiance')), ['USE_MAP']);
    const at = (w: number): GlslValue | undefined =>
      runGlsl(lines, { diffuseColor: GUNMETAL, uRainExposure: 8, uRainContrast: 1.5, uRainChroma: 1.6, uRainPlainExposure: 6, vRlLook: [0.5, 0, 1, w] }).diffuseColor;
    const flat = at(0) as number[];
    [0.546352, 0.617758, 0.581367].forEach((v, i) => expect(flat[i]).toBeCloseTo(v, 3));
    expect((at(1) as number[])[0]).toBeGreaterThan(0.8);
  });

  it('a team merged with no bake at all (the wounded man) compiles the plain branch', () => {
    expect(patchRainRim('#include <common>\nvarying vec4 vRlLook;\n#include <emissivemap_fragment>')).toContain('#else\nfloat rlLift = uRainPlainExposure;\n#endif');
  });
});

describe('GH-3111: the two flavours share a program key, so no renderer may build both', () => {
  it('for every weather, environment and dusk-read choice, a table hands out at most one flavour', () => {
    for (const weather of ['clear', 'rain', undefined] as const) {
      for (const env of [false, true]) {
        for (const dusk of [false, true]) {
          const table = surfaceTableFor(weather, env, dusk);
          const flavours = new Set(['kdf', 'enemy', 'civilian'].map((f) => figureRimFor(table, f)).filter(Boolean));
          expect(flavours.size, `${String(weather)} env=${env} dusk=${dusk}`).toBeLessThanOrEqual(1);
        }
      }
    }
    expect(figureRimFor(surfaceTableFor('rain', false, true), 'kdf')).toBe('rain');
  });

  it('dusk keeps the per-channel lines, rain takes the lightness ones', () => {
    const src = '#include <common>\nvoid main() {\n#include <emissivemap_fragment>\n}';
    const perChannel =
      'diffuseColor.rgb = min( diffuseColor.rgb * uRainExposure, vec3( 1.0 ) );\n' +
      'diffuseColor.rgb = pow( max( diffuseColor.rgb, vec3( 0.0001 ) ), vec3( uRainContrast ) );\n';
    expect(patchRainRim(src, 'dusk')).toContain(perChannel + RIM_ONLY_LINE);
    expect(patchRainRim(src, 'dusk')).not.toContain('rlY');
    expect(patchRainRim(src)).toContain(RIM_LINE);
    expect(patchRainRim(src)).not.toContain(perChannel);
  });
});
