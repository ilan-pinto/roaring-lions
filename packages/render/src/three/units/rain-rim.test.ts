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
import { SURFACE_PARAMS, WET_SURFACE_PARAMS, setUnitSurfacePass, surfaceTableFor } from './unit-surface';
import { patchSunGlint } from './sun-glint';
import { liftWoundedTemplate } from './wounded-read';
import { RAIN_KDF_CONTRAST, RAIN_KDF_EXPOSURE, RAIN_KDF_RIM_GAIN, RAIN_KDF_RIM_POWER } from '../weather';
import { exposureCurve, patchRainRim, rainReadNow, rimFactor, rimUniforms, setRainEnemyRead, setRainRead, setRainRimGain, treatedAlbedo } from './rain-rim';

/** The rim line, as a literal (not read from the module). */
const RIM_ONLY_LINE =
  'totalEmissiveRadiance += uRimColor * uRimGain * pow( 1.0 - saturate( dot( normalize( normal ), isOrthographic ? vec3( 0.0, 0.0, 1.0 ) : normalize( vViewPosition ) ) ), uRimPower );';
/** The exposure and contrast lines that precede it (cheap-wet follow-up; the rim line alone was PR 914's). */
const EXPOSURE_LINES =
  'diffuseColor.rgb = min( diffuseColor.rgb * uRainExposure, vec3( 1.0 ) );\n' +
  'diffuseColor.rgb = pow( max( diffuseColor.rgb, vec3( 0.0001 ) ), vec3( uRainContrast ) );\n';
const RIM_LINE = EXPOSURE_LINES + RIM_ONLY_LINE;
const RIM_DECL = 'uniform vec3 uRimColor;\nuniform float uRimGain;\nuniform float uRimPower;\nuniform float uRainExposure;\nuniform float uRainContrast;';

