// GH-1889 PROBE (report-only: no sim or render code is changed): a vehicle fires before its DRAWN turret has slewed onto the target.
//
//   cd tools && npx tsx src/probe/turret-slew.ts
//
// Question: is it the presentation turret lagging the sim's facing, or the sim allowing a shot before its own turret facing is on
// target? Two layers, both read on literals at every `fire` event of a scripted duel:
//
//   SIM    `sim.state.facing[shooter]` after the tick that fired, against the bearing from the shooter to its target. The sim has no
//          turret facing of its own (the vehicle-movement skill: "turret abstracted", `aimHullAt`), so for a turreted vehicle the only
//          facing it owns is the HULL's, and nothing in `fireAt` reads it: a shot leaves on the tick the target is acquired.
//   DRAWN  the renderer's own turret spring, `stepTurretFacing` (frame-state.ts, called UNCHANGED), stepped the way the renderer steps
//          it: three 60 fps frames to a 20 Hz tick, dtSeconds 1/60, the hull's `facing` read straight from the sim (the renderer does
//          not interpolate it), the target's last-tick position, `curTarget` as the target. Two readings per fire event: the FLASH
//          frame (the first frame after the tick: the event is consumed there and the muzzle flash is stamped) and the frame two
//          later (the end of the tick).
//
// The spring is the real function, so a change to it moves this probe. What the probe cannot see is the muzzle flash itself (PR 1821
// draws it at the barrel tip off the drawn turret yaw) and the GLB's own turret pivot offset: it reports the turret's YAW.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { maps } from '../../../packages/data/src/content';
import { applyTerrain, parseMap, type MapJson } from '../../../packages/data/src/index';
import { stepTurretFacing, TURRET_DAMPING, TURRET_STIFFNESS } from '../../../packages/render/src/three/units/frame-state';
import { fx } from '../../../packages/sim/src/fixed';
import { Sim, TICKS_PER_SECOND, type SimEvent, type UnitTypeJson } from '../../../packages/sim/src/sim';

const ROOT = join(import.meta.dirname, '..', '..', '..');
/** The few fields of a unit file this probe reads (the sim reads the rest through `addUnitType`). */
interface UnitFile {
  id: string;
  role: string;
  mobility?: { turn_rate_deg_s?: number };
  weapons?: { type: string; range_tiles: number }[];
}
const units: Record<string, UnitFile> = {};
const collect = (dir: string): void => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) collect(join(dir, e.name));
    else if (e.name.endsWith('.json')) {
      const u = JSON.parse(readFileSync(join(dir, e.name), 'utf8'));
      if (typeof u.id === 'string') units[u.id] = u;
    }
  }
};
collect(join(ROOT, 'data/units'));

/** Absolute difference of two angles given in turns, in degrees (0..180). */
const degOff = (a: number, b: number): number => Math.abs((((a - b) % 1) + 1.5) % 1 - 0.5) * 360;
const bearingTurns = (dx: number, dy: number): number => (((Math.atan2(dy, dx) / (Math.PI * 2)) % 1) + 1) % 1;
const ALIGNED_DEG = 5;

interface Reading {
  readonly type: string;
  readonly tick: number;
  readonly simHullErr: number;
  readonly drawnFlashErr: number;
  readonly drawnEndErr: number;
  /** ticks since this shooter's current target was first acquired (0 = the tick it was acquired). */
  readonly sinceAcquire: number;
}

interface World {
  sim: Sim;
  watch: number[];
  ticks: number;
  drive?: (t: number, sim: Sim) => void;
}
interface Scenario {
  readonly name: string;
  build(): World;
}

const reg = (sim: Sim, id: string): number => sim.addUnitType(units[id] as unknown as UnitTypeJson);
const SIZE = 64;
const flatSim = (): Sim => new Sim({ seed: 1889, width: SIZE, height: SIZE, capacity: 64 });
const setFacing = (sim: Sim, id: number, turns: number): void => {
  sim.state.facing[id] = fx.from(turns) & 0xffff;
};

