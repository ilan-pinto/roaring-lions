// @vitest-environment jsdom
// outcome-hold.ts (GH-1409): the shim that keeps the victory/defeat moment up until ui:shots has photographed it. These run the exact
// strings shoot.ts sends into the page, against jsdom's own window, and drive the REAL `outcomeMoment` from the app: the question is whether
// the moment ui:shots photographs is still on the page after its own hold has run out, not whether a wrapper parks a number.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OUTCOME_HOLD_MS, outcomeMoment } from '../../../packages/app/src/ui/outcome-moment';
import { ARM_OUTCOME_HOLD_SCRIPT, HELD_TIMER_MS, OUTCOME_HOLD_INIT_SCRIPT, RELEASE_OUTCOME_HOLD_SCRIPT } from './outcome-hold';

const run = (script: string): unknown => new Function('window', `return ${script}`)(window);
const present = (): boolean => document.querySelector('.rl-outcome') !== null;

beforeEach(() => {
  // Fake timers first, so the shim wraps the fake `setTimeout` and the hold's own 2600 ms can be stepped through.
  vi.useFakeTimers();
  delete (window as unknown as Record<string, unknown>).__uiShotsOutcomeHold;
  run(OUTCOME_HOLD_INIT_SCRIPT);
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('outcome-hold', () => {
  it('matches the app: the held delay is the moment hold itself', () => {
    expect(HELD_TIMER_MS).toBe(OUTCOME_HOLD_MS);
  });

  it('unarmed, the moment goes at its own hold, exactly as in the game', () => {
    outcomeMoment(document.body, { outcome: 'defeat', title: 'Mission failed' });
    vi.advanceTimersByTime(2599);
    expect(present()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(present()).toBe(false);
  });

  it('armed, the moment outlives its hold for as long as the photograph takes, and release takes it down', () => {
    expect(run(ARM_OUTCOME_HOLD_SCRIPT)).toBe(true);
    outcomeMoment(document.body, { outcome: 'victory', title: 'Mission accomplished' });
    // The slowest SwiftShader screenshot measured was 6.9 s; a minute is far past it.
    vi.advanceTimersByTime(60000);
    expect(present()).toBe(true);
    expect(run(RELEASE_OUTCOME_HOLD_SCRIPT)).toBe(1);
    expect(present()).toBe(false);
  });

  it('a skip click while held takes the parked timer off, so release runs nothing twice', () => {
    run(ARM_OUTCOME_HOLD_SCRIPT);
    const m = outcomeMoment(document.body, { outcome: 'defeat', title: 'Mission failed' });
    (m.el.querySelector('.rl-outcome__skip') as HTMLElement).click();
    expect(present()).toBe(false);
    expect(run(RELEASE_OUTCOME_HOLD_SCRIPT)).toBe(0);
  });

  it('holds that one delay only: any other timer runs on time while armed', () => {
    run(ARM_OUTCOME_HOLD_SCRIPT);
    const other = vi.fn();
    window.setTimeout(other, 2599);
    window.setTimeout(other, 2601);
    vi.advanceTimersByTime(2601);
    expect(other).toHaveBeenCalledTimes(2);
  });

  it('after release the next moment holds for its own 2600 ms again', () => {
    run(ARM_OUTCOME_HOLD_SCRIPT);
    run(RELEASE_OUTCOME_HOLD_SCRIPT);
    outcomeMoment(document.body, { outcome: 'victory', title: 'Mission accomplished' });
    vi.advanceTimersByTime(2600);
    expect(present()).toBe(false);
  });

  it('arming a document the init script never reached says so', () => {
    delete (window as unknown as Record<string, unknown>).__uiShotsOutcomeHold;
    expect(run(ARM_OUTCOME_HOLD_SCRIPT)).toBe(false);
    expect(run(RELEASE_OUTCOME_HOLD_SCRIPT)).toBe(0);
  });
});
