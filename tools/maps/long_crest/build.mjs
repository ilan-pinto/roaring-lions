// The Long Crest (GH-1802, M2 of GH-974): a dense 96x96 versus map, ridge-led. OFFERED since GH-2003 (the lead's ruling of 2 Dec 2026), mirror only.
//
//   node tools/maps/long_crest/build.mjs          writes data/maps/long_crest.json and data/versus/long_crest.json
//   node tools/maps/long_crest/build.mjs --check  writes nothing, exits 1 if either file differs from what this builds
//   node tools/maps/long_crest/build.mjs --print  draws the map (--print-elev: its relief)
//
// The lead's feedback of 3 Nov (GH-974): versus maps have too few obstacles, houses, towns, roads and infantry cover, so most
// matches are one all-in fight. This is note A of the GH-1791 design notes (docs/campaign/versus-dense-96): one highland crest
// runs corner to corner between the seats and only three notches cut it for wheels. Each side owns the shoulder above one of
// the outer notches, so each player has a home door he can force and an away door he has to hold.
//
//   - Seats (20,20) and (75,75) on the main diagonal, 77.8 tiles apart. Half-turn symmetry ONLY, on purpose: the home door and
//     the away door exist because the shoulders are half-turn twins and not reflections.
//   - Relief 1 to 5: a plain at 1, three terrace treads at 2, 3 and 4 (each riser is scree: foot passes, wheels only where a
//     road cuts it) and the crest band at 5. The saddle village stands on level 4; two six-tile notches cut the band.
//   - The density is rock, scree, terraces and cover belts first, then low sheds and short wall runs: 96 structures (80
//     wall tiles, 8 sheds, 4 houses, 4 pump houses), no apartment, no warehouse, no ditch. GH-1817: the Metal read (GH-1812) put
//     the first build 1.0 ms over the +0.5 ms bar at the centre, so three things were cut: the olive groves (trees, 12.6k
//     triangles a tile) are scrub, the field walls are gone and the hamlet yards hold no shed. Nothing of the route, the three
//     doors or the half-turn moved. The notes' reserve is now 104, and the read says spend none of it.
//
// The raster is the notes' own scratch mock (the hash and the draw order are kept, so every cover tile is where the notes
// measured it). Three things differ from it, each one a line of the brief:
//   1. THE ROADS CROSS ON ONE TILE. The mock's lateral road (x + y = 61) met the centre diagonal on a 2x2 block of road and
//      eight bend tiles (large_map_verify's road census). It is x + y = LATERAL_SUM here, so the two roads share one tile.
//   2. THE SCREE KERB. A wall next to ground a vehicle can reach is a pocket for a Namer (the Wadi Tarfan (large) redo: the
//      yard walls alone took KDF from 75 to 90-92% placed). Every open tile that a vehicle can reach and that touches a wall
//      on a side is scree (`b`: wall to wheels and tracks, open ground and open sight to a man on foot, no cover).
//      `kerbTiles` finds them from the finished grid, so nothing here is a hand-kept list.
//   3. THE MARKERS are the notes' names: `saddle_gate` and `centre` (alone on the seam), `notch_0` / `notch_1` as twins.
//
// Flag mode is CLOSED (D6): the rules file has no flag set-up, only the camps and the income. Mirror only.
// What the generator will not do is decide fairness: the lane probe and B4 read it later.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { halfTurnOf, runCli, serialise, sortedByKey } from '../lib/common.mjs';
import { isMain } from '../../is-main.mjs';

export { serialise };

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');

export const ID = 'long_crest';
export const NAME = 'The Long Crest';
export const SIZE = 96;
export const GROVE = 'olive';

export const MAP_PATH = join(ROOT, 'data', 'maps', `${ID}.json`);
export const VERSUS_PATH = join(ROOT, 'data', 'versus', `${ID}.json`);

const N = SIZE;
const { mirror, mirrorRect } = halfTurnOf(SIZE);

