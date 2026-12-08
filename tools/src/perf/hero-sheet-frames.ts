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
import { captureScript, type Scenario } from '../golden-diff/capture-protocol';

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
  /**
   * True holds the frame to `MAX_VOID_FRACTION` of off-map void: a capture with more is refused by name. Set on all ten
   * frames, so the lead judges one consistent sheet; `mapCoverage` is recorded on every frame either way.
   */
  readonly limitVoid?: boolean;
  /**
   * The box (tile coordinates, buildings whose centre is inside) a frame demolishes before it is shot. A frame that sets it is
   * REFUSED unless the page reports (`window.__heroProbe`) that structures alive in the box dropped and that none of the dead
   * still stands as a mesh: round 3 on Metal drew ten buildings standing and no rubble, and nothing said so.
   */
  readonly demolishes?: DemolitionBox;
  /**
   * True on a frame that must be shot inside an active exchange. The page counts the sim's `fire` events as they reach the renderer
   * and the instrument reads the tally back (`FireProbe`): a frame with fewer than `MIN_FIRE_EVENTS_WITHIN_10` fire events within
   * +-10 ticks of its tick is refused by name.
   */
  readonly exchange?: boolean;
}

/** Fire events within +-10 ticks of the capture tick, read back from the page: the ten ticks up to it, and the ten after the photograph. */
export interface FireProbe {
  readonly before: number;
  readonly after: number;
  readonly within10: number;
}

/** Frame 08 is refused with fewer than this many `fire` events within +-10 ticks of its tick ("several units firing"; tick 283 has 36). */
export const MIN_FIRE_EVENTS_WITHIN_10 = 20;

/**
 * Page statements that tally every `fire` event the renderer is handed, by tick, into `window.__heroFire` (installed once, before the
 * advance). The count is read after the photograph by `FIRE_READ_EXPRESSION`.
 */
export const FIRE_HOOK_STATEMENTS =
  `{ const L = window.__lions; const r = L.renderer; window.__heroFire = {}; const o = r.onEvents.bind(r); ` +
  `r.onEvents = (evs) => { for (const e of evs) if (e.kind === 'fire') window.__heroFire[L.sim.tickCount] = (window.__heroFire[L.sim.tickCount] || 0) + 1; return o(evs); }; }`;

/** Run AFTER the photograph: runs ten more ticks (the picture is already taken) and returns the fire events in [T-10, T] and (T, T+10]. */
export const FIRE_READ_EXPRESSION =
  `(() => { const L = window.__lions; const T = L.sim.tickCount; L.step(10); const f = window.__heroFire; let before = 0, after = 0; ` +
  `for (const k of Object.keys(f)) { const t = Number(k); if (t >= T - 10 && t <= T) before += f[k]; else if (t > T && t <= T + 10) after += f[k]; } ` +
  `return { before, after, within10: before + after }; })()`;

export interface DemolitionBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

