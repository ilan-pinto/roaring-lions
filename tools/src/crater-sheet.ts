/**
 * GH-1892: the crater audit sheet. A CPU raster of the decal pool's own maths (`decalAlpha`,
 * `craterHeight`, `ejectaAlpha`, `decalMultiplier`: the functions the legacy shader transcribes and the
 * node twin builds), laid on flat open ground at play zoom, so the lead can judge size, outline and fan
 * before any golden frame moves. It is NOT a GPU capture: no terrain texture, no AO, no shadow, and the
 * rim relief is lit by one Lambert sun and a flat ambient. Every crater is drawn with the scorch it is
 * stamped with, because that is what a player sees.
 *
 *   tsx src/crater-sheet.ts --out=<dir>     (writes one PNG per panel, plus panels.json for the composer)
 *
 * Projection: dimetric 2:1, a tile's diamond 64 px wide and 32 px tall at zoom 1 (CLAUDE.md, the
 * explosion-physics skill), rendered at SCALE px per zoom-1 px (2 = zoom 1 at DPR 2).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import {
  craterHeight,
  decalAlpha,
  decalMultiplier,
  DECAL_PALETTE_KEYS,
  DECAL_PALETTE_ORDER,
  type DecalKind,
} from '../../packages/render/src/three/decal-maths';
import { CRATER_RIM_BOWL_DEPTH, CRATER_RIM_HEIGHT } from '../../packages/render/src/three/decal-pool';
import { scorchRadiusTiles } from '../../packages/render/src/three/scorch-decals';
import { craterShape, ARRIVAL_ELEVATION_DEG, type CraterImpact } from '../../packages/render/src/three/crater-shape';
import { munitionRow, munitionScorchTiles, type MunitionClassId } from '../../packages/render/src/three/munitions';
import palette from '../../data/palette.json';

const SCALE = 2;
const SUN: readonly [number, number, number] = [-0.406, 0.819, 0.406];
const AMBIENT = 0.5;
const SUN_GAIN = 0.7;
const GROUND = '#C8B494';

type Rgb = [number, number, number];
const toLin = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number): number => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
function hexLin(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [toLin(((n >> 16) & 255) / 255), toLin(((n >> 8) & 255) / 255), toLin((n & 255) / 255)];
}
function paletteHex(key: string): string {
  const [ramp, idx] = key.split('.');
  const p = palette as unknown as { ramps?: Record<string, { colors: string[] }> } & Record<string, { colors: string[] }>;
  const r = p.ramps?.[ramp] ?? (p as Record<string, { colors: string[] }>)[ramp];
  return r.colors[Number(idx)];
}
const COLOURS: Rgb[] = DECAL_PALETTE_ORDER.map((k) => hexLin(paletteHex(DECAL_PALETTE_KEYS[k])));
const GROUND_LIN = hexLin(GROUND);

/** One decal on the sheet, in tile coordinates. `look` picks today's crater maths or the proposed one. */
interface SheetDecal {
  kind: DecalKind;
  x: number;
  z: number;
  halfLength: number;
  halfWidth: number;
  facingRad: number;
  seed: number;
  fan?: number;
  look: 'today' | 'proposed';
}

// Today's crater, transcribed from origin/dev (the single 3-lobe 0.04 wobble, bowl 0.4, relief 0.25 / 0.12).
const ss = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
function todayRw(s: number, t: number, seed: number): number {
  const r = Math.hypot(s, t);
  const th = r > 0 ? Math.atan2(t, s) : 0;
  return r * (1 + 0.04 * Math.sin(3 * th + 2 * Math.PI * seed));
}
function todayCrater(s: number, t: number, seed: number): { alpha: number; colour: number } {
  const rw = todayRw(s, t, seed);
  const bowl = 0.4 * (1 - ss(0.72, 0.8, rw));
  const lip = 0.25 * ss(0.76, 0.84, rw) * (1 - ss(0.92, 1.0, rw));
  return lip > bowl ? { alpha: lip, colour: 1 } : { alpha: bowl, colour: 0 };
}
function todayHeight(s: number, t: number, seed: number): number {
  const rw = todayRw(s, t, seed);
  const x = rw / 0.84;
  const bowl = -0.25 * Math.max(1 - x * x, 0);
  const rimC = (0.84 + 0.92) / 2;
  return bowl + 0.12 * ss(0.72 - 0.06, rimC, rw) * (1 - ss(rimC, 1, rw));
}

function lambert(n: Rgb): number {
  return AMBIENT + SUN_GAIN * Math.max(0, n[0] * SUN[0] + n[1] * SUN[1] + n[2] * SUN[2]);
}

