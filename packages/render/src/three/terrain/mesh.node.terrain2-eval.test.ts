/**
 * @vitest-environment jsdom
 *
 * GH-3114: the PROGRAM three generates from the node ground's terrain2 graph, run on numbers, against the legacy result.
 *
 * `ground-maths.terrain2.test.ts` proves the shared maths, but it writes its own copy of the wiring; a twin that handed the right
 * helpers the wrong nodes (two control channels swapped, a height read from red, the soil texel taken from the knoll) passed it and
 * every structural spec (the tech-artist's review, 24 Dec: twelve such wirings, all green). So this spec runs the twin itself: it
 * compiles `buildNodeGround` with three's `GLSLNodeBuilder`, interprets the generated `main()` (`glsl-interp.test-support.ts`) one
 * fragment at a time, and compares the colour with `legacy()`, the standalone transcription of the legacy GLSL
 * (`terrain2-legacy-oracle.test-support.ts`).
 *
 * The images are smooth functions of uv, a different one for each, so "which image, at which uv, through which channel" all show
 * in the colour. The oracle evaluates the same functions at positions it works out itself (`legacyHexTaps`, from the legacy text).
 * Everything the oracle is given is a literal written here and then written into the owner's uniform record.
 *
 * With the height-blend STAGE (node only; legacy has no text for it) the oracle adds the stage from its DESIGN's formulas, with
 * literals, and taps every slot: the twin's skips must change no pixel there either. That is the case the first port got wrong
 * (rock skipped where the stage moves weight into it). The shared maths on numbers, with the real `heightBlendStage`, is held to
 * the same oracle, so the twin and the maths cannot be wrong together.
 *
 * The screen-space rates are the spec's too: it tells the program what `dFdx` and `dFdy` of the ground uv and of the world position
 * are, and reads back the two gradients of every explicit-gradient tap (they choose the mip: a wrong one draws shimmer or smear,
 * with every colour here unchanged).
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GroundMaterial } from './mesh';
import { MATERIAL_MATHS } from '../material-maths';
import { buildNodeGround } from './mesh.node';
import { heightBlendStage } from './height-blend';
import { installHeightBlend, type HeightBlendRecord } from './height-blend-record';
import { runGlslMain, type Sampler, type Value } from './glsl-interp.test-support';
import { legacy, legacyHexTaps, type Hex, type Knobs, type Rgb, type Rgba, type Sample, type Stage } from './terrain2-legacy-oracle.test-support';
import { BV, VEC, shared, type V } from './terrain2-number-blend.test-support';

// jsdom has no ImageBitmap; three's texture-node update tests `image instanceof ImageBitmap`.
(globalThis as { ImageBitmap?: unknown }).ImageBitmap ??= class ImageBitmapStub {};

// -- The literals: one arid-like and one green-like ground -----------------------------------------------------------------------------

/** open, rock, scrub, grove, knoll, soil: the uniform stems, in slot order. */
const STEMS = ['Sand', 'Rock', 'Scrub', 'Grove', 'Knoll', 'Soil'] as const;
/** Tiles each image repeats over (open, rock, scrub, grove, knoll, soil), the mottle's, the road grain's, and the map's size. */
const TILES = [4, 3, 2.5, 6, 3.5, 5] as const;
const MOTTLE_TILES = 5;
const GRAIN_TILES = 1.75;
const MAP = [48, 40] as const;

const ARID: Knobs = {
  strength: [1, 1.2, 2, 1, 1.6, 1.4],
  mean: [[0.776, 0.667, 0.541], [0.513, 0.411, 0.315], [0.583, 0.453, 0.307], [0.42, 0.39, 0.3], [0.572, 0.434, 0.298], [0.517, 0.476, 0.413]],
  hasHeight: [1, 1, 1, 0, 1, 1],
  mottleStrength: 0.8,
  mottleMean: [0.622, 0.543, 0.504],
  soilBias: 0,
  soilTone: [0.31, 0.22, 0.14],
  roadOn: 1,
  grainGain: 0.5,
  roadTone: [0.52, 0.45, 0.36],
  shoulderTone: [0.7, 0.66, 0.58],
  rutTone: [0.3, 0.25, 0.2],
  macroAmp: 1,
  macroBright: [1.1, 1.02, 0.9],
  macroDark: [0.9, 0.97, 1.08],
};
/** Green: no mottle (strength 0, the open slot has no height) and a soil bias. */
const GREEN: Knobs = {
  ...ARID,
  mean: [[0.33, 0.42, 0.21], ...ARID.mean.slice(1)],
  hasHeight: [0, 1, 1, 0, 1, 1],
  mottleStrength: 0,
  mottleMean: [1, 1, 1],
  soilBias: 0.12,
  soilTone: [0.24, 0.19, 0.12],
  macroAmp: 0.7,
};

