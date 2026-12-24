/**
 * Death for a `MeshUnitEntity` -- the gap this task exists to close.
 * `ThreeRenderer.updateMeshUnits`'s own prune loop, before this module
 * existed, tore an entity down the instant `alive[i]` flipped to 0: no
 * fade, no death pose, nothing left behind. The billboard path Pixi ported
 * to (`renderer.ts`'s `stepDeaths`/`addWreck`) does three things a mesh unit
 * had none of -- fades, plays a down pose, and persists a wreck for a unit
 * type whose sheet has one -- and this module ports all three, verbatim in
 * timing and curve, onto the mesh path.
 *
 * Split like every other module in this directory: pure decision logic
 * (the fade curve, `meshDeathOpacity`/`meshDeathSinkPx`) above the
 * `THREE.*` line, GPU-facing state below it -- but unlike `mesh-unit.ts`,
 * even the "below the line" half here is built to be exercised with real
 * (non-GPU) `THREE.Scene`/`THREE.Object3D`/`THREE.Material` objects and no
 * `WebGLRenderer`, the same precedent `fog-mesh.ts` and `mesh-unit.ts`
 * themselves established: every function takes its scene/entity/environment
 * as plain arguments rather than reaching into `ThreeRenderer`'s private
 * fields, so `ThreeRenderer.ts`'s own job shrinks to bookkeeping three
 * arrays and calling in.
 *
 * ## The fade is no longer the whole death (D4/D5)
 *
 * The paragraph above described the ENTIRE death before D3/D5 landed. Three
 * shapes now share `beginMeshDeath`'s priority chain (see that function's own
 * doc comment): an authored `fall`/`fallAlt` plays through `falling` and,
 * per D4, never fades at all -- the fall IS the death's visible motion, and
 * it ends lying in exactly the pose its paired wreck clip holds (D3's
 * `pickDeathClips`, which picks the fall and the wreck as one unit so a body
 * never falls one way and wakes up posed another); a body already lying in
 * its wreck's own geometry (a prone sniper on overwatch) skips straight to
 * `settling`; and everything else enters `toppling` (D5) -- the generic
 * per-figure pitch this file's own "The generic topple" section below
 * describes -- which likewise never fades, only a body with NEITHER a fall
 * NOR a wreck clip ever reaches this file's fade curve at all (a civilian,
 * whose GLB carries `down` but no `wreck`; since GH-3140 she lies whole for
 * `LYING_SECONDS` first). `DyingMeshUnit.phase` (`falling` / `toppling` /
 * `lying` / `fading` / `settling`) is what replaced the old
 * `settling: boolean` to say which of these shapes a given corpse is
 * currently in -- see that type's own doc comment and `stepMeshDeath`'s.
 *
 * ## The generic topple (D5)
 *
 * A body with no authored fall and no already-down match does not simply
 * play a static `down` pose and fade (the pre-D5 behaviour) -- each
 * currently-live figure root (`liveFigureRoots`: a parentless bone at scale
 * 1 WITH a bone of its own riding on it -- Ruling 11, see that function's own
 * doc comment -- the kit/Meshy convention the scale-swap already relies on)
 * pitches 90
 * degrees over `TOPPLE_SECONDS`, about the horizontal line through the
 * ground point beneath ITS OWN origin -- never the entity root -- so a
 * figure's feet never move while its body falls. Multiple figures (a mortar
 * team, a squad) are staggered `TOPPLE_STAGGER_SECONDS` apart
 * (`beginTopple`'s own `delaySeconds`) rather than dropping in lockstep. The
 * direction is away from the killer's last known position, or straight back
 * from the entity's own facing when there is none (`toppleDirection`). Once
 * every figure has finished (`ToppleState.totalSeconds`), a man who went slack
 * on the way down stays as he landed and is the body (GH-3170, `go-slack.ts`).
 * For anything else -- a dog, a bike, a unit dead before its first frame -- the swap onto the
 * wreck clip -- or, for a GLB with none, the time it lies and then this
 * file's own Pixi fade (GH-3140) -- is forced to a one-frame CUT (`startWreck(d, true)`): a blend would have the
 * mixer lay the wreck's pose under a figure still frozen 90 degrees over,
 * which reads as the corpse un-toppling itself. `yawCorpseRoots` then turns
 * the swapped-in corpse geometry -- bones that were NOT live at death and
 * just appeared -- to face the fall bearing, since the kit's authored prone
 * pose always faces local +X regardless of which way the body actually fell.
 *
 * ## The curve, read from the source rather than invented
 *
 * `PixiRenderer.stepDeaths` (`renderer.ts:1230-1275`): `DEATH_SECONDS =
 * 0.4`, `p = min(1, t / DEATH_SECONDS)`, `alpha = 1 - p * 0.5` (fades
 * toward HALF, never to nothing), and a `p * 3` pixel sink as the body
 * settles. `ThreeRenderer.stepDeaths` (this same file's sibling, the
 * billboard path, `ThreeRenderer.ts:2226-2278`) already ported that exact
 * curve once, verbatim, for the OTHER unit path -- `DEATH_SECONDS = 0.4`,
 * `alpha = 1 - p * 0.5`, the identical `p * 3` sink converted through
 * `WORLD_Y_PER_LIFT_PIXEL`. `MESH_DEATH_SECONDS` below is the same `0.4`
 * for the identical reason redeclared a third time (importing the
 * billboard path's private, unexported `DEATH_SECONDS` would mean importing
 * `ThreeRenderer.ts` into a module `ThreeRenderer.ts` itself imports --
 * `mesh-death.test.ts` pins the numeral against both sources directly
 * rather than trusting this comment alone). Two things Pixi's sequence does
 * that this module does NOT port, matching the choice `ThreeRenderer`'s own
 * billboard `stepDeaths` already made and for the same reasons stated there
 * (that method's own doc comment): rotation/tip-over (Pixi's `spr.rotation =
 * p * 0.14`) and squash. A mesh unit's `Object3D.rotation` has no attribute
 * limitation the way an `InstancedMesh` billboard's translate-only instance
 * buffer does, so tipping IS technically free here in a way it was not
 * there -- but the brief this module was built against asks to match the
 * read ALPHA CURVE, not to invent a new rotation curve nobody has read from
 * anywhere, so it is left out on purpose, not by oversight.
 *
 * ## Opacity, and where it lives now
 *
 * A dying unit needs to look faded. Every `THREE.Material` -- the lit
 * `MeshStandardMaterial` `rampMaterial`/`texturedMaterial` build
 * (`../world-materials.ts`) included -- already carries a built-in
 * `opacity` number and a `transparent` flag, so nothing here has to declare
 * its own notion of partial opacity the way the toon shader this module
 * originally faded had to (`mesh-material.ts`'s `uOpacity` uniform -- that
 * whole file went with the toon ramp on 2026-09-14 and there is nothing left
 * to point at). RGB is never touched, only `opacity`, and only ever on a
 * per-entity CLONE this module makes for the fade window
 * (`beginMeshDeathFade` below) -- the shared TEMPLATE material every other
 * living clone of the same type/role still draws through
 * (`MeshUnitTemplate`'s own doc comment) is never mutated, so a corpse
 * fading never dims a living squadmate standing next to it.
 *
 * ## Wreck persistence -- checked against Pixi, not assumed
 *
 * `renderer.ts` has both a `wreckLayer` (a container of permanent, static
 * `Sprite`s -- `addWreck`) and a `wreck` clip name (one of six a sheet MAY
 * define, `sheet.ts`'s `ClipName`). They are not the same thing: `addWreck`
 * only ever adds a wreck SPRITE when `clipOrFallback(atlas.sheet, 'wreck')
 * === 'wreck'` -- i.e. the sheet genuinely has wreck art, not merely a
 * fallback to idle. `assets/sprites/INF_SQUAD/manifest.json` (the only
 * mesh-enabled unit type when this was written, reached then through an
 * opt-in `&mesh` that is inert now -- meshes are the default on `three`
 * and `&nomesh` is the opt-out) DOES declare a `wreck` clip, so Pixi
 * genuinely persists a wreck sprite for infantry --
 * this is not a hypothetical the mesh path can skip. `stepMeshDeath` below
 * mirrors the same gate one level up: a `MeshUnitEntity` only becomes a
 * `MeshWreck` when `entity.actions.has('wreck')` is true, i.e. the loaded
 * GLB genuinely carries a `wreck` `AnimationClip` -- never a fallback.
 *
 * At the START of this task no shipped `art/meshes/*.glb` carried a `down`
 * or `wreck` clip at all (`mesh-unit-contract.md`'s "Open, owned by the
 * export side" section; CLAUDE.md's "Known scaling debts" entry on mesh
 * units), so this whole path was built and tested against a hand-authored
 * fixture (`./mesh-fixture.ts`) with no real content to smoke-test against.
 * That changed mid-task, in a commit from the parallel art stream this
 * module does not depend on but was re-verified against once it landed: all
 * twelve mesh teams now ship `down` and `wreck` (`digger_crew`,
 * `sniper_team` and `yahalom_squad` are new teams entirely). The poses ship
 * STATIC -- a second `{prefix}_death_root` bone the standing rig does not
 * use, with every clip's own root/death_root scale channel constant across
 * its duration (1/0 for a living pose, 0/1 for `down`/`wreck`) rather than
 * an authored stand -> collapse transition -- and the reason is a runtime
 * limitation in `applyMeshClip`, not an art preference: before `{ once:
 * true }` existed (see that function's own doc comment), every clip looped
 * forever, so an authored ONE-WAY collapse would have replayed from its own
 * start the moment it reached its end -- a visible flip-flop, worse than a
 * static hold. `applyMeshClip`'s new option removes that constraint (this
 * module's own `stepMeshDeath` uses it for both `down` and `wreck`), so a
 * future animated collapse is safe to author without any further runtime
 * change -- see `stepMeshDeath`'s own doc comment for exactly how the
 * settle phase plays one out to completion rather than assuming a duration
 * of zero.
 */
import * as THREE from 'three';
import { groundWorldY, type ElevationSource } from '../ground-height';
import { WORLD_Y_PER_LIFT_PIXEL } from '../../project';
import { blendFromDrawn, putDrawnPose, retakeDrawnPose, takeDrawnPose, type DrawnPose } from './drawn-pose';
import { endShadow } from './far-shadow';
import { folded, foldsOf, isLost, layRest, letGo, liftOut, writeFold, type Fold, type Tip } from './go-slack';
import { recordGroundSupport, supportHeight, supportPoint, type GroundSupport } from './ground-support';
import { MESH_CLIP_FADE_SECONDS, advanceMeshClipFades, applyMeshClip } from './mesh-clip';
import { disposeMeshUnitEntity, type MeshUnitEntity } from './mesh-unit';
import { isSilhouette } from './silhouette';
import { reassertHiddenFigures, stopSquadPlayers } from './squad-rig';
import { carryTeamMark } from './team-mask';
import { carryRoleMerge } from './role-merge';
import { carrySunGlint, stripSunGlint } from './sun-glint';
import { carryCivilianHue } from './civilian-hue';
import { MESH_UNITS_PER_TILE, pickDeathClips } from './mesh-anim';
import { legacyOf, recordLegacyBase } from '../twin-identity';

/** GH-943 P3 (T1): queues a subtree for node adoption (`ThreeRenderer.queueNodeAdoption`, a no-op on legacy). */
export type AdoptQueue = (root: THREE.Object3D) => void;

/** Seconds a dying mesh unit fades before it either becomes a wreck or is
 *  torn down -- see this file's own top comment, "The curve, read from the
 *  source rather than invented", for where this number comes from and the
 *  two other places it is independently pinned. */
export const MESH_DEATH_SECONDS = 0.4;

/** Permanent wreckage needs a ceiling the same way `PixiRenderer.
 *  MAX_WRECKS` (`renderer.ts:1211`) does -- oldest evicted first. Kept at
 *  the identical value: nothing about the mesh path changes how many
 *  corpses a mission is expected to leave lying around. */
export const MAX_MESH_WRECKS = 256;

/** `p = min(1, t / deathSeconds)`, `renderer.ts:1250`'s own `p`, the shared
 *  input both curves below are functions of. Not exported: callers want the
 *  two curves it feeds, not the raw progress fraction. */
function meshDeathProgress(t: number, deathSeconds: number): number {
  return Math.min(1, t / deathSeconds);
}

/** Fades toward HALF opacity, never to nothing -- `renderer.ts:1264`'s own
 *  `1 - p * 0.5`, ported verbatim (also re-derived independently by
 *  `ThreeRenderer.ts`'s own billboard `stepDeaths`, `:2254`, same formula). */
export function meshDeathOpacity(t: number, deathSeconds: number = MESH_DEATH_SECONDS): number {
  return 1 - meshDeathProgress(t, deathSeconds) * 0.5;
}

/**
 * GH-3140: the fade of a body that LAY first goes to nothing. The half above is right for a body nobody is looking at
 * (it becomes a wreck, or is removed 0.4 s after the hit that killed it); one that has lain whole and still for
 * `LYING_SECONDS` and is then removed at half strength goes from a solid body to nothing between two frames. Only a
 * body with no wreck to leave lies (`DyingMeshUnit.lies`): the four civilian files. `mesh-evac.ts` has the same line
 * for the same reason.
 */
export function meshLyingFadeOpacity(t: number, deathSeconds: number = MESH_DEATH_SECONDS): number {
  return 1 - meshDeathProgress(t, deathSeconds);
}

/** GH-3140: a fading body stops casting its shadow once it is this much there or less: half-way through a fade to nothing. */
export const SHADOW_ENDS_AT_OPACITY = 0.5;