function run(sc: Scenario): Reading[] {
  const { sim, watch, drive, ticks } = sc.build();
  const n = sim.capacity;
  const turretFacing = new Float64Array(n);
  const turretVel = new Float64Array(n);
  const turretSeeded = new Uint8Array(n);
  const lastTarget = new Int32Array(n).fill(-1);
  const acquiredAt = new Int32Array(n).fill(0);
  const out: Reading[] = [];
  const st = sim.state;
  const watchSet = new Set(watch);

  const spring = (i: number): number => {
    const t = st.curTarget[i];
    const has = t >= 0 && st.alive[t] !== 0;
    return stepTurretFacing({
      entityId: i,
      facingNorm: fx.toNumber(st.facing[i]),
      curX: fx.toNumber(st.posX[i]),
      curY: fx.toNumber(st.posY[i]),
      targetX: has ? fx.toNumber(st.posX[t]) : null,
      targetY: has ? fx.toNumber(st.posY[t]) : null,
      dtSeconds: 1 / 60,
      turretFacing,
      turretVel,
      turretSeeded,
    });
  };
  for (const i of watch) spring(i); // seeded to the hull facing on the first frame, before tick 0

  const bearingTo = (s: number, t: number): number =>
    bearingTurns(fx.toNumber(st.posX[t]) - fx.toNumber(st.posX[s]), fx.toNumber(st.posY[t]) - fx.toNumber(st.posY[s]));

  for (let t = 0; t < ticks; t++) {
    drive?.(t, sim);
    const events: SimEvent[] = sim.tick();
    for (const i of watch) {
      const tg = st.curTarget[i];
      if (tg !== lastTarget[i]) {
        lastTarget[i] = tg;
        acquiredAt[i] = t;
      }
    }
    const flash = new Map<number, number>();
    const end = new Map<number, number>();
    for (const i of watch) if (st.alive[i] !== 0) flash.set(i, spring(i)); // frame 1: events consumed, flash stamped
    for (const i of watch) if (st.alive[i] !== 0) spring(i); // frame 2
    for (const i of watch) if (st.alive[i] !== 0) end.set(i, spring(i)); // frame 3: the tick's end
    for (const e of events) {
      if (e.kind !== 'fire' || !watchSet.has(e.shooter) || e.target < 0) continue;
      const s = e.shooter;
      const b = bearingTo(s, e.target);
      out.push({
        type: sim.unitTypes[st.typeIdx[s]].id,
        tick: t,
        simHullErr: degOff(fx.toNumber(st.facing[s]), b),
        drawnFlashErr: degOff(flash.get(s) ?? 0, b),
        drawnEndErr: degOff(end.get(s) ?? 0, b),
        sinceAcquire: t - acquiredAt[s],
      });
    }
  }
  return out;
}

/** First-alignment times for one scripted run of ONE watched shooter: seconds from acquiring the target to hull / drawn turret within ALIGNED_DEG. */
function alignTimes(sc: Scenario): { hullS: number | null; turretS: number | null } {
  const { sim, watch, drive, ticks } = sc.build();
  const i = watch[0];
  const n = sim.capacity;
  const turretFacing = new Float64Array(n);
  const turretVel = new Float64Array(n);
  const turretSeeded = new Uint8Array(n);
  const st = sim.state;
  const spring = (): number => {
    const t = st.curTarget[i];
    const has = t >= 0 && st.alive[t] !== 0;
    return stepTurretFacing({
      entityId: i,
      facingNorm: fx.toNumber(st.facing[i]),
      curX: fx.toNumber(st.posX[i]),
      curY: fx.toNumber(st.posY[i]),
      targetX: has ? fx.toNumber(st.posX[t]) : null,
      targetY: has ? fx.toNumber(st.posY[t]) : null,
      dtSeconds: 1 / 60,
      turretFacing,
      turretVel,
      turretSeeded,
    });
  };
  spring();
  let acquired = -1;
  let hullS: number | null = null;
  let turretS: number | null = null;
  for (let t = 0; t < ticks; t++) {
    drive?.(t, sim);
    sim.tick();
    const tg = st.curTarget[i];
    if (tg >= 0 && acquired < 0) acquired = t;
    spring();
    spring();
    const d = spring();
    if (tg < 0 || st.alive[tg] === 0 || acquired < 0) continue;
    const b = bearingTurns(fx.toNumber(st.posX[tg]) - fx.toNumber(st.posX[i]), fx.toNumber(st.posY[tg]) - fx.toNumber(st.posY[i]));
    if (hullS === null && degOff(fx.toNumber(st.facing[i]), b) <= ALIGNED_DEG) hullS = (t - acquired) / TICKS_PER_SECOND;
    if (turretS === null && degOff(d, b) <= ALIGNED_DEG) turretS = (t - acquired) / TICKS_PER_SECOND;
    if (hullS !== null && turretS !== null) break;
  }
  return { hullS, turretS };
}

