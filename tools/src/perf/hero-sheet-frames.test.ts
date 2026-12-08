// GH-2057: the hero sheet's ten frames. The oracles are LITERALS written here, and the maps, markers and missions are read
// straight off disk, never through the module under test. A frame that drifts (a retuned zoom, a renamed marker, a
// missing mission) goes red here before it costs a capture session on the Mac.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { captureScript, threeUrl } from '../golden-diff/capture-protocol';
import {
  FAIL_WORDS,
  HERO_FRAMES,
  HIDE_OVERLAYS_STATEMENT,
  MAP_CORNERS_EXPRESSION,
  MAX_VOID_FRACTION,
  mapCoverage,
  SHEET_CONDITIONS,
  THREE_SECOND_FOLLOW_UP,
  THREE_SECOND_FRAMES,
  THREE_SECOND_PROMPT,
  THREE_SECOND_SECONDS,
  HIDE_CHROME_STATEMENTS,
  conditionsLine,
  frameById,
  frameRefusal,
  frameScript,
  frameStem,
  gpuRefusal,
  selectFrames,
  sheetHtml,
} from './hero-sheet-frames';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const readJson = (rel: string): Record<string, unknown> => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

/** slot, id, where, flags, camera, tick, zoom: written out, not derived. */
const EXPECTED: ReadonlyArray<readonly [string, string, string, readonly string[], string, number, number]> = [
  ['01', 'arid-town', 'sandbox:bir_tarsha', [], 'tile:27,24', 200, 1],
  ['02', 'kdf-column', 'sandbox:beit_sahwan_outskirts', [], 'tile:20,26', 140, 1],
  ['03', 'infantry-open-ground', 'sandbox:tutorial_ground', [], 'tile:20,24', 60, 1],
  ['04', 'green-pasture', 'sandbox:wadi_halam_basin', [], 'tile:22,24', 60, 1],
  ['05', 'highland-crest', 'sandbox:long_crest', [], 'tile:22,22', 60, 1],
  ['06', 'wetland-rain', 'sandbox:jebel_matar', [], 'tile:24,26', 60, 1],
  ['07', 'village-dusk', 'sandbox:wadi_halam_4', ['tod=dusk'], 'tile:22,24', 60, 1],
  ['08', 'firefight-day', 'mission:beit_sahwan_3_clearance', [], 'tile:21,21', 520, 1],
  ['09', 'column-dusk', 'sandbox:beit_sahwan_outskirts', ['tod=dusk'], 'tile:20,26', 140, 1],
  ['10', 'rubble-aftermath', 'sandbox:beit_sahwan_outskirts', [], 'tile:27,28', 320, 1],
];

const describeFrame = (f: (typeof HERO_FRAMES)[number]): [string, string, string, readonly string[], string, number, number] => {
  const s = f.scenario;
  const where = s.mission !== undefined ? `mission:${s.mission}` : `sandbox:${s.sandboxMap}`;
  const cam = s.cameraTile !== undefined ? `tile:${s.cameraTile[0]},${s.cameraTile[1]}` : `marker:${s.cameraMarker}`;
  return [f.slot, s.id, where, s.sandboxFlags ?? [], cam, s.targetTick ?? -1, s.zoom ?? -1];
};

