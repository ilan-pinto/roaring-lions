/**
 * GH-3389: the limestone hills' land (Qarn Hadid x3, Umm Zeitoun x4, The Long Crest), with the Tel Marum block written
 * into each map's JSON here. `UNCHANGED` lists the maps whose own files carry it.
 *
 * What these serve: what the player sees equals what the sim does. The block changes no tile, cover or level the sim
 * reads; a drawn tile stays inside its own outline and a cut cliff never rises above its own level; and the cost in
 * triangles is known for each of the eight maps before a browser is spent on one. The Long Crest is first: it is 96x96
 * and drawn in chunks. And the cliffs' budget: cutting a map's cliffs adds 60,000 triangles to its ground at the most.
 *
 * Oracles are literals: the digest is of the file at the revision before the block, and the counts are typed from the
 * census run of 30 Dec 2026 (`tools/src/perf/land-census.test.ts`), not read back from the build under test.
 *
 *   LAND_NOTES=1 prints each map's counts.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, type MapId, type MapJson } from '@lions/data';
import { maps as shipped } from '@lions/data/content';
import { maps } from './land-before.fixture';
import { composeTerrainFrom } from '@lions/render/three';
import { buildGroundTiled, cliffContext, cliffCost, buildTerrainSurface, crownMask, liftCrowns, type TerrainInput } from '@lions/render/terrain';
import { landTonesFor } from './renderer-options';

const note = (line: string): void => {
  if (process.env.LAND_NOTES !== undefined) console.log(line);
};
const BG = paletteColor('shadow.1');
/** One elevation level in world units, restated. */
const LEVEL = 0.255155;
const BLOCK = { cliffs: 'blocks', plants: 'clumps', ground: 'calm', trees: 'olive' } as const;

/** The hill maps whose files carry the block, and each file's digest without it: no tile, cover, level, marker or zone
 *  moved when the block went in. A map is listed here by the commit that gives it the block. */
const UNCHANGED: readonly (readonly [id: MapId, digest: string])[] = [
  ['umm_zeitoun', 'a2f4be48215391a7695ec989b8d24b717713904c0b272e57dd1145c2c0f0176f'],
  ['umm_zeitoun_2', '5978875ae2e0c76d532ffbada941bc8bff0e09cec5965551182ba65f99d57d18'],
  ['umm_zeitoun_3', '4704ff3c204d0e07e770e13914fdb9013ea855778d3d18b9a5b701e8a951664d'],
  ['umm_zeitoun_4', '93d504410edb9d092f4ebc385a697841a4f21ca81c661bd8b50b8aaa76f175ba'],
  ['qarn_hadid', '0f4e04f05937e71ae7dc0a20613eaa29b49ab545d15c3043cfc95b4e307e76f2'],
  ['qarn_hadid_2', 'e52554fff6080fac1c9ed39698e3d39c22acad58aefff58add4daedd271335f8'],
  ['qarn_hadid_3', '4f827a43defaaa0a74510cbb9cc24aa438e3d739213b2db726a6bea0cc385f23'],
  ['long_crest', '7595e35c0032743fea0e50e5e26b5751fbe87cb4788ffb3ab9e5ad9b543a3f08'],
];

/**
 * The eight maps, The Long Crest first, with the ground's triangles today and with the block, and the decor objects
 * today and with it. LITERALS (High preset): the triangles typed from the census, the objects from this rig's own run
 * (the census composes a map as the boot does, with the land ground and the mission's keep-clear tiles, and counts a
 * few objects more or fewer).
 */
const HILLS: readonly (readonly [id: string, side: number, groundToday: number, groundLand: number, decorToday: number, decorLand: number])[] = [
  // 4,610 objects before its start tiles were listed (`FORMED_UP` in tree-clear.ts): the trees over the force are gone;
  // 4,604 before those in front of it, as the camera sees it, went too (`TREE_FORMED_VIEW_TILES`).
  ['long_crest', 96, 287078, 311199, 6046, 4595],
  // The four Umm Zeitoun maps keep their orchards' floor bare (`landTilled`): with shrub under every grove tree left out,
  // III drew 2,384 objects and IV 1,962, a third and a quarter more than today.
  ['umm_zeitoun', 48, 61153, 67249, 1784, 1517],
  ['umm_zeitoun_2', 48, 57467, 75839, 1712, 1560],
  ['umm_zeitoun_3', 48, 65167, 85965, 1792, 2104],
  ['umm_zeitoun_4', 48, 64996, 95979, 1556, 1658],
  ['qarn_hadid', 48, 67286, 94804, 1619, 1570],
  // Qarn Hadid II is the one map over the cliffs' budget: cut whole it added 67,705 (123,676); with 90 bench steps left
  // plain it adds 57,075.
  ['qarn_hadid_2', 48, 55971, 112950, 1377, 1584],
  ['qarn_hadid_3', 48, 65666, 98946, 1345, 1167],
];
/** Tel Marum's rule, typed: a map with the block draws at most a fifth more objects than it does today. */
const OBJECTS_MORE = 1.2;

