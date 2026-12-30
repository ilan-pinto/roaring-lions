/**
 * GH-3390: the coastal plain's thirteen maps with the land block each is to carry, checked with no browser.
 *
 * Five of them carry the block in their files today (`deir_amun_3` and the four Mina Sahil maps). The other
 * eight are given theirs here, in memory, so that the three promises of the task are measured on every map of the group
 * before any of them ships:
 *  - no tile, cover or height change: the same sim to the hash, at once and after two seconds;
 *  - the drawn rock keeps the blocked tiles' outline: nothing of a cut tile is drawn outside it or above its own level, a
 *    cut tile still stands over the ground beside it, and no open tile's centre is lifted (nothing on open ground reads
 *    as cover);
 *  - the ground's triangle count, held under a ceiling and written out for the report.
 *
 * Oracles are literals: the map list is the issue's, the levels are restated, and the block per map is written here.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, type MapId, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom } from '../../packages/render/src/three/ThreeRenderer';
import { buildGroundTiled, buildTerrainSurface, crownMask, liftCrowns, type TerrainInput } from '../../packages/render/src/three/terrain';
import { cliffContext } from '../../packages/render/src/three/terrain/cliff';
import { rendererOptionsFor } from '../../packages/app/src/renderer-options';
import { withLandGround } from '../../packages/app/src/land-ground';
import { landFailures } from '../validate_land.mjs';

type Block = NonNullable<MapJson['land']>;
const FLAT: Block = { plants: 'clumps', ground: 'coast' };
// The plain's rock is wind-worn sandstone (kurkar), not jointed limestone: the worn cut of GH-3389, not the blocks.
const CUT: Block = { cliffs: 'worn', plants: 'clumps', ground: 'coast' };
/** LITERALS, from the issue: the thirteen maps, each with the block it is to carry. The three with `^` tiles and an
 *  elevation grid have their banks cut; the other ten have no rock to cut. */
const GROUP: Readonly<Record<string, Block>> = {
  khan_rafid: FLAT,
  khan_rafid_2: FLAT,
  khan_rafid_3: FLAT,
  khan_rafid_4: FLAT,
  deir_amun: CUT,
  deir_amun_2: CUT,
  // The widest bank of the group: 279 rock tiles, its top drawn a step down the ramp so it does not read as open sand.
  deir_amun_3: { ...CUT, rock_step: 1 },
  mina_sahil: FLAT,
  mina_sahil_2: FLAT,
  mina_sahil_3: FLAT,
  mina_sahil_4: FLAT,
  marj_perimeter: FLAT,
  tutorial_ground: FLAT,
};
/** The maps whose FILES carry the block today (the picture's two). The pin a map's turning-on edits. */
const IN_FILE = ['deir_amun_3', 'mina_sahil', 'mina_sahil_2', 'mina_sahil_3', 'mina_sahil_4'];
/** One elevation level in world units, restated: 0.7655 m at 3 m a tile. */
const LEVEL = 0.255155;
const BG = paletteColor('shadow.1');

const fileOf = (id: string): MapJson => maps[id as MapId] as MapJson;
const bare = (id: string): MapJson => {
  const json = { ...fileOf(id) };
  delete json.land;
  return json;
};
const withBlock = (id: string): MapJson => ({ ...bare(id), land: GROUP[id] as Block });

