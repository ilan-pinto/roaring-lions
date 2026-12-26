/**
 * MOCK (GH-3187): the land mock's three sandbox switches, held on the map the mock is drawn on, Tel Marum.
 *
 * The rule every check here serves: what the player sees equals what the sim does. The drawn cliff keeps the blocked tiles'
 * outline, the stones at its foot are too low to read as cover, and a boot without a switch is today's land to the bit.
 * Oracles are literals: the numbers below are restated from the issue and the plan, never imported from the code under test.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, type MapId } from '@lions/data';
import { maps } from '@lions/data/content';
import type { RendererOptions } from '@lions/render';
import { composeTerrainFrom } from '@lions/render/three';
import {
  buildGroundTiled,
  buildLandField,
  buildMacroField,
  buildScatterTiled,
  chipCorners,
  cliffBridge,
  cliffCellLine,
  cliffCellOf,
  cliffContext,
  cliffFootJog,
  cliffJog,
  cliffShelf,
  cliffSkew,
  cliffTile,
  crownEdgeMask,
  crownMask,
  crownRockWeightAt,
  liftCrowns,
  buildTerrainSurface,
  isTerrace,
  smoothLevel,
  type DecorPlacement,
  type TerrainInput,
} from '@lions/render/terrain';
import { rendererOptionsFor } from './renderer-options';
import { withLandMock } from './land-mock-flag';

const MAP = 'tel_marum' as MapId;
const BG = paletteColor('shadow.1');
/** One elevation level in world units (`WORLD_PER_LEVEL`), restated: 0.7655 m at 3 m a tile. */
const LEVEL = 0.255155;

function optionsFor(preset: 'high' | 'medium' | 'low' = 'high'): RendererOptions {
  return rendererOptionsFor(parseMap(maps[MAP]), { colorVision: 'default', quality: preset }, '/');
}

function compose(extra: { cliffs?: true; clumps?: true } = {}): { input: TerrainInput; decor: readonly DecorPlacement[]; tones: RendererOptions['terrainTones'] } {
  const parsed = parseMap(maps[MAP]);
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  // The plants switch also names the tree, so it is taken through the switch itself.
  const tones = extra.clumps === true ? withLandMock(optionsFor(), new URLSearchParams('clumps'), true, { theme: 'highland', preset: 'high' }).options.terrainTones : { ...optionsFor().terrainTones, ...extra };
  // As the renderer composes it (`ThreeRenderer.applyCrowns`): the small rock summit is lifted and drawn smooth, not terraced.
  const crown = crownMask(parsed.decor as Uint8Array, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tones, paletteColor, BG, crown, false);
  return { input: built.composed.input as TerrainInput, decor: built.composed.decorPlacements, tones };
}

/** The drawn surface of tile `t` of a built ground at `(px, pz)` seen from above: the highest up-facing triangle over the point
 *  (with `faces`, a face counts too), or null. */
function drawnOn(g: ReturnType<typeof buildGroundTiled>, t: number, px: number, pz: number, faces = false): number | null {
  const P = g.mesh.positions;
  const I = g.mesh.indices;
  const wall = g.mesh.wallAlbedo as Float32Array;
  let best: number | null = null;
  for (let k = g.indexStart[t] as number; k < (g.indexStart[t + 1] as number); k += 3) {
    const a = I[k] as number;
    const b = I[k + 1] as number;
    const c = I[k + 2] as number;
    if (!faces && (wall[a] as number) >= 0) continue;
    const ax = P[a * 3] as number, az = P[a * 3 + 2] as number;
    const bx = P[b * 3] as number, bz = P[b * 3 + 2] as number;
    const cx = P[c * 3] as number, cz = P[c * 3 + 2] as number;
    const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(den) < 1e-12) continue;
    const w0 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den;
    const w1 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den;
    const w2 = 1 - w0 - w1;
    if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
    const h = w0 * (P[a * 3 + 1] as number) + w1 * (P[b * 3 + 1] as number) + w2 * (P[c * 3 + 1] as number);
    if (best === null || h > best) best = h;
  }
  return best;
}

const today = compose();
const cliffs = compose({ cliffs: true });
const clumps = compose({ clumps: true });

describe('GH-3187 the switches', () => {
  const base = optionsFor();
  const candidate = { theme: 'highland', preset: 'high' };

  it('hands back the same options object when no switch is asked for, or each is asked off', () => {
    expect(withLandMock(base, new URLSearchParams(''), true, candidate).options).toBe(base);
    expect(withLandMock(base, new URLSearchParams('cliffs=0&calmground=off&clumps=false'), true, candidate).options).toBe(base);
  });

  it('is sandbox only: a mission keeps its options and is told why', () => {
    const got = withLandMock(base, new URLSearchParams('cliffs&calmground&clumps'), false, candidate);
    expect(got.options).toBe(base);
    expect(got.on).toEqual([]);
    expect(got.warnings).toHaveLength(1);
  });

  it('each switch changes only what it names', () => {
    const c = withLandMock(base, new URLSearchParams('cliffs'), true, candidate);
    expect(c.on).toEqual(['cliffs']);
    // ... and the loose slabs' tint, which goes from the theme's karst.3 to the plateau top's own karst.2 (literals).
    expect(base.terrainTones.decorColors?.['slab:rock']).toBe('#6E6960');
    expect(c.options).toEqual({
      ...base,
      terrainTones: { ...base.terrainTones, cliffs: true, decorColors: { ...base.terrainTones.decorColors, 'slab:rock': '#8A857A' } },
    });
    // No other theme's slabs are retinted: its plateau top is another key.
    const elsewhere = withLandMock(base, new URLSearchParams('cliffs'), true, { theme: 'arid', preset: 'high' });
    expect(elsewhere.options).toEqual({ ...base, terrainTones: { ...base.terrainTones, cliffs: true } });
    const p = withLandMock(base, new URLSearchParams('clumps'), true, candidate);
    expect(p.on).toEqual(['clumps']);
    // ... and the species of a single tree on the highland's open ground: an olive (`tree`) where the theme has a cedar.
    expect(base.terrainTones.openScatter?.tree).toBe('cedar');
    expect(p.options).toEqual({ ...base, terrainTones: { ...base.terrainTones, clumps: true, openScatter: { ...base.terrainTones.openScatter, tree: 'tree' } } });
    // No other theme's trees change.
    expect(withLandMock(base, new URLSearchParams('clumps'), true, { theme: 'arid', preset: 'high' }).options).toEqual({ ...base, terrainTones: { ...base.terrainTones, clumps: true } });
    const g = withLandMock(base, new URLSearchParams('calmground'), true, candidate);
    expect(g.on).toEqual(['calmground']);
    expect(g.options.terrainTones.cliffs).toBeUndefined();
    expect(g.options.terrainTones.clumps).toBeUndefined();
  });

  it('the calmer ground is terrain2 with a paler open tone, the fine-gravel image, terrain2\'s rock and the land field\'s two tones', () => {
    const g = withLandMock(base, new URLSearchParams('calmground'), true, candidate).options;
    expect(g.terrain2).toBe(true);
    expect(g.groundTextureUrl).toBe('/textures/t2/gravelly_sand.png'.replace('/textures/', (base.groundTextureUrl ?? '').replace(/[a-z0-9_]+\.jpg$/, '')));
    // Round 2: the rock is terrain2's own image, the one with height, so a rock top's earth lies in the rock's joints.
    expect(g.rockTextureUrl).toBe('/textures/t2/rock_face_03.png'.replace('/textures/', (base.groundTextureUrl ?? '').replace(/[a-z0-9_]+\.jpg$/, '')));
    expect(g.rockTextureUrl).not.toBe(base.rockTextureUrl);
    // Literals, read from data/palette.json: limestone.5, karst.1, mud.0, terracotta.1, and limestone.6 / limestone.4 for the flecks.
    expect(g.terrainTones.open).toBe('#A28C6E');
    expect(g.terrainTones.macroHue).toEqual(['#ABA698', '#8E6F55']);
    // Round 2 tried the red earth again (terracotta.1) and the real frame read it as a stain: the brown is back.
    expect(g.terrainTones.earth).toBe('#8E6F55');
    expect(g.terrainTones.calmScatter).toEqual(['#8C7659', '#B8A182']);
    expect(g.terrainTones.soilSoft).toBe(true);
    // Round 2, the land field's tones: karst.2 (the plateau top's own grey) and limestone.4 (one step up the open ramp).
    expect(g.terrainTones.landform).toEqual({ stone: '#8A857A', pale: '#B8A182' });
    expect([g.terrainTones.open, g.terrainTones.earth, ...(g.terrainTones.calmScatter ?? []), g.terrainTones.landform?.stone, g.terrainTones.landform?.pale]).toEqual(
      ['limestone.5', 'mud.0', 'limestone.6', 'limestone.4', 'karst.2', 'limestone.4'].map((k) => paletteColor(k))
    );
    // GH-1226's height blend is the theme's own, untouched.
    expect(g.terrainTones.heightBlend).toBe(base.terrainTones.heightBlend);
    // Every tone it does not name is today's.
    const rest = (t: typeof g.terrainTones): unknown => ({ ...t, open: '', macroHue: undefined, earth: '', calmScatter: undefined, soilSoft: undefined, landform: undefined });
    expect(rest(g.terrainTones)).toEqual(rest(base.terrainTones));
  });

  // CIE L*a*b* (D65) of an sRGB hex, written out here so the check owns its own colour maths.
  const lab = (hex: string): [number, number, number] => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))) as [number, number, number];
    const f = (t: number): number => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 / 116) * t + 16 / 116);
    const X = f((0.4124 * c[0] + 0.3576 * c[1] + 0.1805 * c[2]) / 0.95047);
    const Y = f(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]);
    const Z = f((0.0193 * c[0] + 0.1192 * c[1] + 0.9505 * c[2]) / 1.08883);
    return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
  };
  const far = (a: string, b: string): number => Math.hypot(...lab(a).map((v, i) => v - (lab(b)[i] as number)));

  // What the ground program draws: a mix in LINEAR light of the ground's tone and another, at `k` of the other.
  const mixed = (ground: string, other: string, k: number): string => {
    const lin = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    const a = lin(ground);
    const b = lin(other);
    const out = a.map((v, i) => v + ((b[i] as number) - v) * k).map((v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));
    return `#${out.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
  };

  it('the earth is the brown: drawn as far from the ground as round 1\'s patch, well under half the stain\'s distance, and not red', () => {
    const g = withLandMock(base, new URLSearchParams('calmground'), true, candidate).options.terrainTones;
    // The first mock run mixed terracotta.1 (`#9E4F30`) in at 0.55 and it read as a brick-red stain. Round 1 answered with the
    // brown mud.0 (`#8E6F55`) at 0.55. Round 2 tried terracotta.1 at 0.35 over broad areas, and run 4's frame read that as a
    // stain again (salmon bands on the plain, red blotches on the rock top). So: the brown, at 0.55 over the broad areas
    // (`LAND_HOLLOW_TONE`, a literal here; `mesh.terrain2.test.ts` pins the number in the program).
    const OPEN = '#A28C6E';
    const stain = far(OPEN, mixed(OPEN, '#9E4F30', 0.55));
    const tried = far(OPEN, mixed(OPEN, '#9E4F30', 0.35));
    const now = far(OPEN, mixed(g.open, g.earth, 0.55));
    expect(now / stain).toBeLessThan(0.45);
    expect(now).toBeLessThan(tried * 0.75);
    // Still a patch one can see: over 4 (a just-noticeable step is about 2).
    expect(now).toBeGreaterThan(4);
    // Not red: under half as far to the red side (a*) of the ground as the tone the frame read as a stain.
    const red = (hex: string): number => lab(hex)[1] - lab(OPEN)[1];
    expect(red(mixed(g.open, g.earth, 0.55))).toBeLessThan(0.5 * red(mixed(OPEN, '#9E4F30', 0.35)));
    // And darker than the ground, as damp earth is.
    expect(lab(mixed(g.open, g.earth, 0.55))[0]).toBeLessThan(lab(g.open)[0]);
  });

  it('a stone fleck is one small step from the ground, on either side of it, and no greyer than the ground is', () => {
    const g = withLandMock(base, new URLSearchParams('calmground'), true, candidate).options.terrainTones;
    const [dark, light] = g.calmScatter as readonly [string, string];
    for (const fleck of [dark, light]) {
      expect(far(g.open, fleck)).toBeLessThan(9);
      expect(Math.hypot(lab(fleck)[1], lab(fleck)[2])).toBeGreaterThan(Math.hypot(lab(g.open)[1], lab(g.open)[2]) - 4);
    }
    expect(lab(dark)[0]).toBeLessThan(lab(g.open)[0]);
    expect(lab(light)[0]).toBeGreaterThan(lab(g.open)[0]);
  });

  it('the calmer ground is refused on Low and on another theme, with the options untouched', () => {
    const low = withLandMock(optionsFor('low'), new URLSearchParams('calmground'), true, { theme: 'highland', preset: 'low' });
    expect(low.on).toEqual([]);
    expect(low.warnings).toHaveLength(1);
    expect(low.options.terrain2).toBeUndefined();
    const arid = withLandMock(base, new URLSearchParams('calmground'), true, { theme: 'arid', preset: 'high' });
    expect(arid.options).toBe(base);
    expect(arid.warnings).toHaveLength(1);
  });
});

