/**
 * GH-2831: the trailer's shot file, checked against the shipped content on disk, and the capture tool's pure half: the
 * eased camera, the frame schedule, the encoder's arguments and every refusal, each shown failing on a constructed input.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { QUALITY_PRESETS } from '../../../packages/render/src/quality';
import { structureSize } from '../../validate_structure_size.mjs';
import {
  backendRefusal,
  bufferRefusal,
  cameraAt,
  commandTicks,
  encodeArgs,
  framingRefusal,
  freezeRefusal,
  hudRefusal,
  loadErrorRefusal,
  HIGH_PRESET_SIGNATURE,
  paintSchedule,
  portRefusal,
  pngSize,
  presetRefusal,
  routeRefusal,
  runtimeRefusal,
  selectionRefusal,
  shotErrors,
  stillTicks,
  garageStills,
  stillsAt,
  yawAt,
  type ContentFacts,
  type MissionFacts,
} from './trailer-shots';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const readJson = (rel: string): Record<string, unknown> => JSON.parse(readFileSync(join(ROOT, rel), 'utf8')) as Record<string, unknown>;
const SHOTS_FILE = 'docs/trailer/shots.json';

// ------------------------------------------------------------------------------------------------- the content facts ----

interface StructureSpec { symbol: string; garrison_slots?: number; per_tile?: boolean }
const catalogue = readJson('data/structures.json').types as Record<string, StructureSpec>;
const bySymbol = new Map(Object.values(catalogue).map((s) => [s.symbol, s]));
const byType = new Map(Object.entries(catalogue));

function unitIds(): Set<string> {
  const ids = new Set<string>();
  const add = (j: unknown): void => {
    for (const u of Array.isArray(j) ? j : [j]) if (typeof (u as { id?: unknown }).id === 'string') ids.add((u as { id: string }).id);
  };
  const walk = (rel: string): void => {
    for (const e of readdirSync(join(ROOT, rel), { withFileTypes: true })) {
      if (e.isDirectory()) walk(`${rel}/${e.name}`);
      else if (e.name.endsWith('.json')) add(readJson(`${rel}/${e.name}`));
    }
  };
  walk('data/units');
  return ids;
}

function missionFacts(id: string): MissionFacts {
  const m = readJson(`data/missions/${id}.json`) as {
    time_limit_s: number;
    map: { file: string };
    starting_force?: { unit: string }[];
    triggers?: { do?: { kind?: string; units?: { unit: string }[] } }[];
    structures?: { type: string; at: [number, number]; size?: [number, number] }[];
  };
  const map = readJson(`data/maps/${m.map.file}.json`) as { width: number; height: number; rows: string[]; markers?: Record<string, [number, number]> };
  const own = new Set<string>((m.starting_force ?? []).map((u) => u.unit));
  for (const t of m.triggers ?? []) if (t.do?.kind === 'reinforce') for (const u of t.do.units ?? []) own.add(u.unit);
  const spec = (s: StructureSpec | undefined) => (s ? { symbol: s.symbol, garrisonSlots: s.garrison_slots ?? 0, perTile: s.per_tile === true } : null);
  return {
    timeLimitS: m.time_limit_s,
    width: map.width,
    height: map.height,
    markers: new Map(Object.entries(map.markers ?? {})),
    ownTypes: own,
    structureAt(x, y) {
      const fromGrid = spec(bySymbol.get(map.rows[y]?.[x] ?? '.'));
      if (fromGrid) return fromGrid;
      for (const s of m.structures ?? []) {
        const [w, h] = structureSize(s);
        if (x >= s.at[0] && x < s.at[0] + w && y >= s.at[1] && y < s.at[1] + h) return spec(byType.get(s.type));
      }
      return null;
    },
  };
}

const facts: ContentFacts = {
  units: unitIds(),
  formations: new Set(readdirSync(join(ROOT, 'data/formations')).map((f) => (readJson(`data/formations/${f}`).id as string))),
  missions: new Map(readdirSync(join(ROOT, 'data/missions')).filter((f) => f.endsWith('.json')).map((f) => [f.slice(0, -5), missionFacts(f.slice(0, -5))])),
};

const file = (): { shots: Record<string, unknown>[] } => readJson(SHOTS_FILE) as { shots: Record<string, unknown>[] };
/** The shot file with one shot changed: the way each check below is shown to fail. */
const mutate = (id: string, change: (s: Record<string, unknown>) => void): unknown => {
  const f = file();
  const s = f.shots.find((x) => x.id === id);
  if (!s) throw new Error(`no shot ${id}`);
  change(s);
  return f;
};

