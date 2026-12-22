/**
 * GH-2831 (the trailer's T1 capture tool, from the trailer design GH-2798, section 3): the pure half of
 * `trailer-capture.ts`. No browser, no page, no file system: the shot data's shape and its checks against the shipped
 * content, the eased camera, the frame schedule, the refusals and the encoder's arguments. `trailer-shots.test.ts` drives it
 * with literals and validates `docs/trailer/shots.json` against the content on disk.
 *
 * A shot is data (`docs/trailer/shots.json`): a route with no query string, a command script by time, a window, eased camera
 * keys and the unit types that must be in frame at the peak. Times are SECONDS in the file, because the design and the cut
 * speak seconds; every one converts to a whole sim tick (20 a second) here, and nothing else rounds.
 */

export const TICKS_PER_SECOND = 20;
/** Three interpolated paints a tick: 60 fps on the sim clock (design 3.3). */
export const PAINTS_PER_TICK = 3;
/** The presentation milliseconds each paint hands `renderer.frame`: one tick's 50 ms over three paints. */
export const PAINT_MS = 1000 / TICKS_PER_SECOND / PAINTS_PER_TICK;
export const FPS = TICKS_PER_SECOND * PAINTS_PER_TICK;
/** The player's camera range (`packages/app/src/ui/camera-input.ts`); a shot never leaves it (design section 2). */
export const ZOOM_MIN = 0.35;
export const ZOOM_MAX = 2.5;
/** One second of handle at each end of a shot's cut length (design section 2). */
export const HANDLE_S = 1;
/** The drawing buffer every frame is taken at: a 1920x1080 viewport at DPR 2 (design 3.1). */
export const VIEWPORT = { width: 1920, height: 1080 } as const;
export const DPR = 2;
export const BUFFER = { width: VIEWPORT.width * DPR, height: VIEWPORT.height * DPR } as const;

export type SupportKind = 'smoke_screen' | 'mortar_barrage' | 'drone_sweep' | 'air_strike';
const SUPPORT_KINDS: readonly SupportKind[] = ['smoke_screen', 'mortar_barrage', 'drone_sweep', 'air_strike'];

/** A place: a marker of the mission's map, or tile coordinates. */
export type Place = string | readonly [number, number];

export type ShotCommand =
  | { readonly at_s: number; readonly kind: 'move' | 'attackMove'; readonly units: readonly string[]; readonly to: Place; readonly formation?: string }
  | { readonly at_s: number; readonly kind: 'garrison'; readonly units: readonly string[]; readonly structure_at: readonly [number, number] }
  | { readonly at_s: number; readonly kind: 'demolish'; readonly units: readonly string[]; readonly structure_at: readonly [number, number] }
  /** A runtime command. Queued at the first tick from `at_s` at which the runtime's own `canSupport` says yes, up to
   *  `until_s`; never yes by then is a refusal (the runtime would refuse it silently, `applyQueued`). */
  | { readonly at_s: number; readonly kind: 'support'; readonly support: SupportKind; readonly to: Place; readonly until_s: number };

export interface CameraKey {
  readonly at_s: number;
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

interface ShotBase {
  readonly id: string;
  /** Position in the cut, 1-based. */
  readonly cut: number;
  /** The shot's length in the cut, seconds; the window adds a handle at each end. */
  readonly length_s: number;
  readonly sells: string;
}
export interface MissionShot extends ShotBase {
  readonly source: 'mission';
  readonly mission: string;
  readonly from_s: number;
  readonly peak_s: number;
  readonly to_s: number;
  readonly commands: readonly ShotCommand[];
  readonly camera: readonly CameraKey[];
  readonly in_frame: readonly string[];
}
/** The garage turntable (shot 12): the bay as the brigade screen shows it, the yaw set per frame from `yaw`. */
export interface GarageShot extends ShotBase {
  readonly source: 'garage';
  readonly unit: string;
  readonly yaw: readonly { readonly at_s: number; readonly deg: number }[];
}
/** The menu plate (shot 15): made by `pnpm plate:host`, not by this tool; the title is laid over it in the edit. */
export interface PlateShot extends ShotBase {
  readonly source: 'plate';
}
export type Shot = MissionShot | GarageShot | PlateShot;

/** What the checks need to know about the shipped content, gathered by the caller (the test reads it off disk). */
export interface ContentFacts {
  readonly units: ReadonlySet<string>;
  readonly formations: ReadonlySet<string>;
  readonly missions: ReadonlyMap<string, MissionFacts>;
}
export interface MissionFacts {
  readonly timeLimitS: number;
  readonly width: number;
  readonly height: number;
  readonly markers: ReadonlyMap<string, readonly [number, number]>;
  /** Side 0's unit types: the starting force and every reinforcement. A command names only these. */
  readonly ownTypes: ReadonlySet<string>;
  /** The structure symbol at a tile (`null` when none): the map's grid, then the mission's own placed structures. */
  structureAt(x: number, y: number): { readonly symbol: string; readonly garrisonSlots: number; readonly perTile: boolean } | null;
}

export const toTick = (s: number): number => Math.round(s * TICKS_PER_SECOND);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPair = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]);
const isStrList = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.every((s) => typeof s === 'string');
/** A whole tick, so nothing downstream rounds. */
const onTick = (s: number): boolean => Math.abs(s * TICKS_PER_SECOND - Math.round(s * TICKS_PER_SECOND)) < 1e-9;

