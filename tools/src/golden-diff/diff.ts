// The measuring half of the golden-image gate -- Node-only, no browser, no
// GPU. Takes two already-captured PNGs (same map/tick/camera -- see
// capture-protocol.ts for how those get made) and produces a per-pixel diff
// image plus a summary metric. `ci/three-baseline-gate.ts`,
// `perf/blast-captures.ts` and `perf/atgm-captures.ts` call `computeDiff`.
//
// Deliberately split from capture the same way three-units.ts splits its
// Node-CLI tick-cost mode from its browser render-cost mode (see that
// file's own top comment): this half needs no WebGL context and can run
// anywhere, including CI once a capture step exists there. The capture half
// cannot -- ThreeRenderer needs a real WebGLRenderer, per the design doc's
// Testing section amendment -- so it stays a browser-driven protocol,
// exactly the status `playtest.ts` already has in this codebase.
//
// Usage:
//   npx tsx tools/src/golden-diff/diff.ts <baseline.png> <candidate.png> [outDir] [--threshold=0.1]
//
// or via the workspace script:
//   pnpm --filter @lions/tools golden-diff -- <baseline.png> <candidate.png> [outDir]
//
// "baseline" is the reference (a committed three.js baseline); "candidate"
// is the fresh capture. Until WP-A3.3 the baseline was a Pixi capture and
// this file printed `expected-differences.ts`, the cross-backend catalogue;
// both went with the Pixi backend.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { isMain } from '../../is-main.mjs';

/** A rectangle in capture-pixel coordinates. Shared by `computeDiff`'s optional
 *  `region` and, before it was retired, by `computeDominantColorFraction`. */
export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DiffSummary {
  baseline: string;
  candidate: string;
  /** The sub-rectangle both images were cropped to before diffing, or `null`
   *  for a whole-frame diff. Every number below is over the CROP when this is
   *  set, never the whole capture. */
  region: Region | null;
  width: number;
  height: number;
  totalPixels: number;
  /** Pixels pixelmatch counted as different, at `threshold`, with its own
   *  built-in anti-aliased-pixel exclusion (see this file's top comment on
   *  why that default is left on rather than fought). */
  diffPixels: number;
  diffPixelPct: number;
  /** Pixels whose RGB is not EXACTLY equal between the two images -- no
   *  threshold, perceptual or otherwise. Deliberately not `diffPixels`: that
   *  is pixelmatch's own perceptual count, and on this palette it ignores
   *  changes below roughly one palette step. Measured on the scatter layer's
   *  own footprint, the two disagree by more than 2x (8558 exact against 3498
   *  perceptual), and the band between them is exactly where a
   *  palette-quantised mark lives. Used by the tone-collapse ratio, which is
   *  a comparison of two FOOTPRINTS and would read the perceptual count as
   *  "this mark is not there". */
  changedPixels: number;
  /** Mean absolute per-channel (R,G,B) delta across EVERY pixel, differing
   *  or not -- a magnitude signal pixelmatch's pass/fail count does not
   *  give. A diff that is 2% of pixels but each off by 250/255 (a real
   *  colour-family mismatch) reads very differently from 2% of pixels each
   *  off by 4/255 (AA fringe rounding), and diffPixelPct alone cannot tell
   *  those apart. */
  meanAbsChannelDelta: number;
  maxAbsChannelDelta: number;
  thresholdUsed: number;
  diffImagePath: string | null;
  /** GH-1780, REPORT ONLY: where the pixels that are not bit-identical sit, as the busiest `WHERE_CELL_PX`-pixel cells of the
   *  frame ("x1200,y750:48"), in capture coordinates (a region diff adds its own offset). Read it off a job log when the diff
   *  image itself cannot be fetched. No verdict reads this. */
  where?: readonly string[];
  /** GH-1780, REPORT ONLY: when a diff is tiny (at most `SAMPLE_WHEN_AT_MOST` pixels not bit-identical), the changed pixels
   *  themselves, as "x,y: r,g,b -> r,g,b" (baseline -> candidate), so a log alone says whether a stray pixel is a speck, a
   *  line's edge or a unit's colour. Empty for a big diff. No verdict reads it. */
  samples?: readonly string[];
}

