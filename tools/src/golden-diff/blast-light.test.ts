// GH-3328: the `blast-light` scenario, the Node-only half (no browser). The page half is `three-baseline-gate.ts`.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { unknownParams } from '../../../packages/app/src/sandbox-help';
import { AFTERMATH_SCENARIO, BLAST_LIGHT_SCENARIO, QARN_CLEAR, SCENARIOS, threeUrl } from './capture-protocol';
import type { DiffSummary } from './diff';
import { BASELINES, evaluateLayerCheck, isGated, votingFailures } from './baseline';

const landing = BLAST_LIGHT_SCENARIO.orders?.commands[3] ?? '';

/** Runs the landing's page script against a fake renderer and reports what it did. */
function run(liveCount: number): { log: string[]; draws: number[]; threw: string | null; restored: boolean } {
  const log: string[] = [];
  const draws: number[] = [];
  const renderer = {
    spawnShellLandingAt: (...a: unknown[]) => {
      log.push(`land ${a.join(' ')}`);
      draws.push(Math.random(), Math.random());
    },
    frame: (alpha: number, ms: number) => log.push(`frame ${alpha} ${ms}`),
    flipbook: { liveCount },
  };
  const real = Math.random;
  let threw: string | null = null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    new Function('window', landing)({ __lions: { renderer } });
  } catch (e) {
    threw = (e as Error).message;
  }
  const restored = Math.random === real;
  Math.random = real;
  return { log, draws, threw, restored };
}

describe('the blast-light scenario (GH-3328)', () => {
  it("is aftermath's framing on a URL the app knows, with the fog lifted and the landing at the capture tick", () => {
    expect(SCENARIOS).toContain(BLAST_LIGHT_SCENARIO);
    for (const k of ['sandboxMap', 'cameraTile', 'zoom', 'targetTick'] as const) expect(BLAST_LIGHT_SCENARIO[k], k).toEqual(AFTERMATH_SCENARIO[k]);
    expect(unknownParams(new URL(threeUrl(5195, BLAST_LIGHT_SCENARIO)).searchParams)).toEqual([]);
    expect(BLAST_LIGHT_SCENARIO.orders?.commands.slice(0, 2)).toEqual(QARN_CLEAR.commands);
    expect(BLAST_LIGHT_SCENARIO.orders?.commands[2]).toBe('window.__lions.step(300 - window.__lions.sim.tickCount);');
  });

  it('lands ONE bomb in the middle and photographs it at 192 ms, inside the light\'s own life and never at age 0', () => {
    const { log, threw } = run(3);
    expect(threw).toBeNull();
    expect(log.filter((l) => l.startsWith('land'))).toEqual(['land mortar 34.5 32']);
    expect(log.indexOf('land mortar 34.5 32')).toBe(0);
    expect(log.slice(1)).toEqual(Array.from({ length: 12 }, () => 'frame 1 16'));
    // The light is half a sine over `decay_ms` (`flash-light.ts`): 192 ms must stand near its peak, or a retimed emitter goes dark here.
    const em = JSON.parse(readFileSync(fileURLToPath(new URL('../../../data/vfx/shell_impact.json', import.meta.url)), 'utf8')) as { light: { decay_ms: number } };
    expect(Math.sin((192 / em.light.decay_ms) * Math.PI)).toBeGreaterThan(0.9);
  });

  it('draws the same dust on every load, and gives `Math.random` back, thrown or not', () => {
    const [a, b] = [run(3), run(3)];
    expect(a.draws).toEqual(b.draws);
    expect(a.draws[0]).not.toBe(a.draws[1]);
    expect(a.draws.every((d) => d > 0 && d < 1)).toBe(true);
    expect([a.restored, run(0).restored]).toEqual([true, true]);
  });

  it('refuses a landing that drew nothing, and does not refuse a missing light (that is what the check reads)', () => {
    expect(run(0).threw).toBe('blast-light: the landing drew no fireball');
    expect(landing).not.toMatch(/flashLights/);
  });

  it('is report-only: one check, on the world view, that votes on nothing even with the light gone', () => {
    const spec = BASELINES['blast-light'];
    expect(isGated(spec)).toBe(false);
    expect((spec.layerChecks ?? []).map((c) => c.layer)).toEqual(['blast-light']);
    const c = spec.layerChecks?.[0];
    if (c === undefined) throw new Error('no check');
    expect(c.region).toEqual({ x: 0, y: 48, w: 1170, h: 852 });
    const base: DiffSummary = {
      baseline: 'a.png', candidate: 'b.png', region: null, width: 1170, height: 852, totalPixels: 996_840, diffPixels: 0,
      diffPixelPct: 0, changedPixels: 0, meanAbsChannelDelta: 0, maxAbsChannelDelta: 0, thresholdUsed: 0.1, diffImagePath: null,
    };
    const dark = evaluateLayerCheck(base, c);
    const lit = evaluateLayerCheck({ ...base, diffPixels: 28653, meanAbsChannelDelta: 2.0358 }, c);
    expect([dark.ok, lit.ok]).toEqual([false, true]);
    expect(votingFailures(dark)).toEqual([]);
  });

  it('the gate guards the self-checks as it guards the capture, so a report-only scene that throws there cannot stop the run (read as text)', () => {
    const gate = readFileSync(fileURLToPath(new URL('../ci/three-baseline-gate.ts', import.meta.url)), 'utf8');
    expect(gate).toMatch(/await guardCapture\(gated, [^\n]*\n\s*runSelfChecks\(/);
    expect(gate.match(/(?<!function )runSelfChecks\(page/g)).toHaveLength(1);
  });
});
