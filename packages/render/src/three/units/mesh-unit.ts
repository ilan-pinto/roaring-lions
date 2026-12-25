/**
 * Mesh units: the `SkinnedMesh` path `ThreeRenderer` draws beside billboard
 * units, additive and behind a flag -- nothing calls `loadMeshUnit` yet, so
 * until something does, every existing billboard type keeps drawing exactly
 * as before. Built against `docs/superpowers/specs/2026-08-28-mesh-unit-
 * contract.md`, the pinned contract the (parallel) export side targets, not
 * against any file on disk -- no `art/meshes/*.glb` exists at the time this
 * was written. See this task's own report for what stands in for one in
 * tests.
 *
 * Split like `units/structures.ts` and `units/instances.ts`: pure decision
 * logic (`mesh-role.ts`, `mesh-anim.ts`) above the `THREE.*` line, the
 * GPU-facing construction below it. Unlike `instances.ts`'s billboards,
 * `THREE.SkinnedMesh`/`THREE.AnimationMixer`/`GLTFLoader.parse` build real JS
 * objects that need no live `WebGLRenderer` -- `fog-mesh.ts`'s own top
 * comment established the precedent this module and its tests follow.
 *
 * ## One clone, one mixer, per living entity -- not instanced
 *
 * `docs/superpowers/specs/2026-08-26-three-renderer-design.md`'s "Technical
 * decisions" names a bone-matrix texture plus one `InstancedMesh` per unit
 * type as Phase F's EVENTUAL shape, for the reason its own spike measured:
 * a naive `SkinnedMesh`-plus-`AnimationMixer` per unit "only exceeds budget
 * past ~1200" units, and this task's own brief asks for none of that
 * optimisation -- only "load a GLB", "one material per role", "clip
 * selection", "AnimationMixer", "scale", "render order", "dispose". This
 * module is that naive, correct, first cut: one `SkeletonUtils.clone` and
 * one `AnimationMixer` per living entity of a mesh-enabled type, pooled by
 * entity id and torn down when the entity dies. Revisiting this for the
 * bone-texture/instancing shape is a later task's job, not a silent scope
 * expansion of this one.
 */
import { parseFireExtras, type FirePoints } from './fire-points';
import * as THREE from 'three';
import { coldGltfLoader, gltfLoader } from './gltf-loader';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { ClipName } from '../../sheet';
import { rampMaterial, texturedMaterial } from '../world-materials';
import { SURFACE_PARAMS, figureRimFor, surfaceMaterialFor, type SurfaceTable } from './unit-surface';
import { isMeshRole, rampForRole, type MeshFaction } from './mesh-role';
import {
  isMeshClipName,
  MESH_SCALE,
  parseGaitExtras,
  type GaitMetrics,
  type LocomotionClip,
} from './mesh-anim';
import { clipScaleSignatures, type ClipPlayer } from './mesh-clip';
import { HULL_RENDER_ORDER } from './render-order';
import { mergeRefusal, mergeRoleMeshes, planRoleMerge, type RolePart } from './role-merge';
import { asSurrenderArms, SURRENDER_ARMS_NAME } from './surrender-arms';
import { asCasualty, WEARS_KEY, type CasualtyPart } from './light-casualty';
import { applyInfantryKit, INFANTRY_KIT_ENABLED, type InfantryKitTiers } from './infantry-kit';
import { buildSquadRig, parseFigureExtras, splitClips, type FigureSpec, type SquadRig } from './squad-rig';
import {
  applyCivilianTint,
  liftCivilianTintTable,
  civilianTintAxis,
  huedLook,
  type CivilianTintAxis,
  meshRoleOf,
  MIDDLE_TONE,
  tintedBase,
  type CivilianTintTable,
  type ForgedLook,
  createCivilianTintTable,
} from './civilian-tint';
import { NEUTRAL_HUE } from './civilian-hue';
import { liftWoundedInPlace, liftWoundedTemplate } from './wounded-read';

