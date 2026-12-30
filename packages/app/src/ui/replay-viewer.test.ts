// @vitest-environment jsdom
// GH-2062: the replay viewer screen, in jsdom, over a stub battlefield that is still a REAL one where it matters: it builds the match's
// world, takes frames from the transport the screen hands it and runs them through `runFrames` and `matchTick` (the battlefield's own
// per-frame body), and reports its own tick and `sim.hash()` to the screen. So the digest line the player reads comes from a real replay
// of a real scripted match, and a replay of a log that lost an order says it differs.
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import en from '../i18n/en.json';
import { pseudo } from '../i18n/pseudo';
import { missingKeys, setCatalogue } from '../i18n/t';
import { runFrames, seatWorldFor } from '../net/frame-step';
import { buildMatchWorld, matchTick } from '../net/match-world';
import { parseReplay, serializeReplay, type ReplayDoc, type ReplayFile } from '../net/replay-file';
import { ReplayTransport } from '../net/replay-transport';
import { ECONOMY_TICKS, SCRIPT_BUILD, SCRIPT_TICKS, playEconomyMatch, playScriptedMatch } from '../net/replay-game.test-helper';
import { MISSION_ID, buildMissionWorld, missionTick, playScriptedMission } from '../net/mission-game.test-helper';
import { isMissionReplay, parseAnyReplay, type MissionReplayFile } from '../net/replay-file';
import type { MissionReplayRun } from '../net/mission-replay';
import type { SpectatorHandle } from '../net/spectator';
import { VIEWER_SPEEDS, viewerDigestText, viewerErrorKey, showReplayViewer, type ReplayViewerDeps, type ViewerSpectate } from './replay-viewer';

afterEach(() => { setCatalogue('en', en); document.body.replaceChildren(); });

const match = playScriptedMatch();
const textOf = serializeReplay(match.file);
/** The same match with one real order missing from its log: a replay of it must NOT end in the match's state. */
const lossy = ((): ReplayFile => {
  const f = parseReplay(textOf, { build: SCRIPT_BUILD });
  f.frames = f.frames.filter((fr) => fr.t !== 120);
  return f;
})();

interface Rig {
  host: HTMLElement; deps: ReplayViewerDeps; clock: { ms: number }; disposed: number; backs: number; saved: { name: string; text: string }[];
  boots: { stage: HTMLElement; signal: AbortSignal; spectate: ViewerSpectate; map: string }[];
  /** GH-2104: what `bootMission` was handed, in order. */
  missionBoots: { stage: HTMLElement; signal: AbortSignal; run: MissionReplayRun }[];
  timers: (() => void)[]; /** The handles `clearInterval` was given, in order. */ cleared: unknown[]; setViewer: Mock<(v: 0 | 1 | 'all') => void>;
  /** The battlefield's loop: `ms` of wall time, then the frames the transport has released, run by the real per-frame body. */
  pump(ms: number): number;
  tick(): number;
  landBoot(): void;
}
function rig(o: { held?: ReplayDoc | null; picked?: (string | null | Error)[]; manualBoot?: boolean; failBoot?: boolean } = {}): Rig {
  const held = o.held === undefined ? match.file : o.held;
  const picks = [...(o.picked ?? [])];
  const r = { disposed: 0, backs: 0, saved: [], boots: [], missionBoots: [], timers: [], cleared: [], clock: { ms: 1000 }, setViewer: vi.fn<(v: 0 | 1 | 'all') => void>() } as unknown as Rig;
  r.host = document.createElement('div');
  document.body.appendChild(r.host);
  let world: { sim: { tickCount: number } } | null = null;
  let step: Parameters<typeof runFrames>[0] | null = null;
  let landIt: () => void = () => {};
  r.landBoot = () => landIt();
  r.pump = (ms) => {
    r.clock.ms += ms;
    if (step === null) return 0;
    return runFrames(step, 4).ran;
  };
  r.tick = () => world?.sim.tickCount ?? 0;
  r.deps = {
    build: SCRIPT_BUILD,
    held: () => held,
    // The battlefield's own mission boot, headless: the world the run's inputs build, the frames the screen's transport releases.
    bootMission: async (stage, signal, run) => {
      r.missionBoots.push({ stage, signal, run });
      if (o.failBoot === true) throw new Error('no battlefield');
      const w = buildMissionWorld({ missionId: run.missionId, seed: run.seed, inputs: run.inputs });
      world = w;
      step = { transport: run.transport, sim: w.sim, seatWorld: seatWorldFor(null, w.sim), config: null, runTick: () => { missionTick(w); } };
      run.hooks.onReady({ read: () => ({ tick: w.sim.tickCount }), digest: () => ({ tick: w.sim.tickCount, hash: w.sim.hash(), economy: w.runtime.economyHash() }) });
      const dispose = (): void => { r.disposed++; };
      return o.manualBoot === true ? new Promise((res) => { landIt = () => res(dispose); }) : dispose;
    },
    boot: async (stage, signal, spectate, map) => {
      r.boots.push({ stage, signal, spectate, map });
      if (o.failBoot === true) throw new Error('no battlefield');
      const connected = await spectate.connect(signal);
      const config = connected.config;
      if (config === null) throw new Error('a replay has a config');
      const w = buildMatchWorld(config);
      world = w;
      step = { transport: connected.transport, sim: w.sim, seatWorld: seatWorldFor(config, w.sim), config: null, runTick: () => { matchTick(w); } };
      const handle: SpectatorHandle = {
        setViewer: r.setViewer,
        read: () => ({ config, tick: w.sim.tickCount, behind: 0, score: [] as never, over: w.sim.tickCount >= spectate.capTicks }),
        // As main.ts hands it: the room's economy word only when the room has a runtime (GH-2316).
        digest: () => ({ tick: w.sim.tickCount, hash: w.sim.hash(), ...(w.runtime === null ? {} : { economy: w.runtime.economyHash() }) }),
      };
      spectate.hooks.onReady(handle);
      const dispose = (): void => { r.disposed++; };
      return o.manualBoot === true ? new Promise((res) => { landIt = () => res(dispose); }) : dispose;
    },
    back: () => { r.backs++; },
    pickFile: async () => {
      const next = picks.length > 0 ? picks.shift() ?? null : null;
      if (next instanceof Error) throw next;
      return next;
    },
    save: (name, text) => { r.saved.push({ name, text }); },
    now: () => r.clock.ms,
    setInterval: (fn) => { r.timers.push(fn); return r.timers.length; },
    clearInterval: (h) => { r.cleared.push(h); },
  };
  return r;
}
const settle = async (): Promise<void> => { for (let i = 0; i < 10; i++) await new Promise((res) => setTimeout(res, 0)); };
const bar = (): HTMLElement | null => document.body.querySelector('.rl-replay-bar');
const q = <T extends HTMLElement>(sel: string): T => {
  const el = bar()?.querySelector<T>(sel);
  if (el === null || el === undefined) throw new Error(`no ${sel} in the bar`);
  return el;
};
const paint = (r: Rig): void => r.timers.forEach((f) => f());
/** Runs the replay to its last frame at the speed asked, in 16 ms animation frames; returns the animation frames it took. */
function runOut(r: Rig, max = 5000, ticks = SCRIPT_TICKS): number {
  let frames = 0;
  while (r.tick() < ticks && frames < max) { r.pump(16); frames++; }
  paint(r);
  return frames;
}
function chrome(root: ParentNode): string[] {
  const out: string[] = [];
  for (const el of [...root.querySelectorAll<HTMLElement>('*')]) {
    for (const a of ['aria-label', 'title', 'placeholder']) { const v = el.getAttribute(a); if (v) out.push(v); }
    if (el.hidden || el.closest('[hidden]')) continue;
    for (const n of el.childNodes) if (n.nodeType === 3 && (n.textContent ?? '').trim() !== '') out.push((n.textContent ?? '').trim());
  }
  return out;
}