/** An image as a smooth function of uv, a different one for each `seed`: rgb in about [0.1, 0.9], a height byte in [64, 255]. */
const image = (seed: number) => (u: number, v: number): Rgba => {
  const w = (k: number): number => 0.5 + 0.45 * Math.sin(u * (3.1 + 0.9 * seed + k) + v * (2.3 + 0.7 * k + 0.37 * seed) + 1.7 * seed + k);
  return [0.15 + 0.7 * w(0), 0.15 + 0.6 * w(1), 0.1 + 0.5 * w(2), (64 + 191 * w(3)) / 255];
};
const IMAGES: Readonly<Record<string, (u: number, v: number) => Rgba>> = {
  uSand: image(1), uRock: image(2), uScrub: image(3), uGrove: image(4), uKnoll: image(5), uSoil: image(6), uMottle: image(7),
};

/** One fragment: where it is, what the mesh and the control maps say there, and (with a stage) the height-blend field's texel. */
interface Fragment {
  readonly world: readonly [number, number, number];
  readonly groundUv: readonly [number, number];
  /** The screen-space rates of the ground uv and of world xz, each as [d/dx, d/dy]. On a wall the two differ. */
  readonly dUv: readonly [readonly [number, number], readonly [number, number]];
  readonly dWorld: readonly [readonly [number, number], readonly [number, number]];
  readonly wall: number;
  readonly vertexTone: Rgb;
  readonly a: Rgba;
  readonly b: Rgba;
  readonly macro: number;
  readonly field: Rgb;
}

/** A small deterministic stream (a 32-bit LCG). */
function stream(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 4294967296;
  };
}
type Kind = 'open' | 'band' | 'wall' | 'road' | 'soil';
const KINDS: readonly Kind[] = ['open', 'band', 'wall', 'road', 'soil'];
function fragments(seed: number, count: number): Array<{ kind: Kind; f: Fragment }> {
  const r = stream(seed);
  const byte = (): number => Math.floor(r() * 256) / 255;
  return Array.from({ length: count }, (_, i) => {
    const kind = KINDS[i % KINDS.length] as Kind;
    // Control A as shares with exact zeros (what a skip keys on) on about half the channels.
    let a: number[] = [1, 0, 0, 0];
    let knoll = 0;
    if (kind === 'band' || kind === 'road') {
      const parts = [r(), r() < 0.5 ? 0 : r(), r() < 0.5 ? 0 : r(), r() < 0.5 ? 0 : r()];
      const total = parts.reduce((x, y) => x + y, 0);
      a = parts.map((x) => Math.round((x / total) * 255) / 255);
      knoll = r() < 0.5 ? 0 : byte() * 0.5;
    }
    const f: Fragment = {
      world: [r() * MAP[0], r() * 3, r() * MAP[1]],
      groundUv: [r() * 48, r() * 48],
      dUv: [[0.011 + 0.01 * r(), -0.004 * r()], [0.003 * r(), 0.019 + 0.01 * r()]],
      dWorld: [[0.031 + 0.01 * r(), 0.007 * r()], [-0.006 * r(), 0.043 + 0.01 * r()]],
      wall: kind === 'wall' ? r() : -1,
      vertexTone: [0.3 + 0.4 * r(), 0.3 + 0.3 * r(), 0.2 + 0.3 * r()],
      a: a as unknown as Rgba,
      b: [knoll, kind === 'road' ? r() * 0.6 : 1, r(), r()],
      macro: kind === 'soil' ? (128 + Math.floor(r() * 127)) / 255 : byte(),
      field: [r(), r(), r()],
    };
    return { kind, f };
  });
}

