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
import { buildGroundTiled, buildScatterTiled, cliffContext, cliffTile, buildTerrainSurface, isTerrace, smoothLevel, type DecorPlacement, type TerrainInput } from '@lions/render/terrain';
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
  /** The drawn surface of tile `t` at `(px, pz)` seen from above: the highest up-facing triangle over the point, or null. */
  const P = after.mesh.positions;
  const I = after.mesh.indices;
  const wall = after.mesh.wallAlbedo as Float32Array;
  const drawnAt = (t: number, px: number, pz: number, faces = false): number | null => {
    let best: number | null = null;
    for (let k = after.indexStart[t] as number; k < (after.indexStart[t + 1] as number); k += 3) {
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
  };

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

  it('no bay runs deeper than 0.45 of a tile from the line it opens on, and a bay opens on a side, never on a corner alone', () => {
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
          expect(depth).toBeLessThanOrEqual(0.45 + 1e-9);
          expect(depth).toBeGreaterThanOrEqual(-1e-9);
        }
        // Where its floor runs on into the next tile along the face, that tile drops to the same side.
        expect(elevation[(y + s.bayDy) * width + x + s.bayDx] as number).toBeLessThanOrEqual((elevation[t] as number) - 1);
      }
    }
    expect(bays).toBeGreaterThan(300);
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

  it('a blocked tile never looks open: beyond half a tile from every drop, the rock stands at least 0.23 m over the lowest ground beside it', () => {
    // 0.3 of a level is 0.23 m. A bay's floor lies at the open ground's height, so this is the rule that keeps a bay shallow.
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
          if (footDistance(t, px, pz) <= 0.5) continue;
          // Something is drawn over every point: a block's top, or the leaning face of the block beside it.
          expect(drawnAt(t, px, pz, true)).not.toBeNull();
          const h = drawnAt(t, px, pz);
          if (h === null) continue;
          expect(h).toBeGreaterThanOrEqual((lowest + 0.3) * LEVEL);
          seen++;
        }
      }
    }
    expect(seen).toBeGreaterThan(2000);
  });

  it('the first face: walking in from a drop\'s tile line, rock at least half the drop high, and at least 0.4 m, is met within half a tile', () => {
    // 0.52 of a level is 0.4 m. Before it lies either nothing (the face stands on the line) or a bay's floor at the ground's
    // own height, which a low talus lifts by 0.24 of a level at most.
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
          // Rock is met, or the floor that is this foot's own stops within 0.45 of a tile.
          expect(open).toBeLessThanOrEqual(0.45);
          if (met < 0) continue;
          if (met < 0.1) onLine++;
          else inBay++;
        }
      }
    }
    // The foot is broken, and not gone: both kinds of stretch are common.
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

  it('no joint follows the tile grid: of the faces off a tile line, fewer than one in eight runs within 3 degrees of an axis', () => {
    // Faces at every angle would put 12 in 180, one in fifteen, that near an axis.
    let off = 0;
    let onAxis = 0;
    for (const t of cliffTiles) {
      for (let k = after.indexStart[t] as number; k < (after.indexStart[t + 1] as number); k += 3) {
        const a = I[k] as number;
        const b = I[k + 1] as number;
        if ((wall[a] as number) < 0 || (wall[b] as number) < 0) continue;
        const ax = P[a * 3] as number, az = P[a * 3 + 2] as number;
        const bx = P[b * 3] as number, bz = P[b * 3 + 2] as number;
        const len = Math.hypot(bx - ax, bz - az);
        // The pair down a face's own side, and a face too short to read.
        if (len < 0.05) continue;
        // A face that stands on a tile line, and leans back from it by 0.06 of a tile at most, is the foot itself.
        const by = (u: number, v: number): boolean => Math.abs(u - Math.round(u)) < 0.065 && Math.abs(v - Math.round(v)) < 0.065 && Math.round(u) === Math.round(v);
        if (by(ax, bx) || by(az, bz)) continue;
        off++;
        const turn = (Math.atan2(Math.abs(bz - az), Math.abs(bx - ax)) * 180) / Math.PI;
        if (turn < 3 || turn > 87) onAxis++;
      }
    }
    expect(off).toBeGreaterThan(3000);
    expect(onAxis / off).toBeLessThan(0.125);
  });

  it('blocks of clearly different sizes, and wide ones at the face: no row of upright prisms along a foot', () => {
    // A tile is 9 square metres. A block is every part that shares a seed.
    const areas = new Map<number, number>();
    const atFace = new Set<number>();
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      for (const part of cliffTile(ctx, x, y).parts) {
        if (part.seed.plain) continue;
        if (!part.seed.bay && part.seed.reach < 0.3) atFace.add(part.seed.key);
        let a = 0;
        for (let i = 0; i < part.xs.length; i++) {
          const j = (i + 1) % part.xs.length;
          a += (part.xs[i] as number) * (part.zs[j] as number) - (part.xs[j] as number) * (part.zs[i] as number);
        }
        areas.set(part.seed.key, (areas.get(part.seed.key) ?? 0) + (a / 2) * 9);
      }
    }
    const all = [...areas.values()].sort((a, b) => a - b);
    expect(all.length).toBeGreaterThan(1500);
    const big = all.filter((m2) => m2 >= 1).length / all.length;
    const small = all.filter((m2) => m2 < 0.33).length / all.length;
    expect(big).toBeGreaterThan(0.08);
    expect(big).toBeLessThan(0.25);
    expect(small).toBeGreaterThan(0.12);
    // And the largest is at least five times the middle one.
    expect(all[all.length - 1] as number).toBeGreaterThan(5 * (all[all.length >> 1] as number));
    // The face: of the rock blocks seeded within 0.3 of a tile of a drop, few are under a third of a square metre. A face
    // cut from many of those stood as a row of upright prisms (the first Metal sheet showed it).
    const face = [...atFace].map((k) => areas.get(k) as number);
    const faceSmall = face.filter((m2) => m2 < 0.33).length / face.length;
    const faceMid = face.sort((a, b) => a - b)[face.length >> 1] as number;
    expect(faceSmall).toBeLessThan(0.2);
    expect(faceMid).toBeGreaterThan(0.5);
    // About three rock blocks a cliff tile at the face (180 tiles), not five.
    expect(face.length).toBeGreaterThan(400);
    expect(face.length).toBeLessThan(600);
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

  it('adds no more than 60,000 triangles to the ground, in the same one mesh', () => {
    const a = before.mesh.indices.length / 3;
    const b = after.mesh.indices.length / 3;
    expect(b).toBeGreaterThan(a + 10000);
    expect(b).toBeLessThanOrEqual(a + 60000);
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

  it('lays each added object at a foot: on open ground within 0.7 of a tile of the face, or in a bay within a quarter of a tile of the tile line', () => {
    expect(rubble.length).toBeGreaterThan(120);
    let open = 0;
    let bay = 0;
    for (const p of rubble) {
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.z);
      const t = ty * width + tx;
      if (ctx.mask[t] === 0) {
        expect(input.blocked[t]).toBe(0);
        const fromWest = tx > 0 && ctx.mask[ty * width + tx - 1] !== 0 && p.x - tx <= 0.7 + 1e-9;
        const fromNorth = ty > 0 && ctx.mask[(ty - 1) * width + tx] !== 0 && p.z - ty <= 0.7 + 1e-9;
        expect(fromWest || fromNorth).toBe(true);
        open++;
        continue;
      }
      // In a bay: beside a side of its tile that drops at least a level, and standing no higher than 0.3 of a level over that
      // foot (the floor is the ground's own height, lifted by its talus).
      const top = elevation[t] as number;
      let near = false;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = tx + dx;
        const ny = ty + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= input.height) continue;
        const foot = elevation[ny * width + nx] as number;
        if (foot > top - 1) continue;
        const d = dx > 0 ? tx + 1 - p.x : dx < 0 ? p.x - tx : dy > 0 ? ty + 1 - p.z : p.z - ty;
        const ground = isTerrace(surface, nx, ny) ? foot : smoothLevel(surface, dx > 0 ? tx + 1 : dx < 0 ? tx : p.x, dy > 0 ? ty + 1 : dy < 0 ? ty : p.z);
        if (d <= 0.25 && p.y <= (ground + 0.3) * LEVEL) near = true;
      }
      expect(near).toBe(true);
      bay++;
    }
    expect(open).toBeGreaterThan(40);
    expect(bay).toBeGreaterThan(80);
  });

  it('no stone stands above 0.35 m and no bay bush above 0.65 m', () => {
    // The tallest `rock` model is 0.55 m, the thickest `slab` 0.28 m and the bush 0.9 m at scale 1 (measured from art/meshes/decor).
    const tall: Record<string, number> = { rock: 0.55, slab: 0.28, bush: 0.9 };
    const cap: Record<string, number> = { rock: 0.35, slab: 0.35, bush: 0.65 };
    let bushes = 0;
    for (const p of rubble) {
      expect(['rock', 'slab', 'bush']).toContain(p.family);
      expect((tall[p.family] as number) * p.scale).toBeLessThanOrEqual(cap[p.family] as number);
      if (p.family === 'bush') {
        bushes++;
        // A bush stands in a bay, never on the open ground beside the face.
        expect(ctx.mask[Math.floor(p.z) * width + Math.floor(p.x)]).not.toBe(0);
      }
    }
    expect(bushes).toBeGreaterThan(20);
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
