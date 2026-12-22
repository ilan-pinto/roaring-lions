// The weekly versus drift read (GH-2950): read this week, or stand on the last read? Run by the `plan` job of
// .github/workflows/versus-drift.yml, in the checkout it would read.
//
//   node tools/ci/versus-drift-plan.mjs      writes `run` and `sha` to GITHUB_OUTPUT and one line to the job summary
//
// The read plays a fixed block of seeds, so a tree that changed nothing it reads would print last week's table again. A scheduled run is
// skipped only when that is KNOWN: a completed read is found, git can compare with it, and no path of READ_PATHS differs. Any doubt (no
// read yet, a failed lookup, a commit git cannot fetch) reads. A manual start always reads.
//
// A completed read is recorded as an artifact named `versus-drift-read-<sha>`, uploaded by the `read` job once every cell was read. The
// commit cannot come from the run itself: a schedule runs on main's tip, and what is read is dev.
//
// Needs GITHUB_TOKEN, GITHUB_REPOSITORY and GITHUB_EVENT_NAME. Node built-ins and git only, so the job needs no `pnpm install`.

import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { isMain } from '../is-main.mjs';

export const WORKFLOW = 'versus-drift.yml';
export const READ_PREFIX = 'versus-drift-read-';

/** What the check's games read, as git pathspecs from the root. tools/src/ci/versus-drift-plan.test.ts holds it to the check's import closure. */
export const READ_PATHS = [
  ':/packages/sim/src',
  ':/packages/net/src',
  ':/packages/data/src',
  ':/data',
  ':/packages/app/src/net',
  ':/packages/app/src/sandbox-*.ts',
  ':/packages/app/src/start-force-layout.ts',
  ':/packages/app/src/map-sim.ts',
  ':/packages/app/src/*-prepass.ts',
  ':/tools/src/backtest/versus-*.ts',
  ':/tools/src/backtest/per-seed.ts',
  ':/tools/src/backtest/build-stamp.ts',
  ':/tools/src/backtest/rout-exit-env.ts',
  ':(top,exclude)*.test.ts',
  ':(top,exclude)data/release-notes',
  ':(top,exclude)data/release',
  ':(top,exclude)data/locales',
  ':(top,exclude)data/arena',
];

/** Read or skip. `last` is the commit of the last completed read, `changed` the read paths that differ from it; null means not known. Pure. */
export function decide({ event, last, changed, url = null }) {
  if (event !== 'schedule') return { run: true, reason: 'started by hand' };
  if (last === null) return { run: true, reason: 'no completed read was found' };
  if (changed === null) return { run: true, reason: `git could not compare with the last completed read, ${last.slice(0, 9)}` };
  if (changed.length > 0) return { run: true, reason: `${changed.length} file(s) the check reads changed since the last completed read, ${last.slice(0, 9)}: ${changed.slice(0, 5).join(', ')}` };
  return { run: false, reason: `no sim, data or versus file changed since the last completed read, ${last.slice(0, 9)}, so its table stands` + (url ? ` (warnings included): ${url}` : '') };
}

/** The commit of the newest completed read and that run's page, or null. `get` reads one path of the repository's API. */
export async function lastRead(get) {
  const { workflow_runs: runs } = await get(`/actions/workflows/${WORKFLOW}/runs?status=success&per_page=30`);
  for (const r of runs) {
    const { artifacts } = await get(`/actions/runs/${r.id}/artifacts?per_page=100`);
    for (const a of artifacts) {
      const sha = a.name.startsWith(READ_PREFIX) ? a.name.slice(READ_PREFIX.length) : '';
      if (/^[0-9a-f]{40}$/.test(sha)) return { sha, url: r.html_url };
    }
  }
  return null;
}

/** The files of READ_PATHS that differ between `sha` and HEAD, sorted; null when git cannot say (never an empty list). */
export function changedSince(sha, cwd = process.cwd()) {
  try {
    const out = execFileSync('git', ['-C', cwd, 'diff', '--name-only', sha, 'HEAD', '--', ...READ_PATHS], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return out.split('\n').filter((l) => l !== '').sort();
  } catch {
    return null;
  }
}

async function main() {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, GITHUB_EVENT_NAME: event } = process.env;
  if (!token || !repo || !event) throw new Error('GITHUB_TOKEN, GITHUB_REPOSITORY and GITHUB_EVENT_NAME are required');
  const get = async (path) => {
    const res = await fetch(`https://api.github.com/repos/${repo}${path}`, { headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28' } });
    if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
    return res.json();
  };
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const sha = git('rev-parse', 'HEAD');
  let last = null;
  let url = null;
  let changed = null;
  if (event === 'schedule') {
    try {
      const read = await lastRead(get);
      last = read?.sha ?? null;
      url = read?.url ?? null;
    } catch (e) {
      console.log(`The last read could not be looked up (${e.message}).`);
    }
    if (last !== null) {
      // The checkout is shallow: fetch the one commit to compare with. A failure leaves `changed` null, which reads.
      try { git('fetch', '--quiet', '--depth=1', 'origin', last); } catch { /* changedSince answers null */ }
      changed = changedSince(last);
    }
  }
  const { run, reason } = decide({ event, last, changed, url });
  const line = `Versus drift at ${sha.slice(0, 9)}: ${run ? 'reading' : 'skipped'}, ${reason}.`;
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `run=${run}\nsha=${sha}\n`);
}

if (isMain(import.meta.url, process.argv[1])) main().catch((e) => { console.error(e); process.exitCode = 1; });
