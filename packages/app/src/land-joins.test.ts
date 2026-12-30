/**
 * GH-3389: rock that touches at a corner alone is drawn joined (`terrain/crown.ts` `humpJoins`, `terrain/surface.ts`
 * `humpJoin`), on the hill maps' one-tile ridges.
 *
 * The rule: the sim lets no unit between two such tiles, so the picture shows no way through. Before, the humps came down to
 * open sand there, and Umm Zeitoun III's read as a field of cones.
 *
 * Oracles are literals: the corners are read off the map files by eye, the heights are metres from the order.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { applyTerrain, paletteColor, parseMap, structures as structureCatalogue, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom } from '@lions/render/three';
import { buildGroundTiled, buildTerrainSurface, crownMask, fieldWorldY, liftCrowns, type TerrainInput } from '@lions/render/terrain';
import { landTonesFor } from './renderer-options';

const BG = paletteColor('shadow.1');
const METRE = 1 / 3;

/** Per map, each corner where a hump touches rock: the corner, and the two tiles. `cut`: the second is cut rock, not a hump. */
const JOINS: Readonly<Record<string, readonly { at: [number, number]; a: [number, number]; b: [number, number]; cut?: true }[]>> = {
  umm_zeitoun_3: [
    { at: [11, 5], a: [11, 4], b: [10, 5] },
    { at: [10, 6], a: [10, 5], b: [9, 6] },
    { at: [11, 8], a: [11, 7], b: [10, 8] },
    { at: [16, 6], a: [16, 5], b: [15, 6] },
    { at: [17, 8], a: [17, 7], b: [16, 8] },
    { at: [16, 9], a: [16, 8], b: [15, 9] },
    { at: [17, 5], a: [16, 5], b: [17, 4], cut: true },
  ],
  qarn_hadid_3: [
    { at: [4, 11], a: [4, 10], b: [3, 11] },
    { at: [3, 12], a: [3, 11], b: [2, 12] },
    { at: [6, 13], a: [6, 12], b: [5, 13] },
    { at: [11, 13], a: [10, 12], b: [11, 13] },
    { at: [4, 18], a: [3, 17], b: [4, 18] },
    { at: [3, 21], a: [2, 20], b: [3, 21] },
    { at: [1, 14], a: [1, 13], b: [0, 14], cut: true },
    { at: [1, 19], a: [1, 19], b: [0, 18], cut: true },
  ],
};

function build(id: string) {
  const parsed = parseMap((maps as unknown as Record<string, MapJson>)[id] as MapJson);
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const tones = landTonesFor(parsed, 'high');
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const composed = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tones, paletteColor, BG, crown, false).composed;
  const input = composed.input as TerrainInput;
  const ground = buildGroundTiled(input, tones, BG);
  const { positions: P, indices: I } = ground.mesh;
  const surface = buildTerrainSurface(input);
  /** The highest thing the ground mesh draws over a point, over the open ground's own field there, in metres. */
  const over = (px: number, pz: number): number => {
    let best = -Infinity;
    for (let ty = Math.floor(pz) - 1; ty <= Math.floor(pz) + 1; ty++) {
      for (let tx = Math.max(0, Math.floor(px) - 1); tx <= Math.floor(px) + 1; tx++) {
        const t = ty * parsed.width + tx;
        for (let k = ground.indexStart[t] as number; k < (ground.indexStart[t + 1] as number); k += 3) {
          const [ax, ay, az, bx, by, bz, cx, cy, cz] = [0, 1, 2].flatMap((n) => [0, 1, 2].map((m) => P[(I[k + n] as number) * 3 + m] as number)) as [number, number, number, number, number, number, number, number, number];
          const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
          if (Math.abs(den) < 1e-9) continue;
          const u = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den;
          const v = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den;
          if (u < -1e-6 || v < -1e-6 || 1 - u - v < -1e-6) continue;
          best = Math.max(best, u * ay + v * by + (1 - u - v) * cy);
        }
      }
    }
    return (best - fieldWorldY(surface, px, pz)) / METRE;
  };
  return { parsed, input, over, decor: composed.decorPlacements };
}

describe.each(Object.keys(JOINS))('GH-3389 the thin rock of %s is one line across its corners', (id) => {
  const b = build(id);
  const joins = JOINS[id] as (typeof JOINS)[string];

  it('the corners listed are the ones the terrain joins, and no others', () => {
    const found: string[] = [];
    b.input.humps?.joins?.corner.forEach((v, c) => {
      if (v !== 0) found.push(`${c % (b.parsed.width + 1)},${Math.floor(c / (b.parsed.width + 1))}`);
    });
    expect(found.sort()).toEqual(joins.map((j) => j.at.join(',')).sort());
  });

  it('a line from open ground to open ground through the corner climbs rock: 2 m of it between two humps, a metre at a cut block', () => {
    // Falsify: `humpJoin` returning `NO_JOIN` at its first line.
    for (const j of joins) {
      let least = Infinity;
      // From the middle of the one tile to the corner, and on to the middle of the other where that is a hump.
      const end = j.cut === true ? 0.5 : 1;
      for (let s = 0; s <= end + 1e-9; s += 0.05) {
        const [x, z] = [0, 1].map((k) => (j.a[k] as number) + 0.5 + s * ((j.b[k] as number) - (j.a[k] as number))) as [number, number];
        least = Math.min(least, b.over(x, z));
      }
      expect(least, j.at.join(',')).toBeGreaterThan(j.cut === true ? 1 : 2);
    }
  });

  it('a join has no teeth: beside its crest, where its side begins, the drawn rock is straight between two vertices', () => {
    // The mesh is squares an eighth of a tile wide, each two triangles. Split across the crest instead of along it, every
    // square stood out as a tooth. Falsify: the `corner === 2` split dropped from `ground.ts`.
    let worst = 0;
    for (const j of joins) {
      if (j.cut === true) continue;
      const [dx, dz] = [j.b[0] - j.a[0], j.b[1] - j.a[1]];
      // Two squares' vertices off the crest, on either side, inside the two rocks' own tiles.
      const beside = (s: number, off: number): number => b.over(j.a[0] + 0.5 + s * dx - off * dz, j.a[1] + 0.5 + s * dz + off * dx);
      for (const off of [-0.125, 0.125]) {
        for (const k of [0, 1, 6, 7]) worst = Math.max(worst, Math.abs((beside(k / 8, off) + beside((k + 1) / 8, off)) / 2 - beside((k + 0.5) / 8, off)));
      }
    }
    expect(worst).toBeLessThan(0.03);
  });

  it('the middles of the open tiles at the corner are as low as open ground', () => {
    for (const j of joins) {
      for (const [x, y] of [[j.a[0], j.b[1]], [j.b[0], j.a[1]]] as const) expect(b.over(x + 0.5, y + 0.5), `open ${x},${y}`).toBeLessThan(0.05);
    }
  });

  it('no small stone or tuft lies on a join: none within a metre of a corner', () => {
    const near = b.decor.filter((p) => (p.foot === true || ['grass', 'sand', 'rock', 'slab'].includes(p.family)) && joins.some((j) => Math.hypot(p.x - j.at[0], p.z - j.at[1]) < 1 / 3));
    expect(near.map((p) => `${p.family} ${p.x.toFixed(2)},${p.z.toFixed(2)}`)).toEqual([]);
  });
});

it.each(['tel_marum_2', 'tel_marum_3', 'umm_zeitoun_2', 'umm_zeitoun_4'])('GH-3389 %s has no hump that touches rock at a corner, and no join', (id) => {
  expect(build(id).input.humps?.joins).toBeUndefined();
});
