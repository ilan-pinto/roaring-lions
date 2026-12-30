/**
 * GH-3187: a map's `land.outline`, held on Tel Marum II and III with the key written into their JSON here.
 *
 * The rule every check here serves: the curve is drawn, and what the player sees still equals what the sim does. Numbers are
 * literals, restated from the order (half a tile at the most) and never imported from the code under test.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { applyTerrain, paletteColor, parseMap, structures as structureCatalogue, type MapJson, type ParsedMap } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom } from '@lions/render/three';
import {
  buildGroundTiled,
  buildTerrainSurface,
  cliffContext,
  cliffMarkY,
  crownMask,
  humpRiseAt,
  liftCrowns,
  roundFrom,
  roundShift,
  roundTo,
  smoothWorldY,
  type CliffContext,
  type DecorPlacement,
  type RoundField,
  type TerrainInput,
} from '@lions/render/terrain';
import { openSightLines } from './land-sight.fixture';
import { landTonesFor } from './renderer-options';

const BG = paletteColor('shadow.1');
const raw = maps as unknown as Record<string, MapJson>;
type Outline = 'gentle' | 'strong';

interface Built {
  readonly parsed: ParsedMap;
  readonly input: TerrainInput;
  readonly decor: readonly DecorPlacement[];
  readonly ground: ReturnType<typeof buildGroundTiled>;
}

function build(id: string, outline?: Outline, cut = true): Built {
  const file = raw[id] as MapJson;
  // Deir Amun III is the coast's worn bank; its file carries no land block on this branch.
  const land: NonNullable<MapJson['land']> = id === 'deir_amun_3' ? { cliffs: 'worn', plants: 'clumps', ground: 'coast' } : { ...file.land };
  delete land.outline;
  if (!cut) delete land.cliffs;
  const parsed = parseMap({ ...file, land: { ...land, ...(outline !== undefined ? { outline } : {}) } });
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const tones = landTonesFor(parsed, 'high');
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const composed = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tones, paletteColor, BG, crown, false).composed;
  const input = composed.input as TerrainInput;
  return { parsed, input, decor: composed.decorPlacements, ground: buildGroundTiled(input, tones, BG) };
}

/** The highest thing the ground mesh draws over `(px, pz)`, among the tiles round it. */
function drawnAt(b: Built, px: number, pz: number): number {
  const { positions: P, indices: I } = b.ground.mesh;
  const { width, height } = b.input;
  let best = -Infinity;
  for (let ty = Math.max(0, Math.floor(pz) - 1); ty <= Math.min(height - 1, Math.floor(pz) + 1); ty++) {
    for (let tx = Math.max(0, Math.floor(px) - 1); tx <= Math.min(width - 1, Math.floor(px) + 1); tx++) {
      const t = ty * width + tx;
      for (let k = b.ground.indexStart[t] as number; k < (b.ground.indexStart[t + 1] as number); k += 3) {
        const [a, m, c] = [I[k] as number, I[k + 1] as number, I[k + 2] as number];
        const ax = P[a * 3] as number, az = P[a * 3 + 2] as number;
        const bx = P[m * 3] as number, bz = P[m * 3 + 2] as number;
        const cx = P[c * 3] as number, cz = P[c * 3 + 2] as number;
        const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
        if (Math.abs(den) < 1e-9) continue;
        const u = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den;
        const v = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den;
        if (u < -1e-6 || v < -1e-6 || 1 - u - v < -1e-6) continue;
        best = Math.max(best, u * (P[a * 3 + 1] as number) + v * (P[m * 3 + 1] as number) + (1 - u - v) * (P[c * 3 + 1] as number));
      }
    }
  }
  return best;
}

/** The corners of the tile grid where two rocks touch and the two other tiles are open: a unit cannot pass between them. */
function cornerTouches(rows: readonly string[]): [number, number][] {
  const out: [number, number][] = [];
  const at = (x: number, y: number): boolean => rows[y]?.[x] === '^';
  for (let y = 1; y < rows.length; y++) for (let x = 1; x < (rows[0] as string).length; x++) if (at(x - 1, y - 1) === at(x, y) && at(x, y - 1) === at(x - 1, y) && at(x, y) !== at(x, y - 1)) out.push([x, y]);
  return out;
}

