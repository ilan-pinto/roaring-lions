// The parallel-builder dispatcher (design §6.1). Plans only; literal fixtures.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { branchOf, planDispatch, type DispatchSlice } from '../../factory/dispatch.mjs';
import { fileURLToPath } from 'node:url';

const slice = (number: number, lane: string, extra: Partial<DispatchSlice> = {}): DispatchSlice => ({
  number,
  title: `Slice ${number}`,
  lane,
  risk: 'R1',
  agent: 'general-purpose',
  reviewer: null,
  locks: [],
  ...extra,
});
type Decision = 'ok' | 'no-new-opus' | 'stop-all';
const plan = (queue: Record<string, DispatchSlice[]>, o: { building?: { number: number; locks?: string[] }[]; cap?: number; switchOn?: boolean; mac?: boolean; decision?: Decision } = {}) =>
  planDispatch({ queue: { byLane: queue }, building: o.building ?? [], cap: o.cap ?? 4, switchOn: o.switchOn ?? false, decision: o.decision ?? 'ok' }, { mac: o.mac });
const numbers = (p: ReturnType<typeof plan>) => p.start.map((s) => s.number);

describe('planDispatch', () => {
  it('respects cap minus the issues already building', () => {
    const q = { A: [slice(1, 'A'), slice(2, 'A'), slice(3, 'A')] };
    expect(numbers(plan(q, { cap: 2 }))).toEqual([1, 2]);
    expect(plan(q, { cap: 2 }).held).toEqual([{ number: 3, reason: 'cap reached' }]);
    expect(numbers(plan(q, { cap: 2, building: [{ number: 90 }] }))).toEqual([1]);
  });

  it('starts nothing at cap 0 and holds everything', () => {
    const p = plan({ A: [slice(1, 'A')], B: [slice(2, 'B')] }, { cap: 0 });
    expect(p.start).toEqual([]);
    expect(p.held.map((h) => h.number)).toEqual([1, 2]);
  });

  it('goes round-robin across lanes in lane order', () => {
    const q = { B: [slice(20, 'B'), slice(21, 'B')], A: [slice(10, 'A'), slice(11, 'A')], C: [slice(30, 'C')] };
    expect(numbers(plan(q, { cap: 4 }))).toEqual([10, 20, 30, 11]);
  });

  it('starts only one of two slices that share a lock', () => {
    const q = { A: [slice(1, 'A', { locks: ['lock:main-ts'] })], B: [slice(2, 'B', { locks: ['lock:main-ts'] })] };
    const p = plan(q);
    expect(numbers(p)).toEqual([1]);
    expect(p.held).toEqual([{ number: 2, reason: 'lock:main-ts held by GH-1' }]);
  });

  it('holds a slice whose lock a building issue holds, and still takes the lane next slice', () => {
    const q = { A: [slice(1, 'A', { locks: ['lock:en-json'] }), slice(2, 'A')] };
    const p = plan(q, { building: [{ number: 77, locks: ['lock:en-json'] }] });
    expect(numbers(p)).toEqual([2]);
    expect(p.held).toEqual([{ number: 1, reason: 'lock:en-json held by GH-77' }]);
  });

  it('reads locks from building labels too', () => {
    const q = { A: [slice(1, 'A', { locks: ['lock:x'] })] };
    const p = planDispatch({ queue: { byLane: q }, building: [{ number: 5, labels: ['factory:building', 'lock:x'] }], cap: 4, switchOn: false, decision: 'ok' });
    expect(p.start).toEqual([]);
  });

  it('holds R6 off the Mac, and starts at most one on the Mac', () => {
    const q = { A: [slice(1, 'A', { risk: 'R6' })], B: [slice(2, 'B', { risk: 'R6' }), slice(3, 'B')] };
    expect(plan(q, { mac: false })).toMatchObject({ start: [{ number: 3 }], held: [{ number: 1, reason: 'needs the Mac' }, { number: 2, reason: 'needs the Mac' }] });
    const on = plan(q, { mac: true });
    expect(numbers(on)).toEqual([1, 3]);
    expect(on.held).toEqual([{ number: 2, reason: 'the Mac station takes one at a time' }]);
  });

  it('is off unless switched on, plan-only when it is', () => {
    expect(plan({}, { switchOn: false }).mode).toBe('off');
    expect(plan({}, { switchOn: true }).mode).toBe('plan-only');
    // No switch passed at all is OFF, not plan-only.
    expect(planDispatch({ queue: { byLane: {} }, building: [], cap: 4, decision: 'ok' }).mode).toBe('off');
  });

  it('holds every Opus-routed slice (R4, R5) under no-new-opus, and plans the rest', () => {
    const q = { A: [slice(41, 'A', { risk: 'R4' })], B: [slice(42, 'B', { risk: 'R5' })], C: [slice(43, 'C', { risk: 'R1' })] };
    const p = plan(q, { cap: 1, decision: 'no-new-opus' });
    expect(numbers(p)).toEqual([43]);
    expect(p.held).toEqual([
      { number: 41, reason: 'no-new-opus: R4 is Opus-routed' },
      { number: 42, reason: 'no-new-opus: R5 is Opus-routed' },
    ]);
    // The same queue on pace plans the R4 first.
    expect(numbers(plan(q, { cap: 1, decision: 'ok' }))).toEqual([41]);
  });

  it('plans nothing on stop-all, whatever the cap, and fails closed on a missing decision', () => {
    const q = { A: [slice(1, 'A')], B: [slice(2, 'B')] };
    const p = plan(q, { cap: 4, decision: 'stop-all' });
    expect(p.start).toEqual([]);
    expect(p.held).toEqual([{ number: 1, reason: 'stop-all' }, { number: 2, reason: 'stop-all' }]);
    const missing = planDispatch({ queue: { byLane: q }, building: [], cap: 4 } as unknown as Parameters<typeof planDispatch>[0]);
    expect(missing.start).toEqual([]);
  });

  it('names the branch from the number and a 40-character slug', () => {
    expect(branchOf(12, 'Fix the Foo: bar & baz!')).toBe('claude/gh12-fix-the-foo-bar-baz');
    const long = branchOf(7, 'A very long title that certainly goes beyond forty characters');
    expect(long).toBe('claude/gh7-a-very-long-title-that-certainly-goes-be');
    expect(long.slice('claude/gh7-'.length).length).toBeLessThanOrEqual(40);
    const p = plan({ A: [slice(5, 'A', { title: 'Hello World' })] });
    expect(p.start[0]).toMatchObject({ branch: 'claude/gh5-hello-world', lane: 'A', agent: 'general-purpose', reviewer: null, locks: [] });
  });
});

