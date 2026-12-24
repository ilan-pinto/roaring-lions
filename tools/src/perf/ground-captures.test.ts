import { describe, expect, it } from 'vitest';
import { QUALITY_PRESETS } from '../../../packages/render/src/quality';
import {
  COST_LAYERS,
  FIRST_INFANTRY_SCRIPT,
  READ_TUNING_SCRIPT,
  assertReflectApplied,
  frameLine,
  reflectRunFailed,
  hasArrived,
  nearestWaterTile,
  parseGroundCaptureArgs,
  positionScript,
  reflectName,
  reflectViews,
  roadCloseUp,
  stopOrderScript,
  vehicleOrderScript,
  viewsFor,
  wadeCommand,
  wadeOrderScript,
  wadeViews,
} from './ground-captures';
import { TICKS_PER_SECOND } from '@lions/sim';
import {
  EXPECTED_RAIN_DROPS,
  FIRST_VEHICLE_SCRIPT,
  NameClaims,
  VEHICLE_EMITTER_SCRIPT,
  VEHICLE_FRAMES_PER_TICK,
  VEHICLE_FRAME_DT_MS,
  VEHICLE_FRAME_UNWRAP_SCRIPT,
  VEHICLE_FRAME_WRAP_SCRIPT,
  VEHICLE_MIN_DISTANCE,
  VEHICLE_MOVING_MIN,
  VEHICLE_TICKS,
  VEHICLE_TICK_HZ,
  VEHICLE_WINDOW_TICKS,
  VEHICLE_ZOOMS,
  assertVehicleEmitter,
  parseVehicleMarker,
  vehicleLegend,
  vehicleMinDistance,
  vehicleMotion,
  vehicleMotionAt,
  vehicleName,
  vehicleRoadTile,
  vehicleTickScript,
  READ_RAIN_HEIGHTS_SCRIPT,
  READ_RENDER_SCRIPT,
  READ_RIM_SCRIPT,
  RIM_GAIN_MAX,
  assertRimApplied,
  assertRimRestored,
  parseRim,
  rimName,
  rimViews,
  READ_MAX,
  READ_SAMPLES,
  assertReadApplied,
  layersScript,
  parseRead,
  readName,
  readRepaints,
  sunShadowScript,
  assertMotion,
  assertPresetBooted,
  STOP_ARRIVE_TILES,
  STOP_POLL_TICKS,
  STOP_SETTLE_TICKS,
  halfToFloat,
  isOnStop,
  makeHeightSampler,
  nextStall,
  standsOn,
  stopGlyph,
  stopOutcome,
  onScreenDropCount,
  planPasses,
  rainLabel,
  requestedModeFailures,
  squadScreenScript,
  stopName,
  stopTile,
  suffixedViews,
  tickName,
  type RenderRead,
} from './ground-captures-plan';

describe('parseGroundCaptureArgs', () => {
  it('defaults to port 5196 and the four audit maps', () => {
    const a = parseGroundCaptureArgs([]);
    expect(a.port).toBe(5196);
    expect(a.maps).toEqual(['beit_sahwan_outskirts', 'tel_marum', 'qarn_hadid', 'wadi_halam_basin']);
    expect(a.decals).toBe(false);
  });
  it('takes --port, --out, --maps, --decals and --reuse', () => {
    const a = parseGroundCaptureArgs(['--port=5194', '--out=x/y', '--maps=qarn_hadid', '--decals']);
    expect(a).toEqual({ port: 5194, out: 'x/y', maps: ['qarn_hadid'], decals: true, reuse: false });
    expect(parseGroundCaptureArgs(['--reuse']).reuse).toBe(true);
  });
  it('takes a comma list of maps', () => {
    const a = parseGroundCaptureArgs(['--maps=tel_marum,qarn_hadid']);
    expect(a.maps).toEqual(['tel_marum', 'qarn_hadid']);
  });
  // The lead's server is 5177 and the tools own 5173-5182. A run that reuses
  // one of them measures another tree.
  it('refuses a port outside 5193-5199', () => {
    expect(() => parseGroundCaptureArgs(['--port=5177'])).toThrow(/5193-5199/);
    expect(() => parseGroundCaptureArgs(['--port=abc'])).toThrow(/5193-5199/);
  });
});

describe('roadCloseUp', () => {
  // The audit's rule: most road tiles within Chebyshev distance 3, ties by (y, x).
  // (3,2) sees all five of the run plus the stray at (0,0); nothing else sees six.
  it('picks the road tile with the most road inside radius 3', () => {
    const rows = ['r........', '.........', '..rrrrr..'];
    expect(roadCloseUp(rows)).toEqual([3, 2]);
  });
  it('is null on a map with no road', () => {
    expect(roadCloseUp(['...', '...'])).toBeNull();
  });
});

describe('viewsFor', () => {
  // F-16: the 0.5 view is added alongside 0.35, 1 and 2.5 because Task 5
  // measures on `centre-z0.5` -- this replaces the spec's original
  // three-zoom expectation.
  it('frames the centre at 0.35, 0.5, 1 and 2.5, one fogged view, and a road close-up', () => {
    const rows = Array.from({ length: 48 }, (_, y) => (y === 20 ? 'r'.repeat(48) : '.'.repeat(48)));
    const names = viewsFor('m', rows).map((v) => v.name);
    expect(names).toEqual([
      'm-centre-z0.35-nofog',
      'm-centre-z0.5-nofog',
      'm-centre-z1-nofog',
      'm-centre-z2.5-nofog',
      'm-centre-z1-fog',
      'm-road-z2.5-nofog',
    ]);
    const road = viewsFor('m', rows).find((v) => v.name.includes('road'));
    expect(road?.y).toBe(20);
  });
  it('omits the road view on a map with no road', () => {
    const rows = Array.from({ length: 4 }, () => '....');
    const names = viewsFor('m', rows).map((v) => v.name);
    expect(names.some((n) => n.includes('road'))).toBe(false);
  });
});

describe('--markers', () => {
  it('parses <map>:<marker> pairs, and is absent without the flag', () => {
    const a = parseGroundCaptureArgs(['--maps=ein_qasab,tel_marum', '--markers=ein_qasab:kdf_start,tel_marum:saddle']);
    expect(a.markers).toEqual([
      { map: 'ein_qasab', marker: 'kdf_start' },
      { map: 'tel_marum', marker: 'saddle' },
    ]);
    expect(parseGroundCaptureArgs(['--maps=ein_qasab']).markers).toBeUndefined();
  });
  it('refuses a malformed pair and a map the run does not photograph', () => {
    expect(() => parseGroundCaptureArgs(['--maps=a', '--markers=a'])).toThrow(/<map>:<marker>/);
    expect(() => parseGroundCaptureArgs(['--maps=a', '--markers=b:m'])).toThrow(/map "b"/);
  });
  const rows = Array.from({ length: 48 }, () => '.'.repeat(48));
  const table = { kdf_start: [4, 44], hamlet: [42, 22] } as const;
  it('appends a z1 and a z2.5 no-fog view per named marker, centred on its tile', () => {
    const base = viewsFor('m', rows);
    const views = viewsFor('m', rows, ['kdf_start'], table);
    expect(views.slice(0, base.length)).toEqual(base);
    expect(views.slice(base.length)).toEqual([
      { name: 'm-kdf_start-z1', x: 4, y: 44, zoom: 1, fog: false },
      { name: 'm-kdf_start-z2.5', x: 4, y: 44, zoom: 2.5, fog: false },
    ]);
  });
  it('names the marker and the map when the marker does not exist', () => {
    expect(() => viewsFor('m', rows, ['causeway_x'], table)).toThrow(/map "m" has no marker "causeway_x"/);
    // inherited keys are not markers
    expect(() => viewsFor('m', rows, ['toString'], table)).toThrow(/no marker "toString"/);
  });
});

describe('COST_LAYERS', () => {
  it('measures decals ahead of scorch, so the one array reads both trees', () => {
    expect(COST_LAYERS).toEqual(['scatter', 'decor', 'props', 'units', 'buildings', 'decals', 'scorch']);
  });
});

// GH-871 P4 T6. Literal rows, literal markers: the oracles do not import their arguments.
describe('--reflect and --wade parsing', () => {
  // The command line the plan names, verbatim.
  const PLAN = [
    '--port=5196',
    '--maps=ein_qasab,wadi_halam_basin,tel_marum',
    '--markers=ein_qasab:causeway_s,ein_qasab:kdf_start,ein_qasab:hamlet',
    '--reflect=0.20,0.25,0.35',
    '--wade=ein_qasab:causeway_s',
    '--out=/Users/ilpinto/dev/roaring-lions-ep/_coord/wet-theme/p4/look1/captures',
  ];
  it('accepts the plan command line, every old option unchanged', () => {
    const a = parseGroundCaptureArgs(PLAN);
    expect(a.port).toBe(5196);
    expect(a.maps).toEqual(['ein_qasab', 'wadi_halam_basin', 'tel_marum']);
    expect(a.out).toBe('/Users/ilpinto/dev/roaring-lions-ep/_coord/wet-theme/p4/look1/captures');
    expect(a.markers).toEqual([
      { map: 'ein_qasab', marker: 'causeway_s' },
      { map: 'ein_qasab', marker: 'kdf_start' },
      { map: 'ein_qasab', marker: 'hamlet' },
    ]);
    expect(a.reflect).toEqual([0.2, 0.25, 0.35]);
    expect(a.wade).toEqual({ map: 'ein_qasab', marker: 'causeway_s' });
  });
  it('is absent without the flags, and a run without them has no extra keys', () => {
    const a = parseGroundCaptureArgs(['--maps=ein_qasab']);
    expect(Object.keys(a).sort()).toEqual(['decals', 'maps', 'out', 'port', 'reuse']);
  });
  it('refuses a reflectance outside 0..1, a repeat, an empty list and a bare --reflect', () => {
    const base = ['--maps=a', '--markers=a:m'];
    expect(() => parseGroundCaptureArgs([...base, '--reflect=1.5'])).toThrow(/0\.\.1/);
    expect(() => parseGroundCaptureArgs([...base, '--reflect=x'])).toThrow(/0\.\.1/);
    expect(() => parseGroundCaptureArgs([...base, '--reflect=0.2,0.20'])).toThrow(/twice/);
    expect(() => parseGroundCaptureArgs([...base, '--reflect='])).toThrow(/at least one/);
    expect(() => parseGroundCaptureArgs(['--maps=a', '--reflect=0.2'])).toThrow(/--markers/);
  });
  it('refuses a malformed --wade and a map the run does not photograph', () => {
    expect(() => parseGroundCaptureArgs(['--maps=a', '--wade=a'])).toThrow(/<map>:<marker>/);
    expect(() => parseGroundCaptureArgs(['--maps=a', '--wade=b:m'])).toThrow(/--wade names map "b"/);
  });
});

