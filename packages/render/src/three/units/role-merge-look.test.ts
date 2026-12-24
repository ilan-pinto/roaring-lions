/**
 * GH-2066 (the steward's look-regression oracle): a merged team must DRAW each part the way that part's own material drew it.
 *
 * The oracle is the unmerged build of the same GLB (`mergeRoles = false`): every part's own `Material` numbers (colour, roughness,
 * metalness, environment class, whether it samples the bake, whether it glints) are read off the part's material and compared with
 * the per-vertex attributes of that part's vertex range in the merged geometry. It reads the materials directly, never through the
 * code under test (`role-merge.ts`'s `envMultOf`, `surfaceLookOf`), and one team (`sarim_rifles`) is also pinned to LITERALS,
 * measured from the shipped bytes on 8 Dec 2026, so an oracle that drifted with the code would still be caught by them.
 *
 * Falsification (each run RED once, then restored; see the PR): swapping `look[l]` and `look[l + 1]`; zeroing `look.w`; never
 * writing `color`; dropping the `vRlGlint` multiplier from the glint lobe; making `patchSunGlint` skip a missing term.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseGlbHeadless } from './headless-gltf';
import { buildMeshUnitTemplate } from './mesh-unit';
import { TEXTURED_INFANTRY_TYPES } from './textured-infantry';
import { ROLE_GLINT_ATTRIBUTE, ROLE_LOOK_ATTRIBUTE, mergeRefusal, mergeRoleMeshes, planRoleMerge, type RolePart } from './role-merge';
import { surfaceTableFor, type SurfaceTable } from './unit-surface';
import { isSunGlintMaterial, patchSunGlint, sunGlintTierOf, GLINT_LOBE_TERM_MASKED } from './sun-glint';
import { ENV_USERDATA_KEY } from '../environment-classes';
import { attachMeshSilhouette, isSilhouette, SILHOUETTE_EXPAND_ATTRIBUTE } from './silhouette';

const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));
const DIR = `${REPO}art/meshes/`;
const TEAMS = readdirSync(DIR).filter((n) => n.endsWith('.glb')).map((n) => n.replace(/\.glb$/, ''));
const factionOf = (team: string): 'kdf' | 'enemy' => (team.startsWith('sarim') || team === 'wounded_sarim' ? 'enemy' : 'kdf');

/** The roles whose meshes carry the team's bake (Meshy teams: the figure; the kit weapon roles take the ramp). */
const BAKED_ROLES = new Set(['uniform', 'boot', 'face']);

/** A headless parse decodes no texture, so a textured team is given ONE white map on its figure roles, as the browser's decode would. */
function bakeFigureRoles(gltf: { scene: THREE.Object3D }, tex: THREE.Texture): void {
  gltf.scene.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh || !BAKED_ROLES.has(m.name)) return;
    const mat = m.material as THREE.MeshStandardMaterial;
    mat.map = tex;
  });
}

const skinned = (root: THREE.Object3D): THREE.SkinnedMesh[] => {
  const out: THREE.SkinnedMesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh && !isSilhouette(o)) out.push(o as THREE.SkinnedMesh);
  });
  return out;
};

async function build(team: string, merge: boolean, table: SurfaceTable, textured: boolean) {
  const gltf = await parseGlbHeadless(readFileSync(`${DIR}${team}.glb`));
  if (textured) bakeFigureRoles(gltf, new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1));
  return buildMeshUnitTemplate(gltf, factionOf(team), team, TEXTURED_INFANTRY_TYPES.has(team), undefined, undefined, table, merge);
}

/** What one part's own material draws with, read straight off the unmerged mesh. */
interface Expected {
  name: string;
  count: number;
  color: THREE.Color;
  roughness: number;
  metalness: number;
  /** Intensity of the part's environment class over `unitDielectric`'s (the merged material's own), 0 with no environment (GH-2210). */
  envMult: number;
  mapped: boolean;
  glint: boolean;
  /** GH-3125: the share of the glint gain the part's vertices carry: 1, or 0.225 for a part cut on the `tube` tier, 0 with no glint. */
  glintShare: number;
}

const ENV_INTENSITY: Readonly<Record<string, number>> = { unitMetal: 0.6, unitDielectric: 0.3 };

