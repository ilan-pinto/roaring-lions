// GH-33 (GDD §9, balance protection): post the balance sim's results as ONE pull request comment when unit data changes, and
// update that comment in place on a re-run.
//
// Two workflows, so no secret and no write permission ever meets a pull request's code (forks included):
// - `.github/workflows/balance-report.yml` (`pull_request`, read-only) runs `collect` on the PR's code: the same lines CI's
//   `gates-sim` runs (`pnpm balance` and the six `validate_balance.py` lines, each with `--report` so every unit's deviation is
//   printed), and uploads what they printed, their exit codes, and the PR number and head sha as an artifact. It always
//   succeeds: it reports and never gates a merge.
// - `.github/workflows/balance-report-post.yml` (`workflow_run`, which GitHub runs from the DEFAULT branch's copy) runs `post`:
//   it reads that artifact as DATA (JSON and text, never executed), checks that the PR's live head is the commit the run
//   measured, renders the comment itself from what it can parse (numbers, ids, a closed set of verdicts) plus each run's
//   output sanitised inside a code block, and upserts the one comment that carries `MARKER`.
//
// `renderComment`, `upsertComment` and the parsers are pure or take an injected API, and are tested with literals
// (tools/src/ci/balance-report.test.ts). Node built-ins only, so neither workflow needs an install to post.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isMain } from '../is-main.mjs';

/** The one comment this posts is the one that carries this marker (and was written by the Actions bot). */
export const MARKER = '<!-- balance-report:gh33 -->';
/** The bot whose comment is edited: a marker in anyone else's comment is quoted text, never this comment. */
export const BOT_LOGIN = 'github-actions[bot]';
/** The artifact's name and its one file. */
export const ARTIFACT = 'balance-report';
export const REPORT_FILE = 'balance-report.json';
/** The schema version of that file. */
export const REPORT_VERSION = 1;

const SPECIAL = ['--also', 'docs/campaign/special_units/e5', '--also', 'docs/campaign/special_units/gh709', '--also', 'docs/campaign/special_units/gh1382', '--also', 'docs/campaign/special_units/gh57'];
const MAX_TIER = ['--max-tier', '--upgrade-cost-factor', '0.02'];
/**
 * What `collect` runs, in order: `gates-sim`'s lines (ci.yml), the curve checks with `--report` added so every deviation prints.
 * The post side reads its labels from HERE (its own copy, on the default branch), by index, never from the artifact.
 */
export const COMMANDS = [
  { label: 'Backtest: win rates (pnpm balance)', kind: 'backtest', argv: ['pnpm', 'balance'] },
  { label: 'Cost curve: shipped roster', kind: 'curve', argv: ['python', 'tools/validate_balance.py', '--units', 'data/units', '--report'] },
  { label: 'Cost curve: shipped plus staged units', kind: 'curve', argv: ['python', 'tools/validate_balance.py', '--units', 'data/units', ...SPECIAL, '--report'] },
  { label: 'Cost curve: max tier, branch 1', kind: 'curve', argv: ['python', 'tools/validate_balance.py', '--units', 'data/units', ...MAX_TIER, '--branch=1', '--report'] },
  { label: 'Cost curve: max tier, branch 2', kind: 'curve', argv: ['python', 'tools/validate_balance.py', '--units', 'data/units', ...MAX_TIER, '--branch=2', '--report'] },
  { label: 'Cost curve: staged, max tier, branch 1', kind: 'curve', argv: ['python', 'tools/validate_balance.py', '--units', 'data/units', ...SPECIAL, ...MAX_TIER, '--branch=1', '--report'] },
  { label: 'Cost curve: staged, max tier, branch 2', kind: 'curve', argv: ['python', 'tools/validate_balance.py', '--units', 'data/units', ...SPECIAL, ...MAX_TIER, '--branch=2', '--report'] },
];

/** Caps, so a run that prints without end (or a hostile one) cannot make a comment GitHub refuses (65,536 characters). */
export const OUTPUT_CAP = 6_000;
export const TOP_DEVIATIONS = 8;
export const BODY_CAP = 60_000;
/** The largest artifact file `post` will parse (GH-2555 F2). An honest one is at most about 1.4 MB: seven runs, each cut to its
 *  last 200,000 characters by `collect`. A larger file is refused before it is read, so it can only fail the job. */
export const REPORT_MAX_BYTES = 4 * 1024 * 1024;

/** The cost-curve tolerance `validate_balance.py` gates at (its `--tolerance` default), for marking rows in the table. */
export const TOLERANCE = 0.18;