/** The oracle's view of a fragment: every texel it needs, each worked out here from the legacy text's own positions. */
function sampleOf(f: Fragment): Sample {
  const [gu, gv] = f.groundUv;
  const at = (name: string, tiles: number): Rgba => (IMAGES[name] as (u: number, v: number) => Rgba)(gu / tiles, gv / tiles);
  const hex = STEMS.slice(1).map((stem, j): Hex => {
    const tiles = TILES[j + 1] as number;
    const taps = legacyHexTaps(gu / tiles, gv / tiles, j + 1);
    const texels = taps.uv.map(([u, v]) => (IMAGES[`u${stem}`] as (u: number, v: number) => Rgba)(u, v)) as unknown as Hex['texels'];
    return { texels, bary: taps.bary };
  }) as unknown as Sample['hex'];
  const sand = at('uSand', TILES[0]);
  const grain = (IMAGES.uKnoll as (u: number, v: number) => Rgba)(f.world[0] / GRAIN_TILES, f.world[2] / GRAIN_TILES);
  return {
    wall: f.wall,
    a: f.a,
    b: f.b,
    macro: f.macro,
    vertexTone: f.vertexTone,
    sand: [sand[0], sand[1], sand[2]],
    mottle: at('uMottle', MOTTLE_TILES),
    hex,
    grain: [grain[0], grain[1], grain[2]],
  };
}

// -- The twin, compiled and run ------------------------------------------------------------------------------------------------------

/** The stage's numbers: arid's own slope band (8 to 26 degrees), the texture edge, no joints. */
const RECORD = { aR: 0.75, aH: 0.45, kH: 0.4, amp: 1, rockTone: [0.36, 0.31, 0.26], hollowTone: [0.22, 0.19, 0.15], slope: { loDeg: 8, hiDeg: 26 } } as const;
const stageOf = (f: Fragment): Stage => ({
  field: f.field,
  rockTone: RECORD.rockTone,
  hollowTone: RECORD.hollowTone,
  rockAmp: 0.75,
  hollowAmp: 0.45,
  soften: 0.4,
  amp: 1,
  slopeLo: 8,
  slopeHi: 26,
});

interface Twin {
  /** Runs one fragment: the colour the program leaves in `DiffuseColor`, and every texture sample it took. */
  readonly run: (f: Fragment) => { readonly colour: Rgb; readonly taps: readonly Tap[] };
}
interface Tap {
  readonly image: string;
  readonly uv: readonly [number, number];
  /** An explicit-gradient tap's two gradients. */
  readonly grad?: readonly [readonly [number, number], readonly [number, number]];
}

