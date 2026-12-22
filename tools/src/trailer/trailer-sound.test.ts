import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FPS, paintSchedule, toTick } from './trailer-shots';
import {
  cueFiles,
  frameCount,
  logRefusal,
  missingCueRefusal,
  PRE_ROLL_TICKS,
  renderPlan,
  SAMPLE_RATE,
  silentStemRefusal,
  voicedInWindow,
  SAMPLES_PER_FRAME,
  stemLengthRefusal,
  tickSample,
  timingRefusal,
  type SoundLog,
  type SoundTick,
} from './trailer-sound';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('a tick sounds on its own frame', () => {
  it('a whole number of samples a frame', () => {
    expect(SAMPLES_PER_FRAME).toBe(800);
    expect(Number.isInteger(SAMPLE_RATE / FPS)).toBe(true);
  });

  it('every tick starts on the first frame paintSchedule paints after it, for real shot windows', () => {
    for (const [from, to] of [[3, 9.5], [12.25, 20], [0, 2]] as const) {
      const a = toTick(from);
      const firstFrameOf = new Map<number, number>();
      for (const p of paintSchedule(from, to)) if (!firstFrameOf.has(p.tick)) firstFrameOf.set(p.tick, p.frame);
      expect(firstFrameOf.size).toBe(toTick(to) - a);
      for (const [tick, frame] of firstFrameOf) expect(tickSample(tick, a)).toBe(frame * SAMPLES_PER_FRAME);
      expect(frameCount(a, toTick(to))).toBe(paintSchedule(from, to).length);
    }
  });

  it('an event one tick late or early is on the wrong frame', () => {
    // The shot's first tick is 60: tick 61 opens the stem, tick 70 sounds on frame 27.
    expect(tickSample(61, 60)).toBe(0);
    expect(tickSample(70, 60)).toBe(27 * SAMPLES_PER_FRAME);
    expect(tickSample(70, 60)).not.toBe(tickSample(71, 60));
    expect(tickSample(70, 60)).not.toBe(tickSample(69, 60));
  });

  it('the render plan opens the stem on the first tick after the window starts, and every tick on its own frame', () => {
    // The window starts after tick 60; the log's pre-roll runs from tick 21 (40 ticks, 2 s).
    const ticks = Array.from({ length: 80 }, (_, k) => ({ tick: 21 + k }));
    const plan = renderPlan({ fromTick: 60, ticks: ticks as unknown as SoundLog['ticks'] });
    expect(plan.stemStart).toBe(96000); // 40 pre-roll ticks x 2400 samples
    expect(plan.at[0]).toBe(0);
    expect(plan.at[40] - plan.stemStart).toBe(0); // tick 61: stem sample 0, frame 0
    expect(plan.at[49] - plan.stemStart).toBe(21600); // tick 70: frame 27
    expect(plan.samples).toBe(80 * 2400);
  });

  it('the render is refused when a tick lands a frame off, and allowed the 128-sample quantum', () => {
    const planned = tickSample(70, 60);
    expect(timingRefusal([{ tick: 70, planned, actual: planned }])).toBeNull();
    expect(timingRefusal([{ tick: 70, planned, actual: planned + 127 }])).toBeNull();
    expect(timingRefusal([{ tick: 70, planned, actual: tickSample(71, 60) }])).toMatch(/^tick 70 sounded at sample 24000, 2400 from/);
    expect(timingRefusal([{ tick: 70, planned, actual: planned - SAMPLES_PER_FRAME }])).toMatch(/-800 from its frame's sample 21600/);
  });
});

describe('a stem is exactly its frame run long', () => {
  it('passes at frames x 800 samples', () => {
    expect(stemLengthRefusal(390 * 800, 390)).toBeNull();
  });
  it('is refused one sample short, and one sample long', () => {
    expect(stemLengthRefusal(390 * 800 - 1, 390)).toMatch(/shorter than its 390 frames at 60 fps, 312000 samples \(6\.5000 s\)/);
    expect(stemLengthRefusal(390 * 800 + 1, 390)).toMatch(/longer than its 390 frames/);
  });
});

describe('the log covers its window', () => {
  const board = (n: number, typeIdx = 0): SoundTick['board'] => {
    const z = Array.from({ length: n }, () => 0);
    return { posX: z, posY: z, alive: z.map(() => 1), removed: z, typeIdx: z.map(() => typeIdx), side: z, carriedBy: z.map(() => -1), tunnelIn: z.map(() => -1), vis: z.map(() => 1) };
  };
  const log = (fromTick: number, toTick: number, skip?: number): SoundLog => {
    const ticks: SoundTick[] = [];
    for (let t = Math.max(1, fromTick - PRE_ROLL_TICKS + 1); t <= toTick; t++)
      if (t !== skip) ticks.push({ tick: t, listener: { x: 0, y: 0, zoom: 1 }, events: [], board: board(3) });
    return { version: 1, shot: 's', mission: 'm', fromTick, toTick, types: [{ id: 'mbt_lavi', isAir: false, wheeled: true, stepPerTick: 1000, weapons: [] }], ticks };
  };
  it('passes with every tick of the window and its pre-roll', () => {
    expect(logRefusal(log(100, 160))).toBeNull();
    expect(logRefusal(log(10, 40))).toBeNull(); // a pre-roll cut short by tick 1
  });
  it('is refused with a tick missing, out of order, or a ragged board', () => {
    expect(logRefusal(log(100, 160, 130))).toMatch(/holds 99 ticks, the window and its pre-roll are 100 \(ticks 61 to 160\)/);
    const l = log(100, 160);
    const swapped = { ...l, ticks: [l.ticks[1], l.ticks[0], ...l.ticks.slice(2)] };
    expect(logRefusal(swapped)).toMatch(/the log's tick 0 is 62, not 61/);
    const ragged = { ...l, ticks: [{ ...l.ticks[0], board: { ...l.ticks[0].board, vis: [1] } }, ...l.ticks.slice(1)] };
    expect(logRefusal(ragged)).toMatch(/tick 61's board has 1 vis for 3 entities/);
    const unknownType = { ...l, ticks: [{ ...l.ticks[0], board: board(3, 4) }, ...l.ticks.slice(1)] };
    expect(logRefusal(unknownType)).toMatch(/entity 0 has type 4, which the log does not carry/);
  });
});

describe('a mapped cue with no file fails by name', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/audio.json'), 'utf8')) as Parameters<typeof cueFiles>[0];
  const exists = (f: string): boolean => fs.existsSync(path.join(ROOT, 'assets/audio', f));

  it('every shipped combat set, engine loop and bed is on disk', () => {
    const files = cueFiles(manifest, 'town');
    expect(files.some((f) => f.owner === 'set small_arms')).toBe(true);
    expect(files.some((f) => f.owner.startsWith('engine loop tracked_idle'))).toBe(true);
    expect(files.some((f) => f.owner === 'ambience bed town')).toBe(true);
    // A UI set is not a combat cue: the stem never plays it.
    expect(files.some((f) => f.owner === 'set ui_confirm')).toBe(false);
    expect(missingCueRefusal(files, exists)).toBeNull();
  });

  it('a mapped cue whose file is gone is refused with its set and path', () => {
    const sets = { ...manifest.sets, destroyed: { event: 'destroyed', variants: [{ file: 'destroyed/destroyed_99.ogg' }] } };
    const r = missingCueRefusal(cueFiles({ ...manifest, sets }, null), exists);
    expect(r).toMatch(/^1 cue file\(s\) missing/);
    expect(r).toContain('set destroyed: assets/audio/destroyed/destroyed_99.ogg');
  });

  it('a bed the data does not have is refused by name', () => {
    expect(missingCueRefusal(cueFiles(manifest, 'swamp'), exists)).toContain('ambience bed swamp');
  });
});

describe('a stem with cues is never silent', () => {
  const tick = (t: number, events: Record<string, unknown>[]): SoundTick => ({ tick: t, listener: { x: 0, y: 0, zoom: 1 }, events, board: { posX: [], posY: [], alive: [], removed: [], typeIdx: [], side: [], carriedBy: [], tunnelIn: [], vis: [] } });
  it('counts the cue events in the window, not in the pre-roll, and not the ones the mixer never voices', () => {
    const log = { fromTick: 10, ticks: [tick(9, [{ kind: 'fire' }]), tick(11, [{ kind: 'fire' }, { kind: 'contact' }, { kind: 'aps', intercepted: false }]), tick(12, [{ kind: 'aps', intercepted: true }, { kind: 'destroyed' }])] };
    expect(voicedInWindow(log)).toBe(3);
  });
  it('a silent stem is refused when its window has cues, and allowed when it has none', () => {
    expect(silentStemRefusal(0, 4)).toMatch(/silent \(peak 0\.00e\+0, under -80 dBFS\) though its window holds 4 cue event/);
    expect(silentStemRefusal(5e-5, 1)).not.toBeNull();
    expect(silentStemRefusal(0.575, 4)).toBeNull();
    expect(silentStemRefusal(0, 0)).toBeNull();
  });
});
