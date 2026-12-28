/**
 * @vitest-environment jsdom
 *
 * SPIKE (`&antitile`): the node twin of the hex-tiled slot taps (`mesh.node.ts`'s `antiTileTexel`, the maths in `anti-tile.ts`),
 * compiled by three's own GLSL and WGSL node builders (no GPU), with `mesh.node.test.ts`'s two harnesses copied verbatim.
 *
 * THE FLAG-OFF PIN: the twin of a plain owner is TODAY'S graph, node for node. The digests below are the generated vertex and
 * fragment GLSL of the ORIGINAL `mesh.node.ts` (origin/dev 92efd7e3e), computed BEFORE this spike by compiling that file beside
 * the edited one, unlit and lit, dry and wet (the wet owner compiles the dry graph); they are literals so they can go red.
 *
 * RE-FREEZE only for a DELIBERATE change to the node ground graph or a three upgrade (the generated GLSL names the three
 * revision): compile the PREVIOUS `mesh.node.ts` beside yours for a plain owner, require the two outputs equal where your change
 * is meant to be inert, paste the new digests, and say why in the commit.
 *
 * Each spec names its one-line falsification, run by hand and listed in the commit message.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GroundMaterial } from './mesh';
import { MATERIAL_MATHS } from '../material-maths';
import { buildNodeGround, GROUND_LAND_TERM, GROUND_TERRAIN2_TERM, type NodeGround } from './mesh.node';
import { assertNoImplicitSampleInConditional } from '../sample-uniformity';
import { censusUnported, PORTED_MATERIAL_KEYS } from '../backend/unported';
import { legacyTwinSlot } from '../node-material-adoption';

// jsdom has no ImageBitmap; three's texture-node update tests `image instanceof ImageBitmap` (never true for these DataTextures).
(globalThis as { ImageBitmap?: unknown }).ImageBitmap ??= class ImageBitmapStub {};

interface Uniform {
  readonly name: string;
  readonly node: { value: unknown; update?: (frame: unknown) => void };
}
interface Built {
  readonly frag: string;
  readonly vert: string;
  readonly ground: NodeGround;
  readonly mesh: THREE.Mesh;
  readonly used: readonly Uniform[];
  /** Runs every node update three would run for one render of this object. */
  readonly renderUpdate: () => void;
}

/** The attributes `toGeometry` gives a ground chunk (position, normal, colour, `wallAlbedo`, `groundUv`). */
function groundGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(9).fill(0.5), 3));
  g.setAttribute('wallAlbedo', new THREE.BufferAttribute(new Float32Array([-1, -1, -1]), 1));
  g.setAttribute('groundUv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2));
  return g;
}

async function compile(owner: GroundMaterial, maths = MATERIAL_MATHS.ground, lit = false): Promise<Built> {
  const W = await import('three/webgpu');
  const TSL = await import('three/tsl');
  const ground = buildNodeGround({ W, TSL, maths }, owner);
  const mesh = new THREE.Mesh(groundGeometry(), ground.material);
  const r = new W.WebGPURenderer({ forceWebGL: true });
  // The typings hide the builder's working members; this is the slice the test reads.
  const builder = new W.GLSLNodeBuilder(mesh, r) as unknown as {
    scene: THREE.Scene;
    camera: THREE.Camera;
    material: unknown;
    lightsNode: unknown;
    build(): void;
    uniforms: { fragment: Uniform[] };
    updateNodes: Array<{ update(frame: unknown): void }>;
    fragmentShader: string;
    vertexShader: string;
  };
  builder.scene = new THREE.Scene();
  builder.camera = new THREE.OrthographicCamera();
  builder.material = ground.material;
  // LIT (opt-in, the relief tests): the lighting normal is only built when the scene has a light (an unlit build never reads
  // `normalNode`). A lit build adds the standard material's own BRDF lookup, a ninth sampler, so the sampler-count gates stay unlit.
  if (lit) builder.lightsNode = new W.LightsNode().setLights([new THREE.DirectionalLight()]);
  builder.build();
  // What a NodeFrame hands every update: the camera, scene, renderer, object and material of this draw.
  const frame = { camera: builder.camera, scene: builder.scene, renderer: r, object: mesh, material: ground.material };
  const renderUpdate = (): void => {
    for (const n of builder.updateNodes) n.update(frame);
  };
  return { frag: builder.fragmentShader, vert: builder.vertexShader, ground, mesh, used: builder.uniforms.fragment, renderUpdate };
}

/**
 * The twin's WGSL fragment, from three's own `WGSLNodeBuilder`. There is no GPU here, so the renderer is never initialised: the
 * builder reads three facts from it (`hasFeature`, the backend's sample count and format for a texture, the device's features),
 * stubbed to an ordinary single-sampled device with no optional features. The texture filterability the builder decides on (whether
 * a sampler is declared, `textureSample` or `textureLoad`) comes from the textures themselves, which are the real ones.
 */
