// GH-3430: the walk runs as two parts and is judged as one. What must not pass: half a walk, two unlike walks, or a `memory` check that reports
// green while a part did not run. Every document here is a literal.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { parseArgs } from './memory-args';
import { mergeParts, type PartDoc } from './memory-parts';

const TOOLS = fileURLToPath(new URL('../..', import.meta.url));

const part = (name: 'walk' | 'orders', over: Partial<PartDoc> = {}, args: Record<string, unknown> = {}): PartDoc => ({
  env: 'linux-x64-swiftshader',
  args: { ...parseArgs([`--part=${name}`], '/repo'), ...args },
  readings: [{ label: name === 'walk' ? 'menu' : 'orders x' } as PartDoc['readings'][number]],
  ...(name === 'orders' ? { fullFetched: [] } : {}),
  ...over,
});

describe('mergeParts', () => {
  it('reads the two parts back as one walk, the walk first, whichever order they are named in', () => {
    const m = mergeParts([part('orders', { fullFetched: ['units/a.png'] }), part('walk')]);
    expect(m.readings.map((r) => r.label)).toEqual(['menu', 'orders x']);
    expect(m.fullFetched).toEqual(['units/a.png']);
    expect(m.args.apart.length).toBeGreaterThan(0); // the full-size verdict is pushed only for a walk that read ordered units
  });
  it.each([
    ['one part', [part('walk')]],
    ['the same part twice', [part('walk'), part('walk')]],
    ['a third file', [part('walk'), part('orders'), part('orders')]],
    ['another environment', [part('walk'), part('orders', { env: 'darwin-arm64-metal' })]],
    ['another inspector', [part('walk'), part('orders', {}, { inspector: 'on' })]],
    ['another bundle', [part('walk'), part('orders', {}, { serve: 'dev' })]],
    ['less play', [part('walk'), part('orders', {}, { playS: 0 })]],
    ['another viewport', [part('walk'), part('orders', {}, { width: 800 })]],
    ['no word on full-size files', [part('walk'), part('orders', { fullFetched: undefined })]],
  ])('refuses %s', (_name, docs) => {
    expect(() => mergeParts(docs)).toThrow();
  });
});

describe('the arguments', () => {
  it('a part is half of the default walk, unjudged', () => {
    for (const bad of [['--part=walk', '--gate'], ['--part=walk', '--missions=a'], ['--part=orders', '--desktop'], ['--part=census']]) {
      expect(() => parseArgs(bad, '/repo'), bad.join(' ')).toThrow();
    }
    expect(parseArgs([], '/repo').part).toBe('all');
  });
  it('--judge needs --gate and names files', () => {
    expect(() => parseArgs(['--judge=a.json,b.json'], '/repo')).toThrow();
    expect(() => parseArgs(['--gate', '--judge='], '/repo')).toThrow();
    expect(() => parseArgs(['--gate', '--judge=a.json', '--part=walk'], '/repo')).toThrow();
    expect(parseArgs(['--gate', '--judge=a.json,b.json'], '/repo').judgeFiles).toEqual(['/repo/a.json', '/repo/b.json']);
  });
});

// The real command line, no browser: the exit code is the check's verdict. Readings far under every ceiling, so only what each case changes can fail.
describe('memory.ts --judge', () => {
  const MiB = 1024 * 1024;
  const read = (label: string, gpu = 50): PartDoc['readings'][number] => ({
    label,
    atS: 0,
    js: { used: 0, total: 0, backing: 0, embedder: 0, jsTotal: 10 * MiB },
    dom: { nodes: 200, documents: 1, listeners: 0 },
    gpu: { liveBytes: gpu * MiB, liveContexts: 1, retainedLostContexts: 0, ledger: { contexts: [], sources: { bytes: 0, count: 0, byKind: {} }, bitmaps: { bytes: 0, count: 0 }, audio: { bytes: 0, count: 0 }, unknownFormats: [] } },
    process: { total: 100 * MiB, byType: {}, method: 'test' },
    inventory: null,
    sim: null,
    uasm: null,
  });
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rl-memory-parts-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const file = (name: string, doc: PartDoc): string => {
    const f = path.join(dir, `${name}.json`);
    writeFileSync(f, JSON.stringify(doc));
    return f;
  };
  const walk = file('walk', part('walk', { readings: ['menu', 'start a', 'mission a', 'late a', 'menu after a'].map((l) => read(l)) }));
  const orders = file('orders', part('orders', { readings: [read('orders b'), read('mixed b')] }));
  const judge = (...files: string[]) =>
    spawnSync(path.join(TOOLS, 'node_modules/.bin/tsx'), ['src/perf/memory.ts', '--gate', `--judge=${files.join(',')}`], { cwd: TOOLS, encoding: 'utf8' });

  it('passes two good parts, and judges the ordered readings and the full-size files', () => {
    const r = judge(walk, orders);
    expect(r.stdout + r.stderr).toContain('PASS  orders b');
    expect(r.stdout).toContain('PASS  ordered units: 0 full-size unit file(s)');
    expect(r.status).toBe(0);
  });
  it.each([
    ['a part over its ceiling', 1, () => [walk, file('over', part('orders', { readings: [read('orders b', 99_999), read('mixed b')] }))]],
    ['a full-size file fetched', 1, () => [walk, file('full', part('orders', { readings: [read('orders b'), read('mixed b')], fullFetched: ['units/a.png'] }))]],
    ['an ordered reading missing', 1, () => [walk, file('short', part('orders', { readings: [read('orders b')] }))]],
    ['the orders part missing', 2, () => [walk, walk]],
    ['a file that is not there', 2, () => [walk, path.join(dir, 'none.json')]],
    ['an environment with no budget', 3, () => [file('w3', part('walk', { env: 'nowhere', readings: [read('menu')] })), file('o3', part('orders', { env: 'nowhere' }))]],
  ] as const)('%s: exit %i', (_name, code, files) => {
    expect(judge(...files()).status).toBe(code);
  }, 60_000);
});