describe('GH-3187 &cliffs on Tel Marum: the drawn cliff keeps the blocked tiles\' outline', () => {
  const { input, tones } = cliffs;
  const { width, height } = input;
  const surface = buildTerrainSurface(input);
  const ctx = cliffContext(input, surface);
  if (ctx === null) throw new Error('Tel Marum has no cliff tile under &cliffs');
  const before = buildGroundTiled(today.input, today.tones, BG);
  // karst.2 (#8A857A), a literal: the theme's blocked tone karst.3 lifted 0.4 of the way to its lit rock karst.1.
  const PLATEAU_TONE = [0x8a, 0x85, 0x7a];
  const after = buildGroundTiled(input, tones, BG);
  const elevation = input.elevation as Uint8Array;
  const cliffTiles: number[] = [];
  for (let t = 0; t < width * height; t++) if (ctx.mask[t] !== 0) cliffTiles.push(t);
  // Tel Marum's one rock summit drawn smooth is the 3 by 2 crown at columns 23-25, rows 20-21 (read off the map file); with
  // the ring of ground round it, columns 22-26 by rows 19-22: twenty tiles, as literals.
  const SUMMIT_RING = new Set<number>();
  for (let y = 19; y <= 22; y++) for (let x = 22; x <= 26; x++) SUMMIT_RING.add(y * 48 + x);

  it('finds the cliff tiles: every one is a blocked ridge tile with lower ground beside it', () => {
    expect(cliffTiles.length).toBeGreaterThan(150);
    for (const t of cliffTiles) {
      expect(input.blocked[t]).not.toBe(0);
      // 4 is `DECOR_RIDGE`: a building's wall is never stepped.
      expect((input.decor as Uint8Array)[t]).toBe(4);
      const x = t % width;
      const y = (t - x) / width;
      let lower = false;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if ((elevation[ny * width + nx] as number) <= (elevation[t] as number) - 1) lower = true;
        }
      }
      expect(lower).toBe(true);
    }
  });

  it('steps a ridge and never a building: a blocked tile that is not a `^` keeps its straight wall', () => {
    // No Tel Marum building stands on a step, so this one rule is held on a hand-built 3x3: a ridge and a building, each two
    // levels above open ground.
    const n = 9;
    const tiny: TerrainInput = {
      width: 3,
      height: 3,
      decor: Uint8Array.from([0, 0, 0, 4, 0, 0, 0, 0, 0]),
      elevation: Uint8Array.from([0, 0, 0, 2, 0, 2, 0, 0, 0]),
      blocked: Uint8Array.from([0, 0, 0, 1, 0, 1, 0, 0, 0]),
      cover: new Uint8Array(n),
      cliffs: true,
    };
    const got = cliffContext(tiny, buildTerrainSurface(tiny));
    expect(got).not.toBeNull();
    expect(Array.from((got as NonNullable<typeof got>).mask)).toEqual([0, 0, 0, 1, 0, 0, 0, 0, 0]);
  });

  it('no key on today\'s input, so today\'s build never asks', () => {
    expect('cliffs' in today.input).toBe(false);
    expect(cliffContext(today.input, buildTerrainSurface(today.input))).toBeNull();
  });

  it('changes no tile but a ridge tile: every other tile\'s vertices are today\'s, byte for byte; a plain ridge tile moves in colour only', () => {
    let compared = 0;
    let plainRidge = 0;
    let lifted = 0;
    let mixedTiles = 0;
    for (let t = 0; t < width * height; t++) {
      if (ctx.mask[t] !== 0) continue;
      const a0 = before.vertexStart[t] as number;
      const a1 = before.vertexStart[t + 1] as number;
      const b0 = after.vertexStart[t] as number;
      const b1 = after.vertexStart[t + 1] as number;
      expect(b1 - b0).toBe(a1 - a0);
      // `4` is DECOR_RIDGE, written as a literal: the plateau behind the cut blocks takes the lifted top tone and nothing else.
      const ridge = input.decor !== null && input.decor[t] === 4;
      // A smooth summit's tiles and the ring round them are mixed-tone patches (their own block below): colour only.
      const mixed = SUMMIT_RING.has(t);
      if (mixed) mixedTiles++;
      for (const [arr, size] of [['positions', 3], ['colors', 3], ['normals', 3], ['wallAlbedo', 1], ['groundUv', 2]] as const) {
        if ((ridge || mixed) && arr === 'colors') continue;
        const A = (before.mesh[arr] as Float32Array).subarray(a0 * size, a1 * size);
        const B = (after.mesh[arr] as Float32Array).subarray(b0 * size, b1 * size);
        expect(Buffer.from(B.buffer, B.byteOffset, B.byteLength).equals(Buffer.from(A.buffer, A.byteOffset, A.byteLength))).toBe(true);
      }
      if (ridge && !mixed) {
        plainRidge++;
        // Its top vertices (wallAlbedo -1) are the plateau tone, the same one a cut block's plain top carries: karst.2,
        // brighter than today's karst.3. Its faces keep today's colours.
        const C0 = before.mesh.colors;
        const C1 = after.mesh.colors;
        const W = after.mesh.wallAlbedo as Float32Array;
        for (let v = b0; v < b1; v++) {
          const same = C1[v * 3] === C0[(a0 + v - b0) * 3] && C1[v * 3 + 1] === C0[(a0 + v - b0) * 3 + 1] && C1[v * 3 + 2] === C0[(a0 + v - b0) * 3 + 2];
          if (W[v] !== -1) {
            expect(same).toBe(true);
            continue;
          }
          expect([C1[v * 3], C1[v * 3 + 1], C1[v * 3 + 2]].map((c) => Math.round((c as number) * 255))).toEqual(PLATEAU_TONE);
          lifted++;
        }
      }
      compared++;
    }
    expect(compared).toBe(width * height - cliffTiles.length);
    expect(mixedTiles).toBe(20);
    expect(plainRidge).toBeGreaterThan(20);
    expect(lifted).toBeGreaterThan(80);
  });

  it('draws nothing outside the blocked tile and nothing above its own level (no spire)', () => {
    const P = after.mesh.positions;
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      const top = (elevation[t] as number) * LEVEL;
      for (let v = after.vertexStart[t] as number; v < (after.vertexStart[t + 1] as number); v++) {
        expect(P[v * 3] as number).toBeGreaterThanOrEqual(x);
        expect(P[v * 3] as number).toBeLessThanOrEqual(x + 1);
        expect(P[v * 3 + 2] as number).toBeGreaterThanOrEqual(y);
        expect(P[v * 3 + 2] as number).toBeLessThanOrEqual(y + 1);
        expect(P[v * 3 + 1] as number).toBeLessThanOrEqual(top + 1e-4);
      }
    }
  });

  /** The feet of a cliff tile: its neighbours on the map at least one level below it, as `[dx, dy, level]`. */
  const feetOf = (t: number): [number, number, number][] => {
    const x = t % width;
    const y = (t - x) / width;
    const out: [number, number, number][] = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const level = elevation[ny * width + nx] as number;
        if (level <= (elevation[t] as number) - 1) out.push([dx, dy, level]);
      }
    }
    return out;
  };
  /** Tiles from `(px, pz)` to the nearest foot's square. */
  const footDistance = (t: number, px: number, pz: number): number => {
    const x = t % width;
    const y = (t - x) / width;
    let best = Infinity;
    for (const [dx, dy] of feetOf(t)) {
      best = Math.min(best, Math.hypot(Math.max(x + dx - px, 0, px - x - dx - 1), Math.max(y + dy - pz, 0, pz - y - dy - 1)));
    }
    return best;
  };
  const P = after.mesh.positions;
  const I = after.mesh.indices;
  const wall = after.mesh.wallAlbedo as Float32Array;
  const drawnAt = (t: number, px: number, pz: number, faces = false): number | null => drawnOn(after, t, px, pz, faces);

  it('cuts each cliff tile into blocks that cover it exactly once', () => {
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      let area = 0;
      for (const part of cliffTile(ctx, x, y).parts) {
        let a = 0;
        for (let i = 0; i < part.xs.length; i++) {
          const j = (i + 1) % part.xs.length;
          a += (part.xs[i] as number) * (part.zs[j] as number) - (part.xs[j] as number) * (part.zs[i] as number);
        }
        // The ground's own winding: every block's outline turns the same way.
        expect(a).toBeGreaterThan(0);
        area += a / 2;
      }
      expect(area).toBeCloseTo(1, 9);
      expect(area).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it('the foot steps in by a wedge and no more: no ground inside a tile line lies deeper than 0.14 of a tile (0.42 m), and none at a corner alone', () => {
    // Round 1's bays were floors up to 0.45 of a tile deep, and read as strips of open earth inside the outline.
    let bays = 0;
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      for (const part of cliffTile(ctx, x, y).parts) {
        const s = part.seed;
        if (!s.bay) continue;
        bays++;
        expect(Math.abs(s.bayDx) + Math.abs(s.bayDy)).toBe(1);
        const ox = s.tile % width;
        const oy = (s.tile - ox) / width;
        // The foot it opens on is lower ground, by a level or more.
        expect(elevation[(oy + s.bayDy) * width + ox + s.bayDx] as number).toBeLessThanOrEqual((elevation[s.tile] as number) - 1);
        for (let i = 0; i < part.xs.length; i++) {
          const vx = part.xs[i] as number;
          const vz = part.zs[i] as number;
          const depth = s.bayDx > 0 ? ox + 1 - vx : s.bayDx < 0 ? vx - ox : s.bayDy > 0 ? oy + 1 - vz : vz - oy;
          expect(depth).toBeLessThanOrEqual(0.14 + 1e-9);
          expect(depth).toBeGreaterThanOrEqual(-1e-9);
        }
      }
    }
    expect(bays).toBeGreaterThan(150);
  });

  it('a pit has walls: a block below the flat-topped tile to its west gets a face that closes the step', () => {
    // The camera sees faces that look east or south, and the tile to the west draws none towards a cliff tile of its own
    // level. Tel Marum has no such place (a ridge tile beside a drop is itself a cliff tile, and open ground sags towards a
    // drop with the bay beside it), so this is held on a hand-built 3x3: a ridge tile two levels up, a building of its own
    // level to its west, and a drop of two levels along the south.
    const tiny: TerrainInput = {
      width: 3,
      height: 3,
      decor: Uint8Array.from([0, 0, 0, 0, 4, 0, 0, 0, 0]),
      elevation: Uint8Array.from([2, 2, 2, 2, 2, 2, 0, 0, 0]),
      blocked: Uint8Array.from([0, 0, 0, 1, 1, 0, 0, 0, 0]),
      cover: new Uint8Array(9),
      cliffs: true,
    };
    const s = buildTerrainSurface(tiny);
    const g = buildGroundTiled(tiny, tones, BG);
    const GP = g.mesh.positions;
    const GI = g.mesh.indices;
    const GW = g.mesh.wallAlbedo as Float32Array;
    const t = 4;
    const from = g.indexStart[t] as number;
    const to = g.indexStart[t + 1] as number;
    const topAt = (px: number, pz: number): number | null => {
      let best: number | null = null;
      for (let k = from; k < to; k += 3) {
        const [a, b, c] = [GI[k] as number, GI[k + 1] as number, GI[k + 2] as number];
        if ((GW[a] as number) >= 0) continue;
        const ax = GP[a * 3] as number, az = GP[a * 3 + 2] as number;
        const bx = GP[b * 3] as number, bz = GP[b * 3 + 2] as number;
        const cx = GP[c * 3] as number, cz = GP[c * 3 + 2] as number;
        const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
        if (Math.abs(den) < 1e-12) continue;
        const w0 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den;
        const w1 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den;
        if (w0 < -1e-9 || w1 < -1e-9 || 1 - w0 - w1 < -1e-9) continue;
        const h = w0 * (GP[a * 3 + 1] as number) + w1 * (GP[b * 3 + 1] as number) + (1 - w0 - w1) * (GP[c * 3 + 1] as number);
        if (best === null || h > best) best = h;
      }
      return best;
    };
    let low = 0;
    let closed = 0;
    expect(isTerrace(s, 0, 1)).toBe(true);
    {
      for (let k = 0; k < 40; k++) {
        const at = (k + 0.5) / 40;
        const px = 1.002;
        const pz = 1 + at;
        // What stands across the line: the building's flat top.
        const across = 2 * LEVEL;
        const h = topAt(px, pz);
        if (h === null || h > across - 0.02) continue;
        low++;
        let found = false;
        for (let q = from; q < to && !found; q += 3) {
          const ids = [GI[q] as number, GI[q + 1] as number, GI[q + 2] as number];
          if ((GW[ids[0] as number] as number) < 1) continue;
          if (!ids.every((v) => Math.abs((GP[v * 3] as number) - 1) < 1e-6)) continue;
          const span = ids.map((v) => (GP[v * 3 + 2] as number) - 1);
          const ys = ids.map((v) => GP[v * 3 + 1] as number);
          if (Math.min(...span) <= at + 1e-6 && Math.max(...span) >= at - 1e-6 && Math.max(...ys) >= across - 0.02 && Math.min(...ys) <= h + 0.03) found = true;
        }
        if (found) closed++;
      }
    }
    expect(low).toBeGreaterThanOrEqual(3);
    expect(closed).toBe(low);
  });

  it('a blocked tile never looks open: beyond 0.16 of a tile from every drop, the rock stands at least 0.23 m over the lowest ground beside it', () => {
    // 0.3 of a level is 0.23 m. The wedge at the foot lies at the open ground's height, so this is the rule that keeps it thin.
    let seen = 0;
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      const feet = feetOf(t);
      const lowest = Math.min(...feet.map((f) => f[2]));
      for (let j = 0; j < 9; j++) {
        for (let i = 0; i < 9; i++) {
          const px = x + (i + 0.5) / 9;
          const pz = y + (j + 0.5) / 9;
          if (footDistance(t, px, pz) <= 0.16) continue;
          // Something is drawn over every point: a block's top, or the leaning face of the block beside it.
          expect(drawnAt(t, px, pz, true)).not.toBeNull();
          const h = drawnAt(t, px, pz);
          if (h === null) continue;
          expect(h).toBeGreaterThanOrEqual((lowest + 0.3) * LEVEL);
          seen++;
        }
      }
    }
    expect(seen).toBeGreaterThan(8000);
  });

  it('the first face: walking in from a drop\'s tile line, rock at least half the drop high, and at least 0.4 m, is met within 0.16 of a tile', () => {
    // 0.52 of a level is 0.4 m. Before it lies either nothing (the face stands on the line) or the wedge of ground a face that
    // lies across the line leaves, which a low talus lifts by 0.24 of a level at most.
    let onLine = 0;
    let inBay = 0;
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      const top = elevation[t] as number;
      for (const [dx, dy, foot] of feetOf(t)) {
        if (dx !== 0 && dy !== 0) continue;
        const need = (foot + Math.max(0.5 * (top - foot), 0.52)) * LEVEL;
        for (let k = 0; k < 9; k++) {
          const along = (k + 0.5) / 9;
          // The open ground's own height on the line; a lower ridge terrace is flat.
          const lx = dx > 0 ? x + 1 : dx < 0 ? x : x + along;
          const lz = dy > 0 ? y + 1 : dy < 0 ? y : y + along;
          const ground = (isTerrace(surface, x + dx, y + dy) ? foot : smoothLevel(surface, lx, lz)) * LEVEL;
          let met = -1;
          // The deepest point of the walk that is this foot's own and still open floor.
          let open = 0;
          for (let step = 0; step <= 25 && met < 0; step++) {
            const d = 0.004 + step * 0.02;
            const px = dx !== 0 ? (dx > 0 ? x + 1 - d : x + d) : x + along;
            const pz = dy !== 0 ? (dy > 0 ? y + 1 - d : y + d) : y + along;
            // At a corner the walk runs into the bay of the tile's other dropping side. A point nearer another foot belongs to
            // that foot's own walk.
            if (footDistance(t, px, pz) < d - 1e-9) continue;
            // Tops and leaning faces alike: both are rock.
            const h = drawnAt(t, px, pz, true);
            if (h === null) continue;
            if (h >= need - 1e-6) met = d;
            else if (h <= ground + 0.3 * LEVEL) open = d;
            else {
              // Rock below the least face may only be a bevel, a joint or a face's lean on the way up: the full height stands
              // within 0.2 of a tile in, and 0.06 to either side (a walk can run along a joint).
              let peak = h;
              for (let more = 1; more <= 10; more++) {
                const e = d + more * 0.02;
                for (const side of [-0.06, -0.03, 0, 0.03, 0.06]) {
                  const at = Math.min(0.999, Math.max(0.001, along + side));
                  const qx = dx !== 0 ? (dx > 0 ? x + 1 - e : x + e) : x + at;
                  const qz = dy !== 0 ? (dy > 0 ? y + 1 - e : y + e) : y + at;
                  peak = Math.max(peak, drawnAt(t, qx, qz, true) ?? -Infinity);
                }
              }
              expect(peak).toBeGreaterThanOrEqual(need - 1e-6);
              met = d;
            }
          }
          // Rock is met, or the ground that is this foot's own stops within 0.16 of a tile (the walk steps by 0.02).
          expect(open).toBeLessThanOrEqual(0.16);
          if (met < 0) continue;
          if (met < 0.1) onLine++;
          else inBay++;
        }
      }
    }
    // The foot is no ruled line, and not gone: a face on the line and a face set in are both common.
    expect(onLine).toBeGreaterThan(400);
    expect(inBay).toBeGreaterThan(300);
  });

  it('no face overhangs: each stands plumb or leans back, with a unit normal of its own', () => {
    const Nn = after.mesh.normals as Float32Array;
    let faces = 0;
    let lit = 0;
    let flat = 0;
    for (const t of cliffTiles) {
      for (let v = after.vertexStart[t] as number; v < (after.vertexStart[t + 1] as number); v++) {
        const nx = Nn[v * 3] as number;
        const ny = Nn[v * 3 + 1] as number;
        const nz = Nn[v * 3 + 2] as number;
        expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 5);
        expect(ny).toBeGreaterThanOrEqual(-1e-6);
        if ((wall[v] as number) < 0) continue;
        faces++;
        // Steep is within 45 degrees of plumb.
        if (ny >= 0.71) flat++;
        // Towards the sun (-0.406, 0.819, 0.406): the scene's own light can reach it.
        if (-0.406 * nx + 0.819 * ny + 0.406 * nz > 0.05) lit++;
      }
    }
    expect(faces).toBeGreaterThan(8000);
    // A low step's face may lie flatter: fewer than one face vertex in fifty.
    expect(flat / faces).toBeLessThan(0.02);
    // Today's walls carry the UP normal; these carry their own, and between a quarter and three quarters of them face the sun.
    expect(lit / faces).toBeGreaterThan(0.25);
    expect(lit / faces).toBeLessThan(0.75);
  });

  it('a ledge\'s front lies a little across the wall: of the faces at least 0.3 of a tile long and off a tile line, more than half run 3 to 12 degrees off an axis', () => {
    // A front parallel to the grid rules a line down the wall; fronts at every angle were round 1's scattered blocks. The faces
    // within a degree of an axis are the jogs at cracks and the fronts of ledges too narrow to lie across.
    let long = 0;
    let across = 0;
    let onAxis = 0;
    let wild = 0;
    for (const t of cliffTiles) {
      for (let k = after.indexStart[t] as number; k < (after.indexStart[t + 1] as number); k += 3) {
        const a = I[k] as number;
        const b = I[k + 1] as number;
        if ((wall[a] as number) < 0 || (wall[b] as number) < 0) continue;
        const ax = P[a * 3] as number, az = P[a * 3 + 2] as number;
        const bx = P[b * 3] as number, bz = P[b * 3 + 2] as number;
        if (Math.hypot(bx - ax, bz - az) < 0.3) continue;
        const onLine = (u: number, v: number): boolean => Math.abs(u - Math.round(u)) < 1e-6 && Math.abs(v - Math.round(v)) < 1e-6 && Math.round(u) === Math.round(v);
        if (onLine(ax, bx) || onLine(az, bz)) continue;
        long++;
        const turn = (Math.atan2(Math.abs(bz - az), Math.abs(bx - ax)) * 180) / Math.PI;
        const off = Math.min(turn, 90 - turn);
        if (off < 1) onAxis++;
        else if (off >= 3 && off < 12) across++;
        else if (off >= 12) wild++;
      }
    }
    expect(long).toBeGreaterThan(800);
    expect(across / long).toBeGreaterThan(0.5);
    expect(onAxis / long).toBeLessThan(0.33);
    expect(wild / long).toBeLessThan(0.15);
  });

  it('a ledge\'s top is a bedding plane, one of six heights in every 1.93 m all over the map; some ledges thick and some thin', () => {
    // Read off the drawn mesh. The planes, in levels, restated: the faces' bed lines at 0, 0.46, 0.76, 1.42, 1.64 and 2.16 of
    // every 2.52. A tile's first rock is not a plane: it stands the outline rule's face over the highest ground beside it, half
    // the drop and 0.52 of a level at least.
    const PLANES = [0, 0.46, 0.76, 1.42, 1.64, 2.16, 2.52];
    let ledges = 0;
    let stepped = 0;
    const risers: number[] = [];
    for (const t of cliffTiles) {
      const top = elevation[t] as number;
      const first = Math.max(...feetOf(t).map(([, , foot]) => foot + Math.max(0.5 * (top - foot), 0.52)));
      const heights = new Set<number>();
      for (let v = after.vertexStart[t] as number; v < (after.vertexStart[t + 1] as number); v++) {
        if ((wall[v] as number) >= 0) continue;
        const level = (P[v * 3 + 1] as number) / LEVEL;
        // Under the first rock lies only the wedge of ground at the foot.
        if (level < first - 0.05) continue;
        const is = (at: number): boolean => Math.abs(at - top) < 1e-4 || Math.abs(at - first) < 1e-4 || PLANES.some((plane) => Math.abs(plane - (at % 2.52)) < 1e-4);
        // The line of earth at the back of a ledge lies 0.04 of a level (3 cm) under the rock it runs along.
        expect(is(level) || is(level + 0.04)).toBe(true);
        if (!is(level)) continue;
        heights.add(Math.round(level * 1e4) / 1e4);
        if (Math.abs(level - top) < 1e-4 || Math.abs(level - first) < 1e-4) continue;
        ledges++;
      }
      const rising = [...heights].sort((a, b) => a - b);
      if (rising.length >= 3) stepped++;
      for (let q = 1; q < rising.length; q++) risers.push((rising[q] as number) - (rising[q - 1] as number));
    }
    expect(ledges).toBeGreaterThan(1500);
    // Half the cut tiles or more show a ledge between their first rock and their top.
    expect(stepped / cliffTiles.length).toBeGreaterThan(0.5);
    // A thin riser is under 0.3 of a level (23 cm), a thick one half a level (38 cm) or more.
    expect(risers.filter((r) => r < 0.3).length).toBeGreaterThanOrEqual(8);
    expect(risers.filter((r) => r >= 0.5).length).toBeGreaterThan(80);
  });

  /** Every stretch of wall that looks east (side 0) or south (side 1), drops two levels or more and keeps one top: its line, the
   *  tiles along it and the tile at index `q` of it. */
  const wallsSeen = (): { side: number; line: number; from: number; to: number; tileAt: (q: number) => number }[] => {
    const out: { side: number; line: number; from: number; to: number; tileAt: (q: number) => number }[] = [];
    for (const side of [0, 1]) {
      const rows = side === 0 ? width : height;
      const cols = side === 0 ? height : width;
      for (let o = 0; o < rows - 1; o++) {
        const tileAt = (q: number): number => (side === 0 ? q * width + o : o * width + q);
        const footAt = (q: number): number => (side === 0 ? q * width + o + 1 : (o + 1) * width + q);
        const ok = (q: number): boolean => q < cols && ctx.mask[tileAt(q)] !== 0 && (elevation[footAt(q)] as number) <= (elevation[tileAt(q)] as number) - 2;
        for (let i = 0; i < cols; i++) {
          if (!ok(i)) continue;
          let j = i;
          while (ok(j + 1) && elevation[tileAt(j + 1)] === elevation[tileAt(i)]) j++;
          out.push({ side, line: o + 1, from: i, to: j, tileAt });
          i = j;
        }
      }
    }
    return out;
  };

  it('ledges run through, and the wall changes along its length: walked 0.35 of a tile inside its line, over half the way keeps one height for a tile or more', () => {
    // Round 1 gave every block its own height, so no height held for more than a block. A wall of four tiles or more still
    // stands at three heights or more along that walk: it is no ruled bench either.
    const runs: number[] = [];
    let longWalls = 0;
    for (const w of wallsSeen()) {
      const seen = new Set<number>();
      let last: number | null = null;
      let run = 0;
      for (let q = w.from; q <= w.to; q++) {
        for (let k = 0; k < 50; k++) {
          const along = q + (k + 0.5) / 50;
          const h = drawnAt(w.tileAt(q), w.side === 0 ? w.line - 0.35 : along, w.side === 0 ? along : w.line - 0.35);
          const r = h === null ? -1 : Math.round(h * 1e4);
          seen.add(r);
          if (last !== null && r !== last) {
            runs.push(run);
            run = 0;
          }
          last = r;
          run += 0.02;
        }
      }
      runs.push(run);
      if (w.to - w.from + 1 < 4) continue;
      longWalls++;
      expect(seen.size).toBeGreaterThanOrEqual(3);
    }
    expect(longWalls).toBeGreaterThanOrEqual(4);
    const total = runs.reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThan(60);
    const share = (least: number): number => runs.filter((r) => r >= least - 1e-9).reduce((a, b) => a + b, 0) / total;
    // The third cut sets cells forward and back on purpose, so more of the walk crosses a jog than before it (0.75 of the way
    // then kept a height for half a tile; 0.752 now, too near that line to hold it there).
    expect(share(1)).toBeGreaterThan(0.5);
    expect(share(0.5)).toBeGreaterThan(0.68);
    expect(Math.max(...runs)).toBeGreaterThan(3);
  });

  it('the far side is quieter than the side the camera sees: along a north or west wall the top\'s edge jumps less often and by less', () => {
    // A notch in the far rim is seen from behind and read as a dark hole in the top. Walked along each wall that drops two
    // levels or more, 40 places a tile: how far in the tile's own top is first reached, and how that changes from place to place.
    const lowerAt = (t: number, dx: number, dy: number): boolean => {
      const x = t % width;
      const y = (t - x) / width;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) return false;
      return (elevation[ny * width + nx] as number) <= (elevation[t] as number) - 2;
    };
    const stat = { near: { walls: 0, big: 0, sum: 0, n: 0 }, far: { walls: 0, big: 0, sum: 0, n: 0 } };
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      const top = (elevation[t] as number) * LEVEL;
      for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
        if (!lowerAt(t, dx, dy)) continue;
        const s = dx > 0 || dy > 0 ? stat.near : stat.far;
        let last: number | null = null;
        for (let i = 0; i < 40; i++) {
          const a = (i + 0.5) / 40;
          let reach = 1;
          for (let j = 0; j < 40; j++) {
            const d = (j + 0.5) / 40;
            const h = drawnAt(t, dx > 0 ? x + 1 - d : dx < 0 ? x + d : x + a, dy > 0 ? y + 1 - d : dy < 0 ? y + d : y + a);
            if (h !== null && Math.abs(h - top) < 1e-4) {
              reach = d;
              break;
            }
          }
          if (last !== null) {
            const jump = Math.abs(reach - last);
            s.sum += jump;
            s.n++;
            if (jump >= 0.15) s.big++;
          }
          last = reach;
        }
        s.walls++;
      }
    }
    console.log(`[far] near: ${stat.near.walls} tiles of wall, ${stat.near.big} jumps of 0.15 or more, mean ${(stat.near.sum / stat.near.n).toFixed(4)}; far: ${stat.far.walls}, ${stat.far.big}, ${(stat.far.sum / stat.far.n).toFixed(4)}`);
    expect(stat.near.walls).toBeGreaterThan(50);
    expect(stat.far.walls).toBeGreaterThan(50);
    expect(stat.far.big / stat.far.walls).toBeLessThan((0.9 * stat.near.big) / stat.near.walls);
    expect(stat.far.sum / stat.far.n).toBeLessThan((0.94 * stat.near.sum) / stat.near.n);
  });

  it('a ledge crosses the tile line: just each side of the line between two tiles of one wall, the rock stands at one height at over 85 in 100 places', () => {
    let same = 0;
    let differ = 0;
    for (const w of wallsSeen()) {
      for (let q = w.from; q < w.to; q++) {
        for (let k = 0; k < 20; k++) {
          const depth = (k + 0.5) / 20;
          const a = drawnAt(w.tileAt(q), w.side === 0 ? w.line - depth : q + 1 - 0.002, w.side === 0 ? q + 1 - 0.002 : w.line - depth);
          const b = drawnAt(w.tileAt(q + 1), w.side === 0 ? w.line - depth : q + 1 + 0.002, w.side === 0 ? q + 1 + 0.002 : w.line - depth);
          if (a === null || b === null) continue;
          if (Math.abs(a - b) < 1e-4) same++;
          else differ++;
        }
      }
    }
    expect(same + differ).toBeGreaterThan(1000);
    expect(same / (same + differ)).toBeGreaterThan(0.85);
  });

  it('a rock one level high is no stair: its own level is reached within 0.45 of a tile of its line', () => {
    // A broken stretch steps back over three quarters of a tile; on a rock 0.77 m high that would be a ramp of low treads.
    let seen = 0;
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      const top = elevation[t] as number;
      if (feetOf(t).some(([, , foot]) => foot !== top - 1)) continue;
      for (let j = 0; j < 9; j++) {
        for (let i = 0; i < 9; i++) {
          const px = x + (i + 0.5) / 9;
          const pz = y + (j + 0.5) / 9;
          if (footDistance(t, px, pz) < 0.45) continue;
          expect(drawnAt(t, px, pz)).toBeCloseTo(top * LEVEL, 5);
          seen++;
        }
      }
    }
    expect(seen).toBeGreaterThan(300);
  });

  it('a step between two cut tiles of one level has a face: where the rock drops across their line towards the camera, a face on the line closes it', () => {
    // Each tile draws its own blocks. Without this the higher ledge of one tile ended in air at the line.
    let open = 0;
    let closed = 0;
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      for (const [dx, dy] of [[1, 0], [0, 1]] as const) {
        const n = (y + dy) * width + x + dx;
        if (x + dx >= width || y + dy >= height || ctx.mask[n] === 0 || elevation[n] !== elevation[t]) continue;
        for (let k = 0; k < 40; k++) {
          const at = (k + 0.5) / 40;
          // Right at the line: a front that lies across a wall meets the line at a slant, so a hand's width off it reads another block.
          const here = drawnAt(t, dx === 1 ? x + 1 - 0.0002 : x + at, dx === 1 ? y + at : y + 1 - 0.0002);
          const there = drawnAt(n, dx === 1 ? x + 1 + 0.0002 : x + at, dx === 1 ? y + at : y + 1 + 0.0002);
          if (here === null || there === null || here - there < 0.05 * LEVEL) continue;
          open++;
          // A face is drawn in its beds, one above another: together they reach from the lower rock to the higher.
          let lowest = Infinity;
          let highest = -Infinity;
          for (let q = after.indexStart[t] as number; q < (after.indexStart[t + 1] as number); q += 3) {
            const ids = [I[q] as number, I[q + 1] as number, I[q + 2] as number];
            if ((wall[ids[0] as number] as number) < 0) continue;
            if (!ids.every((v) => Math.abs((P[v * 3 + (dx === 1 ? 0 : 2)] as number) - (dx === 1 ? x + 1 : y + 1)) < 1e-6)) continue;
            const span = ids.map((v) => (P[v * 3 + (dx === 1 ? 2 : 0)] as number) - (dx === 1 ? y : x));
            if (Math.min(...span) > at + 1e-6 || Math.max(...span) < at - 1e-6) continue;
            for (const v of ids) {
              lowest = Math.min(lowest, P[v * 3 + 1] as number);
              highest = Math.max(highest, P[v * 3 + 1] as number);
            }
          }
          if (highest >= here - 0.02 && lowest <= there + 0.03) closed++;
        }
      }
    }
    expect(open).toBeGreaterThan(100);
    expect(closed).toBe(open);
  });

  it('lights no straight top edge on a stepped tile: the ground dressing draws nothing on its tile line', () => {
    const count = (inp: TerrainInput, tn: typeof tones): number => {
      const s = buildScatterTiled(inp, tn, BG);
      let n = 0;
      for (const t of cliffTiles) {
        const x = t % width;
        const y = (t - x) / width;
        for (let v = s.vertexStart[t] as number; v < (s.vertexStart[t + 1] as number); v++) {
          const px = s.mesh.positions[v * 3] as number;
          const pz = s.mesh.positions[v * 3 + 2] as number;
          const py = s.mesh.positions[v * 3 + 1] as number;
          if ((px === x + 1 || pz === y + 1) && py > ((elevation[t] as number) - 0.5) * LEVEL) n++;
        }
      }
      return n;
    };
    expect(count(today.input, today.tones)).toBeGreaterThan(150);
    expect(count(input, tones)).toBe(0);
  });

  it('adds no more than 25,000 triangles to the ground, in the same one mesh', () => {
    // Round 1's scattered blocks added 34,700. Tel Marum's ground is 52,100 today.
    const a = before.mesh.indices.length / 3;
    const b = after.mesh.indices.length / 3;
    expect(b).toBeGreaterThan(a + 10000);
    expect(b).toBeLessThanOrEqual(a + 25000);
  });
});