const CASES = (['tel_marum_1', 'tel_marum_2', 'tel_marum_3', 'deir_amun_3'] as const).flatMap((id) => (['gentle', 'strong'] as const).map((s) => [id, s] as const));

describe('GH-3187 land.outline: without the key nothing changes', () => {
  it('the tones and the terrain input carry no key, and no field is made', () => {
    const plain = build('tel_marum_3');
    expect('cliffsRound' in plain.input).toBe(false);
    const surface = buildTerrainSurface(plain.input);
    expect(cliffContext(plain.input, surface)?.round).toBeNull();
    expect(buildTerrainSurface(build('tel_marum_2').input).humpRound).toBeUndefined();
  });

  it('a block with an outline and no cut cliffs draws nothing new', () => {
    expect('cliffsRound' in build('tel_marum_3', 'strong', false).input).toBe(false);
  });
});

describe('GH-3187 land.outline: what stands beside the rock', () => {
  const fieldOf = (id: string): RoundField => {
    const { input } = build(id, 'strong');
    return (cliffContext(input, buildTerrainSurface(input)) as CliffContext).round as RoundField;
  };

  it('a slab lying level with the ground does not hold the scarp behind it straight', () => {
    // Deir Amun III's bank falls 4 levels along z = 19, with a slab of rock on every fourth or fifth tile at its foot.
    const f = fieldOf('deir_amun_3');
    const moved = [...Array(18).keys()].map((k) => Math.hypot(...roundShift(f, 16.5 + k, 19)));
    expect(moved.filter((d) => d > 0.08).length).toBeGreaterThan(12);
    // The bank's top lies level with the plateau behind it: no drop there, so nothing moves.
    for (let x = 13; x < 38; x++) expect(roundShift(f, x + 0.5, 13)).toEqual([0, 0]);
  });

  it('a mound and the cut rock it runs into bend as one', () => {
    const { input } = build('tel_marum_2', 'strong');
    const surface = buildTerrainSurface(input);
    expect((cliffContext(input, surface) as CliffContext).round).toBe(surface.humpRound);
    // Where the mound along z = 32 steps up to z = 31 through a cut tile, both inner corners are filled.
    for (const [x, z] of [[29, 32], [31, 32]] as const) expect(Math.hypot(...roundShift(surface.humpRound as RoundField, x, z)), `${x},${z}`).toBeGreaterThan(0.1);
  });
});

