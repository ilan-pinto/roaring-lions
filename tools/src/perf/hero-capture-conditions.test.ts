import { describe, expect, it } from 'vitest';
import { musicOffInitScript } from '../ui-review/music-off';
import { parseSettings, SETTINGS_KEY } from '../../../packages/app/src/settings';
import { conditionsLine, parseBurst, parseCaptureConditions, parseTod, videoSeed } from './hero-capture-conditions';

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
