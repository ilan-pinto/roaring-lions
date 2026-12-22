// The issue-status flip at a promotion (the lead's rule of 27 Nov 2026, relayed by the factory manager).
//
//   status:in-progress  on every issue being worked;
//   status:in-dev       once its PR is merged to dev, not yet on main (tools/factory/dev-status.mjs, the lead, 2 Dec);
//   status:done         plus closing the issue, only once its change reaches MAIN. A merge into dev closes nothing.
//
// This is the second half, run on every push to main (`.github/workflows/factory-promote-status.yml`):
//
//   1. the commits that push brought onto main (`git log <before>..<after>`), and from their subjects the PRs they came
//      from: a gatekeeper squash `... (PR 1821)`, a GitHub squash `... (#1774)`, a merge `Merge pull request #1779 ...`;
//   2. from each PR's BODY, the issues it closes: a closing keyword and the issue, `Closes GH-1822` (the PR template's
//      line) or `Fixes #1822`. A title mention is NOT used: titles also name parents ("R4-F1 of GH-559"), and closing a
//      parent epic because a child shipped would be wrong;
//   3. each such issue not already done, and marked as in work (status:in-progress, status:in-dev or any factory work
//      label), gets status:done, loses those labels, is closed as completed, and gets one comment naming the PR and the
//      commit that reached main.
//
// A PR that reached main but closes no issue is LISTED in the run summary, never guessed at, so a missed flip is visible;
// where its title names an issue, the summary names it too, for a flip by hand. Measured on the 51 PRs on dev before the
// first run (27 Nov): 16 carried a closing line, 16 named an issue only in the title (some a parent, some "step 1" of
// one), and 19 named none.
//
//   node tools/factory/promote-status.mjs --range=<before>..<after>            # dry run: print the plan, change nothing
//   node tools/factory/promote-status.mjs --range=<before>..<after> --apply    # needs GITHUB_TOKEN and GITHUB_REPOSITORY
//
// Node built-ins only (fetch is global in Node 22), so the workflow needs no `pnpm install`.

import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { isMain } from '../is-main.mjs';

export const IN_PROGRESS = 'status:in-progress';
export const DONE = 'status:done';
export const IN_DEV = 'status:in-dev';
/**
 * The factory states that mean "a builder holds this" (the lead, 17 Dec: labels were left on finished work). An issue whose
 * change has merged, or that is closed, carries none of them: dev-status.mjs and this file take them off as they flip it,
 * and label-hygiene.mjs takes them off an issue closed by hand and sweeps whatever a missed run left.
 */
export const WORK_LABELS = ['factory:ready-to-build', 'factory:building', 'factory:verifying', 'factory:in-review', 'factory:approved', 'factory:on-train'];
/** The work labels an issue carries now, in WORK_LABELS order. Pure. */
export const workLabelsOf = (labels) => WORK_LABELS.filter((l) => labels.includes(l));

