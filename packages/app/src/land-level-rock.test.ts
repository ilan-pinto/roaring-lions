/**
 * GH-3389: `land.level_rock: "stands"`. The Long Crest's rock bands run two ways. The ones across the slope stood a level over the
 * ground below them and were cut cliffs; the ones along the crest's contours lie level with the ground on both sides, and the cut,
 * which needs a drop (`cliffContext`), left them flat slabs. With the key every rock tile is drawn one level over its own ground.
 *
 * What these serve: what the player sees equals what the sim does. A wall a vehicle cannot cross looks like one whichever way it
 * runs, and what is drawn stays under the two levels the sim lets a blocked tile hide.
 *
 * Oracles are literals: the counts are of the map's own rows, typed from a run of 1 Jan 2027, and the levels are the file's.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, type MapId, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom } from '@lions/render/three';
import { buildGroundTiled, cliffContext, buildTerrainSurface, crownMask, liftCrowns, type TerrainInput } from '@lions/render/terrain';
import { landTonesFor } from './renderer-options';

const BG = paletteColor('shadow.1');
/** One elevation level in world units, and the sim's rise of a blocked tile, restated. */
const LEVEL = 0.255155;
const SIGHT_RISE = 2;
/** The map's 310 rock tiles but two that lie inside the rock. */
const EDGES = 308;

function compose(stands: boolean, cliffs = true) {
  const file = maps.long_crest as MapJson;
  const land = { ...file.land };
  if (!stands) delete land.level_rock;
  if (!cliffs) {
    delete land.cliffs;
    delete land.outline;
  }
  const parsed = parseMap({ ...file, land });
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const tones = landTonesFor(parsed, 'high');
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tones, paletteColor, BG, crown, false);
  const input = built.composed.input as TerrainInput;
  const ctx = cliffContext(input, buildTerrainSurface(input));
  if (cliffs && ctx === null) throw new Error('long_crest cuts no cliff');
  return { file, parsed, sim, input, ctx: ctx as NonNullable<typeof ctx>, ground: buildGroundTiled(input, tones, BG) };
}

describe('GH-3389: The Long Crest stands its level rock', () => {
  const was = compose(false);
  const now = compose(true);
  const { width, height } = now.input;
  const rows = now.file.rows as string[];
  const rock = (x: number, y: number): boolean => rows[y]?.[x] === '^';
  /** Each rock tile with open ground, or the next band's gap, on one of its eight sides. */
  const edges: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!rock(x, y)) continue;
      let open = false;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (x + dx >= 0 && y + dy >= 0 && x + dx < width && y + dy < height && !rock(x + dx, y + dy)) open = true;
      if (open) edges.push(y * width + x);
    }
  }

  it('every rock tile at an edge of the rock is a cut cliff, whichever way its band runs; without the key under half are', () => {
    // Falsify: `LEVEL_ROCK_RISE` -> 0 in crown.ts; or drop `levelRockStands` from `landTonesFor`: 132 again.
    const cutOf = (c: typeof now): number => edges.filter((t) => c.ctx.mask[t] !== 0).length;
    expect(edges.length).toBe(EDGES);
    expect(cutOf(was)).toBe(132);
    expect(cutOf(now)).toBe(EDGES);
    expect(now.ctx.spared).toBeNull();
  });

  it('the rock is drawn one level over its own ground, under the two the sim lets it hide, and open ground is where it was', () => {
    // Falsify: `LEVEL_ROCK_RISE` -> 2 in crown.ts; or drop the `DECOR_RIDGE` test of `standRock` (the open ground rises).
    const own = now.parsed.elevation;
    let highest = 0;
    for (let t = 0; t < width * height; t++) {
      const x = t % width;
      const isRock = rock(x, (t - x) / width);
      expect((now.input.elevation as Uint8Array)[t], `tile ${x},${(t - x) / width}`).toBe((own[t] as number) + (isRock ? 1 : 0));
      if (!isRock) continue;
      for (let v = now.ground.vertexStart[t] as number; v < (now.ground.vertexStart[t + 1] as number); v++) highest = Math.max(highest, (now.ground.mesh.positions[v * 3 + 1] as number) / LEVEL - (own[t] as number));
    }
    expect(highest).toBeGreaterThan(0.9);
    expect(highest).toBeLessThan(SIGHT_RISE);
    // The sim has the map it had.
    expect(now.sim.hash()).toBe(was.sim.hash());
  });

  it('the cut is inside the cliffs\' budget, and no other map asks for it', () => {
    // What the cut adds to the tiles it cuts, as `land-hills.test.ts` measures it for every other map.
    const plain = compose(false, false);
    const of = (c: typeof now, t: number): number => ((c.ground.indexStart[t + 1] as number) - (c.ground.indexStart[t] as number)) / 3;
    const added = edges.reduce((n, t) => n + of(now, t) - of(plain, t), 0);
    expect(added).toBeGreaterThan(20000);
    expect(added).toBeLessThanOrEqual(60000);
    // Falsify: add the key to another map's file.
    expect((Object.keys(maps) as MapId[]).filter((id) => (maps[id] as MapJson).land?.level_rock !== undefined)).toEqual(['long_crest']);
  });
});
