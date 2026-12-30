// GH-2007: the ground-normal ripple probe (report-only instrument, with the pure pieces the test holds).
//
// RL Old Mac, GH-2007: at dawn and dusk a diagonal elevation staircase lights as a row of round dark dimples, one per step, because the
// ground's analytic vertex normal over-reads the staircase (Catmull-Rom through tile centres draws a bump per step). The cause is named;
// this reads the SIZE of it, so the fix has a number and the number has a falsification.
//
//   pnpm exec tsx tools/src/ground_normal_ripple.ts [mapId ...]      (the default is wadi_tarfan milh_flats qarn_hadid)
//
// Two readings, both on the game's own dawn and dusk sun (`sunDirectionFor`):
//   1. CONTOUR: along a diagonal staircase contour, the high-pass of N.L (against its own +-3 tile average) and the count of alternations,
//      read from the vertices `buildGround` really emits (what the GPU interpolates), not from a function standing in for them.
//   2. MAP: over every open smooth tile at a quarter-tile lattice, the high-pass energy (the scallops) against the low-pass energy (the
//      real bands, the ridge faces and wadi banks), for the drawn normal and for the unsmoothed one (`smoothNormal`, the old shade).
//      A fix that kills the ripple by flattening the bands shows here as a band that is no longer there.
import { applyTerrain, parseMap, type MapJson } from '@lions/data';
import { Sim } from '../../packages/sim/src/sim';
import { buildGround, buildGroundTiled } from '../../packages/render/src/three/terrain/ground';
import { smoothLightNormal, smoothNormal, terrainSurfaceFrom, type TerrainSurface } from '../../packages/render/src/three/terrain/surface';
import { TIME_OF_DAY_PRESETS, sunDirectionFor } from '../../packages/render/src/three/time-of-day';
import type { TerrainInput } from '../../packages/render/src/three/terrain/types';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../is-main.mjs';

export type Vec3 = readonly [number, number, number];

/** The colours of the ground mesh the probe builds. The NORMALS, which are what it reads, do not depend on any of them (`ground.test.ts`'s own literal). */
const PROBE_TONES = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'] as [string, string, string],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone' as const, groveFamily: 'desert_tree' as const,
  haze: '#E0B87A',
};
export const SUNS: Readonly<Record<'dawn' | 'dusk', Vec3>> = {
  dawn: sunDirectionFor(TIME_OF_DAY_PRESETS.dawn),
  dusk: sunDirectionFor(TIME_OF_DAY_PRESETS.dusk),
};

/** The sun-facing term of a unit normal. */
export const litOf = (n: Vec3, sun: Vec3): number => n[0] * sun[0] + n[1] * sun[1] + n[2] * sun[2];

export interface Ripple {
  /** RMS of N.L minus its own average over +-`windowTiles` along the path. */
  readonly hpRms: number;
  /** Local extrema of that high-pass beyond +-`EXTREMUM_MIN`: the dimples and ridges, counted. */
  readonly extrema: number;
  /** Peak to peak of the low-pass: the band the contour really carries. */
  readonly bandP2p: number;
}
export const EXTREMUM_MIN = 0.01;

/** The ripple of a sequence of `lit` values at increasing `t` (tiles along the path). Pure. */
export function rippleOf(samples: readonly { t: number; lit: number }[], windowTiles = 3): Ripple {
  const s = [...samples].sort((a, b) => a.t - b.t);
  const hp: number[] = [];
  const lp: number[] = [];
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < s.length; i++) {
    while (s[lo].t < s[i].t - windowTiles) lo++;
    while (hi < s.length && s[hi].t <= s[i].t + windowTiles) hi++;
    let sum = 0;
    for (let k = lo; k < hi; k++) sum += s[k].lit;
    const mean = sum / (hi - lo);
    lp.push(mean);
    hp.push(s[i].lit - mean);
  }
  let extrema = 0;
  for (let i = 1; i < hp.length - 1; i++) {
    if ((hp[i] > hp[i - 1] && hp[i] >= hp[i + 1] && hp[i] > EXTREMUM_MIN) || (hp[i] < hp[i - 1] && hp[i] <= hp[i + 1] && hp[i] < -EXTREMUM_MIN)) extrema++;
  }
  return {
    hpRms: Math.sqrt(hp.reduce((a, v) => a + v * v, 0) / Math.max(1, hp.length)),
    extrema,
    bandP2p: Math.max(...lp) - Math.min(...lp),
  };
}