/** Pixels of downward sink as the body settles -- `renderer.ts:1263`'s own
 *  `p * 3`. Returned in PIXELS, not world units, matching Pixi's own units
 *  and `ThreeRenderer.ts`'s billboard `stepDeaths` (`:2244`): the caller
 *  converts through `WORLD_Y_PER_LIFT_PIXEL`, the one conversion this
 *  module does NOT own (kept in the caller so this function stays a pure
 *  number-to-number curve, matching its sibling above). */
export function meshDeathSinkPx(t: number, deathSeconds: number = MESH_DEATH_SECONDS): number {
  return meshDeathProgress(t, deathSeconds) * 3;
}

/** One mesh's material swapped out for the fade window: `original` is the
 *  shared template material (restored verbatim by `endMeshDeathFade`,
 *  whether the entity is about to become a wreck or simply be removed),
 *  `fade` is this entity's own clone, the only object `setMeshDeathOpacity`
 *  ever writes to. */
export interface MeshFadeSwap {
  readonly mesh: THREE.Mesh;
  readonly original: THREE.Material;
  readonly fade: THREE.Material;
}

/**
 * Clones every mesh's current material under `root` and installs the clone
 * with `transparent: true` -- the shared template material itself
 * (`original`) is read, never written. Materials are deduplicated by
 * IDENTITY (a `Map` keyed on the original `THREE.Material` object): the
 * mesh-unit contract joins geometry "by role, not by part" so one entity
 * normally has at most one mesh per material already, but two meshes
 * sharing one material object would otherwise get two independent fade
 * clones drifting out of sync with each other for no reason -- dedup keeps
 * every mesh that shares an original material pointing at the SAME clone.
 * `setMeshDeathOpacity` (below) does not itself dedup -- it writes `opacity`
 * to `s.fade` for every swap, which can mean writing the same clone more
 * than once per call -- but because the clone is shared, every one of those
 * writes lands on the one object the meshes actually draw through, so they
 * end up fading in lockstep regardless of how many times it is written.
 */
export function beginMeshDeathFade(root: THREE.Object3D, adopt?: AdoptQueue): MeshFadeSwap[] {
  const swaps: MeshFadeSwap[] = [];
  const cloned = new Map<THREE.Material, THREE.Material>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    // GH-943 P3 (T1): on a node boot `mesh.material` is the twin; the fade clones (and later restores) the LEGACY material.
    const original = legacyOf(mesh.material as THREE.Material, mesh);
    let fade = cloned.get(original);
    if (!fade) {
      fade = original.clone();
      // L3 (GH-943): a clone drops `onBeforeCompile`, so a team-marked hull would lose its mark for the 0.4 s of the
      // fade. Carry the hook (a no-op for a material that has none).
      carryTeamMark(fade, original);
      // GH-2066: a merged team's per-vertex look hook, BEFORE the glint carry (the glint patch reads the mask the hook declares).
      carryRoleMerge(fade, original);
      // GH-1361: and the sun glint, so a weapon does not lose its glint for the 0.4 s of the fade.
      carrySunGlint(fade, original);
      // GH-1438 E14: and a civilian's clothing hue, so a figure does not change colour for the 0.4 s of its fade.
      carryCivilianHue(fade, original);
      fade.transparent = true;
      // GH-943 P3 (T1): every entity's fade shares its base's node twin (opacity is per object, T3).
      recordLegacyBase(fade, original);
      cloned.set(original, fade);
    }
    mesh.material = fade;
    swaps.push({ mesh, original, fade });
  });
  adopt?.(root);
  return swaps;
}

/** Writes this frame's opacity into every fade clone `swaps` covers.
 *  `swaps` can repeat the same clone (two meshes sharing one original
 *  material, per `beginMeshDeathFade`'s own dedup) -- writing a plain
 *  `Material.opacity` number twice is harmless, so this no longer bothers
 *  deduplicating the write itself the way the old `uOpacity` uniform write
 *  did. */
export function setMeshDeathOpacity(swaps: readonly MeshFadeSwap[], opacity: number): void {
  for (const s of swaps) s.fade.opacity = opacity;
}

/** Restores every mesh's ORIGINAL (shared, template-owned) material and
 *  disposes the fade clones -- called exactly once per dying entity, at the
 *  moment its fade window ends, regardless of which of the two paths
 *  (`stepMeshDeath` below) follows: becoming a wreck needs the un-faded,
 *  full-opacity material back (a wreck draws at full opacity, matching
 *  Pixi's own `addWreck`, which never touches `spr.alpha`); being torn down
 *  needs the clones disposed so they do not leak. */
export function endMeshDeathFade(swaps: readonly MeshFadeSwap[], adopt?: AdoptQueue): void {
  const disposed = new Set<THREE.Material>();
  for (const s of swaps) {
    s.mesh.material = s.original;
    // GH-943 P3 (T1): `original` is the legacy material; on a node boot it is adopted back onto its twin.
    adopt?.(s.mesh);
    if (disposed.has(s.fade)) continue;
    disposed.add(s.fade);
    s.fade.dispose();
  }
}

export type MeshDeathPhase = 'falling' | 'toppling' | 'lying' | 'fading' | 'settling';

/** Where the round that killed this entity came from, in tile coordinates
 *  -- `ThreeRenderer.killerX/killerY`, written from the `destroyed` event's
 *  `by`. `null` when nothing shot it (`debugKill`, a tunnel collapse). */
export interface KillerRef {
  readonly x: number;
  readonly y: number;
}

/** One entity mid-death. `phase` replaces the old `settling` boolean:
 *   - `falling`  -- playing `fall`/`fallAlt` once (D3); no fade clone exists
 *   - `toppling` -- the generic per-figure topple (D5, Task 5)
 *   - `lying`    -- GH-3140: a body with no wreck to leave, down (toppled):
 *                   drawn whole where it lies for `LYING_SECONDS`, then
 *                   `fading`
 *   - `fading`   -- Pixi's 0.4 s fade-to-half; reached only by a body that
 *                   has nothing persistent to become (D4). One that came
 *                   through `lying` fades to nothing and is not lowered; the
 *                   half and the sink are left for a body that fell by a clip
 *                   and has no wreck (no shipped file)
 *   - `settling` -- the wreck one-shot until it pauses, then `MeshWreck`
 *  `t` is seconds since the CURRENT phase began. `swaps` is empty until
 *  the fading phase starts. Unlike Pixi's `dying`/`DyingUnit`, this needs no
 *  captured x/y/facing/typeId at all: `entity` IS the real, already-
 *  positioned `Object3D` (this module never rebuilds position from tile
 *  coordinates the way a 2D sprite's `isoX`/`isoY` must), and the entity id
 *  it died under is never touched again except to hash a deterministic
 *  fall/wreck pick -- it was already removed from
 *  `ThreeRenderer.meshUnitEntities` by the caller before this was
 *  constructed, so a later spawn reusing that id can never alias it. */
export interface DyingMeshUnit {
  readonly entity: MeshUnitEntity;
  readonly entityId: number;
  t: number;
  readonly baseWorldY: number;
  swaps: readonly MeshFadeSwap[];
  phase: MeshDeathPhase;
  wreckAction: THREE.AnimationAction | null;
  readonly fallAction: THREE.AnimationAction | null;
  /** GH-3170: into a fall from the pose the man was drawn in; else null. */
  from: OnTheWay | null;
  topple: ToppleState | null;
  readonly killer: KillerRef | null;
  /** GH-3140: the body is lying when it fades (it came through `lying`), so the fade does not lower it: the sink was
   *  written for an upright figure, whose shins it hides, and takes a lying body under the ground whole. And it fades
   *  to nothing, not to half (`meshLyingFadeOpacity`). */
  lies: boolean;
}

/** GH-3170: a body on its way from a pose it was drawn in to its clip. */
export interface OnTheWay {
  readonly drawn: DrawnPose;
  /** The bones as the clip last had them: the mixer writes a bone only when its value changed, so they are put back before it runs. */
  readonly clip: DrawnPose;
  /** How long it takes, and how long it has been going, seconds. */
  readonly seconds: number;
  t: number;
}

/** Design D5 -- one live figure root and the frame it topples in. */
export interface ToppleFigure {
  readonly bone: THREE.Bone;
  readonly restQuaternion: THREE.Quaternion;
  readonly restPosition: THREE.Vector3;
  /** Ground point beneath the bone's origin, in the bone's PARENT space. */
  readonly pivot: THREE.Vector3;
  /** `up x direction`, in the bone's parent space. */
  readonly axis: THREE.Vector3;
  readonly delaySeconds: number;
  /** How far it tips in all: a quarter turn, or for one killed in the crawl, the turn it rests at
   *  (`findRestAngles`), which is within `REST_ROCK` of one. */
  restAngle: number;
  /** How high its centre is over its lowest point at rest, in world units (`findRestAngles`); 0 until that is asked. */
  restCentre: number;
  /** GH-3147, one killed in the crawl: how high her centre was over the ground at the kill, in world units. From there
   *  it only goes down, to `restCentre` (`holdOnGround`). Null for every other body, whose centre is not led. */
  fromCentre: number | null;
  /** GH-3147, one killed in the crawl: where her rearmost point (her toes) was along the fall at the kill, in world
   *  units. It stays there while the rest of her goes out forward (`holdOnGround`). Null for every other body, which
   *  tips about the ground under its root and is not moved along the ground. */
  fromRear: number | null;
}

export interface ToppleState {
  readonly direction: THREE.Vector3;
  readonly figures: readonly ToppleFigure[];
  /** How long one figure takes to tip: `TOPPLE_SECONDS`, or `PINNED_FALL_SECONDS` for one killed in the crawl. */
  readonly seconds: number;
  readonly totalSeconds: number;
  /**
   * GH-3147: how much of the blend to the standing clip has been asked for, 0 to 1, where that blend is led by the tip
   * and not by the clock (`PINNED_FALL_SECONDS`); null where the clock leads it, as for every body killed on its feet.
   */
  blended: number | null;
  /** The roots that were live at death -- NOT yawed at the swap. */
  readonly liveRoots: ReadonlySet<THREE.Bone>;
  /** Signed angle from the entity's forward to `direction`, about up. */
  readonly corpseYaw: number;
  /** GH-3135: each corpse root's rotation as `yawCorpseRoots` last left it, so a root is turned once per pose the
   *  mixer writes and never twice for the same one. */
  readonly yawed: Map<THREE.Bone, THREE.Quaternion>;
  /** GH-3170, per figure: how he goes slack as he tips (`go-slack.ts`); null for a body that is no man, empty where nobody does. */
  folds: readonly (Fold | null)[];
  /** GH-3140, GH-3147: what keeps the tipping body ON the ground; null only for a caller that did not ask for it. */
  readonly ground: ToppleGround | null;
  /**
   * GH-3147: each wreck body's move to where its man landed, in its root's parent space, worked out once at the cut
   * (`placeWreckBodies`); `left` is the root's position as that function last left it, so a root is moved once per
   * position the mixer writes, as `yawed` does for its turn.
   */
  readonly placed: {
    worked: boolean;
    readonly of: Map<THREE.Bone, { readonly shift: THREE.Vector3; readonly left: THREE.Vector3 }>;
  };
}

/**
 * GH-3140: what `holdOnGround` needs to keep each tipping figure's lowest skinned point on the ground. The topple turns
 * a figure about the ground point under its root, so its near side goes under the ground and it lands with its centre
 * line AT ground level; a body falls over its own edge. Nobody sees that on a body that is swapped for a wreck the
 * moment it lands. One with no wreck lies there to be looked at.
 */
/** GH-3147: one figure of a frozen pose, as `ToppleGround.rigid` describes it. */
export interface RigidFigure {
  readonly a: Float32Array;
  readonly h: Float32Array;
  readonly meanA: number;
  readonly meanH: number;
  /** Its centre is already no higher than a lying body's (`LANDED_CENTRE`): it is down. A unit whose figures all are
   *  is not tipped (`beginMeshDeath`). */
  readonly lying: boolean;
}

export interface ToppleGround {
  /**
   * Every skinned mesh that is drawn, the vertices of it that are read each frame (indices into its `support`), and the
   * figure each of those hangs from. Not every vertex of hers: a few hundred, copied out of the geometry when its template
   * was loaded (`units/ground-support.ts` says which, how close that reads, and why nothing here may read the geometry).
   */
  readonly meshes: readonly {
    readonly mesh: THREE.SkinnedMesh;
    readonly support: GroundSupport;
    readonly vertices: Uint32Array;
    readonly owner: Int16Array;
  }[];
  /**
   * Per figure, how far over the ground (under it, if negative) its lowest point was at the kill; `Infinity` for a
   * figure with no skin of its own, which is not held. The point is held in the band between the ground and this
   * height, whichever way round, and the band closes onto the ground as the figure tips (`holdOnGround`). So a sole
   * a centimetre under the ground alive is not jerked out of it at the kill, a foot a centimetre up in mid-stride is
   * not carried higher, and one killed while getting up from the crawl, whose pose is authored under the ground, is
   * on the ground by the time she lands.
   */
  readonly stood: readonly number[];
  /** Per figure: up, in its root's parent space, one world unit long. Right for a parent scaled evenly, which every
   *  unit's is. */
  readonly up: readonly THREE.Vector3[];
  readonly groundY: number;
  /** The body straightens to its standing clip as it tips: one with no wreck to leave, whose file has that clip. Every
   *  other pose freezes through the tip, and the mixer is not run. */
  readonly straightens: boolean;
  /**
   * GH-3147, per figure, for a pose that freezes (`straightens` false): its kept vertices at the kill as two numbers
   * each, how far along the fall from the point it tips about (`a`) and how high over the ground (`h`), in world units.
   * A frozen figure turns as one piece, so at tip angle `x` such a vertex is `h cos x - a sin x` over the ground: the
   * lowest point of every frame is a few hundred multiplications, and no skin is read after the kill. Null for a body
   * that straightens, which is read off its skin each frame.
   */
  readonly rigid: readonly (RigidFigure | null)[] | null;
  /** GH-3147, per figure of a frozen pose: the mean of its kept vertices as it lies landed, in world space (height not
   *  used); null for a figure with no skin of its own. Where its wreck body is put (`placeWreckBodies`). */
  readonly landed: readonly (THREE.Vector3 | null)[] | null;
}

