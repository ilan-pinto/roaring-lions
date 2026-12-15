// The Market Town (GH-1802, M2 of GH-974): a dense 96x96 versus map, town-led, STAGED and held six ways.
//   1. the generator (tools/maps/market_town/build.mjs) writes exactly the staged files (docs/campaign/staged_maps/market_town),
//      is deterministic, and its `--check` goes red when a staged file drifts;
//   2. it stays inside 200 structures, counting every per-tile type one slot a tile, and spends none of the notes' reserve of 80;
//   3. it passes the verifier (symmetry, seats, flows, spawns, the census; it has NO cut, by design) and the versus visibility gate
//      (VERSUS_CAPS), and each of those checks has an input that makes it fail;
//   4. its roads are clean: no 2x2 road block and no road staircase;
//   5. every wall is kerbed: no wall tile has a side on ground a vehicle can reach (the Namer wall pockets);
//   6. it is NOT OFFERED: nothing reads it through `@lions/data`, no lobby lists it, no locale string names it.
// The counts are INDEPENDENT of the code under test: the symbols, levels, building runs and the wall-pocket census were
// recounted by a Python script over the staged rows (its own flood fill, not parseMap, not the generator); the structure
// counts also match the design note's own table (80 + 32 + 12 wall tiles, 38 sheds, 4 houses, 4 pump houses). The TypeScript
// census here runs on the SIM's own vehicle mask, not on the generator's flood.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import AjvModule from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { applyTerrain, parseMap, versusRules, type MapJson, type VersusRulesJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { Sim } from '../../packages/sim/src/sim';
import { standMapStructures } from '../../packages/app/src/map-sim';
import { ID, QUARTERS, RATES, VILLAGE_YARDS, WELL, build, outputs, serialise, tileMap } from '../maps/market_town/build.mjs';
import { SPECS, staged, verifyLargeMap, verifyVersusVisibility } from './large_map_verify';
import { VERSUS_CAPS, measureVersus } from './map_visibility';
import { billOf, centreBill, densestWindow, meshesOf } from './map_triangles';

const ROOT = join(__dirname, '..', '..');
const STAGED_DIR = join(ROOT, 'docs', 'campaign', 'staged_maps', ID);
const BUILD = join(ROOT, 'tools', 'maps', ID, 'build.mjs');
const large = JSON.parse(readFileSync(join(STAGED_DIR, 'map.json'), 'utf8')) as MapJson;
const rules = JSON.parse(readFileSync(join(STAGED_DIR, 'versus.json'), 'utf8')) as VersusRulesJson;
const rowsOf = large.rows as string[];
const spec = () => SPECS.market_town();
const failuresOf = (json: MapJson, s = spec()) => verifyLargeMap(json, rules, s).failures;
/** Structure slots as the sim counts them: one per 4-connected run of a building symbol, one per tile for a per-tile type. */
const slots = (json: MapJson) => parseMap(json).structures.length;

const clone = (): MapJson => JSON.parse(JSON.stringify(large)) as MapJson;
const setRow = (rows: string[], x: number, y: number, c: string) => {
  rows[y] = rows[y].slice(0, x) + c + rows[y].slice(x + 1);
};
/** Write `c` at (x, y) and at its half-turn twin, so a mutation that is not about symmetry keeps the map symmetric. */
const setBoth = (rows: string[], x: number, y: number, c: string) => {
  setRow(rows, x, y, c);
  setRow(rows, 95 - x, 95 - y, c);
};

/**
 * The Namer wall-pocket census of the design notes, read off the sim's own masks: wall tiles with a side on ground a vehicle
 * (wheels or tracks) standing on seat 0 can reach.
 */