/**
 * Checks the shot file against its shape and the shipped content. Returns every problem found (an empty list is a clean
 * file), never throws on bad input: a reader sees all of a file's errors at once.
 */
export function shotErrors(raw: unknown, facts: ContentFacts): string[] {
  const errs: string[] = [];
  if (!isObj(raw) || !Array.isArray(raw.shots)) return ['the file must be an object with a "shots" array'];
  const shots = raw.shots as unknown[];
  const ids = new Set<string>();
  shots.forEach((s, i) => {
    const where = `shots[${i}]`;
    if (!isObj(s)) return void errs.push(`${where}: not an object`);
    const id = typeof s.id === 'string' && /^s\d\d_[a-z0-9_]+$/.test(s.id) ? s.id : null;
    if (id === null) errs.push(`${where}: id must read s<NN>_<name>`);
    else if (ids.has(id)) errs.push(`${where}: duplicate id ${id}`);
    else ids.add(id);
    const at = id ?? where;
    if (s.cut !== i + 1) errs.push(`${at}: cut must be ${i + 1} (the file is in cut order)`);
    if (id !== null && Number(id.slice(1, 3)) !== i + 1) errs.push(`${at}: the id's number must be its cut position ${i + 1}`);
    if (!isNum(s.length_s) || s.length_s <= 0) errs.push(`${at}: length_s must be a positive number`);
    if (typeof s.sells !== 'string' || s.sells.length < 3) errs.push(`${at}: sells must say what the shot sells`);
    if (s.source === 'mission') errs.push(...missionShotErrors(s, at, facts));
    else if (s.source === 'garage') {
      if (typeof s.unit !== 'string' || !facts.units.has(s.unit)) errs.push(`${at}: garage unit ${String(s.unit)} is not a shipped unit`);
      const yaw = s.yaw;
      if (!Array.isArray(yaw) || yaw.length < 2) errs.push(`${at}: yaw needs at least two keys`);
      else {
        if (!yaw.every((k) => isObj(k) && isNum(k.at_s) && isNum(k.deg))) errs.push(`${at}: every yaw key is { at_s, deg }`);
        else {
          const ks = yaw as { at_s: number; deg: number }[];
          if (ks[0].at_s !== 0) errs.push(`${at}: the first yaw key is at 0 s`);
          if (isNum(s.length_s) && ks[ks.length - 1].at_s !== s.length_s + 2 * HANDLE_S) errs.push(`${at}: the last yaw key is at length_s + two handles`);
          for (let k = 1; k < ks.length; k++) if (ks[k].at_s <= ks[k - 1].at_s) errs.push(`${at}: yaw keys must be in time order`);
        }
      }
    } else if (s.source !== 'plate') errs.push(`${at}: source must be mission, garage or plate`);
  });
  return errs;
}