/** The levels: the plain, and the crest band the three treads climb to (one level a tread). */
export const PLAIN = 1;
export const CREST = 5;
/** Signed distance across the crest is s = x + y - 95; a tread is 14 <= |s| < 32 and a riser line is |s| = 26, 20, 14. */
export const RISERS = [26, 20, 14];
/** The saddle: |x - y| <= 18 and |s| < 20 is flat level 4; the crest rock is open only for |x - y| <= 6 (nine tiles). */
export const SADDLE = { half: 18, gap: 6, level: 4, crossBelow: 20 };
/** The notches, at x - y = +-40: six-tile wheeled gaps (|w - wp| <= 4) walled by rock at |w - wp| = 5 and 6. */
export const NOTCH_W = [40, -40];
/** The crest benches (foot only, knoll cover) and the goat paths (scree) on the crest line, by w = x - y. */
export const BENCH_W = [22, -22, 62, -62];
export const GOAT_W = [82, -82];
/** The lateral road runs on x + y = LATERAL_SUM; 61 met the centre diagonal on a 2x2 block of road. */
export const LATERAL_SUM = 62;
/**
 * The share of tread grove blocks that stay olive trees (GH-1817). A grove block (3x3 tiles, scatter < 0.12) is cover 1
 * whether it is `o` or `1`, and neither blocks anything, but an `o` tile draws trees and the Metal read priced them at about
 * 12.6k triangles a tile (the centre window's 67 grove tiles were 844k of its 2,579k triangles, 0.8 ms). A block above this
 * share is scrub `1` instead, so the cover share and every route are unchanged.
 */
export const OLIVE_KEEP = 0;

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

// --- the buildings: a yard is an L of wall (11 tiles) holding a shed and a house or a pump house ---------------------------
/** The saddle village's two yards of seat 0's half; the twins are the half-turn. [x0, y0, house?] */
export const SADDLE_YARDS = [[46, 36, true], [35, 45, false]];
/** The court's four shed tiles, on its north-west side so the tiles they hide fall away from it. */
export const COURT_SHEDS = [[40, 40], [41, 40], [42, 38], [42, 39]];
/** The home hamlets on the away-door track, each an L of 9 wall tiles holding a house or a pump house. [x0, y0, house?] */
export const HAMLETS = [[12, 32, true], [22, 32, false]];
/**
 * Field walls on the treads: five-tile runs, two a side before GH-1817. NONE now: the two runs in seat 0's window (and their
 * kerb) cost about 0.15 ms there, and the hamlets and the saddle yards still carry the infantry wall cover.
 */
export const FIELD_WALLS = [];

/** The symbols a vehicle can drive on: everything but a ridge, scree, a ditch, a wall and a building. */
const WHEELED = new Set(['.', '1', '2', '3', 'o', 'n', 'r']);

