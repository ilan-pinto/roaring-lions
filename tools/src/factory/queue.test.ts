// The factory queue (design S0): which slice a worker pulls next. Literal fixtures; expected results written out.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NOT_STARTED, QUEUE_FLOOR, closedPrsSince, contradictionsOf, locksHeld, main, nextSlices, planOf, prAuditOf, queueHealth, skillsOf, type AuditPr } from '../../factory/queue.mjs';

const issue = (number: number, labels: string[], extra: { title?: string; body?: string; state?: string } = {}) => ({
  number,
  title: extra.title ?? `slice ${number}`,
  state: extra.state ?? 'open',
  labels,
  body: extra.body ?? '',
});
const READY = 'factory:ready-to-build';

describe('nextSlices', () => {
  it('orders by prio p0 < p1 < p2 < none, then by issue number', () => {
    const r = nextSlices([
      issue(5, [READY, 'lane:A', 'risk:R1-app']),
      issue(9, [READY, 'lane:A', 'risk:R1-app', 'prio:p2']),
      issue(7, [READY, 'lane:A', 'risk:R1-app', 'prio:p0']),
      issue(3, [READY, 'lane:A', 'risk:R1-app', 'prio:p1']),
      issue(2, [READY, 'lane:A', 'risk:R1-app', 'prio:p1']),
    ]);
    expect(r.byLane.A?.map((s) => s.number)).toEqual([7, 2, 3, 9, 5]);
  });

  it('skips a slice whose lock another open building issue holds, naming the holder', () => {
    const r = nextSlices([
      issue(10, ['factory:building', 'lane:B', 'risk:R1-app', 'lock:main-ts']),
      issue(11, [READY, 'lane:A', 'risk:R1-app', 'lock:main-ts']),
      issue(12, [READY, 'lane:A', 'risk:R1-app', 'lock:en-json']),
    ]);
    expect(r.skipped).toEqual([{ number: 11, reason: 'lock:main-ts held by GH-10' }]);
    expect(r.byLane.A?.map((s) => s.number)).toEqual([12]);
  });

  it('ignores a lock held by a closed issue, and by the slice itself', () => {
    const r = nextSlices([
      issue(10, ['factory:building', 'lane:B', 'risk:R1-app', 'lock:main-ts'], { state: 'closed' }),
      issue(11, [READY, 'lane:A', 'risk:R1-app', 'lock:main-ts']),
    ]);
    expect(r.skipped).toEqual([]);
    expect(r.byLane.A?.map((s) => s.number)).toEqual([11]);
  });

  it('is not eligible when blocked, parked, awaiting a ruling, closed or not ready', () => {
    const r = nextSlices([
      issue(1, [READY, 'factory:blocked', 'lane:A', 'risk:R1-app']),
      issue(2, [READY, 'parked', 'lane:A', 'risk:R1-app']),
      issue(3, [READY, 'factory:awaiting-ruling', 'lane:A', 'risk:R1-app']),
      issue(4, [READY, 'lane:A', 'risk:R1-app'], { state: 'closed' }),
      issue(5, ['factory:triaged', 'lane:A', 'risk:R1-app']),
    ]);
    expect(r.byLane).toEqual({});
    expect(r.skipped.map((s) => s.number)).toEqual([1, 2, 3]);
  });

  it('is not offered again once started (status:in-progress) or shipped (status:done): the lead\'s status rule, 27 Nov', () => {
    const r = nextSlices([
      issue(6, [READY, 'status:in-progress', 'lane:A', 'risk:R1-app']),
      issue(7, [READY, 'status:done', 'lane:A', 'risk:R1-app']),
      issue(8, [READY, 'lane:A', 'risk:R1-app']),
      issue(9, [READY, 'status:in-dev', 'lane:A', 'risk:R1-app']),
    ]);
    expect(r.byLane.A?.map((s) => s.number)).toEqual([8]);
    expect(r.skipped).toEqual([
      { number: 6, reason: 'carries status:in-progress' },
      { number: 7, reason: 'carries status:done' },
      { number: 9, reason: 'carries status:in-dev' },
    ]);
  });

  it('lists a slice with no risk label as needs triage, never as eligible', () => {
    const r = nextSlices([issue(8, [READY, 'lane:A']), issue(6, [READY, 'lane:B', 'prio:p0'])]);
    expect(r.needsTriage).toEqual([6, 8]);
    expect(r.byLane).toEqual({});
  });

  it('puts a slice with no lane in unassigned and filters by lane', () => {
    const issues = [issue(1, [READY, 'risk:R0-docs']), issue(2, [READY, 'lane:C', 'risk:R0-docs'])];
    expect(Object.keys(nextSlices(issues).byLane).sort()).toEqual(['C', 'unassigned']);
    expect(Object.keys(nextSlices(issues, { lane: 'C' }).byLane)).toEqual(['C']);
  });

  it('routes each risk class to its agent and reviewer', () => {
    const route = (r: string) => {
      const s = nextSlices([issue(1, [READY, 'lane:A', r])]).byLane.A?.[0];
      return [s?.agent, s?.reviewer, s?.note];
    };
    expect(route('risk:R0-docs')).toEqual(['general-purpose', null, null]);
    expect(route('risk:R2-render')).toEqual(['render-vfx', 'tech-artist', null]);
    expect(route('risk:R3-content')).toEqual(['mission-author, then playtest', null, null]);
    expect(route('risk:R4-sim')).toEqual(['general-purpose', 'sim-guard', 'needs sim-guard:approved before merge']);
    expect(route('risk:R5-server')).toEqual(['backend-engineer', 'Opus security review', null]);
    expect(route('risk:R6-art')).toEqual(['blender-art', 'tech-artist, then art-inspector', 'Mac station only; needs art-inspector:approved']);
    expect(route('risk:R7-ci')).toEqual(['general-purpose', 'devops-engineer', null]);
  });

  it('reads the plan path and only the ticked, known skills from the body', () => {
    const body = [
      'See docs/superpowers/plans/2026-11-24-foo.md and docs/superpowers/plans/later.md',
      '- [x] levant-terrain: maps, ground',
      '- [ ] vehicle-movement: speed',
      '- [X] infantry-movement',
      '- [x] naval-warfare: not a skill',
    ].join('\n');
    expect(planOf(body)).toBe('docs/superpowers/plans/2026-11-24-foo.md');
    expect(skillsOf(body)).toEqual(['levant-terrain', 'infantry-movement']);
    expect(planOf('nothing')).toBeNull();
    const s = nextSlices([issue(1, [READY, 'lane:A', 'risk:R2-render'], { body })]).byLane.A?.[0];
    expect(s?.plan).toBe('docs/superpowers/plans/2026-11-24-foo.md');
    expect(s?.skills).toEqual(['levant-terrain', 'infantry-movement']);
  });
});

