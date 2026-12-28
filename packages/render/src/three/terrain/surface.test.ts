/**
 * The interpolated ground surface.
 *
 * Three claims here are load-bearing enough that the rest of this change
 * rests on them, and each is asserted directly rather than argued:
 *
 *  1. The surface passes EXACTLY through every authored tile centre, so the
 *     renderer and the sim agree wherever the sim looks.
 *  2. A map with no relief -- which reaches this module as an all-ZERO grid,
 *     not a null one -- is untouched.
 *  3. A `blocked` tile is a flat terrace and the open ground beside it stays
 *     at its own level right up to the foot of the wall.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import {
  buildTerrainSurface,
  terrainSurfaceFrom,
  fieldWorldY,
  hasWall,
  HUMP_FOOT_MAX,
  HUMP_FOOT_MIN,
  HUMP_SAG,
  humpAt,
  humpFootAt,
  humpNormal,
  humpRiseAt,
  humpRockAt,
  isTerrace,
  markPlane,
  MARK_SLOPE_LIMIT,
  smoothLevel,
  smoothWorldY,
  smoothLightNormal,
  smoothNormal,
  surfaceLevel,
  surfaceNormal,
  surfaceWorldY,
  SURFACE_SHADING_EXEMPTION,
  LIGHT_FIELD_RADIUS,
} from './surface';
import { GROUND_ALBEDOS } from './mesh';
import { WORLD_PER_LEVEL } from './shared';
import type { TerrainInput } from './types';

function map(w: number, h: number, levels: number[], blocked: number[] = []): TerrainInput {
  return {
    width: w,
    height: h,
    decor: null,
    elevation: Uint8Array.from(levels),
    blocked: blocked.length ? Uint8Array.from(blocked) : new Uint8Array(w * h),
    cover: new Uint8Array(w * h),
  };
}

describe('buildTerrainSurface', () => {
  it('passes through every authored tile centre EXACTLY, not approximately', () => {
    // The property that makes this a renderer-only change. Catmull-Rom at
    // t = 0 evaluates `0.5 * (2 * p1)`, which is exact in binary floating
    // point -- so `toBe`, not `toBeCloseTo`. If this ever needs a tolerance,
    // the interpolant has stopped being interpolating and units have started
    // floating.
    const levels = [0, 1, 3, 2, 5, 1, 0, 2, 4, 3, 1, 2, 2, 0, 1, 3];
    const input = map(4, 4, levels);
    const s = buildTerrainSurface(input);
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        expect(surfaceLevel(s, x + 0.5, y + 0.5), `tile (${x},${y})`).toBe(levels[y * 4 + x]);
      }
    }
  });

  it('treats an all-zero grid exactly like no grid at all -- flat, and every query zero', () => {
    // `parseMap` ALWAYS returns a `Uint8Array`, zero-filled when the map JSON
    // has no `elevation` key -- four of the six shipped maps. A null check
    // alone would have smoothed all four while looking, in a fixture, like it
    // had not.
    const zeroed = buildTerrainSurface(map(3, 3, new Array(9).fill(0)));
    const absent = buildTerrainSurface({ ...map(3, 3, new Array(9).fill(0)), elevation: null });
    expect(zeroed.flat).toBe(true);
    expect(absent.flat).toBe(true);
    for (const s of [zeroed, absent]) {
      expect(surfaceLevel(s, 1.37, 2.11)).toBe(0);
      expect(surfaceWorldY(s, 1.37, 2.11)).toBe(0);
      expect(surfaceNormal(s, 1.37, 2.11)).toEqual([0, 1, 0]);
      expect(hasWall(s, 1, 1, 0)).toBe(false);
      expect(isTerrace(s, 1, 1)).toBe(false);
    }
  });

  it('draws a blocked tile as a FLAT terrace at its own integer height', () => {
    // `^` ridge and building footprints. Every point inside the tile reads
    // the tile's own level, corner to corner -- so a building's box base and
    // a ridge slab still sit on ground that is actually there.
    const input = map(3, 3, [0, 0, 0, 0, 4, 0, 0, 0, 0], [0, 0, 0, 0, 1, 0, 0, 0, 0]);
    const s = buildTerrainSurface(input);
    expect(isTerrace(s, 1, 1)).toBe(true);
    for (const [x, z] of [[1.01, 1.01], [1.5, 1.5], [1.99, 1.01], [1.5, 1.99]] as const) {
      expect(surfaceLevel(s, x, z), `(${x},${z}) inside the terrace`).toBe(4);
    }
  });

  it('keeps the open ground beside a cliff at its OWN level, instead of ramping a third of the way up it', () => {
    // Why terrace tiles are cut out of the smoothing source. Catmull-Rom has
    // a two-tile support, so leaving a 6-level ridge in the field would tip
    // the open ground either side of it well off level. The fill replaces the
    // ridge's sample with its open neighbours' own, which makes the field
    // locally flat across the cliff.
    const w = 7;
    const levels = [1, 1, 1, 6, 1, 1, 1];
    const blocked = [0, 0, 0, 1, 0, 0, 0];
    const s = buildTerrainSurface(map(w, 1, levels, blocked));
    for (const x of [0.5, 1.5, 2.5, 4.5, 5.5, 6.5]) {
      expect(surfaceLevel(s, x, 0.5), `open tile centre at x=${x}`).toBe(1);
    }
    // ...and right at the cliff foot, not just at the centres.
    expect(smoothLevel(s, 2.99, 0.5)).toBeCloseTo(1, 6);
    expect(smoothLevel(s, 4.01, 0.5)).toBeCloseTo(1, 6);
    // The ridge itself is untouched.
    expect(surfaceLevel(s, 3.5, 0.5)).toBe(6);
  });

  it('is C1: the slope is continuous across a tile boundary, which bilinear would not be', () => {
    // Why Catmull-Rom and not bilinear-between-centres. Bilinear is C0: its
    // slope jumps at every line joining two sample points, and since the toon
    // shade here is driven off the normal, that jump draws as a lattice of
    // shading creases -- pyramids instead of hills. Sampled either side of a
    // tile-centre line, the normal must barely move.
    const s = buildTerrainSurface(map(6, 1, [0, 1, 3, 4, 2, 0]));
    const before = smoothNormal(s, 2.5 - 1e-4, 0.5);
    const after = smoothNormal(s, 2.5 + 1e-4, 0.5);
    for (const k of [0, 1, 2]) expect(after[k]).toBeCloseTo(before[k], 4);
  });

  it('a normal is unit length and always points up, everywhere', () => {
    const s = buildTerrainSurface(map(6, 6, Array.from({ length: 36 }, (_, i) => ((i % 6) + Math.floor(i / 6)) % 4)));
    for (let j = 0; j < 24; j++) {
      for (let i = 0; i < 24; i++) {
        const n = smoothNormal(s, i / 4, j / 4);
        expect(Math.hypot(n[0], n[1], n[2])).toBeCloseTo(1, 6);
        expect(n[1]).toBeGreaterThan(0);
      }
    }
  });

  it('the analytic normal agrees with a finite difference of the surface it belongs to', () => {
    // The normal is the Catmull-Rom derivative, written by hand. A sign slip
    // or a missing `WORLD_PER_LEVEL` would still produce a plausible unit
    // vector; this compares it against the surface it is supposed to describe.
    const s = buildTerrainSurface(map(6, 6, Array.from({ length: 36 }, (_, i) => (i * 7) % 5)));
    const h = 1e-4;
    for (const [x, z] of [[2.3, 3.1], [4.75, 1.2], [1.1, 4.9]] as const) {
      const dydx = (smoothLevel(s, x + h, z) - smoothLevel(s, x - h, z)) / (2 * h) * WORLD_PER_LEVEL;
      const dydz = (smoothLevel(s, x, z + h) - smoothLevel(s, x, z - h)) / (2 * h) * WORLD_PER_LEVEL;
      const len = Math.hypot(-dydx, 1, -dydz);
      const n = smoothNormal(s, x, z);
      expect(n[0]).toBeCloseTo(-dydx / len, 4);
      expect(n[1]).toBeCloseTo(1 / len, 4);
      expect(n[2]).toBeCloseTo(-dydz / len, 4);
    }
  });
});

describe('hasWall', () => {
  const stepped = (blockTheStep: boolean): TerrainInput =>
    map(
      3,
      3,
      [2, 2, 2, 2, 2, 2, 0, 0, 0],
      blockTheStep ? [0, 0, 0, 1, 1, 1, 0, 0, 0] : []
    );

  it('says NO wall between two open tiles at different heights -- that is a slope', () => {
    const s = buildTerrainSurface(stepped(false));
    expect(hasWall(s, 1, 1, 1)).toBe(false);
  });

  it('says a wall where a blocked tile stands above its neighbour', () => {
    const s = buildTerrainSurface(stepped(true));
    expect(hasWall(s, 1, 1, 1)).toBe(true);
  });

  it('says a wall at the map rim, where a raised tile meets off-map level zero', () => {
    const s = buildTerrainSurface(map(2, 1, [3, 3]));
    expect(hasWall(s, 1, 0, 0)).toBe(true);
  });
});

describe('markPlane', () => {
  it('is dead flat on flat ground and on a terrace, so a decal there is unmoved', () => {
    const flatGround = buildTerrainSurface(map(3, 3, new Array(9).fill(0)));
    expect(markPlane(flatGround, 1.5, 1.5)).toEqual({ centerY: 0, gx: 0, gz: 0 });
    const terrace = buildTerrainSurface(map(3, 3, [0, 0, 0, 0, 3, 0, 0, 0, 0], [0, 0, 0, 0, 1, 0, 0, 0, 0]));
    const p = markPlane(terrace, 1.5, 1.5);
    expect(p.gx).toBe(0);
    expect(p.gz).toBe(0);
    expect(p.centerY).toBe(3 * WORLD_PER_LEVEL);
  });

  it('follows a gentle slope, and CLAMPS a steep one so the decal cannot turn its back on the camera', () => {
    // The clamp is the reason this returns a plane rather than four sampled
    // corners. Without it a mark on ground steeper than the camera's own
    // 30-degree pitch winds away and `terrainMaterial`'s FrontSide culls it,
    // which reads as bald patches on the steepest slopes.
    const gentle = buildTerrainSurface(map(6, 1, [0, 0, 1, 1, 2, 2]));
    const gp = markPlane(gentle, 2.5, 0.5);
    expect(Math.abs(gp.gx)).toBeGreaterThan(0);
    expect(Math.abs(gp.gx) + Math.abs(gp.gz)).toBeLessThanOrEqual(MARK_SLOPE_LIMIT + 1e-9);

    const cliffish = buildTerrainSurface(map(6, 1, [0, 0, 0, 6, 6, 6]));
    const cp = markPlane(cliffish, 2.9, 0.5);
    expect(Math.abs(cp.gx) + Math.abs(cp.gz)).toBeCloseTo(MARK_SLOPE_LIMIT, 9);
  });
});

describe('terrainSurfaceFrom', () => {
  it('produces the identical field to the TerrainInput route -- the renderer draws what its units stand on', () => {
    // `ThreeRenderer` holds an elevation grid and a `blocked` mask;
    // `buildGround` holds a `TerrainInput`. Two routes to one surface, and a
    // renderer that drew one and stood its units on the other would look
    // right in a screenshot and be wrong in play.
    const levels = Array.from({ length: 64 }, (_, i) => (i * 5) % 7);
    const blocked = Array.from({ length: 64 }, (_, i) => (i % 11 === 0 ? 1 : 0));
    const input = map(8, 8, levels, blocked);
    const viaInput = buildTerrainSurface(input);
    const viaArrays = terrainSurfaceFrom(input.elevation, input.blocked, 8, 8);
    expect(Array.from(viaArrays.field)).toEqual(Array.from(viaInput.field));
    expect(Array.from(viaArrays.terrace)).toEqual(Array.from(viaInput.terrace));
    expect(viaArrays.flat).toBe(viaInput.flat);
  });
});

describe('SURFACE_SHADING_EXEMPTION', () => {
  it("agrees with TERRAIN_PALETTE_EXEMPTION in tools/validate_assets.py", () => {
    // The exemption has to be visible on a GATE's passing path, not only in a
    // doc comment -- the shape the three exemptions before it established.
    // The text lives in `tools/validate_assets.py` (now the palette LIBRARY;
    // its sprite gate is retired, WP-A3.3) and the mesh gate,
    // `validate_mesh_assets.py`, prints it on success; nothing there can
    // CHECK the ground (terrain is
    // generated at runtime, not shipped as a PNG), so what it does instead is
    // tell a reader of the art gate's output exactly how far the exemption
    // goes.
    //
    // Pinned across the language boundary the same way
    // `units/textured-building.test.ts` pins `TEXTURED_MESH_EXEMPT`: the
    // Python is parsed and compared against the TypeScript, so a line added
    // on one side and not the other fails here. Without this, the two would
    // drift and the gate would print a reassuring paragraph describing an
    // exemption that had since widened.
    const py = readFileSync(
      fileURLToPath(new URL('../../../../../tools/validate_assets.py', import.meta.url)),
      'utf8'
    );
    const block = /TERRAIN_PALETTE_EXEMPTION = \(([\s\S]*?)\)\n/.exec(py);
    expect(block, 'TERRAIN_PALETTE_EXEMPTION not found in tools/validate_assets.py').not.toBeNull();
    const printed = block![1].toLowerCase();

    // Every claim the TypeScript makes has to appear in what the gate prints.
    expect(printed).toContain('fragment stage only');
    // Every image the renderer can bind, not a list typed here: a texture
    // added to `GROUND_ALBEDOS` and wired to a surface widens the exemption,
    // and the gate has to say so on its passing path or the paragraph
    // becomes a reassurance about a narrower exemption than the one in
    // force. Both sides are checked -- the TypeScript's own `what` and the
    // Python the gate prints.
    for (const asset of Object.keys(GROUND_ALBEDOS)) {
      expect(printed, `the gate never names ${asset}`).toContain(asset);
      expect(SURFACE_SHADING_EXEMPTION.what, `the exemption never names ${asset}`).toContain(asset);
    }
    // SCOPED 2026-09-15 to the "STILL palette-only" SECTION rather than the
    // whole paragraph, and the list narrowed to what that section actually
    // claims. Three of the four entries this used to carry were true of text
    // that CONTRADICTS their own failure message: `terrace` and `flat ground`
    // matched only inside the retirement sentence, which names them precisely
    // to say they are no longer carved out, and `road` matched the EXEMPT
    // list's own "r dirt road" line. An assertion that passes on the sentence
    // retiring its subject is the failure mode this whole cross-language pin
    // exists to prevent, so it is the section that is searched now.
    const stillStart = printed.indexOf('still palette-only');
    const retiredStart = printed.indexOf('the shade half of this exemption was retired');
    expect(stillStart, 'the gate has no "STILL palette-only" section any more').toBeGreaterThan(-1);
    expect(retiredStart, 'the retirement sentence moved above the claims').toBeGreaterThan(stillStart);
    const stillPaletteOnly = printed.slice(stillStart, retiredStart);
    for (const kept of ['vertex colour', 'cover tier', 'building footprint', 'scatter']) {
      expect(stillPaletteOnly, `the gate never says ${kept} is still palette-only`).toContain(kept);
    }
    // ...and every `notExempt` entry's own subject is named, so adding one in
    // TypeScript without widening the printed text fails rather than being
    // quietly unreported.
    const subjects = SURFACE_SHADING_EXEMPTION.notExempt.map((s) => s.split(/[ (]/)[0].toLowerCase());
    for (const subject of subjects) {
      expect(printed, `the gate never names "${subject}"`).toContain(subject);
    }
  });

  it('names what is exempt and what is not, so the gate has something to print', () => {
    // The fourth named palette exemption, written to the shape of the three
    // before it (`TEXTURED_BUILDING_TYPES`, `TEXTURED_DECOR_FAMILIES`, the
    // campaign board). A silently weakened check is the failure mode this
    // constant exists to prevent, so the exemption has to be a value
    // something can read and print -- not a sentence in a comment.
    expect(SURFACE_SHADING_EXEMPTION.what).toMatch(/fragment/);
    expect(SURFACE_SHADING_EXEMPTION.notExempt.length).toBeGreaterThanOrEqual(3);
    // NARROWED 2026-09-14 with the lit renderer. The entries this used to
    // demand -- terraces and flat ground -- were both SHADE claims ("up
    // normal, so the shade term is exactly 1.0"), and the shade term is not
    // an exemption any more: the ground is a `MeshStandardMaterial` under the
    // same sun as everything else, and there is no per-pixel palette
    // guarantee on this backend for it to be an exception to. What is left is
    // the albedo, a ratio field, and the three things that genuinely still
    // carry raw palette bytes.
    const notExempt = SURFACE_SHADING_EXEMPTION.notExempt.join(' ');
    expect(notExempt).toMatch(/vertex colour/i);
    expect(notExempt).toMatch(/building footprint/i);
    expect(notExempt).toMatch(/scatter/i);
    // And the shade is not claimed as exempt anywhere in the record, which is
    // the half that was retired. A future change that re-adds a bespoke
    // ground shade has to say so here rather than inherit a stale carve-out.
    expect(SURFACE_SHADING_EXEMPTION.what).not.toMatch(/shade/i);
    expect(SURFACE_SHADING_EXEMPTION.why).toMatch(/no longer an exemption/i);
  });
});

describe('the light field (GH-2007): the ground\'s lighting normals come from a pre-smoothed copy of the field, and nothing else does', () => {
  const W = 9;
  /** A 9 x 9 map, level 0 to the west of column 4 and level 1 from it east: one straight step, nothing blocked. */
  const stepMap = (): ReturnType<typeof terrainSurfaceFrom> => {
    const elevation = new Uint8Array(W * W);
    for (let y = 0; y < W; y++) for (let x = 4; x < W; x++) elevation[y * W + x] = 1;
    return terrainSurfaceFrom(elevation, new Uint8Array(W * W), W, W);
  };

  it('is a 5 x 5 box over the field, edges replicated: the step column reads 0, .2, .4, .6, .8, 1 across five tiles (literals, counted by hand)', () => {
    expect(LIGHT_FIELD_RADIUS).toBe(2);
    const s = stepMap();
    expect(s.lightField).toHaveLength(W * W);
    // column x averages columns x-2..x+2 (clamped to 0..8): levels are 0 for columns 0..3 and 1 for 4..8
    const want = [0, 0, 0.2, 0.4, 0.6, 0.8, 1, 1, 1];
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) expect(s.lightField[y * W + x], `${x},${y}`).toBeCloseTo(want[x], 6);
    // ... and `field` itself is untouched: still the authored levels
    for (let x = 0; x < W; x++) expect(s.field[4 * W + x]).toBe(x >= 4 ? 1 : 0);
  });

  it('a flat map has no light field, and its light normal is straight up', () => {
    const s = terrainSurfaceFrom(new Uint8Array(W * W), new Uint8Array(W * W), W, W);
    expect(s.flat).toBe(true);
    expect(s.lightField).toHaveLength(0);
    expect(smoothLightNormal(s, 3.3, 4.4)).toEqual([0, 1, 0]);
  });

  it('a constant relief map (every tile level 3) is its own box mean, and its light normal is straight up', () => {
    const elevation = new Uint8Array(W * W).fill(3);
    const s = terrainSurfaceFrom(elevation, new Uint8Array(W * W), W, W);
    expect(Array.from(s.lightField).every((v) => Math.abs(v - 3) < 1e-6)).toBe(true);
    const n = smoothLightNormal(s, 4.5, 4.5);
    expect(n[0]).toBeCloseTo(0, 9);
    expect(n[1]).toBeCloseTo(1, 9);
    expect(n[2]).toBeCloseTo(0, 9);
  });

  it('is lighting only: the surface HEIGHT and the surface\'s own (physical) normal never read it', () => {
    const s = stepMap();
    const blank = { ...s, lightField: new Float32Array(s.lightField.length) };
    for (const [x, z] of [[3.7, 4.2], [4.5, 4.5], [5.1, 2.9], [1.25, 7.75]] as const) {
      expect(smoothLevel(blank, x, z)).toBe(smoothLevel(s, x, z));
      expect(surfaceLevel(blank, x, z)).toBe(surfaceLevel(s, x, z));
      expect(smoothNormal(blank, x, z)).toEqual(smoothNormal(s, x, z));
      expect(surfaceNormal(blank, x, z)).toEqual(surfaceNormal(s, x, z));
    }
    // and the light normal does read it (so the fixture above is not vacuous)
    expect(smoothLightNormal(blank, 4.0, 4.5)).not.toEqual(smoothLightNormal(s, 4.0, 4.5));
  });

  it('a step is a gentler shade than the surface\'s own tilt: the light normal at the step\'s foot leans less than the physical one', () => {
    const s = stepMap();
    const phys = smoothNormal(s, 3.5, 4.5);
    const light = smoothLightNormal(s, 3.5, 4.5);
    expect(Math.abs(phys[0])).toBeGreaterThan(Math.abs(light[0]));
    expect(Math.abs(light[0])).toBeGreaterThan(0); // not flattened to nothing: the step still leans
  });

  it('a terrace stays hard: surfaceLevel on a blocked tile is its own integer level whatever the light field says', () => {
    const elevation = new Uint8Array(W * W);
    const blocked = new Uint8Array(W * W);
    elevation[4 * W + 4] = 5;
    blocked[4 * W + 4] = 1;
    const s = terrainSurfaceFrom(elevation, blocked, W, W);
    expect(surfaceLevel(s, 4.5, 4.5)).toBe(5);
    expect(surfaceNormal(s, 4.5, 4.5)).toEqual([0, 1, 0]);
  });
});

