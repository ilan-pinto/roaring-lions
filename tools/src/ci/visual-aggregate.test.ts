// The `visual` aggregate (tools/ci/visual-aggregate.mjs): the gatekeeper's required `visual` check now sits over three
// slices, two of them scene shards. Literal fixtures; the CLI cases run the real script, so the exit code CI sees is the
// one asserted.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { SLICES, decide, parseSummary, readGroups, recordFileName, type ShardRecord } from '../../ci/visual-aggregate.mjs';
import { SCENARIOS } from '../golden-diff/capture-protocol';
import { isGated, specFor } from '../golden-diff/baseline';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../ci/visual-aggregate.mjs', import.meta.url));
const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const bless = readFileSync(new URL('../../../.github/workflows/visual-baseline-bless.yml', import.meta.url), 'utf8');

const G = [['quiet', 'vehicle', 'dusk'], ['open-ground', 'combat']];
const OK = { 'visual-scenes': { result: 'success' }, 'visual-engines': { result: 'success' }, 'visual-routes': { result: 'success' } };
const rec = (exit: number, scenarios: Record<string, string>): ShardRecord => ({ exit, scenarios });
const GOOD: Record<string, ShardRecord> = {
  'shard-1-of-2.json': rec(0, { quiet: 'PASS', vehicle: 'PASS', dusk: 'report-only' }),
  'shard-2-of-2.json': rec(0, { 'open-ground': 'PASS', combat: 'report-only' }),
};
const NONE = (k: number): Record<string, string> => (k === 1 ? { quiet: 'NOT COMPARED', vehicle: 'NOT COMPARED', dusk: 'report-only' } : { 'open-ground': 'NOT COMPARED', combat: 'report-only' });

describe('decide', () => {
  it('green: every slice succeeded and every shard ran its group and compared something', () => {
    const v = decide({ needs: OK, records: GOOD, groups: G });
    expect(v.problems).toEqual([]);
    expect(v.ok).toBe(true);
    expect(v.noBaseline).toBe(false);
  });

  it('red for a failed, cancelled, skipped or missing slice', () => {
    for (const result of ['failure', 'cancelled', 'skipped']) {
      expect(decide({ needs: { ...OK, 'visual-routes': { result } }, records: GOOD, groups: G }).problems).toEqual([`visual-routes did not succeed (${result})`]);
    }
    const missing: Record<string, { result: string }> = { ...OK };
    delete missing['visual-engines'];
    expect(decide({ needs: missing, records: GOOD, groups: G }).problems).toEqual(['visual-engines did not succeed (missing from needs)']);
  });

  it('red for a failing scenario in one shard', () => {
    const records = { ...GOOD, 'shard-2-of-2.json': rec(1, { 'open-ground': 'FAIL', combat: 'report-only' }) };
    expect(decide({ needs: OK, records, groups: G }).problems).toEqual(['shard 2/2: open-ground FAILED', 'shard 2/2 exited 1']);
  });

  it('red for a shard that compared zero scenarios though it exited 0', () => {
    const records = { ...GOOD, 'shard-1-of-2.json': rec(0, { quiet: 'report-only', vehicle: 'report-only', dusk: 'report-only' }) };
    expect(decide({ needs: OK, records, groups: G }).problems).toEqual(['shard 1/2 compared zero scenarios']);
  });

  it('red for a shard that ran nothing, ran another group, or wrote no record', () => {
    expect(decide({ needs: OK, records: { ...GOOD, 'shard-1-of-2.json': rec(0, {}) }, groups: G }).problems).toEqual([
      'shard 1/2 ran [], but its group is [dusk, quiet, vehicle]',
      'shard 1/2 compared zero scenarios',
    ]);
    expect(decide({ needs: OK, records: { ...GOOD, 'shard-1-of-2.json': rec(0, { quiet: 'PASS' }) }, groups: G }).problems).toEqual([
      'shard 1/2 ran [quiet], but its group is [dusk, quiet, vehicle]',
    ]);
    const one: Record<string, ShardRecord> = { ...GOOD };
    delete one['shard-2-of-2.json'];
    expect(decide({ needs: OK, records: one, groups: G }).problems).toEqual(['shard 2/2 wrote no record']);
    expect(decide({ needs: OK, records: {}, groups: G }).problems).toEqual(['shard 1/2 wrote no record', 'shard 2/2 wrote no record']);
  });

  it('red for an unexpected record (a shard plan of another N)', () => {
    expect(decide({ needs: OK, records: { ...GOOD, 'shard-3-of-3.json': rec(0, {}) }, groups: G }).problems).toEqual(['unexpected record shard-3-of-3.json']);
  });

  it('no baseline: soft only when EVERY shard says so; red when they disagree', () => {
    const all = { 'shard-1-of-2.json': rec(3, NONE(1)), 'shard-2-of-2.json': rec(3, NONE(2)) };
    const v = decide({ needs: OK, records: all, groups: G });
    expect(v.ok).toBe(true);
    expect(v.noBaseline).toBe(true);
    const mixed = { ...GOOD, 'shard-2-of-2.json': rec(3, NONE(2)) };
    expect(decide({ needs: OK, records: mixed, groups: G }).problems).toEqual(['shards disagree on whether a baseline exists: 1 of 2 found none']);
  });

  it('red for a usage or tool error exit', () => {
    const records = { ...GOOD, 'shard-1-of-2.json': rec(2, { quiet: 'PASS', vehicle: 'PASS', dusk: 'report-only' }) };
    expect(decide({ needs: OK, records, groups: G }).problems).toEqual(['shard 1/2 exited 2']);
  });
});

