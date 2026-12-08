// GH-2083: the headless measurements. Every function takes plain arrays and returns numbers, so a test can hand it a constructed input and watch the
// band reject it. Nothing here reads a GPU, a canvas or the network. Conventions: colour statistics are in LINEAR space for value (the lighting
// maths works there) and in sRGB (gamma) space for saturation and detail (the perceptual axes); `null` means "cannot judge from these inputs".
import { SRGB_TO_LINEAR, hsv8, lumaGamma8, lumaLinear, type Image } from './pixels';
import type { Surface } from './read-glb';

/** The base-colour texture painted by the live surfaces that use it: which texels the mesh actually samples, and the way each faces. */
export interface Raster {
  img: Image;
  /** 1 where a live triangle's UV covers the texel. */
  covered: Uint8Array;
  /** The world normal's y component of the covering triangle, quantised to -127..127 (+1 = faces the sky). */
  ny: Int8Array;
  coveredCount: number;
}

/** Fill the UV triangles of `surfaces` into a raster (a later triangle overwrites an earlier one where islands overlap). */
export function rasterize(img: Image, surfaces: readonly Surface[]): Raster {
  const { w, h } = img;
  const covered = new Uint8Array(w * h);
  const ny = new Int8Array(w * h);
  for (const s of surfaces) {
    if (!s.uv) continue;
    for (let k = 0; k + 2 < s.idx.length; k += 3) {
      const i0 = s.idx[k], i1 = s.idx[k + 1], i2 = s.idx[k + 2];
      const x0 = s.uv[i0 * 2] * w, y0 = s.uv[i0 * 2 + 1] * h;
      const x1 = s.uv[i1 * 2] * w, y1 = s.uv[i1 * 2 + 1] * h;
      const x2 = s.uv[i2 * 2] * w, y2 = s.uv[i2 * 2 + 1] * h;
      const den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
      if (Math.abs(den) < 1e-9) continue;
      const n0 = s.nrm[i0 * 3 + 1], n1 = s.nrm[i1 * 3 + 1], n2 = s.nrm[i2 * 3 + 1];
      const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
      const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1, x2)));
      const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
      const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1, y2)));
      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          const px = x + 0.5, py = y + 0.5;
          const a = ((y1 - y2) * (px - x2) + (x2 - x1) * (py - y2)) / den;
          const b = ((y2 - y0) * (px - x2) + (x0 - x2) * (py - y2)) / den;
          const c = 1 - a - b;
          if (a < -0.02 || b < -0.02 || c < -0.02) continue;
          const o = y * w + x;
          covered[o] = 1;
          ny[o] = Math.max(-127, Math.min(127, Math.round((a * n0 + b * n1 + c * n2) * 127)));
        }
      }
    }
  }
  let n = 0;
  for (let i = 0; i < covered.length; i++) n += covered[i];
  return { img, covered, ny, coveredCount: n };
}

// -- texel density -----------------------------------------------------------------------------------------------------------------------------

/** Texture pixels per metre of surface: sqrt(sum of UV area in texels / sum of world area in m^2). null with no UV area. */
export function texelDensity(surfaces: readonly Surface[], w: number, h: number): number | null {
  let uvPx = 0;
  let world = 0;
  for (const s of surfaces) {
    if (!s.uv) continue;
    for (let k = 0; k + 2 < s.idx.length; k += 3) {
      const a = s.idx[k], b = s.idx[k + 1], c = s.idx[k + 2];
      uvPx += Math.abs((s.uv[b * 2] - s.uv[a * 2]) * (s.uv[c * 2 + 1] - s.uv[a * 2 + 1]) - (s.uv[c * 2] - s.uv[a * 2]) * (s.uv[b * 2 + 1] - s.uv[a * 2 + 1])) * 0.5 * w * h;
      world += triArea(s.pos, a, b, c);
    }
  }
  return world > 1e-9 && uvPx > 0 ? Math.sqrt(uvPx / world) : null;
}

function triArea(pos: Float32Array, a: number, b: number, c: number): number {
  const ux = pos[b * 3] - pos[a * 3], uy = pos[b * 3 + 1] - pos[a * 3 + 1], uz = pos[b * 3 + 2] - pos[a * 3 + 2];
  const vx = pos[c * 3] - pos[a * 3], vy = pos[c * 3 + 1] - pos[a * 3 + 1], vz = pos[c * 3 + 2] - pos[a * 3 + 2];
  return 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
}

