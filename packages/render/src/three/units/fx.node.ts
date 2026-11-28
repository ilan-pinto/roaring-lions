/**
 * GH-943 WebGPU P3 (T11): the NODE twins of the simple FX materials in `fx.ts` and `vfx-mesh-material.ts`: the particle disc and the
 * tracer ribbon (the flat-colour FX mesh is `vfx-mesh-material.node.ts`). Each is an unlit, fog-blind `MeshBasicNodeMaterial` that reads the legacy material's
 * own record and the batch's own attributes; the pipeline state (blend, depth, side) is the legacy material's, copied by adoption
 * (`copyRenderState`). `toneMapped = false` and `fog = false`: the legacy shaders write LINEAR colour straight into the HalfFloat
 * scene target.
 *
 *   particle   `colorNode = aColor (* sparks gain on the hot core)`, `opacityNode = softParticleOps(...).alpha`, discarded outside the disc
 *   tracer     `colorNode = aColor * uHdr`, `opacityNode = aAlpha`
 *
 * **The clocks.** None of these animates on a clock of its own: the batches write the attributes on the FRAME clock, and the twin
 * reads them. A zero-time repaint therefore moves nothing; `fx.node.test.ts` pins that the graph binds no uniform but the legacy
 * record's.
 *
 * **The uniforms stay a record.** `uHdr` (a number, re-read every render) belongs to the legacy
 * material; the twin reads them. The writers hold their legacy material apart (`MuzzleFlashManager.materials`,
 * `ShellBatch`'s local), never through `mesh.material`, which is the twin once adopted.
 *
 * The shared maths arrives as a VALUE (`material-maths.ts`): a value import of `fx.ts` would make the node chunk load the
 * ThreeRenderer chunk. `HDR_GAINS.sparks` is handed in the same way (never re-typed here).
 *
 * ADDON-FREE. TSL arrives injected.
 *
 * Presentation only. Nothing here is read by the sim.
 */
import type * as THREE from 'three';
import type * as WEBGPU from 'three/webgpu';
import { applyTransmittanceBlend } from '../fx-transmittance-blend';
import { tslOps, type N, type Tsl } from '../fog-pass.node';
import type { Ops } from '../fog-ops';
import type { softParticleOps } from './fx';
import type { softParticleFadeOps } from '../soft-depth';

/** `N` plus the comparison the discard tests use. */
export type NX = N & { lessThanEqual(b: N | number): N };

/** The TSL slice the FX twins use: the base `Tsl` plus the attribute reader and the vertex-stage handles (rim-fade, rotor). */
export type FxTsl = Tsl & {
  attribute(name: string, type: string): N;
  varying(n: N): N;
  readonly positionGeometry: N;
  readonly normalLocal: N;
  readonly modelViewMatrix: N;
  mat3(n: N): N;
  normalize(n: N): N;
};

export interface FxTwinDeps<M> {
  readonly W: typeof WEBGPU;
  readonly TSL: FxTsl;
  readonly maths: M;
}

/** The particle maths, INJECTED: `softParticleOps` and `HDR_GAINS.sparks` as a value. */
export interface ParticleMaths {
  readonly softOps: typeof softParticleOps;
  readonly sparksGain: number;
  /** GH-1227 slice 4: the soft-particle DEPTH fade (`soft-depth.ts`; `softOps` above is the disc's feather, a different thing). */
  readonly depthFadeOps: typeof softParticleFadeOps;
}

/** The TSL the particle's depth fade adds (GH-1227 slice 4): the same handles the flipbook twin's fade uses. */
type SoftParticleTsl = FxTsl & {
  texture(value: unknown, uv: N): N;
  Fn(body: () => N): () => N;
  readonly screenUV: N;
  readonly positionView: N;
  readonly cameraNear: N;
  readonly cameraFar: N;
  viewZToOrthographicDepth(viewZ: N, near: N, far: N): N;
};

/** The legacy particle material's soft record (`ParticleInstancer.setSoftDepth`): present only while soft particles are on. */
interface SoftParticleRecord {
  readonly uSoftDepth: { value: unknown };
  readonly uSoftSpan: { value: number };
}

/** The legacy material name of the hot-core sibling (`createParticleMaterial(_, true)`); `fx.node.test.ts` pins it to the legacy spelling. */
export const HOT_PARTICLE_NAME = 'rl-fx-particle-hot';

/** What a test may read back: the bound uniform nodes, by record key. */
export type FxTwinBound = Record<string, N>;

/** `userData` key a twin carries its `FxTwinBound` under (the vitest must `update()` these nodes). */
export const FX_BOUND_KEY = 'rlFxBound';

export const NODE_PARTICLE_NAME = 'rl-node-material-fx-particle';
export const NODE_PARTICLE_HOT_NAME = 'rl-node-material-fx-particle-hot';
export const NODE_TRACER_NAME = 'rl-node-material-fx-tracer';

/** A number uniform that re-reads its legacy record every render (`endFrame`-style writers replace `.value`). */
export function recordNumber(TSL: { uniform(v: unknown): N }, rec: { value: number }): N {
  const n = TSL.uniform(rec.value);
  n.onRenderUpdate(() => {
    n.value = rec.value;
  });
  return n;
}

