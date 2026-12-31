// Qarn Hadid II, "The Shoulder and the Notch", redrawn at 124x124 (GH-3348).
//
//   node tools/maps/qarn_hadid_2/build.mjs          writes data/maps/qarn_hadid_2.json
//   node tools/maps/qarn_hadid_2/build.mjs --check  writes nothing, exits 1 if the file differs from what this builds
//   node tools/maps/qarn_hadid_2/build.mjs --print  draws the map (--print-elev: its relief)
//
// A REDRAW, NOT A STRETCH. 124 is 2.58 times 48, so no tile of the 48x48 map maps onto a whole number of tiles here. What
// this file does instead is the ruling of 30 Dec 2026: keep the mission 5 to 7 minutes and the fight
// about today's size, and spend the new ground on the flank, the depth and the vehicles.
//
//   - THE FIGHT KEEPS ITS DISTANCES. The shoulder (the switchback, its gate, the road up from the start line and the cover
//     beside it) is drawn from the same sketch as the 48x48 map, moved by SHIFT (+21, +50). A vehicle still climbs it in 38
//     tiles from the start, and the first drive takes as long: a Lavi 40 s, a Namer 32 s, an Eitan 24 s and a rifle squad 47 s
//     from where the mission puts them to the gate, on this map and on the 48x48 one. The three legs, the two ribs and their levels are the map's
//     identity and are not re-proportioned.
//   - THE FLANK IS REAL. The notch is 51 tiles east of the shoulder gate (20 before). A man who finds the shoulder shut walks
//     99 tiles to the north junction by the notch (40 before). A rock spur north of the wall stands between the two gate
//     fields, so the lateral road goes round its tip and neither gate sees the other's field.
//   - DEPTH. North of the wall there are 62 rows (12 before): the gate fields at level 1, a middle terrace at 2 and the
//     village plateau at 3, so what comes down from the village crosses about forty rows in view of the gates.
//   - ROOM FOR VEHICLES. The south plain is 46 rows by 124 columns. The track from the start to the notch mouth is 43 tiles,
//     past the hollow and under the boulder bench. Outside the fight's own ground, knoll and scree clumps stand on a
//     nine-tile grid (a bound is about eight tiles), so a vehicle has cover to move between.
//
//   - A REASON TO LEAVE THE SHOULDER. North: the battery falls back onto a terrace from which it still reaches the shoulder, past
//     two low rises to wait behind. South: a second track to the notch runs behind a swell the hollow cannot see over. The outer
//     rows are scenery.
//   - TREES IN GROVES. The olives stand in groves by the town, the roads and the edges, with open ground between (`GROVES`).
//   - NO MORE CUT ROCK THAN THE 48x48 MAPS MAY HAVE: under 60,000 triangles (`land-hills.test.ts`, `land-round.test.ts`).
//
// The symbols are the 48x48 map's own (. 1 2 ^ b d n r and the buildings a h s w) and the olive grove, o. The village has 19 buildings (8 before); the
// mission adds 4. The rock is written by hand, in steps of changing length and never one tile thick: the limestone ground cuts
// it into blocks, and an even step draws as a staircase.
//
// Scatter is a function of the tile (`hash`), never of a random stream. Nothing here reads the old 48x48 file.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hash, runCli, serialise, sortedByKey } from '../lib/common.mjs';
import { isMain } from '../../is-main.mjs';

export { serialise };

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');

export const ID = 'qarn_hadid_2';
export const NAME = 'Qarn Hadid \u2014 The Shoulder and the Notch';
export const SIZE = 124;
export const MAP_PATH = join(ROOT, 'data', 'maps', `${ID}.json`);

const N = SIZE;

/** The limestone ground, the same five lines as the other six hill maps (GH-3389), and the trees by the groves: this map is 6.7 times theirs. */
export const LAND = { cliffs: 'blocks', outline: 'strong', plants: 'clumps', ground: 'calm', trees: 'olive', tree_groups: 'by_groves' };

/** What the shoulder's ground moved by, from the 48x48 map: the mission's positions around the shoulder move by the same. */
export const SHIFT = [21, 50];
/** The wall: sixteen rows of rock the whole width, as before. */
export const WALL = { top: 62, bottom: 77 };
/** The wall's top, four levels over the plains, and what stands out of its faces with it. */
export const WALL_LEVEL = 5;
/** The tables on that top, two levels higher: [first column, first row, [first column from there, tiles] by row]. Written by hand, each
 *  outline turning every few tiles. A level that changes along a whole row is drawn as a straight line ruled across the rock, and a step
 *  of ONE level inside the rock is what the renderer leaves uncut when a map has more rock edge than it can afford (`cliffSpare`). */