describe('a replay held by the app plays at once', () => {
  it('boots the spectator battlefield once, on the match\'s map, with the recorded frames and config, stopping where the match did', async () => {
    const r = rig();
    showReplayViewer(r.host, r.deps);
    await settle();
    expect(r.boots).toHaveLength(1);
    const b = r.boots[0];
    expect(b.map).toBe(match.config.map);
    expect(b.stage.classList.contains('rl-replay-stage')).toBe(true);
    expect(b.spectate.capTicks).toBe(SCRIPT_TICKS);
    const conn = await b.spectate.connect(b.signal);
    expect(conn.transport).toBeInstanceOf(ReplayTransport);
    expect((conn.transport as ReplayTransport).total).toBe(SCRIPT_TICKS);
    // No input path: a command queued on the transport goes nowhere and the recorded frames are untouched.
    const tr = conn.transport as ReplayTransport;
    tr.queueCommand({ kind: 'halt', ids: [1] });
    r.clock.ms += 50 * 5;
    const first = tr.take(100);
    expect(first.map((f) => f.tick)).toEqual([0, 1, 2, 3, 4]);
    expect(first.every((f) => f.cmds.length === 0)).toBe(true);
    r.clock.ms += 50;
    const sixth = tr.take(100);
    expect(sixth.map((f) => f.tick)).toEqual([5]);
    expect(sixth[0].cmds).toEqual(match.file.frames[0].c);
    // The bar says whose match it is, and it is a group with a name.
    expect(bar()?.getAttribute('aria-label')).toBe('Replay controls');
    expect(bar()?.textContent).toContain('Seat 1 (KDF) vs Seat 2 (KDF)');
    expect(bar()?.textContent).toContain('Free camera: pan and zoom as in a match. Orders are not accepted.');
  });

  it('offers 0.5x, 1x, 2x and 4x and a pause; they change the transport, and the page reads out where the replay is', async () => {
    expect(VIEWER_SPEEDS).toEqual([0.5, 1, 2, 4]);
    const r = rig();
    showReplayViewer(r.host, r.deps);
    await settle();
    const tr = (await r.boots[0].spectate.connect(r.boots[0].signal)).transport as ReplayTransport;
    const speedBtns = [...(bar()?.querySelectorAll<HTMLButtonElement>('.rl-replay-bar__speeds button') ?? [])];
    expect(speedBtns.map((b) => b.textContent)).toEqual(['0.5x', '1x', '2x', '4x']);
    expect(speedBtns.map((b) => b.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false', 'false']);
    speedBtns[3].click();
    expect(tr.speed).toBe(4);
    expect(speedBtns.map((b) => b.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false', 'true']);
    speedBtns[0].click();
    expect(tr.speed).toBe(0.5);
    const pause = q<HTMLButtonElement>('.rl-replay-bar__pause');
    expect(pause.textContent).toBe('Pause');
    pause.click();
    expect(tr.paused).toBe(true);
    expect(pause.textContent).toBe('Play');
    expect(pause.getAttribute('aria-pressed')).toBe('true');
    pause.click();
    expect(tr.paused).toBe(false);
    expect(q('.rl-replay-bar__clock').textContent).toBe('0:00 of 0:25');
  });

  it('pause stops the sim and play carries on from the same tick; speed is steps per frame, never a different step', async () => {
    const r = rig();
    showReplayViewer(r.host, r.deps);
    await settle();
    const pause = q<HTMLButtonElement>('.rl-replay-bar__pause');
    for (let i = 0; i < 20; i++) r.pump(50);
    const at = r.tick();
    expect(at).toBe(20);
    pause.click();
    for (let i = 0; i < 20; i++) r.pump(50);
    expect(r.tick()).toBe(at);                                  // a second of wall time, no tick
    pause.click();
    for (let i = 0; i < 20; i++) r.pump(50);
    expect(r.tick()).toBe(at + 20);
    // 4x runs four ticks where 1x ran one in the same wall time, 0.5x half of one.
    const speedBtns = [...(bar()?.querySelectorAll<HTMLButtonElement>('.rl-replay-bar__speeds button') ?? [])];
    speedBtns[3].click();
    const from4 = r.tick();
    for (let i = 0; i < 10; i++) r.pump(50);
    expect(r.tick() - from4).toBe(40);
    speedBtns[0].click();
    const from05 = r.tick();
    for (let i = 0; i < 20; i++) r.pump(50);
    expect(r.tick() - from05).toBe(10);
    paint(r);
    expect(q<HTMLProgressElement>('.rl-replay-bar__line').value).toBe(r.tick());
  });

  it('at the end it reads its own state against the match\'s: the same final hash says so, and the verdict shows', async () => {
    const r = rig();
    showReplayViewer(r.host, r.deps);
    await settle();
    q<HTMLButtonElement>('.rl-replay-bar__speeds [data-speed="4"]').click();
    const frames = runOut(r);
    expect(r.tick()).toBe(SCRIPT_TICKS);
    // 500 ticks at 4x in 16 ms frames: not one frame per tick.
    expect(frames).toBeLessThan(SCRIPT_TICKS);
    r.boots[0].spectate.hooks.onEnd('cap');
    const d = q('.rl-replay-bar__digest');
    expect(d.hidden).toBe(false);
    expect(d.textContent).toBe('The replay ended in the same state as the match');
    expect(d.classList.contains('rl-good')).toBe(true);
    expect(q('.rl-replay-bar__verdict').textContent).toBe('Seat 1 (KDF) won');
  });

  it('a replay of a log that lost an order says it differs, with both end states (falsification)', async () => {
    const r = rig({ held: lossy });
    showReplayViewer(r.host, r.deps);
    await settle();
    q<HTMLButtonElement>('.rl-replay-bar__speeds [data-speed="4"]').click();
    runOut(r);
    r.boots[0].spectate.hooks.onEnd('cap');
    const d = q('.rl-replay-bar__digest');
    expect(d.classList.contains('rl-bad')).toBe(true);
    expect(d.classList.contains('rl-good')).toBe(false);
    // The live match's own hash (the recorded one) is in the line, and the replay's is not the same number.
    const recorded = (match.live.hash >>> 0).toString(16).padStart(8, '0');
    expect(d.textContent).toMatch(/^The replay differs from the match: it ended at 0:25 with check code [0-9a-f]{8}, the match at 0:25 with [0-9a-f]{8}$/);
    expect(d.textContent).toContain(`the match at 0:25 with ${recorded}`);
    expect(d.textContent).not.toContain(`check code ${recorded}`);
  });

  it('the pure digest line: same needs the tick AND the hash', () => {
    expect(viewerDigestText({ tick: 10, hash: 3 }, { tick: 10, hash: 3 }).same).toBe(true);
    expect(viewerDigestText({ tick: 10, hash: 3 }, { tick: 10, hash: 4 }).same).toBe(false);
    expect(viewerDigestText({ tick: 9, hash: 3 }, { tick: 10, hash: 3 }).same).toBe(false);
  });

  it('the pure digest line (GH-2316): an economy word that differs is a different replay, read only when BOTH ends have one', () => {
    // The codes fold the word in where both ends carry one, so the two codes differ (literals: 3 ^ imul(7, 0x9e3779b1), and 8).
    const differs = 'The replay differs from the match: it ended at 0:00 with check code 538453d4, the match at 0:00 with f1bbcd8b';
    // Same tick, same sim hash, the purse alone moved: different, in the existing words.
    expect(viewerDigestText({ tick: 10, hash: 3, economy: 7 }, { tick: 10, hash: 3, economy: 8 })).toEqual({ same: false, text: differs });
    expect(viewerDigestText({ tick: 10, hash: 3, economy: 7 }, { tick: 10, hash: 3, economy: 8 }, true).same).toBe(false);
    expect(viewerDigestText({ tick: 10, hash: 3, economy: 7 }, { tick: 10, hash: 3, economy: 7 })).toEqual({ same: true, text: 'The replay ended in the same state as the match' });
    // One end without a word (an old file, a mirror room, a battlefield with no runtime): read exactly as before.
    expect(viewerDigestText({ tick: 10, hash: 3, economy: 7 }, { tick: 10, hash: 3 }).same).toBe(true);
    expect(viewerDigestText({ tick: 10, hash: 3 }, { tick: 10, hash: 3, economy: 8 }).same).toBe(true);
    expect(viewerDigestText({ tick: 10, hash: 3, economy: 7 }, { tick: 10, hash: 4 }).same).toBe(false);
  });

  it('a view choice reaches the renderer through the handle, by the seat\'s side; the camera is the battlefield\'s own', async () => {
    const r = rig();
    showReplayViewer(r.host, r.deps);
    await settle();
    const views = [...(bar()?.querySelectorAll<HTMLButtonElement>('.rl-replay-bar__views button') ?? [])];
    expect(views.map((v) => [v.dataset.view, v.getAttribute('aria-checked')])).toEqual([['all', 'true'], ['a', 'false'], ['b', 'false']]);
    expect(views.map((v) => v.textContent)).toEqual(['Both sides', "Seat 1 (KDF)'s view", "Seat 2 (KDF)'s view"]);
    views[2].click();
    expect(r.setViewer).toHaveBeenCalledWith(match.config.seats[1].side);
    views[0].click();
    expect(r.setViewer).toHaveBeenLastCalledWith('all');
  });

  it('save hands the player the held replay as a file the parser reads back', async () => {
    const r = rig();
    showReplayViewer(r.host, r.deps);
    await settle();
    q<HTMLButtonElement>('[data-act="save"]').click();
    expect(r.saved).toHaveLength(1);
    expect(r.saved[0].name).toBe(`${match.config.map}-${SCRIPT_TICKS}.replay.jsonl`);
    expect(parseReplay(r.saved[0].text, { build: SCRIPT_BUILD })).toEqual(match.file);
  });

  it('every string the page draws goes through t(): under the pseudo-locale nothing is plain, and no key is missing', async () => {
    setCatalogue('pseudo', en, pseudo);
    const base = missingKeys().length;
    const r = rig();
    showReplayViewer(r.host, r.deps);
    await settle();
    r.boots[0].spectate.hooks.onEnd('cap');
    const words = chrome(document.body);
    expect(words.length).toBeGreaterThan(10);
    // Every word on the page, the factions and the numbers included, came out of the catalogue: none is plain.
    for (const w of words) expect(w.startsWith('⟦') && w.endsWith('⟧'), `unbracketed: ${w}`).toBe(true);
    expect(missingKeys().length).toBe(base);
  });
});

describe('with nothing held it asks for a file', () => {
  it('says so, offers Open and Leave, and boots nothing', async () => {
    const r = rig({ held: null });
    showReplayViewer(r.host, r.deps);
    await settle();
    expect(r.boots).toHaveLength(0);
    expect(bar()).toBeNull();
    expect(r.host.textContent).toContain('No replay is held. Watch one from the end of a versus match, or open a replay file.');
    (r.host.querySelector('[data-act="back"]') as HTMLButtonElement).click();
    expect(r.backs).toBe(1);
  });

  it('a recording file the player opens plays, and reaches the match\'s final hash', async () => {
    const r = rig({ held: null, picked: [textOf] });
    showReplayViewer(r.host, r.deps);
    (r.host.querySelector('[data-act="open"]') as HTMLButtonElement).click();
    await settle();
    expect(r.boots).toHaveLength(1);
    expect(r.host.querySelector('.rl-replay-notice')).toBeNull();
    q<HTMLButtonElement>('.rl-replay-bar__speeds [data-speed="4"]').click();
    runOut(r);
    r.boots[0].spectate.hooks.onEnd('cap');
    expect(q('.rl-replay-bar__digest').textContent).toBe('The replay ended in the same state as the match');
  });

  it('refuses a file from another build, naming both; a file that is not a recording; an unfinished one; and boots nothing for any', async () => {
    const other = textOf.replace(`"build":"${SCRIPT_BUILD}"`, '"build":"9.9.9+older"');
    expect(other).not.toBe(textOf);
    const unfinished = textOf.split('\n').slice(0, -2).join('\n') + '\n';
    for (const [text, words] of [
      [other, `This replay was recorded on build 9.9.9+older and this is build ${SCRIPT_BUILD}, so it is not played.`],
      ['not a recording', 'That replay file could not be read'],
      ['', 'That replay file could not be read'],
      [unfinished, 'That replay is unfinished'],
    ] as const) {
      document.body.replaceChildren();
      const r = rig({ held: null, picked: [text] });
      showReplayViewer(r.host, r.deps);
      (r.host.querySelector('[data-act="open"]') as HTMLButtonElement).click();
      await settle();
      expect(r.boots, words).toHaveLength(0);
      expect(r.host.textContent, words).toContain(words);
      expect(r.host.querySelector('.rl-replay-notice__message')?.classList.contains('rl-bad')).toBe(true);
    }
  });

  it('a cancelled picker changes nothing', async () => {
    const r = rig({ held: null, picked: [null] });
    showReplayViewer(r.host, r.deps);
    (r.host.querySelector('[data-act="open"]') as HTMLButtonElement).click();
    await settle();
    expect(r.boots).toHaveLength(0);
    expect(r.host.textContent).toContain('No replay is held');
  });

  it('GH-2491: a cancelled picker leaves Open working: a second click asks the picker again', async () => {
    const r = rig({ held: null, picked: [null, null] });
    let asked = 0;
    const pickFile = r.deps.pickFile;
    showReplayViewer(r.host, { ...r.deps, pickFile: () => (asked++, pickFile()) });
    const open = r.host.querySelector('[data-act="open"]') as HTMLButtonElement;
    open.click();
    await settle();
    open.click();
    await settle();
    expect(asked).toBe(2);
    expect(r.boots).toHaveLength(0);
    expect(r.host.textContent).toContain('No replay is held');
  });

  it('a file that cannot be read says so and leaves Open working: the next pick plays (it used to leave Open dead)', async () => {
    const r = rig({ held: null, picked: [new Error('read failed'), textOf] });
    showReplayViewer(r.host, r.deps);
    const open = r.host.querySelector('[data-act="open"]') as HTMLButtonElement;
    open.click();
    await settle();
    expect(r.host.textContent).toContain('That replay file could not be read');
    expect(r.boots).toHaveLength(0);
    open.click();
    await settle();
    expect(r.boots).toHaveLength(1);
  });

  it('a file over the cap (the picker\'s RangeError) says it is too large, boots nothing, and leaves Open working', async () => {
    const r = rig({ held: null, picked: [new RangeError('too big'), textOf] });
    showReplayViewer(r.host, r.deps);
    const open = r.host.querySelector('[data-act="open"]') as HTMLButtonElement;
    open.click();
    await settle();
    expect(r.host.textContent).toContain('That replay file is too large to open');
    expect(r.host.querySelector('.rl-replay-notice__message')?.classList.contains('rl-bad')).toBe(true);
    expect(r.boots).toHaveLength(0);
    open.click();
    await settle();
    expect(r.boots).toHaveLength(1);
  });

  it('the error keys', () => {
    expect(viewerErrorKey('too_big')).toBe('replay.err.big');
    expect(viewerErrorKey('build_mismatch')).toBe('replay.err.build');
    expect(viewerErrorKey('incomplete')).toBe('replay.err.incomplete');
    expect(viewerErrorKey('bad_file')).toBe('replay.err.bad');
  });
});

describe('the disposer contract', () => {
  it('leaving aborts the boot, disposes the battlefield once, closes the transport, removes the bar and the stage and empties the host', async () => {
    const r = rig();
    const dispose = showReplayViewer(r.host, r.deps);
    await settle();
    const tr = (await r.boots[0].spectate.connect(r.boots[0].signal)).transport as ReplayTransport;
    expect(bar()).not.toBeNull();
    dispose();
    dispose();
    expect(r.disposed).toBe(1);
    expect(r.boots[0].signal.aborted).toBe(true);
    expect(bar()).toBeNull();
    expect(r.host.childElementCount).toBe(0);
    expect(tr.status()).toEqual({ kind: 'closed', reason: 'left' });
    // Nothing the bar held still answers.
    r.timers.forEach((f) => f());
    expect(bar()).toBeNull();
  });

  it('a boot that lands after the page is gone is disposed the moment it lands', async () => {
    const r = rig({ manualBoot: true });
    const dispose = showReplayViewer(r.host, r.deps);
    await settle();
    dispose();
    expect(r.disposed).toBe(0);
    r.landBoot();
    await settle();
    expect(r.disposed).toBe(1);
  });

  it('a battlefield that cannot be shown puts the notice back with the reason, and takes the bar down', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = rig({ failBoot: true });
    showReplayViewer(r.host, r.deps);
    await settle();
    warn.mockRestore();
    expect(bar()).toBeNull();
    expect(r.host.textContent).toContain('The battlefield could not be shown');
    expect(r.host.querySelector('.rl-replay-stage')).toBeNull();
  });

  // GH-2104 follow-up: the bar's own timer (`read`, every 250 ms) outlived a battlefield that could not boot, painting a bar nobody sees
  // and reading a handle that never came. The timer it set is the timer it stops, and a later tick of it does nothing.
  it('a battlefield that cannot be shown stops the bar\'s timer, the one it started, and a late tick paints nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = rig({ failBoot: true });
    showReplayViewer(r.host, r.deps);
    await settle();
    warn.mockRestore();
    expect(r.timers).toHaveLength(1);
    expect(r.cleared).toEqual([1]);                                  // `rig` hands out 1 for the first timer
    const before = r.host.innerHTML;
    r.timers.forEach((f) => f());
    expect(r.host.innerHTML).toBe(before);
    expect(bar()).toBeNull();
  });

  it('the notice\'s Open still works after a battlefield failed, with a fresh timer and the old one not started again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = rig({ failBoot: true, picked: [serializeReplay(match.file)] });
    showReplayViewer(r.host, r.deps);
    await settle();
    r.host.querySelector<HTMLButtonElement>('[data-act="open"]')?.click();
    await settle();
    warn.mockRestore();
    expect(r.timers).toHaveLength(2);
    expect(r.cleared).toEqual([1, 2]);
    expect(bar()).toBeNull();
  });

  it('the Leave button asks the screen to go back, once', async () => {
    const r = rig();
    showReplayViewer(r.host, r.deps);
    await settle();
    q<HTMLButtonElement>('[data-act="leave"]').click();
    expect(r.backs).toBe(1);
  });
});

// --- GH-2104: a finished single-player mission, in the same viewer ---------------------------------------------------------------
// The stub battlefield is `buildMissionWorld` (the boot's own world, from the inputs the screen hands it) and the frames the screen's
// transport releases, run by `runFrames` and `missionTick`: the digest the player reads comes from a real replay of a real scripted mission.
describe('a replayed mission', () => {
  const sp = playScriptedMission();
  const spText = serializeReplay(sp.file);
  const lossyMission = ((): MissionReplayFile => {
    const f = parseAnyReplay(spText, { build: SCRIPT_BUILD }) as MissionReplayFile;
    f.frames = f.frames.filter((fr) => fr.t !== 60);
    return f;
  })();
  const NAME = 'Foothold, as the player reads it';
  const missionRig = (o: Parameters<typeof rig>[0] = {}): Rig => {
    const r = rig({ held: sp.file, ...o });
    r.deps.missionName = (id) => (id === MISSION_ID ? NAME : null);
    return r;
  };
  const runMission = (r: Rig): void => {
    q<HTMLButtonElement>('.rl-replay-bar__speeds [data-speed="4"]').click();
    for (let frames = 0; r.tick() < sp.live.tick && frames < 20_000; frames++) r.pump(16);
    paint(r);
    r.missionBoots[0].run.hooks.onEnd();
  };

  it('boots the mission battlefield, not the match one, from what the FILE says: its seed, its descriptor, its frames, its length', async () => {
    const r = missionRig();
    showReplayViewer(r.host, r.deps);
    await settle();
    expect(r.boots).toHaveLength(0);
    expect(r.missionBoots).toHaveLength(1);
    const { stage, run } = r.missionBoots[0];
    expect(stage.classList.contains('rl-replay-stage')).toBe(true);
    expect(run.missionId).toBe(MISSION_ID);
    expect(run.seed).toBe(sp.file.header.mission.seed);
    expect(run.capTicks).toBe(sp.live.tick);
    expect(run.inputs).toEqual({ ledger: {}, boughtUnits: new Set(), ownedTiers: {}, ownedPicks: {}, deploy: null, amendments: [], officer: null });
    expect(run.transport).toBeInstanceOf(ReplayTransport);
    expect((run.transport as ReplayTransport).total).toBe(sp.live.tick);
    // The watcher's HUD and a sink that drops every order: a command queued on the transport goes nowhere.
    expect(run.shown.has('dock')).toBe(false);
    expect(run.sink.queueCommand({ kind: 'halt', ids: [1] })).toBeUndefined();
    // The bar names the mission, has no seats to look through, and says the camera is free.
    expect(bar()?.textContent).toContain(NAME);
    expect(bar()?.querySelector('.rl-replay-bar__views')).toBeNull();
    expect(bar()?.textContent).toContain('Free camera: pan and zoom as in a match. Orders are not accepted.');
  });

  it('at the end it reads its own state against the mission\'s: the same final hash says so, and the verdict shows', async () => {
    const r = missionRig();
    showReplayViewer(r.host, r.deps);
    await settle();
    runMission(r);
    expect(r.tick()).toBe(sp.live.tick);
    const d = q('.rl-replay-bar__digest');
    expect(d.hidden).toBe(false);
    expect(d.textContent).toBe('The replay ended in the same state as the mission');
    expect(d.classList.contains('rl-good')).toBe(true);
    expect(q('.rl-replay-bar__verdict').textContent).toBe('Mission accomplished');
  });

  it('a replay of a log that lost an order says it differs, with both end states (falsification)', async () => {
    const r = missionRig({ held: lossyMission });
    showReplayViewer(r.host, r.deps);
    await settle();
    runMission(r);
    const d = q('.rl-replay-bar__digest');
    expect(d.classList.contains('rl-bad')).toBe(true);
    expect(d.classList.contains('rl-good')).toBe(false);
    // Both ends carry an economy word, so the shown code folds it in (GH-2316): the sim hash XOR the word times 0x9e3779b1, mod 2^32.
    const recorded = ((sp.live.hash ^ Math.imul(sp.economy, 0x9e3779b1)) >>> 0).toString(16).padStart(8, '0');
    expect(d.textContent).toMatch(/^The replay differs from the mission: it ended at \d+:\d\d with check code [0-9a-f]{8}, the mission at \d+:\d\d with [0-9a-f]{8}$/);
    expect(d.textContent).toContain(`the mission at ${d.textContent?.match(/the mission at (\d+:\d\d)/)?.[1]} with ${recorded}`);
    expect(d.textContent).not.toContain(`check code ${recorded}`);
  });

  it('builds the mission from the descriptor in the FILE, never from this machine: an altered descriptor is another mission, and says so', async () => {
    const altered = parseAnyReplay(spText, { build: SCRIPT_BUILD }) as MissionReplayFile;
    altered.header.mission.start.tiers = { inf_squad: { armour: 3 } };
    const r = missionRig({ held: altered });
    showReplayViewer(r.host, r.deps);
    await settle();
    expect(r.missionBoots[0].run.inputs.ownedTiers).toEqual({ inf_squad: { armour: 3 } });
    runMission(r);
    expect(q('.rl-replay-bar__digest').classList.contains('rl-bad')).toBe(true);
  });

  it('save writes the mission file, and the file the player opens plays and reaches the same hash', async () => {
    const r = missionRig();
    const leave = showReplayViewer(r.host, r.deps);
    await settle();
    q<HTMLButtonElement>('[data-act="save"]').click();
    leave();
    expect(r.saved).toHaveLength(1);
    expect(r.saved[0].name).toBe(`${MISSION_ID}-${sp.live.tick}.replay.jsonl`);
    const back = parseAnyReplay(r.saved[0].text, { build: SCRIPT_BUILD });
    expect(isMissionReplay(back)).toBe(true);
    expect(back).toEqual(sp.file);
    expect(JSON.parse(r.saved[0].text.split('\n')[0])).toMatchObject({ kind: 'header', v: 3, mission: { id: MISSION_ID, start: sp.file.header.mission.start } });

    const o = missionRig({ held: null, picked: [r.saved[0].text] });
    showReplayViewer(o.host, o.deps);
    (o.host.querySelector('[data-act="open"]') as HTMLButtonElement).click();
    await settle();
    expect(o.missionBoots).toHaveLength(1);
    expect(o.host.querySelector('.rl-replay-notice')).toBeNull();
    runMission(o);
    expect(q('.rl-replay-bar__digest').textContent).toBe('The replay ended in the same state as the mission');
  });

  it('refuses a mission file from another build, an unfinished one and one whose descriptor is not a start, and boots nothing for any', async () => {
    const lines = spText.trimEnd().split('\n');
    const header = JSON.parse(lines[0]) as { mission: { start: unknown } };
    const noStart = [JSON.stringify({ ...header, mission: { ...header.mission, start: { nothing: 1 } } }), ...lines.slice(1)].join('\n');
    const r = missionRig({ held: null, picked: [spText.replace(SCRIPT_BUILD, '0.0.0+other'), lines.slice(0, -1).join('\n'), noStart] });
    showReplayViewer(r.host, r.deps);
    const open = r.host.querySelector('[data-act="open"]') as HTMLButtonElement;
    const said = async (): Promise<string> => { open.click(); await settle(); return r.host.querySelector('.rl-replay-notice__message')?.textContent ?? ''; };
    expect(await said()).toBe(`This replay was recorded on build 0.0.0+other and this is build ${SCRIPT_BUILD}, so it is not played.`);
    expect(await said()).toBe('That replay is unfinished');
    expect(await said()).toBe('That replay file could not be read');
    expect(r.boots).toHaveLength(0);
    expect(r.missionBoots).toHaveLength(0);
    expect(bar()).toBeNull();
  });

  it('every string the page draws goes through t(): under the pseudo-locale nothing is plain, and no key is missing', async () => {
    setCatalogue('pseudo', en, pseudo);
    const base = missingKeys().length;
    const r = missionRig();
    showReplayViewer(r.host, r.deps);
    await settle();
    runMission(r);
    const words = chrome(document.body);
    expect(words.length).toBeGreaterThan(10);
    for (const w of words) expect(w.startsWith('⟦') && w.endsWith('⟧'), `unbracketed: ${w}`).toBe(true);
    expect(missingKeys().length).toBe(base);
  });

  it('leaving aborts the boot, disposes the battlefield once and leaves nothing on the page; a boot that lands late is disposed the moment it lands', async () => {
    const r = missionRig();
    const dispose = showReplayViewer(r.host, r.deps);
    await settle();
    const tr = r.missionBoots[0].run.transport as ReplayTransport;
    dispose(); dispose();
    expect(r.disposed).toBe(1);
    expect(r.missionBoots[0].signal.aborted).toBe(true);
    expect(tr.status()).toEqual({ kind: 'closed', reason: 'left' });
    expect(bar()).toBeNull();
    expect(r.host.childElementCount).toBe(0);
    expect(document.body.childElementCount).toBe(1);      // the rig's host and nothing else

    const late = missionRig({ manualBoot: true });
    const leave = showReplayViewer(late.host, late.deps);
    await settle();
    leave();
    expect(late.disposed).toBe(0);
    late.landBoot();
    await settle();
    expect(late.disposed).toBe(1);
  });

  it('a battlefield that reported ready and then failed is not read again by the bar, by its timer or by its own hooks', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = missionRig();
    const read = vi.fn(() => ({ tick: 7 }));
    r.deps.bootMission = async (_stage, _signal, run) => {
      run.hooks.onReady({ read, digest: () => ({ tick: 7, hash: 1 }) });
      throw new Error('lost the context');
    };
    showReplayViewer(r.host, r.deps);
    await settle();
    warn.mockRestore();
    const afterBoot = read.mock.calls.length;
    r.timers.forEach((f) => f());
    expect(read.mock.calls.length).toBe(afterBoot);
    expect(bar()).toBeNull();
  });

  it('a battlefield that cannot be shown puts the notice back with the reason', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = missionRig({ failBoot: true });
    showReplayViewer(r.host, r.deps);
    await settle();
    warn.mockRestore();
    expect(bar()).toBeNull();
    expect(r.host.textContent).toContain('The battlefield could not be shown');
  });
});

