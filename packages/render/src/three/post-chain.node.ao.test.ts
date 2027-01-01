/**
 * @vitest-environment jsdom
 *
 * GH-943 P1 (T7) gates: the node AO. Each has a one-line falsification, run by hand and listed in the commit message.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as THREE from 'three';
import {
  createNodeAoStage,
  createNodePostChain,
  withAoOccludersOnly,
  NODE_AO_PREPASS_NAME,
  type NodeAoDeps,
} from './post-chain.node';
import { seededAoNoiseTexture } from './ao-occluder';
import { MATERIAL_MATHS } from './material-maths';
import { GroundMaterial } from './terrain/mesh';
import { createNodeGroundMaterial } from './terrain/mesh.node';
import { createOrthoAwareGtao } from './gtao-ortho.node';
import { AO_MATHS, OUTPUT_MATHS } from './output-maths';
import { QUALITY_PRESETS } from '../quality';

async function aoDeps(): Promise<NodeAoDeps> {
  const W = await import('three/webgpu');
  const TSL = await import('three/tsl');
  const gtaoModule = await import('three/addons/tsl/display/GTAONode.js');
  const ao = createOrthoAwareGtao({ TSL, GTAONode: gtaoModule.default as never });
  const { denoise } = await import('three/addons/tsl/display/DenoiseNode.js');
  return { W, TSL, ao: ao as never, denoise: denoise as never, maths: AO_MATHS };
}

/** A scene pass that offers a depth and nothing else: the composite reads it to scale the AO up (GH-3437). */
function depthOnly(TSL: NodeAoDeps['TSL']) {
  const depth = TSL.texture(new THREE.DepthTexture(1, 1));
  return { getTextureNode: () => depth } as never;
}

/** A scene with one of each kind of thing the AO must and must not see. */
function world() {
  const geo = (normal: boolean): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    if (normal) g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(9), 3));
    return g;
  };
  const scene = new THREE.Scene();
  const terrain = new THREE.Mesh(geo(true), new THREE.MeshBasicMaterial());
  const backdrop = new THREE.Mesh(geo(true), new THREE.MeshBasicMaterial());
  backdrop.userData.rlAoExempt = true;
  const smoke = new THREE.Mesh(geo(true), new THREE.MeshBasicMaterial({ transparent: true }));
  const rain = new THREE.Mesh(geo(false), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }));
  const outline = new THREE.Mesh(geo(false), new THREE.MeshBasicMaterial());
  const sun = new THREE.DirectionalLight();
  sun.castShadow = true;
  scene.add(terrain, backdrop, smoke, rain, outline, sun);
  return { scene, terrain, backdrop, smoke, rain, outline, sun };
}

afterEach(() => vi.restoreAllMocks());

const ctxFor = async (deps: NodeAoDeps, scene: THREE.Scene, aoScale?: number) => ({
  input: deps.TSL.vec4(0.5, 0.5, 0.5, 1) as never,
  scenePass: depthOnly(deps.TSL),
  TSL: deps.TSL,
  scene,
  camera: new THREE.OrthographicCamera(),
  quality: { ao: true, smaa: true, bloom: 'quarter' as const, ...(aoScale === undefined ? {} : { aoScale }) },
});