describe('hero sheet frames (GH-2057)', () => {
  it('is exactly ten frames, in slot order, each at the literal condition written above', () => {
    expect(HERO_FRAMES).toHaveLength(10);
    expect(HERO_FRAMES.map(describeFrame)).toEqual(EXPECTED.map((e) => [...e]));
  });

  it('has unique ids and slots, and filesystem-safe stems', () => {
    expect(new Set(HERO_FRAMES.map((f) => f.scenario.id)).size).toBe(10);
    expect(new Set(HERO_FRAMES.map((f) => f.slot)).size).toBe(10);
    for (const f of HERO_FRAMES) expect(frameStem(f)).toMatch(/^\d\d-[a-z0-9-]+$/);
  });

  it('every frame is at play zoom 1 on an absolute tick, with a stated purpose and failure', () => {
    for (const f of HERO_FRAMES) {
      expect(f.scenario.zoom, f.scenario.id).toBe(1);
      expect(f.scenario.targetTick, f.scenario.id).toBeGreaterThan(0);
      expect(f.proves.length, f.scenario.id).toBeGreaterThan(40);
      expect(f.failsIf.length, f.scenario.id).toBeGreaterThan(40);
    }
    expect(SHEET_CONDITIONS).toEqual({ viewport: { width: 1920, height: 1080 }, dpr: 2, quality: 'high', zoom: 1, gpu: 'metal' });
  });

  it('every named map, marker and mission exists on disk', () => {
    for (const f of HERO_FRAMES) {
      const s = f.scenario;
      if (s.mission !== undefined) {
        expect(fs.existsSync(path.join(ROOT, 'data/missions', `${s.mission}.json`)), s.id).toBe(true);
        continue;
      }
      const map = readJson(`data/maps/${s.sandboxMap}.json`) as { markers: Record<string, number[]>; width: number; height: number };
      if (s.cameraMarker !== undefined) expect(Object.keys(map.markers), s.id).toContain(s.cameraMarker);
      if (s.cameraTile !== undefined) {
        expect(s.cameraTile[0], s.id).toBeGreaterThanOrEqual(0);
        expect(s.cameraTile[0], s.id).toBeLessThan(map.width);
        expect(s.cameraTile[1], s.id).toBeGreaterThanOrEqual(0);
        expect(s.cameraTile[1], s.id).toBeLessThan(map.height);
      }
    }
  });

  it('only sandbox frames carry flags, and every flag is one the sandbox knows', () => {
    const known = new Set(['rubble', 'decals', 'ragdoll', 'kit', 'tod=dusk', 'tod=dawn', 'tod=night', 'tod=day']);
    for (const f of HERO_FRAMES) {
      for (const flag of f.scenario.sandboxFlags ?? []) expect(known.has(flag), `${f.scenario.id} ${flag}`).toBe(true);
      if (f.scenario.mission !== undefined) expect(f.scenario.sandboxFlags ?? [], f.scenario.id).toEqual([]);
    }
  });

  it('the capture plumbing accepts every frame: a URL, and a script that frames its camera at the literal tick', () => {
    for (const f of HERO_FRAMES) {
      const url = threeUrl(5241, f.scenario);
      if (f.scenario.mission !== undefined) expect(url).toContain(`mission=${f.scenario.mission}`);
      else expect(url).toContain(`sandbox=${f.scenario.sandboxMap}`);
      const script = captureScript(f.scenario);
      expect(script).toContain(`Math.max(0, ${f.scenario.targetTick} - _cur)`);
      expect(script).toContain(`camera.zoom = 1;`);
    }
  });

  it('conditionsLine names map or mission, flags, camera, tick and zoom', () => {
    const line = conditionsLine(HERO_FRAMES[6]!);
    expect(line).toBe('sandbox=wadi_halam_4&tod=dusk, tile (22, 24), tick 60, zoom 1');
    expect(conditionsLine(HERO_FRAMES[7]!)).toBe('mission=beit_sahwan_3_clearance, tile (21, 21), tick 520, zoom 1');
  });

  it('no two frames are near-twins: one map twice means a time-of-day twin or a camera 7+ tiles apart', () => {
    const where = (f: (typeof HERO_FRAMES)[number]): string => f.scenario.mission ?? f.scenario.sandboxMap ?? '';
    const tod = (f: (typeof HERO_FRAMES)[number]): string => (f.scenario.sandboxFlags ?? []).find((x) => x.startsWith('tod=')) ?? 'tod=day';
    for (const a of HERO_FRAMES) {
      for (const b of HERO_FRAMES) {
        if (a.slot >= b.slot || where(a) !== where(b) || tod(a) !== tod(b)) continue;
        const [ax, ay] = a.scenario.cameraTile ?? [0, 0];
        const [bx, by] = b.scenario.cameraTile ?? [0, 0];
        expect(Math.hypot(ax - bx, ay - by), `${a.scenario.id} and ${b.scenario.id} are the same map by day with the camera this far apart`).toBeGreaterThanOrEqual(7);
      }
    }
  });

  it('frame 10 shows a collapse the sheet makes: a demolition order, then frames so the shroud and the wreck swap have run', () => {
    const f = frameById('rubble-aftermath');
    expect(f.scenario.sandboxFlags ?? []).toEqual([]); // not the `rubble` showcase: that read as a duplicate of 05 and no rubble at zoom 1
    const o = f.scenario.orders;
    expect(o).toBeDefined();
    const text = (o?.commands ?? []).join('\n');
    expect(text).toContain('debugDestroyStructure');
    // 100 frames x 50 ms = 5 s of frame clock, past COLLAPSE_SHROUD_DURATION_MS (2400) and the swap hold (420).
    expect(text).toMatch(/k < 100; k\+\+\) window\.__lions\.renderer\.frame\(1, 50\)/);
    expect((f.scenario.targetTick ?? 0) - (o?.atTick ?? 0)).toBeGreaterThanOrEqual(200);
  });

  it('frame 08 runs its advance frame by frame, so the blast lights age as they do in play (not six full-strength discs)', () => {
    const f = frameById('firefight-day');
    const text = (f.scenario.orders?.commands ?? []).join('\n');
    expect(text).toContain(`const T = ${f.scenario.targetTick};`);
    expect(text).toContain('L.renderer.frame(1, 250)');
    expect(text).toContain('L.renderer.frame(1, 50)');
  });

  it('the 3-second test is three distinct sheet frames, in the stated order, with the stated words', () => {
    expect(THREE_SECOND_FRAMES).toEqual(['arid-town', 'firefight-day', 'column-dusk']);
    const ids = new Set(HERO_FRAMES.map((f) => f.scenario.id));
    for (const id of THREE_SECOND_FRAMES) expect(ids.has(id), id).toBe(true);
    expect(new Set(THREE_SECOND_FRAMES).size).toBe(3);
    expect(THREE_SECOND_SECONDS).toBe(3);
    expect(THREE_SECOND_PROMPT).toBe('What do you notice?');
    expect(THREE_SECOND_FOLLOW_UP).toBe('Anything else?');
  });

  it('the prompts do not lead: neither names a genre, an origin, a tool or a quality word', () => {
    const leading = /\b(ai|generated|asset|flip|stock|unity|real|fake|cheap|good|bad|look|style|game|graphics|art)\b/i;
    expect(THREE_SECOND_PROMPT).not.toMatch(leading);
    expect(THREE_SECOND_FOLLOW_UP).not.toMatch(leading);
    expect(FAIL_WORDS).toContain('AI');
    expect(FAIL_WORDS).toContain('asset flip');
  });
});

