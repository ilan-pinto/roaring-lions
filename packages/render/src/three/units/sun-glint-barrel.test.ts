/**
 * GH-2158 (option B with D, decided 8 Dec 2026): a VEHICLE's gunmetal glints as the `barrel` tier, a 6-degree cone at gain 0.45, so
 * a lined-up barrel is a thin line under the bloom threshold; glass and infantry weapons keep the D5 point (10 degrees, gain 2).
 * Oracles are LITERALS from the decision, never imports of what is under test.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { HDR_GAINS } from './hdr-gains';
import {
  carrySunGlint,
  isSunGlintMaterial,
  setSunGlintPass,
  stepSunGlint,
  SUN_GLINT_BARREL_CONE_DEG,
  SUN_GLINT_BARREL_COS,
  SUN_GLINT_PROGRAM_KEY,
  sunGlintAdd,
  sunGlintGainNow,
  sunGlintLobe,
  sunGlintTierOf,
  sunGlintUniforms,
} from './sun-glint';
import { surfaceMaterialFor } from './unit-surface';
import { parseGlbHeadless } from './headless-gltf';
import { buildMeshUnitTemplate } from './mesh-unit';
import { TEXTURED_INFANTRY_TYPES } from './textured-infantry';
import { buildVehicleMeshTemplate } from './mesh-vehicle';
import { VehicleScarMaterials } from './vehicle-damage';
import { runningGearMaterial } from './running-gear-material';
import { parseRunningGear, type RunningGearSpec } from './running-gear';
import { beginMeshDeathFade, pushMeshWreck } from './mesh-death';

afterEach(() => setSunGlintPass(true));

/** What the program would be compiled from: three's own meshphysical fragment, then the material's hook. */
function compile(m: THREE.Material): { fragmentShader: string; uniforms: Record<string, { value: number }> } {
  const shader = { uniforms: {} as Record<string, { value: number }>, vertexShader: THREE.ShaderChunk.meshphysical_vert, fragmentShader: THREE.ShaderChunk.meshphysical_frag };
  m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  return { fragmentShader: shader.fragmentShader, uniforms: shader.uniforms };
}
const bound = (m: THREE.Material): { gain: number; cos: number } => {
  const u = compile(m).uniforms;
  return { gain: u.uGlintGain.value, cos: u.uGlintCos.value };
};
const vehicleMetal = (): THREE.MeshStandardMaterial =>
  surfaceMaterialFor(new THREE.MeshStandardMaterial(), 'metal', undefined, undefined, false, { vehicle: true }) as THREE.MeshStandardMaterial;

describe('the numbers (GH-2158: B with D)', () => {
  it('6 degrees at gain 0.45 for the barrel tier; the point tier is untouched at 10 degrees and gain 2', () => {
    expect(SUN_GLINT_BARREL_CONE_DEG).toBe(6);
    expect(SUN_GLINT_BARREL_COS).toBeCloseTo(0.9945218954, 8);
    expect(HDR_GAINS.sunGlintBarrel).toBe(0.45);
    expect(HDR_GAINS.sunGlint).toBe(2);
  });

  it('the Lavi\'s brightest barrel pixel stays inside the amended 1.5 ceiling at the barrel gain (two Metal readings, literals)', () => {
    // Measured 8 Dec 2026, Metal (M5 Pro), 3840x2160, high, tick 30, arid, facing 0.375, z3, whole-frame pre-bloom max:
    // 4.56 at gain 2 (dev) and 1.487 at gain 0.45. As base + perGain x gain: perGain = (4.56 - 1.487) / (2 - 0.45), base = 0.595.
    const perGain = (4.56 - 1.487) / (2 - 0.45);
    const base = 1.487 - 0.45 * perGain;
    expect(perGain).toBeCloseTo(1.9826, 3);
    expect(base).toBeCloseTo(0.5948, 3);
    expect(base + perGain * HDR_GAINS.sunGlintBarrel).toBeLessThanOrEqual(1.5);
    // The first estimate, 4.3 x 0.45 / 2 = 0.97, took the whole peak as glint: what it missed is the base.
    expect(base + perGain * 0.45).toBeGreaterThan(1);
  });

  it('the narrower cone: at 7 degrees off the mirror the point tier still glints and the barrel tier does not', () => {
    const cos7 = 0.9925461516; // cos(7 degrees)
    expect(sunGlintLobe(cos7, 0.5)).toBeGreaterThan(0);
    expect(sunGlintLobe(cos7, 0.5, 0.9945218954)).toBe(0);
    expect(sunGlintAdd(1, 0.5, 0.45, 0.9945218954)).toBe(0.45);
  });
});

/**
 * GH-3152: a medic carries folded stretcher poles and a slung carbine on his back, and kneels over a casualty with one flat side of it
 * to the sun: at the point tier, and at the barrel tier too, that drew a white rod. His metal takes no lobe and is rougher. Read on the shipped files, merged as the game draws them and role by role.
 */
