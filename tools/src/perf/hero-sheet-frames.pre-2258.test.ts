/**
 * GH-2258 (part of GH-2141): the hero sheet advances and settles through the gate's one frame-clock helper
 * (`golden-diff/frame-clock.ts`) instead of its own inline copy, and does exactly what it did before.
 *
 * The statement TEXT cannot stay byte-identical: the helper reads the tick into a local and throws on a step that does not advance
 * (a stalled sim would otherwise spin `page.evaluate` forever), and the inline copy had neither; its settle names
 * `window.__lions.renderer` where the demolition block had its local `r`. So this file pins two things against literals captured from
 * the code before the move (`hero-sheet-frames.pre-2258.fixture.json`, never regenerated from the code under test):
 *  1. TEXT: every one of the ten frame scripts is byte-identical to its pre-move script once the helper's statements are put back
 *     to the inline ones, so nothing else in any frame moved;
 *  2. BEHAVIOUR: the old literal and today's statements, run on a recording page, make the same `step` and `frame` calls in the
 *     same order with the same arguments, from every start tick the sheet can reach them at.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { HERO_FRAMES, RUBBLE_BOX, demolitionStatements, frameScript } from './hero-sheet-frames';
import { frameClockAdvanceStatements, frameClockSettleStatements } from '../golden-diff/frame-clock';

const here = path.dirname(fileURLToPath(import.meta.url));
const PRE = JSON.parse(fs.readFileSync(path.join(here, 'hero-sheet-frames.pre-2258.fixture.json'), 'utf8')) as {
  frameScriptSha256: Record<string, string>;
  firefightAdvance: string;
  settle: string;
  demolition: string;
};

const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const count = (s: string, sub: string): number => s.split(sub).length - 1;

/** A page that records every call the statements make. The structures: three in the rubble box, one outside it. */
function recordingPage(startTick: number) {
  const calls: string[] = [];
  const cx = [25, 30, 38, 60].map((t) => t * 65536);
  const cy = [26, 30, 39, 60].map((t) => t * 65536);
  const alive = [1, 1, 1, 1];
  const lions = {
    sim: {
      tickCount: startTick,
      structureCount: 4,
      structures: { cx, cy, alive, typeIdx: [0, 0, 0, 0] },
      structureTypes: [{ id: 'house' }],
      debugDestroyStructure: (i: number) => {
        calls.push(`destroy ${i}`);
        alive[i] = 0;
      },
    },
    step(n: number) {
      calls.push(`step ${n}`);
      lions.sim.tickCount += n;
    },
    renderer: {
      frame: (a: number, ms: number) => calls.push(`frame ${a} ${ms}`),
      buildingMeshIdleEntities: new Set<number>(),
      structureInstances: { hasIdle: () => false },
    },
  };
  return { calls, window: { __lions: lions } as Record<string, unknown> };
}

async function run(statements: string, startTick: number): Promise<{ calls: string[]; probe: unknown }> {
  const page = recordingPage(startTick);
  await (new Function('window', `return (async () => { ${statements} })();`) as (w: unknown) => Promise<void>)(page.window);
  return { calls: page.calls, probe: page.window.__heroProbe };
}

const firefight = HERO_FRAMES.find((f) => f.scenario.orders?.commands.some((c) => c === frameClockAdvanceStatements(283)));

describe('the hero sheet on the frame-clock helper (GH-2258)', () => {
  it('the fixture is the pre-move code: its literals sit in the scripts it pinned', () => {
    expect(Object.keys(PRE.frameScriptSha256).sort()).toEqual(HERO_FRAMES.map((f) => f.slot).sort());
    expect(PRE.firefightAdvance.startsWith('{ const L = window.__lions; const T = 283;')).toBe(true);
    expect(count(PRE.demolition, PRE.settle)).toBe(2);
    expect(sha(PRE.demolition)).toBe('30a3638445a4186e9b8aa8b4ec18e18e45a0504aa992985fcd50c6978f6c0032');
  });

  it('every frame script is its pre-move script once the helper is put back to the inline copy; only 08 and 10 use it', () => {
    const advance = frameClockAdvanceStatements(283);
    const settle = frameClockSettleStatements(100, 50);
    const used: string[] = [];
    for (const f of HERO_FRAMES) {
      const now = frameScript(f);
      if (now.includes(advance) || now.includes(settle)) used.push(f.slot);
      const restored = now.split(advance).join(PRE.firefightAdvance).split(settle).join(PRE.settle);
      expect(sha(restored), `frame ${f.slot}`).toBe(PRE.frameScriptSha256[f.slot]);
    }
    expect(used.sort()).toEqual(['08', '10']);
    expect(firefight?.slot).toBe('08');
  });

  it("the firefight's advance makes the old literal's calls, in order, from every tick the sheet can reach it at", async () => {
    // The orders run at tick 20; the others are the edges: a page at the start, inside the tail, at the target, past it.
    for (const start of [0, 1, 20, 21, 272, 273, 274, 282, 283, 290]) {
      const before = await run(PRE.firefightAdvance, start);
      const after = await run(frameClockAdvanceStatements(283), start);
      expect(after.calls, `from tick ${start}`).toEqual(before.calls);
    }
    // Non-vacuous: from tick 20 that is 50 chunks of five (to 270), a chunk of three (to 273), then ten single ticks, each with its frame.
    const from20 = (await run(PRE.firefightAdvance, 20)).calls;
    expect(from20.length).toBe(2 * (50 + 1 + 10));
    expect(from20[100]).toBe('step 3');
    expect(from20.slice(0, 2)).toEqual(['step 5', 'frame 1 250']);
    expect(from20.slice(-2)).toEqual(['step 1', 'frame 1 50']);
  });

  it("the demolition's settle makes the old literal's calls and writes the same probe", async () => {
    const before = await run(PRE.demolition, 100);
    const after = await run(demolitionStatements(RUBBLE_BOX), 100);
    expect(after.calls).toEqual(before.calls);
    expect(after.probe).toEqual(before.probe);
    // Non-vacuous: three structures in the box destroyed, one tick, then 100 + 100 frames of 50 ms (no mesh left standing to wait on).
    expect(before.calls.slice(0, 4)).toEqual(['destroy 0', 'destroy 1', 'destroy 2', 'step 1']);
    expect(before.calls.filter((c) => c === 'frame 1 50').length).toBe(200);
    expect(before.calls.length).toBe(204);
  });
});
