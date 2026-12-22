// The code factory's gatekeeper (docs/superpowers/specs/2026-11-24-code-factory-design.md, §0.1 step 2).
//
// The steward signals approval with the label `factory:approved`. This module decides, for one pull_request_target
// event, whether to MERGE that PR now (squash, the reviewed head sha), switch off any auto-merge, or do nothing, and
// (run as a script) does it as the GitHub App `lions-gatekeeper`. It merges only when the PR's CI has FINISHED and is
// fully green (`checksVerdict`): GitHub's auto-merge waits only for the REQUIRED checks, and this workflow cannot wait
// (check_suite and workflow_run trigger only from main), so a PR with CI still running or red is refused and unlabelled,
// and the steward labels it again once CI is green. It FAILS CLOSED: every doubt is a reason not to merge, and `decide`
// is pure (the verdict is an input) so every refusal is a test.
//
//   node tools/factory/gatekeeper.mjs                          # the workflow: reads the event, acts as the app
//   node tools/factory/gatekeeper.mjs --dry-run <payload.json> # print the decision, call nothing
//
// WHO MAY APPROVE: the label's sender (`event.sender.login`) must be in the comma-separated repo variable
// FACTORY_APPROVERS, and it fails closed when that is empty. NOTE: while agents act as the lead, the PR author and the
// approver can be the same account, so this allow-list limits who may approve but cannot separate the author from the
// approver. WHEN: the merge happens ONLY on the `labeled` event for factory:approved, for the sha that event carries
// (`pull_request.head.sha`); every other event can only disable or do nothing. An approval therefore cannot outlive a
// push: the live head must equal the labelled sha, and the gatekeeper's own marker records the approved sha so a later
// event on a moved head removes the label even if a `synchronize` event was lost.
//
// A dry-run payload is a pull_request_target payload, optionally with a top-level `files` array of changed paths.
// Node built-ins only (fetch is global in Node 22). NEVER check out or run the PR's code from the workflow.

import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isMain } from '../is-main.mjs';

export const APPROVED = 'factory:approved';
export const BLOCKING_LABELS = ['factory:awaiting-ruling', 'factory:blocked', 'parked', 'plan:gate'];
/** The title rule: what in a PR's title holds it from an automatic merge, matched anywhere in the title and in any case.
 *  `says` names the hit for a report, `why` is the gatekeeper's own refusal sentence. fleet.mjs's holdReasons (and through
 *  it the heartbeat) read this same table, so the gatekeeper and the reports cannot drift apart (GH-2407). No `g` flag:
 *  `test` must not carry a lastIndex from one title to the next. */
export const TITLE_HOLDS = [
  { re: /HOLD FOR LEAD|NEXT RELEASE/i, says: 'HOLD FOR LEAD or NEXT RELEASE', why: 'The title says HOLD FOR LEAD or NEXT RELEASE (anywhere in it), so only the lead merges it.' },
  { re: /PARKED/i, says: 'PARKED', why: 'The title says PARKED.' },
];
export const FILE_CAP = 3000;
export const MARK_ENABLED = '<!-- factory-gatekeeper:enabled -->';
export const MARK_DISABLED = '<!-- factory-gatekeeper:disabled -->';
export const MARK_APPROVED_RE = /<!-- factory-gatekeeper:approved sha=([0-9a-f]{40}) -->/;
export const markApproved = (sha) => `<!-- factory-gatekeeper:approved sha=${sha} -->`;
export const SIM_GUARD = 'sim-guard:approved';
/** The end of the refusal posted when CI is not finished and green: the label is gone and the steward labels again later.
 *  The heartbeat reads it back to find a PR whose approval waits only on CI (GH-2406). */
export const CI_WAIT_TAIL = ' The factory:approved label was removed: the steward labels the PR again once CI is finished and green.';
/** The reason given when the approval label is removed. The gatekeeper's own unlabel after a CI refusal fires this too, so
 *  the refusal is always followed by this echo; the heartbeat reads past it (GH-2406). */
