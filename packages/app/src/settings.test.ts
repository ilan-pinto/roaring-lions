// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_SETTINGS, SETTINGS_KEY, applySettings, loadSettings, parseSettings, saveSettings, settingsBus } from './settings';
import { PSEUDO_RTL, applyLocale, sessionLangOverride } from './i18n/locales';

function memStore(): { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void; map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

describe('intro.seen (first-launch cinematic)', () => {
  it('defaults to unseen and survives the real parser round trip', () => {
    expect(DEFAULT_SETTINGS.intro).toEqual({ seen: false });
    const store = memStore();
    const seen = structuredClone(DEFAULT_SETTINGS);
    seen.intro.seen = true;
    saveSettings(store, seen);
    expect(loadSettings(store).intro).toEqual({ seen: true });
  });
  it('a save from before the field parses as unseen and keeps every neighbour, with no version bump', () => {
    const s = parseSettings(JSON.stringify({ version: 1, video: { quality: 'low' }, audio: { music: 0.2 } }));
    expect(s.intro).toEqual({ seen: false });
    expect(s.video.quality).toBe('low');
    expect(s.audio.music).toBe(0.2);
    expect(s.version).toBe(1);
  });
  it('a bad value falls back to unseen without touching its neighbours; unknown keys are dropped', () => {
    const s = parseSettings(JSON.stringify({ version: 1, intro: { seen: 'yes', extra: 1 }, audio: { sfx: 0.4 } }));
    expect(s.intro).toEqual({ seen: false });
    expect(s.audio.sfx).toBe(0.4);
    expect(parseSettings(JSON.stringify({ version: 1, intro: 'seen' })).intro).toEqual({ seen: false });
    expect(parseSettings(JSON.stringify({ version: 1, intro: { seen: true } })).intro).toEqual({ seen: true });
  });
});

describe('parseSettings', () => {
  it('returns the defaults for nothing, garbage, and the wrong shape', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('[1,2]')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{"version":99}')).toEqual(DEFAULT_SETTINGS);
  });
  it('keeps every valid field and replaces each invalid one with its default, never the whole object', () => {
    const s = parseSettings(JSON.stringify({
      version: 1,
      video: { fullscreen: true, uiScale: 7, textSize: 1.15, quality: 'ultra' },
      audio: { master: 0.5, music: 2, sfx: 'loud' },
      accessibility: { motion: 'reduce', colorVision: 'nope' },
      // Task 9: `language` is now validated against `LOCALES` (only `en`
      // ships today) rather than a bare BCP-47-shaped regex, so 'he' -- a
      // syntactically valid tag nobody has shipped a catalogue for -- is
      // exactly as invalid here as 'nope' is for colorVision above.
      language: 'en',
      extra: 'dropped',
    }));
    expect(s.video).toEqual({ fullscreen: true, uiScale: 'auto', textSize: 1.15, quality: 'high', blood: true });
    expect(s.audio).toEqual({ master: 0.5, music: 1, sfx: 1, voice: 1, radio: true });
    // A key the save never carried takes the DEFAULT (captions on, PA-23).
    expect(s.accessibility).toEqual({ motion: 'reduce', colorVision: 'default', captions: true });
    expect(s.language).toBe('en');
    expect('extra' in s).toBe(false);
  });
  it('round-trips through save and load', () => {
    const store = memStore();
    const s = { ...DEFAULT_SETTINGS, audio: { master: 0.3, music: 0.2, sfx: 0.1, voice: 0.4, radio: false } };
    saveSettings(store, s);
    expect(store.map.get(SETTINGS_KEY)).toBe(JSON.stringify(s));
    expect(loadSettings(store)).toEqual(s);
  });
  it('survives a store that throws or is absent', () => {
    expect(loadSettings(null)).toEqual(DEFAULT_SETTINGS);
    const bad = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => {} };
    expect(loadSettings(bad)).toEqual(DEFAULT_SETTINGS);
    expect(() => saveSettings(bad, DEFAULT_SETTINGS)).not.toThrow();
  });
  it('controls carries edgePan and zoomToCursor, with tolerant parsing', () => {
    expect(DEFAULT_SETTINGS.controls.edgePan).toBe(false);
    expect(DEFAULT_SETTINGS.controls.zoomToCursor).toBe(true);
    const s = parseSettings(JSON.stringify({ version: 1, controls: { edgePan: 'yes', zoomToCursor: false } }));
    expect(s.controls.edgePan).toBe(false);      // a bad value falls back, field by field
    expect(s.controls.zoomToCursor).toBe(false);
    expect(s.controls.cameraSpeed).toBe(1);      // and its neighbour survives
  });
  it('audio carries a voice level, default 1, parsed field by field like its neighbours (N11)', () => {
    expect(DEFAULT_SETTINGS.audio.voice).toBe(1);
    // A save from before voices keeps its three levels and gains the fourth.
    expect(parseSettings(JSON.stringify({ version: 1, audio: { master: 0.5, music: 0.2, sfx: 0.3 } })).audio).toEqual({
      master: 0.5, music: 0.2, sfx: 0.3, voice: 1, radio: true,
    });
    expect(parseSettings(JSON.stringify({ version: 1, audio: { voice: 0 } })).audio.voice).toBe(0);
    expect(parseSettings(JSON.stringify({ version: 1, audio: { voice: 1.5, sfx: 0.4 } })).audio).toEqual({
      master: 1, music: 1, sfx: 0.4, voice: 1, radio: true,
    });
  });
  it('blood is on by default, for a new player and for a save from before the field; off persists; a bad value reads as on (GH-3103)', () => {
    expect(DEFAULT_SETTINGS.video.blood).toBe(true);
    expect(parseSettings(null).video.blood).toBe(true);
    // A save written before the field existed: blood is on.
    expect(parseSettings(JSON.stringify({ version: 1, video: { quality: 'low' } })).video).toMatchObject({ blood: true, quality: 'low' });
    expect(parseSettings(JSON.stringify({ version: 1 })).video.blood).toBe(true);
    expect(parseSettings(JSON.stringify({ version: 1, video: { blood: 'off' } })).video.blood).toBe(true);
    const store = memStore();
    const off = structuredClone(DEFAULT_SETTINGS);
    off.video.blood = false;
    saveSettings(store, off);
    expect(loadSettings(store).video.blood).toBe(false);
    // Off survives a neighbour going bad.
    store.map.set(SETTINGS_KEY, JSON.stringify({ version: 1, video: { blood: false, quality: 'ultra' } }));
    expect(loadSettings(store).video).toMatchObject({ blood: false, quality: 'high' });
  });
  it('the radio effect is on by default, persists off, and a bad value reads as on (N17)', () => {
    expect(DEFAULT_SETTINGS.audio.radio).toBe(true);
    // A save from before the toggle existed hears the effect.
    expect(parseSettings(JSON.stringify({ version: 1, audio: { voice: 0.5 } })).audio.radio).toBe(true);
    expect(parseSettings(JSON.stringify({ version: 1, audio: { radio: 'off', sfx: 0.2 } })).audio).toMatchObject({ radio: true, sfx: 0.2 });
    const store = memStore();
    const off = structuredClone(DEFAULT_SETTINGS);
    off.audio.radio = false;
    saveSettings(store, off);
    expect(loadSettings(store).audio.radio).toBe(false);
    // Off survives a neighbour going bad.
    store.map.set(SETTINGS_KEY, JSON.stringify({ version: 1, audio: { radio: false, master: 'x' } }));
    expect(loadSettings(store).audio).toMatchObject({ radio: false, master: 1 });
  });
  it('captions are ON by default (PA-23, lead 2026-10-09; supersedes the D8 default), a stored choice stays, and a bad value reads as the default', () => {
    expect(DEFAULT_SETTINGS.accessibility.captions).toBe(true);
    expect(parseSettings(JSON.stringify({ version: 1, accessibility: { motion: 'reduce' } })).accessibility.captions).toBe(true);
    // A player who switched them off keeps that: the stored false is a choice.
    expect(parseSettings(JSON.stringify({ version: 1, accessibility: { captions: false } })).accessibility.captions).toBe(false);
    expect(parseSettings(JSON.stringify({ version: 1, accessibility: { captions: true } })).accessibility.captions).toBe(true);
    expect(parseSettings(JSON.stringify({ version: 1, accessibility: { captions: 'yes', motion: 'reduce' } })).accessibility).toEqual({
      motion: 'reduce', colorVision: 'default', captions: true,
    });
  });
  it('chat is ON by default (GH-1417 S1), off persists through the one writer, a bad or missing value reads as on, and a save from before it loses nothing', () => {
    expect(DEFAULT_SETTINGS.chat.enabled).toBe(true);
    expect(parseSettings(JSON.stringify({ version: 1, audio: { radio: false } })).chat).toEqual({ enabled: true, mask: true });
    expect(parseSettings(JSON.stringify({ version: 1, audio: { radio: false } })).audio.radio).toBe(false);
    expect(parseSettings(JSON.stringify({ version: 1, chat: { enabled: false } })).chat.enabled).toBe(false);
    expect(parseSettings(JSON.stringify({ version: 1, chat: { enabled: 'no' } })).chat.enabled).toBe(true);
    expect(parseSettings(JSON.stringify({ version: 1, chat: 7 })).chat.enabled).toBe(true);
    // Round trip through saveSettings and a blocked store: the write is swallowed, the read is the default.
    const store = memStore();
    saveSettings(store, { ...structuredClone(DEFAULT_SETTINGS), chat: { enabled: false, mask: true } });
    expect(loadSettings(store).chat.enabled).toBe(false);
    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => undefined };
    expect(() => saveSettings(blocked, structuredClone(DEFAULT_SETTINGS))).not.toThrow();
    expect(loadSettings(blocked).chat.enabled).toBe(true);
  });
  it('the filter\'s mask tier is ON by default (GH-1417 S2), off persists, a bad value reads as on, and no setting exists for the hide tier (D2)', () => {
    expect(DEFAULT_SETTINGS.chat.mask).toBe(true);
    expect(parseSettings(JSON.stringify({ version: 1, chat: { enabled: true } })).chat.mask).toBe(true);
    expect(parseSettings(JSON.stringify({ version: 1, chat: { mask: false } })).chat).toEqual({ enabled: true, mask: false });
    expect(parseSettings(JSON.stringify({ version: 1, chat: { mask: 0 } })).chat.mask).toBe(true);
    const store = memStore();
    saveSettings(store, { ...structuredClone(DEFAULT_SETTINGS), chat: { enabled: true, mask: false } });
    expect(loadSettings(store).chat.mask).toBe(false);
    // A stored `hide: false` (a hand-edited blob, or a future build's) is dropped: the hide tier has no switch to reach.
    const smuggled = parseSettings(JSON.stringify({ version: 1, chat: { enabled: true, mask: false, hide: false, filter: false } }));
    expect(Object.keys(smuggled.chat).sort()).toEqual(['enabled', 'mask']);
    expect(Object.keys(DEFAULT_SETTINGS.chat).sort()).toEqual(['enabled', 'mask']);
  });
  it('hints.software is unanswered by default (GH-1413), an answer persists through the one writer, and a bad or missing value reads as unanswered', () => {
    expect(DEFAULT_SETTINGS.hints.software).toBe(false);
    expect(parseSettings(JSON.stringify({ version: 1, audio: { radio: false } })).hints).toEqual({ software: false });
    expect(parseSettings(JSON.stringify({ version: 1, hints: { software: true } })).hints.software).toBe(true);
    expect(parseSettings(JSON.stringify({ version: 1, hints: { software: 'yes', extra: 1 } })).hints).toEqual({ software: false });
    expect(parseSettings(JSON.stringify({ version: 1, hints: 7 })).hints.software).toBe(false);
    const store = memStore();
    saveSettings(store, { ...structuredClone(DEFAULT_SETTINGS), hints: { software: true } });
    expect(loadSettings(store).hints.software).toBe(true);
  });
});