describe('GH-3187 &cliffs, the third cut: a wall is weathered into uneven cells, set forward and back', () => {
  // Literals throughout; one tile is 3 m. The bedding planes of one 2.52-level cycle, and a top.
  const LEVELS = [0.46, 0.76, 1.42, 1.64, 2.16, 2.98];
  const each = (lines: number, cells: number, visit: (cell: number, level: number, lineKey: number) => void): void => {
    for (let lineKey = 0; lineKey < lines; lineKey++) for (const level of LEVELS) for (let cell = -cells; cell <= cells; cell++) visit(cell, level, lineKey);
  };

  it('a wall is cut into cells 0.5 to 1.9 m long, short and long ones both, and a point finds its own cell', () => {
    let least = Infinity;
    let most = 0;
    for (let k = -300; k < 300; k++) {
      const w = cliffCellLine(k + 1) - cliffCellLine(k);
      expect(w).toBeGreaterThanOrEqual(0.16 - 1e-9);
      expect(w).toBeLessThanOrEqual(0.64 + 1e-9);
      least = Math.min(least, w);
      most = Math.max(most, w);
    }
    expect(least).toBeLessThan(0.22);
    expect(most).toBeGreaterThan(0.58);
    for (let i = 0; i < 2000; i++) {
      const at = -40 + i * 0.0437;
      const k = cliffCellOf(at);
      expect(cliffCellLine(k)).toBeLessThanOrEqual(at);
      expect(cliffCellLine(k + 1)).toBeGreaterThan(at);
    }
  });

  it('six cells in ten of a ledge are set 20 to 40 cm forward or back, as many forward as back, and one of those in ten is a notch 51 to 78 cm back', () => {
    let n = 0;
    let moved = 0;
    let notch = 0;
    let forward = 0;
    let back = 0;
    each(40, 40, (cell, level, lineKey) => {
      const j = cliffJog(cell, level, lineKey);
      n++;
      if (j === 0) return;
      moved++;
      if (Math.abs(j) > 0.1334) {
        notch++;
        expect(j).toBeGreaterThanOrEqual(0.17 - 1e-9);
        expect(j).toBeLessThanOrEqual(0.26 + 1e-9);
        return;
      }
      expect(Math.abs(j)).toBeGreaterThanOrEqual(0.0666);
      if (j < 0) forward++;
      else back++;
    });
    expect(moved / n).toBeGreaterThan(0.56);
    expect(moved / n).toBeLessThan(0.64);
    expect(notch / moved).toBeGreaterThan(0.07);
    expect(notch / moved).toBeLessThan(0.13);
    expect(forward / (forward + back)).toBeGreaterThan(0.46);
    expect(forward / (forward + back)).toBeLessThan(0.54);
  });

  it('a third of the cracks run up through the beds: there a cell is set the same on every ledge', () => {
    let n = 0;
    let same = 0;
    for (let lineKey = 0; lineKey < 60; lineKey++) {
      for (let cell = -40; cell <= 40; cell++) {
        const jogs = LEVELS.map((level) => cliffJog(cell, level, lineKey));
        n++;
        if (jogs.every((j) => j === jogs[0])) same++;
      }
    }
    expect(same / n).toBeGreaterThan(0.31);
    expect(same / n).toBeLessThan(0.4);
  });

  it('half the fronts lie across the wall, 15 to 31 degrees, either way, and no front runs more than 36 cm out of line over its own length', () => {
    let n = 0;
    let across = 0;
    let steep = 0;
    let oneWay = 0;
    each(30, 40, (cell, level, lineKey) => {
      const w = cliffCellLine(cell + 1) - cliffCellLine(cell);
      const slope = cliffSkew(cell, level, lineKey, w);
      n++;
      if (slope === 0) return;
      across++;
      if (slope > 0) oneWay++;
      // tan 31 degrees is 0.6, tan 15 degrees 0.27; 0.12 of a tile is 36 cm.
      expect(Math.abs(slope)).toBeLessThanOrEqual(0.6 + 1e-9);
      expect(Math.abs(slope) * w).toBeLessThanOrEqual(0.12 + 1e-9);
      if (Math.abs(slope) * w < 0.12 - 1e-6) expect(Math.abs(slope)).toBeGreaterThanOrEqual(0.27 - 1e-9);
      if (Math.abs(slope) >= 0.27 - 1e-9) steep++;
    });
    expect(across / n).toBeGreaterThan(0.46);
    expect(across / n).toBeLessThan(0.54);
    expect(oneWay / across).toBeGreaterThan(0.45);
    expect(oneWay / across).toBeLessThan(0.55);
    // A long cell's front is held to the 36 cm and lies flatter; over half of them are short enough for the full 15 degrees.
    expect(steep / across).toBeGreaterThan(0.5);
  });

  it('a cell in five bridges its two neighbours, and never two in a row', () => {
    let n = 0;
    let bridges = 0;
    each(30, 40, (cell, level, lineKey) => {
      n++;
      if (!cliffBridge(cell, level, lineKey)) return;
      bridges++;
      expect(cliffBridge(cell + 1, level, lineKey)).toBe(false);
      expect(cliffBridge(cell - 1, level, lineKey)).toBe(false);
    });
    expect(bridges / n).toBeGreaterThan(0.18);
    expect(bridges / n).toBeLessThan(0.26);
  });

  it('the first face of under half the cells stands 20 to 30 cm inside its block\'s line, and a third of the ledgeless beds show a shelf of 7 to 24 cm', () => {
    let n = 0;
    let stepped = 0;
    for (let lineKey = 0; lineKey < 60; lineKey++) {
      for (let cell = -60; cell <= 60; cell++) {
        const j = cliffFootJog(cell, lineKey);
        n++;
        if (j === 0) continue;
        stepped++;
        expect(j).toBeGreaterThanOrEqual(0.0666);
        expect(j).toBeLessThanOrEqual(0.1 + 1e-9);
      }
    }
    expect(stepped / n).toBeGreaterThan(0.41);
    expect(stepped / n).toBeLessThan(0.49);
    let m = 0;
    let shelves = 0;
    each(30, 40, (cell, level, lineKey) => {
      const w = cliffShelf(cell, level, lineKey);
      m++;
      if (w === 0) return;
      shelves++;
      expect(w).toBeGreaterThanOrEqual(0.025 - 1e-9);
      expect(w).toBeLessThanOrEqual(0.08 + 1e-9);
    });
    expect(shelves / m).toBeGreaterThan(0.31);
    expect(shelves / m).toBeLessThan(0.39);
  });
});