describe('withAoOccludersOnly: the AO-exempt filter', () => {
  it('hides the backdrop, smoke, rain and the normal-less hull for the draw only, and freezes the sun shadow', () => {
    const w = world();
    let seen: Record<string, boolean> = {};
    withAoOccludersOnly(w.scene, AO_MATHS.isOccluder, () => {
      seen = { terrain: w.terrain.visible, backdrop: w.backdrop.visible, smoke: w.smoke.visible, rain: w.rain.visible, outline: w.outline.visible };
      expect(w.sun.shadow.autoUpdate).toBe(false);
    });
    // Falsify: make `isAoOccluder` return true (or drop the `hidden.push`) in `withAoOccludersOnly`: the backdrop, smoke and rain read true.
    expect(seen).toEqual({ terrain: true, backdrop: false, smoke: false, rain: false, outline: false });
    expect(w.backdrop.visible && w.smoke.visible && w.rain.visible && w.outline.visible).toBe(true);
    expect(w.sun.shadow.autoUpdate).toBe(true);
  });

  // GH-1225 slice 2: with no node mask on offer (no `cutAoFor`; GH-1248's swap is pinned in `post-chain.node.ao-cut.test.ts`) a
  // mesh carrying the legacy cut mask is left out, and a mesh with no mask is drawn as before. Falsify: drop `cutAo ||` from `withAoOccludersOnly` and `cut` reads true.
  it('leaves a mesh carrying the legacy cut mask out of the G-buffer, and the terrain in', () => {
    const w = world();
    const cut = new THREE.Mesh(w.terrain.geometry, new THREE.MeshStandardMaterial());
    cut.userData.rlCutAo = new THREE.MeshNormalMaterial();
    w.scene.add(cut);
    let seen: boolean[] = [];
    withAoOccludersOnly(w.scene, AO_MATHS.isOccluder, () => {
      seen = [w.terrain.visible, cut.visible];
    });
    expect(seen).toEqual([true, false]);
    expect(cut.visible).toBe(true);
  });

  it('restores on a throw, and leaves an object that was already hidden hidden', () => {
    const w = world();
    w.smoke.visible = false;
    expect(() =>
      withAoOccludersOnly(w.scene, AO_MATHS.isOccluder, () => {
        throw new Error('shader compile');
      })
    ).toThrow('shader compile');
    expect(w.backdrop.visible).toBe(true);
    expect(w.smoke.visible).toBe(false);
    expect(w.sun.shadow.autoUpdate).toBe(true);
  });

  // GH-3437: the stand-ins are asked for while meshes are already hidden, so a throw there restores too.
  it('restores what it had hidden and swapped when a stand-in throws part way through the scene', () => {
    const w = world();
    const cut = new THREE.Mesh(w.terrain.geometry, new THREE.MeshBasicMaterial());
    cut.userData.rlCutAo = true;
    w.scene.add(cut);
    const own = w.terrain.material;
    const stand = new THREE.MeshBasicMaterial();
    expect(() =>
      withAoOccludersOnly(
        w.scene,
        AO_MATHS.isOccluder,
        () => undefined,
        () => {
          throw new Error('mask material');
        },
        () => stand
      )
    ).toThrow('mask material');
    expect(w.backdrop.visible).toBe(true);
    expect(w.smoke.visible).toBe(true);
    expect(w.terrain.material).toBe(own);
    expect(w.sun.shadow.autoUpdate).toBe(true);
  });
});

