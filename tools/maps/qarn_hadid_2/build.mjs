// Qarn Hadid II, "The Shoulder and the Notch", redrawn at 124x124 (GH-3348, the pilot of the bigger-maps plan).
//
//   node tools/maps/qarn_hadid_2/build.mjs          writes data/maps/qarn_hadid_2.json
//   node tools/maps/qarn_hadid_2/build.mjs --check  writes nothing, exits 1 if the file differs from what this builds
//   node tools/maps/qarn_hadid_2/build.mjs --print  draws the map (--print-elev: its relief)
//
// A REDRAW, NOT A STRETCH. 124 is 2.58 times 48, so no tile of the 48x48 map maps onto a whole number of tiles here. What
// this file does instead is the manager's ruling of 30 Dec 2026 for the pilot: keep the mission 5 to 7 minutes and the fight
// about today's size, and spend the new ground on the flank, the depth and the vehicles.
//
//   - THE FIGHT KEEPS ITS DISTANCES. The shoulder (the switchback, its gate, the road up from the start line and the cover
//     beside it) is drawn from the same sketch as the 48x48 map, moved by SHIFT (+21, +50). A vehicle still climbs it in 38
//     tiles from the start. The three legs, the two ribs and their levels are the map's identity and are not re-proportioned.
//   - THE FLANK IS REAL. The notch is 51 tiles east of the shoulder gate (20 before). A man who finds the shoulder shut walks
//     103 tiles to the north junction by the notch (40 before). A rock spur north of the wall stands between the two gate
//     fields, so the lateral road goes round its tip and neither gate sees the other's field.
//   - DEPTH. North of the wall there are 62 rows (12 before): the gate fields at level 1, a middle terrace at 2 and the
//     village plateau at 3, so what comes down from the village crosses about forty rows in view of the gates.
//   - ROOM FOR VEHICLES. The south plain is 46 rows by 124 columns. The track from the start to the notch mouth is 41 tiles,
//     past the hollow and under the boulder bench. Outside the fight's own ground, knoll and scree clumps stand on a
//     nine-tile grid (a bound is about eight tiles), so a vehicle has cover to move between.
//
// The symbols are the 48x48 map's own (. 1 2 ^ b d n r and the buildings a h s w), on purpose: the frame-time reading of the
// pilot then measures the SIZE, not a new kind of content. The village has 19 buildings (8 before); the mission adds 4.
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

/** What the shoulder's ground moved by, from the 48x48 map: the mission's positions around the shoulder move by the same. */
export const SHIFT = [21, 50];
/** The wall: sixteen rows of rock the whole width, as before. */
export const WALL = { top: 62, bottom: 77 };
/** The wall's level by row, north face to south face; every other block of four columns stands one higher. */
export const WALL_LEVELS = [3, 4, 5, 6, 6, 7, 7, 7, 7, 7, 7, 7, 6, 5, 4, 3];
/** The notch: a straight cutting three tiles wide at plain level, with a two-row ditch that stops wheels. */
export const NOTCH = { x0: 85, x1: 87, road: 86, ditch: [69, 70] };
/** The spur north of the wall, between the two gate fields. */
export const SPUR = { x0: 60, x1: 65, top: 50, bottom: 61 };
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

/** Rock the wall throws out: [x0, x1, rows]. South buttresses reach down from row 78, north ones up from row 61. */
export const BUTTRESS_SOUTH = [[3, 8, 3], [13, 17, 2], [58, 62, 3], [92, 97, 3], [108, 114, 4], [119, 123, 2]];
export const BUTTRESS_NORTH = [[5, 10, 3], [16, 20, 2], [72, 76, 2], [96, 101, 3], [111, 116, 4]];

/** The village on the plateau: [x, y, w, h, symbol]. Two blocks of one symbol never touch (the loader would join them). */
export const VILLAGE = [
  [48, 9, 3, 2, 'h'], [53, 10, 2, 2, 'h'], [47, 17, 2, 2, 'h'], [51, 16, 3, 2, 'h'], [49, 21, 2, 2, 'h'],
  [61, 10, 3, 2, 'h'], [66, 9, 2, 2, 'h'], [71, 10, 2, 3, 'h'], [61, 17, 2, 2, 'h'], [65, 16, 3, 2, 'h'], [62, 21, 3, 2, 'h'],
  [52, 4, 3, 2, 'a'], [61, 5, 3, 2, 'a'],
  [46, 4, 3, 2, 'w'], [70, 17, 3, 2, 'w'],
  [70, 6, 2, 2, 's'], [55, 20, 2, 2, 's'], [68, 21, 2, 2, 's'], [74, 20, 2, 2, 's'],
];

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

  // --- 2. rock: the corners, the horn, the wall, its buttresses and the spur --------------------------------------------
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const nw = x * 3 + y * 2;
      const ne = (N - 1 - x) * 3 + y * 2;
      const sw = x * 3 + (N - 1 - y) * 2;
      const se = (N - 1 - x) * 2 + (N - 1 - y) * 3;
      if (nw <= 30) put(x, y, '^', nw <= 14 ? 5 : 4);
      else if (ne <= 44) put(x, y, '^', ne <= 20 ? 5 : 4);
      else if (sw <= 36) put(x, y, '^', sw <= 16 ? 4 : 3);
      else if (se <= 30) put(x, y, '^', se <= 12 ? 4 : 3);
    }
  }
  // the horn: a rock knoll in the notch's field, with scree round it
  for (let dy = -5; dy <= 5; dy++) {
    for (let dx = -5; dx <= 5; dx++) {
      const d = ring(dx, dy);
      if (d <= 3) put(103 + dx, 40 + dy, '^', d <= 1 ? 5 : 4);
      else if (d <= 5 && hash(103 + dx, 40 + dy, 5) % 100 < 60) put(103 + dx, 40 + dy, 'b');
    }
  }
  for (let y = WALL.top; y <= WALL.bottom; y++) {
    for (let x = 0; x < N; x++) put(x, y, '^', Math.min(8, WALL_LEVELS[y - WALL.top] + ((x >> 2) & 1)));
  }
  for (const [x0, x1, rows] of BUTTRESS_SOUTH) {
    for (let j = 1; j <= rows; j++) for (let x = x0 + (j === rows ? 1 : 0); x <= x1 - (j === rows ? 1 : 0); x++) put(x, WALL.bottom + j, '^', 3);
  }
  for (const [x0, x1, rows] of BUTTRESS_NORTH) {
    for (let j = 1; j <= rows; j++) for (let x = x0 + (j === rows ? 1 : 0); x <= x1 - (j === rows ? 1 : 0); x++) put(x, WALL.top - j, '^', 3);
  }
  for (let y = SPUR.top; y <= SPUR.bottom; y++) {
    const tip = y < SPUR.top + 2;
    for (let x = SPUR.x0 + (tip ? 1 : 0); x <= SPUR.x1 - (tip ? 1 : 0); x++) put(x, y, '^', y >= 56 ? 5 : y >= 52 ? 4 : 3);
  }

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

export function build() {
  const { t, el } = tileMap();
  for (const [name, [x, y]] of Object.entries(MARKERS)) {
    if ('^d'.includes(t[y][x]) || 'ahsw'.includes(t[y][x])) throw new Error(`marker ${name} at (${x},${y}) stands on '${t[y][x]}'`);
  }
  return {
    id: ID,
    name: NAME,
    width: N,
    height: N,
    terrain: 'highland',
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