export const UNLABELED_REASON = 'The factory:approved label was removed, so auto-merge is turned off.';
/** The app's own login: the approved-sha marker counts only in its comments (any other bot, or a person, can write one). */
export const APP_LOGIN = 'lions-gatekeeper[bot]';
/** The sha in the app's LAST approved marker, or null. Pure: `comments` are `{ user: { login }, body }`. */
export const approvedShaFrom = (comments, appLogin = APP_LOGIN) => {
  const mine = comments.filter((c) => (c.user?.login ?? '').toLowerCase() === appLogin.toLowerCase() && MARK_APPROVED_RE.test(c.body ?? ''));
  return mine.length ? (MARK_APPROVED_RE.exec(mine[mine.length - 1].body)?.[1] ?? null) : null;
};
/**
 * Every comment on an issue or PR, ALL pages, each kept whole (`approvedShaFrom` needs the author's login, so ci-watch's
 * body-only `fetchAllCommentBodies` will not do). A first-100-only read missed the approved marker and the last word on a
 * long thread (GH-2404). `getJson` is the REST GET, injected so a test can hand it literal pages.
 * @param {(path: string) => Promise<any[]>} getJson
 * @param {string} repo
 * @param {number} number
 * @param {number} [maxPages] a safety stop: a thread is read in full up to maxPages * 100 comments
 */
export async function fetchAllComments(getJson, repo, number, maxPages = 50) {
  const rows = [];
  for (let page = 1; page <= maxPages; page++) {
    const batch = await getJson(`/repos/${repo}/issues/${number}/comments?per_page=100&page=${page}`);
    rows.push(...batch);
    if (batch.length < 100) break;
  }
  return rows;
}
/** The sha in the app's last approved marker anywhere in the thread (every page), or null. */
export const approvedShaOf = async (getJson, repo, number, appLogin = APP_LOGIN) => approvedShaFrom(await fetchAllComments(getJson, repo, number), appLogin);
/** Would posting `mark` + `text` repeat the gatekeeper's last word (its last enabled or disabled comment)? Pure. */
export function repeatsLastWord(comments, mark, text) {
  const last = [...comments].reverse().find((c) => (c.body ?? '').includes(MARK_ENABLED) || (c.body ?? '').includes(MARK_DISABLED));
  return Boolean(last && last.body.includes(mark) && last.body.endsWith(text));
}
const SIM_PREFIX = 'packages/sim/';
// Runs that must be present and succeed; the macos and windows determinism legs must be present and may be skipped.
// Exported for tools/ci/macos-retry.mjs (GH-2259), which retries only when these are the run's only red: one list, read in both places.
export const REQUIRED_RUNS = ['gates', 'memory', 'visual', 'determinism (ubuntu-latest)'];
export const SKIPPABLE_RUNS = ['determinism (macos-latest)', 'determinism (windows-latest)'];
const GREEN = ['success', 'skipped', 'neutral'];
/** The gatekeeper's own job name AND the app that reports it: GitHub Actions runs the job, so its check runs carry the app
 *  slug `github-actions`. Its own runs are ignored when it reads CI, and only a run that matches BOTH (the exact name,
 *  case and spaces included, and that app) is skipped: a check named the same by another app, a commit status, or a run
 *  the API reported no app for is CI like any other and counts (GH-1813). */
const OWN_CHECK = 'gatekeeper';
const OWN_APP = 'github-actions';
/** The app slug of a check run, whether it came normalised (`app: 'slug'`) or as the API returns it (`app: { slug }`); null when unknown. */
const appOf = (r) => (typeof r.app === 'string' ? r.app : (r.app && typeof r.app.slug === 'string' ? r.app.slug : null));
/** Is this run the gatekeeper's own? Exact name and exactly the Actions app, never one alone. */
const isOwnRun = (r) => r.name === OWN_CHECK && appOf(r) === OWN_APP;
/** The Actions run id in a check run's `details_url` (`.../actions/runs/<run>/job/<job>`), or null for any other url. */
export const runIdOf = (url) => {
  const m = /\/actions\/runs\/(\d+)\/job\/\d+$/.exec(typeof url === 'string' ? url : '');
  return m ? Number(m[1]) : null;
};
/** A check run as the API returns it, in the one shape `checksVerdict` reads: the app's slug (null if the API gave none), the
 *  run's id and its Actions run id (null when it is not an Actions job). `checkRunsFrom` adds the run's workflow file. */
