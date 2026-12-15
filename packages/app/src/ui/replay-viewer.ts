/**
 * The replay viewer (GH-2062): a finished versus match, played back from its command log. Reached at `/replay`, from the match's end
 * panel ("Watch replay", which leaves the match in `net/replay-store.ts`) or from a recording file the player opens on this screen.
 *
 * What it guarantees:
 * - The sim is stepped by the recorded frames, one tick a frame, in order, on the fixed 20 Hz clock (invariant 1). The pause button and
 *   the speed buttons change only how many of those frames the `ReplayTransport` releases per animation frame, never which, so the end
 *   state is the same at every speed and after any pause (`net/replay-transport.ts`, and the spec beside this file).
 * - No input-to-command path (invariant 4). The battlefield is booted with `spectate`: its command sink drops every order, the
 *   transport has nowhere to send one, and the HUD is the spectator's. The camera is free: pan and zoom as in a match, and a unit can
 *   be selected to read its card but never ordered.
 * - At the end it compares its own `sim.hash()` with the one the match wrote (`end.referee`) and SAYS whether the replay ended in the
 *   same state, in words and not only in a colour. A replay that does not is shown as one that does not. GH-2316: in a room or mission
 *   with an economy runtime it also compares the runtime's `economyHash()` with the file's `end.economy`, when both are there.
 * - A file from another build is refused before a frame is read, with both builds named (`parseReplay`).
 * - The speed buttons name the speed ASKED for. A machine that cannot step the sim that fast is not hidden: once a second the page
 *   measures the ticks it really ran and, when that is under 90% of the speed asked, says so.
 * - The disposer contract: leaving disposes the battlefield (a boot that lands after the page is gone is disposed the moment it
 *   lands), removes the bar from `document.body`, the stage and the notice, stops the timer and closes the transport.
 *
 * Every string goes through `t()`; the factions and the numbers are data. No colour literal: the classes are `theme.css`'s.
 */
import { denseFrames, isMissionReplay, parseAnyReplay, ReplayRefused, serializeReplay, type EndDigest, type MissionReplayFile, type ReplayDoc, type ReplayFile } from '../net/replay-file';
import { inputsOf, type MissionReplayHandle, type MissionReplayRun } from '../net/mission-replay';
import { parseStartInputs } from '../mission-resume';
import { SPECTATOR_SHOWN, spectatorSink } from '../net/spectator';
import { REPLAY_SPEEDS, ReplayTransport, type ReplaySpeed } from '../net/replay-transport';
import { viewerFor, type SpectateHooks, type SpectatorHandle, type SpectatorReading, type ViewChoice, VIEW_CHOICES } from '../net/spectator';
import type { Connected } from '../net/connect';
import { t } from '../i18n/t';
import type { Disposer } from '../shell/router';
import { matchClock } from './net-status';

/** The speeds this screen offers: 0.5x to 4x. The transport can go to 8x; a match is watched, not skimmed. */
export const VIEWER_SPEEDS: readonly ReplaySpeed[] = REPLAY_SPEEDS.filter((s) => s <= 4);

/** What `bootBattlefield` is handed for a replayed match: the same shape as a watched one. */
export interface ViewerSpectate {
  connect(signal: AbortSignal): Promise<Connected>;
  hooks: SpectateHooks;
  capTicks: number;
}

export interface ReplayViewerDeps {
  /** This build (`<version>+<commit>`): a file recorded on any other is refused. */
  build: string;
  /** The replay the last match or mission left (`net/replay-store.ts`), or null. */
  held(): ReplayDoc | null;
  /** Boots a spectated battlefield on `stage` for `map`; resolves with its disposer. */
  boot(stage: HTMLElement, signal: AbortSignal, spectate: ViewerSpectate, map: string): Promise<Disposer>;
  /** GH-2104: boots the mission a mission file names, built from the file's own start, on `stage`; resolves with its disposer. */
  bootMission(stage: HTMLElement, signal: AbortSignal, run: MissionReplayRun): Promise<Disposer>;
  /** GH-2104: a mission's name for the bar (its id is not a thing a player reads); null when the build has no such mission. */
  missionName?(id: string): string | null;
  /** Back to where the player came from (the menu). */
  back(): void;
  /** Asks the player for a file and resolves with its text, or null if none was chosen. */
  pickFile(): Promise<string | null>;
  /** Hands the player a file. */
  save(name: string, text: string): void;
  /** For a spec. */
  now?: () => number;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (h: unknown) => void;
}

