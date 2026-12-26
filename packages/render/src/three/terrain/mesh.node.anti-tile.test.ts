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
import { buildNodeGround, GROUND_WET_TERM, type NodeGround } from './mesh.node';
import { installHeightBlend, heightBlendPlaceholder } from './height-blend-record';
import { assertNoImplicitSampleInConditional } from '../sample-uniformity';
import { censusUnported, PORTED_MATERIAL_KEYS } from '../backend/unported';
import { legacyTwinSlot } from '../node-material-adoption';
import { compiledLegacy } from './height-blend-pins.support';
import { glslProgram, type GlslValue } from './glsl-run.support';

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

describe('a terrain2 owner on the node path', () => {
  it('is drawn whole (GH-3114): 18 explicit-gradient taps, no unported term, adopted as the ground', async () => {
    // What it taps, where, and the skips: `mesh.node.terrain2.test.ts`. Falsify: name any term in `unported` for a terrain2 owner.
    const owner = new GroundMaterial({ terrain2: true });
    const { frag, mesh } = await compile(owner);
    expect(mainOf(frag).match(/\btextureGrad\(/g)).toHaveLength(18);
    expect((mesh.material as THREE.Material).userData.rlUnportedTerms).toBeUndefined();
    expect(legacyTwinSlot(owner)).toBe('ground');
  });
});

describe('a terrain2 owner on the node path (GH-3085: the same ground as the legacy one, dry soil included)', () => {
  const T2 = { terrain2: true } as const;
  /** A terrain2 owner whose seven images are told apart, and the image each generated sampler holds. */
  const marked = (): { owner: GroundMaterial; tex: Record<string, THREE.Texture> } => {
    const owner = new GroundMaterial(T2);
    const tex: Record<string, THREE.Texture> = {};
    for (const u of ['uSand', 'uRock', 'uScrub', 'uGrove', 'uKnoll', 'uSoil', 'uMottle']) {
      const t = new THREE.DataTexture(new Uint8Array([10, 20, 30, 200]), 1, 1);
      t.minFilter = THREE.LinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.name = u;
      tex[u] = t;
      (owner.uniforms[u] as { value: unknown }).value = t;
    }
    return { owner, tex };
  };
  const tapsOf = (b: Built, call: string): Record<string, number> => {
    const main = mainOf(b.frag);
    const count: Record<string, number> = {};
    for (const u of b.used) {
      const name = (u.node.value as THREE.Texture | null)?.name;
      if (!name) continue;
      const n = main.split(`${call}( ${u.name},`).length - 1;
      if (n > 0) count[name] = n;
    }
    return count;
  };

  it('taps the open image and its mottle once, the other four slots and the soil hex-tiled, the knoll once more for the road grain', async () => {
    // Falsify: hex-tile the open slot (3 taps), or leave the soil out (its row goes missing).
    const { owner } = marked();
    const built = await compile(owner);
    expect(tapsOf(built, 'textureGrad')).toEqual({ uSand: 1, uMottle: 1, uRock: 3, uScrub: 3, uGrove: 3, uKnoll: 4, uSoil: 3 });
    expect(tapsOf(built, 'texture')).toEqual({});
    expect(mainOf(built.frag).match(/\btexture\(/g), 'the two controls and the macro').toHaveLength(3);
  });

  it('hashes each hex-tiled slot by its own index, the soil by 5, as the legacy taps do', async () => {
    // Falsify: pass the soil's taps slot 0.
    const slots: number[] = [];
    const maths = {
      ...MATERIAL_MATHS.ground,
      antiTile: {
        ...MATERIAL_MATHS.ground.antiTile,
        offset: ((o, io, ix, iy, slot) => {
          slots.push(slot);
          return MATERIAL_MATHS.ground.antiTile.offset(o, io, ix, iy, slot);
        }) as typeof MATERIAL_MATHS.ground.antiTile.offset,
      },
    };
    await compile(new GroundMaterial(T2), maths);
    expect(slots).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5]);
  });

  it("skips a slot whose raw weight is 0 (five skips), except the rock under a height blend, which exposes rock where the map paints none", async () => {
    // Falsify: skip the rock whatever the record says: the second count reads 5.
    /** The bodies of the skips (`if ( ( w > 0.0 ) ) { ... }` around taps), brace-matched. */
    const skipBodies = (frag: string): string[] => {
      const main = mainOf(frag);
      return [...main.matchAll(/if \( \( \w+ > 0\.0 \) \) \{/g)].map((m) => {
        let depth = 1;
        let i = m.index + m[0].length;
        while (depth > 0) depth += { '{': 1, '}': -1 }[main[i++] as string] ?? 0;
        return main.slice(m.index, i);
      });
    };
    const skips = (frag: string): number => {
      const bodies = skipBodies(frag).filter((x) => x.includes('textureGrad('));
      for (const body of bodies) expect(body.match(/\btextureGrad\(/g), 'a skip holds its slot\'s three taps').toHaveLength(3);
      // A value computed in a skip and read outside it is garbage where the skip is taken: only the slot's own texel, which has a
      // value before the skip, may come out of one.
      for (const body of bodies) {
        const outside = mainOf(frag).replace(body, '');
        for (const v of new Set([...body.matchAll(/\b(nodeVar\d+) = /g)].map((m) => m[1] as string))) {
          const reads = new RegExp(`\\b${v}\\b`).test(outside);
          if (reads) expect(outside, `${v} is only given a value inside a skip`).toMatch(new RegExp(`\\b${v} = vec4\\( nodeUniform\\d+, 0\\.0 \\);`));
        }
      }
      return bodies.length;
    };
    const { frag } = await compile(new GroundMaterial(T2));
    expect(skips(frag)).toBe(5);
    // Falsify: let a skip's body return its assignment (`() => x.assign(texel)`): three logs a warning a slot and leaves this comment.
    expect(frag).not.toContain('// return');
    const blended = new GroundMaterial(T2);
    installHeightBlend(blended, blendRecord());
    expect(skips((await compile(blended)).frag)).toBe(4);
  });

  it('hands the blend and its helpers the soil and mottle uniforms, and re-reads them (a late image, the tone, a height flag) every render', async () => {
    // Falsify: read `soilTone` from `uRoadTone`; bind `uT2HasHeight` once at build.
    let seen: Record<string, unknown> | null = null;
    let mottle: unknown[] = [];
    const flags: unknown[] = [];
    const M = MATERIAL_MATHS.ground;
    const maths = {
      ...M,
      groundBlend: ((...a) => {
        seen = a[6] as never;
        return M.groundBlend(...a);
      }) as typeof M.groundBlend,
      terrain2: {
        ...M.terrain2,
        mottledOpen: ((...a) => {
          mottle = [a[4], a[5]];
          return M.terrain2.mottledOpen(...a);
        }) as typeof M.terrain2.mottledOpen,
        slotHeight: ((...a) => {
          flags.push(a[1]);
          return M.terrain2.slotHeight(...a);
        }) as typeof M.terrain2.slotHeight,
      },
    };
    const { owner, tex } = marked();
    const { ground, used, renderUpdate } = await compile(owner, maths);
    const t2 = seen as unknown as Record<string, unknown>;
    const n = ground.numbers;
    for (const [k, u] of Object.entries({ soilMean: 'uSoilMean', soilStrength: 'uSoilStrength', soilTone: 'uSoilTone', soilBias: 'uSoilBias' })) {
      expect(t2[k] !== undefined && t2[k] === n[u], `${k} is ${u}`).toBe(true);
    }
    expect(mottle[0] !== undefined && mottle[0] === n.uMottleMean, 'the mottle mean').toBe(true);
    expect(mottle[1] !== undefined && mottle[1] === n.uMottleStrength, 'the mottle strength').toBe(true);
    flags.forEach((x, i) => expect(x === n[`uT2HasHeight[${i}]`], `height flag ${i}`).toBe(true));
    expect(flags).toHaveLength(6);

    const landed = new THREE.DataTexture(new Uint8Array([1, 2, 3, 128]), 1, 1);
    landed.name = 'landed';
    (owner.uniforms.uSoil as { value: unknown }).value = landed;
    (owner.uniforms.uSoilTone as { value: unknown }).value = new THREE.Vector3(0.4, 0.3, 0.2);
    (owner.uniforms.uSoilBias as { value: unknown }).value = 0.12;
    (owner.uniforms.uT2HasHeight as { value: number[] }).value[5] = 1;
    renderUpdate();
    expect(used.some((u) => u.node.value === landed), 'a sampler holds the landed soil').toBe(true);
    expect(used.some((u) => u.node.value === tex.uSoil), 'none still holds the first one').toBe(false);
    expect((n.uSoilTone?.value as THREE.Vector3).toArray()).toEqual([0.4, 0.3, 0.2]);
    expect(n.uSoilBias?.value).toBe(0.12);
    expect([0, 1, 2, 3, 4, 5].map((i) => n[`uT2HasHeight[${i}]`]?.value)).toEqual([0, 0, 0, 0, 0, 1]);
  });

  it('compiles on WGSL, with and without the height blend: every implicit sample unconditional, every sampler declared, inside the 16 a stage may hold', async () => {
    // Falsify: hand the skips the raw weights, not their assigned copies: the macro is first read by the last skip's condition or body.
    for (const [blend, samplers] of [[false, 10], [true, 11]] as const) {
      const owner = new GroundMaterial(T2);
      if (blend) installHeightBlend(owner, blendRecord());
      const wgsl = await compileWgsl(owner);
      expect(() => assertNoImplicitSampleInConditional(wgsl)).not.toThrow();
      const declared = new Set([...wgsl.matchAll(/var (\w+_sampler) : sampler;/g)].map((m) => m[1]));
      const read = new Set([...wgsl.matchAll(/\btexture\w*\( \w+, (\w+_sampler),/g)].map((m) => m[1]));
      expect([...read].filter((x) => !declared.has(x))).toEqual([]);
      expect(read.size).toBe(samplers);
      expect(wgsl.match(/\btextureSampleGrad\(/g)).toHaveLength(18);
      expect(wgsl).not.toMatch(/\btextureLoad\(/);
    }
  });

  it('names nothing unported when dry, only the wet terms when wet, and is adopted as the ground', async () => {
    // Falsify: put a terrain2 term back into `unported`.
    const { mesh } = await compile(new GroundMaterial(T2));
    expect((mesh.material as THREE.Material).userData.rlUnportedTerms).toBeUndefined();
    const wet = await compile(new GroundMaterial({ wet: true, terrain2: true }));
    expect((wet.mesh.material as THREE.Material).userData.rlUnportedTerms).toEqual([GROUND_WET_TERM]);
    expect(legacyTwinSlot(new GroundMaterial(T2))).toBe('ground');
  });
});

/**
 * GH-3085: the two ground fragment shaders themselves, RUN on the same made-up images, uniforms and fragments (`glsl-run.support.ts`):
 * `mesh.ts`'s text as the legacy path compiles it, and the text three generates from the node graph. Nothing is taken from
 * `ground-maths.ts` or `terrain2.ts` here, so a wrong sampler, height, gradient, skip or uniform in `mesh.node.ts` changes a colour.
 */
describe('the generated terrain2 shader draws the colour the legacy shader draws, fragment for fragment (GH-3085)', () => {
  const IMAGES = ['uSand', 'uRock', 'uScrub', 'uGrove', 'uKnoll', 'uSoil', 'uMottle'] as const;
  const STEMS = ['Sand', 'Rock', 'Scrub', 'Grove', 'Knoll', 'Soil', 'Mottle'] as const;
  const MAP = [48, 40] as const;
  const GRAIN_TILES = 2.3;
  /** The height blend's field over flat ground: no slope, no hollow. */
  const FIELD = [0, 128 / 255, 128 / 255, 1];
  interface Spot {
    readonly uv: readonly [number, number];
    readonly xz: readonly [number, number];
    readonly wall: number;
    readonly a: readonly number[];
    readonly b: readonly number[];
    readonly macro: number;
    readonly vertex: readonly number[];
  }
  /** A repeatable 0..1 stream. */
  const stream = (seed: number): (() => number) => {
    let s = seed;
    return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  };
  /** Fragments over the whole input: one to five surfaces, soil from none to all, roads, walls. */
  const spots = (n: number, seed: number): Spot[] => {
    const r = stream(seed);
    return Array.from({ length: n }, () => {
      const w = [r() < 0.8 ? r() : 0, r() < 0.4 ? r() : 0, r() < 0.4 ? r() : 0, r() < 0.3 ? r() : 0, r() < 0.3 ? r() : 0];
      const sum = w.reduce((x, y) => x + y, 0) || 1;
      const [w0, w1, w2, w3, w4] = w.map((x) => x / sum) as [number, number, number, number, number];
      return {
        uv: [r() * 48, r() * 40], xz: [r() * MAP[0], r() * MAP[1]], wall: r() < 0.1 ? r() : -1, a: [w0, w1, w2, w3],
        b: [w4, r() < 0.3 ? r() : 1, r(), r()], macro: (128 + 127 * (0.7 * r() - 0.05)) / 255, vertex: [0.2 + 0.5 * r(), 0.2 + 0.5 * r(), 0.2 + 0.5 * r(), 1],
      };
    });
  };
  /** An owner with every number told apart: a value read from the wrong uniform is a wrong value. */
  const owner = (green: boolean): GroundMaterial => {
    const m = new GroundMaterial({ terrain2: true });
    const r = stream(green ? 77 : 33);
    const set = (k: string, v: unknown): void => {
      if (m.uniforms[k] === undefined) throw new Error(`no uniform ${k}`);
      (m.uniforms[k] as { value: unknown }).value = v;
    };
    STEMS.forEach((s, i) => {
      set(`u${s}Tiles`, 3 + i + r());
      set(`u${s}Strength`, green && s === 'Mottle' ? 0 : 0.6 + r());
      set(`u${s}Mean`, new THREE.Vector3(0.35 + 0.3 * r(), 0.35 + 0.3 * r(), 0.35 + 0.3 * r()));
    });
    for (const k of ['uSoilTone', 'uRoadTone', 'uShoulderTone', 'uRutTone', 'uMacroBright', 'uMacroDark']) set(k, new THREE.Vector3(r(), r(), r()));
    set('uT2HasHeight', green ? [0, 1, 1, 0, 1, 1] : [1, 1, 0, 1, 1, 1]);
    set('uSoilBias', green ? 0.12 : 0);
    set('uMapSize', new THREE.Vector2(...MAP));
    set('uRoadOn', 1);
    set('uRoadGrainTiles', GRAIN_TILES);
    set('uRoadGrainGain', 0.7);
    set('uMacroAmp', 1);
    // The relief read is laid after the blend, on both paths, by its own code and its own tests.
    for (const k of ['uReliefContour', 'uReliefTint']) set(k, 0);
    for (const k of [...IMAGES, 'uControlA', 'uControlB', 'uMacro']) {
      const t = new THREE.DataTexture(new Uint8Array(4), 1, 1);
      t.name = k;
      set(k, t);
    }
    return m;
  };
  /** What the samplers answer. An image is a wave of its own in the uv AND the gradients; the control maps answer at the fragment's own uv only. */
  let at: Spot;
  let tapped: Set<string>;
  const sample = (s: GlslValue, uv: GlslValue, dx: GlslValue = [0, 0], dy: GlslValue = [0, 0]): GlslValue => {
    const name = (s as { sampler: string }).sampler;
    const [u, v] = uv as [number, number];
    // The road grain is the knoll's image at its own repeat: today's shader reads it near a road, the node one everywhere (no soil in it).
    const grain = name === 'uKnoll' && Math.abs(u - at.xz[0] / GRAIN_TILES) + Math.abs(v - at.xz[1] / GRAIN_TILES) < 1e-9;
    if (!grain) tapped.add(name);
    const map = { uControlA: at.a, uControlB: at.b, uMacro: [at.macro, 0, 0, 1] }[name];
    if (map !== undefined) {
      if (Math.abs(u - at.xz[0] / MAP[0]) + Math.abs(v - at.xz[1] / MAP[1]) > 1e-9) throw new Error(`${name} is read at (${u}, ${v}), not at this fragment`);
      return [...map];
    }
    if (name === 'field') return [...FIELD];
    const i = IMAGES.indexOf(name as (typeof IMAGES)[number]);
    if (i < 0) throw new Error(`no image ${name}`);
    const [ax, ay] = dx as [number, number];
    const [bx, by] = dy as [number, number];
    // The repeat is 1, as a wrapped image's is; the gradients shift the wave, so a wrong mip is a wrong colour.
    return [0, 1, 2, 3].map((c) => 0.55 + 0.35 * Math.sin(2 * Math.PI * (u * (1 + (c % 2)) + v * (1 + (i % 3))) + i * 1.7 + c * 0.9 + 9 * (ax + 2 * ay) + 7 * (bx + 3 * by)));
  };
  const host = {
    texture: sample, texture2D: sample, textureGrad: sample,
    dFdx: (x: GlslValue) => (Array.isArray(x) ? x.map((k) => 0.004 * (k as number) + 0.01) : 0.01),
    dFdy: (x: GlslValue) => (Array.isArray(x) ? x.map((k) => 0.003 * (k as number) + 0.02) : 0.02),
    fwidth: () => 0.01,
  };
  const plain = (v: unknown): GlslValue => {
    if (v instanceof THREE.Texture) return { sampler: v.name };
    if (v instanceof THREE.Vector2 || v instanceof THREE.Vector3) return v.toArray();
    if (v instanceof THREE.Color) return [v.r, v.g, v.b];
    if (typeof v === 'number' || typeof v === 'boolean') return v;
    if (Array.isArray(v)) return v as number[];
    return NaN;
  };
  type Drawn = { rgb: number[]; taps: Set<string>; soil: number };
  const legacyRun = (m: GroundMaterial): ((s: Spot) => Drawn) => {
    const src = compiledLegacy(m).fragmentShader;
    const cut = (from: string, to: string): string => {
      const i = src.indexOf(from);
      const j = src.indexOf(to, i);
      if (i < 0 || j < 0) throw new Error(`the legacy shader has no "${from}" .. "${to}"`);
      return src.slice(i, j + to.length);
    };
    const program = glslProgram(
      [cut('float rlAtHash(', '\n}'), cut('vec4 rlAntiTile4(', '\n}'), cut('vec2 rlGuvDx = dFdx(vGroundUv);', 'diffuseColor.rgb *= rlAlbedo * rlMacro;')].join('\n'),
      host
    );
    const given = Object.fromEntries(Object.entries(m.uniforms).map(([k, u]) => [k, plain(u.value)]));
    return (s) => {
      at = s;
      tapped = new Set();
      const read = program({ ...given, diffuseColor: [...s.vertex], vGroundUv: [...s.uv], vRlWorldXZ: [...s.xz], vWallAlbedo: s.wall });
      return { rgb: (read('diffuseColor') as number[]).slice(0, 3), taps: tapped, soil: read('rlW5') as number };
    };
  };
  const nodeRun = async (m: GroundMaterial): Promise<(s: Spot) => Omit<Drawn, 'soil'>> => {
    const { frag, vert, used, renderUpdate } = await compile(m);
    renderUpdate();
    const main = mainOf(frag);
    const from = main.indexOf('{') + 1;
    const to = main.indexOf(';', main.indexOf('DiffuseColor = ')) + 1;
    const program = glslProgram(main.slice(from, to), host);
    const given = Object.fromEntries(used.map((u) => [u.name, plain(u.node.value)]));
    const varying = (attribute: string): string => {
      const name = new RegExp(`(nodeVarying\\d+) = (?:vec4\\( )?${attribute}\\b`).exec(vert)?.[1];
      if (name === undefined) throw new Error(`the vertex shader hands on no ${attribute}`);
      return name;
    };
    const [uv, wall, colour] = [varying('groundUv'), varying('wallAlbedo'), varying('color')];
    return (s) => {
      at = s;
      tapped = new Set();
      const read = program({ ...given, v_positionWorld: [s.xz[0], 0, s.xz[1]], [uv]: [...s.uv], [wall]: s.wall, [colour]: [...s.vertex] });
      return { rgb: (read('DiffuseColor') as number[]).slice(0, 3), taps: tapped };
    };
  };

  it.each([['arid', false], ['green', true]] as const)('%s: the same colour, and the same images read, at 800 fragments', async (_name, green) => {
    // Falsify, one at a time, in mesh.node.ts: any of the slips listed in the commit (a skip on another slot's weight, a height from
    // another image, two texels swapped, a gradient not divided by its tiles, a patch weighed without its 0.5).
    const m = owner(green);
    const legacy = legacyRun(m);
    const node = await nodeRun(m);
    let worst = 0;
    const soil: number[] = [];
    for (const s of spots(800, green ? 5 : 9)) {
      const a = legacy(s);
      const b = node(s);
      soil.push(a.soil);
      expect([...b.taps].sort()).toEqual([...a.taps].sort());
      a.rgb.forEach((x, c) => (worst = Math.max(worst, Math.abs(x - (b.rgb[c] as number)))));
    }
    // The run means something only if it met patches, their edges and bare ground.
    expect(soil.filter((x) => x === 0).length).toBeGreaterThan(40);
    expect(soil.filter((x) => x > 0.02 && x < 0.6).length).toBeGreaterThan(20);
    expect(soil.filter((x) => x > 0.6).length).toBeGreaterThan(20);
    // A quarter of one 8-bit step. What is left (1.4e-4) is today's text rounding three lattice constants to six
    // decimals: with the exact numbers put into that text the two shaders differ by 4e-16.
    expect(worst).toBeLessThan(1e-3);
  });

  it('under a height blend the rock is read on bare sand too, and no other empty slot is', async () => {
    // Falsify: keep the scrub tapped instead of the rock (`slot === 1` read as 2).
    const m = owner(false);
    const record = blendRecord();
    record.field.name = 'field';
    installHeightBlend(m, { ...record, controlA: m.uniforms.uControlA as { value: THREE.Texture } });
    const { taps } = (await nodeRun(m))({ ...(spots(1, 1)[0] as Spot), wall: -1, a: [1, 0, 0, 0], b: [0, 1, 0.5, 0.5], macro: 0.5 });
    expect([...taps].filter((x) => (IMAGES as readonly string[]).includes(x)).sort()).toEqual(['uMottle', 'uRock', 'uSand']);
  });
});

/** An arid height-blend record (no joints), on its neutral placeholder field. */
function blendRecord(): Parameters<typeof installHeightBlend>[1] {
  return {
    field: heightBlendPlaceholder(),
    controlA: { value: new THREE.DataTexture(new Uint8Array([255, 0, 0, 0]), 1, 1) },
    rockTone: new THREE.Color(0.1, 0.2, 0.3), hollowTone: new THREE.Color(0.7, 0.8, 0.9),
    aR: 0.7, aH: 0.6, kH: 0.5, amp: 1, options: { textureEdge: true, joints: false, slope: { loDeg: 8, hiDeg: 26 } },
  };
}

export type { NodeGround };