function pockets(json: MapJson, within?: readonly number[]): { pockets: number; walls: number } {
  const map = parseMap(json);
  const sim = new Sim({ seed: 20261101, width: map.width, height: map.height, capacity: 256 });
  applyTerrain(map, sim);
  standMapStructures(sim, map);
  const W = map.width;
  const seat = (json.markers as Record<string, number[]>).versus_0;
  const seen = new Uint8Array(W * map.height);
  const stack = [seat[1] * W + seat[0]];
  seen[stack[0]] = 1;
  while (stack.length > 0) {
    const t = stack.pop() as number;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = (t % W) + dx;
      const y = Math.floor(t / W) + dy;
      if (x < 0 || y < 0 || x >= W || y >= map.height) continue;
      const u = y * W + x;
      if (!seen[u] && sim.blockedVehicle[u] === 0) {
        seen[u] = 1;
        stack.push(u);
      }
    }
  }
  let walls = 0;
  let n = 0;
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < W; x++) {
      if (json.rows[y][x] !== '=') continue;
      if (within && !(x >= within[0] && y >= within[1] && x < within[0] + within[2] && y < within[1] + within[3])) continue;
      walls++;
      if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => x + dx >= 0 && y + dy >= 0 && x + dx < W && y + dy < map.height && seen[(y + dy) * W + x + dx])) n++;
    }
  }
  return { pockets: n, walls };
}

// `pnpm validate:data` reads data/ only, so a staged map is never schema-checked there: this is its schema check (the same ajv, the
// same draft and the same schemas as tools/validate_data.mjs).
const Ajv2020 = (AjvModule as unknown as { default?: typeof AjvModule }).default ?? AjvModule;
const schema = (f: string) => JSON.parse(readFileSync(join(ROOT, 'data', 'schemas', f), 'utf8'));
const ajv = new (Ajv2020 as unknown as new (o: object) => { addSchema(s: object): void; compile(s: object): ((d: unknown) => boolean) & { errors?: unknown } })({ allErrors: true, strict: false });
ajv.addSchema(schema('common.schema.json'));
const validMap = ajv.compile(schema('map.schema.json'));
const validRules = ajv.compile(schema('versus_rules.schema.json'));

describe('the staged files are schema-valid', () => {
  it('map.json validates against map.schema.json and versus.json against versus_rules.schema.json', () => {
    expect(validMap(large), JSON.stringify(validMap.errors)).toBe(true);
    expect(validRules(rules), JSON.stringify(validRules.errors)).toBe(true);
  });

  it('RED: a map with a ragged field or a rules file with a flag block is refused', () => {
    expect(validMap({ ...large, terrain: 'swamp' })).toBe(false);
    expect(validRules({ ...rules, flags: { count: 3 } })).toBe(false);
  });
});