/** The state every FX twin shares: linear into the HalfFloat target, no fog (the legacy shaders write `gl_FragColor` directly). */
export function finishFxTwin(m: WEBGPU.MeshBasicNodeMaterial, name: string, bound: FxTwinBound): void {
  m.name = name;
  m.fog = false;
  m.toneMapped = false;
  m.userData[FX_BOUND_KEY] = bound;
}

export function createNodeParticleMaterial(deps: FxTwinDeps<ParticleMaths>, legacy: THREE.Material): WEBGPU.MeshBasicNodeMaterial {
  const { W, TSL, maths } = deps;
  const o = tslOps(TSL) as Ops<N>;
  const hotCore = legacy.name === HOT_PARTICLE_NAME;

  const aLocal = TSL.attribute('aLocal', 'vec2');
  const aColor = TSL.attribute('aColor', 'vec3');
  const aAlpha = TSL.attribute('aAlpha', 'float');
  const aSoft = TSL.attribute('aSoft', 'float');
  // GH-1705 A1 review: a smoke puff's seeded shape (`puffShape`, `fx.ts`), the same instance attribute the legacy material reads.
  const aShape = TSL.attribute('aShape', 'vec4') as unknown as { x: N; y: N; z: N; w: N };
  const cov = maths.softOps(
    o,
    { localX: aLocal.x, localY: aLocal.y, alpha: aAlpha, soft: aSoft, shapeC: aShape.x, shapeS: aShape.y, amp2: aShape.z, amp3: aShape.w },
    hotCore
  );

  // GH-1227 slice 4: the depth fade, on the depth-tested NORMAL tier only and only when the legacy record carries `uSoftDepth` (that is,
  // `ParticleInstancer.setSoftDepth` ran, which only `quality.softParticles` does). The hot core pins its alpha to 1 and the above tiers
  // draw with the depth test off, so neither fades even when handed a record that has the uniforms. Otherwise none of this is built and
  // the graph is the shipped one, node for node (`fx-soft.node.test.ts` pins the four default programs by hash). It multiplies the
  // OPACITY only; `colorNode` below is untouched. The depth is the INJECTED texture in the record, never this pass's own attachment.
  const rec = (legacy as Partial<HasUniforms>).uniforms;
  const softRec = !hotCore && legacy.depthTest && rec?.uSoftDepth !== undefined ? (rec as unknown as SoftParticleRecord) : null;
  let alpha = cov.alpha;
  if (softRec !== null) {
    const ST = TSL as SoftParticleTsl;
    const depth = ST.texture(softRec.uSoftDepth.value, ST.screenUV);
    const fragDepth = ST.viewZToOrthographicDepth(ST.positionView.z, ST.cameraNear, ST.cameraFar);
    const span = recordNumber(TSL, softRec.uSoftSpan);
    const size = TSL.varying(TSL.attribute('aSize', 'float'));
    // The depth tap is a STATEMENT in uniform control flow (`.toVar()` inside a `Fn`), ahead of the disc's discard.
    alpha = ST.Fn(() => (cov.alpha as NX).mul(maths.depthFadeOps(o, depth.toVar(), fragDepth, span, size)))();
  }

  const m = new W.MeshBasicNodeMaterial();
  // GH-1705 A1: the legacy material's blend, from the one shared helper: the alpha writes transmittance.
  applyTransmittanceBlend(m, 'translucent', W);
  m.colorNode = (hotCore ? aColor.mul(maths.sparksGain) : aColor) as never;
  m.opacityNode = alpha as never;
  // The hard circle cutout: the fragment is discarded outside the unit disc.
  m.maskNode = (cov.r2 as NX).lessThanEqual(1) as never;
  finishFxTwin(m, hotCore ? NODE_PARTICLE_HOT_NAME : NODE_PARTICLE_NAME, {});
  return m;
}

/** A legacy material, structurally: the uniform record it owns (the twin never names the legacy class). */
export interface HasUniforms extends THREE.Material {
  readonly uniforms: Record<string, { value: unknown }>;
}

/** The legacy record the tracer reads. */
export interface TracerUniformRecord {
  readonly uHdr: { value: number };
}

export function createNodeTracerMaterial(deps: FxTwinDeps<null>, legacy: HasUniforms): WEBGPU.MeshBasicNodeMaterial {
  const { W, TSL } = deps;
  const uHdr = recordNumber(TSL, (legacy.uniforms as unknown as TracerUniformRecord).uHdr);
  const aColor = TSL.attribute('aColor', 'vec3');
  const aAlpha = TSL.attribute('aAlpha', 'float');
  const m = new W.MeshBasicNodeMaterial();
  // GH-1705 A1: the legacy material's blend, from the one shared helper: the alpha writes transmittance.
  applyTransmittanceBlend(m, 'translucent', W);
  m.colorNode = aColor.mul(uHdr) as never;
  m.opacityNode = aAlpha as never;
  finishFxTwin(m, NODE_TRACER_NAME, { uHdr });
  return m;
}
