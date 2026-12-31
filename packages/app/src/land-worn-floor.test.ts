/**
 * GH-3390: a worn bank's bay floor is the open sand run in to the rock's foot, and it lies 1.5 cm over the sand beyond the tile's
 * line. The face that closes that step is sand too. In the bank's own stone it was a line thinner than a pixel, and it showed
 * as a row of dark dots along every such tile line, on ground a unit walks over.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { applyTerrain, paletteColor, parseMap, structures as structureCatalogue, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom } from '@lions/render/three';
import { buildGroundTiled, crownMask, liftCrowns, type TerrainInput } from '@lions/render/terrain';
import { rendererOptionsFor } from './renderer-options';
import { withLandGround } from './land-ground';

const BG = paletteColor('shadow.1');

function ground(json: MapJson): ReturnType<typeof buildGroundTiled>['mesh'] {
  const parsed = parseMap(json);
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const t = withLandGround(rendererOptionsFor(parsed, { colorVision: 'default', quality: 'high' }, '/'), parsed, { preset: 'high', timeOfDay: 'day' }).options.terrainTones;
  const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, t, paletteColor, BG, crown, false);
  return buildGroundTiled(built.composed.input as TerrainInput, t, BG).mesh;
}

describe('GH-3390: the edge of a worn bank\'s sandy floor', () => {
  // What is left is rock that lies a little lower than the sand beside it: its own side, in its own stone.
  it.each([
    ['deir_amun', 2, 40],
    ['deir_amun_2', 3, 30],
    ['deir_amun_3', 5, 120],
  ] as const)('%s: it is closed in sand, not in the bank\'s stone', (id, stone, sand) => {
    // Falsify: either `worn && s.bay` in `pushCliffTile` made false. The first: 50, 19 and 138 strips of stone. The second: 4 on II and 9 on III.
    const { positions: P, normals, colors: C, wallAlbedo, indices: I } = ground(maps[id] as MapJson);
    const N = normals as Float32Array;
    const W = wallAlbedo as Float32Array;
    const place = (v: number): string => [0, 1, 2].map((k) => (P[v * 3 + k] as number).toFixed(4)).join(' ');
    const tone = (v: number): string => [0, 1, 2].map((k) => Math.round((C[v * 3 + k] as number) * 255)).join(' ');
    const ROCK = '140 118 89'; // limestone.6, a bank's top and sides at step 2
    const SAND = '209 190 158';
    const top = new Set<string>();
    for (let v = 0; v < W.length; v++) if (W[v] === -1 && tone(v) === SAND) top.add(place(v));
    expect(top.size).toBeGreaterThan(1000);
    let inStone = 0;
    let inSand = 0;
    for (let k = 0; k < I.length; k += 3) {
      const t = [I[k], I[k + 1], I[k + 2]] as [number, number, number];
      const ys = t.map((v) => P[v * 3 + 1] as number);
      const low = Math.min(...ys);
      const [ax, az, bx, bz, cx, cz] = t.flatMap((v) => [P[v * 3] as number, P[v * 3 + 2] as number]) as [number, number, number, number, number, number];
      // An upright strip, no taller than a hand, that hangs from the edge of the sand.
      if (Math.max(...ys) - low > 0.1 || Math.abs((bx - ax) * (cz - az) - (bz - az) * (cx - ax)) > 1e-7) continue;
      if (!t.some((v) => (P[v * 3 + 1] as number) > low + 1e-6 && top.has(place(v)))) continue;
      if (W[t[0]] === 1 && tone(t[0]) === ROCK && (N[t[0] * 3 + 1] as number) < 0.7) inStone++;
      else if (W[t[0]] === -1 && tone(t[0]) === SAND) inSand++;
    }
    expect(inStone).toBeLessThanOrEqual(stone);
    expect(inSand).toBeGreaterThan(sand);
  }, 60_000);
});