async function twinOf(knobs: Knobs, opts: { stage?: boolean; maths?: typeof MATERIAL_MATHS.ground } = {}): Promise<Twin> {
  const owner = new GroundMaterial({ terrain2: true });
  const u = owner.uniforms as Record<string, { value: unknown }>;
  const set = (name: string, value: unknown): void => {
    const slot = u[name];
    if (slot === undefined) throw new Error(`the ground record has no uniform ${name}`);
    const cur = slot.value as { set?: (...xs: number[]) => unknown } | undefined;
    if (Array.isArray(value) && typeof cur?.set === 'function') cur.set(...(value as number[]));
    else slot.value = value;
  };
  // The record, from the literals. Each image is its own texture object: the sampler callback knows an image by it.
  const names = new Map<object, string>();
  const tex = (name: string): THREE.DataTexture => {
    const t = new THREE.DataTexture(new Uint8Array([1, 2, 3, 255]), 1, 1);
    names.set(t, name);
    return t;
  };
  STEMS.forEach((stem, i) => {
    set(`u${stem}`, tex(`u${stem}`));
    set(`u${stem}Strength`, knobs.strength[i]);
    set(`u${stem}Mean`, knobs.mean[i]);
    set(`u${stem}Tiles`, TILES[i]);
  });
  set('uMottle', tex('uMottle'));
  set('uMottleStrength', knobs.mottleStrength);
  set('uMottleMean', knobs.mottleMean);
  set('uMottleTiles', MOTTLE_TILES);
  for (const name of ['uControlA', 'uControlB', 'uMacro']) set(name, tex(name));
  set('uMapSize', MAP);
  set('uSoilTone', knobs.soilTone);
  set('uSoilBias', knobs.soilBias);
  knobs.hasHeight.forEach((h, i) => {
    (u.uT2HasHeight as { value: number[] }).value[i] = h;
  });
  set('uRoadOn', knobs.roadOn);
  set('uRoadGrainGain', knobs.grainGain);
  set('uRoadGrainTiles', GRAIN_TILES);
  set('uRoadTone', knobs.roadTone);
  set('uShoulderTone', knobs.shoulderTone);
  set('uRutTone', knobs.rutTone);
  set('uMacroAmp', knobs.macroAmp);
  set('uMacroBright', knobs.macroBright);
  set('uMacroDark', knobs.macroDark);
  // The relief read is not part of this comparison (the oracle stops at `albedo x macro`): its three amplitudes off.
  for (const name of ['uReliefSlopeGain', 'uReliefContour', 'uReliefTint']) set(name, 0);
  if (opts.stage === true) {
    const record: HeightBlendRecord = {
      field: tex('uHeightBlendField'),
      controlA: u.uControlA as { value: THREE.Texture },
      rockTone: new THREE.Color(...RECORD.rockTone),
      hollowTone: new THREE.Color(...RECORD.hollowTone),
      aR: RECORD.aR,
      aH: RECORD.aH,
      kH: RECORD.kH,
      amp: RECORD.amp,
      // Arid: the texture edge, no joints, its own slope band.
      options: { textureEdge: true, joints: false, slope: RECORD.slope },
    };
    installHeightBlend(owner, record);
  }

  const W = await import('three/webgpu');
  const TSL = await import('three/tsl');
  const ground = buildNodeGround({ W, TSL, maths: opts.maths ?? MATERIAL_MATHS.ground }, owner);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(9).fill(0.5), 3));
  g.setAttribute('wallAlbedo', new THREE.BufferAttribute(new Float32Array([-1, -1, -1]), 1));
  g.setAttribute('groundUv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2));
  const mesh = new THREE.Mesh(g, ground.material);
  const builder = new W.GLSLNodeBuilder(mesh, new W.WebGPURenderer({ forceWebGL: true })) as unknown as {
    scene: THREE.Scene;
    camera: THREE.Camera;
    material: unknown;
    build(): void;
    uniforms: { fragment: Array<{ name: string; node: { value: unknown } }> };
    fragmentShader: string;
  };
  builder.scene = new THREE.Scene();
  builder.camera = new THREE.OrthographicCamera();
  builder.material = ground.material;
  builder.build();
  const frag = builder.fragmentShader;

  // The fragment's inputs, found by their declared TYPE: the twin has one vec2 varying (`groundUv`), one float (`wallAlbedo`) and
  // one vec4 (the vertex colour).
  const varying = (type: string): string => {
    const hits = [...frag.matchAll(/^in (\w+) (nodeVarying\d+);$/gm)].filter((m) => m[1] === type);
    if (hits.length !== 1) throw new Error(`one ${type} varying expected, found ${hits.length}`);
    return (hits[0] as RegExpMatchArray)[2] as string;
  };
  const uvName = varying('vec2');
  const wallName = varying('float');
  const colourName = varying('vec4');
  const uniform = (name: string): Value | Sampler | undefined => {
    const hit = builder.uniforms.fragment.find((x) => x.name === name);
    if (hit === undefined) return undefined;
    const v = hit.node.value as unknown;
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return Number(v);
    if (v !== null && typeof v === 'object') {
      const o = v as { isTexture?: boolean; isColor?: boolean; r?: number; g?: number; b?: number; x?: number; y?: number; z?: number; w?: number };
      if (o.isTexture === true) return v as Sampler;
      if (o.isColor === true) return [o.r as number, o.g as number, o.b as number];
      if (typeof o.x === 'number') return [o.x, o.y, o.z, o.w].filter((c): c is number => typeof c === 'number');
    }
    throw new Error(`the uniform ${name} holds a value this spec does not read`);
  };

  return {
    run: (f) => {
      const taps: Tap[] = [];
      const same = (a: Value, b: readonly number[]): boolean => Array.isArray(a) && a.length === b.length && a.every((x, k) => Math.abs((x as number) - (b[k] as number)) <= 1e-12);
      const env = runGlslMain(frag, {
        until: 'DiffuseColor',
        input: (name) => {
          if (name === 'v_positionWorld') return [...f.world];
          if (name === uvName) return [...f.groundUv];
          if (name === wallName) return f.wall;
          if (name === colourName) return [...f.vertexTone, 1];
          return uniform(name);
        },
        // The rate of a value this fragment knows: the ground uv, or world xz over the grain's repeat. A scalar is the relief
        // contour's (its amplitude is 0 here). Anything else is a derivative this spec has not thought about.
        derivative: (kind, value) => {
          if (typeof value === 'number') return 0;
          if (kind === 'fwidth') throw new Error('fwidth of a vector');
          const k = kind === 'dFdx' ? 0 : 1;
          if (same(value, f.groundUv)) return [...f.dUv[k]];
          if (same(value, [f.world[0] / GRAIN_TILES, f.world[2] / GRAIN_TILES])) return f.dWorld[k].map((d) => d / GRAIN_TILES);
          throw new Error(`${kind} of a value this spec cannot place: ${JSON.stringify(value)}`);
        },
        sample: (sampler, uv, grad) => {
          const name = names.get(sampler);
          if (name === undefined) throw new Error('a sample of a texture this spec did not make');
          taps.push(grad === undefined ? { image: name, uv } : { image: name, uv, grad });
          if (name === 'uControlA') return f.a;
          if (name === 'uControlB') return f.b;
          if (name === 'uMacro') return [f.macro, 0, 0, 1];
          if (name === 'uHeightBlendField') return [...f.field, 1];
          return (IMAGES[name] as (u: number, v: number) => Rgba)(uv[0], uv[1]);
        },
      });
      const c = env.get('DiffuseColor') as readonly number[];
      return { colour: [c[0] as number, c[1] as number, c[2] as number], taps };
    },
  };
}

