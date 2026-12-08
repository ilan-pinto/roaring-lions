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
  /** Mean ln(top luminance / underside luminance) over like-coloured bins, weighted by texels: 0 = no light left in the texture. */
  tell: number;
  /** Pearson correlation of luminance with the surface normal's y over every covered texel. */
  corr: number;
  /** Colour bins that held both up-facing and down-facing texels. */
  bins: number;
}

const TOP_NY = 0.6;
const UNDER_NY = -0.2;
const MIN_BIN_TEXELS = 300;

/**
 * "Light painted into the texture": a bake with the sun left in is brighter where the surface faces the sky than where it faces the ground, on
 * the SAME colour. The texels are binned by hue and saturation (like-coloured), and each bin that has both up-facing (ny >= 0.6) and down-facing
 * (ny <= -0.2) texels contributes ln(top / under). A de-lit, flat albedo scores near 0; a bake with ambient occlusion and a key light scores high.
 */
export function bakedLight(r: Raster): BakedLight | null {
  if (r.coveredCount === 0) return null;
  const NB = 12 * 3;
  const sumTop = new Float64Array(NB), nTop = new Float64Array(NB), sumUnder = new Float64Array(NB), nUnder = new Float64Array(NB);
  const d = r.img.data;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, n = 0;
  for (let i = 0; i < r.covered.length; i++) {
    if (!r.covered[i]) continue;
    const o = i * 4;
    const ny = r.ny[i] / 127;
    const lin = lumaLinear(SRGB_TO_LINEAR[d[o]], SRGB_TO_LINEAR[d[o + 1]], SRGB_TO_LINEAR[d[o + 2]]);
    sx += ny; sy += lin; sxx += ny * ny; syy += lin * lin; sxy += ny * lin; n++;
    const { s, h, v } = hsv8(d[o], d[o + 1], d[o + 2]);
    if (v < 0.08 || v > 0.97) continue;
    const bin = Math.min(11, Math.floor(h * 12)) * 3 + (s < 0.15 ? 0 : s < 0.4 ? 1 : 2);
    if (ny >= TOP_NY) { sumTop[bin] += lin; nTop[bin]++; }
    else if (ny <= UNDER_NY) { sumUnder[bin] += lin; nUnder[bin]++; }
  }
  let acc = 0, wsum = 0, bins = 0;
  for (let b = 0; b < NB; b++) {
    if (nTop[b] < MIN_BIN_TEXELS || nUnder[b] < MIN_BIN_TEXELS) continue;
    const top = sumTop[b] / nTop[b], under = sumUnder[b] / nUnder[b];
    if (top <= 1e-5 || under <= 1e-5) continue;
    const wgt = Math.min(nTop[b], nUnder[b]);
    acc += Math.log(top / under) * wgt;
    wsum += wgt;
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
