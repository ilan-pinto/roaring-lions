/**
 * GH-943 WebGPU P3 (T3): the running gear (`running-gear-material.ts`) as terms of the node unit twin (`unit-material.node.ts`),
 * segment `rl-running-gear-1`. Two terms, one slot each:
 *  - POSITION and NORMAL: a vertex tagged `_rl_wheel = k` turns about wheel `k`'s axle, in the exact `p + (R d - d)` form
 *    (`rgVertexOps`, so the rest rotation returns `p` bit for bit), and its local normal turns with it (`rgNormalOps`), written
 *    into three's own `normalLocal` in the vertex stage (the legacy splice turns `objectNormal`), so the view normal, a normal map
 *    and the lighting follow three's own path from it;
 *  - COLOUR: the tread bars right after the map (`rgPhaseOps`, then `rgBarOps` with the phase's `fwidth` computed here).
 *
 * **One twin for every vehicle of a template.** Legacy cuts a clone per vehicle because a standard material's hook uniforms are only
 * re-uploaded on a program change. On node, `uRgRot`, `uRgAxle`, `uRgTrack` and `uRgPitchInv` are OBJECT-scoped uniforms
 * (`onObjectUpdate`): each draw reads the uniform objects of ITS OWN legacy clone (`runningGearUniformsOf(legacyMaterialOf(mesh))`),
 * the very objects `writeRunningGearUniforms` writes every frame, so no call site changes and no program is cut per vehicle.
 *
 * The shadow and an override pass keep the rest pose: the composer owns that (`castShadowPositionNode`, the builder guard).
 *
 * Imports TYPES of the legacy files only: the maths arrives as values (`RunningGearMaths`).
 *
 * Presentation only. Nothing here is read by the sim.
 */
import type { rgBarOps, rgNormalOps, rgPhaseOps, rgVertexOps } from './running-gear';
import type { runningGearInstancedUniformsOf, runningGearUniformsOf, RunningGearUniforms } from './running-gear-material';
import type { UN, UnitTerm, UnitTermContext } from './unit-material.node';
import type { Material } from 'three';
import { SUN_GLINT_SEGMENT, UNIT_SEGMENTS_WITHOUT_NODE_TERM } from '../material-names';

/**
 * GH-1361 slice 1: `running-gear-material.ts` now also carries the sun glint across its clone (`carrySunGlint`), so a moving glass or
 * gunmetal part's program key reads `...|rl-running-gear-1|rl-sun-glint`. The node twin composes the running gear exactly as before and
 * the glint segment has NO node term (`UNIT_SEGMENTS_WITHOUT_NODE_TERM`): a node clone draws without it and the census names it
 * (`rl-unit: rl-sun-glint`). This is the decision, as code: porting the glint means removing the segment from that set, which turns the
 * check below (and `running-gear.node.test.ts`) red until this file composes it.
 */
export const GLINT_SEGMENT_HAS_NO_NODE_TERM: boolean = UNIT_SEGMENTS_WITHOUT_NODE_TERM.has(SUN_GLINT_SEGMENT);

/** The running gear's shared maths, injected (`MATERIAL_MATHS.unit.rg`). */
export interface RunningGearMaths {
  readonly rgVertexOps: typeof rgVertexOps;
  readonly rgNormalOps: typeof rgNormalOps;
  readonly rgPhaseOps: typeof rgPhaseOps;
  readonly rgBarOps: typeof rgBarOps;
  readonly uniformsOf: typeof runningGearUniformsOf;
  /** The instanced clone's uniforms (`rl-running-gear-i1`). */
  readonly instancedUniformsOf: typeof runningGearInstancedUniformsOf;
  /** `RG_TRACK_TEXEL`, `RG_MATRIX_TEXEL`: where the tread and the instance matrix's 3x3 sit in a state row. */
  readonly trackTexel: number;
  readonly matrixTexel: number;
  /** `RG_MAX_WHEELS`: the uniform arrays' length. */
  readonly maxWheels: number;
  /** `RG_WHEEL_GEOMETRY_ATTR`, `RG_TRACK_GEOMETRY_ATTR`. */
  readonly wheelAttribute: string;
  readonly trackAttribute: string;
}

export const RUNNING_GEAR_SEGMENT = 'rl-running-gear-1';
/** GH-2099 follow-up: the INSTANCED running gear (`runningGearInstancedMaterial`), a separate program: its numbers come from a state table row. */
export const RUNNING_GEAR_INSTANCED_SEGMENT = 'rl-running-gear-i1';