describe('the generator', () => {
  it('writes exactly the staged map and rules (a drift between the two is red)', () => {
    const { map, versus } = build();
    expect(serialise(map)).toBe(readFileSync(join(STAGED_DIR, 'map.json'), 'utf8'));
    expect(serialise(versus)).toBe(readFileSync(join(STAGED_DIR, 'versus.json'), 'utf8'));
  });

  it('is deterministic: two builds are byte for byte the same', () => {
    expect(JSON.stringify(build())).toBe(JSON.stringify(build()));
    expect(JSON.stringify(tileMap().t)).toBe(JSON.stringify(tileMap().t));
  });

  it('`--check` exits 0 on the staged files', () => {
    const r = spawnSync(process.execPath, [BUILD, '--check'], { encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it('RED: `--check` exits 1 and names the file when a staged byte drifts (the generator\'s own writer, on a scratch copy)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'market-town-'));
    for (const [p, text] of outputs(dir)) writeFileSync(p, text);
    const run = () =>
      spawnSync(
        process.execPath,
        ['--input-type=module', '-e', `import { runCli } from '${pathToFileURL(join(ROOT, 'tools/maps/lib/common.mjs')).href}'; import { outputs } from '${pathToFileURL(BUILD).href}'; runCli(['--check'], outputs(${JSON.stringify(dir)}), 'market_town');`],
        { encoding: 'utf8' },
      );
    expect(run().status).toBe(0);
    const map = join(dir, 'map.json');
    writeFileSync(map, readFileSync(map, 'utf8').replace('"rows": [\n    "', '"rows": [\n    "X'));
    const bad = run();
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain('map.json differs');
  });

  it('is its own half-turn by construction: every tile and every elevation digit', () => {
    const { t, el } = tileMap();
    for (let y = 0; y < 96; y++) {
      for (let x = 0; x < 96; x++) {
        expect(t[y][x], `${x},${y}`).toBe(t[95 - y][95 - x]);
        expect(el[y][x], `${x},${y}`).toBe(el[95 - y][95 - x]);
      }
    }
  });

  it('the symbols, by a Python count of the staged rows: 7,260 open, 930 scrub, 432 scree, 304 road, 124 wall, 76 shed, 44 knoll, 22 rock, 16 house, 8 pump', () => {
    const n: Record<string, number> = {};
    for (const r of rowsOf) for (const c of r) n[c] = (n[c] ?? 0) + 1;
    expect(n).toEqual({ '.': 7260, '1': 930, b: 432, r: 304, '=': 124, s: 76, n: 44, '^': 22, h: 16, p: 8 });
    expect(n.d).toBeUndefined(); // no ditch: a ditch tile is 38,240 triangles in the bill
    expect(n['#']).toBeUndefined();
  });
});

describe('the map is the design note\'s: the market town', () => {
  it('is 96x96 and arid, with its own id and name, and no Arabic working title anywhere', () => {
    expect([large.width, large.height, large.terrain, large.id, large.name]).toEqual([96, 96, 'arid', 'market_town', 'The Market Town']);
    const texts = [
      readFileSync(join(STAGED_DIR, 'map.json'), 'utf8'),
      readFileSync(join(STAGED_DIR, 'versus.json'), 'utf8'),
      readFileSync(BUILD, 'utf8'),
      readFileSync(join(ROOT, 'tools', 'maps', ID, 'build.d.mts'), 'utf8'),
    ].join('\n');
    // the notes' working titles are unscreened (docs/campaign/names.md section 3): none may reach an id or a string
    expect(texts).not.toMatch(/tawil|ruwaish|thalath|widyan/i);
  });

  it('has the seats on the ANTI-diagonal, 77.8 tiles apart, the camps point mirrors, and the 35-minute 512-entity room of every large map', () => {
    const m = large.markers as Record<string, number[]>;
    expect([m.versus_0, m.versus_1]).toEqual([[20, 75], [75, 20]]);
    expect(m.versus_0[0] + m.versus_0[1]).toBe(95);
    expect(Math.hypot(m.versus_1[0] - m.versus_0[0], m.versus_1[1] - m.versus_0[1])).toBeCloseTo(77.78, 1);
    expect([rules.capacity, rules.cap_minutes]).toEqual([512, 35]);
    expect(rules.ends.friendly.camp).toEqual({ at: [14, 79], size: [2, 2], exit: [16, 78] });
    expect(rules.ends.hostile.camp).toEqual({ at: [80, 15], size: [2, 2], exit: [79, 17] });
  });

  it('has `centre` alone on the seam and no other marker, and the zones the notes name', () => {
    const m = large.markers as Record<string, number[]>;
    expect(Object.keys(m).sort()).toEqual(['centre', 'versus_0', 'versus_1']);
    expect(m.centre).toEqual([47, 47]);
    expect(large.zones).toEqual({
      spur_0: [24, 4, 14, 12], spur_1: [58, 80, 14, 12],
      suq: [44, 44, 8, 8], town: [32, 32, 32, 32],
      village_0: [6, 6, 18, 16], village_1: [72, 74, 18, 16],
      well_0: [12, 56, 10, 8], well_1: [74, 32, 10, 8],
    });
  });

  it('pays seven zones and 300 a minute, the market court the most, each twin equal', () => {
    expect(rules.income_zones).toHaveLength(7);
    expect(rules.income_zones.reduce((a, z) => a + z.rate_per_min, 0)).toBe(300);
    expect(Object.fromEntries(rules.income_zones.map((z) => [z.zone, z.rate_per_min]))).toEqual(RATES);
    expect(Math.max(...rules.income_zones.map((z) => z.rate_per_min))).toBe(RATES.suq);
    for (const z of rules.income_zones) expect(large.zones, z.zone).toHaveProperty(z.zone);
  });

  it('is flat at level 2 but for the two rock spurs at level 3 (66 tiles), with 22 rock tiles', () => {
    const lv: Record<string, number> = {};
    for (const r of large.elevation as string[]) for (const c of r) lv[c] = (lv[c] ?? 0) + 1;
    expect(lv).toEqual({ 2: 9150, 3: 66 });
    expect(rowsOf.join('').split('^').length - 1).toBe(22);
  });

  it('keeps the deploy pad clear: only open ground, scrub and road within 11 tiles of either seat', () => {
    for (const [sx, sy] of [[20, 75], [75, 20]]) {
      for (let y = 0; y < 96; y++) {
        for (let x = 0; x < 96; x++) {
          if (Math.hypot(x - sx, y - sy) < 11) expect('.1r', `${x},${y} near ${sx},${sy}`).toContain(rowsOf[y][x]);
        }
      }
    }
  });

  it('holds the notes\' town: four quarters of four yards, each yard a five-tile north wall, two sheds, and the NW and SE quarters one house each (80 wall tiles, 30 sheds, 2 houses)', () => {
    expect(QUARTERS).toEqual([[32, 32, true], [52, 32, false]]);
    const [x0, y0, w, h] = large.zones!.town as number[];
    const n: Record<string, number> = {};
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) n[rowsOf[y][x]] = (n[rowsOf[y][x]] ?? 0) + 1;
    expect(n['=']).toBe(80);
    expect(n.s).toBe(60); // 30 sheds of two tiles
    expect(n.h).toBe(8); // 2 houses of four tiles
    expect(n.p).toBeUndefined();
  });

  it('holds the villages (two yards, a house, four sheds and a pump house a corner, 16 wall tiles each) and the wells (a six-tile wall and a pump house)', () => {
    // the second village yard stands two tiles east of the mock's so that no kerb tile sits beside a step of the road to the ring's corner
    expect(VILLAGE_YARDS).toEqual([[8, 9, 6, 8, 10, 2], [18, 15, 6, 23, 16, 2]]);
    expect(WELL).toEqual([14, 58]);
    const wallsIn = (r: readonly number[]) => {
      let n = 0;
      for (let y = r[1]; y < r[1] + r[3]; y++) for (let x = r[0]; x < r[0] + r[2]; x++) if (rowsOf[y][x] === '=') n++;
      return n;
    };
    const z = large.zones as Record<string, number[]>;
    expect([wallsIn(z.village_0), wallsIn(z.village_1), wallsIn(z.well_0), wallsIn(z.well_1)]).toEqual([16, 16, 6, 6]);
  });
});

describe('the structure count: at most 200, and the reserve is not spent', () => {
  const byType = (json: MapJson) => {
    const out: Record<string, number> = {};
    for (const s of parseMap(json).structures) out[s.type] = (out[s.type] ?? 0) + 1;
    return out;
  };

  it('stands 170: 124 wall tiles (one slot each), 38 sheds, 4 houses, 4 pump houses; the design\'s reserve of 30 is untouched', () => {
    expect(byType(large)).toEqual({ wall: 124, shanty: 38, house: 4, pump_house: 4 });
    expect(slots(large)).toBe(170);
    expect(200 - slots(large)).toBe(30);
  });

  it('is within the sim\'s 256 with the camps and the most field works a room ever adds (2 + 10): 182', () => {
    const sim = readFileSync(join(ROOT, 'packages', 'sim', 'src', 'sim.ts'), 'utf8');
    expect(Number(/const MAX_STRUCTURES = (\d+);/.exec(sim)?.[1])).toBe(256);
    expect(slots(large) + 2 + 10).toBe(182);
  });

  it('RED: 31 more wall tiles (the reserve spent and one more) read 201 slots, one per tile, over the cap of 200', () => {
    const j = clone();
    let n = 0;
    for (let y = 85; y < 95 && n < 31; y++) for (let x = 40; x < 90 && n < 31; x += 2) if (j.rows[y][x] === '.') { setRow(j.rows as string[], x, y, '='); n++; }
    expect(n).toBe(31);
    expect(slots(j)).toBe(201);
    expect(byType(j).wall).toBe(155);
  });

  it('every per-tile type is one slot a tile: a wall run of three is three slots and a shed run of three is one', () => {
    const before = slots(large);
    const j = clone();
    for (const x of [60, 61, 62]) setRow(j.rows as string[], x, 94, '=');
    expect(slots(j) - before).toBe(3);
    const k = clone();
    for (const x of [60, 61, 62]) setRow(k.rows as string[], x, 94, 's');
    expect(slots(k) - before).toBe(1);
  });
});

describe('the verifier on it: every B2 check, and no cut by design', () => {
  it('passes every check, with the seats on the anti-diagonal and the centre alone', () => {
    const { json, rules: r, spec: s } = staged(ID);
    expect(s.antiDiagonal).toBe(true);
    expect(s.lone).toEqual(['centre']);
    const rep = verifyLargeMap(json, r, s);
    expect(rep.failures).toEqual([]);
    expect(rep.facts.asymmetric_tiles).toBe(0);
    expect(rep.facts.seat_distance).toBe(77.8);
    expect(rep.facts.fat_stairs).toBe(0);
    expect(rep.facts.buildings).toBe(46);
    expect(rep.facts.road_blocks).toBe(0);
    expect(rep.facts.road_stairs).toBe(0);
    expect(rep.facts.thick_wall_blocks).toBe(0);
    expect(Number(rep.facts.built_share)).toBeCloseTo(100 / 9216, 5);
    expect(Number(rep.facts.cover_share)).toBeCloseTo(0.1057, 4);
  });

  it('wheels and foot cost the same both ways: 836 on foot (through the town), 938 on wheels (through a street), about 12% longer', () => {
    const f = verifyLargeMap(large, rules, spec()).facts;
    expect(f.foot_seat_to_seat).toBe(836);
    expect(f.wheels_seat_to_seat).toBe(938);
  });

  it('there is no cut, by design: the spec names no crossing, and a spec that plugs the whole town still finds a way round (the cut check can fail here)', () => {
    expect(spec().crossings).toBeUndefined();
    const plugged = { ...spec(), crossings: [{ name: 'town', zone: 'town' }] };
    const rep = verifyLargeMap(large, rules, plugged);
    expect(rep.facts.wheels_all_plugged).not.toBe('no route');
    expect(rep.failures.some((f) => f.includes('with every crossing plugged a vehicle still crosses'))).toBe(true);
  });

  it('RED: a 2x2 block of road on the ring road is a census failure, and so is a staircase bend', () => {
    const j = clone();
    for (const [x, y] of [[40, 25], [41, 25]]) setBoth(j.rows as string[], x, y, 'r');
    const out = failuresOf(j);
    expect(out.some((f) => f.includes('2x2 block(s) of road'))).toBe(true);
    expect(out.some((f) => f.includes('road bend(s) side by side'))).toBe(true);
  });

  it('RED: one tile off its half-turn twin is a symmetry failure', () => {
    const j = clone();
    setRow(j.rows as string[], 40, 10, 'r');
    expect(failuresOf(j).some((f) => f.startsWith('symmetry'))).toBe(true);
  });

  it('RED: with no `unoffered` flag the rules file is held to the offered-maps list, and says the map is on none (the flag skips that line and no other)', () => {
    const s = { ...spec() } as Partial<ReturnType<typeof spec>>;
    expect(spec().unoffered).toBe(true);
    delete s.unoffered;
    const out = failuresOf(large, s as ReturnType<typeof spec>);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('is not a faction-matchup map');
  });
});

describe('the versus visibility gate (VERSUS_CAPS), run on the staged data', () => {
  it('passes: whole map 95%, corridor and scoring zones 92%, the town and villages 85%, built share 3%, houses 40%, at most 2 floors, no apartment or warehouse', async () => {
    const { json, rules: r, spec: s } = staged(ID);
    expect(s.visibility).toEqual({ towns: ['town', 'village_0', 'village_1'] });
    const v = await verifyVersusVisibility(json, r, s);
    expect(v.failures).toEqual([]);
    const f = v.facts;
    expect(Number(f.visible_whole_map)).toBeGreaterThanOrEqual(VERSUS_CAPS.wholeMap);
    expect(Number(f.visible_corridor)).toBeGreaterThanOrEqual(VERSUS_CAPS.corridorAndZones);
    for (const z of ['town', 'village_0', 'village_1']) expect(Number(f[`visible_${z}`]), z).toBeGreaterThanOrEqual(VERSUS_CAPS.town);
    for (const z of ['town', 'village_0', 'village_1']) expect(Number(f[`built_${z}`]), z).toBeLessThanOrEqual(VERSUS_CAPS.maxTownBuiltShare);
    // the villages are income zones too, so the 92% scoring cap binds them as well (the gate holds them to the town's 85%)
    for (const z of r.income_zones) expect(Number(f[`visible_${z.zone}`]), z.zone).toBeGreaterThanOrEqual(VERSUS_CAPS.corridorAndZones);
    expect(Number(f.building_share)).toBeLessThanOrEqual(VERSUS_CAPS.maxBuiltShare);
    expect(Number(f.house_share)).toBeLessThanOrEqual(VERSUS_CAPS.maxHouseShare);
    expect(f.building_tiles).toBe(100);
    expect(Number(f.house_share)).toBeCloseTo(16 / 100, 3);
    expect(Number(f.visible_village_0)).toBeCloseTo(0.9612, 4);
    expect(Number(f.visible_town)).toBeCloseTo(0.9452, 4);
    expect(VERSUS_CAPS.maxFloors).toBe(2);
    expect(VERSUS_CAPS.forbiddenTypes).toEqual(['apartment', 'warehouse']);
    expect(Object.keys(billOf(meshesOf(large)).byType).sort()).toEqual(['house', 'pump_house', 'shanty', 'wall']);
  });

  it('the villages are held to the 92% scoring cap as well as the town\'s 85%: measured as scoring zones, with the real instrument', async () => {
    const { json, rules: r } = staged(ID);
    const scoring = r.income_zones.map((z) => z.zone); // villages included: the verifier's own call drops them, as they are `towns`
    const v = await measureVersus(parseMap(json), { towns: ['town'], scoring });
    expect(v.failures).toEqual([]);
    expect(Number(v.facts.visible_village_0)).toBeGreaterThanOrEqual(VERSUS_CAPS.corridorAndZones);
    // RED: a 97% scoring cap puts the villages (96.12%) over the line, by name
    const tight = await measureVersus(parseMap(json), { towns: ['town'], scoring, caps: { corridorAndZones: 0.97 } });
    expect(tight.failures.some((f) => f.includes('village_0'))).toBe(true);
    expect(tight.failures.some((f) => f.includes('village_1'))).toBe(true);
  });

  it('RED: caps just over the map\'s own readings turn it red: the villages (96.12%), the wells (98.61%) and the town (94.52%)', async () => {
    const { json, rules: r, spec: s } = staged(ID);
    const tight = await verifyVersusVisibility(json, r, s, { corridorAndZones: 0.99, town: 0.97 });
    expect(tight.failures.some((f) => f.includes('well_0'))).toBe(true);
    expect(tight.failures.some((f) => f.includes('village_0'))).toBe(true);
    expect(tight.failures.some((f) => f.includes('of the town town is visible'))).toBe(true);
    const looser = await verifyVersusVisibility(json, r, s, { corridorAndZones: 0.95, town: 0.94 });
    expect(looser.failures).toEqual([]);
  });

  it('RED: a built share cap of 5% in a town zone (it reads 6.6%) and a house share cap of 10% (it reads 16%) are caught', async () => {
    const { json, rules: r, spec: s } = staged(ID);
    const tight = await verifyVersusVisibility(json, r, s, { maxTownBuiltShare: 0.05, maxHouseShare: 0.1 });
    expect(tight.failures.some((f) => f.includes('buildings cover 6.6% of town zone town, over 5%'))).toBe(true);
    expect(tight.failures.some((f) => /house/.test(f))).toBe(true);
  });
});

describe('the triangle bill: no 48x48 window draws more than the control draws in all of its map', () => {
  const ms = meshesOf(large);

  it('counts 124 walls, 4 houses, 38 sheds, 4 pump houses, no ditch: 841,194 triangles a pass', () => {
    const b = billOf(ms);
    expect(Object.fromEntries(Object.entries(b.byType).map(([k, v]) => [k, v.meshes]))).toEqual({ wall: 124, shanty: 38, house: 4, pump_house: 4 });
    expect(b.perPass).toBe(841_194);
    expect(b.perPass).toBe(124 * 3087 + 4 * 39016 + 38 * 7157 + 4 * 7594);
  });

  it('the centre 48x48 draws 539,702 a pass and the densest 48x48 587,726 (at 16,16), against the control\'s 694,926 in its whole map', () => {
    expect(centreBill(ms, 96, 48).perPass).toBe(539_702);
    const d = densestWindow(ms, 96, 48);
    expect(d.bill.perPass).toBe(587_726);
    expect([d.x0, d.y0]).toEqual([16, 16]);
    const control = billOf(meshesOf(maps.milh_flats as unknown as MapJson));
    expect(control.perPass).toBe(694_926);
    expect(d.bill.perPass).toBeLessThan(control.perPass);
  });

  it('the verifier reads the same numbers, and the predicted cost against the control is negative at the centre (-0.30 ms) and in the densest window (-0.21 ms)', () => {
    const f = verifyLargeMap(large, rules, spec()).facts;
    expect([f.triangles_whole_per_pass, f.triangles_centre_per_pass, f.triangles_densest_per_pass, f.triangles_densest_at]).toEqual([841_194, 539_702, 587_726, '16,16']);
    expect([f.triangles_centre_vs_control_ms, f.triangles_densest_vs_control_ms]).toEqual([-0.3, -0.21]);
  });

  it('the scree kerb is not in the bill (`map_triangles.ts` counts no boulder): 96 kerb tiles that the Metal read must price, on top of the town\'s own belt', () => {
    const { kerb } = tileMap();
    expect(kerb).toHaveLength(96);
    expect(Object.keys(billOf(ms).byType).sort()).toEqual(['house', 'pump_house', 'shanty', 'wall']);
  });

  it('RED: six more houses in the centre window take it over the control (it has 155,224 of headroom: four houses is 156,064)', () => {
    const j = clone();
    let n = 0;
    // open ground on the glacis inside the centre window x, y in [24, 72), west of the town, three apart so no two touch
    for (let y = 26; y < 70 && n < 6; y += 4) for (let x = 26; x < 30 && n < 6; x += 4) {
      if ([0, 1].every((dx) => [0, 1].every((dy) => '.'.includes(j.rows[y + dy][x + dx])))) {
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) setBoth(j.rows as string[], x + dx, y + dy, 'h');
        n++;
      }
    }
    expect(n).toBe(6);
    const out = failuresOf(j);
    expect(out.some((f) => f.includes('triangles: the centre 48x48'))).toBe(true);
  });

  it('RED: a spec that states no `triangles` is not held to a bill (the check is the spec\'s)', () => {
    const j = clone();
    let n = 0;
    for (let y = 26; y < 70 && n < 6; y += 4) for (let x = 26; x < 30 && n < 6; x += 4) {
      if ([0, 1].every((dx) => [0, 1].every((dy) => '.'.includes(j.rows[y + dy][x + dx])))) {
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) setBoth(j.rows as string[], x + dx, y + dy, 'h');
        n++;
      }
    }
    const s = { ...spec() } as Partial<ReturnType<typeof spec>>;
    delete s.triangles;
    expect(failuresOf(j, s as ReturnType<typeof spec>).some((f) => f.startsWith('triangles'))).toBe(false);
  });
});

