/**
 * `inf_squad`'s kit (GH-826), run through the REAL loader on the SHIPPED file:
 * `art/meshes/inf_squad.glb` parsed by `GLTFLoader` and handed to
 * `buildMeshUnitTemplate` with each bought state.
 *
 * What only the real bytes prove:
 *  - the kit survives `GLTFLoader` (a packed node, a custom `_rl_kit`
 *    attribute, the team's own skin) and merges: `mergeGeometries` refuses any
 *    attribute mismatch, and `gpuType` was one nothing but this file found;
 *  - TIER 0 IS THE SHIPPED FIGURE: 32,727 triangles in 4 meshes, the host
 *    geometry untouched, exactly what main drew before the kit;
 *  - the kit adds NO mesh (+0 draw calls) at any tier;
 *  - the triangle counts of every state, as LITERALS measured from the file on
 *    29 Oct 2026 (the redesign, GH-826), re-measured 9 Nov 2026 on the skinned Meshy figure (GH-746: a new body,
 *    the kit re-fitted to it, no deltoid or sleeve armour and no nvg_mount on it) -- the oracle never recomputes them from the part table it is
 *    checking (the tier selection logic itself is `infantry-kit.test.ts`).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { parseGlbHeadless } from './headless-gltf';
import { buildMeshUnitTemplate, liftWoundedMeshTemplate } from './mesh-unit';
import { INFANTRY_KIT_ENABLED } from './infantry-kit';
import { KIT_BASE_COUNT_KEY } from './vehicle-kit';

const GLB = readFileSync(new URL('../../../../../art/meshes/inf_squad.glb', import.meta.url));

/** The shipped figure before the kit: boot, face, uniform, weapon (GH-2961 took 168 faces of sleeve off the rifles; GH-3112 gave them the 360 of
 *  their magazines and sights from the uniform, and took 60 of scraps off it). */
const BASE = { boot: 3792, face: 519, uniform: 24398, weapon: 4018 };

/** [label, tiers, triangles per role mesh]. Re-counted 25 Dec 2026 (GH-3177: the three carriers lost 87, 101 and 81 hidden inner faces), first counted 9 Nov from the v7 kit bytes (GH-746): the kit is 20,136 triangles over three figures (the whole carrier; no EUD, dropped for the pilot on the lead's 10 Nov ruling). */
const STATES: [string, Record<string, number>, Partial<typeof BASE>][] = [
  ['armour 1', { armour: 1 }, { uniform: 31212 }],
  ['armour 2', { armour: 2 }, { uniform: 32436 }],
  ['armour 3', { armour: 3 }, { uniform: 32512 }],
  ['sensors 1', { sensors: 1 }, { weapon: 6046 }],
  ['sensors 2', { sensors: 2 }, { uniform: 25896, weapon: 7118 }],
  ['sensors 3', { sensors: 3 }, { uniform: 26024, weapon: 7082 }],
  ['firepower 1', { firepower: 1 }, { uniform: 27842, weapon: 4702 }],
  ['firepower 2', { firepower: 2 }, { uniform: 27842, weapon: 6310 }],
  ['firepower 3', { firepower: 3 }, { uniform: 29018, weapon: 6730 }],
  ['full kit', { armour: 3, sensors: 3, firepower: 3 }, { uniform: 38758, weapon: 9794 }],
];

/**
 * The builds below use the SHIPPED switch (`INFANTRY_KIT_ENABLED`, GH-826), so
 * they also prove the shipped constant lets the kit through. Pass `false` for
 * the kill-switch path.
 */
async function build(tiers?: Record<string, number>, kitEnabled?: boolean) {
  const gltf = await parseGlbHeadless(GLB);
  const t =
    kitEnabled === undefined
      ? buildMeshUnitTemplate(gltf, 'kdf', 'inf_squad.glb', true, tiers, undefined, undefined, false)
      : buildMeshUnitTemplate(gltf, 'kdf', 'inf_squad.glb', true, tiers, kitEnabled, undefined, false);
  const meshes: Record<string, THREE.SkinnedMesh> = {};
  t.root.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (m.isMesh) meshes[m.name] = m;
  });
  return { t, meshes };
}

