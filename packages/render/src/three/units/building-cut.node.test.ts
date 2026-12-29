/**
 * @vitest-environment jsdom
 *
 * GH-1225 slice 3 (decision L7) gates for `building-cut.node.ts`, the TSL twin of a building's holed and/or cut colour clone, and
 * for `building-cut-maths.ts`, the one fragment body it runs. The graph is compiled by three's own `GLSLNodeBuilder` and
 * `WGSLNodeBuilder` (no GPU) on REAL legacy clones (`BuildingCutMaterials`, `BuildingHoleMaterials`). The number oracle below is the
 * legacy GLSL transcribed with LITERALS, never imported from the code under test. Each spec's one-line mutation is in the commit.
 */
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { NUMBER_INT_OPS, NUMBER_OPS } from '../fog-ops';
import { MATERIAL_MATHS } from '../material-maths';
import { BUILDING_HOOK_SEGMENTS } from '../material-names';
import { adoptMaterials, createTwinCache, legacyTwinSlot, NULL_P3_SLOTS } from '../node-material-adoption';
import { censusUnported, PORTED_MATERIAL_KEYS } from '../backend/unported';
import { buildingFragmentOps, NUMBER_FLOW, type BuildingFragmentInput } from './building-cut-maths';
import {
  BuildingCutMaterials,
  createCutUniforms,
  CUT_MASK_TERM,
  CUT_PROGRAM_KEY,
  cutMaskHook,
  cutShaderHook,
  type CutUniforms,
} from './cut-material';
import { BuildingHoleMaterials, HOLES_MASK_TERM, HOLES_PROGRAM_KEY, holesShaderHook } from './holed-material';
import { maskHook } from './building-mask';
import { buildingSkin } from './building-skin';
import {
  BUILDING_BOUND_KEY,
  createNodeBuildingMaterial,
  CUT_SEGMENT,
  HOLES_SEGMENT,
  NODE_BUILDING_MATERIAL_NAME,
  type BuildingTwinBound,
} from './building-cut.node';

// ---------------------------------------------------------------------------------------------------------------------------------
// The oracle: the legacy GLSL (`CUT_PARS_GLSL`, `CUT_COLOUR_GLSL`, `HOLES_PARS_GLSL`, `HOLES_COLOUR_GLSL`) on numbers, every constant a
// LITERAL read off that text and `building-holes.ts`: 8 volumes, the 0.06 t section, the 0.25 t rim cells; 6 holes, depth 0.6, 4 octaves
// from 4 cells, cracks at 2.6 deg and alpha 0.9, the 0.03 t lip, the soot at 0.8, the spall at 0.85, the pit, course and side rows (GH-1947);
// the photographs' shapes (GH-1947, explosion-physics 7.6.1): the shard 7 x 0.55-1.65 stretched to 1.8, 24 teeth of 0.3, stepped from
// 0.12 t on a wall and slid 0.065 a course; the bay 5 x 0.8-1.8; the jamb chips 0.04; the mesh 0.07 at 60%; the spall 6 x 0.55-1.25;
// the fan 0.25; the reach 2.4. RL Old Mac's review: the scar crater, cracks at 0.5 in 0.025 t dashes kept 60%, the sill rubble 0.06 t
// in 0.025 t chunks 55%, the bars 0.02 wide kept 45% as stubs 0.15-0.75 extents (at least 0.06 t) bent 4, the fan down a wall (+-0.6)
// reaching 2.5x at 0.9 (sqrt fall). GH-1971: the bars 0.024 wide, stubs 0.3-1.0 extents, hanging 0.8 (0.5-1 a bar) seen 1.2247 across
// (0.6124 / 0.5), 0.3 of their length on the camera's half, rust with a half-width core.
// ---------------------------------------------------------------------------------------------------------------------------------

type V3 = [number, number, number];

function glslHash(xi: number, yi: number): number {
  let h = (Math.imul(xi >>> 0, 374761393) + Math.imul(yi >>> 0, 668265263)) >>> 0;
  h = Math.imul((h ^ (h >>> 13)) >>> 0, 1274126177) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return (h >>> 8) / 16777216;
}

function glslNoise(theta: number, seed: number, salt: number): number {
  const t = theta / 6.283185307179586;
  const turn = t - Math.floor(t);
  let sum = 0;
  let norm = 0;
  let amp = 1;
  for (let o = 0; o < 4; o++) {
    const cells = 4 << o;
    const u = turn * cells;
    const i0 = Math.floor(u) % cells;
    const i1 = (i0 + 1) % cells;
    const fr = u - Math.floor(u);
    const s = fr * fr * (3 - 2 * fr);
    const a = glslHash(i0, seed * 128 + salt + o);
    const b = glslHash(i1, seed * 128 + salt + o);
    sum += amp * (a + (b - a) * s);
    norm += amp;
    amp *= 0.5;
  }
  return sum / norm;
}

interface OracleHoles {
  /** centre xyz + half-width */
  c: [number, number, number, number][];
  /** axis xyz + seed */
  a: [number, number, number, number][];
  /** half-height, shape id, soot, spall */
  s: [number, number, number, number][];
  /** crack count, crack reach, rebar, 0 */
  k: [number, number, number, number][];
  n: number;
  lip: V3;
  scar: V3;
  rebar: V3;
  halo: V3;
  crack: V3;
  interior: V3;
}
interface OracleCut {
  v: number[];
  n: number;
  cap: V3;
  interior: V3;
}

const fract = (v: number): number => v - Math.floor(v);

/** `rlHolePolyEdge`. */
function glslPolyEdge(theta: number, seed: number, saltR: number, saltTurn: number, n: number, rMin: number, rSpan: number): number {
  const start = glslHash(0, seed * 128 + saltTurn);
  const f = fract(theta / 6.283185307179586 - start) * n;
  const fl = Math.floor(f);
  const k0 = fl < n ? fl : fl - n;
  const nx = k0 + 1;
  const k1 = nx < n ? nx : 0;
  const r0 = rMin + rSpan * glslHash(Math.trunc(k0), seed * 128 + saltR);
  const r1 = rMin + rSpan * glslHash(Math.trunc(k1), seed * 128 + saltR);
  const d = 6.283185307179586 / n;
  const phi = (f - fl) * d;
  return (r0 * r1 * Math.sin(d)) / (r0 * Math.sin(phi) + r1 * Math.sin(d - phi));
}

/** `rlHoleTeeth`. */
function glslTeeth(theta: number, seed: number): number {
  const u = fract(theta / 6.283185307179586) * 24;
  const fl = Math.floor(u);
  const cell = fl < 24 ? fl : 0;
  return 1 - 0.3 * glslHash(Math.trunc(cell), seed * 128 + 37);
}

/** `rlHolePoly`: [inside, out]. */
function glslPoly(xx: number, yy: number, hw: number, hh: number, mu: number, mv: number, seed: number, n: number, rMin: number, rSpan: number): [number, number] {
  const u = (xx / hw) * mu;
  const v = (yy / hh) * mv;
  const rho = Math.hypot(u, v);
  const tv = Math.atan2(v, u);
  const r = glslPolyEdge(tv, seed, 32, 33, n, rMin, rSpan) * glslTeeth(tv, seed);
  return [rho < r ? 1 : 0, (rho - r) * (Math.hypot(xx, yy) / Math.max(rho, 0.000001))];
}

/** `rlHoleApply`, then `HOLES_COLOUR_GLSL`: null where it discards. The GLSL's text, statement for statement, on numbers. */
/** The east wall's face normal: every grid point but the roof walk below lies on a face turned along the holes' +x axis. */
const EAST: V3 = [1, 0, 0];
/** Toward the camera (`VIEW_DIRECTION`: 45 deg azimuth, 30 deg elevation), a literal. */
const VIEW: V3 = [0.6123724356957946, 0.5, 0.6123724356957946];