export function runningGearTerms(maths: RunningGearMaths): readonly UnitTerm[] {
  const of = (l: Material): RunningGearUniforms | undefined => maths.uniformsOf(l);
  return [
    {
      segment: RUNNING_GEAR_SEGMENT,
      // Position and normal.
      apply(ctx: UnitTermContext): void {
        const { T, o, W } = ctx;
        const rest = Array.from({ length: maths.maxWheels }, () => new W.Vector4(1, 0, 1, 0));
        const zero = Array.from({ length: maths.maxWheels }, () => new W.Vector4(0, 0, 0, 0));
        const rot = ctx.objectArray((l) => of(l)?.uRgRot.value, rest, 'vec4', 'uRgRot');
        const axle = ctx.objectArray((l) => of(l)?.uRgAxle.value, zero, 'vec4', 'uRgAxle');
        const wheel = T.attribute(maths.wheelAttribute, 'float');
        // `int(_rl_wheel + 0.5) - 1`, clamped to a valid index (a vertex off every wheel reads wheel 0 and is not moved).
        const k = T.max(T.int(wheel.add(0.5)).sub(1), T.int(0)).toVar('rlRgWheel');
        const R = rot.element(k).toVar('rlRgRot');
        const A = axle.element(k).toVar('rlRgAxle');
        const r4 = [R.x, R.y, R.z, R.w] as const;
        const p = ctx.position;
        const n = ctx.normal;
        const moved = maths.rgVertexOps(o, [p.x, p.y, p.z], [A.x, A.y, A.z], r4, wheel);
        const turned = maths.rgNormalOps(o, [n.x, n.y, n.z], r4, wheel);
        ctx.position = T.vec3(moved[0], moved[1], moved[2]);
        ctx.normal = T.vec3(turned[0], turned[1], turned[2]);
      },
    },
    {
      segment: RUNNING_GEAR_SEGMENT,
      // The tread, on the colour after the map.
      apply(ctx: UnitTermContext): void {
        const { T, o, W } = ctx;
        const track = ctx.objectUniform((l) => of(l)?.uRgTrack.value, new W.Vector4(0, 0, 0, 0), 'uRgTrack');
        const pitchInv = ctx.objectUniform((l) => of(l)?.uRgPitchInv.value, new W.Vector2(0, 0), 'uRgPitchInv');
        const loop = T.attribute(maths.trackAttribute, 'float');
        const side = T.positionGeometry.z;
        const phase = T.float(maths.rgPhaseOps(o, loop, side, [pitchInv.x, pitchInv.y], [track.x, track.y])).toVar('rlRgPhase');
        const factor = maths.rgBarOps(o, phase, T.fwidth(phase), loop, track.z);
        const c = ctx.color;
        ctx.color = T.vec4(c.xyz.mul(factor), c.w).toVar('rlUnitColorTread');
      },
    },
  ];
}

/**
 * GH-2099 follow-up: the running gear of a MOVING hull drawn as one instance of an `InstancedMesh` (`rl-running-gear-i1`). The numbers a
 * clone's uniforms carried come from ONE ROW of the shared state texture (`vehicle-instances.ts`, `GearStateTable`), fetched by
 * `uRgRowBase + instanceIndex`: the wheel rotations, the tread, and the 3x3 of the instance's world matrix. Two things differ from the
 * per-clone terms above, both because three applies the INSTANCE MATRIX to `positionLocal` (and the inverse-transpose to `normalLocal`)
 * BEFORE a material's `positionNode` runs (`NodeMaterial.setupPosition`):
 *  - the wheel is turned about its axle on the raw ATTRIBUTE position (`positionGeometry`), and only the DISPLACEMENT (`p' - p`, exactly 0
 *    for a vertex off every wheel and at the rest rotation) is carried through the instance's own 3x3 and added to the instanced position;
 *  - a wheel vertex's normal is turned on the raw attribute normal and carried through the same 3x3, normalised; every other vertex keeps
 *    the instanced normal three computed.
 * The axle centres and 1 / pitch are per-OBJECT uniforms of the set's own legacy clone (a set is one geometry, so one type).
 */