/** A map as the renderer sees it: the sim's own `blocked` and `elevation`, the ground builder's input and the surface. */
export function groundOf(id: string, dataDir = join(fileURLToPath(new URL('../..', import.meta.url)), 'data', 'maps')): { input: TerrainInput; surface: TerrainSurface; sim: Sim; tones: Parameters<typeof buildGround>[1]; background: string } {
  const json = JSON.parse(readFileSync(join(dataDir, `${id}.json`), 'utf8')) as MapJson;
  const map = parseMap(json);
  const sim = new Sim({ seed: 1, width: map.width, height: map.height, capacity: 4 });
  applyTerrain(map, sim);
  const input: TerrainInput = { width: map.width, height: map.height, decor: map.decor, elevation: sim.elevation, blocked: sim.blocked, cover: sim.cover };
  return { input, surface: terrainSurfaceFrom(sim.elevation, sim.blocked, map.width, map.height), sim, tones: PROBE_TONES, background: '#14150F' };
}

/** The staircase contour of a map's `from | to` boundary through rows `y0..y1`: for each row the first open column (scanning from the left) at level
 *  `<= to`, as the sample points `(x, y + 0.5)`, and the least-squares line `x = a + b y` through them. */
export function staircaseLine(sim: Sim, width: number, y0: number, y1: number, to: number): { a: number; b: number; points: number } {
  const pts: [number, number][] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = 0; x < width; x++) {
      if (sim.blocked[y * width + x] === 0 && sim.elevation[y * width + x] <= to) {
        pts.push([x, y + 0.5]);
        break;
      }
    }
  }
  const n = pts.length;
  const sy = pts.reduce((a, p) => a + p[1], 0);
  const sx = pts.reduce((a, p) => a + p[0], 0);
  const syy = pts.reduce((a, p) => a + p[1] * p[1], 0);
  const sxy = pts.reduce((a, p) => a + p[0] * p[1], 0);
  const b = (n * sxy - sx * sy) / (n * syy - sy * sy);
  return { a: (sx - b * sy) / n, b, points: n };
}

/** The ripple along the line `x = a + b y` over rows `y0..y1`, from the DRAWN vertices of `buildGround`: every smooth-surface vertex within
 *  `halfWidth` tiles of the line (x measured across it), de-duplicated by position, binned by a quarter tile along `y`. */