async function compileWgsl(owner: GroundMaterial, lit = false): Promise<string> {
  const W = await import('three/webgpu');
  const TSL = await import('three/tsl');
  const ground = buildNodeGround({ W, TSL, maths: MATERIAL_MATHS.ground }, owner);
  const mesh = new THREE.Mesh(groundGeometry(), ground.material);
  const r = new W.WebGPURenderer({ forceWebGL: false });
  const stubbed = r as unknown as { hasFeature(): boolean; backend: Record<string, unknown> };
  stubbed.hasFeature = () => false;
  stubbed.backend.utils = { getTextureSampleData: () => ({ primarySamples: 1 }), getTextureFormatGPU: () => 'rgba8unorm' };
  stubbed.backend.device = { features: new Set<string>() };
  const Builder = (W as unknown as { WGSLNodeBuilder: new (m: THREE.Mesh, r: unknown) => unknown }).WGSLNodeBuilder;
  const builder = new Builder(mesh, r) as {
    scene: THREE.Scene;
    camera: THREE.Camera;
    material: unknown;
    lightsNode: unknown;
    build(): void;
    fragmentShader: string;
  };
  builder.scene = new THREE.Scene();
  builder.camera = new THREE.OrthographicCamera();
  builder.material = ground.material;
  if (lit) builder.lightsNode = new W.LightsNode().setLights([new THREE.DirectionalLight()]);
  builder.build();
  return builder.fragmentShader;
}

const mainOf = (src: string): string => src.slice(src.indexOf('void main()'));
const sha = (s: string): string => createHash('sha256').update(s).digest('hex');

/** Frozen from the ORIGINAL twin (see the header): sha256(vertex + NUL + fragment). */
const NODE_UNLIT_BEFORE = '3afd7a50826039b0c9a904c3f88d94d823e13a090bb6c5dc862095ed73983c24';
const NODE_LIT_BEFORE = 'f1646e2677376a56e3fede31e7bd8b61ea5b598f22da74c9cd200178bc7bfcf6';

describe('flag off: the node twin is the pre-spike graph', () => {
  it('a plain owner (dry and wet, unlit and lit) generates the frozen GLSL', async () => {
    // Falsify: build `anti` for every owner (`owner.antiTile ?` -> `true ?`): every digest moves.
    for (const wet of [false, true]) {
      const unlit = await compile(new GroundMaterial(wet ? { wet: true } : {}));
      expect(sha(`${unlit.vert}\0${unlit.frag}`)).toBe(NODE_UNLIT_BEFORE);
      const lit = await compile(new GroundMaterial(wet ? { wet: true } : {}), MATERIAL_MATHS.ground, true);
      expect(sha(`${lit.vert}\0${lit.frag}`)).toBe(NODE_LIT_BEFORE);
    }
  });
});