describe('queueHealth: the queue is never empty (the lead, 15 Dec)', () => {
  const ready = (n: number, more: string[] = []) => issue(n, [READY, 'lane:A', 'risk:R1-app', ...more]);

  it('the floor is twice the builder cap of 7 (the lead, 15 Dec)', () => {
    expect(QUEUE_FLOOR).toBe(14);
  });

  it('counts only what nextSlices would offer, and is low below the floor', () => {
    const issues = [
      ready(1),
      ready(2),
      ready(3, ['factory:awaiting-ruling']), // skipped: a blocker
      issue(4, [READY, 'lane:A']), // needs triage: no risk
      ready(5, []),
      issue(6, [READY, 'lane:A', 'risk:R1-app'], { state: 'closed' }),
    ];
    expect(queueHealth(issues, { floor: 3 })).toMatchObject({ eligible: 3, floor: 3, low: false });
    expect(queueHealth(issues, { floor: 4 })).toMatchObject({ eligible: 3, floor: 4, low: true });
    expect(queueHealth(issues).low).toBe(true);
  });

  it('lists where the next slices come from: ruled first, then triaged, then what awaits the lead', () => {
    const h = queueHealth([
      issue(20, ['factory:ruled']),
      issue(21, ['factory:ruled', 'factory:awaiting-ruling']), // the lead's again, not ready to plan
      issue(22, ['factory:ruled', 'factory:building']), // already started
      issue(23, ['factory:ruled', 'parked']),
      issue(30, ['factory:triaged']),
      issue(31, ['factory:triaged', 'factory:ruled']), // counted once, as ruled
      issue(32, ['factory:triaged', 'factory:designing']),
      issue(33, ['factory:triaged', 'status:in-dev']),
      issue(40, ['factory:awaiting-ruling']),
      issue(41, ['factory:ruled'], { state: 'closed' }),
    ]);
    expect(h.refill).toEqual({ ruled: [20, 31], triaged: [30], awaitingRuling: [21, 40] });
  });

  it('names building issues already merged to dev, and no others', () => {
    const h = queueHealth([
      issue(50, ['factory:building', 'status:in-dev']),
      issue(51, ['factory:building', 'status:in-progress']),
      issue(52, ['status:in-dev']),
    ]);
    expect(h.staleBuilding).toEqual([50]);
  });

  it('names every label contradiction, with why, and passes a consistent issue (the lead, 17 Dec)', () => {
    const c = contradictionsOf([
      issue(64, ['factory:ready-to-build', 'factory:awaiting-ruling']),
      issue(61, ['status:in-dev', 'factory:building']),
      issue(62, ['status:done', 'status:in-progress']),
      issue(63, ['status:in-progress', 'factory:triaged']),
      issue(65, ['factory:building', 'status:in-progress', 'lock:main-ts']),
      issue(66, ['status:in-dev']),
    ]);
    expect(c).toEqual([
      { issue: 61, why: 'status:in-dev but still factory:building' },
      { issue: 62, why: 'status:done but still status:in-progress' },
      { issue: 63, why: 'status:in-progress but also factory:triaged' },
      { issue: 64, why: 'factory:ready-to-build but also factory:awaiting-ruling' },
    ]);
  });

  it('passes work in hand that waits on a ruling or is a design being written (GH-2068, GH-2176 on 17 Dec)', () => {
    expect(NOT_STARTED).toEqual(['factory:intake', 'factory:triaged', 'factory:ruled', 'factory:ready-to-build']);
    expect(contradictionsOf([issue(67, ['status:in-progress', 'factory:awaiting-ruling']), issue(68, ['status:in-progress', 'factory:designing'])])).toEqual([]);
    expect(contradictionsOf([issue(69, ['status:in-progress', 'factory:ruled'])])).toEqual([{ issue: 69, why: 'status:in-progress but also factory:ruled' }]);
  });

  it('names who holds each lock: in-work issues only, never a ready one (it holds nothing yet)', () => {
    const work = ['factory:ready-to-build', 'factory:building', 'factory:verifying', 'factory:in-review', 'factory:approved', 'factory:on-train'];
    expect(
      locksHeld(
        [
          issue(72, ['factory:in-review', 'lock:main-ts', 'lock:en-json']),
          issue(71, ['factory:building', 'lock:main-ts']),
          issue(73, ['factory:ready-to-build', 'lock:main-ts']),
          issue(74, ['factory:triaged', 'lock:golden-hash']),
        ],
        work,
      ),
    ).toEqual({ 'lock:en-json': [72], 'lock:main-ts': [71, 72] });
  });

  it('carries the building count, the contradictions and the locks in the health report', () => {
    const h = queueHealth([issue(80, ['factory:building', 'lock:main-ts', 'status:in-progress']), issue(81, ['factory:building', 'status:in-dev'])]);
    expect(h.building).toBe(2);
    expect(h.contradictions).toEqual([{ issue: 81, why: 'status:in-dev but still factory:building' }]);
    expect(h.locks).toEqual({ 'lock:main-ts': [80] });
  });

  it('refuses a floor that is not a positive integer', () => {
    expect(() => queueHealth([], { floor: 0 })).toThrow(/positive integer/);
    expect(() => queueHealth([], { floor: Number('x') })).toThrow(/positive integer/);
  });
});

