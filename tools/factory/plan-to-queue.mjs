// The bridge from the PM's plan page to the factory queue (design §0.1.1, "The plan page, the queue and the status").
//
// The PM writes a JSON file from the plan page; this script files or updates ONE slice issue per item, labelled
// factory:ready-to-build. An issue still before the queue (intake, triaged or ruled) moves to ready-to-build; one in
// any later state keeps it. It never deletes or closes anything, and never moves an issue past ready-to-build.
//
//   node tools/factory/plan-to-queue.mjs --plan=<file>            # dry run: print what would happen
//   node tools/factory/plan-to-queue.mjs --plan=<file> --apply    # create and update issues (needs GITHUB_TOKEN and GITHUB_REPOSITORY)
//   node tools/factory/plan-to-queue.mjs --status                 # JSON statuses of every marker issue
//
// PRIVACY: the repository is public and the plan page is private. An input naming the page, an artifact, a session or a
// usage figure is refused, and no body ever links the page.

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isMain } from '../is-main.mjs';

export const SKILLS = ['explosion-physics', 'infantry-movement', 'levant-terrain', 'rts-art-direction', 'vehicle-movement'];
export const LANES = ['A', 'B', 'C', 'D'];
export const PRIOS = ['p0', 'p1', 'p2'];
export const RISKS = {
  R0: 'risk:R0-docs',
  R1: 'risk:R1-app',
  R2: 'risk:R2-render',
  R3: 'risk:R3-content',
  R4: 'risk:R4-sim',
  R5: 'risk:R5-server',
  R6: 'risk:R6-art',
  R7: 'risk:R7-ci',
};
export const PLAN_DIR = 'docs/superpowers/plans/';
const KEY = /^[A-Za-z0-9._-]{1,40}$/;
const MARKER = /<!-- factory-plan-key: ([A-Za-z0-9._-]{1,40}) -->/;
const MANAGED_PREFIXES = ['lane:', 'prio:', 'risk:', 'lock:'];

export const markerOf = (key) => `<!-- factory-plan-key: ${key} -->`;
export const keyOf = (body) => MARKER.exec(body ?? '')?.[1] ?? null;

/** The privacy refusal for one string: a reason, or null. */
export function privacyProblem(s) {
  if (/claude\.ai/i.test(s)) return 'names claude.ai';
  if (/\/artifact\//i.test(s)) return 'contains an artifact path';
  if (/session_/i.test(s)) return 'contains a session id';
  if (/\d+(\.\d+)?\s*%[^\n]{0,40}usage|usage[^\n]{0,40}\d+(\.\d+)?\s*%/i.test(s)) return 'contains a usage percentage';
  if (/\b\d[\d,.]*\s*[kKmM]?\s*tokens?\b/.test(s)) return 'contains a token figure';
  return null;
}

function* strings(v) {
  if (typeof v === 'string') yield v;
  else if (Array.isArray(v)) for (const x of v) yield* strings(x);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) yield* strings(x);
}

/**
 * @param {unknown} doc
 * @param {{exists?: (path: string) => boolean, locks?: readonly string[]}} [ctx]
 * @returns {string[]}
 */