const tris = (m: THREE.Mesh): number => (m.geometry.index?.count ?? 0) / 3;

describe('inf_squad through the real loader', () => {
  it('tier 0 is the shipped figure: 32,727 triangles, four meshes, host geometry untouched', async () => {
    const none: (Record<string, number> | undefined)[] = [undefined, {}, { armour: 0, sensors: 0, firepower: 0 }];
    for (const tiers of none) {
      const { t, meshes } = await build(tiers);
      expect(Object.keys(meshes).sort()).toEqual(['boot', 'face', 'uniform', 'weapon']);
      for (const [name, n] of Object.entries(BASE)) expect(tris(meshes[name]), name).toBe(n);
      for (const m of Object.values(meshes)) expect(m.geometry.userData[KIT_BASE_COUNT_KEY]).toBeUndefined();
      expect(t.kitted).toBe(true);
    }
  });

  it.each(STATES)('%s: the role meshes carry exactly the bought parts, and there are still four of them', async (_l, tiers, want) => {
    const { meshes } = await build(tiers);
    expect(Object.keys(meshes).sort()).toEqual(['boot', 'face', 'uniform', 'weapon']);
    const expected = { ...BASE, ...want };
    for (const [name, n] of Object.entries(expected)) expect(tris(meshes[name]), `${name} at ${_l}`).toBe(n);
  });

  it('a tier only ever ADDS: every track grows with every tier it buys', async () => {
    const total = async (t: Record<string, number>): Promise<number> => Object.values((await build(t)).meshes).reduce((n, m) => n + tris(m), 0);
    for (const track of ['armour', 'sensors', 'firepower']) {
      const sizes = [await total({}), await total({ [track]: 1 }), await total({ [track]: 2 }), await total({ [track]: 3 })];
      for (let i = 1; i < sizes.length; i++) expect(sizes[i], `${track} tier ${i}`).toBeGreaterThan(sizes[i - 1]);
    }
  });

  it('full kit draws 20,136 kit triangles: 6,648 + 6,830 + 6,658 per figure, superseded parts dropped', async () => {
    const { meshes } = await build({ armour: 3, sensors: 3, firepower: 3 });
    const all = Object.values(meshes).reduce((n, m) => n + tris(m), 0);
    expect(all - 32727).toBe(6648 + 6830 + 6658);
  });

  it('the kit rides the team\'s bones: kit vertices are skinned at weight 1 to bones of the shared skeleton', async () => {
    const { meshes } = await build({ armour: 3, sensors: 3, firepower: 3 });
    const names = new Set(meshes.uniform.skeleton.bones.map((b) => b.name));
    for (const role of ['uniform', 'weapon'] as const) {
      const m = meshes[role];
      const base = (m.geometry.userData[KIT_BASE_COUNT_KEY] as number) ?? 0;
      expect(base).toBe(role === 'uniform' ? BASE.uniform * 3 : BASE.weapon * 3);
      const idx = m.geometry.index!;
      const si = m.geometry.getAttribute('skinIndex');
      const sw = m.geometry.getAttribute('skinWeight');
      const bones = m.skeleton.bones;
      for (let i = base; i < idx.count; i++) {
        const v = idx.getX(i);
        expect(sw.getX(v)).toBe(1);
        expect(names.has(bones[si.getX(v)].name)).toBe(true);
      }
    }
  });

  it('host first, bit for bit: a kitted role mesh begins with exactly the shipped vertices and indices', async () => {
    const bare = (await build()).meshes;
    const kitted = (await build({ armour: 3, sensors: 3, firepower: 3 })).meshes;
    for (const role of ['uniform', 'weapon'] as const) {
      const a = bare[role].geometry;
      const b = kitted[role].geometry;
      for (const name of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) {
        const x = a.getAttribute(name);
        const y = b.getAttribute(name);
        for (let v = 0; v < x.count; v++) for (let k = 0; k < x.itemSize; k++) if (x.getComponent(v, k) !== y.getComponent(v, k)) throw new Error(`${role}.${name}[${v}][${k}] moved`);
      }
      for (let i = 0; i < a.index!.count; i++) if (a.index!.getX(i) !== b.index!.getX(i)) throw new Error(`${role} index ${i} moved`);
    }
  });

  it('the kit mesh nodes are gone from the scene, whatever was bought', async () => {
    for (const tiers of [undefined, { armour: 3, sensors: 3, firepower: 3 }]) {
      const { t } = await build(tiers);
      let kit = 0;
      t.root.traverse((o) => {
        if (o.name.startsWith('kit_')) kit++;
      });
      expect(kit).toBe(0);
    }
  });
});

