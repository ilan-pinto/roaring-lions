import { expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';
import type { StructureTypeJson } from './structures';
import { DW_DEVICE, DW_EOD, DW_SQUAD } from './device-world.test-helper';
import { IDENTIFIED_AT } from './tuning';

const S = { optics: 1, sight_tiles: 8, signature: 0.6 };
const HULL: UnitTypeJson = { id: 'hull', role: 'mbt', hull: { hp: 3000, armor: { front: 300, side: 200, rear: 100 } }, mobility: { speed_tiles_s: 1, footprint: { half_length_tiles: 1.03, half_width_tiles: 0.57, centre_along_tiles: -0.22 } }, sensors: S };
const ENG: UnitTypeJson = { id: 'eng', role: 'engineer', hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } }, mobility: { speed_tiles_s: 1 }, sensors: S, abilities: ['repair', 'construct', 'defuse'], defuse_time_s: 5, repair: { component_s: 30, hp_per_s: 0.01, hp_cap: 0.85 } };
const ENG_ND: UnitTypeJson = { ...ENG, id: 'eng_nd', abilities: ['repair', 'construct'], defuse_time_s: undefined };
const WORK: StructureTypeJson = { id: 'work', name: 'W', hp_per_tile: 60, rubble_cover: 0, per_tile: true, low_profile: true, owner: 0, barrier: { blocks: 'wheeled', foot_cost: 30 }, buildable: { cost: { logistics: 20 }, build_time_s: 2, footprint: [1, 1], run: true } };
const X = (s: Sim, i: number) => fx.toNumber(s.state.posX[i]);

/** A device at (12,6) on row 6; a searcher walking 1 tile ahead on row 7 finds it; the subject walks row 6 behind. */
function deviceWalk(order: 'move' | 'repair' | 'construct') {
  const sim = new Sim({ seed: 7, width: 30, height: 14, capacity: 8 });
  const ht = sim.addUnitType(HULL), et = sim.addUnitType(ENG_ND), dt = sim.addUnitType(DW_EOD);
  const st = sim.addStructureType(WORK);
  sim.addDeviceType(DW_DEVICE); sim.addDevice('dw_charge', 12, 6, 1);
  const hull = sim.spawn(ht, 0, fx.from(20.5), fx.from(6.5), 0); sim.state.hp[hull] = fx.from(500);
  const eng = sim.spawn(et, 0, fx.from(8.5), fx.from(6.5)), eod = sim.spawn(dt, 0, fx.from(7.5), fx.from(7.9));
  sim.tick();
  if (order === 'move') sim.queueCommand({ kind: 'move', ids: [eng], x: fx.from(20.5), y: fx.from(6.5) });
  if (order === 'repair') sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
  if (order === 'construct') sim.queueCommand({ kind: 'construct', ids: [eng], structType: st, x: 20, y: 6, dir: 1, len: 3 });
  sim.queueCommand({ kind: 'move', ids: [eod], x: fx.from(20.5), y: fx.from(7.9) });
  let found = -1, xAt = 0, blast = -1; const ev: string[] = [];
  for (let t = 0; t < 600; t++) {
    for (const e of sim.tick()) if (/device/i.test(e.kind)) { ev.push(`${t}:${e.kind}`); if (/deton|trigger/i.test(e.kind)) blast = t; }
    if (found < 0 && sim.deviceContactLevel(0, 0) === 2) { found = t; xAt = X(sim, eng); }
  }
  return { order, found, xAt: +xAt.toFixed(2), xEnd: +X(sim, eng).toFixed(2), alive: sim.state.alive[eng], hp: fx.toNumber(sim.state.hp[eng]), blast, ev, repairing: sim.repairTargetOf(eng), eodX: +X(sim, eod).toFixed(2) };
}
it('1 device stop: move / repair / construct', () => { for (const o of ['move', 'repair', 'construct'] as const) console.log(JSON.stringify(deviceWalk(o))); });

it('2 defuse then repair on one unit', () => {
  const sim = new Sim({ seed: 7, width: 30, height: 14, capacity: 8 });
  const ht = sim.addUnitType(HULL), et = sim.addUnitType(ENG);
  sim.addDeviceType(DW_DEVICE); sim.addDevice('dw_charge', 12, 6, 1);
  const hull = sim.spawn(ht, 0, fx.from(4.5), fx.from(6.5), 0); sim.state.hp[hull] = fx.from(500);
  const eng = sim.spawn(et, 0, fx.from(9.5), fx.from(6.5)); sim.tick();
  sim.queueCommand({ kind: 'defuse', ids: [eng], device: 0 }); sim.tick();
  sim.queueCommand({ kind: 'repair', ids: [eng], target: hull }); sim.tick();
  console.log('after repair:', JSON.stringify({ defuse: (sim as unknown as { defuseOrder: Int32Array }).defuseOrder[eng], repair: sim.repairTargetOf(eng) }));
  for (let t = 0; t < 300; t++) sim.tick();
  console.log('300 later:', JSON.stringify({ x: X(sim, eng), defuse: (sim as unknown as { defuseOrder: Int32Array }).defuseOrder[eng], repair: sim.repairTargetOf(eng) }));
});