// -- albedo value and saturation ---------------------------------------------------------------------------------------------------------------

export interface AlbedoStats {
  /** Mean linear luminance of the covered texels. */
  meanLuma: number;
  /** 5th and 95th percentile linear luminance: the spread. */
  p05Luma: number;
  p95Luma: number;
  /** Share of covered texels with linear luminance under 0.02 (near black) and over 0.8 (near white). */
  nearBlack: number;
  nearWhite: number;
  /** HSV saturation (sRGB), mean and 95th percentile, over texels bright enough to have a hue. */
  meanSat: number;
  p95Sat: number;
}

export function albedoStats(r: Raster): AlbedoStats | null {
  if (r.coveredCount === 0) return null;
  const lumaHist = new Float64Array(256);
  const satHist = new Float64Array(256);
  const d = r.img.data;
  let sumLuma = 0, nBlack = 0, nWhite = 0, sumSat = 0, nSat = 0;
  for (let i = 0; i < r.covered.length; i++) {
    if (!r.covered[i]) continue;
    const o = i * 4;
    const lin = lumaLinear(SRGB_TO_LINEAR[d[o]], SRGB_TO_LINEAR[d[o + 1]], SRGB_TO_LINEAR[d[o + 2]]);
    sumLuma += lin;
    if (lin < 0.02) nBlack++;
    if (lin > 0.8) nWhite++;
    lumaHist[Math.min(255, Math.floor(lin * 256))]++;
    const { s, v } = hsv8(d[o], d[o + 1], d[o + 2]);
    if (v > 0.1) {
      sumSat += s;
      nSat++;
      satHist[Math.min(255, Math.floor(s * 256))]++;
    }
  }
  const pct = (hist: Float64Array, n: number, q: number): number => {
    let acc = 0;
    for (let b = 0; b < 256; b++) {
      acc += hist[b];
      if (acc >= q * n) return (b + 0.5) / 256;
    }
    return 1;
  };
  const n = r.coveredCount;
  return {
    meanLuma: sumLuma / n,
    p05Luma: pct(lumaHist, n, 0.05),
    p95Luma: pct(lumaHist, n, 0.95),
    nearBlack: nBlack / n,
    nearWhite: nWhite / n,
    meanSat: nSat ? sumSat / nSat : 0,
    p95Sat: nSat ? pct(satHist, nSat, 0.95) : 0,
  };
}

// -- baked light -------------------------------------------------------------------------------------------------------------------------------

export interface BakedLight {
  /**
   * The slope of ln(luminance) on the surface normal's y, over like-coloured bins, weighted by texels: 0 = the texture does not know which way
   * the surface faces (a de-lit albedo). A sun left in is brighter facing the sky, so the slope is positive (0.75 and above on a copy lit from
   * above); light from below reads negative.
   */
  tell: number;
  /** Pearson correlation of luminance with the surface normal's y over every covered texel. */
  corr: number;
  /** Colour bins the slope was fitted in. */
  bins: number;
}

const MIN_BIN_TEXELS = 600;
/** A bin whose texels all face one way has no slope to read. */
const MIN_NY_VARIANCE = 0.02;

/**
 * "Light painted into the texture": a bake with the sun left in is brighter where the surface faces the sky than where it faces the ground, on
 * the SAME colour. The covered texels are binned by hue and saturation (like-coloured), and within each bin ln(luminance) is regressed on the
 * normal's y; the bins' slopes are averaged by texel count. A de-lit albedo scores near 0.
 *
 * This replaced a comparison of the top-facing texels (ny >= 0.6) with the underside (ny <= -0.2). On a building that comparison read
 * negative for no reason: 17 to 26% of a Meshy building's area faces down (floor slab, the inside of the roof) and only 23 to 64% of the whole
 * surface is exposed to the outside, so the "underside" population is another surface, not the lit roof's shadowed twin. The slope uses every
 * texel, so no thin population decides it. (Normals and UV winding agree on all of them: no mismatch.)
 */
