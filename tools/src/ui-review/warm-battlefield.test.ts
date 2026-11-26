// The battlefield warm-up for CI's visual-shots job (warm-battlefield.ts). Literal fixtures only: the browser and the
// dev server are CI's to run, never a local walk.
import { describe, expect, it } from 'vitest';
import { DEFAULT_PATH, DEFAULT_TIMEOUT_S, parseWarmArgs, viteOptimiseLines } from './warm-battlefield';

describe('parseWarmArgs', () => {
  it('takes a port and a log, with the default battlefield path and timeout', () => {
    expect(parseWarmArgs(['--port=5181', '--log=/tmp/d.log'])).toEqual({ port: 5181, log: '/tmp/d.log', path: DEFAULT_PATH, timeoutS: DEFAULT_TIMEOUT_S });
    expect(parseWarmArgs(['--port=5181', '--log=d.log', '--path=/mission/x', '--timeout-s=90'])).toEqual({ port: 5181, log: 'd.log', path: '/mission/x', timeoutS: 90 });
  });

  it("refuses the lead's port, a missing port or log, a relative path and a bad timeout", () => {
    expect(parseWarmArgs(['--port=5177', '--log=d.log'])).toEqual({ problem: "port 5177 is the lead's dev server; never use it" });
    expect(parseWarmArgs(['--log=d.log'])).toEqual({ problem: '--port=<n> is required' });
    expect(parseWarmArgs(['--port=99999', '--log=d.log'])).toEqual({ problem: '--port=<n> is required' });
    expect(parseWarmArgs(['--port=5181'])).toEqual({ problem: '--log=<file> is required (the dev server output goes there)' });
    expect(parseWarmArgs(['--port=5181', '--log=d.log', '--path=mission/x'])).toEqual({ problem: '--path must start with /' });
    expect(parseWarmArgs(['--port=5181', '--log=d.log', '--timeout-s=0'])).toEqual({ problem: '--timeout-s must be a positive number of seconds' });
  });
});

describe('viteOptimiseLines', () => {
  it("keeps Vite's optimise and reload lines and nothing else", () => {
    const log = [
      '> @lions/app@0.135.1 dev',
      '  VITE v7.3.1  ready in 812 ms',
      '  ➜  Local:   http://localhost:5181/',
      '9:01:02 PM [vite] ✨ new dependencies optimized: three, @dimforge/rapier3d-deterministic-compat',
      '9:01:02 PM [vite] ✨ optimized dependencies changed. reloading',
      '9:01:05 PM [vite] page reload src/main.ts',
      'some other line',
    ].join('\n');
    expect(viteOptimiseLines(log)).toEqual([
      '9:01:02 PM [vite] ✨ new dependencies optimized: three, @dimforge/rapier3d-deterministic-compat',
      '9:01:02 PM [vite] ✨ optimized dependencies changed. reloading',
    ]);
  });

  it('finds nothing in a log with no optimise line, and in an empty log', () => {
    expect(viteOptimiseLines('  VITE ready\n  ➜  Local: http://localhost:5181/\n')).toEqual([]);
    expect(viteOptimiseLines('')).toEqual([]);
  });
});