function glslHoles(p: V3, h: OracleHoles, n: V3 = EAST): { tint: [number, number, number, number] } | null {
  let tint: [number, number, number, number] = [0, 0, 0, 0];
  const mix3 = (x: V3, y: V3, t: number): V3 => [x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t];
  for (let i = 0; i < 6; i++) {
    if (i >= h.n) break;
    const c = h.c[i];
    const hw = c[3];
    const a = h.a[i];
    const seed = Math.trunc(a[3] + 0.5);
    const hh = h.s[i][0];
    const shape = Math.trunc(h.s[i][1] + 0.5);
    const soot = h.s[i][2];
    const spall = h.s[i][3];
    const cracks = Math.trunc(h.k[i][0] + 0.5);
    const crackReach = h.k[i][1];
    const d = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    const ax = d[0] * a[0] + d[1] * a[1] + d[2] * a[2];
    const roof = Math.abs(a[1]) > 0.9;
    const deep = roof && ax <= -0.1 && ax > -3;
    if (Math.abs(ax) >= 0.6 && !deep) continue;
    const hlp = Math.abs(a[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    let t = [hlp[1] * a[2] - hlp[2] * a[1], hlp[2] * a[0] - hlp[0] * a[2], hlp[0] * a[1] - hlp[1] * a[0]];
    const tl = Math.hypot(t[0], t[1], t[2]);
    t = [t[0] / tl, t[1] / tl, t[2] / tl];
    const b = [a[1] * t[2] - a[2] * t[1], a[2] * t[0] - a[0] * t[2], a[0] * t[1] - a[1] * t[0]];
    const sl = deep ? ax / Math.max(VIEW[0] * a[0] + VIEW[1] * a[1] + VIEW[2] * a[2], 0.001) : 0;
    const dd = deep ? [d[0] - VIEW[0] * sl, d[1] - VIEW[1] * sl, d[2] - VIEW[2] * sl] : d;
    const x = dd[0] * t[0] + dd[1] * t[1] + dd[2] * t[2];
    const y = dd[0] * b[0] + dd[1] * b[1] + dd[2] * b[2];
    const ext = Math.max(hw, hh);
    const rhoT = Math.hypot(x, y);
    if (rhoT >= Math.max(Math.max(soot * (1.1 * (0.5 + 2)), spall), ext * (2.4 + crackReach))) continue;
    const th = Math.atan2(y, x);
    let gone = false;
    let od = 1000;
    let cutChipH = 0;
    let cutDx = 0;
    let cutDy = 0;
    if (shape === 1) {
      const se = Math.sqrt(1 + 0.8 * glslHash(1, seed * 128 + 33));
      const alongY = roof && glslHash(2, seed * 128 + 33) < 0.5;
      const mu = alongY ? se : 1 / se;
      const mv = alongY ? 1 / se : se;
      const stepped = !roof && 0.12 < hh;
      const j = Math.floor(y / 0.08);
      const yq = stepped ? (j + 0.5) * 0.08 : y;
      const jc = Math.trunc(Math.min(Math.max(j, -15), 15)) + 16;
      const slide = stepped ? (glslHash(jc, seed * 128 + 108) - 0.5) * 0.13 : 0;
      const pa = glslPoly(x + slide, yq, hw, hh, mu, mv, seed, 7, 0.55, 1.1);
      const pb = glslPoly(x, y, hw, hh, mu, mv, seed, 7, 0.55, 1.1);
      gone = pa[0] > 0.5;
      od = pb[1];
    } else if (shape === 4) {
      const pb = glslPoly(x, y, hw, hh, 1, 1, seed, 5, 0.8, 1.0);
      gone = pb[0] > 0.5;
      od = pb[1];
    } else if (shape === 3) {
      const j = Math.floor(y / 0.08);
      const jc = Math.trunc(Math.min(Math.max(j, -15), 15)) + 16;
      cutChipH = glslHash(jc, seed * 128 + (x < 0 ? 108 : 109));
      const hx = hw + (cutChipH - 0.5) * 0.08;
      const hy = hh + 0.01 * glslHash(y < 0 ? 0 : 1, seed * 128 + 101);
      cutDx = Math.abs(x) - hx;
      cutDy = Math.abs(y) - hy;
      gone = cutDx < 0 && cutDy < 0;
      od = Math.hypot(Math.max(cutDx, 0), Math.max(cutDy, 0));
    } else if (shape === 2) {
      const j = Math.floor(y / 0.08);
      const yc = (j + 0.5) * 0.08;
      const inRange = Math.abs(yc) < hh;
      const yn = yc / hh;
      const ell = hw * Math.sqrt(Math.max(1 - yn * yn, 0));
      const jc = Math.trunc(Math.min(Math.max(j, -15), 15)) + 16;
      const jit = (glslHash(jc, seed * 128 + 96) - 0.5) * 1.5;
      const wq = Math.max(0.065 * Math.floor(ell / 0.065 + 0.5 + jit), 0.065);
      gone = inRange && Math.abs(x) < wq;
      const dxe = inRange ? Math.abs(x) - wq : -1;
      const dye = Math.abs(y) - hh;
      od = Math.hypot(Math.max(dxe, 0), Math.max(dye, 0));
    }
    const inDist = Math.max(-od, 0);
    const sill = (Math.floor(-hh / 0.08 - 0.5) + 1) * 0.08;
    const ry = y - sill;
    const rcell = Math.trunc(Math.min(Math.max(Math.floor(x / 0.025), -31), 31)) + 32 + 64 * Math.trunc(Math.min(Math.max(Math.floor(ry / 0.025), 0), 7));
    const rubble = shape === 2 && gone && ry < 0.06 && glslHash(rcell, seed * 128 + 42) < 0.55;
    const rubbleDark = glslHash(rcell, seed * 128 + 43) < 0.5;
    const nearF = x * 1.2247448713915892 + y * 1.2247448713915892 > 0 ? 0.3 : 1;
    const sag = Math.max(inDist - 0.02, 0);
    const ixb = Math.floor(x / 0.07 + 0.5);
    const icx = Math.trunc(Math.min(Math.max(ixb, -30), 30)) + 32;
    const bendX = 4 * (glslHash(icx, seed * 128 + 46) - 0.5) * sag;
    const lenX = Math.max(ext * (0.3 + 0.7 * glslHash(icx, seed * 128 + 44)), 0.12) * nearF;
    const hangX = 0.9797958971132714 * (0.5 + 0.5 * glslHash(icx, seed * 128 + 49)) * ((sag * sag) / lenX);
    const dlX = Math.abs(x - bendX - hangX - ixb * 0.07);
    const keptX = glslHash(icx, seed * 128 + 40) < 0.45;
    const onX = dlX < 0.012 && keptX;
    const coreX = dlX < 0.006 && keptX;
    const iyb = Math.floor(y / 0.07 + 0.5);
    const icy = Math.trunc(Math.min(Math.max(iyb, -30), 30)) + 32;
    const bendY = 4 * (glslHash(icy, seed * 128 + 47) - 0.5) * sag;
    const lenY = Math.max(ext * (0.3 + 0.7 * glslHash(icy, seed * 128 + 45)), 0.12) * nearF;
    const hangY = 0.9797958971132714 * (0.5 + 0.5 * glslHash(icy, seed * 128 + 50)) * ((sag * sag) / lenY);
    const dlY = Math.abs(y - bendY - hangY - iyb * 0.07);
    const keptY = glslHash(icy, seed * 128 + 41) < 0.45;
    const onY = dlY < 0.012 && keptY;
    const coreY = dlY < 0.006 && keptY;
    const rebarOn = h.k[i][2] > 0.5;
    const stub = rebarOn && gone && ((onX && inDist < lenX) || (onY && inDist < lenY));
    const onFace = Math.abs(n[0] * a[0] + n[1] * a[1] + n[2] * a[2]) >= 0.5;
    if (gone && !stub && !rubble && !deep && (onFace || Math.abs(ax) < 0.1)) return null;
    if (deep) {
      if (gone) {
        const dcell = Math.trunc(Math.min(Math.max(Math.floor(x / 0.04), -31), 31)) + 32 + 64 * (Math.trunc(Math.min(Math.max(Math.floor(y / 0.04), -31), 31)) + 32);
        const light = glslHash(dcell, seed * 128 + 48) < 0.2;
        tint = [...(light ? mix3(h.crack, h.interior, 0.5) : h.crack), 1];
      }
      continue;
    }
    if (!onFace) continue;
    od = Math.max(od, 0);
    const spallEdge = spall * glslPolyEdge(th, seed, 34, 35, 6, 0.55, 0.7) * glslTeeth(th, seed);
    const rimU = Math.floor(fract(th / 6.283185307179586) * 32);
    const roofRim = 0.06 * (0.25 + 1.5 * glslHash(Math.trunc(rimU < 32 ? rimU : 0), seed * 128 + 16));
    const wallCut = shape === 3 && !roof;
    const headU = Math.min(Math.max(Math.floor(x / 0.065), -15), 15);
    const cutFresh = wallCut && od < 0.045 && ((cutDy < 0 && cutChipH > 0.8) || (y > 0 && cutDx < 0 && glslHash(Math.trunc(headU) + 16, seed * 128 + 110) < 0.2));
    const inSpall = cutFresh || (spall > 0 && (roof ? od < roofRim : rhoT < spallEdge));
    const bar = stub || (rebarOn && !gone && od < 0.06 && (onX || onY));
    let crackMark = 0;
    for (let k = 0; k < 6; k++) {
      if (k >= cracks || gone) break;
      const dash = glslHash(Math.trunc(Math.min(Math.max(Math.floor(od / 0.025), 0), 63)) + 64 * k, seed * 128 + 38) < 0.6;
      const lenH = glslHash(k, seed * 128 + 80);
      const reachLen = crackReach * ext;
      if (shape !== 2) {
        const ang = glslHash(k, seed * 128 + 64) * 6.283185307179586;
        const len = Math.max(reachLen * (0.5 + 0.5 * lenH), 0.0001);
        const s = od / len;
        const raw = Math.abs(th - ang);
        let dth = raw - 6.283185307179586 * Math.floor(raw / 6.283185307179586);
        if (dth > 3.141592653589793) dth = 6.283185307179586 - dth;
        if (dash && s <= 1 && dth < ((2.6 * Math.PI) / 180) * (1 - s)) crackMark = 1;
      } else {
        const sx = k % 2 === 0 ? 1 : -1;
        const sy = Math.trunc((k % 4) / 2) === 0 ? 1 : -1;
        const qx0 = (x - hw * sx) * sx;
        const qy0 = (y - hh * sy) * sy;
        const qx = k >= 4 ? qy0 : qx0;
        const qy = k >= 4 ? qx0 : qy0;
        const ls = Math.max(reachLen * 0.25 * (0.7 + 0.3 * lenH), 0.0001);
        const ls2 = ls * 2;
        const w = 0.012;
        const stair = (Math.abs(qy) < w && qx >= 0 && qx <= ls) || (Math.abs(qx - ls) < w && qy >= 0 && qy <= ls) || (Math.abs(qy - ls) < w && qx >= ls && qx <= ls2) || (Math.abs(qx - ls2) < w && qy >= ls && qy <= ls2);
        if (dash && stair) crackMark = 1;
      }
    }
    let pitMark = 0;
    if (shape === 0) {
      const pitN = 6 + Math.trunc(Math.floor(glslHash(0, seed * 128 + 102) * 5));
      for (let k = 0; k < 10; k++) {
        if (k >= pitN) break;
        const pa = glslHash(k, seed * 128 + 104) * 6.283185307179586;
        const pr = soot * 0.75 * Math.sqrt(glslHash(k, seed * 128 + 105));
        const size = soot * (0.12 + 0.13 * glslHash(k, seed * 128 + 106));
        if (Math.hypot(x - pr * Math.cos(pa), y - pr * Math.sin(pa)) < size) pitMark = 1;
      }
    }
    if (crackMark > 0.5 && tint[3] < 0.5) tint = [...h.crack, 0.5];
    if (pitMark > 0.5 && tint[3] < 0.9) tint = [...h.crack, 0.9];
    if (!gone && od < 0.03 && !wallCut) tint = [...h.lip, 1];
    if (shape !== 0 && !gone && inSpall && tint[3] < 0.85) tint = [...h.scar, 0.85];
    if (bar) tint = [...(coreX || coreY ? h.crack : h.rebar), 1];
    if (rubble) tint = [...(rubbleDark ? h.lip : h.scar), 1];
    const fanH = glslHash(0, seed * 128 + 36);
    const fanAt = roof ? fanH * 6.283185307179586 : -1.5707963267948966 + (fanH - 0.5) * 1.2;
    const fc = Math.max(Math.cos(th - fanAt), 0);
    const n1 = glslNoise(th, seed, 8);
    const n4 = glslNoise(th * 4, seed, 8);
    const reachS = soot * ((roof ? 0.7 : 0.5) + (roof ? 0.6 : 2) * fc);
    const edgeS = reachS * (0.45 + 0.35 * n1 + 0.2 * n4);
    const fall = 1 - Math.min(rhoT / Math.max(edgeS, 0.000001), 1);
    let sootA = rhoT < edgeS ? 1 * (0.75 + 0.25 * fall) : 0;
    let core = Math.min(fall * 2, 1);
    if (wallCut) {
      const cutLow = Math.min(Math.max(0.5 - y / (hh * 2), 0), 1);
      const rectX = Math.abs(x) - hw;
      const rectY = Math.abs(y) - hh;
      const rectOut = Math.hypot(Math.max(rectX, 0), Math.max(rectY, 0));
      const cutCorner = Math.max(1 - Math.abs(rectX) / hw, 0) * Math.max(1 - Math.abs(rectY) / hw, 0);
      const cutW = Math.min(Math.min(Math.max((n1 - 0.42) * 6, 0), 1) * (0.35 + 0.65 * cutLow) + 1 * cutCorner * n1, 1);
      const cutReach = soot * (0.4 + 0.6 * cutW) * Math.min(0.25 + 2.2 * n4 * n4, 1.4);
      const cutFade = 1 - Math.min(rectOut / Math.max(cutReach, 0.000001), 1);
      sootA = 0.75 * cutW * cutFade * Math.sqrt(cutFade);
      core = 0;
    }
    if (tint[3] < 0.5 && sootA > 0) tint = [...mix3(h.halo, h.crack, core), sootA];
  }
  return { tint };
}

/** `rlCutApply`: null where it discards, else the section flag. */
function glslCut(p: V3, c: OracleCut): { section: boolean } | null {
  let section = false;
  for (let i = 0; i < 8; i++) {
    if (i >= c.n) break;
    const a = c.v.slice(8 * i, 8 * i + 4);
    const b = c.v.slice(8 * i + 4, 8 * i + 8);
    const rho = Math.hypot(p[0] - a[0], p[2] - a[1]);
    if (rho >= a[2] + a[3]) continue;
    const yc = b[0] + b[2] * (glslHash(Math.floor(p[0] * 4), Math.floor(p[2] * 4)) * 2 - 1);
    const h = yc + (b[1] - yc) * Math.min(1, Math.max(0, (rho - a[2]) / a[3]));
    if (p[1] > h) return null;
    if (p[1] > h - 0.06) section = true;
  }
  return { section };
}

/** The whole legacy fragment of a clone holed and/or cut: main() runs `rlCutApply(); rlHoleApply();`, then at map_fragment the
 *  CUT splice and then the HOLES splice. Null where it discards. */
function glslFragment(p: V3, front: boolean, base: V3, cut: OracleCut | null, holes: OracleHoles | null, n: V3 = EAST): V3 | null {
  const c = cut === null ? { section: false } : glslCut(p, cut);
  const h = holes === null ? { tint: [0, 0, 0, 0] as [number, number, number, number] } : glslHoles(p, holes, n);
  if (c === null || h === null) return null;
  let rgb: V3 = [...base];
  if (cut !== null) {
    if (!front) rgb = [...cut.interior];
    else if (c.section) rgb = [...cut.cap];
  }
  if (holes !== null) {
    if (!front) rgb = [...holes.interior];
    else rgb = rgb.map((x, i) => x * (1 - h.tint[3]) + h.tint[i] * h.tint[3]) as V3;
  }
  return rgb;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Literal fixtures: one volume beside a 2 t house (the slice 1 spec's), a second written but past the count, and two holes in the
// house's east wall (x = 7), one through the corner of the cut.
// ---------------------------------------------------------------------------------------------------------------------------------

/** The same volume with the ragged top on (`j` 0.12 in slot 6): every height test above stays on `CUT`, whose `j` is 0. */
const CUT_RAGGED_J = 0.12;
const CUT: OracleCut = {
  v: [8, 6, 1.25, 0.5, 0.4, 2, 0, 0, /* past the count: */ 6, 6, 3, 0.5, 0, 2, 0, 0, ...new Array<number>(48).fill(0)],
  n: 1,
  cap: [0.9, 0.85, 0.8],
  interior: [0.1, 0.08, 0.07],
};
// Six holes on the east wall (x = 7, axis +x: the plane's x runs along -z and its y up), one of EVERY shape and a rebar cross, so the
// grid walks the opening, the lip, the cracks, the pits, the spall ring and the soot of each, overlapped where the soots meet.
const HOLES: OracleHoles = {
  c: [[7, 1.2, 5.5, 0.3], [7, 0.6, 6.4, 0.2], [7, 1.8, 6.5, 0.2], [7, 2.0, 5.0, 0.3], [7, 0.4, 5.2, 0.1], [7, 0.9, 6.9, 0.15]],
  a: [[1, 0, 0, 37], [1, 0, 0, 1201], [1, 0, 0, 77], [1, 0, 0, 2030], [1, 0, 0, 5], [1, 0, 0, 912]],
  s: [[0.3, 1, 0.55, 0.35], [0.3, 2, 0.6, 0], [0.25, 3, 0.4, 0], [0.2, 4, 0.45, 0], [0.1, 0, 0.35, 0], [0.15, 1, 0.4, 0.3]],
  k: [[4, 1.5, 0, 0], [6, 1.5, 0, 0], [2, 0.8, 0, 0], [3, 1, 0, 0], [0, 0, 0, 0], [5, 2, 1, 0]],
  n: 6,
  lip: [0.3, 0.28, 0.25],
  scar: [0.8, 0.75, 0.65],
  rebar: [0.6, 0.3, 0.18],
  halo: [0.05, 0.05, 0.06],
  crack: [0.02, 0.02, 0.02],
  interior: [0.12, 0.1, 0.1],
};
const BASE: V3 = [0.7, 0.62, 0.5];

const ops = (p: V3, front: boolean, cut: OracleCut | null, holes: OracleHoles | null, n: V3 = EAST) => {
  const f: BuildingFragmentInput<number> = { p, front: front ? 1 : 0, n, view: VIEW, base: BASE, cut, holes };
  return buildingFragmentOps(NUMBER_OPS, NUMBER_INT_OPS, NUMBER_FLOW, f);
};

/** One point of a dense walk against the oracle (`want` null: discarded), by the rules of `toBe` and `toBeCloseTo(_, 12)`, which are
 *  called only when they would fail: over a walk's tens of thousands of points the `expect` calls took more than half its time.
 *  Returns how many comparisons it made (keep, then one a colour channel), which each walk sums and pins: a walk over no points, or a
 *  twin that hands back no colour, would otherwise compare nothing and pass. */
function agrees(got: { readonly keep: number; readonly rgb: readonly number[] }, want: V3 | null, p: V3): number {
  const keep = want === null ? 0 : 1;
  if (!Object.is(got.keep, keep)) expect(got.keep, p.join(',')).toBe(keep);
  if (want === null) return 1;
  for (let i = 0; i < got.rgb.length; i++) if (!(Math.abs(got.rgb[i] - want[i]) < 5e-13)) expect(got.rgb[i], p.join(',')).toBeCloseTo(want[i], 12);
  return 1 + got.rgb.length;
}

/** Points over the east wall (x = 7, both holes' plane) and through the cut volume. */
function grid(): V3[] {
  const out: V3[] = [];
  for (let y = 0; y <= 2.2; y += 0.05) for (let z = 4.8; z <= 7.2; z += 0.05) out.push([7, y, z]);
  for (let y = 0; y <= 2.2; y += 0.1) for (let x = 6; x <= 8; x += 0.1) out.push([x, y, 6]);
  // Off the wall by up to the depth either side, and just past it.
  for (const dx of [-0.59, -0.3, 0.3, 0.59, 0.61]) for (let z = 5; z <= 6.8; z += 0.02) out.push([7 + dx, 1.2, z]);
  return out;
}

const CUT_RAGGED: OracleCut = { ...CUT, v: CUT.v.map((x, i) => (i === 6 ? CUT_RAGGED_J : x)) };

describe('G1: the fragment maths on numbers equals the legacy GLSL (literals)', { timeout: 60_000 }, () => {
  for (const [label, cut, holes] of [
    ['cut alone', CUT, null],
    ['holes alone', null, HOLES],
    ['holed AND cut', CUT, HOLES],
    ['ragged cut alone', CUT_RAGGED, null],
    ['ragged holed AND cut', CUT_RAGGED, HOLES],
  ] as const) {
    it(`${label}: the same fragments discard, and the kept ones take the same colour, front and back`, () => {
      let discarded = 0;
      let tinted = 0;
      for (const p of grid()) {
        for (const front of [true, false]) {
          const want = glslFragment(p, front, BASE, cut, holes);
          const got = ops(p, front, cut, holes);
          expect(got.keep, `keep at ${p.join(',')} front=${front}`).toBe(want === null ? 0 : 1);
          if (want === null) {
            discarded++;
            continue;
          }
          got.rgb.forEach((c, i) => expect(c, `rgb[${i}] at ${p.join(',')} front=${front}`).toBeCloseTo(want[i] as number, 12));
          if (front && (want[0] !== BASE[0] || want[1] !== BASE[1])) tinted++;
        }
      }
      // The grid really does reach the discard and the recolour (a vacuous oracle passes everything).
      expect(discarded).toBeGreaterThan(50);
      expect(tinted).toBeGreaterThan(20);
    });
  }

  it('the grid reaches every layer of every shape (a vacuous oracle passes everything): cracks, lip, spall, soot and pits are all drawn, and each hole discards', () => {
    const alphas = { crack: 0, lip: 0, spall: 0, soot: 0 };
    // A finer walk over the wall's holes alone.
    for (let y = 0; y <= 2.4; y += 0.02) {
      for (let z = 4.5; z <= 7.4; z += 0.02) {
        const g = glslHoles([7, y, z], HOLES);
        const o = ops([7, y, z], true, null, HOLES);
        expect(o.keep, `keep at ${y},${z}`).toBe(g === null ? 0 : 1);
        if (g === null) continue;
        const a = g.tint[3];
        if (a === 0.9) alphas.crack++;
        else if (a === 1) alphas.lip++;
        else if (a === 0.85) alphas.spall++;
        else if (a > 0) alphas.soot++;
        o.rgb.forEach((c, i) => expect(c, `rgb[${i}] at ${y},${z}`).toBeCloseTo(BASE[i] * (1 - a) + (g.tint[i] as number) * a, 9));
      }
    }
    expect(alphas.crack, 'cracks, rebar and pits').toBeGreaterThan(150);
    expect(alphas.lip).toBeGreaterThan(100);
    expect(alphas.spall).toBeGreaterThan(100);
    expect(alphas.soot).toBeGreaterThan(1000);
    // Every shape's own opening: the six holes' centres are all discarded EXCEPT the pitted one's (it is a scar, not a hole).
    const centres = HOLES.c.map((c) => ops([c[0], c[1], c[2]], true, null, HOLES).keep);
    expect(centres).toEqual([0, 0, 0, 0, 1, 0]);
  });

  it('the cut: above the cut height inside R is discarded, the 0.06 t band under it is the cap, outside R + W is untouched', () => {
    expect(ops([8, 0.5, 6], true, CUT, null).keep).toBe(0);
    expect(ops([8, 0.38, 6], true, CUT, null).rgb).toEqual(CUT.cap);
    expect(ops([8, 0.3, 6], true, CUT, null).rgb).toEqual(BASE);
    expect(ops([8, 0.3, 6], false, CUT, null).rgb).toEqual(CUT.interior);
    // R + W = 1.75: at 1.8 t nothing is cut even far above the cut height.
    expect(ops([9.8, 1.5, 6], true, CUT, null).keep).toBe(1);
    // In the band, the cut height slopes up: 1.5 t out it is 0.4 + 1.6 * 0.5 = 1.2.
    expect(ops([9.5, 1.15, 6], true, CUT, null).keep).toBe(1);
    expect(ops([9.5, 1.25, 6], true, CUT, null).keep).toBe(0);
  });

  it('the ragged top: each 0.25 t brick cell keeps its own height within +-0.12 t of the cut height, the same every call', () => {
    const tops = new Set<number>();
    const topsByCell: number[] = [];
    for (let x = 7.0; x < 8.75; x += 0.25) {
      // The highest kept y on this cell's wall (inside R, so the slope is flat): a fine vertical scan.
      let top = 0;
      for (let y = 0.2; y <= 0.7; y += 0.005) if (ops([x + 0.1, y, 6.1], true, CUT_RAGGED, null).keep === 1) top = y;
      expect(top).toBeGreaterThanOrEqual(0.4 - 0.12 - 0.011);
      expect(top).toBeLessThanOrEqual(0.4 + 0.12 + 0.011);
      tops.add(Math.round(top * 100));
      topsByCell.push(top);
    }
    // The seven cells' heights as frozen literals (the scan steps 0.005, so two digits): not a second run of the same scan.
    const WANT = [0.465, 0.34, 0.42, 0.335, 0.39, 0.285, 0.415];
    expect(topsByCell.length, 'seven brick cells scanned').toBe(WANT.length);
    WANT.forEach((want, i) => expect(topsByCell[i], `cell ${i}`).toBeCloseTo(want, 2));
    // A vacuous hash (a constant) gives ONE height: the rim must really differ cell to cell.
    expect(tops.size).toBeGreaterThanOrEqual(4);
  });

  it('the count gates: the second volume (centred 6, 6, R 3) cuts nothing at n = 1 and cuts at n = 2', () => {
    expect(ops([5, 1, 6], true, CUT, null).keep).toBe(1);
    expect(ops([5, 1, 6], true, { ...CUT, n: 2 }, null).keep).toBe(0);
    expect(ops([7, 1.2, 5.5], true, null, { ...HOLES, n: 0 }).keep).toBe(1);
    expect(ops([7, 1.2, 5.5], true, null, HOLES).keep).toBe(0);
  });

  it('the order: on a back face of a holed AND cut clone the holes\' interior wins; on a front face the edge tint lies over the cap', () => {
    expect(ops([8, 0.3, 6], false, CUT, HOLES).rgb).toEqual(HOLES.interior);
    // A lip fragment of hole 0 (0.3 t radius at 1.2, 5.5) found on the wall, kept by the cut (below 0.4 nowhere near it): its
    // colour is the lip, alpha 1, whatever lies under it.
    const lip = grid().find((p) => {
      const h = glslHoles(p, HOLES);
      return h !== null && h.tint[3] === 1;
    });
    expect(lip, 'the grid finds a lip fragment').toBeDefined();
    expect(ops(lip as V3, true, null, HOLES).rgb).toEqual(HOLES.lip);
  });

  it('GH-1947 (RL Old Mac\'s last round, S76): a floor beneath a roof hole is DARK inside its outline, kept, and nothing else', () => {
    const UP: V3 = [0, 1, 0];
    // One live hole (n 1); the other five rows are the fixture's, past the count.
    const ROOF: OracleHoles = { ...HOLES, n: 1, c: [[5, 2, 5, 0.3], ...HOLES.c.slice(1)], a: [[0, 1, 0, 37], ...HOLES.a.slice(1)], s: [[0.3, 1, 0.3, 0.3], ...HOLES.s.slice(1)], k: [[4, 1.5, 1, 0], ...HOLES.k.slice(1)] };
    let dark = 0;
    let untouched = 0;
    // Seen through the hole from the camera (30 deg up), a floor 0.65 under it lies 0.65 / 0.5 x 0.61 = 0.8 back in x and z: the
    // floor around (4.2, 4.2) is the one the player sees, so that is the one drawn dark.
    for (let x = 3.6; x <= 4.8; x += 0.02) {
      for (let z = 3.6; z <= 4.8; z += 0.02) {
        // The floor between storeys, 0.65 under the roof hole (just past its 0.6 cut), and one 3.2 under (past the reach).
        for (const [y, far] of [[2 - 0.65, false], [2 - 3.2, true]] as const) {
          const p: V3 = [x, y, z];
          const want = glslFragment(p, true, BASE, null, ROOF, UP);
          const got = ops(p, true, null, ROOF, UP);
          expect(got.keep, `${p.join(',')}`).toBe(want === null ? 0 : 1);
          expect(got.keep).toBe(1);
          got.rgb.forEach((c, i) => expect(c).toBeCloseTo((want as V3)[i], 12));
          const isBase = got.rgb.every((c, i) => c === BASE[i]);
          if (far) expect(isBase, 'past the dark floor\'s reach').toBe(true);
          else if (isBase) untouched++;
          else {
            // The interior tone, or the interior toward the lip (a debris chunk): darker than the base.
            const lum = (c: readonly number[]): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
            expect(lum(got.rgb)).toBeLessThan(lum(BASE));
            dark++;
          }
        }
      }
    }
    expect(dark, 'the floor under the opening is dark').toBeGreaterThan(200);
    expect(untouched, 'the floor outside the outline is untouched').toBeGreaterThan(500);
    // The floor straight under the hole is hidden from the camera by the roof: it is not the one drawn dark.
    expect(ops([5, 2 - 0.65, 5], true, null, ROOF, UP).rgb).toEqual(BASE);
    // A wall's inner face under the slab (any turn), seen through the hole, is dark too: 0.3 under, 0.6 x 0.3 / 0.5 = 0.37 back.
    const inner = ops([5 - 0.37, 2 - 0.3, 5 - 0.37], true, null, ROOF, EAST);
    expect(inner.keep).toBe(1);
    expect(inner.rgb).not.toEqual(BASE);
    const innerWant = glslFragment([5 - 0.37, 2 - 0.3, 5 - 0.37], true, BASE, null, ROOF, EAST) as V3;
    inner.rgb.forEach((c, i) => expect(c).toBeCloseTo(innerWant[i], 12));
    // The slab itself (0.05 under) is still cut through, not painted.
    expect(ops([5, 2 - 0.05, 5], true, null, ROOF, UP).keep).toBe(0);
    // A WALL hole never paints a floor beneath: the same point, the hole's axis +x, past its depth.
    const wallHole: OracleHoles = { ...ROOF, a: [[1, 0, 0, 37], ...HOLES.a.slice(1)] };
    expect(ops([5 - 0.65, 2, 5], true, null, wallHole, UP).rgb).toEqual(BASE);
  });

  it('GH-1947: a roof above a wall breach takes none of its marks, and the opening still cuts whatever the face', () => {
    // A flat roof 0.02 t over the coursed breach's top (hole 1: 0.6 + 0.3), walked through the breach's whole depth either side of
    // the wall. On RL Old Mac's tank crop its stair-step cracks' upright strokes drew three bands across a roof just like this.
    const UP: V3 = [0, 1, 0];
    let compared = 0;
    let markedAsWall = 0;
    let markedAsRoof = 0;
    for (let x = 6.45; x <= 7.55; x += 0.01) {
      for (let z = 5.9; z <= 6.9; z += 0.01) {
        const p: V3 = [x, 0.92, z];
        for (const [n, add] of [[EAST, () => markedAsWall++], [UP, () => markedAsRoof++]] as const) {
          const want = glslFragment(p, true, BASE, null, HOLES, n);
          const got = ops(p, true, null, HOLES, n);
          compared += agrees(got, want, p);
          if (want === null) continue;
          if (want.some((c, i) => c !== BASE[i])) add();
        }
      }
    }
    expect(compared, 'comparisons the walk made').toBe(84186);
    // Read as the wall's own face (the old test), the walk is marked: the roof is inside the breach's reach.
    expect(markedAsWall).toBeGreaterThan(100);
    expect(markedAsRoof).toBe(0);
    // The opening is not a mark: its centre discards on a face of any turn.
    for (const n of [EAST, UP, [0, 0, 1] as V3]) expect(ops([7, 1.2, 5.5], true, null, HOLES, n).keep).toBe(0);
    // But a face turned off the axis is cut only through the wall's 0.1 t: 0.05 t in it goes, 0.3 t behind it (the roof slab or a
    // floor behind a breach near the top of the wall) stays, unmarked; on a face along the axis 0.3 t behind still goes.
    expect(ops([6.95, 1.2, 5.5], true, null, HOLES, UP).keep).toBe(0);
    expect(ops([6.7, 1.2, 5.5], true, null, HOLES, UP).keep).toBe(1);
    expect(ops([6.7, 1.2, 5.5], true, null, HOLES, UP).rgb).toEqual(BASE);
    expect(ops([6.7, 1.2, 5.5], true, null, HOLES, EAST).keep).toBe(0);
  });

  it('GH-1971: a roof hole\'s bars HANG, rust with a dark core: the twin equals the GLSL over a dense walk of its roof, and the walk reaches both tones far in', () => {
    const UP: V3 = [0, 1, 0];
    // One live roof hole with rebar (the fixture's rows past the count): ragged 0.3, its own roof face (y = 2) walked at 0.004 t.
    const ROOF: OracleHoles = { ...HOLES, n: 1, c: [[5, 2, 5, 0.3], ...HOLES.c.slice(1)], a: [[0, 1, 0, 37], ...HOLES.a.slice(1)], s: [[0.3, 1, 0.3, 0.3], ...HOLES.s.slice(1)], k: [[4, 1.5, 1, 0], ...HOLES.k.slice(1)] };
    let compared = 0;
    let rust = 0;
    let core = 0;
    for (let x = 4.4; x <= 5.6; x += 0.004) {
      for (let z = 4.4; z <= 5.6; z += 0.004) {
        const p: V3 = [x, 2, z];
        const want = glslFragment(p, true, BASE, null, ROOF, UP);
        const got = ops(p, true, null, ROOF, UP);
        // Falsify (the twin's bar drawn without its hang, the GLSL's with it): the hanging fragments differ.
        compared += agrees(got, want, p);
        if (want === null) continue;
        // Far in from the edge (more than 0.1 t from the outline's nearest point is not readable here: count by the plane radius).
        if (Math.hypot(x - 5, z - 5) > 0.15) continue;
        if (want.every((c, i) => c === HOLES.rebar[i])) rust++;
        if (want.every((c, i) => c === HOLES.crack[i])) core++;
      }
    }
    expect(compared, 'comparisons the walk made').toBe(332656);
    expect(rust, 'rust bar edges inside the opening').toBeGreaterThan(20);
    expect(core, 'dark bar cores inside the opening').toBeGreaterThan(10);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The real legacy clones, and the twin.
// ---------------------------------------------------------------------------------------------------------------------------------

const col = (c: V3): THREE.Color => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace);

function legacy(opts: { cut: boolean; holes: boolean; map?: boolean; shared?: CutUniforms }) {
  const map = opts.map ? new THREE.DataTexture(new Uint8Array([200, 190, 170, 255]), 1, 1) : null;
  const band = new THREE.MeshStandardMaterial({ color: 0xc8b494, roughness: 0.8, ...(map ? { map } : {}) });
  const shared = opts.shared ?? createCutUniforms();
  const cut = opts.cut ? new BuildingCutMaterials(shared, { cap: col(CUT.cap), interior: col(CUT.interior) }) : null;
  const holes = opts.holes ? new BuildingHoleMaterials({ lip: col(HOLES.lip), scar: col(HOLES.scar), rebar: col(HOLES.rebar), halo: col(HOLES.halo), crack: col(HOLES.crack), interior: col(HOLES.interior) }) : null;
  holes?.setHoles(
    HOLES.c.slice(0, HOLES.n).map((c, i) => ({
      c: [c[0], c[1], c[2]], axis: [HOLES.a[i][0], HOLES.a[i][1], HOLES.a[i][2]], seed: HOLES.a[i][3], hw: c[3], hh: HOLES.s[i][0], shape: HOLES.s[i][1],
      soot: HOLES.s[i][2], spall: HOLES.s[i][3], crackCount: HOLES.k[i][0], crackReach: HOLES.k[i][1], rebar: HOLES.k[i][2], classHw: c[3],
    }))
  );
  const material = buildingSkin(band, holes, cut) as THREE.MeshStandardMaterial;
  return { band, shared, cut, holes, material };
}

async function deps() {
  const W = await import('three/webgpu');
  const TSL = await import('three/tsl');
  return { W, TSL: TSL as never, maths: MATERIAL_MATHS.building };
}
async function twinOf(m: THREE.MeshStandardMaterial): Promise<THREE.Material> {
  return createNodeBuildingMaterial(await deps(), m);
}
const boundOf = (m: THREE.Material): BuildingTwinBound => m.userData[BUILDING_BOUND_KEY] as BuildingTwinBound;

interface Compiled {
  readonly frag: string;
  readonly vert: string;
  readonly used: ReadonlySet<unknown>;
  readonly renderUpdate: () => void;
}

async function compileGlsl(mesh: THREE.Mesh): Promise<Compiled> {
  const W = await import('three/webgpu');
  const r = new W.WebGPURenderer({ forceWebGL: true });
  r.shadowMap.enabled = true;
  (r as unknown as { hasCompatibility(): boolean }).hasCompatibility = () => false;
  const builder = new W.GLSLNodeBuilder(mesh, r) as unknown as {
    scene: THREE.Scene;
    camera: THREE.Camera;
    material: unknown;
    build(): void;
    updateNodes: Array<{ update(frame: unknown): void }>;
    uniforms: { fragment: Array<{ node: unknown }> };
    fragmentShader: string;
    vertexShader: string;
  };
  builder.scene = new THREE.Scene();
  builder.camera = new THREE.OrthographicCamera();
  builder.material = mesh.material;
  builder.build();
  const frame = { camera: builder.camera, scene: builder.scene, renderer: r, object: mesh, material: mesh.material };
  return {
    frag: builder.fragmentShader,
    vert: builder.vertexShader,
    used: new Set<unknown>(builder.uniforms.fragment.map((u) => u.node)),
    renderUpdate: () => {
      for (const n of builder.updateNodes) n.update(frame);
    },
  };
}

async function compileWgsl(mesh: THREE.Mesh): Promise<string> {
  const W = await import('three/webgpu');
  const r = new W.WebGPURenderer({ forceWebGL: false });
  r.shadowMap.enabled = true;
  const stubbed = r as unknown as { hasFeature(): boolean; hasCompatibility(): boolean; backend: Record<string, unknown> };
  stubbed.hasFeature = () => false;
  stubbed.hasCompatibility = () => false;
  stubbed.backend.utils = { getTextureSampleData: () => ({ primarySamples: 1 }), getTextureFormatGPU: () => 'rgba8unorm' };
  stubbed.backend.device = { features: new Set<string>() };
  const Builder = (W as unknown as { WGSLNodeBuilder: new (m: THREE.Mesh, r: unknown) => unknown }).WGSLNodeBuilder;
  const builder = new Builder(mesh, r) as { scene: THREE.Scene; camera: THREE.Camera; material: unknown; build(): void; fragmentShader: string };
  builder.scene = new THREE.Scene();
  builder.camera = new THREE.OrthographicCamera();
  builder.material = mesh.material;
  builder.build();
  return builder.fragmentShader;
}

const meshOf = (m: THREE.Material): THREE.Mesh => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), m);

// The shadow pass's nodes for a material, and the program the caster's colour node compiles to (G4).
type ShadowNodes = { colorNode: unknown };
const shadowNodesOf = async (m: THREE.Material): Promise<ShadowNodes> => {
  const W = await import('three/webgpu');
  const r = new W.WebGPURenderer({ forceWebGL: true });
  return (r as unknown as { _getShadowNodes(m: THREE.Material): ShadowNodes })._getShadowNodes(m);
};
const compileShadow = async (colorNode: unknown): Promise<Compiled> => {
  const W = await import('three/webgpu');
  const m = new W.NodeMaterial();
  m.colorNode = colorNode as never;
  return compileGlsl(meshOf(m));
};

// ---------------------------------------------------------------------------------------------------------------------------------
// GH-3342: one build of each program the specs read. three's node builder takes about 2.5 s for a holed building (29 Dec 2026, a
// 4-core Linux container, and CI the same; the twin itself is 2 ms, the cut-only program under 0.1 s, and a second build of one graph
// is no faster), and each test built its own, one or two, inside vitest's 5 s. Each build below runs ONCE, in a `beforeAll` of its own,
// so no test waits on one and no hook holds more than one slow build. The G2 and G7 hooks take `BUILD_LIMIT_MS`; G3 and G4's keep
// vitest's 10 s, twice their specs' old limit. A spec that changes a fixture's records puts them back.
// ---------------------------------------------------------------------------------------------------------------------------------

/** The limit of a hook that builds a G2 or G7 program, the 60 s those specs had. Measured 29 Dec 2026, one holed building's program,
 *  GLSL or WGSL: 2.4 to 2.9 s in a 4-core Linux container, about the same on CI; cut only, under 0.1 s. A loaded machine is slower. */
const BUILD_LIMIT_MS = 60_000;

function once<T>(make: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | undefined;
  return () => (made ??= make());
}

/** A clone over a mapped band, its twin and the twin's GLSL program. `maths` replaces the shared fragment body (G7 listens on it). */
async function built(cut: boolean, holes: boolean, shared?: CutUniforms, fragmentOps?: typeof buildingFragmentOps) {
  const l = legacy({ cut, holes, map: true, shared });
  const d = await deps();
  const twin = createNodeBuildingMaterial(fragmentOps ? { ...d, maths: { ...d.maths, fragmentOps } } : d, l.material);
  const glsl = await compileGlsl(meshOf(twin));
  return { l, twin: twin as THREE.Material, glsl };
}

const cutGlsl = once(() => built(true, false));
/** Holes alone. `handed` is every call the twin made to the shared fragment body during its ONE GLSL build (G7). */
const holesGlsl = once(async () => {
  const d = await deps();
  const calls: BuildingFragmentInput<unknown>[] = [];
  const listen = ((o, io, flow, f) => {
    calls.push(f as BuildingFragmentInput<unknown>);
    return d.maths.fragmentOps(o, io, flow, f);
  }) as typeof buildingFragmentOps;
  const b = await built(false, true, undefined, listen);
  return { ...b, handed: [...calls] };
});
const bothGlsl = once(() => built(true, true));
/** A SECOND holed and cut building over the first one's cut records. */
const secondBothGlsl = once(async () => built(true, true, (await bothGlsl()).l.shared));
const cutWgsl = once(async () => compileWgsl(meshOf((await cutGlsl()).twin)));
const holesWgsl = once(async () => compileWgsl(meshOf((await holesGlsl()).twin)));
const bothWgsl = once(async () => compileWgsl(meshOf((await bothGlsl()).twin)));
/** The shadow pass's program for the holed and cut twin, and what `_getShadowNodes` warned while making its nodes. */
const bothShadow = once(async () => {
  const { twin } = await bothGlsl();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const nodes = await shadowNodesOf(twin);
  const warnings = [...warn.mock.calls];
  warn.mockRestore();
  const shadow = nodes.colorNode ? await compileShadow(nodes.colorNode) : null;
  return { nodes, warnings, shadow };
});

describe('G2: the twin compiles on GLSL and WGSL, and every legacy uniform reaches it', () => {
  beforeAll(async () => void (await cutWgsl()), BUILD_LIMIT_MS);
  beforeAll(async () => void (await holesGlsl()), BUILD_LIMIT_MS);
  beforeAll(async () => void (await holesWgsl()), BUILD_LIMIT_MS);
  beforeAll(async () => void (await bothGlsl()), BUILD_LIMIT_MS);
  beforeAll(async () => void (await bothWgsl()), BUILD_LIMIT_MS);
  beforeAll(async () => void (await secondBothGlsl()), BUILD_LIMIT_MS);

  for (const [label, cut, holes, glslOf, wgslOf] of [
    ['cut', true, false, cutGlsl, cutWgsl],
    ['holes', false, true, holesGlsl, holesWgsl],
    ['holes and cut', true, true, bothGlsl, bothWgsl],
  ] as const) {
    it(`${label}: a lit standard node material, the census name, the mask a discard on both backends`, async () => {
      const { l, twin: t, glsl: g } = await glslOf();
      expect(t.name).toBe(NODE_BUILDING_MATERIAL_NAME);
      expect(t.name.startsWith('rl-node-material-')).toBe(true);
      expect((t as unknown as { isMeshStandardNodeMaterial?: boolean }).isMeshStandardNodeMaterial).toBe(true);
      expect((t as THREE.MeshStandardMaterial).map).toBe(l.band.map);
      expect(t.side).toBe(THREE.DoubleSide);
      expect(g.frag).toContain('discard');
      expect(g.frag).toContain('gl_FrontFacing');
      const w = await wgslOf();
      expect(w).toContain('discard');
      expect(w).toContain('front_facing');
      const b = boundOf(t) as unknown as Record<string, unknown>;
      const names = cut ? ['uRlCutV', 'uRlCutN', 'uRlCutCap', 'uRlCutInterior'] : [];
      if (holes) names.push('uRlHoleN', 'uRlLip', 'uRlHalo', 'uRlCrack', 'uRlInterior');
      for (const n of names) expect(g.used.has(b[n]), `${n} is bound but the fragment never reads it`).toBe(true);
      if (holes) {
        for (const k of ['uRlHoleC', 'uRlHoleA', 'uRlHoleS', 'uRlHoleK']) for (const [i, u] of (b[k] as unknown[]).entries()) expect(g.used.has(u), `${k}[${i}] never reaches the fragment`).toBe(true);
      }
    });
  }

  it('without a map the base is the colour, alpha 1 (the stock conversion\'s rule)', async () => {
    const t = await twinOf(legacy({ cut: true, holes: false }).material);
    const g = await compileGlsl(meshOf(t));
    expect(g.frag).toContain('discard');
  });

  it('a dead volume or hole costs one branch, as the GLSL\'s break and continue: each body sits inside its own if', async () => {
    const { frag } = (await bothGlsl()).glsl;
    const main = frag.slice(frag.indexOf('void main()'));
    // GH-1947: a hole's body is two branches deep: the live branch (inside the count and the plane's depth) holds the basis and its
    // reach test, and the `near` branch under it holds everything that costs (theta twice over, the shapes, the cracks, the pits).
    // So: the eight volumes' lengths sit one block under main's own; the six reach tests do too; every `atan` (five a hole since the
    // photographs' polygons: the noise's `fract(atan / 2 pi)`, the cracks' own, and the polygon frame's in the shard (stepped and
    // smooth) and the bay; six holes) and the shapes' lengths sit at least two deeper.
    const lines = main.split('\n');
    const depth = (l: string): number => l.length - l.trimStart().length;
    const atan = lines.filter((l) => /\batan\(/.test(l));
    const reach = lines.filter((l) => /^\t\tif \( \( length\( vec2\(/.test(l));
    const volumes = lines.filter((l) => /^\t\tnodeVar\d+ = length\( vec2\( \( v_positionWorld\.x - buffer/.test(l));
    expect(atan).toHaveLength(30);
    expect(reach, 'one reach test a hole, each inside the live branch').toHaveLength(6);
    expect(volumes).toHaveLength(8);
    for (const l of atan) expect(depth(l), `an atan outside both branches: ${l.trim().slice(0, 80)}`).toBeGreaterThanOrEqual(4);
    const shapeLengths = lines.filter((l) => /length\( vec2\( max\(/.test(l));
    expect(shapeLengths.length).toBeGreaterThanOrEqual(12);
    for (const l of shapeLengths) expect(depth(l), `a shape's length outside both branches: ${l.trim().slice(0, 80)}`).toBeGreaterThanOrEqual(4);
  });

  it('two cut buildings share ONE volume-block node, and two holed and cut buildings compile the SAME program text', async () => {
    const { twin: a, glsl: ga } = await bothGlsl();
    const { twin: b, glsl: gb } = await secondBothGlsl();
    expect(a).not.toBe(b);
    expect(boundOf(a).uRlCutV).toBe(boundOf(b).uRlCutV);
    expect(boundOf(a).uRlCutN).toBe(boundOf(b).uRlCutN);
    expect(boundOf(a).uRlCutCap).not.toBe(boundOf(b).uRlCutCap);
    expect(ga.frag).toBe(gb.frag);
    expect(ga.vert).toBe(gb.vert);
  });
});

describe('G3: the uniforms are the legacy records, by reference', () => {
  beforeAll(async () => void (await bothGlsl()));

  it('the volume block is a uniformArray over the legacy Float32Array itself, and the counts are re-read every render', async () => {
    const { l, twin: t, glsl: g } = await bothGlsl();
    const b = boundOf(t);
    const arr = b.uRlCutV as unknown as { array: unknown; value: Float32Array };
    expect(arr.array).toBe(l.shared.uRlCutV.value);
    const was = [l.shared.uRlCutV.value[10], l.shared.uRlCutN.value, l.holes!.uniforms.uRlHoleN.value] as const;
    try {
      l.shared.uRlCutV.value[10] = 9.5;
      l.shared.uRlCutN.value = 3;
      l.holes!.uniforms.uRlHoleN.value = 1;
      // The fixture's band is mapped (G2 reads it), and the map node's update asks `instanceof ImageBitmap`, which jsdom lacks.
      vi.stubGlobal('ImageBitmap', class {});
      g.renderUpdate();
      // Float 10 is volume 1's r, padded to its own vec4.
      expect(arr.value[40]).toBe(9.5);
      expect(b.uRlCutN!.value).toBe(3);
      expect(b.uRlHoleN!.value).toBe(1);
      // Vectors and colours by reference.
      expect(b.uRlHoleC![0].value).toBe(l.holes!.uniforms.uRlHoleC.value[0]);
      expect(b.uRlInterior!.value).toBe(l.holes!.uniforms.uRlInterior.value);
    } finally {
      vi.unstubAllGlobals();
      [l.shared.uRlCutV.value[10], l.shared.uRlCutN.value, l.holes!.uniforms.uRlHoleN.value] = was;
    }
  });
});

// GH-3031 (the player's breach): the door cut's own marks, soft soot patches on its outline and fresh stone where a stone broke, are
// terms of the shared `holeLayersOps`, which G1 holds against the GLSL on numbers. The twin adds none of its own. What it owes them is
// the right INPUTS, and nothing above holds those: G1 never builds a twin, and G2 only says every uniform is read SOMEWHERE, which a row
// handed to the wrong slot still is. So the shared body is wrapped here and what the twin hands it is read back, slot by slot.
describe('G7 (GH-3031): what the twin hands the shared fragment body', () => {
  beforeAll(async () => void (await holesGlsl()), BUILD_LIMIT_MS);

  type Part = { node: unknown; components?: string; value?: unknown };
  /** A swizzle's source and letter (`u.y` is a split of `u`). */
  const part = (n: unknown): { of: unknown; letter: string | undefined } => ({ of: (n as Part).node, letter: (n as Part).components });
  /** A constant's number, through any variable three wraps it in. */
  const numberOf = (n: unknown): unknown => {
    let x = n as Part;
    while (x.value === undefined && x.node !== undefined) x = x.node as Part;
    return x.value;
  };

  it('each hole row, the mark colours, the position, the face normal and the view arrive in the slots the door cut reads', async () => {
    const { l, twin: t, handed } = await holesGlsl();
    // ONE call: the colour and the mask are its two halves.
    expect(handed).toHaveLength(1);
    const f = handed[0] as BuildingFragmentInput<unknown>;
    const b = boundOf(t);
    const rec = l.holes!.uniforms;
    expect(f.cut).toBeNull();
    const h = f.holes!;

    // The four rows of every hole: `c` (centre, half width), `a` (axis, seed), `s` (half height, SHAPE, SOOT, spall), `k` (cracks, bars).
    // Each is x, y, z, w of the uniform over the legacy record's own vector of that row. The door cut is shape 3 in `s.y`; its soot
    // reaches `s.z` tiles from the rectangle `c.w` by `s.x`; its patches and chips are hashed from the seed in `a.w`.
    const rows = [
      ['c', h.c, b.uRlHoleC, rec.uRlHoleC.value],
      ['a', h.a, b.uRlHoleA, rec.uRlHoleA.value],
      ['s', h.s, b.uRlHoleS, rec.uRlHoleS.value],
      ['k', h.k, b.uRlHoleK, rec.uRlHoleK.value],
    ] as const;
    for (const [name, got, bound, legacyRows] of rows) {
      expect(got, name).toHaveLength(6);
      expect(bound, name).toHaveLength(6);
      got.forEach((row, i) => {
        const u = bound![i] as { value: unknown };
        expect(u.value === legacyRows[i], `${name}[${i}] is not the legacy record's own vector`).toBe(true);
        expect(row).toHaveLength(4);
        row.forEach((comp, j) => {
          expect(part(comp).of === u, `${name}[${i}][${j}] is not read from uRlHole${name.toUpperCase()}[${i}]`).toBe(true);
          expect(part(comp).letter, `${name}[${i}][${j}]`).toBe('xyzw'[j]);
        });
      });
    }
    // The fixture really holds a door cut, so the walk above is over one: row 2 is shape 3.
    expect((rec.uRlHoleS.value[2] as THREE.Vector4).y).toBe(3);
    expect(h.n === b.uRlHoleN, 'the live count').toBe(true);

    // The six mark colours. The door cut's soot is `halo` alone (its core is 0) and its fresh stone is `scar`.
    const colours = [
      ['lip', h.lip, b.uRlLip, rec.uRlLip.value],
      ['scar', h.scar, b.uRlScar, rec.uRlScar.value],
      ['rebar', h.rebar, b.uRlRebar, rec.uRlRebar.value],
      ['halo', h.halo, b.uRlHalo, rec.uRlHalo.value],
      ['crack', h.crack, b.uRlCrack, rec.uRlCrack.value],
      ['interior', h.interior, b.uRlInterior, rec.uRlInterior.value],
    ] as const;
    for (const [name, got, bound, legacyColour] of colours) {
      expect((bound as { value: unknown }).value === legacyColour, `${name} is not the legacy record's own colour`).toBe(true);
      expect(got).toHaveLength(3);
      got.forEach((comp, j) => {
        expect(part(comp).of === bound, `${name}[${j}] is not read from its own uniform`).toBe(true);
        expect(part(comp).letter, `${name}[${j}]`).toBe('xyz'[j]);
      });
    }

    // Where the fragment is, and which way its face looks: x, y, z of ONE node each, in that order (the marks are drawn on the hole's
    // own face only, `abs(dot(n, axis))`; a wall cut's axis is horizontal, so y and z swapped would put its marks on the roof).
    const TSL = (await import('three/tsl')) as unknown as { positionWorld: unknown };
    f.p.forEach((comp, j) => {
      expect(part(comp).of === TSL.positionWorld, `p[${j}] is not the world position`).toBe(true);
      expect(part(comp).letter, `p[${j}]`).toBe('xyz'[j]);
    });
    const face = part(f.n[0]).of;
    expect(face === TSL.positionWorld, 'the face normal is not the position').toBe(false);
    f.n.forEach((comp, j) => {
      expect(part(comp).of === face, `n[${j}] is not the same face normal`).toBe(true);
      expect(part(comp).letter, `n[${j}]`).toBe('xyz'[j]);
    });
    // The view, toward the camera: the literal the oracle uses.
    expect(f.view.map(numberOf)).toEqual(VIEW);
  });
});

describe('G4: the shadow takes the same mask (r186)', () => {
  beforeAll(async () => void (await bothGlsl()));
  beforeAll(async () => void (await bothShadow()));

  it('r186 honours castShadowNode (it becomes the caster\'s colour), but only as the transmitted channel: it warns without the flag', async () => {
    const W = await import('three/webgpu');
    const TSL = await import('three/tsl');
    const m = new W.MeshStandardNodeMaterial();
    m.castShadowNode = TSL.vec4(1, 0, 0, 1);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const nodes = await shadowNodesOf(m);
    expect(nodes.colorNode).not.toBeNull();
    expect(warn.mock.calls.some((c) => String(c.join(' ')).includes('shadowMap.transmitted'))).toBe(true);
    warn.mockRestore();
  });

  it('the twin\'s maskNode reaches the shadow pass as a discard, with no castShadowNode and no warning', async () => {
    const t = (await bothGlsl()).twin as THREE.Material & { castShadowNode: unknown; maskNode: unknown };
    expect(t.castShadowNode).toBeNull();
    expect(t.maskNode).not.toBeNull();
    const { nodes, warnings, shadow: program } = await bothShadow();
    expect(warnings).toEqual([]);
    expect(nodes.colorNode).not.toBeNull();
    const shadow = program as Compiled;
    expect(shadow.frag).toContain('discard');
    // The discard's condition is the computed mask, never a constant (a `maskShadowNode` of true would leave the shadow whole).
    const cond = /if \( ([^\n]*) \) \{\s*discard;/.exec(shadow.frag);
    expect(cond, 'no conditional discard in the shadow program').not.toBeNull();
    expect((cond as RegExpExecArray)[1]).toMatch(/nodeVar\d+/);
    // The same mask: the shadow program reads the volume block, its count and every hole.
    const b = boundOf(t);
    for (const [name, u] of [['uRlCutV', b.uRlCutV], ['uRlCutN', b.uRlCutN], ['uRlHoleN', b.uRlHoleN], ...(b.uRlHoleC ?? []).map((c, i) => [`uRlHoleC[${i}]`, c])] as const) {
      expect(shadow.used.has(u), `the shadow mask never reads ${name}`).toBe(true);
    }
  });
});

describe('G5: the seam and the census', () => {
  it('the segment copies equal the legacy keys, and the set the adoption table reads is exactly those two', () => {
    expect(CUT_SEGMENT).toBe(CUT_PROGRAM_KEY);
    expect(HOLES_SEGMENT).toBe(HOLES_PROGRAM_KEY);
    expect([...BUILDING_HOOK_SEGMENTS].sort()).toEqual([CUT_PROGRAM_KEY, HOLES_PROGRAM_KEY].sort());
  });

  it('a cut, a holed and a holed-and-cut clone each go to the building slot; the band material goes nowhere', () => {
    for (const [cut, holes] of [[true, false], [false, true], [true, true]] as const) expect(legacyTwinSlot(legacy({ cut, holes }).material)).toBe('building');
    expect(legacyTwinSlot(legacy({ cut: false, holes: false }).material)).toBeNull();
  });

  it('rl-cut and rl-holes are ported: named before adoption, exempt with the list, adopted to the twin, and silent after', async () => {
    expect(PORTED_MATERIAL_KEYS.has('rl-cut')).toBe(true);
    expect(PORTED_MATERIAL_KEYS.has('rl-holes')).toBe(true);
    const l = legacy({ cut: true, holes: true });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), l.material);
    const g = new THREE.Group();
    g.add(mesh);
    expect(censusUnported(g, {}).map((e) => e.key)).toEqual(['rl-holes|rl-cut']);
    expect(censusUnported(g, { portedKeys: PORTED_MATERIAL_KEYS })).toEqual([]);
    const d = await deps();
    const n = adoptMaterials(g, { ...NULL_P3_SLOTS, ground: null, foliage: null, ring: null, building: (m) => createNodeBuildingMaterial(d, m) }, createTwinCache());
    expect(n).toBe(1);
    expect((mesh.material as THREE.Material).name).toBe(NODE_BUILDING_MATERIAL_NAME);
    expect(censusUnported(g, {})).toEqual([]);
  });

  it('a material carrying any other hook is refused loudly', async () => {
    const m = new THREE.MeshStandardMaterial();
    m.customProgramCacheKey = () => 'stock|rl-cut|rl-unit-mark-3';
    await expect(twinOf(m)).rejects.toThrow(/not only/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// No trigger, no change: the legacy programs and the node program of an uncut building, byte for byte, as they were on the base
// (2886772e0) before this slice. LITERALS: sha256 prefixes printed there from the same calls. GH-1225 rim: the five FRAGMENTS that
// carry the cut (the cut colour clone, holed+cut, the cut's depth and normal masks, the holed+cut mask) were re-printed for the ragged
// top (the hash and `yc`); every vertex text and the holes-only programs are the base's, unchanged.
// GH-1947 (the breach shapes): the four FRAGMENTS that carry the holes (holes colour clone, holed+cut, the holes' depth and the holed+cut
// mask) were re-printed for the shapes, the soot, the spall and the pits (`HOLES_PARS_GLSL`: two more uniform arrays, `uRlHoleS` and
// `uRlHoleK`; `rlHoleNoise` with a salt; the coursed, cut and bay openings). No vertex text moved, and nothing that carries no holes did:
// the cut-only colour clone and the cut's depth and normal masks, and the uncut node program, are byte for byte the base's.
// ---------------------------------------------------------------------------------------------------------------------------------

const sha = (s: string): string => createHash('sha256').update(s).digest('hex').slice(0, 16);

describe('G6: no trigger, no change (literals from the base)', () => {
  it('every legacy hook writes the program text it wrote before this slice', () => {
    const std = THREE.ShaderLib.standard;
    const dep = THREE.ShaderLib.depth;
    const nor = THREE.ShaderLib.normal;
    const c = cutShaderHook(std.vertexShader, std.fragmentShader);
    const ho = holesShaderHook(std.vertexShader, std.fragmentShader, true);
    const hc = cutShaderHook(ho.vertex, ho.fragment);
    const hd = holesShaderHook(dep.vertexShader, dep.fragmentShader, false);
    const cm = cutMaskHook(dep.vertexShader, dep.fragmentShader);
    const cn = cutMaskHook(nor.vertexShader, nor.fragmentShader);
    const hm = maskHook(dep.vertexShader, dep.fragmentShader, [HOLES_MASK_TERM, CUT_MASK_TERM]);
    // GH-1947 (the roof bands on RL Old Mac's tank crop): the four holes FRAGMENT programs moved, on purpose, by the face gate
    // (`rlFn`, `HOLE_FACE_COS`, `HOLE_SIDE_DEPTH_TILES`); every vertex program and both cut programs are unchanged.
    // Moved again, on purpose, by the photographs' shapes (the lead: "no round cuts"): polygons, teeth, the mesh, the fan.
    // And again by RL Old Mac's review: the scar, broken cracks, the sill rubble, bar stubs, the fan down a wall.
    // And again by GH-1971: the bars hang (the sag seen along the view), the near half's ends, rust with a dark core.
    // And again by GH-3031: a wall cut's soot is soft patches on its outline and its lip is fresh stone where a stone
    // broke (`wallCut`, `cutFresh`, `cutW`), not the smear down the wall or an even band.
    // The same four holes fragments; every vertex program and the three cut-only programs are unchanged.
    expect([sha(c.vertex), sha(c.fragment)]).toEqual(['a491ed32c0d86939', '682bafdb1160be02']);
    expect([sha(ho.vertex), sha(ho.fragment)]).toEqual(['d1d12eaa05a146bb', '32e308a3dff5c01c']);
    expect([sha(hc.vertex), sha(hc.fragment)]).toEqual(['83023021a7ee79e8', 'f5f3383c4759f19c']);
    expect([sha(hd.vertex), sha(hd.fragment)]).toEqual(['0c7bb01a4204f180', '9e0c0567b4ef7244']);
    expect([sha(cm.vertex), sha(cm.fragment)]).toEqual(['b8d81dc534a98db5', '64c6d08ad774cbf5']);
    expect([sha(cn.vertex), sha(cn.fragment)]).toEqual(['fb88b6d8e2fd43e6', 'ff1c4db3f6c29c6f']);
    expect([sha(hm.vertex), sha(hm.fragment)]).toEqual(['80fb6b527505868f', '8ef31469c42e7467']);
  });

  it('an uncut, unholed band material is adopted by nothing and compiles to the node program it compiled to before', async () => {
    const W = await import('three/webgpu');
    const band = new THREE.MeshStandardMaterial({ color: 0xc8b494, roughness: 0.8 });
    expect(legacyTwinSlot(band)).toBeNull();
    const g = new THREE.Group();
    g.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), band));
    const d = await deps();
    expect(adoptMaterials(g, { ...NULL_P3_SLOTS, ground: null, foliage: null, ring: null, building: (m) => createNodeBuildingMaterial(d, m) }, createTwinCache())).toBe(0);
    // The stock conversion (`NodeLibrary.fromMaterial`: every key copied onto a fresh node material), compiled.
    const nm = new W.MeshStandardNodeMaterial();
    for (const k in band) (nm as unknown as Record<string, unknown>)[k] = (band as unknown as Record<string, unknown>)[k];
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), nm);
    const r = new W.WebGPURenderer({ forceWebGL: true });
    const builder = new W.GLSLNodeBuilder(mesh, r) as unknown as { scene: THREE.Scene; camera: THREE.Camera; material: unknown; build(): void; vertexShader: string; fragmentShader: string };
    builder.scene = new THREE.Scene();
    builder.camera = new THREE.OrthographicCamera();
    builder.material = nm;
    builder.build();
    expect([sha(builder.vertexShader), sha(builder.fragmentShader)]).toEqual(['a35c419a83ea2ed2', 'e6e67e5ef4c0fef3']);
  });
});
