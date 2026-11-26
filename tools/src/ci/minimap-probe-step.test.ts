// GH-1780: the minimap photograph probe runs in ci.yml's `visual-scenes` job as a REPORT-ONLY step. This reads the workflow CI runs
// and pins what makes it safe: it cannot fail the job (`continue-on-error: true`), it has its own timeout well inside the job's, it
// runs whatever the gate did (`if: always()`), and every shard names at least one scenario. Line based, like job-timeouts.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const CI = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');

/** The lines of the step named `name` (up to the next `- name:` or `- uses:` at step level). */
function stepLines(name: string): string[] {
  const lines = CI.split('\n');
  const start = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  if (start < 0) return [];
  const out: string[] = [];
  for (const l of lines.slice(start + 1)) {
    if (/^ {6}- (name|uses): /.test(l)) break;
    out.push(l);
  }
  return out;
}

const STEP = stepLines('Probe the minimap photograph (report only, GH-1780)');

describe('the minimap photograph probe step is report only (GH-1780)', () => {
  it('exists, inside the visual-scenes job', () => {
    expect(STEP.length).toBeGreaterThan(5);
    const at = CI.indexOf('- name: Probe the minimap photograph');
    const scenes = CI.indexOf('\n  visual-scenes:');
    const next = CI.indexOf('\n  visual-engines:');
    expect(scenes).toBeGreaterThan(0);
    expect(at).toBeGreaterThan(scenes);
    if (next > 0) expect(at).toBeLessThan(next);
  });

  it('cannot fail the job, runs after a failing gate, and has its own timeout under the job one', () => {
    const text = STEP.join('\n');
    expect(text).toMatch(/^ {8}continue-on-error: true$/m);
    expect(text).toMatch(/^ {8}if: always\(\)$/m);
    const own = Number(/^ {8}timeout-minutes: (\d+)$/m.exec(text)?.[1]);
    expect(own).toBeGreaterThan(0);
    expect(own).toBeLessThanOrEqual(15);
  });

  it('names a scenario for every shard and runs the probe on its own port, not the gate\'s 5175', () => {
    const text = STEP.join('\n');
    expect(text).toMatch(/1\) scenarios="[a-z,-]+"/);
    expect(text).toMatch(/\*\) scenarios="[a-z,-]+"/);
    expect(text).toContain('--port=5176');
    expect(text).not.toContain('--port=5175');
    expect(text).toContain('src/perf/minimap-photo-probe.ts');
  });
});
