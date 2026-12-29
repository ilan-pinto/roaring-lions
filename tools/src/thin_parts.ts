/**
 * GH-3318 (part of GH-943): which weapon and metal parts are too thin to see at play zoom? A REPORT, not a gate.
 *
 * Silhouettes are gated by overlap; nothing reads how wide a thin part draws. This takes every shipped GLB, splits each `weapon` or
 * `metal` mesh into its connected shells (a barrel, a rail, an antenna), and measures each shell across its long axis as the
 * game's camera sees it, at zoom 1 and one device pixel to a CSS pixel.
 *
 * A shell is cut across its long axis every 2 cm, so a barrel welded to a receiver is still read on its own. A cut's width is its
 * extent perpendicular to both that axis and the view, the median over 16 facings; a part's thin stretch is the longest run of
 * cuts under the flag. It is exact for a straight part. Where a cut crosses two arms of a shell (a ring, a U, a rifle's sight
 * beside its barrel) it reads the distance between them, so a thin part can escape the flag. Each shell is read alone: one lying
 * against a hull is listed though the hull behind it hides the gap. Building footprint fits and damage are not applied.
 *
 *     tools/node_modules/.bin/tsx tools/src/thin_parts.ts            # prints the report
 *     tools/node_modules/.bin/tsx tools/src/thin_parts.ts --write    # rewrites the numbers in docs/agent-notes/thin-parts.md
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ELEVATION, TILE_W } from '../../packages/render/src/project';
import { MESH_UNITS_PER_TILE, readGlb } from './art-inspector/read-glb';
import { isMain } from '../is-main.mjs';

/** Screen pixels to a metre at zoom 1: a tile is `TILE_W * sqrt(2) / 2` pixels along the view plane. */
export const PX_PER_M = (TILE_W * Math.SQRT2) / 2 / MESH_UNITS_PER_TILE;
/** `rts-art-direction`'s figure (`game-mapping.md`, gap 10): an ESTIMATE of where a part starts to shimmer or vanish. */
export const FLAG_PX = 1.5;
/** This report's own cut-offs for "a thin PART" against a small detail: this much longer than wide, and this long on screen. */
export const ELONGATION = 4;
export const MIN_LENGTH_PX = 3;
export const MAX_ZOOM = 2.5;
const FACINGS = 16;
/** A facing within this sine of end-on shows a dot, not a length, and is left out. */
const END_ON = 0.2;
const WELD = 1e4;
/** The cut spacing along a shell's long axis, metres, and the fewest and most cuts. */
const CUT_M = 0.02;
const MIN_CUTS = 8;
const MAX_CUTS = 600;

type V3 = [number, number, number];

export const isMeasured = (node: string, role: string | null): boolean =>
  (role === 'weapon' || role === 'metal') && !node.startsWith('WRECK_') && !/(^|_)lod\d?$|_far$/.test(node);

export interface Shell {
  readonly points: V3[];
  /** Three indices into `points` a triangle. */
  readonly tris: number[];
}

/** The connected shells of a triangle soup, welding vertices that share a position. */
export function shells(pos: Float32Array, idx: Uint32Array): Shell[] {
  const ids = new Map<string, number>();
  const points: V3[] = [];
  const of = new Int32Array(pos.length / 3);
  for (let i = 0; i < of.length; i++) {
    const p: V3 = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
    const key = p.map((v) => Math.round(v * WELD)).join(',');
    let id = ids.get(key);
    if (id === undefined) {
      id = points.length;
      ids.set(key, id);
      points.push(p);
    }
    of[i] = id;
  }
  const up = points.map((_, i) => i);
  const root = (i: number): number => {
    while (up[i] !== i) i = up[i] = up[up[i]];
    return i;
  };
  for (let k = 0; k + 2 < idx.length; k += 3) {
    const a = of[idx[k]];
    for (const b of [of[idx[k + 1]], of[idx[k + 2]]]) up[root(b)] = root(a);
  }
  const out = new Map<number, { points: V3[]; tris: number[]; local: Map<number, number> }>();
  for (let k = 0; k + 2 < idx.length; k += 3) {
    const r = root(of[idx[k]]);
    let shell = out.get(r);
    if (!shell) out.set(r, (shell = { points: [], tris: [], local: new Map() }));
    for (let c = 0; c < 3; c++) {
      const id = of[idx[k + c]];
      let at = shell.local.get(id);
      if (at === undefined) {
        at = shell.points.length;
        shell.local.set(id, at);
        shell.points.push(points[id]);
      }
      shell.tris.push(at);
    }
  }
  return [...out.values()].map(({ points: p, tris }) => ({ points: p, tris }));
}