function prisoner(type: UnitTypeJson, before?: (s: Sim, id: number) => void) {
  const sim = new Sim({ seed: 0x18, width: 40, height: 16, capacity: 16 });
  const pt = sim.addUnitType({ ...type, sensors: { ...S, sight_tiles: 1 } }), ct = sim.addUnitType(DW_SQUAD), ht = sim.addUnitType(HULL);
  sim.addDeviceType(DW_DEVICE); sim.addDevice('dw_charge', 30, 8, 0);
  sim.enableSurrender();
  const p = sim.spawn(pt, 1, fx.from(16.5), fx.from(8.5)), cap = sim.spawn(ct, 0, fx.from(30.5), fx.from(2.5)), hull = sim.spawn(ht, 1, fx.from(18.5), fx.from(8.5), 0);
  sim.state.hp[hull] = fx.from(500); sim.tick(); before?.(sim, p);
  for (let t = 0; t < 1200 && sim.state.routed[p] === 0; t++) { sim.debugSuppress(p, fx.from(2)); sim.identifyTo(0, p); sim.tick(); }
  sim.state.posX[cap] = fx.from(16.5); sim.state.posY[cap] = fx.from(7.2);
  let taken = -1;
  for (let t = 0; t < 400 && taken < 0; t++) { sim.identifyTo(0, p); for (const e of sim.tick()) if (e.kind === 'surrendered') taken = t; }
  // the captor steps away, so he stays on the board
  sim.state.posX[cap] = fx.from(30.5);
  return { sim, p, hull, taken };
}
it('3 prisoner takes repair and defuse orders', () => {
  const { sim, p, hull, taken } = prisoner(ENG); expect(taken).toBeGreaterThanOrEqual(0); expect(sim.isPrisoner(p)).toBe(true);
  const x0 = X(sim, p);
  console.log('canRepairHull(prisoner):', sim.canRepairHull(p, hull));
  sim.queueCommand({ kind: 'move', ids: [p], x: fx.from(25.5), y: fx.from(8.5) }); for (let t = 0; t < 100; t++) sim.tick();
  console.log('move control dx', X(sim, p) - x0);
  sim.queueCommand({ kind: 'repair', ids: [p], target: hull }); for (let t = 0; t < 100; t++) sim.tick();
  console.log('repair: target', sim.repairTargetOf(p), 'dx', X(sim, p) - x0, 'hull hp', fx.toNumber(sim.state.hp[hull]));
  sim.queueCommand({ kind: 'defuse', ids: [p], device: 0 }); for (let t = 0; t < 100; t++) sim.tick();
  console.log('defuse: dx', X(sim, p) - x0, 'prisoner', sim.isPrisoner(p));
});
const OFF: UnitTypeJson = { ...DW_SQUAD, id: 'off', officer: { branch: 'infantry' }, aura: { area: [{ radius: 5, affects: 'foot', supp_recovery_mult: 1.5, rout_delay_mult: 1.5 }] }, abilities: ['rally', 'dig_in'], orders: { rally: { charges: 2, cooldown_s: 30, radius: 4, self_signature_mult: 2, self_signature_s: 10 }, dig_in: { charges: 2, radius: 3, settle_s: 1, cover_step: 1, cover_cap: 1 } } };
it('4 a captured officer still commands', () => {
  const { sim, p, taken } = prisoner(OFF); expect(taken).toBeGreaterThanOrEqual(0);
  const mate = sim.spawn(0, 1, fx.from(17.5), fx.from(8.5));
  for (let t = 0; t < 200; t++) sim.tick();
  const a = sim as unknown as { auraRoutTicks: Int16Array; ordCharges: Uint8Array; dugIn: Uint8Array };
  console.log(JSON.stringify({ prisoner: sim.isPrisoner(p), pinned: sim.state.pinned[p], mateRoutTicks: a.auraRoutTicks[mate], charges: a.ordCharges[p * 2 + 1] }));
  sim.queueCommand({ kind: 'digIn', officer: p }); for (let t = 0; t < 40; t++) sim.tick();
  console.log(JSON.stringify({ charges: a.ordCharges[p * 2 + 1], mateDugIn: a.dugIn[mate], prisonerDugIn: a.dugIn[p] }));
});
it('5 a dug-in man surrenders', () => {
  const { sim, p, taken } = prisoner(OFF, (s, id) => { s.queueCommand({ kind: 'digIn', officer: id }); for (let t = 0; t < 40; t++) s.tick(); });
  console.log(JSON.stringify({ taken, prisoner: sim.isPrisoner(p), dugIn: (sim as unknown as { dugIn: Uint8Array }).dugIn[p] }));
});
void IDENTIFIED_AT;