export const TABLE_LEVEL = 7;
export const TABLES = [
  [18, 66, [[7, 5], [3, 9], [0, 12], [1, 11], [4, 8], [7, 4], [9, 2]]], // these two hold the switchback's legs: no road stands over its rock
  [44, 64, [[3, 5], [0, 10], [0, 13], [0, 11], [0, 7]]],
  [68, 64, [[11, 6], [6, 11], [2, 15], [0, 17], [3, 14], [5, 12], [10, 7]]], // and these two the notch's: each stands on its edge
  [88, 65, [[0, 5], [0, 10], [0, 14], [0, 16], [0, 13], [0, 9], [0, 4]]],
];
/** The notch: a straight cutting three tiles wide at plain level, with a two-row ditch that stops wheels. */
export const NOTCH = { x0: 85, x1: 87, road: 86, ditch: [69, 70] };
/** The spur north of the wall, between the two gate fields. */
export const SPUR = { x0: 60, x1: 65, top: 50, bottom: 61 };
/** Its shape, [first column, last column] by row: broad at the wall, bent to the east at its tip. */
export const SPUR_ROWS = [[62, 64], [61, 65], [61, 65], [61, 65], [60, 64], [60, 64], [60, 64], [60, 65], [60, 65], [60, 65], [60, 65], [60, 65]];
/** The boulder bench at the wall's foot, west of the notch mouth, and the hollow below it. */
export const BENCH = { x0: 70, x1: 83, y0: 78, y1: 81, level: 3 };
export const HOLLOW = { x: 72, y: 92, floor: 4, rim: 7 };

/** The switchback, x 30..43 and rows 62..77: the gate cutting, three legs and the two ribs between them. */
export const SHOULDER_AT = [30, 62];
export const SHOULDER_TILES = [
  '^^^^.r..^^^^^^',
  '^^^^.r..^^^^^^',
  '^^^^.r..^^^^^^',
  '^^^^.r........',
  '^^^^.rrrrrrrr.',
  '^^^^........r.',
  '^^^^^^^^^^^.r.',
  '^^^^^^^^^^^.r.',
  '............r.',
  '.rrrrrrrrrrrr.',
  '.r............',
  '.r.^^^^^^^^^^^',
  '.r.^^^^^^^^^^^',
  '.r............',
  '.rrrrrrrrrrrr.',
  '............r.',
];
export const SHOULDER_LEVELS = [
  '33335555444333',
  '44446666555444',
  '55556666666555',
  '66666666666666',
  '66666666666666',
  '77776666666666',
  '77777778888555',
  '77777778888444',
  '44444444444444',
  '44444444444444',
  '44444444444444',
  '44477778888777',
  '22266667777666',
  '22222222222222',
  '22222222222222',
  '22222222222222',
];

/** The knolls and the boulders west of the start line, x 21..29 and rows 80..91, with the knolls on a level-2 step. */
export const WEST_COVER_AT = [21, 80];
export const WEST_COVER = [
  '.nn.nn...',
  '.nnnnn...',
  '.nnn.n...',
  '.nnnnn...',
  '.nn.n....',
  '.n..nn...',
  '......b..',
  '..bb.b...',
  '..bbbb.b.',
  '..b.bbbb.',
  '..bb.b1..',
  '...bb.bb.',
];
/** The few cover tiles on the start line itself: [x, y, symbol]. */
export const START_COVER = [
  [48, 80, '2'], [49, 80, '2'], [32, 82, '2'], [33, 82, '2'], [33, 83, '2'], [36, 86, '2'], [37, 86, '2'], [37, 87, '2'],
  [52, 90, '2'], [53, 90, '2'], [51, 84, '1'], [39, 88, '1'],
];

/** How far the rock stands out from the wall, as runs of [tiles, rows], west to east. Written by hand, with steps of changing length:
 *  an even step is drawn as a staircase. Each list covers the 124 columns and is 0 at the shoulder's cutting and at the notch. */
