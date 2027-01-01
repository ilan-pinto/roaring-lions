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
  cliffSeedHeight,
  cliffTile,
  crownMask,
  humpRiseAt,
  liftCrowns,
  ridgeRoundField,
  roundFrom,
  roundShift,
  buildRoundField,
  roundTo,
  smoothWorldY,
  type CliffContext,
  type CliffSeed,
  type DecorPlacement,
  type RoundField,
  type TerrainInput,
} from '@lions/render/terrain';
import { openSightLines } from './land-sight.fixture';
import { landTonesFor } from './renderer-options';

const BG = paletteColor('shadow.1');
const raw = maps as unknown as Record<string, MapJson>;
type Outline = 'gentle' | 'strong' | 'swept';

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

/** The maps held here with strong ends. The files of all eleven ask for them (the hill maps since GH-3389, step 2). */
const TEL_MARUM = ['tel_marum', 'tel_marum_1', 'tel_marum_2', 'tel_marum_3'];
const HILLS = ['qarn_hadid', 'qarn_hadid_2', 'qarn_hadid_3', 'umm_zeitoun', 'umm_zeitoun_2', 'umm_zeitoun_3', 'umm_zeitoun_4'];

/**
 * What the suite must find on each hill map, or a check that found nothing to look at would pass: cut tiles, cut tiles the
 * camera check reads, corners free to turn, samples of ground the rock has left, pieces of the map's edge wall, and mound samples that moved. LITERALS, a
 * little under what was counted on 30 Dec 2026 (Qarn Hadid III again on 31 Dec 2026: 13 of its thin tiles are mounds now, GH-3389). Umm Zeitoun I has 30 tiles of cut rock in three small piles.
 */
const FOUND: Readonly<Record<string, { rock: number; seen: number; corners: number; bare: number; edge: number; mound?: number }>> = {
  qarn_hadid: { rock: 140, seen: 130, corners: 4, bare: 150, edge: 185 },
  qarn_hadid_2: { rock: 340, seen: 320, corners: 11, bare: 450, edge: 85 },
  qarn_hadid_3: { rock: 85, seen: 65, corners: 2, bare: 95, edge: 240, mound: 40 },
  umm_zeitoun: { rock: 28, seen: 16, corners: 0, bare: 12, edge: 30 },
  umm_zeitoun_2: { rock: 105, seen: 80, corners: 0, bare: 60, edge: 32, mound: 12 },
  umm_zeitoun_3: { rock: 105, seen: 44, corners: 8, bare: 250, edge: 120, mound: 25 },
  umm_zeitoun_4: { rock: 160, seen: 95, corners: 36, bare: 500, edge: 200, mound: 14 },
  tel_marum: { rock: 61, seen: 61, corners: 0, bare: 40, edge: 105 },
  tel_marum_1: { rock: 61, seen: 61, corners: 2, bare: 1, edge: 540 },
  tel_marum_2: { rock: 61, seen: 61, corners: 4, bare: 40, edge: 260, mound: 21 },
  tel_marum_3: { rock: 61, seen: 61, corners: 9, bare: 40, edge: 630 },
  long_crest: { rock: 300, seen: 290, corners: 465, bare: 1450, edge: 490 },
  deir_amun_3: { rock: 61, seen: 61, corners: 0, bare: 1, edge: 450 },
};
/** Where two rocks of a map meet at a corner alone. */
const TOUCHES: Readonly<Record<string, readonly (readonly [number, number])[]>> = {
  tel_marum_3: [[40, 14], [14, 16]],
  qarn_hadid_3: [[4, 11], [3, 12], [6, 13], [11, 13], [1, 14], [4, 18], [1, 19], [3, 21]],
  umm_zeitoun_2: [[9, 21], [11, 23], [12, 25]],
  umm_zeitoun_3: [[11, 5], [17, 5], [10, 6], [16, 6], [11, 8], [17, 8], [16, 9]],
};

const CASES: readonly (readonly [string, Outline])[] = [...[...TEL_MARUM, 'deir_amun_3'].flatMap((id) => (['gentle', 'strong'] as const).map((s) => [id, s] as const)), ...HILLS.map((id) => [id, 'strong'] as const), ['long_crest', 'swept'] as const];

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