export const TOPPLE_SECONDS = 0.5;
/**
 * GH-3147: how long a civilian killed in the crawl takes to go flat. OUR OWN CHOICE, with no source behind it: she is
 * on hands and knees, her centre 0.26 to 0.40 m over the ground (the four shipped files); let go from there a body is
 * down in 0.23 to 0.29 s (the square root of 2h/g), and limbs that fold under her slow that a little. She is already
 * turned most of a quarter turn (her hips 77 to 80 degrees from standing), so there are 10 to 13 degrees left to tip,
 * and what is seen is her arms and legs going out from under her: the blend from the crawl to the standing clip, which
 * IS a body lying flat once it is tipped the quarter turn. That blend is led by the tip (`ToppleState.blended`): on
 * the clock it is over in 0.15 s, before the tip has gone a fifth of its way, and she would stand most of the way up
 * before falling.
 */
export const PINNED_FALL_SECONDS = 0.35;
export const TOPPLE_STAGGER_SECONDS = 0.1;
/**
 * GH-3140: how long a body with no wreck to leave lies whole before its 0.4 s fade. It was 0: a killed civilian was
 * gone 0.4 s after landing, thinning all the while, beside soldiers whose bodies stay for the mission.
 */
export const LYING_SECONDS = 2;
/**
 * GH-3147: the unit types whose wreck is a machine, not a man. A man's wreck body is turned so its head lies along his
 * fall (`yawCorpseRoots`); a machine has no head to lay, and turned the same way it rested back to front whenever it fell
 * straight back (no killer known, or one dead ahead). Its wreck stays at the heading the unit stood at. By type, because
 * nothing in a file says what its wreck is a wreck of; `topple-rests.test.ts` holds both names against the shipped files.
 */
/** GH-3147: see `LANDED_CENTRE`. */
export const LANDED_CENTRE_M = 0.3;

export const WRECK_KEEPS_HEADING: ReadonlySet<string> = new Set(['moto_rpg', 'ugv_recon_dog']);
const TOPPLE_ANGLE = Math.PI / 2;
const UP = new THREE.Vector3(0, 1, 0);
const LIVE_SCALE = 0.5;

/** `90 deg * p^2`, `p = t / seconds`, clamped -- a body accelerates. */
export function toppleAngle(t: number, seconds: number = TOPPLE_SECONDS): number {
  const p = Math.min(1, Math.max(0, t / seconds));
  return TOPPLE_ANGLE * p * p;
}

/** How far `f` has tipped at `t`: its own share of `toppleAngle`, a quarter turn for every figure but one that rests
 *  off it (`ToppleFigure.restAngle`). Times exactly 1 for the rest, so their numbers are the same to the bit. */
function figureAngle(state: ToppleState, f: ToppleFigure, t: number): number {
  return toppleAngle(t - f.delaySeconds, state.seconds) * (f.restAngle / TOPPLE_ANGLE);
}

/**
 * GH-3147: how far either side of a quarter turn one killed in the crawl may come to rest. (Not one killed on her
 * feet, who also lies as she lands: measured, the search gains little on a stiff standing pose, and she keeps the
 * quarter turn to the bit.) Tipped exactly a
 * quarter turn, a standing pose lies on whatever sticks out furthest: face down on its toes with the trunk and the
 * head in the air, on its back on its heels and its shoulders with the head up. A body let go rocks about that point
 * until something else touches. So does this one: of the turns within 12 degrees of a quarter, it rests at the one
 * that puts its centre lowest once it is on the ground, and tips there in one motion. 12 degrees is OUR OWN CHOICE, with
 * no source behind it: a foot 0.25 m long on a body 1.2 m from heel to shoulder is that much.
 */
export const REST_ROCK = (12 * Math.PI) / 180;
const REST_ROCK_STEPS = 24;
/** A turn further from the quarter is taken only for a centre this much lower, in world units (about a millimetre). */
const REST_ROCK_GAIN = 0.0003;

/**
 * GH-3147: sets each figure's `restAngle` (and `restCentre`) from the pose its bones are in NOW, untipped. Only for a
 * body that straightens as it falls, and asked only for one killed in the crawl (`findLandingRest`); a frozen body is
 * on its way to a wreck. The centre is the mean of the vertices the ground hold reads, which stands in for the body's weight.
 */
function findRestAngles(entity: MeshUnitEntity, state: ToppleState): void {
  const ground = state.ground;
  if (!ground || !ground.straightens) return;
  entity.root.updateMatrixWorld(true);
  const along = state.figures.map(() => [] as number[]);
  const high = state.figures.map(() => [] as number[]);
  const p = new THREE.Vector3();
  for (const { mesh, support, vertices, owner } of ground.meshes) {
    for (let k = 0; k < vertices.length; k++) {
      supportPoint(mesh, support, vertices[k], p);
      along[owner[k]].push(p.x * state.direction.x + p.z * state.direction.z);
      high[owner[k]].push(p.y);
    }
  }
  state.figures.forEach((f, i) => {
    const count = high[i].length;
    if (count === 0) return;
    // How high the centre and the highest point are over the lowest point at this much of a turn. Where the turn's
    // axis runs does not matter: moving it adds the same to every height.
    const lies = (angle: number): { centre: number; top: number } => {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      let low = Infinity;
      let top = -Infinity;
      let sum = 0;
      for (let k = 0; k < count; k++) {
        const y = high[i][k] * cos - along[i][k] * sin;
        sum += y;
        if (y < low) low = y;
        if (y > top) top = y;
      }
      return { centre: sum / count - low, top: top - low };
    };
    // Outward from the quarter turn, so of two turns as good as each other the nearer one is kept. And never a turn
    // that leaves anything higher than the quarter turn does: the centre of a body lying on its side is lowest with
    // its head down and its feet 0.6 m in the air, which is a stiff body's rest and not a person's.
    const quarter = lies(TOPPLE_ANGLE);
    let best = TOPPLE_ANGLE;
    let lowest = quarter.centre;
    for (let step = 1; step <= REST_ROCK_STEPS; step++) {
      for (const side of [1, -1]) {
        const angle = TOPPLE_ANGLE + (side * step * REST_ROCK) / REST_ROCK_STEPS;
        const at = lies(angle);
        if (at.top <= quarter.top && at.centre < lowest - REST_ROCK_GAIN) {
          lowest = at.centre;
          best = angle;
        }
      }
    }
    f.restAngle = best;
    f.restCentre = lowest;
  });
}

/**
 * GH-3147: asks `findRestAngles` of the pose the body will LAND in, at the kill. That pose is its standing clip as it
 * will be when the fall is over, and at the kill the body is only starting to blend to it. So for the length of this
 * call the standing clip is given all the weight and moved on by the length of the fall, the bones are read, and every
 * weight and the clip's time are put back: the blend goes on from where it was, and nothing is drawn in between. Asked
 * each frame of the fall instead, of the pose as it then was, the answer moved while the body did: a body killed in the
 * crawl stopped part-way down for a frame and then dropped 0.14 m on its last one.
 *
 * `cut`: the switch to the standing clip was a cut (no shipped file's is). The bones are then in their bind pose until
 * the mixer next runs, the topple has read its rest from them, and nothing here may write them: they are read as they are.
 */
function findLandingRest(entity: MeshUnitEntity, state: ToppleState, cut: boolean): void {
  const idle = entity.actions.get('idle');
  if (!idle || cut) return findRestAngles(entity, state);
  const weights = [...entity.actions.values()].map((action) => [action, action.getEffectiveWeight()] as const);
  const time = idle.time;
  for (const [action] of weights) action.setEffectiveWeight(action === idle ? 1 : 0);
  // Wrapped by hand: one killed going down to the crawl still has her standing clip running, anywhere in its loop,
  // and a time set past the end is not wrapped for us (it reads the last frame).
  idle.time = (time + state.totalSeconds) % idle.getClip().duration;
  entity.mixer.update(0);
  findRestAngles(entity, state);
  for (const [action, weight] of weights) action.setEffectiveWeight(weight);
  idle.time = time;
  entity.mixer.update(0);
}

/** World-space unit direction the body falls in: away from the killer,
 *  else straight back from its facing. `entity.root.position` is
 *  `(tileX, groundY, tileY)`, the same frame `killer` is in. */
export function toppleDirection(entity: MeshUnitEntity, killer: KillerRef | null): THREE.Vector3 {
  if (killer && Number.isFinite(killer.x) && Number.isFinite(killer.y)) {
    const d = new THREE.Vector3(entity.root.position.x - killer.x, 0, entity.root.position.z - killer.y);
    if (d.lengthSq() > 1e-9) return d.normalize();
  }
  return new THREE.Vector3(1, 0, 0).applyAxisAngle(UP, entity.root.rotation.y).negate();
}

/** Every parentless bone currently at scale 1 WITH AT LEAST ONE BONE CHILD:
 *  a kit `{prefix}_root`, a Meshy `Hips`, `m_root` on the motorcycle. Sorted
 *  by name for a stable stagger order. Structural, not by name -- the
 *  contract forbids the runtime depending on bone names.
 *
 *  Ruling 11 (I1): "every parentless bone at scale 1" also matched things
 *  that are not figures at all -- `rig.py`'s `_prop_bone` (a deployed
 *  weapon/tripod/spoil-heap mount, parentless, scale 1 in every LIVING clip),
 *  `_digger_extras`' `ground` bone, and the Blender exporter's own
 *  auto-inserted `neutral_bone` (parentless, scale 1, keyed by no clip at
 *  all). Measured toppling every one of those on five shipped rigs
 *  (`demo_squad`, `at_team`, `atgm_cell`, `mortar_crew`, `digger_crew`): a
 *  spoil heap tipping 90 degrees and snapping back at the wreck swap, a
 *  deployed tube/tripod/charge falling with its crew then vanishing, and a
 *  `neutral_bone` never restored at all (half the corpse's vertices left
 *  pitched 90 degrees permanently). The fix is structural rather than a name
 *  denylist, matching the contract's own "never depend on bone names" rule:
 *  every one of those mounts is a LEAF (no bone rides on it), while every
 *  figure root the kit/Meshy convention builds has a spine -- at least one
 *  Bone child -- riding on it. Contract v4 states the rule this function
 *  implements.
 *
 *  Break check (verified by hand, then reverted): drop the `hasBoneChild`
 *  term. `mesh-team-death-shipped.test.ts`'s shipped-bytes sweep then finds
 *  `prop`/`ground`/`neutral_bone` among the returned names on the five files
 *  above and goes red. */