export const FACE_NORTH = [
  [3, 1], [2, 2], [6, 3], [3, 2], [2, 1], [5, 0], [4, 1], [3, 0], [22, 0], [5, 1], [5, 0], [6, 0], [4, 1], [7, 0], [3, 1], [4, 0],
  [2, 0], [5, 0], [2, 1], [3, 2], [5, 3], [2, 2], [3, 1], [2, 0], [2, 1], [2, 2], [6, 4], [3, 3], [3, 1],
];
export const FACE_SOUTH = [
  [3, 0], [2, 1], [6, 3], [3, 2], [7, 1], [3, 0], [3, 0], [18, 0], [4, 1], [3, 2], [6, 3], [4, 2], [4, 1], [18, 0], [7, 0],
  [3, 1], [4, 2], [3, 1], [5, 0], [3, 1], [2, 2], [6, 4], [3, 3], [4, 1],
];
/** The horn: a rock knoll in the notch's field, [first column, tiles] by row, from HORN_AT. */
export const HORN_AT = [99, 36];
export const HORN = [[3, 3], [1, 7], [0, 9], [0, 9], [1, 7], [3, 4]];

/** The village on the plateau: [x, y, w, h, symbol]. Two blocks of one symbol never touch (the loader would join them). */
export const VILLAGE = [
  [48, 9, 3, 2, 'h'], [53, 10, 2, 2, 'h'], [47, 17, 2, 2, 'h'], [51, 16, 3, 2, 'h'], [49, 21, 2, 2, 'h'],
  [61, 10, 3, 2, 'h'], [66, 9, 2, 2, 'h'], [71, 10, 2, 3, 'h'], [61, 17, 2, 2, 'h'], [65, 16, 3, 2, 'h'], [62, 21, 3, 2, 'h'],
  [52, 4, 3, 2, 'a'], [61, 5, 3, 2, 'a'],
  [46, 4, 3, 2, 'w'], [70, 17, 3, 2, 'w'],
  [70, 6, 2, 2, 's'], [55, 20, 2, 2, 's'], [68, 21, 2, 2, 's'], [74, 20, 2, 2, 's'],
];

/** The olive groves: [centre x, centre y, half width, half height]. Round the town, by the roads and in the low ground, with open ground
 *  between them; `inGrove` breaks each outline. Olives are cover, so none stands on the fight's own ground (`KEPT_CLEAR`). */
export const GROVES = [
  [36, 10, 6, 5], [85, 11, 6, 6], [66, 29, 6, 3], [44, 28, 7, 3], // round the town
  [73, 48, 4, 5], [25, 54, 6, 4], [100, 55, 5, 3], // by the lateral road and the village road
  [36, 112, 7, 4], [53, 113, 6, 3], [105, 98, 5, 6], [78, 113, 8, 3], // by the south road and the southern track
  [9, 24, 6, 5], [111, 21, 7, 5], [10, 100, 6, 5],
];
const inGrove = (x, y) => GROVES.some(([cx, cy, w, h]) => ((x - cx) / w) ** 2 + ((y - cy) / h) ** 2 < 0.7 + (hash(x >> 1, y >> 1, 21) % 100) / 180);

/** Ground the scatter and the clumps keep off: the fight's own ground, which stays as it was, and the village. [x, y, w, h] */
export const KEPT_CLEAR = [
  [28, 54, 23, 8], // the field north of the shoulder gate
  [21, 78, 36, 22], // the start line and the road up
  [82, 56, 9, 6], // the notch's north mouth
  [64, 78, 22, 23], // the bench and the hollow
  [44, 2, 35, 23], // the village
  [59, 100, 35, 5], // the swell: open ground to drive over
  [90, 87, 4, 17],
];

export const MARKERS = {
  kdf_start: [45, 92],
  south_plain: [45, 83],
  shoulder_gate: [35, 65],
  saddle_gate: [86, 72],
  north_junction: [45, 58],
  north_terrace: [44, 50],
  village_square: [60, 15],
  hollow_floor: [72, 92],
  civ_refuge: [31, 94],
  wounded_evac: [44, 95],
};
export const ZONES = {
  // the gate cutting, the top leg and the notch's north end, as before: x 34..88, rows 62..67
  the_gates: [34, 62, 55, 6],
  hollow: [65, 85, 15, 15],
  south_staging: [37, 86, 17, 10],
};

/** An integer triangle wave in -amp..amp with the given period: the step lines wander without a sine. */
const tri = (x, period, amp) => {
  const k = ((x % period) + period) % period;
  const up = k * 2 < period ? k : period - k;
  return Math.round((up * 4 * amp) / period) - amp;
};
/** The row where the village plateau (3) steps down to the middle terrace (2), and that to the gate fields (1). */
export const plateauEdge = (x) => 29 + tri(x, 22, 2);
export const terraceEdge = (x) => 45 + tri(x + 7, 30, 3) + Math.max(0, 7 - Math.floor(Math.abs(x - TERRACE_LOBE) / 2));
/** The terrace reaches south here, to about twelve rows from the wall: the battery's second place, from which it still reaches the shoulder. */
export const TERRACE_LOBE = 44;
/** The row where the south plain steps up to the rear rise (2). */
export const rearEdge = (x) => 106 + tri(x + 4, 26, 2);