afterEach(() => {
  setUnitSurfacePass(true);
  setRainRead({ rimGain: 0, rimPower: 3, exposure: 6, contrast: 1.5 });
  setRainEnemyRead({ rimGain: 0, rimPower: 3, exposure: 2.5, contrast: 1 });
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
  delete rest.rlSunGlintTier;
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

  it('a civilian figure on the wet table is NOT treated, and still takes the wet roughness', () => {
    const t = buildMeshUnitTemplate(sceneOf(PARTS), 'civilian', 'x.glb', false, undefined, undefined, WET_SURFACE_PARAMS);
    for (const m of t.materials) {
      expect(hasRim(m)).toBe(false);
      expect(marksOf(m)).toEqual({});
    }
    expect((t.materials[0] as THREE.MeshStandardMaterial).roughness).toBe(0.8);
  });

  it('GH-3059: an enemy figure takes the treatment in its OWN flavour and numbers, and a KDF write moves none of them', () => {
    const t = buildMeshUnitTemplate(sceneOf(PARTS), 'enemy', 'x.glb', false, undefined, undefined, WET_SURFACE_PARAMS);
    expect(t.materials.length).toBeGreaterThan(0);
    for (const m of t.materials) {
      expect(hasRim(m)).toBe(true);
      expect(marksOf(m)).toEqual({ rlRainRim: true, rlRimFlavour: 'rain-enemy' });
      const { uniforms } = compile(m);
      expect([uniforms.uRainExposure.value, uniforms.uRainContrast.value, uniforms.uRimGain.value, uniforms.uRimPower.value]).toEqual([2.5, 1, 0, 3]);
      setRainRead({ rimGain: 0.4, rimPower: 2, exposure: 9, contrast: 2 });
      expect(uniforms.uRainExposure.value).toBe(2.5);
      setRainEnemyRead({ rimGain: 0, rimPower: 3, exposure: 4, contrast: 1.2 });
      expect([uniforms.uRainExposure.value, uniforms.uRainContrast.value]).toEqual([4, 1.2]);
      expect(rainReadNow().exposure).toBe(9);
      setUnitSurfacePass(false);
      expect([uniforms.uRainExposure.value, uniforms.uRainContrast.value]).toEqual([1, 1]);
      setUnitSurfacePass(true);
      expect(uniforms.uRainExposure.value).toBe(4);
      setRainEnemyRead({ rimGain: 0, rimPower: 3, exposure: 2.5, contrast: 1 });
    }
  });

  it('GH-3059: a freshly loaded module ships the enemy at 2.5 and 1, rim off, and the KDF at its ruled 6 and 1.5', async () => {
    vi.resetModules(); // the resets above write the knobs, so only a fresh module shows what ships
    const fresh = await import('./rain-rim');
    expect(fresh.rainEnemyReadNow()).toEqual({ rimGain: 0, rimPower: 3, exposure: 2.5, contrast: 1 });
    expect(fresh.rainReadNow()).toEqual({ rimGain: 0, rimPower: 3, exposure: 6, contrast: 1.5 });
  });

  it('GH-3059: a dry enemy figure is built exactly as today (no hook, no mark)', () => {
    for (const table of [undefined, SURFACE_PARAMS, surfaceTableFor('clear'), surfaceTableFor(undefined, true)]) {
      const t = buildMeshUnitTemplate(sceneOf(PARTS), 'enemy', 'x.glb', false, undefined, undefined, table);
      for (const m of t.materials) expect(hasRim(m)).toBe(false);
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
  it('ship 6 and 1.5, and the uniforms carry them (literals: the afterEach restores them, so the uniform alone would not catch a default that moved)', () => {
    expect(RAIN_KDF_EXPOSURE).toBe(6);
    expect(RAIN_KDF_CONTRAST).toBe(1.5);
    const u = rimUniforms();
    expect(u.exposure.value).toBe(6);
    expect(u.contrast.value).toBe(1.5);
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

  it('the debug layer off is neutral: gain 0, exposure 1, contrast 1 in every compiled program; on, the shipped values', () => {
    const t = buildMeshUnitTemplate(sceneOf(PARTS), 'kdf', 'x.glb', false, undefined, undefined, WET_SURFACE_PARAMS);
    const us = t.materials.map((m) => compile(m).uniforms);
    setUnitSurfacePass(false);
    for (const u of us) {
      expect(u.uRimGain.value).toBe(0);
      expect(u.uRainExposure.value).toBe(1);
      expect(u.uRainContrast.value).toBe(1);
    }
    setUnitSurfacePass(true);
    for (const u of us) {
      expect(u.uRimGain.value).toBe(0);
      expect(u.uRainExposure.value).toBe(6);
      expect(u.uRainContrast.value).toBe(1.5);
    }
  });

  it('setRainRead moves every figure at once, reads back, and refuses a value out of range', () => {
    const t = buildMeshUnitTemplate(sceneOf(PARTS), 'kdf', 'x.glb', false, undefined, undefined, WET_SURFACE_PARAMS);
    const us = t.materials.map((m) => compile(m).uniforms);
    setRainRead({ rimGain: 0.2, rimPower: 1.5, exposure: 4, contrast: 1 });
    for (const u of us) {
      expect(u.uRimGain.value).toBe(0.2);
      expect(u.uRimPower.value).toBe(1.5);
      expect(u.uRainExposure.value).toBe(4);
      expect(u.uRainContrast.value).toBe(1);
    }
    expect(rainReadNow()).toEqual({ rimGain: 0.2, rimPower: 1.5, exposure: 4, contrast: 1 });
    expect(() => setRainRead({ rimGain: 0.2, rimPower: 3, exposure: 0, contrast: 1 })).toThrow(/exposure/);
    expect(() => setRainRead({ rimGain: 0.2, rimPower: 3, exposure: 4, contrast: Number.NaN })).toThrow(/contrast/);
  });

  it('a figure that is not a rim figure (a civilian, a dry KDF, a dry enemy) has no exposure uniform', () => {
    for (const [faction, table] of [['civilian', WET_SURFACE_PARAMS], ['kdf', SURFACE_PARAMS], ['enemy', SURFACE_PARAMS]] as const) {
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
    expect(() => setRainRead({ rimGain: 0, rimPower: 3, exposure: 16, contrast: 3 })).not.toThrow();
    expect(() => setRainRead({ rimGain: 0, rimPower: 3, exposure: 0.25, contrast: 0.1 })).not.toThrow();
    expect(() => setRainRead({ rimGain: 0, rimPower: 3, exposure: 16.01, contrast: 1 })).toThrow(/exposure/);
    expect(() => setRainRead({ rimGain: 0, rimPower: 3, exposure: 0.24, contrast: 1 })).toThrow(/exposure/);
    expect(() => setRainRead({ rimGain: 0, rimPower: 3, exposure: 6, contrast: 3.01 })).toThrow(/contrast/);
    expect(() => setRainRead({ rimGain: 0, rimPower: 3, exposure: 6, contrast: 0 })).toThrow(/contrast/);
    // A rejected write moves nothing.
    expect(rainReadNow().exposure).toBe(0.25);
  });

  it('treatedAlbedo floors an albedo of 0 at 0.0001 before the gamma (the shader\'s max), so black stays a hair above 0', () => {
    expect(treatedAlbedo(0, 6, 1.5)).toBeCloseTo(0.0001 ** 1.5, 15);
    expect(treatedAlbedo(0, 6, 1.5)).toBeGreaterThan(0);
    expect(treatedAlbedo(0, 1, 1)).toBeCloseTo(0.0001, 15);
  });

  it('a rim material first built while the unit-surface layer is OFF starts neutral: gain 0, exposure 1, contrast 1', async () => {
    vi.resetModules();
    const fresh = await import('./rain-rim');
    fresh.setRainRimPass(false);
    const u = fresh.rimUniforms();
    expect([u.gain.value, u.exposure.value, u.contrast.value]).toEqual([0, 1, 1]);
    fresh.setRainRimPass(true);
    expect([u.gain.value, u.exposure.value, u.contrast.value]).toEqual([0, 6, 1.5]);
  });
});