/**
 * GH-2066: a team's skinned role meshes are merged into one at template build (`role-merge.ts`). The switch exists for the census
 * gate's falsification (set it false and `perf:census` reads today's count), never as a runtime option.
 */
export const ROLE_MERGE_ENABLED = true;

/**
 * The switch a template build reads: `ROLE_MERGE_ENABLED`, unless the page set `window.__rlRoleMerge = false` before it booted (a
 * dev A/B only: `tools/src/perf/role-merge-ab.ts` injects it with `addInitScript` to draw the same frame merged and unmerged).
 * Nothing in the app sets it, and the sim never reads it.
 */
export function roleMergeOn(): boolean {
  return ROLE_MERGE_ENABLED && (globalThis as { __rlRoleMerge?: unknown }).__rlRoleMerge !== false;
}

/**
 * One loaded `art/meshes/<team_id>.glb`, kept as a clone source -- `root` is
 * never added to a scene directly, only ever passed to `SkeletonUtils.clone`
 * (`instantiateMeshUnit` below). `materials`/`geometries` are the template's
 * OWN resources, shared by reference across every clone
 * (`THREE.Object3D.clone`'s own contract: transforms and children are
 * copied, `.geometry`/`.material` are not) -- so they are disposed exactly
 * once, here, never per-clone. Disposing a clone's own `.geometry`/
 * `.material` would be disposing a resource every OTHER live clone of the
 * same type still points at.
 */
export interface MeshUnitTemplate {
  readonly root: THREE.Object3D;
  readonly clips: ReadonlyMap<ClipName, THREE.AnimationClip>;
  readonly materials: readonly THREE.Material[];
  readonly geometries: readonly THREE.BufferGeometry[];
  /** Design D2: `scaleSignature` per clip, computed once here. */
  readonly clipScale: ReadonlyMap<ClipName, string | null>;
  /**
   * What this GLB's own legs describe, per locomotion clip -- the `rl_gait`
   * scene extra `pnpm gait:meshes` writes (design sec 3.4), read once here
   * rather than per frame.
   *
   * `undefined` for a GLB that declares none, which is the legitimate state
   * of `atgm_cell`, `mortar_crew`, `digger_crew` (crew-served: `teams.py`
   * gives their figures `animates: False`, so `move` keys no leg at all) and
   * `moto_rpg` (a motorcycle). Those keep `timeScale = 1`, exactly today's
   * behaviour.
   *
   * Keyed by `LocomotionClip`, not by `ClipName`, and that is load-bearing
   * rather than tidy: it is what makes "non-locomotion clips are never
   * rate-scaled" a compile error instead of a convention the draw loop has
   * to remember. See `mesh-anim.ts`'s `LOCOMOTION_CLIPS`.
   */
  readonly gait?: ReadonlyMap<LocomotionClip, GaitMetrics>;
  /** `extras.rl_figures` (the motion pass): who fires what, who is a squad. */
  readonly figures?: readonly FigureSpec[];
  /** The clips split per figure, for a squad; null otherwise (`squad-rig.ts`). */
  readonly figureClips?: ReadonlyMap<string, ReadonlyMap<ClipName, THREE.AnimationClip>> | null;
  /** `extras.rl_fire`: a crew-served weapon's muzzle, backblast and
   *  baseplate, measured on its own mesh (`units/fire-points.ts`). */
  readonly fire?: FirePoints;
  /** The GLB carried kit nodes (GH-826), whatever tiers were bought. A
   *  versus room builds a second template for the other seat's kit only for
   *  a team that is kitted. */
  readonly kitted?: boolean;
  /** GH-1438 E14: a `civilian` template's skin and cloth tones per role (`units/civilian-tint.ts`); absent on every other. */
  readonly civilianTint?: CivilianTintTable;
  /** GH-3152: the man a medic team handles, kept out of the team's own mesh (`light-casualty.ts`). */
  readonly casualty?: CasualtyPart;
  /** The GLB it was built from, as its loader was given it. */
  readonly file?: string;
}