describe('the node AO stage', () => {
  it('draws through the filter: the pre-pass sees only occluders, and is skipped when the AO contributes nothing', async () => {
    const deps = await aoDeps();
    const w = world();
    const stage = createNodeAoStage(deps);
    stage.factory(await ctxFor(deps, w.scene));
    const parts = stage.parts();
    if (!parts) throw new Error('no parts');
    const seen: boolean[][] = [];
    // The base `PassNode.updateBefore` renders; here it records what was visible when it would have.
    const spy = vi.spyOn(deps.W.PassNode.prototype, 'updateBefore').mockImplementation(() => {
      seen.push([w.terrain.visible, w.backdrop.visible, w.smoke.visible, w.rain.visible]);
      return undefined;
    });
    const frame = {} as never;
    parts.prePass.updateBefore(frame);
    // Falsify: call `super.updateBefore(frame)` directly in `AoPrePass.updateBefore`, without the wrapper: the second row is all true.
    expect(seen).toEqual([[true, false, false, false]]);
    stage.control.setEnabled(false);
    parts.prePass.updateBefore(frame);
    stage.control.setEnabled(true);
    stage.control.setBlend(0);
    parts.prePass.updateBefore(frame);
    // Falsify: make `prePass.gate` return true. The count is 3, not 1.
    expect(spy).toHaveBeenCalledTimes(1);
    stage.control.setBlend(1);
    parts.prePass.updateBefore(frame);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(w.backdrop.visible).toBe(true);
  });

  it('mirrors WorldGTAOPass: radius, scale, thickness, falloff, denoise phis, the pre-pass at aoScale, temporal off', async () => {
    const deps = await aoDeps();
    const stage = createNodeAoStage(deps);
    stage.factory(await ctxFor(deps, new THREE.Scene(), QUALITY_PRESETS.high.aoScale));
    const p = stage.parts();
    if (!p) throw new Error('no parts');
    // Falsify: change AO_RADIUS_TILES, AO_SCALE or the 0.25 in quality.ts; each reads red here.
    expect(QUALITY_PRESETS.high.aoScale).toBe(0.25);
    expect(p.gtao.radius.value).toBe(0.6);
    expect(p.gtao.scale.value).toBe(1.2);
    expect(p.gtao.thickness.value).toBe(1);
    expect(p.gtao.distanceExponent.value).toBe(1);
    expect(p.gtao.distanceFallOff.value).toBe(1);
    expect(p.gtao.useTemporalFiltering).toBe(false);
    expect(p.gtao.resolutionScale).toBe(0.25);
    expect(p.prePass.getResolutionScale()).toBe(0.25);
    expect(p.prePass.name).toBe(NODE_AO_PREPASS_NAME);
    expect(p.prePass.transparent).toBe(false);
    expect(p.prePass.overrideMaterial).not.toBeNull();
    expect([p.denoise.lumaPhi.value, p.denoise.depthPhi.value, p.denoise.normalPhi.value, p.denoise.radius.value]).toEqual([10, 2, 3, 8]);
    // Without an `aoScale` (medium and low never reach here) it falls to the shared constant, 0.5.
    const other = createNodeAoStage(deps);
    other.factory(await ctxFor(deps, new THREE.Scene()));
    expect(other.parts()?.gtao.resolutionScale).toBe(0.5);
  });

  it('is slotted between fog and bloom in the chain, and a quality without ao has no AO stage', async () => {
    const deps = await aoDeps();
    const stage = createNodeAoStage(deps);
    const W = deps.W;
    const { smaa } = await import('three/addons/tsl/display/SMAANode.js');
    const chain = createNodePostChain(
      { W, TSL: deps.TSL, smaa: smaa as never, outputMaths: OUTPUT_MATHS },
      {} as never,
      new THREE.Scene(),
      new THREE.OrthographicCamera(),
      QUALITY_PRESETS.high,
      { fog: (c) => ({ node: c.input }), ao: stage.factory, bloom: (c) => ({ node: c.input }) }
    );
    expect(chain.passNames).toEqual(['RenderPass', 'FogOfWarPass', 'GTAOPass', 'QuarterBloomPass', 'OutputPass', 'SMAAPass']);
    chain.dispose();
    const medium = createNodePostChain(
      { W, TSL: deps.TSL, smaa: smaa as never, outputMaths: OUTPUT_MATHS },
      {} as never,
      new THREE.Scene(),
      new THREE.OrthographicCamera(),
      QUALITY_PRESETS.medium,
      { fog: null, ao: stage.factory, bloom: null }
    );
    expect(medium.passNames).not.toContain('GTAOPass');
    medium.dispose();
  });

  it('the control zeroes the blend uniform: off and a zero fade both read 0, on restores the weight', async () => {
    const deps = await aoDeps();
    const stage = createNodeAoStage(deps);
    const c = stage.control;
    c.setBlend(0.4);
    expect([c.blend, c.enabled]).toEqual([0.4, true]);
    expect(stage.blendUniform.value).toBe(0.4);
    c.setEnabled(false);
    // Falsify: drop `blendUniform.value = ...` from `push`; the layer then moves nothing and this reads 0.4.
    expect(stage.blendUniform.value).toBe(0);
    expect(c.enabled).toBe(false);
    expect(c.blend).toBe(0.4);
    c.setEnabled(true);
    c.setBlend(0);
    expect(stage.blendUniform.value).toBe(0);
    c.setBlend(1);
    expect(stage.blendUniform.value).toBe(1);
  });
});

/**
 * GH-1705 A1 and GH-3437: the node composite's ARITHMETIC, evaluated on the stage's own output graph. A small interpreter walks the
 * node kinds the stage builds; the GPU's half is replaced by chosen values: the full-size denoise (the plain read) by one number, and
 * the four textures the upsample samples (the frame's depth, and at low size the AO's depth, normal and denoised AO) by a 4 x 4
 * grid. Any node kind or texture outside that set throws, so a graph this cannot read fails loudly instead of passing.
 *
 * Falsify (run red, then put back): weight the mix by `blendUniform` alone instead of `blendUniform * input.a` (the alpha rows go
 * red); write `input.a` as the output alpha instead of 1 (the alpha-1 row goes red).
 */