describe('reflectViews', () => {
  const rows = Array.from({ length: 48 }, () => '.'.repeat(48));
  const table = { causeway_s: [22, 34], hamlet: [42, 22] } as const;
  it('names a view per marker view and value as <view>-r<v>, and the names are all distinct', () => {
    const views = viewsFor('m', rows, ['causeway_s'], table);
    const extra = reflectViews('m', views, ['causeway_s'], [0.2, 0.25, 0.35]);
    expect(extra.map((v) => v.name)).toEqual([
      'm-causeway_s-z1-r0.2',
      'm-causeway_s-z1-r0.25',
      'm-causeway_s-z1-r0.35',
      'm-causeway_s-z2.5-r0.2',
      'm-causeway_s-z2.5-r0.25',
      'm-causeway_s-z2.5-r0.35',
    ]);
    const all = [...views, ...extra].map((v) => v.name);
    expect(new Set(all).size).toBe(all.length);
    expect(extra.map((v) => v.reflect)).toEqual([0.2, 0.25, 0.35, 0.2, 0.25, 0.35]);
  });
  it('keeps the camera of the view it repeats, and leaves the plain views without a reflectance', () => {
    const views = viewsFor('m', rows, ['hamlet'], table);
    const extra = reflectViews('m', views, ['hamlet'], [0.25]);
    expect(extra[0]).toEqual({ name: 'm-hamlet-z1-r0.25', x: 42, y: 22, zoom: 1, fog: false, reflect: 0.25 });
    expect(views.every((v) => v.reflect === undefined)).toBe(true);
  });
  it('repeats nothing for a marker that was not asked for, or with no values', () => {
    const views = viewsFor('m', rows, ['causeway_s', 'hamlet'], table);
    expect(reflectViews('m', views, ['hamlet'], [0.2]).map((v) => v.name)).toEqual([
      'm-hamlet-z1-r0.2',
      'm-hamlet-z2.5-r0.2',
    ]);
    expect(reflectViews('m', views, ['hamlet'], [])).toEqual([]);
  });
  it('names one reflectance of one view', () => {
    expect(reflectName('m-a-z1', 0.35)).toBe('m-a-z1-r0.35');
  });
});

describe('nearestWaterTile', () => {
  // x is the column, y the row.
  const rows = [
    '.....', //
    '..~..',
    '.....',
    '~....',
    '.....',
  ];
  it('picks the nearest ~ tile by distance', () => {
    expect(nearestWaterTile(rows, [2, 0])).toEqual([2, 1]);
    expect(nearestWaterTile(rows, [0, 4])).toEqual([0, 3]);
  });
  it('breaks a tie to the lowest (y, x)', () => {
    // from (1,2), (2,1) and (0,3) are both at squared distance 2.
    expect(nearestWaterTile(rows, [1, 2])).toEqual([2, 1]);
    // two tiles in one row, equidistant: the lower x wins
    expect(nearestWaterTile(['~...~'], [2, 0])).toEqual([0, 0]);
  });
  it('is null on a map with no ~, and a marker on a ~ tile picks itself', () => {
    expect(nearestWaterTile(['...', '...'], [1, 1])).toBeNull();
    expect(nearestWaterTile(rows, [2, 1])).toEqual([2, 1]);
  });
});

describe('the wade order is a Command, never a state write (invariant 4)', () => {
  it('builds a move Command to the centre of the tile in Q16.16', () => {
    // tile (22, 33): (22.5, 33.5) in tiles is 1474560 and 2195456 in Q16.16
    expect(wadeCommand([7], [22, 33])).toEqual({ kind: 'move', ids: [7], x: 1474560, y: 2195456 });
  });
  it('hands exactly that Command to sim.queueCommand and writes no sim state', () => {
    const queued: unknown[] = [];
    const writes: string[] = [];
    const guard = (name: string): ProxyHandler<object> => ({
      set: (_t, k) => {
        writes.push(`${name}.${String(k)}`);
        return true;
      },
    });
    const sim = new Proxy(
      {
        queueCommand: (c: unknown) => queued.push(c),
        state: new Proxy({ posX: new Proxy([], guard('posX')), alive: [] }, guard('state')),
      },
      guard('sim')
    );
    const cmd = wadeCommand([7], [22, 33]);
    const run = new Function('window', `return ${wadeOrderScript(cmd)};`) as (w: unknown) => unknown;
    expect(run({ __lions: { sim } })).toBe(true);
    expect(queued).toEqual([{ kind: 'move', ids: [7], x: 1474560, y: 2195456 }]);
    expect(writes).toEqual([]);
  });
  it('the reading scripts write nothing either', () => {
    for (const script of [FIRST_INFANTRY_SCRIPT, positionScript(3)]) {
      expect(script).not.toMatch(/queueCommand|posX\[[^\]]*\]\s*=[^=]|posY\[[^\]]*\]\s*=[^=]|\.state\s*=/);
    }
  });
});

describe('wade arrival and views', () => {
  it('has arrived within 1.5 tiles of the tile centre, not beyond', () => {
    expect(hasArrived({ x: 22.5, y: 33.5 }, [22, 33])).toBe(true);
    expect(hasArrived({ x: 23.9, y: 33.5 }, [22, 33])).toBe(true);
    expect(hasArrived({ x: 24.1, y: 33.5 }, [22, 33])).toBe(false);
  });
  it('photographs the tile at z1 and z2.5 under names of their own', () => {
    expect(wadeViews('m', [22, 33])).toEqual([
      { name: 'm-wade-z1', x: 22, y: 33, zoom: 1, fog: false },
      { name: 'm-wade-z2.5', x: 22, y: 33, zoom: 2.5, fog: false },
    ]);
  });
});

// Fix round 1: a wrong private-field name must not read as a dry map.
describe('the tuning read-back (GH-871 P4 T6 fix round 1)', () => {
  const read = (renderer: unknown): unknown =>
    JSON.parse((new Function('window', `return ${READ_TUNING_SCRIPT};`) as (w: unknown) => string)({ __lions: { renderer } }));
  it('reads both reflectances off a wet ground material', () => {
    const groundMat = { uniforms: { uPuddleReflect: { value: 0.25 }, uMarshReflect: { value: 0.2 } } };
    expect(read({ groundMat })).toEqual({ puddle: 0.25, marsh: 0.2 });
  });
  it('reads null, null from a ground material with no wet uniform (a dry map)', () => {
    expect(read({ groundMat: { uniforms: {} } })).toEqual({ puddle: null, marsh: null });
    expect(read({ groundMat: {} })).toEqual({ puddle: null, marsh: null });
  });
  it('THROWS when there is no groundMat at all: that is a changed tree, not a dry map', () => {
    expect(() => read({})).toThrow(/no groundMat: tree changed/);
    expect(() => read({ ground: { uniforms: {} } })).toThrow(/no groundMat/);
  });
  it('a -r frame must read back the reflectance it was asked for', () => {
    const view = { name: 'm-a-z1-r0.35', reflect: 0.35 };
    expect(() => assertReflectApplied(view, { puddle: 0.35, marsh: 0.35 })).not.toThrow();
    expect(() => assertReflectApplied(view, { puddle: 0.25, marsh: 0.35 })).toThrow(/asked for reflectance 0\.35.*puddle=0\.25/);
    expect(() => assertReflectApplied(view, { puddle: 0.35, marsh: null })).toThrow(/marsh=null/);
    expect(() => assertReflectApplied(view, { puddle: null, marsh: null })).toThrow(/puddle=null/);
    // a plain view asks for nothing
    expect(() => assertReflectApplied({ name: 'm-a-z1' }, { puddle: 0.25, marsh: 0.25 })).not.toThrow();
  });
  it('a run that asked for --reflect and took no -r frame has failed', () => {
    expect(reflectRunFailed([0.2, 0.25], 0)).toBe(true);
    expect(reflectRunFailed([0.2, 0.25], 6)).toBe(false);
    expect(reflectRunFailed(undefined, 0)).toBe(false);
  });
});

describe('frameLine', () => {
  const rec = { calls: 12, triangles: 3456, textures: 7, geometries: 9 };
  it('prints the tick, the reflectances and the draw cost', () => {
    expect(frameLine('m-a-z1-r0.2', { ...rec, tick: 0, puddle: 0.2, marsh: 0.2 })).toBe(
      '  m-a-z1-r0.2: tick=0 puddle=0.2 marsh=0.2 calls=12 tris=3456 tex=7 geo=9'
    );
    expect(frameLine('m-wade-z2.5', { ...rec, tick: 380, puddle: 0.25, marsh: 0.25 })).toContain('tick=380 puddle=0.25');
    expect(frameLine('d-centre', { ...rec, tick: 0, puddle: null, marsh: null })).toBe(
      '  d-centre: tick=0 dry calls=12 tris=3456 tex=7 geo=9'
    );
  });
});

// ============================================================================
// GH-871 P4 T12: the S-L2 options. Literal grids, literal numbers: the oracles import nothing.
// ============================================================================

const T12_LINE = [
  '--port=5196',
  '--maps=ein_qasab',
  '--markers=ein_qasab:causeway_s,ein_qasab:kdf_start,ein_qasab:hamlet',
  '--zooms=1,1.6,2.5',
  '--quality=high,medium,low',
  '--ticks=6',
  '--motion=reduce',
  '--clip=5',
  '--stops=road,water,grass',
  '--out=/Users/ilpinto/dev/roaring-lions-ep/_coord/wet-theme/p4/look2/captures',
];

