// The factory queue (design S0): which slice a worker pulls next. Literal fixtures; expected results written out.
import { describe, expect, it } from 'vitest';
import { nextSlices, planOf, skillsOf } from '../../factory/queue.mjs';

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
