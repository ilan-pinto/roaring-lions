// The code factory's parallel-builder dispatcher (docs/superpowers/specs/2026-11-24-code-factory-design.md, §6.1).
//
// `planDispatch` works out which ready slices a builder could start now. It is PURE and it only PLANS.
//
//   node tools/factory/dispatch.mjs --used=<private reading> [--queue=<issues.json>] [--mac]
//
// SWITCHED OFF BY DEFAULT (the lead's order): real builders start only after the lead's explicit switch-on.
// IN THIS STEP NOTHING IS EVER STARTED, in either mode. There is no code path here that spawns a session or an agent,
// and this module imports no `child_process`; a test pins that. `FACTORY_PARALLEL=on` only changes the label from
// "OFF" to "PLAN ONLY".
//
// PRIVACY (this repository is public). `--used` is the PM's private usage reading, as in pace.mjs: it is never
// printed or written; the CLI prints only `pace: <decision>; builders: N`.
//
// Node built-ins only, plus queue.mjs and pace.mjs.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { nextSlices } from './queue.mjs';
import { nextResetMs, paceDecision } from './pace.mjs';

/** `claude/gh<number>-<slug of the title, at most 40 characters>`. */
export function branchOf(number, title) {
  const slug = String(title ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return slug ? `claude/gh${number}-${slug}` : `claude/gh${number}`;
}

/**
 * Risk classes whose slices run an Opus model (design §5: S4 build is "Sonnet (Opus for R4)"; R5 carries an Opus
 * security review). Under the governor's `no-new-opus` none of them is planned. Holding R5 fails closed.
 */
export const OPUS_RISKS = ['R4', 'R5'];
export const PACE_DECISIONS = ['ok', 'no-new-opus', 'stop-all'];

const locksOf = (x) => x.locks ?? (x.labels ?? []).filter((l) => String(l).startsWith('lock:'));

/**
 * @param {{queue: {byLane: Record<string, any[]>}, building: readonly {number: number, locks?: string[], labels?: string[]}[], cap: number, switchOn?: boolean, decision: 'ok' | 'no-new-opus' | 'stop-all'}} input
 * @param {{mac?: boolean}} [opts]
 *
 * `decision` is the pace governor's (pace.mjs). It FAILS CLOSED: a missing or unknown decision plans as `stop-all`.
 */
export function planDispatch({ queue, building, cap, switchOn, decision }, opts = {}) {
  const mode = switchOn === true ? 'plan-only' : 'off';
  const pace = PACE_DECISIONS.includes(decision) ? decision : 'stop-all';
  const start = [];
  const held = [];
  const taken = new Map(); // lock -> issue number holding it (building issues first, then picks)
  for (const b of building) for (const l of locksOf(b)) if (!taken.has(l)) taken.set(l, b.number);
  // `building` holds slices, not builders. A builder briefed with a bundle of related slices (the lead, 15 Dec) has
  // several building, so this room is the cautious side of the cap: it never plans more builders than the cap.
  let room = cap - building.length;
  let macUsed = false;
  const lanes = Object.keys(queue.byLane ?? {}).sort();
  const cursor = new Map(lanes.map((l) => [l, 0]));
  const hold = (s, reason) => held.push({ number: s.number, reason });
  // Round-robin: each round every lane offers its next eligible slice.
  for (let progress = true; progress; ) {
    progress = false;
    for (const lane of lanes) {
      const list = queue.byLane[lane];
      while (cursor.get(lane) < list.length) {
        const s = list[cursor.get(lane)];
        cursor.set(lane, cursor.get(lane) + 1);
        if (pace === 'stop-all') {
          hold(s, 'stop-all');
          continue;
        }
        if (room <= 0) {
          hold(s, 'cap reached');
          continue;
        }
        if (pace === 'no-new-opus' && OPUS_RISKS.includes(s.risk)) {
          hold(s, `no-new-opus: ${s.risk} is Opus-routed`);
          continue;
        }
        const locks = locksOf(s);
        const conflict = locks.find((l) => taken.has(l));
        if (conflict) {
          hold(s, `${conflict} held by GH-${taken.get(conflict)}`);
          continue;
        }
        if (s.risk === 'R6') {
          if (!opts.mac) {
            hold(s, 'needs the Mac');
            continue;
          }
          if (macUsed) {
            hold(s, 'the Mac station takes one at a time');
            continue;
          }
          macUsed = true;
        }
        for (const l of locks) taken.set(l, s.number);
        room -= 1;
        start.push({ number: s.number, lane, agent: s.agent, reviewer: s.reviewer ?? null, branch: branchOf(s.number, s.title), locks });
        progress = true;
        break;
      }
    }
  }
  return { mode, start, held };
}

async function openIssues(repo, token, label) {
  const all = [];
  for (let page = 1; ; page++) {
    const res = await fetch(`https://api.github.com/repos/${repo}/issues?state=open&per_page=100&page=${page}&labels=${encodeURIComponent(label)}`, {
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28' },
    });
    if (!res.ok) throw new Error(`GET issues (${label}): HTTP ${res.status}`);
    const batch = await res.json();
    for (const i of batch) {
      if (i.pull_request) continue;
      all.push({ number: i.number, title: i.title, state: i.state, labels: i.labels.map((l) => (typeof l === 'string' ? l : l.name)), body: i.body ?? '' });
    }
    if (batch.length < 100) return all;
  }
}

async function main(argv) {
  const arg = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const used = arg('used');
  if (used === undefined || used === '') {
    console.error('dispatch: usage reading required (the PM passes it privately)');
    process.exit(2);
  }
  const nowMs = arg('now') === undefined ? Date.now() : Date.parse(arg('now'));
  const resetMs = arg('reset') === undefined ? nextResetMs(nowMs) : Date.parse(arg('reset'));
  const { decision, builders } = paceDecision({ usedPct: Number(used), nowMs, resetMs });
  console.log(`pace: ${decision}; builders: ${builders}`);

  let issues;
  const fixture = arg('queue');
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (fixture) {
    issues = JSON.parse(readFileSync(fixture, 'utf8'));
  } else if (token && repo) {
    const byNumber = new Map();
    for (const label of ['factory:ready-to-build', 'factory:building']) for (const i of await openIssues(repo, token, label)) byNumber.set(i.number, i);
    issues = [...byNumber.values()];
  } else {
    console.log('dispatch: no token and no --queue: nothing read');
    return;
  }
  const locksByNumber = new Map(issues.map((i) => [i.number, i.labels.filter((l) => l.startsWith('lock:'))]));
  const queue = nextSlices(issues);
  for (const slices of Object.values(queue.byLane)) for (const s of slices) s.locks = locksByNumber.get(s.number) ?? [];
  const building = issues.filter((i) => i.state === 'open' && i.labels.includes('factory:building')).map((i) => ({ number: i.number, locks: locksByNumber.get(i.number) }));
  const switchOn = process.env.FACTORY_PARALLEL === 'on';
  const plan = planDispatch({ queue, building, cap: builders, switchOn, decision }, { mac: argv.includes('--mac') });
  console.log(switchOn ? 'parallel builders: PLAN ONLY (nothing is started in this step); this is what would start:' : "parallel builders: OFF (the lead's switch); this is what would start:");
  for (const s of plan.start) console.log(`  GH-${s.number} lane ${s.lane} | agent ${s.agent} | reviewer ${s.reviewer ?? 'none'} | ${s.branch}${s.locks.length ? ` | ${s.locks.join(', ')}` : ''}`);
  if (plan.start.length === 0) console.log('  nothing.');
  for (const h of plan.held) console.log(`held GH-${h.number}: ${h.reason}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`dispatch: ${err instanceof Error ? err.message : 'bad input'}`);
    process.exit(1);
  });
}