function expectedOf(mesh: THREE.SkinnedMesh): Expected {
  const mat = mesh.material as THREE.MeshStandardMaterial;
  const tag = (mat.userData as Record<string, unknown>)[ENV_USERDATA_KEY];
  return {
    name: mesh.name,
    count: mesh.geometry.getAttribute('position').count,
    color: mat.color.clone(),
    roughness: mat.roughness,
    metalness: mat.metalness,
    envMult: typeof tag === 'string' ? ENV_INTENSITY[tag] / ENV_INTENSITY.unitDielectric : 0,
    mapped: !!mat.map && !!mesh.geometry.getAttribute('uv'),
    glint: isSunGlintMaterial(mat),
    glintShare: !isSunGlintMaterial(mat) ? 0 : sunGlintTierOf(mat) === 'tube' ? 0.225 : 1,
  };
}

/**
 * Every vertex of `range` carries `want`'s numbers. Returns how many vertices it checked. One `expect` a range, not eight a vertex
 * (inf_squad has 100,000 vertices): the first mismatching vertex and attribute are named in the message.
 */
function checkRange(geometry: THREE.BufferGeometry, range: { start: number; count: number }, want: Expected, label: string): number {
  const color = geometry.getAttribute('color');
  const look = geometry.getAttribute(ROLE_LOOK_ATTRIBUTE);
  const glint = geometry.getAttribute(ROLE_GLINT_ATTRIBUTE);
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
  let bad = '';
  for (let i = range.start; i < range.start + range.count && bad === ''; i++) {
    const got: Array<[string, number, number]> = [
      ['r', color.getX(i), want.color.r],
      ['g', color.getY(i), want.color.g],
      ['b', color.getZ(i), want.color.b],
      ['roughness', look.getX(i), want.roughness],
      ['metalness', look.getY(i), want.metalness],
      ['environment', look.getZ(i), want.envMult],
      ['map mix', look.getW(i), want.mapped ? 1 : 0],
      ['glint', glint.getX(i), want.glintShare],
    ];
    for (const [what, have, need] of got) {
      if (!near(have, need)) {
        bad = `${label} vertex ${i} ${what}: ${have} (wanted ${need})`;
        break;
      }
    }
  }
  expect(bad).toBe('');
  return range.count;
}

const TABLES: Array<[string, SurfaceTable]> = [
  ['the shipped table', surfaceTableFor('clear')],
  ['the shipped table with a sky environment', surfaceTableFor('clear', true)],
  ['the rain table with a sky environment', surfaceTableFor('rain', true)],
];

type Range = { name: string; start: number; count: number };
const rangesOf = (m: THREE.SkinnedMesh): Range[] | undefined => (m.userData as { rl_merged_ranges?: Range[] }).rl_merged_ranges;

/** The names of every skinned mesh (merged or left alone) of a built team, with the geometry each part's numbers live in. */
function placeParts(root: THREE.Object3D): Array<{ name: string; mesh: THREE.SkinnedMesh; range: Range | null }> {
  const out: Array<{ name: string; mesh: THREE.SkinnedMesh; range: Range | null }> = [];
  for (const mesh of skinned(root)) {
    const ranges = rangesOf(mesh);
    if (ranges) for (const range of ranges) out.push({ name: range.name, mesh, range });
    else out.push({ name: mesh.name, mesh, range: null });
  }
  return out;
}