// GH-2959: the label audit reads the pull requests too. Report only.
describe('prAuditOf: what the labels say against what the pull requests say', () => {
  const merged = (number: number, body: string, base = 'dev'): AuditPr => ({ number, body, base, state: 'closed', mergedAt: '2026-12-22T08:00:00Z', draft: false });
  const opened = (number: number, body: string, draft = false): AuditPr => ({ number, body, base: 'dev', state: 'open', mergedAt: null, draft });

  it('lists every open issue whose closing PR is merged, to dev or main, but that still reads as in work', () => {
    const audit = prAuditOf(
      [
        issue(1, ['factory:building']),
        issue(2, ['status:in-progress', 'status:in-dev']),
        issue(3, ['status:in-dev']),
        issue(4, ['factory:in-review']),
        issue(5, ['factory:triaged']),
        issue(6, ['factory:building'], { state: 'closed' }),
      ],
      [merged(10, 'Closes GH-1. Closes GH-3. Closes GH-5. Closes GH-6'), merged(11, 'Closes GH-2', 'main'), merged(12, 'Closes GH-1'), merged(13, 'Closes GH-4', 'claude/a-stack-parent')]
    );
    expect(audit.mergedInWork).toEqual([
      { issue: 1, prs: [10, 12], labels: ['factory:building'] },
      { issue: 2, prs: [11], labels: ['status:in-progress'] },
    ]);
  });

  it('a closed PR that was not merged says nothing', () => {
    const audit = prAuditOf([issue(1, ['factory:building'])], [{ ...merged(20, 'Closes GH-1'), mergedAt: null }]);
    expect(audit).toEqual({ mergedInWork: [], buildingWithOpenPr: [] });
  });

  it('lists every factory:building issue with an open PR, marking a draft, and no other label', () => {
    const audit = prAuditOf(
      [issue(1, ['factory:building']), issue(2, ['factory:in-review']), issue(3, ['factory:building', 'status:in-progress']), issue(4, ['factory:building'])],
      [opened(30, 'Closes GH-1. Closes GH-2'), opened(31, 'Closes GH-3', true), merged(32, 'Part of GH-4')]
    );
    expect(audit.buildingWithOpenPr).toEqual([
      { issue: 1, prs: [{ number: 30, draft: false }] },
      { issue: 3, prs: [{ number: 31, draft: true }] },
    ]);
    expect(audit.mergedInWork).toEqual([]);
  });
});