describe('the stretcher team, on the shipped files', () => {
  const DIR = fileURLToPath(new URL('../../../../../art/meshes/', import.meta.url));
  const tiers = async (team: string, merge: boolean): Promise<string[]> => {
    const gltf = await parseGlbHeadless(readFileSync(`${DIR}${team}.glb`));
    const t = buildMeshUnitTemplate(gltf, team.startsWith('sarim') ? 'enemy' : 'kdf', team, TEXTURED_INFANTRY_TYPES.has(team), undefined, undefined, undefined, merge);
    const out: string[] = [];
    t.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && !Array.isArray(mesh.material) && isSunGlintMaterial(mesh.material)) out.push(sunGlintTierOf(mesh.material));
    });
    return out;
  };

  it('every metal part of the medics is the dull tier, merged or not, and the dull tier adds no light', async () => {
    expect(await tiers('inf_medic_squad', false)).toEqual(['dull', 'dull']);
    const merged = await tiers('inf_medic_squad', true);
    expect(merged.length).toBeGreaterThan(0);
    expect(new Set(merged)).toEqual(new Set(['dull']));
    stepSunGlint();
    expect([sunGlintGainNow('dull'), sunGlintUniforms('dull').gain.value]).toEqual([0, 0]);
  });

  it('and it is 0.62 rough where every other figure\'s metal is 0.42', () => {
    const base = new THREE.MeshStandardMaterial();
    const rough = (opts?: { stretchers: boolean }): number => (surfaceMaterialFor(base, 'weapon', undefined, undefined, false, opts) as THREE.MeshStandardMaterial).roughness;
    expect([rough(), rough({ stretchers: true })].map((r) => Number(r.toFixed(3)))).toEqual([0.42, 0.62]);
  });

  it('no other team is: a rifle in the hands keeps its point (D2, D5)', async () => {
    const teams = readdirSync(DIR).filter((n) => /^(inf_|sarim_|mortar_team|at_|breach|recon|sniper|yahalom|demo|rpg|manpad|militia).*\.glb$/.test(n)).map((n) => n.replace(/\.glb$/, '')).filter((n) => n !== 'inf_medic_squad');
    expect(teams.length).toBeGreaterThan(10);
    for (const team of teams) for (const merge of [true, false]) for (const tier of await tiers(team, merge)) expect(tier, team).toBe('point');
  }, 60_000);
});

describe('who takes which tier', () => {
  it('a vehicle\'s gunmetal is the barrel tier; its glass and every figure\'s weapon or metal stay the point tier', () => {
    expect(sunGlintTierOf(vehicleMetal())).toBe('barrel');
    expect(sunGlintTierOf(surfaceMaterialFor(new THREE.MeshStandardMaterial(), 'turret_metal', undefined, undefined, false, { vehicle: true }))).toBe('barrel');
    const vGlass = surfaceMaterialFor(new THREE.MeshStandardMaterial(), 'glass', undefined, undefined, false, { vehicle: true });
    expect(isSunGlintMaterial(vGlass)).toBe(true);
    expect(sunGlintTierOf(vGlass)).toBe('point');
    for (const role of ['metal', 'weapon']) {
      const m = surfaceMaterialFor(new THREE.MeshStandardMaterial(), role);
      expect(isSunGlintMaterial(m), role).toBe(true);
      expect(sunGlintTierOf(m), role).toBe('point');
    }
  });

  it('binds each tier to its own shared uniforms: barrel 0.45 / cos 6 degrees, point 2 / cos 10 degrees', () => {
    stepSunGlint();
    expect(bound(vehicleMetal())).toEqual({ gain: 0.45, cos: SUN_GLINT_BARREL_COS });
    expect(bound(vehicleMetal()).cos).toBeCloseTo(0.9945218954, 8);
    const p = bound(surfaceMaterialFor(new THREE.MeshStandardMaterial(), 'weapon'));
    expect(p.gain).toBe(2);
    expect(p.cos).toBeCloseTo(0.984807753, 8);
  });

  it('adds no program: both tiers carry the same key segment and splice the same GLSL', () => {
    const b = vehicleMetal();
    const p = surfaceMaterialFor(new THREE.MeshStandardMaterial(), 'weapon') as THREE.MeshStandardMaterial;
    expect(b.customProgramCacheKey()).toBe(p.customProgramCacheKey());
    expect(b.customProgramCacheKey()).toContain(SUN_GLINT_PROGRAM_KEY);
    expect(compile(b).fragmentShader).toBe(compile(p).fragmentShader);
  });

  it('one base cut for a vehicle and for a figure gives two clones (the memo keeps the tiers apart)', () => {
    const base = new THREE.MeshStandardMaterial();
    const v = surfaceMaterialFor(base, 'metal', undefined, undefined, false, { vehicle: true });
    const f = surfaceMaterialFor(base, 'metal');
    expect(v).not.toBe(f);
    expect([sunGlintTierOf(v), sunGlintTierOf(f)]).toEqual(['barrel', 'point']);
    expect(surfaceMaterialFor(base, 'metal', undefined, undefined, false, { vehicle: true })).toBe(v);
  });

  it('the real vehicle loader: a ramp vehicle\'s metal node is the barrel tier, its glass the point tier', () => {
    const scene = new THREE.Group();
    for (const name of ['hull', 'metal', 'glass']) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
      mesh.name = name;
      mesh.userData = { rl_role: name };
      scene.add(mesh);
    }
    const t = buildVehicleMeshTemplate({ scene }, 'technical');
    const byRole = new Map<string, THREE.Material>();
    t.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && !Array.isArray(mesh.material)) byRole.set(mesh.name, mesh.material);
    });
    expect(sunGlintTierOf(byRole.get('metal') as THREE.Material)).toBe('barrel');
    expect(sunGlintTierOf(byRole.get('glass') as THREE.Material)).toBe('point');
    expect(isSunGlintMaterial(byRole.get('hull') as THREE.Material)).toBe(false);
  });

  it('the real vehicle loader, TEXTURED path (the Lavi line): its baked metal node is the barrel tier, its hull plain', () => {
    const scene = new THREE.Group();
    for (const name of ['hull_hull', 'turret_metal']) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: new THREE.Texture() }));
      mesh.name = name;
      mesh.userData = { rl_role: name.split('_')[1] };
      scene.add(mesh);
    }
    const t = buildVehicleMeshTemplate({ scene }, 'mbt_lavi', true);
    const byName = new Map<string, THREE.Material>();
    t.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && !Array.isArray(mesh.material)) byName.set(mesh.name, mesh.material);
    });
    expect(sunGlintTierOf(byName.get('turret_metal') as THREE.Material)).toBe('barrel');
    expect(isSunGlintMaterial(byName.get('turret_metal') as THREE.Material)).toBe(true);
    expect(isSunGlintMaterial(byName.get('hull_hull') as THREE.Material)).toBe(false);
  });
});