// GH-2521: on the router's stale path (a mount that resolves after a newer navigation won is disposed at once), the
// stage already holds the winner's screen. The disposer used to end in host.replaceChildren(), which wiped the winner
// too. It now removes only what the viewer put there: the notice, the battlefield's stage and the bar on the body.
describe('the disposer removes only its own nodes (GH-2521)', () => {
  const sibling = (host: HTMLElement): HTMLElement => {
    const el = document.createElement('section');
    el.dataset.screen = 'winner';
    host.appendChild(el);
    return el;
  };

  it('the notice (nothing held): the winner stays, the notice goes', async () => {
    const r = rig({ held: null });
    const winner = sibling(r.host);
    const dispose = showReplayViewer(r.host, r.deps);
    await settle();
    expect(r.host.querySelector('.rl-replay-notice')).not.toBeNull();
    dispose();
    expect([...r.host.children]).toEqual([winner]);
  });

  it('a replay playing: the winner stays, the battlefield stage and the bar go', async () => {
    const r = rig();
    const winner = sibling(r.host);
    const dispose = showReplayViewer(r.host, r.deps);
    await settle();
    expect(r.host.querySelector('.rl-replay-stage')).not.toBeNull();
    expect(bar()).not.toBeNull();
    dispose();
    expect([...r.host.children]).toEqual([winner]);
    expect(bar()).toBeNull();
  });

  it('a boot that fails after the page was left puts nothing back', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const r = rig({ failBoot: true });
    const winner = sibling(r.host);
    const dispose = showReplayViewer(r.host, r.deps);
    dispose(); // the router's stale path: disposed before the boot has settled
    await settle();
    const warned = warn.mock.calls.length;
    warn.mockRestore();
    expect([...r.host.children]).toEqual([winner]);
    expect(warned).toBe(0);
  });

  it('a battlefield that could not be shown: the winner stays, the notice it put back goes', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const r = rig({ failBoot: true });
    const winner = sibling(r.host);
    const dispose = showReplayViewer(r.host, r.deps);
    await settle();
    warn.mockRestore();
    expect(r.host.querySelector('.rl-replay-notice')).not.toBeNull();
    dispose();
    expect([...r.host.children]).toEqual([winner]);
  });
});

