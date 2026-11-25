// Scratch mocks for the GH-1791 M1 design notes. NOT a build script: a rough raster of each note's plan, so the
// notes can quote parseMap structure counts, cover share, VERSUS_CAPS readings and triangle bills.
import { writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const N = 96;
// Output: DENSE96_OUT, else <os tmpdir>/dense96-out. Never inside the repo.
const OUT = process.env.DENSE96_OUT ?? join(tmpdir(), 'dense96-out');
mkdirSync(OUT, { recursive: true });

const hash = (x: number, y: number, salt: number) => {
  let h = (x * 374761393 + y * 668265263 + salt * 982451653) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

class Grid {
  g: string[][] = Array.from({ length: N }, () => Array(N).fill('.'));
  e: number[][] = Array.from({ length: N }, () => Array(N).fill(0));
  markers: Record<string, [number, number]> = {};
  zones: Record<string, [number, number, number, number]> = {};
  constructor(public d2 = false) {}
  imgs(x: number, y: number): [number, number][] {
    const out: [number, number][] = [[x, y], [N - 1 - x, N - 1 - y]];
    if (this.d2) out.push([y, x], [N - 1 - y, N - 1 - x]);
    return out;
  }
  set(x: number, y: number, c: string) { for (const [a, b] of this.imgs(x, y)) if (a >= 0 && b >= 0 && a < N && b < N) this.g[b][a] = c; }
  setE(x: number, y: number, v: number) { for (const [a, b] of this.imgs(x, y)) if (a >= 0 && b >= 0 && a < N && b < N) this.e[b][a] = v; }
  get(x: number, y: number) { return this.g[y][x]; }
  symmetrise() {
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      let best = y * N + x;
      for (const [a, b] of this.imgs(x, y)) best = Math.min(best, b * N + a);
      const bx = best % N, by = (best - bx) / N;
      this.g[y][x] = this.g[by][bx]; this.e[y][x] = this.e[by][bx];
    }
  }
  rect(x0: number, y0: number, w: number, h: number, c: string) { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) this.set(x, y, c); }
  line(x0: number, y0: number, x1: number, y1: number, c: string, keep = '^') {
    // 8-connected Bresenham, one tile thick
    let dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1, err = dx + dy;
    for (;;) {
      if (!keep.includes(this.get(x0, y0))) this.set(x0, y0, c);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }
  // clear vehicle blockers within 1 tile of every road tile (a gap a vehicle can turn through)
  roadGaps() { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (this.g[y][x] === 'r') for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const a = x + dx, b = y + dy; if (a >= 0 && b >= 0 && a < N && b < N && (this.g[b][a] === 'b')) this.g[b][a] = '.'; } }
  marker(n: string, x: number, y: number, twin?: string) { this.markers[n] = [x, y]; if (twin) this.markers[twin] = [N - 1 - x, N - 1 - y]; }
  zone(n: string, x: number, y: number, w: number, h: number, twin?: string) { this.zones[n] = [x, y, w, h]; if (twin) this.zones[twin] = [N - x - w, N - y - h, w, h]; }
  json(id: string, name: string, terrain: string, extra: Record<string, unknown> = {}) {
    return { id, name, width: N, height: N, terrain, ...extra, markers: this.markers, zones: this.zones, rows: this.g.map((r) => r.join('')), elevation: this.e.map((r) => r.join('')) };
  }
}

// a yard: an L of wall on two named sides, buildings stamped by the caller
function wallRun(G: Grid, x0: number, y0: number, len: number, horiz: boolean) { for (let i = 0; i < len; i++) G.set(horiz ? x0 + i : x0, horiz ? y0 : y0 + i, '='); }