describe('the Namer wall pockets: every wall is kerbed with scree', () => {
  it('read on the sim\'s own vehicle mask, the census is 44 of 124 without the kerb (the notes\' figure) and 0 of 124 with it; the town was 0 of 80 already', () => {
    const { before, kerb } = tileMap();
    const without = { ...clone(), rows: before } as MapJson;
    expect(pockets(without)).toEqual({ pockets: 44, walls: 124 });
    expect(pockets(without, large.zones!.town as number[])).toEqual({ pockets: 0, walls: 80 });
    expect(pockets(large)).toEqual({ pockets: 0, walls: 124 });
    expect(kerb).toHaveLength(96);
  });

  it('RED: one wall tile on open ground reaches the census; so does cutting one kerb tile back to open ground', () => {
    const a = clone();
    setBoth(a.rows as string[], 60, 12, '=');
    expect(pockets(a).pockets).toBe(2);
    const { kerb } = tileMap();
    const [kx, ky] = kerb[0];
    const b = clone();
    expect(rowsOf[ky][kx]).toBe('b');
    setRow(b.rows as string[], kx, ky, '.');
    expect(pockets(b).pockets).toBeGreaterThanOrEqual(1);
  });

  it('every kerb tile is scree on a side of a wall, none replaced a road tile or stands on a marker, and none sits beside a diagonal road step (a corner cut it would forbid)', () => {
    const { kerb, before } = tileMap();
    const m = Object.values(large.markers as Record<string, number[]>).map((p) => p.join());
    for (const [x, y] of kerb) {
      expect(rowsOf[y][x], `${x},${y}`).toBe('b');
      expect([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => rowsOf[y + dy]?.[x + dx] === '='), `${x},${y}`).toBe(true);
      expect(m).not.toContain(`${x},${y}`);
      expect(before[y][x], `${x},${y} was a road`).not.toBe('r'); // the kerb cuts no road
      expect(rowsOf[95 - y][95 - x]).toBe('b');
    }
    for (let y = 0; y < 95; y++) {
      for (let x = 0; x < 95; x++) {
        for (const dy of [1, -1]) {
          if (rowsOf[y][x] === 'r' && rowsOf[y + dy]?.[x + 1] === 'r') {
            for (const [a, b] of [[x + 1, y], [x, y + dy]]) expect(kerb.some(([kx, ky]) => kx === a && ky === b), `step ${x},${y} to ${x + 1},${y + dy}`).toBe(false);
          }
        }
      }
    }
    const nearest = Math.min(...kerb.map(([x, y]) => Math.min(Math.hypot(x - 20, y - 75), Math.hypot(x - 75, y - 20))));
    expect(nearest).toBeGreaterThan(14);
  });
});