// GH-2316: an economy room's purses and lines are not in `sim.hash()`; the file's end line carries the runtime's `economyHash()`, and the
// viewer reads it against its own runtime's.
describe('a replayed economy room', () => {
  const econ = playEconomyMatch();
  /** A literal economy word no real run of this stream ends on (guarded below): the recording with its purse alone made different. */
  const OTHER_ECONOMY = 0x0badf00d;
  const purseOnly: ReplayFile = { ...econ.file, end: { ...econ.file.end, economy: OTHER_ECONOMY } };
  const ending = async (held: ReplayDoc, ticks: number): Promise<HTMLElement> => {
    const r = rig({ held });
    showReplayViewer(r.host, r.deps);
    await settle();
    q<HTMLButtonElement>('.rl-replay-bar__speeds [data-speed="4"]').click();
    runOut(r, 20_000, ticks);
    expect(r.tick()).toBe(ticks);
    r.boots[0].spectate.hooks.onEnd('cap');
    return q('.rl-replay-bar__digest');
  };

  it('a replay that matches says so: the same tick, the same hash and the same economy word', async () => {
    expect(econ.economy).not.toBe(OTHER_ECONOMY);
    const d = await ending(econ.file, ECONOMY_TICKS);
    expect(d.textContent).toBe('The replay ended in the same state as the match');
    expect(d.classList.contains('rl-good')).toBe(true);
  });

  it('a recording whose economy alone differs (same tick, same sim hash) reads different, in the existing words', async () => {
    expect(purseOnly.end.referee).toEqual(econ.live);
    const d = await ending(purseOnly, ECONOMY_TICKS);
    expect(d.classList.contains('rl-bad')).toBe(true);
    expect(d.classList.contains('rl-good')).toBe(false);
    expect(d.textContent).toMatch(/^The replay differs from the match: it ended at 0:30 with check code [0-9a-f]{8}, the match at 0:30 with [0-9a-f]{8}$/);
  });

  it('the same recording without the word (an old file) reads as it did before: same', async () => {
    const oldEnd = { ...econ.file.end };
    delete oldEnd.economy;
    expect('economy' in oldEnd).toBe(false);
    const d = await ending({ ...econ.file, end: oldEnd }, ECONOMY_TICKS);
    expect(d.textContent).toBe('The replay ended in the same state as the match');
  });

  it('a mirror room, whose replay has no runtime, never reads the word: a file that carries one still reads same', async () => {
    const d = await ending({ ...match.file, end: { ...match.file.end, economy: OTHER_ECONOMY } }, SCRIPT_TICKS);
    expect(d.textContent).toBe('The replay ended in the same state as the match');
  });
});
