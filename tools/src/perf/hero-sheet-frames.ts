/**
 * GH-2057 (Visual A9): the ten frames of the hero sheet, as data.
 *
 * One list, read by the capture instrument (`hero-sheet-captures.ts`), the doc
 * (`docs/art/hero-sheet.md`, which restates the same rows for people) and the
 * test that pins both (`hero-sheet-frames.test.ts`). A frame is a gate
 * `Scenario` (`golden-diff/capture-protocol.ts`) plus what it is FOR, so the
 * hero sheet is photographed by the same plumbing the visual gate trusts:
 * boot freeze, absolute target tick, frozen frame loop, repaint at zero
 * elapsed time. Nothing here is a gate; it is the sheet the lead judges.
 *
 * Every frame is at play zoom (camera zoom 1, the zoom a player boots with),
 * on `high`, with the map's own time of day (a frame names `tod=` only where
 * the sheet needs a non-default light, and says so in `proves`).
 */
import type { Scenario } from '../golden-diff/capture-protocol';

/** The plan bar a frame is evidence for (GH-2057's four bars, (a) to (d)). */
export type PlanBar = 'a-lead-sheet' | 'b-three-seconds' | 'c-value' | 'd-one-look';

export interface HeroFrame {
  /** The gate scenario: map or mission, flags, camera, tick, zoom, orders. */
  readonly scenario: Scenario;
  /** The two-digit sheet position, `01` to `10`, and the file stem. */
  readonly slot: string;
  /** What the lead sees in one line. */
  readonly title: string;
  /** What this frame proves, or what it is the worst case for. */
  readonly proves: string;
  /** What it must NOT show: the mixed-look defects the sheet exists to catch. */
  readonly failsIf: string;
}

/** The conditions every frame is shot under. One place, so the manifest cannot drift from the doc. */
export const SHEET_CONDITIONS = {
  /** CSS pixels. The canvas fills it; the PNG is this times `dpr`. */
  viewport: { width: 1920, height: 1080 },
  dpr: 2,
  quality: 'high',
  zoom: 1,
  /** The GPU the lead judges on. A frame shot on anything else is a dry run and is stamped so. */
  gpu: 'metal',
} as const;

/** Tick 60 for the environment frames: the earliest tick the sandbox has settled, so the least has happened. A hostile cell the
 *  recon drone can see draws the force's fire (muzzle and blast lights) on some maps, and the earlier the tick the less of that. */
const SANDBOX_TICK = 60;

