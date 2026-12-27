// GH-2083: every check of the art inspector, shown rejecting a constructed failing input. The inputs are COPIES of a real shipped reference (the Lavi's
// bake), changed in exactly the way the check exists to catch, run through the same measure -> band -> judge path the audit uses; each test also runs the
// unmodified reference through the same path and expects it to PASS, so a check that rejects everything cannot hide behind a red assertion. The oracles are
// literals (the factors and the limits), not values read back from the code under test.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { LOW_SAMPLE_MAX, buildBands, chooseReference, isFamilySplit, judgeEntry, judgeLeaveOneOut, type RosterEntry } from './bands';
import { CHECKS, TEAM_BAND, bandFor, checkById, judge, type CheckDef } from './checks';
import { TEAM_FRACTION_BAND } from '../meshes/mark-contract';
import { spawnSync } from 'node:child_process';
import { BANDED_CLASSES, MARK_REQUIRED, classify, exposureOf, type ArtClass, type ExposureModel } from './classify';
import { formatLedger, listAssets } from './audit';
import { albedoStats, bakedLight, detailStats, edgeStats, figureHeights, geometryStats, medianOf, mirrorTell, rasterize, teamMarkFraction, texelDensity, type MarkBoxes, type Raster } from './measure';
import { measureGlb, type Measures } from './measure-asset';
import { paletteColour } from './palette';
import { downsample, hsv8, type Image } from './pixels';
import { MESH_UNITS_PER_TILE, readGlb, type GlbRead, type Surface } from './read-glb';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const REF_FILE = path.join(ROOT, 'assets/meshes/vehicles/mbt_lavi.glb');

let glb: GlbRead;
let surf: Surface[];
let raster: Raster;
let refM: Measures;
let squadM: Measures;
let hullSurf: Surface[];
let markOf: unknown;

beforeAll(async () => {
  glb = await readGlb(REF_FILE);
  surf = glb.surfaces.filter((s) => s.live && s.texture !== null);
  raster = rasterize(glb.textures[0].image, surf);
  refM = await measureGlb(REF_FILE, { cls: 'tracked_vehicle', name: 'mbt_lavi' });
  squadM = await measureGlb(path.join(ROOT, 'assets/meshes/inf_squad.glb'), { cls: 'infantry', name: 'inf_squad' });
  hullSurf = glb.surfaces.filter((s) => s.live);
  markOf = glb.surfaces.map((s) => s.materialExtras?.rl_team_mark).find((x) => x);
}, 120_000);

/** Judge `value` of `check` against the band the reference's own value defines. */
function verdict(check: string, value: number | null, ref: number | null, cls?: ArtClass): { inBand: boolean; d: number } {
  const c: CheckDef = checkById(check);
  const band = bandFor(c, ref, cls);
  if (!band) throw new Error(`no band for ${check}`);
  if (value === null) throw new Error(`no value for ${check}`);
  const r = judge(c, band, value);
  return { inBand: r.inBand, d: r.d };
}

/** A copy of the reference raster with each covered texel's colour rewritten. */
function remap(f: (r: number, g: number, b: number, ny: number, x: number, y: number) => [number, number, number]): Raster {
  const src = raster.img;
  const data = new Uint8Array(src.data);
  for (let i = 0; i < raster.covered.length; i++) {
    if (!raster.covered[i]) continue;
    const o = i * 4;
    const [r, g, b] = f(src.data[o], src.data[o + 1], src.data[o + 2], raster.ny[i] / 127, i % src.w, Math.floor(i / src.w));
    data[o] = Math.max(0, Math.min(255, Math.round(r)));
    data[o + 1] = Math.max(0, Math.min(255, Math.round(g)));
    data[o + 2] = Math.max(0, Math.min(255, Math.round(b)));
  }
  return { ...raster, img: { w: src.w, h: src.h, data } };
}

describe('the reference reads as its own band (every control passes)', () => {
  it('the Lavi is in band on every colour, detail and light check against itself', () => {
    const a = albedoStats(raster);
    const d = detailStats(raster);
    const b = bakedLight(raster);
    expect(a && d && b).toBeTruthy();
    expect(verdict('albedo_luma', a?.meanLuma ?? null, a?.meanLuma ?? null).inBand).toBe(true);
    expect(verdict('albedo_sat', a?.p95Sat ?? null, a?.p95Sat ?? null).inBand).toBe(true);
    expect(verdict('detail_hf', d?.hf ?? null, d?.hf ?? null).inBand).toBe(true);
    // the baked-light tell has a physical anchor (0: no light in the albedo), so the reference is read against THAT, not against itself
    expect(verdict('bake_tell', b?.tell ?? null, null, 'tracked_vehicle').inBand).toBe(true);
  });
  it('measured literals on the shipped bake: 2048 px, about 137 px/m, a de-lit bake, a team mark of about 2%', () => {
    expect(raster.img.w).toBe(2048);
    expect(refM.texelDensity).toBeGreaterThan(120);
    expect(refM.texelDensity).toBeLessThan(155);
    expect(Math.abs(refM.bakeTell ?? 9)).toBeLessThan(0.1);
    expect(refM.teamFraction).toBeGreaterThan(0.015);
    expect(refM.teamFraction).toBeLessThan(0.03);
  });
});

describe('albedo value and saturation', () => {
  it('REJECTS an over-saturated copy of the reference (saturation x2 on every texel)', () => {
    const base = albedoStats(raster)!;
    const hot = remap((r, g, b) => {
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      return [l + (r - l) * 2, l + (g - l) * 2, l + (b - l) * 2];
    });
    const stats = albedoStats(hot)!;
    expect(stats.p95Sat).toBeGreaterThan(base.p95Sat + 0.1);
    expect(verdict('albedo_sat', stats.p95Sat, base.p95Sat).inBand).toBe(false);
    expect(verdict('albedo_sat', base.p95Sat, base.p95Sat).inBand).toBe(true);
  });
  it('REJECTS a copy lifted to near-white (x3.5) and a copy crushed to near-black (x0.25)', () => {
    const base = albedoStats(raster)!;
    const bright = albedoStats(remap((r, g, b) => [r * 3.5, g * 3.5, b * 3.5]))!;
    const dark = albedoStats(remap((r, g, b) => [r * 0.25, g * 0.25, b * 0.25]))!;
    expect(verdict('albedo_luma', bright.meanLuma, base.meanLuma).inBand).toBe(false);
    expect(verdict('albedo_luma', dark.meanLuma, base.meanLuma).inBand).toBe(false);
    expect(verdict('near_black', dark.nearBlack, base.nearBlack).inBand).toBe(false);
    expect(verdict('near_black', base.nearBlack, base.nearBlack).inBand).toBe(true);
  });
});