/** `changeSamples` is only worth reading for a diff this small; a larger one is a cluster the `where` line already names. */
export const SAMPLE_WHEN_AT_MOST = 24;
/** How many changed pixels `changeSamples` lists. */
export const SAMPLE_MAX = 12;

/** The first `max` pixels (row by row) whose RGB differs between two RGBA buffers of one size, as "x,y: r,g,b -> r,g,b". */
export function changeSamples(
  a: Uint8Array,
  b: Uint8Array,
  width: number,
  height: number,
  opts: { max?: number; originX?: number; originY?: number } = {}
): string[] {
  const max = opts.max ?? SAMPLE_MAX;
  const ox = opts.originX ?? 0;
  const oy = opts.originY ?? 0;
  const out: string[] = [];
  for (let y = 0; y < height && out.length < max; y++) {
    for (let x = 0; x < width && out.length < max; x++) {
      const i = (y * width + x) << 2;
      if (a[i] === b[i] && a[i + 1] === b[i + 1] && a[i + 2] === b[i + 2]) continue;
      out.push(`${x + ox},${y + oy}: ${a[i]},${a[i + 1]},${a[i + 2]} -> ${b[i]},${b[i + 1]},${b[i + 2]}`);
    }
  }
  return out;
}

/** The side of a cell in `changeCells`, in pixels. */
export const WHERE_CELL_PX = 50;
/** How many cells `changeCells` reports. */
export const WHERE_TOP_CELLS = 8;

/**
 * The busiest `cell`-pixel cells of the pixels whose RGB differs between two RGBA buffers of one size, as "x<left>,y<top>:<count>",
 * most first (ties by position, so the line is stable). `originX`/`originY` shift the labels when the buffers are a crop.
 * Pure: it reads two buffers and decides nothing.
 */
export function changeCells(
  a: Uint8Array,
  b: Uint8Array,
  width: number,
  height: number,
  opts: { cell?: number; top?: number; originX?: number; originY?: number } = {}
): string[] {
  const cell = opts.cell ?? WHERE_CELL_PX;
  const top = opts.top ?? WHERE_TOP_CELLS;
  const ox = opts.originX ?? 0;
  const oy = opts.originY ?? 0;
  const counts = new Map<string, { x: number; y: number; n: number }>();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) << 2;
      if (a[i] === b[i] && a[i + 1] === b[i + 1] && a[i + 2] === b[i + 2]) continue;
      const cx = Math.floor(x / cell) * cell + ox;
      const cy = Math.floor(y / cell) * cell + oy;
      const key = `${cx},${cy}`;
      const hit = counts.get(key);
      if (hit) hit.n++;
      else counts.set(key, { x: cx, y: cy, n: 1 });
    }
  }
  return [...counts.values()]
    .sort((p, q) => q.n - p.n || p.y - q.y || p.x - q.x)
    .slice(0, top)
    .map((c) => `x${c.x},y${c.y}:${c.n}`);
}

function loadPng(path: string): PNG {
  const buf = readFileSync(path);
  return PNG.sync.read(buf);
}

// `computeDominantColorFraction` USED TO LIVE HERE, and it is gone rather than
// left as an unused export. It cropped one capture and reported what fraction
// of the crop was the single most common RGB colour -- the whole of
// `Scenario.groundTextureCheck`, the gate's only reference-free check. Textured
// open ground (`c38f770`) took that fraction from 0.94-0.96 to 0.2330 against a
// <0.95 budget, so it could no longer fire on the defect it was built for, or
// on anything (measured on both stored baselines, 6,721 and 6,667 distinct
// colours). Its replacement is the visible-toggle A/B in
// `three-baseline-gate.ts`, which asks whether a layer CONTRIBUTES pixels
// rather than what the pixels look like. Do not reintroduce an appearance
// statistic here without a defect it catches that the toggles do not.