describe('parseSummary', () => {
  const log = [
    '[three-baseline] capture environment: linux-x64-swiftshader',
    '  ragdoll: PASS -- a capture line before the summary must not count',
    '',
    '[three-baseline] ==== summary (env linux-x64-swiftshader) ====',
    '  quiet: PASS -- 0.0012 mean delta',
    '  open-ground: FAIL -- decor 0 px',
    '  vehicle: NOT COMPARED -- no baseline',
    '  dusk: report-only -- captured',
    '[three-baseline] 1 gated scenario(s) differ from the stored baseline: open-ground',
  ].join('\n');

  it('reads the summary lines after the last header, and nothing before it', () => {
    expect(parseSummary(log)).toEqual({ quiet: 'PASS', 'open-ground': 'FAIL', vehicle: 'NOT COMPARED', dusk: 'report-only' });
  });

  it('reads nothing from a log with no summary', () => {
    expect(parseSummary('  quiet: PASS -- no header\n')).toEqual({});
    expect(parseSummary('')).toEqual({});
  });
});

describe('the shard plan (tools/ci/visual-shards.json)', () => {
  const groups = readGroups();
  it('covers every scenario exactly once', () => {
    const flat = groups.flat();
    expect(new Set(flat).size).toBe(flat.length);
    expect([...flat].sort()).toEqual(SCENARIOS.map((s) => s.id).sort());
  });
  it('gives every shard at least one gated scenario, so none can compare nothing by construction', () => {
    for (const [i, g] of groups.entries()) expect(g.filter((id) => isGated(specFor(id))).length, `group ${i + 1}`).toBeGreaterThan(0);
  });
});

describe('the CLI the workflow runs', () => {
  const dirs: string[] = [];
  afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
  const tmp = (): string => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'visual-agg-'));
    dirs.push(d);
    return d;
  };
  const groups = readGroups();
  const n = groups.length;

  it('group prints shard k of the real plan, and refuses an N that is not the plan', () => {
    const r = spawnSync('node', [SCRIPT, 'group', '--shard=1', `--total=${n}`], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe(groups[0].join(','));
    expect(spawnSync('node', [SCRIPT, 'group', '--shard=1', `--total=${n + 1}`], { encoding: 'utf8' }).status).toBe(2);
    expect(spawnSync('node', [SCRIPT, 'group', `--shard=${n + 1}`, `--total=${n}`], { encoding: 'utf8' }).status).toBe(2);
  });

  it('record then check: green for a passing run, red for one FAIL line, through a symlink too', () => {
    const d = tmp();
    const link = path.join(d, 'link.mjs');
    symlinkSync(SCRIPT, link);
    const recs = path.join(d, 'visual-records');
    mkdirSync(recs);
    const write = (k: number, status: string) => {
      const log = path.join(d, `g${k}.log`);
      writeFileSync(log, `==== summary (env x) ====\n${groups[k - 1].map((id, i) => `  ${id}: ${i === 0 ? status : 'report-only'} -- x`).join('\n')}\n`);
      const r = spawnSync('node', [link, 'record', `--log=${log}`, `--exit=${status === 'FAIL' ? 1 : 0}`, `--shard=${k}`, `--total=${n}`, `--out=${path.join(recs, recordFileName(k, n))}`], { encoding: 'utf8' });
      expect(r.status).toBe(0);
    };
    const check = () => spawnSync('node', [link, 'check', `--records-dir=${recs}`], { env: { ...process.env, NEEDS_JSON: JSON.stringify(OK) }, encoding: 'utf8' });
    for (let k = 1; k <= n; k++) write(k, 'PASS');
    expect(check().status).toBe(0);
    write(n, 'FAIL');
    const red = check();
    expect(red.status).toBe(1);
    expect(red.stderr).toContain(`shard ${n}/${n}: ${groups[n - 1][0]} FAILED`);
  });

  it('check is red with no records directory at all', () => {
    const r = spawnSync('node', [SCRIPT, 'check', `--records-dir=${path.join(tmp(), 'none')}`], { env: { ...process.env, NEEDS_JSON: JSON.stringify(OK) }, encoding: 'utf8' });
    expect(r.status).toBe(1);
  });

  // GH-2546 round 2: on a draft pull request every slice is skipped at the job level, and `visual` must still report: red, never
  // green (gates-aggregate.mjs's decideDraft says why).
  it('check on a draft: red with or without --draft=true, saying it is a draft; a bad flag exits 2', () => {
    const skipped = Object.fromEntries(SLICES.map((id) => [id, { result: 'skipped' }]));
    const none = path.join(tmp(), 'none');
    const run = (needs: object, ...extra: string[]) =>
      spawnSync('node', [SCRIPT, 'check', `--records-dir=${none}`, ...extra], { env: { ...process.env, NEEDS_JSON: JSON.stringify(needs) }, encoding: 'utf8' }).status;
    expect(run(skipped)).toBe(1);
    expect(run(skipped, '--draft=false')).toBe(1);
    expect(run(skipped, '--draft=true')).toBe(1);
    const r = spawnSync('node', [SCRIPT, 'check', `--records-dir=${none}`, '--draft=true'], { env: { ...process.env, NEEDS_JSON: JSON.stringify(skipped) }, encoding: 'utf8' });
    expect(r.stderr).toContain('draft pull request: no gate ran');
    expect(run({ ...skipped, 'visual-routes': { result: 'failure' } }, '--draft=true')).toBe(1);
    expect(run(skipped, '--draft=on')).toBe(2);
  });
});