describe('STAGED, not offered', () => {
  it('is in no data directory, no registry, no lobby list and no locale file', () => {
    expect(existsSync(join(ROOT, 'data', 'maps', `${ID}.json`))).toBe(false);
    expect(existsSync(join(ROOT, 'data', 'versus', `${ID}.json`))).toBe(false);
    expect(existsSync(join(ROOT, 'data', 'versus', 'modes', `${ID}.json`))).toBe(false); // flag mode is CLOSED (D6)
    expect(Object.keys(maps)).not.toContain(ID);
    expect(Object.keys(versusRules)).not.toContain(ID);
    for (const f of ['packages/data/src/index.ts', 'data/locales/en/places.json', 'data/locales/en/en.json', 'packages/net/src/index.ts']) {
      const p = join(ROOT, f);
      if (existsSync(p)) expect(readFileSync(p, 'utf8'), f).not.toContain(ID);
    }
    expect(readdirSync(STAGED_DIR).sort()).toEqual(['map.json', 'versus.json']);
  });

  it('its rules file is mirror only, with no flag set-up: the camps and the income and nothing else', () => {
    expect(Object.keys(rules).sort()).toEqual(['cap_minutes', 'capacity', 'ends', 'id', 'income_zones', 'map']);
    expect(rules.tunnels).toBeUndefined();
    expect(JSON.stringify(rules)).not.toMatch(/flag/i);
  });
});
