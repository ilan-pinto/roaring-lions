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
import { buildGroundTiled, buildScatterTiled, cliffContext, cliffTileBlocks, buildTerrainSurface, type DecorPlacement, type TerrainInput } from '@lions/render/terrain';
import { rendererOptionsFor } from './renderer-options';
import { withLandMock } from './land-mock-flag';

const MAP = 'tel_marum' as MapId;
const BG = paletteColor('shadow.1');
/** One elevation level in world units (`WORLD_PER_LEVEL`), restated: 0.7655 m at 3 m a tile. */
const LEVEL = 0.255155;
/** Blocks along a cliff tile's side (`CLIFF_CELLS`), restated. */
const N = 8;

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
  const tones = { ...optionsFor().terrainTones, ...extra };
  const built = composeTerrainFrom(null, sim, parsed.decor, parsed.elevation, () => true, tones, paletteColor, BG, null, false);
  return { input: built.composed.input as TerrainInput, decor: built.composed.decorPlacements, tones };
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
    expect(c.options).toEqual({ ...base, terrainTones: { ...base.terrainTones, cliffs: true } });
    const p = withLandMock(base, new URLSearchParams('clumps'), true, candidate);
    expect(p.on).toEqual(['clumps']);
    expect(p.options).toEqual({ ...base, terrainTones: { ...base.terrainTones, clumps: true } });
    const g = withLandMock(base, new URLSearchParams('calmground'), true, candidate);
    expect(g.on).toEqual(['calmground']);
    expect(g.options.terrainTones.cliffs).toBeUndefined();
    expect(g.options.terrainTones.clumps).toBeUndefined();
  });

  it('the calmer ground is terrain2 with a paler open tone, the fine-gravel image and today\'s rock', () => {
    const g = withLandMock(base, new URLSearchParams('calmground'), true, candidate).options;
    expect(g.terrain2).toBe(true);
    expect(g.groundTextureUrl).toBe('/textures/t2/gravelly_sand.png'.replace('/textures/', (base.groundTextureUrl ?? '').replace(/[a-z0-9_]+\.jpg$/, '')));
    expect(g.rockTextureUrl).toBe(base.rockTextureUrl);
    expect(g.terrainTones.open).toBe(paletteColor('limestone.5'));
    expect(g.terrainTones.macroHue).toEqual([paletteColor('karst.1'), paletteColor('terracotta.1')]);
    expect(g.terrainTones.earth).toBe(paletteColor('terracotta.1'));
    // GH-1226's height blend is the theme's own, untouched.
    expect(g.terrainTones.heightBlend).toBe(base.terrainTones.heightBlend);
    // Every tone it does not name is today's.
    expect({ ...g.terrainTones, open: '', macroHue: undefined, earth: '' }).toEqual({ ...base.terrainTones, open: '', macroHue: undefined, earth: '' });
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
  const after = buildGroundTiled(input, tones, BG);
  const elevation = input.elevation as Uint8Array;
  const cliffTiles: number[] = [];
  for (let t = 0; t < width * height; t++) if (ctx.mask[t] !== 0) cliffTiles.push(t);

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

  it('changes no tile but a cliff tile: every other tile\'s vertices are today\'s, byte for byte', () => {
    let compared = 0;
    for (let t = 0; t < width * height; t++) {
      if (ctx.mask[t] !== 0) continue;
      const a0 = before.vertexStart[t] as number;
      const a1 = before.vertexStart[t + 1] as number;
      const b0 = after.vertexStart[t] as number;
      const b1 = after.vertexStart[t + 1] as number;
      expect(b1 - b0).toBe(a1 - a0);
      for (const [arr, size] of [['positions', 3], ['colors', 3], ['normals', 3], ['wallAlbedo', 1], ['groundUv', 2]] as const) {
        const A = (before.mesh[arr] as Float32Array).subarray(a0 * size, a1 * size);
        const B = (after.mesh[arr] as Float32Array).subarray(b0 * size, b1 * size);
        expect(Buffer.from(B.buffer, B.byteOffset, B.byteLength).equals(Buffer.from(A.buffer, A.byteOffset, A.byteLength))).toBe(true);
      }
      compared++;
    }
    expect(compared).toBe(width * height - cliffTiles.length);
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

  it('covers each cliff tile exactly once from above: its tops add up to one tile', () => {
    const P = after.mesh.positions;
    const I = after.mesh.indices;
    const wall = after.mesh.wallAlbedo as Float32Array;
    for (const t of cliffTiles) {
      let area = 0;
      for (let k = after.indexStart[t] as number; k < (after.indexStart[t + 1] as number); k += 3) {
        const a = I[k] as number;
        const b = I[k + 1] as number;
        const c = I[k + 2] as number;
        if ((wall[a] as number) >= 0) continue;
        area += Math.abs(((P[b * 3] as number) - (P[a * 3] as number)) * ((P[c * 3 + 2] as number) - (P[a * 3 + 2] as number)) - ((P[c * 3] as number) - (P[a * 3] as number)) * ((P[b * 3 + 2] as number) - (P[a * 3 + 2] as number))) / 2;
      }
      expect(area).toBeCloseTo(1, 5);
    }
  });

  it('stands a vertical face on the tile line: the blocks along a drop keep at least half of it, and at least 0.4 m', () => {
    let edges = 0;
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      const top = elevation[t] as number;
      const blocks = cliffTileBlocks(ctx, x, y).levels;
      const sides: readonly (readonly [number, number, (k: number) => number])[] = [
        [1, 0, (k) => k * N + N - 1],
        [-1, 0, (k) => k * N],
        [0, 1, (k) => (N - 1) * N + k],
        [0, -1, (k) => k],
      ];
      for (const [dx, dy, at] of sides) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const foot = elevation[ny * width + nx] as number;
        const drop = top - foot;
        if (drop < 1) continue;
        edges++;
        // 0.4 m is 0.52 of a level; a one-level drop is 0.77 m, so the floor never exceeds the drop.
        const least = foot + Math.max(0.5 * drop, 0.52);
        for (let k = 0; k < N; k++) expect(blocks[at(k)] as number).toBeGreaterThanOrEqual(least - 1e-9);
      }
    }
    expect(edges).toBeGreaterThan(150);
  });

  it('the visible face of every drop reaches down to the tile line\'s ground: an east or south wall stands on it', () => {
    const P = after.mesh.positions;
    const wall = after.mesh.wallAlbedo as Float32Array;
    let faces = 0;
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      const top = elevation[t] as number;
      for (const [dx, dy] of [[1, 0], [0, 1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= width || ny >= height) continue;
        const foot = elevation[ny * width + nx] as number;
        if (top - foot < 1 || input.blocked[ny * width + nx] !== 0) continue;
        let lowest = Infinity;
        let highest = -Infinity;
        for (let v = after.vertexStart[t] as number; v < (after.vertexStart[t + 1] as number); v++) {
          if ((wall[v] as number) < 0) continue;
          const onLine = dx === 1 ? (P[v * 3] as number) === x + 1 : (P[v * 3 + 2] as number) === y + 1;
          if (!onLine) continue;
          lowest = Math.min(lowest, P[v * 3 + 1] as number);
          highest = Math.max(highest, P[v * 3 + 1] as number);
        }
        // The open ground beside a cliff never stands above its own level plus half a level of ramp.
        expect(lowest).toBeLessThanOrEqual((foot + 0.5) * LEVEL);
        expect(highest).toBeGreaterThanOrEqual((foot + Math.max(0.5 * (top - foot), 0.52)) * LEVEL - 1e-4);
        faces++;
      }
    }
    expect(faces).toBeGreaterThan(60);
  });

  it('never lowers a block against a plain tile to its west or north, which has no face to close the slot', () => {
    let held = 0;
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      const top = elevation[t] as number;
      const blocks = cliffTileBlocks(ctx, x, y).levels;
      const plain = (nx: number, ny: number): boolean =>
        nx >= 0 && ny >= 0 && ctx.mask[ny * width + nx] === 0 && (elevation[ny * width + nx] as number) > top - 1;
      if (plain(x - 1, y)) for (let j = 0; j < N; j++, held++) expect(blocks[j * N]).toBe(top);
      if (plain(x, y - 1)) for (let i = 0; i < N; i++, held++) expect(blocks[i]).toBe(top);
    }
    expect(held).toBeGreaterThan(100);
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

  it('adds no more than a third to the ground\'s triangles', () => {
    const a = before.mesh.indices.length / 3;
    const b = after.mesh.indices.length / 3;
    expect(b).toBeGreaterThan(a);
    expect(b).toBeLessThanOrEqual(a * 1.34);
  });
});

describe('GH-3187 &cliffs on Tel Marum: stones at the foot, too low to read as cover', () => {
  const key = (p: DecorPlacement): string => `${p.family}|${p.variant}|${p.x}|${p.z}|${p.scale}`;
  const had = new Set(today.decor.map(key));
  const rubble = cliffs.decor.filter((p) => !had.has(key(p)));
  const { input } = cliffs;
  const { width } = input;
  const ctx = cliffContext(input, buildTerrainSurface(input));
  if (ctx === null) throw new Error('no cliff');

  it('keeps no slab on a stepped tile, and moves nothing else', () => {
    for (const p of cliffs.decor) {
      if (p.family !== 'slab' || !had.has(key(p))) continue;
      expect(ctx.mask[Math.floor(p.z) * width + Math.floor(p.x)]).toBe(0);
    }
    const now = new Set(cliffs.decor.map(key));
    for (const p of today.decor) {
      if (now.has(key(p))) continue;
      expect(p.family).toBe('slab');
      expect(ctx.mask[Math.floor(p.z) * width + Math.floor(p.x)]).not.toBe(0);
    }
  });

  it('lays each stone on open ground within 0.7 of a tile of a cliff tile to its west or north', () => {
    expect(rubble.length).toBeGreaterThan(60);
    for (const p of rubble) {
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.z);
      const t = ty * width + tx;
      expect(input.blocked[t]).toBe(0);
      const fromWest = tx > 0 && ctx.mask[ty * width + tx - 1] !== 0 && p.x - tx <= 0.7 + 1e-9;
      const fromNorth = ty > 0 && ctx.mask[(ty - 1) * width + tx] !== 0 && p.z - ty <= 0.7 + 1e-9;
      expect(fromWest || fromNorth).toBe(true);
    }
  });

  it('no stone stands above 0.35 m', () => {
    // The tallest `rock` model is 0.55 m and the thickest `slab` 0.28 m at scale 1 (measured from art/meshes/decor).
    for (const p of rubble) {
      expect(['rock', 'slab']).toContain(p.family);
      expect((p.family === 'rock' ? 0.55 : 0.28) * p.scale).toBeLessThanOrEqual(0.35);
    }
  });

  it('draws no more objects than today', () => {
    expect(cliffs.decor.length).toBeLessThanOrEqual(today.decor.length);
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

  it('every bush is a low cushion: at most 0.7 m', () => {
    // The bush model is 0.9 m tall at scale 1.
    const bushes = after.filter((p) => p.family === 'bush');
    expect(bushes.length).toBeGreaterThan(30);
    for (const p of bushes) expect(0.9 * p.scale).toBeLessThanOrEqual(0.7 + 1e-9);
  });

  it('moves nothing that is not a plant', () => {
    const others = (list: readonly DecorPlacement[]): DecorPlacement[] => list.filter((p) => p.family !== 'grass' && p.family !== 'bush');
    expect(others(clumps.decor)).toEqual(others(today.decor));
  });
});
