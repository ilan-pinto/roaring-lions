/**
 * @vitest-environment jsdom
 *
 * GH-3114: the node ground draws the terrain2 ground, read from its graph and from the programs three builds from it.
 *
 * terrain2 is the default ground on arid and green maps at `high` and `medium` (22 Nov 2026). On the legacy path its open slot is
 * the wind-ripple image tapped ONCE (the lead, round 3: keep the ripples), with the CC0 aerial image under it as a mottle, and dry
 * soil takes open ground where the macro field is high (`mesh.ts`'s `terrain2BlendGlsl`). Until GH-3114 the node twin hex-tiled all
 * five slots, the open one included, and tapped neither the mottle nor the soil: three offset copies of the ripple image blended
 * into one, no 5-tile mottle, no soil patches, which is the flatter sand the issue reports.
 *
 * What is checked here is the WIRING: which images are tapped, how often and where (inside or outside a skip), which uniforms reach
 * which part of the blend, and that the record drives the twin. What the blend COMPUTES is `ground-maths.terrain2.test.ts`, on
 * numbers against the legacy result. The plain owner's graph is frozen byte for byte in `mesh.node.anti-tile.test.ts`.
 *
 * The first block is the LEGACY side, read from its program text.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GroundMaterial, terrain2BlendGlsl } from './mesh';
import { MATERIAL_MATHS } from '../material-maths';
import { buildNodeGround, GROUND_WET_TERM, type NodeGround } from './mesh.node';
import { antiTileWeights } from './anti-tile';
import { assertNoImplicitSampleInConditional } from '../sample-uniformity';
import { censusUnported, PORTED_MATERIAL_KEYS } from '../backend/unported';
import { legacyTwinSlot } from '../node-material-adoption';
import { heightBlendPlaceholder, installHeightBlend } from './height-blend-record';

// jsdom has no ImageBitmap; three's texture-node update tests `image instanceof ImageBitmap`.
(globalThis as { ImageBitmap?: unknown }).ImageBitmap ??= class ImageBitmapStub {};

type Maths = typeof MATERIAL_MATHS.ground;
interface Built {
  readonly frag: string;
  readonly ground: NodeGround;
  readonly mesh: THREE.Mesh;
  /** The fragment's uniforms as three named them (`nodeUniformN`), each with its node. */
  readonly used: ReadonlyArray<{ readonly name: string; readonly node: unknown }>;
  /** Runs every node update three would run for one render of this object. */
  readonly renderUpdate: () => void;
}

/** The attributes `toGeometry` gives a ground chunk. */
function groundGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(9).fill(0.5), 3));
  g.setAttribute('wallAlbedo', new THREE.BufferAttribute(new Float32Array([-1, -1, -1]), 1));
  g.setAttribute('groundUv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2));
  return g;
}

/**
 * The twin of `owner`, COMPILED to GLSL by three's own node builder (no GPU; `mesh.node.anti-tile.test.ts`'s harness). The graph is
 * a `Fn`, so its taps exist only once a builder has run it: `textures` is empty before that, and a reading taken then is 0 for
 * every name, which is what the control spec below is for.
 */
async function compile(owner: GroundMaterial, maths: Maths = MATERIAL_MATHS.ground): Promise<Built> {
  const W = await import('three/webgpu');
  const TSL = await import('three/tsl');
  const ground = buildNodeGround({ W, TSL, maths }, owner);
  const mesh = new THREE.Mesh(groundGeometry(), ground.material);
  const r = new W.WebGPURenderer({ forceWebGL: true });
  const builder = new W.GLSLNodeBuilder(mesh, r) as unknown as {
    scene: THREE.Scene;
    camera: THREE.Camera;
    material: unknown;
    build(): void;
    updateNodes: Array<{ update(frame: unknown): void }>;
    uniforms: { fragment: Array<{ name: string; node: unknown }> };
    fragmentShader: string;
  };
  builder.scene = new THREE.Scene();
  builder.camera = new THREE.OrthographicCamera();
  builder.material = ground.material;
  builder.build();
  const frame = { camera: builder.camera, scene: builder.scene, renderer: r, object: mesh, material: ground.material };
  const renderUpdate = (): void => {
    for (const n of builder.updateNodes) n.update(frame);
  };
  return { frag: builder.fragmentShader, ground, mesh, used: builder.uniforms.fragment, renderUpdate };
}

