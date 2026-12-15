// The Long Crest (GH-1802, M2 of GH-974): a dense 96x96 versus map, ridge-led, OFFERED since GH-2003 (mirror only) and held six ways.
//   1. the generator (tools/maps/long_crest/build.mjs) writes exactly the data files (data/maps/long_crest.json, data/versus/long_crest.json),
//      is deterministic, and its `--check` goes red when a shipped file drifts;
//   2. it stays inside 200 structures, counting every per-tile type one slot a tile, and spends none of the notes' reserve of 80;
//   3. it passes the verifier (symmetry, seats, flows, the three-door cut, spawns, the census) and the versus visibility gate
//      (VERSUS_CAPS), and each of those checks has an input that makes it fail;
//   4. its two drawing defects are fixed: no 2x2 road block and no road staircase where two roads cross;
//   5. every wall is kerbed: no wall tile has a side on ground a vehicle can reach (the Namer wall pockets);
//   6. it is OFFERED for the MIRROR only (GH-2003): registered in `@lions/data`, in `VERSUS_FAIR_MAPS` and `MAP_CAP_MINUTES`, in no faction, win-mode or computer-opponent list,
//      with no modes file and a Free Play line.
// The counts are INDEPENDENT of the code under test: the symbols, levels, building runs and the wall-pocket census were
// recounted by a Python script over the shipped rows (its own flood fill, not parseMap, not the generator); the structure
// counts also match the design note's own table (44 + 36 + 20 wall tiles, 12 sheds, 4 houses, 4 pump houses). The TypeScript
// census here runs on the SIM's own vehicle mask, not on the generator's flood.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import AjvModule from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { applyTerrain, parseMap, versusRules, type MapJson, type VersusRulesJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { FACTION_MATCHUP_MAPS, FLAG_SETUP_MAPS, MAP_CAP_MINUTES, VERSUS_FAIR_MAPS, WIN_MODE_FAIR_MAPS } from '@lions/net';
import { SHIPPED_MAP_IDS } from '../../packages/worker/src/match/map-ids';
import { OPEN_COMPUTER_CELLS } from '../../packages/app/src/net/computer/open-cells';
import { Sim } from '../../packages/sim/src/sim';
import { standMapStructures } from '../../packages/app/src/map-sim';
import { HAMLETS, ID, LATERAL_SUM, RATES, SADDLE_YARDS, build, outputs, serialise, tileMap } from '../maps/long_crest/build.mjs';
import { SPECS, shipped, verifyLargeMap, verifyVersusVisibility } from './large_map_verify';
import { VERSUS_CAPS } from './map_visibility';
import { billOf, centreBill, densestWindow, meshesOf } from './map_triangles';

