// The code factory's queue (docs/superpowers/specs/2026-11-24-code-factory-design.md, §0 ruling Q4 and S0).
//
// GitHub labels are the queue. `nextSlices` reads a list of issues and says what a worker may pull next, per lane.
// READ ONLY: this module never writes to GitHub.
//
//   node tools/factory/queue.mjs [--lane=A] [--floor=14] [--json]
//
// With GITHUB_TOKEN and GITHUB_REPOSITORY it reads the open issues labelled factory:ready-to-build, building, ruled, triaged
// and awaiting-ruling, and ends with the queue's health against its floor (`--floor=<n>`, default QUEUE_FLOOR).
// Node built-ins only (fetch is global in Node 22).

import { BUILDER_CAP } from './pace.mjs';
import { isMain } from '../is-main.mjs';

export const SKILLS = ['explosion-physics', 'infantry-movement', 'levant-terrain', 'rts-art-direction', 'vehicle-movement'];

/** Agent routing by risk class (design §3.1). */
export const ROUTING = {
  R0: { agent: 'general-purpose', reviewer: null, note: null },
  R1: { agent: 'general-purpose', reviewer: null, note: null },
  R2: { agent: 'render-vfx', reviewer: 'tech-artist', note: null },
  R3: { agent: 'mission-author, then playtest', reviewer: null, note: null },
  R4: { agent: 'general-purpose', reviewer: 'sim-guard', note: 'needs sim-guard:approved before merge' },
  R5: { agent: 'backend-engineer', reviewer: 'Opus security review', note: null },
  R6: { agent: 'blender-art', reviewer: 'tech-artist, then art-inspector', note: 'Mac station only; needs art-inspector:approved' },
  R7: { agent: 'general-purpose', reviewer: 'devops-engineer', note: null },
};

// `status:in-progress` on a ready-to-build slice means someone has started it (the lead's status rule, 27 Nov): offering it
// again would dispatch it twice. `status:in-dev` means it is merged to dev, and `status:done` that it already shipped.
const BLOCKERS = ['factory:blocked', 'parked', 'factory:awaiting-ruling', 'status:in-progress', 'status:in-dev', 'status:done'];

const labelsOf = (issue) => (issue.labels ?? []).map((l) => String(l));

/** The risk class a label list names ("risk:R5-server" gives "R5"), or null. */
export function riskOf(labels) {
  for (const l of labels) {
    const m = /^risk:(R[0-7])-/.exec(l);
    if (m) return m[1];
  }
  return null;
}

/** The first `docs/superpowers/plans/...` path in a body, or null. */
export function planOf(body) {
  const m = /docs\/superpowers\/plans\/[A-Za-z0-9._/-]+\.md/.exec(body ?? '');
  return m ? m[0] : null;
}

/** The ticked domain skills (`- [x] <skill-name>` lines of the issue form), among the five names. */
export function skillsOf(body) {
  const found = [];
  for (const line of String(body ?? '').split('\n')) {
    const m = /^\s*-\s*\[[xX]\]\s*([a-z-]+)\b/.exec(line);
    if (m && SKILLS.includes(m[1]) && !found.includes(m[1])) found.push(m[1]);
  }
  return found;
}

const PRIO_RANK = { p0: 0, p1: 1, p2: 2 };
const prioOf = (labels) => {
  for (const l of labels) {
    const m = /^prio:(p[0-2])$/.exec(l);
    if (m) return m[1];
  }
  return null;
};

/**
 * @param {readonly {number: number, title: string, state: string, labels: string[], body?: string | null}[]} issues
 * @param {{lane?: string}} [opts]
 */
export function nextSlices(issues, opts = {}) {
  const holders = new Map(); // lock label -> issue number, from open factory:building issues
  for (const issue of issues) {
    const labels = labelsOf(issue);
    if (issue.state !== 'open' || !labels.includes('factory:building')) continue;
    for (const l of labels) if (l.startsWith('lock:') && !holders.has(l)) holders.set(l, issue.number);
  }
  const byLane = {};
  const skipped = [];
  const needsTriage = [];
  const ready = [];
  for (const issue of issues) {
    const labels = labelsOf(issue);
    if (issue.state !== 'open' || !labels.includes('factory:ready-to-build')) continue;
    const blocker = BLOCKERS.find((b) => labels.includes(b));
    if (blocker) {
      skipped.push({ number: issue.number, reason: `carries ${blocker}` });
      continue;
    }
    const risk = riskOf(labels);
    if (!risk) {
      needsTriage.push(issue.number);
      continue;
    }
    const held = labels.filter((l) => l.startsWith('lock:')).find((l) => holders.has(l) && holders.get(l) !== issue.number);
    if (held) {
      skipped.push({ number: issue.number, reason: `${held} held by GH-${holders.get(held)}` });
      continue;
    }
    const laneLabel = labels.find((l) => /^lane:[A-Z]$/.test(l));
    const lane = laneLabel ? laneLabel.slice(5) : 'unassigned';
    if (opts.lane && lane !== opts.lane) continue;
    const prio = prioOf(labels);
    const route = ROUTING[risk];
    ready.push({
      number: issue.number,
      title: issue.title,
      lane,
      prio,
      risk,
      agent: route.agent,
      reviewer: route.reviewer,
      note: route.note,
      plan: planOf(issue.body),
      skills: skillsOf(issue.body),
    });
  }
  ready.sort((a, b) => (a.prio ? PRIO_RANK[a.prio] : 3) - (b.prio ? PRIO_RANK[b.prio] : 3) || a.number - b.number);
  for (const s of ready) (byLane[s.lane] ??= []).push(s);
  skipped.sort((a, b) => a.number - b.number);
  needsTriage.sort((a, b) => a - b);
  return { byLane, skipped, needsTriage };
}