export function bakedLight(r: Raster): BakedLight | null {
  if (r.coveredCount === 0) return null;
  const NB = 12 * 3;
  const S = new Float64Array(NB * 5); // per bin: n, sum ny, sum ln, sum ny^2, sum ny*ln
  const d = r.img.data;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, n = 0;
  for (let i = 0; i < r.covered.length; i++) {
    if (!r.covered[i]) continue;
    const o = i * 4;
    const ny = r.ny[i] / 127;
    const lin = lumaLinear(SRGB_TO_LINEAR[d[o]], SRGB_TO_LINEAR[d[o + 1]], SRGB_TO_LINEAR[d[o + 2]]);
    sx += ny; sy += lin; sxx += ny * ny; syy += lin * lin; sxy += ny * lin; n++;
    const { s, h, v } = hsv8(d[o], d[o + 1], d[o + 2]);
    if (v < 0.08 || v > 0.97 || lin <= 1e-5) continue;
    const b = (Math.min(11, Math.floor(h * 12)) * 3 + (s < 0.15 ? 0 : s < 0.4 ? 1 : 2)) * 5;
    const y = Math.log(lin);
    S[b]++; S[b + 1] += ny; S[b + 2] += y; S[b + 3] += ny * ny; S[b + 4] += ny * y;
  }
  let acc = 0, wsum = 0, bins = 0;
  for (let b = 0; b < NB; b++) {
    const cnt = S[b * 5];
    if (cnt < MIN_BIN_TEXELS) continue;
    const mx = S[b * 5 + 1] / cnt, my = S[b * 5 + 2] / cnt;
    const vx = S[b * 5 + 3] / cnt - mx * mx;
    if (vx < MIN_NY_VARIANCE) continue;
    acc += ((S[b * 5 + 4] / cnt - mx * my) / vx) * cnt;
    wsum += cnt;
    bins++;
  }
  const vx = sxx / n - (sx / n) ** 2, vy = syy / n - (sy / n) ** 2;
  const corr = vx > 1e-9 && vy > 1e-12 ? (sxy / n - (sx / n) * (sy / n)) / Math.sqrt(vx * vy) : 0;
  return wsum > 0 ? { tell: acc / wsum, corr, bins } : { tell: Number.NaN, corr, bins: 0 };
}

// -- detail frequency --------------------------------------------------------------------------------------------------------------------------

export interface DetailStats {
  /** RMS of (luma - 3x3 mean) over covered interior texels, sRGB luma 0..1: how much fine detail per texel. */
  hf: number;
  /** Share of interior texels whose central-difference gradient exceeds 0.03 per texel: how many edges. */
  edge: number;
  /** Standard deviation of luma over covered texels. */
  contrast: number;
}

export function detailStats(r: Raster): DetailStats | null {
  const { w, h } = r.img;
  const d = r.img.data;
  const L = new Float32Array(w * h);
  for (let i = 0; i < L.length; i++) L[i] = lumaGamma8(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
  let sumHf2 = 0, nEdge = 0, nInt = 0, sum = 0, sum2 = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!r.covered[i]) continue;
      sum += L[i]; sum2 += L[i] * L[i];
      if (!(r.covered[i - 1] && r.covered[i + 1] && r.covered[i - w] && r.covered[i + w] && r.covered[i - w - 1] && r.covered[i - w + 1] && r.covered[i + w - 1] && r.covered[i + w + 1])) continue;
      const mean3 = (L[i - w - 1] + L[i - w] + L[i - w + 1] + L[i - 1] + L[i] + L[i + 1] + L[i + w - 1] + L[i + w] + L[i + w + 1]) / 9;
      const hf = L[i] - mean3;
      sumHf2 += hf * hf;
      const gx = (L[i + 1] - L[i - 1]) * 0.5, gy = (L[i + w] - L[i - w]) * 0.5;
      if (Math.hypot(gx, gy) > 0.03) nEdge++;
      nInt++;
    }
  }
  if (nInt < 100) return null;
  const n = r.coveredCount;
  const mean = sum / n;
  return { hf: Math.sqrt(sumHf2 / nInt), edge: nEdge / nInt, contrast: Math.sqrt(Math.max(0, sum2 / n - mean * mean)) };
}

// -- generator tells ---------------------------------------------------------------------------------------------------------------------------

/**
 * Mirroring artefact: the Pearson correlation of the texture's luma with its own horizontal flip, over texels covered on both sides. A genuine
 * bake of an asymmetric object reads low; a half pasted twice reads near 1. null with under 5% overlap (nothing to compare).
 */