describe('applySettings', () => {
  it('writes the scale tokens inline only when they differ from auto, and the data attributes always', () => {
    const root = document.createElement('div');
    applySettings(DEFAULT_SETTINGS, root);
    expect(root.style.getPropertyValue('--ui-scale')).toBe('');
    expect(root.style.getPropertyValue('--text-size')).toBe('1');
    expect(root.dataset.motion).toBe('system');
    expect(root.dataset.cvd).toBe('default');
    applySettings({ ...DEFAULT_SETTINGS, video: { ...DEFAULT_SETTINGS.video, uiScale: 1.4, textSize: 1.3 }, accessibility: { motion: 'reduce', colorVision: 'tritanopia', captions: false } }, root);
    expect(root.style.getPropertyValue('--ui-scale')).toBe('1.4');
    expect(root.style.getPropertyValue('--text-size')).toBe('1.3');
    expect(root.dataset.motion).toBe('reduce');
    expect(root.dataset.cvd).toBe('tritanopia');
    applySettings(DEFAULT_SETTINGS, root);
    expect(root.style.getPropertyValue('--ui-scale')).toBe('');
  });

  // GH-1413 review F2: the boot order of main.ts (stored settings, then the session locale, then a settings change).
  const changed = { ...DEFAULT_SETTINGS, video: { ...DEFAULT_SETTINGS.video, textSize: 1.3 as const } };
  it('a settings change keeps a session ?lang= override instead of re-applying the stored language', () => {
    const root = document.createElement('html');
    applySettings(DEFAULT_SETTINGS, root);
    applyLocale(root, 'pseudo');
    applySettings(changed, root, sessionLangOverride('pseudo', null));
    expect(root.getAttribute('lang')).toBe('pseudo');
    expect(root.style.getPropertyValue('--text-size')).toBe('1.3');
  });
  it('a settings change keeps ?pseudo=rtl: the mirrored tag and dir=rtl both survive', () => {
    const root = document.createElement('html');
    applySettings(DEFAULT_SETTINGS, root);
    applyLocale(root, PSEUDO_RTL);
    applySettings(changed, root, sessionLangOverride(null, PSEUDO_RTL));
    expect([root.getAttribute('lang'), root.dir]).toEqual(['qps-plocm', 'rtl']);
  });
  it('with no override (no ?lang=, an unshipped id, plain ?pseudo=1) the stored language is applied, as before', () => {
    expect(sessionLangOverride(null, null)).toBeNull();
    expect(sessionLangOverride('xx', null)).toBeNull();
    expect(sessionLangOverride('', null)).toBeNull();
    expect(sessionLangOverride(null, 'pseudo')).toBeNull();
    expect(sessionLangOverride('en', null)).toBe('en');
    const root = document.createElement('html');
    root.setAttribute('lang', 'pseudo');
    applySettings(changed, root, sessionLangOverride('xx', null));
    expect(root.getAttribute('lang')).toBe('en');
  });
  it('main.ts hands the session override to the settings writer (source guard)', () => {
    const main = readFileSync(join(__dirname, 'main.ts'), 'utf8');
    expect(main).toContain("sessionLang = sessionLangOverride(q.get('lang'), pseudoMode);");
    expect(main).toContain('applySettings(next, document.documentElement, sessionLang);');
  });
});