describe('a merged team draws each part with its own material (every shipped team, the oracle is the unmerged build)', () => {
  for (const [tableLabel, table] of TABLES) {
    for (const team of TEAMS) {
      // A textured team is checked with its bake in place (the map path, DoubleSide figure parts), as the browser's decode gives it.
      it(`${team} on ${tableLabel}`, async () => {
        const textured = TEXTURED_INFANTRY_TYPES.has(team);
        const unmerged = await build(team, false, table, textured);
        const merged = await build(team, true, table, textured);
        const parts = skinned(unmerged.root).map(expectedOf);
        const placed = placeParts(merged.root);
        expect(placed.map((p) => p.name).sort(), 'every part exactly once').toEqual(parts.map((p) => p.name).sort());
        let checked = 0;
        for (const want of parts) {
          const at = placed.find((p) => p.name === want.name);
          if (!at) throw new Error(`${team}: ${want.name} is gone`);
          if (at.range === null) {
            // Left alone (a group of one): the same material numbers as before.
            expect(expectedOf(at.mesh), `${team}/${want.name} left alone`).toEqual(want);
            continue;
          }
          expect(at.range.count, `${team}/${want.name} vertex count`).toBe(want.count);
          checked += checkRange(at.mesh.geometry, at.range, want, `${team}/${want.name}`);
        }
        // Every merged mesh's vertices are covered by its ranges, back to back.
        for (const mesh of skinned(merged.root)) {
          const ranges = rangesOf(mesh);
          if (!ranges) continue;
          let next = 0;
          for (const r of ranges) {
            expect(r.start, `${team} ${r.name} starts where the previous ended`).toBe(next);
            next += r.count;
          }
          expect(next, `${team}: the ranges cover the merged geometry`).toBe(mesh.geometry.getAttribute('position').count);
        }
        expect(checked).toBeGreaterThan(0);
        if (textured) expect(parts.some((p) => p.mapped), `${team} has a part that samples the bake`).toBe(true);
      });
    }
  }
});

describe('what a merged team draws as: one mesh a state', () => {
  it('each shipped team is at most two skinned meshes (its DoubleSide bake parts, its FrontSide ramp parts), and the sides are kept', async () => {
    const table = surfaceTableFor('clear', true);
    const sides: string[] = [];
    for (const team of TEAMS) {
      const textured = TEXTURED_INFANTRY_TYPES.has(team);
      const before = await build(team, false, table, textured);
      const after = await build(team, true, table, textured);
      const meshes = skinned(after.root);
      expect(meshes.length, `${team}`).toBeLessThanOrEqual(2);
      // Each part's `side` is the side of the mesh it now draws in.
      for (const p of skinned(before.root)) {
        const at = placeParts(after.root).find((q) => q.name === p.name);
        expect((at?.mesh.material as THREE.MeshStandardMaterial).side, `${team}/${p.name} side`).toBe((p.material as THREE.MeshStandardMaterial).side);
      }
      sides.push(`${team}:${meshes.length}`);
    }
    // A DoubleSide figure part and a FrontSide ramp part are not one draw: at least one shipped team keeps two.
    expect(sides.some((s) => s.endsWith(':2')), sides.join(' ')).toBe(true);
  });
});

describe('sarim_rifles, pinned to literals (measured from the shipped bytes, 8 Dec 2026; the webbing row 20 Dec 2026, GH-2690)', () => {
  /** [role, vertices, sRGB colour, roughness, metalness, environment multiplier, glints] on the shipped table with a sky environment. */
  const LITERALS: Array<[string, number, number, number, number, number, boolean]> = [
    ['boot', 1078, 0x9e4f30, 0.7, 0, 1, false],
    ['face', 255, 0xc78773, 0.6, 0, 1, false],
    ['keffiyeh', 2016, 0xe6d8be, 0.92, 0, 1, false],
    ['uniform', 14144, 0xd1a668, 0.92, 0, 1, false],
    // GH-2690: the base gear (the sling is its one mesh; the rest is paint), the rifle's sling, one mesh of 600 vertices, 200 a man, role `webbing` (its range is named for the mesh); the enemy `webbing` ramp on the table.
    ['sling', 600, 0x4e5433, 0.8, 0, 1, false],
    // gunmetal: a metal-class part (0.6 over the dielectric 0.3 the merged material is tagged with: 2x) that takes the glint.
    ['weapon', 2616, 0x5c625f, 0.42, 0.7, 2, true],
  ];
  it('each part\'s vertex range carries these numbers', async () => {
    const merged = await build('sarim_rifles', true, surfaceTableFor('clear', true), false);
    const mesh = skinned(merged.root)[0];
    expect(skinned(merged.root), 'a team with no bake is one draw').toHaveLength(1);
    const ranges = rangesOf(mesh) ?? [];
    expect(ranges.map((r) => r.name)).toEqual(LITERALS.map((l) => l[0]));
    LITERALS.forEach(([name, count, hex, roughness, metalness, envMult, glint], k) => {
      expect(ranges[k].count, `${name} vertices`).toBe(count);
      checkRange(
        mesh.geometry,
        ranges[k],
        { name, count, color: new THREE.Color().setHex(hex), roughness, metalness, envMult, mapped: false, glint, glintShare: glint ? 1 : 0 },
        `sarim_rifles/${name}`
      );
    });
  });
  it('a textured part takes the map: at_team\'s figure roles mix 1, and every part equals its unmerged self', async () => {
    const table = surfaceTableFor('clear', true);
    const unmerged = skinned((await build('at_team', false, table, true)).root).map(expectedOf);
    const merged = await build('at_team', true, table, true);
    expect(skinned(merged.root), 'the bake parts are one draw').toHaveLength(1);
    const mesh = skinned(merged.root)[0];
    const look = mesh.geometry.getAttribute(ROLE_LOOK_ATTRIBUTE);
    const ranges = rangesOf(mesh) ?? [];
    for (const r of ranges) {
      const want = BAKED_ROLES.has(r.name) ? 1 : unmerged.find((p) => p.name === r.name)?.mapped ? 1 : 0;
      for (let i = r.start; i < r.start + r.count; i++) expect(look.getW(i), `${r.name} vertex ${i}`).toBe(want);
    }
    expect(unmerged.filter((p) => BAKED_ROLES.has(p.name)).every((p) => p.mapped)).toBe(true);
    expect((mesh.material as THREE.MeshStandardMaterial).map, 'the merged material samples the one bake').not.toBeNull();
    expect((mesh.material as THREE.MeshStandardMaterial).side, 'a bake part stays double-sided').toBe(THREE.DoubleSide);
  });
});