describe('GH-3187 &cliffs on Tel Marum: the smooth rock summit meets the sand along a broken edge', () => {
  const { input, tones } = cliffs;
  const { width } = input;
  const surface = buildTerrainSurface(input);
  const mask = crownEdgeMask(input, surface);
  if (mask === null) throw new Error('Tel Marum has no smooth rock summit under &cliffs');
  // Literals, read off the map file: the crown is columns 23-25, rows 20-21; with its ring, columns 22-26 by rows 19-22.
  const isSummit = (x: number, y: number): boolean => x >= 23 && x <= 25 && y >= 20 && y <= 21;
  const ring: [number, number][] = [];
  for (let y = 19; y <= 22; y++) for (let x = 22; x <= 26; x++) ring.push([x, y]);
  const weight = (px: number, pz: number): number => crownRockWeightAt(input, surface, px, pz, false);

  it('selects the summit and the ring of ground round it, twenty tiles; today\'s build selects none', () => {
    const got: number[] = [];
    for (let t = 0; t < mask.length; t++) if (mask[t] !== 0) got.push(t);
    expect(got).toEqual(ring.map(([x, y]) => y * 48 + x));
    for (const [x, y] of ring) expect(isTerrace(surface, x, y)).toBe(false);
    expect(crownEdgeMask(today.input, buildTerrainSurface(today.input))).toBeNull();
  });

  it('the summit\'s middle is all rock, and the ring\'s outer side is all ground: the edge never runs off the patch', () => {
    expect(weight(24.5, 21)).toBe(1);
    for (let k = 0; k <= 100; k++) {
      const a = k / 100;
      expect(weight(22 + a * 5, 19)).toBe(0);
      expect(weight(22 + a * 5, 23)).toBe(0);
      expect(weight(22, 19 + a * 4)).toBe(0);
      expect(weight(27, 19 + a * 4)).toBe(0);
    }
  });

  it('sand runs into the rock and rock into the sand: the edge crosses the tile line both ways, in several places', () => {
    // Walk round the summit a quarter of a tile INSIDE its outline and a quarter OUTSIDE it, 0.05 of a tile a step. On a
    // straight edge every inside point is rock and every outside point is ground.
    const walk = (inset: number): number[] => {
      const x0 = 23 + inset;
      const x1 = 26 - inset;
      const y0 = 20 + inset;
      const y1 = 22 - inset;
      // One side after another, so a tongue is a stretch of neighbouring points.
      const out: number[] = [];
      for (let x = x0; x <= x1 + 1e-9; x += 0.05) out.push(weight(x, y0));
      for (let y = y0; y <= y1 + 1e-9; y += 0.05) out.push(weight(x1, y));
      for (let x = x1; x >= x0 - 1e-9; x -= 0.05) out.push(weight(x, y1));
      for (let y = y1; y >= y0 - 1e-9; y -= 0.05) out.push(weight(x0, y));
      return out;
    };
    const inside = walk(0.25);
    const outside = walk(-0.25);
    const runs = (w: number[], sand: boolean): number => {
      // Count stretches, not points: how many separate tongues cross the line.
      let n = 0;
      let was = false;
      for (const v of w) {
        const is = sand ? v < 0.5 : v > 0.5;
        if (is && !was) n++;
        was = is;
      }
      return n;
    };
    const sandIn = inside.filter((v) => v < 0.5).length / inside.length;
    const rockOut = outside.filter((v) => v > 0.5).length / outside.length;
    console.log(`[summit] a quarter inside: ${(sandIn * 100).toFixed(0)}% sand in ${runs(inside, true)} tongues; a quarter outside: ${(rockOut * 100).toFixed(0)}% rock in ${runs(outside, false)} tongues`);
    expect(runs(inside, true)).toBeGreaterThanOrEqual(3);
    expect(runs(outside, false)).toBeGreaterThanOrEqual(3);
    // Broken, not moved: most of the inside walk is still rock, most of the outside walk still ground.
    expect(sandIn).toBeGreaterThan(0.08);
    expect(sandIn).toBeLessThan(0.45);
    expect(rockOut).toBeGreaterThan(0.08);
    expect(rockOut).toBeLessThan(0.45);
    // An edge, not a fog: most points are wholly one or the other.
    const all = [...inside, ...outside];
    expect(all.filter((v) => v === 0 || v === 1).length / all.length).toBeGreaterThan(0.6);
  });

  it('draws it: each top vertex of the twenty tiles is the ground\'s tone mixed towards the rock\'s by that weight, and shared vertices agree', () => {
    const before = buildGroundTiled(today.input, today.tones, BG);
    const after = buildGroundTiled(input, tones, BG);
    // karst.2 (#8A857A), the plateau top, as unit sRGB.
    const rock = [0x8a / 255, 0x85 / 255, 0x7a / 255];
    // The ground's tone: what today draws on a ring tile, the same on all fourteen.
    const groundOf = (x: number, y: number): number[] => {
      const v = before.vertexStart[y * width + x] as number;
      return [before.mesh.colors[v * 3] as number, before.mesh.colors[v * 3 + 1] as number, before.mesh.colors[v * 3 + 2] as number];
    };
    const ground = groundOf(22, 19);
    for (const [x, y] of ring) if (!isSummit(x, y)) expect(groundOf(x, y)).toEqual(ground);
    const seen = new Map<string, number[]>();
    let partial = 0;
    let tops = 0;
    const W = after.mesh.wallAlbedo as Float32Array;
    for (const [x, y] of ring) {
      const t = y * width + x;
      for (let v = after.vertexStart[t] as number; v < (after.vertexStart[t + 1] as number); v++) {
        if (W[v] !== -1) continue;
        tops++;
        const px = after.mesh.positions[v * 3] as number;
        const pz = after.mesh.positions[v * 3 + 2] as number;
        const w = crownRockWeightAt(input, surface, px, pz, isSummit(x, y));
        if (w > 0 && w < 1) partial++;
        const got = [after.mesh.colors[v * 3] as number, after.mesh.colors[v * 3 + 1] as number, after.mesh.colors[v * 3 + 2] as number];
        for (let c = 0; c < 3; c++) expect(got[c] as number).toBeCloseTo((ground[c] as number) + ((rock[c] as number) - (ground[c] as number)) * w, 5);
        const k = `${px}|${pz}`;
        const other = seen.get(k);
        if (other !== undefined) expect(got).toEqual(other);
        seen.set(k, got);
      }
    }
    // Twenty tiles of 5 by 5 top vertices each.
    expect(tops).toBe(20 * 25);
    expect(partial).toBeGreaterThan(20);
  });
});