export const HERO_FRAMES: readonly HeroFrame[] = [
  {
    slot: '01',
    title: 'Arid town at midday',
    proves:
      'The base look: arid ground, building fabric, roads and groves in one value range, the frame every other frame is judged against.',
    failsIf: 'A building reads as a flat-colour box beside baked-photo ground, or the ground reads as a repeating tile.',
    scenario: {
      id: 'arid-town',
      description: 'beit_sahwan_outskirts @ town_center, tick 200, zoom 1, the map’s own day light.',
      sandboxMap: 'beit_sahwan_outskirts',
      cameraMarker: 'town_center',
      ticks: 200,
      targetTick: 200,
      zoom: 1,
    },
  },
  {
    slot: '02',
    title: 'The column',
    proves:
      'Textured vehicles (Lavi, Eitan, Namer) beside the rigged infantry on the same ground: the one place the photo-baked and the flat-palette assets stand side by side.',
    failsIf: 'A vehicle is visibly lit or saturated differently from the infantry beside it, or its team mark reads louder than its hull.',
    scenario: {
      id: 'kdf-column',
      description: 'beit_sahwan_outskirts, camera tile (4.5, 20.5) on the KDF force, tick 140, zoom 1.',
      sandboxMap: 'beit_sahwan_outskirts',
      cameraTile: [4.5, 20.5],
      ticks: 140,
      targetTick: 140,
      zoom: 1,
    },
  },
  {
    slot: '03',
    title: 'Infantry in open ground',
    proves: 'A squad on bare ground at the zoom a player fights at: silhouette, team colour and ground contact with nothing to hide behind.',
    failsIf: 'A figure floats, sinks into the ground or loses its team colour against the ground tone.',
    scenario: {
      id: 'infantry-open-ground',
      description: 'tutorial_ground @ field, tick 60, zoom 1.',
      sandboxMap: 'tutorial_ground',
      cameraMarker: 'field',
      ticks: 60,
      targetTick: 60,
      zoom: 1,
    },
  },
  {
    slot: '04',
    title: 'Green pasture',
    proves: 'The green theme (Wadi Halam): grass, field edges and trees. The theme most likely to read as a different game from the arid frames.',
    failsIf: 'The pasture reads as a different palette family from frame 01, or the grass field is the busiest thing in the frame.',
    scenario: {
      id: 'green-pasture',
      description: 'wadi_halam_basin, camera tile (6, 24) beside the friendly anchor (3, 24), tick 60, zoom 1.',
      sandboxMap: 'wadi_halam_basin',
      cameraTile: [6, 24],
      ticks: SANDBOX_TICK,
      targetTick: SANDBOX_TICK,
      zoom: 1,
    },
  },
  {
    slot: '05',
    title: 'Highland olive',
    proves: 'The highland theme: terraces, stone and olive groves, the hardest ground to keep readable under units.',
    failsIf: 'Units lose their outline against terrace stone, or the terraces read as stripes of noise at zoom 1.',
    scenario: {
      id: 'highland-crest',
      description: 'long_crest (The Long Crest, 96 x 96), camera tile (22, 22) beside the friendly anchor (20, 20), tick 60, zoom 1.',
      sandboxMap: 'long_crest',
      cameraTile: [22, 22],
      ticks: SANDBOX_TICK,
      targetTick: SANDBOX_TICK,
      zoom: 1,
    },
  },
  {
    slot: '06',
    title: 'Wetland in rain',
    proves: 'The wet look: rain, reeds, darker ground and the wet response of the units, the most different lighting on the sheet.',
    failsIf: 'The rain reads as a screen overlay and not as weather in the world, or units stay dry-looking on wet ground.',
    scenario: {
      id: 'wetland-rain',
      description: 'jebel_matar (rain is automatic on a wetland map), camera tile (24, 42) beside the friendly anchor (24, 45), tick 60, zoom 1.',
      sandboxMap: 'jebel_matar',
      cameraTile: [24, 42],
      ticks: SANDBOX_TICK,
      targetTick: SANDBOX_TICK,
      zoom: 1,
    },
  },
  {
    slot: '07',
    title: 'Village at dusk',
    proves: 'Time-of-day grading with the valley backdrop kit in frame: warm low light on buildings and units, the value gate at its lowest key.',
    failsIf: 'Units fall below the ground in value (they vanish), or the backdrop kit has a different grade from the playable ground.',
    scenario: {
      id: 'village-dusk',
      description: 'wadi_halam_4 with tod=dusk, camera tile (12, 21) beside the friendly anchor (9, 21), tick 60, zoom 1.',
      sandboxMap: 'wadi_halam_4',
      sandboxFlags: ['tod=dusk'],
      cameraTile: [12, 21],
      ticks: SANDBOX_TICK,
      targetTick: SANDBOX_TICK,
      zoom: 1,
    },
  },
  {
    slot: '08',
    title: 'Firefight by day',
    proves: 'Real combat in a real mission: tracers, impacts, smoke, wrecks and the response of buildings, the frame with the most effects in it.',
    failsIf: 'An effect is brighter than the unit it is on, a muzzle flash or blast hides the squad that caused it, or smoke flattens the value of the whole frame.',
    scenario: {
      id: 'firefight-day',
      description:
        'beit_sahwan_3_clearance, attackMove queued at tick 20 for ids 0 to 7, tick 600, camera tile (21, 21), zoom 1 (the gate’s `combat` orders at play zoom).',
      mission: 'beit_sahwan_3_clearance',
      cameraTile: [21, 21],
      ticks: 600,
      targetTick: 600,
      zoom: 1,
      orders: {
        atTick: 20,
        commands: [
          "window.__lions.sim.queueCommand({ kind: 'attackMove', ids: [0,1,2,3,4,5,6,7], " +
            'x: Math.round(20 * 65536), y: Math.round(20 * 65536) });',
        ],
      },
    },
  },
  {
    slot: '09',
    title: 'The column at dusk',
    proves: 'Frame 02 under the dusk grade: the same vehicles and infantry, so the lead can see the grade change nothing but the light.',
    failsIf: 'A textured vehicle and an untextured one grade differently, or a team mark reads brighter than the dusk sky.',
    scenario: {
      id: 'column-dusk',
      description: 'The `kdf-column` framing with tod=dusk: beit_sahwan_outskirts, camera tile (4.5, 20.5), tick 140, zoom 1.',
      sandboxMap: 'beit_sahwan_outskirts',
      sandboxFlags: ['tod=dusk'],
      cameraTile: [4.5, 20.5],
      ticks: 140,
      targetTick: 140,
      zoom: 1,
    },
  },
  {
    slot: '10',
    title: 'Rubble and aftermath',
    proves: 'What a fight leaves behind: collapsed houses, dust and debris on the ground. The persistent marks the player lives with for the rest of a mission.',
    failsIf: 'Rubble reads as a flat grey patch, or the debris is a different material family from the standing buildings beside it.',
    scenario: {
      id: 'rubble-aftermath',
      description: 'qarn_hadid with the rubble showcase, camera tile (41, 27), tick 300, zoom 1. The camera clamps at the map edge, so the force stays at the left edge of the frame.',
      sandboxMap: 'qarn_hadid',
      sandboxFlags: ['rubble'],
      cameraTile: [41, 27],
      ticks: 300,
      targetTick: 300,
      zoom: 1,
    },
  },
];