export function validatePlan(doc, ctx = {}) {
  const exists = ctx.exists ?? (() => true);
  const locks = ctx.locks ?? [];
  const items = doc && typeof doc === 'object' ? doc.items : null;
  if (!Array.isArray(items)) return ['the plan has no "items" array'];
  const problems = [];
  const seen = new Set();
  const issues = new Set();
  items.forEach((it, i) => {
    const at = `items[${i}]`;
    if (!it || typeof it !== 'object') return void problems.push(`${at} is not an object`);
    for (const s of strings(it)) {
      const why = privacyProblem(s);
      if (why) problems.push(`${at} refused: a string ${why} (the repository is public, the plan page is private)`);
      // A line break, or a comment opener or closer, could start a fake section or forge a factory-plan-key marker in the issue body.
      if (/[\r\n]/.test(s) || s.includes('<!--') || s.includes('-->')) {
        problems.push(`${at} refused: a string holds a line break, "<!--" or "-->" (one line each; it could forge a section or a marker)`);
      }
    }
    if (typeof it.key !== 'string' || !KEY.test(it.key)) problems.push(`${at}.key must match ${KEY}`);
    else if (seen.has(it.key)) problems.push(`${at}.key "${it.key}" appears twice`);
    else seen.add(it.key);
    if (typeof it.title !== 'string' || it.title.trim() === '' || it.title.length > 120) problems.push(`${at}.title must be 1 to 120 characters`);
    if (!LANES.includes(it.lane)) problems.push(`${at}.lane must be one of ${LANES.join(', ')}`);
    if (!PRIOS.includes(it.prio)) problems.push(`${at}.prio must be one of ${PRIOS.join(', ')}`);
    if (!Object.hasOwn(RISKS, it.risk)) problems.push(`${at}.risk must be one of ${Object.keys(RISKS).join(', ')}`);
    if (it.plan !== undefined) {
      if (typeof it.plan !== 'string' || !it.plan.startsWith(PLAN_DIR) || it.plan.includes('..')) problems.push(`${at}.plan must sit under ${PLAN_DIR}`);
      else if (!exists(it.plan)) problems.push(`${at}.plan "${it.plan}" does not exist`);
    }
    for (const field of ['skills', 'locks']) {
      if (it[field] !== undefined && (!Array.isArray(it[field]) || it[field].some((x) => typeof x !== 'string'))) problems.push(`${at}.${field} must be an array of strings`);
    }
    for (const s of Array.isArray(it.skills) ? it.skills : []) if (typeof s === 'string' && !SKILLS.includes(s)) problems.push(`${at}.skills has "${s}", which is not one of the five domain skills`);
    for (const l of Array.isArray(it.locks) ? it.locks : []) if (typeof l === 'string' && !locks.includes(l)) problems.push(`${at}.locks has "${l}", which is not in factory-labels.json`);
    if (!Array.isArray(it.acceptance) || it.acceptance.length < 1 || it.acceptance.some((a) => typeof a !== 'string' || a.trim() === '')) {
      problems.push(`${at}.acceptance needs at least one non-empty line`);
    }
    if (it.issue !== undefined && !(Number.isInteger(it.issue) && it.issue > 0)) problems.push(`${at}.issue must be a positive integer`);
    else if (it.issue !== undefined) {
      if (issues.has(it.issue)) problems.push(`${at}.issue GH-${it.issue} is named by two items`);
      issues.add(it.issue);
    }
  });
  return problems;
}

const bullets = (a) => a.map((x) => `- ${x.trim()}`).join('\n');
const skillLines = (s) => (s && s.length ? s.map((x) => `- [x] ${x}`).join('\n') : 'None.');
const planLine = (p) => p ?? 'None yet.';

function sectionsOf(item) {
  return {
    Acceptance: bullets(item.acceptance),
    Plan: planLine(item.plan),
    'Domain skills': skillLines(item.skills),
  };
}

/** Risk classes whose slices are art, render or content work: each should name a domain skill (the lead, 17 Dec). */
export const SKILLED_RISKS = ['R2', 'R3', 'R6'];

/**
 * A warning for each R2, R3 or R6 item that names no domain skill: on 17 Dec, 7 of 13 render slices named none. A warning,
 * not a refusal (a render slice can be pure plumbing); the PR-body check (pr-body.mjs) then asks for the skills its paths
 * call for. Pure.
 * @param {{items?: readonly {key?: string, risk?: string, skills?: readonly string[]}[]}} doc
 * @returns {string[]}
 */
export function skillWarnings(doc) {
  return (doc?.items ?? [])
    .filter((it) => SKILLED_RISKS.includes(it?.risk) && !(Array.isArray(it.skills) && it.skills.length > 0))
    .map((it) => `${it.key}: an ${it.risk} slice names no domain skill; add the one(s) its paths call for (\`pnpm factory:verify --plan\` names them), or say in its plan why none applies`);
}

export function bodyOf(item) {
  const body = [
    '## Problem / Goal',
    item.title.trim(),
    '## Acceptance',
    bullets(item.acceptance),
    '## Plan',
    planLine(item.plan),
    '## Domain skills',
    skillLines(item.skills),
    '## Source',
    "The PM's plan page.",
    markerOf(item.key),
  ].join('\n\n');
  return body;
}