describe('GH-3187 land.outline: the maps that carry it', () => {
  it('the four Tel Marum maps and the seven hill maps ask for strong ends, The Long Crest for swept ones, and no other map asks for any', () => {
    expect(Object.entries(raw).filter(([, m]) => m.land?.outline !== undefined).map(([id, m]) => `${id} ${m.land?.outline}`).sort()).toEqual([...[...TEL_MARUM, ...HILLS].map((id) => `${id} strong`), 'long_crest swept'].sort());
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

describe('GH-3187 land.outline: a long bend drawn in steps', () => {
  // Rock above a wall that comes down one tile at a time, on treads of changing length.
  const TREADS = [5, 4, 3, 3, 4, 5];
  const W = 34;
  const H = 20;
  const rock = new Uint8Array(W * H);
  const middles: [number, number][] = [];
  TREADS.forEach((n, step) => {
    const from = 5 + TREADS.slice(0, step).reduce((a, b) => a + b, 0);
    for (let x = from; x < from + n; x++) for (let y = 3; y < 8 + step; y++) rock[y * W + x] = 1;
    middles.push([from + n / 2, 8 + step]);
  });

  /** How far the drawn wall leaves the line through its treads' middles, at the most. */
  const strays = (f: RoundField | null): number => {
    let most = 0;
    TREADS.forEach((n, step) => {
      const [mid, y] = middles[step] as [number, number];
      const spots: [number, number][] = [];
      for (let k = 0; k <= n * 8; k++) spots.push([mid - n / 2 + k / 8, y]);
      if (step > 0) for (let k = 0; k <= 8; k++) spots.push([mid - n / 2, y - 1 + k / 8]);
      for (const [x, z] of spots) {
        const [qx, qz] = f === null ? [x, z] : roundTo(f, x, z);
        const i = middles.findIndex((m, q) => q > 0 && qx <= m[0]);
        if (i < 1 || qx < (middles[0] as [number, number])[0]) continue;
        const [ax, az] = middles[i - 1] as [number, number];
        const [bx, bz] = middles[i] as [number, number];
        most = Math.max(most, Math.abs((bx - ax) * (qz - az) - (bz - az) * (qx - ax)) / Math.hypot(bx - ax, bz - az));
      }
    });
    return most;
  };

  it('reads as one sweep: the wall stays nearer the line through its treads than rounding each corner alone would bring it', () => {
    // In tiles: the bare steps leave the line by 0.55, and with every corner rounded but no drift along the treads by 0.46.
    expect(strays(null)).toBeGreaterThan(0.5);
    const at = (['gentle', 'strong'] as const).map((s) => strays(buildRoundField(rock, W, H, s, new Uint8Array(W * H))));
    expect(at[1]).toBeLessThan(0.38);
    expect(at[0]).toBeLessThan(0.42);
  });
});

describe('GH-3389 land.outline "swept": a run of one-tile steps is one line', () => {
  // The Long Crest's rock crosses the tiles at 45 degrees: an edge steps one tile on and one tile down, up to twelve times.
  const rows = (raw.long_crest as MapJson).rows as readonly string[];
  const rock = (x: number, y: number): boolean => rows[y]?.[x] === '^';
  /** At each step of an edge that goes on both ways: how far its outer and inner corner stand apart across the run as drawn, and where the side between them has moved to. */
  const steps = (outline: Outline): Record<'down' | 'across', { tooth: number; line: number }[]> => {
    const { input } = build('long_crest', outline);
    const f = (cliffContext(input, buildTerrainSurface(input)) as CliffContext).round as RoundField;
    const out = { down: [] as { tooth: number; line: number }[], across: [] as { tooth: number; line: number }[] };
    for (let y = 2; y < rows.length - 2; y++) {
      for (let x = 2; x < rows.length - 2; x++) {
        // The edge towards the open tile east of (x, y): a band straight down the screen has its steps on (1, 1), one across it on (1, -1).
        for (const [way, d] of [['down', 1], ['across', -1]] as const) {
          if (!rock(x, y) || rock(x + 1, y) || rock(x, y - d) || !rock(x + 1, y + d) || !rock(x - 1, y - d)) continue;
          const across = (px: number, pz: number): number => {
            const [qx, qz] = roundTo(f, px, pz);
            return (qx - d * qz) * Math.SQRT1_2;
          };
          const [tip, foot] = d === 1 ? [y, y + 1] : [y + 1, y];
          out[way].push({ tooth: across(x + 1, tip) - across(x + 1, foot), line: across(x + 1, y + 0.5) - (x + 1 - d * (y + 0.5)) * Math.SQRT1_2 });
        }
      }
    }
    return out;
  };
  const median = (v: number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1] as number;

  it.each(['down', 'across'] as const)('%s the screen: under a quarter of each tooth is left, where "strong" leaves three fifths, and the line winds', (way) => {
    // A bare step's tooth is 0.707 of a tile. Falsify: `ROUND_SWEEP_SHARE` -> 0.5; or no `sweepSteps` call; or `ROUND_SWEEP_BEND` -> 0.
    const now = steps('swept')[way];
    expect(now.length).toBeGreaterThan(35);
    expect(median(steps('strong')[way].map((q) => q.tooth))).toBeGreaterThan(0.4);
    expect(median(now.map((q) => q.tooth))).toBeLessThan(0.17);
    expect(Math.max(...now.map((q) => q.tooth))).toBeLessThan(0.3);
    const line = now.map((q) => q.line);
    expect(Math.max(...line) - Math.min(...line)).toBeGreaterThan(0.1);
  }, 120_000);
});

describe.each(CASES)('GH-3187 land.outline on %s, %s', (id, outline) => {
  const plain = build(id);
  const b = build(id, outline);
  const { input, parsed } = b;
  const { width, height } = input;
  const rows = (raw[id] as MapJson).rows as readonly string[];
  const found = FOUND[id] as (typeof FOUND)[string];
  const surface = buildTerrainSurface(input);
  const ctx = cliffContext(input, surface) as CliffContext;
  const field = ctx.round as RoundField;
  const cut = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && ctx.mask[y * width + x] !== 0;

  it('no needle: a block under 0.4 m wide never stands a fifth of a tile over all that is round it', () => {
    const blocks = new Map<CliffSeed, { at: [number, number][]; own: number; round: number }>();
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!cut(x, y)) continue;
        const tile = cliffTile(ctx, x, y);
        for (const part of tile.parts) {
          const r = blocks.get(part.seed) ?? { at: [], own: -Infinity, round: -Infinity };
          blocks.set(part.seed, r);
          part.xs.forEach((ax, i) => {
            const j = (i + 1) % part.xs.length;
            const az = part.zs[i] as number;
            const [bx, bz] = [part.xs[j] as number, part.zs[j] as number];
            const [mx, mz] = [(ax + bx) / 2, (az + bz) / 2];
            r.at.push([ax, az]);
            r.own = Math.max(r.own, cliffSeedHeight(ctx, part.seed, x, y, mx, mz));
            const across = tile.near[part.tags[i] as number];
            if (across !== undefined && Math.hypot(ax - bx, az - bz) > 0.004) r.round = Math.max(r.round, cliffSeedHeight(ctx, across, x, y, mx, mz));
            // A tile's side: what stands beside it uncut, at its own level (plain rock, a building's plot, open ground). The block goes on where the next tile is cut.
            const [ox, oy] = ax === bx ? [ax === x ? x - 1 : x + 1, y] : [x, az === y ? y - 1 : y + 1];
            if (across === undefined && ox >= 0 && oy >= 0 && ox < width && oy < height && !cut(ox, oy)) r.round = Math.max(r.round, (ctx.levels[oy * width + ox] as number) * 0.255155);
          });
        }
      }
    }
    let narrow = 0;
    const needles: string[] = [];
    for (const [seed, r] of blocks) {
      if (seed.bay) continue;
      const across = Math.min(...Array.from({ length: 24 }, (_, k) => {
        const d = r.at.map(([px, pz]) => px * Math.cos((k * Math.PI) / 24) + pz * Math.sin((k * Math.PI) / 24));
        return Math.max(...d) - Math.min(...d);
      }));
      if (across > 0.4 / 3 + 0.005) continue;
      narrow++;
      if (r.own - r.round > 0.2) needles.push(`${seed.x.toFixed(1)},${seed.z.toFixed(1)}: ${(r.own - r.round).toFixed(2)}`);
    }
    expect(narrow).toBeGreaterThan(10);
    expect(needles).toEqual([]);
  });

  it('no post: a tall block is held by rock as high beside it, and never stands free between two notches', () => {
    const blocks = new Map<CliffSeed, { own: number; low: number; held: number; at: string }>();
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!cut(x, y)) continue;
        const tile = cliffTile(ctx, x, y);
        for (const part of tile.parts) {
          if (part.seed.bay) continue;
          const r = blocks.get(part.seed) ?? { own: -Infinity, low: Infinity, held: 0, at: `${x},${y}` };
          blocks.set(part.seed, r);
          part.xs.forEach((ax, i) => {
            const j = (i + 1) % part.xs.length;
            const az = part.zs[i] as number;
            const [bx, bz] = [part.xs[j] as number, part.zs[j] as number];
            const [mx, mz] = [(ax + bx) / 2, (az + bz) / 2];
            const own = cliffSeedHeight(ctx, part.seed, x, y, mx, mz);
            r.own = Math.max(r.own, own);
            const across = tile.near[part.tags[i] as number];
            const [ox, oy] = ax === bx ? [ax === x ? x - 1 : x + 1, y] : [x, az === y ? y - 1 : y + 1];
            const beside = across !== undefined ? cliffSeedHeight(ctx, across, x, y, mx, mz) : ox < 0 || oy < 0 || ox >= width || oy >= height ? own : (ctx.levels[oy * width + ox] as number) * 0.255155;
            r.low = Math.min(r.low, beside);
            // Rock within a level of its own height, or higher.
            if (beside > own - 0.26) r.held += Math.hypot(ax - bx, az - bz);
          });
        }
      }
    }
    const posts = [...blocks].filter(([, r]) => r.own - r.low > 0.5 && r.held < 0.05).map(([q, r]) => `${q.x.toFixed(1)},${q.z.toFixed(1)} ${r.own.toFixed(2)} over ${r.low.toFixed(2)}`);
    expect(blocks.size).toBeGreaterThan(100);
    expect(posts).toEqual([]);
  });

  it('the sim\'s own map is the same map: blocked tiles, heights, cover and boulders', () => {
    for (const k of ['blocked', 'elevation', 'cover', 'boulder', 'decor'] as const) expect(parsed[k], k).toEqual(plain.parsed[k]);
    expect(parsed.zones).toEqual(plain.parsed.zones);
    expect(parsed.markers).toEqual(plain.parsed.markers);
  });

  it('a building that falls: the field redone round it alone is the field of the whole map, to the bit', () => {
    const ridge = { decor: input.decor as Uint8Array, levels: surface.levels as Uint8Array, mounds: surface.humps?.mask ?? null, width, height };
    // The map's own buildings, and one pad on every fifth open tile beside its rock.
    const pads: number[][] = parsed.structures.map((q) => q.tiles);
    for (let t = 0, seen = 0; t < width * height; t++) {
      const x = t % width;
      const y = (t - x) / width;
      if (surface.terrace[t] !== 0 || !(cut(x + 1, y) || cut(x - 1, y) || cut(x, y + 1) || cut(x, y - 1))) continue;
      if (seen++ % 5 === 0) pads.push([t]);
    }
    // Another rock in between, and the next is worked out from nothing.
    const forget = (): void => {
      for (let k = 0; k < 4; k++) buildRoundField(Uint8Array.from({ length: 9 }, (_, i) => (i === k ? 1 : 0)), 3, 3, outline, new Uint8Array(9));
    };
    let moved = 0;
    for (const own of pads) {
      const stood = surface.terrace.slice();
      const terrace = surface.terrace.slice();
      for (const t of own) [stood[t], terrace[t]] = [1, 0];
      forget();
      const whole = ridgeRoundField({ ...ridge, terrace }, outline) as RoundField;
      forget();
      const before = ridgeRoundField({ ...ridge, terrace: stood }, outline) as RoundField;
      const redone = ridgeRoundField({ ...ridge, terrace }, outline) as RoundField;
      if (!Buffer.from(before.dx.buffer).equals(Buffer.from(redone.dx.buffer))) moved++;
      for (const part of ['dx', 'dz', 'live'] as const) expect(Buffer.from(redone[part].buffer).equals(Buffer.from(whole[part].buffer)), part).toBe(true);
    }
    // Umm Zeitoun I's rock is its border and three low slabs: no pad there touches rock that moves.
    expect(moved).toBeGreaterThan(id === 'umm_zeitoun' ? -1 : 3);
  }, 120_000);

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
    // Umm Zeitoun I's piles are two and three tiles thick: thin rock moves less.
    expect(far).toBeGreaterThan(outline === 'gentle' || id === 'umm_zeitoun' ? 0.125 : 0.3);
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
    expect(rock).toBeGreaterThanOrEqual(found.rock);
    expect(open).toBeGreaterThan(40);
  });

  it('two rocks that touch at a corner stay joined there, and nothing moves on the map\'s border', () => {
    const touches = cornerTouches(rows);
    expect(touches).toEqual(TOUCHES[id] ?? []);
    for (const [x, y] of touches) expect(roundShift(field, x, y)).toEqual([0, 0]);
    for (let v = 0; v <= width; v += 0.25) for (const [x, z] of [[v, 0], [v, height], [0, v], [width, v]] as const) expect(roundShift(field, x, z)).toEqual([0, 0]);
  });

  it('a corner is an arc: along a wall\'s line, no turn of more than 60 degrees between two quarters of a tile (a tile corner turns 90)', () => {
    let corners = 0;
    const joined = new Set(cornerTouches(rows).map(([x, y]) => `${x},${y}`));
    const still = (x: number, y: number): boolean => x < 1 || y < 1 || x >= width - 1 || y >= height - 1 || ((rows[y]?.[x] === '^' || input.blocked[y * width + x] !== 0) && !cut(x, y));
    for (let y = 2; y < height - 2; y++) {
      for (let x = 2; x < width - 2; x++) {
        const four = [cut(x - 1, y - 1), cut(x, y - 1), cut(x, y), cut(x - 1, y)];
        const n = four.filter(Boolean).length;
        if ((n !== 1 && n !== 3) || joined.has(`${x},${y}`)) continue;
        // Only where nothing near holds the rock still: a mound, a smooth summit, a building, the border, a side with no drop, rocks joined at a corner a tile off.
        let held = [-1, 0, 1].some((j) => [-1, 0, 1].some((i) => joined.has(`${x + i},${y + j}`)));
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
    expect(corners).toBeGreaterThanOrEqual(found.corners);
  });

  it('the camera sees no hole: every sight line through a cut tile meets something drawn', () => {
    const look = (grace: number): ReturnType<typeof openSightLines> => openSightLines(b.ground, ctx.mask, input.elevation as Uint8Array, width, height, grace);
    // Nothing a pixel wide; and of cracks under a pixel no more than a stray one (the straight cut has 3 and 15; on Umm Zeitoun I it has 11, and the curve 9). The sheet under the rock and its lip hold it (`ground.ts`).
    const wide = look(0.5);
    expect(wide.tiles).toBeGreaterThanOrEqual(found.seen);
    expect(wide.where).toEqual([]);
    expect(look(0.05).open).toBeLessThanOrEqual(id === 'umm_zeitoun' ? 11 : 5);
  }, 240_000);

  it('the map\'s own edge is one plain slice: no block leans there, and the sheet under the rock ends inside it', () => {
    const P = b.ground.mesh.positions;
    const I = b.ground.mesh.indices;
    let plumb = 0;
    const leans: string[] = [];
    const sheets: string[] = [];
    for (let k = 0; k < I.length; k += 3) {
      const [p, q, r] = [0, 1, 2].map((n) => [0, 1, 2].map((c) => P[(I[k + n] as number) * 3 + c] as number)) as [number[], number[], number[]];
      const v = [p, q, r];
      for (const [axis, size] of [[0, width], [2, height]] as const) {
        const inn = v.map((o) => size - (o[axis] as number));
        if (Math.min(...inn) > 0.001) continue;
        const run = v.map((o) => o[2 - axis] as number);
        const tall = Math.max(...v.map((o) => o[1] as number)) - Math.min(...v.map((o) => o[1] as number));
        // A face of the edge: tall, along the edge, and at most a bevel's width deep.
        if (tall > 0.3 && Math.max(...inn) < 0.07 && Math.max(...run) - Math.min(...run) > 0.1) {
          if (Math.max(...inn) > 0.001) leans.push(run.map((o) => o.toFixed(2)).join(' '));
          else plumb++;
        }
        // A flat piece a whole tile wide and deep with rock over it.
        const row = Math.floor((Math.min(...run) + Math.max(...run)) / 2);
        const t = axis === 0 ? row * width + width - 1 : (height - 1) * width + row;
        if (Math.max(...inn) > 0.99 && Math.max(...run) - Math.min(...run) > 0.99 && cut(t % width, Math.floor(t / width)) && Math.max(...v.map((o) => o[1] as number)) < (ctx.levels[t] as number) * 0.255155 - 0.2) sheets.push(run.map((o) => o.toFixed(2)).join(' '));
      }
    }
    expect(leans.slice(0, 4)).toEqual([]);
    expect(sheets.slice(0, 4)).toEqual([]);
    expect(plumb).toBeGreaterThanOrEqual(found.edge);
  });

  it('nothing stands over plain rock: where the open ground beside a rock is higher than the rock, the sheet stays under it', () => {
    const over: string[] = [];
    let seen = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (cut(x, y) || rows[y]?.[x] !== '^' || humpRiseAt(surface, x + 0.5, y + 0.5) > 0) continue; // a mound bends
        for (const [fx, fz] of [[0.1, 0.1], [0.9, 0.1], [0.5, 0.5], [0.1, 0.9], [0.9, 0.9]] as const) {
          if (roundShift(field, x + fx, y + fz).some((d) => d !== 0)) continue; // the rock beside it leans in here
          seen++;
          const more = drawnAt(b, x + fx, y + fz) - drawnAt(plain, x + fx, y + fz);
          if (more > 0.005) over.push(`${x + fx},${y + fz}: ${more.toFixed(3)}`);
        }
      }
    }
    expect(seen).toBeGreaterThan(0);
    expect(over).toEqual([]);
  });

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
        // And the ground is drawn there, at that height: not the dark, not the underlay. Its triangles are an eighth of a tile
        // wide, so beside a step in the ground they cut the bend: the height is one the ground has within that eighth.
        const round = [-0.125, 0, 0.125].flatMap((i) => [-0.125, 0, 0.125].map((j) => smoothWorldY(surface, x + i, z + j)));
        const drawn = drawnAt(b, x, z);
        expect(Math.max(Math.min(...round) - drawn, drawn - Math.max(...round)), `${x},${z}`).toBeLessThan(0.04);
        bare++;
      }
    }
    expect(bare).toBeGreaterThanOrEqual(found.bare);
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
    if (input.humps === undefined || input.humps === null) {
      expect(surface.humpRound).toBeUndefined();
      expect(found.mound).toBeUndefined();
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
    expect(moved).toBeGreaterThanOrEqual(found.mound as number);
  });

  it('costs little: at most 6,000 triangles and one object in twelve more than the straight cut, and the cut under 60,000', () => {
    const tris = (of: Built): number => of.ground.mesh.indices.length / 3;
    expect(tris(b) - tris(plain)).toBeLessThan(6000);
    expect(tris(b) - tris(build(id, undefined, false))).toBeLessThan(60_000);
    expect(b.decor.length).toBeLessThan(plain.decor.length * (13 / 12));
  });
});

