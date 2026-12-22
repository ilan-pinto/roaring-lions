// The `visual` aggregate of .github/workflows/ci.yml. `visual` is a check the gatekeeper requires by name
// (tools/factory/gatekeeper.mjs REQUIRED_RUNS), so it stays a job of that exact name; its work now runs in the slices it
// `needs`:
//
//   visual-scenes (k/N)   `pnpm golden-baseline -- --scenario=<group k>`: the scenarios of tools/ci/visual-shards.json's
//                         group k, each with its layer A/Bs, against the same committed baseline (and the screen checks,
//                         which every gate run makes)
//   visual-engines        `pnpm net:engines`, three engines, one hash
//   visual-routes         `pnpm ui:routes`
// `visual-shots` (ui:shots and its index) is report-only and NOT a slice: its steps never fail the run, and `visual` does
// not wait for it.
//
//   node tools/ci/visual-aggregate.mjs group --shard=<k> --total=<N>                 prints group k as id,id,...
//   node tools/ci/visual-aggregate.mjs record --log=<f> --exit=<code> --shard=<k> --total=<N> --out=<f>
//   node tools/ci/visual-aggregate.mjs check --records-dir=<dir> [--draft=true] [--frame=false]   (env NEEDS_JSON = toJSON(needs))
//
// `check` is red unless every slice succeeded AND every shard 1..N wrote a record that:
//   - ran exactly the scenarios of its group (a shard that ran something else, or nothing, is red);
//   - has no FAIL line;
//   - exited 0 having COMPARED at least one scenario (a PASS line). A shard that compared zero is red.
// The one soft case is the gate's exit 3, "no baseline for this capture environment": every shard shares one environment,
// so it is soft (green, with the warning each shard already wrote) only when EVERY shard says it. Shards that disagree
// about whether a baseline exists are red.
//
// GH-2546 round 3 (the lead, 16 Dec): a pull request that changes nothing that can change a frame skips the slices (ci.yml's
// `changes` job, its `visual` output). `check --frame=false` says so, and is green when every slice is present in `needs` and
// none failed or was cancelled (skipped or success), with no records required. Only exactly `false` does this: absent or
// `true` is the full check, and any other value is a usage error (exit 2). A draft (`--draft=true`) is red whatever --frame says.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { decideDraft, draftFlag } from './gates-aggregate.mjs';
import { isMain } from '../is-main.mjs';

export const SHARDS_PATH = new URL('./visual-shards.json', import.meta.url);

/** The slices `visual` must `need` (with `changes`, for --frame). tools/src/ci/visual-aggregate.test.ts pins this against ci.yml's `needs:` list. */
export const SLICES = ['visual-scenes', 'visual-engines', 'visual-routes'];

export const EXIT_OK = 0;
export const EXIT_NO_BASELINE = 3;

/** The record file name for shard k of N. */
export const recordFileName = (k, n) => `shard-${k}-of-${n}.json`;

export function readGroups(path = SHARDS_PATH) {
  const doc = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(doc.groups) || doc.groups.length === 0) throw new Error('visual-shards.json has no groups');
  return doc.groups;
}

/**
 * The scenario statuses in a gate log: the lines after the LAST `==== summary` header, `  <id>: <STATUS> -- ...`, with
 * STATUS one of PASS, FAIL, NOT COMPARED, report-only. Anything before the summary (a capture line that happens to
 * look like one) is not read.
 */