describe('the node AO composite: rgb * mix(1, ao, blend * a), alpha 1 (GH-1705 A1)', () => {
  type V = number[];
  interface Tap {
    readonly depth: number;
    readonly normal: readonly [number, number, number];
    readonly ao: number;
  }
  interface Scene {
    readonly plain: number;
    readonly pixelDepth: number;
    readonly uv: readonly [number, number];
    readonly tap: (i: number, j: number) => Tap;
    readonly camera: THREE.Camera;
  }
  const LOW = 4;
  /** A frustum 4 wide, 4 high and 10 deep: a low texel is 1 of the world, the tolerance 0.2 of depth. */
  const ortho = (): THREE.Camera => new THREE.OrthographicCamera(-2, 2, 2, -2, 0, 10);
  const flat: Tap = { depth: 0.4, normal: [0, 0, 1], ao: 0.9 };

  function evaluator(scene: Scene, denoise: unknown, textures: Map<unknown, (i: number, j: number) => V>) {
    const evaluate = (node: unknown): V => {
      const n = node as Record<string, never> & { constructor: { name: string } };
      const any = n as unknown as Record<string, unknown>;
      if (node === denoise) return [scene.plain, scene.plain, scene.plain, scene.plain];
      const at = (v: V, c: string): number => (v.length === 1 ? v[0]! : v['xyzwrgba'.indexOf(c) % 4]!);
      const zip = (vs: V[], f: (...x: number[]) => number): V => {
        const len = Math.max(...vs.map((v) => v.length));
        return Array.from({ length: len }, (_, i) => f(...vs.map((v) => (v.length === 1 ? v[0]! : v[i]!))));
      };
      if (any['isTextureNode'] === true) {
        let base = any as { referenceNode?: unknown };
        while (base.referenceNode) base = base.referenceNode as { referenceNode?: unknown };
        const read = textures.get(base);
        if (!read) throw new Error('the composite samples a texture this test does not supply');
        const uv = any['uvNode'] ? evaluate(any['uvNode']) : [...scene.uv];
        const texel = (u: number): number => Math.min(LOW - 1, Math.max(0, Math.floor(u * LOW)));
        return read(texel(uv[0]!), texel(uv[1]!));
      }
      switch (n.constructor.name) {
        case 'VarNode':
          return evaluate(any['node']);
        case 'ConvertNode': {
          const v = evaluate(any['node']);
          const want = { float: 1, vec2: 2, vec3: 3, vec4: 4 }[any['convertTo'] as string];
          if (want === undefined) throw new Error(`the composite evaluator does not convert to ${String(any['convertTo'])}`);
          return v.length === 1 ? Array<number>(want).fill(v[0]!) : v.slice(0, want);
        }
        case 'JoinNode':
          return (any['nodes'] as unknown[]).flatMap(evaluate);
        case 'SplitNode': {
          const v = evaluate(any['node']);
          return [...(any['components'] as string)].map((c) => at(v, c));
        }
        case 'AttributeNode':
          expect(any['_attributeName']).toBe('uv');
          return [...scene.uv];
        case 'ConstNode':
        case 'UniformNode': {
          if (any['updateType'] !== 'none') (any['update'] as (f: unknown) => void).call(node, {});
          const value = any['value'] as number | { toArray(): number[] };
          return typeof value === 'number' ? [value] : value.toArray();
        }
        case 'ConditionalNode':
          return evaluate(any['condNode'])[0] ? evaluate(any['ifNode']) : evaluate(any['elseNode']);
        case 'OperatorNode': {
          const ops: Record<string, (a: number, b: number) => number> = {
            '+': (a, b) => a + b,
            '-': (a, b) => a - b,
            '*': (a, b) => a * b,
            '/': (a, b) => a / b,
            '<': (a, b) => (a < b ? 1 : 0),
          };
          const op = ops[any['op'] as string];
          if (!op) throw new Error(`the composite evaluator does not read the operator ${String(any['op'])}`);
          return zip([evaluate(any['aNode']), evaluate(any['bNode'])], op);
        }
        case 'MathNode': {
          const args = [any['aNode'], any['bNode'], any['cNode']].filter(Boolean).map(evaluate);
          const method = any['method'] as string;
          if (method === 'dot') return [args[0]!.reduce((sum, a, i) => sum + a * args[1]![i]!, 0)];
          const math: Record<string, (...x: number[]) => number> = {
            mix: (a, b, t) => a! + (b! - a!) * t!,
            clamp: (x, lo, hi) => Math.min(hi!, Math.max(lo!, x!)),
            abs: (a) => Math.abs(a!),
            min: (a, b) => Math.min(a!, b!),
            max: (a, b) => Math.max(a!, b!),
            floor: (a) => Math.floor(a!),
          };
          const fn = math[method];
          if (!fn) throw new Error(`the composite evaluator does not read ${method}`);
          return zip(args, fn);
        }
        default:
          throw new Error(`the composite evaluator does not read a ${n.constructor.name}`);
      }
    };
    return evaluate;
  }

  async function run(scene: Scene, rgb = 1, a = 1, blend = 1): Promise<V> {
    const deps = await aoDeps();
    const { TSL } = deps;
    const stage = createNodeAoStage(deps);
    const input = TSL.vec4(TSL.uniform(rgb), TSL.uniform(rgb), TSL.uniform(rgb), TSL.uniform(a));
    const sceneDepth = TSL.texture(new THREE.DepthTexture(1, 1));
    const node = stage.factory({
      input: input as never,
      scenePass: { getTextureNode: () => sceneDepth } as never,
      TSL,
      scene: new THREE.Scene(),
      camera: scene.camera,
      quality: { ao: true, smaa: true, bloom: 'quarter' as const },
    }).node;
    stage.control.setBlend(blend);
    const parts = stage.parts();
    if (!parts) throw new Error('no parts');
    parts.prePass.renderTarget.setSize(LOW, LOW);
    const textures = new Map<unknown, (i: number, j: number) => V>([
      [sceneDepth, () => [scene.pixelDepth]],
      [parts.prePass.getTextureNode('depth'), (i, j) => [scene.tap(i, j).depth]],
      [parts.prePass.getTextureNode('output'), (i, j) => [...scene.tap(i, j).normal, 1]],
      [parts.low, (i, j) => Array<number>(4).fill(scene.tap(i, j).ao)],
    ]);
    return evaluator(scene, parts.denoise, textures)(node);
  }

  /** Every tap on the pixel's own surface: the composite takes the plain read. */
  const even = (plain: number): Scene => ({ plain, pixelDepth: 0.4, uv: [0.5, 0.5], tap: () => flat, camera: ortho() });
  /** The AO term itself: white, opaque, the layer full. */
  const term = async (scene: Scene): Promise<number> => (await run(scene))[0]!;

  it('an opaque pixel (a = 1) takes the whole AO, as the legacy multiply always did', async () => {
    const out = await run(even(0.5), 0.5, 1, 1);
    out.slice(0, 3).forEach((c) => expect(c).toBeCloseTo(0.25, 12));
  });

  it('the alpha is the weight: a pixel the FX hide (a = 0) takes none, a half-hidden one half', async () => {
    (await run(even(0.5), 0.5, 0, 1)).slice(0, 3).forEach((c) => expect(c).toBeCloseTo(0.5, 12));
    (await run(even(0.5), 0.5, 0.5, 1)).slice(0, 3).forEach((c) => expect(c).toBeCloseTo(0.5 * (1 - 0.5 * 0.5), 12));
    // The layer's fade still scales it: blend 0.4 on an opaque pixel.
    (await run(even(0.5), 0.5, 1, 0.4)).slice(0, 3).forEach((c) => expect(c).toBeCloseTo(0.5 * (1 - 0.5 * 0.4), 12));
  });

  it('writes alpha 1 whatever the scene alpha was', async () => {
    for (const a of [0, 0.3, 1]) {
      const out = await run(even(0.5), 0.5, a, 1);
      expect(out).toHaveLength(4);
      expect(out[3], `scene alpha ${a}`).toBe(1);
    }
  });

  // GH-3437, the node twin of the legacy composite's upsample. The plain read (the full-size denoise) and the low taps are given
  // different values, so which one the term took can be read off it.
  it('takes the plain read, untouched, where all four taps are at the pixel\'s depth', async () => {
    expect(await term(even(0.55))).toBe(0.55);
  });

  it('gives a pixel on a thin edge no shade when every tap missed it (the dark dot)', async () => {
    const ground: Tap = { depth: 0.9, normal: [0, 0, 1], ao: 0.5 };
    expect(await term({ ...even(0.5), tap: () => ground })).toBeCloseTo(1, 9);
  });

  it.each([
    ['left and right', (i: number) => i <= 1],
    ['top and bottom', (_i: number, j: number) => j <= 1],
  ] as const)('takes each side\'s own taps across an edge between %s', async (_name, near) => {
    const tap = (i: number, j: number): Tap =>
      near(i, j) ? { depth: 0.4, normal: [0, 0, 1], ao: 0.95 } : { depth: 0.9, normal: [0, 0, 1], ao: 0.5 };
    expect(await term({ ...even(0.7), tap })).toBeCloseTo(0.95, 2);
    expect(await term({ ...even(0.7), pixelDepth: 0.9, tap })).toBeCloseTo(0.5, 2);
  });

  // A face seen nearly edge-on: its depth runs further between two taps than the tolerance, and the pixel is on its plane. The
  // pixel stands 0.9 of a texel from one pair of taps, so a screen offset of the wrong sign refuses that pair. The normal is read as
  // the node G-buffer holds it, raw (the legacy one is packed into 0..1).
  it.each([
    ['across', [0.6, 0.5] as const, [0.995, 0, 0.0995] as const, (i: number) => (i <= 1 ? -0.4 : 0.6), (i: number) => (i <= 1 ? 0.2 : 0.8)],
    ['up and down', [0.5, 0.6] as const, [0, 0.995, 0.0995] as const, (_i: number, j: number) => (j <= 1 ? 1.4 : 0.4), (_i: number, j: number) => (j <= 1 ? 0.2 : 0.8)],
    // Both at once, on the far corner: the only case here that a screen offset of zero also fails.
    ['across and down', [0.6, 0.6] as const, [0.7, -0.7, 0.14] as const, (i: number, j: number) => (i <= 1 ? (j <= 1 ? -0.4 : 0.1) : j <= 1 ? 0.1 : 0.6), (i: number) => (i <= 1 ? 0.2 : 0.8)],
  ] as const)('keeps a tap the pixel lies on, on a face running %s', async (_name, uv, normal, depth, ao) => {
    const tap = (i: number, j: number): Tap => ({ depth: depth(i, j), normal, ao: ao(i, j) });
    expect(await term({ plain: 0.55, pixelDepth: 0.5, uv, tap, camera: ortho() })).toBe(0.55);
  });

  // Three taps match and the far corner does not, off centre by different amounts each way: each tap has a share of its own, so
  // taps handed over in the wrong order give another number. By hand: (0.2 x 0.07 + 0.4 x 0.63 + 0.8 x 0.03) / 0.73.
  it('gives each tap its own bilinear share', async () => {
    const tap = (i: number, j: number): Tap => ({
      depth: i === 2 && j === 2 ? 0.9 : 0.4,
      normal: [0, 0, 1],
      ao: [[0.2, 0.4], [0.8, 0.6]][Math.min(1, Math.max(0, j - 1))]![Math.min(1, Math.max(0, i - 1))]!,
    });
    expect(await term({ ...even(0.55), uv: [0.6, 0.45], tap })).toBeCloseTo((0.2901 / 0.7301), 6);
  });

  it('keeps the plain read for a camera whose depth is not linear', async () => {
    const ground: Tap = { depth: 0.9, normal: [0, 0, 1], ao: 0.5 };
    expect(await term({ ...even(0.55), tap: () => ground, camera: new THREE.PerspectiveCamera() })).toBe(0.55);
  });

  it('taps a denoise at the AO\'s own size, disposed with the stage', async () => {
    const deps = await aoDeps();
    const stage = createNodeAoStage(deps);
    const built = stage.factory(await ctxFor(deps, new THREE.Scene(), 0.25));
    const parts = stage.parts();
    if (!parts) throw new Error('no parts');
    const low = parts.low as unknown as { node: unknown; getResolutionScale(): number; renderTarget: THREE.RenderTarget };
    expect(low.node).toBe(parts.denoise);
    expect(low.getResolutionScale()).toBe(0.25);
    const dispose = vi.spyOn(low.renderTarget, 'dispose');
    built.dispose?.();
    expect(dispose).toHaveBeenCalled();
  });
});