// ------------------------------------------------------------------------------------------------------ the shot file ----

describe(`${SHOTS_FILE}: the trailer's shots, against the shipped content`, () => {
  it('is clean', () => {
    expect(shotErrors(file(), facts)).toEqual([]);
  });

  it('holds the fifteen shots of the cut, about 77 s, with the garage at 12 and the title plate at 15', () => {
    const shots = file().shots;
    expect(shots).toHaveLength(15);
    expect(shots.reduce((n, s) => n + (s.length_s as number), 0)).toBe(77);
    expect(shots[11].source).toBe('garage');
    expect(shots[14].source).toBe('plate');
    expect(shots.filter((s) => s.source === 'mission')).toHaveLength(13);
  });

  it('a marker the map does not have is an error', () => {
    const bad = mutate('s01_rocket_salvo', (s) => ((s.commands as Record<string, unknown>[])[0].to = 'nowhere'));
    expect(shotErrors(bad, facts).join('\n')).toMatch(/marker nowhere, which the map does not have/);
  });

  it('a unit side 0 does not field on that mission is an error', () => {
    const bad = mutate('s04_trophy', (s) => ((s.commands as Record<string, unknown>[])[0].units = ['dozer_d9']));
    expect(shotErrors(bad, facts).join('\n')).toMatch(/side 0 fields no dozer_d9/);
  });

  it('a garrison into empty ground, or into a structure that takes no garrison, is an error', () => {
    const bad = mutate('s06_garrison', (s) => ((s.commands as Record<string, unknown>[])[1].structure_at = [24, 30]));
    expect(shotErrors(bad, facts).join('\n')).toMatch(/no structure at \[24, 30\]/);
    // [24, 40] is a T-wall run on this map: a structure, and no garrison.
    const wall = mutate('s06_garrison', (s) => ((s.commands as Record<string, unknown>[])[1].structure_at = [24, 40]));
    expect(shotErrors(wall, facts).join('\n')).toMatch(/\[24, 40\] \(T\) takes no garrison/);
  });

  it('a demolish order names a building, found in the mission\'s placed structures as well as the grid', () => {
    expect(missionFacts('mina_sahil_3_clearance').structureAt(9, 33)?.symbol).toBe('F');
    const bad = mutate('s07_the_d9', (s) => ((s.commands as Record<string, unknown>[])[1].structure_at = [0, 0]));
    expect(shotErrors(bad, facts).join('\n')).toMatch(/no structure at \[0, 0\]/);
  });

  it('a camera outside the player\'s zoom range is an error', () => {
    const bad = mutate('s02_the_valley', (s) => ((s.camera as Record<string, unknown>[])[0].zoom = 0.2));
    expect(shotErrors(bad, facts).join('\n')).toMatch(/zoom 0.2 is outside the player's range/);
  });

  it('a window that is not the cut length plus a handle at each end is an error', () => {
    const bad = mutate('s03_the_column', (s) => (s.to_s = 11));
    expect(shotErrors(bad, facts).join('\n')).toMatch(/must be length_s plus a 1 s handle at each end/);
  });

  it('a moving camera that stops before the window ends is an error; one key is a static camera', () => {
    const bad = mutate('s02_the_valley', (s) => ((s.camera as Record<string, unknown>[])[1].at_s = 12));
    expect(shotErrors(bad, facts).join('\n')).toMatch(/moving camera's last key must be at or after to_s/);
    const late = mutate('s01_rocket_salvo', (s) => ((s.camera as Record<string, unknown>[])[0].at_s = (s.from_s as number) + 1));
    expect(shotErrors(late, facts).join('\n')).toMatch(/first camera key must be at or before from_s/);
  });

  it('a time that falls between ticks is an error', () => {
    const bad = mutate('s05_first_contact', (s) => (s.peak_s = (s.peak_s as number) + 0.01));
    expect(shotErrors(bad, facts).join('\n')).toMatch(/must fall on a whole tick/);
  });

  it('a window past the mission\'s time limit is an error', () => {
    const bad = mutate('s11_night_street', (s) => { s.from_s = 718; s.peak_s = 720; s.to_s = 723; s.camera = [{ at_s: 718, x: 26, y: 28, zoom: 1.4 }]; });
    expect(shotErrors(bad, facts).join('\n')).toMatch(/past the mission's time limit 720 s/);
  });

  it('a unit type that does not ship, named in frame, is an error', () => {
    const bad = mutate('s08_swarm_in_rain', (s) => (s.in_frame = ['drone_swarm_mk2']));
    expect(shotErrors(bad, facts).join('\n')).toMatch(/in_frame names drone_swarm_mk2/);
  });

  it('a support call outside its kinds, or with no deadline inside the window, is an error', () => {
    const bad = mutate('s13_the_strike', (s) => { const c = (s.commands as Record<string, unknown>[])[1]; c.support = 'nuke'; c.until_s = 400; });
    const errs = shotErrors(bad, facts).join('\n');
    expect(errs).toMatch(/support must be one of/);
    expect(errs).toMatch(/until_s must be in \[at_s, to_s\)/);
  });
});

// ------------------------------------------------------------------------------------------------ camera and schedule ----

describe('the eased camera and the frame schedule', () => {
  const keys = [{ at_s: 10, x: 0, y: 0, zoom: 1 }, { at_s: 20, x: 10, y: 20, zoom: 2 }];

  it('holds the camera before the first key and after the last', () => {
    expect(cameraAt(keys, 0)).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(cameraAt(keys, 99)).toEqual({ x: 10, y: 20, zoom: 2 });
  });

  it('eases between keys (smoothstep): half way is half way, a quarter of the time is 0.15625 of the way', () => {
    expect(cameraAt(keys, 15)).toEqual({ x: 5, y: 10, zoom: 1.5 });
    const q = cameraAt(keys, 12.5);
    expect(q.x).toBeCloseTo(1.5625, 12);
    expect(q.zoom).toBeCloseTo(1.15625, 12);
  });

  it('turns the turntable linearly between yaw keys', () => {
    expect(yawAt([{ at_s: 0, deg: 200 }, { at_s: 6, deg: 260 }], 3)).toBe(230);
  });

  it('paints three frames a tick, 1/60 s apart, from the window\'s start to its end exactly', () => {
    const s = paintSchedule(59, 65);
    expect(s).toHaveLength(6 * 20 * 3);
    expect(s[0]).toEqual({ frame: 0, tick: 1181, alpha: 1 / 3, t: 1180 / 20 + 1 / 60 });
    expect(s.map((p) => p.alpha).slice(0, 3)).toEqual([1 / 3, 2 / 3, 1]);
    for (let i = 1; i < s.length; i++) expect(s[i].t - s[i - 1].t).toBeCloseTo(1 / 60, 9);
    expect(s[s.length - 1]).toMatchObject({ tick: 1300, alpha: 1, t: 65 });
  });

  it('takes the stills one handle in from each end, and at the peak', () => {
    expect(stillTicks({ from_s: 59, peak_s: 61, to_s: 65 })).toEqual([
      { name: 'head', tick: 1200 },
      { name: 'peak', tick: 1220 },
      { name: 'tail', tick: 1280 },
    ]);
  });

  it('queues commands by tick, keeping file order within a tick', () => {
    const order = commandTicks([
      { at_s: 2, kind: 'move', units: ['a'], to: 'x' },
      { at_s: 1, kind: 'move', units: ['b'], to: 'x' },
      { at_s: 2, kind: 'move', units: ['c'], to: 'x' },
    ]);
    expect(order.map((o) => [o.tick, o.index])).toEqual([[20, 1], [40, 0], [40, 2]]);
  });
});

// ------------------------------------------------------------------------------------------------------- refusals ----

describe('the refusals, each shown failing', () => {
  it('refuses any query string or fragment on a shot URL, and a path that is not the mission', () => {
    expect(routeRefusal('http://localhost:5241/mission/tel_marum_3_clearance', 'tel_marum_3_clearance')).toBeNull();
    expect(routeRefusal('http://localhost:5241/mission/tel_marum_3_clearance?envlight=0', 'tel_marum_3_clearance')).toMatch(/query string/);
    expect(routeRefusal('http://localhost:5241/mission/tel_marum_3_clearance?', 'tel_marum_3_clearance')).toMatch(/query string/);
    expect(routeRefusal('http://localhost:5241/mission/tel_marum_3_clearance#x', 'tel_marum_3_clearance')).toMatch(/fragment/);
    expect(routeRefusal('http://localhost:5241/?sandbox=tel_marum_3', 'tel_marum_3_clearance')).toMatch(/query string/);
    expect(routeRefusal('http://localhost:5241/mission/khan_rafid_2_foothold', 'tel_marum_3_clearance')).toMatch(/not \/mission\/tel_marum_3_clearance/);
  });

  it('refuses a preset other than high, read from the setting and from what the renderer resolved', () => {
    expect(presetRefusal('high', QUALITY_PRESETS.high)).toBeNull();
    expect(presetRefusal('medium', QUALITY_PRESETS.high)).toMatch(/saved video preset is "medium"/);
    expect(presetRefusal('high', QUALITY_PRESETS.medium)).toMatch(/resolved ao = false/);
    expect(presetRefusal('high', QUALITY_PRESETS.low)).toMatch(/resolved ao = false/);
    expect(presetRefusal('high', undefined)).toMatch(/resolved no quality preset/);
  });

  it('pins its high-preset signature to the shipped preset table, and that signature tells high from medium and low', () => {
    for (const [k, v] of Object.entries(HIGH_PRESET_SIGNATURE)) {
      expect((QUALITY_PRESETS.high as unknown as Record<string, unknown>)[k]).toEqual(v);
      expect([QUALITY_PRESETS.medium, QUALITY_PRESETS.low].every((p) => (p as unknown as Record<string, unknown>)[k] !== v)).toBe(true);
    }
  });

  it('refuses a selection or a hover left on', () => {
    expect(selectionRefusal({ selection: [], hoverEntity: -1 })).toBeNull();
    expect(selectionRefusal({ selection: [4], hoverEntity: -1 })).toMatch(/selection is on \(4\)/);
    expect(selectionRefusal({ selection: [], hoverEntity: 7 })).toMatch(/entity 7 is hovered/);
  });

  it('refuses port 5177, the lead\'s dev server', () => {
    expect(portRefusal(5241)).toBeNull();
    expect(portRefusal(5177)).toMatch(/5177 is the lead's dev server/);
  });

  it('refuses a frame with any HUD element still visible over it', () => {
    expect(hudRefusal([])).toBeNull();
    expect(hudRefusal(['div.rl-clock.rl-plate'])).toBe('HUD still visible over the frame: div.rl-clock.rl-plate');
  });

  it('refuses a boot the freeze did not hold at tick 0', () => {
    expect(freezeRefusal(0, true)).toBeNull();
    expect(freezeRefusal(0, false)).toMatch(/boot freeze did not land/);
    expect(freezeRefusal(3, true)).toMatch(/at tick 3, not 0/);
  });

  it('refuses a shot where a model failed to load, and ignores unrelated console errors', () => {
    expect(loadErrorRefusal([])).toBeNull();
    expect(loadErrorRefusal(['telemetry is off'])).toBeNull();
    expect(loadErrorRefusal(['[lions] GLB failed: /assets/meshes/mbt_lavi.glb'])).toMatch(/a model failed to load/);
  });

  it('refuses a drawing buffer that is not 3840x2160, or a lost context', () => {
    expect(bufferRefusal({ w: 3840, h: 2160, lost: false })).toBeNull();
    expect(bufferRefusal({ w: 1920, h: 1080, lost: false })).toMatch(/1920x1080, not 3840x2160/);
    expect(bufferRefusal({ w: 3840, h: 2160, lost: true })).toMatch(/context is lost/);
  });

  it('refuses SwiftShader, and any backend that does not name Metal', () => {
    expect(backendRefusal('ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)')).toBeNull();
    expect(backendRefusal('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)')).toMatch(/backend is SwiftShader/);
    // SwiftShader is refused even where the string also says Metal.
    expect(backendRefusal('ANGLE (Apple, ANGLE Metal Renderer: SwiftShader Device)')).toMatch(/backend is SwiftShader/);
    expect(backendRefusal('ANGLE (Apple, ANGLE OpenGL Renderer)')).toMatch(/does not name Metal/);
  });

  it('refuses a runtime command its own check refused', () => {
    expect(runtimeRefusal({ kind: 'support', support: 'air_strike', at_s: 240, until_s: 298 }, true)).toBeNull();
    expect(runtimeRefusal({ kind: 'support', support: 'air_strike', at_s: 240, until_s: 298 }, false)).toMatch(/refused support air_strike at every tick from 240 s to 298 s/);
  });

  it('refuses a named type missing from frame at the peak, and says where it is', () => {
    const units = [
      { type: 'mbt_lavi', side: 0, x: 26, y: 30, onScreen: true },
      { type: 'rocket_battery', side: 1, x: 25.5, y: 6.5, onScreen: false },
    ];
    expect(framingRefusal(['mbt_lavi'], units)).toBeNull();
    expect(framingRefusal(['mbt_lavi', 'rocket_battery'], units)).toBe('not in frame at the peak: rocket_battery (off screen; alive at 25.5,6.5)');
    expect(framingRefusal(['drone_swarm'], units)).toBe('not in frame at the peak: drone_swarm (none alive)');
  });
});

describe('the encoder and the PNG reader', () => {
  it('encodes the sequence at 60 fps: a ProRes 4444 master and a 1080p H.264 delivery', () => {
    const { master, delivery } = encodeArgs('/out/s01', 's01_rocket_salvo');
    for (const a of [master, delivery]) {
      expect(a.slice(a.indexOf('-framerate'), a.indexOf('-framerate') + 2)).toEqual(['-framerate', '60']);
      expect(a).toContain('/out/s01/frame-%05d.png');
    }
    expect(master).toContain('prores_ks');
    expect(master[master.length - 1]).toBe('/out/s01/s01_rocket_salvo-master.mov');
    expect(delivery).toContain('scale=1920:1080:flags=lanczos');
    expect(delivery[delivery.length - 1]).toBe('/out/s01/s01_rocket_salvo-1080p.mp4');
  });

  it('reads a PNG\'s size from its header, and refuses what is not a PNG', () => {
    const head = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x0f, 0, 0, 0, 0x08, 0x70]);
    expect(pngSize(head)).toEqual([3840, 2160]);
    expect(() => pngSize(Uint8Array.from([1, 2, 3]))).toThrow(/not a PNG/);
  });
});


describe('garageStills', () => {
  // GH-3022: the garage shot wrote `head`, `peak` and `tail` with no extension, so nothing that looks for pictures found them.
  it('names the three stills as PNG files, inside the window', () => {
    const stills = garageStills(8);
    expect([...stills.values()].flat()).toEqual(['head.png', 'peak.png', 'tail.png']);
    const frames = [...stills.keys()];
    expect(frames).toEqual([...frames].sort((a, b) => a - b));
    expect(frames[0]).toBeGreaterThanOrEqual(1);
    expect(frames[2]).toBeLessThanOrEqual(8 * 60);
  });
});

describe('stillsAt', () => {
  // GH-3022: a peak on the tail's tick wrote the tail only, and an older peak.png stayed beside it unnoticed.
  it('keeps both names when two stills fall on one tick', () => {
    const ticks = stillTicks({ from_s: 35, peak_s: 40, to_s: 41 });
    const stills = stillsAt(ticks.map((s) => ({ at: s.tick, name: s.name })));
    expect([...stills.values()].flat()).toEqual(['head', 'peak', 'tail']);
    expect(stills.get(ticks[2].tick)).toEqual(['peak', 'tail']);
  });
});