const BAR_MS = 250;

/** The message key a refusal reads as. */
export function viewerErrorKey(code: string): string {
  switch (code) {
    case 'build_mismatch': return 'replay.err.build';
    case 'incomplete': return 'replay.err.incomplete';
    case 'too_big': return 'replay.err.big';
    default: return 'replay.err.bad';
  }
}

const hex = (n: number): string => (n >>> 0).toString(16).padStart(8, '0');

/** The line at the end: whether the page's sim ended where the match did (GH-2104: or the mission, in its own words). GH-2316: where BOTH
 *  ends carry an economy word (the runtime's `economyHash()`), it must agree too, so a replay whose purses or lines left the recording
 *  reads as different although the sim hash agrees; where either has none (an old file, an annihilation mirror room), the line is what it always was. */
export function viewerDigestText(replay: Readonly<EndDigest>, recorded: Readonly<EndDigest>, mission = false): { same: boolean; text: string } {
  const economySame = replay.economy === undefined || recorded.economy === undefined || replay.economy === recorded.economy;
  const same = replay.tick === recorded.tick && replay.hash === recorded.hash && economySame;
  // The check code shown: where both ends carry an economy word, one that folds it in, so a replay whose economy alone left the
  // recording shows two DIFFERENT codes rather than one code twice beside "differs" (the review of GH-2316). The multiplier is odd,
  // so with the sim hash equal, a different word always gives a different code.
  const both = replay.economy !== undefined && recorded.economy !== undefined;
  const code = (d: Readonly<EndDigest>): string => hex(both && d.economy !== undefined ? (d.hash ^ Math.imul(d.economy, 0x9e3779b1)) >>> 0 : d.hash);
  return same
    ? { same, text: t(mission ? 'replay.digest.same.mission' : 'replay.digest.same') }
    : { same, text: t(mission ? 'replay.digest.differs.mission' : 'replay.digest.differs', { time: matchClock(replay.tick), code: code(replay), refTime: matchClock(recorded.tick), refCode: code(recorded) }) };
}

/** "Seat 1 (KDF)": the seats of a recording are scrubbed to numbers, so the faction is what tells them apart. */
function seatName(file: ReplayFile, seat: 0 | 1): string {
  return t('replay.seat', { n: seat + 1, faction: t('versus.faction', { f: file.header.config.seats[seat].faction }) });
}

/** A mission's verdict, in the one name each outcome has on every surface (`outcome.victory`, `outcome.defeat`: i18n/outcome-names.test.ts). */
function missionVerdictText(file: MissionReplayFile): string {
  const o = file.end.outcome;
  return o === 'victory' ? t('outcome.victory') : o === 'defeat' ? t('outcome.defeat') : t('replay.verdict.void');
}

function verdictText(file: ReplayFile): string {
  const o = file.end.outcome;
  if (o === 'seat0' || o === 'seat1') return t('replay.verdict.won', { name: seatName(file, o === 'seat0' ? 0 : 1) });
  return o === 'draw' ? t('replay.verdict.draw') : t('replay.verdict.void');
}

/** What a file says its replay must end in: the referee's digest and, when the file carries one, its economy word (GH-2316). */
const recordedDigest = (doc: ReplayDoc): EndDigest =>
  doc.end.economy === undefined ? doc.end.referee : { ...doc.end.referee, economy: doc.end.economy };

const viewLabel = (c: ViewChoice, file: ReplayFile): string =>
  c === 'all' ? t('replay.view.all') : t('replay.view.seat', { name: seatName(file, c === 'a' ? 0 : 1) });