/** Copies `region` out of `img` into a fresh RGBA buffer, alpha forced opaque
 *  (a canvas capture is always 255 already; forcing it keeps a cropped buffer
 *  comparable with one that came from a PNG encoder that dropped the channel). */
function cropPixels(img: PNG, region: Region): Uint8Array {
  const out = new Uint8Array(region.w * region.h * 4);
  for (let y = 0; y < region.h; y++) {
    for (let x = 0; x < region.w; x++) {
      const s = ((region.x + x) + (region.y + y) * img.width) << 2;
      const d = (x + y * region.w) << 2;
      out[d] = img.data[s];
      out[d + 1] = img.data[s + 1];
      out[d + 2] = img.data[s + 2];
      out[d + 3] = 255;
    }
  }
  return out;
}

export function computeDiff(
  baselinePath: string,
  candidatePath: string,
  opts: { outDir?: string; threshold?: number; diffFileName?: string; region?: Region } = {}
): DiffSummary {
  const threshold = opts.threshold ?? 0.1;
  const a = loadPng(baselinePath);
  const b = loadPng(candidatePath);

  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(
      `golden-diff: dimension mismatch -- ${baselinePath} is ${a.width}x${a.height}, ` +
        `${candidatePath} is ${b.width}x${b.height}. Both captures must use the same ` +
        `window size and canvas rect; see capture-protocol.ts.`
    );
  }

  // Region support exists because the noise measurement behind
  // `three-baseline-gate.ts` found the run-to-run instability in a capture is
  // NOT spread over the frame -- it sits in tight clusters around animating
  // units and real-time VFX, and everything else is bit-identical across
  // repeated captures. Diffing a declared stable sub-rectangle instead of the
  // whole frame took the open-ground scenario's own run-to-run noise from
  // 1762 differing pixels / 0.1544 meanAbsChannelDelta to 0 / 0.0000, which is
  // what makes a stored baseline usable there at all. See
  // `baseline.ts`'s BASELINES table for the measured per-scenario numbers.
  const region = opts.region ?? null;
  if (region) {
    if (
      region.x < 0 ||
      region.y < 0 ||
      region.w <= 0 ||
      region.h <= 0 ||
      region.x + region.w > a.width ||
      region.y + region.h > a.height
    ) {
      throw new Error(
        `golden-diff: region ${JSON.stringify(region)} falls outside the ${a.width}x${a.height} capture`
      );
    }
    a.data = Buffer.from(cropPixels(a, region));
    b.data = Buffer.from(cropPixels(b, region));
    a.width = region.w;
    a.height = region.h;
  }

  const { width, height } = a;
  const diff = new PNG({ width, height });
  const diffPixels = pixelmatch(a.data, b.data, diff.data, width, height, {
    threshold,
    // AA-pixel exclusion stays ON (pixelmatch default) rather than fought.
    // It is a heuristic (it compares each image's OWN local neighbourhood
    // for an AA-like pattern), not a guarantee it catches every edge pixel
    // that differs only by antialiasing.
  });

  // Magnitude pass, independent of pixelmatch's pass/fail count: mean/max
  // absolute per-channel delta over every pixel. RGB only (alpha is always
  // 255 for an opaque canvas capture; including it would dilute the signal
  // toward 0 for no reason).
  let sumAbsDelta = 0;
  let maxAbsDelta = 0;
  let changedPixels = 0;
  const totalPixels = width * height;
  for (let i = 0; i < a.data.length; i += 4) {
    let pixelMax = 0;
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(a.data[i + c] - b.data[i + c]);
      sumAbsDelta += d;
      if (d > maxAbsDelta) maxAbsDelta = d;
      if (d > pixelMax) pixelMax = d;
    }
    if (pixelMax > 0) changedPixels++;
  }
  const meanAbsChannelDelta = sumAbsDelta / (totalPixels * 3);

  let diffImagePath: string | null = null;
  if (opts.outDir) {
    mkdirSync(opts.outDir, { recursive: true });
    diffImagePath = `${opts.outDir}/${opts.diffFileName ?? 'diff.png'}`;
    writeFileSync(diffImagePath, PNG.sync.write(diff));
  }

  return {
    baseline: baselinePath,
    candidate: candidatePath,
    region,
    width,
    height,
    totalPixels,
    diffPixels,
    diffPixelPct: (diffPixels / totalPixels) * 100,
    changedPixels,
    meanAbsChannelDelta,
    maxAbsChannelDelta: maxAbsDelta,
    thresholdUsed: threshold,
    diffImagePath,
    where: changedPixels > 0 ? changeCells(a.data, b.data, width, height, { originX: region?.x ?? 0, originY: region?.y ?? 0 }) : [],
    samples:
      changedPixels > 0 && changedPixels <= SAMPLE_WHEN_AT_MOST
        ? changeSamples(a.data, b.data, width, height, { originX: region?.x ?? 0, originY: region?.y ?? 0 })
        : [],
  };
}

