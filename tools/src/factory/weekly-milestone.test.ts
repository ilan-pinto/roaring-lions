// The weekly milestone (the lead, 2 Dec 2026). Literal fixtures and instants; the expected weeks and plans are written out,
// never computed by the module under test.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { planWeek, weekOf } from '../../factory/weekly-milestone.mjs';

describe('weekOf: Sunday to Saturday, Israel time', () => {
  it('a Wednesday afternoon belongs to the Sunday before it', () => {
    expect(weekOf(Date.parse('2026-12-02T14:00:00Z'))).toEqual({ title: 'Week of 2026-11-29', start: '2026-11-29', end: '2026-12-05' });
  });
  it('Sunday is the first day of its own week', () => {
    expect(weekOf(Date.parse('2026-12-06T10:00:00Z')).title).toBe('Week of 2026-12-06');
  });
  it('the week turns at Sunday 06:00 in Israel, not at midnight and not in UTC (UTC+2 in winter, UTC+3 in summer)', () => {
    expect(weekOf(Date.parse('2026-12-05T22:01:00Z')).title).toBe('Week of 2026-11-29'); // Sun 00:01 in Israel: still last week
    expect(weekOf(Date.parse('2026-12-06T03:59:00Z')).title).toBe('Week of 2026-11-29'); // Sun 05:59 in Israel
    expect(weekOf(Date.parse('2026-12-06T04:00:00Z')).title).toBe('Week of 2026-12-06'); // Sun 06:00 in Israel
    expect(weekOf(Date.parse('2026-07-05T02:59:00Z')).title).toBe('Week of 2026-06-28'); // Sun 05:59 in Israel (summer)
    expect(weekOf(Date.parse('2026-07-05T03:00:00Z')).title).toBe('Week of 2026-07-05'); // Sun 06:00 in Israel (summer)
  });
  it('a Saturday night and the Sunday small hours stay in the week that is ending', () => {
    expect(weekOf(Date.parse('2026-12-05T21:59:00Z')).title).toBe('Week of 2026-11-29'); // Sat 23:59
    expect(weekOf(Date.parse('2026-12-06T02:00:00Z'))).toEqual({ title: 'Week of 2026-11-29', start: '2026-11-29', end: '2026-12-05' }); // Sun 04:00
  });
  it('Monday 00:30 is not mistaken for the Sunday small hours', () => {
    expect(weekOf(Date.parse('2026-12-06T22:30:00Z')).title).toBe('Week of 2026-12-06'); // Mon 00:30
  });
  it('holds across the March switch to summer time (Israel moves to UTC+3 on Friday 27 Mar 2026, 02:00)', () => {
    expect(weekOf(Date.parse('2026-03-27T00:30:00Z')).title).toBe('Week of 2026-03-22'); // Fri 03:30, just after the switch
    expect(weekOf(Date.parse('2026-03-29T02:59:00Z')).title).toBe('Week of 2026-03-22'); // Sun 05:59, UTC+3
    expect(weekOf(Date.parse('2026-03-29T03:00:00Z')).title).toBe('Week of 2026-03-29'); // Sun 06:00, UTC+3 (05:00 in UTC+2)
  });
  it('holds across the October switch back to winter time (UTC+2 from Sunday 25 Oct 2026, 02:00)', () => {
    expect(weekOf(Date.parse('2026-10-24T22:30:00Z')).title).toBe('Week of 2026-10-18'); // Sun 01:30, UTC+3, the night of the switch
    expect(weekOf(Date.parse('2026-10-25T03:30:00Z')).title).toBe('Week of 2026-10-18'); // Sun 05:30, UTC+2 (06:30 in UTC+3)
    expect(weekOf(Date.parse('2026-10-25T04:00:00Z')).title).toBe('Week of 2026-10-25'); // Sun 06:00, UTC+2
  });
  it('the daily run at 04:17 UTC on a Sunday is in the new week, winter and summer', () => {
    expect(weekOf(Date.parse('2026-12-06T04:17:00Z')).title).toBe('Week of 2026-12-06'); // 06:17 in Israel
    expect(weekOf(Date.parse('2026-07-05T04:17:00Z')).title).toBe('Week of 2026-07-05'); // 07:17 in Israel
  });
  it('crosses a month and a year', () => {
    expect(weekOf(Date.parse('2027-01-01T12:00:00Z'))).toEqual({ title: 'Week of 2026-12-27', start: '2026-12-27', end: '2027-01-02' });
  });
});