export function tileMap() {
  const G = new Grid();
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let s = x + y - 95;
      let w = x - y;
      if (s > 0 || (s === 0 && w > 0)) {
        s = -s;
        w = -w;
      } // canonical: seat 0's half
      const as = -s;
      let e = as >= 32 ? PLAIN : as >= 26 ? 2 : as >= 20 ? 3 : as >= 14 ? 4 : CREST;
      let c = '.';
      const tread = as >= 14 && as < 32;
      if (RISERS.includes(as)) c = 'b';
      else if (tread && scatter(x, y, 1) < 0.15) c = '1';
      else if (tread && scatter(Math.floor(x / 3), Math.floor(y / 3), 2) < 0.12) c = scatter(Math.floor(x / 3), Math.floor(y / 3), 2) < OLIVE_KEEP ? 'o' : '1';
      else if (as >= 32 && scatter(Math.floor(x / 2), Math.floor(y / 2), 3) < 0.07) c = '1';
      else if (as < 14 && scatter(x, y, 4) < 0.14) c = '1';
      if (as <= 1) c = '^';
      // the saddle: level 4 under |w| <= 18, as < 20; the crest rock is open only for |w| <= 6
      if (Math.abs(w) <= SADDLE.half && as < SADDLE.crossBelow) {
        e = SADDLE.level;
        if (c === 'b') c = '.';
      }
      if (Math.abs(w) <= SADDLE.gap && as <= 1) c = '.';
      if ((Math.abs(w) === 19 || Math.abs(w) === 20) && as < 14) c = '^';
      // the notches: level 4, walls of rock at |w - wp| in {5, 6}
      for (const wp of NOTCH_W) {
        const d = Math.abs(w - wp);
        if (d <= 4 && as < 14) {
          e = 4;
          c = as <= 1 || scatter(x, y, 5) > 0.1 ? '.' : '1';
        }
        if (d <= 4 && as === 14) c = '.';
        if ((d === 5 || d === 6) && as < 14) c = '^';
      }
      // seat 0's shoulder beside its home notch (w = +40), on its own side only: crest-band ground at level 5 down to as 9, knoll
      // cover, ringed by scree (foot only, sight open); the notch wall on that side is scree, not rock
      if (w >= 45 && w <= 46 && as >= 2 && as < 14) c = 'b';
      if (w >= 47 && w <= 53 && as >= 2 && as <= 17) {
        e = 5;
        c = scatter(x, y, 6) < 0.45 ? 'n' : '.';
      }
      if ((w === 54 && as >= 2 && as <= 18) || (w >= 45 && w <= 54 && as === 18) || (w === 46 && as >= 14 && as <= 18)) c = 'b';
      if (w >= 45 && w <= 54 && as >= 14 && as <= 17 && !(w >= 47 && w <= 53)) c = 'b';
      // crest benches (foot crossings that see both foreslopes) and goat paths
      for (const w0 of BENCH_W) if (Math.abs(w - w0) <= 3 && as <= 1) c = 'n';
      for (const w0 of GOAT_W) if (Math.abs(w - w0) <= 1 && as <= 1) c = 'b';
      G.g[y][x] = c;
      G.e[y][x] = e;
    }
  }
  G.symmetrise();

  // roads: the centre road on the diagonal, the two notch tracks (each enters its notch straight up the notch axis), the lateral
  // road. They are cosmetic but for the gaps they cut through the risers.
  G.line(20, 20, 47, 47, 'r');
  G.line(23, 19, 57, 17, 'r');
  G.line(57, 17, 67, 27, 'r');
  G.line(19, 23, 17, 57, 'r');
  G.line(17, 57, 27, 67, 'r');
  G.line(8, LATERAL_SUM - 8, LATERAL_SUM - 9, 9, 'r');
  G.roadGaps();

  // the saddle village: four yards (two a side), crest rock between the halves
  const yard = (x0, y0, house) => {
    wallRun(G, x0, y0, 6, true);
    wallRun(G, x0 + 5, y0 + 1, 5, false);
    G.set(x0 + 1, y0 + 2, 's');
    G.set(x0 + 2, y0 + 2, 's');
    if (house) {
      for (const [dx, dy] of [[1, 4], [2, 4], [1, 5], [2, 5]]) G.set(x0 + dx, y0 + dy, 'h');
    } else {
      G.set(x0 + 2, y0 + 4, 'p');
      G.set(x0 + 2, y0 + 5, 'p');
    }
  };
  for (const [x0, y0, house] of SADDLE_YARDS) yard(x0, y0, house);
  for (const [x, y] of COURT_SHEDS) G.set(x, y, 's');
  // home hamlets on the away-door track (seat 0's guards the SW notch)
  const hamlet = (x0, y0, house) => {
    wallRun(G, x0, y0, 5, true);
    wallRun(G, x0, y0 + 1, 4, false);
    // GH-1817: no shed inside the hamlet yard (each shed is a clone drawn with its own calls; the house or pump house stays)
    if (house) {
      for (const [dx, dy] of [[2, 3], [3, 3], [2, 4], [3, 4]]) G.set(x0 + dx, y0 + dy, 'h');
    } else {
      G.set(x0 + 3, y0 + 4, 'p');
      G.set(x0 + 2, y0 + 4, 'p');
    }
  };
  for (const [x0, y0, house] of HAMLETS) hamlet(x0, y0, house);
  // field walls on the terrace treads near the home hamlet (short runs, infantry cover off the tracks)
  for (const [x0, y0] of FIELD_WALLS) wallRun(G, x0, y0, 5, true);

  const before = G.g.map((r) => r.join(''));
  const kerb = kerbTiles(G.g, [20, 20]);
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
export function wallPockets(rows, seat = [20, 20]) {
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
/** [name, tile, twin's name]. */
const MARKER_PAIRS = [
  ['versus_0', [20, 20], 'versus_1'],
  ['notch_0', [67, 27], 'notch_1'],
];
/** [name, rect, twin's name]; a null twin is its own twin. */
const ZONE_PAIRS = [
  ['saddle', [44, 44, 8, 8], null],
  ['town', [34, 34, 28, 28], null],
  ['notch_0', [64, 24, 8, 8], 'notch_1'],
  ['shoulder_0', [65, 14, 6, 6], 'shoulder_1'],
  ['bench_a_0', [56, 34, 6, 6], 'bench_a_1'],
  ['bench_b_0', [76, 14, 6, 6], 'bench_b_1'],
  ['farm_0', [13, 29, 18, 9], 'farm_1'],
];

function markerTable() {
  // `centre` and `saddle_gate` stand alone on the seam (tile 47 has no twin on a 96-wide map): the one cut plug is a box round it
  const markers = { centre: [47, 47], saddle_gate: [47, 47] };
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

/** Income a minute: 300 in all, eleven zones, the saddle the prize. The `town` zone pays nothing (it is the gate's). */
export const RATES = {
  saddle: 80,
  notch_0: 40, notch_1: 40,
  shoulder_0: 20, shoulder_1: 20,
  bench_a_0: 15, bench_a_1: 15,
  bench_b_0: 15, bench_b_1: 15,
  farm_0: 20, farm_1: 20,
};

export function build() {
  const { t, el } = tileMap();
  const map = {
    id: ID,
    name: NAME,
    width: N,
    height: N,
    terrain: 'highland',
    grove: GROVE,
    // GH-3389: the land of the limestone hills. `level_rock`: its rock bands lie along the crest's contours, level with the ground beside them.
    land: { cliffs: 'blocks', outline: 'strong', plants: 'clumps', ground: 'calm', trees: 'olive', level_rock: 'stands' },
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
      friendly: { camp: { at: [14, 14], size: [2, 2], exit: [16, 16] } },
      hostile: { camp: { at: mirrorRect([14, 14, 2, 2]).slice(0, 2), size: [2, 2], exit: mirror([16, 16]) } },
    },
    income_zones: Object.entries(RATES).map(([zone, rate_per_min]) => ({ zone, rate_per_min })),
  };
  return { map, versus };
}

/** What the generator writes, as [path, text] pairs: the two data files, or, under a scratch `dir`, `map.json` and `versus.json` there. */
export function outputs(dir) {
  const { map, versus } = build();
  if (dir === undefined) return [[MAP_PATH, serialise(map)], [VERSUS_PATH, serialise(versus)]];
  return [[join(dir, 'map.json'), serialise(map)], [join(dir, 'versus.json'), serialise(versus)]];
}

if (isMain(import.meta.url, process.argv[1])) {
  const { map } = build();
  if (process.argv.includes('--print')) {
    console.log('   ' + [...Array(N).keys()].map((i) => String(Math.floor(i / 10) % 10)).join(''));
    console.log('   ' + [...Array(N).keys()].map((i) => String(i % 10)).join(''));
    for (let y = 0; y < N; y++) console.log(String(y).padStart(2, '0'), map.rows[y]);
  } else if (process.argv.includes('--print-elev')) {
    for (let y = 0; y < N; y++) console.log(String(y).padStart(2, '0'), map.elevation[y]);
  } else {
    runCli(process.argv, outputs(), 'tools/maps/long_crest/build.mjs');
  }
}