describe('hero sheet instrument helpers (GH-2057)', () => {
  it('gpuRefusal: Metal passes, software and unnamed renderers are refused, a dry run is never refused', () => {
    expect(gpuRefusal('metal', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)')).toBeNull();
    expect(gpuRefusal('metal', 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)')).toMatch(/software/);
    expect(gpuRefusal('metal', 'llvmpipe (LLVM 15.0.7, 256 bits)')).toMatch(/software/);
    expect(gpuRefusal('metal', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4090, OpenGL 4.5)')).toMatch(/does not name Metal/);
    expect(gpuRefusal('metal', 'no-webgl')).toMatch(/software/);
    expect(gpuRefusal('swiftshader', 'SwiftShader')).toBeNull();
  });

  it('selectFrames: all by default, by slot or id in sheet order, and a typo throws', () => {
    expect(selectFrames(undefined)).toHaveLength(10);
    expect(selectFrames('rubble-aftermath,01').map((f) => f.slot)).toEqual(['01', '10']);
    expect(() => selectFrames('11')).toThrow(/not a slot/);
    expect(() => selectFrames('arid-town,wetland')).toThrow(/wetland/);
  });

  it('frameRefusal: a frame shot at the wrong tick or zoom is refused by name', () => {
    const f = HERO_FRAMES[1]!;
    expect(frameRefusal(f, { tick: 140, camera: { zoom: 1 }, dpr: 2 })).toBeNull();
    expect(frameRefusal(f, { tick: 168, camera: { zoom: 1 }, dpr: 2 })).toMatch(/tick 168, the sheet says 140/);
    expect(frameRefusal(f, { tick: 140, camera: { zoom: 2 }, dpr: 2 })).toMatch(/zoom 2/);
  });

  it('HIDE_CHROME_STATEMENTS hides every sibling on the canvas\u2019s ancestor chain and clears selection and hover', () => {
    expect(HIDE_CHROME_STATEMENTS).toContain('sib !== n');
    // the mission clock is mounted after the first tick, so a sibling walk at boot misses it: a stylesheet rule catches it whenever it appears
    expect(HIDE_CHROME_STATEMENTS).toContain('.rl-feed,.rl-clock{display:none !important}');
    expect(HIDE_CHROME_STATEMENTS).toContain('window.__lions.sel([])');
    expect(HIDE_CHROME_STATEMENTS).toContain('window.__lions.hover(-1000, -1000)');
    expect(HIDE_CHROME_STATEMENTS).toContain("setDebugLayerVisible('fog', false)");
  });

  it('the interface is off on EVERY frame: the script of each hides the overlays and the tunnel route before the capture', () => {
    expect(HIDE_OVERLAYS_STATEMENT).toContain("setDebugLayerVisible('overlays', false)");
    expect(HIDE_OVERLAYS_STATEMENT).toContain("setDebugLayerVisible('tunnel-xray', false)");
    expect(HERO_FRAMES).toHaveLength(10);
    for (const f of HERO_FRAMES) {
      const script = frameScript(f);
      const id = f.scenario.id;
      // both layers, the chrome, and the layers go BEFORE the gate's capture runs (which freezes the frame loop and photographs)
      expect(script, id).toContain("setDebugLayerVisible('overlays', false)");
      expect(script, id).toContain("setDebugLayerVisible('tunnel-xray', false)");
      expect(script, id).toContain('window.__lions.sel([])');
      expect(script.indexOf("setDebugLayerVisible('overlays', false)"), id).toBeLessThan(script.indexOf('return await'));
      expect(script, id).toContain(captureScript(f.scenario));
    }
  });

  it('mapCoverage: a quad that covers the viewport is 1, a half-plane is a half, a disjoint one is 0', () => {
    const full = [{ x: -10, y: -10 }, { x: 110, y: -10 }, { x: 110, y: 110 }, { x: -10, y: 110 }];
    expect(mapCoverage(full, 100, 100)).toBe(1);
    const left = [{ x: -10, y: -10 }, { x: 50, y: -10 }, { x: 50, y: 110 }, { x: -10, y: 110 }];
    expect(mapCoverage(left, 100, 100)).toBeCloseTo(0.5, 2);
    const away = [{ x: 200, y: 200 }, { x: 300, y: 200 }, { x: 300, y: 300 }, { x: 200, y: 300 }];
    expect(mapCoverage(away, 100, 100)).toBe(0);
    // a diamond (the dimetric map) inscribed in the viewport covers half of it
    const diamond = [{ x: 50, y: 0 }, { x: 100, y: 50 }, { x: 50, y: 100 }, { x: 0, y: 50 }];
    expect(mapCoverage(diamond, 100, 100)).toBeCloseTo(0.5, 1);
    expect(mapCoverage([], 100, 100)).toBe(0);
    expect(MAP_CORNERS_EXPRESSION).toContain('worldToScreen');
  });

  it('frameRefusal: a frame with more than 15% off-map void is refused by name, and exactly 15% passes', () => {
    const f = HERO_FRAMES[1]!;
    const ok = { tick: 140, camera: { zoom: 1 }, dpr: 2 };
    expect(MAX_VOID_FRACTION).toBe(0.15);
    // every frame is held to the same limit: one consistent sheet
    expect(HERO_FRAMES.filter((h) => h.limitVoid === true).map((h) => h.slot)).toEqual(['01', '02', '03', '04', '05', '06', '07', '08', '09', '10']);
    for (const h of HERO_FRAMES) {
      expect(frameRefusal(h, { tick: h.scenario.targetTick ?? -1, camera: { zoom: 1 }, dpr: 2, mapCoverage: 0.6 }), h.scenario.id).toMatch(/off-map void/);
    }
    expect(frameRefusal(f, { ...ok, mapCoverage: 0.85 })).toBeNull();
    expect(frameRefusal(f, { ...ok, mapCoverage: 0.6 })).toMatch(/40% of the frame is off-map void, the sheet allows 15%/);
  });

  it('sheetHtml: stamps a dry run, lists what was not shot, and escapes', () => {
    const rec = {
      slot: '01', id: 'arid-town', title: 'A <b> & title', conditions: 'c', file: '01-arid-town.png', sha256: 'x', url: 'u', tick: 200,
      camera: { x: 0, y: 0, zoom: 1 }, mapCoverage: 0.9, rect: { x: 0, y: 0, w: 1, h: 1 }, dpr: 2, viewport: { width: 1920, height: 1080 }, quality: 'high',
      gpu: 'SwiftShader', backend: 'webgl2', evidence: false,
    };
    const dry = sheetHtml([rec], ['frame 02']);
    expect(dry).toContain('DRY RUN. Not shot on Metal');
    expect(dry).toContain('<li>frame 02</li>');
    expect(dry).toContain('A &lt;b&gt; &amp; title');
    expect(sheetHtml([{ ...rec, evidence: true }], [])).not.toContain('DRY RUN');
  });
});