describe('the merged material\'s compiled shader reads the per-vertex glint', () => {
  it('the glint lobe is scaled by vRlGlint on a merged weapon team, and not on an unmerged one', async () => {
    const shaderOf = (mat: THREE.Material): { vertexShader: string; fragmentShader: string } => {
      const shader = {
        uniforms: {},
        vertexShader: THREE.ShaderLib.physical.vertexShader,
        fragmentShader: THREE.ShaderLib.physical.fragmentShader,
      } as unknown as THREE.WebGLProgramParametersWithUniforms;
      mat.onBeforeCompile(shader, null as unknown as THREE.WebGLRenderer);
      return shader;
    };
    const merged = await build('sarim_rifles', true, surfaceTableFor('clear', true), false);
    const mm = skinned(merged.root)[0].material as THREE.MeshStandardMaterial;
    const fs = shaderOf(mm);
    expect(fs.fragmentShader).toContain(GLINT_LOBE_TERM_MASKED);
    expect(fs.fragmentShader).toContain('varying float vRlGlint');
    expect(fs.vertexShader).toContain('vRlGlint = rlGlint');
    const unmerged = await build('sarim_rifles', false, surfaceTableFor('clear', true), false);
    const weapon = skinned(unmerged.root).find((m) => m.name === 'weapon');
    const ws = shaderOf(weapon?.material as THREE.Material);
    expect(ws.fragmentShader).not.toContain('vRlGlint');
    expect(ws.fragmentShader).toContain('( uGlintGain * rlGlintLobe');
  });
  it('GH-3111: in rain a merged medic team lifts its flat rifle, pouches and radio less than its cloth: they are a mesh of their own, with no map', async () => {
    const merged = await build('inf_medic_squad', true, surfaceTableFor('rain', true), true);
    const meshes = skinned(merged.root);
    const mapped: string[] = [];
    const flat: string[] = [];
    for (const mesh of meshes) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      const ranges = rangesOf(mesh);
      expect(ranges, 'every mesh of the team is a merged one').toBeDefined();
      const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
      mat.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
      expect(shader.fragmentShader).toContain('#ifdef USE_MAP\nfloat rlLift = mix( uRainPlainExposure, uRainExposure, vRlLook.w );\n#else\nfloat rlLift = uRainPlainExposure;');
      const look = mesh.geometry.getAttribute(ROLE_LOOK_ATTRIBUTE);
      for (const r of ranges ?? []) {
        (mat.map ? mapped : flat).push(r.name);
        const w = Array.from({ length: r.count }, (_, i) => look.getW(r.start + i));
        expect(w.every((v) => v === (mat.map ? 1 : 0)), `${r.name}: every vertex says which it is`).toBe(true);
      }
    }
    expect(mapped).toEqual(expect.arrayContaining(['uniform', 'boot', 'face']));
    expect(flat).toEqual(expect.arrayContaining(['weapon', 'webbing', 'metal']));
  });
  it('patchSunGlint THROWS when the lobe term it must mask is not where it expects (never a silent full-gain glint)', () => {
    expect(() => patchSunGlint('varying float vRlGlint;\n#include <lights_physical_pars_fragment>')).not.toThrow();
    expect(patchSunGlint('varying float vRlGlint;\n#include <lights_physical_pars_fragment>')).toContain(GLINT_LOBE_TERM_MASKED);
    // A shader missing the ANCHOR throws as it always did.
    expect(() => patchSunGlint('varying float vRlGlint;')).toThrow(/sun-glint/);
  });
});