describe('settingsBus', () => {
  it('fires a subscribed listener after notify', () => {
    const bus = settingsBus();
    const seen: unknown[] = [];
    bus.onChange((s) => seen.push(s));
    bus.notify(DEFAULT_SETTINGS);
    expect(seen).toEqual([DEFAULT_SETTINGS]);
  });
  it('a throwing listener does not stop a later one, and the error is logged', () => {
    const bus = settingsBus();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let secondRan = false;
    bus.onChange(() => {
      throw new Error('boom');
    });
    bus.onChange(() => {
      secondRan = true;
    });
    bus.notify(DEFAULT_SETTINGS);
    expect(secondRan).toBe(true);
    expect(spy).toHaveBeenCalledWith('settings listener:', expect.any(Error));
    spy.mockRestore();
  });
  it('the disposer unsubscribes', () => {
    const bus = settingsBus();
    let calls = 0;
    const off = bus.onChange(() => {
      calls++;
    });
    bus.notify(DEFAULT_SETTINGS);
    off();
    bus.notify(DEFAULT_SETTINGS);
    expect(calls).toBe(1);
  });
});

describe('controls.bindings (security review #559, F3)', () => {
  it('keeps real key names and drops anything that is not one', () => {
    const s = parseSettings(
      JSON.stringify({
        version: 1,
        controls: {
          bindings: {
            halt: 'j',
            move: '<img src=x data-pwn=1>',
            smoke: 'F5',
            load: '[',
            unload: 'space',
            mute: 'a'.repeat(200),
          },
        },
      })
    );
    expect(s.controls.bindings).toEqual({ halt: 'j', smoke: 'F5', load: '[', unload: 'space' });
  });
});