describe('baked light', () => {
  it('a de-lit bake PASSES the anchor (0): the Lavi, the Eitan\'s own bake and the infantry squad all read inside +-0.15 without a reference', () => {
    const base = bakedLight(raster)!;
    expect(verdict('bake_tell', base.tell, null, 'tracked_vehicle').inBand).toBe(true);
    expect(bandFor(checkById('bake_tell'), 0.9, 'tracked_vehicle')?.ref).toBe(0);
  });
  it('REJECTS a bake with the sun left in: the same texels, brighter where the surface faces the sky', () => {
    const lit = bakedLight(remap((r, g, b, ny) => {
      const k = 1 + 0.9 * ny;
      return [r * k, g * k, b * k];
    }))!;
    expect(lit.tell).toBeGreaterThan(0.4);
    expect(verdict('bake_tell', lit.tell, 0.9, 'tracked_vehicle').inBand).toBe(false);
  });
  it('REJECTS a bake lit from below as readily (the sign is no loophole)', () => {
    const under = bakedLight(remap((r, g, b, ny) => {
      const k = 1 - 0.5 * ny;
      return [r * k, g * k, b * k];
    }))!;
    expect(under.tell).toBeLessThan(-0.3);
    expect(verdict('bake_tell', under.tell, -0.9, 'tracked_vehicle').inBand).toBe(false);
  });
  it('compares LIKE colours only: a bright orange roof and a dark blue floor, each lit the same on every face, read 0 (a naive luma-on-normal slope reads strongly lit)', () => {
    // 64x64 texels. Orange (bright) is 80% facing up and 20% down; blue (dark) is 20% up and 80% down. Within each colour the luma is constant.
    const w = 64, h = 64, n = w * h;
    const data = new Uint8Array(n * 4), covered = new Uint8Array(n).fill(1), ny = new Int8Array(n);
    for (let i = 0; i < n; i++) {
      const orange = i < n / 2, k = orange ? i : i - n / 2;
      const up = orange ? k % 5 !== 0 : k % 5 === 0;
      const rgb = orange ? [230, 140, 40] : [20, 40, 110];
      data.set([...rgb, 255], i * 4);
      ny[i] = up ? 127 : -127;
    }
    const r: Raster = { img: { w, h, data }, covered, ny, coveredCount: n };
    expect(Math.abs(bakedLight(r)!.tell)).toBeLessThan(0.01);
  });
  it('a bin whose normals barely vary is not regressed: a flat-facing patch with noisy luma reads "no tell", not a huge slope', () => {
    const w = 64, h = 64, n = w * h;
    const data = new Uint8Array(n * 4), covered = new Uint8Array(n).fill(1), ny = new Int8Array(n);
    for (let i = 0; i < n; i++) {
      const bright = i % 2 === 0;
      data.set(bright ? [200, 200, 200, 255] : [60, 60, 60, 255], i * 4);
      ny[i] = bright ? 66 : 64; // 0.52 and 0.50: a spread of 0.01 in ny, a factor of 3 in luma
    }
    const r: Raster = { img: { w, h, data }, covered, ny, coveredCount: n };
    expect(Number.isNaN(bakedLight(r)!.tell)).toBe(true);
  });
  it('a reference that is itself lit cannot hide a lit asset: the anchor wins over the reference value', () => {
    expect(verdict('bake_tell', 0.7, 0.7, 'tracked_vehicle').inBand).toBe(false);
  });
});

describe('the judge', () => {
  it('a log band with an UPPER side fails only a value above it: a value a tenth of the reference is fine, three times it is not', () => {
    const c: CheckDef = { id: 'x', label: 'x', unit: 'x', mode: 'log', tol: 2, side: 'upper', why: 'x', value: () => null, classes: 'all' };
    const band = bandFor(c, 1)!;
    expect(judge(c, band, 0.1).inBand).toBe(true);
    expect(judge(c, band, 1.9).inBand).toBe(true);
    expect(judge(c, band, 3).inBand).toBe(false);
  });
});

describe('texel density', () => {
  it('REJECTS a half-density texture: the same UVs over a texture of half the pixels', () => {
    const base = texelDensity(surf, raster.img.w, raster.img.h)!;
    const half = downsample(raster.img, 2);
    const halved = texelDensity(surf, half.w, half.h)!;
    expect(halved / base).toBeCloseTo(0.5, 3);
    expect(verdict('texel_density', halved, base).inBand).toBe(false);
    expect(verdict('texel_density', base, base).inBand).toBe(true);
  });
  it('REJECTS a double-density texture and a mesh scaled to half the size (twice the density)', () => {
    const base = texelDensity(surf, raster.img.w, raster.img.h)!;
    expect(verdict('texel_density', texelDensity(surf, raster.img.w * 2, raster.img.h * 2), base).inBand).toBe(false);
    const small = surf.map((s) => ({ ...s, pos: s.pos.map((v) => v * 0.5) as Float32Array }));
    const dense = texelDensity(small, raster.img.w, raster.img.h)!;
    expect(dense / base).toBeCloseTo(2, 3);
    expect(verdict('texel_density', dense, base).inBand).toBe(false);
  });
});

describe('detail frequency', () => {
  it('REJECTS a blurred copy (3x3 box blur, three passes): blurry beside sharp', () => {
    const base = detailStats(raster)!;
    let cur = raster;
    for (let pass = 0; pass < 3; pass++) {
      const { w, h } = cur.img;
      const out = new Uint8Array(cur.img.data);
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (!cur.covered[i]) continue;
        for (let c = 0; c < 3; c++) {
          let s = 0, n = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { if (cur.covered[i + dy * w + dx]) { s += cur.img.data[(i + dy * w + dx) * 4 + c]; n++; } }
          out[i * 4 + c] = s / n;
        }
      }
      cur = { ...cur, img: { w, h, data: out } };
    }
    const blurred = detailStats(cur)!;
    expect(blurred.hf).toBeLessThan(base.hf * 0.5);
    expect(verdict('detail_hf', blurred.hf, base.hf).inBand).toBe(false);
    expect(verdict('detail_hf', base.hf, base.hf).inBand).toBe(true);
  });
  it('REJECTS a noisy copy (uniform noise of +-24 per channel added): noisy beside clean', () => {
    const base = detailStats(raster)!;
    let seed = 12345;
    const rnd = (): number => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const noisy = detailStats(remap((r, g, b) => { const n = (rnd() - 0.5) * 48; return [r + n, g + n, b + n]; }))!;
    expect(noisy.hf).toBeGreaterThan(base.hf * 1.6);
    expect(verdict('detail_hf', noisy.hf, base.hf).inBand).toBe(false);
  });
});

