// GH-2072: the key-art beat picker and its refusals. Literal logs and literal numbers are the oracle, never the module's output.
import { describe, expect, it } from 'vitest';
import { firstLightPlan } from '../backtest/plans/beit_sahwan';
import type { Plan } from '../backtest/playtest-run';
import { beatRefusal, freezeRefusal, hashRefusal, HUD_SLOTS, pickBeats, planOrders, pngSize, type ScoutLog } from './key-art-beats';

/** A scout log with nothing in it but what a test adds. */
function emptyLog(over: Partial<ScoutLog> = {}): ScoutLog {
  return {
    seed: 20260727,
    frozeAt: 0,
    samples: [],
    fire: [],
    destroyed: [],
    seen: [],
    stabilised: [],
    woundCarried: [],
    evacuated: [],
    gates: [],
    types: {},
    result: 'victory',
    resultTick: 6000,
    hashes: {},
    ...over,
  };
}

describe('planOrders: the plan object as data (GH-2072)', () => {
  it('reads firstLightPlan as four moves at 5 s and 45 s (13,19 / 13,28 out; 20,21 / 20,26 home)', () => {
    const o = planOrders(firstLightPlan);
    expect(o.map((x) => [x.tick, x.idsOf.join(), x.command.kind, x.command.x, x.command.y])).toEqual([
      [100, 'jeep_shoded', 'move', 13 * 65536, 19 * 65536],
      [100, 'apc_eitan', 'move', 13 * 65536, 28 * 65536],
      [900, 'jeep_shoded', 'move', 20 * 65536, 21 * 65536],
      [900, 'apc_eitan', 'move', 20 * 65536, 26 * 65536],
    ]);
  });

  it('refuses a plan that reads anything off the sim but queueCommand', () => {
    const peeks: Plan = (sim, _rt, _ids, at) => at(1, () => void sim.tickCount);
    expect(() => planOrders(peeks)).toThrow(/read sim\.tickCount/);
  });
});

