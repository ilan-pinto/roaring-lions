import { describe, expect, it } from 'vitest';
import { musicOffInitScript } from '../ui-review/music-off';
import { parseSettings, SETTINGS_KEY } from '../../../packages/app/src/settings';
import {
  HERO_PIN_TICK,
  conditionsLine,
  parseBurst,
  parseCaptureConditions,
  parseTod,
  pinLine,
  pinTickScript,
  videoSeed,
  type PinResult,
} from './hero-capture-conditions';

const DEF = { viewport: { width: 1400, height: 900 } };

/** Runs a seed script against a counting store and returns what the APP would parse out of it. */
function seededQuality(script: string): string {
  const store = new Map<string, string>();
  const localStorage = { setItem: (k: string, v: string) => store.set(k, v) };
  new Function('localStorage', script)(localStorage);
  return parseSettings(store.get(SETTINGS_KEY) ?? null).video.quality;
}

describe('parseCaptureConditions', () => {
  it('absent options are today: the caller default viewport, DPR 1, nothing seeded', () => {
    const c = parseCaptureConditions(['--label=before', '--port=5181'], DEF);
    expect(c).toEqual({ viewport: { width: 1400, height: 900 }, dpr: 1, quality: null });
  });

  it('reads all three (literals, not re-derived)', () => {
    const c = parseCaptureConditions(['--quality=medium', '--dpr=2', '--viewport=1440x900'], DEF);
    expect(c).toEqual({ viewport: { width: 1440, height: 900 }, dpr: 2, quality: 'medium' });
    expect(conditionsLine(c)).toBe('1440x900 CSS px at DPR 2, quality medium');
  });

  it('refuses malformed values rather than falling back', () => {
    expect(() => parseCaptureConditions(['--quality=ultra'], DEF)).toThrow(/--quality=ultra/);
    expect(() => parseCaptureConditions(['--quality'], DEF)).toThrow(/needs a value/);
    expect(() => parseCaptureConditions(['--dpr=0'], DEF)).toThrow(/--dpr=0/);
    expect(() => parseCaptureConditions(['--dpr=two'], DEF)).toThrow(/--dpr=two/);
    expect(() => parseCaptureConditions(['--viewport=1440'], DEF)).toThrow(/--viewport=1440/);
  });
});

describe('videoSeed', () => {
  const seed = (argv: string[], audio = {}) => musicOffInitScript(audio, videoSeed(parseCaptureConditions(argv, DEF)));

  it('with no --quality the seed is byte-identical to the one every instrument used before', () => {
    expect(videoSeed(parseCaptureConditions([], DEF))).toEqual({});
    expect(seed([])).toBe(musicOffInitScript());
    expect(seed([], { sfx: 0 })).toBe(musicOffInitScript({ sfx: 0 }));
  });

  it('the preset it seeds is the one the app parses back (high and medium both, so neither is the default by accident)', () => {
    expect(seededQuality(seed(['--quality=medium']))).toBe('medium');
    expect(seededQuality(seed(['--quality=low']))).toBe('low');
    expect(seededQuality(seed(['--quality=high']))).toBe('high');
  });
});

describe('pinTickScript (the absolute-tick pin for hero captures)', () => {
  /** A counting stand-in for the page: a sim whose hash is a function of its tick, and a renderer that counts calls. */
  function page(startTick: number) {
    const calls = { tick: 0, snapshot: 0, onEvents: 0, frames: [] as number[] };
    const sim = {
      tickCount: startTick,
      tick() {
        calls.tick++;
        sim.tickCount++;
        return [];
      },
      hash: () => (sim.tickCount * 2654435761) | 0,
    };
    const renderer = {
      smokeClockMs: 1234.5,
      snapshot: () => calls.snapshot++,
      onEvents: () => calls.onEvents++,
      frame: (_a: number, dt: number) => calls.frames.push(dt),
    };
    return { window: { __lions: { sim, renderer } }, calls };
  }
  const run = (start: number, target: number) => {
    const p = page(start);
    const r = new Function('window', `return ${pinTickScript(target)}`)(p.window) as PinResult;
    return { r, calls: p.calls };
  };

  it('ticks by hand to EXACTLY the target from any earlier tick, and the hash is read there', () => {
    for (const start of [0, 129, 130, 2399]) {
      const { r, calls } = run(start, 2400);
      expect(r).toEqual({ ok: true, tick: 2400, hash: (2400 * 2654435761) >>> 0, ticked: 2400 - start, fxClockMs: 1234.5 });
      expect([calls.tick, calls.snapshot, calls.onEvents]).toEqual([2400 - start, 2400 - start, 2400 - start]);
      // One frame, at zero elapsed time: nothing presentation-side ages while pinning.
      expect(calls.frames).toEqual([0]);
    }
  });

  it('two runs that froze at different ticks reach the same tick and hash (the point of the pin)', () => {
    expect(run(129, 2400).r).toEqual({ ...run(130, 2400).r, ticked: 2400 - 129 });
  });

  it('already AT the target: nothing is ticked; already PAST it: refused, nothing ticked, nothing presented', () => {
    expect(run(2400, 2400).r).toMatchObject({ ok: true, tick: 2400, ticked: 0 });
    const past = run(2401, 2400);
    expect(past.r).toMatchObject({ ok: false, tick: 2401, ticked: 0 });
    expect(past.calls).toEqual({ tick: 0, snapshot: 0, onEvents: 0, frames: [] });
    expect(pinLine(past.r, 2400)).toMatch(/^REFUSED: .*tick 2401, past the pin at 2400/);
  });

  it('the pin is past every freeze tick measured (blast 4-5, the tracer staging before a first fire at 78-118)', () => {
    expect(HERO_PIN_TICK).toBe(400);
    expect(HERO_PIN_TICK).toBeGreaterThan(118);
    expect(() => pinTickScript(-1)).toThrow(/non-negative integer/);
    expect(() => pinTickScript(1.5)).toThrow(/non-negative integer/);
  });
});

describe('the C2 options (aa-tracer-capture)', () => {
  it('--burst: absent is null (the per-tick sheet), a list is the offsets, in order', () => {
    expect(parseBurst('')).toBeNull();
    expect(parseBurst('0,60,150')).toEqual([0, 60, 150]);
    expect(() => parseBurst('0,150,60')).toThrow(/ascend/);
    expect(() => parseBurst('0,-60')).toThrow(/--burst=0,-60/);
    expect(() => parseBurst('0,sixty')).toThrow(/--burst=0,sixty/);
  });
  it('--tod: absent is null (no &tod in the URL), and only the app\'s four values pass', () => {
    expect(parseTod('')).toBeNull();
    for (const t of ['dawn', 'day', 'dusk', 'night']) expect(parseTod(t)).toBe(t);
    expect(() => parseTod('noon')).toThrow(/--tod=noon/);
  });
});