export function mirrorTell(r: Raster): number | null {
  const { w, h } = r.img;
  const d = r.img.data;
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w >> 1; x += 2) {
      const i = y * w + x, j = y * w + (w - 1 - x);
      if (!r.covered[i] || !r.covered[j]) continue;
      const a = lumaGamma8(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]), b = lumaGamma8(d[j * 4], d[j * 4 + 1], d[j * 4 + 2]);
      n++; sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b;
    }
  }
  if (n < r.coveredCount * 0.05 / 4) return null;
  const va = saa / n - (sa / n) ** 2, vb = sbb / n - (sb / n) ** 2;
  return va > 1e-9 && vb > 1e-9 ? (sab / n - (sa / n) * (sb / n)) / Math.sqrt(va * vb) : null;
}

export interface EdgeStats {
  /** Share of internal edges (two faces) whose faces differ by more than 40 degrees: faceted where a reference is smooth. */
  hardEdge: number;
  /** Texture seams: edges between two faces that meet smoothly in the mesh but not in UV space. */
  seamEdges: number;
  /** Mean sRGB colour distance (0..1) across those seams, sampled at the edge midpoint from each side: a visible step. */
  seamStep: number | null;
  internalEdges: number;
}

/** Weld by position, build the edge -> faces map, and measure hard edges and (given a texture) the colour step across UV seams. */
export function edgeStats(surfaces: readonly Surface[], img: Image | null): EdgeStats {
  const weld = new Map<string, number>();
  const key = (x: number, y: number, z: number): string => `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
  interface Face { n: [number, number, number]; s: Surface; i: [number, number, number] }
  const edges = new Map<number, Face[]>();
  const wid = (s: Surface, i: number): number => {
    const k = key(s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2]);
    let v = weld.get(k);
    if (v === undefined) { v = weld.size; weld.set(k, v); }
    return v;
  };
  for (const s of surfaces) {
    const ids = new Map<number, number>();
    const w = (i: number): number => { let v = ids.get(i); if (v === undefined) { v = wid(s, i); ids.set(i, v); } return v; };
    for (let k = 0; k + 2 < s.idx.length; k += 3) {
      const a = s.idx[k], b = s.idx[k + 1], c = s.idx[k + 2];
      const ux = s.pos[b * 3] - s.pos[a * 3], uy = s.pos[b * 3 + 1] - s.pos[a * 3 + 1], uz = s.pos[b * 3 + 2] - s.pos[a * 3 + 2];
      const vx = s.pos[c * 3] - s.pos[a * 3], vy = s.pos[c * 3 + 1] - s.pos[a * 3 + 1], vz = s.pos[c * 3 + 2] - s.pos[a * 3 + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz);
      if (l < 1e-12) continue;
      nx /= l; ny /= l; nz /= l;
      const face: Face = { n: [nx, ny, nz], s, i: [a, b, c] };
      const wa = w(a), wb = w(b), wc = w(c);
      for (const [p, q] of [[wa, wb], [wb, wc], [wc, wa]] as const) {
        const e = Math.min(p, q) * 4194304 + Math.max(p, q);
        const list = edges.get(e);
        if (list) list.push(face); else edges.set(e, [face]);
      }
    }
  }
  let internal = 0, hard = 0, seams = 0, stepSum = 0, stepN = 0;
  const pairs: [[number, number], [number, number], [number, number], [number, number]][] = [];
  const COS40 = Math.cos((40 * Math.PI) / 180);
  for (const [e, faces] of edges) {
    if (faces.length !== 2) continue;
    internal++;
    const [f, g] = faces;
    const dot = f.n[0] * g.n[0] + f.n[1] * g.n[1] + f.n[2] * g.n[2];
    if (dot < COS40) { hard++; continue; }
    if (!img || !f.s.uv || !g.s.uv || (f.s !== g.s && f.s.texture !== g.s.texture)) continue;
    // The shared edge's two welded endpoints, found again in each face's own vertices to read each face's UV there.
    const p = Math.floor(e / 4194304), q = e % 4194304;
    const uvAt = (face: Face, which: number): [number, number] | null => {
      for (const vi of face.i) {
        if (weldOf(face.s, vi) === which) return [face.s.uv![vi * 2], face.s.uv![vi * 2 + 1]];
      }
      return null;
    };
    const fp = uvAt(f, p), fq = uvAt(f, q), gp = uvAt(g, p), gq = uvAt(g, q);
    if (!fp || !fq || !gp || !gq) continue;
    const same = Math.hypot(fp[0] - gp[0], fp[1] - gp[1]) < 2e-4 && Math.hypot(fq[0] - gq[0], fq[1] - gq[1]) < 2e-4;
    if (same) continue;
    seams++;
    pairs.push([fp, fq, gp, gq]);
  }
  // The colour step across a sample of the seams (every k-th, so a large mesh costs the same as a small one; a mesh with few seams is read whole).
  if (img && pairs.length) {
    const stride = Math.max(1, Math.floor(pairs.length / 3000));
    const sample = (u: number, v: number): [number, number, number] => {
      const x = Math.max(0, Math.min(img.w - 1, Math.floor(u * img.w))), y = Math.max(0, Math.min(img.h - 1, Math.floor(v * img.h)));
      const o = (y * img.w + x) * 4;
      return [img.data[o], img.data[o + 1], img.data[o + 2]];
    };
    for (let k = 0; k < pairs.length; k += stride) {
      const [fp, fq, gp, gq] = pairs[k];
      const c1 = sample((fp[0] + fq[0]) / 2, (fp[1] + fq[1]) / 2), c2 = sample((gp[0] + gq[0]) / 2, (gp[1] + gq[1]) / 2);
      stepSum += Math.hypot(c1[0] - c2[0], c1[1] - c2[1], c1[2] - c2[2]) / (255 * Math.sqrt(3));
      stepN++;
    }
  }
  function weldOf(s: Surface, i: number): number {
    return weld.get(key(s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2])) ?? -1;
  }
  return { hardEdge: internal ? hard / internal : 0, seamEdges: seams, seamStep: stepN ? stepSum / stepN : null, internalEdges: internal };
}

// -- geometry register and scale ---------------------------------------------------------------------------------------------------------------

export interface GeometryStats {
  tris: number;
  /** Surface area, m^2. */
  area: number;
  /** World bounding box, metres. */
  size: [number, number, number];
  /** max(x, z) extent in tiles (1 tile = MESH_UNITS_PER_TILE = 3 m). */
  footprintTiles: number;
  trisPerM2: number;
}

export function geometryStats(surfaces: readonly Surface[], unitsPerTile: number): GeometryStats | null {
  if (!surfaces.length) return null;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  let tris = 0, area = 0;
  for (const s of surfaces) {
    tris += s.tris;
    for (let i = 0; i < s.pos.length; i += 3) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], s.pos[i + a]); hi[a] = Math.max(hi[a], s.pos[i + a]); }
    for (let k = 0; k + 2 < s.idx.length; k += 3) area += triArea(s.pos, s.idx[k], s.idx[k + 1], s.idx[k + 2]);
  }
  const size: [number, number, number] = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
  return { tris, area, size, footprintTiles: Math.max(size[0], size[2]) / unitsPerTile, trisPerM2: area > 1e-9 ? tris / area : 0 };
}

// -- the team mark, measured -------------------------------------------------------------------------------------------------------------------

/** The boxes `material.extras.rl_team_mark` declares (mesh-local frame), as the fragment shader tests them (units/team-mask.ts). */
export interface MarkBoxes {
  roof: { x: [number, number]; y: [number, number]; z_half: number; min_ny: number };
  band: { x: [number, number]; y: [number, number]; min_nz: number };
}

export interface MarkMeasure {
  /** The share of the triangle AREA of every live mesh that the mark covers (hull-role meshes only carry it). */
  triangle: number;
  /** The same share weighted by UV area: the share of the bake's texels, the basis the Lavi and the carriers declare. */
  texel: number;
}

/**
 * The share of the surface the team mark paints, measured from the geometry and the mark's own boxes rather than read from the number the mark
 * pass wrote: a triangle is marked when its LOCAL centroid and mean local normal fall in the roof box (ny >= min_ny) or the flank band
 * (|nz| >= min_nz), on a mesh whose `rl_role` is `hull`, which is the test the fragment shader runs (and `tools/vehicles/lavi_mark.py`'s
 * `triangle_fraction`). Kit parts (pinned to one texel, no UV area) add to the triangle basis and not to the texel one.
 */
export function teamMarkFraction(surfaces: readonly Surface[], mark: MarkBoxes, size = 1024): MarkMeasure | null {
  const roof = mark.roof, band = mark.band;
  const covers = (px: number, py: number, pz: number, ny: number, nz: number): boolean =>
    (px >= roof.x[0] && px <= roof.x[1] && Math.abs(pz) <= roof.z_half && py >= roof.y[0] && py <= roof.y[1] && ny >= roof.min_ny) ||
    (px >= band.x[0] && px <= band.x[1] && py >= band.y[0] && py <= band.y[1] && Math.abs(nz) >= band.min_nz);
  // -- the triangle basis: centroid and mean vertex normal, area-weighted (the mark pass's `triangle_fraction`) --
  let tTot = 0, tHit = 0;
  for (const s of surfaces) {
    const P = s.localPos ?? s.pos, N = s.localNrm ?? null;
    for (let k = 0; k + 2 < s.idx.length; k += 3) {
      const a = s.idx[k], b = s.idx[k + 1], c = s.idx[k + 2];
      const area = triArea(s.pos, a, b, c);
      tTot += area;
      if (s.role !== 'hull') continue;
      const [nx, ny, nz] = meanNormal(P, N, a, b, c);
      const px = (P[a * 3] + P[b * 3] + P[c * 3]) / 3, py = (P[a * 3 + 1] + P[b * 3 + 1] + P[c * 3 + 1]) / 3, pz = (P[a * 3 + 2] + P[b * 3 + 2] + P[c * 3 + 2]) / 3;
      void nx;
      if (covers(px, py, pz, ny, nz)) tHit += area;
    }
  }
  // -- the texel basis: every texel whose centre lies in a UV triangle, with its interpolated position and normal, weighted by the surface area
  //    one texel stands for (the mark pass's `measure`: a later triangle wins an overlap; a part UV-pinned to one texel has no texel area) --
  const owner = new Int32Array(size * size).fill(-1);
  const visit = (emit: (s: Surface, a: number, b: number, c: number, x: number, y: number, l1: number, l2: number, l3: number, tg: number) => void, pass: number): void => {
    let tg = 0;
    for (const s of surfaces) {
      if (!s.uv) { tg += s.idx.length / 3; continue; }
      const uv = s.uv;
      for (let k = 0; k + 2 < s.idx.length; k += 3, tg++) {
        const a = s.idx[k], b = s.idx[k + 1], c = s.idx[k + 2];
        const ax = uv[a * 2] * size, ay = uv[a * 2 + 1] * size, bx = uv[b * 2] * size, by = uv[b * 2 + 1] * size, cx = uv[c * 2] * size, cy = uv[c * 2 + 1] * size;
        const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
        if (Math.abs(d) < 1e-12) continue;
        const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx) - 0.5)), x1 = Math.min(size - 1, Math.ceil(Math.max(ax, bx, cx) - 0.5));
        const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy) - 0.5)), y1 = Math.min(size - 1, Math.ceil(Math.max(ay, by, cy) - 0.5));
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const gx = x + 0.5, gy = y + 0.5;
            const l1 = ((by - cy) * (gx - cx) + (cx - bx) * (gy - cy)) / d;
            const l2 = ((cy - ay) * (gx - cx) + (ax - cx) * (gy - cy)) / d;
            const l3 = 1 - l1 - l2;
            if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
            if (pass === 0) owner[y * size + x] = tg;
            else if (owner[y * size + x] === tg) emit(s, a, b, c, x, y, l1, l2, l3, tg);
          }
        }
      }
    }
  };
  visit(() => undefined, 0);
  // the surface area one texel of a triangle stands for: |Pu x Pv| / size^2
  const texelArea = (s: Surface, a: number, b: number, c: number): number => {
    const uv = s.uv as Float32Array;
    const e1x = s.pos[b * 3] - s.pos[a * 3], e1y = s.pos[b * 3 + 1] - s.pos[a * 3 + 1], e1z = s.pos[b * 3 + 2] - s.pos[a * 3 + 2];
    const e2x = s.pos[c * 3] - s.pos[a * 3], e2y = s.pos[c * 3 + 1] - s.pos[a * 3 + 1], e2z = s.pos[c * 3 + 2] - s.pos[a * 3 + 2];
    const d1u = uv[b * 2] - uv[a * 2], d1v = uv[b * 2 + 1] - uv[a * 2 + 1], d2u = uv[c * 2] - uv[a * 2], d2v = uv[c * 2 + 1] - uv[a * 2 + 1];
    let det = d1u * d2v - d2u * d1v;
    if (Math.abs(det) < 1e-14) det = 1;
    const pux = (e1x * d2v - e2x * d1v) / det, puy = (e1y * d2v - e2y * d1v) / det, puz = (e1z * d2v - e2z * d1v) / det;
    const pvx = (e2x * d1u - e1x * d2u) / det, pvy = (e2y * d1u - e1y * d2u) / det, pvz = (e2z * d1u - e1z * d2u) / det;
    return Math.hypot(puy * pvz - puz * pvy, puz * pvx - pux * pvz, pux * pvy - puy * pvx) / (size * size);
  };
  let uTot = 0, uHit = 0;
  visit((s, a, b, c, _x, _y, l1, l2, l3) => {
    const w = texelArea(s, a, b, c);
    uTot += w;
    if (s.role !== 'hull') return;
    const P = s.localPos ?? s.pos, N = s.localNrm ?? null;
    const px = l1 * P[a * 3] + l2 * P[b * 3] + l3 * P[c * 3], py = l1 * P[a * 3 + 1] + l2 * P[b * 3 + 1] + l3 * P[c * 3 + 1], pz = l1 * P[a * 3 + 2] + l2 * P[b * 3 + 2] + l3 * P[c * 3 + 2];
    let ny: number, nz: number;
    if (N) {
      const nx = l1 * N[a * 3] + l2 * N[b * 3] + l3 * N[c * 3];
      ny = l1 * N[a * 3 + 1] + l2 * N[b * 3 + 1] + l3 * N[c * 3 + 1];
      nz = l1 * N[a * 3 + 2] + l2 * N[b * 3 + 2] + l3 * N[c * 3 + 2];
      const l = Math.hypot(nx, ny, nz) || 1;
      ny /= l; nz /= l;
    } else {
      const m = meanNormal(P, null, a, b, c);
      ny = m[1]; nz = m[2];
    }
    if (covers(px, py, pz, ny, nz)) uHit += w;
  }, 1);
  return tTot > 1e-9 ? { triangle: tHit / tTot, texel: uTot > 1e-12 ? uHit / uTot : 0 } : null;
}

/** The unit mean normal of a triangle: its vertex normals summed, or its face normal when the mesh has none. */
function meanNormal(P: Float32Array | number[], N: Float32Array | number[] | null, a: number, b: number, c: number): [number, number, number] {
  let nx: number, ny: number, nz: number;
  if (N) {
    nx = N[a * 3] + N[b * 3] + N[c * 3]; ny = N[a * 3 + 1] + N[b * 3 + 1] + N[c * 3 + 1]; nz = N[a * 3 + 2] + N[b * 3 + 2] + N[c * 3 + 2];
  } else {
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
    nx = uy * vz - uz * vy; ny = uz * vx - ux * vz; nz = ux * vy - uy * vx;
  }
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

/** The median of an ascending-sorted list: the middle one, or the mean of the two middle ones. */
export function medianOf(sorted: readonly number[]): number {
  const n = sorted.length;
  return n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
}

// -- figure height -----------------------------------------------------------------------------------------------------------------------------

/**
 * The height of each figure in an infantry mesh, in metres. A team mesh merges its figures into one mesh per role; a skin that names its joints
 * `f<N>_...` says which figure each vertex follows (only `inf_squad` does today), so each figure is measured on its own. A mesh with no such
 * joints is one figure, and its bounding box is that figure's height.
 */
export function figureHeights(surfaces: readonly Surface[]): number[] {
  const lo = new Map<number, number>(), hi = new Map<number, number>();
  for (const s of surfaces) {
    for (let i = 0; i < s.pos.length / 3; i++) {
      const f = s.figure ? s.figure[i] : -2;
      if (f === -1) continue;
      const y = s.pos[i * 3 + 1];
      lo.set(f, Math.min(lo.get(f) ?? Infinity, y));
      hi.set(f, Math.max(hi.get(f) ?? -Infinity, y));
    }
  }
  const ids = [...lo.keys()];
  // Surfaces with and without figure ids in one file: the unnumbered vertices (-2) are folded into the whole only when no figure is numbered.
  const numbered = ids.filter((i) => i >= 0);
  const use = numbered.length ? numbered : ids;
  return use.map((i) => (hi.get(i) as number) - (lo.get(i) as number)).sort((a, b) => a - b);
}