/** Low rises beside the village road, for vehicles to wait behind: [x, y, half width, half height]. Two levels over their ground. */
export const RISES = [[51, 36, 4, 3], [65, 39, 4, 3]];
/** The southern track: south from the start line, east behind the swell, north to the notch's mouth from behind the hollow. */
export const LOOP = [[45, 105], [97, 105], [97, 84], [86, 84]];
/** The swell between the hollow and that track, two levels over the plain: [x0, y0, x1, y1], its crest; one level lower all round it. */
export const SWELL = [[60, 101, 92, 102], [91, 88, 92, 102]];

const inRect = (x, y, [rx, ry, rw, rh]) => x >= rx && x < rx + rw && y >= ry && y < ry + rh;
/** The hollow's shape: an octagon ring, 0 at the centre. */
const ring = (dx, dy) => Math.max(Math.abs(dx), Math.abs(dy), Math.ceil(((Math.abs(dx) + Math.abs(dy)) * 2) / 3));

export function tileMap() {
  const t = Array.from({ length: N }, () => Array(N).fill('.'));
  const el = Array.from({ length: N }, () => Array(N).fill(1));
  const put = (x, y, c, level) => {
    if (x < 0 || y < 0 || x >= N || y >= N) return;
    t[y][x] = c;
    if (level !== undefined) el[y][x] = level;
  };

  // --- 1. the steps of the open ground --------------------------------------------------------------------------------
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      if (y < WALL.top) el[y][x] = y < plateauEdge(x) ? 3 : y < terraceEdge(x) ? 2 : 1;
      else if (y > WALL.bottom) el[y][x] = y >= rearEdge(x) ? 2 : 1;
    }
  }
  // the foot of each face, as before: a broken first step
  for (let x = 0; x < N; x++) {
    if (x % 3 !== 0) el[WALL.top - 1][x] = 2;
    if (x % 2 === 1 && !(x >= 41 && x <= 43) && !(x >= NOTCH.x0 - 1 && x <= NOTCH.x1 + 1)) el[WALL.bottom + 1][x] = 2;
  }

  // --- 2. rock: the horn, the wall, what stands out of its faces, and the spur --------------------------------------------
  // the horn, with scree round it
  for (let dy = -2; dy < HORN.length + 2; dy++) {
    for (let dx = -2; dx < 12; dx++) {
      const near = Math.max(0, Math.min(HORN.length - 1, dy));
      const [a, n] = HORN[near];
      const x = HORN_AT[0] + dx;
      const y = HORN_AT[1] + dy;
      if (dy === near && dx >= a && dx < a + n) put(x, y, '^', dx > a && dx < a + n - 1 && dy > 0 && dy < HORN.length - 1 ? 5 : 4);
      else if (dx >= a - 2 && dx < a + n + 2 && hash(x, y, 5) % 100 < 60) put(x, y, 'b');
    }
  }
  for (let y = WALL.top; y <= WALL.bottom; y++) {
    for (let x = 0; x < N; x++) put(x, y, '^', WALL_LEVEL);
  }
  for (const [face, from, dir] of [[FACE_NORTH, WALL.top, -1], [FACE_SOUTH, WALL.bottom, 1]]) {
    let x = 0;
    for (const [tiles, rows] of face) for (let i = 0; i < tiles; i++, x++) for (let j = 1; j <= rows; j++) put(x, from + dir * j, '^', WALL_LEVEL);
    if (x !== N) throw new Error(`a face of the wall covers ${x} columns, not ${N}`);
  }
  for (const [x0, y0, rows] of TABLES) rows.forEach(([dx, n], j) => { for (let i = 0; i < n; i++) put(x0 + dx + i, y0 + j, '^', TABLE_LEVEL); });
  SPUR_ROWS.forEach(([a, b], j) => {
    for (let x = a; x <= b; x++) put(x, SPUR.top + j, '^', j >= 6 ? 5 : j >= 2 ? 4 : 3);
  });

  // --- 3. the shoulder and the notch ---------------------------------------------------------------------------------------
  SHOULDER_TILES.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) put(SHOULDER_AT[0] + i, SHOULDER_AT[1] + j, row[i], Number(SHOULDER_LEVELS[j][i]));
  });
  for (let y = WALL.top; y <= WALL.bottom; y++) {
    for (let x = NOTCH.x0; x <= NOTCH.x1; x++) put(x, y, NOTCH.ditch.includes(y) ? 'd' : x === NOTCH.road ? 'r' : '.', 1);
  }

  // --- 4. south of the wall: the bench, the hollow, the cover on the start line -----------------------------------------
  for (let y = BENCH.y0; y <= BENCH.y1; y++) for (let x = BENCH.x0; x <= BENCH.x1; x++) put(x, y, 'b', BENCH.level);
  for (let dy = -HOLLOW.rim; dy <= HOLLOW.rim; dy++) {
    for (let dx = -HOLLOW.rim; dx <= HOLLOW.rim; dx++) {
      const d = ring(dx, dy);
      if (d > HOLLOW.rim) continue;
      const gate = Math.abs(dx) <= 1; // open to the north and to the south
      put(HOLLOW.x + dx, HOLLOW.y + dy, d > HOLLOW.floor && !gate ? 'n' : '.', d <= HOLLOW.floor ? 0 : d - HOLLOW.floor);
    }
  }
  const raise = (x, y, by) => {
    if (t[y][x] === '.') el[y][x] = Math.max(el[y][x], by);
  };
  for (const [cx, cy, w, h] of RISES) {
    const base = el[cy][cx];
    for (let dy = -h; dy <= h; dy++)
      for (let dx = -w; dx <= w; dx++) {
        const corner = Math.abs(dx) === w && Math.abs(dy) === h;
        if (!corner) raise(cx + dx, cy + dy, base + (Math.abs(dx) < w - 1 && Math.abs(dy) < h ? 2 : 1));
      }
  }
  for (const [x0, y0, x1, y1] of SWELL)
    for (let y = y0 - 1; y <= y1 + 1; y++) for (let x = x0 - 1; x <= x1 + 1; x++) raise(x, y, x >= x0 && x <= x1 && y >= y0 && y <= y1 ? 3 : 2);
  WEST_COVER.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) {
      if (row[i] === '.') continue;
      put(WEST_COVER_AT[0] + i, WEST_COVER_AT[1] + j, row[i], row[i] === 'n' ? 2 : undefined);
    }
  });
  for (const [x, y, c] of START_COVER) put(x, y, c);

  // --- 5. scree: the west field north of the wall (foot only), in two-tile blocks so it reads as a field ----------------
  for (let y = 34; y <= 50; y++) {
    for (let x = 6; x <= 22; x++) if (t[y][x] === '.' && (hash(x >> 1, y >> 1, 7) >>> 9) % 100 < 42) put(x, y, 'b');
  }

  // --- 6. roads ---------------------------------------------------------------------------------------------------------------
  const road = (x, y) => {
    if (t[y][x] !== '^' && t[y][x] !== 'd') put(x, y, 'r');
  };
  const run = (x0, y0, x1, y1) => {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (let i = 0; i <= n; i++) road(x0 + Math.sign(x1 - x0) * i, y0 + Math.sign(y1 - y0) * i);
  };
  run(45, 123, 45, 83); // the road in from the south
  road(44, 82);
  road(43, 81);
  run(42, 80, 42, 78); // onto the low leg
  run(35, 61, 35, 59); // out of the gate cutting
  run(35, 59, 58, 59); // the lateral road, west half
  run(45, 58, 45, 53); // the branch to the north junction
  run(46, 52, 58, 40);
  run(58, 59, 58, 0); // the village road
  run(58, 48, 67, 48); // round the spur's tip
  run(67, 48, 67, 59);
  run(67, 59, 86, 59); // the lateral road, east half
  run(86, 59, 86, 61); // into the notch
  run(86, 78, 86, 83); // out of it
  run(85, 83, 46, 83); // the track from the notch mouth to the start line
  run(46, 14, 74, 14); // the village street
  LOOP.slice(1).forEach(([x, y], i) => run(LOOP[i][0], LOOP[i][1], x, y)); // the southern track

  // --- 7. the village ---------------------------------------------------------------------------------------------------------
  for (const [x, y, w, h, c] of VILLAGE) {
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        if (t[y + j][x + i] !== '.') throw new Error(`village block ${c} at (${x},${y}) stands on '${t[y + j][x + i]}' at (${x + i},${y + j})`);
        put(x + i, y + j, c);
      }
    }
  }

  // --- 8. cover outside the fight's own ground: clumps on a nine-tile grid, then single tiles of scrub -------------------
  const nearRoad = (x, y) => {
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (t[y + j]?.[x + i] === 'r') return true;
    return false;
  };
  const inWall = (y) => y >= WALL.top && y <= WALL.bottom; // the legs and the cuttings stay bare
  const free = (x, y) =>
    x > 0 && y > 0 && x < N - 1 && y < N - 1 && !inWall(y) && t[y][x] === '.' && !nearRoad(x, y) && !KEPT_CLEAR.some((r) => inRect(x, y, r));
  for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) if (inGrove(x, y) && free(x, y)) put(x, y, 'o');
  for (let cy = 0; cy * 9 < N; cy++) {
    for (let cx = 0; cx * 9 < N; cx++) {
      const h = hash(cx, cy, 11);
      if (h % 100 >= 55) continue;
      const x0 = cx * 9 + 1 + ((h >>> 8) % 5);
      const y0 = cy * 9 + 1 + ((h >>> 12) % 5);
      const w = 2 + ((h >>> 16) % 2);
      const kind = (h >>> 20) % 10;
      const c = kind < 5 ? 'n' : kind < 8 ? '2' : 'b';
      const tiles = [];
      for (let j = 0; j < 2; j++) for (let i = 0; i < w; i++) tiles.push([x0 + i, y0 + j]);
      if (tiles.every(([x, y]) => free(x, y))) for (const [x, y] of tiles) put(x, y, c);
    }
  }
  for (let y = 1; y < N - 1; y++) {
    for (let x = 1; x < N - 1; x++) {
      if (!free(x, y)) continue;
      const h = hash(x, y, 12) % 1000;
      if (h < 14) put(x, y, '1');
      else if (h < 20) put(x, y, '2');
    }
  }
  // the lip of each step, as a broken line of knolls: the terrace walls
  for (let x = 1; x < N - 1; x++) {
    for (const y of [plateauEdge(x), terraceEdge(x), rearEdge(x)]) if (x % 11 < 6 && free(x, y)) put(x, y, 'n');
  }

  return { t, el };
}

