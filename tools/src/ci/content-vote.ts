// GH-943 WebGPU-primary: the ONE thing the `visual-backends` CI job gates on (the lead's ruling of 7 Nov): frame CONTENT.
//
//   pnpm --filter @lions/tools exec tsx src/ci/content-vote.ts --captures=<dir> --log=<file> [--log=<file> ...]
//
// The job's arms are otherwise report-only (no baseline exists for a node arm; the parity bands are voted at the P1 sheet). What may fail a
// PR is a PICTURE that is not one, which PR 1085 taught `capture()` to refuse (`golden-diff/frame-content.ts`):
//   - any GPU validation error the page logged, or
//   - a frame that is black or near-constant (centre-region luma mean or std below 4).
// `capture()` throws a `[label] REFUSED (arm): gpu-validation: ...` / `... frame-content: ...` error. A report-only scenario (combat,
// dusk) catches it and the gate prints it as "CAPTURE FAILED (report-only, ...)", so the refusal is read from the LOGS: that sees both.
// Nothing else votes: not a backend refusal, not a baseline difference, not a parity band.
//
// And a vote with nothing to judge is not a pass: an arm that wrote no capture at all (the renderer threw at boot, the server never came
// up) drew nothing, which is the same finding as a black frame. `--captures` is the arm's output directory; no `.png` in it fails.
//
// GH-1226 S7 (design 2026-11-12 section 6, decision 11(a), the lead's call): ONE named layer check also votes on a node arm: `height-blend`. The gate's layer
// checks print FAIL and ship green (this job's gate step ends in `exit 0`), and a reference-free check that needs no blessed baseline is the one kind of
// reading this vote can add without moving the 7 Nov ruling's line: a layer check of a NAMED layer that reads `-> FAIL` on the node arm fails the vote. The
// vote refuses to pass vacuously here too: `main` counts the lines the arm MUST have printed (`expectedLayerLines`, from `BASELINES`), and fewer is a failure.
//
// Exit codes: 0 every log is clean and the arm captured something; 1 a content refusal, a voted layer check that read FAIL, or no captures; 2 usage (no log, unreadable file).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASELINES, checksForArm } from '../golden-diff/baseline';
import { isContentRefusalLine } from '../golden-diff/frame-content';
import { HEIGHT_BLEND_LAYER } from '../golden-diff/height-blend-gate';
import { isMain } from '../../is-main.mjs';

/** The layer checks that vote on a node arm (GH-1226 decision 11(a)). */
export const VOTED_LAYERS: readonly string[] = [HEIGHT_BLEND_LAYER];