// ------------------------------------------------------------------------------------------------ A: the long crest
function buildA() {
  const G = new Grid(false);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let s = x + y - 95, w = x - y;
    if (s > 0 || (s === 0 && w > 0)) { s = -s; w = -w; } // canonical: seat 0's half
    const as = -s;
    let e = as >= 32 ? 1 : as >= 26 ? 2 : as >= 20 ? 3 : as >= 14 ? 4 : 5;
    let c = '.';
    const tread = as >= 14 && as < 32;
    if (as === 26 || as === 20 || as === 14) c = 'b';
    else if (tread && hash(x, y, 1) < 0.15) c = '1';
    else if (tread && hash(Math.floor(x / 3), Math.floor(y / 3), 2) < 0.12) c = 'o';
    else if (as >= 32 && hash(Math.floor(x / 2), Math.floor(y / 2), 3) < 0.07) c = '1';
    else if (as < 14 && hash(x, y, 4) < 0.14) c = '1';
    if (as <= 1) c = '^';
    // the saddle: level 4 under |w|<=18, as<20; the crest rock is open only for |w|<=6
    if (Math.abs(w) <= 18 && as < 20) { e = 4; if (c === 'b') c = '.'; }
    if (Math.abs(w) <= 6 && as <= 1) c = '.';
    if ((Math.abs(w) === 19 || Math.abs(w) === 20) && as < 14) c = '^';
    // notches at w = +-40: level 4, walls of rock at |w - wp| in {5,6}
    for (const wp of [40, -40]) {
      const d = Math.abs(w - wp);
      if (d <= 4 && as < 14) { e = 4; c = as <= 1 || hash(x, y, 5) > 0.1 ? '.' : '1'; }
      if (d <= 4 && as === 14) c = '.';
      if ((d === 5 || d === 6) && as < 14) c = '^';
    }
    // seat 0's shoulder beside its home notch (w = +40), on its own side only: crest-band ground at level 5 down to as 9,
    // knoll cover, ringed by scree (foot only, sight open); the notch wall on that side is scree, not rock
    if (w >= 45 && w <= 46 && as >= 2 && as < 14) c = 'b';
    if (w >= 47 && w <= 53 && as >= 2 && as <= 17) { e = 5; c = hash(x, y, 6) < 0.45 ? 'n' : '.'; }
    if ((w === 54 && as >= 2 && as <= 18) || (w >= 45 && w <= 54 && as === 18) || (w === 46 && as >= 14 && as <= 18)) c = 'b';
    if (w >= 45 && w <= 54 && as >= 14 && as <= 17 && !(w >= 47 && w <= 53)) c = 'b';
    // crest benches (foot crossings that see both foreslopes) and goat paths
    for (const w0 of [22, -22, 62, -62]) if (Math.abs(w - w0) <= 3 && as <= 1) c = 'n';
    for (const w0 of [82, -82]) if (Math.abs(w - w0) <= 1 && as <= 1) c = 'b';
    G.g[y][x] = c; G.e[y][x] = e;
  }
  G.symmetrise();
  // roads: the centre road on the diagonal, the two notch tracks (each enters its notch straight up the notch axis), the lateral road
  G.line(20, 20, 47, 47, 'r');
  G.line(23, 19, 57, 17, 'r'); G.line(57, 17, 67, 27, 'r');
  G.line(19, 23, 17, 57, 'r'); G.line(17, 57, 27, 67, 'r');
  G.line(8, 53, 52, 9, 'r');
  G.roadGaps();
  // the saddle village: four yards (two a side), crest rock between the halves
  const yard = (x0: number, y0: number, house: boolean) => {
    wallRun(G, x0, y0, 6, true); wallRun(G, x0 + 5, y0 + 1, 5, false);
    G.set(x0 + 1, y0 + 2, 's'); G.set(x0 + 2, y0 + 2, 's');
    if (house) { G.rect(x0 + 1, y0 + 4, 2, 2, 'h'); } else { G.set(x0 + 2, y0 + 4, 'p'); G.set(x0 + 2, y0 + 5, 'p'); }
  };
  yard(46, 36, true);
  yard(35, 45, false);
  // the court's sheds, outside the court, on its NW side so their hidden tiles fall away from it
  G.set(40, 40, 's'); G.set(41, 40, 's'); G.set(42, 38, 's'); G.set(42, 39, 's');
  // home hamlet on the away-notch track (seat 0's guards the SW notch)
  const hamlet = (x0: number, y0: number, house: boolean) => {
    wallRun(G, x0, y0, 5, true); wallRun(G, x0, y0 + 1, 4, false);
    G.set(x0 + 2, y0 + 2, 's'); G.set(x0 + 3, y0 + 2, 's');
    if (house) G.rect(x0 + 2, y0 + 3, 2, 2, 'h'); else { G.set(x0 + 3, y0 + 4, 'p'); G.set(x0 + 2, y0 + 4, 'p'); }
  };
  hamlet(14, 31, true);
  hamlet(25, 30, false);
  // field walls on the terrace treads near the home hamlet (short runs, infantry cover off the tracks)
  wallRun(G, 30, 40, 5, true); wallRun(G, 36, 30, 5, true);
  G.marker('versus_0', 20, 20, 'versus_1');
  G.marker('centre', 47, 47);
  G.marker('saddle_gate', 47, 47);
  G.marker('notch_ne', 67, 27, 'notch_sw');
  G.marker('notch_sw_0', 27, 67, 'notch_sw_1');
  G.zone('saddle', 44, 44, 8, 8);
  G.zone('town', 34, 34, 28, 28);
  G.zone('notch_0', 64, 24, 8, 8, 'notch_1');
  G.zone('shoulder_0', 65, 14, 6, 6, 'shoulder_1');
  G.zone('bench_a_0', 56, 34, 6, 6, 'bench_a_1');
  G.zone('bench_b_0', 76, 14, 6, 6, 'bench_b_1');
  G.zone('farm_0', 13, 29, 18, 9, 'farm_1');
  const json = G.json('mock_a', 'Mock A — The Long Crest', 'highland', { grove: 'olive' });
  const rules = {
    id: 'mock_a', map: 'mock_a', capacity: 512, cap_minutes: 35,
    ends: { friendly: { camp: { at: [14, 14], size: [2, 2], exit: [16, 16] } }, hostile: { camp: { at: [80, 80], size: [2, 2], exit: [79, 79] } } },
    income_zones: [
      { zone: 'saddle', rate_per_min: 80 },
      { zone: 'notch_0', rate_per_min: 40 }, { zone: 'notch_1', rate_per_min: 40 },
      { zone: 'shoulder_0', rate_per_min: 20 }, { zone: 'shoulder_1', rate_per_min: 20 },
      { zone: 'bench_a_0', rate_per_min: 15 }, { zone: 'bench_a_1', rate_per_min: 15 },
      { zone: 'bench_b_0', rate_per_min: 15 }, { zone: 'bench_b_1', rate_per_min: 15 },
      { zone: 'farm_0', rate_per_min: 20 }, { zone: 'farm_1', rate_per_min: 20 },
    ],
  };
  return { json, rules, crossings: [{ name: 'saddle', marker: 'saddle_gate', radius: 6 }, { name: 'notch_ne', marker: 'notch_ne' }, { name: 'notch_sw', marker: 'notch_sw_0' }] };
}

