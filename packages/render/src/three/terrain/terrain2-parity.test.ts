/**
 * GH-3085: the dry-soil patches are the same patches, in the same places and the same tone, on both graphics paths.
 *
 * The LEFT side is today's shader itself: the terrain2 ground's own fragment text, read out of the compiled `GroundMaterial` and run
 * on numbers by `runGlsl` below (its texture taps answered from a table). The RIGHT side is `groundBlend`, the one body the node
 * ground runs on TSL nodes, given the same taps and knobs. Neither side computes the other's answer, and the literal cases at the
 * end tie both to hand-worked numbers. Each spec names its one-line falsification.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { NUMBER_OPS } from '../fog-ops';
import { GroundMaterial, TERRAIN2_HEADER_GLSL } from './mesh';
import { groundBlend, type GroundKnobs, type GroundTaps, type GroundTerrain2 } from './ground-maths';
import { ROAD_DISTANCE_RANGE_TILES } from './control-map';
import { ANTI_TILE_LUMA_BIAS, antiTileWeights } from './anti-tile';
import { heightOfAlpha, hexHeightBlend, mottledOpen, slotHeight } from './terrain2';
import { compiledLegacy, programOf } from './height-blend-pins.support';

const o = NUMBER_OPS;

/** One fragment, ONE colour channel (every image is grey, so a texel, its mean and its luminance are one number). */
interface Frag {
  /** Raw texels (0..1) of open, rock, scrub, grove, knoll, soil, and the mottle; the heights as DECODED 0..1. */
  readonly texel: readonly number[];
  readonly height: readonly number[];
  readonly mottle: number;
  readonly mean: readonly number[];
  readonly mottleMean: number;
  readonly strength: readonly number[];
  readonly mottleStrength: number;
  readonly hasHeight: readonly number[];
  readonly a: readonly [number, number, number, number];
  readonly b: readonly [number, number, number, number];
  readonly wall: number;
  readonly macro: number;
  readonly grain: number;
  readonly bias: number;
  readonly vertex: number;
  readonly soilTone: number;
}
const ROAD = 0.62;
const SHOULDER = 0.7;
const RUT = 0.3;
const BRIGHT = 1.04;
const DARK = 0.95;

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
  rgb: number;
}

/** Today's terrain2 blend, from the compiled shader: everything between the ground uv's derivatives and the last multiply. */
const LEGACY_BLEND = ((): string => {
  const src = compiledLegacy(new GroundMaterial({ terrain2: true })).fragmentShader;
  const from = src.indexOf('vec2 rlGuvDx = dFdx(vGroundUv);');
  const end = 'diffuseColor.rgb *= rlAlbedo * rlMacro;';
  const to = src.indexOf(end);
  if (from < 0 || to < from) throw new Error('the terrain2 blend was not found in the compiled shader');
  return src.slice(from, to + end.length);
})();

/** The blend's GLSL as a function of one channel. Only the declarations change; every expression is the shader's own text. */
const legacyProgram = ((): ((env: Record<string, unknown>) => { rgb: number; soil: number }) => {
  const js = LEGACY_BLEND.replace(/\/\/[^\n]*/g, '')
    .replace(/float (\w+)\[6\] = float\[6\]\(([\s\S]*?)\);/g, 'let $1 = [$2];')
    .replace(/float (\w+)\[6\];/g, 'let $1 = [];')
    .replace(/\b(?:float|vec2|vec3|vec4) (\w+) =/g, 'let $1 =')
    .replace(/\bint i =/g, 'let i =');
  const names = [
    'dFdx', 'dFdy', 'texture2D', 'textureGrad', 'rlAntiTile4', 'step', 'smoothstep', 'mix', 'max', 'abs', 'dot', 'vec3', 'vec4', 'diffuseColor',
    'vGroundUv', 'vRlWorldXZ', 'vWallAlbedo', 'uMapSize', 'uControlA', 'uControlB', 'uMacro', 'uSand', 'uRock', 'uScrub', 'uGrove', 'uKnoll', 'uSoil', 'uMottle',
    ...['Sand', 'Rock', 'Scrub', 'Grove', 'Knoll', 'Soil', 'Mottle'].flatMap((s) => [`u${s}Tiles`, `u${s}Mean`, `u${s}Strength`]),
    'uT2HasHeight', 'uSoilBias', 'uSoilTone', 'uRoadGrainTiles', 'uRoadGrainGain', 'uRoadOn', 'uRoadTone', 'uShoulderTone', 'uRutTone', 'uMacroAmp', 'uMacroBright', 'uMacroDark',
  ];
  // The shader text is this repository's own, compiled a line above; nothing external reaches this.
  const run = new Function(...names, `${js}\nreturn { rgb: diffuseColor.rgb, soil: rlW5 };`) as (...a: unknown[]) => { rgb: number; soil: number };
  return (env) => run(...names.map((n) => {
    if (!(n in env)) throw new Error(`no value for ${n}`);
    return env[n];
  }));
})();

