/**
 * GH-1223 slice 1: the renderer's ragdolls -- claims, handoffs, stepping, freezing -- behind ONE door
 * (`ThreeRenderer.ts` is the only file outside this folder that may import it; `tools/physics_fence.mjs`).
 *
 * - **Cap:** `RenderQuality.physics.ragdolls` active FIGURES. Shipped: `high` 12, `medium` 6, `low` 0 (`preset-live.ts`, ON
 *   since 18 Nov 2026). At 0 Rapier is never requested, so `low` never loads the WASM.
 * - **Claim:** a death the caller deems eligible (seen, in view, not in a catch-up) while figures are free under the
 *   cap. Claims are served in (death tick, entity id) order. A figure the rig cannot carry whole (`rigFault`, GH-3108: bones
 *   not in metres, no body, or more than one trunk) is never taken: its death stays the animated one.
 * - **Handoff:** at `deathTick x 50 + HANDOFF_MS` on the sim clock, the caller's death sequence is taken over: the start
 *   pose is sampled from the clips he was drawn in (off the screen only where that had him lower), one world is built for the incident, and the
 *   screen blends into it over `BLEND_MS`.
 * - **Freeze:** when the incident freezes, its last pose stays on the bones and the entity is handed back as a corpse
 *   (`MeshWreck`, through the caller).
 * - **Refusal (GH-3108):** when an incident's guard ends it (`RagdollIncident.broke`: its bodies flew apart), it is drawn no
 *   further: not the step that broke, nor any after. The entity is put back as the screen had it at the handoff and handed back
 *   with its death sequence and the time the ragdolls held it, and the death carries on by its clip, moved on by that time.
 *
 * Presentation only. Nothing here is read by the sim, sent anywhere, or changes an outcome (invariant 4).
 */
import type * as THREE from 'three';
import type { MeshUnitEntity, MeshUnitTemplate } from '../units/mesh-unit';
import { MS_PER_TICK } from '../decal-maths';
import { loadRapier, type Rapier } from './rapier';
import {
  BLEND_MS,
  HANDOFF_MS,
  blendFromScreen,
  buildFigures,
  captureScreenPose,
  drawnFigureRoots,
  groundPatch,
  restoreScreenPose,
  rigFault,
  writePose,
  type HeldPose,
  type RagdollDriver,
  type ScreenPose,
} from './ragdoll-rig';
import { GUARD_CAUSES, POSE_STRIDE, RagdollIncident, type GuardCause, type StaticBox } from './ragdoll-world';

/** One death offered to the system. `handle` is the caller's own record of the death sequence (handed back at the
 *  handoff so the caller can drop it), or null for a death nothing else is animating (the showcase). */
export interface RagdollDeath<H> {
  readonly entityId: number;
  readonly deathTick: number;
  readonly entity: MeshUnitEntity;
  readonly template: MeshUnitTemplate;
  /** The sim's own position (tiles, the ground under it) and yaw: the frame the start pose is sampled in. */
  readonly at: { readonly x: number; readonly y: number; readonly z: number; readonly yaw: number };
  /** World (x, z) unit direction away from the killer. */
  readonly away: readonly [number, number];
  /** The push from the killing weapon's class, m/s; absent = the default (`RAGDOLL_PUSH_DEFAULT`). */
  readonly push?: { readonly horizontalMS: number; readonly upMS: number };
  /** How he was moving over the ground, m/s along world x and z (`walkAtDeath`); absent: he stood. */
  readonly walk?: readonly [number, number];
  readonly handle: H | null;
  /** How he was drawn (`holdPose`), read before the death touched him; absent: as he is at the handoff. */
  readonly held?: HeldPose;
}

export interface RagdollEnv {
  /** The drawn ground's world Y at (x, z) tiles. */
  groundAt(x: number, z: number): number;
  /** Standing footprints near (x, z) tiles, as boxes in world metres. */
  boxesNear(x: number, z: number): StaticBox[];
}

interface Pending<H> {
  readonly death: RagdollDeath<H>;
  readonly tHandoffMs: number;
  readonly figures: number;
}

interface Active<H> {
  readonly entity: MeshUnitEntity;
  readonly handle: H | null;
  readonly inc: RagdollIncident;
  readonly driver: RagdollDriver;
  readonly screen: ScreenPose;
  readonly target: ScreenPose;
  readonly tHandoffMs: number;
  readonly figures: number;
  readonly pose: Float64Array;
}

export interface RagdollUpdate<H> {
  /** Death sequences taken over this frame: the caller stops animating them. */
  readonly taken: H[];
  /** Incidents that froze this frame: their entities, now corpses at rest. */
  readonly settled: { readonly entity: MeshUnitEntity; readonly x: number; readonly z: number }[];
  /** GH-3108: incidents the guard ended this frame. The entity is as the screen had it at the handoff, `heldMs` of sim time ago;
   *  the caller lets its death sequence (`handle`; null for a death nothing else animates) carry on. */
  readonly refused: { readonly entity: MeshUnitEntity; readonly handle: H | null; readonly heldMs: number }[];
}