describe('the refusals', () => {
  it('refuses a freeze at or after the first order, and passes one before it', () => {
    const orders = [{ tick: 100, idsOf: ['jeep_shoded'], command: { kind: 'move' } }];
    expect(freezeRefusal(0, orders)).toBeNull();
    expect(freezeRefusal(99, orders)).toBeNull();
    expect(freezeRefusal(100, orders)).toMatch(/froze at tick 100/);
    expect(freezeRefusal(0, [])).toMatch(/no orders/);
  });

  it('refuses a capture pass whose hashes differ from the scout, or that shares none', () => {
    expect(hashRefusal({ 200: 7, 400: 9 }, { 200: 7, 400: 9 })).toBeNull();
    expect(hashRefusal({ 200: 7, 400: 9 }, { 200: 7, 400: 8 })).toMatch(/diverged .* 400/);
    expect(hashRefusal({ 200: 7 }, { 600: 7 })).toMatch(/no hash/);
  });

  it('refuses a beat at or before the freeze, and a player beat outside the player zoom range', () => {
    const b = { slot: '05', id: 'x', title: 'x', tick: 0, camera: { x: 1, y: 1, zoom: 1 }, why: '', hud: false };
    expect(beatRefusal(b, 0)).toMatch(/not after the freeze/);
    expect(beatRefusal({ ...b, tick: 10 }, 0)).toBeNull();
    expect(beatRefusal({ ...b, tick: 10, camera: { x: 1, y: 1, zoom: 3 } }, 0)).toMatch(/outside the player's range/);
    expect(beatRefusal({ ...b, slot: 'hero', tick: 10, camera: { x: 1, y: 1, zoom: 3 } }, 0)).toBeNull();
  });

  it('reads a PNG size from its header', () => {
    const ihdr = new Uint8Array(24);
    new DataView(ihdr.buffer).setUint32(16, 3840);
    new DataView(ihdr.buffer).setUint32(20, 2160);
    expect(pngSize(ihdr)).toEqual({ w: 3840, h: 2160 });
  });
});

describe('pickBeats', () => {
  it('frames beat 09 only on a technical destroyed BY an AT team, three ticks after the kill', () => {
    const types = { 5: ['at_team', 0], 6: ['rpg_team', 1], 55: ['technical', 1], 56: ['technical', 1] } as const;
    const samples = [{ t: 3370, units: [[5, 'at_team', 0, 18, 22], [55, 'technical', 1, 14, 22], [56, 'technical', 1, 30, 30]] as const }];
    const byAt = pickBeats(emptyLog({ types, samples, destroyed: [{ t: 3375, entity: 55, by: 5 }] }));
    const nine = byAt.beats.find((b) => b.slot === '09');
    expect(nine?.tick).toBe(3378);
    expect(nine?.camera.x).toBe(16); // half-way between the AT team (18) and the technical (14)
    const byOther = pickBeats(emptyLog({ types, samples, destroyed: [{ t: 3375, entity: 56, by: 6 }] }));
    expect(byOther.beats.some((b) => b.slot === '09')).toBe(false);
    expect(byOther.missing.find((m) => m.slot === '09')?.reason).toMatch(/technicals destroyed: by rpg_team/);
  });

  it('frames beat 05 half-way between the start of the run and the gate, never at a family still in its village', () => {
    // Civilian 16 waits at (10.5, 18.5) until tick 200, runs, and is inside the fence line (x >= 17) at tick 400.
    const at = (t: number, x: number) => ({ t, units: [[16, 'civilians', 2, x, 18.5]] as const });
    const samples = [at(0, 10.5), at(100, 10.5), at(200, 10.5), at(210, 11.0), at(300, 14.0), at(400, 17.5)];
    const p = pickBeats(emptyLog({ samples, types: { 16: ['civilians', 2] } }));
    expect(p.beats.find((b) => b.slot === '06')?.tick).toBe(400);
    // It is first more than a tile from home at 300 (210 is half a tile), and crosses at 400: half-way is 350.
    expect(p.beats.find((b) => b.slot === '05')?.tick).toBe(350);
    expect(p.beats.find((b) => b.slot === '05')?.tick).not.toBe(0);
  });

  it('reports the aftermath missing on a defeat, and has no hero without beat 11', () => {
    const p = pickBeats(emptyLog({ result: 'defeat', resultTick: 4000 }));
    expect(p.missing.find((m) => m.slot === '12')?.reason).toMatch(/defeat/);
    expect(p.hero).toBeNull();
  });

  it('keeps every player beat inside the player zoom range and gives exactly six the HUD', () => {
    const p = pickBeats(emptyLog());
    for (const b of p.beats) expect(b.camera.zoom >= 0.35 && b.camera.zoom <= 2.5).toBe(true);
    // An empty log still frames 01 and 12, and reports the other ten missing.
    expect(p.beats.map((b) => b.slot)).toEqual(['01', '12']);
    expect(p.missing.length).toBe(10);
    expect(HUD_SLOTS.length).toBe(6);
  });
});

describe('pickBeats: beat 10', () => {
  it('takes the medic-team stabilisation with the least fire around it, framed 1 s before, on the wounded man', () => {
    const types = { 8: ['inf_medic_squad', 0], 35: ['wounded_kdf', 0], 58: ['wounded_kdf', 0], 1: ['inf_squad', 0], 2: ['militia_cell', 1] } as const;
    const samples = [
      { t: 1000, units: [[8, 'inf_medic_squad', 0, 25, 22], [35, 'wounded_kdf', 0, 27, 23]] as const },
      { t: 3740, units: [[8, 'inf_medic_squad', 0, 22, 21], [58, 'wounded_kdf', 0, 21.5, 19.5]] as const },
    ];
    const busy = Array.from({ length: 30 }, (_, k) => ({ t: 1010 + k, shooter: 1, target: 2 }));
    const p = pickBeats(emptyLog({ types, samples, fire: busy, stabilised: [{ t: 1027, entity: 35, medic: 8 }, { t: 3754, entity: 58, medic: 8 }] }));
    const ten = p.beats.find((b) => b.slot === '10');
    expect(ten?.tick).toBe(3734);
    expect(ten?.camera.x).toBe(21.5);
    expect(ten?.camera.y).toBe(19.5);
  });
});