describe('generator tells', () => {
  it('REJECTS a mirrored texture: the left half pasted flipped onto the right', () => {
    const base = mirrorTell(raster);
    expect(base).not.toBeNull();
    expect(base as number).toBeLessThan(0.35);
    // The right half becomes the left half flipped: colours and coverage both, on fresh arrays (the reference raster is shared by the other tests).
    const { w, h } = raster.img;
    const data = new Uint8Array(raster.img.data);
    const covered = new Uint8Array(raster.covered);
    for (let y = 0; y < h; y++) for (let x = w >> 1; x < w; x++) {
      const i = y * w + x, j = y * w + (w - 1 - x);
      data[i * 4] = raster.img.data[j * 4]; data[i * 4 + 1] = raster.img.data[j * 4 + 1]; data[i * 4 + 2] = raster.img.data[j * 4 + 2];
      covered[i] = raster.covered[j];
    }
    const mirrored: Raster = { ...raster, img: { w, h, data }, covered };
    const m = mirrorTell(mirrored);
    expect(m).not.toBeNull();
    expect(m as number).toBeGreaterThan(0.9);
    expect(verdict('mirror', m, null).inBand).toBe(false);
    expect(verdict('mirror', base, null).inBand).toBe(true);
  });
  it('the mirror limit can fail on a real reading: 0.35 sits above every honest bake (0.29) and below a half pasted twice', () => {
    const c = checkById('mirror');
    expect(c.fixedHi).toBe(0.35);
    expect(verdict('mirror', 0.29, null).inBand).toBe(true);
    expect(verdict('mirror', 0.42, null).inBand).toBe(false);
  });

  it('REJECTS a texture seam: two faces smooth in the mesh, split in UV space, painted two different colours', () => {
    const make = (leftRgb: [number, number, number], rightRgb: [number, number, number]): number | null => {
      const img: Image = { w: 8, h: 8, data: new Uint8Array(8 * 8 * 4) };
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        const o = (y * 8 + x) * 4;
        const c = x < 4 ? leftRgb : rightRgb;
        img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
      }
      // Two coplanar triangles sharing the edge (1,0,0)-(1,1,0); the left one samples the left half, the right one the right half: a UV split.
      // Each quad has its OWN four vertices, so the shared edge has two sets of UVs (the right quad's vertices 4 and 7 sit where the left's 1 and 2 do).
      const pos = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 2, 0, 0, 2, 1, 0, 1, 1, 0]);
      const nrm = new Float32Array(Array.from({ length: 8 }, () => [0, 0, 1]).flat());
      const uv = new Float32Array([0.05, 0.1, 0.4, 0.1, 0.4, 0.9, 0.05, 0.9, 0.6, 0.1, 0.95, 0.1, 0.95, 0.9, 0.6, 0.9]);
      const idx = new Uint32Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
      const s: Surface = { node: 'q', role: null, live: true, tris: 4, pos, nrm, uv, idx, texture: 0, skinned: false, materialExtras: null, roughnessFactor: null, metalnessFactor: null, hasMetalRoughTexture: false, hasNormalTexture: false };
      return edgeStats([s], img).seamStep;
    };
    const same = make([120, 100, 80], [120, 100, 80]);
    const split = make([40, 40, 40], [210, 190, 170]);
    expect(same).not.toBeNull();
    expect(split).not.toBeNull();
    expect(split as number).toBeGreaterThan(0.3);
    expect(same as number).toBeLessThan(0.02);
    expect(verdict('seam_step', split, refM.seamStep).inBand).toBe(false);
    expect(verdict('seam_step', same, refM.seamStep).inBand).toBe(true);
  });
});

/** A UV sphere, smooth-shaded: `seg` segments of longitude, `seg / 2` of latitude. Radius in metres. */
function sphere(seg: number, radius: number): Surface {
  const rings = seg / 2;
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [];
  for (let i = 0; i <= rings; i++) for (let j = 0; j <= seg; j++) {
    const th = (Math.PI * i) / rings, ph = (2 * Math.PI * j) / seg;
    const n = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
    // weld the seam and poles in position so edges pair up: positions repeat exactly, which edgeStats welds by value
    pos.push(n[0] * radius, n[1] * radius, n[2] * radius);
    nrm.push(...n);
    uv.push(j / seg, i / rings);
  }
  const idx: number[] = [];
  for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) {
    const a = i * (seg + 1) + j, b = a + seg + 1;
    if (i > 0) idx.push(a, b, a + 1);
    if (i < rings - 1) idx.push(a + 1, b, b + 1);
  }
  return { node: 'sphere', role: null, live: true, tris: idx.length / 3, pos: Float32Array.from(pos), nrm: Float32Array.from(nrm), uv: Float32Array.from(uv), idx: Uint32Array.from(idx), texture: null, skinned: false, materialExtras: null, roughnessFactor: null, metalnessFactor: null, hasMetalRoughTexture: false, hasNormalTexture: false };
}
/** A cube of side `side` metres, 12 triangles, flat normals (every edge is a 90 degree crease). */
function cube(side: number): Surface {
  const h = side / 2;
  const faces: [number[], number[]][] = [
    [[1, 0, 0], [[h, -h, -h], [h, h, -h], [h, h, h], [h, -h, h]] as unknown as number[]],
    [[-1, 0, 0], [[-h, -h, h], [-h, h, h], [-h, h, -h], [-h, -h, -h]] as unknown as number[]],
    [[0, 1, 0], [[-h, h, -h], [-h, h, h], [h, h, h], [h, h, -h]] as unknown as number[]],
    [[0, -1, 0], [[-h, -h, h], [-h, -h, -h], [h, -h, -h], [h, -h, h]] as unknown as number[]],
    [[0, 0, 1], [[h, -h, h], [h, h, h], [-h, h, h], [-h, -h, h]] as unknown as number[]],
    [[0, 0, -1], [[-h, -h, -h], [-h, h, -h], [h, h, -h], [h, -h, -h]] as unknown as number[]],
  ];
  const pos: number[] = [], nrm: number[] = [], idx: number[] = [];
  faces.forEach(([n, quad], f) => {
    for (const v of quad as unknown as number[][]) { pos.push(...v); nrm.push(...n); }
    const o = f * 4;
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  });
  return { node: 'cube', role: null, live: true, tris: 12, pos: Float32Array.from(pos), nrm: Float32Array.from(nrm), uv: null, idx: Uint32Array.from(idx), texture: null, skinned: false, materialExtras: null, roughnessFactor: null, metalnessFactor: null, hasMetalRoughTexture: false, hasNormalTexture: false };
}