describe('T12 option parsing', () => {
  it('accepts the S-L2 command line, every old option unchanged', () => {
    const a = parseGroundCaptureArgs(T12_LINE);
    expect(a.port).toBe(5196);
    expect(a.maps).toEqual(['ein_qasab']);
    expect(a.markers?.map((m) => m.marker)).toEqual(['causeway_s', 'kdf_start', 'hamlet']);
    expect(a.zooms).toEqual([1, 1.6, 2.5]);
    expect(a.quality).toEqual(['high', 'medium', 'low']);
    expect(a.ticks).toBe(6);
    expect(a.motion).toBe('reduce');
    expect(a.clip).toBe(5);
    expect(a.stops).toEqual(['road', 'water', 'grass']);
    // the T6 line still parses to the T6 key set
    const t6 = parseGroundCaptureArgs(['--maps=ein_qasab', '--markers=ein_qasab:causeway_s', '--reflect=0.25', '--wade=ein_qasab:causeway_s']);
    expect(Object.keys(t6).sort()).toEqual(['decals', 'maps', 'markers', 'out', 'port', 'reflect', 'reuse', 'wade']);
  });
  it('a run without the T12 flags has none of their keys', () => {
    const a = parseGroundCaptureArgs(['--maps=ein_qasab', '--markers=ein_qasab:hamlet']);
    for (const k of ['quality', 'ticks', 'motion', 'clip', 'stops', 'zooms', 'vehicle', 'rim']) expect(k in a).toBe(false);
  });
  it('refuses a bad value of each', () => {
    const base = ['--maps=a', '--markers=a:m', '--zooms=1,1.6'];
    expect(() => parseGroundCaptureArgs([...base, '--quality=ultra'])).toThrow(/high, medium or low/);
    expect(() => parseGroundCaptureArgs([...base, '--quality=high,high'])).toThrow(/twice/);
    expect(() => parseGroundCaptureArgs([...base, '--quality='])).toThrow(/at least one/);
    expect(() => parseGroundCaptureArgs([...base, '--ticks=0'])).toThrow(/1\.\.60/);
    expect(() => parseGroundCaptureArgs([...base, '--ticks=six'])).toThrow(/whole number/);
    expect(() => parseGroundCaptureArgs([...base, '--motion=full'])).toThrow(/only takes "reduce"/);
    expect(() => parseGroundCaptureArgs([...base, '--clip=0'])).toThrow(/--clip/);
    expect(() => parseGroundCaptureArgs([...base, '--clip=999'])).toThrow(/--clip/);
    expect(() => parseGroundCaptureArgs([...base, '--stops=road,sky'])).toThrow(/road, water or grass/);
    expect(() => parseGroundCaptureArgs([...base, '--stops=road,road'])).toThrow(/twice/);
    expect(() => parseGroundCaptureArgs(['--maps=a', '--markers=a:m', '--zooms=1,1.0'])).toThrow(/twice/);
  });
  it('each needs --markers, and --ticks needs a zoom-1.6 marker view to strip', () => {
    for (const f of ['--quality=high', '--motion=reduce', '--clip=5', '--stops=road', '--zooms=1', '--vehicle', '--vehicle=m']) {
      expect(() => parseGroundCaptureArgs(['--maps=a', f])).toThrow(/--markers/);
    }
    expect(() => parseGroundCaptureArgs(['--maps=a', '--markers=a:m', '--ticks=3'])).toThrow(/zoom 1\.6/);
    expect(parseGroundCaptureArgs(['--maps=a', '--markers=a:m', '--zooms=1.6', '--ticks=3']).ticks).toBe(3);
  });
});

describe('the shipped ladder, pinned', () => {
  it('EXPECTED_RAIN_DROPS is the ladder QUALITY_PRESETS ships (6000 / 3500 / 525)', () => {
    expect(EXPECTED_RAIN_DROPS).toEqual({ high: 6000, medium: 3500, low: 525 });
    expect(QUALITY_PRESETS.high.rain?.drops).toBe(EXPECTED_RAIN_DROPS.high);
    expect(QUALITY_PRESETS.medium.rain?.drops).toBe(EXPECTED_RAIN_DROPS.medium);
    expect(QUALITY_PRESETS.low.rain?.drops).toBe(EXPECTED_RAIN_DROPS.low);
  });
});

describe('passes and names: no two frames share a file', () => {
  const rows = Array.from({ length: 48 }, () => '.'.repeat(48));
  const table = { causeway_s: [22, 34], hamlet: [42, 22] } as const;
  const views = viewsFor('m', rows, ['causeway_s', 'hamlet'], table, [1, 1.6, 2.5]);

  it('plans the baseline, then one pass per preset, then the reduced pass; no options is the baseline alone', () => {
    expect(planPasses({})).toEqual([{ preset: 'high', reduced: false, suffix: '', full: true }]);
    expect(planPasses({ quality: ['medium', 'low'], motion: 'reduce' })).toEqual([
      { preset: 'high', reduced: false, suffix: '', full: true },
      { preset: 'medium', reduced: false, suffix: '-medium', full: false },
      { preset: 'low', reduced: false, suffix: '-low', full: false },
      { preset: 'high', reduced: true, suffix: '-reduced', full: false },
    ]);
  });
  it('the marker zooms follow --zooms; the default stays 1 and 2.5', () => {
    expect(viewsFor('m', rows, ['hamlet'], table).filter((v) => v.name.startsWith('m-hamlet')).map((v) => v.zoom)).toEqual([1, 2.5]);
    expect(views.filter((v) => v.name.startsWith('m-hamlet')).map((v) => v.name)).toEqual(['m-hamlet-z1', 'm-hamlet-z1.6', 'm-hamlet-z2.5']);
  });
  it('suffixes the marker views only, as <view>-<preset> and <view>-reduced', () => {
    const high = suffixedViews(views, 'm', ['causeway_s'], '-high');
    expect(high.map((v) => v.name)).toEqual(['m-causeway_s-z1-high', 'm-causeway_s-z1.6-high', 'm-causeway_s-z2.5-high']);
    expect(high[1]).toEqual({ name: 'm-causeway_s-z1.6-high', x: 22, y: 34, zoom: 1.6, fog: false });
    expect(suffixedViews(views, 'm', ['hamlet'], '-reduced').map((v) => v.name)).toEqual(['m-hamlet-z1-reduced', 'm-hamlet-z1.6-reduced', 'm-hamlet-z2.5-reduced']);
  });
  it('every view of every pass has its own name (the distinct-names check)', () => {
    const wanted = ['causeway_s', 'hamlet'];
    const names = [
      ...views.map((v) => v.name),
      ...(['-high', '-medium', '-low', '-reduced'] as const).flatMap((sfx) => suffixedViews(views, 'm', wanted, sfx).map((v) => v.name)),
    ];
    // 4 centre + fog + 6 marker views in the baseline (no road on this grid), 6 more for each of 4 passes
    expect(names).toHaveLength(11 + 24);
    expect(new Set(names).size).toBe(names.length);
  });
  it('a claim register throws on a repeat, naming the file', () => {
    const c = new NameClaims();
    expect(c.claim('a')).toBe('a');
    expect(() => c.claim('a')).toThrow(/two views are named "a"/);
    expect(c.size).toBe(1);
  });
  it('names a tick frame by its tick and a stop by its kind', () => {
    expect(tickName('m-causeway_s-z1.6', 3)).toBe('m-causeway_s-z1.6-t3');
    expect(stopName('m', 'water')).toBe('m-squad-water');
  });
});

describe('a requested mode that took no frame fails the run', () => {
  const none = { presetFrames: {}, tickFrames: 0, reducedFrames: 0, clipPath: null, stopFrames: {}, vehicleFrames: 0, vehicleNoVehicle: [], vehicleNotMoving: [] };
  it('names each mode that took nothing', () => {
    const asked = { quality: ['high', 'low'] as const, ticks: 6, motion: 'reduce' as const, clip: 5, stops: ['road', 'water'] as const };
    const f = requestedModeFailures(asked, none);
    expect(f).toHaveLength(7);
    expect(f.join('\n')).toMatch(/--quality=low[^\n]*no low frame/);
    expect(f.join('\n')).toMatch(/--ticks=6/);
    expect(f.join('\n')).toMatch(/--motion=reduce/);
    expect(f.join('\n')).toMatch(/--clip=5/);
    expect(f.join('\n')).toMatch(/--stops=water/);
  });
  it('is empty when everything asked for was taken, and when nothing was asked', () => {
    const took = { presetFrames: { high: 6, low: 6 }, tickFrames: 18, reducedFrames: 6, clipPath: '/x/v.webm', stopFrames: { road: 1, water: 1 }, vehicleFrames: 6, vehicleNoVehicle: [], vehicleNotMoving: [] };
    expect(requestedModeFailures({ quality: ['high', 'low'], ticks: 6, motion: 'reduce', clip: 5, stops: ['road', 'water'] }, took)).toEqual([]);
    expect(requestedModeFailures({}, none)).toEqual([]);
  });
  it('one preset taking frames does not excuse another', () => {
    expect(requestedModeFailures({ quality: ['high', 'low'] }, { ...none, presetFrames: { high: 6 } })).toHaveLength(1);
  });
});

describe('--stops: the tiles', () => {
  // x is the column, y the row. Water interior at (2,2) only (3x3 of ~ around it); grass interior far right.
  const rows = [
    '...........', //
    '.~~~.......',
    '.~~~~......',
    '.~~~.......',
    '.....rrr...',
    '...........',
    '...........',
  ];
  it('a road tile is the nearest r, ties to the lowest (y, x), with no interior asked of a lane', () => {
    expect(stopTile(rows, [0, 4], 'road')).toEqual({ tile: [5, 4], nonKind: 7 });
    expect(stopTile(rows, [9, 4], 'road')).toEqual({ tile: [7, 4], nonKind: 7 });
    expect(stopTile(['r.r'], [1, 0], 'road')?.tile).toEqual([0, 0]);
  });
  it('a water tile is an INTERIOR one: all 8 neighbours are ~, the nearest such', () => {
    const w = stopTile(rows, [9, 0], 'water');
    expect(w).toEqual({ tile: [2, 2], nonKind: 0 });
    // the nearer ~ at (4,2) has non-water neighbours, so the interior one wins over it
    expect(rows[2][4]).toBe('~');
  });
  it('with no interior water it falls back to the fewest non-water neighbours, and says how many', () => {
    const thin = ['.....', '.~~~.', '.....'];
    // (2,1) has neighbours (1,1),(3,1) water and six land: 6 non-water; the end tiles have 7.
    expect(stopTile(thin, [0, 0], 'water')).toEqual({ tile: [2, 1], nonKind: 6 });
  });
  it('a grass tile is an interior open one', () => {
    expect(stopTile(rows, [9, 5], 'grass')).toEqual({ tile: [9, 5], nonKind: 0 });
    // next to the road the grass is not interior, so the nearest interior tile is chosen
    expect(stopTile(rows, [5, 3], 'grass')?.nonKind).toBe(0);
    expect(stopTile(rows, [5, 3], 'grass')?.tile).toEqual([6, 2]);
  });
  it('is null when the map has no tile of the kind', () => {
    expect(stopTile(['...', '...'], [1, 1], 'water')).toBeNull();
    expect(stopTile(['~~~'], [1, 0], 'road')).toBeNull();
  });
});

describe('--stops is a Command, never a state write (invariant 4)', () => {
  it('hands exactly the wade Command shape to sim.queueCommand and writes no sim state', () => {
    const queued: unknown[] = [];
    const writes: string[] = [];
    const guard = (name: string): ProxyHandler<object> => ({
      set: (_t, k) => {
        writes.push(`${name}.${String(k)}`);
        return true;
      },
    });
    const sim = new Proxy(
      {
        queueCommand: (c: unknown) => queued.push(c),
        state: new Proxy({ posX: new Proxy([], guard('posX')), posY: new Proxy([], guard('posY')), alive: [] }, guard('state')),
      },
      guard('sim')
    );
    const run = new Function('window', `return ${stopOrderScript(5, [2, 2])};`) as (w: unknown) => unknown;
    expect(run({ __lions: { sim } })).toBe(true);
    // tile (2,2): (2.5, 2.5) tiles is 163840 in Q16.16
    expect(queued).toEqual([{ kind: 'move', ids: [5], x: 163840, y: 163840 }]);
    expect(writes).toEqual([]);
  });
  it('the squad screen read writes nothing', () => {
    expect(squadScreenScript(3)).not.toMatch(/queueCommand|posX\[[^\]]*\]\s*=[^=]|\.state\s*=/);
  });
});