/** What the demolition left in the page, read back after the photograph (`window.__heroProbe`). */
export interface DemolitionProbe {
  /** Structures whose centre is inside the box (alive or not) when the order ran. */
  readonly inBox: number;
  /** Structures alive in the box before the order, and after the one tick that carries it out. */
  readonly aliveBefore: number;
  readonly aliveAfter: number;
  /** Dead structures in the box still drawn as their standing mesh after the settle (a wreck that never swapped in). */
  readonly standingAfterSettle: number;
  /** Wall-clock milliseconds the script waited, past the 100 frames, for the wreck swap (the wreck's textures decode off the frame loop). */
  readonly waitedMs: number;
  /** The structures the order brought down and the ones standing within 10 tiles of the box afterwards: type id and centre tile. */
  readonly destroyed: readonly { type: string; x: number; y: number }[];
  readonly survivors: readonly { type: string; x: number; y: number }[];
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

/**
 * Frame 08's tick, chosen from the sim's own fire events. The mission fires in two bursts only: ticks 263 to 327 and 410 to 424
 * (a survey of `beit_sahwan_3_clearance` with the attack-move queued at tick 20, run to tick 1400, counting `fire` events per tick;
 * the sim is deterministic, so the survey holds on any GPU). Tick 520, the round 1-3 choice, has NO fire event within 10 ticks of it:
 * the Metal run photographed a column halted under no fire. Tick 283 has 36 fire events within +-10 ticks (15 in the ten ticks to it,
 * 21 in the ten after) and is inside the heaviest stretch (tick 280 to 295).
 */
const FIREFIGHT_TICK = 283;

/** Frame 10's demolition box: the two apartment blocks, the houses, the arcade and the sheds of beit_sahwan_outskirts. */
export const RUBBLE_BOX: DemolitionBox = { minX: 20, maxX: 40, minY: 24, maxY: 40 };

/**
 * Page statements (a block; the script is async) that demolish every building whose centre is inside `box` and settle the picture:
 *  1. count the structures alive in the box, `sim.debugDestroyStructure` each, run the ONE tick that carries it out, count again;
 *  2. 100 frames of 50 ms: the shroud (2.4 s) and the swap hold (420 ms) run on the FRAME clock, which `step(n)` barely advances;
 *  3. WAIT ON THE WALL CLOCK until no dead structure in the box still stands as a mesh. A wreck whose textures are still encoded
 *     keeps the standing clone until they decode (GH-469, `coldWreckTypes`), and the decode is a promise: no number of frames
 *     run in one script task lets it resolve. Round 3 on Metal photographed ten buildings standing and no rubble for this reason;
 *  4. 100 more frames, so the wreck's settle (a growth on the frame clock) has finished;
 *  5. write the probe (`window.__heroProbe`, a `DemolitionProbe`) the instrument reads back and holds the frame to.
 */
export function demolitionStatements(box: DemolitionBox): string {
  return (
    `{ const L = window.__lions; const s = L.sim; const r = L.renderer; ` +
    `const ids = []; for (let i = 0; i < s.structureCount; i++) { const x = s.structures.cx[i] / 65536, y = s.structures.cy[i] / 65536; ` +
    `if (x >= ${box.minX} && x <= ${box.maxX} && y >= ${box.minY} && y <= ${box.maxY}) ids.push(i); } ` +
    `const alive = () => ids.filter((i) => s.structures.alive[i] === 1).length; ` +
    `const standing = () => ids.filter((i) => s.structures.alive[i] !== 1 && (r.buildingMeshIdleEntities.has(i) || r.structureInstances.hasIdle(i))).length; ` +
    `const aliveBefore = alive(); for (const i of ids) s.debugDestroyStructure(i); L.step(1); const aliveAfter = alive(); ` +
    `for (let k = 0; k < 100; k++) r.frame(1, 50); ` +
    `let waitedMs = 0; while (standing() > 0 && waitedMs < 20000) { await new Promise((res) => setTimeout(res, 100)); waitedMs += 100; r.frame(1, 50); } ` +
    `for (let k = 0; k < 100; k++) r.frame(1, 50); ` +
    `const at = (i) => ({ type: s.structureTypes[s.structures.typeIdx[i]].id, x: Math.round(s.structures.cx[i] / 655.36) / 100, y: Math.round(s.structures.cy[i] / 655.36) / 100 }); ` +
    `const near = []; for (let i = 0; i < s.structureCount; i++) { if (ids.includes(i) || s.structures.alive[i] !== 1) continue; const x = s.structures.cx[i] / 65536, y = s.structures.cy[i] / 65536; ` +
    `if (x >= ${box.minX} - 10 && x <= ${box.maxX} + 10 && y >= ${box.minY} - 10 && y <= ${box.maxY} + 10) near.push(i); } ` +
    `window.__heroProbe = { inBox: ids.length, aliveBefore, aliveAfter, standingAfterSettle: standing(), waitedMs, destroyed: ids.map(at), survivors: near.map(at) }; }`
  );
}

export const HERO_FRAMES: readonly HeroFrame[] = [
  {
    slot: '01',
    limitVoid: true,
    title: 'Arid town at midday',
    proves:
      'The base look: arid ground, building fabric, roads and groves in one value range, the frame every other frame is judged against.',
    failsIf: 'A building reads as a flat-colour box beside baked-photo ground, or the ground reads as a repeating tile.',
    scenario: {
      id: 'arid-town',
      description:
        'bir_tarsha (a second arid town: houses, sheds, an apartment block and a cross road), camera tile (27, 24), tick 200, zoom 1, the map’s own day light.',
      sandboxMap: 'bir_tarsha',
      cameraTile: [27, 24],
      ticks: 200,
      targetTick: 200,
      zoom: 1,
    },
  },
  {
    slot: '02',
    limitVoid: true,
    title: 'The column',
    proves:
      'Textured vehicles (Lavi, Eitan, Namer) beside the rigged infantry on the same ground: the one place the photo-baked and the flat-palette assets stand side by side.',
    failsIf: 'A vehicle is visibly lit or saturated differently from the infantry beside it, or its team mark reads louder than its hull.',
    scenario: {
      id: 'kdf-column',
      description: 'beit_sahwan_outskirts, camera tile (20, 26) with the whole KDF force in the upper left, tick 140, zoom 1.',
      sandboxMap: 'beit_sahwan_outskirts',
      cameraTile: [20, 26],
      ticks: 140,
      targetTick: 140,
      zoom: 1,
    },
  },
  {
    slot: '03',
    limitVoid: true,
    title: 'Infantry in open ground',
    proves: 'A squad on bare ground at the zoom a player fights at: silhouette, team colour and ground contact with nothing to hide behind.',
    failsIf: 'A figure floats, sinks into the ground or loses its team colour against the ground tone.',
    scenario: {
      id: 'infantry-open-ground',
      description: 'tutorial_ground, camera tile (20, 24): the squad at the left of an open field, tick 60, zoom 1.',
      sandboxMap: 'tutorial_ground',
      cameraTile: [20, 24],
      ticks: 60,
      targetTick: 60,
      zoom: 1,
    },
  },
  {
    slot: '04',
    limitVoid: true,
    title: 'Green pasture',
    proves: 'The green theme (Wadi Halam): grass, field edges and trees. The theme most likely to read as a different game from the arid frames.',
    failsIf: 'The pasture reads as a different palette family from frame 01, or the grass field is the busiest thing in the frame.',
    scenario: {
      id: 'green-pasture',
      description: 'wadi_halam_basin, camera tile (22, 24): the force at the left edge, the pasture filling the frame, tick 60, zoom 1.',
      sandboxMap: 'wadi_halam_basin',
      cameraTile: [22, 24],
      ticks: SANDBOX_TICK,
      targetTick: SANDBOX_TICK,
      zoom: 1,
    },
  },
  {
    slot: '05',
    limitVoid: true,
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
    limitVoid: true,
    title: 'Wetland in rain',
    proves: 'The wet look: rain, reeds, darker ground and the wet response of the units, the most different lighting on the sheet.',
    failsIf: 'The rain reads as a screen overlay and not as weather in the world, or units stay dry-looking on wet ground.',
    scenario: {
      id: 'wetland-rain',
      description: 'jebel_matar (rain is automatic on a wetland map), camera tile (24, 26): the force at the foot of the frame, the wet ground above it, tick 60, zoom 1.',
      sandboxMap: 'jebel_matar',
      cameraTile: [24, 26],
      ticks: SANDBOX_TICK,
      targetTick: SANDBOX_TICK,
      zoom: 1,
    },
  },
  {
    slot: '07',
    limitVoid: true,
    title: 'Village at dusk',
    proves: 'Time-of-day grading with the valley backdrop kit in frame: warm low light on buildings and units, the value gate at its lowest key.',
    failsIf: 'Units fall below the ground in value (they vanish), or the backdrop kit has a different grade from the playable ground.',
    scenario: {
      id: 'village-dusk',
      description: 'wadi_halam_4 with tod=dusk, camera tile (22, 24): the force at the left edge, the village and valley backdrop beyond, tick 60, zoom 1.',
      sandboxMap: 'wadi_halam_4',
      sandboxFlags: ['tod=dusk'],
      cameraTile: [22, 24],
      ticks: SANDBOX_TICK,
      targetTick: SANDBOX_TICK,
      zoom: 1,
    },
  },
  {
    slot: '08',
    limitVoid: true,
    exchange: true,
    title: 'Firefight by day',
    proves: 'Real combat in a real mission: tracers, impacts, smoke, wrecks and the response of buildings, the frame with the most effects in it.',
    failsIf: 'An effect is brighter than the unit it is on, a muzzle flash or blast hides the squad that caused it, or smoke flattens the value of the whole frame.',
    scenario: {
      id: 'firefight-day',
      description:
        'beit_sahwan_3_clearance, attackMove queued at tick 20 for ids 0 to 7, tick 283, inside the exchange (the advance run frame by frame, so the flash lights age as they do in play), camera tile (21, 21), zoom 1 (the gate’s `combat` orders at play zoom).',
      mission: 'beit_sahwan_3_clearance',
      cameraTile: [21, 21],
      ticks: FIREFIGHT_TICK,
      targetTick: FIREFIGHT_TICK,
      zoom: 1,
      orders: {
        atTick: 20,
        commands: [
          "window.__lions.sim.queueCommand({ kind: 'attackMove', ids: [0,1,2,3,4,5,6,7], " +
            'x: Math.round(20 * 65536), y: Math.round(20 * 65536) });',
          FIRE_HOOK_STATEMENTS,
          // The advance to the capture tick is done HERE, frame by frame, and not by the generic `step(n)`: `step(n)` runs n sim ticks
          // and renders ONE frame, so every flash the fight spawned is still at age 0 when it is photographed, and a full pool of
          // eight lights admits no later flash (flash-light.ts). That is the six bloom discs the Metal run saw. Here the frame clock
          // runs with the sim clock (5 ticks, then 250 ms of frames; the last 10 ticks one by one, 50 ms each), as the shipped loop does.
          '{ const L = window.__lions; const T = ' +
            String(FIREFIGHT_TICK) +
            '; while (L.sim.tickCount < T - 10) { L.step(Math.min(5, T - 10 - L.sim.tickCount)); L.renderer.frame(1, 250); } ' +
            'while (L.sim.tickCount < T) { L.step(1); L.renderer.frame(1, 50); } }',
        ],
      },
    },
  },
  {
    slot: '09',
    limitVoid: true,
    title: 'The column at dusk',
    proves: 'Frame 02 under the dusk grade: the same vehicles and infantry, so the lead can see the grade change nothing but the light.',
    failsIf: 'A textured vehicle and an untextured one grade differently, or a team mark reads brighter than the dusk sky.',
    scenario: {
      id: 'column-dusk',
      description: 'The `kdf-column` framing with tod=dusk: beit_sahwan_outskirts, camera tile (20, 26), tick 140, zoom 1.',
      sandboxMap: 'beit_sahwan_outskirts',
      sandboxFlags: ['tod=dusk'],
      cameraTile: [20, 26],
      ticks: 140,
      targetTick: 140,
      zoom: 1,
    },
  },
  {
    slot: '10',
    limitVoid: true,
    demolishes: RUBBLE_BOX,
    title: 'Rubble and aftermath',
    proves: 'What a fight leaves behind: collapsed houses, dust and debris on the ground. The persistent marks the player lives with for the rest of a mission.',
    failsIf: 'Rubble reads as a flat grey patch, or the debris is a different material family from the standing buildings beside it.',
    scenario: {
      id: 'rubble-aftermath',
      description:
        'beit_sahwan_outskirts, camera tile (27, 28), zoom 1: a scripted demolition at tick 100 (`sim.debugDestroyStructure` on every building whose centre is inside the box (20..40, 24..40): the clinic, the shanty, the apartment and the house), shot at tick 320 (11 s on), so the settled rubble, what dust is left and the debris are in frame. No firing (the force is at the west edge, in the frame’s top-left corner).',
      sandboxMap: 'beit_sahwan_outskirts',
      cameraTile: [27, 28],
      ticks: 320,
      targetTick: 320,
      orders: { atTick: 100, commands: [demolitionStatements(RUBBLE_BOX)] },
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
  st.textContent = '.rl-feed,.rl-clock{display:none !important}';
  document.head.appendChild(st);
  const cv = document.querySelector('canvas');
  for (let n = cv; n && n !== document.body; n = n.parentElement) {
    for (const sib of Array.from(n.parentElement.children)) if (sib !== n) sib.style.display = 'none';
  }
  window.__lions.sel([]);
  window.__lions.hover(-1000, -1000);
  window.__lions.renderer.setDebugLayerVisible('fog', false);
}`;

/**
 * Run for EVERY frame (`frameScript`): the team rings, the selection and the objective lines (`overlays`) and the recon drone's marked
 * tunnel route (`tunnel-xray`, the blue tube with a ring at each mouth) go. "Interface off" is a property of the sheet, not of a frame:
 * round 1 and 2 of the Metal run set it on three frames and left objective lines and rings on 07 and 08. A dry run of frame 01 with `overlays` alone still drew the tube;
 * a layer-by-layer probe found it under `tunnel-xray`.
 */
export const HIDE_OVERLAYS_STATEMENT = `window.__lions.renderer.setDebugLayerVisible('overlays', false); window.__lions.renderer.setDebugLayerVisible('tunnel-xray', false);`;

/**
 * The whole in-page script of one frame: the chrome off, the overlays off, then the gate's own capture. One function builds it for all
 * ten frames, so a frame cannot ship with the interface on (`hero-sheet-frames.test.ts` reads it for every frame).
 */
export function frameScript(f: HeroFrame): string {
  return `(async () => { ${HIDE_CHROME_STATEMENTS}\n${HIDE_OVERLAYS_STATEMENT}\nreturn await ${captureScript(f.scenario)}; })()`;
}

/** The most of a frame that may be off-map void (the Metal run, GH-2057: 02, 09 and 10 were about 40% void). */
export const MAX_VOID_FRACTION = 0.15;

export interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * The fraction of a `w` x `h` viewport that lies inside the convex quad `quad` (the map's four corners projected to the
 * screen): the playable map's share of the frame. Sampled on a 96 x 54 grid of cell centres. A quad with fewer than three
 * corners covers nothing.
 */
export function mapCoverage(quad: readonly Point[], w: number, h: number): number {
  if (quad.length < 3) return 0;
  let inside = 0;
  const cols = 96;
  const rows = 54;
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const px = ((i + 0.5) * w) / cols;
      const py = ((j + 0.5) * h) / rows;
      let sign = 0;
      let ok = true;
      for (let k = 0; k < quad.length && ok; k++) {
        const a = quad[k] as Point;
        const c = quad[(k + 1) % quad.length] as Point;
        const cr = (c.x - a.x) * (py - a.y) - (c.y - a.y) * (px - a.x);
        if (cr === 0) continue;
        const sg = cr > 0 ? 1 : -1;
        if (sign === 0) sign = sg;
        else if (sg !== sign) ok = false;
      }
      if (ok) inside++;
    }
  }
  return inside / (cols * rows);
}

/** Run in the page after the photograph: the map's four corners on screen, in CSS pixels. */
export const MAP_CORNERS_EXPRESSION = `(() => {
  const L = window.__lions; const W = L.sim.width; const H = L.sim.height;
  return [[0, 0], [W, 0], [W, H], [0, H]].map(([x, y]) => L.renderer.worldToScreen(x, y));
})()`;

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
  /** The share of the frame that is playable map (1 minus the off-map void). */
  readonly mapCoverage: number;
  /** Fire events within +-10 ticks of the frame's tick, on the frame shot inside an exchange (08); absent elsewhere. */
  readonly fire?: FireProbe;
  /** What the demolition left, on the frame that demolishes (10); absent elsewhere. */
  readonly demolition?: DemolitionProbe;
  /** False on a dry run: the lead does not judge it. */
  readonly evidence: boolean;
}

/** Why a captured frame is refused after the fact: it is not the frame the doc promised. `null` is a pass. */
export function frameRefusal(f: HeroFrame, got: { tick: number; camera: { zoom: number }; dpr: number; mapCoverage?: number; demolition?: DemolitionProbe | null; fire?: FireProbe | null }): string | null {
  const want = f.scenario.targetTick ?? f.scenario.ticks;
  if (got.tick !== want) return `${f.scenario.id}: shot at tick ${got.tick}, the sheet says ${want}`;
  if (got.camera.zoom !== SHEET_CONDITIONS.zoom) return `${f.scenario.id}: shot at zoom ${got.camera.zoom}, the sheet says ${SHEET_CONDITIONS.zoom}`;
  if (f.limitVoid === true && got.mapCoverage !== undefined && 1 - got.mapCoverage > MAX_VOID_FRACTION + 1e-9) {
    return `${f.scenario.id}: ${Math.round((1 - got.mapCoverage) * 100)}% of the frame is off-map void, the sheet allows ${Math.round(MAX_VOID_FRACTION * 100)}%`;
  }
  if (f.demolishes !== undefined) {
    const d = got.demolition;
    if (d === undefined || d === null) return `${f.scenario.id}: the page reported no demolition (window.__heroProbe is missing), so nothing says the buildings fell`;
    if (d.aliveBefore <= 0) return `${f.scenario.id}: no structure was alive inside the demolition box when the order ran (${d.inBox} in the box), so there was nothing to demolish`;
    if (d.aliveAfter >= d.aliveBefore) return `${f.scenario.id}: structures alive in the box did not drop (${d.aliveBefore} before the order, ${d.aliveAfter} after)`;
    if (d.standingAfterSettle > 0) return `${f.scenario.id}: ${d.standingAfterSettle} dead structure(s) in the box still draw as their standing mesh after ${d.waitedMs} ms of waiting; the wreck swap never drew`;
  }
  if (f.exchange === true) {
    const x = got.fire;
    if (x === undefined || x === null) return `${f.scenario.id}: no fire-event count was read back, so nothing says the frame is inside an exchange`;
    if (x.within10 < MIN_FIRE_EVENTS_WITHIN_10) return `${f.scenario.id}: only ${x.within10} fire events within 10 ticks of tick ${got.tick}, the sheet needs ${MIN_FIRE_EVENTS_WITHIN_10}: the frame is not inside an exchange`;
  }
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