describe('ci.yml and the bless workflow', () => {
  const job = (id: string): string => {
    const at = ci.indexOf(`\n  ${id}:\n`);
    expect(at, `${id} not in ci.yml`).toBeGreaterThan(0);
    const next = ci.slice(at + 1).search(/\n {2}[A-Za-z0-9_-]+:\n/);
    return ci.slice(at, next < 0 ? undefined : at + 1 + next);
  };

  it('`visual` needs exactly the slices the script checks (and `changes`, for --frame), runs after a cancel except on dev, and runs the check', () => {
    const v = job('visual');
    const needs = /needs: \[([^\]]*)\]/.exec(v)?.[1]?.split(',').map((s) => s.trim());
    expect(needs?.slice().sort()).toEqual(['changes', ...SLICES].sort());
    // GH-2108: `always()` on a PR or main run, cancelled on a dev run (tools/src/ci/dev-push-release.test.ts evaluates the condition).
    expect(v).toMatch(/\n {4}if: \$\{\{ !cancelled\(\) \|\| /);
    expect(v).toContain(
      "node tools/ci/visual-aggregate.mjs check --records-dir=visual-records --draft=${{ github.event.pull_request.draft == true }} --frame=${{ github.event_name != 'pull_request' || needs.changes.outputs.visual != 'false' }}",
    );
    expect(v).toContain('pattern: visual-record-*');
  });

  it('the scene shards are ONE matrix job whose list is as long as the plan, each running its group', () => {
    const s = job('visual-scenes');
    const list = /shard: \[([0-9, ]+)\]/.exec(s)?.[1]?.split(',').map((x) => Number(x.trim()));
    expect(list).toEqual(Array.from({ length: readGroups().length }, (_, i) => i + 1));
    expect(s).toContain('fail-fast: false');
    expect(s).toContain('TOTAL: ${{ strategy.job-total }}');
    expect(s).toContain('group=$(node tools/ci/visual-aggregate.mjs group --shard="$SHARD" --total="$TOTAL") || exit 2');
    expect(s).toContain('pnpm golden-baseline -- --port=5175 --out-dir=visual-baseline-output --scenario="$group"');
    expect(s).toContain('code=${PIPESTATUS[0]}');
    expect(s).toContain('name: visual-record-${{ matrix.shard }}');
    // the gate runs nowhere else in ci.yml with a scenario filter
    expect(ci.match(/pnpm golden-baseline -- --port=5175 --out-dir=visual-baseline-output/g)?.length).toBe(1);
  });

  it('ui:routes and net:engines are slices of their own; ui:shots is not a slice', () => {
    expect(job('visual-routes')).toContain('run: pnpm ui:routes');
    expect(job('visual-engines')).toContain('pnpm net:engines -- --port=5183 --firefox-headed --require=chromium,firefox,webkit');
    expect(job('visual-shots')).toContain('pnpm ui:shots -- --port=5176 --res=1400x900 --out=ui-shots-output');
    expect(SLICES).not.toContain('visual-shots');
  });

  it('the bless workflow still captures every scenario by default, and never reads the shard plan', () => {
    expect(bless).toContain('pnpm golden-baseline:bless -- "${ARGS[@]}"');
    // its one --scenario is the optional manual input, added only when the person who runs it names one
    expect([...bless.matchAll(/--scenario/g)].length).toBe(1);
    expect(bless).toContain('if [ -n "${SCENARIO}" ]; then ARGS+=("--scenario=${SCENARIO}"); fi');
    expect(bless).not.toMatch(/visual-shards|visual-aggregate/);
  });
});