export function liveFigureRoots(root: THREE.Object3D): THREE.Bone[] {
  const out: THREE.Bone[] = [];
  root.traverse((o) => {
    const b = o as THREE.Bone;
    if (!b.isBone) return;
    if ((b.parent as THREE.Bone | null)?.isBone) return;
    if (b.scale.x <= LIVE_SCALE) return;
    const hasBoneChild = b.children.some((c) => (c as THREE.Bone).isBone);
    if (!hasBoneChild) return;
    out.push(b);
  });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export function beginTopple(
  entity: MeshUnitEntity,
  direction: THREE.Vector3,
  onGround = false,
  straightens = false,
  seconds: number = TOPPLE_SECONDS
): ToppleState {
  entity.root.updateWorldMatrix(true, true);
  const groundY = entity.root.position.y;
  const axisWorld = UP.clone().cross(direction).normalize();
  const live = liveFigureRoots(entity.root);
  // A man the squad had lost before is a root too, at no size: there is nothing of him to tip, and no number for where he is.
  const roots = live.filter((b) => !isLost(b));
  const figures = roots.map((bone, i) => {
    const parent = bone.parent ?? entity.root;
    const worldPos = bone.getWorldPosition(new THREE.Vector3());
    const pivot = parent.worldToLocal(new THREE.Vector3(worldPos.x, groundY, worldPos.z));
    const parentInverse = parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    return {
      bone,
      restQuaternion: bone.quaternion.clone(),
      restPosition: bone.position.clone(),
      pivot,
      axis: axisWorld.clone().applyQuaternion(parentInverse).normalize(),
      delaySeconds: i * TOPPLE_STAGGER_SECONDS,
      restAngle: TOPPLE_ANGLE,
      restCentre: 0,
      fromCentre: null,
      fromRear: null,
    };
  });
  const forward = new THREE.Vector3(1, 0, 0).applyAxisAngle(UP, entity.root.rotation.y);
  const corpseYaw = WRECK_KEEPS_HEADING.has(entity.typeId)
    ? 0
    : Math.atan2(forward.clone().cross(direction).dot(UP), forward.dot(direction));
  return {
    direction,
    figures,
    seconds,
    totalSeconds: seconds + TOPPLE_STAGGER_SECONDS * Math.max(0, roots.length - 1),
    blended: null,
    liveRoots: new Set(live),
    corpseYaw,
    yawed: new Map(),
    folds: [],
    ground: onGround ? toppleGround(entity, roots, groundY, direction, straightens && entity.actions.has('idle')) : null,
    placed: { worked: false, of: new Map() },
  };
}

const _point = new THREE.Vector3();
const _along = new THREE.Vector3();

/** The lowest of the vertices `ground` reads, per figure, as they are posed now, in world units over the ground;
 *  `Infinity` for a figure with none. Reads every bone's world matrix, so it updates them first. */
function lowestPoints(
  entity: MeshUnitEntity,
  ground: Pick<ToppleGround, 'meshes' | 'groundY'>,
  figures: number,
  along: THREE.Vector3 | null = null
): { lows: number[]; centres: number[]; rears: number[] } {
  // The whole call, not `updateWorldMatrix`: a skinned mesh keeps the inverse of its own world matrix for exactly this
  // read, and only its own `updateMatrixWorld` refreshes it.
  entity.root.updateMatrixWorld(true);
  const lows = new Array<number>(figures).fill(Infinity);
  const sums = new Array<number>(figures).fill(0);
  const counts = new Array<number>(figures).fill(0);
  // GH-3147: with `along`, the rearmost of them along that line too (world units; `Infinity` for a figure with none).
  // Only one killed in the crawl asks, and the whole point is then read in the one pass.
  const rears = new Array<number>(figures).fill(Infinity);
  for (const { mesh, support, vertices, owner } of ground.meshes) {
    for (let k = 0; k < vertices.length; k++) {
      let y: number;
      if (along === null) y = supportHeight(mesh, support, vertices[k]) - ground.groundY;
      else {
        supportPoint(mesh, support, vertices[k], _point);
        y = _point.y - ground.groundY;
        const a = _point.x * along.x + _point.z * along.z;
        if (a < rears[owner[k]]) rears[owner[k]] = a;
      }
      if (y < lows[owner[k]]) lows[owner[k]] = y;
      sums[owner[k]] += y;
      counts[owner[k]]++;
    }
  }
  // The mean height of what was read, per figure: its centre, as near as the hold knows it. `Infinity` with nothing read.
  return { lows, centres: sums.map((sum, i) => (counts[i] === 0 ? Infinity : sum / counts[i])), rears };
}

/** GH-3140: built once, at the kill. A vertex belongs to its heaviest bone, and to the figure that bone hangs from; one
 *  that hangs from no live figure (a man already lost) is not read. */
function toppleGround(
  entity: MeshUnitEntity,
  roots: readonly THREE.Bone[],
  groundY: number,
  direction: THREE.Vector3,
  straightens: boolean
): ToppleGround {
  const figureOf = new Map<THREE.Object3D, number>();
  roots.forEach((root, i) => root.traverse((o) => figureOf.set(o, i)));
  const meshes: { mesh: THREE.SkinnedMesh; support: GroundSupport; vertices: Uint32Array; owner: Int16Array }[] = [];
  entity.root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    // Her body only. An outline shell is a skinned mesh too, of a geometry of its own that nobody recorded; the renderer
    // takes the outline off before a death (`ThreeRenderer.updateMeshUnits`), and this holds for a caller that has not.
    if (!mesh.isSkinnedMesh || !mesh.visible || isSilhouette(mesh)) return;
    // Recorded when the template was held, before its arrays went; for a template nobody holds (a test, the garage), now.
    const support = recordGroundSupport(mesh);
    if (support === null) return;
    const vertices: number[] = [];
    const owner: number[] = [];
    for (let k = 0; k < support.count; k++) {
      const figure = figureOf.get(mesh.skeleton.bones[support.heaviest[k]]);
      if (figure === undefined) continue;
      vertices.push(k);
      owner.push(figure);
    }
    if (vertices.length > 0) meshes.push({ mesh, support, vertices: Uint32Array.from(vertices), owner: Int16Array.from(owner) });
  });
  const up = roots.map((bone) => {
    const parent = bone.parent ?? entity.root;
    const toParent = parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    return UP.clone().applyQuaternion(toParent).normalize().divideScalar(parent.getWorldScale(new THREE.Vector3()).y);
  });
  const stood = lowestPoints(entity, { meshes, groundY }, roots.length).lows;
  if (straightens) return { meshes, stood, up, groundY, straightens, rigid: null, landed: null };
  // A frozen pose: read its skin this once (`lowestPoints` has just updated the matrices).
  const along = roots.map(() => [] as number[]);
  const high = roots.map(() => [] as number[]);
  const sums = roots.map(() => new THREE.Vector3());
  const p = new THREE.Vector3();
  for (const { mesh, support, vertices, owner } of meshes) {
    for (let k = 0; k < vertices.length; k++) {
      supportPoint(mesh, support, vertices[k], p);
      sums[owner[k]].add(p);
      along[owner[k]].push(p.x);
      along[owner[k]].push(p.z);
      high[owner[k]].push(p.y - groundY);
    }
  }
  const rigid: (RigidFigure | null)[] = [];
  const landed: (THREE.Vector3 | null)[] = [];
  roots.forEach((bone, i) => {
    const count = high[i].length;
    if (count === 0) {
      rigid.push(null);
      landed.push(null);
      return;
    }
    // The point it tips about: on the ground under its root (`beginTopple`'s own pivot, in world space).
    const pivot = bone.getWorldPosition(new THREE.Vector3());
    const a = new Float32Array(count);
    let meanA = 0;
    let meanH = 0;
    for (let k = 0; k < count; k++) {
      a[k] = (along[i][2 * k] - pivot.x) * direction.x + (along[i][2 * k + 1] - pivot.z) * direction.z;
      meanA += a[k] / count;
      meanH += high[i][k] / count;
    }
    const lying = meanH <= LANDED_CENTRE;
    rigid.push({ a, h: Float32Array.from(high[i]), meanA, meanH, lying });
    // Landed, a quarter turn on: what was `h` high is `h` along the fall, and what was across it stays across it.
    landed.push(sums[i].multiplyScalar(1 / count).addScaledVector(direction, meanH - meanA));
  });
  return { meshes, stood, up, groundY, straightens, rigid, landed };
}

/** GH-3147: per figure of a frozen pose, its lowest point over the ground at time `t` of the topple (`ToppleGround.rigid`). */
function rigidLows(state: ToppleState, rigid: NonNullable<ToppleGround['rigid']>, t: number): number[] {
  return state.figures.map((f, i) => {
    const r = rigid[i];
    if (!r) return Infinity;
    const angle = figureAngle(state, f, t);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    let low = Infinity;
    for (let k = 0; k < r.a.length; k++) low = Math.min(low, r.h[k] * cos - r.a[k] * sin);
    return low;
  });
}

/** Writes every figure's pitch for time `t` since the topple began. */
export function applyTopple(state: ToppleState, t: number): void {
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  for (const f of state.figures) {
    q.setFromAxisAngle(f.axis, figureAngle(state, f, t));
    f.bone.quaternion.copy(q).multiply(f.restQuaternion);
    v.copy(f.restPosition).sub(f.pivot).applyQuaternion(q).add(f.pivot);
    f.bone.position.copy(v);
    const fold = state.folds[state.figures.indexOf(f)];
    if (fold) writeFold(fold, (t - f.delaySeconds) / state.seconds);
  }
}

/**
 * GH-3140: after `applyTopple(state, t)`, carries each figure straight up or down so that its lowest skinned point is in
 * its band: between the ground and where that point was at the kill, the far end drawn in to the ground as the figure
 * tips, so that it LANDS on the ground whatever it was killed in. Measured on the pose as it is drawn this frame,
 * because the pose is still moving: the body straightens as it falls (`beginMeshDeath`). One killed in the crawl
 * (GH-3147) is the exception to the band: her centre is led down and her feet are held, below, and on the way a limb of
 * hers is 0.12 to 0.17 m under the ground for a few frames. `applyTopple` writes the root
 * afresh from its rest each frame, so this does not pile up.
 */
export function holdOnGround(entity: MeshUnitEntity, state: ToppleState, t: number): void {
  const ground = state.ground;
  if (!ground) return;
  const led = state.figures.some((f) => f.fromRear !== null);
  const read = ground.rigid ? null : lowestPoints(entity, ground, state.figures.length, led ? state.direction : null);
  const lows = ground.rigid ? rigidLows(state, ground.rigid, t) : (read?.lows ?? []);
  for (let i = 0; i < state.figures.length; i++) {
    const low = lows[i];
    const stood = ground.stood[i];
    if (low === Infinity || stood === Infinity) continue;
    const f = state.figures[i];
    const angle = figureAngle(state, f, t);
    const left = stood * (1 - toppleAngle(t - f.delaySeconds, state.seconds) / TOPPLE_ANGLE);
    let lift = Math.min(Math.max(low, Math.min(0, left)), Math.max(0, left)) - low;
    const r = ground.rigid?.[i];
    if (r && r.meanH > LANDED_CENTRE) {
      // GH-3147: a frozen pose cannot fold. Tipped a quarter turn, a kneeling man's shins or a shouldered tube point
      // at the ground, and held on his lowest point he rests on them with his trunk half a metre up, then drops onto
      // his wreck at the cut. A body lies on its trunk: his centre is never higher than that of a plank as thick as a
      // lying body tipping over its edge, and what of him points down past that goes under the ground, where it is
      // not seen. A man killed standing straight is under that line all the way and is not touched.
      const centre = r.meanH * Math.cos(angle) - r.meanA * Math.sin(angle);
      const cap = r.meanH * Math.cos(angle) + LANDED_CENTRE * Math.sin(angle);
      if (centre + lift > cap) lift = cap - centre;
    }
    const centre = read?.centres[i];
    if (f.fromCentre !== null && centre !== undefined && centre !== Infinity) {
      // GH-3147: one killed in the crawl. Her legs straighten faster than she tips, and held on her lowest point she
      // was pushed 0.09 m UP on them before she dropped. A body that is let go does not rise: her centre is led from
      // where it was to where it rests, on the tip's own curve, and a limb that reaches under the ground on the way
      // is not seen there.
      const gone = toppleAngle(t - f.delaySeconds, state.seconds) / TOPPLE_ANGLE;
      const to = f.fromCentre + (f.restCentre - f.fromCentre) * gone;
      // Not on the frame she lands: there she is on the ground as she is, and where the standing clip has moved on
      // since the landing pose was asked for, a rest worked out then is a centimetre or two off.
      if (gone < 1 && centre + lift > to) lift = to - centre;
    }
    const fold = state.folds[i];
    if (fold) {
      // GH-3170: `lift` is worked out for the pose he was killed in. As he leaves it, his hips are led to where a lying man has them.
      const share = (t - f.delaySeconds) / state.seconds;
      lift += (fold.rise * Math.sin(angle) - lift) * folded(fold, share);
      // And no joint of his goes under the ground on the way: read off the pose as it is now.
      f.bone.updateWorldMatrix(true, true);
      lift = Math.max(lift, liftOut(fold, share, ground.groundY));
    }
    if (lift !== 0) f.bone.position.addScaledVector(ground.up[i], lift);
    const rear = read?.rears[i];
    if (f.fromRear !== null && rear !== undefined && rear !== Infinity) {
      // GH-3147: and her feet stay where they are. The tip turns her about the ground under her hips, and the standing
      // pose has its feet there: left to that, her feet were dragged 0.45 to 0.68 m forward and her centre thrown 0.58
      // to 0.88 m, in a third of a second, with nothing to throw her. A body that goes limp on hands and knees keeps
      // its knees and toes where they were and goes out forward from them. `axis x up` is the fall's own direction
      // in the root's parent space, to `up`'s scale.
      f.bone.position.addScaledVector(_along.copy(f.axis).cross(ground.up[i]), f.fromRear - rear);
    }
  }
}

/** How far the renderer has turned the squad figure whose group `parent` is, about the upright axis; 0 for any other node. */
function squadGroupYaw(entity: MeshUnitEntity, parent: THREE.Object3D): number {
  for (const f of entity.squad?.figures ?? []) if (f.group === parent) return parent.rotation.y;
  return 0;
}

/** After the swap: every parentless bone that is visible now and was NOT a
 *  live root at death is corpse geometry that just appeared; yaw it about
 *  its own origin so its head lies along the fall direction (the kit prone
 *  build has its head at local +X). Called after each `mixer.update` from
 *  the swap on, and it turns a root ONCE per pose the mixer wrote.
 *
 *  GH-3135: the mixer does NOT re-key a bone every update. three's
 *  `PropertyMixer.apply` writes a bone only when its blended value changed,
 *  and the wreck of every shipped file that topples is a held pose (its keys
 *  are equal to the bit), so after the first write the bone is left alone. Turning it on every update (as this did) piled the turn
 *  up, once per frame of the settle: one turn at 20 fps, three at 60, seven
 *  at 144 for a kit team, so the wreck spun and rested at a heading set by
 *  the frame rate. A root that is still exactly as this function left it
 *  has had its turn; one the mixer has written since (an animated collapse,
 *  should one ship) is turned again from that new pose.
 *
 *  An authored wreck POSE (no swap: the live root stays the live root) is
 *  untouched. */
export function yawCorpseRoots(entity: MeshUnitEntity, state: ToppleState): void {
  const q = new THREE.Quaternion();
  entity.root.traverse((o) => {
    const b = o as THREE.Bone;
    if (!b.isBone) return;
    if ((b.parent as THREE.Bone | null)?.isBone) return;
    if (state.liveRoots.has(b) || b.scale.x <= LIVE_SCALE) return;
    const left = state.yawed.get(b);
    if (left !== undefined && left.equals(b.quaternion)) return;
    const parent = b.parent ?? entity.root;
    // GH-3147: `corpseYaw` is measured from the UNIT's facing. A squad man's roots hang from his own group, which the
    // renderer turns to the way HE faces (`ThreeRenderer`, the squad placement), and his corpse root with it: his body
    // lay off the fall by that turn, up to a half turn for a man looking back. Take the group's turn off.
    const yaw = state.corpseYaw - squadGroupYaw(entity, parent);
    if (yaw === 0) return;
    const upLocal = UP.clone().applyQuaternion(parent.getWorldQuaternion(new THREE.Quaternion()).invert()).normalize();
    q.setFromAxisAngle(upLocal, yaw);
    b.quaternion.premultiply(q);
    if (left !== undefined) left.copy(b.quaternion);
    else state.yawed.set(b, b.quaternion.clone());
  });
}