describe('dispatch.mjs as a script', () => {
  const CLI = fileURLToPath(new URL('../../factory/dispatch.mjs', import.meta.url));
  const run = (args: string[], env: Record<string, string> = {}) =>
    spawnSync('node', [CLI, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', ...env } });

  it('cannot start, kill or write anything: no process, worker or non-GET call', () => {
    const code = readFileSync(CLI, 'utf8')
      .split('\n')
      .filter((l) => !l.trimStart().startsWith('//'))
      .join('\n');
    expect(code).not.toMatch(/child_process|worker_threads|\bspawn(Sync)?\(|\bexec(Sync|File)?\(|\bfork\(|require\(|\bimport\(/);
    expect(code).not.toMatch(/process\.kill|\bnew Worker\b|method:\s*['"](?!GET)/);
    expect([...code.matchAll(/from '([^']+)'/g)].map((m) => m[1])).toEqual(['node:fs', './queue.mjs', './pace.mjs', '../is-main.mjs']);
    // The shared entry test (GH-2591) is held to the same: it reads real paths and nothing else.
    const isMainSrc = readFileSync(fileURLToPath(new URL('../../is-main.mjs', import.meta.url)), 'utf8');
    expect(isMainSrc).not.toMatch(/child_process|worker_threads|\bspawn(Sync)?\(|\bexec(Sync|File)?\(|\bfork\(|require\(|\bimport\(|process\.kill|\bwrite\w*\(/);
    expect([...isMainSrc.matchAll(/from '([^']+)'/g)].map((m) => m[1])).toEqual(['node:fs', 'node:path', 'node:url']);
  });

  it('prints only the pace line for the reading, never its digits', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dispatch-'));
    const file = join(dir, 'q.json');
    writeFileSync(
      file,
      JSON.stringify([{ number: 41, title: 'A thing', state: 'open', labels: ['factory:ready-to-build', 'risk:R1-small', 'lane:A', 'lock:main-ts'], body: '' }]),
    );
    const args = ['--used=61.7345', '--now=2026-11-28T23:00:00Z', '--reset=2026-12-02T11:00:00Z', `--queue=${file}`];
    const off = run(args);
    expect(off.status).toBe(0);
    expect(off.stdout.split('\n')[0]).toBe('pace: no-new-opus; builders: 1');
    expect(off.stdout + off.stderr).not.toMatch(/61|7345/);
    expect(off.stdout).toContain("parallel builders: OFF (the lead's switch); this is what would start:");
    expect(off.stdout).toContain('GH-41 lane A');
    const on = run(args, { FACTORY_PARALLEL: 'on' });
    expect(on.stdout).toContain('parallel builders: PLAN ONLY');
    expect(on.stdout + on.stderr).not.toMatch(/61|7345/);
  });

  it('plans nothing through the CLI on a stop-all reading', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dispatch-'));
    const file = join(dir, 'q.json');
    writeFileSync(file, JSON.stringify([{ number: 41, title: 'A thing', state: 'open', labels: ['factory:ready-to-build', 'risk:R1-app', 'lane:A'], body: '' }]));
    const r = run(['--used=95', '--now=2026-11-28T23:00:00Z', '--reset=2026-12-02T11:00:00Z', `--queue=${file}`]);
    expect(r.status).toBe(0);
    expect(r.stdout.split('\n')[0]).toBe('pace: stop-all; builders: 0');
    expect(r.stdout).toContain('  nothing.');
    expect(r.stdout).toContain('held GH-41: stop-all');
  });

  it('refuses without a reading', () => {
    expect(run([]).status).toBe(2);
  });
});