describe('ci.yml', () => {
  const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const job = (id: string) => new RegExp(`\\n  ${id}:\\n[\\s\\S]*?(?=\\n  [a-z0-9-]+:\\n)`).exec(ci)?.[0] ?? '';

  it('the required `memory` job waits for both parts and fails unless they succeeded', () => {
    const memory = job('memory');
    expect(memory).toContain('\n    needs: [changes, memory-parts]\n');
    expect(memory).toContain('PARTS: ${{ needs.memory-parts.result }}');
    expect(memory).toContain('if [ "$PARTS" != "success" ]; then');
    expect(memory).toContain('exit 1');
  });
  it('the parts run exactly when `memory` runs its steps', () => {
    const cond = /\n {4}if: \$\{\{ (.+) \}\}\n/.exec(job('memory-parts'))?.[1];
    const slow = /\n {6}RUN_SLOW: \$\{\{ (.+) \}\}\n/.exec(job('memory'))?.[1];
    expect(cond).toBe(`!cancelled() && ${slow}`);
  });
});

// GH-3448: the census is a leg of its own, and every long step has a limit below the job's. The minutes here are CI readings of 30 Dec 2026,
// written as numbers: never read from the file under test.
describe('ci.yml: the three legs and their time limits', () => {
  const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const job = (id: string) => new RegExp(`\\n  ${id}:\\n[\\s\\S]*?(?=\\n  [a-z0-9-]+:\\n)`).exec(ci)?.[0] ?? '';
  const parts = job('memory-parts');
  const step = (jobText: string, name: string) => jobText.split(/\n {6}- /).find((s) => s.startsWith(`name: ${name}\n`)) ?? '';
  const limit = (s: string) => Number(/\n {8}timeout-minutes: (\d+)\n/.exec(s)?.[1]);
  const when = (s: string) => /\n {8}if: (.+)\n/.exec(s)?.[1];
  const jobLimit = Number(/\n {4}timeout-minutes: (\d+)\n/.exec(parts)?.[1]);
  const install = step(parts, 'Install Playwright Chromium');
  const census = step(parts, 'perf -- the 300-unit draw-call census');
  const build = step(parts, 'memory -- build the production bundle');
  const walk = step(parts, 'memory -- the walk, and the leave (this part)');
  /** The slowest reading of each step, minutes; `install` is the browser install's slowest that its leg still passed with (286 s);
   *  `OTHER` is checkout, `pnpm install`, caches and the build together. */
  const SLOWEST = { walk: 20.8, census: 11.1, install: 4.8, OTHER: 2 };

  it('runs the walk, the ordered readings and the census as three legs', () => {
    expect(parts).toContain('\n        part: [walk, orders, census]\n');
    expect(when(census)).toBe("matrix.part == 'census'");
    expect(when(build)).toBe("matrix.part != 'census'");
    expect(when(walk)).toBe("matrix.part != 'census'");
    expect(census).toContain('run: pnpm perf:census -- --port=5183 --out=memory-output/census.json');
    expect(walk).toContain('--part=${{ matrix.part }}');
  });

  it('leaves at least a third of each long step\'s limit on the slowest reading', () => {
    expect(limit(walk)).toBeGreaterThanOrEqual(SLOWEST.walk * 1.5);
    expect(limit(census)).toBeGreaterThanOrEqual(SLOWEST.census * 1.5);
    expect(limit(install)).toBeGreaterThanOrEqual(SLOWEST.install * 1.5);
  });

  it('a step runs out before the job does, so the failure names the step', () => {
    expect(SLOWEST.OTHER + limit(install) + limit(walk)).toBeLessThan(jobLimit);
    expect(SLOWEST.OTHER + limit(install) + limit(census)).toBeLessThan(jobLimit);
  });

  // The `memory` job's own check, run as CI runs it, in a scratch directory.
  it('the `memory` job fails when no census reading was handed over', () => {
    const memory = job('memory');
    const check = step(memory, 'memory -- the census ran');
    expect(when(check)).toBe("env.RUN_SLOW == 'true'");
    expect(memory.indexOf('name: memory -- the census ran')).toBeGreaterThan(memory.indexOf('actions/download-artifact@'));
    const script = (check.split('\n        run: |\n')[1] ?? '').replace(/^ {10}/gm, '');
    expect(script).toContain('census.json');
    const run = (census: string | null) => {
      const d = mkdtempSync(path.join(os.tmpdir(), 'rl-census-ran-'));
      mkdirSync(path.join(d, 'memory-output'));
      if (census !== null) writeFileSync(path.join(d, 'memory-output', 'census.json'), census);
      const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], { cwd: d, encoding: 'utf8' });
      rmSync(d, { recursive: true, force: true });
      return { status: r.status, out: r.stdout };
    };
    expect(run(null)).toEqual({ status: 1, out: expect.stringContaining('no census reading') });
    expect(run('').status).toBe(1);
    expect(run('{}').status).toBe(0);
  });
});
