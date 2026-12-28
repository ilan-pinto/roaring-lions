// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installErrorRing, recentErrors, clearErrorsForTest } from './feedback/errors';
import { installErrorHandlers, type DescribedError } from './telemetry/errors';
import { errorStopCovers, missionStop, reportUncaught, type MissionStopDeps } from './mission-stop';
import { mountInterrupted } from './ui/boot-failure';

/** A stand-in for the frame loop: it re-arms first, as `main.ts`'s does, then runs its body through the stop. */
function rig(over: Partial<MissionStopDeps> = {}) {
  const calls: string[] = [];
  const reported: unknown[] = [];
  let armed = true;
  let speed = 1;
  let card: HTMLElement | null = null;
  const stop = missionStop({
    covers: true,
    report: (e) => { calls.push('report'); reported.push(e); },
    stopFrames: () => { calls.push('stopFrames'); armed = false; },
    holdPlay: () => { calls.push('holdPlay'); speed = 0; },
    showCard: () => { calls.push('showCard'); card = mountInterrupted(document.body, '/', () => {}, 'stopped'); },
    disposed: () => false,
    ...over,
  });
  let steps = 0;
  /** The frames a browser would give: one per pass while the loop is armed. */
  const frames = (n: number, body: (step: number) => void): void => {
    for (let k = 0; k < n && armed; k++) stop.run(() => body(++steps));
  };
  return { stop, calls, reported, frames, speed: () => speed, steps: () => steps, card: () => card };
}

describe('a mission that throws (GH-3313)', () => {
  it('a healthy frame is run and nothing else happens', () => {
    const r = rig();
    r.frames(5, () => {});
    expect(r.steps()).toBe(5);
    expect(r.calls).toEqual([]);
    expect(r.speed()).toBe(1);
    expect(r.stop.stopped).toBe(false);
  });

  it('a step that throws once ends in an alert card with reload and main menu, and the speed at 0', () => {
    document.body.replaceChildren();
    const r = rig();
    const boom = new Error('cannot spawn');
    r.frames(10, (step) => { if (step === 3) throw boom; });
    expect(r.steps()).toBe(3);
    expect(r.speed()).toBe(0);
    expect(r.stop.stopped).toBe(true);
    const alert = document.querySelector('.rl-boot-scrim [role="alert"]');
    expect(alert?.textContent).toContain('The mission stopped');
    expect(alert?.textContent).toContain('Your finished missions are safe.');
    expect(alert?.querySelector('button.rl-boot-error__reload')).not.toBeNull();
    expect(alert?.querySelector('a.rl-boot-error__home')?.getAttribute('href')).toBe('/');
    expect(r.reported).toEqual([boom]);
    expect(r.calls).toEqual(['report', 'stopFrames', 'holdPlay', 'showCard']);
  });

  it('runs no step and reports nothing again after the first throw, even from a caller that keeps calling', () => {
    document.body.replaceChildren();
    const r = rig();
    const body = vi.fn(() => { throw new Error('every time'); });
    // A caller other than the animation loop, which has been cancelled.
    for (let k = 0; k < 20; k++) r.stop.run(body);
    expect(body).toHaveBeenCalledTimes(1);
    expect(r.reported).toHaveLength(1);
    expect(document.querySelectorAll('.rl-boot-scrim')).toHaveLength(1);
  });

  it('a step of the stopping that itself throws does not strand the rest', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = rig({ holdPlay: () => { throw new Error('the HUD is broken too'); } });
    r.frames(1, () => { throw new Error('first'); });
    expect(r.calls).toEqual(['report', 'stopFrames', 'showCard']);
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });

  it('a battlefield already torn down gets no card, only the report and the loop off', () => {
    const r = rig({ disposed: () => true });
    r.frames(1, () => { throw new Error('during teardown'); });
    expect(r.calls).toEqual(['report', 'stopFrames']);
  });

  it('covers a mission or free play on this machine, and no match, spectated game or replay', () => {
    const local = { online: false, versus: false, watching: false };
    expect(errorStopCovers(local)).toBe(true);
    expect(errorStopCovers({ ...local, online: true })).toBe(false); // an online room, a match or a sandbox one
    expect(errorStopCovers({ ...local, versus: true })).toBe(false); // a match against the computer
    expect(errorStopCovers({ ...local, watching: true })).toBe(false); // a spectated game, a replay
  });

  it('where it does not apply, an error passes through as before: no leave, no card, and the loop carries on', () => {
    document.body.replaceChildren();
    const transport = { close: vi.fn() };
    const covers = errorStopCovers({ online: true, versus: true, watching: false });
    // Every part of stopping closes the room here, so any one of them running is a failure.
    const close = (): void => transport.close();
    const r = rig({ covers, report: close, stopFrames: close, holdPlay: close, showCard: close });
    const boom = new Error('in a room');
    for (let k = 0; k < 3; k++) expect(() => r.stop.run(() => { throw boom; })).toThrow(boom);
    expect(transport.close).not.toHaveBeenCalled();
    expect(r.stop.stopped).toBe(false);
    expect(document.querySelector('.rl-boot-scrim')).toBeNull();
  });

  it('the report reaches the error ring and telemetry once, through the window\'s own error event', () => {
    clearErrorsForTest();
    const target = new EventTarget();
    installErrorRing(target as unknown as Window);
    const sent: DescribedError[] = [];
    installErrorHandlers(target as never, (e) => sent.push(e));
    const win = {
      reportError: (e: unknown) => { target.dispatchEvent(new ErrorEvent('error', { error: e })); },
      setTimeout: () => { throw new Error('the fallback must not run'); },
    };
    reportUncaught(new TypeError('tile is blocked'), win);
    expect(recentErrors()).toHaveLength(1);
    expect(recentErrors()[0]).toContain('tile is blocked');
    expect(sent.map((e) => e.name)).toEqual(['TypeError']);
  });

  it('a browser with no reportError gets the error thrown on the next turn, to the same listeners', () => {
    const later: Array<() => void> = [];
    const boom = new Error('old browser');
    reportUncaught(boom, { setTimeout: (f: () => void) => { later.push(f); } });
    expect(later).toHaveLength(1);
    expect(() => later[0]!()).toThrow(boom);
  });
});