describe('halfToFloat and the height sampler', () => {
  it('decodes half floats from their bit patterns', () => {
    expect(halfToFloat(0x3c00)).toBe(1);
    expect(halfToFloat(0x4000)).toBe(2);
    expect(halfToFloat(0xc000)).toBe(-2);
    expect(halfToFloat(0x3800)).toBe(0.5);
    expect(halfToFloat(0x0000)).toBe(0);
    expect(halfToFloat(0x0001)).toBe(2 ** -24);
    expect(halfToFloat(0x7c00)).toBe(Infinity);
    // 2.3 in half is 0x409a = 2.30078125
    expect(halfToFloat(0x409a)).toBeCloseTo(2.30078125, 9);
  });
  it('samples bilinear at texel centres, clamped, on a 1x1-tile map (4x4 texels, value = column)', () => {
    const texels = Array.from({ length: 16 }, (_, k) => k % 4);
    const f = makeHeightSampler(texels, 1, 1);
    expect(f(0.125, 0.5)).toBeCloseTo(0, 12);
    expect(f(0.375, 0.5)).toBeCloseTo(1, 12);
    expect(f(0.5, 0.5)).toBeCloseTo(1.5, 12);
    expect(f(0, 0)).toBeCloseTo(0, 12);
    expect(f(1, 1)).toBeCloseTo(3, 12);
    expect(f(7, -4)).toBeCloseTo(3, 12);
  });
  it('refuses a texture of the wrong size', () => {
    expect(() => makeHeightSampler([1, 2, 3], 1, 1)).toThrow(/3 texels, expected 16/);
  });
});

describe('the on-screen drop count (the per-frame density label)', () => {
  const flat = (): number => 0;
  const at = (x: number, y: number, zoom: number, low: number, period: number) =>
    onScreenDropCount({ drops: 6000, low: { x: low, z: low }, period, keep: 1, fall: 0, view: { x, y, zoom, width: 1400, height: 900 }, ground: flat });
  // Hand check. 6,000 drops over a 64 x 64 window is 1.46 a tile^2. At zoom 1.6 the 1400x900 canvas
  // shows 1400/(64 * 1.6 * sqrt 2) * 2 = 19.3 across and 900 * sin 30 / (32 * 1.6 * sqrt 2) * 2 = 12.4 up
  // the screen, a ground diamond of 19.3 x 24.8 = 479 tiles^2: about 700 drops. At zoom 0.35 the screen is
  // larger than the whole 64 window (10,000 tiles^2 against 4,096), so every drop in it is on screen: about 6,000
  // (the map does not clip the count since GH-940: a drop off the map is a drop on screen).
  it('at zoom 1.6 mid-map is about 700, within a literal band', () => {
    const n = at(24, 24, 1.6, -4.3258, 64);
    expect(n).toBeGreaterThan(650);
    expect(n).toBeLessThan(770);
  });
  it('at zoom 0.35 the whole window is on screen: about 6,000 of 6,000', () => {
    const n = at(24, 24, 0.35, -8, 64);
    expect(n).toBeGreaterThan(5900);
    expect(n).toBeLessThanOrEqual(6000);
  });
  it('differs between zoom 0.35 and zoom 1.6 (the density the lead reads each frame by)', () => {
    expect(at(24, 24, 0.35, -8, 64)).toBeGreaterThan(4 * at(24, 24, 1.6, -4.3258, 64));
  });
  it('drops landing off the map ARE counted (GH-940): the (44,44) corner, whose window reaches past the 48 map, holds the mid-map count', () => {
    const corner = at(44, 44, 1.6, 9.5498, 64);
    const mid = at(24, 24, 1.6, -4.3258, 64);
    expect(corner).toBeGreaterThan(650);
    expect(corner).toBeLessThan(770);
    // The old cull took this to under 280 (the 48 map's edge), and the number the lead read was the void's share.
    expect(corner).toBeGreaterThan(0.9 * mid);
  });
  it('a keep fraction of 0 draws nothing and 0.5 about half (the instances whose keep seed is under it)', () => {
    const count = (keep: number): number =>
      onScreenDropCount({ drops: 6000, low: { x: -8, z: -8 }, period: 64, keep, fall: 0, view: { x: 24, y: 24, zoom: 0.35, width: 1400, height: 900 }, ground: flat });
    expect(count(0)).toBe(0);
    const whole = count(1);
    expect(whole).toBeGreaterThan(5900);
    expect(count(0.5)).toBeGreaterThan(whole * 0.45);
    expect(count(0.5)).toBeLessThan(whole * 0.55);
  });
  it('a drop count of 0 is 0', () => {
    expect(onScreenDropCount({ drops: 0, low: { x: 0, z: 0 }, period: 64, keep: 1, fall: 0, view: { x: 24, y: 24, zoom: 1, width: 1400, height: 900 }, ground: flat })).toBe(0);
  });
});

describe('the render read-back (GH-871 P4 T12)', () => {
  const read = (renderer: unknown, extra: Record<string, unknown> = {}): RenderRead =>
    JSON.parse(
      (new Function('window', 'document', `return ${READ_RENDER_SCRIPT};`) as (w: unknown, d: unknown) => string)(
        { __lions: { renderer, sim: { tickCount: 7 } } },
        { documentElement: { dataset: { motion: 'reduce', ...extra } } }
      )
    ) as RenderRead;
  const rain = { drops: 3500, mesh: { visible: false, material: { uniforms: { uFall: { value: 1.5 }, uLow: { value: { x: -4, y: -5 } }, uPeriod: { value: 64 }, uKeep: { value: 0.36 } } } }, mapWidth: 48, mapHeight: 48 };
  const renderer = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    opts: { weather: 'rain', quality: { rain: { drops: 3500 } }, reducedMotion: () => true },
    cssWidth: 1400,
    cssHeight: 900,
    camera: { x: 22, y: 34, zoom: 1.6 },
    rain,
    ...over,
  });
  it('reads the preset, the motion answer, the batch and the camera', () => {
    expect(read(renderer())).toEqual({
      weather: 'rain',
      qualityDrops: 3500,
      reduced: true,
      motionAttr: 'reduce',
      rain: { drops: 3500, visible: false, period: 64, keep: 0.36, fall: 1.5, low: { x: -4, z: -5 }, mapW: 48, mapH: 48 },
      view: { x: 22, y: 34, zoom: 1.6, width: 1400, height: 900 },
      tick: 7,
    });
  });
  it('a dry map reads rain null', () => {
    expect(read(renderer({ rain: null, opts: { weather: undefined, quality: { rain: { drops: 6000 } }, reducedMotion: () => false } })).rain).toBeNull();
  });
  it('THROWS naming the field when the tree has changed, never a silent null', () => {
    expect(() => read(renderer({ opts: undefined }))).toThrow(/renderer\.opts is missing/);
    expect(() => read(renderer({ opts: { reducedMotion: undefined } }))).toThrow(/opts\.reducedMotion is missing/);
    expect(() => read(renderer({ cssWidth: undefined }))).toThrow(/cssWidth/);
    expect(() => read(renderer({ camera: undefined }))).toThrow(/camera/);
    expect(() => read(renderer({ rain: { drops: 1, mesh: {} } }))).toThrow(/rain\.mesh\.material\.uniforms/);
    expect(() => read(renderer({ rain: { ...rain, mapWidth: undefined } }))).toThrow(/mapWidth/);
    // the keep uniform is part of the mirror now: a batch without it must not read as keep 1
    const noKeep = { ...rain, mesh: { ...rain.mesh, material: { uniforms: { uFall: { value: 1 }, uLow: { value: { x: 0, y: 0 } }, uPeriod: { value: 64 } } } } };
    expect(() => read(renderer({ rain: noKeep }))).toThrow(/uKeep/);
    // ...and a keep that is not a finite number is refused too (NaN would count every drop)
    for (const bad of [Number.NaN, Infinity, '0.5', undefined]) {
      const badKeep = { ...rain, mesh: { ...rain.mesh, material: { uniforms: { ...rain.mesh.material.uniforms, uKeep: { value: bad } } } } };
      expect(() => read(renderer({ rain: badKeep })), String(bad)).toThrow(/uKeep \(a finite number\)/);
    }
  });
  it('the height read finds none on a dry map and throws without texels on a wet one', () => {
    const run = (r: unknown): unknown => JSON.parse((new Function('window', `return ${READ_RAIN_HEIGHTS_SCRIPT};`) as (w: unknown) => string)({ __lions: { renderer: r } }));
    expect(run({ rain: null })).toBeNull();
    expect(run({ rain: { mapWidth: 1, mapHeight: 1, heightData: new Uint16Array([1, 2]) } })).toEqual({ w: 1, h: 1, bits: [1, 2] });
    expect(() => run({ rain: { mapWidth: 1, mapHeight: 1 } })).toThrow(/heightData is missing/);
  });
});