const TOL = 1e-9;
const agree = (got: readonly number[], want: readonly number[], what: string): void => {
  for (let k = 0; k < 3; k++) {
    const ok = Math.abs((got[k] as number) - (want[k] as number)) <= TOL * Math.max(1, Math.abs(want[k] as number));
    expect(ok, `${what} channel ${k}: ${got[k]} against ${want[k]}`).toBe(true);
  }
};
const count = (taps: ReadonlyArray<{ image: string }>, image: string): number => taps.filter((t) => t.image === image).length;

describe.each([
  ['arid', ARID, 3114],
  ['green', GREEN, 24122026],
] as const)('the generated terrain2 program, run on numbers, against the legacy result (%s)', (theme, knobs, seed) => {
  it('300 fragments agree to 1e-9: tile interiors, bands, walls, road, soil', async () => {
    const twin = await twinOf(knobs);
    const points = fragments(seed, 300);
    for (const [i, p] of points.entries()) agree(twin.run(p.f).colour, legacy(sampleOf(p.f), knobs), `${theme} fragment ${i} (${p.kind})`);
    // The set is not one case: skips, soil, live bands, walls and road surface each occur.
    const n = (pred: (f: Fragment) => boolean): number => points.filter((p) => pred(p.f)).length;
    expect(n((f) => f.wall < 0 && f.a[1] === 0)).toBeGreaterThan(100);
    expect(n((f) => f.wall < 0 && f.a.filter((x) => x > 0).length >= 2)).toBeGreaterThan(50);
    expect(n((f) => f.wall >= 0)).toBe(60);
    expect(n((f) => f.b[1] < 0.3)).toBeGreaterThan(15);
    expect(n((f) => f.wall < 0 && f.a[0] > 0 && (f.macro * 255 - 128) / 127 + knobs.soilBias > 0.45)).toBeGreaterThan(25);
  });

  it('a fragment taps only the slots that have weight: 6 samples on open sand, 3 more for each live hex-tiled slot', async () => {
    const twin = await twinOf(knobs);
    for (const [i, p] of fragments(seed + 1, 200).entries()) {
      const f = p.f;
      const { taps } = twin.run(f);
      const top = f.wall < 0 ? 1 : 0;
      const soil = top * Math.min(Math.max(((f.macro * 255 - 128) / 127 + knobs.soilBias - 0.15) / 0.3, 0), 1);
      // The raw weights, by hand: rock (or a wall's), scrub, grove, knoll, soil.
      const live = [top * f.a[1] + (1 - top) * Math.max(f.wall, 0), top * f.a[2], top * f.a[3], top * f.b[0], top * f.a[0] * soil].map((w) => w > 0);
      const what = `${theme} fragment ${i} (${p.kind})`;
      for (const name of ['uControlA', 'uControlB', 'uMacro', 'uSand', 'uMottle']) expect(count(taps, name), `${what}: ${name}`).toBe(1);
      expect(count(taps, 'uRock'), `${what}: rock`).toBe(live[0] ? 3 : 0);
      expect(count(taps, 'uScrub'), `${what}: scrub`).toBe(live[1] ? 3 : 0);
      expect(count(taps, 'uGrove'), `${what}: grove`).toBe(live[2] ? 3 : 0);
      // The knoll image is also the road's grain, which the branch-free road always taps.
      expect(count(taps, 'uKnoll'), `${what}: knoll`).toBe(1 + (live[3] ? 3 : 0));
      expect(count(taps, 'uSoil'), `${what}: soil`).toBe(live[4] ? 3 : 0);
      expect(taps).toHaveLength(6 + 3 * live.filter(Boolean).length);
    }
  });

  it('samples each image where the legacy program does: the controls and the macro at world / map size, the open image and mottle at their own repeat', async () => {
    const twin = await twinOf(knobs);
    for (const p of fragments(seed + 2, 40)) {
      const f = p.f;
      const { taps } = twin.run(f);
      const where = (image: string): readonly [number, number] => (taps.find((t) => t.image === image) as { uv: readonly [number, number] }).uv;
      for (const name of ['uControlA', 'uControlB', 'uMacro']) {
        expect(where(name)[0]).toBeCloseTo(f.world[0] / 48, 12);
        expect(where(name)[1]).toBeCloseTo(f.world[2] / 40, 12);
      }
      expect(where('uSand')[0]).toBeCloseTo(f.groundUv[0] / 4, 12);
      expect(where('uSand')[1]).toBeCloseTo(f.groundUv[1] / 4, 12);
      expect(where('uMottle')[0]).toBeCloseTo(f.groundUv[0] / 5, 12);
      expect(where('uMottle')[1]).toBeCloseTo(f.groundUv[1] / 5, 12);
    }
  });

  it('gives every explicit-gradient tap the footprint of its own image: the ground uv rate over its tiles, the grain the world rate', async () => {
    const twin = await twinOf(knobs);
    const tilesOf: Readonly<Record<string, number>> = { uSand: 4, uRock: 3, uScrub: 2.5, uGrove: 6, uKnoll: 3.5, uSoil: 5, uMottle: 5 };
    let slotTaps = 0;
    let grainTaps = 0;
    for (const p of fragments(seed + 3, 120)) {
      const f = p.f;
      for (const t of twin.run(f).taps) {
        if (t.image === 'uControlA' || t.image === 'uControlB' || t.image === 'uMacro') {
          expect(t.grad).toBeUndefined();
          continue;
        }
        const grad = t.grad as NonNullable<Tap['grad']>;
        expect(grad, `${t.image} is an explicit-gradient tap`).toBeDefined();
        // The road's grain is the knoll image at world xz over the grain's repeat; every other tap is on the ground uv.
        const isGrain = t.image === 'uKnoll' && Math.abs(t.uv[0] - f.world[0] / 1.75) < 1e-9 && Math.abs(t.uv[1] - f.world[2] / 1.75) < 1e-9;
        const [rate, tiles] = isGrain ? [f.dWorld, 1.75] : [f.dUv, tilesOf[t.image] as number];
        for (const k of [0, 1] as const) {
          expect(grad[k][0]).toBeCloseTo(rate[k][0] / tiles, 12);
          expect(grad[k][1]).toBeCloseTo(rate[k][1] / tiles, 12);
        }
        if (isGrain) grainTaps++;
        else slotTaps++;
      }
    }
    expect(grainTaps).toBe(120);
    expect(slotTaps).toBeGreaterThan(600);
  });
});

