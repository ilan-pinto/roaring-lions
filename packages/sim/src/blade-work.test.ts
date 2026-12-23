// GH-73 B4 (design Q6): blade work. A type whose `buildable.blade_only` is set (the earth berm) is built by a blade unit
// (`demolition_method: "blade"`, the D9) and by nobody else: the sim's `construct` order passes every other builder over, as
// it passes over a rifleman, and the runtime picks only a blade unit and says `needs_blade` when it has none. Every oracle is
// a literal (an event, a site count, a unit's site), never read back from the code under test.
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { MissionRuntime, type MissionJson } from './mission';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';
import type { StructureTypeJson } from './structures';

const W = 16;
const H = 12;

function unit(id: string, extra: Partial<UnitTypeJson> = {}): UnitTypeJson {
  return {
    id,
    role: 'engineer',
    hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
    mobility: { speed_tiles_s: 1 },
    sensors: { optics: 1, sight_tiles: 6, signature: 0.6 },
    weapons: [],
    ...extra,
  };
}
/** An engineer team: builds, and demolishes the default way (not the blade). */
const ENGINEER = unit('bw_engineer', { abilities: ['construct', 'demolish'] });
/** A dozer: builds, and its demolition is the blade. */
const DOZER = unit('bw_dozer', { abilities: ['construct', 'demolish'], demolition_method: 'blade', mobility: { speed_tiles_s: 1, wheeled: true } });

/** A berm: a wheeled run, 2 s a tile, blade work. */
const BERM: StructureTypeJson = {
  id: 'bw_berm', name: 'Berm', hp_per_tile: 800, rubble_cover: 1, per_tile: true, low_profile: true, standing_cover: 2,
  barrier: { blocks: 'wheeled' },
  buildable: { cost: { logistics: 25 }, build_time_s: 2, footprint: [1, 1], run: true, blade_only: true },
};
/** The same run without the blade rule: anyone who constructs may lay it. */
const WIRE: StructureTypeJson = {
  id: 'bw_wire', name: 'Wire', hp_per_tile: 40, rubble_cover: 0, per_tile: true, low_profile: true,
  barrier: { blocks: 'all' },
  buildable: { cost: { logistics: 10 }, build_time_s: 2, footprint: [1, 1], run: true },
};

interface World {
  sim: Sim;
  berm: number;
  wire: number;
  eng: number;
  dozer: number;
}

function world(): World {
  const sim = new Sim({ seed: 0x734, width: W, height: H, capacity: 16 });
  return {
    sim,
    berm: sim.addStructureType(BERM),
    wire: sim.addStructureType(WIRE),
    eng: sim.addUnitType(ENGINEER),
    dozer: sim.addUnitType(DOZER),
  };
}

function run(sim: Sim, ticks: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) out.push(...sim.tick());
  return out;
}

describe('GH-73 B4: blade work in the sim (the construct order)', () => {
  it('an engineer alone is refused a berm: no builder, no site', () => {
    const w = world();
    const e = w.sim.spawn(w.eng, 0, fx.from(4.5), fx.from(6.5));
    w.sim.queueCommand({ kind: 'construct', ids: [e], structType: w.berm, x: 6, y: 3, dir: 1, len: 3 });
    const ev = run(w.sim, 1);
    expect(ev).toContainEqual({ kind: 'constructRefused', tick: 0, structType: w.berm, x: 6, y: 3, reason: 'no_builder', dir: 1, len: 3 });
    expect(ev.some((x) => x.kind === 'constructQueued')).toBe(false);
    expect(w.sim.state.buildSite[e]).toBe(-1);
  });

  it('a dozer is given it, and lays the berm out', () => {
    const w = world();
    const d = w.sim.spawn(w.dozer, 0, fx.from(4.5), fx.from(6.5));
    w.sim.queueCommand({ kind: 'construct', ids: [d], structType: w.berm, x: 6, y: 3, dir: 1, len: 3 });
    const ev = run(w.sim, 60 * 20);
    expect(ev.some((x) => x.kind === 'constructQueued' && x.structType === w.berm)).toBe(true);
    // Three tiles, a structure on each: the run went down whole.
    expect([w.sim.structureAt(6, 3), w.sim.structureAt(6, 4), w.sim.structureAt(6, 5)].every((s) => s >= 0)).toBe(true);
  });

  it('in a mixed order the dozer leads and builds; the engineer beside it is passed over and keeps no site', () => {
    const w = world();
    const e = w.sim.spawn(w.eng, 0, fx.from(4.5), fx.from(6.5));
    const d = w.sim.spawn(w.dozer, 0, fx.from(4.5), fx.from(8.5));
    w.sim.queueCommand({ kind: 'construct', ids: [e, d], structType: w.berm, x: 6, y: 3, dir: 1, len: 3 });
    const ev = run(w.sim, 1);
    const queued = ev.find((x): x is Extract<SimEvent, { kind: 'constructQueued' }> => x.kind === 'constructQueued');
    expect(queued?.builder).toBe(d); // the lowest QUALIFYING id, though the engineer's is lower
    expect(w.sim.state.buildSite[d]).toBeGreaterThanOrEqual(0);
    expect(w.sim.state.buildSite[e]).toBe(-1);
  });

  it('an engineer sent to a dozer\'s open berm site does not join it', () => {
    const w = world();
    const d = w.sim.spawn(w.dozer, 0, fx.from(4.5), fx.from(8.5));
    w.sim.queueCommand({ kind: 'construct', ids: [d], structType: w.berm, x: 6, y: 3, dir: 1, len: 3 });
    run(w.sim, 1);
    const e = w.sim.spawn(w.eng, 0, fx.from(4.5), fx.from(6.5));
    w.sim.queueCommand({ kind: 'construct', ids: [e], structType: w.berm, x: 6, y: 3, dir: 1, len: 3 });
    const ev = run(w.sim, 1);
    expect(ev.some((x) => x.kind === 'constructRefused' && x.reason === 'no_builder')).toBe(true);
    expect(w.sim.state.buildSite[e]).toBe(-1);
  });

  it('control: the same engineer lays wire, which carries no blade rule', () => {
    const w = world();
    const e = w.sim.spawn(w.eng, 0, fx.from(4.5), fx.from(6.5));
    w.sim.queueCommand({ kind: 'construct', ids: [e], structType: w.wire, x: 6, y: 3, dir: 1, len: 3 });
    const ev = run(w.sim, 1);
    expect(ev.some((x) => x.kind === 'constructQueued' && x.builder === e)).toBe(true);
    expect(w.sim.state.buildSite[e]).toBeGreaterThanOrEqual(0);
  });

  it('control: a dozer is still an ordinary builder; the rule narrows blade work and widens nothing', () => {
    const w = world();
    const d = w.sim.spawn(w.dozer, 0, fx.from(4.5), fx.from(6.5));
    w.sim.queueCommand({ kind: 'construct', ids: [d], structType: w.wire, x: 6, y: 3, dir: 1, len: 3 });
    const ev = run(w.sim, 1);
    expect(ev.some((x) => x.kind === 'constructQueued' && x.builder === d)).toBe(true);
  });
});