describe('the private fields the AO relies on, pinned against three 0.186.1', () => {
  it('GTAONode has _noiseNode / _noiseTexture, built the same in every process; DenoiseNode builds a Math.random one', async () => {
    // Falsify: bump three; this goes red the day r187 renames either field.
    expect(THREE.REVISION).toBe('186');
    const deps = await aoDeps();
    const tex = (): never => deps.TSL.texture(new THREE.DataTexture(new Uint8Array(4), 1, 1)) as never;
    const a = deps.ao(tex(), tex(), new THREE.OrthographicCamera()) as unknown as {
      _noiseNode: { isTextureNode: boolean; value: THREE.DataTexture };
      _noiseTexture: THREE.DataTexture;
    };
    const b = deps.ao(tex(), tex(), new THREE.OrthographicCamera()) as unknown as typeof a;
    expect(a._noiseNode.isTextureNode).toBe(true);
    expect(a._noiseNode.value).toBe(a._noiseTexture);
    expect(Array.from(a._noiseTexture.image.data as Uint8Array)).toEqual(Array.from(b._noiseTexture.image.data as Uint8Array));
    const d1 = deps.denoise(tex(), tex(), tex(), new THREE.OrthographicCamera());
    const d2 = deps.denoise(tex(), tex(), tex(), new THREE.OrthographicCamera());
    const bytes = (t: THREE.Texture): number[] => Array.from((t as THREE.DataTexture).image.data as Uint8Array);
    expect(bytes(d1.noiseNode.value)).not.toEqual(bytes(d2.noiseNode.value));
  });

  it('the stage replaces the denoise noise with the seeded texture, identical on every build', async () => {
    const deps = await aoDeps();
    const bytes = (t: THREE.Texture): number[] => Array.from((t as THREE.DataTexture).image.data as Uint8Array);
    const build = async (): Promise<number[]> => {
      const stage = createNodeAoStage(deps);
      stage.factory({
        input: deps.TSL.vec4(0, 0, 0, 1) as never,
        scenePass: depthOnly(deps.TSL),
        TSL: deps.TSL,
        scene: new THREE.Scene(),
        camera: new THREE.OrthographicCamera(),
        quality: QUALITY_PRESETS.high,
      });
      return bytes(stage.parts()?.denoise.noiseNode.value as THREE.Texture);
    };
    const first = await build();
    // Falsify: delete the `den.noiseNode.value = seeded` line in `createNodeAoStage`; the two builds then differ.
    expect(await build()).toEqual(first);
    expect(first).toEqual(bytes(seededAoNoiseTexture()));
  });
});