/** A minimal skinned part, for the refusal tests. */
function part(over: { name?: string; material?: Partial<THREE.MeshStandardMaterialParameters>; skeleton?: THREE.Skeleton; map?: THREE.Texture } = {}): RolePart {
  const bone = new THREE.Bone();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(12), 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 4));
  geometry.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2]), 1));
  const material = new THREE.MeshStandardMaterial({ ...(over.material ?? {}) });
  if (over.map) material.map = over.map;
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = over.name ?? 'p';
  mesh.add(bone);
  return { mesh, material };
}
/** Two parts sharing one parent and one skeleton, as a team's role meshes do. */
function pair(a: Parameters<typeof part>[0] = {}, b: Parameters<typeof part>[0] = {}): RolePart[] {
  const pa = part({ name: 'a', ...a });
  const pb = part({ name: 'b', ...b });
  const parent = new THREE.Group();
  parent.add(pa.mesh, pb.mesh);
  const skeleton = new THREE.Skeleton([new THREE.Bone()]);
  pa.mesh.bind(skeleton);
  pb.mesh.bind(skeleton);
  return [pa, pb];
}

describe('the merge groups what one draw cannot share, and refuses what it cannot carry per vertex', () => {
  it('a plain pair is one group', () => {
    expect(mergeRefusal(pair())).toBeNull();
    expect(planRoleMerge(pair()).map((g) => g.length)).toEqual([2]);
  });
  const texA = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  const texB = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  it('two parts that sample the SAME bake are one group; two DIFFERENT bakes are two (one material samples one map)', () => {
    expect(planRoleMerge(pair({ map: texA }, { map: texA })).map((g) => g.length)).toEqual([2]);
    const two = planRoleMerge(pair({ map: texA }, { map: texB }));
    expect(two.map((g) => g.length)).toEqual([1, 1]);
    // And a caller that hands the merge both bakes in one group is told no, never drawn with the first's.
    expect(() => mergeRoleMeshes(pair({ map: texA }, { map: texB }), null)).toThrow(/state|distinct textured base|textured base/);
  });
  // GH-2210: one part tagged with an environment class and one not. Today's merge stamped the merged material with the class (any
  // tagged part turns it on) and gave the untagged part a multiplier of 1, so it drew the full `unitDielectric` sky it never had.
  const tagged = (cls: string): RolePart[] => {
    const parts = pair();
    parts[0].material.userData[ENV_USERDATA_KEY] = cls;
    return parts;
  };
  it('a tagged and an untagged part are SPLIT into two draws; a caller that merges them anyway is refused', () => {
    expect(mergeRefusal(tagged('unitMetal'))).toBeNull();
    expect(planRoleMerge(tagged('unitMetal')).map((g) => g.map((p) => p.mesh.name))).toEqual([['a'], ['b']]);
    expect(() => mergeRoleMeshes(tagged('unitMetal'), null)).toThrow(/environment class/);
  });
  it('two tagged parts (even of different classes) stay one draw, each with its own intensity; two untagged stay one draw, with none', () => {
    const both = tagged('unitMetal');
    both[1].material.userData[ENV_USERDATA_KEY] = 'unitDielectric';
    expect(planRoleMerge(both).map((g) => g.length)).toEqual([2]);
    const m = mergeRoleMeshes(both, null);
    expect(m.material.userData[ENV_USERDATA_KEY]).toBe('unitDielectric');
    const look = m.geometry.getAttribute(ROLE_LOOK_ATTRIBUTE);
    expect([look.getZ(0), look.getZ(3)]).toEqual([2, 1]); // unitMetal 0.6 over 0.3; unitDielectric 1
    const plain = mergeRoleMeshes(pair(), null);
    expect(plain.material.userData[ENV_USERDATA_KEY]).toBeUndefined();
    expect(plain.geometry.getAttribute(ROLE_LOOK_ATTRIBUTE).getZ(0), 'an untagged part wants no environment').toBe(0);
  });
  it('a part with no bake joins the group of a baked part of the same state', () => {
    expect(planRoleMerge(pair({ map: texA }, {})).map((g) => g.length)).toEqual([2]);
  });
  const cases: Array<[string, Partial<THREE.MeshStandardMaterialParameters>]> = [
    ['side', { side: THREE.DoubleSide }],
    ['transparent', { transparent: true }],
    ['opacity', { opacity: 0.5 }],
    ['alphaTest', { alphaTest: 0.5 }],
    ['emissive', { emissive: new THREE.Color(0.2, 0, 0) }],
    ['depthWrite', { depthWrite: false }],
  ];
  it.each(cases)('a part with a different %s is its own group, and a mixed set is refused by the merge itself', (_n, over) => {
    expect(mergeRefusal(pair({}, { material: over }))).toBeNull();
    expect(planRoleMerge(pair({}, { material: over })).map((g) => g.length)).toEqual([1, 1]);
    expect(() => mergeRoleMeshes(pair({}, { material: over }), null)).toThrow(/differ in a state/);
  });
  it('parts that share a non-default state merge, and the merged material carries it', () => {
    const parts = pair({ material: { side: THREE.DoubleSide, opacity: 1 } }, { material: { side: THREE.DoubleSide } });
    expect(planRoleMerge(parts).map((g) => g.length)).toEqual([2]);
    const m = mergeRoleMeshes(parts, null);
    expect(m.material.side).toBe(THREE.DoubleSide);
  });
  it('different shadow flags or render order are different groups', () => {
    const shadow = pair();
    shadow[1].mesh.castShadow = true;
    expect(planRoleMerge(shadow).map((g) => g.length)).toEqual([1, 1]);
    const order = pair();
    order[1].mesh.renderOrder = 3;
    expect(planRoleMerge(order).map((g) => g.length)).toEqual([1, 1]);
  });
  it('a part with morph targets or its own vertex colours refuses the whole team', () => {
    const morph = pair();
    morph[1].mesh.geometry.morphAttributes.position = [new THREE.BufferAttribute(new Float32Array(9), 3)];
    expect(mergeRefusal(morph)).toMatch(/morph/);
    const colours = pair();
    colours[1].mesh.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(9), 3));
    expect(mergeRefusal(colours)).toMatch(/vertex colours/);
  });
});