export function showReplayViewer(host: HTMLElement, deps: ReplayViewerDeps): Disposer {
  const now = deps.now ?? ((): number => performance.now());
  const setIv = deps.setInterval ?? ((fn: () => void, ms: number): unknown => setInterval(fn, ms));
  const clearIv = deps.clearInterval ?? ((h: unknown): void => { clearInterval(h as ReturnType<typeof setInterval>); });
  const ac = new AbortController();
  let disposed = false;
  let timer: unknown = null;
  let bar: HTMLElement | null = null;
  let stage: HTMLElement | null = null;
  let disposeBattlefield: Disposer = () => {};
  let transport: ReplayTransport | null = null;
  let picking = false;

  // The screen shown when there is nothing to play, and again when the battlefield cannot be shown.
  const root = document.createElement('section');
  root.className = 'rl-replay-notice';
  const title = document.createElement('h1');
  title.className = 'rl-replay-notice__title';
  title.textContent = t('replay.title');
  const message = document.createElement('p');
  message.className = 'rl-replay-notice__message';
  message.setAttribute('role', 'status');
  message.setAttribute('aria-live', 'polite');
  const actions = document.createElement('div');
  actions.className = 'rl-replay-notice__actions';
  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.className = 'rl-btn';
  openBtn.dataset.act = 'open';
  openBtn.textContent = t('replay.open');
  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'rl-btn';
  backBtn.dataset.act = 'back';
  backBtn.textContent = t('replay.back');
  backBtn.addEventListener('click', () => { if (!disposed) deps.back(); });
  actions.append(openBtn, backBtn);
  root.append(title, message, actions);
  host.appendChild(root);
  const say = (text: string, bad = false): void => {
    message.textContent = text;
    message.classList.toggle('rl-bad', bad);
  };
  const dispose: Disposer = () => {
    if (disposed) return;
    disposed = true;
    if (timer !== null) clearIv(timer);
    ac.abort();
    bar?.remove();
    try { disposeBattlefield(); } finally {
      stage?.remove();
      transport?.close();
      host.replaceChildren();
    }
  };

  openBtn.addEventListener('click', () => {
    if (disposed || picking || transport !== null) return;
    picking = true;
    deps.pickFile().then((text) => {
      picking = false;
      if (disposed || text === null) return;
      let file: ReplayDoc;
      try {
        file = parseAnyReplay(text, { build: deps.build });
      } catch (err) {
        if (err instanceof ReplayRefused) say(t(viewerErrorKey(err.code), { file: err.detail.fileBuild ?? t('replay.err.unknownBuild'), build: deps.build }), true);
        else say(t('replay.err.bad'), true);
        return;
      }
      start(file);
    }, (err: unknown) => {
      picking = false;
      // A RangeError is the picker's word for a file over the cap (main.ts's pickJsonFile); anything else is a read that failed.
      if (!disposed) say(t(err instanceof RangeError ? 'replay.err.big' : 'replay.err.bad'), true);
    });
  });

  const held = deps.held();
  if (held !== null) start(held);
  else say(t('replay.none'));

  function start(replay: ReplayDoc): void {
    const mission: MissionReplayFile | null = isMissionReplay(replay) ? replay : null;
    const match: ReplayFile | null = isMissionReplay(replay) ? null : replay;
    // A file that parses is not necessarily one this screen can play: only a versus config builds a match world, and a mission file's
    // start is judged by the app's own reader of it (`parseStartInputs`), the one that a save is judged by.
    const config = match?.header.config ?? null;
    if (config !== null && config.mode !== 'versus') { say(t('replay.err.bad'), true); return; }
    const missionStart = mission === null ? null : parseStartInputs(mission.header.mission.start);
    if (mission !== null && missionStart === null) { say(t('replay.err.bad'), true); return; }
    const frames = denseFrames(replay);
    const tr = new ReplayTransport(frames, { now });
    transport = tr;
    let view: ViewChoice = 'all';
    let handle: SpectatorHandle | null = null;
    let missionHandle: MissionReplayHandle | null = null;
    let reading: SpectatorReading | null = null;
    /** The tick the page's sim stands at, from whichever handle the battlefield gave. */
    let tickNow = 0;
    let ended = false;
    /** False once this start has been given up (the battlefield would not boot): nothing the bar does runs after that. */
    let live = true;
    let result: { same: boolean; text: string } | null = null;

    // --- the bar ---------------------------------------------------------------------------------------------------
    const el = document.createElement('div');
    el.className = 'rl-replay-bar';
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', t('replay.bar.label'));
    const players = document.createElement('span');
    players.className = 'rl-replay-bar__players';
    players.textContent = match !== null
      ? t('replay.players', { a: seatName(match, 0), b: seatName(match, 1) })
      : t('replay.mission', { name: deps.missionName?.(mission?.header.mission.id ?? '') ?? t('replay.mission.unknown') });
    const pauseBtn = document.createElement('button');
    pauseBtn.type = 'button';
    pauseBtn.className = 'rl-replay-bar__button rl-replay-bar__pause';
    pauseBtn.dataset.act = 'pause';
    const speeds = document.createElement('div');
    speeds.className = 'rl-replay-bar__group rl-replay-bar__speeds';
    speeds.setAttribute('role', 'radiogroup');
    speeds.setAttribute('aria-label', t('replay.speed'));
    const speedBtns = new Map<ReplaySpeed, HTMLButtonElement>();
    for (const s of VIEWER_SPEEDS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rl-replay-bar__button';
      b.dataset.speed = String(s);
      b.setAttribute('role', 'radio');
      b.textContent = t('replay.speedOption', { speed: s });
      b.addEventListener('click', () => { if (!disposed) { tr.setSpeed(s); paint(); } });
      speedBtns.set(s, b);
      speeds.appendChild(b);
    }
    const clock = document.createElement('span');
    clock.className = 'rl-replay-bar__clock';
    const line = document.createElement('progress');
    line.className = 'rl-replay-bar__line';
    line.max = Math.max(1, replay.end.ticks);
    line.setAttribute('aria-label', t('replay.line'));
    const actual = document.createElement('span');
    actual.className = 'rl-replay-bar__actual';
    actual.hidden = true;
    const views = document.createElement('div');
    views.className = 'rl-replay-bar__group rl-replay-bar__views';
    views.setAttribute('role', 'radiogroup');
    views.setAttribute('aria-label', t('replay.view.label'));
    const viewBtns = new Map<ViewChoice, HTMLButtonElement>();
    for (const c of VIEW_CHOICES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rl-replay-bar__button';
      b.dataset.view = c;
      b.setAttribute('role', 'radio');
      b.addEventListener('click', () => {
        if (disposed) return;
        view = c;
        if (handle !== null && reading !== null) handle.setViewer(viewerFor(c, reading.config.seats));
        paint();
      });
      viewBtns.set(c, b);
      views.appendChild(b);
    }
    const verdict = document.createElement('span');
    verdict.className = 'rl-replay-bar__verdict';
    const digest = document.createElement('span');
    digest.className = 'rl-replay-bar__digest';
    const hint = document.createElement('span');
    hint.className = 'rl-replay-bar__hint';
    hint.textContent = t('replay.camera');
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'rl-replay-bar__button';
    saveBtn.dataset.act = 'save';
    saveBtn.textContent = t('replay.save');
    saveBtn.addEventListener('click', () => {
      if (disposed) return;
      const name = match !== null ? match.header.config.map : (mission?.header.mission.id ?? 'mission');
      try { deps.save(`${name}-${replay.end.ticks}.replay.jsonl`, serializeReplay(replay)); } catch { say(t('replay.err.save'), true); }
    });
    const leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.className = 'rl-replay-bar__button rl-replay-bar__leave';
    leaveBtn.dataset.act = 'leave';
    leaveBtn.textContent = t('replay.back');
    leaveBtn.addEventListener('click', () => { if (!disposed) deps.back(); });
    // A mission has one side and no seats to look through: the free camera is the whole of its view.
    el.append(players, pauseBtn, speeds, clock, line, actual, ...(match !== null ? [views] : []), verdict, digest, hint, saveBtn, leaveBtn);
    document.body.appendChild(el);
    bar = el;
    pauseBtn.addEventListener('click', () => { if (!disposed) { tr.setPaused(!tr.paused); paint(); } });

    // The measured speed: ticks run per second of wall time, in units of 20 a second. Reset whenever what is asked changes.
    let sample: { tick: number; ms: number; speed: number } | null = null;
    let achieved: number | null = null;
    const measure = (tick: number): void => {
      const at = now();
      if (tr.paused || ended) { sample = null; achieved = null; return; }
      if (sample === null || sample.speed !== tr.speed) { sample = { tick, ms: at, speed: tr.speed }; achieved = null; return; }
      if (at - sample.ms < 1000) return;
      achieved = ((tick - sample.tick) / (at - sample.ms)) * 1000 / 20;
      sample = { tick, ms: at, speed: tr.speed };
    };
    const paint = (): void => {
      if (disposed || !live) return;
      const tick = tickNow;
      pauseBtn.textContent = tr.paused ? t('replay.play') : t('replay.pause');
      pauseBtn.setAttribute('aria-pressed', String(tr.paused));
      for (const [s, b] of speedBtns) b.setAttribute('aria-checked', String(s === tr.speed));
      if (match !== null) for (const [c, b] of viewBtns) { b.textContent = viewLabel(c, match); b.setAttribute('aria-checked', String(c === view)); }
      clock.textContent = t('replay.progress', { time: matchClock(tick), total: matchClock(replay.end.ticks) });
      line.value = Math.min(tick, replay.end.ticks);
      const slow = achieved !== null && achieved < tr.speed * 0.9;
      actual.hidden = !slow;
      actual.textContent = slow && achieved !== null ? t('replay.actual', { speed: Math.round(achieved * 10) / 10 }) : '';
      verdict.textContent = !ended ? '' : mission !== null ? missionVerdictText(mission) : match !== null ? verdictText(match) : '';
      verdict.hidden = !ended;
      digest.textContent = result === null ? '' : result.text;
      digest.classList.toggle('rl-good', result?.same === true);
      digest.classList.toggle('rl-bad', result?.same === false);
      digest.hidden = result === null;
    };
    const read = (): void => {
      if (!live) return;
      reading = handle?.read() ?? null;
      const tick = reading?.tick ?? missionHandle?.read().tick ?? null;
      if (tick !== null) { tickNow = tick; measure(tick); }
      paint();
    };

    const hooks: SpectateHooks = {
      onReady: (h) => {
        handle = h;
        read();
      },
      // The match is over on the page (the recorded result, or the last frame): its sim is where the replay ended.
      onEnd: () => {
        ended = true;
        if (handle !== null) result = viewerDigestText(handle.digest(), recordedDigest(replay));
        read();
      },
    };
    /** GH-2104: the same two moments for a mission, from the battlefield that was booted from the file's own start. */
    const missionHooks = {
      onReady: (h: MissionReplayHandle): void => {
        missionHandle = h;
        read();
      },
      onEnd: (): void => {
        ended = true;
        if (missionHandle !== null) result = viewerDigestText(missionHandle.digest(), recordedDigest(replay), true);
        read();
      },
    };

    /** Everything this start made, undone: the bar and its timer, the stage and the transport. Idempotent; a later `start` begins afresh. */
    const giveUp = (): void => {
      live = false;
      if (timer !== null) { clearIv(timer); timer = null; }
      bar?.remove();
      bar = null;
      stage?.remove();
      stage = null;
      tr.close();
      transport = null;
    };
    root.remove();
    const st = document.createElement('div');
    st.className = 'rl-replay-stage';
    host.appendChild(st);
    stage = st;
    paint();
    timer = setIv(read, BAR_MS);
    let booted: Promise<Disposer>;
    if (match !== null && config !== null) {
      const spectate: ViewerSpectate = {
        // The recorded frames, and the config the match ran them under. Nothing here opens a socket.
        connect: () => Promise.resolve({ transport: tr, seat: 0, config }),
        hooks,
        // The replay stops exactly where the match did.
        capTicks: replay.end.ticks,
      };
      booted = deps.boot(st, ac.signal, spectate, config.map);
    } else if (mission !== null && missionStart !== null) {
      // The mission is built from what the FILE says it started from (`inputsOf`), never from this machine's campaign.
      booted = deps.bootMission(st, ac.signal, {
        missionId: mission.header.mission.id,
        seed: mission.header.mission.seed,
        inputs: inputsOf(missionStart),
        transport: tr,
        capTicks: replay.end.ticks,
        hooks: missionHooks,
        shown: SPECTATOR_SHOWN,
        sink: spectatorSink,
      });
    } else {
      giveUp();
      return;
    }
    booted.then((d) => {
      // The page was left while the battlefield was booting: it is disposed the moment it lands.
      if (disposed) d(); else disposeBattlefield = d;
    }, (err: unknown) => {
      if (disposed || (err instanceof DOMException && err.name === 'AbortError')) return;
      console.warn('replay viewer: the battlefield could not be shown', err);
      giveUp();
      host.appendChild(root);
      say(t('replay.err.boot'), true);
    });
  }

  return dispose;
}