describe('the GTAO view direction follows the camera', () => {
  /** Every node reachable from `root`. */
  const reaches = (root: { traverse(f: (n: unknown) => void): void }, target: unknown): boolean => {
    let hit = false;
    root.traverse((n) => {
      if (n === target) hit = true;
    });
    return hit;
  };

  it('an orthographic camera gets the constant (0,0,1): the graph has no normalize of the view position; perspective keeps it', async () => {
    const deps = await aoDeps();
    const tex = (): never => deps.TSL.texture(new THREE.DataTexture(new Uint8Array(4), 1, 1)) as never;
    const make = (cam: THREE.Camera) =>
      deps.ao(tex(), tex(), cam) as unknown as { viewDirOf(p: unknown): { traverse(f: (n: unknown) => void): void } };
    const viewPosition = deps.TSL.vec3(1, 2, 3);
    const ortho = make(new THREE.OrthographicCamera()).viewDirOf(viewPosition);
    const persp = make(new THREE.PerspectiveCamera()).viewDirOf(viewPosition);
    // Falsify: drop the `if (this.orthographic)` early return in `viewDirOf`; the ortho graph then reaches the view position.
    expect(reaches(ortho, viewPosition)).toBe(false);
    expect(reaches(persp, viewPosition)).toBe(true);
  });
});

