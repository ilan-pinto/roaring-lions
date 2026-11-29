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
});

describe('the node AO stage', () => {
  const ctxFor = async (deps: NodeAoDeps, scene: THREE.Scene, aoScale?: number) => ({
    input: deps.TSL.vec4(0.5, 0.5, 0.5, 1) as never,
    scenePass: {} as never,
    TSL: deps.TSL,
    scene,
    camera: new THREE.OrthographicCamera(),
    quality: { ao: true, smaa: true, bloom: 'quarter' as const, ...(aoScale === undefined ? {} : { aoScale }) },
  });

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
 * GH-1705 A1: the node composite's ARITHMETIC, evaluated on the stage's own output graph. A small interpreter walks the node kinds
 * the stage builds (var, join, split, the `*` operator, `mix`, constants and uniforms); the denoise node, the GPU's half, is replaced
 * by a chosen AO value. Any node kind outside that set throws, so a graph this cannot read fails loudly instead of passing.
 *
 * Falsify (run red, then put back): weight the mix by `blendUniform` alone instead of `blendUniform * input.a` (the alpha rows go
 * red); write `input.a` as the output alpha instead of 1 (the alpha-1 row goes red).
 */
describe('the node AO composite: rgb * mix(1, ao, blend * a), alpha 1 (GH-1705 A1)', () => {
  type V = number[];
  function evaluate(node: unknown, ao: number, denoise: unknown): V {
    const n = node as Record<string, unknown> & { constructor: { name: string } };
    if (node === denoise) return [ao, ao, ao, ao];
    const kind = n.constructor.name;
    const at = (v: V, c: string): number => v['xyzwrgba'.indexOf(c) % 4] ?? v[0];
    switch (kind) {
      case 'VarNode':
        return evaluate(n.node, ao, denoise);
      case 'JoinNode':
        return (n.nodes as unknown[]).flatMap((x) => evaluate(x, ao, denoise));
      case 'SplitNode': {
        const v = evaluate(n.node, ao, denoise);
        return [...(n.components as string)].map((c) => at(v, c));
      }
      case 'ConstNode':
      case 'UniformNode': {
        const value = n.value as number | { toArray(): number[] };
        return typeof value === 'number' ? [value] : value.toArray();
      }
      case 'OperatorNode': {
        expect(n.op, 'the composite multiplies and nothing else').toBe('*');
        const a = evaluate(n.aNode, ao, denoise);
        const b = evaluate(n.bNode, ao, denoise);
        const len = Math.max(a.length, b.length);
        return Array.from({ length: len }, (_, i) => (a.length === 1 ? a[0] : a[i]) * (b.length === 1 ? b[0] : b[i]));
      }
      case 'MathNode': {
        expect(n.method).toBe('mix');
        const [x, y, t] = [n.aNode, n.bNode, n.cNode].map((c) => evaluate(c, ao, denoise));
        const len = Math.max(x.length, y.length, t.length);
        const pick = (v: V, i: number): number => (v.length === 1 ? v[0] : v[i]);
        return Array.from({ length: len }, (_, i) => pick(x, i) + (pick(y, i) - pick(x, i)) * pick(t, i));
      }
      default:
        throw new Error(`the composite evaluator does not read a ${kind}`);
    }
  }

  async function composite(rgb: number, a: number, ao: number, blend: number): Promise<V> {
    const deps = await aoDeps();
    const { TSL } = deps;
    const stage = createNodeAoStage(deps);
    const input = TSL.vec4(TSL.uniform(rgb), TSL.uniform(rgb), TSL.uniform(rgb), TSL.uniform(a));
    const node = stage.factory({
      input: input as never,
      scenePass: {} as never,
      TSL,
      scene: new THREE.Scene(),
      camera: new THREE.OrthographicCamera(),
      quality: { ao: true, smaa: true, bloom: 'quarter' as const },
    }).node;
    stage.control.setBlend(blend);
    const parts = stage.parts();
    if (!parts) throw new Error('no parts');
    return evaluate(node, ao, parts.denoise);
  }

  it('an opaque pixel (a = 1) takes the whole AO, as the legacy multiply always did', async () => {
    const out = await composite(0.5, 1, 0.5, 1);
    out.slice(0, 3).forEach((c) => expect(c).toBeCloseTo(0.25, 12));
  });

  it('the alpha is the weight: a pixel the FX hide (a = 0) takes none, a half-hidden one half', async () => {
    (await composite(0.5, 0, 0.5, 1)).slice(0, 3).forEach((c) => expect(c).toBeCloseTo(0.5, 12));
    (await composite(0.5, 0.5, 0.5, 1)).slice(0, 3).forEach((c) => expect(c).toBeCloseTo(0.5 * (1 - 0.5 * 0.5), 12));
    // The layer's fade still scales it: blend 0.4 on an opaque pixel.
    (await composite(0.5, 1, 0.5, 0.4)).slice(0, 3).forEach((c) => expect(c).toBeCloseTo(0.5 * (1 - 0.5 * 0.4), 12));
  });

  it('writes alpha 1 whatever the scene alpha was', async () => {
    for (const a of [0, 0.3, 1]) {
      const out = await composite(0.5, a, 0.5, 1);
      expect(out).toHaveLength(4);
      expect(out[3], `scene alpha ${a}`).toBe(1);
    }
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
        scenePass: {} as never,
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