describe('GH-3187 &cliffs on Tel Marum: stones at the foot, too low to read as cover', () => {
  const key = (p: DecorPlacement): string => `${p.family}|${p.variant}|${p.x}|${p.z}|${p.scale}`;
  const had = new Set(today.decor.map(key));
  const rubble = cliffs.decor.filter((p) => !had.has(key(p)));
  const { input } = cliffs;
  const { width } = input;
  const surface = buildTerrainSurface(input);
  const elevation = input.elevation as Uint8Array;
  const ctx = cliffContext(input, surface);
  if (ctx === null) throw new Error('no cliff');

  // A flat-topped ridge tile: `4` is DECOR_RIDGE, a literal, and the draw mask terraces it (the smooth summit is not one).
  const flatTop = (t: number): boolean => input.decor !== null && input.decor[t] === 4 && isTerrace(surface, t % width, Math.floor(t / width));
  const tileOf = (p: DecorPlacement): number => Math.floor(p.z) * width + Math.floor(p.x);

  it('keeps today\'s slab on no flat-topped ridge tile, and moves nothing else', () => {
    let kept = 0;
    for (const p of cliffs.decor) {
      if (p.family !== 'slab' || !had.has(key(p))) continue;
      expect(flatTop(tileOf(p))).toBe(false);
      kept++;
    }
    // The smooth summit keeps the slabs it has today.
    expect(kept).toBeGreaterThan(0);
    const now = new Set(cliffs.decor.map(key));
    let gone = 0;
    for (const p of today.decor) {
      if (now.has(key(p))) continue;
      expect(p.family).toBe('slab');
      expect(flatTop(tileOf(p))).toBe(true);
      gone++;
    }
    expect(gone).toBeGreaterThan(300);
  });

  // An added object on a cliff tile is on the plateau's rim, on the tile's own top; every other one lies on the open ground at
  // a foot.
  const onRim = (p: DecorPlacement): boolean => {
    const t = Math.floor(p.z) * width + Math.floor(p.x);
    return ctx.mask[t] !== 0 && p.y > ((elevation[t] as number) - 0.5) * LEVEL;
  };
  // The flat top behind the cut blocks: an added object on a ridge tile that is not cut.
  const onPlateau = (p: DecorPlacement): boolean => ctx.mask[tileOf(p)] === 0 && flatTop(tileOf(p));
  // Its stones, and (round 2) the low shrubs in its earth pockets, which have their own check below.
  const plateau = rubble.filter((p) => onPlateau(p) && (p.family === 'rock' || p.family === 'slab'));
  const topShrubs = rubble.filter((p) => onPlateau(p) && p.family !== 'rock' && p.family !== 'slab');
  const rim = rubble.filter((p) => !onPlateau(p) && onRim(p));
  /** The ground as drawn, to ask what an object stands on. */
  const ground = buildGroundTiled(input, cliffs.tones, BG);
  const foot = rubble.filter((p) => !onPlateau(p) && !onRim(p));

  it('the flat top\'s shrubs: a few cushions under half a metre, each in a pocket of earth the ground draws', () => {
    // The land field is asked independently, through the bytes the ground program reads (blue: the pocket, 0 to 255).
    const field = buildLandField(input);
    const pocketAt = (p: DecorPlacement): number => {
      const i = Math.min(field.size - 1, Math.floor((p.x / width) * field.size));
      const j = Math.min(field.size - 1, Math.floor((p.z / input.height) * field.size));
      return (field.data[(j * field.size + i) * 4 + 2] as number) / 255;
    };
    const bushes = topShrubs.filter((p) => p.family === 'bush');
    const grass = topShrubs.filter((p) => p.family === 'grass');
    console.log(`[plateau] ${bushes.length} shrubs and ${grass.length} tufts in the top's pockets`);
    expect(topShrubs.length).toBe(bushes.length + grass.length);
    expect(bushes.length).toBeGreaterThanOrEqual(8);
    expect(bushes.length).toBeLessThanOrEqual(45);
    expect(grass.length).toBeLessThanOrEqual(bushes.length);
    for (const p of bushes) {
      // A pocket of 0.3 or more at the shrub's place (literal), less a texel's rounding.
      expect(pocketAt(p)).toBeGreaterThanOrEqual(0.23);
      // The bush model is 0.9 m tall at scale 1.
      expect(0.9 * p.scale).toBeLessThanOrEqual(0.5);
      expect(p.y).toBeCloseTo((elevation[tileOf(p)] as number) * LEVEL, 5);
    }
    // A tuft stands beside its shrub, on the same tile.
    for (const p of grass) expect(bushes.some((b) => tileOf(b) === tileOf(p) && Math.hypot(b.x - p.x, b.z - p.z) <= 0.2)).toBe(true);
  });

  describe('the flat top: bare rock, with a few uneven groups of stones at the foot of steps and behind the rim', () => {
    // An independent reading of "beside a cut tile", from the elevation digits alone: a ridge neighbour that itself has a
    // neighbour a level or more below it. `higher` says the cut tile stands above this one (the foot of a step).
    const cutBeside = (t: number): { any: boolean; higher: boolean } => {
      const x = t % width;
      const y = Math.floor(t / width);
      let any = false;
      let higher = false;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if ((dx === 0 && dy === 0) || nx < 0 || ny < 0 || nx >= width || ny >= input.height) continue;
          const n = ny * width + nx;
          if (input.decor === null || input.decor[n] !== 4) continue;
          let drops = false;
          for (let ey = -1; ey <= 1; ey++) {
            for (let ex = -1; ex <= 1; ex++) {
              const mx = nx + ex;
              const my = ny + ey;
              if (mx < 0 || my < 0 || mx >= width || my >= input.height) continue;
              if ((elevation[my * width + mx] as number) <= (elevation[n] as number) - 1) drops = true;
            }
          }
          if (!drops) continue;
          any = true;
          if ((elevation[n] as number) > (elevation[t] as number)) higher = true;
        }
      }
      return { any, higher };
    };
    const plain: number[] = [];
    for (let t = 0; t < width * input.height; t++) if (ctx.mask[t] === 0 && flatTop(t)) plain.push(t);
    const todaySlabs = today.decor.filter((p) => p.family === 'slab' && ctx.mask[tileOf(p)] === 0 && flatTop(tileOf(p)));
    const perTile = new Map<number, DecorPlacement[]>();
    for (const p of plateau) perTile.set(tileOf(p), [...(perTile.get(tileOf(p)) ?? []), p]);

    it('about a quarter as many as the one slab on six tiles in ten it replaces', () => {
      console.log(`[plateau] ${plateau.length} stones on ${perTile.size} of ${plain.length} plain tiles; today ${todaySlabs.length} slabs there`);
      expect(todaySlabs.length).toBeGreaterThan(200);
      expect(plateau.length).toBeGreaterThanOrEqual(todaySlabs.length * 0.18);
      expect(plateau.length).toBeLessThanOrEqual(todaySlabs.length * 0.32);
    });

    it('every stone lies on its tile\'s own top, on a tile beside a cut one; a tile with no cut tile beside it is bare', () => {
      for (const p of plateau) {
        const t = tileOf(p);
        expect(cutBeside(t).any).toBe(true);
        expect(p.y).toBeCloseTo((elevation[t] as number) * LEVEL, 5);
        expect(p.x - Math.floor(p.x)).toBeGreaterThanOrEqual(0.06 - 1e-9);
        expect(p.x - Math.floor(p.x)).toBeLessThanOrEqual(0.94 + 1e-9);
      }
      const deep = plain.filter((t) => !cutBeside(t).any);
      expect(deep.length).toBeGreaterThan(100);
      for (const t of deep) expect(perTile.has(t)).toBe(false);
    });

    it('in uneven groups with bare rock between: most tiles beside a cut one hold nothing, the foot of a step holds more, group sizes differ', () => {
      const beside = plain.filter((t) => cutBeside(t).any);
      const atFoot = beside.filter((t) => cutBeside(t).higher);
      const behindRim = beside.filter((t) => !cutBeside(t).higher);
      const share = (tiles: number[]): number => tiles.filter((t) => perTile.has(t)).length / tiles.length;
      console.log(`[plateau] beside ${beside.length} (foot ${atFoot.length}, rim ${behindRim.length}); held: foot ${share(atFoot).toFixed(2)}, rim ${share(behindRim).toFixed(2)}`);
      // Tel Marum has eight such tiles: the ridge's one inner step, beside the boulder gap.
      expect(atFoot.length).toBeGreaterThanOrEqual(6);
      expect(behindRim.length).toBeGreaterThan(100);
      expect(share(beside)).toBeLessThan(0.4);
      expect(share(beside)).toBeGreaterThan(0.1);
      expect(share(atFoot)).toBeGreaterThanOrEqual(0.5);
      expect(share(atFoot)).toBeGreaterThan(share(behindRim) * 1.3);
      const sizes = new Set([...perTile.values()].map((g) => g.length));
      expect(sizes.size).toBeGreaterThanOrEqual(3);
      expect(Math.max(...sizes)).toBeLessThanOrEqual(4);
      // Gathered, not sown one a tile: a held tile's stones lie within 0.62 of a tile of each other (twice the spread).
      for (const g of perTile.values()) for (const a of g) for (const b of g) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThanOrEqual(0.62);
      // Uneven along the rim: a run of at least six bare tiles in a row lies somewhere behind it.
      let run = 0;
      let longest = 0;
      for (const t of behindRim) {
        run = perTile.has(t) ? 0 : run + 1;
        longest = Math.max(longest, run);
      }
      expect(longest).toBeGreaterThanOrEqual(6);
    });

    it('mixed sizes and both stone families: most stones small, a few large, the largest four times the smallest', () => {
      const scales = plateau.map((p) => p.scale).sort((a, b) => a - b);
      const families = new Set(plateau.map((p) => p.family));
      expect([...families].sort()).toEqual(['rock', 'slab']);
      expect(scales[0] as number).toBeLessThan(0.36);
      expect(scales[scales.length - 1] as number).toBeGreaterThan(0.95);
      expect(scales[scales.length - 1] as number).toBeLessThanOrEqual(1.15);
      // The median sits in the lower third of the range 0.3 to 1.15.
      expect(scales[Math.floor(scales.length / 2)] as number).toBeLessThan(0.3 + (1.15 - 0.3) / 3);
    });
  });

  /** The stones at the feet, by wall: for each east-looking (side 0) or south-looking (side 1) line, where along it they lie. */
  const stonesByWall = (): Map<string, number[]> => {
    const walls = new Map<string, number[]>();
    for (const p of foot) {
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.z);
      const fromWest = tx > 0 && ctx.mask[ty * width + tx - 1] !== 0 && p.x - tx <= 0.7 + 1e-9;
      const fromNorth = ty > 0 && ctx.mask[(ty - 1) * width + tx] !== 0 && p.z - ty <= 0.7 + 1e-9;
      const west = fromWest && (!fromNorth || p.x - tx <= p.z - ty);
      const k = west ? `0:${tx}` : `1:${ty}`;
      walls.set(k, [...(walls.get(k) ?? []), west ? p.z : p.x]);
    }
    for (const alongs of walls.values()) alongs.sort((a, b) => a - b);
    return walls;
  };

  it('lays each added stone at a foot: on open ground, within 0.7 of a tile of a face the camera sees', () => {
    expect(foot.length).toBeGreaterThan(150);
    for (const p of foot) {
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.z);
      const t = ty * width + tx;
      expect(ctx.mask[t]).toBe(0);
      expect(input.blocked[t]).toBe(0);
      const fromWest = tx > 0 && ctx.mask[ty * width + tx - 1] !== 0 && p.x - tx <= 0.7 + 1e-9;
      const fromNorth = ty > 0 && ctx.mask[(ty - 1) * width + tx] !== 0 && p.z - ty <= 0.7 + 1e-9;
      expect(fromWest || fromNorth).toBe(true);
    }
  });

  it('fallen stone lies in fans under the broken stretches: nine stones in ten are in a group of three or more, and a steep stretch is mostly bare', () => {
    // A stretch is told from the drawn rock alone: walking in from the line, the first rock stands at 0.6 of the drop or less
    // (broken: the wall steps back in ledges above it) or at 0.7 or more (steep).
    const firstRock = (side: number, line: number, along: number): number | null => {
      const tx = side === 0 ? line - 1 : Math.floor(along);
      const ty = side === 0 ? Math.floor(along) : line - 1;
      const t = ty * width + tx;
      if (tx < 0 || ty < 0 || tx >= width || ty >= input.height || ctx.mask[t] === 0) return null;
      const top = elevation[t] as number;
      const low = elevation[(side === 0 ? ty : line) * width + (side === 0 ? line : tx)] as number;
      if (top - low < 2) return null;
      for (let step = 0; step <= 20; step++) {
        const d = 0.004 + step * 0.01;
        const h = drawnOn(ground, t, side === 0 ? line - d : along, side === 0 ? along : line - d);
        if (h !== null && h >= (low + 0.4 * (top - low)) * LEVEL) return (h / LEVEL - low) / (top - low);
      }
      return null;
    };
    const walls = stonesByWall();
    // A group: stones of one wall no more than 0.35 of a tile apart along it.
    let groups = 0;
    let grouped = 0;
    let underBroken = 0;
    let judged = 0;
    for (const [k, alongs] of walls) {
      const [side, line] = k.split(':').map(Number) as [number, number];
      let start = 0;
      for (let i = 1; i <= alongs.length; i++) {
        if (i < alongs.length && (alongs[i] as number) - (alongs[i - 1] as number) <= 0.35) continue;
        groups++;
        if (i - start >= 3) grouped += i - start;
        const share = firstRock(side, line, ((alongs[start] as number) + (alongs[i - 1] as number)) / 2);
        if (share !== null) {
          judged++;
          if (share <= 0.6) underBroken++;
        }
        start = i;
      }
    }
    expect(groups).toBeGreaterThan(20);
    expect(grouped / foot.length).toBeGreaterThan(0.9);
    expect(judged).toBeGreaterThan(20);
    expect(underBroken / judged).toBeGreaterThan(0.75);
    // And along every wall the camera sees: a stone within 0.3 of a tile of most places under a broken stretch, of few under a steep one.
    let steep = 0;
    let steepStone = 0;
    let broken = 0;
    let brokenStone = 0;
    for (let ty = 0; ty < input.height; ty++) {
      for (let tx = 0; tx < width; tx++) {
        if (ctx.mask[ty * width + tx] === 0) continue;
        for (const side of [0, 1]) {
          const line = side === 0 ? tx + 1 : ty + 1;
          for (let q = 0; q < 10; q++) {
            const along = (side === 0 ? ty : tx) + (q + 0.5) / 10;
            const share = firstRock(side, line, along);
            if (share === null) continue;
            const has = (walls.get(`${side}:${line}`) ?? []).some((a) => Math.abs(a - along) <= 0.3);
            if (share >= 0.7) {
              steep++;
              if (has) steepStone++;
            } else if (share <= 0.6) {
              broken++;
              if (has) brokenStone++;
            }
          }
        }
      }
    }
    expect(steep).toBeGreaterThan(200);
    expect(broken).toBeGreaterThan(200);
    expect(steepStone / steep).toBeLessThan(0.3);
    expect(brokenStone / broken).toBeGreaterThan(0.5);
  });

  it('no stone at a foot stands above 0.35 m', () => {
    // The tallest `rock` model is 0.55 m and the thickest `slab` 0.28 m at scale 1 (measured from art/meshes/decor).
    const tall: Record<string, number> = { rock: 0.55, slab: 0.28 };
    for (const p of foot) {
      expect(['rock', 'slab']).toContain(p.family);
      expect((tall[p.family] as number) * p.scale).toBeLessThanOrEqual(0.35);
    }
  });

  it('the plateau rim: dry plants in clumps and a few gravel patches on the top itself, within 0.97 of a tile of a drop, none tall', () => {
    // Model heights at scale 1, measured from art/meshes/decor: grass 0.40 m, bush 0.90 m, rock 0.552 m.
    const tall: Record<string, number> = { grass: 0.4, bush: 0.9, rock: 0.552 };
    const cap: Record<string, number> = { grass: 0.37, bush: 0.41, rock: 0.14 };
    const count: Record<string, number> = { grass: 0, bush: 0, rock: 0 };
    for (const p of rim) {
      expect(['grass', 'bush', 'rock']).toContain(p.family);
      expect((tall[p.family] as number) * p.scale).toBeLessThanOrEqual(cap[p.family] as number);
      count[p.family] = (count[p.family] as number) + 1;
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.z);
      const top = elevation[ty * width + tx] as number;
      // On the top, not on a ledge: no higher than the tile's level and at most 0.27 of a level under it.
      expect(p.y).toBeLessThanOrEqual(top * LEVEL + 1e-6);
      expect(p.y).toBeGreaterThanOrEqual((top - 0.27) * LEVEL);
      // And the top is under it: a plant thrown past the top's own edge would hang in the air over a ledge.
      expect(drawnOn(ground, ty * width + tx, p.x, p.z)).toBeCloseTo(p.y, 3);
      // Near the edge, by brute force: the nearest tile that lies a level or more below, as a distance to its square.
      let best = Infinity;
      for (let ny = ty - 2; ny <= ty + 2; ny++) {
        for (let nx = tx - 2; nx <= tx + 2; nx++) {
          if (nx < 0 || ny < 0 || nx >= width || ny >= input.height) continue;
          if ((elevation[ny * width + nx] as number) > top - 1) continue;
          const dx = Math.max(nx - p.x, 0, p.x - (nx + 1));
          const dz = Math.max(ny - p.z, 0, p.z - (ny + 1));
          best = Math.min(best, Math.hypot(dx, dz));
        }
      }
      expect(best).toBeLessThanOrEqual(0.97);
    }
    expect((count.grass as number) + (count.bush as number)).toBeGreaterThan(40);
    expect(count.rock as number).toBeGreaterThan(20);
    expect(count.bush as number).toBeGreaterThan(2);
  });

  it('draws at most a fifth more objects than today', () => {
    expect(cliffs.decor.length).toBeLessThanOrEqual(today.decor.length * 1.2);
  });
});