function missionShotErrors(s: Record<string, unknown>, at: string, facts: ContentFacts): string[] {
  const errs: string[] = [];
  const mission = typeof s.mission === 'string' ? facts.missions.get(s.mission) : undefined;
  if (mission === undefined) return [`${at}: mission ${String(s.mission)} is not a shipped mission`];
  const { from_s: from, peak_s: peak, to_s: to } = s;
  if (!isNum(from) || !isNum(peak) || !isNum(to)) return [`${at}: from_s, peak_s and to_s must be numbers`];
  if (![from, peak, to].every(onTick)) errs.push(`${at}: from_s, peak_s and to_s must fall on a whole tick (1/20 s)`);
  if (!(from > 0 && from < peak && peak < to)) errs.push(`${at}: needs 0 < from_s < peak_s < to_s`);
  if (to > mission.timeLimitS) errs.push(`${at}: to_s ${to} is past the mission's time limit ${mission.timeLimitS} s`);
  if (isNum(s.length_s) && Math.abs(to - from - (s.length_s + 2 * HANDLE_S)) > 1e-9)
    errs.push(`${at}: the window (to_s - from_s = ${to - from} s) must be length_s plus a ${HANDLE_S} s handle at each end`);

  const place = (p: unknown, what: string): void => {
    if (typeof p === 'string') {
      if (!mission.markers.has(p)) errs.push(`${at}: ${what} names marker ${p}, which the map does not have`);
    } else if (isPair(p)) {
      if (p[0] < 0 || p[1] < 0 || p[0] > mission.width || p[1] > mission.height) errs.push(`${at}: ${what} [${p.join(', ')}] is off the map`);
    } else errs.push(`${at}: ${what} must be a marker name or [x, y]`);
  };

  if (!Array.isArray(s.commands)) errs.push(`${at}: commands must be an array`);
  else {
    let last = -Infinity;
    (s.commands as unknown[]).forEach((c, k) => {
      const cw = `${at} commands[${k}]`;
      if (!isObj(c) || !isNum(c.at_s)) return void errs.push(`${cw}: needs at_s`);
      if (!onTick(c.at_s)) errs.push(`${cw}: at_s must fall on a whole tick`);
      if (c.at_s < last) errs.push(`${cw}: commands must be in time order`);
      last = c.at_s;
      if (c.at_s < 0 || c.at_s >= to) errs.push(`${cw}: at_s must be inside [0, to_s)`);
      if (c.kind === 'support') {
        if (!SUPPORT_KINDS.includes(c.support as SupportKind)) errs.push(`${cw}: support must be one of ${SUPPORT_KINDS.join(', ')}`);
        place(c.to, `${cw} to`);
        if (!isNum(c.until_s) || c.until_s < c.at_s || c.until_s >= to) errs.push(`${cw}: until_s must be in [at_s, to_s)`);
        return;
      }
      if (!isStrList(c.units)) return void errs.push(`${cw}: units must list unit types`);
      for (const u of c.units) if (!mission.ownTypes.has(u)) errs.push(`${cw}: side 0 fields no ${u} on this mission`);
      if (c.kind === 'move' || c.kind === 'attackMove') {
        place(c.to, `${cw} to`);
        if (c.formation !== undefined && (typeof c.formation !== 'string' || !facts.formations.has(c.formation)))
          errs.push(`${cw}: formation ${String(c.formation)} is not a shipped formation`);
      } else if (c.kind === 'garrison' || c.kind === 'demolish') {
        if (!isPair(c.structure_at)) return void errs.push(`${cw}: structure_at must be [x, y]`);
        const st = mission.structureAt(c.structure_at[0], c.structure_at[1]);
        if (st === null) errs.push(`${cw}: no structure at [${c.structure_at.join(', ')}]`);
        else if (c.kind === 'garrison' && st.garrisonSlots <= 0) errs.push(`${cw}: the structure at [${c.structure_at.join(', ')}] (${st.symbol}) takes no garrison`);
        else if (c.kind === 'demolish' && st.perTile) errs.push(`${cw}: the structure at [${c.structure_at.join(', ')}] (${st.symbol}) is a per-tile run, not a building`);
      } else errs.push(`${cw}: kind must be move, attackMove, garrison, demolish or support`);
    });
  }

  if (!Array.isArray(s.camera) || s.camera.length < 1) errs.push(`${at}: camera needs at least one key`);
  else {
    const keys = s.camera as unknown[];
    if (!keys.every((k) => isObj(k) && isNum(k.at_s) && isNum(k.x) && isNum(k.y) && isNum(k.zoom))) errs.push(`${at}: every camera key is { at_s, x, y, zoom }`);
    else {
      const ks = keys as CameraKey[];
      if (ks[0].at_s > from) errs.push(`${at}: the first camera key must be at or before from_s`);
      // One key is a static camera, held for the whole window; a move must cover the window to its end.
      if (ks.length > 1 && ks[ks.length - 1].at_s < to) errs.push(`${at}: a moving camera's last key must be at or after to_s`);
      for (let k = 1; k < ks.length; k++) if (ks[k].at_s <= ks[k - 1].at_s) errs.push(`${at}: camera keys must be in time order`);
      for (const k of ks) {
        if (k.zoom < ZOOM_MIN || k.zoom > ZOOM_MAX) errs.push(`${at}: camera zoom ${k.zoom} is outside the player's range ${ZOOM_MIN}..${ZOOM_MAX}`);
        if (k.x < 0 || k.y < 0 || k.x > mission.width || k.y > mission.height) errs.push(`${at}: camera key at ${k.at_s} s is off the map`);
      }
    }
  }

  if (!isStrList(s.in_frame)) errs.push(`${at}: in_frame must list unit types`);
  else for (const u of s.in_frame) if (!facts.units.has(u)) errs.push(`${at}: in_frame names ${u}, which is not a shipped unit`);
  return errs;
}