/** The queue's floor (the lead, 15 Dec: the queue is never empty): eligible slices to keep, twice the builder cap. */
export const QUEUE_FLOOR = 2 * BUILDER_CAP;

/**
 * Is the queue full enough, and if not, where does the next slice come from? Pure; reads open issues of any state.
 * `eligible` counts what `nextSlices` would offer. The refill lists are, in the order the manager works them:
 * `ruled` (plan it: plan-to-queue moves it to ready-to-build), `triaged` (needs a plan or a design first),
 * `awaitingRuling` (the lead's; ask one at a time). `staleBuilding` are building issues already merged to dev
 * (status:in-dev): building again, or a label left behind; the manager checks which.
 * `contradictions` (the lead, 17 Dec) are open issues whose labels cannot both be true: merged but still in work, in
 * progress but also before the queue, ready to build but also held. `building` counts the open building slices (a
 * builder may hold a bundle, so it is slices, not builders). `locks` names, for each `lock:` label, the in-work issues
 * holding it: a lock held by a PR that waits (a ruling, a conflict, a red run) holds every slice behind it.
 * @param {readonly {number: number, title: string, state: string, labels: string[], body?: string | null}[]} issues
 * @param {{floor?: number}} [opts]
 */
export function queueHealth(issues, opts = {}) {
  const floor = opts.floor ?? QUEUE_FLOOR;
  if (!Number.isInteger(floor) || floor < 1) throw new Error(`floor must be a positive integer, not ${floor}`);
  const open = issues.filter((i) => i.state === 'open');
  const { byLane } = nextSlices(open);
  const eligible = Object.values(byLane).reduce((n, list) => n + list.length, 0);
  const pick = (want, unless = []) =>
    open
      .filter((i) => labelsOf(i).includes(want) && !unless.some((u) => labelsOf(i).includes(u)))
      .map((i) => i.number)
      .sort((a, b) => a - b);
  const later = ['factory:ready-to-build', 'factory:building', 'factory:verifying', 'factory:in-review', 'factory:approved', 'factory:on-train'];
  const held = ['factory:awaiting-ruling', 'factory:blocked', 'parked', 'status:in-dev', 'status:done'];
  return {
    eligible,
    floor,
    low: eligible < floor,
    refill: {
      ruled: pick('factory:ruled', [...later, ...held]),
      triaged: pick('factory:triaged', [...later, ...held, 'factory:ruled', 'factory:designing']),
      awaitingRuling: pick('factory:awaiting-ruling'),
    },
    staleBuilding: pick('factory:building').filter((n) => labelsOf(open.find((i) => i.number === n)).includes('status:in-dev')),
    building: pick('factory:building').length,
    contradictions: contradictionsOf(open),
    locks: locksHeld(open, later),
  };
}

/**
 * Labels that say "not started": an issue carrying one is not being worked. Designing is work (a spec being written), and
 * a slice in progress may wait on a ruling, so neither is here: on 17 Dec they made 8 of 16 findings noise.
 */
export const NOT_STARTED = ['factory:intake', 'factory:triaged', 'factory:ruled', 'factory:ready-to-build'];

/**
 * Open issues whose labels contradict each other, each with why, by number. Pure.
 * @param {readonly {number: number, labels: string[]}[]} open
 * @returns {{issue: number, why: string}[]}
 */
