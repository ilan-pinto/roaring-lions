// The code factory's gatekeeper (docs/superpowers/specs/2026-11-24-code-factory-design.md, §0.1 step 2).
//
// The steward signals approval with the label `factory:approved`. This module decides, for one pull_request_target
// event, whether to turn GitHub's native auto-merge ON for that PR, turn it OFF, or do nothing, and (run as a script)
// does it as the GitHub App `lions-gatekeeper`. GitHub itself merges once the dev ruleset's required checks pass.
// It FAILS CLOSED: every doubt is a reason not to enable, and `decide` is pure so every refusal is a test.
//
//   node tools/factory/gatekeeper.mjs                          # the workflow: reads the event, acts as the app
//   node tools/factory/gatekeeper.mjs --dry-run <payload.json> # print the decision, call nothing
//
// A dry-run payload is a pull_request_target payload, optionally with a top-level `files` array of changed paths.
// Node built-ins only (fetch is global in Node 22). NEVER check out or run the PR's code from the workflow.

import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const APPROVED = 'factory:approved';
export const BLOCKING_LABELS = ['factory:awaiting-ruling', 'factory:blocked', 'parked', 'plan:gate'];
export const FILE_CAP = 3000;
export const MARK_ENABLED = '<!-- factory-gatekeeper:enabled -->';
export const MARK_DISABLED = '<!-- factory-gatekeeper:disabled -->';
const PROTECTED_PATHS = ['.github/factory-labels.json', 'tools/factory/gatekeeper.mjs', 'data/arena/results.json'];
const PROTECTED_PREFIXES = ['.github/workflows/'];
const NOT_ALLOWED_MESSAGE = 'Settings -> General -> Allow auto-merge must be on';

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
  if (/^\s*(HOLD FOR LEAD|NEXT RELEASE)/i.test(pr.title)) why.push('The title says HOLD FOR LEAD or NEXT RELEASE, so only the lead merges it.');
  if (/PARKED/i.test(pr.title)) why.push('The title says PARKED.');
  for (const l of pr.labels) if (BLOCKING_LABELS.includes(l)) why.push(`The label ${l} blocks an automatic merge.`);
  if (/\[bot\]$/i.test(pr.author)) why.push(`The author ${pr.author} is a bot, and a human looks at bot PRs.`);
  if (pr.headRef === 'main') why.push('The head branch is main (the back-merge), which a human merges.');
  if (pr.headRef.startsWith('visual-bless/')) why.push('The head branch is a visual bless, which a human reviews.');
  if (pr.changedFiles > FILE_CAP || !Array.isArray(files)) {
    why.push(`The changed-file list is unknown (more than ${FILE_CAP} files or unavailable), so the PR fails closed.`);
  } else {
    const hit = files.find((f) => PROTECTED_PATHS.includes(f) || PROTECTED_PREFIXES.some((p) => f.startsWith(p)));
    if (hit) why.push(`The PR changes ${hit}, which only the lead merges.`);
  }
  return why;
}

/**
 * @param {{ action: string, label?: string }} event the pull_request_target action and, for labeled/unlabeled, the label
 * @param {Pr} pr
 * @param {string[]|null} files every changed path, or null when unknown
 * @returns {{ action: 'enable'|'disable'|'none', reasons: string[], unlabel: boolean }}
 */
export function decide(event, pr, files) {
  const labelNow = event.action === 'labeled' && event.label === APPROVED;
  const approved = pr.labels.includes(APPROVED) || labelNow;
  if (event.action === 'unlabeled' && event.label === APPROVED) {
    return { action: 'disable', reasons: ['The factory:approved label was removed, so auto-merge is turned off.'], unlabel: false };
  }
  if (!approved) return { action: 'none', reasons: ['The PR is not approved (no factory:approved label).'], unlabel: false };
  if (event.action === 'synchronize') {
    return { action: 'disable', reasons: ['New commits were pushed after approval, so the PR needs a fresh review.'], unlabel: true };
  }
  if (event.action === 'converted_to_draft') {
    return { action: 'disable', reasons: ['The PR was converted to a draft, so approval is withdrawn.'], unlabel: true };
  }
  const why = exclusionsOf(pr, files);
  if (why.length > 0) return { action: 'disable', reasons: why, unlabel: labelNow };
  return { action: 'enable', reasons: ['The PR is approved and no exclusion applies.'], unlabel: false };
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
  const rows = await api('GET', `/repos/${repo}/issues/${number}/comments?per_page=100`, token);
  const last = [...rows].reverse().find((c) => c.body.includes(MARK_ENABLED) || c.body.includes(MARK_DISABLED));
  if (last && last.body.includes(mark) && last.body.endsWith(text)) return; // the same word twice running adds nothing
  await api('POST', `/repos/${repo}/issues/${number}/comments`, token, { body: `${mark}\n${text}` });
}