describe('the instrument itself', () => {
  it('the oracle moves when a control channel or a height switch does (a comparison blind to them would pass anything)', async () => {
    const twin = await twinOf(ARID);
    const bands = fragments(77, 200).filter((x) => x.kind === 'band').map((x) => x.f);
    expect(bands).toHaveLength(40);
    const differs = (a: Rgb, b: Rgb): boolean => a.some((x, k) => Math.abs(x - (b[k] as number)) > 1e-4);
    let swapMoves = 0;
    let heightMoves = 0;
    for (const p of bands) {
      const base = legacy(sampleOf(p), ARID);
      // Scrub and grove trading places in control A is a different picture, and the twin follows the oracle there too.
      const swapped: Fragment = { ...p, a: [p.a[0], p.a[1], p.a[3], p.a[2]] };
      const want = legacy(sampleOf(swapped), ARID);
      agree(twin.run(swapped).colour, want, 'scrub and grove swapped');
      if (differs(want, base)) swapMoves++;
      if (differs(legacy(sampleOf(p), { ...ARID, hasHeight: [1, 0, 1, 0, 1, 1] }), base)) heightMoves++;
    }
    expect(swapMoves).toBeGreaterThan(15);
    expect(heightMoves).toBeGreaterThan(5);
  });
  it('a variable read before it is set is an ERROR, not a number', () => {
    const program = ['void main() {', '\tif ( ( a > 0.0 ) ) {', '\t\tb = 2.0;', '\t}', '\tc = ( b * 3.0 );', '}'].join('\n');
    const run = (a: number): number => runGlslMain(program, { input: (n) => (n === 'a' ? a : undefined), sample: () => [0, 0, 0, 0] }).get('c') as number;
    expect(run(1)).toBe(6);
    expect(() => run(0)).toThrow(/"b" is read before anything set it/);
  });
  it('reads uint hashes as the GPU does (wrapping multiply, xor, shift), and a form it does not know throws', () => {
    const program = ['void main() {', '\th = ( ( uint( int( x ) ) * 374761393u ) + ( uint( int( y ) ) * 668265263u ) );', '\tk = ( ( h ^ ( h >> 13u ) ) * 1274126177u );', '\tf = ( float( ( ( k ^ ( k >> 16u ) ) >> 8u ) ) / 16777216.0 );', '}'].join('\n');
    const f = runGlslMain(program, { input: (n) => (n === 'x' ? 5100 : n === 'y' ? 4099 : undefined), sample: () => [0, 0, 0, 0] }).get('f') as number;
    // By hand, in 32-bit arithmetic.
    let h = (Math.imul(5100, 374761393) + Math.imul(4099, 668265263)) >>> 0;
    h = Math.imul((h ^ (h >>> 13)) >>> 0, 1274126177) >>> 0;
    expect(f).toBe(((h ^ (h >>> 16)) >>> 8) / 16777216);
    expect(f).toBeGreaterThan(0);
    expect(f).toBeLessThan(1);
    expect(() => runGlslMain('void main() {\n\tfor ( int i = 0; i < 3; i ++ ) {\n\t}\n}', { input: () => undefined, sample: () => [0, 0, 0, 0] })).toThrow(/does not read/);
  });
});