/**
 * GH-3108: what became of the deaths the ragdolls took, since the renderer was built. The guard ending a ragdoll is a net
 * under a rig or a solve gone wrong, never a way a shipped unit dies: `ended` is 0 for every shipped rig of men who stand or
 * walk (`ragdoll-tally.test.ts`), and anything else is a defect to report. `Renderer.ragdollTally()` hands it out.
 *
 * Not counted: a death offered while the cap is full, one that draws no figure, and one offered before Rapier has loaded.
 * Those were never the ragdolls'. `api.ts` declares the same shape; `ragdoll-tally.test.ts` holds the two equal, both ways.
 */
export interface RagdollTally {
  /** Incidents handed to the physics (at the handoff, not at the claim), and how they ended; the rest are in flight. */
  readonly handed: number;
  /** Frozen and filed as a corpse. `settledAtLimit` of them froze because the 4 s ran out (`MAX_STEPS`), not because every
   *  body had come to rest: most do, still creeping at centimetres a second. */
  readonly settled: number;
  readonly settledAtLimit: number;
  /** Ended by the guard. */
  readonly ended: number;
  /** The guard's endings by unit type, and by the question the body failed. */
  readonly endedByType: Readonly<Record<string, number>>;
  readonly endedBy: Readonly<Record<GuardCause, number>>;
  /** Deaths the claim refused because the rig cannot carry them (`rigFault`), by unit type. Such a unit dies by its clip. */
  readonly unfitByType: Readonly<Record<string, number>>;
}

export class RagdollSystem<H> {
  readonly cap: number;
  private handed = 0;
  private settledCount = 0;
  private settledAtLimit = 0;
  private readonly endedByType = new Map<string, number>();
  private readonly endedBy = new Map<GuardCause, number>();
  private readonly unfitByType = new Map<string, number>();
  private R: Rapier | null = null;
  private failed = false;
  private readonly pending: Pending<H>[] = [];
  private readonly active: Active<H>[] = [];

  /** `fit` says why the rig cannot carry what a root draws, or null: `rigFault`, but for a spec that needs a broken rig let in. */
  constructor(
    cap: number,
    private readonly env: RagdollEnv,
    load: () => Promise<Rapier> = loadRapier,
    private readonly fit: (root: THREE.Object3D) => string | null = rigFault
  ) {
    this.cap = Math.max(0, cap);
    if (this.cap === 0) return;
    load().then(
      (R) => {
        this.R = R;
      },
      (err: unknown) => {
        // No WASM, or it would not compile: every death keeps today's path.
        this.failed = true;
        console.warn('ragdolls: Rapier failed to load; deaths keep the animated fall', err);
      }
    );
  }

  /** Rapier is loaded and the cap is above zero. */
  get ready(): boolean {
    return this.R !== null && !this.failed;
  }

  /** Figures in flight or waiting for their handoff. */
  get figuresInUse(): number {
    let n = 0;
    for (const p of this.pending) n += p.figures;
    for (const a of this.active) n += a.figures;
    return n;
  }

  get incidents(): number {
    return this.pending.length + this.active.length;
  }

  /** Offers a death; true when the system takes it (ready, a rig it can carry, and its figures fit under the cap). */
  claim(death: RagdollDeath<H>): boolean {
    if (!this.ready) return false;
    const figures = drawnFigureRoots(death.entity.root).length;
    if (figures === 0) return false;
    // GH-3108: a figure in centimetres, in unjoined pieces or with no body is not a ragdoll. It dies by its clip, as on `low`.
    // Asked before the cap, so the count of such deaths does not depend on how busy the ragdolls are.
    if (this.fit(death.entity.root) !== null) {
      const type = death.entity.typeId;
      this.unfitByType.set(type, (this.unfitByType.get(type) ?? 0) + 1);
      return false;
    }
    if (this.figuresInUse + figures > this.cap) return false;
    this.pending.push({ death, tHandoffMs: death.deathTick * MS_PER_TICK + HANDOFF_MS, figures });
    this.pending.sort((a, b) => a.death.deathTick - b.death.deathTick || a.death.entityId - b.death.entityId);
    return true;
  }