describe.each(CASES)('GH-3187 land.outline on %s, %s', (id, outline) => {
  const plain = build(id);
  const b = build(id, outline);
  const { input, parsed } = b;
  const { width, height } = input;
  const rows = (raw[id] as MapJson).rows as readonly string[];
  const surface = buildTerrainSurface(input);
  const ctx = cliffContext(input, surface) as CliffContext;
  const field = ctx.round as RoundField;
  const cut = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && ctx.mask[y * width + x] !== 0;

  it('the sim\'s own map is the same map: blocked tiles, heights, cover and boulders', () => {
    for (const k of ['blocked', 'elevation', 'cover', 'boulder', 'decor'] as const) expect(parsed[k], k).toEqual(plain.parsed[k]);
    expect(parsed.zones).toEqual(plain.parsed.zones);
    expect(parsed.markers).toEqual(plain.parsed.markers);
  });

  it('nothing moves by half a tile, nothing folds, and the move is undone exactly', () => {
    let far = 0;
    let least = Infinity;
    let off = 0;
    for (const f of [field, surface.humpRound]) {
      if (f === undefined) continue;
      for (let z = 0.03; z < height; z += 0.11) {
        for (let x = 0.03; x < width; x += 0.11) {
          const [dx, dz] = roundShift(f, x, z);
          far = Math.max(far, Math.hypot(dx, dz));
          const [ax, az] = roundShift(f, x + 0.01, z);
          const [cx, cz] = roundShift(f, x, z + 0.01);
          least = Math.min(least, (1 + (ax - dx) * 100) * (1 + (cz - dz) * 100) - (az - dz) * 100 * (cx - dx) * 100);
          const [qx, qz] = roundFrom(f, ...roundTo(f, x, z));
          off = Math.max(off, Math.hypot(qx - x, qz - z));
        }
      }
    }
    // A move too small to see would pass the three limits: the gentle one moves a corner by an eighth of a tile or more.
    expect(far).toBeGreaterThan(outline === 'gentle' ? 0.125 : 0.3);
    expect(far).toBeLessThanOrEqual(0.5);
    expect(least).toBeGreaterThan(0.2);
    expect(off).toBeLessThan(1e-4);
  });

  it('no rock stands over the middle half of an open tile, and no blocked tile has a bare middle', () => {
    let open = 0;
    let rock = 0;
    let low = 0;
    const bare: string[] = [];
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const isRock = cut(x, y);
        const beside = [-1, 0, 1].some((j) => [-1, 0, 1].some((i) => cut(x + i, y + j)));
        if (!isRock && (!beside || input.blocked[y * width + x] !== 0)) continue;
        if (isRock) {
          // Rock, not bare ground, on every one; and on nearly every one rock half a metre high, or as high as the straight cut's.
          const under = smoothWorldY(surface, x + 0.5, y + 0.5);
          const here = drawnAt(b, x + 0.5, y + 0.5);
          const straight = drawnAt(plain, x + 0.5, y + 0.5);
          if (here < Math.min(straight - 0.02, under + 0.03)) bare.push(`${x},${y}`);
          else if (here < Math.min(straight - 0.02, under + 0.5 / 3)) low++;
          rock++;
        } else {
          for (const [i, j] of [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75]] as const) {
            expect(drawnAt(b, x + i, y + j) - smoothWorldY(surface, x + i, y + j), `open ${x + i},${y + j}`).toBeLessThan(0.03);
          }
          open++;
        }
      }
    }
    expect(bare).toEqual([]);
    expect(low / rock).toBeLessThan(0.1);
    expect(rock).toBeGreaterThan(60);
    expect(open).toBeGreaterThan(40);
  });

  it('two rocks that touch at a corner stay joined there, and nothing moves on the map\'s border', () => {
    const touches = cornerTouches(rows);
    expect(touches).toEqual(id === 'tel_marum_3' ? [[40, 14], [14, 16]] : []);
    for (const [x, y] of touches) expect(roundShift(field, x, y)).toEqual([0, 0]);
    for (let v = 0; v <= width; v += 0.25) for (const [x, z] of [[v, 0], [v, height], [0, v], [width, v]] as const) expect(roundShift(field, x, z)).toEqual([0, 0]);
  });

  it('a corner is an arc: along a wall\'s line, no turn of more than 60 degrees between two quarters of a tile (a tile corner turns 90)', () => {
    let corners = 0;
    const joined = new Set(cornerTouches(rows).map(([x, y]) => `${x},${y}`));
    const still = (x: number, y: number): boolean => x < 1 || y < 1 || x >= width - 1 || y >= height - 1 || (rows[y]?.[x] === '^' && !cut(x, y));
    for (let y = 2; y < height - 2; y++) {
      for (let x = 2; x < width - 2; x++) {
        const four = [cut(x - 1, y - 1), cut(x, y - 1), cut(x, y), cut(x - 1, y)];
        const n = four.filter(Boolean).length;
        if ((n !== 1 && n !== 3) || joined.has(`${x},${y}`)) continue;
        // Only where nothing near holds the rock still: a mound, a smooth summit, the border, a side with no drop.
        let held = false;
        for (let j = y - 2; j < y + 2; j++) for (let i = x - 2; i < x + 2; i++) if (still(i, j) || (!cut(i, j) && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => cut(i + (dx as number), j + (dy as number)) && ((ctx.levels[(j + (dy as number)) * width + i + (dx as number)] as number) - (ctx.levels[j * width + i] as number) < 1)))) held = true;
        if (held) continue;
        // The two sides that meet here, one step back along each.
        const odd = four.indexOf(n === 1);
        const sx = odd === 0 || odd === 3 ? -1 : 1;
        const sz = odd < 2 ? -1 : 1;
        const line = [2, 1, 0].map((k) => roundTo(field, x + (sx * k) / 4, y)).concat([1, 2].map((k) => roundTo(field, x, y + (sz * k) / 4)));
        for (let k = 1; k + 1 < line.length; k++) {
          const [p, q, r] = [line[k - 1], line[k], line[k + 1]] as [[number, number], [number, number], [number, number]];
          const turn = Math.abs(Math.atan2((q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]), (q[0] - p[0]) * (r[0] - q[0]) + (q[1] - p[1]) * (r[1] - q[1])));
          expect((turn * 180) / Math.PI, `corner ${x},${y}`).toBeLessThan(60);
        }
        corners++;
      }
    }
    expect(corners).toBeGreaterThanOrEqual({ tel_marum_1: 2, tel_marum_2: 4, tel_marum_3: 9, deir_amun_3: 0 }[id]);
  });

  it('the camera sees no hole: every sight line through a cut tile meets something drawn', () => {
    const look = (grace: number): ReturnType<typeof openSightLines> => openSightLines(b.ground, ctx.mask, input.elevation as Uint8Array, width, height, grace);
    // Nothing a pixel wide; and of cracks under a pixel no more than a stray one (the straight cut has 3 and 15).
    const wide = look(0.5);
    expect(wide.tiles).toBeGreaterThan(60);
    expect(wide.where).toEqual([]);
    expect(look(0.05).open).toBeLessThanOrEqual(5);
  }, 240_000);

  it('a mark on ground the rock has left lies on that ground', () => {
    let bare = 0;
    for (let z = 1.06; z < height - 1; z += 0.13) {
      for (let x = 1.06; x < width - 1; x += 0.13) {
        if (!cut(Math.floor(x), Math.floor(z))) continue;
        const [qx, qz] = roundFrom(field, x, z);
        if (cut(Math.floor(qx), Math.floor(qz))) continue;
        // A block's side is straight between its corners, so right at the foot it may stand a hand past the curve.
        if ([[0.08, 0], [-0.08, 0], [0, 0.08], [0, -0.08]].some(([i, j]) => cut(Math.floor(qx + (i as number)), Math.floor(qz + (j as number))))) continue;
        const under = smoothWorldY(surface, x, z);
        expect(cliffMarkY(ctx, x, z, under) ?? under).toBe(under);
        // And the ground is drawn there, at that height: not the dark, not the underlay.
        expect(Math.abs(drawnAt(b, x, z) - under), `${x},${z}`).toBeLessThan(0.04);
        bare++;
      }
    }
    expect(bare).toBeGreaterThanOrEqual(id === 'deir_amun_3' || id === 'tel_marum_1' ? 1 : 40);
  });

  it('no plant or stone is buried by the curve: each stands as near the drawn ground as without it', () => {
    const deepest = (of: Built): number => {
      let deep = 0;
      for (const p of of.decor) if (p.x > 1 && p.z > 1 && p.x < width - 1 && p.z < height - 1) deep = Math.max(deep, drawnAt(of, p.x, p.z) - p.y);
      return deep;
    };
    expect(deepest(b)).toBeLessThan(deepest(plain) + 0.05);
  });

  it('a mound bends too, and leaves the middle of the open tile beside it as low as it was', () => {
    if (id !== 'tel_marum_2') {
      expect(surface.humpRound).toBeUndefined();
      return;
    }
    const before = buildTerrainSurface(plain.input);
    const mask = (input.humps as { mask: Uint8Array }).mask;
    let moved = 0;
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const near = [-1, 0, 1].some((j) => [-1, 0, 1].some((i) => mask[(y + j) * width + x + i] !== 0));
        if (!near) continue;
        if (Math.abs(humpRiseAt(surface, x + 0.1, y + 0.1) - humpRiseAt(before, x + 0.1, y + 0.1)) > 0.3) moved++;
        if (mask[y * width + x] !== 0 || input.blocked[y * width + x] !== 0) continue;
        // In levels: a twentieth is 4 cm.
        expect(humpRiseAt(surface, x + 0.5, y + 0.5), `open ${x},${y}`).toBeLessThan(humpRiseAt(before, x + 0.5, y + 0.5) + 0.05);
      }
    }
    expect(moved).toBeGreaterThan(20);
  });

  it('costs little: at most 6,000 triangles and one object in twelve more than the straight cut, and the cut under 60,000', () => {
    const tris = (of: Built): number => of.ground.mesh.indices.length / 3;
    expect(tris(b) - tris(plain)).toBeLessThan(6000);
    expect(tris(b) - tris(build(id, undefined, false))).toBeLessThan(60_000);
    expect(b.decor.length).toBeLessThan(plain.decor.length * (13 / 12));
  });
});
