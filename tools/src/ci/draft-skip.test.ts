// GH-2546 round 2, item 3: no gate runs while a pull request is a draft, and the full suite runs when it is marked ready.
//   - `on.pull_request.types` adds `ready_for_review` to GitHub's default three;
//   - every slice (gates-core, the test shards, gates-heldout, gates-meshes, gates-playtest, the three visual slices) is skipped
//     at the job level on a draft;
//   - every REQUIRED name still reports on a draft: `gates` and `visual` run their aggregate with `--draft=true`, which is RED by
//     design (tools/src/ci/gates-aggregate.test.ts: a green draft check could stand in for the ready run's, which appears only when
//     scheduled), and `memory` and the three determinism legs run and skip every step but the first, all three legs on
//     ubuntu-latest (no macOS or Windows runner queued for a draft).
// Each job's own conditions are read out of ci.yml and EVALUATED (tools/src/ci/ci-yml.ts's `evaluate`) for a draft PR, a ready PR,
// a dev push and a dispatch, so the pins are on what GitHub would decide, not on spelling.
import { describe, expect, it } from 'vitest';
import { CI_YML, evaluate, job, jobIds } from './ci-yml';

const strip = (cond: string) => cond.trim().replace(/^\$\{\{\s*/, '').replace(/\s*\}\}$/, '');
/** A job's own `if:` (four spaces), as an expression; 'true' when it has none. */
const jobIf = (id: string) => {
  const m = /\n {4}if: (.+)\n/.exec(job(id));
  return m ? strip(m[1]) : 'true';
};
const envExpr = (id: string, name: string) => strip(new RegExp(`\\n {6}${name}: (.+)\\n`).exec(job(id))?.[1] ?? '');

type Ctx = Record<string, unknown>;
const pr = (draft: boolean | undefined, outputs: Record<string, string> = {}): Ctx => ({
  github: { event_name: 'pull_request', ref: 'refs/pull/7/merge', event: { pull_request: draft === undefined ? { number: 7 } : { number: 7, draft } } },
  needs: { changes: { result: 'success', outputs: { sim: 'true', runtime: 'true', heldout: 'true', simgates: 'true', memory: 'true', visual: 'true', ...outputs } } },
});
const DRAFT = pr(true);
const READY = pr(false);
const DEV_PUSH: Ctx = { github: { event_name: 'push', ref: 'refs/heads/dev', event: {} }, needs: { changes: { outputs: {} } } };
const DISPATCH: Ctx = { github: { event_name: 'workflow_dispatch', ref: 'refs/heads/dev', event: {} }, needs: { changes: { outputs: {} } } };

const SLICES = ['gates-core', 'gates-test', 'gates-heldout', 'gates-meshes', 'gates-playtest', 'visual-scenes', 'visual-engines', 'visual-routes', 'memory-parts'];
const REQUIRED = ['gates', 'visual', 'memory', 'determinism'];

describe('the trigger', () => {
  it('lists GitHub\'s three default pull_request types and ready_for_review', () => {
    expect(CI_YML).toMatch(/\n {2}pull_request:\n {4}types: \[opened, synchronize, reopened, ready_for_review\]\n/);
  });
});

describe('a draft runs no slice', () => {
  it.each(SLICES)('%s is skipped on a draft and runs on a ready PR, a dev push and a dispatch', (id) => {
    expect(job(id)).not.toBe('');
    const cond = jobIf(id);
    expect(evaluate(cond, DRAFT)).toBeFalsy();
    expect(evaluate(cond, READY)).toBeTruthy();
    expect(evaluate(cond, DEV_PUSH)).toBeTruthy();
    expect(evaluate(cond, DISPATCH)).toBeTruthy();
    // a payload with no draft field at all (never sent by GitHub for a PR, but the expression must not read it as a draft)
    expect(evaluate(cond, pr(undefined))).toBeTruthy();
  });
  it('a cancelled draft or ready run still skips (or, for a needs-changes slice, stops) as before', () => {
    expect(evaluate(jobIf('gates-core'), READY, true)).toBeFalsy();
  });
  it('every job of ci.yml is a slice the draft skips, a required name, `changes`, or a job that never runs on a PR', () => {
    for (const id of jobIds()) {
      if (SLICES.includes(id) || REQUIRED.includes(id) || id === 'changes') continue;
      expect(evaluate(jobIf(id), DRAFT), `${id} would run on a draft`).toBeFalsy();
      expect(evaluate(jobIf(id), READY), `${id} would run on a ready PR`).toBeFalsy();
    }
  });
});

describe('every required name reports on a draft', () => {
  it.each(REQUIRED)('%s runs on a draft (it is not skipped at the job level)', (id) => {
    expect(evaluate(jobIf(id), DRAFT)).toBeTruthy();
  });
  it.each(['gates', 'visual'])('%s passes the draft flag, which reads true on a draft and false on anything else', (id) => {
    const m = /--draft=\$\{\{ (.+?) \}\}/.exec(job(id));
    expect(m?.[1]).toBe('github.event.pull_request.draft == true');
    const flag = m?.[1] ?? '';
    expect(evaluate(flag, DRAFT)).toBe(true);
    expect(evaluate(flag, READY)).toBe(false);
    expect(evaluate(flag, pr(undefined))).toBe(false);
    expect(evaluate(flag, DEV_PUSH)).toBe(false);
  });
  it('memory skips its steps on a draft, and runs them on a ready PR whose memory filter matched', () => {
    const runSlow = envExpr('memory', 'RUN_SLOW');
    expect(evaluate(runSlow, DRAFT)).toBe(false);
    expect(evaluate(runSlow, READY)).toBe(true);
    expect(evaluate(runSlow, pr(false, { memory: 'false' }))).toBe(false);
    expect(evaluate(runSlow, DEV_PUSH)).toBe(true);
    expect(job('memory')).toContain('### memory: skipped (draft)');
  });
  it('all three determinism legs skip their steps on a draft, on ubuntu-latest; a ready PR runs Linux, and the others on a sim change', () => {
    const runLeg = envExpr('determinism', 'RUN_LEG');
    const runsOn = strip(/\n {4}runs-on: (.+)\n/.exec(job('determinism'))?.[1] ?? '');
    for (const os of ['ubuntu-latest', 'macos-latest', 'windows-latest']) {
      const at = (ctx: Ctx) => ({ ...ctx, matrix: { os } });
      expect(evaluate(runLeg, at(DRAFT)), os).toBe(false);
      expect(evaluate(runsOn, at(DRAFT)), os).toBe('ubuntu-latest');
      expect(evaluate(runLeg, at(pr(false, { sim: 'true' }))), os).toBe(true);
      expect(evaluate(runsOn, at(pr(false, { sim: 'true' }))), os).toBe(os);
      expect(evaluate(runLeg, at(pr(false, { sim: 'false' }))), os).toBe(os === 'ubuntu-latest');
      expect(evaluate(runLeg, at(DEV_PUSH)), os).toBe(true);
    }
    expect(job('determinism')).toContain('skipped (draft)');
  });
});