const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const span = (points: V3[], along: V3): number => {
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of points) {
    const v = dot(p, along);
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return hi - lo;
};

/** The first principal axis of the SURFACE (area-weighted, so it does not follow where the vertices are dense). */
function longAxis({ points, tris }: Shell): V3 {
  let area = 0;
  const first: V3 = [0, 0, 0];
  const second = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let k = 0; k < tris.length; k += 3) {
    const [a, b, c] = [points[tris[k]], points[tris[k + 1]], points[tris[k + 2]]];
    const e: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const f: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const w = Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) / 2;
    const sum: V3 = [a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]];
    area += w;
    for (let i = 0; i < 3; i++) {
      first[i] += (w * sum[i]) / 3;
      for (let j = 0; j < 3; j++) second[i * 3 + j] += (w / 12) * (a[i] * a[j] + b[i] * b[j] + c[i] * c[j] + sum[i] * sum[j]);
    }
  }
  const cov = second.map((v, k) => v / area - (first[Math.floor(k / 3)] / area) * (first[k % 3] / area));
  let u: V3 = [0.5774, 0.5773, 0.5772];
  for (let n = 0; n < 100; n++) {
    const next = [0, 1, 2].map((i) => cov[i * 3] * u[0] + cov[i * 3 + 1] * u[1] + cov[i * 3 + 2] * u[2]) as V3;
    const l = Math.hypot(...next);
    if (!(l > 0)) return u;
    u = [next[0] / l, next[1] / l, next[2] / l];
  }
  return u;
}

/** Toward the camera, one per facing: the view turns about the model instead of the model about the view. */
const VIEWS: readonly V3[] = Array.from({ length: FACINGS }, (_, k): V3 => {
  const yaw = (k / FACINGS) * 2 * Math.PI;
  return [Math.cos(ELEVATION) * Math.cos(yaw), Math.sin(ELEVATION), Math.cos(ELEVATION) * Math.sin(yaw)];
});

const median = (v: number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2;
};

export interface Part {
  readonly file: string;
  readonly node: string;
  readonly role: string;
  /** The whole shell, end to end along its long axis, metres. */
  readonly lengthM: number;
  /** Its longest run of cuts under the flag, metres and drawn pixels; 0 with none. */
  readonly thinM: number;
  readonly thinPx: number;
  /** What that run draws across (the middle cut of the whole shell where there is no run), metres and pixels. */
  readonly widthM: number;
  readonly widthPx: number;
  /** Height of the shell's middle above the model's origin, metres: where to look for it. */
  readonly heightM: number;
}