describe('the assertions: a pass must READ BACK what it asked for', () => {
  const wet = (over: Partial<RenderRead> = {}): RenderRead => ({
    weather: 'rain',
    qualityDrops: 6000,
    reduced: false,
    motionAttr: 'system',
    rain: { drops: 6000, visible: true, period: 64, keep: 1, fall: 0, low: { x: 0, z: 0 }, mapW: 48, mapH: 48 },
    view: { x: 0, y: 0, zoom: 1, width: 1400, height: 900 },
    tick: 0,
    ...over,
  });
  it('a booted preset must carry the ladder step: 6000, 3500, 525', () => {
    expect(() => assertPresetBooted('high', wet())).not.toThrow();
    expect(() => assertPresetBooted('medium', wet({ qualityDrops: 3500, rain: { ...wet().rain!, drops: 3500 } }))).not.toThrow();
    expect(() => assertPresetBooted('low', wet({ qualityDrops: 525, rain: { ...wet().rain!, drops: 525 } }))).not.toThrow();
    // asked for medium, booted high
    expect(() => assertPresetBooted('medium', wet())).toThrow(/booted for medium \(rain drops 3500\) but the renderer's quality carries 6000/);
    // quality right but the live batch is the wrong size, or absent on a wet map
    expect(() => assertPresetBooted('high', wet({ rain: { ...wet().rain!, drops: 1500 } }))).toThrow(/batch has 1500 instances/);
    expect(() => assertPresetBooted('high', wet({ rain: null }))).toThrow(/no rain batch/);
    // the pre-ladder low (1500) is a mismatch against the shipped 525
    expect(() => assertPresetBooted('low', wet({ qualityDrops: 1500 }))).toThrow(/quality carries 1500/);
    // a dry map has no batch to check
    expect(() => assertPresetBooted('high', wet({ weather: 'clear', rain: null }))).not.toThrow();
    expect(() => assertPresetBooted('high', wet({ qualityDrops: null }))).toThrow(/carries null/);
  });
  it('a reduced pass reads reducedMotion true, data-motion reduce and the rain mesh hidden', () => {
    const ok = wet({ reduced: true, motionAttr: 'reduce', rain: { ...wet().rain!, visible: false } });
    expect(() => assertMotion(true, ok)).not.toThrow();
    expect(() => assertMotion(true, wet())).toThrow(/reducedMotion\(\) says false/);
    expect(() => assertMotion(true, wet({ reduced: true, motionAttr: 'system' }))).toThrow(/data-motion is system/);
    expect(() => assertMotion(true, wet({ reduced: true, motionAttr: 'reduce' }))).toThrow(/rain mesh is still visible/);
    expect(() => assertMotion(true, wet({ reduced: true, motionAttr: 'reduce', rain: null }))).toThrow(/no rain batch/);
  });
  it('a full-motion pass reads reducedMotion false and the rain mesh visible', () => {
    expect(() => assertMotion(false, wet())).not.toThrow();
    expect(() => assertMotion(false, wet({ reduced: true }))).toThrow(/full-motion pass but the renderer's reducedMotion\(\) says true/);
    expect(() => assertMotion(false, wet({ rain: { ...wet().rain!, visible: false } }))).toThrow(/rain mesh is not visible/);
    expect(() => assertMotion(false, wet({ weather: 'clear', rain: null }))).not.toThrow();
  });
  it('rainLabel is null without a batch, 0 on screen while hidden, and refuses a batch without heights', () => {
    expect(rainLabel(wet({ rain: null }), null)).toBeNull();
    const hidden = wet({ rain: { ...wet().rain!, visible: false } });
    expect(rainLabel(hidden, () => 0)).toEqual({ onScreen: 0, total: 6000, period: 64, keep: 1, visible: false });
    expect(() => rainLabel(wet(), null)).toThrow(/height texels were not read/);
    const label = rainLabel(wet({ view: { x: 24, y: 24, zoom: 1.6, width: 1400, height: 900 }, rain: { ...wet().rain!, low: { x: -4.3258, z: -4.3258 } } }), () => 0);
    expect(label?.total).toBe(6000);
    expect(label?.onScreen).toBeGreaterThan(650);
    expect(label?.onScreen).toBeLessThan(770);
    // the keep fraction thins the count: a quarter of the instances is a quarter of the heads on screen (+-20%: a random thinning of ~700)
    const quarter = rainLabel(wet({ view: { x: 24, y: 24, zoom: 1.6, width: 1400, height: 900 }, rain: { ...wet().rain!, low: { x: -4.3258, z: -4.3258 }, keep: 0.25 } }), () => 0);
    expect(quarter?.keep).toBe(0.25);
    expect(quarter!.onScreen).toBeGreaterThan(label!.onScreen * 0.25 * 0.8);
    expect(quarter!.onScreen).toBeLessThan(label!.onScreen * 0.25 * 1.2);
  });
});

describe('frameLine carries the T12 labels', () => {
  const rec = { calls: 12, triangles: 3456, textures: 7, geometries: 9, tick: 4, puddle: 0.25, marsh: 0.25 };
  it('appends the preset, the zoom and the density; a record without them prints as before', () => {
    expect(frameLine('v', { ...rec, preset: 'medium', zoom: 1.6, rain: { onScreen: 410, total: 3500, period: 64, keep: 0.36, visible: true } })).toBe(
      '  v: tick=4 puddle=0.25 marsh=0.25 calls=12 tris=3456 tex=7 geo=9 preset=medium zoom=1.6 drops=410 P=64 keep=0.36 total=3500'
    );
    expect(frameLine('v', { ...rec, preset: 'high', zoom: 2.5, rain: { onScreen: 0, total: 6000, period: 32, keep: 1, visible: false } })).toContain('drops=0(hidden) P=32 keep=1 total=6000');
    expect(frameLine('v', { ...rec, preset: 'high', zoom: 1.6, rain: { onScreen: 1190, total: 6000, period: 41.149, keep: 0.7045, visible: true } })).toContain('drops=1190 P=41.1 keep=0.7 total=6000');
    expect(frameLine('v', { ...rec, preset: 'high', zoom: 1, rain: null })).toContain('preset=high zoom=1 rain=none');
    expect(frameLine('v', { ...rec, squadScreen: [700.4, 451.6] })).toContain(' squad=[700,452]');
  });
});

// Fix round 1: a stop frame must show the squad ON the requested tile, not mid-stride 1.5 tiles off.
describe('--stops: arrival, settling and what the squad stands on', () => {
  // x is the column, y the row: a one-lane road along y = 2 (x 1..6), water 3x3 at x 1..3, y 4..6.
  const rows = [
    '.........', //
    '.........',
    '.rrrrrr..',
    '.........',
    '.~~~.....',
    '.~~~.....',
    '.~~~.....',
  ];
  const road: [number, number] = [3, 2];
  it('the tolerances and cadence are the tight ones: 0.3 tile, polled every 5 ticks, 20 to settle', () => {
    expect(STOP_ARRIVE_TILES).toBe(0.3);
    expect(STOP_POLL_TICKS).toBe(5);
    expect(STOP_SETTLE_TICKS).toBe(20);
  });
  it('a squad 1.2 tiles from the road centre is NOT on the stop (the wade tolerance would say it was)', () => {
    // centre of tile (3,2) is (3.5, 2.5)
    expect(stopOutcome({ x: 4.7, y: 2.5 }, road)).toBe('DID NOT SETTLE');
    expect(isOnStop(rows, 'road', road, { x: 4.7, y: 2.5 })).toBe(false);
    expect(isOnStop(rows, 'road', road, { x: 3.5, y: 3.7 })).toBe(false);
  });
  it('within 0.3 tile of the centre is ARRIVED and on the stop; just outside is not', () => {
    expect(stopOutcome({ x: 3.5, y: 2.5 }, road)).toBe('ARRIVED');
    expect(stopOutcome({ x: 3.75, y: 2.5 }, road)).toBe('ARRIVED');
    expect(isOnStop(rows, 'road', road, { x: 3.75, y: 2.5 })).toBe(true);
    expect(stopOutcome({ x: 3.85, y: 2.5 }, road)).toBe('DID NOT SETTLE');
    expect(stopOutcome({ x: 5.1, y: 2.5 }, road)).toBe('DID NOT ARRIVE');
  });
  it('reads the glyph under the lead entity, and the kind needs its own glyph (r, ~, .)', () => {
    expect([stopGlyph('road'), stopGlyph('water'), stopGlyph('grass')]).toEqual(['r', '~', '.']);
    expect(standsOn(rows, { x: 3.5, y: 2.5 })).toBe('r');
    expect(standsOn(rows, { x: 2.1, y: 5.9 })).toBe('~');
    expect(standsOn(rows, { x: 7.5, y: 0.5 })).toBe('.');
    expect(standsOn(rows, { x: -0.5, y: 0.5 })).toBe('');
    expect(standsOn(rows, { x: 3.5, y: 99 })).toBe('');
  });
  it('a squad at the tile centre but on the WRONG glyph is not on the stop (the glyph check)', () => {
    // tile (7,0) is grass; a road stop that was handed it is tight to the centre yet not on a road
    expect(stopOutcome({ x: 7.5, y: 0.5 }, [7, 0])).toBe('ARRIVED');
    expect(isOnStop(rows, 'road', [7, 0], { x: 7.5, y: 0.5 })).toBe(false);
    expect(isOnStop(rows, 'grass', [7, 0], { x: 7.5, y: 0.5 })).toBe(true);
    expect(isOnStop(rows, 'water', [2, 5], { x: 2.5, y: 5.5 })).toBe(true);
  });
  it('counts consecutive polls with under 0.01 tile of movement, and resets on a step', () => {
    expect(nextStall(0, { x: 1, y: 1 }, { x: 1.005, y: 1 })).toBe(1);
    expect(nextStall(2, { x: 1, y: 1 }, { x: 1, y: 1 })).toBe(3);
    expect(nextStall(2, { x: 1, y: 1 }, { x: 1.2, y: 1 })).toBe(0);
  });
});

// ============================================================================
// GH-871 P4 S-L2 ruling 4: one ordered vehicle, for the mud spray (--vehicle)
// ============================================================================

describe('--vehicle parsing', () => {
  const base = ['--maps=ein_qasab', '--markers=ein_qasab:causeway_s,ein_qasab:kdf_start'];
  it('a bare --vehicle means the first --markers entry; --vehicle=<marker> names one', () => {
    expect(parseGroundCaptureArgs([...base, '--vehicle']).vehicle).toEqual({ marker: null });
    expect(parseGroundCaptureArgs([...base, '--vehicle=kdf_start']).vehicle).toEqual({ marker: 'kdf_start' });
    expect(parseVehicleMarker(' hamlet ')).toBe('hamlet');
  });
  it('is absent without the flag, and adds exactly the one key `vehicle` to a T12 line', () => {
    expect('vehicle' in parseGroundCaptureArgs(base)).toBe(false);
    const withIt = parseGroundCaptureArgs([...T12_LINE, '--vehicle']);
    const without = parseGroundCaptureArgs(T12_LINE);
    expect(Object.keys(withIt).filter((k) => !(k in without))).toEqual(['vehicle']);
    // every other value is what it was
    expect({ ...withIt, vehicle: undefined }).toEqual({ ...without, vehicle: undefined });
  });
  it('the old options parse as before beside it (the T6 key set, pinned)', () => {
    const t6 = parseGroundCaptureArgs(['--maps=ein_qasab', '--markers=ein_qasab:causeway_s', '--reflect=0.25', '--wade=ein_qasab:causeway_s']);
    expect(Object.keys(t6).sort()).toEqual(['decals', 'maps', 'markers', 'out', 'port', 'reflect', 'reuse', 'wade']);
  });
  it('refuses an empty marker, a marker the run does not have, and no --markers at all', () => {
    expect(() => parseGroundCaptureArgs([...base, '--vehicle='])).toThrow(/marker name/);
    expect(() => parseGroundCaptureArgs([...base, '--vehicle=hamlet'])).toThrow(/not in --markers \(have: causeway_s, kdf_start\)/);
    expect(() => parseGroundCaptureArgs(['--maps=a', '--vehicle'])).toThrow(/--markers/);
  });
});

describe('--vehicle: the road tile', () => {
  // x is the column, y the row. A road along y = 1 (x 0..19) and a short one at x = 3, y 4..5.
  const rows = [
    '....................',
    'rrrrrrrrrrrrrrrrrrrr',
    '....................',
    '....................',
    '...r................',
    '...r................',
  ];
  it('is the road tile nearest the marker among those at least minDistance from the vehicle', () => {
    // vehicle at (3,4): the road tile (3,4) is its own, (3,5) is 1 away, the y=1 road is 3 away at x=3.
    // minDistance 10, marker (15,1): the nearest-to-marker tile >= 10 from (3,4) is (15,1) (dist 12.4)
    const p = vehicleRoadTile(rows, [3, 4], [15, 1], 10);
    expect(p).toEqual({ tile: [15, 1], kind: 'far', distance: Math.hypot(12, 3), minDistance: 10 });
  });
  it('skips the tiles that are too near: a marker at the vehicle still sends it 10 tiles off', () => {
    const p = vehicleRoadTile(rows, [3, 1], [3, 1], 10);
    // road tiles >= 10 from (3,1) are x >= 13 on the y=1 road; nearest the marker is (13,1)
    expect(p?.tile).toEqual([13, 1]);
    expect(p?.kind).toBe('far');
  });
  it('ties go to the lowest (y, x)', () => {
    expect(vehicleRoadTile(['r.r', '...'], [1, 1], [1, 0], 0)?.tile).toEqual([0, 0]);
  });
  it('falls back to the road tile nearest the marker, not the vehicle\'s own, and says so', () => {
    const p = vehicleRoadTile(rows, [3, 4], [3, 5], 100);
    expect(p).toEqual({ tile: [3, 5], kind: 'nearest', distance: 1, minDistance: 100 });
    // standing on the only road tile there is nowhere to go
    expect(vehicleRoadTile(['.r.'], [1, 0], [1, 0], 10)).toBeNull();
  });
  it('is null on a map with no road', () => {
    expect(vehicleRoadTile(['...', '...'], [0, 0], [1, 1], 10)).toBeNull();
  });
  it('the minimum distance is 10, and grows with a fast hull so it is still driving on the last shot', () => {
    expect(VEHICLE_MIN_DISTANCE).toBe(10);
    expect(vehicleMinDistance(0.05)).toBe(10); // 0.05 * 120 * 1.25 = 7.5
    expect(vehicleMinDistance(0.2)).toBe(30); // 0.2 * 120 * 1.25 = 30
    expect(vehicleMinDistance(0.15)).toBe(23); // 22.5 rounded up
  });
});

describe('--vehicle: a vehicle is a wheeled, non-air, non-soft unit type (the renderer sprays only !isSoft hulls)', () => {
  // The literal unit-type table, in id order. isSoft is the sim's armour-front-under-30 mm answer.
  const types = [
    { id: 'rifle_squad', role: 'infantry', wheeled: false, isAir: false, isSoft: true, stepPerTick: 6554 },
    { id: 'manpad_team', role: 'aa', wheeled: false, isAir: false, isSoft: true, stepPerTick: 6554 },
    { id: 'drone', role: 'drone', wheeled: true, isAir: true, isSoft: true, stepPerTick: 13107 },
    { id: 'rocket_battery', role: 'artillery', wheeled: true, isAir: false, isSoft: true, stepPerTick: 9830 },
    { id: 'jeep_shoded', role: 'scout', wheeled: true, isAir: false, isSoft: true, stepPerTick: 13107 },
    { id: 'technical', role: 'aa', wheeled: true, isAir: false, isSoft: true, stepPerTick: 11796 }, // armour 15
    { id: 'mbt_lavi', role: 'mbt', wheeled: true, isAir: false, isSoft: false, stepPerTick: 3604 }, // armour 700
  ];
  const run = (typeIdx: number[], alive: number[], side: number[]): unknown => {
    const sim = { entityCount: typeIdx.length, unitTypes: types, state: { typeIdx, alive, side } };
    return JSON.parse((new Function('window', `return ${FIRST_VEHICLE_SCRIPT};`) as (w: unknown) => string)({ __lions: { sim } }));
  };
  const lavi = { id: 6, typeId: 'mbt_lavi', stepPerTick: 3604 / 65536 };
  it('skips infantry, a manpad (role aa, wheeled false), an air hull and every SOFT wheeled hull, and takes the Lavi', () => {
    // entities: rifle, manpad, drone, rocket_battery, jeep, technical, mbt_lavi
    expect(run([0, 1, 2, 3, 4, 5, 6], [1, 1, 1, 1, 1, 1, 1], [0, 0, 0, 0, 0, 0, 0])).toEqual({ ...lavi, id: 6 });
  });
  it('skips the dead and the other side, and the first LIVING vehicle wins', () => {
    expect(run([6, 6], [0, 1], [0, 0])).toEqual({ ...lavi, id: 1 });
    expect(run([6, 6], [1, 1], [1, 0])).toEqual({ ...lavi, id: 1 });
  });
  it('is null (NO VEHICLE) when only foot units, a manpad, an air hull and soft trucks are alive', () => {
    expect(run([0, 1, 2], [1, 1, 1], [0, 0, 0])).toBeNull();
    expect(run([3, 4, 5], [1, 1, 1], [0, 0, 0])).toBeNull(); // rocket truck, jeep, technical: wheeled but soft
    expect(run([], [], [])).toBeNull();
  });
  it('reads, and writes nothing', () => {
    expect(FIRST_VEHICLE_SCRIPT).not.toMatch(/queueCommand|posX\[[^\]]*\]\s*=[^=]|posY\[[^\]]*\]\s*=[^=]|\.state\s*=/);
    expect(VEHICLE_EMITTER_SCRIPT).not.toMatch(/queueCommand|\.state\b/);
  });
});

