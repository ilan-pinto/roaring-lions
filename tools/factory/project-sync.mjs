// The Project board's Status, kept in step with the labels (the lead, 29 Nov 2026).
//
// The lead's GitHub Project (private, user-owned) is a VIEW of the factory, never a second queue: labels are the truth
// (ruling Q4). GitHub's built-in project workflows set Status only when an item is added (the default) and when it closes,
// so without this every open item read "Backlog" whatever its labels said. This copies each item's labels onto its
// Status, one way, by the rules in `.github/factory-project.json`. It never edits a label, an issue or a PR, and touches
// only items from the one repository the config names.
//
//   node tools/factory/project-sync.mjs            # dry run: print the plan, change nothing
//   node tools/factory/project-sync.mjs --apply    # needs FACTORY_PROJECT_TOKEN (a classic token with `project` scope:
//                                                  # GitHub Apps cannot write a USER-owned project)
//
// With no token it says "not configured" and exits 0, so the workflow is harmless until the lead adds the secret.
// Node built-ins only (fetch is global in Node 22), so the workflow needs no `pnpm install`.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const CONFIG_PATH = new URL('../../.github/factory-project.json', import.meta.url);

/** Every problem with the config, one line each; empty means fit to use. Pure. */
export function configProblems(cfg) {
  const p = [];
  if (!cfg || typeof cfg !== 'object') return ['the config is not an object'];
  if (typeof cfg.owner !== 'string' || !/^[A-Za-z0-9-]+$/.test(cfg.owner)) p.push('"owner" must be a GitHub login');
  if (!Number.isInteger(cfg.number) || cfg.number < 1) p.push('"number" must be the project number');
  if (typeof cfg.repo !== 'string' || !/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(cfg.repo)) p.push('"repo" must be owner/name');
  if (typeof cfg.field !== 'string' || cfg.field === '') p.push('"field" must name the single-select field');
  if (!Array.isArray(cfg.rules) || cfg.rules.length === 0) return [...p, '"rules" must be a non-empty array'];
  cfg.rules.forEach((r, i) => {
    if (!r || typeof r.status !== 'string' || r.status === '') p.push(`rules[${i}].status must name a Status option`);
    const hasClosed = r && r.closed === true;
    const hasLabels = r && Array.isArray(r.labels) && r.labels.length > 0 && r.labels.every((l) => typeof l === 'string' && l !== '');
    if (hasClosed === hasLabels) p.push(`rules[${i}] needs exactly one of "closed": true or a non-empty "labels" list`);
  });
  if (/https?:|token|secret/i.test(JSON.stringify({ ...cfg, $comment: undefined }))) p.push('the config must carry no link, token or secret');
  return p;
}

/**
 * The Status an item should have: the first rule that matches, or null when none does (the item is left alone). Pure.
 * @param {{state: string, labels: readonly string[]}} item
 * @param {readonly {status: string, closed?: boolean, labels?: readonly string[]}[]} rules
 */
export function statusFor(item, rules) {
  const closed = item.state.toLowerCase() !== 'open';
  for (const r of rules) {
    if (r.closed === true ? closed : (r.labels ?? []).some((l) => item.labels.includes(l))) return r.status;
  }
  return null;
}

/**
 * What to change on the board. Only items from `repo` are considered; an item already at its Status is unchanged; a
 * Status the board has no option for is reported, never invented. Option names match without case. Pure.
 * @param {readonly {itemId: string, repo: string, number: number, state: string, labels: readonly string[], status: string | null}[]} items
 * @param {readonly {id: string, name: string}[]} options the field's single-select options
 * @param {{repo: string, rules: readonly any[]}} cfg
 */