/** The twin's WGSL fragment, from three's `WGSLNodeBuilder` over a stubbed device (`mesh.node.anti-tile.test.ts`'s `compileWgsl`). */
async function compileWgsl(owner: GroundMaterial): Promise<string> {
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
  const builder = new Builder(mesh, r) as { scene: THREE.Scene; camera: THREE.Camera; material: unknown; build(): void; fragmentShader: string };
  builder.scene = new THREE.Scene();
  builder.camera = new THREE.OrthographicCamera();
  builder.material = ground.material;
  builder.build();
  return builder.fragmentShader;
}

/** How many times the twin taps the texture uniform `name`. */
const taps = (g: NodeGround, name: string): number => g.textures[name]?.length ?? 0;

/**
 * The SKIP blocks of a generated fragment: every `if` whose test is `<one variable> > 0.0`, as [first line, last line] of its body,
 * found by indentation (three's builders write one statement a line and close a block at its opener's indent).
 */
function skipBlocks(lines: readonly string[]): Array<{ from: number; to: number }> {
  const blocks: Array<{ from: number; to: number }> = [];
  for (let i = 0; i < lines.length; i++) {
    const open = /^(\s*)if \( \( ?nodeVar\d+ > 0\.0 ?\) \) \{\s*$/.exec(lines[i] as string);
    if (!open) continue;
    const close = `${open[1]}}`;
    let j = i + 1;
    while (j < lines.length && (lines[j] as string).trimEnd() !== close) j++;
    blocks.push({ from: i + 1, to: j - 1 });
    i = j;
  }
  return blocks;
}
const mainLines = (src: string, entry: string): string[] => src.slice(src.indexOf(entry)).split('\n');

describe('the terrain2 open ground on the LEGACY path (the reference)', () => {
  const blend = terrain2BlendGlsl();
  const count = (needle: string): number => blend.split(needle).length - 1;
  it('taps the open image once, plainly, and hex-tiles the other four', () => {
    expect(count('textureGrad(uSand,')).toBe(1);
    expect(count('rlAntiTile4(uSand,')).toBe(0);
    for (const stem of ['Rock', 'Scrub', 'Grove', 'Knoll']) expect(count(`rlAntiTile4(u${stem},`)).toBe(1);
  });
  it('lays the mottle under the open image and gives soil its own slot', () => {
    expect(count('textureGrad(uMottle,')).toBe(1);
    expect(blend).toContain('rlSandH.rgb *= mix(vec3(1.0), rlMot.rgb / uMottleMean, uMottleStrength);');
    expect(count('rlAntiTile4(uSoil,')).toBe(1);
    expect(blend).toContain('+ rlW5 * (rlF5 - 1.0)');
  });
  it('skips the five hex-tiled slots on a zero raw weight, and salts them 1 to 5', () => {
    ['Rock', 'Scrub', 'Grove', 'Knoll'].forEach((stem, j) => {
      expect(blend).toMatch(new RegExp(`if \\(rlAtW\\[${j + 1}\\] > 0\\.0\\) rl${stem}H = rlAntiTile4\\(u${stem}, [^;]*, u${stem}Mean, ${j + 1}\\);`));
    });
    expect(blend).toMatch(/if \(rlAtW\[5\] > 0\.0\) rlSoilH = rlAntiTile4\(uSoil, [^;]*, uSoilMean, 5\);/);
  });
});

describe('the terrain2 open ground on the NODE path: what is tapped (GH-3114)', () => {
  it('a plain owner taps each slot once and nothing of terrain2 (the control)', async () => {
    const { ground } = await compile(new GroundMaterial());
    for (const name of ['uSand', 'uRock', 'uScrub', 'uGrove']) expect(taps(ground, name)).toBe(1);
    // The knoll: its slot and the road's grain.
    expect(taps(ground, 'uKnoll')).toBe(2);
    for (const name of ['uMottle', 'uSoil']) expect(taps(ground, name)).toBe(0);
    expect(Object.keys(ground.numbers).filter((k) => /Soil|Mottle|T2/.test(k))).toEqual([]);
  });
  it('taps the open image ONCE: the ripples are not blended from three offset copies', async () => {
    const { ground } = await compile(new GroundMaterial({ terrain2: true }));
    expect(taps(ground, 'uSand')).toBe(1);
  });
  it('taps the mottle that lies under the open image', async () => {
    const { ground } = await compile(new GroundMaterial({ terrain2: true }));
    expect(taps(ground, 'uMottle')).toBe(1);
  });
  it('taps the soil that takes open ground where the macro field is high', async () => {
    const { ground } = await compile(new GroundMaterial({ terrain2: true }));
    expect(taps(ground, 'uSoil')).toBe(3);
  });
  it('hex-tiles rock, scrub, grove and knoll, and taps the controls and the macro field once each', async () => {
    const { ground } = await compile(new GroundMaterial({ terrain2: true }));
    for (const name of ['uRock', 'uScrub', 'uGrove']) expect(taps(ground, name)).toBe(3);
    // The knoll: three hex taps and the road's grain tap.
    expect(taps(ground, 'uKnoll')).toBe(4);
    for (const name of ['uControlA', 'uControlB', 'uMacro']) expect(taps(ground, name)).toBe(1);
  });
});

describe('the skips, in the programs three builds (GLSL for WebGL2, WGSL for WebGPU)', () => {
  it('GLSL: 18 explicit-gradient taps, 15 of them three to a skip block; the open image, the mottle and the grain are never skipped', async () => {
    const { frag } = await compile(new GroundMaterial({ terrain2: true }));
    const lines = mainLines(frag, 'void main()');
    const blocks = skipBlocks(lines);
    expect(blocks).toHaveLength(5);
    const grads = lines.flatMap((l, i) => (/\btextureGrad\(/.test(l) ? [i] : []));
    expect(grads).toHaveLength(18);
    for (const b of blocks) expect(grads.filter((i) => i >= b.from && i <= b.to)).toHaveLength(3);
    // The three that are outside every block each sample a DIFFERENT image: the open one, the mottle, and the knoll's (the grain).
    const outside = grads.filter((i) => !blocks.some((b) => i >= b.from && i <= b.to));
    const sampler = (i: number): string => (/textureGrad\( ?(\w+)/.exec(lines[i] as string) as RegExpExecArray)[1] as string;
    expect(new Set(outside.map(sampler)).size).toBe(3);
    // Five skipped images, each its own.
    expect(new Set(blocks.map((b) => sampler(grads.find((i) => i >= b.from && i <= b.to) as number))).size).toBe(5);
  });
  it('GLSL: every image is sampled at its OWN repeat (each tap divides the screen gradients by that image\'s tiles)', async () => {
    // Sentinels on the record before the twin is built: an image of its own and a repeat of its own for every slot, so a compiled
    // uniform is identified by what it holds.
    const owner = new GroundMaterial({ terrain2: true });
    const u = owner.uniforms as Record<string, { value: unknown }>;
    const images = ['uSand', 'uMottle', 'uRock', 'uScrub', 'uGrove', 'uKnoll', 'uSoil'];
    images.forEach((image, i) => {
      (u[image] as { value: unknown }).value = new THREE.DataTexture(new Uint8Array([i, i, i, 255]), 1, 1);
      (u[`${image}Tiles`] as { value: unknown }).value = 101 + i;
    });
    const { frag, used } = await compile(owner);
    const nameOf = (value: unknown): string => {
      const hits = used.filter((x) => (x.node as { value?: unknown }).value === value);
      expect(hits, `one compiled uniform holds ${String(value)}`).toHaveLength(1);
      return (hits[0] as { name: string }).name;
    };
    const lines = mainLines(frag, 'void main()');
    for (const image of images) {
      const sampler = nameOf((u[image] as { value: unknown }).value);
      const t = nameOf((u[`${image}Tiles`] as { value: unknown }).value);
      const calls = lines.filter((l) => l.includes(`textureGrad( ${sampler},`));
      // The knoll image is also the road's grain, at the grain's repeat: that fourth tap is not one of the slot's.
      const own = calls.filter((l) => l.includes(`/ vec2( ${t} ) ), ( `) && l.trimEnd().endsWith(`/ vec2( ${t} ) ) );`));
      expect(own, `${image} by its own tiles`).toHaveLength(image === 'uKnoll' ? 3 : calls.length);
      expect(calls.length, image).toBe(image === 'uSand' || image === 'uMottle' ? 1 : image === 'uKnoll' ? 4 : 3);
    }
  });
  it('GLSL: each skip tests its OWN slot weight and taps its own image, in slot order (rock, scrub, grove, knoll, soil)', async () => {
    const owner = new GroundMaterial({ terrain2: true });
    const u = owner.uniforms as Record<string, { value: unknown }>;
    const tiled = ['uRock', 'uScrub', 'uGrove', 'uKnoll', 'uSoil'];
    tiled.forEach((image, i) => {
      (u[image] as { value: unknown }).value = new THREE.DataTexture(new Uint8Array([i, i, i, 255]), 1, 1);
    });
    const { frag, used } = await compile(owner);
    const lines = mainLines(frag, 'void main()');
    const blocks = skipBlocks(lines);
    // The six raw weights are the LAST six float variables the graph sets to 0.0 and then assigns, in order, before the first skip
    // (the graph sets one more of its own before them).
    const first = (blocks[0] as { from: number }).from;
    const rawVars = lines
      .slice(0, first)
      .flatMap((l) => {
        const m = /^\s*(nodeVar\d+) = 0\.0;\s*$/.exec(l);
        return m ? [m[1] as string] : [];
      })
      .slice(-6);
    expect(rawVars).toHaveLength(6);
    const tested = blocks.map((b) => (/if \( \( ?(nodeVar\d+) > 0\.0/.exec(lines[b.from - 1] as string) as RegExpExecArray)[1]);
    expect(tested).toEqual(rawVars.slice(1));
    blocks.forEach((b, k) => {
      const hits = used.filter((x) => (x.node as { value?: unknown }).value === (u[tiled[k] as string] as { value: unknown }).value);
      expect(hits).toHaveLength(1);
      const body = lines.slice(b.from, b.to + 1).filter((l) => /\btextureGrad\(/.test(l));
      expect(body.every((l) => l.includes(`textureGrad( ${(hits[0] as { name: string }).name},`)), `skip ${k} taps ${tiled[k]}`).toBe(true);
    });
  });
  it('GLSL: the implicit-gradient taps (the two controls and the macro field) are all emitted before the first skip', async () => {
    const { frag } = await compile(new GroundMaterial({ terrain2: true }));
    const lines = mainLines(frag, 'void main()');
    const first = (skipBlocks(lines)[0] as { from: number }).from;
    const implicit = lines.flatMap((l, i) => (/= texture\(/.test(l) ? [i] : []));
    expect(implicit).toHaveLength(3);
    for (const i of implicit) expect(i).toBeLessThan(first);
    expect(() => assertNoImplicitSampleInConditional(frag)).not.toThrow();
  });
  it('GLSL: nothing computed only inside a skip is read outside it, or inside another skip', async () => {
    // The spec that RUNS the program (`mesh.node.terrain2-eval.test.ts`) throws on any such read along the paths it takes; this one
    // reads the text, so it holds for every path at once.
    const { frag } = await compile(new GroundMaterial({ terrain2: true }));
    const lines = mainLines(frag, 'void main()');
    const blocks = skipBlocks(lines);
    const blockOf = (i: number): number => blocks.findIndex((b) => i >= b.from && i <= b.to);
    const assigned = (l: string): string | undefined => /^\s*(nodeVar\d+)\s*=/.exec(l)?.[1];
    /** Each variable's home: the one skip that assigns it, or -1 when anything outside a skip does. */
    const home = new Map<string, number>();
    lines.forEach((l, i) => {
      const v = assigned(l);
      if (v === undefined) return;
      const b = blockOf(i);
      const seen = home.get(v);
      home.set(v, seen === undefined || seen === b ? b : -1);
    });
    const onlyInside = [...home].filter(([, b]) => b >= 0);
    // Each block is real work (the lattice, two hashes a patch, three taps, the height weights) ...
    expect(onlyInside.length).toBeGreaterThan(200);
    // ... and exactly one variable a block crosses its edge: the slot's texel, which is set to (mean, 0) before the `if`.
    const crossing = new Set(lines.flatMap((l, i) => (blockOf(i) >= 0 && assigned(l) !== undefined && home.get(assigned(l) as string) === -1 ? [assigned(l) as string] : [])));
    expect(crossing.size).toBe(5);
    const leaks = lines.flatMap((l, i) => (l.match(/nodeVar\d+/g) ?? []).filter((v) => (home.get(v) ?? -1) >= 0 && home.get(v) !== blockOf(i)));
    expect(leaks).toEqual([]);
  });
  it('WGSL: the same 18 explicit-gradient taps, 15 inside the five skips, and no implicit-gradient sample in a conditional', async () => {
    const wgsl = await compileWgsl(new GroundMaterial({ terrain2: true }));
    expect(() => assertNoImplicitSampleInConditional(wgsl)).not.toThrow();
    const lines = mainLines(wgsl, 'fn main(');
    const blocks = skipBlocks(lines);
    expect(blocks).toHaveLength(5);
    const grads = lines.flatMap((l, i) => (/\btextureSampleGrad\(/.test(l) ? [i] : []));
    expect(grads).toHaveLength(18);
    for (const b of blocks) expect(grads.filter((i) => i >= b.from && i <= b.to)).toHaveLength(3);
    const implicit = lines.flatMap((l, i) => (/\btextureSample\(/.test(l) ? [i] : []));
    expect(implicit).toHaveLength(3);
    for (const i of implicit) expect(i).toBeLessThan((blocks[0] as { from: number }).from);
  });
});

describe('the twin wires the terrain2 parts into the shared maths', () => {
  it('hands each helper its own uniforms: the soil bias, the mottle, the six height switches, the slot salts 1 to 5', async () => {
    const owner = new GroundMaterial({ terrain2: true });
    const real = MATERIAL_MATHS.ground;
    const seen = {
      rawBias: [] as unknown[],
      rawFive: 0,
      mottle: [] as unknown[][],
      hexWeights: [] as unknown[],
      slotHas: [] as unknown[],
      salts: [] as number[],
      blend: null as null | { t2: Record<string, unknown>; slotTexels: unknown[]; macro: unknown },
    };
    const maths: Maths = {
      ...real,
      antiTile: {
        ...real.antiTile,
        offset: ((o, io, ix, iy, slot) => {
          seen.salts.push(slot);
          return real.antiTile.offset(o, io, ix, iy, slot);
        }) as typeof real.antiTile.offset,
      },
      terrain2: {
        ...real.terrain2,
        rawWeights: ((o, five, top, m, bias) => {
          seen.rawBias.push(bias);
          seen.rawFive = five.length;
          return real.terrain2.rawWeights(o, five, top, m, bias);
        }) as typeof real.terrain2.rawWeights,
        mottledOpen: ((o, one3, open, mottle, mean, strength) => {
          seen.mottle.push([mean, strength]);
          return real.terrain2.mottledOpen(o, one3, open, mottle, mean, strength);
        }) as typeof real.terrain2.mottledOpen,
        hexHeightBlend: ((o, weights, bary, h) => {
          seen.hexWeights.push(weights);
          return real.terrain2.hexHeightBlend(o, weights, bary, h);
        }) as typeof real.terrain2.hexHeightBlend,
        slotHeight: ((o, has, h) => {
          seen.slotHas.push(has);
          return real.terrain2.slotHeight(o, has, h);
        }) as typeof real.terrain2.slotHeight,
      },
      groundBlend: ((...args: Parameters<typeof real.groundBlend>) => {
        seen.blend = { t2: args[6] as never, slotTexels: args[3].slotTexels as unknown[], macro: args[3].macroTexel };
        return real.groundBlend(...args);
      }) as typeof real.groundBlend,
    };
    const { ground } = await compile(owner, maths);
    const n = ground.numbers;
    expect(seen.rawFive).toBe(5);
    expect(seen.rawBias).toEqual([n.uSoilBias]);
    expect(seen.mottle).toHaveLength(1);
    expect((seen.mottle[0] as unknown[])[0] === n.uMottleMean && (seen.mottle[0] as unknown[])[1] === n.uMottleStrength).toBe(true);
    // Five hex-tiled slots, each with the anti-tile weights and its own salt at each of its three patches.
    expect(seen.hexWeights).toHaveLength(5);
    for (const w of seen.hexWeights) expect(w === antiTileWeights).toBe(true);
    expect(seen.salts).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5]);
    // The six height switches, in slot order then soil.
    expect(seen.slotHas).toHaveLength(6);
    seen.slotHas.forEach((h, i) => expect(h === n[`uT2HasHeight[${i}]`], `height switch ${i}`).toBe(true));
    // The blend: five slot texels, the soil's parts as a seventh argument, six heights and six raw weights.
    const blend = seen.blend as unknown as { t2: Record<string, unknown>; slotTexels: unknown[]; macro: unknown };
    expect(blend.slotTexels).toHaveLength(5);
    expect(blend.t2.soilMean === n.uSoilMean, 'soil mean').toBe(true);
    expect(blend.t2.soilStrength === n.uSoilStrength, 'soil strength').toBe(true);
    expect(blend.t2.soilTone === n.uSoilTone, 'soil tone').toBe(true);
    expect(blend.t2.soilBias === n.uSoilBias, 'soil bias').toBe(true);
    expect(blend.t2.heights).toHaveLength(6);
    expect(blend.t2.raw).toHaveLength(6);
    expect((blend.macro as { node?: { value?: unknown } }).node?.value === owner.uniforms.uMacro?.value, 'the one macro tap').toBe(true);
  });
  it('a plain owner calls none of the terrain2 helpers and hands the blend no terrain2 parts', async () => {
    const real = MATERIAL_MATHS.ground;
    let calls = 0;
    let parts: unknown = 'never called';
    const counted = <F extends (...a: never[]) => unknown>(f: F): F =>
      ((...a: never[]) => {
        calls++;
        return f(...a);
      }) as F;
    const maths: Maths = {
      ...real,
      terrain2: {
        controlWeights: counted(real.terrain2.controlWeights),
        rawWeights: counted(real.terrain2.rawWeights),
        heightOfAlpha: counted(real.terrain2.heightOfAlpha),
        mottledOpen: counted(real.terrain2.mottledOpen),
        hexHeightBlend: counted(real.terrain2.hexHeightBlend),
        slotHeight: counted(real.terrain2.slotHeight),
      },
      groundBlend: ((...a: Parameters<typeof real.groundBlend>) => {
        parts = a[6];
        return real.groundBlend(...a);
      }) as typeof real.groundBlend,
    };
    for (const opts of [{}, { antiTile: true }, { wet: true }]) {
      await compile(new GroundMaterial(opts), maths);
      expect(calls, JSON.stringify(opts)).toBe(0);
      expect(parts, JSON.stringify(opts)).toBeUndefined();
    }
  });
});

describe('the record drives the terrain2 twin', () => {
  it('a number, a height switch written in place, and a replaced image all reach the twin on the next render', async () => {
    const owner = new GroundMaterial({ terrain2: true });
    const { ground, renderUpdate } = await compile(owner);
    const n = ground.numbers as Record<string, { value: unknown }>;
    const u = owner.uniforms as Record<string, { value: unknown }>;
    const tex = ground.textures as Record<string, ReadonlyArray<{ value: unknown }>>;
    // As built: no height anywhere (the loader has not run), and whatever the record holds.
    for (let i = 0; i < 6; i++) expect((n[`uT2HasHeight[${i}]`] as { value: unknown }).value).toBe(0);
    // What the loader and the theme do (`ThreeRenderer`): numbers, the height switches IN PLACE, and the two late images.
    (u.uSoilBias as { value: unknown }).value = 0.12;
    (u.uMottleStrength as { value: unknown }).value = 0.8;
    (u.uSoilStrength as { value: unknown }).value = 1.4;
    ((u.uT2HasHeight as { value: number[] }).value)[0] = 1;
    ((u.uT2HasHeight as { value: number[] }).value)[5] = 1;
    const soil = new THREE.DataTexture(new Uint8Array([1, 2, 3, 255]), 1, 1);
    const mottle = new THREE.DataTexture(new Uint8Array([4, 5, 6, 255]), 1, 1);
    (u.uSoil as { value: unknown }).value = soil;
    (u.uMottle as { value: unknown }).value = mottle;
    renderUpdate();
    expect((n.uSoilBias as { value: unknown }).value).toBe(0.12);
    expect((n.uMottleStrength as { value: unknown }).value).toBe(0.8);
    expect((n.uSoilStrength as { value: unknown }).value).toBe(1.4);
    expect([0, 1, 2, 3, 4, 5].map((i) => (n[`uT2HasHeight[${i}]`] as { value: unknown }).value)).toEqual([1, 0, 0, 0, 0, 1]);
    expect((tex.uSoil as ReadonlyArray<{ value: unknown }>).map((t) => t.value === soil)).toEqual([true, true, true]);
    expect((tex.uMottle as ReadonlyArray<{ value: unknown }>).map((t) => t.value === mottle)).toEqual([true]);
  });
});

describe('a terrain2 ground with the height-blend stage (GH-1226, node only)', () => {
  it('compiles on both builders with rock unskipped, the stage is handed to the blend, and its field tap is outside every skip', async () => {
    const owner = new GroundMaterial({ terrain2: true });
    installHeightBlend(owner, {
      field: heightBlendPlaceholder(),
      controlA: { value: new THREE.DataTexture(new Uint8Array([255, 0, 0, 0]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType) },
      rockTone: new THREE.Color(0.1, 0.2, 0.3),
      jointTone: new THREE.Color(0.4, 0.5, 0.6),
      hollowTone: new THREE.Color(0.7, 0.8, 0.9),
      aR: 0.75,
      aJ: 0.6,
      aH: 0.45,
      kH: 0.4,
      amp: 1,
      options: { textureEdge: true, joints: true },
    });
    const real = MATERIAL_MATHS.ground;
    let stage: unknown;
    const maths: Maths = {
      ...real,
      groundBlend: ((...a: Parameters<typeof real.groundBlend>) => {
        stage = a[5];
        return real.groundBlend(...a);
      }) as typeof real.groundBlend,
    };
    const { frag, ground } = await compile(owner, maths);
    expect(typeof stage).toBe('function');
    expect(taps(ground, 'uHeightBlendField')).toBe(1);
    const lines = mainLines(frag, 'void main()');
    const blocks = skipBlocks(lines);
    // FOUR skips: the stage moves weight into rock where rock's own weight is 0, so rock is always tapped under it.
    expect(blocks).toHaveLength(4);
    const grads = lines.flatMap((l, i) => (/\btextureGrad\(/.test(l) ? [i] : []));
    expect(grads).toHaveLength(18);
    expect(grads.filter((i) => blocks.some((b) => i >= b.from && i <= b.to))).toHaveLength(12);
    // The controls, the macro field and the stage's field: four implicit-gradient taps, none inside a skip.
    const implicit = lines.flatMap((l, i) => (/= texture\(/.test(l) ? [i] : []));
    expect(implicit).toHaveLength(4);
    for (const i of implicit) expect(blocks.some((b) => i >= b.from && i <= b.to)).toBe(false);
    expect(() => assertNoImplicitSampleInConditional(frag)).not.toThrow();
    const wgsl = await compileWgsl(owner);
    expect(() => assertNoImplicitSampleInConditional(wgsl)).not.toThrow();
    expect(skipBlocks(mainLines(wgsl, 'fn main('))).toHaveLength(4);
  });
});

describe('a terrain2 owner is a ported ground', () => {
  it('names no unported term, is adopted as the ground, and the census finds nothing partial', async () => {
    const owner = new GroundMaterial({ terrain2: true });
    const { mesh } = await compile(owner);
    expect((mesh.material as THREE.Material).userData.rlUnportedTerms).toBeUndefined();
    expect(legacyTwinSlot(owner)).toBe('ground');
    expect(PORTED_MATERIAL_KEYS.has(owner.customProgramCacheKey())).toBe(true);
    const scene = new THREE.Scene();
    scene.add(mesh);
    expect(censusUnported(scene).filter((r) => r.kind === 'partial')).toEqual([]);
  });
  it('a wet owner still names its wet terms, and only those', async () => {
    const { mesh } = await compile(new GroundMaterial({ wet: true, terrain2: true }));
    expect((mesh.material as THREE.Material).userData.rlUnportedTerms).toEqual([GROUND_WET_TERM]);
  });
});