/** `main.ts` cannot be booted by a unit test, so, like `live-frame-wiring.test.ts`, this holds what the source says. */
describe('main.ts wiring (GH-3313)', () => {
  const main = readFileSync(join(__dirname, 'main.ts'), 'utf8');

  it('the frame loop re-arms first and runs its whole body through the stop', () => {
    expect(main).toMatch(/const loop = \(\): void => \{\s*rafId = requestAnimationFrame\(loop\);\s*missionError\.run\(frameBody\);\s*\};\s*const frameBody = \(\): void => \{/);
  });

  it('a room\'s transport is closed by the screen\'s disposer and by nothing on the error path', () => {
    // One close in the whole battlefield, the disposer's. A second one is a room left on an error.
    expect(main.match(/transport\.close\(\)/g)).toHaveLength(1);
    expect(main).toMatch(/onDispose\(\(\) => transport\.close\(\)\);/);
    const deps = /const missionError = missionStop\(\{([\s\S]*?)\n {2}\}\);/.exec(main)?.[1] ?? '';
    expect(deps).toMatch(/covers: errorStopCovers\(\{ online: !transport\.local, versus: versusRoom, watching \}\),/);
    expect(deps.replace(/covers:.*\n/, '')).not.toMatch(/\btransport\b|\broom\b/);
    // The hidden tab's frames are a room's own, so they are as they were.
    expect(main).toMatch(/\(\) => runRoomFrames\(performance\.now\(\), true\),/);
  });

  it('stopping holds the game at speed 0, and the disposer takes the card away', () => {
    const deps = /const missionError = missionStop\(\{([\s\S]*?)\n {2}\}\);/.exec(main)?.[1] ?? '';
    expect(deps).toMatch(/stopFrames: \(\) => cancelAnimationFrame\(rafId\),/);
    expect(deps).toMatch(/gameSpeed = 0;/);
    expect(deps).toMatch(/disposed: \(\) => disposed,/);
    expect(main).toMatch(/onDispose\(\(\) => \{\s*missionErrorCard\?\.remove\(\);\s*missionErrorCard = null;\s*\}\);/);
  });

  it('no pause menu and no second card over it', () => {
    expect(main).toMatch(/const pause = \(\): void => \{\s*if \(watching\) return;\s*\/\/[^\n]*\n\s*if \(missionError\.stopped\) return;/);
    expect(main).toMatch(/if \(disposed \|\| missionError\.stopped\) return;\s*console\.error\('\[lions\] the graphics context was lost mid-mission'\);/);
  });
});