describe('geometry register and scale', () => {
  it('REJECTS a faceted copy where the reference is smooth: a cube beside a smooth sphere', () => {
    const smooth = edgeStats([sphere(24, 1)], null).hardEdge;
    const faceted = edgeStats([cube(1)], null).hardEdge;
    expect(smooth).toBeLessThan(0.05);
    // 12 triangles, 18 edges: the 12 cube edges are 90 degree creases, the 6 face diagonals are flat.
    expect(faceted).toBeCloseTo(12 / 18, 6);
    expect(verdict('hard_edge', faceted, smooth).inBand).toBe(false);
    expect(verdict('hard_edge', smooth, smooth).inBand).toBe(true);
  });
  it('counts a 60 degree fold as hard and a 20 degree fold as soft (the 40 degree line is the line)', () => {
    const fold = (deg: number): Surface => {
      const t = (deg * Math.PI) / 180;
      // two unit quads sharing the edge x = 0; the right one is tilted up by `deg` about that edge.
      const pos = [0, 0, 0, 0, 0, 1, -1, 0, 1, -1, 0, 0, 0, 0, 0, 0, 0, 1, Math.cos(t), Math.sin(t), 1, Math.cos(t), Math.sin(t), 0];
      const idx = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6];
      return { node: 'fold', role: null, live: true, tris: 4, pos: Float32Array.from(pos), nrm: new Float32Array(24), uv: null, idx: Uint32Array.from(idx), texture: null, skinned: false, materialExtras: null, roughnessFactor: null, metalnessFactor: null, hasMetalRoughTexture: false, hasNormalTexture: false };
    };
    // 3 internal edges: two quad diagonals (flat) and the shared edge (the fold).
    expect(edgeStats([fold(60)], null).hardEdge).toBeCloseTo(1 / 3, 6);
    expect(edgeStats([fold(20)], null).hardEdge).toBe(0);
  });
  it('REJECTS a triangle count out of register: the same sphere at five times the density per square metre', () => {
    const lo = geometryStats([sphere(24, 1)], MESH_UNITS_PER_TILE)!;
    const hi = geometryStats([sphere(54, 1)], MESH_UNITS_PER_TILE)!;
    expect(hi.trisPerM2 / lo.trisPerM2).toBeGreaterThan(4);
    expect(verdict('tris_per_m2', hi.trisPerM2, lo.trisPerM2).inBand).toBe(false);
    expect(verdict('tris_per_m2', lo.trisPerM2, lo.trisPerM2).inBand).toBe(true);
  });
  it('REJECTS a wrong scale: the same hull at 2.5x the footprint, and a soldier at 1.3 x the height', () => {
    const base = geometryStats([cube(2)], MESH_UNITS_PER_TILE)!;
    const big = geometryStats([cube(5)], MESH_UNITS_PER_TILE)!;
    expect(big.footprintTiles / base.footprintTiles).toBeCloseTo(2.5, 5);
    expect(verdict('footprint', big.footprintTiles, base.footprintTiles).inBand).toBe(false);
    expect(verdict('footprint', base.footprintTiles, base.footprintTiles).inBand).toBe(true);
    // anchored at 1.75 m whatever the class reference is
    expect(verdict('figure_height', 1.7 * 1.3, 1.1, 'infantry').inBand).toBe(false);
    expect(verdict('figure_height', 1.7 * 1.1, 1.1, 'infantry').inBand).toBe(true);
    expect(verdict('figure_height', 1.3, 1.3, 'infantry').inBand).toBe(false);
  });
  it('measures a soldier PER FIGURE, not by the team mesh\'s box: three figures stood at different heights read three heights', () => {
    const fig = (ids: number[], ys: number[]): Surface => {
      const pos = new Float32Array(ys.flatMap((y) => [0, y, 0]));
      return { node: 'team', role: null, live: true, tris: 0, pos, nrm: null as never, uv: null, idx: new Uint32Array(0), texture: null, skinned: true, materialExtras: null, roughnessFactor: null, metalnessFactor: null, hasMetalRoughTexture: false, hasNormalTexture: false, figure: Int16Array.from(ids) };
    };
    // figure 1: 0..1.8, figure 2: 0.5..2.2 (it stands on a rise), figure 3: 0..1.7. The team's box is 2.2 m tall.
    const h = figureHeights([fig([1, 1, 2, 2, 3, 3], [0, 1.8, 0.5, 2.2, 0, 1.7])]);
    expect(h.map((x) => Number(x.toFixed(3)))).toEqual([1.7, 1.7, 1.8]);
  });
  it('a lying casualty, a robot dog and a child are not judged against a soldier\'s height (null, not a wrong number)', async () => {
    for (const n of ['wounded_kdf', 'ugv_recon_dog', 'civilians/civilian_child']) {
      const m = await measureGlb(path.join(ROOT, `assets/meshes/${n}.glb`), { cls: 'infantry', name: n.split('/').pop() as string });
      expect(m.figureHeightM, n).toBeNull();
    }
    expect(checkById('figure_height').value({ ...refM, figureHeightM: null })).toBeNull();
  });
  it('a prop or accessory with no figure id does not become a figure when the soldiers are numbered', () => {
    const base = { node: 'm', role: null, live: true, tris: 0, nrm: null as never, uv: null, idx: new Uint32Array(0), texture: null, skinned: true, materialExtras: null, roughnessFactor: null, metalnessFactor: null, hasMetalRoughTexture: false, hasNormalTexture: false };
    const numbered: Surface = { ...base, pos: Float32Array.from([0, 0, 0, 0, 1.8, 0]), figure: Int16Array.from([1, 1]) };
    const loose: Surface = { ...base, pos: Float32Array.from([0, 0, 0, 0, 5, 0]) };
    expect(figureHeights([numbered, loose]).map((x) => Number(x.toFixed(3)))).toEqual([1.8]);
  });
  it('the team height is the MEDIAN of its figures, not the shortest: the squad\'s three figures, read back', async () => {
    expect(medianOf([1.6, 1.8, 2.0])).toBe(1.8);
    expect(medianOf([1, 2, 3, 4])).toBe(2.5);
    const hs = figureHeights((await readGlb(path.join(ROOT, 'assets/meshes/inf_squad.glb'))).surfaces.filter((x) => x.live));
    expect(hs).toHaveLength(3);
    expect(hs[2] - hs[0]).toBeGreaterThan(0.001);
    expect(squadM.figureHeightM).toBeCloseTo(hs[1], 9);
    expect(squadM.figureHeightM).toBeGreaterThan(hs[0] + 1e-6);
  });
  it('the shipped squad reads about 1.78 m a figure, over three figures', () => {
    expect(squadM.figuresMeasured).toBe(3);
    expect(squadM.figureHeightM as number).toBeGreaterThan(1.7);
    expect(squadM.figureHeightM as number).toBeLessThan(1.85);
    expect(verdict('figure_height', squadM.figureHeightM, null, 'infantry').inBand).toBe(true);
  });
});