export const checkRunOf = (r) => ({ name: r.name, status: r.status, conclusion: r.conclusion, app: r.app?.slug ?? null, id: r.id, run: runIdOf(r.details_url) });

/**
 * The newest run of each check name, per app AND workflow file, by id: what GitHub's own required checks read (GH-2548, item 5).
 * A head commit can carry two runs of one name from two workflow runs, and the check-runs API returns both, because its
 * `filter=latest` is latest per CHECK SUITE and every workflow run is a suite of its own (seen on 054501a67b, which has a push
 * run and a pull_request run of ci.yml: two `gates`, two `visual`, two `memory`). The case this is for: a pull request opened as
 * a draft reports a RED `gates` and `visual` on purpose (ci.yml, GH-2546 round 2), and marking it ready runs ci.yml again on the
 * SAME sha; read whole, the list kept that draft red and refused the PR for good.
 * The workflow is part of the key because a job of another workflow can share a required name (visual-baseline.yml's job is
 * `visual`): a run of it, newer and green, must not stand in for ci.yml's. Newer means a higher id: ids are assigned as check runs
 * are created, and on 054501a67b each later suite's run of a name carries the higher id. A run with no numeric id or no known
 * workflow (a commit status, another app's check, a dry-run fixture, a run whose workflow could not be read) is never dropped
 * and never drops another: reading it fails closed, as before.
 * The EVENT is not in the key, on purpose (GH-2570 item 2): GitHub's required checks read the newest run of a name whatever event
 * made it, and the gatekeeper reads what they read. So a newer green `push` run of ci.yml on the head sha supersedes an older red
 * `pull_request` one, and so does a newer green `workflow_dispatch` run of ci.yml on the PR's head branch. That is what the
 * merge box reads too, so the gatekeeper never disagrees with it. A push run on a PR head is rare: ci.yml's push trigger is main
 * and dev only, and the gatekeeper refuses a head of main and a base other than dev, so it needs a branch that shares a sha
 * with dev or main. A dispatch is a person's act, so it is possible and not guarded. `gatekeeper.test.ts` pins the choice.
 */
export function latestRuns(runs) {
  const ordered = (r) => Number.isSafeInteger(r.id) && typeof r.workflow === 'string' && r.workflow !== '';
  const keyOf = (r) => JSON.stringify([r.name, appOf(r), r.workflow]);
  const newest = new Map();
  for (const r of runs) {
    if (!ordered(r)) continue;
    const seen = newest.get(keyOf(r));
    if (!seen || r.id > seen.id) newest.set(keyOf(r), r);
  }
  return runs.filter((r) => !ordered(r) || newest.get(keyOf(r)) === r);
}
// tools/is-main.mjs (GH-2591): every factory tool and the required aggregates take their entry test from it, so an edit there
// can make a gate a silent no-op: protected as tools/factory/ is.
const PROTECTED_PATHS = ['data/arena/results.json', 'tools/is-main.mjs', 'tools/is-main.d.mts'];
// Risk class R7: every workflow, label list and issue form, and every factory tool.
const PROTECTED_PREFIXES = ['.github/', 'tools/factory/'];

/**
 * @typedef {{ number: number, title: string, body?: string|null, state: string, draft: boolean, baseRef: string,
 *   headRef: string, headRepo: string|null, repo: string, author: string, labels: string[], changedFiles: number,
 *   nodeId?: string, headSha?: string }} Pr
 */

