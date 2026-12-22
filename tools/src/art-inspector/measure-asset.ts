// GH-2083: everything the inspector can measure about one asset, headless. A GLB gives geometry, a texture, the pipeline's own stored numbers
// (`rl_bake_luma`, `rl_team_mark`) and the runtime surface table; a bare image gives colour, detail and mirror only.
import { SURFACE_PARAMS, surfaceClassOf } from '../../../packages/render/src/three/units/unit-surface';
import type { MeshFaction } from '../../../packages/render/src/three/units/mesh-role';
import { readFileSync } from 'node:fs';
import { albedoStats, bakedLight, detailStats, edgeStats, figureHeights, geometryStats, medianOf, mirrorTell, rasterize, teamMarkFraction, texelDensity, type MarkBoxes, type Raster } from './measure';
import { MARK_REQUIRED, NOT_STANDING_ADULT, type ArtClass } from './classify';
import { paletteColour } from './palette';
import { decodeImage } from './pixels';
import { MESH_UNITS_PER_TILE, readGlb } from './read-glb';

/** Every number a check reads. `null` = not applicable or not measurable (the reason is the check's `applies`). */
export interface Measures {
  kind: 'glb' | 'image';
  source: 'meshy_bake' | 'blender_code' | 'mixed' | 'image';
  family: 'baked' | 'flat' | 'mixed' | 'image';
  trisLive: number | null;
  trisAll: number | null;
  /** The share of live triangles that carry a Meshy bake (the `family` check's value). */
  texturedShare: number | null;
  /** The vehicle must carry a team mark (MARK_REQUIRED). */
  markRequired: boolean;
  figures: number;
  trisPerFigure: number | null;
  trisPerM2: number | null;
  hardEdge: number | null;
  sizeM: [number, number, number] | null;
  footprintTiles: number | null;
  heightM: number | null;
  textureCount: number;
  textureSize: string | null;
  textureBytes: number | null;
  uvCoverage: number | null;
  texelDensity: number | null;
  albedoLuma: number | null;
  albedoP05: number | null;
  albedoP95: number | null;
  nearBlack: number | null;
  nearWhite: number | null;
  satMean: number | null;
  satP95: number | null;
  bakeTell: number | null;
  bakeCorr: number | null;
  bakeLumaStored: number | null;
  detailHf: number | null;
  detailEdge: number | null;
  contrast: number | null;
  mirror: number | null;
  seamStep: number | null;
  seamEdges: number | null;
  teamMark: boolean;
  /** The mark's share of the surface, MEASURED from its boxes and the geometry, on the basis the mark declares (`texel` unless it says `triangle`). */
  teamFraction: number | null;
  /** The same share on the other bases, and the number the mark pass wrote into the file (read, never judged). */
  teamFractionTriangle: number | null;
  teamFractionTexel: number | null;
  teamFractionStored: number | null;
  teamFractionBasis: 'texel' | 'triangle' | null;
  runtimeRoughness: number | null;
  runtimeMetalness: number | null;
  /** The highest metalness any live surface is authored with, before the runtime's environment cap (the metal-roughness map's mean, or the role table's). */
  authoredMetalness: number | null;
  /** Where the albedo numbers came from: the bake's texels, the palette the runtime colours flat parts from, or both (area-weighted). */
  albedoSource: 'bake' | 'palette' | 'both' | null;
  /** The share of the surface area whose palette colour could not be resolved (a role the runtime does not know). */
  paletteUnresolved: number | null;
  /** Height of one figure, metres: the median over the figures of a team (a single figure's bounding box when the skin names none). */
  figureHeightM: number | null;
  figuresMeasured: number;
  copyright: string | null;
}