describe('--vehicle is a Command, never a state write (invariant 4)', () => {
  const harness = (script: string) => {
    const queued: unknown[] = [];
    const writes: string[] = [];
    const guard = (name: string): ProxyHandler<object> => ({
      set: (_t, k) => {
        writes.push(`${name}.${String(k)}`);
        return true;
      },
    });
    const sim = new Proxy(
      {
        queueCommand: (c: unknown) => queued.push(c),
        state: new Proxy({ posX: new Proxy([], guard('posX')), posY: new Proxy([], guard('posY')), alive: [] }, guard('state')),
      },
      guard('sim')
    );
    const result = (new Function('window', `return ${script};`) as (w: unknown) => unknown)({ __lions: { sim } });
    return { queued, writes, result };
  };
  it('hands exactly one move Command to sim.queueCommand and writes no sim state', () => {
    const h = harness(vehicleOrderScript(9, [15, 1]));
    expect(h.result).toBe(true);
    // tile (15,1): (15.5, 1.5) tiles is 1015808 and 98304 in Q16.16
    expect(h.queued).toEqual([{ kind: 'move', ids: [9], x: 1015808, y: 98304 }]);
    expect(h.writes).toEqual([]);
  });
  it('the harness sees a teleport: a script that writes the position is caught (the guard can fail)', () => {
    const h = harness(`(() => { const s = window.__lions.sim.state; s.posX[9] = 1015808; s.posY[9] = 98304; return true; })()`);
    expect(h.writes).toEqual(['posX.9', 'posY.9']);
    expect(h.queued).toEqual([]);
  });
});

describe('--vehicle: whether it is moving is read over a 5-tick window, never assumed', () => {
  it('moving is a travel of at least 0.05 tile over 5 ticks; the speed comes from the same window at the sim\'s 20 Hz', () => {
    expect(VEHICLE_MOVING_MIN).toBe(0.05);
    expect(VEHICLE_WINDOW_TICKS).toBe(5);
    expect(VEHICLE_TICK_HZ).toBe(TICKS_PER_SECOND);
    // a Lavi-ish 0.275 tile in 5 ticks: 0.055 tile a tick, 1.1 tiles a second
    const m = vehicleMotion({ x: 10, y: 5 }, { x: 10.275, y: 5 });
    expect(m.moving).toBe(true);
    expect(m.windowTicks).toBe(5);
    expect(m.tiles).toBeCloseTo(0.275, 10);
    expect(m.tilesPerTick).toBeCloseTo(0.055, 10);
    expect(m.speedTilesPerSec).toBeCloseTo(1.1, 10);
    expect(vehicleMotion({ x: 0, y: 0 }, { x: 0.3, y: 0.4 }).tiles).toBeCloseTo(0.5, 10);
  });
  it('a hull that moved 0.04 tile in the window, or not at all, is NOT moving', () => {
    expect(vehicleMotion({ x: 10, y: 5 }, { x: 10.04, y: 5 }).moving).toBe(false);
    expect(vehicleMotion({ x: 10, y: 5 }, { x: 10, y: 5 })).toEqual({ windowTicks: 5, tiles: 0, tilesPerTick: 0, speedTilesPerSec: 0, moving: false });
    expect(vehicleMotion({ x: 10, y: 5 }, { x: 10, y: 5.0625 }).moving).toBe(true); // 2^-4, exact in binary
  });
  it('reads the window from the position history: a one-tick glitch (no step on the last tick) still reads moving', () => {
    // positions at ticks 0..6: the hull creeps 0.06 a tick, but tick 6 repeats tick 5 (a stalled step)
    const h = [10, 10.06, 10.12, 10.18, 10.24, 10.3, 10.3].map((x) => ({ x, y: 5 }));
    expect(vehicleMotionAt(h, 6).moving).toBe(true); // 10.3 - 10.06 = 0.24 over ticks 1..6
    expect(vehicleMotionAt(h, 6).tiles).toBeCloseTo(0.24, 10);
    expect(vehicleMotionAt(h, 5).tiles).toBeCloseTo(0.3, 10);
  });
  it('a stationary hull fails the window however long the history, and a window that does not fit throws', () => {
    const still = Array.from({ length: 30 }, () => ({ x: 10, y: 5 }));
    expect(vehicleMotionAt(still, 20).moving).toBe(false);
    expect(() => vehicleMotionAt(still.slice(0, 4), 3)).toThrow(/no 5-tick window/);
    expect(() => vehicleMotionAt(still.slice(0, 10), 20)).toThrow(/no 5-tick window/);
  });
});