function world(json: MapJson): Sim {
  const parsed = parseMap(json);
  const sim = new Sim({ seed: 3390, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  return sim;
}

interface Drawn {
  readonly input: TerrainInput;
  readonly ground: ReturnType<typeof buildGroundTiled>;
  readonly decor: number;
  readonly blocked: Uint8Array;
  readonly boulder: Uint8Array;
}
function draw(json: MapJson, quality: 'high' | 'medium' | 'low' = 'high'): Drawn {
  const parsed = parseMap(json);
  const sim = world(json);
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const tones = withLandGround(rendererOptionsFor(parsed, { colorVision: 'default', quality }, '/'), parsed, { preset: quality }).options.terrainTones;
  const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tones, paletteColor, BG, crown, false);
  const input = built.composed.input as TerrainInput;
  return { input, ground: buildGroundTiled(input, tones, BG), decor: built.composed.decorPlacements.length, blocked: Uint8Array.from(sim.blocked), boulder: Uint8Array.from(sim.boulder) };
}

/** The highest drawn up-facing surface of tile `t` over the point, or null where the tile draws none there. */
function drawnOn(g: Drawn['ground'], t: number, px: number, pz: number): number | null {
  const P = g.mesh.positions;
  const I = g.mesh.indices;
  let best: number | null = null;
  for (let k = g.indexStart[t] as number; k < (g.indexStart[t + 1] as number); k += 3) {
    const a = I[k] as number;
    const b = I[k + 1] as number;
    const c = I[k + 2] as number;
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

const numbers: Record<string, Record<string, number>> = {};

describe('GH-3390: the group, and which of its files carry the block', () => {
  it('is the issue\'s thirteen maps, all arid, and the block written here is legal on each', () => {
    expect(Object.keys(GROUP)).toHaveLength(13);
    for (const id of Object.keys(GROUP)) {
      const file = fileOf(id);
      expect(file, id).toBeDefined();
      expect(parseMap(file).terrain, id).toBe('arid');
      expect(landFailures(withBlock(id), id), id).toEqual([]);
      // A map is given cut banks exactly when it has rock to cut and levels for it to stand on.
      const rock = file.rows.some((row) => row.includes('^')) && Array.isArray(file.elevation);
      expect((GROUP[id] as Block).cliffs === 'worn', id).toBe(rock);
    }
  });

  it('five files carry it today, with exactly the block written here, and the other eight carry none', () => {
    const carrying = Object.keys(GROUP).filter((id) => fileOf(id).land !== undefined);
    expect(carrying).toEqual(IN_FILE);
    for (const id of IN_FILE) expect(fileOf(id).land, id).toEqual(GROUP[id]);
  });
});

describe.each(Object.keys(GROUP))('GH-3390: %s with its block', (id) => {
  it('is the same sim as without one: four grids and the hash, at once and after two seconds', () => {
    const plain = world(bare(id));
    const drawn = world(withBlock(id));
    const { rock_step: step, ...parts } = GROUP[id] as Block;
    expect(parseMap(withBlock(id)).land).toEqual(step === undefined ? parts : { ...parts, rockStep: step });
    expect(parseMap(bare(id)).land).toBeNull();
    for (const grid of ['blocked', 'boulder', 'cover', 'elevation'] as const) expect(Array.from(drawn[grid]), grid).toEqual(Array.from(plain[grid]));
    expect(drawn.hash()).toBe(plain.hash());
    for (let k = 0; k < 40; k++) {
      plain.tick();
      drawn.tick();
    }
    expect(drawn.hash()).toBe(plain.hash());
  });

  it('keeps the blocked tiles\' outline, lifts no open tile, and stays under the triangle ceiling', () => {
    const today = draw(bare(id));
    const land = draw(withBlock(id));
    const { width, height } = land.input;
    const elevation = land.input.elevation as Uint8Array;
    const ctx = cliffContext(land.input, buildTerrainSurface(land.input));
    const P = land.ground.mesh.positions;
    let cut = 0;
    let lowest = Infinity;
    let openMoved = 0;
    for (let t = 0; t < width * height; t++) {
      const x = t % width;
      const y = (t - x) / width;
      if (ctx !== null && ctx.mask[t] !== 0) {
        cut++;
        // A cut tile is a blocked ridge tile (4 is `DECOR_RIDGE`), never a building and never open ground.
        expect(land.blocked[t], `cut ${x},${y}`).not.toBe(0);
        expect((land.input.decor as Uint8Array)[t], `cut ${x},${y}`).toBe(4);
        const top = (elevation[t] as number) * LEVEL;
        let foot = Infinity;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            foot = Math.min(foot, (elevation[ny * width + nx] as number) * LEVEL);
          }
        }
        // Nothing of it is drawn outside its own tile, or above its own level by more than a low stone: the worn bank marks
        // a rock edge that has no drop with stones up to a quarter of a level high (GH-3389). 0.25 is typed here, not read
        // from the cliff code. Falsify: 0.25 -> 0.1: all three maps go red (their stones stand 0.11 to 0.17 of a level over).
        for (let v = land.ground.vertexStart[t] as number; v < (land.ground.vertexStart[t + 1] as number); v++) {
          expect(P[v * 3] as number).toBeGreaterThanOrEqual(x - 1e-6);
          expect(P[v * 3] as number).toBeLessThanOrEqual(x + 1 + 1e-6);
          expect(P[v * 3 + 2] as number).toBeGreaterThanOrEqual(y - 1e-6);
          expect(P[v * 3 + 2] as number).toBeLessThanOrEqual(y + 1 + 1e-6);
          expect(P[v * 3 + 1] as number).toBeLessThanOrEqual(top + 0.25 * LEVEL + 1e-4);
        }
        // And its middle still stands over the lowest ground beside it: a blocked tile never looks open.
        const mid = drawnOn(land.ground, t, x + 0.5, y + 0.5);
        expect(mid, `cut ${x},${y} draws its middle`).not.toBeNull();
        lowest = Math.min(lowest, ((mid as number) - foot) / LEVEL);
      }
      if (land.blocked[t] === 0 && land.boulder[t] === 0) {
        // Open ground: its middle is where it was. Nothing the block draws stands on it as rock would.
        const a = drawnOn(today.ground, t, x + 0.5, y + 0.5);
        const b = drawnOn(land.ground, t, x + 0.5, y + 0.5);
        if (a === null || b === null) {
          expect(b, `open ${x},${y}`).toBe(a);
        } else if (Math.abs(b - a) > 1e-6) {
          openMoved++;
        }
      }
    }
    expect(openMoved).toBe(0);
    const cuts = (GROUP[id] as Block).cliffs === 'worn';
    if (cuts) {
      // Not vacuous: the least of the three is deir_amun, 33 tiles of its 99 with lower ground beside them.
      expect(cut).toBeGreaterThan(20);
      // At least 0.3 of a level (0.23 m) over the foot at the tile's middle.
      expect(lowest).toBeGreaterThanOrEqual(0.3);
    } else {
      expect(cut).toBe(0);
    }
    const triangles = land.ground.mesh.indices.length / 3;
    const before = today.ground.mesh.indices.length / 3;
    // A flat map's ground is not cut at all; a cut map's is held under the heaviest land map shipped (tel_marum_2,
    // 108,203) with room to spare.
    if (cuts) expect(triangles).toBeLessThan(110_000);
    else expect(triangles).toBe(before);
    numbers[id] = { trianglesToday: before, triangles, decorToday: today.decor, decor: land.decor, cutTiles: cut, lowestMiddleOverFootLevels: Number.isFinite(lowest) ? Math.round(lowest * 1000) / 1000 : 0 };
  });
});

describe('GH-3390: where the bank meets the map\'s border it is one plain cut', () => {
  it('a border rock tile is never cut by the worn bank, and below its top nothing of it stands inside its own outline', () => {
    // The manager, from deir_amun_3's east end (30 Dec 2026): the worn bank ran off the map and ended in a face towards
    // nothing, broken into slabs with a dark streak down each gap. On the border the bank is to be the plain terrace a map
    // without the block draws, and the worn shape starts one tile inside.
    // Falsify: take the `worn && (x === 0 || ...)` line out of `cliffContext`: border tiles are cut, and deir_amun_3 alone
    // has vertices inside the outline of its four border cliff tiles.
    // 0.05 of a level is typed here: a low stone on a rock edge is sunk 0.01 of a level, so it is not taken for a face.
    const insideLow = (land: Drawn, cutToo: boolean): { tiles: number; cut: number; low: number } => {
      const { width, height } = land.input;
      const decor = land.input.decor as Uint8Array;
      const elevation = land.input.elevation as Uint8Array;
      const ctx = cliffContext(land.input, buildTerrainSurface(land.input));
      const P = land.ground.mesh.positions;
      let tiles = 0;
      let cut = 0;
      let low = 0;
      for (let t = 0; t < width * height; t++) {
        const x = t % width;
        const y = (t - x) / width;
        if (decor[t] !== 4 || (x > 0 && y > 0 && x < width - 1 && y < height - 1)) continue;
        tiles++;
        if (ctx !== null && ctx.mask[t] !== 0) cut++;
        if (!cutToo && ctx !== null && ctx.mask[t] !== 0) continue;
        const top = (elevation[t] as number) * LEVEL;
        for (let v = land.ground.vertexStart[t] as number; v < (land.ground.vertexStart[t + 1] as number); v++) {
          if ((P[v * 3 + 1] as number) >= top - 0.05 * LEVEL) continue;
          const px = (P[v * 3] as number) - x;
          const pz = (P[v * 3 + 2] as number) - y;
          if (Math.min(px, 1 - px, pz, 1 - pz) > 1e-4) low++;
        }
      }
      return { tiles, cut, low };
    };
    let seenByBlocks = 0;
    for (const id of Object.keys(GROUP).filter((k) => (GROUP[k] as Block).cliffs === 'worn')) {
      const worn = insideLow(draw(withBlock(id)), true);
      // Literals, counted off the map files: `^` tiles on the map's border.
      expect(worn.tiles, id).toBe(({ deir_amun: 6, deir_amun_2: 52, deir_amun_3: 13 } as Record<string, number>)[id]);
      expect(worn.cut, `${id}: border tiles cut`).toBe(0);
      expect(worn.low, `${id}: vertices inside a border tile's outline, below its top`).toBe(0);
      // The same map with the blocks, which still cut a border tile: the reading can see a cut tile when there is one.
      const blocks = insideLow(draw({ ...withBlock(id), land: { ...(GROUP[id] as Block), cliffs: 'blocks' } }), true);
      seenByBlocks += blocks.cut > 0 && blocks.low > 0 ? 1 : 0;
    }
    expect(seenByBlocks).toBeGreaterThan(0);
  });
});

describe('GH-3390: the walls of the border tile take the worn face\'s tone', () => {
  it('is the colour the worn faces inside it are drawn in, lit as a terrace wall is', () => {
    // The manager, from the picture (30 Dec 2026): the plain border tile kept the terrace's baked darker wall tone and read
    // as a darker block beside the paler bank. Lit from the way it faces instead, the east cut got no sun at all.
    // Falsify: in `ground.ts` give a border wall `faceEastColor` again (the colour goes red), or a sideways normal (the light).
    for (const id of Object.keys(GROUP).filter((k) => (GROUP[k] as Block).cliffs === 'worn')) {
      const land = draw(withBlock(id));
      const { width, height } = land.input;
      const decor = land.input.decor as Uint8Array;
      const elevation = land.input.elevation as Uint8Array;
      const { positions: P, colors: C, normals: M, wallAlbedo: W } = land.ground.mesh;
      if (M === undefined || W === undefined) throw new Error(`${id}: the ground mesh carries no normals or no wall flags`);
      const ctx = cliffContext(land.input, buildTerrainSurface(land.input));
      const key = (v: number): string => [C[v * 3], C[v * 3 + 1], C[v * 3 + 2]].map((c) => (c as number).toFixed(4)).join(',');
      // The worn faces' own colour, read off the mesh: the commonest among the steep rock vertices of the cut tiles.
      const faces = new Map<string, number>();
      for (let t = 0; t < width * height; t++) {
        if (ctx === null || ctx.mask[t] === 0) continue;
        for (let v = land.ground.vertexStart[t] as number; v < (land.ground.vertexStart[t + 1] as number); v++) {
          if (W[v] === 1 && Math.abs(M[v * 3 + 1] as number) < 0.5) faces.set(key(v), (faces.get(key(v)) ?? 0) + 1);
        }
      }
      const face = [...faces].sort((a, b) => b[1] - a[1])[0]?.[0];
      expect(face, `${id}: a worn face colour`).toBeDefined();
      let walls = 0;
      const wrong: string[] = [];
      for (let t = 0; t < width * height; t++) {
        const x = t % width;
        const y = (t - x) / width;
        if (decor[t] !== 4 || (x > 0 && y > 0 && x < width - 1 && y < height - 1)) continue;
        const top = (elevation[t] as number) * LEVEL;
        for (let v = land.ground.vertexStart[t] as number; v < (land.ground.vertexStart[t + 1] as number); v++) {
          if ((P[v * 3 + 1] as number) >= top - 0.05 * LEVEL) continue;
          walls++;
          const east = Math.abs((P[v * 3] as number) - (x + 1)) < 1e-4;
          const south = Math.abs((P[v * 3 + 2] as number) - (y + 1)) < 1e-4;
          const up = M[v * 3] === 0 && M[v * 3 + 1] === 1 && M[v * 3 + 2] === 0;
          if (key(v) !== face || !up || !(east || south)) wrong.push(`${x},${y} ${key(v)} n ${M[v * 3]},${M[v * 3 + 1]},${M[v * 3 + 2]}`);
        }
      }
      // Not vacuous: every one of these maps has a wall on its border.
      expect(walls, `${id}: wall vertices on the border`).toBeGreaterThan(0);
      expect(wrong.slice(0, 3), `${id}: ${wrong.length} of ${walls}, face ${face}`).toEqual([]);
    }
  });
});

describe('GH-3390: the numbers, for the report', () => {
  it('writes them where GH3390_NUMBERS says, and nowhere otherwise', () => {
    const out = process.env.GH3390_NUMBERS;
    expect(Object.keys(numbers)).toHaveLength(13);
    if (out === undefined) return;
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(numbers, null, 1)}\n`);
  });
});