/** The colour of ground point (x, z), every decal multiplied in (the pool's multiply blend). */
function shade(decals: readonly SheetDecal[], x: number, z: number): Rgb {
  const out: Rgb = [GROUND_LIN[0] * lambert([0, 1, 0]), GROUND_LIN[1] * lambert([0, 1, 0]), GROUND_LIN[2] * lambert([0, 1, 0])];
  for (const d of decals) {
    const dx = x - d.x;
    const dz = z - d.z;
    const c = Math.cos(d.facingRad);
    const sn = Math.sin(d.facingRad);
    const s = (dx * c + dz * sn) / d.halfLength;
    const t = (-dx * sn + dz * c) / d.halfWidth;
    if (Math.abs(s) > 1 || Math.abs(t) > 1) continue;
    const hl = d.kind === 'ejecta' ? (d.fan ?? 0) : d.halfLength;
    const smp = d.kind === 'crater' && d.look === 'today' ? todayCrater(s, t, d.seed) : decalAlpha(d.kind, s, t, d.seed, 0, hl);
    if (smp.alpha <= 0) continue;
    const m = decalMultiplier(COLOURS[smp.colour], GROUND_LIN, smp.alpha);
    let relief = 1;
    if (d.kind === 'crater') {
      const e = 0.01;
      const h = (a: number, b: number): number =>
        d.look === 'today' ? todayHeight(a, b, d.seed) : craterHeight(a, b, d.seed, CRATER_RIM_BOWL_DEPTH, CRATER_RIM_HEIGHT);
      // Height in world tiles: radii x halfLength (the shader's own scale), slope per tile along s and t.
      const hs = ((h(s + e, t) - h(s - e, t)) / (2 * e)) * (d.halfLength / d.halfLength);
      const ht = ((h(s, t + e) - h(s, t - e)) / (2 * e)) * (d.halfLength / d.halfWidth);
      // back to world x/z, in tiles (1 tile = 3 m; heights in tiles too)
      const gx = hs * c - ht * sn;
      const gz = hs * sn + ht * c;
      const n: Rgb = [-gx, 1, -gz];
      const l = Math.hypot(n[0], n[1], n[2]);
      relief = lambert([n[0] / l, n[1] / l, n[2] / l]) / lambert([0, 1, 0]);
    }
    for (let k = 0; k < 3; k++) out[k] *= m[k] * relief;
  }
  return out;
}

/** Rasterise one panel of `wTiles` x `hTiles` (screen extent in tiles of diamond width/height) centred on (cx, cz). */
function panel(decals: readonly SheetDecal[], cx: number, cz: number, wTiles: number, hTiles: number): PNG {
  const W = Math.round(wTiles * 64 * SCALE);
  const H = Math.round(hTiles * 32 * SCALE);
  const png = new PNG({ width: W, height: H });
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const sx = (px - W / 2) / SCALE / 32; // in half-diamond units
      const sy = (py - H / 2) / SCALE / 16;
      const x = cx + (sx + sy) / 2;
      const z = cz + (sy - sx) / 2;
      const c = shade(decals, x, z);
      const i = (py * W + px) * 4;
      for (let k = 0; k < 3; k++) png.data[i + k] = Math.round(255 * Math.min(1, Math.max(0, toSrgb(c[k]))));
      png.data[i + 3] = 255;
    }
  }
  return png;
}

/** The proposed crater of one impact: its blanket, the crater, the scorch it is stamped with. */
function proposed(impact: CraterImpact, scorchTiles: number): SheetDecal[] {
  const shape = craterShape(impact, munitionRow(impact.cls));
  const e = shape.ejecta;
  const c = shape.crater;
  return [
    { kind: 'ejecta', x: e.x, z: e.z, halfLength: e.halfLength, halfWidth: e.halfWidth, facingRad: e.facingRad, seed: e.seed, fan: shape.fan, look: 'proposed' },
    { kind: 'crater', x: c.x, z: c.z, halfLength: c.halfLength, halfWidth: c.halfWidth, facingRad: c.facingRad, seed: c.seed, look: 'proposed' },
    ...(scorchTiles > 0 ? [round('scorch', impact.x, impact.y, scorchTiles, 0.37, 'proposed')] : []),
  ];
}
function round(kind: DecalKind, x: number, z: number, r: number, seed: number, look: 'today' | 'proposed'): SheetDecal {
  return { kind, x, z, halfLength: r, halfWidth: r, facingRad: 0, seed, look };
}

/** Today's crater and scorch for one impact (the shipped radii, a round stamp). */
function today(x: number, z: number, craterR: number, scorchR: number): SheetDecal[] {
  return [round('crater', x, z, craterR, 0.61, 'today'), ...(scorchR > 0 ? [round('scorch', x, z, scorchR, 0.37, 'today')] : [])];
}

interface Row {
  id: string;
  label: string;
  cls: MunitionClassId;
  elevationDeg: number;
  bearing: number | null;
  todayCrater: number;
  scorch: number;
}