/**
 * GH-3147: the most a landed body's centre (the mean of its kept vertices) stands over the ground, in world units:
 * LANDED_CENTRE_M metres. The wreck bodies of the shipped files have theirs 0.2 to 0.45 m up.
 */
const LANDED_CENTRE = LANDED_CENTRE_M / MESH_UNITS_PER_TILE;

/**
 * GH-3147: whose wreck body a parentless bone is, by the rigs' naming (tools/units/rig.py): `<man>_death_root` is the
 * body of the man on `<man>_root`, and of his walker `<man>w_root` where a file gives him one for the move
 * (`_walker_specs`). Not by where the two stand: most files put them on one spot, but the breach team and the charge
 * squad author the body 0.2 to 0.3 m from the man, and the sniper's 0.36 m. A man with no body of his own, and a body of
 * no man (the diggers' spoil heap), are left alone.
 */
const WRECK_BODY_SUFFIX = '_death_root';
const LIVE_BODY_SUFFIXES = ['_root', 'w_root'] as const;

/**
 * GH-3147: after the swap, moves each wreck body along the fall to where its man landed. A man tips about the ground
 * under his feet, so he lands with his length out along the fall; his wreck body is authored about the spot he stood
 * on, 0.8 to 1 m back (measured, every shipped file), and the cut drew him jumping that far. The feet stay planted
 * through the fall; it is the wreck that goes to him. Along the fall only. The centres are means of kept vertices
 * (`units/ground-support.ts`): his from the kill (`ToppleGround.landed`), the wreck body's read once here.
 *
 * Called with `yawCorpseRoots`, after each `mixer.update` from the swap on; like it, it moves a root once per position
 * the mixer wrote. A machine's wreck (`WRECK_KEEPS_HEADING`) is not a body of its rider and stays where it is authored.
 */
export function placeWreckBodies(entity: MeshUnitEntity, state: ToppleState): void {
  const landed = state.ground?.landed;
  if (!landed || WRECK_KEEPS_HEADING.has(entity.typeId)) return;
  const placed = state.placed;
  if (!placed.worked) {
    placed.worked = true;
    entity.root.updateMatrixWorld(true);
    // Each wreck body: the kept vertices that hang from a parentless bone named as one (`WRECK_BODY_SUFFIX`).
    const sums = new Map<THREE.Bone, { sum: THREE.Vector3; count: number }>();
    const p = new THREE.Vector3();
    entity.root.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isSkinnedMesh || !mesh.visible || isSilhouette(mesh)) return;
      const support = recordGroundSupport(mesh);
      if (support === null) return;
      const topOf = mesh.skeleton.bones.map((bone) => {
        let top = bone;
        while ((top.parent as THREE.Bone | null)?.isBone) top = top.parent as THREE.Bone;
        return top;
      });
      for (let k = 0; k < support.count; k++) {
        const top = topOf[support.heaviest[k]];
        if (!top.name.endsWith(WRECK_BODY_SUFFIX)) continue;
        let s = sums.get(top);
        if (!s) sums.set(top, (s = { sum: new THREE.Vector3(), count: 0 }));
        s.sum.add(supportPoint(mesh, support, k, p));
        s.count++;
      }
    });
    for (const [top, { sum, count }] of sums) {
      const prefix = top.name.slice(0, -WRECK_BODY_SUFFIX.length);
      const man = state.figures.findIndex((f) => LIVE_BODY_SUFFIXES.some((live) => f.bone.name === prefix + live));
      const lay = man < 0 ? null : landed[man];
      if (!lay) continue;
      const centre = sum.multiplyScalar(1 / count);
      const along = (lay.x - centre.x) * state.direction.x + (lay.z - centre.z) * state.direction.z;
      const parent = top.parent ?? entity.root;
      const shift = state.direction
        .clone()
        .multiplyScalar(along)
        .applyQuaternion(parent.getWorldQuaternion(new THREE.Quaternion()).invert())
        .divideScalar(parent.getWorldScale(new THREE.Vector3()).x);
      placed.of.set(top, { shift, left: new THREE.Vector3(NaN, NaN, NaN) });
    }
  }
  for (const [top, { shift, left }] of placed.of) {
    if (left.equals(top.position)) continue;
    top.position.add(shift);
    left.copy(top.position);
  }
}

/** Switches the entity onto its picked wreck clip and enters `settling`.
 *  `cut` forces a one-frame switch (the topple's swap, D5); otherwise D2
 *  decides. */
function startWreck(d: DyingMeshUnit, cut: boolean): void {
  const pick = pickDeathClips(d.entityId, new Set(d.entity.actions.keys()));
  // On his way still (`goOver`): the mixer does not write a value again that has not changed, and his rifle would stay part-way over.
  if (d.from) putDrawnPose(d.from.clip);
  applyMeshClip(d.entity, pick.wreck, { once: true, cut });
  d.wreckAction = d.entity.actions.get(pick.wreck) ?? null;
  d.from = null;
  d.phase = 'settling';
  d.t = 0;
}

/** The dead unit as the renderer keeps it, in the pose it is in. */
function lieThere(d: DyingMeshUnit, env: MeshDeathEnv): MeshWreck {
  // No `disposeMeshUnitEntity` here -- see `stepMeshDeath`'s doc
  // comment for why calling it would corrupt the very pose this branch
  // just settled into.
  const x = d.entity.root.position.x;
  const y = d.entity.root.position.z;
  // Ground level, not the sunk death position -- `addWreck`
  // (`renderer.ts:1284`) places its sprite fresh from tile x/y, never
  // inheriting the dying sprite's own settle offset.
  d.entity.root.position.y = groundWorldY(env.elevation, env.width, env.height, x, y);
  const shown = env.isExplored(x, y);
  d.entity.root.visible = shown;
  return { root: d.entity.root, x, y, shown };
}

/** GH-3140: the toppled body with no wreck to leave lies where it landed, whole, before it fades. */
function beginLyingPhase(d: DyingMeshUnit): void {
  d.phase = 'lying';
  d.lies = true;
  d.t = 0;
}

/** GH-3170: how far his head may go up while he folds, and when it is looked at, as shares of the tip. */
const FOLD_RISE_M = 0.06;
const FOLD_LOOKS = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8] as const;

const _headAt = new THREE.Vector3();

/** GH-3170: each man goes down the first way that does not lift his head, or the way that lifts it least: by the tip itself, run ahead of time. */
function foldWithoutRising(entity: MeshUnitEntity, topple: ToppleState, ways: readonly (readonly Fold[])[], tip: Tip): void {
  // Everyone at once: a man who tips later goes the same way, later.
  const now: ToppleState = { ...topple, figures: topple.figures.map((f) => ({ ...f, delaySeconds: 0 })) };
  const heads = ways.map((w) => w[0]?.head ?? null);
  const top = (h: Fold['head']): number => (h ? _headAt.copy(h.at[0]).applyMatrix4(h.bone.matrixWorld).y : 0);
  const stood = heads.map(top);
  const best: (Fold | null)[] = ways.map((w) => w[0] ?? null);
  const least = heads.map((h) => (h ? Infinity : 0));
  for (let k = 0; least.some((l, i) => l > FOLD_RISE_M / MESH_UNITS_PER_TILE && k < ways[i].length); k++) {
    now.folds = ways.map((w, i) => w[k] ?? best[i]);
    const rose = heads.map(() => -Infinity);
    for (const share of FOLD_LOOKS) {
      applyTopple(now, share * now.seconds);
      holdOnGround(entity, now, share * now.seconds);
      heads.forEach((h, i) => {
        h?.bone.updateWorldMatrix(true, false);
        rose[i] = Math.max(rose[i], top(h) - stood[i]);
      });
    }
    rose.forEach((up, i) => {
      if (least[i] > FOLD_RISE_M / MESH_UNITS_PER_TILE && up < least[i]) [best[i], least[i]] = [now.folds[i], up];
    });
    // The next way starts from the pose he was killed in, limbs and all.
    applyTopple(now, 0);
  }
  // Then as they will lie: how high each of them comes to rest, which he is led to all the way down (found only as his head reached the
  // ground, it put the whole of him up 0.15 m in his last frame), and where his hands let go of what they held.
  now.folds = best;
  applyTopple(now, now.seconds);
  const landed = now.figures.map(({ bone }) => bone.getWorldPosition(_headAt).y);
  holdOnGround(entity, now, now.seconds);
  entity.root.updateMatrixWorld(true);
  const lying = best.map((f, i) => {
    const { bone } = now.figures[i];
    return f && { ...f, rise: bone.getWorldPosition(_headAt).y - landed[i], held: letGo(entity.root, bone, tip) };
  });
  applyTopple(now, 0);
  topple.folds = lying;
  applyTopple(topple, 0);
}

/** Enters the Pixi fade for a body with no wreck: clones the materials now
 *  (not at `beginMeshDeath`), so a body that falls or topples into a wreck
 *  never pays for clones it will not use. */
function beginFadePhase(d: DyingMeshUnit, adopt: AdoptQueue | undefined): void {
  d.swaps = beginMeshDeathFade(d.entity.root, adopt);
  d.phase = 'fading';
  d.t = 0;
}

/** GH-3170: what may pass for no rise and nothing under the ground, metres: the clips breathe. */
const FALL_LEVEL_M = 0.02;
const GRAVITY_M_S2 = 9.81;
/** How far he may rise, or put a foot under the ground, on his way over to a fall clip and still be given it, metres. */
const FALL_BY_M = 0.05;
/** How closely a fall clip is read for the moment to enter it, seconds. */
const FALL_SAMPLE_SECONDS = 0.1;
/** Where along the way over to the clip a man is looked at, as shares of its time. */
const FALL_LOOKS = [0.35, 0.6, 0.85] as const;

/** A pose of a fall clip, and how high each man's head and lowest bone are in it, by his root's place in the list; filled as asked. */
interface ClipPose extends Pick<DrawnPose, 'p' | 'q'> {
  readonly reach: Map<number, { readonly top: number; readonly low: number }>;
}

/** A fall clip's poses every `FALL_SAMPLE_SECONDS`, bone for bone as `takeDrawnPose` lists them. Read once a clip, at the first kill
 *  that plays it: a kill after that reads numbers and poses nothing. */
const fallPoses = new WeakMap<THREE.AnimationClip, readonly ClipPose[]>();

function posesOf(entity: MeshUnitEntity, action: THREE.AnimationAction): readonly ClipPose[] {
  const clip = action.getClip();
  const known = fallPoses.get(clip);
  if (known) return known;
  const out: ClipPose[] = [];
  const last = Math.floor(clip.duration / FALL_SAMPLE_SECONDS);
  for (let k = 0; k <= last; k++) {
    action.time = k * FALL_SAMPLE_SECONDS;
    entity.mixer.update(0);
    out.push({ ...takeDrawnPose(entity.root), reach: new Map() });
  }
  fallPoses.set(clip, out);
  return out;
}

/** The bones of one man in a pose's own order, a parent always before its children, and which of them each hangs from. */
interface Man {
  readonly bones: readonly number[];
  readonly parent: readonly number[];
  /** Which of `bones` is his head; -1 where the rig has none. */
  readonly head: number;
}

function menOf(drawn: DrawnPose): Man[] {
  const index = new Map(drawn.bones.map((b, i) => [b, i]));
  const men: { bones: number[]; parent: number[]; head: number }[] = [];
  const manOf = new Map<number, { man: (typeof men)[number]; at: number }>();
  drawn.bones.forEach((bone, i) => {
    const up = index.get(bone.parent as THREE.Bone);
    if (up !== undefined) {
      const of = manOf.get(up);
      if (!of) return;
      manOf.set(i, { man: of.man, at: of.man.bones.length });
      if (/_head$/.test(bone.name) || (of.man.head < 0 && /_neck$/.test(bone.name))) of.man.head = of.man.bones.length;
      of.man.bones.push(i);
      of.man.parent.push(of.at);
    } else if (drawn.s[i].x > LIVE_SCALE && bone.children.some((c) => (c as THREE.Bone).isBone)) {
      // `liveFigureRoots`' rule, on the pose he was drawn in.
      const man = { bones: [i], parent: [-1], head: -1 };
      men.push(man);
      manOf.set(i, { man, at: 0 });
    }
  });
  return men;
}

const _from = new THREE.Quaternion();
const _places: { p: THREE.Vector3; q: THREE.Quaternion }[] = [];

/** How high a man's head (his highest bone, where the rig has none) and his lowest bone are, `w` of the way from one pose to another, in his root's parent space. */
function reach(man: Man, from: Pick<DrawnPose, 'p' | 'q'>, to: Pick<DrawnPose, 'p' | 'q'>, w: number): { top: number; low: number } {
  let top = -Infinity;
  let low = Infinity;
  man.bones.forEach((i, k) => {
    const at = (_places[k] ??= { p: new THREE.Vector3(), q: new THREE.Quaternion() });
    at.p.lerpVectors(from.p[i], to.p[i], w);
    at.q.slerpQuaternions(from.q[i], to.q[i], w);
    if (man.parent[k] >= 0) {
      const up = _places[man.parent[k]];
      at.p.applyQuaternion(up.q).add(up.p);
      at.q.copy(_from.copy(up.q).multiply(at.q));
    }
    // Not the root: no part of him is there.
    if (k === 0) return;
    if (k === man.head || (man.head < 0 && at.p.y > top)) top = at.p.y;
    low = Math.min(low, at.p.y);
  });
  return { top, low };
}