export function planSync(items, options, cfg) {
  const byName = new Map(options.map((o) => [o.name.toLowerCase(), o]));
  const set = [];
  const missing = new Set();
  let unchanged = 0;
  for (const item of items) {
    if (item.repo !== cfg.repo) continue;
    const want = statusFor(item, cfg.rules);
    if (want === null) continue;
    const option = byName.get(want.toLowerCase());
    if (!option) {
      missing.add(want);
      continue;
    }
    if ((item.status ?? '').toLowerCase() === option.name.toLowerCase()) unchanged++;
    else set.push({ itemId: item.itemId, number: item.number, from: item.status, to: option.name, optionId: option.id });
  }
  set.sort((a, b) => a.number - b.number);
  return { set, unchanged, missing: [...missing].sort() };
}

async function graphql(token, query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.errors) throw new Error(`GraphQL: HTTP ${res.status} ${JSON.stringify(body.errors ?? body).slice(0, 300)}`);
  return body.data;
}

const BOARD = `query($owner: String!, $number: Int!, $field: String!, $after: String) {
  user(login: $owner) { projectV2(number: $number) {
    id
    field(name: $field) { ... on ProjectV2SingleSelectField { id options { id name } } }
    items(first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        fieldValueByName(name: $field) { ... on ProjectV2ItemFieldSingleSelectValue { name } }
        content {
          ... on Issue { number state repository { nameWithOwner } labels(first: 50) { nodes { name } } }
          ... on PullRequest { number state repository { nameWithOwner } labels(first: 50) { nodes { name } } }
        }
      }
    }
  } }
}`;

const SET = `mutation($project: ID!, $item: ID!, $field: ID!, $option: String!) {
  updateProjectV2ItemFieldValue(input: { projectId: $project, itemId: $item, fieldId: $field, value: { singleSelectOptionId: $option } }) { projectV2Item { id } }
}`;

async function main(argv) {
  const apply = argv.includes('--apply');
  const cfg = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
  const problems = configProblems(cfg);
  if (problems.length) {
    for (const p of problems) console.error(`project-sync: ${p}`);
    process.exit(1);
  }
  const token = process.env.FACTORY_PROJECT_TOKEN;
  if (!token) {
    console.log('project-sync: not configured (no FACTORY_PROJECT_TOKEN secret); nothing was read or changed.');
    return;
  }
  const items = [];
  /** @type {any} */ let project;
  /** @type {any} */ let field;
  for (let after = null; ; ) {
    const data = await graphql(token, BOARD, { owner: cfg.owner, number: cfg.number, field: cfg.field, after });
    project = data.user?.projectV2;
    if (!project) throw new Error(`no project ${cfg.number} for ${cfg.owner}, or the token cannot read it`);
    field = project.field;
    if (!field?.options) throw new Error(`the project has no single-select field "${cfg.field}"`);
    for (const n of project.items.nodes) {
      if (!n.content?.repository) continue; // a draft note, or content the token cannot see
      items.push({
        itemId: n.id,
        repo: n.content.repository.nameWithOwner,
        number: n.content.number,
        state: n.content.state,
        labels: n.content.labels.nodes.map((l) => l.name),
        status: n.fieldValueByName?.name ?? null,
      });
    }
    if (!project.items.pageInfo.hasNextPage) break;
    after = project.items.pageInfo.endCursor;
  }
  const plan = planSync(items, field.options, cfg);
  console.log(`project-sync: ${items.length} item(s); ${plan.unchanged} already right; ${plan.set.length} to change.${apply ? '' : ' Dry run: nothing changed.'}`);
  for (const s of plan.set) console.log(`  GH-${s.number}: ${s.from ?? '(none)'} -> ${s.to}`);
  for (const m of plan.missing) console.log(`  the board has no "${m}" option: items that map to it were left alone`);
  if (!apply) return;
  const failed = [];
  for (const s of plan.set) {
    try {
      await graphql(token, SET, { project: project.id, item: s.itemId, field: field.id, option: s.optionId });
    } catch (err) {
      failed.push(`GH-${s.number}: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`);
    }
  }
  if (failed.length) {
    for (const f of failed) console.error(`project-sync: ${f}`);
    process.exit(1);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`project-sync: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