function compose(id: MapId, land: typeof BLOCK | null): { sim: Sim; input: TerrainInput; decor: number; ground: ReturnType<typeof buildGroundTiled> } {
  const bare = maps[id] as MapJson;
  const parsed = parseMap(land === null ? bare : { ...bare, land });
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const tones = landTonesFor(parsed, 'high');
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tones, paletteColor, BG, crown, false);
  const input = built.composed.input as TerrainInput;
  return { sim, input, decor: built.composed.decorPlacements.length, ground: buildGroundTiled(input, tones, BG) };
}

describe('GH-3389: a hill map\'s file carries the block and nothing else in it moved', () => {
  it.each(UNCHANGED)('%s: with the block left out, the file is the one of the revision before (sha-256 of its JSON, a literal)', (id, digest) => {
    // Falsify: change one character of a row, a level, a marker or a zone in the map's file.
    const file = shipped[id] as MapJson;
    // The files also round the rock's ends (GH-3389, step 2). This file measures the straight cut; `land-round.test.ts` the round one.
    // The Long Crest also stands its level rock: `land-level-rock.test.ts`.
    expect(file.land).toEqual({ ...BLOCK, outline: 'strong', ...(id === 'long_crest' ? { outline: 'swept', level_rock: 'stands' } : {}) });
    const bare = { ...file };
    delete bare.land;
    // The key order of the file is kept by the spread, less `land`: the same text `JSON.stringify` gave before the block.
    expect(createHash('sha256').update(JSON.stringify(bare)).digest('hex')).toBe(digest);
  });
});

describe.each(HILLS)('GH-3389: %s (%i a side) with the hills\' land block', (id, side, groundToday, groundLand, decorToday, decorLand) => {
  const today = compose(id as MapId, null);
  const land = compose(id as MapId, BLOCK);
  const { width, height } = land.input;

  it('the sim reads the same map: no blocked tile, vehicle wall, cover or level differs, and the size is the file\'s', () => {
    // Falsify: in `compose`, hand `applyTerrain` a map with one row edited when `land` is set.
    expect([width, height]).toEqual([side, side]);
    for (const grid of ['blocked', 'cover', 'elevation'] as const) {
      expect(Buffer.from(land.sim[grid] as Uint8Array).equals(Buffer.from(today.sim[grid] as Uint8Array)), grid).toBe(true);
    }
    expect(land.sim.hash()).toBe(today.sim.hash());
  });

  it('every tile is drawn inside its own outline, and a cut cliff tile never above its own level', () => {
    // Falsify: in `pushCliffTile`, push one vertex at `x - 0.2`; or lift a block's top by a level.
    const ctx = cliffContext(land.input, buildTerrainSurface(land.input));
    expect(ctx).not.toBeNull();
    const P = land.ground.mesh.positions;
    const elevation = land.input.elevation as Uint8Array;
    let cut = 0;
    for (let t = 0; t < width * height; t++) {
      const x = t % width;
      const y = (t - x) / width;
      const isCut = ctx !== null && ctx.mask[t] !== 0;
      if (isCut) cut++;
      for (let v = land.ground.vertexStart[t] as number; v < (land.ground.vertexStart[t + 1] as number); v++) {
        const px = P[v * 3] as number;
        const pz = P[v * 3 + 2] as number;
        if (px < x - 1e-6 || px > x + 1 + 1e-6 || pz < y - 1e-6 || pz > y + 1 + 1e-6) throw new Error(`${id}: tile ${x},${y} draws a vertex at ${px},${pz}, outside its outline`);
        if (isCut && (P[v * 3 + 1] as number) > (elevation[t] as number) * LEVEL + 1e-4) throw new Error(`${id}: cut tile ${x},${y} rises above its level`);
      }
    }
    note(`[hills] ${id}: ${cut} cut cliff tiles`);
    expect(cut).toBeGreaterThan(0);
  });

  it('the cost in triangles and objects is the census\'s: the ground today and with the block, the decor today and with it', () => {
    // Falsify: change any one of the four literals of this map's row.
    const a = today.ground.mesh.indices.length / 3;
    const b = land.ground.mesh.indices.length / 3;
    note(`[hills] ${id}: ground ${a} -> ${b} triangles (+${b - a}); decor ${today.decor} -> ${land.decor} objects`);
    expect([a, b, today.decor, land.decor]).toEqual([groundToday, groundLand, decorToday, decorLand]);
    // Falsify: `OBJECTS_MORE` -> 1.15 (Umm Zeitoun III and Qarn Hadid II draw 18% and 15% more).
    expect(land.decor).toBeLessThanOrEqual(Math.floor(decorToday * OBJECTS_MORE));
  });
});