// ------------------------------------------------------------------------------------------------ B: the market town
function buildB() {
  const G = new Grid(false);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const r = Math.max(Math.abs(x - 47.5), Math.abs(y - 47.5));
    let c = '.';
    // scrub belts on the glacis foot approaches, none on the ring road band
    if (r > 19 && r < 46 && hash(Math.floor(x / 2), Math.floor(y / 2), 11) < 0.16) c = '1';
    if (r > 16 && r < 18) c = 'b'; // the belt, tiles 30-31 and 64-65
    G.g[y][x] = c; G.e[y][x] = 2;
  }
  G.symmetrise();
  // streets through the belt (4 wide, open ground, no road block) and the ring road
  for (let i = 30; i <= 65; i++) for (let k = 46; k <= 49; k++) { if (G.g[k][i] === 'b') G.g[k][i] = '.'; if (G.g[i][k] === 'b') G.g[i][k] = '.'; }
  G.line(24, 24, 71, 24, 'r'); G.line(71, 24, 71, 71, 'r');
  G.line(24, 47, 47, 47, 'r'); G.line(47, 24, 47, 47, 'r');
  G.line(20, 75, 24, 71, 'r');
  G.line(14, 14, 24, 24, 'r');
  // the quarters: 12x12 yard blocks behind a 2-tile verge on every street side; four yards a quarter
  const quarter = (qx: number, qy: number, house: boolean) => {
    // yards 5x5 at (qx, qy), (qx+7, qy), (qx, qy+7), (qx+7, qy+7), each with a 5-tile wall on its NORTH side (facing the belt
    // or an alley, never a street); sheds inside; the quarter is closed to wheels by a scree kerb on its street sides
    const yd = [[0, 0], [7, 0], [0, 7], [7, 7]];
    yd.forEach(([dx, dy], i) => {
      const x0 = qx + dx, y0 = qy + dy;
      wallRun(G, x0, y0, 5, true);
      G.set(x0 + 1, y0 + 2, 's'); G.set(x0 + 1, y0 + 3, 's');
      if (house && i === 3) G.rect(x0 + 3, y0 + 2, 2, 2, 'h'); else { G.set(x0 + 3, y0 + 2, 's'); G.set(x0 + 4, y0 + 2, 's'); }
    });
  };
  quarter(32, 32, true);   // NW quarter (twin SE)
  quarter(52, 32, false);  // NE quarter (twin SW)
  for (let i = 32; i <= 43; i++) { G.set(44, i, 'b'); G.set(i, 44, 'b'); G.set(51, i, 'b'); G.set(i + 20, 44, 'b'); }
  // flank villages, NW corner (twin SE): two yards, a house, sheds, a pump house; a rock spur on the north
  wallRun(G, 8, 9, 6, true); wallRun(G, 8, 10, 2, false); G.rect(10, 11, 2, 2, 'h'); G.set(13, 12, 's'); G.set(13, 13, 's');
  wallRun(G, 16, 15, 6, true); wallRun(G, 21, 16, 2, false); G.set(17, 17, 's'); G.set(18, 17, 's'); G.set(16, 19, 's'); G.set(17, 19, 's'); G.set(19, 19, 'p'); G.set(20, 19, 'p');
  G.set(15, 11, 's'); G.set(15, 12, 's');
  for (let i = 0; i < 11; i++) { G.set(26 + i, 4 + i, '^'); G.set(27 + i, 4 + i, 'n'); G.set(25 + i, 4 + i, 'n'); G.setE(26 + i, 4 + i, 3); G.setE(27 + i, 4 + i, 3); G.setE(25 + i, 4 + i, 3); }
  // forward well on seat 0's approach: a pump house and a short wall
  wallRun(G, 14, 58, 6, true); G.set(16, 60, 'p'); G.set(17, 60, 'p');
  G.marker('versus_0', 20, 75, 'versus_1');
  G.marker('centre', 47, 47);
  G.zone('suq', 44, 44, 8, 8);
  G.zone('town', 32, 32, 32, 32);
  G.zone('village_0', 6, 6, 18, 16, 'village_1');
  G.zone('spur_0', 24, 4, 14, 12, 'spur_1');
  G.zone('well_0', 12, 56, 10, 8, 'well_1');
  const json = G.json('mock_b', 'Mock B — The Market Town', 'arid');
  const rules = {
    id: 'mock_b', map: 'mock_b', capacity: 512, cap_minutes: 35,
    ends: { friendly: { camp: { at: [14, 79], size: [2, 2], exit: [16, 78] } }, hostile: { camp: { at: [80, 15], size: [2, 2], exit: [79, 17] } } },
    income_zones: [
      { zone: 'suq', rate_per_min: 100 },
      { zone: 'village_0', rate_per_min: 50 }, { zone: 'village_1', rate_per_min: 50 },
      { zone: 'spur_0', rate_per_min: 25 }, { zone: 'spur_1', rate_per_min: 25 },
      { zone: 'well_0', rate_per_min: 25 }, { zone: 'well_1', rate_per_min: 25 },
    ],
  };
  return { json, rules, crossings: undefined };
}