/**
 * Assembles a `MeshUnitTemplate` from an already-parsed `GLTF` result --
 * decoupled from `GLTFLoader` itself (`loadMeshUnitTemplate` below owns the
 * fetch) so this half, the actual contract-reading logic, is exercised
 * directly against a hand-authored fixture in tests with no network and no
 * `WebGLRenderer`. Typed against the two fields it reads rather than the
 * full `GLTF` interface, so a test fixture needs to supply only `scene` and
 * `animations`.
 *
 * Walks every mesh in the loaded scene, resolving its role from
 * `extras.rl_role`, falling back to the node/mesh name -- the contract's own
 * "either alone has failed once already in this project" line, and the
 * reason both are read here rather than just one. An unmapped role is
 * collected and reported ONCE, listing every offender, rather than thrown on
 * the first -- matching the spike's own `rig-scene.ts` precedent -- and an
 * unrecognised animation clip name fails the same way `mesh-unit-
 * contract.md` demands: "a clip present under any other name is a failure."
 *
 * `root.scale` is set to `MESH_SCALE` here, once, on the template -- not
 * per-clone -- because `SkeletonUtils.clone` copies whatever `.scale` the
 * source object already has, so every future clone inherits it for free.
 */
export function buildMeshUnitTemplate(
  gltf: Pick<GLTF, 'scene' | 'animations'>,
  faction: MeshFaction,
  /**
   * The GLB's URL, used ONLY to name the file in a warning. Defaulted rather
   * than required so every existing caller (six test files, and
   * `loadMeshUnitTemplate`, which does pass it) compiles unchanged -- the
   * parameter buys a better message, and making it mandatory would have been
   * a churn cost paid by callers that never warn.
   */
  label = '(unnamed glb)',
  /**
   * The caller's answer to `TEXTURED_INFANTRY_TYPES.has(unitTypeId)` -- see
   * `units/textured-infantry.ts`. Defaults to `false`, like
   * `buildVehicleMeshTemplate`'s: a mesh that ships a texture for a team not
   * on the list throws rather than being silently repainted over.
   */
  allowTextured = false,
  /**
   * The team's bought tiers by track (GH-826), merged into its role
   * primitives here, once, before anything else reads the scene
   * (`units/infantry-kit.ts`). Absent or all-zero is the shipped figure.
   */
  kitTiers?: InfantryKitTiers,
  /**
   * Whether `kitTiers` is honoured. Defaults to the shipped switch
   * (`INFANTRY_KIT_ENABLED`, on since 29 Oct 2026: GH-826); only a test passes
   * a value. When off, the kit nodes are still stripped, exactly as at tier 0.
   */
  kitEnabled: boolean = INFANTRY_KIT_ENABLED,
  /**
   * The surface table the renderer was built with (GH-871 P4 T5: the wet one
   * under rain). Defaults to the shipped `SURFACE_PARAMS`.
   */
  surfaces: SurfaceTable = SURFACE_PARAMS,
  /** GH-2066: merge the skinned role meshes into one (`role-merge.ts`). Only a test that reads the role meshes passes `false`. */
  mergeRoles: boolean = roleMergeOn()
): MeshUnitTemplate {
  const root = gltf.scene;
  root.scale.setScalar(MESH_SCALE);
  // Before the role walk below: a kit node is not a role mesh, and a part the
  // brigade has not bought must not draw.
  const kit = applyInfantryKit(root, kitEnabled ? kitTiers : undefined);
  for (const unused of kit.unused) unused.dispose();

  // GH-3158: a team that carries stretchers says so in its file (`rl_rescue`): 1.1 m of folded poles and a slung carbine on each back.
  const surfaceOpts = { stretchers: root.userData.rl_rescue !== undefined };

  const materials: THREE.Material[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  // GH-2066: the skinned role meshes with the material each would draw with, and the textured bases they were cut from, for the merge below.
  const roleParts: RolePart[] = [];
  const texturedBases = new Set<THREE.Material>();
  const unmapped = new Set<string>();
  const smuggled = new Set<string>();
  // GH-1438 E14: a civilian's skin and cloth looks, forged on demand and owned by the template (`units/civilian-tint.ts`).
  const tintRoles = new Map<string, { axis: CivilianTintAxis; forge: (tone: number, hue: number) => ForgedLook }>();
  /** The forge for `role`, cut from its pre-surface `base`: 5 luminance tones x 5 hue steps, each made on its first use; `middle`
   *  (the mesh's own material) is tone 2 at hue 2. */
  const addTones = (role: string, base: THREE.MeshStandardMaterial, middle: THREE.Material): void => {
    const axis = faction === 'civilian' ? civilianTintAxis(role) : null;
    if (axis === null || tintRoles.has(role)) return;
    tintRoles.set(role, {
      axis,
      forge: (k, h) => {
        if (k === MIDDLE_TONE && h === NEUTRAL_HUE) return { look: middle, made: [] };
        // Tinted BEFORE the surface pass, so the look keeps its class, rim and registry like any other base. The hue goes on the
        // surface clone this look owns (one program for every hued material: `civilian-hue.ts`).
        const tb = tintedBase(base, role, k);
        const look = surfaceMaterialFor(tb, role, undefined, surfaces, figureRimFor(surfaces, faction), surfaceOpts);
        huedLook(look as THREE.MeshStandardMaterial, role, h);
        // The tinted base is only the surface clone's SOURCE (nothing draws it, and nothing holds it once the clone is cut): it is
        // not owned, so it is collected rather than kept, half the materials a look used to cost. A role with no surface class
        // draws the base itself, and that one is owned.
        return { look, made: [look] };
      },
    });
  };

  const casualtyMeshes: THREE.SkinnedMesh[] = [];

  const noteRolePart = (mesh: THREE.Mesh, material: THREE.Material): void => {
    const std = material as THREE.MeshStandardMaterial;
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh && std.isMeshStandardMaterial) {
      roleParts.push({ mesh: mesh as THREE.SkinnedMesh, material: std });
    }
  };

  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.userData[WEARS_KEY] !== undefined) {
      casualtyMeshes.push(mesh as THREE.SkinnedMesh);
      return;
    }
    const role = meshRoleOf(mesh);
    // The per-MESH textured opt-out, checked BEFORE the role: a textured mesh
    // needs no ramp. Mirrors `buildVehicleMeshTemplate`'s identical block.
    const loaded = mesh.material as THREE.Material | undefined;
    const loadedMap =
      loaded && 'map' in loaded ? ((loaded as { map?: THREE.Texture | null }).map ?? null) : null;
    if (loadedMap) {
      if (!allowTextured) {
        smuggled.add(role || '(unnamed mesh)');
        return;
      }
      const base = texturedMaterial(loaded as THREE.Material);
      texturedBases.add(base);
      if (!materials.includes(base)) materials.push(base);
      // GH-705 Task 6: the role's own surface clone (unit-surface.ts).
      const textured = surfaceMaterialFor(base, role, undefined, surfaces, figureRimFor(surfaces, faction), surfaceOpts);
      mesh.material = textured;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.renderOrder = HULL_RENDER_ORDER;
      if (!materials.includes(textured)) materials.push(textured);
      geometries.push(mesh.geometry);
      noteRolePart(mesh, textured);
      addTones(role, base, textured);
      return;
    }
    if (!isMeshRole(role)) {
      unmapped.add(role || '(unnamed mesh)');
      return;
    }
    const ramped = rampMaterial(rampForRole(role, faction));
    const mat = surfaceMaterialFor(ramped, role, undefined, surfaces, figureRimFor(surfaces, faction), surfaceOpts);
    mesh.material = mat;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.renderOrder = HULL_RENDER_ORDER;
    materials.push(mat);
    geometries.push(mesh.geometry);
    noteRolePart(mesh, mat);
    // The palette path too (a figure with no bake, or a headless parse that decodes none), so the tone never depends on it.
    addTones(role, ramped, mat);
  });

  const bodyParts = roleParts.map((p) => p.mesh);
  // GH-2817: the surrender's arms stay out of the merge below, and undrawn until a clip shows them.
  const armsAt = roleParts.findIndex((p) => p.mesh.name === SURRENDER_ARMS_NAME);
  let armsMaterial: THREE.Material | null = null;
  if (armsAt >= 0) {
    const [{ mesh, material }] = roleParts.splice(armsAt, 1);
    armsMaterial = material;
    asSurrenderArms(mesh, roleParts.map((p) => p.mesh));
  }

  if (smuggled.size > 0) {
    throw new Error(
      `mesh-unit: ${label}: ${[...smuggled].join(', ')} ships a texture, but the team is not in ` +
        `TEXTURED_INFANTRY_TYPES (textured-infantry.ts). Add it there and to TEXTURED_INFANTRY_EXEMPT ` +
        `in tools/validate_mesh_assets.py, or export the GLB without materials.`
    );
  }
  if (unmapped.size > 0) {
    throw new Error(`mesh-unit: no ramp for rl_role ${[...unmapped].join(', ')}`);
  }

  const clips = new Map<ClipName, THREE.AnimationClip>();
  for (const clip of gltf.animations) {
    if (!isMeshClipName(clip.name)) {
      throw new Error(
        `mesh-unit: animation "${clip.name}" is not a recognised clip name (mesh-unit-contract.md)`
      );
    }
    clips.set(clip.name, clip);
  }

  // GH-3152: before the merge below, while the team's own meshes can still say how far they reach.
  const casualty = casualtyMeshes.length > 0 ? asCasualty(casualtyMeshes, bodyParts, clips, faction, surfaces, mergeRoles) : null;
  if (casualty) {
    for (const m of casualty.part.meshes) m.renderOrder = HULL_RENDER_ORDER;
    materials.push(...casualty.materials);
    geometries.push(...casualty.geometries);
  }

  // GH-2066: one skinned mesh per team (`role-merge.ts`). A civilian keeps its role meshes (its tones are a material per role per
  // entity); a team the merge refuses keeps them too, which `role-merge.test.ts` shows no shipped team does.
  if (mergeRoles && faction !== 'civilian' && mergeRefusal(roleParts) === null) {
    for (const group of planRoleMerge(roleParts)) {
      // A group of one is left as it was: nothing to merge.
      if (group.length < 2) continue;
      // The textured base the group's mapped parts sample (`planRoleMerge` has split a second bake into its own group).
      const mappedPart = group.find((p) => p.material.map && p.mesh.geometry.getAttribute('uv'));
      const base = mappedPart ? ([...texturedBases].find((b) => (b as THREE.MeshStandardMaterial).map === mappedPart.material.map) as THREE.MeshStandardMaterial | undefined) : undefined;
      const merged = mergeRoleMeshes(group, base ?? null);
      for (const part of group) {
        const at = materials.indexOf(part.material);
        // The arms draw with the uniform's own material: it stays the template's, or it gets no sky light and is never freed.
        if (at >= 0 && !texturedBases.has(part.material) && part.material !== armsMaterial) {
          materials.splice(at, 1);
          part.material.dispose();
        }
        const g = geometries.indexOf(part.mesh.geometry);
        if (g >= 0) geometries.splice(g, 1);
        part.mesh.geometry.dispose();
      }
      materials.push(merged.material);
      geometries.push(merged.geometry);
    }
  }

  // Scene-level glTF `extras`, which `GLTFLoader` surfaces as
  // `scene.userData`. VALIDATED rather than cast: this number crosses a
  // process boundary from a post-export build step, and the realistic
  // failure is a file one `pnpm gait:meshes` behind, not a hostile one. A
  // malformed entry is dropped with the file named (`parseGaitExtras`), not
  // thrown -- unlike an unrecognised role or clip name above, a missing gait
  // costs the unit its rate-match and nothing else, where refusing the GLB
  // would cost the player the unit.
  const gait = parseGaitExtras((root.userData as { rl_gait?: unknown }).rl_gait, label);
  const clipScale = clipScaleSignatures(clips);
  const figures = parseFigureExtras((root.userData as { rl_figures?: unknown }).rl_figures, label);
  const squadPrefixes = figures.filter((f) => f.squad).map((f) => f.prefix);
  const figureClips =
    squadPrefixes.length > 0 && squadPrefixes.length === figures.length ? splitClips(clips, squadPrefixes) : null;
  if (squadPrefixes.length > 0 && !figureClips) {
    console.warn(`mesh-unit: ${label} marks a squad, but a clip keys a bone no figure owns -- drawn as one team`);
  }

  const fire = parseFireExtras((root.userData as { rl_fire?: unknown }).rl_fire, label);

  return {
    root, clips, materials, geometries, clipScale, figures, figureClips, file: label,
    ...(gait !== undefined ? { gait } : {}),
    ...(fire !== undefined ? { fire } : {}),
    ...(kit.kitted ? { kitted: true } : {}),
    ...(casualty ? { casualty: casualty.part } : {}),
    ...(tintRoles.size > 0 ? { civilianTint: createCivilianTintTable(tintRoles) } : {}),
  };
}