const ROOT = join(__dirname, '..', '..');
const MAP_FILE = join(ROOT, 'data', 'maps', `${ID}.json`);
const RULES_FILE = join(ROOT, 'data', 'versus', `${ID}.json`);
const BUILD = join(ROOT, 'tools', 'maps', ID, 'build.mjs');
const large = JSON.parse(readFileSync(MAP_FILE, 'utf8')) as MapJson;
const rules = JSON.parse(readFileSync(RULES_FILE, 'utf8')) as VersusRulesJson;
const rowsOf = large.rows as string[];
const spec = () => SPECS.long_crest();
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
function pockets(json: MapJson): { pockets: number; walls: number } {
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

describe('the shipped files are schema-valid', () => {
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
  it('writes exactly the shipped map and rules (a drift between the two is red)', () => {
    const { map, versus } = build();
    expect(serialise(map)).toBe(readFileSync(MAP_FILE, 'utf8'));
    expect(serialise(versus)).toBe(readFileSync(RULES_FILE, 'utf8'));
  });

  it('is deterministic: two builds are byte for byte the same', () => {
    expect(JSON.stringify(build())).toBe(JSON.stringify(build()));
    expect(JSON.stringify(tileMap().t)).toBe(JSON.stringify(tileMap().t));
  });

  it('`--check` exits 0 on the shipped files', () => {
    const r = spawnSync(process.execPath, [BUILD, '--check'], { encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it('RED: `--check` exits 1 and names the file when a shipped byte drifts (the generator\'s own writer, on a scratch copy)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'long-crest-'));
    for (const [p, text] of outputs(dir)) writeFileSync(p, text);
    const run = () =>
      spawnSync(
        process.execPath,
        ['--input-type=module', '-e', `import { runCli } from '${pathToFileURL(join(ROOT, 'tools/maps/lib/common.mjs')).href}'; import { outputs } from '${pathToFileURL(BUILD).href}'; runCli(['--check'], outputs(${JSON.stringify(dir)}), 'long_crest');`],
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

  it('the symbols, by a Python count of the shipped rows: 6,736 open, 1,046 scrub, 600 scree, 320 road, 310 rock, 0 olive, 80 wall, 84 knoll, 16 shed, 16 house, 8 pump', () => {
    const n: Record<string, number> = {};
    for (const r of rowsOf) for (const c of r) n[c] = (n[c] ?? 0) + 1;
    // GH-1817: the 200 olive tiles are scrub (the Metal read priced the trees at 0.8 ms in the centre window; cover 1 either way), the field walls (-20 wall tiles, -34 kerb tiles) and the hamlet sheds (-8 shed tiles) are gone
    expect(n).toEqual({ '.': 6736, '1': 1046, b: 600, r: 320, '^': 310, '=': 80, n: 84, s: 16, h: 16, p: 8 });
    expect(n.o).toBeUndefined();
    expect(n.d).toBeUndefined(); // no ditch: a ditch tile is 38,240 triangles in the bill
    expect(n['#']).toBeUndefined();
  });
});

describe('the map is the design note\'s: the long crest', () => {
  it('is 96x96 and highland with olive groves, with its own id and name, and no Arabic working title anywhere', () => {
    expect([large.width, large.height, large.terrain, large.id, large.name]).toEqual([96, 96, 'highland', 'long_crest', 'The Long Crest']);
    expect((large as unknown as { grove: string }).grove).toBe('olive');
    const texts = [
      readFileSync(MAP_FILE, 'utf8'),
      readFileSync(RULES_FILE, 'utf8'),
      readFileSync(BUILD, 'utf8'),
      readFileSync(join(ROOT, 'tools', 'maps', ID, 'build.d.mts'), 'utf8'),
    ].join('\n');
    // the notes' working titles are unscreened (docs/campaign/names.md section 3): none may reach an id or a string
    expect(texts).not.toMatch(/tawil|ruwaish|thalath|widyan/i);
  });

  it('has the seats on the main diagonal, 77.8 tiles apart, the camps point mirrors, and the 35-minute 512-entity room of every large map', () => {
    const m = large.markers as Record<string, number[]>;
    expect([m.versus_0, m.versus_1]).toEqual([[20, 20], [75, 75]]);
    expect(Math.hypot(m.versus_1[0] - m.versus_0[0], m.versus_1[1] - m.versus_0[1])).toBeCloseTo(77.78, 1);
    expect([rules.capacity, rules.cap_minutes]).toEqual([512, 35]);
    expect(rules.ends.friendly.camp).toEqual({ at: [14, 14], size: [2, 2], exit: [16, 16] });
    expect(rules.ends.hostile.camp).toEqual({ at: [80, 80], size: [2, 2], exit: [79, 79] });
  });

  it('names the notes\' markers: `centre` and `saddle_gate` alone on the seam, `notch_0` and `notch_1` twins, and no other', () => {
    const m = large.markers as Record<string, number[]>;
    expect(Object.keys(m).sort()).toEqual(['centre', 'notch_0', 'notch_1', 'saddle_gate', 'versus_0', 'versus_1']);
    expect([m.centre, m.saddle_gate, m.notch_0, m.notch_1]).toEqual([[47, 47], [47, 47], [67, 27], [28, 68]]);
  });

  it('pays eleven zones and 300 a minute, the saddle the most, each twin equal', () => {
    expect(rules.income_zones).toHaveLength(11);
    expect(rules.income_zones.reduce((a, z) => a + z.rate_per_min, 0)).toBe(300);
    expect(Object.fromEntries(rules.income_zones.map((z) => [z.zone, z.rate_per_min]))).toEqual(RATES);
    expect(Math.max(...rules.income_zones.map((z) => z.rate_per_min))).toBe(RATES.saddle);
    for (const z of rules.income_zones) expect(large.zones, z.zone).toHaveProperty(z.zone);
  });

  it('has relief 1 to 5 (a plain, three treads, the crest band) and a closed crest: 310 rock tiles, all at level 5 or on the saddle\'s four', () => {
    const lv: Record<string, number> = {};
    for (const r of large.elevation as string[]) for (const c of r) lv[c] = (lv[c] ?? 0) + 1;
    expect(lv).toEqual({ 1: 4160, 2: 810, 3: 882, 4: 1670, 5: 1694 });
    expect(rowsOf.join('').split('^').length - 1).toBe(310);
  });

  it('keeps the deploy pad clear: no rock, scree or building within 11 tiles of either seat, and the camp the only structure inside it', () => {
    for (const [sx, sy] of [[20, 20], [75, 75]]) {
      for (let y = 0; y < 96; y++) {
        for (let x = 0; x < 96; x++) {
          if (Math.hypot(x - sx, y - sy) < 11) expect('.1r', `${x},${y} near ${sx},${sy}`).toContain(rowsOf[y][x]);
        }
      }
    }
  });

  it('holds the notes\' two saddle yards and two hamlets of seat 0\'s half, each an L of wall holding a house or a pump house (GH-1817: no shed in a hamlet yard)', () => {
    expect(SADDLE_YARDS).toEqual([[46, 36, true], [35, 45, false]]);
    // the hamlets stand one or two tiles off the notes' x 14-30, y 29-37 so that no road tile touches a wall (the kerb would cut it)
    expect(HAMLETS).toEqual([[12, 32, true], [22, 32, false]]);
  });
});

describe('the structure count: at most 200, and the reserve is not spent', () => {
  const byType = (json: MapJson) => {
    const out: Record<string, number> = {};
    for (const s of parseMap(json).structures) out[s.type] = (out[s.type] ?? 0) + 1;
    return out;
  };

  it('stands 96: 80 wall tiles (one slot each), 8 sheds, 4 houses, 4 pump houses; the reserve is 104 (GH-1817: 24 slots cut for the frame)', () => {
    expect(byType(large)).toEqual({ wall: 80, shanty: 8, house: 4, pump_house: 4 });
    expect(slots(large)).toBe(96);
    expect(200 - slots(large)).toBe(104);
  });

  it('is within the sim\'s 256 with the camps and the most field works a room ever adds (2 + 10): 108', () => {
    const sim = readFileSync(join(ROOT, 'packages', 'sim', 'src', 'sim.ts'), 'utf8');
    expect(Number(/const MAX_STRUCTURES = (\d+);/.exec(sim)?.[1])).toBe(256);
    expect(slots(large) + 2 + 10).toBe(108);
  });

  it('RED: 105 more wall tiles (the reserve spent and one more) read 201 slots, one per tile, over the cap of 200', () => {
    const j = clone();
    let n = 0;
    // a free strip of open plain in the south-west corner: 105 single wall tiles with a gap between each so none merges (they are per-tile anyway)
    for (let y = 80; y < 95 && n < 105; y++) for (let x = 2; x < 40 && n < 105; x += 2) if (j.rows[y][x] === '.') { setRow(j.rows as string[], x, y, '='); n++; }
    expect(n).toBe(105);
    expect(slots(j)).toBe(201);
    expect(byType(j).wall).toBe(185);
  });

  it('every per-tile type is one slot a tile: a fence run of three is three slots and a shed run of three is one', () => {
    const j = clone();
    const sheds = (jj: MapJson) => parseMap(jj).structures.filter((s) => s.type === 'shanty').length;
    const before = slots(j);
    for (const x of [4, 5, 6]) setRow(j.rows as string[], x, 94, '=');
    expect(slots(j) - before).toBe(3);
    const k = clone();
    for (const x of [4, 5, 6]) setRow(k.rows as string[], x, 94, 's');
    expect(slots(k) - before).toBe(1);
    expect(sheds(k) - sheds(large)).toBe(1);
  });
});

describe('the verifier on it: every B2 check, the three-door cut and the drawing census', () => {
  it('passes every check, with the seats on the main diagonal and the centre and saddle gate alone', () => {
    const { json, rules: r, spec: s } = shipped(ID);
    expect(s.antiDiagonal).toBeUndefined();
    expect(s.lone).toEqual(['centre', 'saddle_gate']);
    const rep = verifyLargeMap(json, r, s);
    expect(rep.failures).toEqual([]);
    expect(rep.facts.asymmetric_tiles).toBe(0);
    expect(rep.facts.seat_distance).toBe(77.8);
    expect(rep.facts.fat_stairs).toBe(0);
    expect(rep.facts.buildings).toBe(16);
    expect(rep.facts.thick_wall_blocks).toBe(0);
    expect(Number(rep.facts.built_share)).toBeCloseTo(40 / 9216, 5); // GH-1817: 40 building tiles (16 house, 8 pump, 16 shed)
    expect(Number(rep.facts.cover_share)).toBeCloseTo(0.1226, 4); // GH-1817: 1,130 cover tiles (1,046 scrub + 84 knoll), the 200 olive tiles now scrub
  });

  it('the road drawing defect is fixed: no 2x2 road block and no road staircase where the roads cross (the mock had 2 blocks and 8 bends, first at 30,30)', () => {
    const rep = verifyLargeMap(large, rules, spec());
    expect(rep.facts.road_blocks).toBe(0);
    expect(rep.facts.road_stairs).toBe(0);
    expect(rep.failures.filter((f) => /road/.test(f))).toEqual([]);
    // the two roads share one tile: the centre diagonal's (30,30) and (31,31), the lateral road's (30,32) and (32,30) and the tile (31,31)
    expect(LATERAL_SUM).toBe(62);
    for (const [x, y] of [[30, 30], [31, 31], [30, 32], [32, 30]]) expect(rowsOf[y][x], `${x},${y}`).toBe('r');
  });

  it('RED: a lateral road one tile over (x + y = 61) puts the 2x2 block and the bends back, and the verifier says so', () => {
    const j = clone();
    // the mock's crossing: the lateral road on (30,31) and (31,30) beside the diagonal's (30,30) and (31,31)
    for (const [x, y] of [[30, 31], [31, 30]]) setBoth(j.rows as string[], x, y, 'r');
    const out = failuresOf(j);
    expect(out.some((f) => f.includes('2x2 block(s) of road'))).toBe(true);
    expect(out.some((f) => f.includes('road bend(s) side by side'))).toBe(true);
  });

  it('the cut: with the saddle and both notches plugged no vehicle crosses; each alone carries one at the same cost both ways; the saddle is the short way', () => {
    const rep = verifyLargeMap(large, rules, spec());
    expect(rep.facts.wheels_all_plugged).toBe('no route');
    expect(rep.facts.wheels_via_saddle_only).toBe(rep.facts.wheels_seat_to_seat);
    expect(rep.facts.wheels_via_saddle_only).toBe(824);
    expect(rep.facts.wheels_via_notch_0_only).toBe(1066);
    expect(rep.facts.wheels_via_notch_1_only).toBe(1066);
    expect(Number(rep.facts.wheels_via_notch_0_only) / Number(rep.facts.wheels_via_saddle_only)).toBeCloseTo(1.29, 2);
    expect(rep.facts.foot_seat_to_seat).toBe(824);
    expect(rep.facts.wheels_seat_to_seat).toBe(824);
  });

  it('RED: a spec that forgets the saddle as a crossing sees it leak; so does a spec that forgets a notch', () => {
    const s = spec();
    const noSaddle = { ...s, crossings: s.crossings!.filter((c) => c.name !== 'saddle') };
    expect(failuresOf(large, noSaddle).some((f) => f.includes('with every crossing plugged a vehicle still crosses'))).toBe(true);
    const noNotch = { ...s, crossings: s.crossings!.filter((c) => c.name !== 'notch_1') };
    expect(failuresOf(large, noNotch).some((f) => f.includes('with every crossing plugged a vehicle still crosses'))).toBe(true);
  });

  it('RED: a lane cut straight across the closed crest band at x - y = 30 (rock and scree to open ground) opens a fourth door', () => {
    const j = clone();
    for (let y = 0; y < 96; y++) {
      for (let x = 0; x < 96; x++) if (Math.abs(Math.abs(x - y) - 30) <= 1 && Math.abs(x + y - 95) <= 17 && j.rows[y][x] !== '=') setRow(j.rows as string[], x, y, '.');
    }
    const out = failuresOf(j);
    expect(out.filter((f) => f.startsWith('symmetry'))).toEqual([]);
    expect(out.some((f) => f.includes('with every crossing plugged a vehicle still crosses'))).toBe(true);
  });

  it('RED: one tile off its half-turn twin is a symmetry failure', () => {
    const j = clone();
    setRow(j.rows as string[], 40, 10, 'r');
    expect(failuresOf(j).some((f) => f.startsWith('symmetry'))).toBe(true);
  });

  it('OPENED (GH-2003): the spec has no `unoffered` flag and the shipped rules file passes the data gate as a mirror-only map (the flag it dropped skipped exactly that one line)', () => {
    expect(spec().unoffered).toBeUndefined();
    expect(failuresOf(large)).toEqual([]);
  });
});

describe('the versus visibility gate (VERSUS_CAPS), run on the shipped data', () => {
  it('passes: whole map 95%, corridor and scoring zones 92%, the town 85%, built share 3%, houses 40%, at most 2 floors, no apartment or warehouse', async () => {
    const { json, rules: r, spec: s } = shipped(ID);
    expect(s.visibility).toEqual({ towns: ['town'] });
    const v = await verifyVersusVisibility(json, r, s);
    expect(v.failures).toEqual([]);
    const f = v.facts;
    expect(Number(f.visible_whole_map)).toBeGreaterThanOrEqual(VERSUS_CAPS.wholeMap);
    expect(Number(f.visible_corridor)).toBeGreaterThanOrEqual(VERSUS_CAPS.corridorAndZones);
    expect(Number(f.visible_town)).toBeGreaterThanOrEqual(VERSUS_CAPS.town);
    expect(Number(f.built_town)).toBeLessThanOrEqual(VERSUS_CAPS.maxTownBuiltShare);
    expect(Number(f.building_share)).toBeLessThanOrEqual(VERSUS_CAPS.maxBuiltShare);
    expect(Number(f.house_share)).toBeLessThanOrEqual(VERSUS_CAPS.maxHouseShare);
    for (const z of r.income_zones) expect(Number(f[`visible_${z.zone}`]), z.zone).toBeGreaterThanOrEqual(VERSUS_CAPS.corridorAndZones);
    // GH-1817: 40 building tiles, so the 16 house tiles are exactly the 40% cap (it holds: the cap is `at most`)
    expect(f.building_tiles).toBe(40);
    expect(Number(f.house_share)).toBeCloseTo(16 / 40, 3);
    expect(Number(f.visible_farm_0)).toBeCloseTo(0.972, 3);
    // two floors at most, no apartment or warehouse: the structure types on the map are the four of the count above, and only the house has floors
    expect(VERSUS_CAPS.maxFloors).toBe(2);
    expect(VERSUS_CAPS.forbiddenTypes).toEqual(['apartment', 'warehouse']);
    expect(Object.keys(billOf(meshesOf(large)).byType).sort()).toEqual(['house', 'pump_house', 'shanty', 'wall']);
  });

  it('RED: caps just over the map\'s own readings turn it red: the hamlets (97.2%) and the town (96.26%)', async () => {
    const { json, rules: r, spec: s } = shipped(ID);
    const tight = await verifyVersusVisibility(json, r, s, { corridorAndZones: 0.98, town: 0.97 });
    expect(tight.failures.some((f) => f.includes('farm_0'))).toBe(true);
    expect(tight.failures.some((f) => f.includes('of the town town is visible'))).toBe(true);
    const looser = await verifyVersusVisibility(json, r, s, { corridorAndZones: 0.97, town: 0.9 });
    expect(looser.failures).toEqual([]);
  });

  it('RED: three more houses in the town (a built share over the cap) and a house share over 40% are caught', async () => {
    const { json, rules: r, spec: s } = shipped(ID);
    const tight = await verifyVersusVisibility(json, r, s, { maxTownBuiltShare: 0.03, maxHouseShare: 0.3 });
    expect(tight.failures.some((f) => f.includes('buildings cover 3.6% of town zone town, over 3%'))).toBe(true);
    expect(tight.failures.some((f) => /house/.test(f))).toBe(true);
  });
});

describe('the triangle bill: no 48x48 window draws more than the control draws in all of its map', () => {
  const ms = meshesOf(large);

  it('counts 80 walls, 4 houses, 8 sheds, 4 pump houses, no ditch: 490,656 triangles a pass', () => {
    const b = billOf(ms);
    expect(Object.fromEntries(Object.entries(b.byType).map(([k, v]) => [k, v.meshes]))).toEqual({ wall: 80, shanty: 8, house: 4, pump_house: 4 });
    expect(b.perPass).toBe(490_656); // 80*3087 + 4*39016 + 8*7157 + 4*7594
    expect(b.perPass).toBe(80 * 3087 + 4 * 39016 + 8 * 7157 + 4 * 7594);
  });

  it('the centre 48x48 draws 320,014 a pass and the densest 48x48 385,393 (at 12,12), against the control\'s 694,926 in its whole map', () => {
    expect(centreBill(ms, 96, 48).perPass).toBe(320_014);
    const d = densestWindow(ms, 96, 48);
    expect(d.bill.perPass).toBe(385_393);
    expect([d.x0, d.y0]).toEqual([12, 12]);
    const control = billOf(meshesOf(maps.milh_flats as unknown as MapJson));
    expect(control.perPass).toBe(694_926);
    expect(d.bill.perPass).toBeLessThan(control.perPass);
  });

  it('the verifier reads the same numbers, and the predicted cost against the control is negative at the centre (-0.73 ms) and in the densest window (-0.6 ms); the Metal read (GH-1812) measured the bill wrong', () => {
    const f = verifyLargeMap(large, rules, spec()).facts;
    expect([f.triangles_whole_per_pass, f.triangles_centre_per_pass, f.triangles_densest_per_pass, f.triangles_densest_at]).toEqual([490_656, 320_014, 385_393, '12,12']);
    expect([f.triangles_centre_vs_control_ms, f.triangles_densest_vs_control_ms]).toEqual([-0.73, -0.6]);
  });

  it('the scree kerb is not in the bill (`map_triangles.ts` counts no boulder): 168 kerb tiles that the Metal read must price', () => {
    const { kerb } = tileMap();
    expect(kerb).toHaveLength(168);
    expect(Object.keys(billOf(ms).byType).sort()).toEqual(['house', 'pump_house', 'shanty', 'wall']);
  });

  it('RED: ten more houses in the centre window take it over the control', () => {
    const j = clone();
    // open plain on seat 0's foreslope inside the centre window x, y in [24, 72), three apart so no two touch
    let n = 0;
    for (let y = 25; y < 70 && n < 10; y += 4) for (let x = 25; x < 50 && n < 10; x += 4) {
      if ([0, 1].every((dx) => [0, 1].every((dy) => '.1'.includes(j.rows[y + dy][x + dx])))) {
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) setBoth(j.rows as string[], x + dx, y + dy, 'h');
        n++;
      }
    }
    expect(n).toBe(10);
    const out = failuresOf(j);
    expect(out.some((f) => f.includes('triangles: the centre 48x48'))).toBe(true);
  });

  it('RED: a spec that states no `triangles` is not held to a bill (the check is the spec\'s)', () => {
    const j = clone();
    for (let i = 0; i < 12; i++) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) setBoth(j.rows as string[], 26 + 4 * (i % 6) + dx, 26 + 4 * Math.floor(i / 6) + dy, 'h');
    const s = { ...spec() } as Partial<ReturnType<typeof spec>>;
    delete s.triangles;
    expect(failuresOf(j, s as ReturnType<typeof spec>).some((f) => f.startsWith('triangles'))).toBe(false);
  });
});

describe('the Namer wall pockets: every wall is kerbed with scree', () => {
  it('read on the sim\'s own vehicle mask, the census is 80 of 80 without the kerb (the notes\' 100 of 100 less the 20 field-wall tiles) and 0 of 80 with it', () => {
    const { before, kerb } = tileMap();
    const without = { ...clone(), rows: before } as MapJson;
    expect(pockets(without)).toEqual({ pockets: 80, walls: 80 });
    expect(pockets(large)).toEqual({ pockets: 0, walls: 80 });
    expect(kerb).toHaveLength(168);
  });

  it('RED: one wall tile on open ground reaches the census; so does cutting one kerb tile back to open ground', () => {
    const a = clone();
    setBoth(a.rows as string[], 40, 12, '=');
    expect(pockets(a).pockets).toBe(2);
    // a kerb tile beside the saddle yard's wall: the first one the generator wrote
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
    // no kerb tile is an orthogonal neighbour of a diagonal road step: a vehicle may not cut that corner, so a kerb there pinches the road
    for (let y = 0; y < 95; y++) {
      for (let x = 0; x < 95; x++) {
        for (const dy of [1, -1]) {
          if (rowsOf[y][x] === 'r' && rowsOf[y + dy]?.[x + 1] === 'r') {
            for (const [a, b] of [[x + 1, y], [x, y + dy]]) expect(kerb.some(([kx, ky]) => kx === a && ky === b), `step ${x},${y} to ${x + 1},${y + dy}`).toBe(false);
          }
        }
      }
    }
    // the deploy pad is clear of it: the nearest kerb tile to a seat is 11.2 tiles off
    const nearest = Math.min(...kerb.map(([x, y]) => Math.min(Math.hypot(x - 20, y - 20), Math.hypot(x - 75, y - 75))));
    expect(nearest).toBeGreaterThan(11);
  });
});

describe('OFFERED for the mirror only (GH-2003, the lead\'s ruling of 2 Dec 2026)', () => {
  it('is registered: the data directories, the content registry, the rules registry, the Worker\'s id list and the Free Play line', () => {
    expect(existsSync(MAP_FILE)).toBe(true);
    expect(existsSync(RULES_FILE)).toBe(true);
    expect(Object.keys(maps)).toContain(ID);
    expect(Object.keys(versusRules)).toContain(ID);
    expect(SHIPPED_MAP_IDS).toContain(ID);
    const en = JSON.parse(readFileSync(join(ROOT, 'packages', 'app', 'src', 'i18n', 'en.json'), 'utf8')) as Record<string, string>;
    expect(en[`freePlay.map.${ID}`]).toMatch(/^A large 96 by 96 map: /);
    const places = JSON.parse(readFileSync(join(ROOT, 'data', 'locales', 'en', 'places.json'), 'utf8')) as { maps: Record<string, string> };
    expect(places.maps[ID]).toBe('The Long Crest');
  });

  it('is offered for the MIRROR (a fair map, a 35-minute cap twin of its rules file) and for NO faction matchup, win mode or flag set-up; its one computer-opponent cell is the mirror annihilation (GH-2356)', () => {
    expect(VERSUS_FAIR_MAPS).toContain(ID);
    expect(MAP_CAP_MINUTES[ID]).toBe(rules.cap_minutes);
    expect(rules.cap_minutes).toBe(35);
    expect(FACTION_MATCHUP_MAPS).not.toContain(ID); // KDF v Sarim is report-only here
    for (const mode of ['camp', 'points', 'flag'] as const) expect(WIN_MODE_FAIR_MAPS[mode], mode).not.toContain(ID);
    expect(FLAG_SETUP_MAPS).not.toContain(ID);
    // GH-2356: the commander probe read the mirror annihilation (48 games at seat 1, 0 away-from-home stalls), so that one cell opened; nothing else on this map did.
    expect(OPEN_COMPUTER_CELLS.filter((c) => c.map === ID)).toEqual([{ map: ID, matchup: 'mirror', winModes: [null] }]);
    expect(existsSync(join(ROOT, 'data', 'versus', 'modes', `${ID}.json`))).toBe(false); // flag, points and camp stay CLOSED (D6)
  });

  it('its rules file is mirror only, with no flag set-up: the camps and the income and nothing else', () => {
    expect(Object.keys(rules).sort()).toEqual(['cap_minutes', 'capacity', 'ends', 'id', 'income_zones', 'map']);
    expect(rules.tunnels).toBeUndefined();
    expect(JSON.stringify(rules)).not.toMatch(/flag/i);
  });
});
