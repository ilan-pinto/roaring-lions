/**
 * The capture conditions a look-dev instrument can be asked for from the command line, shared by the five
 * hero-moment instruments (`blast-captures.ts`, `aa-tracer-capture.ts`, `wreck-captures.ts`,
 * `vehicle-damage-captures.ts`, `dusk-read-captures.ts`; `docs/art/hero-moments.md`, "Capture requests").
 *
 *   --quality=high|medium|low   the render preset, seeded through `musicOffInitScript`'s `video` override
 *                               (the one legal way to set it: `lions.settings` is never written by hand)
 *   --dpr=<n>                   the page's deviceScaleFactor (a screenshot is n x the CSS pixels)
 *   --viewport=<w>x<h>          the photographing viewport, in CSS pixels
 *
 * ABSENT MEANS TODAY. Each instrument passes its own current viewport as the default, the DPR defaults to 1, and
 * an absent `--quality` seeds NOTHING (`videoSeed` returns `{}`, so the seed is exactly `musicOffInitScript(audio)`), so every
 * existing caller and CI step gets the byte-identical page it had before this file existed. An explicit
 * `--quality=high` is NOT the same as absent: it writes `video.quality` into the seed, which is why the
 * difference is kept rather than defaulted away.
 */
import { QUALITIES, type Quality, type Settings } from '../../../packages/app/src/settings';

export interface CaptureConditions {
  readonly viewport: { readonly width: number; readonly height: number };
  readonly dpr: number;
  /** null when `--quality` was not given: the page boots on the app's own default and nothing is seeded. */
  readonly quality: Quality | null;
}

function valueOf(argv: readonly string[], name: string): string | undefined {
  const hit = argv.filter((a) => a.startsWith(`--${name}=`)).at(-1);
  return hit === undefined ? undefined : hit.slice(name.length + 3);
}

/** Parses the three options. Throws on a malformed value, never guesses. */
export function parseCaptureConditions(
  argv: readonly string[],
  defaults: { readonly viewport: { readonly width: number; readonly height: number } }
): CaptureConditions {
  for (const bare of ['--quality', '--dpr', '--viewport']) {
    if (argv.includes(bare)) throw new Error(`${bare} needs a value (${bare}=...)`);
  }
  const q = valueOf(argv, 'quality');
  let quality: Quality | null = null;
  if (q !== undefined) {
    if (!(QUALITIES as readonly string[]).includes(q)) throw new Error(`--quality=${q}: one of ${QUALITIES.join(', ')}`);
    quality = q as Quality;
  }
  const d = valueOf(argv, 'dpr');
  let dpr = 1;
  if (d !== undefined) {
    dpr = Number(d);
    if (!Number.isFinite(dpr) || dpr <= 0 || dpr > 4) throw new Error(`--dpr=${d}: a number in (0, 4]`);
  }
  const v = valueOf(argv, 'viewport');
  let viewport = { width: defaults.viewport.width, height: defaults.viewport.height };
  if (v !== undefined) {
    const m = /^(\d{2,5})x(\d{2,5})$/.exec(v);
    if (m === null) throw new Error(`--viewport=${v}: write <width>x<height>, e.g. 1440x900`);
    viewport = { width: Number(m[1]), height: Number(m[2]) };
  }
  return { viewport, dpr, quality };
}

/**
 * The `video` override a capture page's seed carries: `{}` when no preset was asked for, so
 * `musicOffInitScript(audio, videoSeed(c))` is then byte-identical to `musicOffInitScript(audio)`.
 * Each instrument calls `musicOffInitScript(` itself, at the page it creates: `music-off.test.ts`
 * reads that call off the source within a few lines of every `newPage`/`newContext`, and a wrapper
 * hiding it would blind that guard.
 */
export function videoSeed(c: CaptureConditions): Partial<Settings['video']> {
  return c.quality === null ? {} : { quality: c.quality };
}

/** One line for a sheet or a manifest: what the page was, stated rather than implied. */
export function conditionsLine(c: CaptureConditions): string {
  return `${c.viewport.width}x${c.viewport.height} CSS px at DPR ${c.dpr}, quality ${c.quality ?? 'app default (not seeded)'}`;
}

/** `--burst=` parsed: absent is null (today's per-tick sheet); otherwise ascending, distinct, non-negative ms. */
export function parseBurst(raw: string): number[] | null {
  if (raw === '') return null;
  const ms = raw.split(',').map((x) => Number(x.trim()));
  if (ms.some((m) => !Number.isFinite(m) || m < 0)) throw new Error(`--burst=${raw}: a comma list of offsets in ms`);
  for (let i = 1; i < ms.length; i++) if (ms[i] <= ms[i - 1]) throw new Error(`--burst=${raw}: offsets must ascend`);
  return ms;
}

/** `--tod=` checked against the app's own four values; absent is null (no `&tod`, today's URL). */
export function parseTod(raw: string): string | null {
  if (raw === '') return null;
  if (!['dawn', 'day', 'dusk', 'night'].includes(raw)) throw new Error(`--tod=${raw}: one of dawn, day, dusk, night`);
  return raw;
}