/** Two vehicles on open ground, `dist` tiles apart on the bearing `bearingDeg` from A, each with its own starting hull heading. */
function duel(aType: string, bType: string, bearingDeg: number, dist: number, aFace: number, bFace: number): Scenario {
  return {
    name: `${aType} v ${bType} @${bearingDeg}deg`,
    build() {
      const sim = flatSim();
      const a = reg(sim, aType);
      const b = reg(sim, bType);
      const cx = 24.5;
      const cy = 32.5;
      const ia = sim.spawn(a, 0, fx.from(cx), fx.from(cy));
      const r = (bearingDeg * Math.PI) / 180;
      const ib = sim.spawn(b, 1, fx.from(cx + dist * Math.cos(r)), fx.from(cy + dist * Math.sin(r)));
      setFacing(sim, ia, aFace / 360);
      setFacing(sim, ib, bFace / 360);
      return { sim, watch: [ia, ib], ticks: 12 * TICKS_PER_SECOND };
    },
  };
}

/** The reported capture's setup on the REAL map: beit_sahwan_outskirts row 7 is open ground the full width. A (camo Lavi) and B (Lavi)
 *  stand `gap` tiles apart on that row; A starts with its hull facing `aFace` degrees. */
function row7(aFace: number, gap: number): Scenario {
  return {
    name: `beit_sahwan_outskirts row 7, camo Lavi hull ${aFace}deg v Lavi ${gap} tiles east`,
    build() {
      const parsed = parseMap((maps as Record<string, MapJson>).beit_sahwan_outskirts);
      const sim = new Sim({ seed: 1889, width: parsed.width, height: parsed.height, capacity: 64 });
      applyTerrain(parsed, sim);
      const a = reg(sim, 'mbt_lavi_camo');
      const b = reg(sim, 'mbt_lavi');
      const ia = sim.spawn(a, 0, fx.from(12.5), fx.from(7.5));
      const ib = sim.spawn(b, 1, fx.from(12.5 + gap), fx.from(7.5));
      setFacing(sim, ia, aFace / 360);
      setFacing(sim, ib, 0.5);
      return { sim, watch: [ia, ib], ticks: 12 * TICKS_PER_SECOND };
    },
  };
}

/** A attack-moves across the map past a stationary B: the moving-fire case, where the sim keeps a turreted hull on the march. */
function onTheMove(aType: string, bType: string): Scenario {
  return {
    name: `${aType} attack-moves past a stationary ${bType}`,
    build() {
      const sim = flatSim();
      const a = reg(sim, aType);
      const b = reg(sim, bType);
      const ia = sim.spawn(a, 0, fx.from(8.5), fx.from(24.5));
      const ib = sim.spawn(b, 1, fx.from(30.5), fx.from(32.5));
      setFacing(sim, ia, 0);
      setFacing(sim, ib, 0.5);
      return {
        sim,
        watch: [ia],
        ticks: 30 * TICKS_PER_SECOND,
        drive: (t, s) => {
          if (t === 0) s.queueCommand({ kind: 'attackMove', ids: [ia], x: fx.from(56.5), y: fx.from(24.5) });
        },
      };
    },
  };
}

/** A is shooting a rifle squad dead ahead; at tick 60 the squad is killed (`debugKill`) and a Lavi appears 135 degrees round: the retarget slew. */
function retarget(aType: string): Scenario {
  return {
    name: `${aType} retargets 135deg round after a kill`,
    build() {
      const sim = flatSim();
      const a = reg(sim, aType);
      const inf = reg(sim, 'sarim_rifles');
      const tank = reg(sim, 'mbt_lavi');
      const ia = sim.spawn(a, 0, fx.from(24.5), fx.from(32.5));
      setFacing(sim, ia, 0);
      const first = sim.spawn(inf, 1, fx.from(33.5), fx.from(32.5));
      return {
        sim,
        watch: [ia],
        ticks: 20 * TICKS_PER_SECOND,
        drive: (t, s) => {
          if (t === 60) {
            s.debugKill(first);
            s.spawn(tank, 1, fx.from(24.5 + 9 * Math.cos((135 * Math.PI) / 180)), fx.from(32.5 + 9 * Math.sin((135 * Math.PI) / 180)));
          }
        },
      };
    },
  };
}

const f1 = (x: number): string => x.toFixed(1).padStart(6);
const stat = (xs: number[]): string => {
  if (xs.length === 0) return '     -      -      -';
  const s = [...xs].sort((p, q) => p - q);
  return `${f1(xs.reduce((p, q) => p + q, 0) / xs.length)} ${f1(s[Math.floor(s.length / 2)])} ${f1(s[s.length - 1])}`;
};