/** Replace the Acceptance, Plan and Domain skills sections of an existing body, keeping every other section as written. */
export function refreshBody(existing, item) {
  const want = sectionsOf(item);
  const parts = String(existing ?? '').replace(/\s*<!-- factory-plan-key: [^>]* -->/g, '').split(/^(?=## )/m);
  const seen = new Set();
  const out = parts.map((part) => {
    const m = /^## (.+?)\s*\n/.exec(part);
    if (m && Object.hasOwn(want, m[1])) {
      seen.add(m[1]);
      return `## ${m[1]}\n\n${want[m[1]]}\n\n`;
    }
    return part;
  });
  let body = out.join('').replace(/\s+$/, '');
  for (const name of Object.keys(want)) if (!seen.has(name)) body += `\n\n## ${name}\n\n${want[name]}`;
  return `${body}\n\n${markerOf(item.key)}`;
}

/** The factory states an issue holds before it is queued; planning it moves it to ready-to-build. */
export const PRE_QUEUE = ['factory:intake', 'factory:triaged', 'factory:ruled'];

const wantedLabels = (item) => [`lane:${item.lane}`, `prio:${item.prio}`, RISKS[item.risk], ...(item.locks ?? [])];

function assertPublicSafe(text, what) {
  const why = privacyProblem(text);
  if (why) throw new Error(`refused: ${what} ${why}`);
}

/**
 * @param {readonly any[]} items validated plan items
 * @param {readonly {number: number, title: string, state?: string, labels: string[], body?: string | null}[]} existingIssues
 */
export function planSync(items, existingIssues) {
  const byKey = new Map();
  const byNumber = new Map();
  for (const issue of existingIssues) {
    byNumber.set(issue.number, issue);
    const k = keyOf(issue.body);
    if (k && !byKey.has(k)) byKey.set(k, issue);
  }
  const create = [];
  const update = [];
  const unchanged = [];
  const matched = new Set();
  for (const item of items) {
    const issue = byKey.get(item.key) ?? (item.issue !== undefined ? byNumber.get(item.issue) : undefined);
    const want = wantedLabels(item);
    if (!issue) {
      const body = bodyOf(item);
      assertPublicSafe(item.title, 'the title');
      assertPublicSafe(body, 'the body');
      create.push({ key: item.key, title: item.title.trim(), body, labels: ['factory:ready-to-build', ...want] });
      continue;
    }
    matched.add(issue.number);
    if (issue.state === 'closed') {
      unchanged.push({ key: item.key, number: issue.number });
      continue;
    }
    const have = issue.labels;
    const kept = have.filter((l) => !MANAGED_PREFIXES.some((p) => l.startsWith(p)));
    const labels = [...kept, ...want];
    // An issue with no factory:* label, or only states BEFORE the queue (intake, triaged, ruled), gets ready-to-build:
    // putting it in the plan is the step after its ruling (the lead, 15 Dec: the queue is never empty). Any other
    // state label (designing, awaiting-ruling, building and on) is left exactly as it is.
    const states = have.filter((l) => l.startsWith('factory:'));
    if (states.every((l) => PRE_QUEUE.includes(l))) {
      for (const l of states) labels.splice(labels.indexOf(l), 1);
      labels.push('factory:ready-to-build');
    }
    const body = refreshBody(issue.body ?? '', item);
    assertPublicSafe(body, 'the body');
    const changes = {};
    if (issue.title !== item.title.trim()) changes.title = item.title.trim();
    if (body !== (issue.body ?? '')) changes.body = body;
    if ([...labels].sort().join('\n') !== [...have].sort().join('\n')) changes.labels = labels;
    if (Object.keys(changes).length === 0) unchanged.push({ key: item.key, number: issue.number });
    else update.push({ key: item.key, number: issue.number, ...changes });
  }
  const dropped = [];
  const keys = new Set(items.map((i) => i.key));
  for (const issue of existingIssues) {
    const k = keyOf(issue.body);
    if (k && !keys.has(k) && !matched.has(issue.number)) dropped.push({ key: k, number: issue.number });
  }
  return { create, update, unchanged, dropped };
}

/** Per key: the issue, its factory:* state label (or "none"), whether it is closed, and its title. */
export function statusOf(issues) {
  const out = {};
  for (const issue of issues) {
    const key = keyOf(issue.body);
    if (!key || Object.hasOwn(out, key)) continue;
    out[key] = {
      issue: issue.number,
      state: issue.labels.find((l) => l.startsWith('factory:')) ?? 'none',
      closed: issue.state === 'closed',
      title: issue.title,
    };
  }
  return out;
}

async function github(method, path, token, body) {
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
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${await res.text()}`);
  return res.json();
}

async function allIssues(repo, token) {
  const all = [];
  for (let page = 1; ; page++) {
    const batch = await github('GET', `/repos/${repo}/issues?state=all&per_page=100&page=${page}`, token);
    for (const i of batch) {
      if (i.pull_request) continue;
      all.push({ number: i.number, title: i.title, state: i.state, labels: i.labels.map((l) => (typeof l === 'string' ? l : l.name)), body: i.body ?? '' });
    }
    if (batch.length < 100) return all;
  }
}

async function main(argv) {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  const root = new URL('../../', import.meta.url);
  if (argv.includes('--status')) {
    if (!token || !repo) {
      console.log('plan-to-queue: no token: nothing read');
      return;
    }
    console.log(JSON.stringify(statusOf(await allIssues(repo, token)), null, 2));
    return;
  }
  const planPath = argv.find((a) => a.startsWith('--plan='))?.slice('--plan='.length);
  if (!planPath) throw new Error('pass --plan=<file> (or --status)');
  const apply = argv.includes('--apply');
  if (apply && (!token || !repo)) throw new Error('--apply needs GITHUB_TOKEN and GITHUB_REPOSITORY');
  const doc = JSON.parse(readFileSync(planPath, 'utf8'));
  const locks = JSON.parse(readFileSync(new URL('.github/factory-labels.json', root), 'utf8')).labels.map((l) => l.name).filter((n) => n.startsWith('lock:'));
  const problems = validatePlan(doc, { exists: (p) => existsSync(fileURLToPath(new URL(p, root))), locks });
  if (problems.length) {
    for (const p of problems) console.error(`plan-to-queue: ${p}`);
    process.exit(1);
  }
  for (const w of skillWarnings(doc)) console.log(`plan-to-queue: warning: ${w}`);
  const existing = token && repo ? await allIssues(repo, token) : [];
  const plan = planSync(doc.items, existing);
  for (const c of plan.create) console.log(`create ${c.key}: ${c.title} [${c.labels.join(', ')}]`);
  for (const u of plan.update) console.log(`update ${u.key} GH-${u.number}: ${Object.keys(u).filter((k) => ['title', 'body', 'labels'].includes(k)).join(', ')}`);
  for (const u of plan.unchanged) console.log(`unchanged ${u.key} GH-${u.number}`);
  for (const d of plan.dropped) console.log(`dropped ${d.key} GH-${d.number} (no longer in the plan; reported only, the PM decides)`);
  if (!token || !repo) console.log('plan-to-queue: no token, so every item shows as a create.');
  if (!apply) {
    console.log('plan-to-queue: dry run (pass --apply to change GitHub).');
    return;
  }
  for (const c of plan.create) {
    const made = await github('POST', `/repos/${repo}/issues`, token, { title: c.title, body: c.body, labels: c.labels });
    console.log(`created GH-${made.number} for ${c.key}`);
  }
  for (const u of plan.update) {
    const patch = { ...(u.title ? { title: u.title } : {}), ...(u.body ? { body: u.body } : {}), ...(u.labels ? { labels: u.labels } : {}) };
    await github('PATCH', `/repos/${repo}/issues/${u.number}`, token, patch);
  }
  console.log(`plan-to-queue: created ${plan.create.length}, updated ${plan.update.length}, closed 0.`);
}

if (isMain(import.meta.url, process.argv[1])) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`plan-to-queue: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
