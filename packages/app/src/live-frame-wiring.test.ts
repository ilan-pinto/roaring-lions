/**
 * GH-3168: only the mission's running frame loop tells the renderer a frame is live. `main.ts` cannot be booted by a unit
 * test, so, like `posture-ui-wiring.test.ts`, this holds what the source says. What `live` DOES is tested in the renderer
 * (`ThreeRenderer.full-art-hold.test.ts`): a paint that is not live never leaves a building's picture half-sent, which is
 * what keeps a capture tool's photograph (the console's `step` and `paint`, the boot frame) what it was.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const main = readFileSync(join(__dirname, 'main.ts'), 'utf8');
const consoleStepSrc = readFileSync(join(__dirname, 'console-step.ts'), 'utf8');

/** Every `renderer.frame(...)` call in the source, with its arguments (one level of brackets inside; a bare mention in a comment has none). */
function frameCalls(src: string): string[] {
  return [...src.matchAll(/\brenderer\.frame\(((?:[^()]|\([^()]*\))*)\)/g)].map((m) => m[1]).filter((args) => args !== '');
}

describe('who tells the renderer a frame is live', () => {
  it('main.ts calls renderer.frame three times: the loop (live), the boot frame and the console\'s paint (not live)', () => {
    const calls = frameCalls(main);
    expect(calls).toHaveLength(3);
    const live = calls.filter((args) => /,\s*true$/.test(args));
    expect(live).toEqual(['alpha, lastFrameMs * (pose?.timeScale ?? 1), true']);
    expect(calls.filter((args) => !/,\s*true$/.test(args)).sort()).toEqual(['1, lastFrameMs', 'alpha, dtMs']);
  });

  it('the live call is inside the loop that re-arms itself, and the console\'s paint is the two-argument one', () => {
    // The loop's own frame call comes after its interpolation fraction is worked out; the boot frame comes before the loop exists.
    expect(main.indexOf('renderer.frame(1, lastFrameMs);')).toBeLessThan(main.indexOf('renderer.frame(alpha, lastFrameMs * (pose?.timeScale ?? 1), true);'));
    expect(main).toMatch(/const consoleSteps = consoleStep\(\{\s*stepFrames,\s*frame: \(alpha, dtMs\) => renderer\.frame\(alpha, dtMs\),/);
    // `console-step.ts` has no third argument to pass on: its deps' `frame` takes two.
    expect(consoleStepSrc).toMatch(/readonly frame: \(alpha: number, dtMs: number\) => void;/);
    expect(consoleStepSrc).not.toMatch(/deps\.frame\([^)]*,[^)]*,[^)]*\)/);
  });
});

/**
 * GH-3167: the renderer learns every tick what the camps are building. An empty list is news too: a cancelled order is one that is
 * gone from it, so the call must not sit behind a "something is on order" test. What it does with the list is
 * `ThreeRenderer.ordered-warm.test.ts`.
 */
describe('who tells the renderer what is being built', () => {
  it('main.ts hands over the whole production list, once, in the tick, guarded only by there being a mission', () => {
    expect(main.match(/setBuildOrders\(/g)).toHaveLength(1);
    expect(main).toMatch(/\n {4}if \(runtime\) three\.setBuildOrders\(runtime\.production\);\n {4}if \(sim\.tickCount % TICKS_PER_SECOND === 0\) \{/);
    expect(main).not.toMatch(/three\.warmUnitMesh\(/);
  });
});