function runLegacy(f: Frag): { rgb: number; soil: number } {
  const rgba = (r: number, g: number, b: number, a: number): Rgba => ({ r, g, b, a, rgb: r });
  const stems = ['Sand', 'Rock', 'Scrub', 'Grove', 'Knoll', 'Soil'];
  const env: Record<string, unknown> = {
    dFdx: () => 0,
    dFdy: () => 0,
    texture2D: (t: string) => (t === 'A' ? rgba(...f.a) : t === 'B' ? rgba(...f.b) : t === 'macro' ? rgba(f.macro, 0, 0, 1) : NaN),
    // The open slot and the mottle are plain gradient taps; the knoll image's one is the road grain.
    textureGrad: (t: string | number) =>
      t === 0 ? rgba(f.texel[0] as number, 0, 0, 1) : t === 'mottle' ? rgba(f.mottle, 0, 0, ((f.height[0] as number) * 191 + 64) / 255) : t === 4 ? rgba(f.grain, 0, 0, 1) : NaN,
    rlAntiTile4: (slot: number, _uv: number, _dx: number, _dy: number, mean: number, salt: number) => {
      if (slot !== salt) throw new Error(`slot ${slot} tapped with salt ${salt}`);
      return { rgb: (f.texel[slot] as number) / mean, a: f.height[slot] };
    },
    step: o.step, smoothstep: o.smoothstep, mix: o.mix, max: o.max, abs: o.abs,
    // Grey: a luminance is the value itself.
    dot: (x: number) => x,
    vec3: (x: number) => x,
    vec4: (...p: number[]) => (p.length === 2 ? { rgb: p[0], a: p[1] } : { rgb: p[0], a: p[3] }),
    diffuseColor: { rgb: f.vertex },
    vGroundUv: 0, vRlWorldXZ: 0, uMapSize: 1, vWallAlbedo: f.wall,
    uControlA: 'A', uControlB: 'B', uMacro: 'macro', uMottle: 'mottle', uMottleTiles: 1, uMottleMean: f.mottleMean, uMottleStrength: f.mottleStrength,
    uT2HasHeight: f.hasHeight, uSoilBias: f.bias, uSoilTone: f.soilTone,
    uRoadGrainTiles: 1, uRoadGrainGain: 0.5, uRoadOn: 1, uRoadTone: ROAD, uShoulderTone: SHOULDER, uRutTone: RUT, uMacroAmp: 1, uMacroBright: BRIGHT, uMacroDark: DARK,
  };
  stems.forEach((s, i) => Object.assign(env, { [`u${s}`]: i, [`u${s}Tiles`]: 1, [`u${s}Mean`]: f.mean[i], [`u${s}Strength`]: f.strength[i] }));
  return legacyProgram(env);
}

/** The same fragment through the shared body, as `mesh.node.ts` calls it. */
function runNode(f: Frag): { rgb: number; soil: number } {
  const taps: GroundTaps<number> = {
    vertexTone: f.vertex, wall: f.wall,
    slotTexels: [mottledOpen(o, 1, f.texel[0] as number, f.mottle, f.mottleMean, f.mottleStrength), ...f.texel.slice(1, 5)],
    controlA: f.a, controlB: f.b, grainTexel: f.grain, macroTexel: f.macro,
  };
  const knobs: GroundKnobs<number> = {
    strengths: f.strength.slice(0, 5), means: f.mean.slice(0, 5), grainMean: f.mean[4] as number, roadOn: 1, grainGain: 0.5,
    roadTone: ROAD, shoulderTone: SHOULDER, rutTone: RUT, macroAmp: 1, macroBright: BRIGHT, macroDark: DARK,
  };
  const t2: GroundTerrain2<number> = {
    soilTexel: f.texel[5] as number, soilMean: f.mean[5] as number, soilStrength: f.strength[5] as number, soilTone: f.soilTone, soilBias: f.bias,
    heights: f.height.map((h, i) => slotHeight(o, f.hasHeight[i] as number, h)),
  };
  const out = groundBlend(o, { luma: (x) => x, one3: 1 }, ROAD_DISTANCE_RANGE_TILES, taps, knobs, undefined, t2);
  return { rgb: out.colour, soil: out.soil as number };
}