const ROWS: Row[] = [
  { id: 'bomblet', label: 'Bomblet (DPICM, grenade class)', cls: 'grenade', elevationDeg: ARRIVAL_ELEVATION_DEG.bomblet, bearing: null, todayCrater: 0.25, scorch: 0.4 },
  { id: 'grenade', label: '40 mm grenade (gl_40)', cls: 'grenade', elevationDeg: ARRIVAL_ELEVATION_DEG.grenade, bearing: 0, todayCrater: 0.3, scorch: scorchRadiusTiles(0.15) },
  { id: 'mortar', label: 'Mortar 60/82 mm', cls: 'mortar', elevationDeg: ARRIVAL_ELEVATION_DEG.mortar, bearing: 0, todayCrater: 0.45, scorch: scorchRadiusTiles(0.3) },
  { id: 'rpg_miss', label: 'RPG / Hellfire miss (direct_he; today: no crater)', cls: 'direct_he', elevationDeg: ARRIVAL_ELEVATION_DEG.direct, bearing: 0, todayCrater: 0, scorch: scorchRadiusTiles(0.15) },
  { id: 'heavy', label: '155 mm / Grad (heavy_artillery)', cls: 'heavy_artillery', elevationDeg: ARRIVAL_ELEVATION_DEG.mortar, bearing: 0, todayCrater: 0.96, scorch: munitionScorchTiles(munitionRow('heavy_artillery'), 2.4) },
  { id: 'strike', label: 'Air strike bomb (air_strike)', cls: 'air_strike', elevationDeg: ARRIVAL_ELEVATION_DEG.bomb, bearing: null, todayCrater: 1.4, scorch: 2.4 },
];

function main(): void {
  const outArg = process.argv.find((a) => a.startsWith('--out='));
  const out = outArg ? outArg.slice(6) : 'dist-crater-sheet';
  mkdirSync(out, { recursive: true });
  const panels: { file: string; label: string; group: string }[] = [];
  const write = (name: string, png: PNG, label: string, group: string): void => {
    writeFileSync(join(out, name), PNG.sync.write(png));
    panels.push({ file: name, label, group });
  };
  for (const r of ROWS) {
    const span = r.cls === 'air_strike' ? 9 : r.cls === 'heavy_artillery' ? 6 : 4;
    // Today: one impact (every impact of a class is identical today but for its seed's 4% wobble).
    write(`${r.id}-today.png`, panel(today(0, 0, r.todayCrater, r.scorch), 0, 0, span, span), `${r.label}: today`, r.id);
    // Proposed: a cluster of five impacts, the same class, different salts (positions jittered as a sheaf would be).
    const cluster: SheetDecal[] = [];
    const offs = [[0, 0], [0.9, -0.7], [-0.8, 0.9], [1.0, 1.1], [-1.1, -0.9]].map(([a, b]) => [a * span * 0.22, b * span * 0.22]);
    offs.forEach(([ox, oz], k) => {
      cluster.push(...proposed({ cls: r.cls, x: ox, y: oz, bearingRad: r.bearing, elevationDeg: r.elevationDeg, salt: 101 + 37 * k }, r.scorch));
    });
    write(`${r.id}-proposed.png`, panel(cluster, 0, 0, span * 2, span), `${r.label}: proposed, five impacts`, r.id);
  }
  // Steep vs shallow, one class (heavy artillery), the round travelling screen-right (+x, -z is screen right-up).
  const bearing = -Math.PI / 4; // along +x -z: screen right
  const steep = proposed({ cls: 'heavy_artillery', x: -1.6, y: 1.6, bearingRad: bearing, elevationDeg: 75, salt: 7 }, 0);
  const shallow = proposed({ cls: 'heavy_artillery', x: 1.6, y: -1.6, bearingRad: bearing, elevationDeg: 8, salt: 7 }, 0);
  write('steep-vs-shallow.png', panel([...steep, ...shallow], 0, 0, 10, 5), 'One class, same seed: a 75 deg hit (left) and an 8 deg hit (right), travelling screen-right; no scorch', 'angle');
  // Every class side by side, proposed, at one zoom: the ladder.
  const ladder: SheetDecal[] = [];
  const xs = [-5.2, -3.6, -2.0, -0.2, 2.2, 6.0];
  ROWS.forEach((r, k) => ladder.push(...proposed({ cls: r.cls, x: xs[k] / 2, y: -xs[k] / 2, bearingRad: r.bearing === null ? null : -Math.PI / 4, elevationDeg: r.elevationDeg, salt: 11 }, r.scorch)));
  write('ladder-proposed.png', panel(ladder, 0, 0, 16, 5), 'Proposed, every class left to right: bomblet, 40 mm, mortar, RPG miss, 155, bomb', 'ladder');
  const ladderToday: SheetDecal[] = [];
  ROWS.forEach((r, k) => {
    if (r.todayCrater > 0) ladderToday.push(...today(xs[k] / 2, -xs[k] / 2, r.todayCrater, r.scorch));
  });
  write('ladder-today.png', panel(ladderToday, 0, 0, 16, 5), 'Today, every class left to right (the RPG miss leaves only its scorch)', 'ladder');
  writeFileSync(join(out, 'panels.json'), JSON.stringify(panels, null, 2));
  console.log(`crater-sheet: ${panels.length} panels in ${out} (CPU raster, zoom 1 at DPR ${SCALE}, flat open ground ${GROUND})`);
}

main();