export function formatSummary(s: DiffSummary): string {
  return [
    `[golden-diff] ${s.baseline}  vs  ${s.candidate}`,
    `  ${s.width}x${s.height} = ${s.totalPixels} px, threshold=${s.thresholdUsed}` +
      (s.region ? `, region ${s.region.x},${s.region.y} ${s.region.w}x${s.region.h}` : ', whole frame'),
    `  differing pixels: ${s.diffPixels} (${s.diffPixelPct.toFixed(3)}%)`,
    `  pixels not bit-identical: ${s.changedPixels}`,
    `  mean |channel delta| over ALL pixels: ${s.meanAbsChannelDelta.toFixed(3)} / 255`,
    `  max  |channel delta|: ${s.maxAbsChannelDelta} / 255`,
    ...(s.where && s.where.length > 0 ? [`  where (${WHERE_CELL_PX} px cells, busiest first): ${s.where.join(' ')}`] : []),
    ...(s.samples && s.samples.length > 0 ? [`  changed pixels (x,y: baseline rgb -> candidate rgb): ${s.samples.join(' | ')}`] : []),
    s.diffImagePath ? `  diff image: ${s.diffImagePath}` : '  diff image: (not written -- pass outDir)',
  ].join('\n');
}

function parseArgs(argv: readonly string[]): {
  baseline: string;
  candidate: string;
  outDir?: string;
  threshold: number;
} {
  const positional = argv.filter((a) => !a.startsWith('--'));
  const flags = new Map(
    argv
      .filter((a) => a.startsWith('--'))
      .map((a) => {
        const [k, v] = a.slice(2).split('=');
        return [k, v ?? 'true'] as const;
      })
  );
  const [baseline, candidate, outDir] = positional;
  if (!baseline || !candidate) {
    console.error(
      'usage: tsx tools/src/golden-diff/diff.ts <baseline.png> <candidate.png> [outDir] [--threshold=0.1]'
    );
    process.exit(2);
  }
  return {
    baseline,
    candidate,
    outDir,
    threshold: flags.has('threshold') ? Number(flags.get('threshold')) : 0.1,
  };
}

async function main(): Promise<void> {
  const { baseline, candidate, outDir, threshold } = parseArgs(process.argv.slice(2));
  const summary = computeDiff(baseline, candidate, { outDir, threshold });
  console.log(formatSummary(summary));
  if (outDir) {
    writeFileSync(`${outDir}/summary.json`, JSON.stringify(summary, null, 2));
  }
}

// Only run as a CLI when invoked directly (tsx), not when imported by a test. tools/is-main.mjs (GH-2576): a
// hand-built `file://${argv[1]}` never matched under a space, a hash or a symlink, and the CLI exited 0 doing nothing.
if (isMain(import.meta.url, process.argv[1])) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