/** Plain open desert: every image at its mean, heights level, no road in reach. */
const OPEN: Frag = {
  texel: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5], height: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5], mottle: 0.5, mean: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5], mottleMean: 0.5,
  strength: [1, 1, 1, 1, 1, 1], mottleStrength: 0.8, hasHeight: [1, 1, 1, 0, 1, 1],
  a: [1, 0, 0, 0], b: [0, 1, 1, 0.5], wall: -1, macro: 1, grain: 0.5, bias: 0, vertex: 0.5, soilTone: 0.2,
};
/** The macro texel whose decoded value is `m`. */
const macroOf = (m: number): number => (128 + 127 * m) / 255;

/** `n` fragments over the whole input space: bands of two to five surfaces, soil edges, roads, walls, missing height channels. */
function sample(n: number): Frag[] {
  let s = 3085;
  const r = (): number => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
  const six = (f: () => number): number[] => [f(), f(), f(), f(), f(), f()];
  return Array.from({ length: n }, () => {
    const w = [r(), r() < 0.5 ? r() : 0, r() < 0.5 ? r() : 0, r() < 0.3 ? r() : 0, r() < 0.3 ? r() : 0];
    const sum = w.reduce((a, b) => a + b, 0);
    const [w0, w1, w2, w3, w4] = w.map((x) => x / sum) as [number, number, number, number, number];
    return {
      texel: six(() => 0.2 + 0.6 * r()), height: six(r), mottle: 0.2 + 0.6 * r(), mean: six(() => 0.35 + 0.3 * r()), mottleMean: 0.5,
      strength: six(() => 2 * r()), mottleStrength: r() < 0.3 ? 0 : 0.8, hasHeight: six(() => (r() < 0.7 ? 1 : 0)),
      a: [w0, w1, w2, w3], b: [w4, r() < 0.4 ? r() : 1, r(), r()], wall: r() < 0.1 ? r() : -1,
      macro: macroOf(0.6 * r()), grain: 0.3 + 0.4 * r(), bias: r() < 0.5 ? 0 : 0.12, vertex: 0.2 + 0.5 * r(), soilTone: r(),
    } satisfies Frag;
  });
}

describe("today's terrain2 shader text and the shared maths give one ground (the node shader itself: `mesh.node.anti-tile.test.ts`)", () => {
  const frags = sample(6000);

  it('the sample reaches soil, its edge, roads, walls and slots with no height (or the comparison below proves nothing)', () => {
    const soil = frags.map((f) => runLegacy(f).soil);
    expect(soil.filter((s) => s === 0).length).toBeGreaterThan(500);
    expect(soil.filter((s) => s > 0.01 && s < 0.5).length).toBeGreaterThan(300);
    expect(soil.filter((s) => s > 0.6).length).toBeGreaterThan(100);
    expect(frags.filter((f) => f.wall >= 0).length).toBeGreaterThan(300);
    expect(frags.filter((f) => (f.b[1] as number) < 0.1).length).toBeGreaterThan(100);
  });

  it('every fragment has the same soil weight (the same patch, in the same place) and the same colour (the same tone)', () => {
    // Falsify, one at a time, in ground-maths.ts or terrain2.ts: leave the bias out of the mask; mix the tone before the road's
    // take-down; read `T2_SOIL_TONE` as 0.5; swap the height blend for the luminance bias; drop the mottle; forget the soil's texture.
    let worstSoil = 0;
    let worstColour = 0;
    for (const f of frags) {
      const a = runLegacy(f);
      const b = runNode(f);
      worstSoil = Math.max(worstSoil, Math.abs(a.soil - b.soil));
      worstColour = Math.max(worstColour, Math.abs(a.rgb - b.rgb));
    }
    expect(worstSoil).toBeLessThan(1e-9);
    expect(worstColour).toBeLessThan(1e-9);
  });

  it('literal: where the field is high open ground is 0.55 of the way to the soil tone; where it is low, none of it', () => {
    // vertex 0.5, soil tone 0.2: 0.5 + 0.55 x (0.2 - 0.5) = 0.335, then the macro at m 0.6: (1 + 0.07 x 0.6) x (1 + 0.04 x 0.6 x 0.04).
    const macro = (1 + 0.07 * 0.6) * (1 + 0.04 * 0.6 * 0.04);
    for (const run of [runLegacy, runNode]) {
      expect(run({ ...OPEN, macro: macroOf(0.6) }).rgb).toBeCloseTo(0.335 * macro, 9);
      expect(run({ ...OPEN, macro: macroOf(0.6) }).soil).toBeCloseTo(1, 12);
      expect(run({ ...OPEN, macro: macroOf(0) })).toEqual({ rgb: 0.5, soil: 0 });
      // Between the edges the two surfaces' heights decide: m 0.3 is an even split, and the higher one takes it.
      expect(run({ ...OPEN, macro: macroOf(0.3), height: [0.2, 0.5, 0.5, 0.5, 0.5, 0.8] }).soil).toBeCloseTo(1, 12);
      expect(run({ ...OPEN, macro: macroOf(0.3), height: [0.8, 0.5, 0.5, 0.5, 0.5, 0.2] }).soil).toBe(0);
    }
  });
});