/** Every reason this PR must not be auto-merged, one plain sentence each (empty means none applies). */
function exclusionsOf(pr, files) {
  const why = [];
  if (pr.state !== 'open') why.push('The PR is not open.');
  if (pr.draft) why.push('The PR is a draft.');
  if (pr.baseRef !== 'dev') why.push(`The PR targets ${pr.baseRef}, not dev.`);
  if (!pr.headRepo || pr.headRepo.toLowerCase() !== pr.repo.toLowerCase()) why.push('The PR comes from a fork or an unknown head repository.');
  for (const h of TITLE_HOLDS) if (h.re.test(pr.title)) why.push(h.why);
  for (const l of pr.labels) if (BLOCKING_LABELS.includes(l)) why.push(`The label ${l} blocks an automatic merge.`);
  if (/\[bot\]$/i.test(pr.author)) why.push(`The author ${pr.author} is a bot, and a human looks at bot PRs.`);
  if (pr.headRef === 'main') why.push('The head branch is main (the back-merge), which a human merges.');
  if (pr.headRef.startsWith('visual-bless/')) why.push('The head branch is a visual bless, which a human reviews.');
  if (pr.changedFiles > FILE_CAP || !Array.isArray(files)) {
    why.push(`The changed-file list is unknown (more than ${FILE_CAP} files or unavailable), so the PR fails closed.`);
  } else {
    const hit = files.find((f) => PROTECTED_PATHS.includes(f) || PROTECTED_PREFIXES.some((p) => f.startsWith(p)));
    if (hit) why.push(`The PR changes ${hit}, which only the lead merges.`);
    const sim = files.find((f) => f.startsWith(SIM_PREFIX));
    if (sim && !pr.labels.includes(SIM_GUARD)) why.push(`The PR changes ${sim} (the sim) and has no ${SIM_GUARD} label, so it needs an explicit sim-guard review.`);
  }
  return why;
}

/**
 * Is the PR's CI finished and fully green? Each element is `{ name, status, conclusion }` (a check run, or a commit
 * status mapped to that shape), with the run's `id`, Actions `run` and `workflow` file when it has them (`latestRuns` orders
 * only a run that has an id and a workflow). An empty list is NOT ok: it must not pass vacuously.
 * @param {{ name: string, status: string, conclusion: string|null, id?: number, run?: number|null, workflow?: string }[]} all
 * @param {boolean} [strictSim] true when the PR changes packages/sim/: the macos and windows determinism legs must then be `success`
 * @returns {{ ok: boolean, reasons: string[] }}
 */
export function checksVerdict(all, strictSim = false) {
  const reasons = [];
  // Only the newest run of each name counts (`latestRuns`): an older red one under a newer green one of the same name is a
  // run GitHub has superseded, a draft's red placeholder above all.
  const runs = latestRuns(all);
  if (runs.length === 0) reasons.push('There are no check runs on the head commit yet.');
  // The gatekeeper's own job is not CI: its check runs sit on the PR head, so its own in-progress run and its earlier
  // refused or failed runs must not block it. Only a run with the exact name AND the Actions app is skipped (`isOwnRun`);
  // any other name ('gatekeeper-foo', 'Gatekeeper', ' gatekeeper'), another app's run of the same name, a status and a run
  // with no app all still count.
  for (const r of runs) {
    if (isOwnRun(r)) continue;
    if (r.status !== 'completed') reasons.push(`${r.name} is still running.`);
    else if (!GREEN.includes(r.conclusion ?? '')) reasons.push(`${r.name} ${r.conclusion === 'failure' ? 'failed' : `ended as ${r.conclusion}`}.`);
  }
  for (const name of [...REQUIRED_RUNS, ...SKIPPABLE_RUNS]) {
    const mine = runs.filter((r) => r.name === name);
    if (mine.length === 0) reasons.push(`${name} is missing.`);
    else if (strictSim && SKIPPABLE_RUNS.includes(name) && !mine.some((r) => r.conclusion === 'success')) {
      reasons.push(`${name} did not succeed (${mine.map((r) => r.conclusion).join(', ')}), and a sim change needs every determinism leg.`);
    } else if (REQUIRED_RUNS.includes(name) && mine.every((r) => r.status === 'completed') && !mine.some((r) => r.conclusion === 'success') && mine.every((r) => GREEN.includes(r.conclusion ?? ''))) {
      reasons.push(`${name} did not succeed (${mine.map((r) => r.conclusion).join(', ')}).`);
    }
  }
  return { ok: reasons.length === 0, reasons };
}