/** The triangle corners of a shell, de-indexed: `position`, `aExpand` and the skin, in triangle order. */
function corners(g: THREE.BufferGeometry): number[][] {
  const out: number[][] = [];
  const n = g.index ? g.index.count : g.getAttribute('position').count;
  const names = ['position', SILHOUETTE_EXPAND_ATTRIBUTE, 'skinIndex', 'skinWeight'];
  for (let t = 0; t < n; t++) {
    const v = g.index ? g.index.getX(t) : t;
    const row: number[] = [];
    for (const name of names) {
      const a = g.getAttribute(name);
      for (let c = 0; c < a.itemSize; c++) row.push(a.getComponent(v, c));
    }
    out.push(row);
  }
  return out;
}

describe('the outline of a merged team is the outline its role meshes made (no crack at a part seam, GH-1788)', () => {
  for (const team of TEAMS) {
    it(`${team}: the same triangles, the same expansion directions, the same welded vertex count`, async () => {
      const table = surfaceTableFor('clear', true);
      // The bake injected as the browser has it, so a team of two states (a bake part and a ramp part) is checked as two meshes.
      const textured = TEXTURED_INFANTRY_TYPES.has(team);
      const before = await build(team, false, table, textured);
      const after = await build(team, true, table, textured);
      const mat = new THREE.MeshBasicMaterial();
      const a = attachMeshSilhouette(before.root, mat);
      const b = attachMeshSilhouette(after.root, mat);
      expect(b, 'one outline for the one mesh').toHaveLength(1);
      expect(a, 'the role meshes shared one outline').toHaveLength(1);
      const ca = corners(a[0].geometry);
      const cb = corners(b[0].geometry);
      expect(cb.length).toBe(ca.length);
      // The same triangles; their ORDER follows the merged meshes' (a team of two states has two), so compared as a multiset.
      const key = (rows: number[][]): string[] => rows.map((r) => r.join(',')).sort();
      expect(key(cb)).toEqual(key(ca));
      expect(b[0].geometry.getAttribute('position').count, 'welded vertex count').toBe(a[0].geometry.getAttribute('position').count);
    });
  }
});