/** Each cut's width in metres: the extent of the shell's triangles on that plane, the median over the facings. */
function cuts(shell: Shell, u: V3, normals: readonly V3[]): { step: number; widths: number[] } {
  const { points, tris } = shell;
  const along = points.map((p) => dot(p, u));
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of along) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const count = Math.min(MAX_CUTS, Math.max(MIN_CUTS, Math.ceil((hi - lo) / CUT_M)));
  const step = (hi - lo) / count;
  const across = normals.map((n) => points.map((p) => dot(p, n)));
  const min = new Float64Array(count * normals.length).fill(Infinity);
  const max = new Float64Array(count * normals.length).fill(-Infinity);
  for (let k = 0; k < tris.length; k += 3) {
    for (let e = 0; e < 3; e++) {
      const a = tris[k + e];
      const b = tris[k + ((e + 1) % 3)];
      const from = Math.min(along[a], along[b]);
      const to = Math.max(along[a], along[b]);
      for (let c = Math.max(0, Math.ceil((from - lo) / step - 0.5)); c < count && lo + (c + 0.5) * step <= to; c++) {
        const t = to === from ? 0 : (lo + (c + 0.5) * step - along[a]) / (along[b] - along[a]);
        for (let v = 0; v < normals.length; v++) {
          const x = across[v][a] + t * (across[v][b] - across[v][a]);
          const at = c * normals.length + v;
          if (x < min[at]) min[at] = x;
          if (x > max[at]) max[at] = x;
        }
      }
    }
  }
  const widths = Array.from({ length: count }, (_, c) =>
    median(normals.map((_, v) => Math.max(0, max[c * normals.length + v] - min[c * normals.length + v])))
  );
  return { step, widths };
}

function measure(file: string, node: string, role: string, shell: Shell): Part {
  const u = longAxis(shell);
  const normals: V3[] = [];
  const sines: number[] = [];
  for (const d of VIEWS) {
    const n: V3 = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
    const sine = Math.hypot(...n);
    if (sine < END_ON) continue;
    normals.push([n[0] / sine, n[1] / sine, n[2] / sine]);
    sines.push(sine);
  }
  const { step, widths } = cuts(shell, u, normals);
  let best = { from: 0, to: 0 };
  let from = 0;
  widths.forEach((w, i) => {
    if (!(w * PX_PER_M < FLAG_PX)) from = i + 1;
    else if (i + 1 - from > best.to - best.from) best = { from, to: i + 1 };
  });
  const thinM = (best.to - best.from) * step;
  const widthM = median(best.to > best.from ? widths.slice(best.from, best.to) : widths);
  const ys = shell.points.map((p) => p[1]);
  return {
    file, node, role,
    lengthM: span(shell.points, u),
    thinM,
    thinPx: thinM * median(sines) * PX_PER_M,
    widthM,
    widthPx: widthM * PX_PER_M,
    heightM: ys.reduce((a, b) => Math.min(a, b)) / 2 + ys.reduce((a, b) => Math.max(a, b)) / 2,
  };
}

export async function measureFile(at: string, file: string): Promise<Part[]> {
  const glb = await readGlb(at);
  return glb.surfaces.flatMap((s) =>
    isMeasured(s.node, s.role) ? shells(s.pos, s.idx).filter((p) => p.points.length > 2).map((p) => measure(file, s.node, s.role as string, p)) : []
  );
}

export const isThinPart = (p: Part): boolean => p.thinPx >= MIN_LENGTH_PX && p.thinM >= ELONGATION * p.widthM;

export interface Row extends Part {
  /** Shells on the same node with the same length, thin run and width: a squad's rifles, a pair of antennas. */
  readonly count: number;
}

export function grouped(parts: readonly Part[]): Row[] {
  const rows = new Map<string, Row>();
  for (const p of parts) {
    const key = [p.file, p.node, p.lengthM.toFixed(2), p.thinM.toFixed(2), p.widthM.toFixed(3)].join('|');
    const had = rows.get(key);
    rows.set(key, had ? { ...had, count: had.count + 1 } : { ...p, count: 1 });
  }
  return [...rows.values()];
}

/** Longest thin run on screen first (the most there is to shimmer or vanish), then thinnest. */
export const ranked = (rows: readonly Row[]): Row[] =>
  [...rows].sort((a, b) => b.thinPx - a.thinPx || a.widthPx - b.widthPx || a.file.localeCompare(b.file) || a.node.localeCompare(b.node));

export const MESH_ROOT = fileURLToPath(new URL('../../assets/meshes', import.meta.url));
/** The campaign board is a diorama under its own camera: play zoom means nothing there. */
const SKIPPED = ['campaign/'];

export function shippedFiles(root: string = MESH_ROOT): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    for (const e of readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const at = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(at);
      else if (at.endsWith('.glb') && !SKIPPED.some((s) => at.startsWith(s))) out.push(at);
    }
  };
  walk('');
  return out.sort();
}