// ------------------------------------------------------------------------------------------------------------ the camera ----

/** Smoothstep: the eased pans and zooms a player's camera makes, with no jump in speed at a key (design section 2). */
const ease = (u: number): number => u * u * (3 - 2 * u);

/** The camera at a time (seconds, fractional): eased between the keys around it, held past either end. */
export function cameraAt(keys: readonly CameraKey[], t: number): { x: number; y: number; zoom: number } {
  if (keys.length === 0) throw new Error('cameraAt: no keys');
  if (t <= keys[0].at_s) return { x: keys[0].x, y: keys[0].y, zoom: keys[0].zoom };
  for (let k = 1; k < keys.length; k++) {
    const a = keys[k - 1], b = keys[k];
    if (t <= b.at_s) {
      const u = ease((t - a.at_s) / (b.at_s - a.at_s));
      return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, zoom: a.zoom + (b.zoom - a.zoom) * u };
    }
  }
  const z = keys[keys.length - 1];
  return { x: z.x, y: z.y, zoom: z.zoom };
}

/** The turntable's yaw at a time, linear between keys (the bay's own spin is a constant rate). */
export function yawAt(keys: readonly { at_s: number; deg: number }[], t: number): number {
  if (t <= keys[0].at_s) return keys[0].deg;
  for (let k = 1; k < keys.length; k++) {
    const a = keys[k - 1], b = keys[k];
    if (t <= b.at_s) return a.deg + ((b.deg - a.deg) * (t - a.at_s)) / (b.at_s - a.at_s);
  }
  return keys[keys.length - 1].deg;
}

// ------------------------------------------------------------------------------------------------------ the schedule ----

/** One painted frame of a motion master: the tick it shows, its alpha, and its time in seconds on the sim clock. */
export interface PaintStep {
  readonly frame: number;
  readonly tick: number;
  readonly alpha: number;
  readonly t: number;
}

/**
 * The motion master's frames: for every tick after `from_s` up to `to_s`, three paints at alpha 1/3, 2/3 and 1. Frame n shows
 * sim time (tick - 1 + alpha) / 20 s, which is the renderer's own `presentationSimMs` (`(tick - 1 + alpha) * 50`), so the
 * frames are evenly spaced at 1/60 s from `from_s` exactly.
 */
export function paintSchedule(fromS: number, toS: number): PaintStep[] {
  const out: PaintStep[] = [];
  const a = toTick(fromS), b = toTick(toS);
  for (let tick = a + 1; tick <= b; tick++)
    for (let p = 1; p <= PAINTS_PER_TICK; p++) {
      const alpha = p / PAINTS_PER_TICK;
      out.push({ frame: out.length, tick, alpha, t: (tick - 1 + alpha) / TICKS_PER_SECOND });
    }
  return out;
}

/** The three stills of `trailer:frames`: head, peak and tail, each a tick. */
export function stillTicks(shot: Pick<MissionShot, 'from_s' | 'peak_s' | 'to_s'>): { name: 'head' | 'peak' | 'tail'; tick: number }[] {
  return [
    { name: 'head', tick: toTick(shot.from_s + HANDLE_S) },
    { name: 'peak', tick: toTick(shot.peak_s) },
    { name: 'tail', tick: toTick(shot.to_s - HANDLE_S) },
  ];
}

/** Still file names grouped by the tick or frame they are taken at. Two stills can share one (a peak on the tail's
 *  tick), and both are written: a map from a tick to ONE name silently dropped the earlier of them. */