/** The bytes a geometry's attributes and index hold, logically (count x item size x element size: an interleaved buffer's padding is not counted). */
function geometryBytes(g: THREE.BufferGeometry): number {
  let n = 0;
  for (const name of Object.keys(g.attributes)) {
    const a = g.getAttribute(name);
    n += a.count * a.itemSize * (a.array as THREE.TypedArray).BYTES_PER_ELEMENT;
  }
  return n + (g.index ? g.index.array.byteLength : 0);
}

describe('what the merge adds to memory (GH-2066): 32 bytes a vertex, less a second UV set it does not carry', () => {
  it('every shipped team: the merged geometry holds exactly the parts\' own bytes plus colour (12), look (16) and glint (4) a vertex', async () => {
    const table = surfaceTableFor('clear', true);
    let verts = 0;
    let merged = 0;
    let before = 0;
    let after = 0;
    for (const team of TEAMS) {
      const textured = TEXTURED_INFANTRY_TYPES.has(team);
      const a = await build(team, false, table, textured);
      const b = await build(team, true, table, textured);
      const va = a.geometries.reduce((n, g) => n + g.getAttribute('position').count, 0);
      const vb = b.geometries.reduce((n, g) => n + g.getAttribute('position').count, 0);
      expect(vb, `${team} vertices`).toBe(va);
      // De-interleaved, the unmerged parts are position 12, normal 12, uv 8, skinIndex 4 (Uint8), skinWeight 16 = 52 a vertex.
      const bytesA = a.geometries.reduce((n, g) => n + geometryBytes(g), 0);
      const bytesB = b.geometries.reduce((n, g) => n + geometryBytes(g), 0);
      const indexA = a.geometries.reduce((n, g) => n + (g.index ? g.index.array.byteLength : 0), 0);
      const indexB = b.geometries.reduce((n, g) => n + (g.index ? g.index.array.byteLength : 0), 0);
      // The merge adds the three per-vertex attributes and keeps every other byte (the index may widen to 32 bits past 65,535 vertices).
      // Only the merged meshes carry the new attributes; a part left alone (a group of one) is as it was.
      const mergedVerts = b.geometries.filter((g) => g.getAttribute(ROLE_LOOK_ATTRIBUTE)).reduce((n, g) => n + g.getAttribute('position').count, 0);
      // A merged part that had no `uv` gets one (8 bytes a vertex): the merged geometry is one set of attributes.
      const mergedNames = new Set(skinned(b.root).flatMap((m) => rangesOf(m)?.map((r) => r.name) ?? []));
      const noUv = skinned(a.root)
        .filter((m) => mergedNames.has(m.name) && !m.geometry.getAttribute('uv'))
        .reduce((n, m) => n + m.geometry.getAttribute('position').count, 0);
      // And a second UV set (`uv1`, a Meshy export's, read by no material here: there is no light or ao map) is not carried: -8 a vertex.
      const uv1 = skinned(a.root)
        .filter((m) => mergedNames.has(m.name) && m.geometry.getAttribute('uv1'))
        .reduce((n, m) => n + m.geometry.getAttribute('position').count, 0);
      expect(bytesB - indexB - (bytesA - indexA), `${team} attribute bytes added`).toBe(32 * mergedVerts + 8 * noUv - 8 * uv1);
      merged += mergedVerts;
      verts += va;
      before += bytesA;
      after += bytesB;
    }
    console.info(`role-merge memory: ${merged} of ${verts} vertices merged, over ${TEAMS.length} teams; geometry ${(before / 1048576).toFixed(1)} MiB -> ${(after / 1048576).toFixed(1)} MiB (+${((after - before) / 1048576).toFixed(1)} MiB, +${(((after - before) / before) * 100).toFixed(0)}%)`);
  }, 120_000);
});