const EMPTY: Measures = {
  kind: 'glb', source: 'blender_code', family: 'flat', trisLive: null, trisAll: null, texturedShare: null, markRequired: false, figures: 0, trisPerFigure: null, trisPerM2: null, hardEdge: null,
  sizeM: null, footprintTiles: null, heightM: null, textureCount: 0, textureSize: null, textureBytes: null, uvCoverage: null, texelDensity: null,
  albedoLuma: null, albedoP05: null, albedoP95: null, nearBlack: null, nearWhite: null, satMean: null, satP95: null, bakeTell: null, bakeCorr: null,
  bakeLumaStored: null, detailHf: null, detailEdge: null, contrast: null, mirror: null, seamStep: null, seamEdges: null, teamMark: false, teamFraction: null,
  teamFractionTriangle: null, teamFractionTexel: null, teamFractionStored: null, teamFractionBasis: null,
  runtimeRoughness: null, runtimeMetalness: null, authoredMetalness: null, albedoSource: null, paletteUnresolved: null, figureHeightM: null, figuresMeasured: 0, copyright: null,
};

function surfaceArea(s: { idx: Uint32Array; pos: Float32Array }): number {
  let area = 0;
  for (let k = 0; k + 2 < s.idx.length; k += 3) {
    const a = s.idx[k], b = s.idx[k + 1], c = s.idx[k + 2];
    const ux = s.pos[b * 3] - s.pos[a * 3], uy = s.pos[b * 3 + 1] - s.pos[a * 3 + 1], uz = s.pos[b * 3 + 2] - s.pos[a * 3 + 2];
    const vx = s.pos[c * 3] - s.pos[a * 3], vy = s.pos[c * 3 + 1] - s.pos[a * 3 + 1], vz = s.pos[c * 3 + 2] - s.pos[a * 3 + 2];
    area += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  }
  return area;
}

/** Statistics of one raster, folded into a covered-texel-weighted mean (tells take the worst texture). */
function fold(rasters: { r: Raster; density: number | null; seam: number | null; seamEdges: number }[]): Partial<Measures> {
  let wsum = 0;
  const acc: Record<string, number> = {};
  const add = (k: string, v: number | null | undefined, w: number): void => {
    if (v === null || v === undefined || Number.isNaN(v)) return;
    acc[k] = (acc[k] ?? 0) + v * w;
    acc[`${k}#w`] = (acc[`${k}#w`] ?? 0) + w;
  };
  let bakeTell: number | null = null, mirror: number | null = null, seam: number | null = null, seamEdges = 0, bakeCorr: number | null = null;
  let covered = 0, total = 0;
  for (const { r, density, seam: sm, seamEdges: se } of rasters) {
    const w = r.coveredCount;
    wsum += w;
    covered += r.coveredCount;
    total += r.img.w * r.img.h;
    const a = albedoStats(r), d = detailStats(r), b = bakedLight(r), m = mirrorTell(r);
    add('density', density, w);
    if (a) { add('luma', a.meanLuma, w); add('p05', a.p05Luma, w); add('p95', a.p95Luma, w); add('nb', a.nearBlack, w); add('nw', a.nearWhite, w); add('sm', a.meanSat, w); add('sp', a.p95Sat, w); }
    if (d) { add('hf', d.hf, w); add('edge', d.edge, w); add('contrast', d.contrast, w); }
    if (b && !Number.isNaN(b.tell) && (bakeTell === null || Math.abs(b.tell) > Math.abs(bakeTell))) { bakeTell = b.tell; }
    if (b && (bakeCorr === null || Math.abs(b.corr) > Math.abs(bakeCorr))) bakeCorr = b.corr;
    if (m !== null && (mirror === null || m > mirror)) mirror = m;
    if (sm !== null && (seam === null || sm > seam)) seam = sm;
    seamEdges += se;
  }
  const mean = (k: string): number | null => (acc[`${k}#w`] ? acc[k] / acc[`${k}#w`] : null);
  void wsum;
  return {
    texelDensity: mean('density'), albedoLuma: mean('luma'), albedoP05: mean('p05'), albedoP95: mean('p95'), nearBlack: mean('nb'), nearWhite: mean('nw'),
    satMean: mean('sm'), satP95: mean('sp'), detailHf: mean('hf'), detailEdge: mean('edge'), contrast: mean('contrast'), bakeTell, bakeCorr, mirror,
    seamStep: seam, seamEdges, uvCoverage: total ? covered / total : null,
  };
}

/** What the palette side of a measurement needs to know about the asset: its class, its base name, and (for a team) its side. */
export interface MeasureContext {
  cls: ArtClass;
  /** The file's base name, e.g. `mbt_lavi`. */
  name: string;
  faction?: MeshFaction;
}