describe('the glint layer and the clone sites keep the tier', () => {
  it('hiding the layer zeroes both tiers; showing it restores 2 and 0.45', () => {
    setSunGlintPass(false);
    expect([sunGlintUniforms('point').gain.value, sunGlintUniforms('barrel').gain.value]).toEqual([0, 0]);
    expect(sunGlintGainNow('barrel')).toBe(0);
    sunGlintUniforms('barrel').gain.value = 2; // a stray writer
    stepSunGlint();
    expect(sunGlintUniforms('barrel').gain.value).toBe(0);
    setSunGlintPass(true);
    expect([sunGlintUniforms('point').gain.value, sunGlintUniforms('barrel').gain.value]).toEqual([2, 0.45]);
  });

  it('a plain clone of a barrel material, re-hooked by carrySunGlint, binds the barrel uniforms', () => {
    const src = vehicleMetal();
    const clone = src.clone();
    carrySunGlint(clone, src);
    expect(sunGlintTierOf(clone)).toBe('barrel');
    expect(compile(clone).uniforms.uGlintGain).toBe(sunGlintUniforms('barrel').gain);
  });

  it('a scar band, a running-gear clone and a death fade of a barrel material stay barrel (the real calls)', () => {
    const spec = parseRunningGear(
      { rl_running_gear: { version: 1, wheels: [{ side: 'r', index: 0, centre: [1, 0.4, 0.9], radius: 0.4, cutRadius: 0.41, steer: false, maxSteerRad: 0 }], tracks: [] } },
      'fixture'
    ) as RunningGearSpec;
    const scar = new VehicleScarMaterials().materialFor(vehicleMetal(), 3);
    const gear = runningGearMaterial(vehicleMetal(), spec).material;
    const root = new THREE.Group();
    root.add(new THREE.Mesh(new THREE.BufferGeometry(), vehicleMetal()));
    const [swap] = beginMeshDeathFade(root);
    for (const [name, m] of [['scar', scar], ['gear', gear], ['fade', swap.fade]] as const) {
      expect(compile(m).uniforms.uGlintGain, name).toBe(sunGlintUniforms('barrel').gain);
    }
  });

  it('a settled barrel corpse binds the constant 0 like any other corpse', () => {
    const live = vehicleMetal();
    const root = new THREE.Group();
    root.add(new THREE.Mesh(new THREE.BufferGeometry(), live));
    pushMeshWreck([], { root, x: 1, y: 1, shown: true }, new THREE.Scene());
    const dead = (root.children[0] as THREE.Mesh).material as THREE.Material;
    expect(dead).not.toBe(live);
    expect(compile(dead).uniforms.uGlintGain.value).toBe(0);
  });
});
