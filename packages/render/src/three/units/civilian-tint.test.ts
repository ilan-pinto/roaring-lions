import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  CIVILIAN_TINT_TONES,
  MIDDLE_TONE,
  civilianTintMultiplier,
  civilianTones,
} from './civilian-tint';
import { NEUTRAL_HUE } from './civilian-hue';
import { buildMeshUnitTemplate, disposeMeshUnitTemplate, instantiateMeshUnit, liftWoundedMeshTemplate, meshTemplateEnvMaterials } from './mesh-unit';
import { EnvironmentRegistry } from '../environment';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseGlbHeadless } from './headless-gltf';
import { TEXTURED_INFANTRY_TYPES } from './textured-infantry';

// An oracle with literals: the two `skin` and `water` steps of data/palette.json, and the sRGB transfer written out here.
const lin = (hex: string): number[] =>
  [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
const expected = (a: string, b: string, t: number): number[] => {
  const la = lin(a);
  const lb = lin(b);
  return la.map((x, c) => (x + (lb[c] - x) * t) / (x + (lb[c] - x) * 0.5));
};

/** A civilian-shaped scene: one textured mesh per role, every role sharing the one GLB material, as the shipped files do. */
function civilianGltf(roles: readonly string[] = ['boot', 'face', 'skin_shadow', 'uniform', 'keffiyeh', 'wood']) {
  const loaded = new THREE.MeshStandardMaterial({ map: new THREE.Texture() });
  const scene = new THREE.Group();
  for (const role of roles) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), loaded);
    mesh.name = role;
    scene.add(mesh);
  }
  return { scene, animations: [] as THREE.AnimationClip[] };
}

function materialOf(root: THREE.Object3D, role: string): THREE.MeshStandardMaterial {
  const mesh = root.getObjectByName(role) as THREE.Mesh | undefined;
  if (!mesh) throw new Error(`no ${role} mesh`);
  return mesh.material as THREE.MeshStandardMaterial;
}

/** The first id (from `from`) whose tones satisfy `want`. */
function idWhere(want: (t: ReturnType<typeof civilianTones>) => boolean, from = 0): number {
  for (let id = from; id < from + 10_000; id++) if (want(civilianTones(id))) return id;
  throw new Error('no such id');
}