/** How long what a man held takes to go where his fall clip has it, seconds: he has let go of it. */
const LET_GO_SECONDS = 0.45;

/** The step after the mixer's, for a body on its way to its clip (`OnTheWay`); before the mixer its clip's own pose is put back. */
function goOver(d: DyingMeshUnit, dtSeconds: number): void {
  if (!d.from) return;
  d.from.t += dtSeconds;
  const w = fallWeight(d.from.t, d.from.seconds);
  retakeDrawnPose(d.from.clip);
  const eased = (seconds: number): number => THREE.MathUtils.smoothstep((d.from as OnTheWay).t, 0, seconds);
  const gun = eased(Math.max(LET_GO_SECONDS, d.from.seconds));
  blendFromDrawn(d.from.drawn, w, eased(d.from.seconds), gun);
  if (w >= 1 && gun >= 1) d.from = null;
}

/** How far over to the clip a fall is, `t` seconds after the kill: at a falling body's pace, from rest. */
function fallWeight(t: number, seconds: number): number {
  return Math.min(1, (t / seconds) ** 2);
}

/**
 * GH-3170: starts an authored fall from the pose the man was drawn in. Every shipped fall begins on his feet, and one stands for
 * two seconds before he drops: a man killed on one knee was stood up and then fell.
 *
 * So the clip is entered part-way, and the pose goes over to it in the time a body takes to drop that far when it is let go. The
 * moment is the first from which no man is higher in the clip than he was drawn, and on the way to which none rises or puts a foot
 * under the ground: halfway from a hunch to a man leaning back is a man upright, so a hunched one is taken to a moment when he is
 * already well down. Null where no moment does all that (`FALL_BY_M`): he is tipped over as he is, like the files that ship no fall.
 */
function fallFromDrawn(entity: MeshUnitEntity, action: THREE.AnimationAction, drawn: DrawnPose): { at: number; from: OnTheWay } | null {
  const poses = posesOf(entity, action);
  const men = menOf(drawn);
  const was = men.map((man) => reach(man, drawn, drawn, 0));
  const inClip = poses.map((pose) =>
    men.map((man) => {
      let at = pose.reach.get(man.bones[0]);
      if (!at) pose.reach.set(man.bones[0], (at = reach(man, pose, pose, 0)));
      return at;
    })
  );
  let first = poses.length - 1;
  while (first > 0 && was.every((w, m) => inClip[first - 1][m].top <= w.top + FALL_LEVEL_M)) first--;
  let at = first;
  let seconds = 0;
  let least = Infinity;
  for (let k = first; k < poses.length && least > FALL_LEVEL_M; k++) {
    // As long as a dropped stone takes to where the clip has him by THEN: it goes on falling while the pose goes over to it.
    const dropTo = (end: number): number => Math.sqrt((2 * Math.max(0, ...was.map((w, m) => w.top - inClip[end][m].top))) / GRAVITY_M_S2);
    let end = k;
    while (end < poses.length - 1 && (end - k) * FALL_SAMPLE_SECONDS < dropTo(end)) end++;
    const time = Math.max(MESH_CLIP_FADE_SECONDS, dropTo(end));
    let worst = 0;
    for (const share of FALL_LOOKS) {
      const then = Math.min(poses.length - 1, k + Math.round((share * time) / FALL_SAMPLE_SECONDS));
      for (let m = 0; m < men.length && worst <= FALL_BY_M; m++) {
        const { top, low } = reach(men[m], drawn, poses[then], fallWeight(share * time, time));
        worst = Math.max(worst, top - was[m].top, Math.min(was[m].low, inClip[then][m].low) - low);
      }
    }
    if (worst < least) {
      at = k;
      seconds = time;
      least = worst;
    }
  }
  if (least > FALL_BY_M) return null;
  action.time = at * FALL_SAMPLE_SECONDS;
  entity.mixer.update(0);
  return { at: action.time, from: { drawn, clip: takeDrawnPose(entity.root), seconds, t: 0 } };
}

/** A man's head by the rigs' naming (`tools/units/rig.py`), or his neck where the rig has no head bone. */
function headOf(root: THREE.Bone): THREE.Bone | null {
  let head: THREE.Bone | null = null;
  root.traverse((o) => {
    if (/_head$/.test(o.name) || (head === null && /_neck$/.test(o.name))) head = o as THREE.Bone;
  });
  return head;
}

/** How finely `withTheirLean` looks round for a heading, each way from the one it was given: 7.5 degrees. */
const LEAN_STEPS = 24;

/**
 * GH-3170: `away`, turned towards the side the men lean to, by as little as keeps their heads from rising. A man hunched under fire
 * has his head out over his toes: tipped straight back over his heels as one piece, it swings up a quarter of a metre before it
 * comes down. A body let go goes the way it is off balance, so he goes over to his side. A crew whose men lean different ways goes
 * the way that lifts the worst placed of them least.
 */
function withTheirLean(entity: MeshUnitEntity, away: THREE.Vector3): THREE.Vector3 {
  entity.root.updateWorldMatrix(true, true);
  // Each man's head, from the ground under his root: how far out it is, and how high.
  const heads = liveFigureRoots(entity.root).flatMap((root) => {
    const head = headOf(root)?.getWorldPosition(new THREE.Vector3());
    return head ? [head.sub(root.getWorldPosition(new THREE.Vector3()).setY(entity.root.position.y))] : [];
  });
  // Tipped the way `d`, a head behind his feet goes up over a circle about them before it comes down.
  const rise = (d: THREE.Vector3): number =>
    Math.max(0, ...heads.map((h) => (h.dot(d) < 0 ? Math.hypot(h.y, h.dot(d)) - h.y : 0)));
  const none = FALL_LEVEL_M / MESH_UNITS_PER_TILE;
  let best = away;
  let least = rise(away);
  for (let k = 1; k <= LEAN_STEPS && least > none; k++) {
    for (const side of [1, -1]) {
      const d = away.clone().applyAxisAngle(UP, (side * k * Math.PI) / LEAN_STEPS);
      const r = rise(d);
      if (r < least) {
        best = d;
        least = r;
      }
    }
  }
  return best;
}

/** Starts a death for `entity` -- call once, the instant `Sim` reports it no
 *  longer alive, and only once (the caller owns not calling this twice for
 *  the same entity; `ThreeRenderer.updateMeshUnits`'s prune loop deletes the
 *  id from `meshUnitEntities` in the same step it calls this, so there is
 *  nothing left to find it under a second time).
 *
 *  Three shapes, in priority order (D3/D4):
 *   1. The GLB has a `fall`/`fallAlt` clip (`pickDeathClips`): play it once,
 *      through the ordinary crossfade -- `falling`. No fade clone is made;
 *      D4 says a body with an authored fall is never faded, only the
 *      no-fall path still is (see `beginFadePhase`'s own comment).
 *   2. "Already down": the currently-playing living clip keys the SAME
 *      scale signature as the picked wreck (D2's `clipScale`) -- the body is
 *      already lying in the wreck's own geometry (a prone sniper on
 *      overwatch, killed where it stood), so there is nothing to fall OR
 *      topple. Straight to `settling`.
 *   3. Neither: D5's generic topple. The pose freezes -- no clip is applied
 *      and the mixer is never advanced while toppling (but see 4) -- and each live
 *      figure root (`liveFigureRoots`) pitches 90 deg over `TOPPLE_SECONDS`,
 *      staggered `TOPPLE_STAGGER_SECONDS` apart, about the ground point
 *      beneath its own origin, away from `killer` (or straight back from
 *      the entity's own facing with none). Once every figure lands, the
 *      swap to the wreck is a one-frame CUT -- see `stepMeshDeath`'s
 *      `toppling` branch.
 *   4. GH-3140, a body with no `wreck` clip to leave (a civilian): it
 *      topples as in 3, but it is the one topple that is looked at
 *      afterwards, so it straightens to `idle` as it falls and is kept on
 *      the ground (`ToppleGround`); then it lies whole for `LYING_SECONDS`
 *      and fades. GH-3147: killed in the crawl (`down`), or more than half
 *      way into it, it goes flat forward in `PINNED_FALL_SECONDS`, by the
 *      same blend and the same hold.
 *
 *  `entityId` defaults to 0 so every existing call site (test fixtures with
 *  no sim entity id to give) keeps compiling with unchanged, deterministic
 *  behaviour; `ThreeRenderer`'s own real call site passes the actual id,
 *  which is what makes the per-entity fall/wreck pick (`pickDeathClips`)
 *  vary entity to entity rather than picking the same corpse for every body
 *  in a mission. `killer` is threaded through for the topple direction (D5)
 *  and otherwise unused here.
 *
 *  `drawn` (GH-3170) is the unit as the screen last had it, taken before its men's own clips were stopped: a fall starts from it
 *  (`fallFromDrawn`), and a topple freezes in it. Without it (a body placed dead, a test) the death starts from the bones as they are. */
export function beginMeshDeath(
  entity: MeshUnitEntity,
  entityId: number = 0,
  killer: KillerRef | null = null,
  drawn: DrawnPose | null = null
): DyingMeshUnit {
  // GH-2869: the glint ends at the KILL, not at the settle. A falling figure's weapon swings through every angle, and a pose that
  // lines it up with the sun lit the GH-1361 lobe past 1.0 into bloom mid-fall. The settle's own strip (`pushMeshWreck`) stays,
  // and is a no-op on a root stripped here. Only this entity's meshes change: a living figure sharing the source keeps its glint.
  stripSunGlint(entity.root);
  const available = new Set(entity.actions.keys());
  const pick = pickDeathClips(entityId, available);
  const base = {
    entity,
    entityId,
    t: 0,
    baseWorldY: entity.root.position.y,
    swaps: [] as readonly MeshFadeSwap[],
    wreckAction: null as THREE.AnimationAction | null,
    from: null as OnTheWay | null,
    topple: null as ToppleState | null,
    killer,
    lies: false,
  };

  // D3: the supplied fall, entered through the ordinary crossfade.
  if (available.has(pick.fall)) {
    applyMeshClip(entity, pick.fall, { once: true, cut: drawn !== null });
    const fallAction = entity.actions.get(pick.fall) ?? null;
    const entered = drawn && fallAction ? fallFromDrawn(entity, fallAction, drawn) : null;
    if (entered) blendFromDrawn(entered.from.drawn, 0);
    if (entered || !drawn) return { ...base, phase: 'falling', t: entered?.at ?? 0, fallAction, from: entered?.from ?? null };
  }
  // GH-3170: every other death is a body as it was drawn: the men of a squad are in the file's own pose here, on their feet.
  if (drawn) putDrawnPose(drawn);

  // "Already down": the living clip shows the corpse geometry (equal scale
  // signatures -- the sniper on overwatch). Nothing to topple; straight to
  // the wreck, blending or cutting by D2.
  //
  // M4: guard on `available.has(pick.wreck)`, not the literal `'wreck'` --
  // `startWreck` plays whichever of `wreck`/`wreckAlt` `pickDeathClips`
  // picked, so a file whose picked variant is `wreckAlt` (and which has no
  // plain `wreck` at all -- none shipped, but not excluded by the contract)
  // would otherwise read `available.has('wreck')` as false and fall through
  // to the topple for a body already lying in `wreckAlt`'s own pose.
  // GH-3170: not of a man whose fall was tried just above: that clip is current now, with the corpse's own signature.
  if (
    !available.has(pick.fall) &&
    available.has(pick.wreck) &&
    entity.currentClip !== null &&
    entity.clipScale.get(entity.currentClip) === entity.clipScale.get(pick.wreck)
  ) {
    const d: DyingMeshUnit = { ...base, phase: 'settling', fallAction: null };
    startWreck(d, false);
    return d;
  }

  // GH-3140: nothing to leave, and down in the crawl a pinned civilian is held in (`down`, on a file with no wreck:
  // `meshClipOrFallback`). The generic topple tipped her a quarter turn out of the crawl, onto her head or her feet by
  // where the shot came from.
  // The literal `wreck`, as the end of the topple asks it (`stepMeshDeath`): the two must agree, or a body would be
  // tipped for a wreck and then left to lie.
  const leavesNothing = !entity.actions.has('wreck');
  // GH-3147: "in the crawl" is how far down she IS, not which clip was last asked for. On her way down to it or up
  // from it she is in a blend of the two: more than half the crawl, she goes flat from where she is; less, she falls
  // like one killed on her feet. By the clip's name alone, one killed a frame before she was fully down stood all the
  // way up first (the standing fall's blend runs on the clock) and one killed a frame into getting up did the same.
  const crawl = entity.actions.get('down');
  const inCrawl = crawl !== undefined && crawl.isScheduled() && crawl.getEffectiveWeight() > 0.5;
  if (leavesNothing && inCrawl) {
    // No standing clip to go flat by (no shipped file): she lies as she is held.
    if (!entity.actions.has('idle')) return { ...base, phase: 'lying', fallAction: null, lies: true };
    // GH-3147: left as she was held she lay propped on hands and knees with her head up, for 2 s. Her arms and legs
    // go out from under her and she ends flat, face down, the way she was crawling: forward, whoever shot her, since
    // any other way is a turn about her own spine as she drops (`PINNED_FALL_SECONDS`).
    applyMeshClip(entity, 'idle');
    const forward = new THREE.Vector3(1, 0, 0).applyAxisAngle(UP, entity.root.rotation.y);
    const topple = beginTopple(entity, forward, true, true, PINNED_FALL_SECONDS);
    topple.blended = 0;
    if (topple.ground) {
      // Her centre as she is, before anything moves: read first, the landing pose is asked for after. (Where the
      // switch to the standing clip is a cut, which no shipped file's is, she is already upright here.)
      const at = lowestPoints(entity, topple.ground, topple.figures.length, topple.direction);
      topple.figures.forEach((f, i) => {
        if (at.centres[i] === Infinity) return;
        f.fromCentre = at.centres[i];
        f.fromRear = at.rears[i];
      });
      findLandingRest(entity, topple, entity.fades.size === 0);
    }
    return { ...base, phase: 'toppling', fallAction: null, topple };
  }

  // D5: the generic topple. The pose freezes (no clip applied, mixer not
  // advanced); each live figure root pitches about its own feet.
  // GH-3140: a body with no wreck to leave is seen lying. It straightens as
  // it falls, by the usual blend to the standing clip (tipped rigidly out of
  // a stride it lands with a leg or an arm 0.4 to 0.6 m out of line, and
  // lies propped on it), and it is kept ON the ground through the tip. One
  // that leaves a wreck tips as it always has. The clip is asked for BEFORE
  // the topple reads the roots: where the switch is a cut and not a blend,
  // the stopped clip puts the bones back to rest at once, and that is the
  // pose the mixer goes on from. A file with no standing clip is asked for
  // nothing (`applyMeshClip` plays nothing) and freezes (`straightens`).
  if (leavesNothing) applyMeshClip(entity, 'idle');
  // GH-3147: every toppling body is kept on the ground; only one with no wreck to leave straightens as it goes.
  const away = toppleDirection(entity, killer);
  const topple = beginTopple(entity, drawn && !leavesNothing && !WRECK_KEEPS_HEADING.has(entity.typeId) ? withTheirLean(entity, away) : away, true, leavesNothing);
  // GH-3170: and goes slack on the way.
  const wreck = drawn && !leavesNothing && !WRECK_KEEPS_HEADING.has(entity.typeId) ? entity.actions.get(pick.wreck) : undefined;
  if (wreck) {
    const tip = { direction: topple.direction, groundY: entity.root.position.y };
    foldWithoutRising(entity, topple, topple.figures.map(({ bone }, i) => foldsOf(entity.root, bone, tip, entityId + i)), tip);
  }
  // GH-3147: every figure already down, in a pose the "already down" test above does not know: nothing to tip, so
  // straight to the wreck, as there. A quarter turn stands a lying body on its head or its feet, and its landing spot
  // (where its wreck is put) would be a body's length from where it lies. Of the shipped files this is the wounded man
  // placed dead at load, whose rest pose lies; killed in play he is in a clip that test knows.
  const rigid = topple.ground?.rigid;
  if (rigid && rigid.some((r) => r !== null) && rigid.every((r) => r === null || r.lying)) {
    const d: DyingMeshUnit = { ...base, phase: 'settling', fallAction: null };
    startWreck(d, false);
    return d;
  }
  return { ...base, phase: 'toppling', fallAction: null, topple };
}