describe('GH-73 B4: blade work in the runtime (who builds, and what the dock says)', () => {
  function runtime(force: { unit: string; count: number; at: [number, number] }[]): { sim: Sim; rt: MissionRuntime } {
    const sim = new Sim({ seed: 0x734, width: W, height: H, capacity: 16 });
    const ids = new Map<string, number>([
      [ENGINEER.id, sim.addUnitType(ENGINEER)],
      [DOZER.id, sim.addUnitType(DOZER)],
    ]);
    sim.addStructureType(BERM);
    sim.addStructureType(WIRE);
    const m: MissionJson = {
      id: 'blade_mission',
      map: { file: 'none' },
      ledger: { requires: [], produces: [] },
      objectives: [{ id: 'win', type: 'destroy_all', primary: true }],
      starting_force: force,
      enemy: { garrison: [] },
      resources: { logistics_start: 1000, intel_start: 0 },
      field_works: { bw_berm: 12, bw_wire: 12 },
    };
    const rt = new MissionRuntime(sim, m, {
      typeIdOf: (u) => {
        const t = ids.get(u);
        if (t === undefined) throw new Error(`unknown unit ${u}`);
        return t;
      },
      markers: {},
      zones: {},
    });
    rt.start();
    return { sim, rt };
  }

  it('with engineers only, the berm reads needs_blade, at the dock and at a tile; wire is ready', () => {
    const { rt } = runtime([{ unit: ENGINEER.id, count: 2, at: [4, 6] }]);
    expect(rt.constructReason('bw_berm')).toBe('needs_blade');
    expect(rt.constructReason('bw_berm', 6, 3, undefined, 0, 1, 3)).toBe('needs_blade');
    expect(rt.constructReason('bw_wire', 6, 3, undefined, 0, 1, 3)).toBe(null);
  });

  it('with a dozer in the force the berm is ready, and the request goes to the dozer, not the nearer engineer', () => {
    const { sim, rt } = runtime([
      { unit: ENGINEER.id, count: 1, at: [6, 7] },
      { unit: DOZER.id, count: 1, at: [12, 9] },
    ]);
    expect(rt.constructReason('bw_berm', 6, 3, undefined, 0, 1, 3)).toBe(null);
    expect(rt.requestConstruct('bw_berm', 6, 3, undefined, 0, 1, 3)).toBe(true);
    const ev = sim.tick();
    const queued = ev.find((x): x is Extract<SimEvent, { kind: 'constructQueued' }> => x.kind === 'constructQueued');
    expect(queued).toBeDefined();
    expect(sim.unitTypes[sim.state.typeIdx[queued?.builder ?? -1]]?.id).toBe(DOZER.id);
  });

  it('a busy dozer (driving) is not picked: the berm reads needs_blade, until the dozer itself is named', () => {
    const { sim, rt } = runtime([
      { unit: ENGINEER.id, count: 1, at: [6, 7] },
      { unit: DOZER.id, count: 1, at: [12, 9] },
    ]);
    const dozer = [...Array(sim.entityCount).keys()].filter((i) => sim.unitTypes[sim.state.typeIdx[i]].id === DOZER.id);
    sim.queueCommand({ kind: 'move', ids: dozer, x: fx.from(14.5), y: fx.from(2.5) });
    sim.tick();
    expect(sim.state.moving[dozer[0]]).toBe(1);
    expect(rt.constructReason('bw_berm', 6, 3, undefined, 0, 1, 3)).toBe('needs_blade');
    expect(rt.constructReason('bw_berm', 6, 3, dozer, 0, 1, 3)).toBe(null);
  });

  it('naming only the engineer for a berm falls back to the idle dozer, as any named list with nobody able does', () => {
    const { sim, rt } = runtime([
      { unit: ENGINEER.id, count: 1, at: [6, 7] },
      { unit: DOZER.id, count: 1, at: [12, 9] },
    ]);
    const eng = [...Array(sim.entityCount).keys()].filter((i) => sim.unitTypes[sim.state.typeIdx[i]].id === ENGINEER.id);
    // A named builder list that holds nobody able falls back to the nearest idle carrier (the runtime's own rule), and the
    // idle carrier for blade work is the dozer: so the order is still placed, with the dozer.
    expect(rt.constructReason('bw_berm', 6, 3, eng, 0, 1, 3)).toBe(null);
  });
});