/** Does any changed file sit under packages/sim/? */
export const touchesSim = (files) => Array.isArray(files) && files.some((f) => f.startsWith(SIM_PREFIX));

/** The comma-separated FACTORY_APPROVERS value as a lower-case list (empty entries dropped). */
export const parseApprovers = (raw) => (raw ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

/** The login that most recently applied `label`, from an issue's events (`GET /issues/{n}/events`), or null. */
export function labelAppliedBy(events, label) {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.event === 'labeled' && e.label?.name === label) return e.actor?.login ?? null;
  }
  return null;
}

/** The merge mutation and its variables: the squash is pinned to the labelled sha through expectedHeadOid. */
export function mergeMutation(pr, sha, headline, body) {
  return {
    query: 'mutation($id:ID!,$h:String!,$b:String!,$sha:GitObjectID!){mergePullRequest(input:{pullRequestId:$id,mergeMethod:SQUASH,commitHeadline:$h,commitBody:$b,expectedHeadOid:$sha}){clientMutationId}}',
    variables: { id: pr.nodeId, h: headline, b: body, sha },
  };
}

const NO_APPROVAL_RECORD = 'The gatekeeper has no record of deciding this approval (its labelling run may not have run); label the PR factory:approved again.';
const HEAD_MOVED = 'The head commit is not the one that was approved (new commits since approval; re-review and re-label).';

/**
 * @param {{ action: string, label?: string, sender?: string, sha?: string }} event the pull_request_target action and, for labeled/unlabeled, the label
 * @param {Pr} pr
 * @param {string[]|null} files every changed path, or null when unknown
 * @param {{ ok: boolean, reasons: string[] }} verdict `checksVerdict` of the head commit's check runs
 * @param {{ approvers: string[], simGuardBy?: string|null, approvedSha?: string|null }} [who] FACTORY_APPROVERS, the login
 *   that last applied sim-guard:approved (null/undefined: unreadable) and the sha in the gatekeeper's last approved marker
 * @returns {{ action: 'merge'|'disable'|'none', reasons: string[], unlabel: boolean }}
 */
export function decide(event, pr, files, verdict, who = { approvers: [] }) {
  const labelNow = event.action === 'labeled' && event.label === APPROVED;
  const approved = pr.labels.includes(APPROVED) || labelNow;
  if (event.action === 'unlabeled' && event.label === APPROVED) {
    return { action: 'disable', reasons: [UNLABELED_REASON], unlabel: false };
  }
  // GH-2403: the labelling event counts only while the label is still on the PR as read now (`pr.labels` is the live PR, not
  // the payload). A run queued behind another approval run of the same PR can start after an un-approve; it must not merge.
  if (labelNow && !pr.labels.includes(APPROVED)) return { action: 'disable', reasons: ['The factory:approved label is no longer on the PR (it was removed after this labelling event), so the event does not count.'], unlabel: false };
  if (!approved) return { action: 'none', reasons: ['The PR is not approved (no factory:approved label).'], unlabel: false };
  if (event.action === 'synchronize') {
    return { action: 'disable', reasons: ['New commits were pushed after approval, so the PR needs a fresh review.'], unlabel: true };
  }
  if (event.action === 'converted_to_draft') {
    return { action: 'disable', reasons: ['The PR was converted to a draft, so approval is withdrawn.'], unlabel: true };
  }
  const why = exclusionsOf(pr, files);
  if (!labelNow) {
    // Never a merge: only the labeling event merges. No recorded approval, or a moved head, withdraws the label; the two
    // are different facts and say so (GH-2404): with no marker at all nothing says any commits came.
    if (!who.approvedSha) return { action: 'disable', reasons: [NO_APPROVAL_RECORD], unlabel: true };
    if (who.approvedSha !== pr.headSha) return { action: 'disable', reasons: [HEAD_MOVED], unlabel: true };
    if (why.length > 0) return { action: 'disable', reasons: why, unlabel: false };
    return { action: 'none', reasons: ['Only the factory:approved labeling event can merge.'], unlabel: false };
  }
  const sender = (event.sender ?? '').toLowerCase();
  if (who.approvers.length === 0) {
    return { action: 'disable', reasons: ['FACTORY_APPROVERS is not set: no one may approve yet.'], unlabel: true };
  }
  if (!who.approvers.includes(sender)) {
    return { action: 'disable', reasons: [`${event.sender || 'The sender'} is not in FACTORY_APPROVERS, so the label does not count.`], unlabel: true };
  }
  if (!event.sha || event.sha !== pr.headSha) {
    return { action: 'disable', reasons: ['New commits since approval; re-review and re-label.'], unlabel: true };
  }
  if (why.length > 0) return { action: 'disable', reasons: why, unlabel: true };
  if (touchesSim(files) && !(who.simGuardBy && who.approvers.includes(who.simGuardBy.toLowerCase()))) {
    return { action: 'disable', reasons: [`${SIM_GUARD} was not applied by an approver (or who applied it is unreadable).`], unlabel: true };
  }
  if (!verdict.ok) return { action: 'none', reasons: verdict.reasons, unlabel: true };
  return { action: 'merge', reasons: ['The PR is approved, no exclusion applies and CI is finished and green.'], unlabel: false };
}