export function contourRippleDrawn(
  input: TerrainInput,
  line: { a: number; b: number },
  y0: number,
  y1: number,
  sun: Vec3,
  tones: Parameters<typeof buildGround>[1],
  background: string,
  surface: TerrainSurface,
  halfWidth = 0.2
): Ripple {
  const mesh = buildGroundTiled(input, tones, background, surface).mesh;
  const normals = mesh.normals;
  if (!normals) throw new Error('the ground mesh carries no normals');
  const bins = new Map<number, { sum: number; n: number }>();
  const seen = new Set<string>();
  const norm = Math.hypot(1, line.b);
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const x = mesh.positions[i];
    const z = mesh.positions[i + 2];
    if (z < y0 + 1 || z > y1 - 1) continue;
    const across = (x - (line.a + line.b * z)) / norm;
    if (Math.abs(across) > halfWidth) continue;
    const nx = normals[i];
    const ny = normals[i + 1];
    const nz = normals[i + 2];
    if (nx === 0 && ny === 1 && nz === 0) continue; // a terrace top or a wall: carries the up normal by design
    const key = `${x.toFixed(4)},${z.toFixed(4)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const bin = Math.round(z * 4);
    const e = bins.get(bin) ?? { sum: 0, n: 0 };
    e.sum += litOf([nx, ny, nz], sun);
    e.n++;
    bins.set(bin, e);
  }
  const samples = [...bins.entries()].map(([bin, e]) => ({ t: bin / 4, lit: e.sum / e.n }));
  return rippleOf(samples);
}

export interface MapEnergy {
  /** RMS of the high-pass (the scallops). */
  readonly hp: number;
  /** RMS of the low-pass about its mean (the bands). */
  readonly band: number;
  readonly ratio: number;
}

/** High-pass against low-pass N.L energy over every open smooth tile of `surface`, at a quarter-tile lattice, for the normal `normalAt`. */
export function mapEnergy(surface: TerrainSurface, normalAt: (x: number, z: number) => Vec3, sun: Vec3, lowPassTiles = 3): MapEnergy {
  const step = 0.25;
  const W = Math.floor(surface.width / step);
  const H = Math.floor(surface.height / step);
  const lit = new Float32Array(W * H);
  const ok = new Uint8Array(W * H);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const x = (i + 0.5) * step;
      const z = (j + 0.5) * step;
      if (x < 1 || z < 1 || x >= surface.width - 1 || z >= surface.height - 1) continue;
      if (surface.terrace[Math.floor(z) * surface.width + Math.floor(x)] !== 0) continue;
      lit[j * W + i] = litOf(normalAt(x, z), sun);
      ok[j * W + i] = 1;
    }
  }
  const R = Math.round(lowPassTiles / step);
  const I = new Float64Array((W + 1) * (H + 1));
  const C = new Float64Array((W + 1) * (H + 1));
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const k = (j + 1) * (W + 1) + i + 1;
      const v = ok[j * W + i] ? lit[j * W + i] : 0;
      I[k] = v + I[k - 1] + I[k - (W + 1)] - I[k - (W + 2)];
      C[k] = ok[j * W + i] + C[k - 1] + C[k - (W + 1)] - C[k - (W + 2)];
    }
  }
  const box = (A: Float64Array, i: number, j: number): number => {
    const i0 = Math.max(0, i - R);
    const i1 = Math.min(W, i + R + 1);
    const j0 = Math.max(0, j - R);
    const j1 = Math.min(H, j + R + 1);
    return A[j1 * (W + 1) + i1] - A[j0 * (W + 1) + i1] - A[j1 * (W + 1) + i0] + A[j0 * (W + 1) + i0];
  };
  let cnt = 0;
  let mean = 0;
  for (let k = 0; k < W * H; k++) if (ok[k]) { mean += lit[k]; cnt++; }
  mean /= Math.max(1, cnt);
  let hp2 = 0;
  let band2 = 0;
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      if (!ok[j * W + i]) continue;
      const lp = box(I, i, j) / box(C, i, j);
      const h = lit[j * W + i] - lp;
      hp2 += h * h;
      band2 += (lp - mean) ** 2;
    }
  }
  const hp = Math.sqrt(hp2 / Math.max(1, cnt));
  const band = Math.sqrt(band2 / Math.max(1, cnt));
  return { hp, band, ratio: hp / band };
}

if (isMain(import.meta.url, process.argv[1])) {
  const ids = process.argv.slice(2).length > 0 ? process.argv.slice(2) : ['wadi_tarfan', 'milh_flats', 'qarn_hadid'];
  for (const id of ids) {
    const { surface, input, sim, tones, background } = groundOf(id);
    const line = id === 'wadi_tarfan' ? staircaseLine(sim, input.width, 10, 31, 2) : null;
    for (const [name, sun] of Object.entries(SUNS)) {
      if (line) {
        const now = contourRippleDrawn(input, line, 10, 31, sun, tones, background, surface);
        const old = contourRippleDrawn(input, line, 10, 31, sun, tones, background, { ...surface, lightField: surface.field });
        console.log(`${id.padEnd(14)} ${name}  contour (${line.points} rows, x = ${line.a.toFixed(2)} + ${line.b.toFixed(3)} y): unsmoothed hp ${old.hpRms.toFixed(4)} extrema ${old.extrema} band p2p ${old.bandP2p.toFixed(3)} | drawn hp ${now.hpRms.toFixed(4)} extrema ${now.extrema} band p2p ${now.bandP2p.toFixed(3)}`);
      }
      const old = mapEnergy(surface, (x, z) => smoothNormal(surface, x, z), sun);
      const now = mapEnergy(surface, (x, z) => smoothLightNormal(surface, x, z), sun);
      console.log(`${id.padEnd(14)} ${name}  map: unsmoothed hp ${old.hp.toFixed(4)} band ${old.band.toFixed(4)} ratio ${old.ratio.toFixed(2)} | drawn hp ${now.hp.toFixed(4)} band ${now.band.toFixed(4)} ratio ${now.ratio.toFixed(2)} (band kept ${((now.band / old.band) * 100).toFixed(0)}%)`);
    }
  }
}