/**
 * Fetches and parses `glbUrl`, then builds a `MeshUnitTemplate` from it --
 * the network half `buildMeshUnitTemplate` deliberately does not own. Mirrors
 * the spike's own `gltfLoader().loadAsync(glbUrl)` call
 * (`spike/rig-scene.ts`).
 */
export async function loadMeshUnitTemplate(
  glbUrl: string,
  faction: MeshFaction,
  allowTextured = false,
  /** GH-469: keep the textures encoded until `warmColdTextures`. */
  cold = false,
  /** GH-826: the team's bought kit tiers. */
  kitTiers?: InfantryKitTiers,
  /** See `buildMeshUnitTemplate`: defaults to the shipped switch. */
  kitEnabled: boolean = INFANTRY_KIT_ENABLED,
  /** See `buildMeshUnitTemplate`: the renderer's surface table. */
  surfaces: SurfaceTable = SURFACE_PARAMS,
  /** GH-2066: merge the skinned role meshes (`role-merge.ts`). The renderer passes false on a node boot, where the merge has no node twin. */
  mergeRoles: boolean = roleMergeOn()
): Promise<MeshUnitTemplate> {
  const gltf = await (cold ? coldGltfLoader() : gltfLoader()).loadAsync(glbUrl);
  return buildMeshUnitTemplate(gltf, faction, glbUrl, allowTextured, kitTiers, kitEnabled, surfaces, mergeRoles);
}