describe('GH-3187 &clumps on Tel Marum: plants gather at the edges and leave the field clear', () => {
  const { input } = today;
  const { width, height } = input;
  // An independent, brute-force edge distance: tiles to the nearest `^` ridge or boulder tile.
  const features: (readonly [number, number])[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = y * width + x;
      if ((input.decor && input.decor[t] === 4) || (input.boulder && input.boulder[t] !== 0)) features.push([x + 0.5, y + 0.5]);
    }
  }
  const edge = (p: DecorPlacement): number => {
    let best = Infinity;
    for (const [fx, fz] of features) best = Math.min(best, Math.hypot(p.x - fx, p.z - fz));
    return best;
  };
  const plants = (list: readonly DecorPlacement[]): DecorPlacement[] => list.filter((p) => p.family === 'grass' || p.family === 'bush');
  const before = plants(today.decor);
  const after = plants(clumps.decor);

  it('no key on today\'s input', () => {
    expect('clumps' in today.input).toBe(false);
  });

  it('draws no more plants than today', () => {
    expect(before.length).toBeGreaterThan(600);
    expect(after.length).toBeLessThanOrEqual(before.length);
    expect(after.length).toBeGreaterThan(before.length * 0.7);
  });

  it('puts at least twice the share of them within two tiles of a cliff or a boulder field', () => {
    const share = (list: DecorPlacement[]): number => list.filter((p) => edge(p) <= 2).length / list.length;
    expect(share(after)).toBeGreaterThanOrEqual(share(before) * 2);
  });

  it('leaves at most two fifths of today\'s plants beyond six tiles', () => {
    // Not a fifth: a bench of two levels gathers plants too, and this oracle counts cliffs and boulder fields only.
    const far = (list: DecorPlacement[]): number => list.filter((p) => edge(p) > 6).length;
    expect(far(before)).toBeGreaterThan(60);
    expect(far(after)).toBeLessThanOrEqual(far(before) * 0.4);
  });

  it('a bush is a low cushion or oak scrub: most are cushions at most 0.7 m, none stands over a man (1.8 m), and the tall ones are the clumps', () => {
    // The bush model is 0.9 m tall at scale 1. Run 4's frame: clumps under a metre vanished at play zoom and the plain read
    // as empty, so a clump at the foot of relief is 1.0 to 1.7 m, as oak scrub is; today's cedars there were 3.3 to 5.4 m.
    const bushes = after.filter((p) => p.family === 'bush');
    expect(bushes.length).toBeGreaterThan(30);
    for (const p of bushes) expect(0.9 * p.scale).toBeLessThan(1.8);
    expect(bushes.filter((p) => 0.9 * p.scale <= 0.7 + 1e-9).length / bushes.length).toBeGreaterThan(0.5);
    const tall = bushes.filter((p) => 0.9 * p.scale > 0.7 + 1e-9);
    expect(tall.length).toBeGreaterThan(30);
    for (const p of tall) expect(0.9 * p.scale).toBeGreaterThanOrEqual(0.99 - 1e-9);
  });

  const TREES = ['tree', 'cedar', 'desert_tree', 'oak', 'willow'];
  const trees = (list: readonly DecorPlacement[]): DecorPlacement[] => list.filter((p) => TREES.includes(p.family));
  /** Whether relief stands within two tiles of the tile: a `^` ridge, a knoll (`4` and `5`, literals) or higher ground. */
  const atFoot = (p: DecorPlacement): boolean => {
    const x = Math.floor(p.x);
    const y = Math.floor(p.z);
    const elevation = input.elevation as Uint8Array;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const d = input.decor ? (input.decor[ny * width + nx] as number) : 0;
        if (d === 4 || d === 5 || (elevation[ny * width + nx] as number) > (elevation[y * width + x] as number)) return true;
      }
    }
    return false;
  };

  it('no cedar: a single tree on the plain is an olive, and a tree at the foot of relief is a clump of three to five bushes', () => {
    const were = trees(today.decor);
    expect(were.length).toBeGreaterThan(15);
    for (const p of were) expect(p.family).toBe('cedar');
    const now = trees(clumps.decor);
    for (const p of now) {
      expect(p.family).toBe('tree');
      expect(atFoot(p)).toBe(false);
    }
    // Each of today's trees on the plain is still a tree, on its own spot; fewer than a dozen, so the field stays open.
    const plain = were.filter((p) => !atFoot(p));
    expect(now.map((p) => `${p.x}|${p.z}`).sort()).toEqual(plain.map((p) => `${p.x}|${p.z}`).sort());
    expect(now.length).toBeGreaterThanOrEqual(3);
    expect(now.length).toBeLessThan(12);
    // And each at a foot is a clump: the wide bush (model 1) on the tree's own spot at 1.26 to 1.71 m, and two to four round
    // ones (model 0) of 0.99 to 1.53 m, 0.45 to 1 tile from it.
    const bushes = clumps.decor.filter((p) => p.family === 'bush');
    let clumped = 0;
    for (const t of were.filter(atFoot)) {
      const wide = bushes.filter((p) => p.x === t.x && p.z === t.z);
      expect(wide).toHaveLength(1);
      expect((wide[0] as DecorPlacement).variant).toBe(1);
      expect(0.9 * (wide[0] as DecorPlacement).scale).toBeGreaterThanOrEqual(1.26 - 1e-9);
      expect(0.9 * (wide[0] as DecorPlacement).scale).toBeLessThanOrEqual(1.71 + 1e-9);
      // A cushion of another group may stand in reach too: the clump's own are the taller ones.
      const round = bushes.filter((p) => p.variant === 0 && 0.9 * p.scale >= 0.99 - 1e-9 && Math.hypot(p.x - t.x, p.z - t.z) <= 1 + 1e-9 && Math.hypot(p.x - t.x, p.z - t.z) >= 0.45 - 1e-9);
      for (const p of round) expect(0.9 * p.scale).toBeLessThanOrEqual(1.53 + 1e-9);
      // Another clump's bushes may stand in reach as well, so this is an upper bound for two clumps side by side.
      expect(round.length).toBeLessThanOrEqual(8);
      if (round.length >= 2) clumped++;
    }
    // A companion that would stand on a road, a building's edge or rock is not placed, so a few clumps are one bush.
    expect(clumped).toBeGreaterThan(10);
    expect(clumped / were.filter(atFoot).length).toBeGreaterThan(0.8);
  });

  it('no pointed cone: a stone on open ground is the low or the blunt boulder under 0.9 m, in a group; the boulder field is today\'s', () => {
    // Model heights at scale 1, measured from art/meshes/decor: boulder_0 2.50 m (the pointed one), boulder_1 2.16 m, boulder_2 0.91 m.
    const TALL = [2.5, 2.16, 0.91];
    const inField = (p: DecorPlacement): boolean => input.boulder !== undefined && input.boulder !== null && input.boulder[Math.floor(p.z) * width + Math.floor(p.x)] !== 0;
    const boulders = (list: readonly DecorPlacement[]): DecorPlacement[] => list.filter((p) => p.family === 'boulder');
    // The field stops a vehicle and must look as if it does: not a stone of it moves.
    expect(boulders(clumps.decor).filter(inField)).toEqual(boulders(today.decor).filter(inField));
    expect(boulders(today.decor).filter(inField).length).toBeGreaterThan(10);
    const were = boulders(today.decor).filter((p) => !inField(p));
    const now = boulders(clumps.decor).filter((p) => !inField(p));
    expect(were.length).toBeGreaterThan(20);
    // Today a third of them are the pointed model and some stand over 1.8 m, a man's height.
    expect(were.filter((p) => p.variant === 0).length).toBeGreaterThan(5);
    expect(Math.max(...were.map((p) => (TALL[p.variant] as number) * p.scale))).toBeGreaterThan(1.8);
    for (const p of now) {
      expect(p.variant).not.toBe(0);
      expect((TALL[p.variant] as number) * p.scale).toBeLessThan(0.9);
    }
    // A group: on each of today's spots the low model, and one or two more stones within 0.8 of a tile of it.
    for (const t of were) {
      const main = now.filter((p) => p.x === t.x && p.z === t.z);
      expect(main).toHaveLength(1);
      expect((main[0] as DecorPlacement).variant).toBe(2);
    }
    expect(now.length).toBeGreaterThanOrEqual(were.length * 1.8);
    expect(now.length).toBeLessThanOrEqual(were.length * 3);
    for (const p of now) expect(were.some((t) => Math.hypot(p.x - t.x, p.z - t.z) <= 0.8 + 1e-9)).toBe(true);
  });

  it('moves nothing else: a slab is today\'s, and a loose stone is one of today\'s, kept beside relief and in gravel and dropped from the bare plain', () => {
    const others = (list: readonly DecorPlacement[]): DecorPlacement[] => list.filter((p) => p.family !== 'grass' && p.family !== 'bush' && p.family !== 'boulder' && p.family !== 'rock' && !TREES.includes(p.family));
    expect(others(clumps.decor)).toEqual(others(today.decor));
    expect(others(today.decor).length).toBeGreaterThan(300);
    // Run 4's frame: small stones lay evenly over the plain. Every stone left is one of today's, not one is added or moved.
    const rocks = (list: readonly DecorPlacement[]): DecorPlacement[] => list.filter((p) => p.family === 'rock');
    const was = new Map(rocks(today.decor).map((p) => [`${p.x}|${p.z}`, p]));
    const now = rocks(clumps.decor);
    for (const p of now) expect(was.get(`${p.x}|${p.z}`)).toEqual(p);
    expect(now.length).toBeLessThan(was.size * 0.85);
    expect(now.length).toBeGreaterThan(was.size * 0.4);
    // Beside relief nothing is dropped; of the stones away from it over a third are, and the dropped ones lie in bare ground:
    // fewer of them have a kept stone within two tiles than the kept ones have (gravel is a patch, so kept stones keep company).
    const kept = new Set(now.map((p) => `${p.x}|${p.z}`));
    const gone = [...was.values()].filter((p) => !kept.has(`${p.x}|${p.z}`));
    for (const p of gone) expect(atFoot(p)).toBe(false);
    const plain = [...was.values()].filter((p) => !atFoot(p));
    expect(plain.length).toBeGreaterThan(60);
    expect(gone.length / plain.length).toBeGreaterThan(0.35);
    const company = (list: readonly DecorPlacement[]): number =>
      list.filter((p) => now.some((q) => q !== p && !(q.x === p.x && q.z === p.z) && !atFoot(q) && Math.hypot(q.x - p.x, q.z - p.z) <= 2)).length / list.length;
    const keptPlain = now.filter((p) => !atFoot(p));
    console.log(`[stones] ${was.size} loose stones today, ${now.length} kept; on the plain ${plain.length}, dropped ${gone.length}; company kept ${company(keptPlain).toFixed(2)} dropped ${company(gone).toFixed(2)}`);
    expect(company(keptPlain)).toBeGreaterThan(company(gone) + 0.1);
  });

  it('draws at most a tenth more objects than today', () => {
    expect(clumps.decor.length).toBeLessThanOrEqual(today.decor.length * 1.1);
  });
});