describe('civilian tint (GH-1438 E14)', () => {
  it('reads its tones off the existing skin and water ramps, as linear ratios, with the middle tone exactly 1', () => {
    expect(civilianTintMultiplier('face', MIDDLE_TONE)).toEqual([1, 1, 1]);
    expect(civilianTintMultiplier('uniform', MIDDLE_TONE)).toEqual([1, 1, 1]);
    const LAST = CIVILIAN_TINT_TONES - 1;
    const skin = [civilianTintMultiplier('face', 0), civilianTintMultiplier('face', LAST)];
    const cloth = [civilianTintMultiplier('uniform', 0), civilianTintMultiplier('keffiyeh', LAST)];
    const close = (got: number[], want: number[]) => got.forEach((g, c) => expect(g).toBeCloseTo(want[c], 9));
    close(skin[0], expected('#C78773', '#A87262', -0.2));
    close(skin[1], expected('#C78773', '#A87262', 1.2));
    close(cloth[0], expected('#A9C4D1', '#4E7186', 0.2));
    close(cloth[1], expected('#A9C4D1', '#4E7186', 0.8));
    close(civilianTintMultiplier('face', 1), expected('#C78773', '#A87262', 0.15));
    close(civilianTintMultiplier('uniform', 3), expected('#A9C4D1', '#4E7186', 0.65));
    // Stronger than the first pass, but still a jitter: skin within 30%, cloth within 45% (no near-white, no near-black).
    for (const m of skin) for (const c of m) expect(Math.abs(c - 1)).toBeLessThan(0.3);
    for (const m of cloth) for (const c of m) expect(Math.abs(c - 1)).toBeLessThan(0.45);
    for (const [lighter, darker] of [skin, cloth]) {
      for (let c = 0; c < 3; c++) {
        expect(lighter[c]).toBeGreaterThan(1);
        expect(darker[c]).toBeLessThan(1);
      }
    }
    expect(() => civilianTintMultiplier('boot', 0)).toThrow(/takes no tint/);
  });

  it('the tones are a pure function of the entity id, every tone is used, and they do not follow the figure (id % 4)', () => {
    for (let id = 0; id < 200; id++) expect(civilianTones(id)).toEqual(civilianTones(id));
    const combos = new Set<string>();
    for (let id = 0; id < 3000; id++) {
      const t = civilianTones(id);
      expect(t.skin).toBeGreaterThanOrEqual(0);
      expect(t.skin).toBeLessThan(CIVILIAN_TINT_TONES);
      expect(t.cloth).toBeGreaterThanOrEqual(0);
      expect(t.cloth).toBeLessThan(CIVILIAN_TINT_TONES);
      expect(t.scarf).toBeLessThan(CIVILIAN_TINT_TONES);
      combos.add(`${t.skin}/${t.cloth}/${t.scarf}`);
    }
    expect(combos.size).toBe(CIVILIAN_TINT_TONES ** 3);
    for (let figure = 0; figure < 4; figure++) {
      const skins = new Set<number>();
      const cloths = new Set<number>();
      for (let id = figure; id < 400; id += 4) {
        skins.add(civilianTones(id).skin);
        cloths.add(civilianTones(id).cloth);
      }
      expect(skins.size).toBe(CIVILIAN_TINT_TONES);
      expect(cloths.size).toBe(CIVILIAN_TINT_TONES);
    }
  });

  it('two civilians with different ids draw different tints; the same id draws the same; skin and cloth vary on their own', () => {
    const template = buildMeshUnitTemplate(civilianGltf(), 'civilian', 'civ.glb', true);
    expect(template.civilianTint).toBeDefined();
    const shipped = new Map(['boot', 'face', 'skin_shadow', 'uniform', 'keffiyeh', 'wood'].map((r) => [r, materialOf(template.root, r)]));

    const a = idWhere((t) => t.skin === 0 && t.cloth === 4 && t.scarf === 4);
    const b = idWhere((t) => t.skin === 4 && t.cloth === 0 && t.scarf === 1);
    const ea = instantiateMeshUnit(template, 'civilians', a).root;
    const eb = instantiateMeshUnit(template, 'civilians', b).root;
    const ea2 = instantiateMeshUnit(template, 'civilians', a).root;

    // Different ids, different tints, on both axes.
    expect(materialOf(ea, 'face').color.equals(materialOf(eb, 'face').color)).toBe(false);
    expect(materialOf(ea, 'uniform').color.equals(materialOf(eb, 'uniform').color)).toBe(false);
    // The same id twice: the very same material, so the same tint.
    for (const role of shipped.keys()) expect(materialOf(ea2, role)).toBe(materialOf(ea, role));
    // The tint is the ramp's multiplier on the shipped colour, exactly.
    const want = civilianTintMultiplier('face', 0);
    const face = materialOf(ea, 'face').color;
    const base = shipped.get('face')!.color;
    expect([face.r / base.r, face.g / base.g, face.b / base.b].map((x) => +x.toFixed(9))).toEqual(want.map((x) => +x.toFixed(9)));
    // The headscarf has its own tone: the same as the clothes only when the hash says so (a: both 4), different otherwise (b: 0 and 1).
    expect(materialOf(ea, 'keffiyeh').color.equals(materialOf(ea, 'uniform').color)).toBe(true);
    expect(materialOf(eb, 'keffiyeh').color.equals(materialOf(eb, 'uniform').color)).toBe(false);
    // The bake's map is shared, not copied.
    expect(materialOf(ea, 'face').map).toBe(shipped.get('face')!.map);
    // Untinted roles keep the template's own material, whatever the id. `skin_shadow` shares `face`'s surface clone in the
    // template (class skin), which is why the table is keyed by role.
    expect(shipped.get('skin_shadow')).toBe(shipped.get('face'));
    for (const e of [ea, eb]) for (const role of ['boot', 'skin_shadow', 'wood']) expect(materialOf(e, role)).toBe(shipped.get(role));

    // The middle tones are the shipped figure, byte for byte.
    const mid = idWhere(
      (t) =>
        t.skin === MIDDLE_TONE && t.cloth === MIDDLE_TONE && t.scarf === MIDDLE_TONE && t.skinHue === NEUTRAL_HUE && t.clothHue === NEUTRAL_HUE && t.scarfHue === NEUTRAL_HUE
    );
    const em = instantiateMeshUnit(template, 'civilians', mid).root;
    for (const role of shipped.keys()) expect(materialOf(em, role)).toBe(shipped.get(role));

    // Every tone is the template's to free.
    for (const role of ['face', 'uniform']) {
      for (const e of [ea, eb]) expect(template.civilianTint?.owned).toContain(materialOf(e, role));
    }
    disposeMeshUnitTemplate(template);
  });

  it('the looks are separable at play zoom: a wide span, a floor on neighbouring tones, 500 looks, nothing near-white or near-black (lead, 22 Nov)', () => {
    const dist = (a: number[], b: number[]) => Math.max(...a.map((x, c) => Math.abs(x - b[c])));
    for (const [role, floor, span] of [['face', 0.1, 0.45], ['uniform', 0.1, 0.8], ['keffiyeh', 0.1, 0.8]] as const) {
      const ms = Array.from({ length: CIVILIAN_TINT_TONES }, (_, k) => civilianTintMultiplier(role, k));
      let minStep = Infinity;
      for (let i = 0; i < ms.length; i++)
        for (let j = i + 1; j < ms.length; j++) minStep = Math.min(minStep, dist(ms[i], ms[j]));
      // The minimum pairwise difference between two distinct tones of a role, and the end-to-end span.
      expect(minStep, `${role} neighbouring tones`).toBeGreaterThan(floor);
      expect(dist(ms[0], ms[ms.length - 1]), `${role} span`).toBeGreaterThan(span);
      // Value step against limestone and dust: no garment at less than 0.55x or more than 1.45x the shipped figure.
      for (const m of ms) for (const c of m) expect(c > 0.55 && c < 1.45, `${role} ${c}`).toBe(true);
    }
    // 4 figures x 5 x 5 x 5: a crowd of 4000 ids meets (almost) every look.
    const looks = new Set<string>();
    for (let id = 0; id < 4000; id++) {
      const t = civilianTones(id);
      looks.add(`${id % 4}/${t.skin}/${t.cloth}/${t.scarf}`);
    }
    expect(looks.size).toBeGreaterThanOrEqual(480);
    // And the three axes are independent: the scarf differs from the cloth for a good share of ids.
    let differ = 0;
    for (let id = 0; id < 1000; id++) if (civilianTones(id).scarf !== civilianTones(id).cloth) differ++;
    expect(differ).toBeGreaterThan(700);
  });

  it('a non-civilian template is unchanged: no tone table, and an entity id swaps nothing', () => {
    const template = buildMeshUnitTemplate(civilianGltf(), 'kdf', 'kdf.glb', true);
    expect(template.civilianTint).toBeUndefined();
    const id = idWhere((t) => t.skin !== MIDDLE_TONE && t.cloth !== MIDDLE_TONE && t.scarf !== MIDDLE_TONE);
    const e = instantiateMeshUnit(template, 'inf_squad', id).root;
    for (const role of ['face', 'uniform', 'keffiyeh']) expect(materialOf(e, role)).toBe(materialOf(template.root, role));
    disposeMeshUnitTemplate(template);
  });

  it.each(['civilian_child', 'civilian_woman', 'farm_worker', 'office_worker'])(
    'the shipped %s takes a skin and a cloth tone through the real loader',
    async (figure) => {
      const bytes = readFileSync(fileURLToPath(new URL(`../../../../../art/meshes/civilians/${figure}.glb`, import.meta.url)));
      const template = buildMeshUnitTemplate(await parseGlbHeadless(bytes), 'civilian', `${figure}.glb`, TEXTURED_INFANTRY_TYPES.has('civilians'));
      const roles = [...(template.civilianTint?.byRole.keys() ?? [])].sort();
      expect(roles).toContain('face');
      expect(roles).toContain('uniform');
      const a = instantiateMeshUnit(template, 'civilians', idWhere((t) => t.skin === 0 && t.cloth === 0 && t.scarf === 0)).root;
      const b = instantiateMeshUnit(template, 'civilians', idWhere((t) => t.skin === 4 && t.cloth === 4 && t.scarf === 4)).root;
for (const role of roles) expect(materialOf(a, role).color.equals(materialOf(b, role).color)).toBe(false);
      disposeMeshUnitTemplate(template);
    }
  );

  it('a clone with no entity id (a showcase) draws the shipped figure', () => {
    const template = buildMeshUnitTemplate(civilianGltf(), 'civilian', 'civ.glb', true);
    const e = instantiateMeshUnit(template, 'civilians').root;
    for (const role of ['face', 'uniform']) expect(materialOf(e, role)).toBe(materialOf(template.root, role));
    disposeMeshUnitTemplate(template);
  });

  it('every material a tinted civilian can draw with takes the same envMap as the untinted one, and follows the env-off switch', () => {
    const template = buildMeshUnitTemplate(civilianGltf(), 'civilian', 'civ.glb', true);
    const sky = new THREE.Texture();
    const registry = new EnvironmentRegistry('day', undefined, () => ({ texture: sky, dispose: () => {} }));
    registry.attach({} as THREE.WebGLRenderer);
    // The renderer's call, through the same helper: the tones are in it.
    registry.adopt(meshTemplateEnvMaterials(template), 'unitDielectric');
    // ...and the forge hook it sets (`ThreeRenderer.adoptTemplateEnvironment`): looks are made on first use, after that call.
    template.civilianTint!.onForge = (made) => registry.adopt(made, 'unitDielectric');
    const middle = materialOf(template.root, 'face');
    expect(middle.envMap).toBe(sky);
    expect(template.civilianTint?.owned.length).toBe(0); // nothing forged yet
    // Every tone an entity can hold, by the real instantiate path, for every id's tone pair.
    for (const [skin, cloth, scarf] of [[0, 0, 4], [0, 4, 1], [4, 0, 3], [4, 4, 0], [2, 2, 2], [1, 3, 0]]) {
      const e = instantiateMeshUnit(template, 'civilians', idWhere((t) => t.skin === skin && t.cloth === cloth && t.scarf === scarf)).root;
      for (const role of ['face', 'uniform', 'keffiyeh']) expect(materialOf(e, role).envMap).toBe(sky);
    }
    const owned = template.civilianTint?.owned ?? [];
    expect(owned.length).toBeGreaterThan(0);
    for (const m of owned) {
      expect((m as THREE.MeshStandardMaterial).envMap).toBe(middle.envMap);
      expect((m as THREE.MeshStandardMaterial).envMapIntensity).toBe(middle.envMapIntensity);
    }
    // &envlight=0: the registry strips the tones with the rest.
    registry.setEnabled(false);
    for (const m of [middle, ...owned]) expect((m as THREE.MeshStandardMaterial).envMap).toBeNull();
    registry.setEnabled(true);
    for (const m of owned) expect((m as THREE.MeshStandardMaterial).envMap).toBe(sky);
    disposeMeshUnitTemplate(template);
  });

  it('disposeMeshUnitTemplate frees every owned tone material', () => {
    const template = buildMeshUnitTemplate(civilianGltf(), 'civilian', 'civ.glb', true);
    for (const id of [3, 4, 5, 6, 7, 8, 9]) instantiateMeshUnit(template, 'civilians', id); // forge a few looks
    const owned = template.civilianTint?.owned ?? [];
    expect(owned.length).toBeGreaterThan(0);
    const disposed = new Set<THREE.Material>();
    for (const m of owned) m.addEventListener('dispose', () => disposed.add(m));
    disposeMeshUnitTemplate(template);
    expect(disposed.size).toBe(owned.length);
  });

  it('ThreeRenderer hands the entity id to both instantiateMeshUnit sites (live and settled bodies), and adopts the tones', () => {
    const src = readFileSync(fileURLToPath(new URL('../ThreeRenderer.ts', import.meta.url)), 'utf8');
    const calls = [...src.matchAll(/instantiateMeshUnit\(([^;]*)\);/g)].map((m) => m[1].replace(/\s+/g, ' '));
    expect(calls).toContain('pickMeshVariant(variants, id), type.id, id');
    expect(calls).toContain('template, type.id, i');
    // The showcase call has no entity, deliberately: every OTHER call passes a third argument.
    expect(calls.filter((c) => c.split(',').length < 3)).toEqual(['template, RAGDOLL_SHOWCASE_TYPE']);
    // Both template sets (side 0 and side 1) go through the one helper, which adopts the template's materials AND hooks the lazy forge.
    expect(src.match(/this\.adoptTemplateEnvironment\(t\)/g)?.length).toBe(2);
    expect(src.match(/adoptEnvironment\(meshTemplateEnvMaterials\(t\)/g)?.length).toBe(1);
    expect(src).toMatch(/civilianTint\.onForge = \(made\) => this\.adoptEnvironment\(made,/);
  });

  describe('the material count a civilian template owns (memory gate, GH-1438 E14)', () => {
    /** The distinct non-middle (role, tone, hue) looks the ids draw, i.e. the materials a lazy table must have forged. */
    function distinctLooks(ids: readonly number[]): number {
      const seen = new Set<string>();
      for (const id of ids) {
        const t = civilianTones(id);
        for (const [role, axis] of [['face', 'skin'], ['uniform', 'cloth'], ['keffiyeh', 'scarf']] as const) {
          const tone = t[axis];
          const hue = t[`${axis}Hue` as 'skinHue'];
          if (tone !== MIDDLE_TONE || hue !== NEUTRAL_HUE) seen.add(`${role}/${tone}/${hue}`);
        }
      }
      return seen.size;
    }

    it('a fresh template owns NO extra material: the 5 x 5 grid is not built up front (the eager grid was 24 per role)', () => {
      const template = buildMeshUnitTemplate(civilianGltf(), 'civilian', 'civ.glb', true);
      expect(template.civilianTint?.owned.length).toBe(0);
      expect(liftWoundedMeshTemplate(template).civilianTint?.owned.length).toBe(0);
      disposeMeshUnitTemplate(template);
    });

    it('looks forged BEFORE the lift are lifted by it, in place, with no extra material', () => {
      const t = buildMeshUnitTemplate(civilianGltf(), 'civilian', 'civ.glb', true);
      for (let id = 0; id < 12; id++) instantiateMeshUnit(t, 'civilians', id);
      const before = [...t.civilianTint!.owned];
      expect(before.length).toBeGreaterThan(0);
      for (const m of before) expect(m.userData.rlWoundedUniforms).toBeUndefined();
      const lifted = liftWoundedMeshTemplate(t);
      expect(lifted.civilianTint!.owned).toEqual(before); // the same objects, now carrying the floor
      for (const m of before) expect(m.userData.rlWoundedUniforms).toBeDefined();
      disposeMeshUnitTemplate(lifted);
    });

    it('a mission-sized crowd forges only the looks it wears, wounded copies included, and the count is bounded by the grid', () => {
      const ids = Array.from({ length: 12 }, (_, k) => k);
      const plain = buildMeshUnitTemplate(civilianGltf(), 'civilian', 'civ.glb', true);
      for (const id of ids) instantiateMeshUnit(plain, 'civilians', id);
      const want = distinctLooks(ids);
      expect(want).toBeGreaterThan(0);
      // Each forged look owns ONE material (its surface clone; the tinted base it was cut from is not kept).
      expect(plain.civilianTint!.owned.length).toBe(want);
      // Asking again forges nothing (the memo).
      for (const id of ids) instantiateMeshUnit(plain, 'civilians', id);
      expect(plain.civilianTint!.owned.length).toBe(want);

      const wounded = liftWoundedMeshTemplate(buildMeshUnitTemplate(civilianGltf(), 'civilian', 'civ.glb', true));
      for (const id of ids) instantiateMeshUnit(wounded, 'civilians', id);
      // A wounded type owns the SAME count: each look is ONE material that already carries the floor, not a raw look plus a lifted copy.
      expect(wounded.civilianTint!.owned.length).toBe(want);
      for (const m of wounded.civilianTint!.owned) {
        const std = m as THREE.MeshStandardMaterial;
        expect(std.userData.rlWoundedUniforms, 'every owned look carries the floor').toBeDefined();
        expect(std.customProgramCacheKey().split('rl-wounded-floor')).toHaveLength(2); // once, not twice
      }
      // Every look an entity draws carries the floor (no raw look slips through), and the lift is idempotent.
      const drawn = new Set<THREE.Material>();
      for (const id of ids) {
        instantiateMeshUnit(wounded, 'civilians', id).root.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) drawn.add((o as THREE.Mesh).material as THREE.Material);
        });
      }
      for (const m of drawn) expect((m as THREE.MeshStandardMaterial).userData.rlWoundedUniforms, 'every drawn look carries the floor').toBeDefined();
      expect(wounded.civilianTint!.owned.length).toBe(want);
      expect(liftWoundedMeshTemplate(wounded).civilianTint!.owned.length).toBe(want);
      for (const m of wounded.civilianTint!.owned) expect((m as THREE.MeshStandardMaterial).customProgramCacheKey().split('rl-wounded-floor')).toHaveLength(2);
      // The old eager total for this template: 3 tinted roles x 24 looks x (tinted base + clone + wounded copy) = 216. Twelve civilians on ONE template (a mission spreads them over four) are still well under it.
      expect(wounded.civilianTint!.owned.length).toBeLessThan(216 / 4);

      // The ceiling is the grid, whatever the crowd: 3 roles x 24 non-middle looks.
      const big = buildMeshUnitTemplate(civilianGltf(), 'civilian', 'civ.glb', true);
      for (let id = 0; id < 4000; id++) instantiateMeshUnit(big, 'civilians', id);
      expect(big.civilianTint!.owned.length).toBeLessThanOrEqual(3 * 24);
      for (const t of [plain, wounded, big]) disposeMeshUnitTemplate(t);
    });
  });
});