/** One living entity's mesh instance: an independent clone (own skeleton,
 *  own bones -- `SkeletonUtils.clone`'s whole point) driven by its own
 *  `AnimationMixer` on real frame time, never sim time (invariant 1). */
export interface MeshUnitEntity extends ClipPlayer {
  readonly typeId: string;
  readonly root: THREE.Object3D;
  readonly mixer: THREE.AnimationMixer;
  /** Per-figure players, slots and recoil (`squad-rig.ts`); null for a team
   *  the motion pass did not mark. Optional so a hand-built entity in a test
   *  need not carry one. */
  readonly squad?: SquadRig | null;
}

/**
 * Clones `template.root` (`SkeletonUtils.clone`, NOT `Object3D.clone` --
 * three.js's plain clone shares one `Skeleton`/one set of `Bone`s across
 * every clone, so two entities animating at different clip phases would
 * fight over the same bones; `SkeletonUtils.clone` gives each clone its own
 * skeleton, cloned from the template's, with bones remapped 1:1 --
 * `mesh-unit.test.ts` asserts this directly rather than trusting the three.js
 * changelog), builds one `AnimationMixer` bound to the clone, and one
 * `AnimationAction` per clip the template's GLB declared.
 *
 * `renderOrder` is set again here (`buildMeshUnitTemplate` already set it on
 * the TEMPLATE's own meshes) because `SkeletonUtils.clone` clones each mesh's
 * OWN properties, `renderOrder` included -- so this second pass is belt and
 * braces, not strictly needed, but the cost of asserting it directly on the
 * object this module actually adds to a scene is one `traverse` call, and
 * "read `render-order.ts` before setting any `renderOrder`" is cheaper to
 * honour twice than to get wrong once.
 */