function report(title: string, rs: Reading[], align?: { hullS: number | null; turretS: number | null }): void {
  const first = rs.filter((x) => x.sinceAcquire <= 1);
  console.log(`\n${title}`);
  console.log(`  fire events by the watched vehicle(s): ${rs.length}, of them on the tick the target was acquired (or the next): ${first.length}`);
  console.log('                                          mean median    max   (degrees off the bearing to the target)');
  console.log(`  SIM hull facing at the shot, all shots  ${stat(rs.map((x) => x.simHullErr))}`);
  console.log(`  DRAWN turret, flash frame, all shots    ${stat(rs.map((x) => x.drawnFlashErr))}`);
  console.log(`  DRAWN turret, end of that tick, all     ${stat(rs.map((x) => x.drawnEndErr))}`);
  if (first.length > 0) {
    console.log(`  SIM hull facing, acquisition shot       ${stat(first.map((x) => x.simHullErr))}`);
    console.log(`  DRAWN turret, flash, acquisition shot   ${stat(first.map((x) => x.drawnFlashErr))}`);
    console.log(`  DRAWN turret, tick end, acquisition     ${stat(first.map((x) => x.drawnEndErr))}`);
  }
  if (align) console.log(`  seconds from acquiring to within ${ALIGNED_DEG}deg: hull ${align.hullS ?? 'never (in the run)'}, drawn turret ${align.turretS ?? 'never (in the run)'}`);
}

const only = (rs: Reading[], type: string): Reading[] => rs.filter((r) => r.type === type);

console.log(`GH-1889 turret-slew probe. Spring: TURRET_STIFFNESS ${TURRET_STIFFNESS}, TURRET_DAMPING ${TURRET_DAMPING} (frame-state.ts); 60 fps frames, 20 Hz ticks.`);

// 1. The reported pair on the real map, row 7: the camo Lavi (A) with its hull at several headings, the Lavi 9 tiles east.
for (const face of [0, 90, 180, 270]) {
  const sc = row7(face, 9);
  const rs = only(run(sc), 'mbt_lavi_camo');
  report(sc.name, rs, alignTimes(sc));
}
// 2. The same pair on open ground with the target at each bearing round the hull (the angles are the point; the terrain is not).
for (const bearing of [45, 90, 135, 180]) {
  const sc = duel('mbt_lavi_camo', 'mbt_lavi', bearing, 9, 0, 180);
  report(`camo Lavi (hull 0deg) v Lavi, target ${bearing}deg round, 9 tiles, open ground`, only(run(sc), 'mbt_lavi_camo'), alignTimes(sc));
}
// 3. Every vehicle type with a ground gun that can hurt its target, 135 degrees round, 8 tiles.
const vehicles = Object.values(units).filter(
  (u) =>
    u.mobility !== undefined &&
    ['mbt', 'ifv', 'apc', 'technical', 'aa'].includes(u.role) &&
    (u.weapons ?? []).some((w) => w.range_tiles >= 6 && w.type !== 'interceptor'),
);
console.log(`\n--- per vehicle type, target 135deg round, 8 tiles (${vehicles.length} types; target a Lavi, or a rifle squad for a gun that cannot hurt armour) ---`);
console.log('type                      acquisition shot: SIM hull | drawn flash | drawn tick end   (degrees off)     shots   hull->5deg   turret->5deg');
const AT = new Set(['apfsds', 'heat', 'atgm', 'rpg']);
for (const u of vehicles) {
  const hurtsArmour = (u.weapons ?? []).some((w) => AT.has(w.type));
  const target = hurtsArmour ? 'mbt_lavi' : 'sarim_rifles';
  const sc = duel(u.id, target, 135, 8, 0, 180);
  const rs = only(run(sc), u.id);
  const f = rs.filter((x) => x.sinceAcquire <= 1);
  const al = alignTimes(sc);
  const one = (xs: number[]): string => (xs.length === 0 ? '   -  ' : f1(xs[0]));
  console.log(
    `${u.id.padEnd(24)}  ${one(f.map((x) => x.simHullErr))} |${one(f.map((x) => x.drawnFlashErr))} |${one(f.map((x) => x.drawnEndErr))}              ${String(rs.length).padStart(5)}   ${String(al.hullS ?? '-').padStart(6)} s   ${String(al.turretS ?? '-').padStart(6)} s   (turn ${u.mobility?.turn_rate_deg_s ?? 'default'} deg/s, target ${target})`,
  );
}
// 4. Moving fire and retargeting.
{
  const sc = onTheMove('mbt_lavi_camo', 'mbt_lavi');
  report(sc.name, run(sc));
}
{
  const sc = retarget('mbt_lavi_camo');
  report(sc.name, run(sc).filter((r) => r.tick >= 60), undefined);
}