/**
 * GH-3108: a death the ragdolls took and then gave back (their bodies flew apart: the guard in `physics/ragdoll-world.ts`)
 * carries on by its clip. The ragdoll's pose sample stopped every action, the takeover gave up the fade's material clones, and
 * the ragdoll system has put the bones back as the screen had them. `heldSeconds` is how long the ragdolls had it: the fall or
 * the topple is moved on by that much, so the screen makes ONE cut, to the body part-way down or lying, and never stands a
 * man back up to fall a second time. By phase:
 *
 * - a topple writes from the rest it kept (`applyTopple`): only its clock moves;
 * - a fall is a clip: it is started again at the time it would have reached;
 * - a wreck already settling is a clip too: it is held on its last frame, where a settled wreck is;
 * - a fade gets its clones back, and fades from where it was.
 */
export function resumeMeshDeath(d: DyingMeshUnit, adopt?: AdoptQueue, heldSeconds = 0): void {
  if (d.phase === 'fading') {
    if (d.swaps.length === 0) d.swaps = beginMeshDeathFade(d.entity.root, adopt);
    return;
  }
  if (d.phase === 'falling' || d.phase === 'toppling') d.t += Math.max(0, heldSeconds);
  d.from = null;
  const action = d.phase === 'falling' ? d.fallAction : d.phase === 'settling' ? d.wreckAction : null;
  if (!action) return;
  for (const other of d.entity.actions.values()) if (other !== action) other.stop();
  d.entity.fades.clear();
  action.reset().setEffectiveWeight(1).play();
  action.time = d.phase === 'falling' ? Math.min(d.t, action.getClip().duration) : action.getClip().duration;
}

/** Persistent wreckage -- the mesh-path counterpart of `renderer.ts`'s
 *  `wrecks`/`wreckLayer`. `shown` starts at whatever `isExplored` says at
 *  the moment of creation and only ever flips false -> true afterwards
 *  (`updateMeshWrecks`) -- "Never goes back to false", `renderer.ts:1200`'s
 *  own comment on the identical rule. */
export interface MeshWreck {
  readonly root: THREE.Object3D;
  readonly x: number;
  readonly y: number;
  shown: boolean;
}

/** Everything `stepMeshDeath` needs from `ThreeRenderer` besides the dying
 *  entity itself -- passed in explicitly (rather than this module reaching
 *  into `ThreeRenderer`'s private fields) so it is exercisable against a
 *  real `THREE.Scene` and a hand-rolled `isExplored` with no
 *  `WebGLRenderer` anywhere in the call graph. */
export interface MeshDeathEnv {
  readonly scene: THREE.Scene;
  readonly elevation: ElevationSource;
  readonly width: number;
  readonly height: number;
  readonly isExplored: (x: number, y: number) => boolean;
  /** GH-943 P3 (T1): the node adoption queue, handed to every fade begin and end (`ThreeRenderer.queueNodeAdoption`). */
  readonly adopt?: AdoptQueue;
}

/**
 * Advances one dying entity by `dtSeconds`. Five phases (`d.phase`,
 * `MeshDeathPhase`); the four below, and GH-3140's `lying` between the
 * topple and the fade of a body with no wreck to leave: it is drawn whole
 * and still for `LYING_SECONDS`, in the pose the topple left. During its
 * topple, and only its, the mixer does run, for the blend to standing:
 *
 *  1. **Falling** (D3): the picked `fall`/`fallAlt` plays through the
 *     ordinary mixer, `advanceMeshClipFades` included -- no opacity write,
 *     no sink, because D4 says a body with an authored fall never fades:
 *     the fall itself IS the death's whole visible motion, and it ends
 *     lying in the exact pose its wreck clip holds. Once the action
 *     reports `.paused` (the same `LoopOnce` + `clampWhenFinished`
 *     mechanism the settle phase already relied on -- see point 4 below),
 *     it hands off: a GLB with a `wreck` clip starts it immediately
 *     (`startWreck(d, false)`, `cut = false` -- D2's own `clipScale`
 *     comparison decides blend vs cut from here, same as any other clip
 *     switch in this file; the fall and its paired wreck normally share a
 *     scale signature, so this is ordinarily a blend between two poses that
 *     already agree); one without is impossible by the mesh-unit contract
 *     (every team that ships `fall` ships `wreck`) but falls back to the
 *     fade (`beginFadePhase`) rather than assuming that can never happen.
 *  2. **Toppling** (D5): advances `d.t` and calls `applyTopple`, writing
 *     every live figure's pitch for this instant -- no clip is applied and
 *     the mixer is never advanced. A man goes slack as he tips (GH-3170,
 *     `writeFold`), and lies there after (`lieThere`); any other body
 *     freezes in the pose it died in, apart from the topple rotation itself. Once every figure's stagger
 *     delay plus its own `TOPPLE_SECONDS` has elapsed
 *     (`d.t >= topple.totalSeconds`), that other body's swap onward is a forced CUT
 *     (`startWreck(d, true)` for a GLB with a `wreck` clip, else
 *     `beginLyingPhase`) -- never a blend, since blending would lay the new
 *     pose under a figure still frozen 90 degrees over. The wreck pose is
 *     written in the same call as the cut (GH-3135): the frame that ends
 *     the topple draws the wreck, never the bind pose the cut leaves.
 *  3. **Fading**: Pixi's curve, verbatim and unchanged from before this
 *     module grew a topple -- opacity advances, and the sink too. A body
 *     that lay first (`d.lies`) is not lowered, and its fade goes to
 *     nothing where the curve stops at half. After a topple the
 *     mixer does NOT run, exactly as it does not during the topple: the
 *     living clip is still the current action, and one `mixer.update`
 *     writes its standing pose back over the pitch `applyTopple` left, so
 *     the body stood up again and faded on its feet (seen in play on
 *     0.140.0; `civilian-stays-down.test.ts`). "After a topple" means the
 *     body came through the `toppling` phase (`d.topple` is set there and
 *     nowhere else, and never cleared). The one other way in, a fall with
 *     no wreck, is impossible by contract and keeps its mixer running, as
 *     before. In shipped files the fade is reached ONLY by a body with no
 *     fall, no already-down match
 *     and no `wreck` clip to topple into (a civilian's `down`-only GLB,
 *     via `beginFadePhase` at the end of the `lying` branch) -- a body
 *     that falls or topples into a real wreck never pays for a fade clone
 *     it will not use (D4). Once the window closes: the entity is removed
 *     and fully disposed here, returning `'removed'` -- unconditionally,
 *     since only a body with no wreck ever reaches this phase at all (D4).
 *  4. **Settling**: advances ONLY the wreck action's own mixer time (and,
 *     mid-topple-swap, `yawCorpseRoots` -- see that function's own doc
 *     comment for why the corpse geometry needs turning to the fall
 *     bearing separately from the pitch `applyTopple` already wrote) until
 *     it reports `.paused` -- `THREE.LoopOnce` +
 *     `clampWhenFinished` (set by `applyMeshClip`) is what flips that,
 *     three.js's own mechanism for "play once, then hold the last frame",
 *     verified directly against `AnimationAction.js`'s source rather than
 *     assumed: `_updateTimeWithAction` clamps `time` to the clip's own
 *     `duration` and sets `this.paused = true`, and `_updateTimeScale`
 *     reads `this.paused ? 0 : timeScale` -- so every subsequent
 *     `mixer.update` re-evaluates the SAME clamped time, holding the pose
 *     forever with no special-casing needed here. Once paused, the
 *     `MeshWreck` is built and handed back -- WITHOUT calling
 *     `disposeMeshUnitEntity`. That omission is deliberate, and reverses an
 *     assumption this function's own first version made and got wrong (see
 *     below): `mixer.stopAllAction()`/`mixer.uncacheRoot()` do NOT merely
 *     stop writing to the bones, they call `PropertyMixer.
 *     restoreOriginalState()` on every binding whose reference count drops
 *     to zero -- which snaps the pose back to BIND POSE, not to whatever was
 *     last drawn. Measured directly against the REAL `art/meshes/
 *     inf_squad.glb` (a fixture with only one bone cannot expose this: its
 *     bind pose and its animated pose both move the same single joint, so a
 *     wrong reset still LOOKS like `something` moved) -- bind pose there
 *     shows every figure's `root` AND `death_root` bones both at scale 1,
 *     i.e. the standing AND prone geometry rendered on top of each other,
 *     which is worse than either pose alone. `MeshWreck` intentionally never
 *     retains `entity` (only `root`, `x`, `y`, `shown`) specifically so this
 *     is safe to skip: once this `DyingMeshUnit` is dropped by the caller
 *     (`ThreeRenderer.stepMeshDeaths`'s own splice), `entity` -- mixer,
 *     actions, cached bindings, all of it -- is unreachable and ordinary GC
 *     reclaims it with no special disposal, the same way any other
 *     unreferenced JS object would; none of it wraps a GPU handle
 *     (`geometry.dispose()`/`material.dispose()` exist for exactly the
 *     opposite reason -- WebGL buffers JS's own GC cannot see). And because
 *     nothing calls `.update()` on an abandoned wreck's mixer ever again
 *     (this module does not retain it to call on), the "static, costs
 *     nothing" property this file promises throughout holds regardless.
 *
 * This replaces an earlier version that evaluated `wreck` at its own t=0
 * and froze it there via `mixer.update(0)` then `disposeMeshUnitEntity`,
 * which assumed a `wreck` clip could only ever be a single static pose AND
 * (unverified at the time, and wrong) that disposal would not disturb it.
 * The static-pose assumption could not have been otherwise at the time:
 * `applyMeshClip` had no one-shot mode, so an authored ANIMATED collapse
 * would have looped forever rather than settling -- the art pipeline
 * shipped `down`/`wreck` as static poses specifically to route around that
 * gap (a runtime limitation, not an art decision), and named it as a
 * limitation worth removing once this task's own work made it reachable.
 * `THREE.LoopOnce`/`clampWhenFinished` is that removal: today's static
 * clips settle as soon as the settle's frames add up to the clip's own
 * length (0.042 s on the teams: one frame at 20 fps, three at 60; GH-3135
 * measured it), and a future animated collapse plays out in full before the
 * corpse freezes, with no further change needed here.
 *
 * Either non-`'fading'` result is bookkeeping for the caller: drop this
 * `DyingMeshUnit` from whatever list it came from, and if a `MeshWreck`
 * came back, keep it somewhere (`pushMeshWreck` below).
 */