export function parseSummary(log) {
  const at = log.lastIndexOf('==== summary');
  if (at < 0) return {};
  const out = {};
  for (const line of log.slice(at).split('\n').slice(1)) {
    const m = /^\s+([a-z][a-z0-9-]*): (PASS|FAIL|NOT COMPARED|report-only) -- /.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

/**
 * The verdict. `needs` is the parsed `toJSON(needs)`; `records` maps a record file's name to its parsed JSON (a missing
 * file is absent); `groups` is the shard plan. Returns { ok, problems, summary, noBaseline }.
 */
export function decide({ needs, records, groups, slices = SLICES }) {
  const problems = [];
  const summary = [];
  for (const id of slices) {
    const result = needs && needs[id] ? needs[id].result : undefined;
    summary.push(`${id}: ${result ?? 'MISSING'}`);
    if (result !== 'success') problems.push(`${id} did not succeed (${result ?? 'missing from needs'})`);
  }
  const n = groups.length;
  const expected = new Set(groups.map((_, i) => recordFileName(i + 1, n)));
  for (const name of Object.keys(records ?? {})) if (!expected.has(name)) problems.push(`unexpected record ${name}`);
  const exits = [];
  for (let k = 1; k <= n; k += 1) {
    const r = (records ?? {})[recordFileName(k, n)];
    if (r === undefined) {
      problems.push(`shard ${k}/${n} wrote no record`);
      continue;
    }
    const ran = Object.keys(r.scenarios ?? {}).sort();
    const want = [...groups[k - 1]].sort();
    if (ran.join(',') !== want.join(',')) problems.push(`shard ${k}/${n} ran [${ran.join(', ')}], but its group is [${want.join(', ')}]`);
    const statuses = Object.values(r.scenarios ?? {});
    const failed = Object.entries(r.scenarios ?? {}).filter(([, s]) => s === 'FAIL').map(([id]) => id);
    if (failed.length) problems.push(`shard ${k}/${n}: ${failed.join(', ')} FAILED`);
    const passed = statuses.filter((s) => s === 'PASS').length;
    summary.push(`shard ${k}/${n}: exit ${r.exit}, ${passed} compared and passed, ${statuses.length} reported`);
    exits.push(r.exit);
    if (r.exit === EXIT_OK && passed < 1) problems.push(`shard ${k}/${n} compared zero scenarios`);
    if (r.exit !== EXIT_OK && r.exit !== EXIT_NO_BASELINE) problems.push(`shard ${k}/${n} exited ${r.exit}`);
  }
  const noBaselineCount = exits.filter((e) => e === EXIT_NO_BASELINE).length;
  const noBaseline = exits.length === n && noBaselineCount === n;
  if (noBaselineCount > 0 && !noBaseline) problems.push(`shards disagree on whether a baseline exists: ${noBaselineCount} of ${n} found none`);
  return { ok: problems.length === 0, problems, summary, noBaseline };
}

function arg(argv, name) {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}

function readRecords(dir) {
  const out = {};
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out; // no directory: no record came down; decide() says so
  }
  for (const f of entries) {
    try {
      out[f] = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
    } catch {
      out[f] = { exit: -1, scenarios: {} };
    }
  }
  return out;
}

function main(argv) {
  const [cmd] = argv;
  const shard = Number(arg(argv, 'shard'));
  const total = Number(arg(argv, 'total'));
  if (cmd === 'group') {
    const groups = readGroups();
    if (!Number.isInteger(shard) || !Number.isInteger(total) || total !== groups.length || shard < 1 || shard > total) {
      console.error(`::error::visual-scenes shard ${arg(argv, 'shard')}/${arg(argv, 'total')} does not match visual-shards.json's ${groups.length} groups`);
      return 2;
    }
    console.log(groups[shard - 1].join(','));
    return 0;
  }
  if (cmd === 'record') {
    const log = arg(argv, 'log');
    const out = arg(argv, 'out');
    const exit = Number(arg(argv, 'exit'));
    if (!log || !out || !Number.isInteger(exit) || !Number.isInteger(shard) || !Number.isInteger(total)) {
      console.error('usage: record --log=<file> --exit=<code> --shard=<k> --total=<N> --out=<file>');
      return 2;
    }
    if (basename(out) !== recordFileName(shard, total)) {
      console.error(`::error::record file must be named ${recordFileName(shard, total)}`);
      return 2;
    }
    let text = '';
    try {
      text = readFileSync(log, 'utf8');
    } catch {
      // no log: an empty record, which check() calls red
    }
    const scenarios = parseSummary(text);
    writeFileSync(out, `${JSON.stringify({ shard, total, exit, scenarios })}\n`);
    console.log(`shard ${shard}/${total}: exit ${exit}, ${Object.keys(scenarios).length} scenarios in the summary`);
    return 0;
  }
  if (cmd === 'check') {
    let needs;
    try {
      needs = JSON.parse(process.env.NEEDS_JSON ?? '');
    } catch {
      console.error('::error::NEEDS_JSON is not JSON');
      return 2;
    }
    // GH-2546 round 2: on a draft pull request no slice runs, and the verdict is red by design (gates-aggregate.mjs's decideDraft, shared).
    const draft = draftFlag(argv);
    if (draft === null) {
      console.error(`::error::--draft must be true or false, not "${arg(argv, 'draft')}"`);
      return 2;
    }
    const frame = frameFlag(argv);
    if (frame === null) {
      console.error(`::error::--frame must be true or false, not "${arg(argv, 'frame')}"`);
      return 2;
    }
    const v = draft
      ? { ...decideDraft({ needs, slices: SLICES }), noBaseline: false }
      : !frame
        ? { ...decideNoFrame({ needs, slices: SLICES }), noBaseline: false }
        : decide({ needs, records: readRecords(arg(argv, 'records-dir') ?? 'visual-records'), groups: readGroups() });
    for (const line of v.summary) console.log(line);
    if (v.ok && v.noBaseline) console.log('::warning::every visual-scenes shard found no baseline for this runner, so nothing was compared (see the shards).');
    for (const p of v.problems) console.error(`::error::${p}`);
    return v.ok ? 0 : 1;
  }
  console.error('usage: visual-aggregate.mjs group|record|check ...');
  return 2;
}

/**
 * The verdict on a ready pull request that changes nothing that can change a frame, whose slices skipped by design: green when
 * every slice is present in `needs` with result skipped or success. A failed, cancelled or missing slice is red.
 */
export function decideNoFrame({ needs, slices = SLICES }) {
  const problems = [];
  const summary = ['this pull request changes nothing that can change a frame (ci.yml `changes`, output `visual`): the slices did not run'];
  for (const id of slices) {
    const result = needs && needs[id] ? needs[id].result : undefined;
    summary.push(`${id}: ${result ?? 'MISSING'}`);
    if (result !== 'skipped' && result !== 'success') problems.push(`${id}: ${result ?? 'missing from needs'} (skipped or success expected when no frame path changed)`);
  }
  return { ok: problems.length === 0, problems, summary };
}

/** The `--frame=` flag: false only for exactly `false`; absent or `true` is true; anything else is null (a usage error). */
export function frameFlag(argv) {
  const hit = argv.find((a) => a.startsWith('--frame='));
  if (hit === undefined) return true;
  const v = hit.slice('--frame='.length);
  if (v === 'true') return true;
  if (v === 'false') return false;
  return null;
}

if (isMain(import.meta.url, process.argv[1])) process.exit(main(process.argv.slice(2)));