describe('the terrain2 program under the height-blend stage (arid node boots; legacy has no stage)', () => {
  /** The shared maths on numbers with the REAL stage, fed every texel (no skip anywhere). */
  const maths = (f: Fragment): V => {
    const stage = heightBlendStage<V>(
      VEC,
      BV,
      [[f.field[0]], [f.field[1]], [f.field[2]]],
      {
        rockTone: RECORD.rockTone,
        jointTone: [1, 1, 1],
        hollowTone: RECORD.hollowTone,
        rockAmp: [RECORD.aR],
        jointAmp: [0],
        hollowAmp: [RECORD.aH],
        soften: [RECORD.kH],
        amp: [RECORD.amp],
      },
      { textureEdge: true, joints: false, slope: RECORD.slope }
    );
    return shared(sampleOf(f), ARID, 'every texel', undefined, stage);
  };

  it('300 fragments agree with the design-formula oracle to 1e-9, where the stage moves weight into a rock slot whose own weight is 0', async () => {
    const twin = await twinOf(ARID, { stage: true });
    const plain = await twinOf(ARID);
    const points = fragments(1226, 300);
    let movedIntoBareRock = 0;
    for (const [i, p] of points.entries()) {
      const got = twin.run(p.f);
      const want = legacy(sampleOf(p.f), ARID, stageOf(p.f));
      agree(got.colour, want, `fragment ${i} (${p.kind})`);
      // The shared maths with the real stage is held to the same oracle: the twin and the maths cannot be wrong together.
      agree(maths(p.f), want, `the shared maths at fragment ${i} (${p.kind})`);
      // Rock is tapped whether or not its raw weight is 0, and the field is tapped once.
      expect(count(got.taps, 'uRock')).toBe(3);
      expect(count(got.taps, 'uHeightBlendField')).toBe(1);
      const unstaged = plain.run(p.f).colour;
      if (p.f.wall < 0 && p.f.a[1] === 0 && got.colour.some((x, k) => Math.abs(x - (unstaged[k] as number)) > 1e-3)) movedIntoBareRock++;
    }
    // The case the first port got wrong is well represented, not a corner.
    expect(movedIntoBareRock).toBeGreaterThan(40);
  });

  it('a soil patch in a hollow at a road edge agrees too: its tone lies under the hollow and gives way to the road (GH-3085)', async () => {
    // The random fragments above are mostly steep, so none of them has soil, a hollow and part of a road at once.
    const twin = await twinOf(ARID, { stage: true });
    const points = fragments(3085, 300).filter((p) => p.kind === 'soil').map(({ f }): Fragment => ({
      ...f,
      // Road distance across the edge's own band, a gentle slope, and 0.12 to 0.4 of a level below its surroundings.
      b: [0, 0.27 + 0.18 * f.b[2], f.b[2], 0.5],
      field: [0.1 * f.field[0], (128 - 127 * (0.12 + 0.28 * f.field[1])) / 255, f.field[2]],
    }));
    let met = 0;
    for (const [i, f] of points.entries()) {
      const want = legacy(sampleOf(f), ARID, stageOf(f));
      agree(twin.run(f).colour, want, `fragment ${i}`);
      agree(maths(f), want, `the shared maths at fragment ${i}`);
      const bare = legacy(sampleOf(f), { ...ARID, soilTone: f.vertexTone }, stageOf(f));
      if (want.some((x, k) => Math.abs(x - (bare[k] as number)) > 1e-3)) met++;
    }
    // The soil's tone shows on a good share of them, or the agreement says nothing about it.
    expect(points).toHaveLength(60);
    expect(met).toBeGreaterThan(20);
  });

  it('the stage oracle is not a bystander: the rock tone, the hollow tone, the soil and the softening each move it', () => {
    const points = fragments(1226, 300).map((p) => p.f);
    const moves = (other: (f: Fragment) => Stage, among: (f: Fragment) => boolean): number =>
      points.filter(among).filter((f) => {
        const a = legacy(sampleOf(f), ARID, stageOf(f));
        const b = legacy(sampleOf(f), ARID, other(f));
        return a.some((x, k) => Math.abs(x - (b[k] as number)) > 1e-4);
      }).length;
    const top = (f: Fragment): boolean => f.wall < 0;
    expect(moves((f) => ({ ...stageOf(f), rockTone: [0.9, 0.1, 0.1] }), top)).toBeGreaterThan(100);
    expect(moves((f) => ({ ...stageOf(f), hollowTone: [0.9, 0.1, 0.1] }), top)).toBeGreaterThan(10);
    expect(moves((f) => ({ ...stageOf(f), soften: 1 }), top)).toBeGreaterThan(10);
    expect(moves((f) => ({ ...stageOf(f), amp: 0 }), top)).toBeGreaterThan(150);
    // With amp 0 the stage is the plain terrain2 ground exactly (and the skips are back, invisibly).
    for (const f of points) agree(legacy(sampleOf(f), ARID, { ...stageOf(f), amp: 0 }), legacy(sampleOf(f), ARID), 'amp 0');
    // Soil shows under the stage on a good share of fragments, with a share that is not a half.
    const soilShare = (f: Fragment): number => Math.min(Math.max(((f.macro * 255 - 128) / 127 - 0.15) / 0.3, 0), 1);
    expect(points.filter((f) => top(f) && f.a[0] > 0 && soilShare(f) > 0.05 && soilShare(f) < 0.95 && Math.abs(soilShare(f) - 0.5) > 0.1).length).toBeGreaterThan(8);
  });

  it('the other four hex-tiled slots are still skipped under the stage', async () => {
    const twin = await twinOf(ARID, { stage: true });
    const open = fragments(1227, 100).filter((p) => p.kind === 'open' && (p.f.macro * 255 - 128) / 127 < 0.15);
    expect(open.length).toBeGreaterThan(5);
    for (const p of open) {
      const { taps } = twin.run(p.f);
      for (const name of ['uScrub', 'uGrove', 'uSoil']) expect(count(taps, name)).toBe(0);
      expect(count(taps, 'uKnoll')).toBe(1);
      // Two controls, the macro, the field, the open image, the mottle, the grain, and rock's three.
      expect(taps).toHaveLength(10);
    }
  });
});