export function stepMeshDeath(d: DyingMeshUnit, dtSeconds: number, env: MeshDeathEnv): 'fading' | 'removed' | MeshWreck {
  if (d.phase === 'settling') {
    const action = d.wreckAction;
    advanceMeshClipFades(d.entity, dtSeconds);
    d.entity.mixer.update(dtSeconds);
    reassertHiddenFigures(d.entity.squad);
    if (d.topple) {
      yawCorpseRoots(d.entity, d.topple);
      placeWreckBodies(d.entity, d.topple);
    }
    // Ruling 10 (C1): `action.paused` alone flips true on the THIRD frame of
    // a blend-in, not at its end -- three.js's own `LoopOnce` +
    // `clampWhenFinished` clamps `.paused` off the wreck CLIP's own duration,
    // which for every kit-convention `wreck` (a two-frame hold, 0.0417 s)
    // elapses long before the 150 ms `MESH_CLIP_FADE_SECONDS` weight ramp
    // this same `startWreck(d, false)` call started (D2's blend-or-cut
    // choice for the wreck handoff). Returning the `MeshWreck` at that point
    // freezes the crossfade one third of the way through, permanently: the
    // `DyingMeshUnit` is dropped here and nothing ever calls
    // `advanceMeshClipFades`/`mixer.update` on this entity again, so the
    // wreck's own effective weight (and whatever it was fading in FROM,
    // still holding weight too) never reaches its intended value. Requiring
    // `d.entity.fades.size === 0` too keeps the blend (or cut, when D2 chose
    // one) running to genuine completion before the corpse is handed off --
    // a mortar team's 150 ms kneel-to-prone slump plays out in full instead
    // of freezing at idle=0.667/wreck=0.333 forever. Cut transitions never
    // populate `fades` at all (`applyMeshClip`'s `cut` branch calls
    // `player.fades.clear()`), so this is a no-op there and only ever delays
    // the already-topple-forced-cut settle path when some OTHER fade is
    // still live for an unrelated reason.
    //
    // Break check (verified by hand, then reverted): drop the
    // `|| d.entity.fades.size > 0` term. `mesh-death.test.ts`'s "the wreck
    // handoff blend completes before the MeshWreck is built" test then goes
    // red: the returned `MeshWreck` root's wreck action reads an
    // intermediate effective weight (~0.333) instead of exactly 1.
    if (!action || !action.paused || d.entity.fades.size > 0) return 'fading';

    return lieThere(d, env);
  }

  if (d.phase === 'falling') {
    if (d.from) putDrawnPose(d.from.clip);
    advanceMeshClipFades(d.entity, dtSeconds);
    d.entity.mixer.update(dtSeconds);
    reassertHiddenFigures(d.entity.squad);
    d.t += dtSeconds;
    goOver(d, dtSeconds);
    if (!d.fallAction || !d.fallAction.paused) return 'fading';
    // D4: the body is already lying in its final pose -- no fade, no sink.
    if (d.entity.actions.has('wreck')) startWreck(d, false);
    else beginFadePhase(d, env.adopt);
    return 'fading';
  }

  if (d.phase === 'toppling') {
    const topple = d.topple;
    if (!topple) throw new Error('mesh-death: toppling with no ToppleState');
    d.t += dtSeconds;
    if (topple.ground?.straightens) {
      // GH-3140: the one topple that runs its mixer, for the blend to standing. Each root is tipped from where the
      // clips have it NOW, so a runner's forward lean goes with the stride; tipped from the lean it was killed in, the
      // body lies on a slant. The mixer writes a bone only when its value changed, so the last rest is put back
      // first: read straight off the bone, an unwritten root would be last frame's tipped one, tipped again.
      for (const f of topple.figures) {
        f.bone.quaternion.copy(f.restQuaternion);
        f.bone.position.copy(f.restPosition);
      }
      // GH-3147: one killed in the crawl has her blend led by the tip, each as far along as the other.
      let blendSeconds = dtSeconds;
      if (topple.blended !== null) {
        // One clock for the whole body: with more than one figure the later ones would be ahead of their own tip
        // (no shipped file with no wreck has two).
        const now = toppleAngle(d.t, topple.seconds) / TOPPLE_ANGLE;
        // The whole of it on the frame the tip ends: the shares do not sum to it exactly, and the blend was left a
        // hair short of done on one frame rate in six.
        blendSeconds = now >= 1 ? MESH_CLIP_FADE_SECONDS : (now - topple.blended) * MESH_CLIP_FADE_SECONDS;
        topple.blended = now;
      }
      advanceMeshClipFades(d.entity, blendSeconds);
      d.entity.mixer.update(dtSeconds);
      reassertHiddenFigures(d.entity.squad);
      for (const f of topple.figures) {
        f.restQuaternion.copy(f.bone.quaternion);
        f.restPosition.copy(f.bone.position);
      }
    }
    applyTopple(topple, d.t);
    holdOnGround(d.entity, topple, d.t);
    if (d.t < topple.totalSeconds) return 'fading';
    // The swap is always a cut: a blend would have the mixer lay the wreck
    // pose under a figure still pitched 90 deg (spec 3.3).
    if (d.entity.actions.has('wreck')) {
      // GH-3170: every man of it went slack as he fell, and is the body himself: nothing is switched, and nothing moves.
      if (topple.folds.length > 0 && topple.folds.every((f) => f !== null)) {
        const { wreck } = pickDeathClips(d.entityId, new Set(d.entity.actions.keys()));
        layRest(d.entity.root, d.entity.actions.get(wreck)?.getClip(), topple.liveRoots);
        return lieThere(d, env);
      }
      startWreck(d, true);
      // GH-3135: and the wreck is evaluated in this same call. The cut stops the living clip, and three puts a
      // stopped action's bones back in their BIND pose at once: every living root AND every corpse root at scale 1,
      // upright, a man the team had lost included. Left to the next frame's `mixer.update`, that pose was drawn: for
      // one frame the unit stood up again with its own wreck through it. That is every unit playing its file's own
      // clips (13 of the 19 shipped files that topple, the Recon Robot and the Motorcycle among them, and a squad
      // drawn as one). A squad whose figures play their own clips has no team clip to stop: it drew its toppled men
      // one frame more and the wreck a frame late, and now cuts on the same frame as the rest. No time passes here;
      // the settle's clock starts on the next call, as before.
      d.entity.mixer.update(0);
      reassertHiddenFigures(d.entity.squad);
      yawCorpseRoots(d.entity, topple);
      placeWreckBodies(d.entity, topple);
    } else beginLyingPhase(d);
    return 'fading';
  }

  if (d.phase === 'lying') {
    d.t += dtSeconds;
    // A toppled body lies in the pose the topple left (the mixer would write the living clip back over it). One that
    // was never tipped keeps its mixer: a file with a crawl and no standing clip to go flat by, which no shipped file is.
    if (d.topple === null) {
      advanceMeshClipFades(d.entity, dtSeconds);
      d.entity.mixer.update(dtSeconds);
    }
    reassertHiddenFigures(d.entity.squad);
    if (d.t >= LYING_SECONDS) beginFadePhase(d, env.adopt);
    return 'fading';
  }

  // 'fading' -- Pixi's curve, verbatim. Only a body with no wreck ever
  // reaches this phase at all (D4): a fall or a topple with a `wreck` clip
  // to become goes straight from its own phase to `settling` instead.
  d.t += dtSeconds;
  // GH-3140: a body that lay fades to nothing; any other to half, as before.
  const opacity = d.lies ? meshLyingFadeOpacity(d.t) : meshDeathOpacity(d.t);
  setMeshDeathOpacity(d.swaps, opacity);
  // GH-3140: her shadow goes when she is half gone. It cannot fade with her (`endShadow`), and left in to the end it
  // was a full shadow under a body nearly gone. Only the fade to nothing is ever under half on a frame that is drawn:
  // the fade to half reaches it on the call that removes the body. Asked again on each frame left (a dozen, a few
  // meshes each): the first call does all of it, and no flag is kept to say so.
  if (opacity <= SHADOW_ENDS_AT_OPACITY) endShadow(d.entity.root);
  // GH-3140: a lying body is not lowered. The sink hides an upright figure's shins; it buried a lying one.
  if (!d.lies) d.entity.root.position.y = d.baseWorldY - meshDeathSinkPx(d.t) * WORLD_Y_PER_LIFT_PIXEL;
  // A toppled body fades in the pose the topple left it in: the mixer would write the living clip back over it.
  if (d.topple === null) {
    advanceMeshClipFades(d.entity, dtSeconds);
    d.entity.mixer.update(dtSeconds);
  }
  reassertHiddenFigures(d.entity.squad);
  if (d.t < MESH_DEATH_SECONDS) return 'fading';

  // No adoption queue here: the entity is removed and disposed in this same call, so its restored meshes are never drawn again.
  endMeshDeathFade(d.swaps);
  d.swaps = [];
  env.scene.remove(d.entity.root);
  disposeMeshUnitEntity(d.entity);
  return 'removed';
}

/** The step `settleMeshDeath` takes: far longer than any authored fall, topple or crossfade, so each
 *  phase of `stepMeshDeath` completes in the one call that enters it. */
const SETTLE_STEP_SECONDS = 10;
/** falling/toppling -> settling -> done is at most three calls; the rest is slack, never a loop bound
 *  anything relies on. */
const SETTLE_STEP_LIMIT = 8;

/**
 * Snapshot S4 (D4): `entity` died BEFORE this renderer's first frame, so there is no death to watch.
 * Returns the same `MeshWreck` a watched death settles into -- the wreck clip's final pose, at ground
 * level, the sim's facing -- or `null` when the body leaves nothing (a GLB with no `wreck` clip, whose
 * live death fades to nothing), in which case the entity is already off the scene.
 *
 * It IS the live death, run to its end in one call: `beginMeshDeath` then `stepMeshDeath` with a step
 * longer than any phase, so the fall/topple/cut-to-wreck choice, the corpse yaw and the finish of the
 * crossfade are the live code's own and cannot drift from it. What it does NOT do is show any of it: no
 * frame is drawn between the phases, and a body with a wreck never enters `fading`, so no material is
 * cloned and no opacity written. It emits nothing (no event, burst, light, sound, decal or smoulder);
 * those belong to `ThreeRenderer.onEvents`, which this never reaches.
 *
 * The caller has instantiated `entity`, set `root.position` (x, ground y, z) and `root.rotation.y`
 * (the facing), and has NOT attached a silhouette (a wreck has none). With no killer the topple falls
 * straight back from the facing (`toppleDirection`), and a GLB with a `fall` clip plays it: both as the
 * live path would for a `debugKill`. The living pose the death starts from is `idle`: which clip the
 * unit was really playing when it died is not in the sim, so a prone sniper that died on overwatch
 * topples here where it would have settled in place live. The wreck pose is the same either way.
 */
export function settleMeshDeath(entity: MeshUnitEntity, entityId: number, env: MeshDeathEnv): MeshWreck | null {
  const pick = pickDeathClips(entityId, new Set(entity.actions.keys()));
  if (!entity.actions.has(pick.wreck)) {
    // No wreck to leave: the live death ends in a fade and a removal (a civilian's `down`-only GLB).
    disposeMeshUnitEntity(entity);
    return null;
  }
  env.scene.add(entity.root);
  // The living pose `beginMeshDeath` reads (its live figure roots, the clip it is "already down" in).
  if (entity.squad) stopSquadPlayers(entity.squad);
  applyMeshClip(entity, 'idle');
  entity.mixer.update(0);
  const d = beginMeshDeath(entity, entityId, null);
  for (let k = 0; k < SETTLE_STEP_LIMIT; k++) {
    const result = stepMeshDeath(d, SETTLE_STEP_SECONDS, env);
    if (result === 'fading') continue;
    return result === 'removed' ? null : result;
  }
  // Unreachable with a wreck clip present; a frame must never throw, so leave nothing and say so.
  console.warn(`mesh-death: settleMeshDeath(${entity.typeId}) did not settle in ${SETTLE_STEP_LIMIT} steps`);
  env.scene.remove(entity.root);
  disposeMeshUnitEntity(entity);
  return null;
}

/** Appends `wreck` to `wrecks`, evicting the OLDEST entry once `max` is
 *  exceeded -- `renderer.ts:1290-1294`'s own `while (this.wrecks.length >
 *  MAX_WRECKS) { const old = this.wrecks.shift(); ... }`, same eviction
 *  order, same reason: unbounded permanent wreckage over a long mission is
 *  the actual hazard, not a cap that occasionally drops the oldest corpse.
 *  An evicted wreck's `root` is removed from `scene` but its geometry and
 *  material are NOT disposed here -- they are the template's own shared
 *  resources (`MeshUnitTemplate`'s doc comment), the identical reasoning
 *  `disposeMeshUnitEntity` already relies on for a living entity's own
 *  teardown. */
export function pushMeshWreck(wrecks: MeshWreck[], wreck: MeshWreck, scene: THREE.Scene, max: number = MAX_MESH_WRECKS): void {
  // GH-1361: a settled corpse never glints (it can lie on explored-but-unseen ground, where the fog pass dims 0.4 before bloom).
  stripSunGlint(wreck.root);
  wrecks.push(wreck);
  while (wrecks.length > max) {
    const old = wrecks.shift();
    if (old) scene.remove(old.root);
  }
}

/** Sticky reveal: once `isExplored` says yes for a wreck's tile, `shown`
 *  latches true and stays true even if `isExplored` later says no again --
 *  `renderer.ts:1200`'s own comment on the identical rule, "Never goes back
 *  to false". Never re-hides an already-shown wreck, and never shows one
 *  whose tile has not been seen at all -- "you never witness a kill you did
 *  not observe, but a burnt-out position you HAVE seen stays on the map
 *  after the fog closes over it" (`renderer.ts:1224-1228`). */
export function updateMeshWrecks(wrecks: readonly MeshWreck[], isExplored: (x: number, y: number) => boolean): void {
  for (const w of wrecks) {
    if (!w.shown && isExplored(w.x, w.y)) {
      w.shown = true;
      w.root.visible = true;
    }
  }
}