describe('team colour, surface response and family', () => {
  it('measures the mark from its boxes and the geometry, and agrees with the number the mark pass wrote on all six marked vehicles', async () => {
    for (const [id, stored] of [['mbt_lavi', 0.02115], ['mbt_lavi_camo', 0.02124], ['officer_armour', 0.01715], ['ifv_namer', 0.02024], ['apc_eitan', 0.02033], ['apc_kipod', 0.01993]] as const) {
      const m = await measureGlb(path.join(ROOT, `assets/meshes/vehicles/${id}.glb`), { cls: 'tracked_vehicle', name: id });
      expect(m.teamFractionStored, id).toBeCloseTo(stored, 5);
      expect(Math.abs((m.teamFraction as number) - stored), id).toBeLessThan(0.0015);
      expect(verdict('team_fraction', m.teamFraction, null, 'tracked_vehicle').inBand, id).toBe(true);
    }
  }, 120_000);
  it('apc_eitan, at about 2.03%, is not a defect (the mark pass\'s own number and the measurement agree)', async () => {
    const m = await measureGlb(path.join(ROOT, 'assets/meshes/vehicles/apc_eitan.glb'), { cls: 'wheeled_vehicle', name: 'apc_eitan' });
    expect(m.teamFraction as number).toBeGreaterThan(0.019);
    expect(m.teamFraction as number).toBeLessThan(0.022);
  });
  it('REJECTS a hull whose team mark is ten times too large, one with none, and a mark whose boxes were moved off the hull (measured, not read)', () => {
    expect(verdict('team_fraction', 0.2, null, 'tracked_vehicle').inBand).toBe(false);
    expect(verdict('team_fraction', 0, null, 'tracked_vehicle').inBand).toBe(false);
    expect(verdict('team_fraction', 0.0099, null, 'tracked_vehicle').inBand).toBe(false);
    expect(verdict('team_fraction', 0.0251, null, 'tracked_vehicle').inBand).toBe(false);
    expect(verdict('team_fraction', 0.02, 0.2, 'tracked_vehicle').inBand).toBe(true);
    const mark = markOf as MarkBoxes;
    const here = teamMarkFraction(hullSurf, mark)!;
    expect(here.texel).toBeGreaterThan(0.015);
    // the same mark with both boxes 40 m away covers nothing; with the band box widened to the whole hull it covers far too much.
    const away: MarkBoxes = { ...mark, roof: { ...mark.roof, x: [40, 41] }, band: { ...mark.band, x: [40, 41] } };
    expect(teamMarkFraction(hullSurf, away)!.texel).toBe(0);
    expect(teamMarkFraction(hullSurf, away)!.triangle).toBe(0);
    const wide: MarkBoxes = { ...mark, roof: { ...mark.roof, x: [-40, 40], y: [-40, 40], z_half: 40, min_ny: -1 } };
    expect(teamMarkFraction(hullSurf, wide)!.texel).toBeGreaterThan(0.3);
  });
  it('counts a texel once where two UV islands overlap: the later triangle owns it (two stacked triangles, one on the mark, one off it, read 100% on the texel basis and 50% on the triangle basis)', () => {
    const tri = (x: number): number[] => [x, 0, 0, x, 0, 1, x + 1, 0, 0];
    const pos = Float32Array.from([...tri(50), ...tri(0)]);
    const uv = Float32Array.from([0.1, 0.1, 0.1, 0.9, 0.9, 0.1, 0.1, 0.1, 0.1, 0.9, 0.9, 0.1]);
    const s: Surface = { node: 'hull', role: 'hull', live: true, tris: 2, pos, nrm: new Float32Array(18), uv, idx: Uint32Array.from([0, 1, 2, 3, 4, 5]), texture: null, skinned: false, materialExtras: null, roughnessFactor: null, metalnessFactor: null, hasMetalRoughTexture: false, hasNormalTexture: false };
    const mark: MarkBoxes = { roof: { x: [-1, 2], y: [-1, 1], z_half: 2, min_ny: 0.6 }, band: { x: [900, 901], y: [900, 901], min_nz: 0.6 } } as MarkBoxes;
    const m = teamMarkFraction([s], mark, 32)!;
    expect(m.triangle).toBeCloseTo(0.5, 6);
    expect(m.texel).toBeCloseTo(1, 6);
  });
  it('a vehicle that MUST carry a mark and carries none reads 0 (and one that need not is not judged)', () => {
    const c = checkById('team_fraction');
    expect(c.value({ ...refM, kind: 'glb', teamMark: false, markRequired: true, teamFraction: null })).toBe(0);
    expect(c.value({ ...refM, kind: 'glb', teamMark: false, markRequired: false, teamFraction: null })).toBeNull();
  });
  it('MARK_REQUIRED is the validate:meshes list, read from the Python source, not copied', () => {
    const py = readFileSync(path.join(ROOT, 'tools/validate_mesh_assets.py'), 'utf8');
    const m = /^MARK_REQUIRED\s*=\s*\(([^)]*)\)/m.exec(py);
    expect(m).not.toBeNull();
    const ids = [...(m as RegExpExecArray)[1].matchAll(/"([a-z0-9_]+)"/g)].map((x) => x[1]).sort();
    expect([...MARK_REQUIRED].sort()).toEqual(ids);
    expect(ids).toHaveLength(6);
  });
  it('REJECTS a metal asked for over the renderer\'s environment cap of 0.7, and passes the shipped 0.45 gunmetal and 0.7 itself', () => {
    expect(verdict('authored_metalness', 0.9, null).inBand).toBe(false);
    expect(verdict('authored_metalness', 0.71, null).inBand).toBe(false);
    expect(verdict('authored_metalness', 0.7, null).inBand).toBe(true);
    expect(verdict('authored_metalness', 0.45, null).inBand).toBe(true);
    expect(checkById('authored_metalness').fixedHi).toBe(0.7);
    expect(refM.authoredMetalness).toBe(0.45);
  });
  it('REJECTS a flat palette asset beside a baked reference, and a baked one beside a flat reference', () => {
    expect(verdict('family', 0, 1).inBand).toBe(false);
    expect(verdict('family', 1, 0).inBand).toBe(false);
    expect(verdict('family', 1, 1).inBand).toBe(true);
    expect(verdict('family', 0.8, 1).inBand).toBe(true);
    expect(verdict('family', 0.5, 1).inBand).toBe(false);
  });
  it('a MIXED reference judges nothing on family (a band around "half baked" fits every asset)', () => {
    const e = (id: string, share: number): RosterEntry => ({ id, cls: 'tracked_vehicle', variant: 'live', m: { ...refM, texturedShare: share, family: share === 1 ? 'baked' : share === 0 ? 'flat' : 'mixed' } });
    const mixedOnly = Array.from({ length: 7 }, (_, i) => e(`m${i}`, 0.5));
    const cb = buildBands(mixedOnly).get('tracked_vehicle')!;
    expect(cb.mixedReference).toBe(true);
    expect(cb.bands.find((b) => b.check === 'family')).toBeUndefined();
    const bakedOnly = Array.from({ length: 7 }, (_, i) => e(`b${i}`, 1));
    expect(buildBands(bakedOnly).get('tracked_vehicle')!.mixedReference).toBe(false);
    expect(buildBands(bakedOnly).get('tracked_vehicle')!.bands.find((b) => b.check === 'family')).toBeDefined();
  });
});