export async function measureGlb(file: string, ctx?: MeasureContext): Promise<Measures> {
  const g = await readGlb(file);
  const live = g.surfaces.filter((s) => s.live);
  const geo = geometryStats(live, MESH_UNITS_PER_TILE);
  const edges = edgeStats(live, null);
  const texturedLive = live.filter((s) => s.texture !== null);
  const texturedTris = texturedLive.reduce((a, s) => a + s.tris, 0);
  const liveTris = live.reduce((a, s) => a + s.tris, 0);
  const family: Measures['family'] = texturedLive.length === 0 ? 'flat' : texturedTris === liveTris ? 'baked' : 'mixed';
  const m: Measures = {
    ...EMPTY,
    kind: 'glb',
    source: family === 'flat' ? 'blender_code' : family === 'baked' ? 'meshy_bake' : 'mixed',
    family,
    texturedShare: liveTris ? texturedTris / liveTris : null,
    markRequired: ctx ? MARK_REQUIRED.has(ctx.name) : false,
    trisLive: geo?.tris ?? null,
    trisAll: g.trianglesAll,
    figures: g.figures,
    trisPerFigure: g.figures > 0 && geo ? geo.tris / g.figures : null,
    trisPerM2: geo?.trisPerM2 ?? null,
    hardEdge: edges.internalEdges ? edges.hardEdge : null,
    sizeM: geo?.size ?? null,
    footprintTiles: geo?.footprintTiles ?? null,
    heightM: geo ? geo.size[1] : null,
    textureCount: g.textures.length,
    textureSize: g.textures.map((t) => `${t.image.w}x${t.image.h}`).join('+') || null,
    textureBytes: g.textures.reduce((a, t) => a + t.bytes, 0) || null,
    copyright: g.copyright,
  };
  // The pipeline's own stored numbers, read from the material extras it wrote.
  for (const s of texturedLive) {
    const ex = s.materialExtras;
    if (!ex) continue;
    if (typeof ex.rl_bake_luma === 'number') m.bakeLumaStored = ex.rl_bake_luma;
    const mark = ex.rl_team_mark as (MarkBoxes & { team_fraction?: number; team_fraction_basis?: 'texel' | 'triangle' }) | undefined;
    if (mark && !m.teamMark) {
      m.teamMark = true;
      m.teamFractionStored = mark.team_fraction ?? null;
      m.teamFractionBasis = mark.team_fraction_basis ?? 'texel';
      const meas = teamMarkFraction(live, mark);
      if (meas) {
        m.teamFractionTriangle = meas.triangle;
        m.teamFractionTexel = meas.texel;
        m.teamFraction = m.teamFractionBasis === 'triangle' ? meas.triangle : meas.texel;
      }
    }
  }
  // Roughness and metalness. The runtime draws each node by its role's table row (the GLB's own factors are the glTF default 1/1, overridden);
  // `runtimeMetalness` is that table, area-weighted. `authoredMetalness` is what the asset ASKS for before the environment cap lifts or clamps it:
  // the role table's row for a metal class, the metal-roughness map's own mean for any other (a map is kept for them), and the highest over the
  // live surfaces, because one surface authored too metal draws near-black in a scene with an environment, whatever the rest do.
  let ra = 0, rr = 0, rm = 0, authored: number | null = null;
  for (const s of live) {
    const cls = s.role ? surfaceClassOf(s.role) : null;
    const area = surfaceArea(s);
    if (cls) {
      const p = SURFACE_PARAMS[cls];
      ra += area; rr += area * p.roughness; rm += area * p.metalness;
    }
    const table = cls ? SURFACE_PARAMS[cls].metalness : 0;
    const surfaceAuthored = table > 0 ? table : (s.mrMetalnessMean ?? 0);
    if (area > 1e-6) authored = Math.max(authored ?? 0, surfaceAuthored);
  }
  if (ra > 0) { m.runtimeRoughness = rr / ra; m.runtimeMetalness = rm / ra; }
  m.authoredMetalness = authored;
  // Figure height: per figure, not the team's bounding box.
  if (ctx?.cls === 'infantry' && !NOT_STANDING_ADULT.has(ctx.name)) {
    const hs = figureHeights(live);
    if (hs.length) {
      m.figuresMeasured = hs.length;
      m.figureHeightM = medianOf(hs);
    }
  }
  // The textures.
  const byTexture = new Map<number, typeof texturedLive>();
  for (const s of texturedLive) {
    const list = byTexture.get(s.texture as number) ?? [];
    list.push(s);
    byTexture.set(s.texture as number, list);
  }
  const rasters: Parameters<typeof fold>[0] = [];
  for (const [ti, surf] of byTexture) {
    const img = g.textures[ti].image;
    const r = rasterize(img, surf);
    const es = edgeStats(surf, img);
    rasters.push({ r, density: texelDensity(surf, img.w, img.h), seam: es.seamStep, seamEdges: es.seamEdges });
  }
  if (rasters.length) Object.assign(m, fold(rasters));
  // The palette parts: a flat part has no texture, and the runtime colours it from its role's ramp. Merge those into the albedo numbers by area.
  if (ctx) {
    const texArea = texturedLive.reduce((a, x) => a + surfaceArea(x), 0);
    const flat = live.filter((x) => x.texture === null);
    let flatArea = 0, unresolved = 0, lumaSum = 0, blackArea = 0, whiteArea = 0;
    const sats: { sat: number; w: number }[] = [];
    for (const x of flat) {
      const area = surfaceArea(x);
      const c = paletteColour(ctx.cls, ctx.name, x.role, { faction: ctx.faction });
      if (!c) { unresolved += area; continue; }
      flatArea += area; lumaSum += c.luma * area;
      if (c.luma < 0.02) blackArea += area;
      if (c.luma > 0.8) whiteArea += area;
      sats.push({ sat: c.sat, w: area });
    }
    const total = texArea + flatArea;
    m.paletteUnresolved = flat.length ? unresolved / Math.max(1e-9, texArea + flatArea + unresolved) : null;
    if (flatArea > 0) {
      sats.sort((p, q) => p.sat - q.sat);
      let acc = 0, p95 = sats[sats.length - 1].sat;
      for (const e of sats) { acc += e.w; if (acc >= 0.95 * flatArea) { p95 = e.sat; break; } }
      const mix = (baked: number | null, pal: number): number => (baked === null || texArea <= 0 ? pal : (baked * texArea + pal * flatArea) / total);
      m.albedoLuma = mix(m.albedoLuma, lumaSum / flatArea);
      m.nearBlack = mix(m.nearBlack, blackArea / flatArea);
      m.nearWhite = mix(m.nearWhite, whiteArea / flatArea);
      m.satP95 = m.satP95 === null || texArea <= 0 ? p95 : Math.max(m.satP95, p95);
      m.albedoSource = texArea > 0 && m.textureCount > 0 ? 'both' : 'palette';
    } else if (m.albedoLuma !== null) m.albedoSource = 'bake';
  } else if (m.albedoLuma !== null) m.albedoSource = 'bake';
  return m;
}

/** A bare image (a ground tile, a portrait, a plate): every pixel is covered. */
export function measureImageFile(file: string): Measures {
  const bytes = readFileSync(file);
  const mime = file.endsWith('.png') ? 'image/png' : 'image/jpeg';
  const img = decodeImage(new Uint8Array(bytes), mime);
  // A PNG with an alpha channel: texels under 8% alpha are background, not covered.
  const covered = new Uint8Array(img.w * img.h);
  let n = 0;
  for (let i = 0; i < covered.length; i++) { if (img.data[i * 4 + 3] >= 20) { covered[i] = 1; n++; } }
  const r: Raster = { img, covered, ny: new Int8Array(img.w * img.h), coveredCount: n };
  const m: Measures = { ...EMPTY, kind: 'image', source: 'image', family: 'image', textureCount: 1, textureSize: `${img.w}x${img.h}`, textureBytes: bytes.length, uvCoverage: n / covered.length };
  Object.assign(m, fold([{ r, density: null, seam: null, seamEdges: 0 }]));
  m.bakeTell = null; m.bakeCorr = null; m.seamStep = null; m.seamEdges = null;
  return m;
}
