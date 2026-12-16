// The `gates` aggregate of .github/workflows/ci.yml. `gates` is a REQUIRED status check in the `dev` ruleset, so it stays a
// job of that exact name; the work it used to do now runs in the slices it `needs`. This file is what makes it mean something:
//
//   node tools/ci/gates-aggregate.mjs check --counts-dir=<dir>   (env NEEDS_JSON = toJSON(needs))
//   node tools/ci/gates-aggregate.mjs count --json=<vitest json> --shard=<k> --total=<N> --out=<file>
//
// `check` is red unless EVERY slice in SLICES is present in `needs` with result `success` (failure, cancelled and skipped are
// all red: with `if: always()` a skipped aggregate would otherwise count as passing), and every test shard from 1 to N wrote a
// count file, all agreeing on N, each a positive integer. A shard that ran zero test files exits green from vitest itself
// (`--passWithNoTests` is not even needed with an empty shard), which is the failure this guards.
//
// A DRAFT pull request (GH-2546 round 2: `check --draft=true`) runs no slice: each is skipped at the job level until the PR is
// marked ready for review, which starts a full run. `check --draft=true` is ALWAYS red, by design: it reports, so the
// required name is never missing on a draft, but never green. A draft's run sits on the same head sha as the run that
// `ready_for_review` starts, and the ready run's `gates` check is not created until its slices finish (~30 min); a GREEN
// placeholder would stand in for it all that while, and again if the draft's run were re-run later (its payload still says
// draft). A draft cannot merge, so red costs nothing there. Its summary says the PR is a draft and lists each slice's result.
// Any other spelling of the flag is a usage error (exit 2).
//
// Slice map (old `gates` step -> new home):
//   gates-core     three parts, one job since GH-2546 round 2:
//                  static: pnpm audit, lint, typecheck, validate:data, portrait manifest, provenance register, commercial
//                          cut test, blend source root test (GH-2449), encode:meshes --check, validate:ui, build,
//                          webgpu:bundle, twin check (was gates-static)
//                  audio:  ffmpeg, validate:audio, Playwright Chromium, audio:mix (was gates-audio)
//                  sim:    the six validate_balance.py runs, pnpm balance, snapshot:witness --self-check, perf:units (was gates-sim)
//   gates-test     pnpm test, as `vitest run --shard=k/N` (minus the files gates-heldout runs)
//   gates-heldout  tools/src/tel_marum_heldout.test.ts alone (GH-2032: ~15 min of versus games, too long for a shard)
//   gates-meshes   Blender install, validate:meshes
//   gates-playtest pnpm playtest (alone: the longest single step)
import { readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The slices `gates` must `need`. tools/src/ci/gates-aggregate.test.ts pins this against ci.yml's `needs:` list. */
export const SLICES = ['gates-core', 'gates-test', 'gates-heldout', 'gates-meshes', 'gates-playtest'];

/** The count-file name for shard k of N. */
export const countFileName = (k, n) => `shard-${k}-of-${n}.count`;

/**
 * Number of test files a vitest `--reporter=json` document reports: one `testResults` entry per file.
 * Throws on anything that is not that document, so an empty or truncated file cannot read as a count.
 */
export function countFilesFromJson(text) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    throw new Error(`vitest json is not JSON: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
  }
  if (!doc || !Array.isArray(doc.testResults)) throw new Error('vitest json has no testResults array');
  return doc.testResults.length;
}

/**
 * The verdict. `needs` is the parsed `toJSON(needs)` ({ id: { result } }); `counts` maps a count file's name to its text
 * (so a missing file is simply absent). Returns { ok, problems, summary }.
 */
export function decide({ needs, counts, slices = SLICES }) {
  const problems = [];
  const summary = [];
  for (const id of slices) {
    const result = needs && needs[id] ? needs[id].result : undefined;
    summary.push(`${id}: ${result ?? 'MISSING'}`);
    if (result !== 'success') problems.push(`${id} did not succeed (${result ?? 'missing from needs'})`);
  }
  const names = Object.keys(counts ?? {});
  const parsed = names.map((name) => ({ name, m: /^shard-(\d+)-of-(\d+)\.count$/.exec(name) }));
  const bad = parsed.filter((p) => !p.m).map((p) => p.name);
  for (const b of bad) problems.push(`unexpected count file ${b}`);
  const good = parsed.filter((p) => p.m);
  const totals = [...new Set(good.map((p) => Number(p.m[2])))];
  if (good.length === 0) {
    problems.push('no test shard wrote a file count');
  } else if (totals.length !== 1) {
    problems.push(`shard count files disagree on the total: ${totals.join(', ')}`);
  } else {
    const n = totals[0];
    for (let k = 1; k <= n; k += 1) {
      const text = counts[countFileName(k, n)];
      if (text === undefined) {
        problems.push(`shard ${k}/${n} wrote no count`);
        continue;
      }
      const t = String(text).trim();
      if (!/^\d+$/.test(t)) {
        problems.push(`shard ${k}/${n} count is "${t}", not an integer`);
        continue;
      }
      summary.push(`shard ${k}/${n}: ${t} test files`);
      if (Number(t) < 1) problems.push(`shard ${k}/${n} ran zero test files`);
    }
    for (const p of good) {
      if (Number(p.m[1]) < 1 || Number(p.m[1]) > n) problems.push(`count file ${p.name} is outside 1..${n}`);
    }
  }
  return { ok: problems.length === 0, problems, summary };
}

/**
 * The verdict on a DRAFT pull request's run, where every slice is skipped by design: ALWAYS red (see the header: a green draft
 * check could stand in for the ready run's), with the reason first and then any slice that did not skip or succeed. Shared with
 * visual-aggregate.mjs. Returns { ok: false, problems, summary }.
 */
export function decideDraft({ needs, slices }) {
  const problems = [DRAFT_REASON];
  const summary = ['draft pull request: the slices do not run until it is marked ready for review'];
  for (const id of slices) {
    const result = needs && needs[id] ? needs[id].result : undefined;
    summary.push(`${id}: ${result ?? 'MISSING'}`);
    if (result !== 'skipped' && result !== 'success') problems.push(`${id} on a draft: ${result ?? 'missing from needs'} (skipped or success expected)`);
  }
  return { ok: false, problems, summary };
}

/** The first problem of every draft verdict. */
export const DRAFT_REASON =
  'draft pull request: no gate ran, so this check is red on purpose (a green one could stand in for the real run); mark the PR ready for review to run them';

/** The `--draft=` flag: true only for exactly `true`; absent is false; anything else is null (a usage error). */
export function draftFlag(argv) {
  const v = arg(argv, 'draft');
  if (v === undefined || v === 'false') return false;
  if (v === 'true') return true;
  return null;
}

function arg(argv, name) {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}

function readCounts(dir) {
  const out = {};
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out; // no directory: no artifacts came down; decide() says so
  }
  for (const f of entries) out[f] = readFileSync(`${dir}/${f}`, 'utf8');
  return out;
}

function main(argv) {
  const [cmd] = argv;
  if (cmd === 'count') {
    const json = arg(argv, 'json');
    const shard = Number(arg(argv, 'shard'));
    const total = Number(arg(argv, 'total'));
    const out = arg(argv, 'out');
    if (!json || !out || !Number.isInteger(shard) || !Number.isInteger(total)) {
      console.error('usage: count --json=<file> --shard=<k> --total=<N> --out=<file>');
      return 2;
    }
    const n = countFilesFromJson(readFileSync(json, 'utf8'));
    console.log(`shard ${shard}/${total} ran ${n} test files`);
    if (basename(out) !== countFileName(shard, total)) {
      console.error(`::error::count file must be named ${countFileName(shard, total)}`);
      return 2;
    }
    writeFileSync(out, `${n}\n`);
    if (n < 1) {
      console.error(`::error::shard ${shard}/${total} ran zero test files`);
      return 1;
    }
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
    const draft = draftFlag(argv);
    if (draft === null) {
      console.error(`::error::--draft must be true or false, not "${arg(argv, 'draft')}"`);
      return 2;
    }
    const v = draft ? decideDraft({ needs, slices: SLICES }) : decide({ needs, counts: readCounts(arg(argv, 'counts-dir') ?? 'shard-counts') });
    for (const line of v.summary) console.log(line);
    for (const p of v.problems) console.error(`::error::${p}`);
    return v.ok ? 0 : 1;
  }
  console.error('usage: gates-aggregate.mjs check|count ...');
  return 2;
}

/**
 * True when this module is the script node was asked to run. Compares real paths, so a symlinked path or one with a
 * space (which `file://${argv[1]}` spells differently from import.meta.url) still runs: that comparison used to exit 0
 * doing nothing, which for a required check is a silent green.
 */
export function isEntry(moduleUrl, argv1) {
  if (!argv1) return false;
  try {
    return realpathSync(fileURLToPath(moduleUrl)) === realpathSync(argv1);
  } catch {
    return false;
  }
}

if (isEntry(import.meta.url, process.argv[1])) process.exit(main(process.argv.slice(2)));