const noHash = (s) => s.replace(/#\d+/g, '').replace(/\s+/g, ' ').trim();

/** The squash headline: `<title> (PR <number>)`, with any hash-plus-digits removed (the house rule). */
export function commitHeadline(pr) {
  return `${noHash(pr.title)} (PR ${pr.number})`;
}

/** The squash body: the PR's first paragraph, hash-plus-digits removed, or empty. */
export function commitBody(pr) {
  const first = (pr.body ?? '').replace(/\r\n/g, '\n').trim().split(/\n\s*\n/)[0] ?? '';
  return first.split('\n').map((l) => l.replace(/#\d+/g, '').trimEnd()).join('\n').trim().slice(0, 2000);
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');

/** A GitHub App JWT (RS256): iat 60 s back, exp 540 s on, iss the app id. */
export function appJwt(appId, pem, nowSec) {
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iat: nowSec - 60, exp: nowSec + 540, iss: appId }));
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(pem);
  return `${head}.${body}.${b64url(sig)}`;
}

// ---- the script half: everything below talks to GitHub and is not exercised by the unit tests ----

const API = 'https://api.github.com';

async function api(method, path, token, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}`);
  return text ? JSON.parse(text) : null;
}

async function graphql(token, query, variables) {
  const res = await fetch(`${API}/graphql`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  return json;
}

/** Read the PR as the payload describes it, then its changed files (null when over the cap or unreadable). */
function prOf(raw, repo) {
  return {
    number: raw.number, title: raw.title ?? '', body: raw.body ?? '', state: raw.state, draft: raw.draft === true,
    baseRef: raw.base?.ref ?? '', headRef: raw.head?.ref ?? '', headRepo: raw.head?.repo?.full_name ?? null, repo,
    author: raw.user?.login ?? '', labels: (raw.labels ?? []).map((l) => l.name), changedFiles: raw.changed_files ?? 0,
    nodeId: raw.node_id, headSha: raw.head?.sha,
  };
}

async function filesOf(repo, number, token, count) {
  if (count > FILE_CAP) return null;
  const out = [];
  for (let page = 1; page <= 30; page++) {
    const rows = await api('GET', `/repos/${repo}/pulls/${number}/files?per_page=100&page=${page}`, token);
    for (const r of rows) {
      out.push(r.filename);
      if (r.previous_filename) out.push(r.previous_filename);
    }
    if (rows.length < 100) return out;
  }
  return null;
}

async function mintAppToken(repo, appId, pem) {
  const jwt = appJwt(appId, pem, Math.floor(Date.now() / 1000));
  const inst = await api('GET', `/repos/${repo}/installation`, jwt);
  const tok = await api('POST', `/app/installations/${inst.id}/access_tokens`, jwt, {
    repositories: [repo.split('/')[1]],
    permissions: { contents: 'write', pull_requests: 'write' },
  });
  return tok.token;
}

async function comment(repo, number, token, mark, text) {
  const rows = await fetchAllComments((path) => api('GET', path, token), repo, number);
  if (repeatsLastWord(rows, mark, text)) return; // the same word twice running adds nothing
  await api('POST', `/repos/${repo}/issues/${number}/comments`, token, { body: `${mark}\n${text}` });
}

/**
 * The head commit's check runs (every page) plus its commit statuses, in the one `{ name, status, conclusion }` shape that
 * `checksVerdict` reads. `getJson(path)` is a GET against the API (GH-2570 item 1: injected, so the run-path step below is
 * unit-tested; without it no run has a workflow, `latestRuns` drops nothing, and a draft PR marked ready stays refused).
 */
export async function checkRunsFrom(getJson, repo, sha) {
  const out = [];
  for (let page = 1; page <= 30; page++) {
    const res = await getJson(`/repos/${repo}/commits/${sha}/check-runs?per_page=100&page=${page}`);
    for (const r of res.check_runs) out.push(checkRunOf(r));
    if (res.check_runs.length < 100) break;
  }
  // Each Actions run's workflow file, which `latestRuns` keys on (GH-2548), read once per run. A run that cannot be read keeps
  // no workflow, so none of its checks is superseded or supersedes another (fail closed).
  for (const run of new Set(out.map((r) => r.run).filter((x) => Number.isSafeInteger(x)))) {
    try {
      const path = (await getJson(`/repos/${repo}/actions/runs/${run}`))?.path;
      if (typeof path === 'string' && path !== '') for (const r of out) if (r.run === run) r.workflow = path;
    } catch { /* unknown workflow: never superseded */ }
  }
  const st = await getJson(`/repos/${repo}/commits/${sha}/status`);
  for (const s of st.statuses ?? []) {
    out.push({ name: s.context, status: s.state === 'pending' ? 'in_progress' : 'completed', conclusion: s.state === 'success' ? 'success' : s.state === 'pending' ? null : 'failure' });
  }
  return out;
}

const checkRunsOf = (repo, sha, token) => checkRunsFrom((path) => api('GET', path, token), repo, sha);

async function unlabel(repo, number, token) {
  try { await api('DELETE', `/repos/${repo}/issues/${number}/labels/${encodeURIComponent(APPROVED)}`, token); } catch { /* already gone */ }
}

async function main() {
  const args = process.argv.slice(2);
  const dry = args.indexOf('--dry-run');
  if (dry >= 0) {
    const payload = JSON.parse(readFileSync(args[dry + 1], 'utf8'));
    const repo = payload.repository?.full_name ?? 'owner/repo';
    // A dry-run payload may carry `checks` (check runs as the API returns them); without it the verdict is "none yet".
    const files = payload.files ?? null;
    const verdict = checksVerdict(payload.checks ?? [], touchesSim(files));
    const who = { approvers: parseApprovers(process.env.FACTORY_APPROVERS), simGuardBy: payload.simGuardBy ?? null, approvedSha: payload.approvedSha ?? null };
    const event = { action: payload.action, label: payload.label?.name, sender: payload.sender?.login, sha: payload.pull_request.head?.sha };
    const d = decide(event, prOf(payload.pull_request, repo), files, verdict, who);
    console.log(JSON.stringify(d, null, 2));
    return;
  }
  const { GITHUB_EVENT_PATH, GITHUB_REPOSITORY: repo, GITHUB_TOKEN, STEWARD_APP_ID, STEWARD_APP_PRIVATE_KEY, FACTORY_APPROVERS } = process.env;
  if (!STEWARD_APP_ID || !STEWARD_APP_PRIVATE_KEY) {
    console.log('gatekeeper not configured: no action');
    return;
  }
  if (!GITHUB_EVENT_PATH || !repo || !GITHUB_TOKEN) throw new Error('GITHUB_EVENT_PATH, GITHUB_REPOSITORY and GITHUB_TOKEN are required');
  const payload = JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8'));
  const number = payload.pull_request.number;
  // Read the live PR, not the payload's snapshot: a title or label may have changed since the event fired.
  const pr = prOf(await api('GET', `/repos/${repo}/pulls/${number}`, GITHUB_TOKEN), repo);
  const files = await filesOf(repo, number, GITHUB_TOKEN, pr.changedFiles);
  const event = { action: payload.action, label: payload.label?.name, sender: payload.sender?.login, sha: payload.pull_request.head?.sha };
  const approvers = parseApprovers(FACTORY_APPROVERS);
  const who = { approvers, simGuardBy: null, approvedSha: null };
  if (pr.labels.includes(APPROVED)) {
    // Every page, and only the app's own comments count: anyone, any other bot included, can write a marker.
    who.approvedSha = await approvedShaOf((path) => api('GET', path, GITHUB_TOKEN), repo, number, process.env.STEWARD_APP_LOGIN || APP_LOGIN);
  }
  if (touchesSim(files) && pr.labels.includes(SIM_GUARD)) {
    try {
      const evs = [];
      for (let page = 1; page <= 30; page++) {
        const rows = await api('GET', `/repos/${repo}/issues/${number}/events?per_page=100&page=${page}`, GITHUB_TOKEN);
        evs.push(...rows);
        if (rows.length < 100) break;
      }
      who.simGuardBy = labelAppliedBy(evs, SIM_GUARD);
    } catch { who.simGuardBy = null; /* unreadable: refuse */ }
  }
  // Check runs of the labelled sha (the payload's head sha; decide refuses unless the live head equals it). This run's
  // own check sits on the default branch's commit under pull_request_target, so it is never in this list. Fail closed.
  const runs = event.sha ? await checkRunsOf(repo, event.sha, GITHUB_TOKEN) : [];
  const d = decide(event, pr, files, checksVerdict(runs, touchesSim(files)), who);
  console.log(`PR ${number}: ${d.action}${d.unlabel ? ' + unlabel' : ''}: ${d.reasons.join(' ')}`);
  if (d.action === 'none' && !d.unlabel) return;
  const token = await mintAppToken(repo, STEWARD_APP_ID, STEWARD_APP_PRIVATE_KEY.replace(/\\n/g, '\n'));
  if (d.action !== 'merge') {
    // If anything had armed auto-merge before, switch it off too (harmless when it was never on).
    if (d.action === 'disable') {
      await graphql(token, 'mutation($id:ID!){disablePullRequestAutoMerge(input:{pullRequestId:$id}){clientMutationId}}', { id: pr.nodeId });
    }
    if (d.unlabel) await unlabel(repo, number, token);
    const tail = d.action === 'none'
      ? CI_WAIT_TAIL
      : d.unlabel ? ' The factory:approved label was removed.' : '';
    await comment(repo, number, token, MARK_DISABLED, `Not merged. ${d.reasons.join(' ')}${tail}`);
    return;
  }
  // CI is finished and green: merge the exact commit that was reviewed, now. No auto-merge, which waits only for the
  // required checks.
  await api('POST', `/repos/${repo}/issues/${number}/comments`, token, { body: `${markApproved(event.sha)}\nApproved at ${event.sha}.` });
  const mm = mergeMutation(pr, event.sha, commitHeadline(pr), commitBody(pr));
  const m = await graphql(token, mm.query, mm.variables);
  if (m.errors?.length) {
    // A ruleset, a new push or anything else GitHub refuses: say so and do no more.
    await comment(repo, number, token, MARK_DISABLED, `GitHub refused the merge: ${m.errors.map((e) => e.message).join(' ')}`);
    return;
  }
  await comment(repo, number, token, MARK_ENABLED, 'CI is finished and green, so the gatekeeper squash-merged this PR.');
}

if (isMain(import.meta.url, process.argv[1])) {
  main().catch((e) => {
    console.error(`gatekeeper: ${e.message}`);
    process.exitCode = 1;
  });
}