export function stillsAt(stills: readonly { readonly at: number; readonly name: string }[]): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const s of stills) out.set(s.at, [...(out.get(s.at) ?? []), s.name]);
  return out;
}

/** The garage shot's three stills, by painted frame (the bay has no sim tick), each with the file name it is written under. */
export function garageStills(window_s: number): Map<number, string[]> {
  const total = Math.round(window_s * FPS);
  return stillsAt([
    { at: Math.round(HANDLE_S * FPS), name: 'head.png' },
    { at: Math.round((window_s / 2) * FPS), name: 'peak.png' },
    { at: total - Math.round(HANDLE_S * FPS), name: 'tail.png' },
  ]);
}

/** The command script as ticks, in queue order (stable for equal ticks). */
export function commandTicks(cmds: readonly ShotCommand[]): { tick: number; index: number; cmd: ShotCommand }[] {
  return cmds.map((cmd, index) => ({ tick: toTick(cmd.at_s), index, cmd })).sort((p, q) => p.tick - q.tick || p.index - q.index);
}

// ------------------------------------------------------------------------------------------------------- the refusals ----
// Each returns null when the condition holds, else the refusal's text. The tool throws on any non-null; the test shows each
// one failing on a constructed input.

/** Design section 1: a shot runs on `/mission/<id>` with NO query string or fragment, since a mission route still reads
 *  presentation A/B flags (`&envlight`, `&duskring`, ...), and the defaults are the shipping look. */
export function routeRefusal(url: string, missionId: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return `not a URL: ${url}`;
  }
  if (u.search !== '' || url.includes('?')) return `a query string on the shot's URL (${url}): a mission route still reads A/B flags, so none is allowed`;
  if (u.hash !== '' || url.includes('#')) return `a fragment on the shot's URL (${url})`;
  if (u.pathname !== `/mission/${missionId}`) return `the shot's URL is ${u.pathname}, not /mission/${missionId}`;
  return null;
}

/** The parts of the `high` preset that tell it from `medium` and `low` (`packages/render/src/quality.ts`, QUALITY_PRESETS),
 *  as literals, so a change to the preset table is a change here too. */
export const HIGH_PRESET_SIGNATURE = { ao: true, shadowMapSize: 4096, bloom: 'quarter' } as const;

/** Design 3.1: every shot is `high`. Reads both the saved setting and what the renderer resolved from it. */
export function presetRefusal(savedQuality: unknown, resolved: unknown): string | null {
  if (savedQuality !== 'high') return `the saved video preset is ${JSON.stringify(savedQuality)}, not "high"`;
  if (!isObj(resolved)) return 'the renderer resolved no quality preset';
  for (const [k, v] of Object.entries(HIGH_PRESET_SIGNATURE))
    if (resolved[k] !== v) return `the renderer resolved ${k} = ${JSON.stringify(resolved[k])}, where "high" has ${JSON.stringify(v)}`;
  return null;
}

/** Design 3.1: nothing selected and nothing hovered in any frame, as the visual gate asserts. */
export function selectionRefusal(state: { selection: readonly number[]; hoverEntity: number }): string | null {
  if (state.selection.length > 0) return `a selection is on (${state.selection.join(', ')})`;
  if (state.hoverEntity !== -1) return `entity ${state.hoverEntity} is hovered`;
  return null;
}

/** The lead's dev server owns 5177 (house rule); a capture never serves there. `claimPort` already refuses a busy port. */
export function portRefusal(port: number): string | null {
  return port === 5177 ? 'port 5177 is the lead\'s dev server: pass --port=<another>' : null;
}

/** Design 3.1 (Q5): no HUD in a frame, only the canvas. Takes what the page reports as visible besides the canvas and its
 *  ancestors. */
export function hudRefusal(visible: readonly string[]): string | null {
  return visible.length === 0 ? null : `HUD still visible over the frame: ${visible.join(', ')}`;
}

/** The frames are the same every run only if the live loop never ran: the boot freeze (`BOOT_FREEZE_INIT_SCRIPT`) must
 *  have landed, and the sim must still be at tick 0 when the tool takes over. */
export function freezeRefusal(tick: number, frozen: boolean): string | null {
  if (!frozen) return 'the boot freeze did not land: the live loop may have ticked on the wall clock';
  if (tick !== 0) return `the sim was at tick ${tick}, not 0, when the tool took over: the live loop ticked before the freeze`;
  return null;
}