describe('the shipped switch (INFANTRY_KIT_ENABLED, GH-826)', () => {
  const FULL = { armour: 3, sensors: 3, firepower: 3 };

  it('is on', () => {
    expect(INFANTRY_KIT_ENABLED).toBe(true);
  });

  it('with the shipped switch, inf_squad at max tiers ADDS the kit to tier 0 (literal triangle counts)', async () => {
    const tier0 = (await build(undefined)).meshes;
    const maxed = (await build(FULL)).meshes;
    expect(Object.keys(maxed).sort()).toEqual(Object.keys(tier0).sort());
    // Literals, not a recomputation of the part table: the full-kit state.
    const FULL_KIT = { ...BASE, uniform: 38758, weapon: 9794 };
    for (const name of Object.keys(tier0)) {
      expect(tris(tier0[name]), `${name} tier 0`).toBe(BASE[name as keyof typeof BASE]);
      expect(tris(maxed[name]), `${name} max`).toBe(FULL_KIT[name as keyof typeof FULL_KIT]);
    }
    expect(maxed.uniform.geometry.userData[KIT_BASE_COUNT_KEY]).toBe(BASE.uniform * 3);
    expect(maxed.weapon.geometry.userData[KIT_BASE_COUNT_KEY]).toBe(BASE.weapon * 3);
  });

  it('the kill switch (false) builds the SAME geometry as tier 0, whatever is bought', async () => {
    const tier0 = (await build(undefined, false)).meshes;
    const maxed = (await build(FULL, false)).meshes;
    expect(Object.keys(maxed).sort()).toEqual(Object.keys(tier0).sort());
    for (const name of Object.keys(tier0)) {
      const a = tier0[name].geometry;
      const b = maxed[name].geometry;
      expect(tris(maxed[name]), name).toBe(BASE[name as keyof typeof BASE]);
      expect(b.index?.count, name).toBe(a.index?.count);
      for (const attr of Object.keys(a.attributes)) {
        expect(b.getAttribute(attr).count, `${name}.${attr}`).toBe(a.getAttribute(attr).count);
        expect(Array.from(b.getAttribute(attr).array), `${name}.${attr}`).toEqual(Array.from(a.getAttribute(attr).array));
      }
      expect(b.userData[KIT_BASE_COUNT_KEY], name).toBeUndefined();
    }
  }, 60_000); // a full attribute compare of the 33k-triangle skinned figure: 5 s was too tight once the body grew (9 Nov)

  it('and no kit node is left in the scene, switch on or off', async () => {
    for (const enabled of [undefined, false]) {
      const { t } = await build(FULL, enabled);
      let kit = 0;
      t.root.traverse((o) => {
        if (o.name.startsWith('kit_')) kit++;
      });
      expect(kit).toBe(0);
    }
  });
});

/**
 * GH-2066: the SAME shipped file built the way the game builds it, with the team's role meshes MERGED (`role-merge.ts`), the kit
 * bought, and as a wounded type (`liftWoundedMeshTemplate`, what `loadMeshUnit` does for `inf_squad`, which carries `hull.wounds`).
 * The unmerged builds above pass `false` because they read each role's own mesh; these read the merged one.
 */
