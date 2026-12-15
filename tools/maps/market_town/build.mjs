// The Market Town (GH-1802, M2 of GH-974): a dense 96x96 versus map, town-led. STAGED, NOT OFFERED.
//
//   node tools/maps/market_town/build.mjs          writes docs/campaign/staged_maps/market_town/map.json and .../versus.json
//   node tools/maps/market_town/build.mjs --check  writes nothing, exits 1 if either staged file differs from what this builds
//   node tools/maps/market_town/build.mjs --print  draws the map (--print-elev: its relief)
//
// The lead's feedback of 3 Nov (GH-974): versus maps have too few obstacles, houses, towns, roads and infantry cover, so most
// matches are one all-in fight. This is note B of the GH-1791 design notes (docs/campaign/versus-dense-96): a low walled town
// fills the centre, closed to wheels except along four streets, and two contested villages sit on the open flanks. The decision
// is to commit your infantry to the town or to bypass it: wheels can always go round (no cut, by design), at about 11% more
// distance than the street.
//
//   - Seats (20,75) and (75,20) on the ANTI-diagonal, 77.8 tiles apart (the camera sits to the south-east, so a building hides
//     the tiles to its north-west; on the anti-diagonal that falls across both attack axes, not front and back). Half-turn symmetry.
//   - Level 2 flat, level 3 on the two rock spurs. The town needs no relief: its walls, sheds and scree belt do the work.
//   - 170 structures (124 wall tiles, 38 sheds, 4 houses, 4 pump houses), no apartment, no warehouse, no ditch. The notes'
//     reserve of 30 more is NOT spent: it waits for a Metal perf:fx read.
//   - Four 14x14 quarters of four 5x5 yards each, behind a two-tile verge on every street side (an open lane, then a scree
//     kerb); a ring of scree two tiles thick round the town, open at the four streets; a ring road; two flank villages, each
//     with a rock spur; two forward wells on the seats' approaches.
//
// The raster is the notes' own scratch mock (the hash and the draw order are kept). One thing differs from it:
//   THE SCREE KERB. The mock's town walls touched no ground a vehicle can reach (0 of 80), but its villages and wells did: 44 of
//   44 wall tiles. A wall next to open ground is a pocket for a Namer (the Wadi Tarfan (large) redo: the yard walls alone took
//   KDF from 75 to 90-92% placed). Every open tile that a vehicle can reach and that touches a wall on a side is scree here
//   (`b`: wall to wheels and tracks, open ground and open sight to a man on foot, no cover). `kerbTiles` finds them from the
//   finished grid, so nothing is a hand-kept list.
//
// Flag mode is CLOSED (D6): the rules file has no flag set-up, only the camps and the income. Mirror only; the flank villages
// need a goal (points mode) to matter in a mirror room.
// What the generator will not do is decide fairness: the lane probe and B4 read it later.
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { halfTurnOf, runCli, serialise, sortedByKey } from '../lib/common.mjs';

export { serialise };

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');

export const ID = 'market_town';
export const NAME = 'The Market Town';
export const SIZE = 96;

export const STAGED = join(ROOT, 'docs', 'campaign', 'staged_maps', ID);
export const MAP_PATH = join(STAGED, 'map.json');
export const VERSUS_PATH = join(STAGED, 'versus.json');

const N = SIZE;
const { mirror, mirrorRect } = halfTurnOf(SIZE);

/** The level of the plain and of the two rock spurs. */
export const PLAIN = 2;
export const SPUR = 3;
/** The town: the 32x32 square at tiles 32-63, four 14x14 quarters. The scree belt is the ring at Chebyshev radius 16-18 of (47.5, 47.5). */
export const TOWN = [32, 32, 32, 32];
/** The streets are four tiles wide (x or y 46..49) and run through the belt. */
export const STREET = [46, 49];
/** The ring road is the square x, y = 24 and 71. */
export const RING = [24, 71];