describe('planWeek', () => {
  const now = Date.parse('2026-12-06T04:17:00Z'); // the Sunday rollover into "Week of 2026-12-06"
  const milestones = [
    { number: 1, title: 'Week of 2026-11-29', state: 'open' },
    { number: 2, title: 'Week of 2026-11-22', state: 'closed' },
    { number: 3, title: 'v1.0', state: 'open' },
  ];

  it('creates the new week, carries over unfinished work, keeps work merged to dev where it finished, and closes the old week', () => {
    const plan = planWeek({
      now,
      milestones,
      issues: [
        { number: 10, labels: ['factory:building', 'status:in-progress'], milestone: 'Week of 2026-11-29' },
        { number: 11, labels: ['status:in-dev'], milestone: 'Week of 2026-11-29' },
        { number: 12, labels: ['factory:blocked'], milestone: 'Week of 2026-11-29' },
        { number: 13, labels: ['factory:ready-to-build'], milestone: null },
        { number: 14, labels: ['status:in-dev'], milestone: null },
        { number: 15, labels: ['factory:intake'], milestone: null },
        { number: 16, labels: ['factory:in-review'], milestone: 'v1.0' },
        { number: 17, labels: ['factory:building'], milestone: null, isPr: true },
      ],
    });
    expect(plan).toEqual({
      current: { title: 'Week of 2026-12-06', start: '2026-12-06', end: '2026-12-12' },
      create: true,
      reopen: null,
      assign: [
        { issue: 10, from: 'Week of 2026-11-29', why: 'not finished: carried over' },
        { issue: 12, from: 'Week of 2026-11-29', why: 'not finished: carried over' },
        { issue: 13, from: null, why: 'active' },
        { issue: 14, from: null, why: 'merged to dev this week' },
      ],
      close: [{ number: 1, title: 'Week of 2026-11-29' }],
    });
  });

  it('mid-week it changes nothing that is already in step', () => {
    const plan = planWeek({
      now: Date.parse('2026-12-09T09:00:00Z'),
      milestones: [...milestones.filter((m) => m.number !== 1), { number: 4, title: 'Week of 2026-12-06', state: 'open' }],
      issues: [
        { number: 20, labels: ['factory:building'], milestone: 'Week of 2026-12-06' },
        { number: 21, labels: ['status:in-dev'], milestone: 'Week of 2026-12-06' },
        { number: 22, labels: ['factory:intake'], milestone: null },
      ],
    });
    expect(plan).toEqual({ current: { title: 'Week of 2026-12-06', start: '2026-12-06', end: '2026-12-12' }, create: false, reopen: null, assign: [], close: [] });
  });

  it('reopens the current week if it was closed, and never closes a future week or another milestone', () => {
    const plan = planWeek({
      now,
      milestones: [
        { number: 5, title: 'Week of 2026-12-06', state: 'closed' },
        { number: 6, title: 'Week of 2026-12-13', state: 'open' },
        { number: 7, title: 'Week of 2026-11-29 (old)', state: 'open' },
      ],
      issues: [{ number: 30, labels: ['factory:approved'], milestone: 'Week of 2026-12-13' }],
    });
    expect(plan.create).toBe(false);
    expect(plan.reopen).toBe(5);
    expect(plan.assign).toEqual([]);
    expect(plan.close).toEqual([]);
  });
});

describe('factory-weekly-milestone.yml', () => {
  const text = readFileSync(new URL('../../../.github/workflows/factory-weekly-milestone.yml', import.meta.url), 'utf8');
  const code = text.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  it('runs daily just after the week starts in Israel (Sunday 06:00), when an issue is labelled, and by hand', () => {
    expect(code).toMatch(/^on:\n {2}schedule:\n {4}- cron: '17 4 \* \* \*'\n {2}issues:\n {4}types: \[labeled\]\n {2}workflow_dispatch:/m);
    expect(code).not.toMatch(/pull_request/);
  });
  it('runs the default branch\'s code, keeps no credentials, and holds only issues: write', () => {
    expect(code).toContain('ref: ${{ github.event.repository.default_branch }}');
    expect(code).toContain('persist-credentials: false');
    const block = code.match(/^permissions:\n((?: {2}.*\n)+)/m)?.[1] ?? '';
    expect(block).toBe('  contents: read\n  issues: write\n');
    expect(code).not.toMatch(/secrets\./);
  });
  it('shares one group with the dev-merge run, applies unless dispatched by hand, and installs nothing', () => {
    expect(code).toMatch(/^concurrency:\n {2}group: factory-weekly-milestone\n {2}cancel-in-progress: false\n/m);
    expect(code).toContain("APPLY: ${{ github.event_name != 'workflow_dispatch' && 'true' || inputs.apply }}");
    const run = code.split(/\n {8}run: \|\n/)[1] ?? '';
    expect(run).toContain('node tools/factory/weekly-milestone.mjs --apply');
    expect(run).not.toContain('${{');
    expect(code).not.toMatch(/\b(pnpm|npm|npx|yarn)\b/);
    expect(code).toContain('timeout-minutes: 10');
  });
});
