// GH-3249: the packaged smoke run is started again on ONE known error, at most twice, and every time is counted. Literal fixtures: the failing
// result is the one CI prints (13 runs, 9 to 27 Dec 2026).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { smokeWithRetry, type SmokeResult } from '../desktop/smoke-retry.mjs';

const VIZ: SmokeResult = { pass: false, reason: 'Error: UnknownVizError' };
const PASS: SmokeResult = { pass: true };
const W = '::warning title=Desktop graphics error::';
const FIRST = 'UnknownVizError at start 1 of 3; started again';
const SECOND = 'UnknownVizError at start 2 of 3; started again';
const THIRD = 'UnknownVizError at start 3 of 3; not started again';

let dir = '';
let summaryFile = '';
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'rl-smoke-retry-'));
  summaryFile = path.join(dir, 'summary.md');
  writeFileSync(summaryFile, 'an earlier step\n');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Runs the check over a script of results. A start the script does not hold throws, so one start too many is an error. */
async function play(...script: SmokeResult[]) {
  const log: string[] = [];
  let starts = 0;
  const once = async (): Promise<SmokeResult> => {
    const r = script[starts++];
    if (r === undefined) throw new Error(`start ${starts} was not expected`);
    return r;
  };
  const result = await smokeWithRetry(once, { log: (l) => log.push(l), summaryFile });
  return { result, starts, warnings: log.filter((l) => l.startsWith('::warning')), summary: readFileSync(summaryFile, 'utf8') };
}

describe('the smoke run is started again on the known graphics error only (GH-3249)', () => {
  it('the error once, then a pass: green after two starts, counted once', async () => {
    const r = await play(VIZ, PASS);
    expect(r.result).toBe(PASS);
    expect(r.starts).toBe(2);
    expect(r.warnings).toEqual([W + FIRST]);
    expect(r.summary).toBe(`an earlier step\n- Desktop graphics error: ${FIRST}\n`);
  });
  it('the error twice, then a pass: green after three starts, counted twice', async () => {
    const r = await play(VIZ, VIZ, PASS);
    expect(r.result).toBe(PASS);
    expect(r.starts).toBe(3);
    expect(r.warnings).toEqual([W + FIRST, W + SECOND]);
  });
  it('the error three times: red, no fourth start, and all three counted', async () => {
    const r = await play(VIZ, VIZ, VIZ);
    expect(r.result).toBe(VIZ);
    expect(r.starts).toBe(3);
    expect(r.warnings).toEqual([W + FIRST, W + SECOND, W + THIRD]);
    expect(r.summary).toContain(`- Desktop graphics error: ${THIRD}\n`);
  });
  it.each([
    ['a time-out', { pass: false, reason: 'timeout after 120000 ms' }],
    ['a page that died', { pass: false, reason: 'render-process-gone crashed' }],
    ['another error of the same kind of call', { pass: false, reason: 'Error: Failed to capture page' }],
    ['an error that only mentions it', { pass: false, reason: 'Error: could not start after UnknownVizError' }],
    ['a check that ran and failed, with no reason', { pass: false }],
    ['a failed check beside the name', { pass: false, reason: undefined, consoleErrors: ['Error: UnknownVizError'] }],
  ])('%s is red at once: one start, nothing counted', async (_what, other: SmokeResult) => {
    const r = await play(other);
    expect(r.result).toBe(other);
    expect(r.starts).toBe(1);
    expect(r.warnings).toEqual([]);
    expect(r.summary).toBe('an earlier step\n');
  });
  it('the error, then a different one: red with the different one, and not started a third time', async () => {
    const other = { pass: false, reason: 'timeout after 120000 ms' };
    const r = await play(VIZ, other);
    expect(r.result).toBe(other);
    expect(r.starts).toBe(2);
    expect(r.warnings).toEqual([W + FIRST]);
  });
  it('is counted before the next start: a second start that never answers cannot take the count with it', async () => {
    const log: string[] = [];
    let starts = 0;
    let atSecondStart = '';
    const once = (): Promise<SmokeResult> => {
      if (++starts === 1) return Promise.resolve(VIZ);
      atSecondStart = `${log.filter((l) => l.startsWith('::warning')).join()}|${readFileSync(summaryFile, 'utf8')}`;
      return Promise.reject(new Error('the packager stopped here'));
    };
    await expect(smokeWithRetry(once, { log: (l) => log.push(l), summaryFile })).rejects.toThrow('the packager stopped here');
    expect(atSecondStart).toBe(`${W}${FIRST}|an earlier step\n- Desktop graphics error: ${FIRST}\n`);
  });
  it('a pass is one start, and says nothing', async () => {
    const r = await play(PASS);
    expect(r.starts).toBe(1);
    expect(r.warnings).toEqual([]);
    expect(r.summary).toBe('an earlier step\n');
  });
  it('off CI there is no summary file: the retry and its log line stay', async () => {
    const log: string[] = [];
    const script = [VIZ, PASS];
    expect(await smokeWithRetry(async () => script.shift() ?? VIZ, { log: (l) => log.push(l), summaryFile: undefined })).toBe(PASS);
    expect(log.filter((l) => l.startsWith('::warning'))).toHaveLength(1);
  });
});