export async function readAll(): Promise<{ files: string[]; parts: Part[] }> {
  const files = shippedFiles();
  const parts: Part[] = [];
  for (const f of files) parts.push(...(await measureFile(path.join(MESH_ROOT, f), f)));
  return { files, parts };
}

const MARKER = '<!-- numbers: generated below -->';

export function report(files: readonly string[], parts: readonly Part[]): string {
  const byFile = new Map<string, Part[]>();
  for (const p of parts) byFile.set(p.file, [...(byFile.get(p.file) ?? []), p]);
  const perFile = [...byFile].map(([file, own]) => ({
    file,
    parts: own.length,
    thin: own.filter(isThinPart),
    small: own.filter((p) => (p.thinM > 0 || p.widthPx < FLAG_PX) && !isThinPart(p)).length,
  }));
  perFile.sort((a, b) => b.thin.length - a.thin.length || a.file.localeCompare(b.file));
  const rows = ranked(grouped(parts.filter(isThinPart)));
  const n = (v: number, d = 1): string => v.toFixed(d);
  return [
    MARKER,
    '',
    `${files.length} shipped GLBs read (the campaign board left out), ${byFile.size} with a weapon or metal mesh, ${parts.length} shells.`,
    `**${parts.filter(isThinPart).length}** carry a thin stretch under ${FLAG_PX} px (${rows.length} rows once identical ones are grouped); another`,
    `${perFile.reduce((s, f) => s + f.small, 0)} are under it somewhere but the stretch is too short or too stubby to count (under ${MIN_LENGTH_PX} px long, or under ${ELONGATION} times its width).`,
    `At zoom 1, ${FLAG_PX} px is ${n((FLAG_PX / PX_PER_M) * 100)} cm; at the closest zoom, ${MAX_ZOOM}, it is ${n((FLAG_PX / PX_PER_M / MAX_ZOOM) * 100)} cm.`,
    '',
    '### By file',
    '',
    '| file | shells | thin parts | longest thin stretch, px | narrowest, px | small details |',
    '|---|---|---|---|---|---|',
    ...perFile.map((f) =>
      `| ${f.file} | ${f.parts} | ${f.thin.length} | ${f.thin.length ? n(Math.max(...f.thin.map((p) => p.thinPx))) : '-'} | ${f.thin.length ? n(Math.min(...f.thin.map((p) => p.widthPx)), 2) : '-'} | ${f.small} |`
    ),
    '',
    '### Every thin part, longest thin stretch first',
    '',
    `| rank | file | part (node) | count | shell m | height m | thin m | thin px | width cm | width px | width px at ${MAX_ZOOM} |`,
    '|---|---|---|---|---|---|---|---|---|---|---|',
    ...rows.map((r, i) =>
      `| ${i + 1} | ${r.file} | ${r.node} | ${r.count} | ${n(r.lengthM, 2)} | ${n(r.heightM, 2)} | ${n(r.thinM, 2)} | ${n(r.thinPx)} | ${n(r.widthM * 100)} | ${n(r.widthPx, 2)} | ${n(r.widthPx * MAX_ZOOM, 2)} |`
    ),
    '',
  ].join('\n');
}

export const REPORT_PATH = fileURLToPath(new URL('../../docs/agent-notes/thin-parts.md', import.meta.url));

if (isMain(import.meta.url, process.argv[1])) {
  const { files, parts } = await readAll();
  const numbers = report(files, parts);
  if (process.argv.includes('--write')) {
    const note = existsSync(REPORT_PATH) ? readFileSync(REPORT_PATH, 'utf8') : '# Thin parts at play zoom\n';
    const at = note.indexOf(MARKER);
    writeFileSync(REPORT_PATH, (at < 0 ? `${note.trimEnd()}\n\n` : note.slice(0, at)) + numbers);
    console.log(`wrote ${REPORT_PATH}`);
  } else {
    console.log(numbers);
  }
}