/**
 * The 3-second test frames, IN ORDER (plan bar (b)). Chosen as the three most
 * likely to expose a seam: the neutral world first, the busiest frame second
 * (effects are what people call "AI" when they are wrong), the graded frame
 * with mixed vehicle and infantry last. The test never shows the frame ids.
 */
export const THREE_SECOND_FRAMES: readonly string[] = ['arid-town', 'firefight-day', 'column-dusk'];

/** The prompt, verbatim. Read aloud once, after the third frame; never before the first. */
export const THREE_SECOND_PROMPT = 'What do you notice?';

/** The follow-up, asked ONLY if the first answer names no genre or origin. Verbatim. */
export const THREE_SECOND_FOLLOW_UP = 'Anything else?';

/** Seconds each frame stays on screen. */
export const THREE_SECOND_SECONDS = 3;

/** The words a tester can say that fail plan bar (b); matched by a person reading the notes, not by a regex. */
export const FAIL_WORDS: readonly string[] = ['AI', 'AI-generated', 'asset flip', 'asset-flip', 'stock assets', 'Unity assets', 'looks generated'];

export function frameById(id: string): HeroFrame {
  const f = HERO_FRAMES.find((h) => h.scenario.id === id);
  if (f === undefined) throw new Error(`hero-sheet: no frame with id "${id}"`);
  return f;
}

/** The file stem a frame is written under: `01-arid-town`. */
export function frameStem(f: HeroFrame): string {
  return `${f.slot}-${f.scenario.id}`;
}

/** One line of the conditions, printed under every frame in the manifest and the doc. */
export function conditionsLine(f: HeroFrame): string {
  const s = f.scenario;
  const where = s.mission !== undefined ? `mission=${s.mission}` : `sandbox=${s.sandboxMap}`;
  const flags = (s.sandboxFlags ?? []).map((x) => `&${x}`).join('');
  const cam = s.cameraTile !== undefined ? `tile (${s.cameraTile[0]}, ${s.cameraTile[1]})` : `marker ${s.cameraMarker}`;
  return `${where}${flags}, ${cam}, tick ${s.targetTick ?? s.ticks}, zoom ${s.zoom}`;
}

/** Which GPU path a run is on. `metal` is the only one the lead judges; `swiftshader` is a dry run for the author's own check. */
export type SheetGpu = 'metal' | 'swiftshader';

const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|software|no-webgl|no-debug-renderer-info/i;

/**
 * The refusal that makes "captured on Metal" a fact and not a flag: a `--gpu=metal` run whose page reports a software
 * rasteriser (or any renderer string with no "Metal" in it) writes nothing. `null` is a pass.
 */
export function gpuRefusal(mode: SheetGpu, unmaskedRenderer: string): string | null {
  if (mode === 'swiftshader') return null;
  if (SOFTWARE_RENDERER.test(unmaskedRenderer)) {
    return `--gpu=metal, but the page's renderer reads "${unmaskedRenderer}" (software). Run this on the Mac, or pass --gpu=swiftshader for a dry run that is not evidence.`;
  }
  if (!/metal/i.test(unmaskedRenderer)) {
    return `--gpu=metal, but the page's renderer reads "${unmaskedRenderer}", which does not name Metal. Nothing was written.`;
  }
  return null;
}