// GH-3389. The map's east and south edges are a slice through the ground, and the camera sees both. Falsify: `edgeStone` null,
// or either normal made `UP_NORMAL` (`ground.ts`).
describe('the wall at the map\'s own edge is one rock: a cut block\'s side and the plain rock beside it are one stone, lit alike', () => {
  it.each([
    ['qarn_hadid', 5],
    ['qarn_hadid_2', 21],
    ['qarn_hadid_3', 47],
    ['tel_marum', 60],
    ['tel_marum_2', 9],
    ['tel_marum_3', 20],
    ['umm_zeitoun', 69],
    ['umm_zeitoun_2', 36],
    ['umm_zeitoun_3', 26],
    ['umm_zeitoun_4', 39],
  ] as const)('%s: %i stretches', (id, stretches) => {
    const { input, ground } = build(id, 'strong');
    const { positions: P, colors: C, normals: N, indices: I } = ground.mesh;
    const { width, height } = input;
    const tones = new Set<string>();
    let seen = 0;
    for (const [axis, plane] of [[0, width], [2, height]] as const) {
      for (let k = 0; k < (axis === 0 ? height : width); k++) {
        const t = axis === 0 ? k * width + width - 1 : (height - 1) * width + k;
        if (input.decor?.[t] !== 4) continue; // 4: DECOR_RIDGE, a one-tile ridge drawn as a hump too
        let faces = 0;
        for (let i = ground.indexStart[t] as number; i < (ground.indexStart[t + 1] as number); i += 3) {
          const v = [I[i] as number, I[i + 1] as number, I[i + 2] as number];
          const ys = v.map((q) => P[q * 3 + 1] as number);
          if (v.some((q) => Math.abs((P[q * 3 + axis] as number) - plane) > 1e-4) || Math.max(...ys) - Math.min(...ys) < 0.05) continue;
          faces++;
          for (const q of v) {
            tones.add([0, 1, 2].map((j) => (C[q * 3 + j] as number).toFixed(3)).join());
            expect(N?.[q * 3 + axis], `tile ${t}`).toBeGreaterThan(0.97);
          }
        }
        if (faces > 0) seen++;
      }
    }
    expect([...tones]).toHaveLength(1);
    expect(seen).toBe(stretches);
  });
});