// GH-3437: the node override keeps the override material's own side for everything but shadows (three 0.186.1,
// `Renderer.renderObject`), so the pre-pass drew a two-sided hull front faces only and left holes in the AO's depth.
describe('the node AO pre-pass draws a two-sided mesh from both sides', () => {
  async function drawn(add: (deps: NodeAoDeps, scene: THREE.Scene) => THREE.Mesh) {
    const deps = await aoDeps();
    const w = world();
    const stage = createNodeAoStage(deps);
    stage.factory(await ctxFor(deps, w.scene));
    const parts = stage.parts();
    if (!parts) throw new Error('no parts');
    const mesh = add(deps, w.scene);
    let during: { material: THREE.Material; visible: boolean; other: THREE.Material } | undefined;
    vi.spyOn(deps.W.PassNode.prototype, 'updateBefore').mockImplementation(() => {
      during = { material: mesh.material as THREE.Material, visible: mesh.visible, other: w.terrain.material };
      return undefined;
    });
    const draw = () => {
      parts.prePass.updateBefore({} as never);
      if (!during) throw new Error('the pre-pass did not draw');
      return during;
    };
    return { deps, w, parts, mesh, draw };
  }
  const hull = (deps: NodeAoDeps, scene: THREE.Scene, side: THREE.Side = THREE.DoubleSide, more = {}) => {
    const material = new deps.W.MeshStandardNodeMaterial({ side, ...more });
    material.positionNode = deps.TSL.positionLocal;
    const mesh = new THREE.Mesh(world().terrain.geometry, material);
    scene.add(mesh);
    return mesh;
  };
  type Stand = THREE.Material & { fragmentNode: unknown; positionNode: unknown };

  it('stands a two-sided normal material in, with the source\'s vertex movement, and puts the mesh back', async () => {
    const t = await drawn(hull);
    const source = t.mesh.material as Stand;
    const first = t.draw();
    const stand = first.material as Stand;
    expect(stand).not.toBe(source);
    expect(stand.side).toBe(THREE.DoubleSide);
    expect(stand.allowOverride).toBe(false);
    expect(stand.blending).toBe(THREE.NoBlending);
    expect(stand.fragmentNode).toBe((t.parts.prePass.overrideMaterial as unknown as Stand).fragmentNode);
    expect(stand.positionNode).toBe(source.positionNode);
    // A one-sided mesh is left to the override, and the hull is put back.
    expect(first.other).toBe(t.w.terrain.material);
    expect(t.mesh.material).toBe(source);
    // One stand-in a source, and vertex movement set after the first draw is picked up.
    source.positionNode = t.deps.TSL.positionLocal.mul(2);
    const second = t.draw().material as Stand;
    expect(second).toBe(stand);
    expect(second.positionNode).toBe(source.positionNode);
  });

  it('leaves the two-sided ground twin to the override, as the legacy pass does', async () => {
    const owner = new GroundMaterial();
    const t = await drawn((deps, scene) => {
      const twin = createNodeGroundMaterial({ W: deps.W, TSL: deps.TSL, maths: MATERIAL_MATHS.ground }, owner);
      const mesh = new THREE.Mesh(world().terrain.geometry, twin);
      scene.add(mesh);
      return mesh;
    });
    const source = t.mesh.material as Stand;
    expect(source.side).toBe(THREE.DoubleSide);
    expect(t.draw().material).toBe(source);
    owner.dispose();
  });

  it('keeps a two-sided see-through mesh hidden rather than drawing it two-sided', async () => {
    const t = await drawn((deps, scene) => hull(deps, scene, THREE.DoubleSide, { transparent: true }));
    const source = t.mesh.material;
    const seen = t.draw();
    expect(seen.visible).toBe(false);
    expect(seen.material).toBe(source);
  });
});