// --- the mock's hash, kept so the cover is where the notes measured it ----------------------------------------------------
const scatter = (x, y, salt) => {
  let h = (x * 374761393 + y * 668265263 + salt * 982451653) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

class Grid {
  constructor() {
    this.g = Array.from({ length: N }, () => Array(N).fill('.'));
    this.e = Array.from({ length: N }, () => Array(N).fill(0));
    this.markers = {};
    this.zones = {};
  }
  /** Write a tile and its half-turn twin. */
  set(x, y, c) {
    for (const [a, b] of [[x, y], [N - 1 - x, N - 1 - y]]) if (a >= 0 && b >= 0 && a < N && b < N) this.g[b][a] = c;
  }
  /** Write a level and its half-turn twin's. */
  setE(x, y, v) {
    for (const [a, b] of [[x, y], [N - 1 - x, N - 1 - y]]) if (a >= 0 && b >= 0 && a < N && b < N) this.e[b][a] = v;
  }
  get(x, y) {
    return this.g[y][x];
  }
  /** Make the grid its own half-turn: each orbit takes the symbol and level of its lower-indexed member. */
  symmetrise() {
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const best = Math.min(y * N + x, (N - 1 - y) * N + (N - 1 - x));
        const bx = best % N;
        const by = (best - bx) / N;
        this.g[y][x] = this.g[by][bx];
        this.e[y][x] = this.e[by][bx];
      }
    }
  }
  /** 8-connected Bresenham, one tile thick; never over a symbol of `keep`. */
  line(x0, y0, x1, y1, c, keep = '^') {
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      if (!keep.includes(this.get(x0, y0))) this.set(x0, y0, c);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x0 += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y0 += sy;
      }
    }
  }
  /** Clear scree within one tile of every road tile: a gap a vehicle can turn through. */
  roadGaps() {
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        if (this.g[y][x] !== 'r') continue;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const a = x + dx;
            const b = y + dy;
            if (a >= 0 && b >= 0 && a < N && b < N && this.g[b][a] === 'b') this.g[b][a] = '.';
          }
        }
      }
    }
  }
  marker(n, x, y, twin) {
    this.markers[n] = [x, y];
    if (twin) this.markers[twin] = mirror([x, y]);
  }
  zone(n, x, y, w, h, twin) {
    this.zones[n] = [x, y, w, h];
    if (twin) this.zones[twin] = mirrorRect([x, y, w, h]);
  }
}

const wallRun = (G, x0, y0, len, horiz) => {
  for (let i = 0; i < len; i++) G.set(horiz ? x0 + i : x0, horiz ? y0 : y0 + i, '=');
};

// --- the buildings ----------------------------------------------------------------------------------------------------------
/** The quarters of seat 1's half and seat 0's: [qx, qy, house?]; the twins are the half-turn (NW with SE, NE with SW). */
export const QUARTERS = [[32, 32, true], [52, 32, false]];
/**
 * The flank villages of the north-west corner (the south-east one is the half-turn): two yards, a house, sheds and a pump house.
 * Each yard is a wall run along x and a return along y: [runX, runY, runLength, returnX, returnY, returnLength]. The second yard
 * stands two tiles east of the mock's (16,15), so that the road to the ring's corner (a diagonal through (16,16) and (17,17))
 * runs clear of its kerb: at x 16 or 17 the kerb would sit beside a road step and forbid the corner cut.
 */
export const VILLAGE_YARDS = [[8, 9, 6, 8, 10, 2], [18, 15, 6, 23, 16, 2]];
/** The village's buildings, tile by tile: a two-floor house, four sheds' tiles and a pump house. [x, y, symbol] */
export const VILLAGE_BUILDINGS = [
  [10, 11, 'h'], [11, 11, 'h'], [10, 12, 'h'], [11, 12, 'h'],
  [13, 12, 's'], [13, 13, 's'], [15, 11, 's'], [15, 12, 's'],
  [19, 17, 's'], [20, 17, 's'], [18, 19, 's'], [19, 19, 's'],
  [21, 19, 'p'], [22, 19, 'p'],
];
/** The forward well on seat 0's approach: a six-tile wall and a pump house. [x0, y0] */
export const WELL = [14, 58];

/** The symbols a vehicle can drive on: everything but a ridge, scree, a ditch, a wall and a building. */
const WHEELED = new Set(['.', '1', '2', '3', 'o', 'n', 'r']);