describe('flag on: the node twin hex-tiles the five slots', () => {
  it('fifteen explicit-gradient slot taps plus the road grain, and the three plain taps of the controls and macro', async () => {
    // Falsify: return the plain tap for slot 4 in `slotTexels` (`anti === null || i === 4`): the count reads 13.
    const { frag } = await compile(new GroundMaterial({ antiTile: true }));
    const main = mainOf(frag);
    expect(main.match(/\btextureGrad\(/g)).toHaveLength(16);
    expect(main.match(/\btexture\(/g)).toHaveLength(3);
    expect(() => assertNoImplicitSampleInConditional(frag)).not.toThrow();
  });

  it('takes the ground uv derivatives as statements before the first if (one dFdx and one dFdy more than a plain owner there)', async () => {
    // Falsify: drop the two `assign` statements and pass `TSL.dFdx(groundUv)` inline: the derivative moves past an if.
    const before = (frag: string, re: RegExp): number => {
      const main = mainOf(frag);
      const firstIf = main.search(/\bif \(/);
      return (main.slice(0, firstIf < 0 ? main.length : firstIf).match(re) ?? []).length;
    };
    const plain = (await compile(new GroundMaterial())).frag;
    const anti = (await compile(new GroundMaterial({ antiTile: true }))).frag;
    expect(before(anti, /\bdFdx\(/g)).toBe(before(plain, /\bdFdx\(/g) + 1);
    expect(before(anti, /\bdFdy\(/g)).toBe(before(plain, /\bdFdy\(/g) + 1);
  });

  it('compiles on WGSL with sixteen textureSampleGrad and no implicit sample in a conditional', async () => {
    const wgsl = await compileWgsl(new GroundMaterial({ antiTile: true }));
    expect(wgsl.match(/\btextureSampleGrad\(/g)).toHaveLength(16);
    expect(() => assertNoImplicitSampleInConditional(wgsl)).not.toThrow();
  });

  it('a dry anti-tiled owner names nothing unported, is adopted as the ground, and its key is on the ported list', async () => {
    // Falsify: drop `key === 'rl-ground-antitile'` from `legacyTwinSlot`: the slot reads null.
    const owner = new GroundMaterial({ antiTile: true });
    const { mesh } = await compile(owner);
    expect((mesh.material as THREE.Material).userData.rlUnportedTerms).toBeUndefined();
    const scene = new THREE.Scene();
    scene.add(mesh);
    expect(censusUnported(scene).filter((r) => r.kind === 'partial')).toEqual([]);
    expect(legacyTwinSlot(owner)).toBe('ground');
    expect(PORTED_MATERIAL_KEYS.has(owner.customProgramCacheKey())).toBe(true);
    expect(legacyTwinSlot(new GroundMaterial({ wet: true, antiTile: true }))).toBe('ground');
  });
});

describe('a terrain2 owner on the node path (SPIKE)', () => {
  it('draws hex-tiled, names the height blend and soil as unported, and is adopted as the ground', async () => {
    // Falsify: drop the terrain2 term from `unported` in `buildNodeGround`.
    const owner = new GroundMaterial({ terrain2: true });
    const { frag, mesh } = await compile(owner);
    expect(mainOf(frag).match(/\btextureGrad\(/g)).toHaveLength(16);
    expect((mesh.material as THREE.Material).userData.rlUnportedTerms).toEqual([GROUND_TERRAIN2_TERM]);
    expect(legacyTwinSlot(owner)).toBe('ground');
  });
});

describe("a land map's ground on the node path (GH-3187)", () => {
  const land = (): GroundMaterial => new GroundMaterial({ terrain2: true, soilSoft: true, land: true });

  it('is adopted as the ground, under both of its keys: off the list the node path hides it and the map has no ground', () => {
    // Falsify: drop `key === 'rl-ground-t2-soft-land'` from `legacyTwinSlot`: the slot reads null.
    expect(land().customProgramCacheKey()).toBe('rl-ground-t2-soft-land');
    expect(legacyTwinSlot(land())).toBe('ground');
    const soft = new GroundMaterial({ terrain2: true, soilSoft: true });
    expect(soft.customProgramCacheKey()).toBe('rl-ground-t2-soft');
    expect(legacyTwinSlot(soft)).toBe('ground');
  });

  it('draws the terrain2 twin, statement for statement, and reads nothing of the land field', async () => {
    // Falsify: read `owner.land` anywhere in the graph (say `if (owner.land) colour = colour.mul(0.9)`): the two mains differ.
    const t2 = await compile(new GroundMaterial({ terrain2: true }));
    const built = await compile(land());
    expect(mainOf(built.frag)).toBe(mainOf(t2.frag));
    expect(built.vert).toBe(t2.vert);
    expect(mainOf(built.frag).match(/\btextureGrad\(/g)).toHaveLength(16);
    expect(built.frag).not.toMatch(/uLand/);
    expect(built.used.map((u) => u.name)).toEqual(t2.used.map((u) => u.name));
  });

  it('names the land terms as unported beside the terrain2 terms, and the census reports the ground as partial', async () => {
    // Falsify: drop the land term from `unported` in `buildNodeGround`.
    const { mesh } = await compile(land());
    expect((mesh.material as THREE.Material).userData.rlUnportedTerms).toEqual([GROUND_TERRAIN2_TERM, GROUND_LAND_TERM]);
    const scene = new THREE.Scene();
    scene.add(mesh);
    expect(censusUnported(scene).filter((r) => r.kind === 'partial')).toHaveLength(2);
    // A terrain2 owner that is not a land owner names the terrain2 terms alone.
    const t2 = await compile(new GroundMaterial({ terrain2: true }));
    expect((t2.mesh.material as THREE.Material).userData.rlUnportedTerms).toEqual([GROUND_TERRAIN2_TERM]);
    // Its keys stay off the ported list: the legacy scene must not count this ground as one node draws whole.
    expect(PORTED_MATERIAL_KEYS.has('rl-ground-t2-soft-land')).toBe(false);
    expect(PORTED_MATERIAL_KEYS.has('rl-ground-t2-soft')).toBe(false);
  });

  it('compiles on WGSL with no implicit sample in a conditional', async () => {
    const wgsl = await compileWgsl(land());
    expect(wgsl.match(/\btextureSampleGrad\(/g)).toHaveLength(16);
    expect(() => assertNoImplicitSampleInConditional(wgsl)).not.toThrow();
  });
});

export type { NodeGround };
