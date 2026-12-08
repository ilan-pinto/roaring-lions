// GH-2083: every check of the art inspector, shown rejecting a constructed failing input. The inputs are COPIES of a real shipped reference (the Lavi's
// bake), changed in exactly the way the check exists to catch, run through the same measure -> band -> judge path the audit uses; each test also runs the
// unmodified reference through the same path and expects it to PASS, so a check that rejects everything cannot hide behind a red assertion. The oracles are
// literals (the factors and the limits), not values read back from the code under test.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildBands, chooseReference, judgeEntry, type RosterEntry } from './bands';
import { bandFor, checkById, judge, type CheckDef } from './checks';
import { BANDED_CLASSES, classify, exposureOf, type ExposureModel } from './classify';
import { formatLedger, listAssets } from './audit';
import { albedoStats, bakedLight, detailStats, edgeStats, geometryStats, mirrorTell, rasterize, texelDensity, type Raster } from './measure';
import { measureGlb, type Measures } from './measure-asset';
import { downsample, hsv8, type Image } from './pixels';
import { MESH_UNITS_PER_TILE, readGlb, type GlbRead, type Surface } from './read-glb';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const REF_FILE = path.join(ROOT, 'assets/meshes/vehicles/mbt_lavi.glb');

let glb: GlbRead;
let surf: Surface[];
let raster: Raster;
let refM: Measures;

beforeAll(async () => {
  glb = await readGlb(REF_FILE);
  surf = glb.surfaces.filter((s) => s.live && s.texture !== null);
  raster = rasterize(glb.textures[0].image, surf);
  refM = await measureGlb(REF_FILE);
}, 120_000);

/** Judge `value` of `check` against the band the reference's own value defines. */
function verdict(check: string, value: number | null, ref: number | null): { inBand: boolean; d: number } {
  const c: CheckDef = checkById(check);
  const band = bandFor(c, ref);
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
    expect(verdict('bake_tell', b?.tell ?? null, b?.tell ?? null).inBand).toBe(true);
  });
  it('measured literals on the shipped bake: 2048 px, about 137 px/m, a de-lit bake, a team mark of about 2%', () => {
    expect(raster.img.w).toBe(2048);
    expect(refM.texelDensity).toBeGreaterThan(120);
    expect(refM.texelDensity).toBeLessThan(155);
    expect(Math.abs(refM.bakeTell ?? 9)).toBeLessThan(0.08);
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
  it('REJECTS a bake with the sun left in: the same texels, brighter where the surface faces the sky', () => {
    const base = bakedLight(raster)!;
    const lit = bakedLight(remap((r, g, b, ny) => {
      const k = 1 + 0.9 * ny;
      return [r * k, g * k, b * k];
    }))!;
    expect(lit.tell).toBeGreaterThan(base.tell + 0.5);
    expect(verdict('bake_tell', lit.tell, base.tell).inBand).toBe(false);
    expect(verdict('bake_tell', base.tell, base.tell).inBand).toBe(true);
  });
  it('REJECTS a bake lit from below as readily (the sign is no loophole)', () => {
    const base = bakedLight(raster)!;
    const under = bakedLight(remap((r, g, b, ny) => {
      const k = 1 - 0.5 * ny;
      return [r * k, g * k, b * k];
    }))!;
    expect(under.tell).toBeLessThan(base.tell - 0.3);
    expect(verdict('bake_tell', under.tell, base.tell).inBand).toBe(false);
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
    expect(base as number).toBeLessThan(0.5);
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
    expect(verdict('figure_height', 1.7 * 1.3, 1.7).inBand).toBe(false);
    expect(verdict('figure_height', 1.7 * 1.1, 1.7).inBand).toBe(true);
  });
});

describe('team colour, surface response and family', () => {
  it('REJECTS a hull whose team mark is ten times too large, and a textured hull with no mark at all', () => {
    expect(refM.teamFraction).not.toBeNull();
    const ref = refM.teamFraction as number;
    expect(verdict('team_fraction', ref * 10, ref).inBand).toBe(false);
    expect(verdict('team_fraction', 0, ref).inBand).toBe(false);
    expect(verdict('team_fraction', ref, ref).inBand).toBe(true);
  });
  it('REJECTS a metal over the renderer\'s cap of 0.7, and passes the shipped 0.45 gunmetal', () => {
    expect(verdict('runtime_metalness', 0.9, null).inBand).toBe(false);
    expect(verdict('runtime_metalness', 0.45, null).inBand).toBe(true);
    expect(refM.runtimeMetalness).toBeLessThan(0.7);
  });
  it('REJECTS a flat palette asset beside a baked reference, and a baked one beside a flat reference', () => {
    expect(verdict('family', 0, 1).inBand).toBe(false);
    expect(verdict('family', 1, 0).inBand).toBe(false);
    expect(verdict('family', 1, 1).inBand).toBe(true);
    expect(verdict('family', 0.5, 1).inBand).toBe(true);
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
    const set = [entry('ref', {}), entry('near', { texelDensity: (refM.texelDensity as number) * 1.1 }), entry('far', { texelDensity: (refM.texelDensity as number) * 0.4, satP95: 0.99 }), entry('x', {})];
    const bands = buildBands(set);
    expect(bands.get('tracked_vehicle')?.reference).toHaveLength(1);
    const ref = bands.get('tracked_vehicle')!.reference[0];
    const refEntry = set.find((e) => e.id === ref)!;
    expect(judgeEntry(refEntry, bands).verdict).toBe('in register');
    const far = judgeEntry(set.find((e) => e.id === 'far')!, bands);
    expect(far.verdict).toBe('out of register');
    expect(far.results.filter((r) => !r.inBand).map((r) => r.check)).toContain('texel_density');
  });
  it('a class with no band table is "cannot judge", never "in register"', () => {
    const e: RosterEntry = { id: 'vfx/x', cls: 'vfx_mesh', variant: 'live', m: refM };
    expect(judgeEntry(e, buildBands([e])).verdict).toBe('cannot judge');
  });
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
  it.skipIf(!existsSync(ledgerFile))('the committed ledger is parseable, names no asset that is not shipped, and every row carries a verdict, a class and its measures', () => {
    const ledger = JSON.parse(readFileSync(ledgerFile, 'utf8')) as { rows: { id: string; file: string; class: string; verdict: string; measures: object }[]; referenceSet: { class: string; reference: string[] }[] };
    expect(ledger.rows.length).toBeGreaterThan(300);
    for (const r of ledger.rows) {
      expect(existsSync(path.join(ROOT, r.file)), r.file).toBe(true);
      expect(BANDED_CLASSES.includes(r.class as never) || r.verdict.startsWith('cannot judge')).toBe(true);
      expect(typeof r.measures).toBe('object');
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