/**
 * THE BUDGET (`CLIFF_BUDGET_TRIANGLES` in `cliff.ts`). 60,000 is the cap Tel Marum's own test holds (`land-cliffs.test.ts`),
 * typed here. Qarn Hadid II's ridge is a stepped massif, 622 tiles of rock rising a level a row, and cut whole it added
 * 67,705. So a map that would go over leaves bench steps plain: a tile of the rock one level over ROCK on every lower
 * side, the ones whose drop the camera never sees (north and west) first, the deepest in the rock first.
 */
const CAP = 60000;
/** The four Tel Marum maps and the eight hill maps: every map the block is written for. */
const LAND_MAPS = ['tel_marum', 'tel_marum_1', 'tel_marum_2', 'tel_marum_3', ...HILLS.map((h) => h[0])] as const;

describe('GH-3389: the cliffs\' budget, 60,000 triangles added to a map\'s ground at the most', () => {
  const built = new Map(LAND_MAPS.map((id) => {
    const today = compose(id as MapId, null);
    const land = compose(id as MapId, BLOCK);
    const ctx = cliffContext(land.input, buildTerrainSurface(land.input));
    if (ctx === null) throw new Error(`${id} has no cliff tile`);
    let added = 0;
    for (let t = 0; t < land.input.width * land.input.height; t++) {
      if (ctx.mask[t] !== 0) added += ((land.ground.indexStart[t + 1] as number) - (land.ground.indexStart[t] as number) - (today.ground.indexStart[t + 1] as number) + (today.ground.indexStart[t] as number)) / 3;
    }
    return [id, { land, ctx, added }] as const;
  }));

  it.each(LAND_MAPS)('%s: its cut tiles add no more than 60,000 triangles, and no more than the builder\'s own estimate', (id) => {
    // Falsify: `CLIFF_BUDGET_TRIANGLES` -> 600000 (Qarn Hadid II adds 67,705); or `CLIFF_COST_SEEN_LOW` -> 100 (the
    // estimate falls under what several maps add).
    const b = built.get(id);
    if (b === undefined) throw new Error(id);
    const estimate = cliffCost(b.land.input, b.ctx.mask, b.ctx.levels);
    note(`[budget] ${id}: cut tiles add ${b.added}; the estimate is ${estimate}`);
    expect(b.added).toBeLessThanOrEqual(CAP);
    expect(b.added).toBeLessThanOrEqual(estimate);
    expect(estimate).toBeLessThanOrEqual(CAP);
  });

  it('eleven of the twelve fit and are cut whole, as before the budget: nothing is left plain on them', () => {
    // Falsify: `CLIFF_BUDGET_TRIANGLES` -> 20000 (Tel Marum I, III and others are over that).
    for (const id of LAND_MAPS) {
      if (id === 'qarn_hadid_2') continue;
      expect(built.get(id)?.ctx.spared, id).toBeNull();
    }
  });

  it('Qarn Hadid II leaves 90 bench steps plain: each one level over rock on every lower side, with no drop to the east or south, three tiles or more inside the rock', () => {
    // Falsify: `for (const seen of [false, true])` -> `[true, false]` (the seen steps go first); or drop `!k.bench ||`
    // from `cliffSpare` (walls over open ground go plain).
    const b = built.get('qarn_hadid_2');
    if (b === undefined || b.ctx.spared === null) throw new Error('Qarn Hadid II left nothing plain');
    const { width, height } = b.land.input;
    const decor = b.land.input.decor as Uint8Array;
    const L = b.ctx.levels;
    let spared = 0;
    for (let t = 0; t < width * height; t++) {
      if (b.ctx.spared[t] === 0) continue;
      spared++;
      expect(b.ctx.mask[t]).toBe(0);
      const x = t % width;
      const y = (t - x) / width;
      // `4` is DECOR_RIDGE, a literal.
      expect(decor[t]).toBe(4);
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const n = ny * width + nx;
          // Three tiles or more inside the rock: every tile within two of it is rock.
          if (Math.max(Math.abs(dx), Math.abs(dy)) <= 2 && decor[n] !== 4) throw new Error(`${x},${y} is left plain within two tiles of ground that is not rock`);
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== 1) continue;
          const drop = (L[t] as number) - (L[n] as number);
          if (drop > 1) throw new Error(`${x},${y} is left plain over a drop of ${drop}`);
          if (drop === 1 && ((dx === 1 && dy === 0) || (dx === 0 && dy === 1))) throw new Error(`${x},${y} is left plain with a face the camera sees`);
        }
      }
    }
    expect(spared).toBe(90);
    // 466 cliff tiles cut whole (a literal, from the census): 376 are still cut.
    let cut = 0;
    for (const v of b.ctx.mask) cut += v;
    expect(cut).toBe(376);
  });
});