export function contradictionsOf(open) {
  const work = ['factory:ready-to-build', 'factory:building', 'factory:verifying', 'factory:in-review', 'factory:approved', 'factory:on-train'];
  const out = [];
  for (const i of [...open].sort((a, b) => a.number - b.number)) {
    const L = labelsOf(i);
    const merged = ['status:in-dev', 'status:done'].filter((l) => L.includes(l));
    const w = work.filter((l) => L.includes(l));
    if (merged.length && (w.length || L.includes('status:in-progress'))) out.push({ issue: i.number, why: `${merged[0]} but still ${[...w, ...(L.includes('status:in-progress') ? ['status:in-progress'] : [])].join(', ')}` });
    const before = NOT_STARTED.filter((l) => L.includes(l));
    if (L.includes('status:in-progress') && before.length) out.push({ issue: i.number, why: `status:in-progress but also ${before.join(', ')}` });
    const held = ['factory:awaiting-ruling', 'factory:blocked'].filter((l) => L.includes(l));
    if (L.includes('factory:ready-to-build') && held.length) out.push({ issue: i.number, why: `factory:ready-to-build but also ${held.join(', ')}` });
  }
  return out;
}

/**
 * For each `lock:` label, the open in-work issues that carry it, by lock name. Pure.
 * @param {readonly {number: number, labels: string[]}[]} open
 * @param {readonly string[]} inWork the labels that mean a builder holds the slice
 * @returns {Record<string, number[]>}
 */
export function locksHeld(open, inWork) {
  const out = {};
  for (const i of [...open].sort((a, b) => a.number - b.number)) {
    const L = labelsOf(i);
    if (!inWork.some((l) => l !== 'factory:ready-to-build' && L.includes(l))) continue;
    for (const lock of L.filter((l) => l.startsWith('lock:'))) (out[lock] ??= []).push(i.number);
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

async function openIssues(repo, token, label) {
  const all = [];
  for (let page = 1; ; page++) {
    const res = await fetch(`https://api.github.com/repos/${repo}/issues?state=open&per_page=100&page=${page}&labels=${encodeURIComponent(label)}`, {
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28' },
    });
    if (!res.ok) throw new Error(`GET issues (${label}): HTTP ${res.status} ${await res.text()}`);
    const batch = await res.json();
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
  if (!token || !repo) {
    console.log('queue: no token: nothing read');
    return;
  }
  const lane = argv.find((a) => a.startsWith('--lane='))?.slice('--lane='.length);
  const floorArg = argv.find((a) => a.startsWith('--floor='))?.slice('--floor='.length);
  const byNumber = new Map();
  for (const label of ['factory:ready-to-build', 'factory:building', 'factory:ruled', 'factory:triaged', 'factory:awaiting-ruling', 'factory:verifying', 'factory:in-review', 'factory:approved', 'factory:on-train', 'status:in-progress', 'status:in-dev', 'status:done']) {
    for (const i of await openIssues(repo, token, label)) byNumber.set(i.number, i);
  }
  const result = nextSlices([...byNumber.values()], { lane });
  const health = queueHealth([...byNumber.values()], floorArg === undefined ? {} : { floor: Number(floorArg) });
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ ...result, health }, null, 2));
    return;
  }
  for (const [name, slices] of Object.entries(result.byLane).sort()) {
    const s = slices[0];
    console.log(
      `lane ${name}: GH-${s.number} ${s.title} | prio ${s.prio ?? 'none'} | ${s.risk} | agent ${s.agent} | reviewer ${s.reviewer ?? 'none'}${s.note ? ` (${s.note})` : ''} | plan ${s.plan ?? 'none'} | skills ${s.skills.join(', ') || 'none'} (${slices.length} ready)`,
    );
  }
  if (Object.keys(result.byLane).length === 0) console.log('queue: nothing ready.');
  for (const s of result.skipped) console.log(`skipped GH-${s.number}: ${s.reason}`);
  if (result.needsTriage.length) console.log(`needs triage: ${result.needsTriage.map((n) => `GH-${n}`).join(', ')}`);
  const gh = (ns) => (ns.length ? ns.map((n) => `GH-${n}`).join(', ') : 'none');
  console.log(`queue health: ${health.eligible} eligible, floor ${health.floor}${health.low ? ': LOW, refill it' : ': ok'}`);
  if (health.low) {
    console.log(`  1. plan the ruled (plan-to-queue queues them): ${gh(health.refill.ruled)}`);
    console.log(`  2. plan or design the triaged: ${gh(health.refill.triaged)}`);
    console.log(`  3. ask the lead, one at a time: ${gh(health.refill.awaitingRuling)}`);
  }
  if (health.staleBuilding.length) console.log(`building but merged to dev (rebuilding, or a stale label?): ${gh(health.staleBuilding)}`);
  console.log(`label audit: ${health.building} slice(s) labelled building (builder cap ${BUILDER_CAP}); ${health.contradictions.length} contradiction(s)`);
  for (const c of health.contradictions) console.log(`  GH-${c.issue}: ${c.why}`);
  for (const [lock, holders] of Object.entries(health.locks)) console.log(`  ${lock} held by ${gh(holders)}: is each one's PR moving? A waiting PR holds every slice behind it.`);
}

if (isMain(import.meta.url, process.argv[1])) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`queue: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