export function instantiateMeshUnit(
  template: MeshUnitTemplate,
  typeId: string,
  /** GH-1438 E14: the sim entity id, which picks a civilian's tones. Absent (a showcase or test clone) draws the middle ones. */
  entityId?: number
): MeshUnitEntity {
  const root = cloneSkinned(template.root);
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) mesh.renderOrder = HULL_RENDER_ORDER;
  });
  if (template.civilianTint !== undefined && entityId !== undefined) applyCivilianTint(root, template.civilianTint, entityId);

  const mixer = new THREE.AnimationMixer(root);
  const actions = new Map<ClipName, THREE.AnimationAction>();
  for (const [name, clip] of template.clips) {
    actions.set(name, mixer.clipAction(clip));
  }

  const squad = buildSquadRig(root, mixer, template.figures ?? [], template.figureClips ?? null);
  return { typeId, root, mixer, actions, currentClip: null, clipScale: template.clipScale, fades: new Map(), squad };
}

/**
 * GH-707 / GH-1438 E14: a WOUNDED type's template with the albedo floor on EVERY material it can draw. `liftWoundedTemplate` lifts
 * only the template's own meshes' (middle-look) materials; a civilian's other tone and hue materials are cut beside them
 * (`civilianTint`), so they take the same lift here, or a figure whose tone is not the middle one would draw without the floor.
 * Returns a template whose `materials` and `civilianTint` carry the copies, so `disposeMeshUnitTemplate` frees them.
 */