/** The gate's line for a layer check: `[three-baseline] scenario "<id>" layer "<name>": hiding it moved ... -> PASS|FAIL [...]`. */
const LAYER_LINE = /scenario "([^"]+)" layer "([^"]+)": hiding it moved .* -> (PASS|FAIL)\b/;

export interface LayerLine {
  readonly scenario: string;
  readonly layer: string;
  readonly verdict: 'PASS' | 'FAIL';
}

/** Every layer-check line of the voted layers in `lines`. */
export function votedLayerLines(lines: readonly string[], layers: readonly string[] = VOTED_LAYERS): LayerLine[] {
  const out: LayerLine[] = [];
  for (const l of lines) {
    const m = LAYER_LINE.exec(l);
    if (m !== null && layers.includes(m[2] as string)) out.push({ scenario: m[1] as string, layer: m[2] as string, verdict: m[3] as 'PASS' | 'FAIL' });
  }
  return out;
}

/** How many voted-layer checks a node arm (`webgl2` or `webgpu`) is declared to run: the lines it must print. Read from the gate's own table, not typed here. */
export function expectedLayerLines(layers: readonly string[] = VOTED_LAYERS): number {
  let n = 0;
  for (const spec of Object.values(BASELINES)) n += checksForArm(spec, 'webgpu').filter((c) => layers.includes(c.layer)).length;
  return n;
}

export interface ContentVoteInput {
  readonly logs: readonly { readonly name: string; readonly lines: readonly string[] }[];
  /** How many capture PNGs the arm wrote. */
  readonly captures: number;
  /** GH-1226 S7: when set, the voted layer checks must have printed at least this many lines (a vote that read none passes vacuously), and none may read FAIL. */
  readonly expectedLayerLines?: number;
}

export interface ContentVoteResult {
  readonly ok: boolean;
  /** One sentence per reason, each naming where it was read. */
  readonly failures: readonly string[];
}

/** How many refusal lines are quoted per log (the first is the finding; the rest are the count). */
const QUOTED = 3;

export function contentVote(input: ContentVoteInput): ContentVoteResult {
  const failures: string[] = [];
  for (const log of input.logs) {
    const hits = log.lines.filter(isContentRefusalLine);
    if (hits.length === 0) continue;
    const shown = hits.slice(0, QUOTED).map((l) => `    ${l.trim().slice(0, 300)}`).join('\n');
    failures.push(`${log.name}: ${hits.length} content refusal line(s) (a GPU validation error or a black / near-constant frame):\n${shown}`);
  }
  if (input.expectedLayerLines !== undefined) {
    const all = input.logs.flatMap((log) => votedLayerLines(log.lines).map((l) => ({ log: log.name, ...l })));
    const failed = all.filter((l) => l.verdict === 'FAIL');
    if (failed.length > 0) {
      const shown = failed.slice(0, QUOTED).map((l) => `    ${l.scenario}: layer "${l.layer}" read FAIL (${l.log})`).join('\n');
      failures.push(`${failed.length} voted layer check(s) read FAIL on this node arm (GH-1226 decision 11: the height-blend checks vote here):\n${shown}`);
    }
    if (all.length < input.expectedLayerLines) {
      failures.push(`the voted layer checks printed ${all.length} line(s), fewer than the ${input.expectedLayerLines} this arm is declared to run: a vote that read none of them passes vacuously`);
    }
  }
  if (input.captures === 0) failures.push('no captures: the arm wrote no picture, so it drew nothing (a vote with nothing to judge is not a pass)');
  return { ok: failures.length === 0, failures };
}

/** The `.png` files under a directory, recursively; a missing directory has none. */
export function countPngs(dir: string): number {
  if (!existsSync(dir)) return 0;
  let n = 0;
  for (const entry of readdirSync(dir)) {
    const p = path.join(dir, entry);
    if (statSync(p).isDirectory()) n += countPngs(p);
    else if (entry.toLowerCase().endsWith('.png')) n++;
  }
  return n;
}

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function main(argv: readonly string[]): number {
  const values = (name: string): string[] => argv.filter((a) => a.startsWith(`--${name}=`)).map((a) => a.slice(name.length + 3));
  const logFiles = values('log');
  const captureDir = values('captures')[0];
  if (logFiles.length === 0 || captureDir === undefined) {
    console.error('[content-vote] usage: content-vote.ts --captures=<dir> --log=<file> [--log=<file> ...]');
    return 2;
  }
  const logs: { name: string; lines: string[] }[] = [];
  for (const f of logFiles) {
    const file = path.resolve(REPO_ROOT, f);
    if (!existsSync(file)) {
      console.error(`[content-vote] ${f}: no such log (the step that writes it did not run)`);
      return 2;
    }
    logs.push({ name: f, lines: readFileSync(file, 'utf8').split('\n') });
  }
  const captures = countPngs(path.resolve(REPO_ROOT, captureDir));
  const result = contentVote({ logs, captures, expectedLayerLines: expectedLayerLines() });
  console.log(`[content-vote] ${logs.length} log(s), ${captures} capture(s) in ${captureDir}`);
  if (result.ok) {
    console.log('[content-vote] PASS: no GPU validation error, no black or near-constant frame, and every voted layer check read PASS');
    return 0;
  }
  for (const f of result.failures) console.log(`[content-vote] FAIL: ${f}`);
  return 1;
}

if (isMain(import.meta.url, process.argv[1])) process.exitCode = main(process.argv.slice(2));