export function runningGearInstancedTerms(maths: RunningGearMaths): readonly UnitTerm[] {
  const of = (l: Material): ReturnType<typeof runningGearInstancedUniformsOf> => maths.instancedUniformsOf(l);
  // The tread texel of this draw's row, made by the vertex term and read by the colour term (one row base uniform, one fetch). Keyed on
  // the twin's own build context, not held in a variable of this closure: a table that is reused for a second twin, or two builds that
  // interleave, must never hand one twin's varying to another (GH-2182).
  const trackStates = new WeakMap<UnitTermContext, UN>();
  return [
    {
      segment: RUNNING_GEAR_INSTANCED_SEGMENT,
      apply(ctx: UnitTermContext): void {
        const { T, o, W } = ctx;
        const state = of(ctx.legacy)?.uRgState.value;
        if (state === null || state === undefined) throw new Error('running-gear (instanced): the clone has no state table to read');
        const fetch = (x: number | UN, row: UN): UN => T.textureLoad(state, T.ivec2(x, row));
        const zero = Array.from({ length: maths.maxWheels }, () => new W.Vector4(0, 0, 0, 0));
        const axle = ctx.objectArray((l) => of(l)?.uRgAxle.value, zero, 'vec4', 'uRgAxle');
        const rowBase = ctx.objectUniform((l) => of(l)?.uRgRowBase.value, 0, 'uRgRowBase');
        const row = T.int(T.int(rowBase).add(T.int(T.instanceIndex))).toVar('rlRgRow');
        const wheel = T.attribute(maths.wheelAttribute, 'float');
        const k = T.max(T.int(wheel.add(0.5)).sub(1), T.int(0)).toVar('rlRgWheel');
        const R = fetch(k, row).toVar('rlRgRot');
        const A = axle.element(k).toVar('rlRgAxle');
        trackStates.set(ctx, T.vec3(fetch(maths.trackTexel, row).xyz).toVarying('vRgTrackState'));
        const r4 = [R.x, R.y, R.z, R.w] as const;
        const pg = T.positionGeometry;
        const ng = T.normalGeometry;
        const moved = maths.rgVertexOps(o, [pg.x, pg.y, pg.z], [A.x, A.y, A.z], r4, wheel);
        const turned = maths.rgNormalOps(o, [ng.x, ng.y, ng.z], r4, wheel);
        // The instance's 3x3, a column a texel (`vec3`s: c0 * x + c1 * y + c2 * z is `M * v`).
        const c0 = T.vec3(fetch(maths.matrixTexel, row).xyz);
        const c1 = T.vec3(fetch(maths.matrixTexel + 1, row).xyz);
        const c2 = T.vec3(fetch(maths.matrixTexel + 2, row).xyz);
        const carry = (v: readonly [unknown, unknown, unknown]): UN => T.vec3(c0.mul(v[0] as never).add(c1.mul(v[1] as never)).add(c2.mul(v[2] as never)));
        const dx = o.sub(moved[0], pg.x);
        const dy = o.sub(moved[1], pg.y);
        const dz = o.sub(moved[2], pg.z);
        ctx.position = T.vec3(ctx.position.add(carry([dx, dy, dz])));
        // A wheel vertex's normal; the instanced normal otherwise.
        const onWheel = o.step(o.lit(0.5), wheel);
        const wheelNormal = T.normalize(carry(turned));
        ctx.normal = T.vec3(o.mix(ctx.normal.x, wheelNormal.x, onWheel), o.mix(ctx.normal.y, wheelNormal.y, onWheel), o.mix(ctx.normal.z, wheelNormal.z, onWheel));
      },
    },
    {
      segment: RUNNING_GEAR_INSTANCED_SEGMENT,
      // The tread, on the colour after the map: `uRgTrack` is the row's tread texel, passed from the vertex stage.
      apply(ctx: UnitTermContext): void {
        const { T, o, W } = ctx;
        const track = trackStates.get(ctx);
        if (track === undefined) throw new Error('running-gear (instanced): the colour term ran before the vertex term made the tread varying');
        const pitchInv = ctx.objectUniform((l) => of(l)?.uRgPitchInv.value, new W.Vector2(0, 0), 'uRgPitchInv');
        const loop = T.attribute(maths.trackAttribute, 'float');
        const side = T.positionGeometry.z;
        const phase = T.float(maths.rgPhaseOps(o, loop, side, [pitchInv.x, pitchInv.y], [track.x, track.y])).toVar('rlRgPhase');
        const factor = maths.rgBarOps(o, phase, T.fwidth(phase), loop, track.z);
        const c = ctx.color;
        ctx.color = T.vec4(c.xyz.mul(factor), c.w).toVar('rlUnitColorTread');
      },
    },
  ];
}