/** Text safe inside a fenced code block: no backtick (it could close the fence), no control character but a newline, capped to
 *  the LAST `cap` characters (a run's verdict is at its end). Pure. */
export function fenceSafe(text, cap = OUTPUT_CAP) {
  const clean = String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/`/g, "'")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, '');
  return clean.length > cap ? `[... ${clean.length - cap} earlier characters cut]\n${clean.slice(clean.length - cap)}` : clean;
}

/** A table cell from free text: a closed character set (no markup, no mention, no link), `|` escaped, capped. `:` and `/`
 *  come out as look-alikes (U+2236 ratio, U+2215 division slash), so no `scheme://` an artifact plants can be auto-linked,
 *  while a target's `2:1` still reads. GitHub also auto-links a bare `www.` with no scheme, so the dot after every `www`,
 *  in any case, comes out as U+2024 (one dot leader); every other dot stays a dot (GH-2570). It also links two references
 *  to this repository's own pages: a whole word of seven or more hex digits (a commit) and `GH-<digits>`, in any case (an
 *  issue). The first gets a U+2060 word joiner after every sixth digit, so no run of seven is left and the number reads the
 *  same; the second's hyphen comes out as U+2011, a non-breaking hyphen (GH-2555). Pure. */
export function cellSafe(text, cap = 80) {
  const s = String(text)
    .replace(/[^A-Za-z0-9 .,:;%+\-/()=~'§_×±≤≥·<>]/g, '?')
    .replace(/</g, '‹')
    .replace(/>/g, '›')
    .replace(/:/g, '\u2236')
    .replace(/\//g, '\u2215')
    .replace(/(www)\./gi, '$1\u2024')
    .replace(/(?<![A-Za-z0-9_])[0-9A-Fa-f]{7,}(?![A-Za-z0-9_])/g, (run) => run.replace(/[0-9A-Fa-f]{6}(?=[0-9A-Fa-f])/g, '$&\u2060'))
    .replace(/(?<![A-Za-z0-9_])(gh)-(?=\d)/gi, '$1\u2011');
  return s.length > cap ? `${s.slice(0, cap - 1)}…` : s;
}

/** The win-rate tables `pnpm balance` printed (`harness.ts`'s `report`): one per roster label, each target's verdict,
 *  measured value and target band. Pure. */
export function parseBacktest(text) {
  const tables = [];
  let current = null;
  for (const line of String(text).split('\n')) {
    const head = /^GDD §5\.7 validation targets — (.+)$/.exec(line);
    if (head) {
      current = { label: head[1].trim(), rows: [] };
      tables.push(current);
      continue;
    }
    const row = /^(PASS|FAIL) {2}(.+?)\s+measured (.+) {2}\(target (.+)\)$/.exec(line);
    if (row && current) current.rows.push({ pass: row[1] === 'PASS', name: row[2].trim(), measured: row[3].trim(), target: row[4].trim() });
  }
  return tables;
}

/** The `--report` table `validate_balance.py` printed: one row per unit, its deviation from the fitted curve. Pure. */
export function parseCurve(text) {
  const rows = [];
  for (const line of String(text).split('\n')) {
    const m = /^([a-z0-9_]+)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+)\s+(-?\d+)\s+([+-]\d+(?:\.\d+)?)%$/.exec(line.trim());
    if (m) rows.push({ unit: m[1], power: Number(m[2]), cost: Number(m[3]), expected: Number(m[4]), dev: Number(m[5]) / 100 });
  }
  const passed = /^balance gate passed:/m.test(text);
  const failed = /^BALANCE GATE FAILED/m.test(text);
  const refused = /^max-tier pass refused:/m.test(text);
  return { rows, verdict: failed ? 'off the curve' : passed ? 'within tolerance' : refused ? 'refused' : 'no verdict printed' };
}

const pct = (d) => `${d >= 0 ? '+' : ''}${(d * 100).toFixed(1)}%`;

/** Whether `report` is a well-formed artifact for `pr`. Returns the problem, or null. Pure. */
export function reportProblem(report) {
  if (typeof report !== 'object' || report === null) return 'not an object';
  if (report.version !== REPORT_VERSION) return `version ${String(report.version)}, not ${REPORT_VERSION}`;
  if (!Number.isInteger(report.pr) || report.pr <= 0) return 'no pull request number';
  if (typeof report.head_sha !== 'string' || !/^[0-9a-f]{40}$/.test(report.head_sha)) return 'no head sha';
  if (!Array.isArray(report.runs) || report.runs.length !== COMMANDS.length) return `${COMMANDS.length} runs expected`;
  for (const r of report.runs) {
    if (typeof r !== 'object' || r === null || typeof r.output !== 'string' || !(r.exit === null || Number.isInteger(r.exit))) return 'a malformed run';
  }
  return null;
}

/**
 * The comment, rendered by the TRUSTED side from the artifact. Labels come from `COMMANDS` (this copy), tables from what the
 * parsers can read, and each run's output only inside a fenced block after `fenceSafe`; cut by `capBody` at `cap` (`BODY_CAP`
 * unless a test asks for the whole). Pure.
 */
export function renderComment(report, { runUrl = '', cap = BODY_CAP } = {}) {
  const out = [MARKER, '## Balance report (GH-33)', ''];
  out.push(`Measured at \`${report.head_sha.slice(0, 9)}\`. It reports and gates nothing: CI's \`gates-sim\` job is the gate.`);
  if (/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+$/.test(runUrl)) out.push(`The run: ${runUrl}`);
  out.push('');
  COMMANDS.forEach((cmd, i) => {
    const run = report.runs[i];
    const exit = run.exit === null ? 'no exit code' : `exit ${run.exit}`;
    out.push(`### ${cmd.label} (${exit})`, '');
    if (cmd.kind === 'backtest') {
      const tables = parseBacktest(run.output);
      if (tables.length === 0) out.push('No win-rate table was printed.', '');
      for (const t of tables) {
        const met = t.rows.every((r) => r.pass);
        out.push(`**${cellSafe(t.label)}**: ${met ? 'all targets met' : `${t.rows.filter((r) => !r.pass).length} target(s) missed`}`, '');
        out.push('| | Target | Measured | Band |', '|---|---|---|---|');
        for (const r of t.rows) out.push(`| ${r.pass ? 'PASS' : '**FAIL**'} | ${cellSafe(r.name)} | ${cellSafe(r.measured)} | ${cellSafe(r.target)} |`);
        out.push('');
      }
    } else {
      const { rows, verdict } = parseCurve(run.output);
      const off = rows.filter((r) => Math.abs(r.dev) > TOLERANCE);
      out.push(`${verdict}${off.length > 0 ? `: ${off.map((r) => `${cellSafe(r.unit)} ${pct(r.dev)}`).join(', ')}` : ''}. Largest deviations (limit ±${Math.round(TOLERANCE * 100)}%):`, '');
      out.push('| Unit | Power | Cost | Expected | Deviation |', '|---|---:|---:|---:|---:|');
      for (const r of [...rows].sort((a, b) => Math.abs(b.dev) - Math.abs(a.dev)).slice(0, TOP_DEVIATIONS)) {
        const d = Math.abs(r.dev) > TOLERANCE ? `**${pct(r.dev)}**` : pct(r.dev);
        out.push(`| ${cellSafe(r.unit)} | ${r.power.toFixed(1)} | ${r.cost} | ${r.expected} | ${d} |`);
      }
      out.push('');
    }
    out.push('<details><summary>Output</summary>', '', '```text', fenceSafe(run.output), '```', '', '</details>', '');
  });
  return capBody(out.join('\n'), cap);
}

/** `body` cut to `BODY_CAP` (GH-2555 F4): at the last whole line before the cap, and then whatever the cut left open is closed,
 *  a code fence first and then each `<details>`, so the note after it renders as text and not inside a code block. Every
 *  fence line in a comment is this file's own (`fenceSafe` turns every backtick in a run's output into `'`). The result can
 *  run about 60 characters past `cap` (the closers and the note), so a cap must stay that far under GitHub's 65,536. Pure. */
export function capBody(body, cap = BODY_CAP) {
  if (body.length <= cap) return body;
  const cut = body.lastIndexOf('\n', cap);
  const kept = body.slice(0, cut < 0 ? cap : cut);
  const tail = [];
  if ((kept.match(/^```/gm) ?? []).length % 2 === 1) tail.push('```');
  const open = (kept.match(/^<details>/gm) ?? []).length - (kept.match(/^<\/details>$/gm) ?? []).length;
  for (let i = 0; i < open; i++) tail.push('', '</details>');
  const close = tail.length > 0 ? `\n${tail.join('\n')}` : '';
  return `${kept}${close}\n\n[the comment was cut at ${cap} characters]`;
}

/**
 * Edits the one comment that carries `MARKER` and was written by `BOT_LOGIN`, or creates it when there is none. Never a second.
 * `api` is `{ list(page) -> comments[], create(body), update(id, body) }`. Returns what it did.
 */
export async function upsertComment(api, body) {
  for (let page = 1; page <= 20; page++) {
    const comments = await api.list(page);
    const mine = comments.find((c) => c.user?.login === BOT_LOGIN && typeof c.body === 'string' && c.body.includes(MARKER));
    if (mine) {
      await api.update(mine.id, body);
      return { action: 'updated', id: mine.id };
    }
    if (comments.length < 100) break;
  }
  const made = await api.create(body);
  return { action: 'created', id: made?.id ?? null };
}

/** `collect`: run every command, capture what it printed and its exit code, and write the artifact file. Never fails. */
function collect(outDir, pr, headSha) {
  const runs = COMMANDS.map(({ argv }) => {
    const r = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const output = `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? `\n${r.error.message}` : ''}`;
    console.log(`balance-report: ${argv.join(' ')}: exit ${r.status}`);
    return { exit: r.status, output: output.slice(-200_000) };
  });
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, REPORT_FILE), JSON.stringify({ version: REPORT_VERSION, pr: Number(pr), head_sha: headSha, runs }));
}

async function github(method, path, body) {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) throw new Error('GITHUB_TOKEN and GITHUB_REPOSITORY are required');
  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    method,
    headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

/**
 * Why NOT to post `report` (or null to post): the artifact must name the commit the run measured (`runSha`, from the
 * workflow_run event, which the PR's code cannot write), and that commit must be the PR's live head. An artifact that names
 * another PR fails the second test, since that PR's head is another commit. Pure.
 */
export function postRefusal(report, runSha, livePrHeadSha) {
  const problem = reportProblem(report);
  if (problem) return `the artifact is malformed (${problem})`;
  if (!/^[0-9a-f]{40}$/.test(runSha)) return 'the run named no head sha';
  if (report.head_sha !== runSha) return `the artifact names ${report.head_sha}, the run measured ${runSha}`;
  if (livePrHeadSha !== runSha) return `PR ${report.pr}'s head is ${String(livePrHeadSha)}, not ${runSha} (a newer push, or not this PR's run)`;
  return null;
}

/** The artifact file, parsed, or a throw: one larger than `REPORT_MAX_BYTES` is refused from its size alone, before a byte of it
 *  is read (GH-2555 F2). `fs` is injected for the tests. */
export function readReport(dir, fs = { statSync, readFileSync }) {
  const file = join(dir, REPORT_FILE);
  const { size } = fs.statSync(file);
  if (size > REPORT_MAX_BYTES) throw new Error(`the artifact is ${size} bytes, over the ${REPORT_MAX_BYTES}-byte cap; nothing posted`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** `post`: read the artifact as data, check it measured the PR's live head, and upsert the comment. */
async function post(dir) {
  const report = readReport(dir);
  const problem = reportProblem(report);
  if (problem) throw new Error(`the artifact is malformed (${problem}); nothing posted`);
  const runSha = process.env.RUN_HEAD_SHA ?? '';
  const pr = await github('GET', `/pulls/${report.pr}`);
  const refusal = postRefusal(report, runSha, pr.head?.sha);
  if (refusal) {
    console.log(`balance-report: ${refusal}: nothing posted`);
    return;
  }
  const body = renderComment(report, { runUrl: process.env.RUN_URL ?? '' });
  const done = await upsertComment(
    {
      list: (page) => github('GET', `/issues/${report.pr}/comments?per_page=100&page=${page}`),
      create: (b) => github('POST', `/issues/${report.pr}/comments`, { body: b }),
      update: (id, b) => github('PATCH', `/issues/comments/${id}`, { body: b }),
    },
    body
  );
  console.log(`balance-report: PR ${report.pr}: comment ${done.action} (${done.id})`);
}

if (isMain(import.meta.url, process.argv[1])) {
  const arg = (k) => process.argv.slice(2).find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
  const mode = process.argv[2];
  if (mode === 'collect') {
    collect(arg('out') ?? ARTIFACT, arg('pr') ?? '', arg('sha') ?? '');
  } else if (mode === 'post') {
    post(arg('dir') ?? ARTIFACT).catch((err) => {
      console.error(`balance-report: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
  } else {
    console.error('usage: balance-report.mjs collect --out=<dir> --pr=<n> --sha=<sha> | post --dir=<dir>');
    process.exit(2);
  }
}