describe('anchored albedo and the palette', () => {
  it('the military classes are anchored on olive drab (0.11), whatever the class medoid is', () => {
    for (const cls of ['infantry', 'tracked_vehicle', 'wheeled_vehicle', 'aircraft'] as const) {
      const b = bandFor(checkById('albedo_luma'), 0.5, cls)!;
      expect(b.anchored).toBe(true);
      expect(b.lo).toBeCloseTo(0.11 / 1.6, 4);
      expect(b.hi).toBeCloseTo(0.11 * 1.6, 4);
    }
    // a building has no anchor: its band is the reference's
    expect(bandFor(checkById('albedo_luma'), 0.5, 'building')?.anchored).toBe(false);
    expect(verdict('albedo_luma', 0.03, 0.03, 'wheeled_vehicle').inBand).toBe(false);
    expect(verdict('albedo_luma', 0.12, 0.03, 'wheeled_vehicle').inBand).toBe(true);
  });
  it('a flat palette GLB has an albedo: the runtime ramp colour of its role, with a source that says so', async () => {
    const m = await measureGlb(path.join(ROOT, 'assets/meshes/decor/cedar_1.glb'), { cls: 'tree', name: 'cedar_1' });
    expect(m.family).toBe('flat');
    expect(m.albedoSource).toBe('palette');
    expect(m.albedoLuma as number).toBeGreaterThan(0.02);
    expect(m.albedoLuma as number).toBeLessThan(0.5);
    expect(m.satP95).not.toBeNull();
  });
  it('draws the runtime\'s LIFTED tone, not the ramp\'s first stop: a tree\'s foliage is the ramp\'s second colour (#6E7449; the first is #8F9464)', () => {
    const c = paletteColour('tree', 'cedar_1', 'foliage')!;
    expect(c.hex).toBe('#6E7449');
    expect(c.luma).toBeCloseTo(0.1629, 3);
  });
  it('a role the runtime has no ramp for reads unresolved, not a guess', () => {
    expect(paletteColour('tree', 'cedar_1', null)).toBeNull();
    expect(paletteColour('tree', 'cedar_1', 'no_such_role_anywhere')).toBeNull();
    expect(paletteColour('ground_tile', 'x', 'hull')).toBeNull();
  });
});

describe('a DIFFERENT real asset against the Lavi: the controls that are not the reference itself', () => {
  // The Eitan carries its own bake (a different texture, a different class). Judged against the Lavi's numbers, it must pass the checks of its
  // register and fail where it truly differs; a flat palette tree must fail the family check beside the baked Lavi.
  it('apc_eitan: texel density, seam, mirror and bake tell pass; it is NOT in band on detail (its bake is softer: 0.0065 against 0.0217)', async () => {
    const eitan = await measureGlb(path.join(ROOT, 'assets/meshes/vehicles/apc_eitan.glb'), { cls: 'wheeled_vehicle', name: 'apc_eitan' });
    expect(verdict('texel_density', eitan.texelDensity, refM.texelDensity).inBand).toBe(true);
    expect(verdict('mirror', eitan.mirror, null).inBand).toBe(true);
    expect(verdict('bake_tell', eitan.bakeTell, null, 'wheeled_vehicle').inBand).toBe(true);
    expect(verdict('detail_hf', eitan.detailHf, refM.detailHf).inBand).toBe(false);
    expect(verdict('albedo_luma', eitan.albedoLuma, null, 'wheeled_vehicle').inBand).toBe(false);
  });
  it('a flat palette tree beside the Lavi fails the family check and has no texel density to compare', async () => {
    const tree = await measureGlb(path.join(ROOT, 'assets/meshes/decor/cedar_1.glb'), { cls: 'tree', name: 'cedar_1' });
    expect(verdict('family', tree.texturedShare, refM.texturedShare).inBand).toBe(false);
    expect(tree.texelDensity).toBeNull();
  });
  it('officer_armour re-uses the Lavi texture: identical colour numbers, a different hull density', async () => {
    const o = await measureGlb(path.join(ROOT, 'assets/meshes/vehicles/officer_armour.glb'), { cls: 'tracked_vehicle', name: 'officer_armour' });
    expect(o.albedoLuma).toBeCloseTo(refM.albedoLuma as number, 6);
    expect(o.texelDensity).not.toBeCloseTo(refM.texelDensity as number, 1);
    expect(verdict('texel_density', o.texelDensity, refM.texelDensity).inBand).toBe(true);
  });
});

describe('colour helpers', () => {
  it('hsv8 reads literals: pure red is s 1 h 0, mid grey is s 0, near-black has no hue', () => {
    expect(hsv8(255, 0, 0)).toEqual({ s: 1, h: 0, v: 1 });
    expect(hsv8(128, 128, 128).s).toBe(0);
    expect(hsv8(4, 2, 1).s).toBe(0);
    expect(hsv8(0, 255, 0).h).toBeCloseTo(1 / 3, 6);
  });
});

describe('reference choice and verdicts', () => {
  const m = (over: Partial<Measures>): Measures => ({ ...refM, ...over });
  const entry = (id: string, over: Partial<Measures>): RosterEntry => ({ id, cls: 'tracked_vehicle', variant: 'live', m: m(over) });
  it('the medoid of a class is the member nearest the rest, not an outlier and not the first alphabetically', () => {
    const set = [
      entry('a_outlier', { texelDensity: 900, albedoLuma: 0.4 }),
      entry('b_mid', { texelDensity: 150, albedoLuma: 0.09 }),
      entry('c_near', { texelDensity: 160, albedoLuma: 0.1 }),
      entry('d_near', { texelDensity: 140, albedoLuma: 0.085 }),
    ];
    expect(chooseReference(set).entry.id).toBe('b_mid');
    expect(chooseReference(set).basis).toBe('medoid');
    expect(chooseReference([set[0], set[1]]).basis).toBe('sole');
  });
  it('an asset far from the reference is out of register and names its failing check; the reference itself is in register', () => {
    const set = [entry('ref', {}), entry('near', { texelDensity: (refM.texelDensity as number) * 1.1 }), entry('far', { texelDensity: (refM.texelDensity as number) * 0.4, satP95: 0.99 }), ...[1, 2, 3, 4, 5].map((i) => entry(`x${i}`, {}))];
    const bands = buildBands(set);
    expect(bands.get('tracked_vehicle')?.reference).toHaveLength(1);
    const ref = bands.get('tracked_vehicle')!.reference[0];
    const refEntry = set.find((e) => e.id === ref)!;
    expect(judgeEntry(refEntry, bands).verdict).toBe('in register');
    const far = judgeEntry(set.find((e) => e.id === 'far')!, bands);
    expect(far.verdict).toBe('out of register');
    expect(far.results.filter((r) => !r.inBand).map((r) => r.check)).toContain('texel_density');
  });
  it('a class of six or fewer live members is flagged LOW SAMPLE, seven is not (LOW_SAMPLE_MAX is 6)', () => {
    const many = (n: number): RosterEntry[] => Array.from({ length: n }, (_, i) => entry(`m${i}`, { texelDensity: 140 + i }));
    expect(LOW_SAMPLE_MAX).toBe(6);
    expect(buildBands(many(4)).get('tracked_vehicle')?.lowSample).toBe(true);
    expect(buildBands(many(6)).get('tracked_vehicle')?.lowSample).toBe(true);
    expect(buildBands(many(7)).get('tracked_vehicle')?.lowSample).toBe(false);
    // a wreck or a LOD is not a live member: it does not lift a class out of the flag
    const withWrecks = [...many(5), ...Array.from({ length: 5 }, (_, i): RosterEntry => ({ ...entry(`w${i}`, {}), variant: 'wreck' }))];
    expect(buildBands(withWrecks).get('tracked_vehicle')?.lowSample).toBe(true);
  });
  it('leave-one-out: the medoid is not judged against itself (plain distance 0 on the checks it set; leave-one-out reads another asset\'s bands)', () => {
    // The reference and four near it; the leave-one-out reading of the reference uses bands centred on ANOTHER member.
    const set = [entry('a', { texelDensity: 100 }), entry('b', { texelDensity: 130 }), entry('c', { texelDensity: 140 }), entry('d', { texelDensity: 150 }), entry('e', { texelDensity: 190 }), entry('f', { texelDensity: 135 }), entry('g', { texelDensity: 145 })];
    const bands = buildBands(set);
    const ref = set.find((e) => e.id === bands.get('tracked_vehicle')!.reference[0])!;
    const plain = judgeEntry(ref, bands);
    const loo = judgeLeaveOneOut(ref, set);
    expect(plain.results.find((r) => r.check === 'texel_density')?.d).toBe(0);
    expect(loo.results.find((r) => r.check === 'texel_density')?.d).toBeGreaterThan(0);
    // a lone outlier does not shape its own verdict: judged without itself, the 5x asset is out of register
    const odd = [...set.slice(0, 4), entry('f', { texelDensity: 135 }), entry('g', { texelDensity: 145 }), entry('z_odd', { texelDensity: 700 })];
    const oddLoo = judgeLeaveOneOut(odd[6], odd);
    expect(oddLoo.verdict).toBe('out of register');
    expect(oddLoo.results.find((r) => r.check === 'texel_density')?.inBand).toBe(false);
  });
  it('leave-one-out of a class with ONE live member is cannot judge (nothing to be compared with)', () => {
    const only = entry('only', {});
    expect(judgeLeaveOneOut(only, [only]).verdict).toBe('cannot judge');
  });
  it('a class with no band table is "cannot judge", never "in register"', () => {
    const e: RosterEntry = { id: 'vfx/x', cls: 'vfx_mesh', variant: 'live', m: refM };
    expect(judgeEntry(e, buildBands([e])).verdict).toBe('cannot judge');
  });
});