describe('closedPrsSince: reads closed PRs back far enough to see every merge', () => {
  const pr = (number: number, updatedAt: string) => ({ number, updatedAt });
  const pages = [
    [pr(3, '2026-12-20T00:00:00Z'), pr(2, '2026-12-10T00:00:00Z')],
    [pr(1, '2026-12-01T00:00:00Z'), pr(0, '2026-11-20T00:00:00Z')],
    [],
  ];
  const reader = () => {
    const asked: number[] = [];
    return { asked, read: async (page: number) => (asked.push(page), pages[page - 1] ?? []) };
  };
  const full = 2;

  it('stops at the first page that reaches back past `since`', async () => {
    const r = reader();
    const got = await closedPrsSince(r.read, '2026-12-15T00:00:00Z', { pageSize: full, maxPages: 9 });
    expect(r.asked).toEqual([1]);
    expect(got.truncated).toBe(false);
    expect(got.prs.map((p) => p.number)).toEqual([3, 2]);
  });

  it('keeps reading while a full page is still newer, and stops at a short one', async () => {
    const r = reader();
    const got = await closedPrsSince(r.read, '2026-01-01T00:00:00Z', { pageSize: full, maxPages: 9 });
    expect(r.asked).toEqual([1, 2, 3]);
    expect(got.truncated).toBe(false);
    expect(got.prs.map((p) => p.number)).toEqual([3, 2, 1, 0]);
  });

  it('says so when the page cap stops it short', async () => {
    const got = await closedPrsSince(reader().read, '2026-01-01T00:00:00Z', { pageSize: full, maxPages: 1 });
    expect(got.truncated).toBe(true);
  });
});

describe('the queue report with its pull requests (GH-2959)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  /** One building slice, one open and one merged PR, served the way the REST API spells them. `pulls` 422 is a refusal. */
  const run = async (pullsStatus = 200) => {
    const slice = (number: number) => ({ number, title: `slice ${number}`, state: 'open', labels: [{ name: 'factory:building' }], body: '', created_at: '2026-12-01T00:00:00Z' });
    const pull = (number: number, state: string, body: string, mergedAt: string | null) => ({ number, state, body, merged_at: mergedAt, updated_at: '2026-12-20T00:00:00Z', base: { ref: 'dev' }, draft: false });
    vi.stubEnv('GITHUB_TOKEN', 'stub');
    vi.stubEnv('GITHUB_REPOSITORY', 'owner/repo');
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.includes('/issues?')) return Response.json(url.includes('factory%3Abuilding') ? [slice(1), slice(2)] : []);
      if (pullsStatus !== 200) return new Response('refused', { status: pullsStatus });
      if (url.includes('state=open')) return Response.json([pull(8, 'open', 'Closes GH-2', null)]);
      return Response.json([pull(7, 'closed', 'Closes GH-1', '2026-12-19T00:00:00Z')]);
    });
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => void lines.push(line));
    await main([]);
    return lines;
  };

  it('prints both audit findings', async () => {
    const lines = await run();
    expect(lines).toContain('  GH-1: merged (PR 7) but still factory:building');
    expect(lines).toContain('  GH-2: factory:building but PR 8 is open: label it factory:in-review');
  });

  it('still prints the queue when the pull requests cannot be read, and says they were not', async () => {
    const lines = await run(422);
    expect(lines.some((l) => l.startsWith('queue health:'))).toBe(true);
    expect(lines.some((l) => l.includes('the pull requests could not be read') && l.includes('422'))).toBe(true);
  });
});