/** The PR numbers named in commit subjects: `(PR n)`, `(#n)` at the end, or `Merge pull request #n`. Sorted, unique. Pure. */
export function prNumbersOf(subjects) {
  const found = new Set();
  for (const s of subjects) {
    const squash = /\((?:PR |#)(\d+)\)\s*$/.exec(s);
    if (squash) found.add(Number(squash[1]));
    const merge = /^Merge pull request #(\d+)\b/.exec(s);
    if (merge) found.add(Number(merge[1]));
  }
  return [...found].sort((a, b) => a - b);
}

/** A body with its fenced and inline code removed, so a quoted example ("Closes GH-1" in a code block) is not a claim. Pure. */
export function stripCode(body) {
  return String(body ?? '')
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/`[^`\n]*`/g, ' ');
}

/**
 * The issues a PR body closes: a closing keyword, then `GH-n` or `#n`, outside code, and not negated ("does not close
 * GH-12", "never fixes GH-3"). Sorted, unique. Pure.
 */
export function closingRefsOf(body) {
  const text = stripCode(body);
  const found = new Set();
  const re = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+(?:GH-|#)(\d+)\b/gi;
  for (const m of text.matchAll(re)) {
    if (/(?:\bnot|\bnever|n't)\s+$/i.test(text.slice(Math.max(0, (m.index ?? 0) - 16), m.index))) continue;
    found.add(Number(m[1]));
  }
  return [...found].sort((a, b) => a - b);
}

/** The `GH-n` refs in a PR title, in order, unique. Reported for a hand flip, never acted on. Pure. */
export function titleRefsOf(title) {
  return [...new Set([...String(title ?? '').matchAll(/\bGH-(\d+)\b/g)].map((m) => Number(m[1])))];
}

/**
 * What to change.
 * @param {readonly {number: number, title?: string | null, body?: string | null}[]} prs the PRs that reached main
 * @param {ReadonlyMap<number, {number: number, state: string, labels: string[], isPr?: boolean}>} issues what each closing ref is now
 * @returns {{flip: {issue: number, prs: number[], close: boolean, removeInProgress: boolean, removeInDev: boolean, removeWork: string[]}[], unlinked: {pr: number, titleRefs: number[]}[], skipped: {issue: number, why: string}[]}}
 */
export function planFlip(prs, issues) {
  const byIssue = new Map();
  const unlinked = [];
  for (const pr of prs) {
    const refs = closingRefsOf(pr.body).filter((n) => n !== pr.number);
    if (refs.length === 0) unlinked.push({ pr: pr.number, titleRefs: titleRefsOf(pr.title) });
    for (const n of refs) (byIssue.get(n) ?? byIssue.set(n, []).get(n)).push(pr.number);
  }
  const flip = [];
  const skipped = [];
  for (const [n, from] of [...byIssue].sort((a, b) => a[0] - b[0])) {
    const issue = issues.get(n);
    if (!issue) skipped.push({ issue: n, why: 'not found' });
    else if (issue.isPr) skipped.push({ issue: n, why: 'is a pull request, not an issue' });
    // Already done and closed, but a run cut short left in-progress, in-dev or a work label beside it (17 Dec: the release
    // run timed out mid-way): finish it, closing nothing.
    else if (issue.labels.includes(DONE) && issue.state === 'closed') {
      const removeWork = workLabelsOf(issue.labels);
      const removeInProgress = issue.labels.includes(IN_PROGRESS);
      const removeInDev = issue.labels.includes(IN_DEV);
      if (removeWork.length || removeInProgress || removeInDev) flip.push({ issue: n, prs: from, close: false, removeInProgress, removeInDev, removeWork });
      else skipped.push({ issue: n, why: 'already done' });
    }
    // Only an issue the factory marked as in work is flipped (steward review of PR 1865): a PR body edited after the merge
    // can then name only an issue that was already in work. `status:done` but still open is a partial earlier run, finished.
    // An issue merged to dev carries status:in-dev in place of status:in-progress (dev-status.mjs); either marks it as in
    // work, and so does any factory work label (GH-2959: a slice labelled factory:building alone never left in progress).
    else if (!issue.labels.includes(IN_PROGRESS) && !issue.labels.includes(IN_DEV) && !issue.labels.includes(DONE) && workLabelsOf(issue.labels).length === 0)
      skipped.push({ issue: n, why: `no factory work label and not ${IN_PROGRESS} or ${IN_DEV} (flip by hand if it should be done)` });
    else flip.push({ issue: n, prs: from, close: issue.state !== 'closed', removeInProgress: issue.labels.includes(IN_PROGRESS), removeInDev: issue.labels.includes(IN_DEV), removeWork: workLabelsOf(issue.labels) });
  }
  return { flip, unlinked: unlinked.sort((a, b) => a.pr - b.pr), skipped };
}

/**
 * Whether `after` is on main: `git merge-base --is-ancestor <after> origin/main`, through `runGit` (it returns the exit
 * status). Only a range whose end is on main may be applied (steward review of PR 1865: a dispatch from another branch,
 * with any range, must not close an issue whose change is not on main). Pure but for `runGit`.
 * @param {string} after
 * @param {(args: string[]) => number} runGit
 * @returns {string | null} a problem, or null when the commit is on main
 */
export function notOnMainProblem(after, runGit) {
  const status = runGit(['merge-base', '--is-ancestor', after, 'origin/main']);
  if (status === 0) return null;
  return status === 1 ? `${after.slice(0, 9)} is not on origin/main, so nothing is applied` : `git could not compare ${after.slice(0, 9)} with origin/main (exit ${status})`;
}

/** The hidden marker that makes the comment idempotent per range end. Pure. */
export const markerOf = (after) => `<!-- factory-promote-status: ${after} -->`;

/** `<before>..<after>`, both 40-hex, before not all zeros (a new branch has no range). Pure. */
export function parseRange(value) {
  const m = /^([0-9a-f]{40})\.\.([0-9a-f]{40})$/.exec(String(value ?? ''));
  if (!m) return { problem: '--range must be <before-sha>..<after-sha> (40 hex digits each)' };
  if (/^0+$/.test(m[1])) return { problem: 'the push has no before commit (a new branch): nothing to compare' };
  return { before: m[1], after: m[2] };
}

/** How many times a refused call is tried in all, and the longest single wait. */
export const GITHUB_TRIES = 5;
export const GITHUB_MAX_WAIT_MS = 60_000;

/**
 * How long to wait before trying a refused call again, or null when it should not be retried (17 Dec: a 145-issue
 * promotion wrote one call at a time with no backoff and ran out its time). A rate limit (429, or 403 with no quota left
 * or a Retry-After) waits what GitHub asks, capped; a 5xx backs off 2, 4, 8, 16 s; anything else is final. Pure.
 * @param {number} status
 * @param {{get(name: string): string | null}} headers
 * @param {number} attempt 1 for the first refusal
 * @param {number} nowMs
 * @returns {number | null}
 */
export function retryDelayMs(status, headers, attempt, nowMs) {
  if (attempt >= GITHUB_TRIES) return null;
  const after = Number(headers.get('retry-after'));
  const remaining = headers.get('x-ratelimit-remaining');
  const reset = Number(headers.get('x-ratelimit-reset'));
  const limited = status === 429 || (status === 403 && (remaining === '0' || Number.isFinite(after) && after > 0));
  if (limited) {
    if (Number.isFinite(after) && after > 0) return Math.min(after * 1000, GITHUB_MAX_WAIT_MS);
    if (remaining === '0' && Number.isFinite(reset) && reset > 0) return Math.min(Math.max(reset * 1000 - nowMs, 1000), GITHUB_MAX_WAIT_MS);
    return Math.min(2000 * 2 ** (attempt - 1), GITHUB_MAX_WAIT_MS);
  }
  if (status >= 500 && status <= 599) return Math.min(2000 * 2 ** (attempt - 1), GITHUB_MAX_WAIT_MS);
  return null;
}

/** A GitHub REST call: null on a 404, retried on a rate limit or a 5xx (retryDelayMs), thrown on anything else. */
export async function github(method, path, token, body) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`https://api.github.com${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 404) return null;
    if (res.ok) return res.status === 204 ? null : res.json();
    const wait = retryDelayMs(res.status, res.headers, attempt, Date.now());
    if (wait === null) throw new Error(`${method} ${path}: HTTP ${res.status} ${await res.text()}`);
    await res.text();
    await new Promise((done) => setTimeout(done, wait));
  }
}

/** Remove one label; a label already gone (404) is fine. */
export async function removeLabel(repo, issue, label, token) {
  await github('DELETE', `/repos/${repo}/issues/${issue}/labels/${encodeURIComponent(label)}`, token);
}

function summary(lines) {
  console.log(lines.join('\n'));
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  try {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  } catch {
    // the summary is a report; the console has it too
  }
}

async function main(argv) {
  const apply = argv.includes('--apply');
  const range = parseRange(argv.find((a) => a.startsWith('--range='))?.slice('--range='.length));
  if ('problem' in range) {
    console.log(`promote-status: nothing to do: ${range.problem}`);
    return;
  }
  const subjects = execFileSync('git', ['log', '--format=%s', `${range.before}..${range.after}`], { encoding: 'utf8' })
    .split('\n')
    .filter((s) => s !== '');
  const prNumbers = prNumbersOf(subjects);
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) {
    console.log(`promote-status: ${subjects.length} commit(s), PRs ${prNumbers.join(', ') || 'none'}; no GITHUB_TOKEN/GITHUB_REPOSITORY, so nothing was read or changed.`);
    if (apply) process.exit(1);
    return;
  }
  const prs = [];
  for (const n of prNumbers) {
    const pr = await github('GET', `/repos/${repo}/pulls/${n}`, token);
    if (pr) prs.push({ number: n, title: pr.title, body: pr.body });
  }
  const issues = new Map();
  for (const n of [...new Set(prs.flatMap((p) => closingRefsOf(p.body)))]) {
    const issue = await github('GET', `/repos/${repo}/issues/${n}`, token);
    if (issue) issues.set(n, { number: n, state: issue.state, labels: issue.labels.map((l) => l.name), isPr: Boolean(issue.pull_request) });
  }
  const plan = planFlip(prs, issues);
  const head = range.after.slice(0, 9);
  const lines = [
    `### Issue status at ${head} on main`,
    '',
    `${subjects.length} commit(s) reached main, from ${prNumbers.length} PR(s). ${apply ? 'Applying (the result follows the list).' : 'Dry run: nothing changed.'}`,
    '',
    ...plan.flip.map((f) => `- GH-${f.issue} -> ${DONE}${f.close ? ', closed' : ''}${f.removeWork.length ? `, removing ${f.removeWork.join(', ')}` : ''} (PR ${f.prs.join(', PR ')})`),
    ...plan.skipped.map((s) => `- GH-${s.issue} skipped: ${s.why}`),
    ...(plan.unlinked.length
      ? [
          '',
          'PRs that reached main with no closing line, so nothing was flipped for them. Flip by hand where the issue is finished:',
          ...plan.unlinked.map((u) => `- PR ${u.pr}${u.titleRefs.length ? `: its title names GH-${u.titleRefs.join(', GH-')}` : ': names no issue'}`),
        ]
      : []),
  ];
  summary(lines);
  if (!apply) return;
  const notOnMain = notOnMainProblem(range.after, (args) => spawnSync('git', args).status ?? 2);
  if (notOnMain) {
    console.error(`promote-status: refused: ${notOnMain}`);
    process.exit(1);
  }
  // One issue's write error never stops the others (steward review of PR 1865); the run fails at the end, naming them.
  // Two passes (17 Dec: a 145-issue run timed out mid-way): every issue's labels and closing first, the comments after,
  // so a run cut short leaves the STATUS right and only comments missing. A re-run does not comment twice: the comment
  // carries a marker per range end.
  const failed = [];
  const unwritten = new Set();
  const err1 = (err) => (err instanceof Error ? err.message.split('\n')[0] : String(err));
  for (const f of plan.flip) {
    try {
      await github('POST', `/repos/${repo}/issues/${f.issue}/labels`, token, { labels: [DONE] });
      if (f.removeInProgress) await removeLabel(repo, f.issue, IN_PROGRESS, token);
      if (f.removeInDev) await removeLabel(repo, f.issue, IN_DEV, token);
      for (const l of f.removeWork) await removeLabel(repo, f.issue, l, token);
      if (f.close) await github('PATCH', `/repos/${repo}/issues/${f.issue}`, token, { state: 'closed', state_reason: 'completed' });
    } catch (err) {
      failed.push(`GH-${f.issue}: ${err1(err)}`);
      unwritten.add(f.issue);
    }
  }
  summary(['', `Labels and closing: ${plan.flip.length - failed.length} of ${plan.flip.length} issue(s) written.`]);
  const marker = markerOf(range.after);
  let commented = 0;
  for (const f of plan.flip.filter((x) => !unwritten.has(x.issue))) {
    try {
      const comments = (await github('GET', `/repos/${repo}/issues/${f.issue}/comments?per_page=100`, token)) ?? [];
      if (!comments.some((c) => String(c.body ?? '').includes(marker))) {
        await github('POST', `/repos/${repo}/issues/${f.issue}/comments`, token, {
          body: `Reached main in ${head} (PR ${f.prs.join(', PR ')}): ${DONE}.\n\n${marker}\n---\n_Posted by the factory's promotion step (tools/factory/promote-status.mjs)._`,
        });
        commented += 1;
      }
    } catch (err) {
      failed.push(`GH-${f.issue} (comment): ${err1(err)}`);
    }
  }
  summary([`Comments: ${commented} posted.`]);
  if (failed.length) {
    summary(['', `Writes that failed (re-run to finish them; nothing is commented twice):`, ...failed.map((f) => `- ${f}`)]);
    process.exit(1);
  }
}

if (isMain(import.meta.url, process.argv[1])) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`promote-status: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