// ------------------------------------------------------------------------------------------------ C: three valleys
function buildC() {
  const G = new Grid(true);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const s = x + y, S = Math.min(s, 190 - s), V = Math.abs(x - y);
    let e = 2, c = '.';
    const ridgeOn = S >= 56;
    if (ridgeOn) {
      const ev = V <= 29 ? 2 : V <= 31 ? 3 : V <= 37 ? 4 : V <= 39 ? 3 : V <= 61 ? 2 : V <= 65 ? 0 : V <= 69 ? 2 : V <= 71 ? 3 : 4;
      const taper = 2 + Math.floor((S - 54) / 2);
      e = Math.min(ev, Math.max(taper, ev <= 2 ? ev : 2));
      if (ev < 2) e = 0;
      if (V >= 34 && V <= 35) c = S >= 58 ? '^' : '.';
      if (V >= 62 && V <= 65) c = 'b';
      if (V >= 74) c = '^';
      if (V >= 40 && V <= 61 && hash(Math.floor(x / 2), Math.floor(y / 2), 21) < 0.38) c = '1';
      if (((V >= 30 && V <= 33) || (V >= 36 && V <= 39)) && c === '.' && hash(x, y, 24) < 0.3) c = '1';
      if (V >= 66 && V <= 73 && hash(x, y, 22) < 0.2) c = 'o';
      // the wheeled pass at the lane midpoint, walled by rock
      if (Math.abs(S - 95) <= 4 && V >= 30 && V <= 39) { e = 2; c = '.'; }
      if ((Math.abs(S - 95) === 5 || Math.abs(S - 95) === 6) && V >= 30 && V <= 39) c = '^';
      // the foot saddles near each end
      if (Math.abs(S - 66) <= 1 && V >= 34 && V <= 35) c = 'b';
      // the valley mouth: a boulder fan across the outer valley, a road ford at V 47-49
      if (S >= 56 && S <= 58 && V >= 36 && V <= 73 && !(V >= 47 && V <= 49)) c = 'b';
    } else {
      if (V >= 74) { c = '^'; e = 4; }
      else if (V >= 66) { e = 2; }
      if (V >= 14 && V < 74 && hash(Math.floor(x / 2), Math.floor(y / 2), 23) < 0.22) c = '1';
    }
    // the centre tell
    const r = Math.max(Math.abs(x - 47.5), Math.abs(y - 47.5));
    if (r <= 3.5) { e = r <= 0.5 ? 5 : r <= 1.5 ? 5 : r <= 2.5 ? 4 : 3; c = r <= 0.5 ? '^' : r <= 1.5 ? 'n' : '.'; }
    G.g[y][x] = c; G.e[y][x] = e;
  }
  G.symmetrise();
  // the rock gates on the centre road, 3x3, either side of it
  G.rect(36, 31, 3, 3, '^'); G.rect(31, 36, 3, 3, '^');
  // ditch stubs beside the mouth fords (4 tiles each, one a mouth)
  for (const [x, y] of [[54, 3], [55, 2], [56, 1]]) G.set(x, y, 'd');
  // roads: the centre road, the valley roads, the pass roads
  G.line(20, 20, 47, 47, 'r');
  G.line(20, 20, 52, 4, 'r'); // into the NE valley mouth ford (V ~ 48)
  G.line(52, 4, 71, 23, 'r');
  G.line(64, 31, 71, 24, 'r');
  G.roadGaps();
  // the village in each outer valley at the lane midpoint, mirror-symmetric about x+y = 95: four yards
  const vy = (x0: number, y0: number, house: boolean) => {
    wallRun(G, x0, y0, 5, true); wallRun(G, x0 + 4, y0 + 1, 4, false);
    G.set(x0 + 1, y0 + 2, 's'); G.set(x0 + 1, y0 + 3, 's');
    if (house) G.rect(x0 + 2, y0 + 3, 2, 2, 'h'); else { G.set(x0 + 3, y0 + 2, 's'); G.set(x0 + 3, y0 + 3, 's'); }
  };
  vy(66, 12, true); vy(60, 19, false);
  G.set(70, 20, 'p'); G.set(71, 20, 'p');
  // wadi-lip walls (one run, D2 makes four)
  wallRun(G, 76, 10, 6, true);
  // home hamlet in the home corner behind the seat
  wallRun(G, 6, 4, 6, true); G.set(7, 6, 's'); G.set(8, 6, 's'); G.set(4, 8, 'p'); G.set(4, 9, 'p');
  G.marker('versus_0', 20, 20, 'versus_1');
  G.marker('centre', 47, 44);
  G.marker('pass_ne', 64, 30, 'pass_sw');
  G.marker('mouth_ne_0', 52, 4, 'mouth_ne_1');
  G.marker('mouth_sw_0', 4, 52, 'mouth_sw_1');
  G.zone('tell', 44, 44, 8, 8);
  G.zone('centre_lane', 28, 28, 40, 40);
  G.zone('court_0', 70, 18, 8, 8, 'court_1');
  G.zone('village_0', 63, 11, 20, 20, 'village_1');
  G.zone('crest_a_0', 47, 13, 6, 6, 'crest_a_1');
  G.zone('crest_b_0', 13, 47, 6, 6, 'crest_b_1');
  G.zone('home_0', 2, 2, 12, 10, 'home_1');
  const json = G.json('mock_c', 'Mock C — Three Valleys', 'arid');
  const rules = {
    id: 'mock_c', map: 'mock_c', capacity: 512, cap_minutes: 35,
    ends: { friendly: { camp: { at: [14, 14], size: [2, 2], exit: [16, 16] } }, hostile: { camp: { at: [80, 80], size: [2, 2], exit: [79, 79] } } },
    income_zones: [
      { zone: 'tell', rate_per_min: 60 },
      { zone: 'court_0', rate_per_min: 70 }, { zone: 'court_1', rate_per_min: 70 },
      { zone: 'crest_a_0', rate_per_min: 15 }, { zone: 'crest_a_1', rate_per_min: 15 },
      { zone: 'crest_b_0', rate_per_min: 15 }, { zone: 'crest_b_1', rate_per_min: 15 },
      { zone: 'home_0', rate_per_min: 20 }, { zone: 'home_1', rate_per_min: 20 },
    ],
  };
  return { json, rules, crossings: [{ name: 'centre_lane', zone: 'centre_lane' }, { name: 'valley_ne', marker: 'mouth_ne_0' }, { name: 'valley_sw', marker: 'mouth_sw_0' }] };
}

for (const [k, f] of [['a', buildA], ['b', buildB], ['c', buildC]] as const) {
  const m = f();
  writeFileSync(`${OUT}/${k}.json`, JSON.stringify(m, null, 1));
}
console.log('written');