/** The first rock tile that belongs to no two-by-two block of rock: rock one tile thick is drawn as a thin cone, not as a cliff. */
export function thinRock(t) {
  const r = (x, y) => t[y]?.[x] === '^';
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++)
      if (r(x, y) && ![[0, 0], [-1, 0], [0, -1], [-1, -1]].some(([i, j]) => r(x + i, y + j) && r(x + i + 1, y + j) && r(x + i, y + j + 1) && r(x + i + 1, y + j + 1)))
        return [x, y];
  return null;
}

export function build() {
  const { t, el } = tileMap();
  const thin = thinRock(t);
  if (thin !== null) throw new Error(`rock one tile thick at (${thin})`);
  for (const [name, [x, y]] of Object.entries(MARKERS)) {
    if ('^d'.includes(t[y][x]) || 'ahsw'.includes(t[y][x])) throw new Error(`marker ${name} at (${x},${y}) stands on '${t[y][x]}'`);
  }
  return {
    id: ID,
    name: NAME,
    width: N,
    height: N,
    terrain: 'highland',
    land: LAND,
    markers: sortedByKey(MARKERS),
    zones: sortedByKey(ZONES),
    rows: t.map((r) => r.join('')),
    elevation: el.map((r) => r.join('')),
  };
}

/** What the generator writes, as [path, text] pairs: the data file, or `map.json` under a scratch `dir`. */
export function outputs(dir) {
  const map = build();
  return [[dir === undefined ? MAP_PATH : join(dir, 'map.json'), serialise(map)]];
}

if (isMain(import.meta.url, process.argv[1])) {
  const map = build();
  if (process.argv.includes('--print')) {
    console.log('    ' + [...Array(N).keys()].map((i) => String(Math.floor(i / 100))).join(''));
    console.log('    ' + [...Array(N).keys()].map((i) => String(Math.floor(i / 10) % 10)).join(''));
    console.log('    ' + [...Array(N).keys()].map((i) => String(i % 10)).join(''));
    for (let y = 0; y < N; y++) console.log(String(y).padStart(3, '0'), map.rows[y]);
  } else if (process.argv.includes('--print-elev')) {
    for (let y = 0; y < N; y++) console.log(String(y).padStart(3, '0'), map.elevation[y]);
  } else {
    runCli(process.argv, outputs(), 'tools/maps/qarn_hadid_2/build.mjs');
  }
}