describe('the height a slot is hex-tiled by', () => {
  it("weighs the three patches as today's shader does (its own line, on numbers), from the same decoded alpha", () => {
    // Falsify: bias by the height itself (`hexHeightBlend` without its 0.5).
    const line = /vec3 rlW = (pow\([\s\S]*?\);)\n/.exec(TERRAIN2_HEADER_GLSL)?.[1] ?? '';
    const decode = /vec3 rlH = \(vec3\(rlT1\.a, rlT2\.a, rlT3\.a\) (\* [^;]*);/.exec(TERRAIN2_HEADER_GLSL)?.[1] ?? '';
    expect(line).toContain(ANTI_TILE_LUMA_BIAS.toFixed(3));
    const one = new Function('rlWb', 'rlH', 'pow', 'max', 'mix', 'vec3', `return ${line}`) as (...a: unknown[]) => number;
    const heightOf = new Function('a', `return (a ${decode};`) as (a: number) => number;
    for (const [w, a] of [[[0.5, 0.3, 0.2], [0.3, 0.9, 1]], [[0.34, 0.33, 0.33], [1, 0.26, 0.6]], [[1, 0, 0], [0.5, 1, 1]]] as const) {
      const h = a.map(heightOf);
      a.forEach((x, i) => expect(heightOfAlpha(o, x)).toBeCloseTo(h[i] as number, 12));
      const raw = w.map((wi, i) => one(wi, h[i], o.pow, o.max, o.mix, (x: number) => x));
      const sum = raw.reduce((p, q) => p + q, 0);
      const got = hexHeightBlend(o, antiTileWeights, [...w], h as [number, number, number]).w;
      got.forEach((g, i) => expect(g).toBeCloseTo((raw[i] as number) / sum, 12));
    }
  });
});

describe("today's path does not move", () => {
  it('the terrain2 program is origin/dev 586b5549c’s, digest for digest (vertex, fragment, uniform names, defines, key)', () => {
    // Falsify: change any character of `TERRAIN2_WEIGHTS`, or add a uniform to `terrain2Uniforms`.
    expect(programOf(new GroundMaterial({ terrain2: true }))).toEqual(TERRAIN2_PROGRAM);
    expect(THREE.REVISION).toBe('186');
  });
});
/** Captured from origin/dev 586b5549c before GH-3085 changed anything. */
const TERRAIN2_PROGRAM = {
  cacheKey: 'rl-ground-t2',
  defines: { STANDARD: '' },
  vertex: 'fae1eccb426cf980ede67ccb41e74ad2b7faacb7eaa8c8222933c902d1e62ec6:1603',
  fragment: 'b33e0fcdcff78e36e1187b711a6c04b0f53de5c95311be60be70c35e398998a8:16540',
  uniforms: '10536871fca58037d12786e486e196656b31bf2ffc1ac3e5a3b449d52963e70b:554',
};