describe('GH-3187 &calmground round 2 on Tel Marum: the land field lays the ground out in broad areas and roughens the rock top', () => {
  const { input } = today;
  const { width, height } = input;
  const field = buildLandField(input);
  const N = field.size;
  // Literals: the field is 256 texels a side, so a texel is 0.1875 of a tile on this 48-tile map.
  const TEXEL_TILES2 = (48 / 256) * (48 / 256);
  const ss = (lo: number, hi: number, x: number): number => {
    const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
    return t * t * (3 - 2 * t);
  };
  /** The smooth soil mask the mock program reads: 0.22 to 0.38 of the soil value (literals, the soft soil's own band). */
  const soilOf = (byte: number): number => ss(0.22, 0.38, (byte - 128) / 127);
  /** A `^` cliff tile: blocked, and decor 4 (literal). */
  const cliffTileAt = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && input.blocked[y * width + x] !== 0 && input.decor !== undefined && input.decor !== null && input.decor[y * width + x] === 4;
  /** Brute force: tiles from a point to the nearest cliff tile's edge, searched five tiles out. */
  const cliffDist = (px: number, pz: number): number => {
    let best = Infinity;
    const hx = Math.floor(px);
    const hz = Math.floor(pz);
    for (let dz = -5; dz <= 5; dz++) {
      for (let dx = -5; dx <= 5; dx++) {
        if (!cliffTileAt(hx + dx, hz + dz)) continue;
        best = Math.min(best, Math.hypot(Math.max(hx + dx - px, 0, px - (hx + dx + 1)), Math.max(hz + dz - pz, 0, pz - (hz + dz + 1))));
      }
    }
    return best;
  };
  interface Texel { px: number; pz: number; tx: number; tz: number; r: number; g: number; b: number; a: number; open: boolean; top: boolean }
  const texels: Texel[] = [];
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const o = (j * N + i) * 4;
      const px = ((i + 0.5) / N) * width;
      const pz = ((j + 0.5) / N) * height;
      const tx = Math.floor(px);
      const tz = Math.floor(pz);
      texels.push({ px, pz, tx, tz, r: field.data[o] as number, g: (field.data[o + 1] as number) / 255, b: (field.data[o + 2] as number) / 255, a: (field.data[o + 3] as number) / 255, open: input.blocked[tz * width + tx] === 0, top: cliffTileAt(tx, tz) });
    }
  }
  /** The areas, in tiles squared and largest first, of the connected groups of texels `on` marks (4-neighbour). */
  const areas = (on: (k: number) => boolean): number[] => {
    const seen = new Uint8Array(N * N);
    const out: number[] = [];
    for (let s0 = 0; s0 < N * N; s0++) {
      if (seen[s0] !== 0 || !on(s0)) continue;
      let n = 0;
      const stack = [s0];
      seen[s0] = 1;
      while (stack.length > 0) {
        const c = stack.pop() as number;
        n++;
        const ci = c % N;
        const cj = (c - ci) / N;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const ni = ci + di;
          const nj = cj + dj;
          if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
          const q = nj * N + ni;
          if (seen[q] === 0 && on(q)) {
            seen[q] = 1;
            stack.push(q);
          }
        }
      }
      out.push(n * TEXEL_TILES2);
    }
    return out.sort((x, y) => y - x);
  };
  const total = (list: number[]): number => list.reduce((x, y) => x + y, 0);

  it('the red earth lies in a few broad areas: larger than today\'s patches, and no small ones', () => {
    const land = areas((k) => (texels[k] as Texel).open && soilOf((texels[k] as Texel).r) > 0.5);
    // Today's patches, from the macro field the shipped terrain2 ground reads, through the same mask.
    const macro = buildMacroField(width, height);
    const was = areas((k) => (texels[k] as Texel).open && soilOf(macro.data[k] as number) > 0.5);
    const openTiles2 = texels.filter((t) => t.open).length * TEXEL_TILES2;
    // Between a sixth and a third of the open ground: areas, and the pale ground still the field.
    expect(total(land) / openTiles2).toBeGreaterThan(0.16);
    expect(total(land) / openTiles2).toBeLessThan(0.33);
    // Broad: nine tenths of it in areas of fifty tiles squared or more, where today's largest patch is under eighty.
    expect(total(land.filter((v) => v >= 50)) / total(land)).toBeGreaterThan(0.9);
    expect(land[0] as number).toBeGreaterThan(2 * (was[0] as number));
    expect(was[0] as number).toBeLessThan(80);
    // And quiet: at most five areas over a tile squared, where a fine noise would leave dozens.
    expect(land.filter((v) => v >= 1).length).toBeLessThanOrEqual(5);
  });

  it('earth collects at the low side of a step, and the rise above it is pale', () => {
    // Tel Marum's bench, literals from the map: tiles x 18 to 30 on rows 25 and 26 stand two levels over the floor around them.
    const onBench = texels.filter((t) => t.tx >= 18 && t.tx <= 30 && (t.tz === 25 || t.tz === 26));
    const atFoot = texels.filter((t) => t.tx >= 18 && t.tx <= 30 && (t.tz === 23 || t.tz === 24 || t.tz === 27 || t.tz === 28));
    expect(onBench.length).toBeGreaterThan(500);
    const mean = (list: Texel[], of: (t: Texel) => number): number => list.reduce((x, t) => x + of(t), 0) / list.length;
    expect(mean(atFoot, (t) => soilOf(t.r))).toBeGreaterThan(0.6);
    expect(mean(onBench, (t) => soilOf(t.r))).toBeLessThan(0.05);
    expect(mean(onBench, (t) => t.a)).toBeGreaterThan(0.8);
    expect(mean(atFoot, (t) => t.a)).toBeLessThan(0.1);
  });

  it('pale ground and red earth never share a texel', () => {
    expect(texels.filter((t) => t.a > 0.02).length).toBeGreaterThan(3000);
    expect(texels.filter((t) => soilOf(t.r) > 0.02 && t.a > 0.02)).toHaveLength(0);
  });

  it('grey stone comes through the open ground only beside a cliff: strongest at its foot, gone within 2.4 tiles, in tongues', () => {
    const stone = texels.filter((t) => t.g > 0);
    expect(stone.length).toBeGreaterThan(2000);
    for (const t of stone) {
      expect(t.top).toBe(false);
      expect(cliffDist(t.px, t.pz)).toBeLessThanOrEqual(2.4);
    }
    const open = texels.filter((t) => t.open);
    const near = open.filter((t) => cliffDist(t.px, t.pz) <= 0.3).map((t) => t.g).sort((x, y) => x - y);
    const far = open.filter((t) => cliffDist(t.px, t.pz) >= 1.5 && cliffDist(t.px, t.pz) <= 2.4).map((t) => t.g);
    expect(near.length).toBeGreaterThan(400);
    expect(total(near) / near.length).toBeGreaterThan(0.35);
    expect(total(far) / far.length).toBeLessThan(0.03);
    // Tongues: along the foot itself a tenth of the ground has under half the stone the strongest tenth has.
    expect(near[Math.floor(0.1 * (near.length - 1))] as number).toBeLessThan(0.5 * (near[Math.floor(0.9 * (near.length - 1))] as number));
    // It stays a margin: under a tenth of the open ground is as much as a third stone.
    expect(open.filter((t) => t.g > 0.33).length / open.length).toBeLessThan(0.1);
  });

  it('a rock top takes earth in pockets over a quarter of it or so, and the rock still stands proud inside one', () => {
    const tops = texels.filter((t) => t.top);
    expect(tops.length).toBeGreaterThan(15000);
    for (const t of texels) if (!t.top) expect(t.b).toBe(0);
    const share = tops.filter((t) => t.b >= 0.3).length / tops.length;
    expect(share).toBeGreaterThan(0.15);
    expect(share).toBeLessThan(0.4);
    // The height blend, written out (terrain2: each weight lifted by 0.6 of its image's height; what is within 0.1 of the
    // highest survives). In the strongest pocket, rock at its image's full height against earth at half height is still
    // drawn, and rock at a fifth of its height (a joint) is not: the earth has it.
    const strongest = Math.max(...tops.map((t) => t.b));
    const survives = (rockHeight: number): boolean => {
      const rock = 1 - strongest + 0.6 * rockHeight;
      const earth = strongest + 0.6 * 0.5;
      return rock > Math.max(rock, earth) - 0.1;
    };
    expect(strongest).toBeGreaterThan(0.45);
    expect(strongest).toBeLessThan(0.55);
    expect(survives(1)).toBe(true);
    expect(survives(0.2)).toBe(false);
  });

  it('no earth at a rock top\'s rim, and the pockets are narrow: none within 0.35 of a tile of ground that is not rock, nine parts in ten of them within 0.38 of a tile of bare rock', () => {
    // Run 4's frame: earth at the rim and on the ledges matched the open ground beside it, so a blocked edge read as
    // walkable; and the pockets were blotches two tiles wide. Brute force: a top texel's distance to the nearest tile that
    // is not a cliff tile, among its tile's eight neighbours (the map's own edge is no rim).
    const rimDistance = (px: number, pz: number): number => {
      let best = Infinity;
      const hx = Math.floor(px);
      const hz = Math.floor(pz);
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const tx = hx + dx;
          const tz = hz + dz;
          if (tx < 0 || tz < 0 || tx >= width || tz >= height || cliffTileAt(tx, tz)) continue;
          best = Math.min(best, Math.hypot(Math.max(tx - px, 0, px - tx - 1), Math.max(tz - pz, 0, pz - tz - 1)));
        }
      }
      return best;
    };
    const tops = texels.filter((t) => t.top);
    const rim = tops.filter((t) => rimDistance(t.px, t.pz) <= 0.35);
    const inner = tops.filter((t) => rimDistance(t.px, t.pz) >= 0.85);
    expect(rim.length).toBeGreaterThan(1500);
    expect(inner.length).toBeGreaterThan(5000);
    for (const t of rim) expect(t.b).toBe(0);
    expect(inner.filter((t) => t.b >= 0.3).length / inner.length).toBeGreaterThan(0.2);
    const pockets = areas((k) => (texels[k] as Texel).top && (texels[k] as Texel).b >= 0.3);
    console.log(`[pockets] ${pockets.length} pockets, largest ${(pockets[0] as number).toFixed(2)} tiles2, total ${total(pockets).toFixed(1)}; rim texels ${rim.length}, inner ${inner.length}`);
    expect(pockets.length).toBeGreaterThan(40);
    // Narrow: how many texels (0.19 of a tile each) a pocket texel lies from the nearest texel that is no pocket.
    const isPocket = (i: number, j: number): boolean => i >= 0 && j >= 0 && i < N && j < N && (texels[j * N + i] as Texel).top && (texels[j * N + i] as Texel).b >= 0.3;
    const deep: number[] = [0, 0, 0, 0, 0, 0, 0, 0];
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        if (!isPocket(i, j)) continue;
        let r = 1;
        search: for (; r < 7; r++) {
          for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) if (!isPocket(i + di, j + dj)) break search;
        }
        deep[r] = (deep[r] as number) + 1;
      }
    }
    console.log(`[pockets] texels by steps to bare rock: ${deep.join(' ')}`);
    const all = deep.reduce((x, y) => x + y, 0);
    // Nine pocket texels in ten are within two texels (0.38 of a tile) of bare rock, and under one in twenty is over three
    // away: a pocket is a joint or a hollow under a tile across, a tile and a half where two meet.
    expect(((deep[1] as number) + (deep[2] as number)) / all).toBeGreaterThan(0.8);
    expect(((deep[4] as number) + (deep[5] as number) + (deep[6] as number) + (deep[7] as number)) / all).toBeLessThan(0.05);
    expect((deep[6] as number) + (deep[7] as number)).toBe(0);
  });
});

