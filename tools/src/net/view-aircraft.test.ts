// GH-2414 (a PR 2393 follow-up): observe marks an aircraft, and whether it is airborne, among a seat's own units (two flags) and its
// contacts (two optional fields). A real buildMatchWorld room (tel_marum, KDF v KDF), with the aircraft and the contacts spawned into
// it beside side 0's first unit. Every expected value is typed out.
//
// An aircraft lands two ways: an air CARRIER set down at an LZ by an `unload`, or any aircraft brought down by a mobility kill
// (`forcedLanding`). The versus menu has no carrier (its aircraft are recon_drone, attack_drone, heli_peten, heli_peten_gunship,
// paramotor, loiter_drone), and the sim has no debug hook for a mobility kill, so the landed cases register the shipped carrier
// `heli_yanshuf` into the room's own sim before anything reads it and land it by order; the view's code path is the one every unit takes.
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { buildMatchWorld } from '../../../packages/app/src/net/match-world';
import { FogTracker } from './fog-tracker';
import { sideView, type SideView } from './view';
import { versusConfig } from './test-config';

const ONE = 1 << 16;

function room(extra: 'yanshuf' | null = null): { w: ReturnType<typeof buildMatchWorld>; spawn: (type: string, side: 0 | 1, dx: number, dy: number) => number; look: () => SideView; step: (n: number) => void } {
  const w = buildMatchWorld(versusConfig('tel_marum'));
  // Before the fog tracker, which reads every registered type's sight once.
  if (extra === 'yanshuf') w.typeOf.set('heli_yanshuf', w.sim.addUnitType(units.heli_yanshuf));
  const g = w.bySide[0][0];
  const [x0, y0] = [w.sim.state.posX[g], w.sim.state.posY[g]];
  const spawn = (type: string, side: 0 | 1, dx: number, dy: number): number => {
    const t = w.typeOf.get(type);
    if (t === undefined) throw new Error(`no ${type} in the room's roster`);
    return w.sim.spawn(t, side, x0 + dx * ONE, y0 + dy * ONE, 0);
  };
  const fog = new FogTracker(w.sim, 0);
  const step = (n: number): void => { for (let i = 0; i < n; i++) { w.sim.tick(); fog.step(); } };
  return { w, spawn, look: () => sideView(w, 0, fog, null), step };
}

const airOf = (flags: readonly string[]): string[] => flags.filter((f) => f === 'aircraft' || f === 'airborne');

describe('observe marks aircraft (GH-2414)', () => {
  it('an own drone in the air reads aircraft and airborne; an own ground unit neither', () => {
    const { w, spawn, look, step } = room();
    const drone = spawn('recon_drone', 0, 1, 0);
    step(1);
    const v = look();
    expect(airOf(v.units.find((u) => u.id === drone)?.flags ?? ['missing'])).toEqual(['aircraft', 'airborne']);
    expect(airOf(v.units.find((u) => u.id === w.bySide[0][0])?.flags ?? ['missing'])).toEqual([]);
  });

  it('an enemy drone in sight carries aircraft: true and airborne: true; an enemy ground unit in sight carries neither key', () => {
    const { spawn, look, step } = room();
    const drone = spawn('recon_drone', 1, 2, 0);
    const tank = spawn('mbt_lavi', 1, 0, 5); // a tank: a squad beside side 0's Lavi is down inside the tick
    step(1);
    const v = look();
    const air = v.contacts.find((c) => c.id === drone);
    const ground = v.contacts.find((c) => c.id === tank);
    expect(air, 'the enemy drone is in sight').toBeDefined();
    expect(ground, 'the enemy tank is in sight').toBeDefined();
    expect([air?.aircraft, air?.airborne]).toEqual([true, true]);
    expect(Object.keys(ground as object).filter((k) => k === 'aircraft' || k === 'airborne')).toEqual([]);
  });

  it('a landed carrier (the Yanshuf, registered into the room and landed by order) reads aircraft without airborne', () => {
    const { w, spawn, look, step } = room('yanshuf');
    const heli = spawn('heli_yanshuf', 0, 4, 0);
    const rider = spawn('inf_squad', 0, 4, 0);
    expect(w.sim.embarkAtSpawn(heli, rider)).toBe(true);
    step(1);
    expect(airOf(look().units.find((u) => u.id === heli)?.flags ?? ['missing'])).toEqual(['aircraft', 'airborne']);
    const [hx, hy] = [w.sim.state.posX[heli], w.sim.state.posY[heli]];
    w.sim.queueCommand({ kind: 'unload', ids: [heli], x: hx + 3 * ONE, y: hy });
    let t = 0;
    for (; t < 600 && w.sim.isAirborne(heli); t++) step(1);
    expect(w.sim.isAirborne(heli), 'it landed within 30 s').toBe(false);
    expect(airOf(look().units.find((u) => u.id === heli)?.flags ?? ['missing'])).toEqual(['aircraft']);
  });

  it('a landed enemy carrier in sight carries aircraft: true and no airborne key', () => {
    const { w, spawn, look, step } = room('yanshuf');
    // Away from side 0's force, so nothing shoots the landed carrier; an own drone overhead is the eye.
    const heli = spawn('heli_yanshuf', 1, -18, 0);
    expect(w.sim.embarkAtSpawn(heli, spawn('inf_squad', 1, -18, 0))).toBe(true);
    spawn('recon_drone', 0, -18, 2);
    const [hx, hy] = [w.sim.state.posX[heli], w.sim.state.posY[heli]];
    w.sim.queueCommand({ kind: 'unload', ids: [heli], x: hx + ONE, y: hy });
    step(1);
    const flying = look().contacts.find((c) => c.id === heli);
    expect(flying, 'the carrier is in sight in the air').toBeDefined();
    expect([flying?.aircraft, flying?.airborne]).toEqual([true, true]);
    for (let t = 0; t < 600 && w.sim.isAirborne(heli); t++) step(1);
    expect(w.sim.isAirborne(heli), 'it landed within 30 s').toBe(false);
    step(4); // one fog refresh after the landing
    const landed = look().contacts.find((c) => c.id === heli);
    expect(landed, 'the landed carrier is in sight').toBeDefined();
    expect(landed?.aircraft).toBe(true);
    expect(Object.keys(landed as object)).not.toContain('airborne');
  });
});