/** Builder A in place on a run; builder B walks up from the west and is halted by a find. Does A finishing a tile walk B on? */
function runWalk(run: boolean) {
  const sim = new Sim({ seed: 7, width: 30, height: 14, capacity: 8 });
  const et = sim.addUnitType(ENG_ND), dt = sim.addUnitType(DW_EOD);
  const st = sim.addStructureType(run ? WORK : { ...WORK, id: 'one', buildable: { cost: { logistics: 20 }, build_time_s: 20, footprint: [1, 1] } });
  sim.addDeviceType(DW_DEVICE); sim.addDevice('dw_charge', 12, 6, 1);
  const a = sim.spawn(et, 0, fx.from(19.5), fx.from(6.5)), b = sim.spawn(et, 0, fx.from(8.5), fx.from(6.5)), eod = sim.spawn(dt, 0, fx.from(7.5), fx.from(7.9));
  sim.tick();
  if (run) sim.queueCommand({ kind: 'construct', ids: [a, b], structType: st, x: 20, y: 6, dir: 1, len: 5 });
  else sim.queueCommand({ kind: 'construct', ids: [a, b], structType: st, x: 20, y: 6 });
  sim.queueCommand({ kind: 'move', ids: [eod], x: fx.from(20.5), y: fx.from(7.9) });
  let found = -1, stop = -1, again = -1, blast = -1;
  for (let t = 0; t < 700; t++) {
    for (const e of sim.tick()) if (e.kind === 'deviceDetonated') blast = t;
    if (found < 0 && sim.deviceContactLevel(0, 0) === 2) { found = t; }
    if (found >= 0 && stop < 0 && sim.state.moving[b] === 0) stop = t;
    if (stop >= 0 && again < 0 && sim.state.moving[b] === 1) again = t;
  }
  return { run, found, stop, again, blast, aliveB: sim.state.alive[b], xB: +X(sim, b).toFixed(2) };
}
it('6 device stop of the second builder on a run', () => { for (const r of [false, true]) console.log(JSON.stringify(runWalk(r))); });

it('7 a run staked over an identified device', () => {
  const sim = new Sim({ seed: 7, width: 30, height: 14, capacity: 8 });
  const et = sim.addUnitType(ENG_ND), dt = sim.addUnitType(DW_EOD); const st = sim.addStructureType(WORK);
  sim.addDeviceType(DW_DEVICE); sim.addDevice('dw_charge', 12, 6, 1);
  const a = sim.spawn(et, 0, fx.from(10.5), fx.from(3.5)); sim.spawn(dt, 0, fx.from(9.5), fx.from(6.5));
  for (let t = 0; t < 40; t++) sim.tick();
  const lvl = sim.deviceContactLevel(0, 0);
  sim.queueCommand({ kind: 'construct', ids: [a], structType: st, x: 12, y: 3, dir: 1, len: 7 });
  let blast = -1; for (let t = 0; t < 900; t++) for (const e of sim.tick()) if (e.kind === 'deviceDetonated') blast = t;
  console.log(JSON.stringify({ lvl, blast, alive: sim.state.alive[a], tilesUp: [3, 4, 5, 6, 7, 8, 9].map((y) => sim.structureAt(12, y) >= 0) }));
});

function routedBuilder(run: boolean, surrender: boolean) {
  const sim = new Sim({ seed: 7, width: 40, height: 14, capacity: 8 });
  const et = sim.addUnitType({ ...ENG_ND, hull: { hp: 6000, armor: { front: 10, side: 10, rear: 10 } }, sensors: { ...S, sight_tiles: 1 } });
  const st = sim.addStructureType(run ? { ...WORK, owner: 1, buildable: { ...WORK.buildable!, build_time_s: 6 } } : { ...WORK, owner: 1, id: 'one', buildable: { cost: { logistics: 20 }, build_time_s: 90, footprint: [1, 1] } });
  if (surrender) sim.enableSurrender();
  const a = sim.spawn(et, 1, fx.from(19.5), fx.from(2.5)), b = sim.spawn(et, 1, fx.from(8.5), fx.from(2.5)); sim.tick();
  sim.queueCommand({ kind: 'construct', ids: [a, b], structType: st, x: 20, y: 2, ...(run ? { dir: 1 as const, len: 8 } : {}) });
  for (let t = 0; t < 20; t++) sim.tick();
  let rout = -1, walked = 0; let x0 = 0;
  for (let t = 0; t < 900; t++) { sim.debugSuppress(b, fx.from(2)); for (const e of sim.tick()) if (e.kind === 'routed') { rout = t; x0 = X(sim, b); } if (rout >= 0 && sim.state.routed[b] === 1 && sim.state.moving[b] === 1) walked++; }
  return { run, rout, routedStill: sim.state.routed[b], walkedTicks: walked, dx: +(X(sim, b) - x0).toFixed(2) };
}
it('8 routed builder on a run', () => { for (const r of [false, true]) console.log(JSON.stringify(routedBuilder(r, false))); });
