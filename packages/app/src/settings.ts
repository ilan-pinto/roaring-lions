/**
 * The player's settings: one JSON object under `lions.settings`, beside the
 * ledger and the brigade account. Parsing is tolerant FIELD BY FIELD — a bad
 * value falls back to its own default and every neighbour survives, because a
 * settings blob that resets wholesale over one bad key teaches the player not
 * to touch settings. Unknown keys are dropped so a downgrade cannot smuggle
 * state forward.
 *
 * `applySettings` is the ONLY writer of the three root hooks the CSS reads:
 * `--ui-scale` (inline overrides theme.css's media steps; absent means auto),
 * `--text-size` (a second multiplier on the rem), `data-motion` and
 * `data-cvd`. The audio gains, the radio effect and the render quality are applied by their
 * owners (main.ts) from the same object.
 */
import type { StorageLike } from './brigade-account';
import { LOCALES, applyLocale } from './i18n/locales';
import { isKeyName } from './input/keymap';
import type { Disposer } from './shell/router';

export type { StorageLike };
export type UiScaleSetting = 'auto' | 0.85 | 1 | 1.15 | 1.4;
export type TextSize = 1 | 1.15 | 1.3;
export type Quality = 'low' | 'medium' | 'high';
export type ColorVision = 'default' | 'deuteranopia' | 'protanopia' | 'tritanopia';
export type CameraSpeed = 0.5 | 1 | 1.5 | 2;

export interface Settings {
  version: 1;
  video: {
    fullscreen: boolean;
    uiScale: UiScaleSetting;
    textSize: TextSize;
    quality: Quality;
    /** Blood on fallen and wounded soldiers and on the ground where they fall (GH-3103, the lead's ruling of 23 Dec 2026). On by default,
     *  for a new player AND for a save from before this field (parsing is field by field, so no `version` bump). Never on civilians:
     *  that is the renderer's gate, not this switch's. Read once, at a mission's boot, like `quality`. */
    blood: boolean;
  };
  audio: {
    master: number;
    music: number;
    sfx: number;
    voice: number;
    /** The walkie-talkie colour on radio voice lines (WP-AU1 N17). On by
     *  default; off leaves them the plain radio band (N13). */
    radio: boolean;
  };
  controls: {
    cameraSpeed: CameraSpeed;
    bindings: Record<string, string>;
    /** Pans the camera when the pointer sits at the edge of the play surface.
     *  Off by default: it fights a player reaching for the minimap or the
     *  dock, and an RTS that starts scrolling when the mouse nears the HUD
     *  reads as broken. */
    edgePan: boolean;
    /** Zooms about the world point under the cursor rather than the screen
     *  centre. On by default: it is what every map application does, and the
     *  alternative is what shipped before this setting existed. */
    zoomToCursor: boolean;
  };
  accessibility: { motion: 'system' | 'reduce'; colorVision: ColorVision; captions: boolean };
  /** First-launch state for the opening cinematic (`ui/cinematics-model.ts`).
   *  `seen` flips once the intro has played to its end or been skipped, and
   *  never flips back: "Replay intro" in Settings plays it on request without
   *  touching the flag. A save from before this field parses as unseen, which
   *  is right -- that player has not seen it -- and costs nothing while no
   *  intro ships, since an absent file is never played. Added without a
   *  `version` bump: parsing is field by field, so an old blob loses nothing. */
  intro: { seen: boolean };
  /** Other players' chat in a versus room (GH-1417 S1). `enabled: false` hides every received line and the input; the room is told
   *  nothing. On by default. Added without a `version` bump: parsing is field by field.
   *  `mask` (GH-1417 S2): whether the word filter's MASK tier replaces swear words with ***. On by default. There is deliberately no
   *  field for the HIDE tier (lead ruling D2: a setting may turn `mask` off, never `hide`), so no stored value can reach it; an
   *  unknown key such as `hide` is dropped by the parse like any other. */
  chat: { enabled: boolean; mask: boolean };
  /** One-time suggestions the player has answered (GH-1413). `software`: the software-rendering line (`ui/software-hint.ts`) was
   *  answered, either way, and is never shown again. Added without a `version` bump: parsing is field by field. */
  hints: { software: boolean };
  language: string;
}

export const SETTINGS_KEY = 'lions.settings';

export const UI_SCALES: readonly UiScaleSetting[] = ['auto', 0.85, 1, 1.15, 1.4];
export const TEXT_SIZES: readonly TextSize[] = [1, 1.15, 1.3];
export const QUALITIES: readonly Quality[] = ['low', 'medium', 'high'];
export const COLOR_VISIONS: readonly ColorVision[] = ['default', 'deuteranopia', 'protanopia', 'tritanopia'];
export const CAMERA_SPEEDS: readonly CameraSpeed[] = [0.5, 1, 1.5, 2];

// Frozen at the TOP level only, deliberately -- `structuredClone` (every
// caller that hands one out) makes a fresh, fully writable object regardless
// of the source's frozen-ness, so this buys nothing there. What it guards
// against is code that reaches for `DEFAULT_SETTINGS` directly instead of
// cloning it first and mutates the shared singleton -- a bug that would
// otherwise corrupt every caller's "defaults" for the rest of the session.
export const DEFAULT_SETTINGS: Settings = Object.freeze<Settings>({
  version: 1,
  video: { fullscreen: false, uiScale: 'auto', textSize: 1, quality: 'high', blood: true },
  audio: { master: 1, music: 1, sfx: 1, voice: 1, radio: true },
  controls: { cameraSpeed: 1, bindings: {}, edgePan: false, zoomToCursor: true },
  accessibility: { motion: 'system', colorVision: 'default', captions: true },
  intro: { seen: false },
  chat: { enabled: true, mask: true },
  hints: { software: false },
  language: 'en',
});

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T,>(allowed: readonly T[], v: unknown, dflt: T): T => (allowed.includes(v as T) ? (v as T) : dflt);
const unit = (v: unknown, dflt: number): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1 ? v : dflt);
const bool = (v: unknown, dflt: boolean): boolean => (typeof v === 'boolean' ? v : dflt);

