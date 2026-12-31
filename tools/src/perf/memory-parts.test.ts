// GH-3430: the walk runs as two parts and is judged as one. What must not pass: half a walk, two unlike walks, or a `memory` check that reports
// green while a part did not run. Every document here is a literal.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