describe('--vehicle: the stepped run draws three 60 Hz frames a tick (the frame dt is controlled, not whatever rAF last saw)', () => {
  // A renderer whose frame() records the dt it is finally called with; step(1) is one tick and ONE frame at a stale dt.
  const make = () => {
    const calls: number[] = [];
    const proto = { frame(_a: number, dt: number) { calls.push(dt); } };
    const r = Object.create(proto) as Record<string, unknown>;
    const sim = { tickCount: 100, state: { posX: [0, 3 * 65536], posY: [0, 5 * 65536] } };
    const L = {
      renderer: r,
      sim,
      step: (n: number) => {
        sim.tickCount += n;
        (r.frame as (a: number, dt: number) => void)(1, 100); // the stale lastFrameMs of a frozen rAF loop
        return sim.tickCount;
      },
    };
    const run = (script: string): unknown => (new Function('window', `return ${script};`) as (w: unknown) => unknown)({ __lions: L });
    return { calls, r, run };
  };
  it('constants: 60 Hz frames, three a tick', () => {
    expect(VEHICLE_FRAME_DT_MS).toBeCloseTo(16.6667, 4);
    expect(VEHICLE_FRAMES_PER_TICK).toBe(3);
  });
  it('the wrapper turns any non-zero dt into 16.667 ms and keeps a zero-time repaint at 0', () => {
    const { calls, r, run } = make();
    run(VEHICLE_FRAME_WRAP_SCRIPT);
    (r.frame as (a: number, dt: number) => void)(1, 100);
    (r.frame as (a: number, dt: number) => void)(1, 0);
    (r.frame as (a: number, dt: number) => void)(1, 7);
    expect(calls).toEqual([VEHICLE_FRAME_DT_MS, 0, VEHICLE_FRAME_DT_MS]);
  });
  it('one tick is step(1) plus two more frames: three frames of 16.667 ms, the tick, and the hull position', () => {
    const { calls, run } = make();
    run(VEHICLE_FRAME_WRAP_SCRIPT);
    const out = JSON.parse(run(vehicleTickScript(1)) as string);
    expect(out).toEqual({ x: 3, y: 5, tick: 101 });
    expect(calls).toEqual([VEHICLE_FRAME_DT_MS, VEHICLE_FRAME_DT_MS, VEHICLE_FRAME_DT_MS]);
  });
  it('without the wrapper the first frame keeps the stale dt (what the wrapper exists to fix)', () => {
    const { calls, run } = make();
    run(vehicleTickScript(1));
    expect(calls).toEqual([100, VEHICLE_FRAME_DT_MS, VEHICLE_FRAME_DT_MS]);
  });
  it('a second install throws, and the unwrap deletes the own property and reports it gone (false)', () => {
    const { r, run } = make();
    run(VEHICLE_FRAME_WRAP_SCRIPT);
    expect(Object.prototype.hasOwnProperty.call(r, 'frame')).toBe(true);
    expect(() => run(VEHICLE_FRAME_WRAP_SCRIPT)).toThrow(/already wrapped/);
    expect(run(VEHICLE_FRAME_UNWRAP_SCRIPT)).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(r, 'frame')).toBe(false);
  });
  it('the unwrap reports true when the instance still has its own frame (a wrapper that could not be removed)', () => {
    const { r, run } = make();
    Object.defineProperty(r, 'frame', { value: () => undefined, configurable: false });
    expect(run(VEHICLE_FRAME_UNWRAP_SCRIPT)).toBe(true);
  });
  it('the tick script writes no state', () => {
    expect(vehicleTickScript(3)).not.toMatch(/queueCommand|posX\[[^\]]*\]\s*=[^=]|\.state\s*=/);
  });
});

describe('--vehicle: names, shots and the emitter', () => {
  it('names a frame <map>-<marker>-z<zoom>-vehicle-t<n>, and the six shots are distinct from the strip frames', () => {
    expect(vehicleName('m', 'causeway_s', 1.6, 20)).toBe('m-causeway_s-z1.6-vehicle-t20');
    expect(VEHICLE_TICKS).toEqual([20, 60, 120]);
    expect(VEHICLE_ZOOMS).toEqual([1.6, 2.5]);
    const c = new NameClaims();
    for (const t of VEHICLE_TICKS) for (const z of VEHICLE_ZOOMS) c.claim(vehicleName('m', 'causeway_s', z, t));
    expect(c.size).toBe(6);
    // the tick strip's own t20 frame of the same view is another file
    expect(() => c.claim(tickName('m-causeway_s-z1.6', 20))).not.toThrow();
    expect(() => c.claim(vehicleName('m', 'causeway_s', 1.6, 60))).toThrow(/two views are named/);
  });
  it('under rain the emitter must be vehicle_mud: anything else throws, naming both; dry maps are not asserted', () => {
    expect(assertVehicleEmitter('rain', 'vehicle_mud')).toBe('vehicle_mud');
    expect(() => assertVehicleEmitter('rain', 'vehicle_dust')).toThrow(/wet \(rain\) but the moving vehicle trails "vehicle_dust", not "vehicle_mud"/);
    expect(assertVehicleEmitter('clear', 'vehicle_dust')).toBe('vehicle_dust');
    expect(assertVehicleEmitter(null, 'vehicle_dust')).toBe('vehicle_dust');
    expect(() => assertVehicleEmitter('rain', undefined)).toThrow(/not an emitter name/);
    expect(() => assertVehicleEmitter('rain', '')).toThrow(/not an emitter name/);
  });
  it('the emitter read calls the renderer\'s own method and throws when it is gone', () => {
    const run = (r: unknown): unknown => (new Function('window', `return ${VEHICLE_EMITTER_SCRIPT};`) as (w: unknown) => unknown)({ __lions: { renderer: r } });
    expect(run({ vehicleMoveEmitterName: () => 'vehicle_mud' })).toBe('vehicle_mud');
    expect(() => run({})).toThrow(/vehicleMoveEmitterName is missing/);
  });
  it('the legend line names the flag, the ticks and the zooms', () => {
    const l = vehicleLegend();
    expect(l).toMatch(/^legend: --vehicle:/);
    expect(l).toContain('z1.6 and z2.5');
    expect(l).toContain('20, 60, 120');
    expect(l).toContain('moving=');
    expect(l).toContain('3 frames of 16.7 ms');
    expect(l).toContain('vehicle_mud sprites are 3-5 px, alpha <= 0.5: small and faint by design');
  });
});

describe('--vehicle: a run with no vehicle, or a stationary one, fails', () => {
  const none = { presetFrames: {}, tickFrames: 0, reducedFrames: 0, clipPath: null, stopFrames: {}, vehicleFrames: 0, vehicleNoVehicle: [] as string[], vehicleNotMoving: [] as string[] };
  const asked = { vehicle: { marker: null } };
  it('NO VEHICLE on a map is an ERROR line, and the missing frames are not blamed on the maps', () => {
    const f = requestedModeFailures(asked, { ...none, vehicleNoVehicle: ['ein_qasab'] });
    expect(f).toEqual(['--vehicle: NO VEHICLE on map ein_qasab: no living side-0 wheeled vehicle to order']);
  });
  it('a vehicle option that took no frame anywhere (no map had the marker) fails', () => {
    expect(requestedModeFailures(asked, none)).toEqual(['--vehicle was given but no vehicle frame was taken (no map in --maps had a marker to drive towards)']);
  });
  it('each NOT MOVING frame is an ERROR line even when frames were taken', () => {
    const f = requestedModeFailures(asked, { ...none, vehicleFrames: 6, vehicleNotMoving: ['m-c-z1.6-vehicle-t60', 'm-c-z2.5-vehicle-t60'] });
    expect(f).toHaveLength(2);
    expect(f[0]).toMatch(/NOT MOVING at m-c-z1\.6-vehicle-t60/);
  });
  it('a clean run and a run that never asked are both empty', () => {
    expect(requestedModeFailures(asked, { ...none, vehicleFrames: 6 })).toEqual([]);
    expect(requestedModeFailures({}, { ...none, vehicleNoVehicle: ['x'], vehicleNotMoving: ['y'] })).toEqual([]);
  });
});

describe('--rim: the rain-rim gains each stop frame is repainted at (GH-871 P4 PR 914)', () => {
  const base = ['--maps=ein_qasab', '--markers=ein_qasab:causeway_s', '--stops=road,water,grass'];

  it('parses gains in the order typed, 0 as a control, and no duplicates', () => {
    expect(parseRim('0.2,0.4,0.8')).toEqual([0.2, 0.4, 0.8]);
    expect(parseRim(' 0 , 0.5 ')).toEqual([0, 0.5]);
    expect(parseRim('0.4')).toEqual([0.4]);
    expect(parseRim(String(RIM_GAIN_MAX))).toEqual([8]);
    expect(RIM_GAIN_MAX).toBe(8);
  });

  it('refuses a bad gain, a repeat (0.4 and 0.40 are one number and one file name), and an empty list', () => {
    expect(() => parseRim('-0.1')).toThrow(/--rim wants gains in 0\.\.8, got "-0\.1"/);
    expect(() => parseRim('8.5')).toThrow(/0\.\.8/);
    expect(() => parseRim('NaN')).toThrow(/0\.\.8/);
    expect(() => parseRim('Infinity')).toThrow(/0\.\.8/);
    expect(() => parseRim('half')).toThrow(/got "half"/);
    expect(() => parseRim('0.4,0.40')).toThrow(/names 0\.4 twice \("0\.40"\)/);
    expect(() => parseRim('')).toThrow(/at least one gain/);
    expect(() => parseRim(',')).toThrow(/at least one gain/);
  });

  it('is absent without the flag, adds exactly the one key `rim` to a line, and needs --stops', () => {
    expect('rim' in parseGroundCaptureArgs(base)).toBe(false);
    const withIt = parseGroundCaptureArgs([...base, '--rim=0.2,0.4']);
    expect(withIt.rim).toEqual([0.2, 0.4]);
    expect(Object.keys(withIt).filter((k) => !(k in parseGroundCaptureArgs(base)))).toEqual(['rim']);
    expect(() => parseGroundCaptureArgs(['--maps=ein_qasab', '--markers=ein_qasab:causeway_s', '--rim=0.4'])).toThrow(/--rim repaints the --stops frames/);
    expect(() => parseGroundCaptureArgs(['--maps=ein_qasab', '--rim=0.4'])).toThrow(/--stops/);
    expect(() => parseGroundCaptureArgs([...base, '--rim=0.4,0.4'])).toThrow(/twice/);
  });

  it('every old option parses as it did beside it (the key sets of the T6 and T12 lines, pinned)', () => {
    const t6 = parseGroundCaptureArgs(['--maps=ein_qasab', '--markers=ein_qasab:causeway_s', '--reflect=0.25', '--wade=ein_qasab:causeway_s']);
    expect(Object.keys(t6).sort()).toEqual(['decals', 'maps', 'markers', 'out', 'port', 'reflect', 'reuse', 'wade']);
    const t12 = parseGroundCaptureArgs(T12_LINE);
    expect(Object.keys(t12).sort()).toEqual(['clip', 'decals', 'maps', 'markers', 'motion', 'out', 'port', 'quality', 'reuse', 'stops', 'ticks', 'zooms']);
    expect(Object.keys(parseGroundCaptureArgs([...T12_LINE, '--rim=0.4'])).sort()).toEqual([...Object.keys(t12), 'rim'].sort());
  });

  it('names a repainted frame <stop frame>-rim<g>, and every name in a run is distinct', () => {
    expect(rimName('ein_qasab-squad-road', 0.4)).toBe('ein_qasab-squad-road-rim0.4');
    expect(rimName('ein_qasab-squad-water', 0)).toBe('ein_qasab-squad-water-rim0');
    const view = { name: stopName('ein_qasab', 'grass'), x: 26.5, y: 36.5, zoom: 2.5, fog: false };
    const views = rimViews(view, [0, 0.2, 0.4, 0.8]);
    expect(views.map((v) => v.name)).toEqual([
      'ein_qasab-squad-grass-rim0',
      'ein_qasab-squad-grass-rim0.2',
      'ein_qasab-squad-grass-rim0.4',
      'ein_qasab-squad-grass-rim0.8',
    ]);
    expect(views.map((v) => v.rim)).toEqual([0, 0.2, 0.4, 0.8]);
    // The camera is the stop frame's own: the repaint is of the same frozen view.
    for (const v of views) expect([v.x, v.y, v.zoom, v.fog]).toEqual([26.5, 36.5, 2.5, false]);
    // All three stops, plain frame plus every gain: one claim each, no collision.
    const claims = new NameClaims();
    for (const kind of ['road', 'water', 'grass'] as const) {
      const plain = { name: stopName('ein_qasab', kind) };
      claims.claim(plain.name);
      for (const v of rimViews(plain, [0.2, 0.4, 0.8])) claims.claim(v.name);
    }
    expect(claims.size).toBe(12);
  });

  it('a frame must read back the gain it was asked for, and a renderer with no rim material fails loud', () => {
    const read = { gain: 0.4, power: 3, wanted: 0.4, built: true };
    expect(() => assertRimApplied('m-squad-road-rim0.4', 0.4, read)).not.toThrow();
    expect(() => assertRimApplied('m-squad-road-rim0.8', 0.8, read)).toThrow(/asked for rim gain 0\.8 but the uniform reads 0\.4/);
    expect(() => assertRimApplied('m-squad-road-rim0.4', 0.4, { ...read, built: false })).toThrow(/no rim material/);
    expect(() => assertRimApplied('m-squad-road-rim0', 0, { ...read, gain: 0 })).not.toThrow();
    expect(() => assertRimApplied('m-squad-road-rim0.4', 0.4, { ...read, gain: Number.NaN })).toThrow(/reads NaN/);
  });

  it('the restore is checked on the knob\'s own value: a layer-off effective 0 is not mistaken for the default', () => {
    const before = { gain: 0, power: 3, wanted: 0.4, built: true };
    expect(() => assertRimRestored('m-squad-road', before, { ...before })).not.toThrow();
    // restored to the effective 0 instead of 0.4: wanted reads 0, a different default for the next stop
    expect(() => assertRimRestored('m-squad-road', before, { ...before, wanted: 0 })).toThrow(/was 0\.4 before the rim frames and reads 0 after/);
    expect(() => assertRimRestored('m-squad-road', { ...before, gain: 0.4 }, { ...before, gain: 0.8, wanted: 0.4 })).not.toThrow();
  });

  it('READ_RIM_SCRIPT reads debugRainRim off the renderer and THROWS on a tree without it', () => {
    const run = (renderer: unknown): unknown =>
      JSON.parse((new Function('window', `return ${READ_RIM_SCRIPT};`) as (w: unknown) => string)({ __lions: { renderer } }));
    expect(run({ debugRainRim: () => ({ gain: 0.4, power: 3, wanted: 0.4, built: true }) })).toEqual({ gain: 0.4, power: 3, wanted: 0.4, built: true });
    expect(() => run({})).toThrow(/no debugRainRim/);
  });

  it('a requested gain that took no frame fails the run, one gain does not excuse another', () => {
    const none = { presetFrames: {}, tickFrames: 0, reducedFrames: 0, clipPath: null, stopFrames: {}, vehicleFrames: 0, vehicleNoVehicle: [] as string[], vehicleNotMoving: [] as string[] };
    expect(requestedModeFailures({ rim: [0.2, 0.4] }, none)).toHaveLength(2);
    expect(requestedModeFailures({ rim: [0.2, 0.4] }, { ...none, rimFrames: { '0.2': 3 } })).toEqual([
      '--rim=0.4 was given but no rim 0.4 frame was taken (no --stops frame was taken)',
    ]);
    expect(requestedModeFailures({ rim: [0.2, 0.4] }, { ...none, rimFrames: { '0.2': 3, '0.4': 3 } })).toEqual([]);
    expect(requestedModeFailures({}, none)).toEqual([]);
  });

  it('frameLine prints the gain read back, and nothing for a plain frame', () => {
    const rec = { calls: 12, triangles: 3456, textures: 7, geometries: 9, tick: 420, puddle: 0.35, marsh: 0.25, squadScreen: [700, 450] as const };
    expect(frameLine('m-squad-road-rim0.8', { ...rec, rim: { gain: 0.8, power: 3, wanted: 0.8, built: true } })).toBe(
      '  m-squad-road-rim0.8: tick=420 puddle=0.35 marsh=0.25 calls=12 tris=3456 tex=7 geo=9 squad=[700,450] rim=0.8'
    );
    expect(frameLine('m-squad-road', rec)).not.toContain('rim=');
  });
});