  /** Hands over every death whose handoff has come, steps every incident to `simMs` (the presentation sim time),
   *  writes their poses, and reports what was taken and what froze. */
  update(simMs: number): RagdollUpdate<H> {
    const taken: H[] = [];
    const settled: { entity: MeshUnitEntity; x: number; z: number }[] = [];
    const refused: { entity: MeshUnitEntity; handle: H | null; heldMs: number }[] = [];
    const R = this.R;
    if (R === null) return { taken, settled, refused };
    while (this.pending.length > 0 && this.pending[0].tHandoffMs <= simMs) {
      const p = this.pending.shift()!;
      this.active.push(this.handOff(R, p));
      this.handed++;
      if (p.death.handle !== null) taken.push(p.death.handle);
    }
    for (let k = this.active.length - 1; k >= 0; k--) {
      const a = this.active[k];
      a.inc.advanceTo(simMs);
      if (a.inc.broke) {
        this.active.splice(k, 1);
        restoreScreenPose(a.screen, a.entity.root);
        this.countEnded(a);
        refused.push({ entity: a.entity, handle: a.handle, heldMs: Math.max(0, simMs - a.tHandoffMs) });
        continue;
      }
      this.draw(a, simMs);
      if (!a.inc.frozen) continue;
      this.active.splice(k, 1);
      this.settledCount++;
      if (a.inc.atLimit) this.settledAtLimit++;
      settled.push({ entity: a.entity, x: a.entity.root.position.x, z: a.entity.root.position.z });
    }
    return { taken, settled, refused };
  }

  /** GH-3108: the count so far (`RagdollTally`). A copy: a caller keeps what it read. */
  tally(): RagdollTally {
    const endedBy = Object.fromEntries(GUARD_CAUSES.map((c) => [c, this.endedBy.get(c) ?? 0])) as Record<GuardCause, number>;
    let ended = 0;
    for (const n of this.endedByType.values()) ended += n;
    return {
      handed: this.handed,
      settled: this.settledCount,
      settledAtLimit: this.settledAtLimit,
      ended,
      endedByType: Object.fromEntries(this.endedByType),
      endedBy,
      unfitByType: Object.fromEntries(this.unfitByType),
    };
  }

  /** Counts a guard's ending, and says so ONCE per unit type: a type whose every death trips the guard is one line, not a flood. */
  private countEnded(a: Active<H>): void {
    const type = a.entity.typeId;
    const n = (this.endedByType.get(type) ?? 0) + 1;
    this.endedByType.set(type, n);
    const by = a.inc.brokeBy;
    if (by !== null) this.endedBy.set(by, (this.endedBy.get(by) ?? 0) + 1);
    if (n > 1) return;
    console.warn(
      `ragdolls: the guard ended a ${type} ragdoll (${by ?? 'no cause read'}, physics step ${a.inc.steps}); the figure falls by its clip. ` +
        'Said once per unit type; Renderer.ragdollTally() counts the rest.'
    );
  }

  /** Frees every world. Returns the entities only this system holds (in flight, or a showcase death still waiting);
   *  a pending death with a handle is still the caller's. */
  dispose(): MeshUnitEntity[] {
    const held = [...this.active.map((a) => a.entity), ...this.pending.filter((p) => p.death.handle === null).map((p) => p.death.entity)];
    for (const a of this.active) a.inc.dispose();
    this.active.length = 0;
    this.pending.length = 0;
    return held;
  }

  private handOff(R: Rapier, p: Pending<H>): Active<H> {
    const d = p.death;
    const screen = d.held?.screen ?? captureScreenPose(d.entity.root);
    const { figures, driver } = buildFigures(d.entity, d.template, d.at, {
      entityId: d.entityId,
      deathTick: d.deathTick,
      away: d.away,
      push: d.push,
      walk: d.walk,
    }, d.held);
    const target = captureScreenPose(d.entity.root);
    const inc = new RagdollIncident(R, {
      t0Ms: p.tHandoffMs,
      figures,
      ground: groundPatch(d.at.x, d.at.z, (x, z) => this.env.groundAt(x, z)),
      boxes: this.env.boxesNear(d.at.x, d.at.z),
    });
    return {
      entity: d.entity,
      handle: d.handle,
      inc,
      driver,
      screen,
      target,
      tHandoffMs: p.tHandoffMs,
      figures: p.figures,
      pose: new Float64Array(inc.bodyCount * POSE_STRIDE),
    };
  }

  /** The sampled pose (every bone), the bodies on it, then the blend from the screen while it lasts. */
  private draw(a: Active<H>, simMs: number): void {
    const t = a.target;
    t.bones.forEach((b: THREE.Bone, i: number) => {
      b.position.copy(t.p[i]);
      b.quaternion.copy(t.q[i]);
      b.scale.copy(t.s[i]);
    });
    a.entity.root.position.copy(t.rootP);
    a.entity.root.rotation.y = t.rootYaw;
    a.entity.root.updateMatrixWorld(true);
    writePose(a.driver, a.inc.poseAt(simMs, a.pose));
    blendFromScreen(a.screen, a.entity.root, (simMs - a.tHandoffMs) / BLEND_MS);
  }
}