/** `--only=01,rubble-aftermath` -> frames, in sheet order. Throws on a name that is not a frame (a typo must not shoot nothing). */
export function selectFrames(only: string | undefined): readonly HeroFrame[] {
  if (only === undefined || only === '') return HERO_FRAMES;
  const want = only.split(',').map((x) => x.trim()).filter((x) => x !== '');
  for (const w of want) {
    if (!HERO_FRAMES.some((f) => f.slot === w || f.scenario.id === w)) {
      throw new Error(`hero-sheet: --only names "${w}", which is not a slot (01-10) or a frame id`);
    }
  }
  return HERO_FRAMES.filter((f) => want.includes(f.slot) || want.includes(f.scenario.id));
}

/**
 * Run inside the page before the photograph: the HUD, the minimap, the alert feed and every selection and hover go, so the
 * sheet holds the world and nothing else. 
 */
export const HIDE_CHROME_STATEMENTS = `
{
  const st = document.createElement('style');
  st.textContent = '.rl-feed{display:none !important}';
  document.head.appendChild(st);
  const cv = document.querySelector('canvas');
  for (let n = cv; n && n !== document.body; n = n.parentElement) {
    for (const sib of Array.from(n.parentElement.children)) if (sib !== n) sib.style.display = 'none';
  }
  window.__lions.sel([]);
  window.__lions.hover(-1000, -1000);
  window.__lions.renderer.setDebugLayerVisible('fog', false);
}`;

/** What one captured frame wrote beside its PNG. */
export interface FrameRecord {
  readonly slot: string;
  readonly id: string;
  readonly title: string;
  readonly conditions: string;
  readonly file: string;
  readonly sha256: string;
  readonly url: string;
  readonly tick: number;
  readonly camera: { x: number; y: number; zoom: number };
  readonly rect: { x: number; y: number; w: number; h: number };
  readonly dpr: number;
  readonly viewport: { width: number; height: number };
  readonly quality: string;
  readonly gpu: string;
  readonly backend: string;
  /** False on a dry run: the lead does not judge it. */
  readonly evidence: boolean;
}

/** Why a captured frame is refused after the fact: it is not the frame the doc promised. `null` is a pass. */
export function frameRefusal(f: HeroFrame, got: { tick: number; camera: { zoom: number }; dpr: number }): string | null {
  const want = f.scenario.targetTick ?? f.scenario.ticks;
  if (got.tick !== want) return `${f.scenario.id}: shot at tick ${got.tick}, the sheet says ${want}`;
  if (got.camera.zoom !== SHEET_CONDITIONS.zoom) return `${f.scenario.id}: shot at zoom ${got.camera.zoom}, the sheet says ${SHEET_CONDITIONS.zoom}`;
  return null;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The contact sheet the lead opens: every frame, full width, its conditions and its failure test under it. No script, no external file. */
export function sheetHtml(records: readonly FrameRecord[], notShot: readonly string[]): string {
  const dry = records.some((r) => !r.evidence);
  const cells = records
    .map((r) => {
      const f = frameById(r.id);
      return `<figure><img src="${esc(r.file)}" alt="${esc(r.title)}"><figcaption><b>${esc(r.slot)} ${esc(r.title)}</b><br>${esc(r.conditions)}<br>${esc(r.gpu)}, ${r.viewport.width}x${r.viewport.height} at DPR ${r.dpr}, ${esc(r.quality)}<br><i>Proves:</i> ${esc(f.proves)}<br><i>Fails if:</i> ${esc(f.failsIf)}</figcaption></figure>`;
    })
    .join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Hero sheet</title>
<style>
:root{color-scheme:light dark;--bg:#fff;--ink:#1a1a1a;--warn:#b00020}
@media (prefers-color-scheme:dark){:root{--bg:#161616;--ink:#e8e8e8;--warn:#ff6b6b}}
body{margin:0;padding:16px;background:var(--bg);color:var(--ink);font:14px/1.45 system-ui,sans-serif}
figure{margin:0 0 24px}img{width:100%;height:auto;display:block}figcaption{padding-top:6px;max-width:80ch}
.warn{color:var(--warn);font-weight:700}
</style></head><body>
<h1>Hero sheet, ${records.length} frame${records.length === 1 ? '' : 's'}</h1>
${dry ? '<p class="warn">DRY RUN. Not shot on Metal. Not evidence for the lead.</p>' : ''}
${cells}
<h2>Not shot</h2><ul>${notShot.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
</body></html>
`;
}