export function tileMap() {
  const G = new Grid();
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const r = Math.max(Math.abs(x - 47.5), Math.abs(y - 47.5));
      let c = '.';
      // scrub belts on the glacis foot approaches, none on the ring road band
      if (r > 19 && r < 46 && scatter(Math.floor(x / 2), Math.floor(y / 2), 11) < 0.16) c = '1';
      if (r > 16 && r < 18) c = 'b'; // the belt, tiles 30-31 and 64-65
      G.g[y][x] = c;
      G.e[y][x] = PLAIN;
    }
  }
  G.symmetrise();
  // streets through the belt (4 wide, open ground, no road block) and the ring road
  for (let i = 30; i <= 65; i++) {
    for (let k = STREET[0]; k <= STREET[1]; k++) {
      if (G.g[k][i] === 'b') G.g[k][i] = '.';
      if (G.g[i][k] === 'b') G.g[i][k] = '.';
    }
  }
  G.line(RING[0], RING[0], RING[1], RING[0], 'r');
  G.line(RING[1], RING[0], RING[1], RING[1], 'r');
  G.line(24, 47, 47, 47, 'r');
  G.line(47, 24, 47, 47, 'r');
  G.line(20, 75, 24, 71, 'r');
  G.line(14, 14, 24, 24, 'r');
  // the quarters: yards 5x5 at (qx, qy), (qx+7, qy), (qx, qy+7), (qx+7, qy+7), each with a 5-tile wall on its NORTH side (facing the
  // belt or an alley, never a street); sheds inside; the quarter is closed to wheels by a scree kerb on its street sides
  const quarter = (qx, qy, house) => {
    [[0, 0], [7, 0], [0, 7], [7, 7]].forEach(([dx, dy], i) => {
      const x0 = qx + dx;
      const y0 = qy + dy;
      wallRun(G, x0, y0, 5, true);
      G.set(x0 + 1, y0 + 2, 's');
      G.set(x0 + 1, y0 + 3, 's');
      if (house && i === 3) {
        for (const [ax, ay] of [[3, 2], [4, 2], [3, 3], [4, 3]]) G.set(x0 + ax, y0 + ay, 'h');
      } else {
        G.set(x0 + 3, y0 + 2, 's');
        G.set(x0 + 4, y0 + 2, 's');
      }
    });
  };
  for (const [qx, qy, house] of QUARTERS) quarter(qx, qy, house);
  for (let i = 32; i <= 43; i++) {
    G.set(44, i, 'b');
    G.set(i, 44, 'b');
    G.set(51, i, 'b');
    G.set(i + 20, 44, 'b');
  }
  // flank villages, NW corner (twin SE): two yards, a house, sheds, a pump house; a rock spur on the north
  for (const [wx, wy, wlen, rx, ry, rlen] of VILLAGE_YARDS) {
    wallRun(G, wx, wy, wlen, true);
    wallRun(G, rx, ry, rlen, false);
  }
  for (const [x, y, c] of VILLAGE_BUILDINGS) G.set(x, y, c);
  for (let i = 0; i < 11; i++) {
    G.set(26 + i, 4 + i, '^');
    G.set(27 + i, 4 + i, 'n');
    G.set(25 + i, 4 + i, 'n');
    for (const dx of [25, 26, 27]) G.setE(dx + i, 4 + i, SPUR);
  }
  // forward well on seat 0's approach: a pump house and a short wall
  wallRun(G, WELL[0], WELL[1], 6, true);
  G.set(16, 60, 'p');
  G.set(17, 60, 'p');

  const before = G.g.map((r) => r.join(''));
  const kerb = kerbTiles(G.g, [20, 75]);
  for (const [x, y] of kerb) G.set(x, y, 'b');
  return { t: G.g, el: G.e, kerb, before };
}

/**
 * The scree kerb: every open tile a vehicle can reach (a flood from the seat over WHEELED ground, four ways) that touches a
 * wall tile on a side. The census this answers counts wall tiles with such a neighbour; after the kerb there are none.
 * A road tile is kerbed too (the road is drawn first and the kerb is the later word).
 */
export function kerbTiles(rows, seat) {
  const reach = reachable(rows, seat);
  const out = [];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      if (rows[y][x] !== '=') continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const a = x + dx;
        const b = y + dy;
        if (a >= 0 && b >= 0 && a < N && b < N && reach[b * N + a] && WHEELED.has(rows[b][a])) out.push([a, b]);
      }
    }
  }
  return [...new Map(out.map((p) => [p.join(), p])).values()].sort((p, q) => p[1] - q[1] || p[0] - q[0]);
}

