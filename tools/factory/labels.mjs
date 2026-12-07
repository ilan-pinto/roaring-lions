// The code factory's label sync (docs/superpowers/specs/2026-11-24-code-factory-design.md, §4 and §0.1 step 1).
//
// `.github/factory-labels.json` is the list. This module checks it (`problemsOf`), works out what to change on GitHub
// (`planLabelSync`) and, run as a script, applies the plan. The plan only CREATES labels that are missing and UPDATES
// labels whose colour or description differ. It never deletes a label and never touches a label that is not in the
// list, so the repository's own labels (lane:*, area:*, type:*, parked, plan:gate, ...) are safe.
//
//   node tools/factory/labels.mjs              # dry run: print the plan, change nothing (the default without a token)
//   node tools/factory/labels.mjs --apply      # apply it (needs GITHUB_TOKEN and GITHUB_REPOSITORY; the workflow)
//
// Node built-ins only (fetch is global in Node 22), so the workflow needs no `pnpm install`.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const LABELS_PATH = new URL('../../.github/factory-labels.json', import.meta.url);

/** The factory's states, in line order (design §4). Exactly one `factory:*` label sits on an item at a time. */
export const FACTORY_STATES = [
  'factory:intake',
  'factory:triaged',
  'factory:designing',
  'factory:awaiting-ruling',
  'factory:ruled',
  'factory:ready-to-build',
  'factory:building',
  'factory:verifying',
  'factory:in-review',
  'factory:approved',
  'factory:on-train',
  'factory:blocked',
];

/**
 * The issue statuses (the lead's rules of 27 Nov and 2 Dec 2026), separate from the factory states: `status:in-progress`
 * while an issue is worked; `status:in-dev` once its PR is merged to dev, done for its week and ready for the next release
 * (tools/factory/dev-status.mjs); `status:done`, with the issue closed, once its change reaches main
 * (tools/factory/promote-status.mjs flips it at a promotion).
 */
export const STATUS_LABELS = ['status:in-progress', 'status:in-dev', 'status:done'];

/** The risk classes (design §3.1, S1 table). */
export const RISK_CLASSES = ['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7'];

const COLOUR = /^[0-9a-f]{6}$/;
const NAME_MAX = 50; // GitHub's limit on a label name
const DESCRIPTION_MAX = 100; // GitHub's limit on a label description

/**
 * Every problem with a label list, as one line each; an empty array means the list is fit to sync.
 * @param {unknown} doc the parsed contents of factory-labels.json
 * @returns {string[]}
 */
export function problemsOf(doc) {
  const problems = [];
  const labels = doc && typeof doc === 'object' && Array.isArray(/** @type {any} */ (doc).labels) ? /** @type {any} */ (doc).labels : null;
  if (!labels) return ['the file has no "labels" array'];
  if (labels.length === 0) return ['the "labels" array is empty'];
  const seen = new Set();
  labels.forEach((label, i) => {
    const at = `labels[${i}]`;
    if (!label || typeof label !== 'object') {
      problems.push(`${at} is not an object`);
      return;
    }
    const { name, color, description } = label;
    if (typeof name !== 'string' || name.trim() !== name || name.length === 0 || name.length > NAME_MAX) {
      problems.push(`${at}.name must be 1 to ${NAME_MAX} characters with no outer spaces`);
    } else {
      const key = name.toLowerCase(); // GitHub compares label names without case
      if (seen.has(key)) problems.push(`${at}.name "${name}" appears twice (names are case-insensitive)`);
      seen.add(key);
    }
    if (typeof color !== 'string' || !COLOUR.test(color)) problems.push(`${at}.color must be six lower-case hex digits, no leading hash`);
    if (typeof description !== 'string' || description.length === 0 || description.length > DESCRIPTION_MAX) {
      problems.push(`${at}.description must be 1 to ${DESCRIPTION_MAX} characters`);
    }
  });
  for (const state of FACTORY_STATES) if (!seen.has(state)) problems.push(`the factory state "${state}" has no label`);
  const states = new Set(FACTORY_STATES);
  for (const key of seen) {
    if (key.startsWith('factory:') && !states.has(key)) problems.push(`"${key}" is not one of the factory states`);
  }
  for (const status of STATUS_LABELS) if (!seen.has(status)) problems.push(`the issue status "${status}" has no label`);
  const statuses = new Set(STATUS_LABELS);
  for (const key of seen) {
    if (key.startsWith('status:') && !statuses.has(key)) problems.push(`"${key}" is not one of the issue statuses`);
  }
  for (const risk of RISK_CLASSES) {
    if (![...seen].some((key) => key.startsWith(`risk:${risk.toLowerCase()}-`))) problems.push(`the risk class ${risk} has no label`);
  }
  return problems;
}

/**
 * What to change on GitHub so every wanted label exists with its colour and description.
 * Never deletes, and never touches a label that is not wanted.
 * @param {readonly {name: string, color: string, description?: string | null}[]} existing labels on GitHub now
 * @param {readonly {name: string, color: string, description: string}[]} wanted the list
 * @returns {{create: {name: string, color: string, description: string}[], update: {from: string, name: string, color: string, description: string}[]}}
 */
export function planLabelSync(existing, wanted) {
  const byKey = new Map(existing.map((label) => [label.name.toLowerCase(), label]));
  const create = [];
  const update = [];
  for (const want of wanted) {
    const have = byKey.get(want.name.toLowerCase());
    if (!have) {
      create.push({ name: want.name, color: want.color, description: want.description });
    } else if (have.name !== want.name || have.color.toLowerCase() !== want.color || (have.description ?? '') !== want.description) {
      update.push({ from: have.name, name: want.name, color: want.color, description: want.description });
    }
  }
  return { create, update };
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
  return res.status === 204 ? null : res.json();
}

async function existingLabels(repo, token) {
  const all = [];
  for (let page = 1; ; page++) {
    const batch = await github('GET', `/repos/${repo}/labels?per_page=100&page=${page}`, token);
    all.push(...batch);
    if (batch.length < 100) return all;
  }
}

async function main(argv) {
  const apply = argv.includes('--apply');
  const doc = JSON.parse(readFileSync(LABELS_PATH, 'utf8'));
  const problems = problemsOf(doc);
  if (problems.length > 0) {
    for (const p of problems) console.error(`factory-labels: ${p}`);
    process.exit(1);
  }
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) {
    console.log(`factory-labels: ${doc.labels.length} labels, list is valid; no GITHUB_TOKEN/GITHUB_REPOSITORY, so nothing was read or changed.`);
    if (apply) process.exit(1);
    return;
  }
  const plan = planLabelSync(await existingLabels(repo, token), doc.labels);
  for (const c of plan.create) console.log(`create ${c.name}`);
  for (const u of plan.update) console.log(`update ${u.from}${u.from === u.name ? '' : ` -> ${u.name}`}`);
  if (plan.create.length + plan.update.length === 0) console.log('factory-labels: every label is current.');
  if (!apply) {
    console.log('factory-labels: dry run (pass --apply to change GitHub).');
    return;
  }
  for (const c of plan.create) await github('POST', `/repos/${repo}/labels`, token, c);
  for (const u of plan.update) {
    await github('PATCH', `/repos/${repo}/labels/${encodeURIComponent(u.from)}`, token, { new_name: u.name, color: u.color, description: u.description });
  }
  console.log(`factory-labels: created ${plan.create.length}, updated ${plan.update.length}, deleted 0.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`factory-labels: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