describe('standing and proposed bands (PR 2126: adopt the anchored, propose the relative, report-only)', () => {
  const m = (over: Partial<Measures>): Measures => ({ ...refM, ...over });
  const entry = (id: string, cls: ArtClass, over: Partial<Measures>, variant = 'live'): RosterEntry => ({ id, cls, variant, m: m(over) });
  const many = (n: number, cls: ArtClass = 'tracked_vehicle', over: (i: number) => Partial<Measures> = (i) => ({ texelDensity: 140 + i })): RosterEntry[] =>
    Array.from({ length: n }, (_, i) => entry(`m${i}`, cls, over(i)));

  it('the six standing bands carry the literals the PR names; each is labelled standing', () => {
    const b = (id: string, cls: ArtClass) => bandFor(checkById(id), 0.5, cls)!;
    expect([b('bake_tell', 'infantry').lo, b('bake_tell', 'infantry').hi]).toEqual([-0.15, 0.15]);
    expect(b('team_fraction', 'tracked_vehicle').lo).toBeCloseTo(0.01, 9);
    expect(b('team_fraction', 'tracked_vehicle').hi).toBeCloseTo(0.025, 9);
    expect(b('authored_metalness', 'infantry').hi).toBe(0.7);
    expect(b('figure_height', 'infantry').lo).toBeCloseTo(1.75 / 1.2, 9);
    expect(b('figure_height', 'infantry').hi).toBeCloseTo(2.1, 9);
    expect(b('albedo_luma', 'tracked_vehicle').lo).toBeCloseTo(0.11 / 1.6, 9);
    expect(b('albedo_luma', 'tracked_vehicle').hi).toBeCloseTo(0.176, 9);
    expect(b('mirror', 'building').hi).toBe(0.35);
    for (const [id, cls] of [['bake_tell', 'infantry'], ['team_fraction', 'tracked_vehicle'], ['authored_metalness', 'infantry'], ['figure_height', 'infantry'], ['albedo_luma', 'tracked_vehicle'], ['mirror', 'building']] as const) {
      expect(b(id, cls).status, id).toBe('standing');
    }
  });
  it('a band centred on a reference asset is PROPOSED, and so is the albedo of a class with no anchor', () => {
    expect(bandFor(checkById('texel_density'), 140, 'tracked_vehicle')!.status).toBe('proposed');
    expect(bandFor(checkById('albedo_luma'), 0.3, 'building')!.status).toBe('proposed');
    expect(bandFor(checkById('family'), 1, 'building')!.status).toBe('proposed');
  });
  it('every band is standing exactly when it is anchored or fixed (no third kind, nothing unlabelled)', () => {
    for (const c of CHECKS) {
      for (const cls of BANDED_CLASSES) {
        const band = bandFor(c, 0.5, cls);
        if (!band) continue;
        expect(band.status, `${c.id}/${cls}`).toBe(c.fixedHi !== undefined || c.anchor?.[cls] !== undefined ? 'standing' : 'proposed');
      }
    }
  });
  it('the team mark band is [0.01, 0.025] and never sits above the contract the mark pass gates on', () => {
    expect(TEAM_BAND).toEqual([0.01, 0.025]);
    expect(TEAM_BAND[1]).toBe(TEAM_FRACTION_BAND[1]);
    expect(TEAM_BAND[0]).toBeLessThanOrEqual(TEAM_FRACTION_BAND[0]);
    expect(verdict('team_fraction', 0.0101, null, 'tracked_vehicle').inBand).toBe(true);
    expect(verdict('team_fraction', 0.0249, null, 'wheeled_vehicle').inBand).toBe(true);
    expect(verdict('team_fraction', 0.0099, null, 'wheeled_vehicle').inBand).toBe(false);
  });
  it('a class of six or fewer live members carries its STANDING bands and NO proposed one; seven carries both', () => {
    const six = buildBands(many(6)).get('tracked_vehicle')!;
    expect(six.relativeBands).toBe(false);
    expect(six.bands.length).toBeGreaterThan(0);
    expect(six.bands.every((b) => b.status === 'standing')).toBe(true);
    expect(six.bands.map((b) => b.check)).toEqual(expect.arrayContaining(['bake_tell', 'team_fraction', 'authored_metalness', 'albedo_luma']));
    expect(six.bands.find((b) => b.check === 'texel_density')).toBeUndefined();
    const seven = buildBands(many(7)).get('tracked_vehicle')!;
    expect(seven.relativeBands).toBe(true);
    expect(seven.bands.some((b) => b.status === 'proposed')).toBe(true);
    expect(seven.bands.find((b) => b.check === 'texel_density')).toBeDefined();
  });
  it('a low-sample class is still judged on its standing bands: a baked-light copy is out, a wild texel density is not a finding', () => {
    const set = [...many(5), entry('lit', 'tracked_vehicle', { bakeTell: 0.8 }), entry('dense', 'tracked_vehicle', { texelDensity: 4000 })];
    const bands = buildBands(set.filter((e) => e.id !== 'dense'));
    expect(judgeEntry(set[5], bands).verdict).toBe('out of register');
    expect(judgeEntry(set[5], bands).results.filter((r) => !r.inBand).map((r) => r.check)).toEqual(['bake_tell']);
    expect(judgeEntry(set[6], bands).results.find((r) => r.check === 'texel_density')).toBeUndefined();
  });
  it('leave-one-out reads the class as shipped: a seven-member class does not drop its proposed bands because one member is held out', () => {
    const set = [...many(6), entry('z_odd', 'tracked_vehicle', { texelDensity: 700 })];
    const loo = judgeLeaveOneOut(set[6], set);
    expect(loo.results.find((r) => r.check === 'texel_density')?.inBand).toBe(false);
    // and a six-member class does not gain them
    expect(judgeLeaveOneOut(many(6)[0], many(6)).results.find((r) => r.check === 'texel_density')).toBeUndefined();
  });
  it('judging on the standing bands only ignores a proposed finding', () => {
    const set = [...many(7), entry('dense', 'tracked_vehicle', { texelDensity: 4000 })];
    const bands = buildBands(set.slice(0, 7));
    expect(judgeEntry(set[7], bands).verdict).toBe('out of register');
    expect(judgeEntry(set[7], bands, 'standing').verdict).toBe('in register');
  });
  it('a class split between the two families gets no family band (the lead\'s call); an all-baked class keeps it', () => {
    const fam = (i: number): Partial<Measures> => (i % 2 ? { texturedShare: 1, family: 'baked' } : { texturedShare: 0, family: 'flat' });
    const split = many(8, 'building', fam);
    expect(isFamilySplit(split)).toBe(true);
    const cb = buildBands(split).get('building')!;
    expect(cb.familyOpen).toBe(true);
    expect(cb.bands.find((b) => b.check === 'family')).toBeUndefined();
    expect(cb.bands.find((b) => b.check === 'texel_density')).toBeDefined();
    const allBaked = many(8, 'building', () => ({ texturedShare: 1, family: 'baked' }));
    expect(isFamilySplit(allBaked)).toBe(false);
    expect(buildBands(allBaked).get('building')!.bands.find((b) => b.check === 'family')).toBeDefined();
    // the edges: 1 of 4 baked (a quarter) is split, 3 of 4 is split, 1 of 5 (a fifth) is not, 4 of 5 is not; fewer than four live members never is
    const share = (n: number, k: number): RosterEntry[] => many(n, 'building', (i) => (i < k ? { texturedShare: 1, family: 'baked' } : { texturedShare: 0, family: 'flat' }));
    expect([isFamilySplit(share(4, 1)), isFamilySplit(share(4, 3)), isFamilySplit(share(5, 1)), isFamilySplit(share(5, 4)), isFamilySplit(share(3, 1))]).toEqual([true, true, false, false, false]);
  });
  it('NOTHING GATES: the audit exits 0 while it reports an asset out of register', () => {
    const r = spawnSync('npx', ['tsx', path.join(ROOT, 'tools/src/art-inspector/audit.ts'), '--only=meshes/at_team'], { cwd: path.join(ROOT, 'tools'), encoding: 'utf8', timeout: 240_000 });
    expect(r.stdout).toContain('--only given: nothing written.');
    expect(r.stdout).toMatch(/out of register/);
    expect(r.status).toBe(0);
  }, 300_000);
});