/** A GLB that fails to load draws a proxy box beside a console.error naming the file (CLAUDE.md, the three.js backend): any
 *  such error refuses the shot, so a proxy is never photographed. */
export function loadErrorRefusal(consoleErrors: readonly string[]): string | null {
  const bad = consoleErrors.filter((e) => /\.glb\b|mesh|proxy|failed to load/i.test(e));
  return bad.length === 0 ? null : `a model failed to load: ${bad.slice(0, 2).join(' | ')}`;
}

/** The drawing buffer itself is 3840x2160 and live, not only the screenshot (a capped pixel ratio would be upscaled). */
export function bufferRefusal(b: { w: number; h: number; lost: boolean }): string | null {
  if (b.lost) return 'the WebGL context is lost';
  if (b.w !== BUFFER.width || b.h !== BUFFER.height) return `the drawing buffer is ${b.w}x${b.h}, not ${BUFFER.width}x${BUFFER.height}`;
  return null;
}

/** Design 3.1: Metal, as the store shots were; SwiftShader is refused outright. */
export function backendRefusal(unmasked: string): string | null {
  if (/swiftshader/i.test(unmasked)) return `the GPU backend is SwiftShader ("${unmasked}"): a trailer frame needs Metal`;
  if (!/metal/i.test(unmasked)) return `the GPU backend "${unmasked}" does not name Metal`;
  return null;
}

/** Design 3.2: a runtime command the runtime's own check refuses would be dropped silently, so the shot fails loudly. */
export function runtimeRefusal(cmd: { kind: string; support?: string; at_s: number; until_s?: number }, accepted: boolean): string | null {
  if (accepted) return null;
  return `the runtime refused ${cmd.kind}${cmd.support ? ` ${cmd.support}` : ''} at every tick from ${cmd.at_s} s to ${cmd.until_s ?? cmd.at_s} s (canSupport said no)`;
}

/** One living unit as the page reports it at the peak: its type, side, tile position and whether it projects into the
 *  viewport. */
export interface FramedUnit {
  readonly type: string;
  readonly side: number;
  readonly x: number;
  readonly y: number;
  readonly onScreen: boolean;
}

/** Design 3.2: the shot's named types are in frame at the peak tick. The refusal says where each missing type is, so the
 *  author can move the camera or the window. */
export function framingRefusal(required: readonly string[], units: readonly FramedUnit[]): string | null {
  const missing = required.filter((t) => !units.some((u) => u.type === t && u.onScreen));
  if (missing.length === 0) return null;
  const where = missing.map((t) => {
    const alive = units.filter((u) => u.type === t);
    if (alive.length === 0) return `${t} (none alive)`;
    return `${t} (off screen; alive at ${alive.slice(0, 3).map((u) => `${u.x.toFixed(1)},${u.y.toFixed(1)}`).join(' ')})`;
  });
  return `not in frame at the peak: ${where.join('; ')}`;
}

// ------------------------------------------------------------------------------------------------------ the encoder ----

/**
 * The ffmpeg runs that turn a shot's PNG sequence (`frame-00000.png` ...) into its masters (design 3.3): a ProRes 4444 master
 * for the edit, and an H.264 delivery downscaled to 1080p. Arguments only; the tool runs them with the `ffmpeg` on PATH, as
 * the audio tools do.
 */
export function encodeArgs(dir: string, id: string): { master: string[]; delivery: string[] } {
  const input = ['-hide_banner', '-y', '-framerate', String(FPS), '-start_number', '0', '-i', `${dir}/frame-%05d.png`];
  return {
    master: [...input, '-c:v', 'prores_ks', '-profile:v', '4', '-pix_fmt', 'yuva444p10le', `${dir}/${id}-master.mov`],
    delivery: [...input, '-vf', 'scale=1920:1080:flags=lanczos', '-c:v', 'libx264', '-crf', '16', '-preset', 'slow', '-pix_fmt', 'yuv420p', `${dir}/${id}-1080p.mp4`],
  };
}

/** A PNG's pixel size, from its IHDR chunk. */
export function pngSize(buf: Uint8Array): [number, number] {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length < 24 || sig.some((b, i) => buf[i] !== b)) throw new Error('not a PNG');
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return [dv.getUint32(16), dv.getUint32(20)];
}