describe('inf_squad merged into one draw (GH-2066), kit bought, and wounded', () => {
  const FULL = { armour: 3, sensors: 3, firepower: 3 };
  /** The full-kit triangles per role (the same literals as above). */
  const FULL_KIT = { ...BASE, uniform: 38758, weapon: 9794 };

  /** The browser decodes the figure's bake; a headless parse does not. Giving the shared material one map is the browser's case: every part is then DoubleSide, textured. */
  async function buildMerged(tiers?: Record<string, number>, baked = false) {
    const gltf = await parseGlbHeadless(GLB);
    if (baked) {
      const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
      gltf.scene.traverse((o) => {
        const m = o as THREE.SkinnedMesh;
        if (m.isMesh) (m.material as THREE.MeshStandardMaterial).map = tex;
      });
    }
    const t = buildMeshUnitTemplate(gltf, 'kdf', 'inf_squad.glb', true, tiers);
    const meshes: THREE.SkinnedMesh[] = [];
    t.root.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh);
    });
    return { t, meshes };
  }
  const trisOf = (m: THREE.SkinnedMesh): Record<string, number> => (m.userData as { rl_merged_tris: Record<string, number> }).rl_merged_tris;

  it.each([
    ['no kit', undefined, BASE],
    ['the full kit', FULL, FULL_KIT],
  ])('%s: ONE skinned mesh (was four) whose parts keep their triangle counts, headless and with the bake decoded', async (_l, tiers, want) => {
    for (const baked of [false, true]) {
      const { t, meshes } = await buildMerged(tiers, baked);
      expect(meshes, baked ? 'baked' : 'ramp').toHaveLength(1);
      expect(t.geometries).toHaveLength(1);
      expect(trisOf(meshes[0])).toEqual(want);
      const total = Object.values(want).reduce((n, x) => n + x, 0);
      expect((meshes[0].geometry.index?.count ?? 0) / 3).toBe(total);
      // No kit node is left, and the host geometry is the kitted one (the kit is merged into it before the roles are).
      let kit = 0;
      t.root.traverse((o) => {
        if (o.name.startsWith('kit_')) kit++;
      });
      expect(kit).toBe(0);
    }
  });

  it('the bake parts stay double-sided and the merged mesh carries the bake once', async () => {
    const { meshes } = await buildMerged(FULL, true);
    const mat = meshes[0].material as THREE.MeshStandardMaterial;
    expect(mat.side).toBe(THREE.DoubleSide);
    expect(mat.map).not.toBeNull();
    const look = meshes[0].geometry.getAttribute('rlLook');
    for (let i = 0; i < look.count; i++) {
      if (look.getW(i) !== 1) throw new Error(`vertex ${i} does not sample the bake`);
    }
  });

  it('as a WOUNDED type: the lifted copy keeps the per-vertex look AND adds the floor', async () => {
    const { t } = await buildMerged(FULL, true);
    const lifted = liftWoundedMeshTemplate(t);
    const meshes: THREE.SkinnedMesh[] = [];
    lifted.root.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh);
    });
    expect(meshes).toHaveLength(1);
    const mat = meshes[0].material as THREE.MeshStandardMaterial;
    expect(mat.userData.rlWoundedUniforms, 'the floor is on').toBeDefined();
    expect(mat.customProgramCacheKey()).toContain('rl-role-merge-v1');
    expect(mat.customProgramCacheKey()).toContain('rl-wounded-floor');
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    mat.onBeforeCompile(shader, null as unknown as THREE.WebGLRenderer);
    expect(shader.fragmentShader).toContain('vRlLook');
    expect(shader.fragmentShader).toContain('uWoundedFloor');
    expect(shader.vertexShader).toContain('vRlGlint = rlGlint');
  });
});