/** The set of tiles a vehicle standing on `seat` can reach, four ways, as a Uint8Array over y * N + x. */
export function reachable(rows, [sx, sy]) {
  const seen = new Uint8Array(N * N);
  const stack = [sy * N + sx];
  seen[stack[0]] = 1;
  while (stack.length) {
    const t = stack.pop();
    const x = t % N;
    const y = (t - x) / N;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = x + dx;
      const b = y + dy;
      if (a < 0 || b < 0 || a >= N || b >= N) continue;
      const u = b * N + a;
      if (!seen[u] && WHEELED.has(rows[b][a])) {
        seen[u] = 1;
        stack.push(u);
      }
    }
  }
  return seen;
}

/** The census of the notes: wall tiles with a four-way neighbour a vehicle can reach, from seat 0, and the wall tiles in all. */
export function wallPockets(rows, seat = [20, 75]) {
  const reach = reachable(rows, seat);
  let pockets = 0;
  let walls = 0;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      if (rows[y][x] !== '=') continue;
      walls++;
      if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => x + dx >= 0 && y + dy >= 0 && x + dx < N && y + dy < N && reach[(y + dy) * N + x + dx])) pockets++;
    }
  }
  return { pockets, walls };
}

// --- markers, zones, rules --------------------------------------------------------------------------------------------------
const MARKER_PAIRS = [['versus_0', [20, 75], 'versus_1']];
/** [name, rect, twin's name]; a null twin is its own twin. */
const ZONE_PAIRS = [
  ['suq', [44, 44, 8, 8], null],
  ['town', TOWN, null],
  ['village_0', [6, 6, 18, 16], 'village_1'],
  ['spur_0', [24, 4, 14, 12], 'spur_1'],
  ['well_0', [12, 56, 10, 8], 'well_1'],
];

function markerTable() {
  const markers = { centre: [47, 47] };
  for (const [a, p, b] of MARKER_PAIRS) {
    markers[a] = p;
    markers[b] = mirror(p);
  }
  return markers;
}
function zoneTable() {
  const zones = {};
  for (const [a, r, b] of ZONE_PAIRS) {
    zones[a] = r;
    if (b !== null) zones[b] = mirrorRect(r);
  }
  return zones;
}

/** Income a minute: 300 in all, seven zones, the market court the prize. */
export const RATES = {
  suq: 100,
  village_0: 50, village_1: 50,
  spur_0: 25, spur_1: 25,
  well_0: 25, well_1: 25,
};

export function build() {
  const { t, el } = tileMap();
  const map = {
    id: ID,
    name: NAME,
    width: N,
    height: N,
    terrain: 'arid',
    markers: sortedByKey(markerTable()),
    zones: sortedByKey(zoneTable()),
    rows: t.map((r) => r.join('')),
    elevation: el.map((r) => r.join('')),
  };
  const versus = {
    id: ID,
    map: ID,
    // GH-913 L3: a 96x96 room holds 512 entities; L8: a 35-minute match cap
    capacity: 512,
    cap_minutes: 35,
    ends: {
      friendly: { camp: { at: [14, 79], size: [2, 2], exit: [16, 78] } },
      hostile: { camp: { at: mirrorRect([14, 79, 2, 2]).slice(0, 2), size: [2, 2], exit: mirror([16, 78]) } },
    },
    income_zones: Object.entries(RATES).map(([zone, rate_per_min]) => ({ zone, rate_per_min })),
  };
  return { map, versus };
}

/** What the generator writes, as [path, text] pairs under `dir`. */
export function outputs(dir = STAGED) {
  const { map, versus } = build();
  return [[join(dir, 'map.json'), serialise(map)], [join(dir, 'versus.json'), serialise(versus)]];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { map } = build();
  if (process.argv.includes('--print')) {
    console.log('   ' + [...Array(N).keys()].map((i) => String(Math.floor(i / 10) % 10)).join(''));
    console.log('   ' + [...Array(N).keys()].map((i) => String(i % 10)).join(''));
    for (let y = 0; y < N; y++) console.log(String(y).padStart(2, '0'), map.rows[y]);
  } else if (process.argv.includes('--print-elev')) {
    for (let y = 0; y < N; y++) console.log(String(y).padStart(2, '0'), map.elevation[y]);
  } else {
    runCli(process.argv, outputs(), 'tools/maps/market_town/build.mjs');
  }
}