async function main() {
  const args = process.argv.slice(2);
  const dry = args.indexOf('--dry-run');
  if (dry >= 0) {
    const payload = JSON.parse(readFileSync(args[dry + 1], 'utf8'));
    const repo = payload.repository?.full_name ?? 'owner/repo';
    const d = decide({ action: payload.action, label: payload.label?.name }, prOf(payload.pull_request, repo), payload.files ?? null);
    console.log(JSON.stringify(d, null, 2));
    return;
  }
  const { GITHUB_EVENT_PATH, GITHUB_REPOSITORY: repo, GITHUB_TOKEN, STEWARD_APP_ID, STEWARD_APP_PRIVATE_KEY } = process.env;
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
  const d = decide({ action: payload.action, label: payload.label?.name }, pr, files);
  console.log(`PR ${number}: ${d.action}${d.unlabel ? ' + unlabel' : ''}: ${d.reasons.join(' ')}`);
  if (d.action === 'none') return;
  const token = await mintAppToken(repo, STEWARD_APP_ID, STEWARD_APP_PRIVATE_KEY.replace(/\\n/g, '\n'));
  if (d.action === 'disable') {
    await graphql(token, 'mutation($id:ID!){disablePullRequestAutoMerge(input:{pullRequestId:$id}){clientMutationId}}', { id: pr.nodeId });
    if (d.unlabel) {
      try { await api('DELETE', `/repos/${repo}/issues/${number}/labels/${encodeURIComponent(APPROVED)}`, token); } catch { /* already gone */ }
    }
    await comment(repo, number, token, MARK_DISABLED, `Auto-merge is off. ${d.reasons.join(' ')}${d.unlabel ? ' The factory:approved label was removed.' : ''}`);
    return;
  }
  const input = { pullRequestId: pr.nodeId, commitHeadline: commitHeadline(pr), commitBody: commitBody(pr) };
  const on = await graphql(token,
    'mutation($id:ID!,$h:String!,$b:String!){enablePullRequestAutoMerge(input:{pullRequestId:$id,mergeMethod:SQUASH,commitHeadline:$h,commitBody:$b}){clientMutationId}}',
    { id: input.pullRequestId, h: input.commitHeadline, b: input.commitBody });
  const msg = (on.errors ?? []).map((e) => e.message).join(' ');
  if (/auto.?merge is not allowed/i.test(msg)) {
    console.log(NOT_ALLOWED_MESSAGE);
    await comment(repo, number, token, MARK_DISABLED, `Auto-merge could not be turned on: ${NOT_ALLOWED_MESSAGE}.`);
    return;
  }
  if (/clean status/i.test(msg) && pr.headSha) {
    // Every required check already passed, so there is nothing to wait for: merge the exact commit that was reviewed.
    const m = await graphql(token,
      'mutation($id:ID!,$h:String!,$b:String!,$sha:GitObjectID!){mergePullRequest(input:{pullRequestId:$id,mergeMethod:SQUASH,commitHeadline:$h,commitBody:$b,expectedHeadOid:$sha}){clientMutationId}}',
      { id: input.pullRequestId, h: input.commitHeadline, b: input.commitBody, sha: pr.headSha });
    if (m.errors?.length) throw new Error(`merge refused: ${m.errors.map((e) => e.message).join(' ')}`);
    await comment(repo, number, token, MARK_ENABLED, 'The required checks had already passed, so the gatekeeper squash-merged this PR.');
    return;
  }
  if (msg) {
    await api('DELETE', `/repos/${repo}/issues/${number}/labels/${encodeURIComponent(APPROVED)}`, token).catch(() => {});
    await comment(repo, number, token, MARK_DISABLED, `Auto-merge was refused by GitHub, so the factory:approved label was removed: ${msg}`);
    return;
  }
  await comment(repo, number, token, MARK_ENABLED, 'Auto-merge is on: GitHub squash-merges this PR when the required checks pass.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`gatekeeper: ${e.message}`);
    process.exitCode = 1;
  });
}