describe('a hump (GH-3187): a one-tile ridge rises inside its own tile and nowhere else', () => {
  const W = 9;
  /** Flat ground at level 2 with a west-east run of humps along row 4, columns 2 to 6, summit 7; `(7, 4)` is a standing
   *  block of rock (a terrace at level 5) at the run's east end. */
  function world(): { surface: ReturnType<typeof terrainSurfaceFrom>; plain: ReturnType<typeof terrainSurfaceFrom> } {
    const levels = new Uint8Array(W * W).fill(2);
    const blocked = new Uint8Array(W * W);
    const mask = new Uint8Array(W * W);
    // A summit is read off hump tiles only: every other tile carries a figure no hump may ever show.
    const top = new Float32Array(W * W).fill(100);
    for (let x = 2; x <= 6; x++) {
      mask[4 * W + x] = 1;
      top[4 * W + x] = 7;
    }
    levels[4 * W + 7] = 5;
    blocked[4 * W + 7] = 1;
    return { surface: terrainSurfaceFrom(levels, blocked, W, W, { mask, top }), plain: terrainSurfaceFrom(levels, blocked, W, W) };
  }

  it('stands at the ground along every side it shares with open ground, a standing block or nothing', () => {
    const { surface } = world();
    for (let k = 0; k <= 40; k++) {
      const s = k / 40;
      // North and south feet of the whole run.
      expect(smoothLevel(surface, 2 + 5 * s, 4)).toBe(2);
      expect(smoothLevel(surface, 2 + 5 * s, 5)).toBe(2);
      // The west end (open ground) and the east end (the standing block's line).
      expect(smoothLevel(surface, 2, 4 + s)).toBe(2);
      expect(smoothLevel(surface, 7, 4 + s)).toBe(2);
    }
  });

  it('comes down to the ground from INSIDE its tile on the east and south sides too, where the line itself is the next tile\'s', () => {
    const { surface } = world();
    // A point ON an east or south line is read as the tile beyond, so the check above cannot see a hump that stays up
    // there. A millionth of a tile inside, the rock stands a thousandth of a level at the most.
    for (let k = 1; k < 40; k++) {
      const s = k / 40;
      expect(smoothLevel(surface, 7 - 1e-6, 4 + s) - 2).toBeLessThan(1e-3);
      expect(smoothLevel(surface, 2 + 5 * s, 5 - 1e-6) - 2).toBeLessThan(1e-3);
      expect(smoothLevel(surface, 2 + 1e-6, 4 + s) - 2).toBeLessThan(1e-3);
      expect(smoothLevel(surface, 2 + 5 * s, 4 + 1e-6) - 2).toBeLessThan(1e-3);
    }
  });

  it('leaves every tile that is not a hump exactly as it was', () => {
    const { surface, plain } = world();
    for (let y = 0; y < W; y++) {
      for (let x = 0; x < W; x++) {
        if (y === 4 && x >= 2 && x <= 6) continue;
        for (const [fx, fz] of [[0.01, 0.01], [0.5, 0.5], [0.99, 0.5], [0.5, 0.99], [0.25, 0.75]] as const) {
          expect(smoothLevel(surface, x + fx, y + fz)).toBe(smoothLevel(plain, x + fx, y + fz));
        }
      }
    }
  });

  it('is level ground from its tile\'s line in to the rock\'s foot, and rises steeply from there to a crest within a quarter of its summit', () => {
    const { surface } = world();
    for (let x = 3; x <= 5; x += 0.25) {
      const crest = smoothLevel(surface, x, 4.5) - 2;
      // The summit is 5 levels over the ground; the crest sags by 26% at the most.
      expect(crest).toBeLessThanOrEqual(5);
      expect(crest).toBeGreaterThanOrEqual(5 * (1 - HUMP_SAG) - 1e-9);
      // Nearer its tile's line than the least foot, the hump has not risen at all: the strip its scrub stands on.
      expect(smoothLevel(surface, x, 4 + HUMP_FOOT_MIN - 0.005)).toBe(2);
      expect(smoothLevel(surface, x, 5 - HUMP_FOOT_MIN + 0.005)).toBe(2);
      // Past the furthest foot it has, and 0.45 m further in it stands two fifths of its summit or more.
      for (const z of [4 + HUMP_FOOT_MAX + 0.01, 5 - HUMP_FOOT_MAX - 0.01]) expect(smoothLevel(surface, x, z)).toBeGreaterThan(2);
      for (const z of [4 + HUMP_FOOT_MAX + 0.15, 5 - HUMP_FOOT_MAX - 0.15]) expect(smoothLevel(surface, x, z) - 2).toBeGreaterThan(0.4 * 5);
    }
    // To the run's very ends no point stands over the summit: the tiles beyond the ends lend it nothing.
    for (let x = 2.05; x < 7; x += 0.05) for (const z of [4.2, 4.5, 4.8]) expect(smoothLevel(surface, x, z) - 2).toBeLessThanOrEqual(5);
  });

  it('the rock\'s foot wanders: it starts 0.1 to 0.6 m inside the tile, and not at one distance along the run', () => {
    const { surface } = world();
    const feet: number[] = [];
    for (let x = 2.6; x <= 6.4; x += 0.1) {
      // Walk in from the south line until the ground stands over 2.
      let inBy = 0;
      while (inBy < 0.5 && smoothLevel(surface, x, 5 - inBy - 1e-6) === 2) inBy += 0.002;
      feet.push(inBy);
      expect(inBy).toBeGreaterThanOrEqual(HUMP_FOOT_MIN - 0.002);
      expect(inBy).toBeLessThanOrEqual(HUMP_FOOT_MAX + 0.004);
      expect(Math.abs(inBy - humpFootAt(x, 5 - inBy))).toBeLessThan(0.01);
    }
    expect(Math.max(...feet) - Math.min(...feet)).toBeGreaterThan(0.05);
  });

  it('the crest is not one height: along a run it dips and stands by a tenth of the summit or more', () => {
    const { surface } = world();
    const crest: number[] = [];
    for (let x = 2.6; x <= 6.4; x += 0.05) crest.push(smoothLevel(surface, x, 4.5) - 2);
    expect(Math.max(...crest) - Math.min(...crest)).toBeGreaterThan(0.1 * 5);
  });

  it('is one surface across the line between two hump tiles', () => {
    const { surface } = world();
    for (let x = 3; x <= 6; x++) {
      for (let k = 1; k < 20; k++) {
        const z = 4 + k / 20;
        const west = smoothLevel(surface, x - 1e-7, z);
        const east = smoothLevel(surface, x + 1e-7, z);
        expect(Math.abs(west - east)).toBeLessThan(1e-4);
        // Past the furthest foot on either side, the line between the two tiles is up on the hump.
        if (z > 4 + HUMP_FOOT_MAX && z < 5 - HUMP_FOOT_MAX) expect(smoothLevel(surface, x, z)).toBeGreaterThan(2);
      }
    }
  });

  it('humpNormal leans a flank outward from its foot up, and the field\'s own light normal does not', () => {
    const { surface } = world();
    // The south flank of tile (4, 4), just past the furthest foot and further up.
    for (const z of [5 - HUMP_FOOT_MAX - 0.03, 4.7]) {
      const n = humpNormal(surface, 4.5, z, 4, 4);
      expect(n[2]).toBeGreaterThan(0.6);
      expect(Math.hypot(n[0], n[1], n[2])).toBeCloseTo(1, 9);
    }
    // The strip in front of the foot lights as the level ground it is, on the tile's line too.
    expect(humpNormal(surface, 4.5, 5, 4, 4)[1]).toBeGreaterThan(0.999);
    expect(humpNormal(surface, 4.5, 4, 4, 4)[1]).toBeGreaterThan(0.999);
    // The north flank leans north, and the crest stands near upright across the run.
    expect(humpNormal(surface, 4.5, 4.3, 4, 4)[2]).toBeLessThan(-0.6);
    expect(Math.abs(humpNormal(surface, 4.5, 4.5, 4, 4)[2])).toBeLessThan(0.35);
    expect(smoothLightNormal(surface, 4.5, 5)[1]).toBeGreaterThan(0.99);
  });

  it('humpRiseAt is the rise alone: 0 off a hump and on its foot, positive inside', () => {
    const { surface, plain } = world();
    expect(humpRiseAt(surface, 4.5, 4.5)).toBeGreaterThan(5 * (1 - HUMP_SAG) - 1e-9);
    expect(humpRiseAt(surface, 4.5, 5)).toBe(0);
    expect(humpRiseAt(surface, 4.5, 3.5)).toBe(0);
    expect(humpRiseAt(plain, 4.5, 4.5)).toBe(0);
    expect(humpAt(surface, 4, 4)).toBe(true);
    expect(humpAt(surface, 7, 4)).toBe(false);
    expect(humpAt(surface, -1, 4)).toBe(false);
  });

  it('humpRockAt is earth at the foot and rock at the crest, and nothing off a hump or on its level strip', () => {
    const { surface, plain } = world();
    for (let x = 2.6; x <= 6.4; x += 0.1) {
      expect(humpRockAt(surface, x, 4.5)).toBeGreaterThan(0.85);
      expect(humpRockAt(surface, x, 5 - HUMP_FOOT_MIN + 0.005)).toBe(0);
      // Just past the foot the hump has risen and is earth still.
      const justIn = 5 - humpFootAt(x, 5 - humpFootAt(x, 5)) - 0.01;
      expect(humpRiseAt(surface, x, justIn - 0.01)).toBeGreaterThan(0);
      expect(humpRockAt(surface, x, justIn)).toBeLessThan(0.05);
      expect(humpRockAt(surface, x, 5.5)).toBe(0);
      expect(humpRockAt(plain, x, 4.5)).toBe(0);
    }
    // And the line between the two is not level: the share of the way in at which the tone is half rock is not one figure.
    const half: number[] = [];
    for (let x = 2.6; x <= 6.4; x += 0.1) {
      let z = 5;
      while (z > 4.5 && humpRockAt(surface, x, z) < 0.5) z -= 0.002;
      half.push(humpRiseAt(surface, x, z) / humpRiseAt(surface, x, 4.5));
    }
    expect(Math.max(...half) - Math.min(...half)).toBeGreaterThan(0.1);
  });

  it('fieldWorldY is the ground a hump stands on: the hump\'s rise left out, and the drawn ground everywhere else', () => {
    const { surface, plain } = world();
    for (let z = 4.05; z < 5; z += 0.05) expect(fieldWorldY(surface, 4.5, z)).toBeCloseTo(2 * WORLD_PER_LEVEL, 9);
    expect(smoothWorldY(surface, 4.5, 4.5)).toBeGreaterThan(fieldWorldY(surface, 4.5, 4.5) + 3 * WORLD_PER_LEVEL);
    for (const [x, z] of [[1.3, 1.7], [4.5, 3.5], [4.5, 5.5], [7.5, 2.2]] as const) {
      expect(fieldWorldY(surface, x, z)).toBe(smoothWorldY(surface, x, z));
      expect(fieldWorldY(plain, x, z)).toBe(smoothWorldY(plain, x, z));
    }
  });
});