describe('GH-3187 &calmground on Tel Marum: fewer flecks, near the ground\'s own tone, and none of them a square', () => {
  const { input, tones } = today;
  const { width, height } = input;
  // limestone.6 and limestone.4, literals: one step down and one step up the open tone's ramp.
  const FLECKS = ['#8C7659', '#B8A182'] as const;
  const unit = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const before = buildScatterTiled(input, tones, BG);
  const after = buildScatterTiled(input, { ...tones, calmScatter: FLECKS }, BG);
  const same = (t: number): boolean => {
    const a0 = before.vertexStart[t] as number;
    const a1 = before.vertexStart[t + 1] as number;
    const b0 = after.vertexStart[t] as number;
    const b1 = after.vertexStart[t + 1] as number;
    if (a1 - a0 !== b1 - b0) return false;
    for (let k = 0; k < (a1 - a0) * 3; k++) {
      if (before.mesh.positions[a0 * 3 + k] !== after.mesh.positions[b0 * 3 + k] || before.mesh.colors[a0 * 3 + k] !== after.mesh.colors[b0 * 3 + k]) return false;
    }
    return true;
  };
  // A tile whose marks change is plain open ground and nothing else: no cover, not blocked, no decor (0), written as literals.
  const moved: number[] = [];
  for (let t = 0; t < width * height; t++) if (!same(t)) moved.push(t);

  it('moves the marks of plain open tiles only', () => {
    expect(moved.length).toBeGreaterThan(600);
    for (const t of moved) {
      expect(input.blocked[t]).toBe(0);
      expect(input.decor === null ? 0 : input.decor[t]).toBe(0);
    }
  });

  it('draws about half as many marks there, every one in one of the two tones', () => {
    let was = 0;
    let now = 0;
    const tonesSeen = new Set<string>();
    for (const t of moved) {
      was += ((before.vertexStart[t + 1] as number) - (before.vertexStart[t] as number)) / 4;
      now += ((after.vertexStart[t + 1] as number) - (after.vertexStart[t] as number)) / 4;
      if ((input.cover[t] as number) !== 0) continue;
      for (let v = after.vertexStart[t] as number; v < (after.vertexStart[t + 1] as number); v++) {
        const c = [after.mesh.colors[v * 3], after.mesh.colors[v * 3 + 1], after.mesh.colors[v * 3 + 2]] as number[];
        const which = FLECKS.find((h) => unit(h).every((u, i) => Math.abs(u - (c[i] as number)) < 1e-6));
        expect(which).toBeDefined();
        tonesSeen.add(which as string);
      }
    }
    console.log(`[flecks] ${moved.length} open tiles: ${was} marks today, ${now} calm (${((now / was) * 100).toFixed(0)}%)`);
    expect(now / was).toBeGreaterThan(0.35);
    expect(now / was).toBeLessThan(0.55);
    expect(tonesSeen.size).toBe(2);
  });

  describe('round 2, with the land field: the chips lie in gravel and the worn ground between is bare', () => {
    // karst.2 and limestone.4, literals: the land field's stone and pale tones.
    const gathered = buildScatterTiled(input, { ...tones, calmScatter: FLECKS, landform: { stone: '#8A857A', pale: '#B8A182' } }, BG);
    const marks = (m: typeof after, t: number): number => ((m.vertexStart[t + 1] as number) - (m.vertexStart[t] as number)) / 4;
    /** Plain open tiles that hold chips on the calm ground of round 1. */
    const chipped = moved.filter((t) => (input.cover[t] as number) === 0 && marks(after, t) > 0);
    const kept = chipped.filter((t) => marks(gathered, t) > 0);
    /** Brute force: tiles from tile `t`'s nearest edge to the nearest `^` cliff tile (decor 4, blocked), by Chebyshev rings. */
    const ringsToCliff = (t: number): number => {
      const x = t % width;
      const y = Math.floor(t / width);
      for (let r = 1; r <= 6; r++) {
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            const n = ny * width + nx;
            if (input.blocked[n] !== 0 && input.decor !== null && input.decor[n] === 4) return r;
          }
        }
      }
      return Infinity;
    };

    it('a tile either keeps its chips whole or loses them all, and four tiles in ten or so keep them', () => {
      expect(chipped.length).toBeGreaterThan(600);
      for (const t of chipped) expect([0, marks(after, t)]).toContain(marks(gathered, t));
      console.log(`[flecks] round 2: ${kept.length} of ${chipped.length} chipped tiles keep their chips`);
      expect(kept.length / chipped.length).toBeGreaterThan(0.3);
      expect(kept.length / chipped.length).toBeLessThan(0.55);
      // Nothing else moves: a tile that is not plain open ground is drawn as on the calm ground.
      for (let t = 0; t < width * height; t++) if (!chipped.includes(t)) expect(marks(gathered, t)).toBe(marks(after, t));
    });

    it('every tile beside a cliff keeps its chips, and far from one most of the ground is bare', () => {
      const beside = chipped.filter((t) => ringsToCliff(t) === 1);
      expect(beside.length).toBeGreaterThan(60);
      for (const t of beside) expect(marks(gathered, t)).toBeGreaterThan(0);
      const farOut = chipped.filter((t) => ringsToCliff(t) >= 4);
      expect(farOut.length).toBeGreaterThan(300);
      expect(farOut.filter((t) => marks(gathered, t) > 0).length / farOut.length).toBeLessThan(0.45);
    });

    it('the chips far from a cliff lie in patches, not tile by tile: nine in ten have a chipped neighbour, and the bare ground is one sheet', () => {
      const has = new Set(kept);
      const farKept = kept.filter((t) => ringsToCliff(t) >= 4);
      expect(farKept.length).toBeGreaterThan(80);
      const neighboured = farKept.filter((t) => [1, -1, width, -width].some((d) => has.has(t + d)));
      expect(neighboured.length / farKept.length).toBeGreaterThan(0.9);
      // The largest connected sheet of bare chipped-before tiles holds most of the bare ground.
      const bare = new Set(chipped.filter((t) => !has.has(t)));
      let largest = 0;
      const seen = new Set<number>();
      for (const s0 of bare) {
        if (seen.has(s0)) continue;
        let n = 0;
        const stack = [s0];
        seen.add(s0);
        while (stack.length > 0) {
          const c = stack.pop() as number;
          n++;
          for (const d of [1, -1, width, -width]) {
            const q = c + d;
            if (d === 1 && c % width === width - 1) continue;
            if (d === -1 && c % width === 0) continue;
            if (bare.has(q) && !seen.has(q)) {
              seen.add(q);
              stack.push(q);
            }
          }
        }
        largest = Math.max(largest, n);
      }
      expect(largest).toBeGreaterThan(150);
    });
  });

  it('cuts no fleck as a diamond: a chip\'s diagonals do not cross at their middles', () => {
    // A diamond (and any parallelogram) has p0 + p2 = p1 + p3. Draping a mark on the ground keeps that, so it can be read off
    // the drawn quads: today nearly every fleck passes it, calm almost none.
    const parallelograms = (m: typeof before, tiles: readonly number[]): [number, number] => {
      let n = 0;
      let par = 0;
      for (const t of tiles) {
        if ((input.cover[t] as number) !== 0) continue;
        for (let v = m.vertexStart[t] as number; v < (m.vertexStart[t + 1] as number); v += 4) {
          const P = m.mesh.positions;
          const dx = (P[v * 3] as number) + (P[(v + 2) * 3] as number) - (P[(v + 1) * 3] as number) - (P[(v + 3) * 3] as number);
          const dz = (P[v * 3 + 2] as number) + (P[(v + 2) * 3 + 2] as number) - (P[(v + 1) * 3 + 2] as number) - (P[(v + 3) * 3 + 2] as number);
          n++;
          if (Math.hypot(dx, dz) < 1e-4) par++;
        }
      }
      return [n, par];
    };
    const [n0, p0] = parallelograms(before, moved);
    const [n1, p1] = parallelograms(after, moved);
    expect(p0 / n0).toBeGreaterThan(0.9);
    expect(n1).toBeGreaterThan(600);
    expect(p1 / n1).toBeLessThan(0.02);
  });

  it('a chip has four unequal arms, never longer than its radius, turned every way, wound like the diamond', () => {
    const firstAngles: number[] = [];
    const spreads: number[] = [];
    for (let i = 0; i < 400; i++) {
      const a = (i * 0.61803398875) % 1;
      const b = (i * 0.41421356237) % 1;
      const c = chipCorners(2, a, b);
      expect(c).toHaveLength(4);
      // y is squashed by 0.62: undo it to read the arms.
      const arms = c.map(([x, y]) => Math.hypot(x, y / 0.62));
      expect(Math.max(...arms)).toBeLessThanOrEqual(2 + 1e-9);
      expect(Math.min(...arms)).toBeGreaterThanOrEqual(2 * 0.45 - 1e-9);
      spreads.push(Math.max(...arms) / Math.min(...arms));
      // Convex and clockwise on a y-down screen, as `diamondCorners` is: every turn has the same sign.
      for (let k = 0; k < 4; k++) {
        const p = c[k] as readonly [number, number];
        const q = c[(k + 1) % 4] as readonly [number, number];
        const r = c[(k + 2) % 4] as readonly [number, number];
        expect((q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0])).toBeGreaterThan(0);
      }
      firstAngles.push(Math.atan2((c[0] as readonly [number, number])[1] / 0.62, (c[0] as readonly [number, number])[0]));
    }
    // Unequal arms: the longest is a third longer than the shortest on the median chip, and nearly none is even.
    spreads.sort((x, y) => x - y);
    expect(spreads[200] as number).toBeGreaterThan(1.33);
    expect(spreads.filter((v) => v < 1.1).length).toBeLessThan(20);
    // Turned every way: the first corner's bearing covers the circle, not one side of it.
    const quarters = new Set(firstAngles.map((t) => Math.floor(((t + Math.PI) / (2 * Math.PI)) * 4) % 4));
    expect(quarters.size).toBe(4);
  });
});