function bindings(v: unknown): Record<string, string> {
  if (!isRecord(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) if (typeof val === 'string' && isKeyName(val)) out[k] = val;
  return out;
}

export function parseSettings(raw: string | null): Settings {
  if (raw === null) return structuredClone(DEFAULT_SETTINGS);
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
  if (!isRecord(v) || v.version !== 1) return structuredClone(DEFAULT_SETTINGS);
  const d = DEFAULT_SETTINGS;
  const video = isRecord(v.video) ? v.video : {};
  const audio = isRecord(v.audio) ? v.audio : {};
  const controls = isRecord(v.controls) ? v.controls : {};
  const acc = isRecord(v.accessibility) ? v.accessibility : {};
  const intro = isRecord(v.intro) ? v.intro : {};
  const chat = isRecord(v.chat) ? v.chat : {};
  const hints = isRecord(v.hints) ? v.hints : {};
  return {
    version: 1,
    video: {
      fullscreen: bool(video.fullscreen, d.video.fullscreen),
      uiScale: oneOf(UI_SCALES, video.uiScale, d.video.uiScale),
      textSize: oneOf(TEXT_SIZES, video.textSize, d.video.textSize),
      quality: oneOf(QUALITIES, video.quality, d.video.quality),
      blood: bool(video.blood, d.video.blood),
    },
    audio: {
      master: unit(audio.master, d.audio.master),
      music: unit(audio.music, d.audio.music),
      sfx: unit(audio.sfx, d.audio.sfx),
      voice: unit(audio.voice, d.audio.voice),
      radio: bool(audio.radio, d.audio.radio),
    },
    controls: {
      cameraSpeed: oneOf(CAMERA_SPEEDS, controls.cameraSpeed, d.controls.cameraSpeed),
      bindings: bindings(controls.bindings),
      edgePan: bool(controls.edgePan, d.controls.edgePan),
      zoomToCursor: bool(controls.zoomToCursor, d.controls.zoomToCursor),
    },
    accessibility: {
      motion: oneOf(['system', 'reduce'] as const, acc.motion, 'system'),
      colorVision: oneOf(COLOR_VISIONS, acc.colorVision, 'default'),
      captions: bool(acc.captions, d.accessibility.captions),
    },
    intro: { seen: bool(intro.seen, d.intro.seen) },
    chat: { enabled: bool(chat.enabled, d.chat.enabled), mask: bool(chat.mask, d.chat.mask) },
    hints: { software: bool(hints.software, d.hints.software) },
    language: typeof v.language === 'string' && LOCALES.some((l) => l.id === v.language) ? v.language : 'en',
  };
}

export function loadSettings(store: StorageLike | null): Settings {
  if (!store) return structuredClone(DEFAULT_SETTINGS);
  try {
    return parseSettings(store.getItem(SETTINGS_KEY));
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(store: StorageLike | null, s: Settings): void {
  if (!store) return;
  try {
    store.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // A blocked store keeps this session's settings in memory; nothing to say.
  }
}

/** `sessionLang` is this load's `?lang=`/`?pseudo=rtl` override (`sessionLangOverride`, i18n/locales.ts): when present it
 *  wins over the stored `language`, so a settings change never drops a session-only locale (GH-1413 review F2). */
export function applySettings(s: Settings, root: HTMLElement, sessionLang: string | null = null): void {
  if (s.video.uiScale === 'auto') root.style.removeProperty('--ui-scale');
  else root.style.setProperty('--ui-scale', String(s.video.uiScale));
  root.style.setProperty('--text-size', String(s.video.textSize));
  root.dataset.motion = s.accessibility.motion;
  root.dataset.cvd = s.accessibility.colorVision;
  if (sessionLang === null) root.setAttribute('lang', s.language);
  else applyLocale(root, sessionLang);
}

export interface SettingsBus {
  /** Subscribe; returns the unsubscribe. */
  onChange(fn: (s: Settings) => void): Disposer;
  /** Call every subscriber with `s`, in subscription order. */
  notify(s: Settings): void;
}

/**
 * A plain pub/sub for "settings changed", pulled out of `main.ts` so it can
 * be unit-tested without booting the shell. `main.ts`'s `settingsDeps.set`
 * calls `notify` once it has persisted and applied; Task 5 (live-previewing a
 * rebind) and Task 6 (the pause menu, a SECOND mount of the settings panel
 * over a running mission) both subscribe through `onChange`.
 *
 * `notify` isolates each listener: one that throws is logged and skipped, not
 * left to abort every listener registered after it. A settings screen with
 * two independent subscribers (the panel itself and, later, the keymap's live
 * preview) must not have one subscriber's bug silently starve the other.
 */
export function settingsBus(): SettingsBus {
  const listeners = new Set<(s: Settings) => void>();
  return {
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    notify(s) {
      for (const fn of listeners) {
        try {
          fn(s);
        } catch (err) {
          console.error('settings listener:', err);
        }
      }
    },
  };
}