export function liftWoundedMeshTemplate(t: MeshUnitTemplate): MeshUnitTemplate {
  return {
    ...t,
    materials: [...t.materials, ...liftWoundedTemplate(t.root)],
    ...(t.civilianTint !== undefined
      ? { civilianTint: liftCivilianTintTable(t.civilianTint, liftWoundedInPlace) }
      : {}),
  };
}

/**
 * Every material an entity cloned from `template` can draw with, for the environment registry (`material.envMap` per class):
 * the template's own meshes' materials PLUS a civilian's tone materials (`civilianTint.owned`), which are not in
 * `template.materials` and would otherwise draw without the sky light the middle tone gets. Each is then adopted under its own
 * class tag (a tone clones its base's `userData`) else the caller's fallback, so a tone matches the material it was cut from.
 */
export function meshTemplateEnvMaterials(template: MeshUnitTemplate): THREE.Material[] {
  return [...template.materials, ...(template.civilianTint?.owned ?? [])];
}

/** Releases everything a `MeshUnitEntity` owns for itself -- its mixer's
 *  actions. Its `root`'s meshes share the TEMPLATE's geometries/materials
 *  (see `MeshUnitTemplate`'s own doc comment) and must not be disposed here;
 *  only `disposeMeshUnitTemplate` (below) owns those. */
export function disposeMeshUnitEntity(entity: MeshUnitEntity): void {
  entity.mixer.stopAllAction();
  entity.mixer.uncacheRoot(entity.root);
}

/** Releases a template's own owned resources -- every clone made from it
 *  must already be torn down (`disposeMeshUnitEntity`) and removed from the
 *  scene before this runs, since they share these exact objects by
 *  reference. */
export function disposeMeshUnitTemplate(template: MeshUnitTemplate): void {
  for (const material of template.materials) material.dispose();
  for (const material of template.civilianTint?.owned ?? []) material.dispose();
  for (const geometry of template.geometries) geometry.dispose();
}