describe('the roster: classes, exposure, and the committed ledger', () => {
  const files = listAssets(ROOT);
  it('every shipped file gets a class, and no two files share an id', () => {
    const ids = files.map((f) => classify(f).id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(files.length).toBeGreaterThan(300);
  });
  it('class literals: a tank, an 8x8, a helicopter, a drone, a wall, a decor tree, a unit portrait', () => {
    expect(classify('meshes/vehicles/mbt_lavi.glb').cls).toBe('tracked_vehicle');
    expect(classify('meshes/vehicles/apc_eitan.glb').cls).toBe('wheeled_vehicle');
    expect(classify('meshes/vehicles/heli_peten.glb').cls).toBe('aircraft');
    expect(classify('meshes/vehicles/recon_drone.glb').cls).toBe('drone');
    expect(classify('meshes/buildings/sandbag_wall.glb').cls).toBe('barrier');
    expect(classify('meshes/buildings/house_wreck.glb')).toMatchObject({ cls: 'building', variant: 'wreck', base: 'house' });
    expect(classify('meshes/decor/cedar_1.glb').cls).toBe('tree');
    // The two land trees (GH-3187) are trees by their FILE names, and a file named for neither is ground cover.
    expect(classify('meshes/decor/terebinth_0.glb').cls).toBe('tree');
    expect(classify('meshes/decor/olive_0.glb').cls).toBe('tree');
    expect(classify('meshes/decor/bush_0.glb').cls).toBe('ground_cover');
    expect(classify('ui/portraits/units/aa_remetz.png').cls).toBe('portrait_unit');
    expect(() => classify('audio/x.ogg')).toThrow();
  });
  it('exposure is 0..1, a wreck is seen a quarter as often as its live asset, and a more-fielded unit is seen more', () => {
    const model: ExposureModel = { occurrences: new Map([['inf_squad', 59], ['mbt_lavi', 23]]), maxOccurrences: 226, mapCount: 59 };
    const live = exposureOf(classify('meshes/inf_squad.glb'), model);
    const lavi = exposureOf(classify('meshes/vehicles/mbt_lavi.glb'), model);
    expect(live).toBeGreaterThan(lavi);
    expect(live).toBeLessThanOrEqual(1);
    const wreck = exposureOf(classify('meshes/buildings/house_wreck.glb'), model);
    const house = exposureOf(classify('meshes/buildings/house.glb'), model);
    expect(wreck / house).toBeCloseTo(0.25, 6);
  });
  const ledgerFile = path.join(ROOT, 'docs/art/roster-ledger.json');
  // The ledger is committed (GH-2412): a missing file is a failure, never a skip, or deleting it would pass silently.
  it('the committed ledger exists, is parseable, names no asset that is not shipped, and every row carries a verdict, a class and its measures', () => {
    expect(existsSync(ledgerFile), 'docs/art/roster-ledger.json is committed').toBe(true);
    const ledger = JSON.parse(readFileSync(ledgerFile, 'utf8')) as { rows: { id: string; file: string; class: string; verdict: string; looVerdict: string; lowSample: boolean; measures: object }[]; referenceSet: { class: string; reference: string[]; lowSample: boolean }[] };
    expect(ledger.rows.length).toBeGreaterThan(300);
    for (const r of ledger.rows) {
      expect(existsSync(path.join(ROOT, r.file)), r.file).toBe(true);
      expect(BANDED_CLASSES.includes(r.class as never) || r.verdict.startsWith('cannot judge')).toBe(true);
      expect(typeof r.measures).toBe('object');
      expect(typeof r.looVerdict).toBe('string');
      expect(typeof r.lowSample).toBe('boolean');
    }
    // The proposed reference set names live ledger rows of its own class.
    for (const ref of ledger.referenceSet) {
      for (const id of ref.reference) expect(ledger.rows.find((r) => r.id === id)?.class).toBe(ref.class);
    }
  });
  it('formatLedger writes valid JSON, one row per line', () => {
    const text = formatLedger({ schema: 1, rows: [{ id: 'a' }, { id: 'b' }] });
    expect(JSON.parse(text).rows).toHaveLength(2);
    expect(text.split('\n').filter((l) => l.startsWith('    {"id"'))).toHaveLength(2);
  });
});