describe('--read: the KDF readability sweep (GH-871 cheap-wet follow-up)', () => {
  it('parses name:rim/power/exposure/contrast/chroma/plain, trailing fields defaulting to the control', () => {
    expect(parseRead('none:0')).toEqual([{ name: 'none', rimGain: 0, rimPower: 3, exposure: 1, contrast: 1, chroma: 1, plainExposure: 1 }]);
    expect(parseRead('ships:0/3/8/1.5/1.6/6')).toEqual([{ name: 'ships', rimGain: 0, rimPower: 3, exposure: 8, contrast: 1.5, chroma: 1.6, plainExposure: 6 }]);
    expect(parseRead('a:0.6/1.5/8/1.3/1.6,b:0.4')).toEqual([
      { name: 'a', rimGain: 0.6, rimPower: 1.5, exposure: 8, contrast: 1.3, chroma: 1.6, plainExposure: 8 },
      { name: 'b', rimGain: 0.4, rimPower: 3, exposure: 1, contrast: 1, chroma: 1, plainExposure: 1 },
    ]);
  });
  it('refuses a repeat, a bad name, a bad number and a value out of range, naming it', () => {
    expect(() => parseRead('a:0,a:1')).toThrow(/names "a" twice/);
    expect(() => parseRead('1a:0')).toThrow(/letters, digits/);
    expect(() => parseRead('a')).toThrow(/wants <name>/);
    expect(() => parseRead('a:x')).toThrow(/not a number/);
    expect(() => parseRead('a:0/3/1/1/1/1/9')).toThrow(/1 to 6/);
    expect(() => parseRead('a:0/3/0/1')).toThrow(/exposure/);
    expect(() => parseRead('a:0/3/17/1')).toThrow(/exposure/);
    expect(() => parseRead('a:0/3/1/0')).toThrow(/contrast/);
    expect(() => parseRead('a:0/3/1/1/3.1')).toThrow(/chroma/);
    expect(() => parseRead('a:0/3/1/1/-1')).toThrow(/chroma/);
    expect(() => parseRead('a:0/3/1/1/1/17')).toThrow(/plain exposure/);
    expect(() => parseRead('a:-1')).toThrow(/rim gain/);
    expect(() => parseRead('')).toThrow(/at least one/);
    expect(() => parseRead(Array.from({ length: READ_MAX + 1 }, (_, i) => `t${i}:0`).join(','))).toThrow(/max 24/);
  });
  it('--read needs --stops (there is nothing else to sweep) and --markers', () => {
    expect(() => parseGroundCaptureArgs(['--maps=ein_qasab', '--markers=ein_qasab:a', '--read=none:0'])).toThrow(/--stops/);
    const a = parseGroundCaptureArgs(['--maps=ein_qasab', '--markers=ein_qasab:a', '--stops=road', '--read=none:0,x:0.6/3/8/1.3']);
    expect(a.read?.map((t) => t.name)).toEqual(['none', 'x']);
  });
  it('names the frames so no two collide: samples, looks and the ground', () => {
    expect(readName('m-squad-road', { kind: 'm', treatment: 'k8', sample: 3 })).toBe('m-squad-road-read-m-k8-s3');
    expect(readName('m-squad-road', { kind: 'r', treatment: 'k8' })).toBe('m-squad-road-read-r-k8');
    expect(readName('m-squad-road', 'g')).toBe('m-squad-road-read-g');
    const names = new Set<string>();
    for (let j = 0; j < READ_SAMPLES; j++) names.add(readName('s', { kind: 'm', treatment: 't', sample: j }));
    expect(names.size).toBe(READ_SAMPLES);
  });
  it('the samples sit at different repaint counts (the pose cycles, so one count would compare poses)', () => {
    expect(READ_SAMPLES).toBe(6);
    expect(Array.from({ length: READ_SAMPLES }, (_, j) => readRepaints(j))).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it('a frame drawn with other knobs than it asked for throws, and so does one with no rim material', () => {
    const t = { name: 'k8', rimGain: 0.6, rimPower: 3, exposure: 8, contrast: 1.3, chroma: 1.6, plainExposure: 6 };
    const now = { rimGain: 0.6, rimPower: 3, exposure: 8, contrast: 1.3, chroma: 1.6, plainExposure: 6, built: true };
    expect(() => assertReadApplied('f', t, now)).not.toThrow();
    expect(() => assertReadApplied('f', t, { ...now, exposure: 4 })).toThrow(/uniforms read/);
    expect(() => assertReadApplied('f', t, { ...now, contrast: 1 })).toThrow(/uniforms read/);
    expect(() => assertReadApplied('f', t, { ...now, chroma: 1 })).toThrow(/uniforms read/);
    expect(() => assertReadApplied('f', t, { ...now, plainExposure: 8 })).toThrow(/uniforms read/);
    expect(() => assertReadApplied('f', t, { ...now, built: false })).toThrow(/no rim material/);
  });
  it('a requested treatment that took no frame fails the run', () => {
    const none = { presetFrames: {}, tickFrames: 0, reducedFrames: 0, clipPath: null, stopFrames: {}, vehicleFrames: 0, vehicleNoVehicle: [], vehicleNotMoving: [] };
    const asked = { read: parseRead('none:0,k8:0/3/8/1.3') };
    expect(requestedModeFailures(asked, none)).toHaveLength(2);
    expect(requestedModeFailures(asked, { ...none, readFrames: { none: 7, k8: 7 } })).toEqual([]);
    expect(requestedModeFailures(asked, { ...none, readFrames: { none: 7 } })).toHaveLength(1);
  });
  it('the page scripts: layers hide by name and report the change; the sun shadow stores the first intensity and puts it back', () => {
    const changed: string[] = [];
    const sun = { isDirectionalLight: true, castShadow: true, shadow: { intensity: 0.45 } };
    const win: Record<string, unknown> = {
      __lions: {
        renderer: {
          setDebugLayerVisible: (n: string, v: boolean) => (changed.push(`${n}=${v}`), 1),
          scene: { traverse: (f: (o: unknown) => void) => f(sun) },
        },
      },
    };
    const run = (src: string): unknown => new Function('window', `return ${src}`)(win);
    expect(JSON.parse(run(layersScript({ rain: false, units: false })) as string)).toEqual({ rain: 1, units: 1 });
    expect(changed).toEqual(['rain=false', 'units=false']);
    expect(run(sunShadowScript(0))).toBe(0);
    expect(sun.shadow.intensity).toBe(0);
    expect(run(sunShadowScript(null))).toBe(0.45);
    expect(sun.shadow.intensity).toBe(0.45);
    // A second off/on does not store the 0.
    run(sunShadowScript(0));
    expect(run(sunShadowScript(null))).toBe(0.45);
  });
});
