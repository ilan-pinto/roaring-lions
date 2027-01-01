import { describe, expect, it } from 'vitest';
import {
  FM_SEED,
  ORDERS_SEED,
  RELIEF_SEED,
  RUN_SEED,
  SETUP_SEED,
  setupDrive,
  setupSetup,
  ordersDrive,
  formationDrive,
  formationSetup,
  ordersSetup,
  reliefDrive,
  reliefSetup,
  runDrive,
  runSetup,
} from './golden-worlds.test-helper';
import { HASH_SEED, hashWord } from './hash';
import { ECONOMY_WORLD, RELIEF_WORLD, type RuntimeWorld } from './snapshot-witness-worlds.test-helper';
import { rowsOf } from './snapshot-schema';
import { encodeSim, internals, type Typed } from './snapshot';
import { configDiff, forkWitness, forkWitnessSeries, stateRowsMoved, type ForkVerdict, type WitnessWorld } from './snapshot-witness';
import type { Sim } from './sim';

// The fork witness on the three runtime-free golden worlds (net sim snapshot S1,
// Task 5): restore a world at tick T onto a fresh one, drive both with the same
// inputs, and require the hash equal at every hash tick AND the canonical
// encodings byte-equal at the end. The routine is `snapshot-witness.ts`, a
// non-test module, so tools/ runs the same proof on the versus worlds.

const HORIZON = 200;
const HASH_EVERY = 20;

interface World extends WitnessWorld {
  readonly sim: Sim;
}

interface Golden {
  readonly name: string;
  readonly ticks: number;
  readonly build: () => World;
  readonly drive: (w: World, t: number) => void;
  /** Three snapshot ticks for the poison check. */
  readonly poisonAt: readonly number[];
  /** Whether the poison check must find an unkeyed pool slot to garble (only the battle has any). */
  readonly poisonsPool: boolean;
}

const GOLDEN: readonly Golden[] = [
  {
    name: 'the 1000-tick battle',
    ticks: 1000,
    build: () => runSetup(RUN_SEED),
    drive: (w, t) => runDrive(w.sim, t, (w as ReturnType<typeof runSetup>).ids),
    poisonAt: [300, 500, 700],
    poisonsPool: true,
  },
  {
    name: 'the relief replay (900 ticks)',
    ticks: 900,
    build: () => reliefSetup(RELIEF_SEED, true),
    drive: (w, t) => reliefDrive(w.sim, t, (w as ReturnType<typeof reliefSetup>).up),
    poisonAt: [100, 300, 600],
    poisonsPool: false,
  },
  {
    name: 'the orders replay (900 ticks)',
    ticks: 900,
    build: () => ordersSetup(ORDERS_SEED),
    drive: (w, t) => ordersDrive(w.sim, t, (w as ReturnType<typeof ordersSetup>).ids),
    poisonAt: [50, 300, 600],
    poisonsPool: false,
  },
  {
    // GH-976: the set-up replay (SETUP_WORLD_PIN's world). Ready at 20 and 40 arms the early bell at 140: the only replay in
    // which `setupUntil` and `readyMask` move, with the region clamp and weapons tight holding units at every cut before it.
    name: 'the set-up replay (800 ticks)',
    // The pinned replay is 600; the fork loop wants more than ten cuts of 200 ticks, so the fight just goes on to 800.
    ticks: 800,
    build: () => setupSetup(SETUP_SEED),
    drive: (w, t) => setupDrive(w.sim, t, (w as ReturnType<typeof setupSetup>).ids),
    poisonAt: [30, 100, 139],
    poisonsPool: false,
  },
];

function fork(g: Golden, T: number, extra: { poison?: boolean; afterRestore?: (b: World, a: World) => void; mutate?: (b: World, a: World) => void } = {}): ForkVerdict<World> {
  return forkWitness<World>({ build: g.build, drive: g.drive, T, horizon: HORIZON, hashEvery: HASH_EVERY, ...extra });
}

function expectClean(v: Omit<ForkVerdict<World>, 'a'>, label: string): void {
  expect(v.configDifference, `${label}: a config row differs after the restore`).toBeNull();
  expect(v.roundTripEqualAtT, `${label}: the restored world does not re-encode to its own bytes`).toBe(true);
  expect(v.hashDivergedAt, `${label}: hash diverged`).toBeNull();
  expect(v.encodingEqualAtEnd, `${label}: encodings differ at the end (${v.firstDifference ?? ''})`).toBe(true);
}

describe('fork witness: restore at T, step 200 ticks, hash and encoding equal', () => {
  for (const g of GOLDEN) {
    it(`${g.name}: every T = 0, 50, 100, ... up to its end - 200`, () => {
      let forks = 0;
      for (let T = 0; T + HORIZON <= g.ticks; T += 50) {
        expectClean(fork(g, T), `${g.name} T=${T}`);
        forks++;
      }
      expect(forks).toBeGreaterThan(10);
    }, 60_000);
  }
});

describe('fork witness: the set-up replay, cut at every edge of the clock (GH-976)', () => {
  // 21: after side 1's Ready (20), before side 0's. 41: after both (the bell is armed for 140). 139 and 140: the tick before the
  // bell and the bell tick. 141: the first tick after it. Each restore must ring the bell on the same tick as the source.
  const set = GOLDEN[3];
  for (const T of [0, 19, 21, 41, 97, 139, 140, 141]) {
    it(`T=${T}: restored, the hash agrees every 20 ticks and the encodings agree at the end`, () => {
      expectClean(fork(set, T, { poison: true }), `set-up T=${T}`);
    });
  }

  it('after the cut the restored world has the same bell tick and Ready bits as the source', () => {
    const v = fork(set, 41, { poison: true });
    expect(v.b.sim.setupBellTick).toBe(140);
    expect(v.b.sim.setupReady(0)).toBe(true);
    expect(v.b.sim.setupReady(1)).toBe(true);
  });
});

describe('fork witness: scratch and unkeyed pool slots poisoned after the restore', () => {
  for (const g of GOLDEN) {
    it(`${g.name}: stays green at ${g.poisonAt.join(', ')}`, () => {
      let unkeyed = 0;
      for (const T of g.poisonAt) {
        const v = fork(g, T, { poison: true });
        unkeyed += v.garbledUnkeyedSlots;
        expectClean(v, `${g.name} poisoned T=${T}`);
      }
      // A poison check that garbles nothing proves nothing: say what it had to garble.
      if (g.poisonsPool) {
        expect(unkeyed, 'unkeyed pool slots garbled').toBeGreaterThan(0);
      }
    });
  }
});

// ---- the golden economy replays: the runtime is carried natively (snapshot S2, Task 4) --------
//
// The two replays that run a `MissionRuntime` for 2400 ticks, cut every 100 ticks (so at every moment their
// drivers act: builds, the rally, the raider's walk, the cancel, the order to the pass) and run 200 ticks
// after each, with everything the restore promises not to write poisoned, the runtime's `state` rows
// before the restore and its `scratch` rows after it. Their drivers make direct runtime calls
// (`requestBuild`, `setRally`, `cancelBuild`), so the witness drives BOTH worlds. The self-checks, the
// per-row poison checks and the corridor-field decision are in `snapshot-witness-runtime.test.ts`.

describe('fork witness: the golden economy replays carry their MissionRuntime', () => {
  for (const spec of [ECONOMY_WORLD, RELIEF_WORLD]) {
    it(`${spec.name}: T = 0, 100, ... 2200, 200 ticks each, runtime poisoned and restored`, () => {
      const Ts: number[] = [];
      for (let T = 0; T + HORIZON <= spec.ticks; T += 100) Ts.push(T);
      const verdicts = forkWitnessSeries<RuntimeWorld>({ ...spec.hooks, Ts, horizon: HORIZON, endTick: spec.ticks, poison: true });
      expect(verdicts.length).toBe(Ts.length);
      for (const v of verdicts) {
        expectClean(v, `${spec.name} T=${v.T}`);
        // A poison that garbled no runtime row proves nothing about the rows it names.
        expect(v.garbledRuntimeScratch.length, `${spec.name} T=${v.T}: runtime scratch rows garbled`).toBeGreaterThan(0);
        // The hash these forks compared is the one with the runtime folded in.
        expect(v.b.runtime, `${spec.name} T=${v.T}: the forked world has a runtime`).toBeDefined();
      }
    }, 60_000);
  }
});

// ---- the self-checks: a witness that cannot fail proves nothing -----------------------------
//
// Each applies ONE mutation to B right after the restore and requires the witness to FAIL
// (hash diverged, or encodings differ at the end). The mutations are the spec's 6.2 table; the
// reason they are permanent tests is CLAUDE.md's "every check gets an input that makes it fail".
// Each also prints whether the HASH alone noticed. That is information, never asserted: the
// hash's blindness depends on the world (spec 6.2 saw `fieldByGoal` leave every hash equal).

const RUN = GOLDEN[0];

function fails(v: ForkVerdict<World>): boolean {
  return v.hashDivergedAt !== null || !v.encodingEqualAtEnd || !v.roundTripEqualAtT;
}

function report(label: string, v: ForkVerdict<World>): void {
  console.log(
    `self-check ${label}: ${v.hashDivergedAt !== null ? `the hash noticed (tick ${v.hashDivergedAt})` : 'the hash was BLIND'}; ` +
      `${v.encodingEqualAtEnd ? 'encodings equal' : `encodings differ (${v.firstDifference ?? '?'})`}`
  );
}

describe('fork witness: self-checks that must stay red', () => {
  it('the config check is wired to B: one openGrid byte flipped after the restore is reported', () => {
    const v = fork(RUN, 250, {
      afterRestore: (b) => {
        (internals(b.sim).openGrid as Uint8Array)[7] ^= 1;
      },
    });
    expect(v.configDifference, 'configDiff compared A with something other than B').toBe('openGrid[7]');
  });

  it('fieldByGoal emptied: the encoding differs by the end (the hash stays equal)', () => {
    const v = fork(RUN, 250, {
      mutate: (b) => {
        for (const m of internals(b.sim).fieldByGoal as Map<number, number>[]) m.clear();
      },
    });
    report('fieldByGoal emptied', v);
    expect(fails(v)).toBe(true);
  });

  it('fieldLastIssued zeroed: the encoding differs by the end', () => {
    const v = fork(RUN, 250, {
      mutate: (b) => {
        (internals(b.sim).fieldLastIssued as number[]).fill(0);
      },
    });
    report('fieldLastIssued zeroed', v);
    expect(fails(v)).toBe(true);
  });

  it('rng.state reset to the fresh seed: the hash fails at the first hash tick', () => {
    const T = 300;
    const fresh = RUN.build();
    const v = fork(RUN, T, {
      mutate: (b) => {
        (internals(b.sim).rng as { state: Uint32Array }).state.set((internals(fresh.sim).rng as { state: Uint32Array }).state);
      },
    });
    report('rng.state reset', v);
    expect(fails(v)).toBe(true);
    expect(v.hashDivergedAt, 'the hash covers the RNG words, so it sees this at once').not.toBeNull();
    expect(v.hashDivergedAt as number).toBeLessThanOrEqual(T + HASH_EVERY);
  });

  it('trail zeroed at T = 300 of the 1000-tick world, which digs from tick 0', () => {
    const v = fork(RUN, 300, {
      mutate: (b) => {
        (internals(b.sim).trail as Uint8Array).fill(0);
      },
    });
    report('trail zeroed', v);
    expect(fails(v)).toBe(true);
  });
});

describe('config check: every config row of A equals B after the restore', () => {
  it('two worlds from one setup agree, and a change to a typed, scalar or table row is named', () => {
    const a = RUN.build().sim;
    expect(configDiff(a, RUN.build().sim)).toBeNull();

    const typed = RUN.build().sim;
    (internals(typed).openGrid as Uint8Array)[7] ^= 1;
    expect(configDiff(a, typed)).toBe('openGrid[7]');

    const scalar = RUN.build().sim;
    internals(scalar).seed = (internals(scalar).seed as number) + 1;
    expect(configDiff(a, scalar)).toMatch(/^seed: /);

    const table = RUN.build().sim;
    (internals(table).structureTypes as unknown[]).push({ id: 'extra' });
    expect(configDiff(a, table)).toBe('structureTypes: differs by JSON');

    // `tnTiles` is a Set<number>[]: JSON alone writes every Set as {}, so only the replacer sees this.
    const tiles = RUN.build().sim;
    const set = (internals(tiles).tnTiles as Set<number>[])[0];
    expect(set.size, 'the battle digs, so route 0 has tiles').toBeGreaterThan(0);
    const first = Array.from(set)[0];
    set.delete(first);
    set.add(first + 1_000_000);
    expect(configDiff(a, tiles)).toBe('tnTiles: differs by JSON');
  });
});

// ---- the series runner: one A, many forks ---------------------------------------------------

// Measured (26 Oct): the "hands the hooks A" and "a mutation applied to one fork" tests take 0.44-0.55 s,
// alone or inside the file, at load average ~14. Both hit the default 5 s limit under a load average of
// ~100 (a full `pnpm test` beside other streams): >10x slower. 60 s is the limit the other tests in this
// file already use, ~120x the unloaded time. No assertion depends on it.
const SERIES_TIMEOUT_MS = 60_000;
describe('fork witness series: one run of A, a fork at every T', () => {
  const Ts = [0, 100, 200, 300, 400, 500, 600, 700, 800];
  const END = 1000;
  const series = (extra: { poison?: boolean; afterRestore?: (b: World, a: World) => void; mutate?: (b: World, a: World) => void } = {}) =>
    forkWitnessSeries<World>({ build: RUN.build, drive: RUN.drive, Ts, horizon: HORIZON, hashEvery: HASH_EVERY, tailFrom: 300, endTick: END, ...extra });

  it('gives the verdicts of separate forkWitness calls at the same T, the tail last', () => {
    const verdicts = series({ poison: true });
    expect(verdicts.map((v) => v.T)).toEqual([...Ts, 300]);
    expect(verdicts.map((v) => v.horizon)).toEqual([...Ts.map(() => HORIZON), END - 300]);
    for (const v of verdicts) {
      const one = forkWitness<World>({ build: RUN.build, drive: RUN.drive, T: v.T, horizon: v.horizon, hashEvery: HASH_EVERY, poison: true });
      expectClean(v, `series T=${v.T} horizon=${v.horizon}`);
      expect(v.hashDivergedAt, `T=${v.T} horizon=${v.horizon}`).toBe(one.hashDivergedAt);
      expect(v.encodingEqualAtEnd, `T=${v.T} horizon=${v.horizon}`).toBe(one.encodingEqualAtEnd);
      expect(v.configDifference).toBe(one.configDifference);
      expect(v.garbledUnkeyedSlots).toBe(one.garbledUnkeyedSlots);
    }
  }, 60_000);

  it('hands the hooks A at exactly tick T, and B restored to T', () => {
    const seen: string[] = [];
    series({
      afterRestore: (b, a) => {
        seen.push(`restore a=${a.sim.tickCount} b=${b.sim.tickCount}`);
      },
      mutate: (b, a) => {
        seen.push(`mutate a=${a.sim.tickCount} b=${b.sim.tickCount}`);
      },
    });
    const cuts = [...Ts, 300];
    // Forks cut at the same T run in the order given, so the pairs interleave only per fork.
    expect(seen.length).toBe(cuts.length * 2);
    for (const T of cuts) {
      expect(seen).toContain(`restore a=${T} b=${T}`);
      expect(seen).toContain(`mutate a=${T} b=${T}`);
    }
   }, SERIES_TIMEOUT_MS);

  it('a mutation applied to one fork turns that fork red and no other', () => {
    const verdicts = series({
      mutate: (b) => {
        if (b.sim.tickCount === 500) (internals(b.sim).trail as Uint8Array).fill(0);
      },
    });
    const red = verdicts.filter((v) => v.hashDivergedAt !== null || !v.encodingEqualAtEnd).map((v) => `${v.T}/${v.horizon}`);
    // T=500 at horizon 200, and nothing else: the tail fork starts at 300.
    expect(red).toEqual(['500/200']);
   }, SERIES_TIMEOUT_MS);

  it('refuses a plan that does not fit: descending Ts, or a fork running past endTick', () => {
    const base = { build: RUN.build, drive: RUN.drive, horizon: 10, hashEvery: 5 };
    expect(() => forkWitnessSeries<World>({ ...base, Ts: [20, 10], endTick: 100 })).toThrow(/ascending/);
    expect(() => forkWitnessSeries<World>({ ...base, Ts: [95], endTick: 100 })).toThrow(/does not fit/);
    expect(() => forkWitnessSeries<World>({ ...base, Ts: [], tailFrom: 101, endTick: 100 })).toThrow(/does not fit/);
  });
});

// ---- the row census -------------------------------------------------------------------------

describe('stateRowsMoved: which rows differ from the base now', () => {
  it('reports posX, trail and the pool moved by tick 500, and smoke and elevation not', () => {
    const base = RUN.build();
    const w = RUN.build();
    for (let t = 0; t < 500; t++) {
      RUN.drive(w, t);
      w.sim.tick();
    }
    const moved = stateRowsMoved(base.sim, w.sim);
    for (const name of ['posX', 'trail', 'tickCount', 'rng', 'fieldByGoal', 'pendingEvents']) {
      expect(moved.has(name), `${name} moved`).toBe(true);
    }
    // The golden battle lays no smoke and has flat ground.
    for (const name of ['smoke', 'elevation', 'patrolLegIds']) expect(moved.has(name), `${name} unmoved`).toBe(false);
    expect(stateRowsMoved(base.sim, RUN.build().sim).size, 'two tick-0 worlds of one setup agree on every row').toBe(0);
  });

  it('is empty if and only if the two encodings are byte-equal', () => {
    const bytesEqual = (x: Uint8Array, y: Uint8Array): boolean => x.length === y.length && x.every((v, i) => v === y[i]);
    const at = (ticks: number): Sim => {
      const w = RUN.build();
      for (let t = 0; t < ticks; t++) {
        RUN.drive(w, t);
        w.sim.tick();
      }
      return w.sim;
    };
    const zero = at(0);
    const later = at(500);
    const differ = stateRowsMoved(zero, later);
    expect(differ.size, 'tick 0 and tick 500 differ in some row').toBeGreaterThan(0);
    expect(bytesEqual(encodeSim(zero), encodeSim(later)), 'and in the bytes').toBe(false);
    const same = stateRowsMoved(zero, at(0));
    expect(same.size, 'tick 0 against tick 0 moves no row').toBe(0);
    expect(bytesEqual(encodeSim(zero), encodeSim(at(0))), 'and the bytes are equal').toBe(true);
  });

  it('names each typed state row on its own: one element changed is one row moved and different bytes', () => {
    const base = RUN.build().sim;
    const baseBytes = encodeSim(base);
    let checked = 0;
    for (const row of rowsOf('state')) {
      if (row.kind.t !== 'typed') continue;
      const w = RUN.build().sim;
      const col = internals(w)[row.name] as Typed;
      if (col.length === 0) continue;
      col[0] = col[0] + 1;
      const moved = stateRowsMoved(base, w);
      expect(moved.has(row.name), `${row.name} reported moved`).toBe(true);
      // `blockedVehicleMask` is `blocked` itself on a map with no boulders: both names move together.
      expect(moved.size, `${row.name}: rows moved ${Array.from(moved).join(',')}`).toBe(col === (internals(w).blocked as Typed) || col === (internals(w).blockedVehicleMask as Typed) ? 2 : 1);
      expect(encodeSim(w).some((v, i) => v !== baseBytes[i]), `${row.name}: bytes differ`).toBe(true);
      checked++;
    }
    expect(checked, 'typed state rows exercised').toBeGreaterThan(100);
  });
});

// ---- the format pin -------------------------------------------------------------------------

describe('snapshot format pin', () => {
  it('the bytes of the 1000-tick world at tick 500 are pinned', () => {
    const w = RUN.build();
    for (let t = 0; t < 500; t++) {
      RUN.drive(w, t);
      w.sim.tick();
    }
    const bytes = encodeSim(w.sim);
    let h = HASH_SEED;
    for (let i = 0; i < bytes.length; i++) h = hashWord(h, bytes[i]);
    // Pin. `hashWord` folded over every byte of `encodeSim` (one byte per word), unsigned. The
    // bytes are canonical (one state, one string, any engine), so this is the same number on every
    // machine. It moves ONLY in a commit that changes the format or the set of `state` rows on
    // purpose (a row added, removed, reordered or reclassed in snapshot-schema.ts, or a layout
    // change in snapshot.ts), and that commit says "Was <n>." and why. It also moves when sim
    // behaviour changes the state at tick 500. That is not the same trigger as the golden hash:
    // the bytes cover unhashed `state` rows too (the pool keys, fieldLastIssued), so a change to
    // those moves this pin and leaves the golden hash alone, and the other way round.
    // Was 923693936. The header gained hasRuntime (u8) and the runtime schema digest (u32) in its fixed block
    // (snapshot S2): this world has no runtime, so the only change is five zero bytes at offsets 39-43. Cutting
    // exactly those five bytes out of the new bytes reproduces 923693936.
    // Was 3686246844 (main, S2's header) and 1168014221 (GH-421's appended separation rows): both together,
    // read off a fresh run. With the separation rows taken out of the table it reads 3686246844 again.
    // Was 2452666963. GH-859 P1a (combat formations) appended nine `state` columns (fmGroup, restFacing,
    // fmArrive and the six per-row fg* columns, FORMATION_ROWS 32) and the `fmLive` scalar to the table; they
    // are encoded even when empty, and this world orders no formation. With those rows taken out of
    // snapshot-schema.ts the same run reads 2452666963 again, so the move is exactly the new rows and nothing
    // else (the GH-421 method). 3512584427 is read off a fresh run.
    // Was 3512584427. GH-859 P1b (Task 2) appended fourteen `state` columns (ten per-row fg* and four per-unit
    // fm*: fgLegs fgRelease fgDress fgQuiet fgAtCp fgAway fgCalled fgPace fgCallX fgCallY fmLeg fmDuty fmHomeX
    // fmHomeY), encoded even when empty; this world orders no formation. With those fourteen rows cut from
    // snapshot-schema.ts the same run reads 3512584427 again, so the move is exactly the new rows. 128788725 is
    // read off a fresh run.
    // Was 128788725. GH-972 (group orders that spread) appended one `state` column (spreadGoal) and the
    // `spreadLive` scalar after `garrisonGoal`, encoded even when empty; this world gives no spread order. With
    // those two rows cut from snapshot-schema.ts the same run reads 128788725 again, so the move is exactly the
    // new rows. 3624532085 is read off a fresh run.
    // Was 3624532085. GH-972 review: the group-order ledger became two reusable scratch buffers (ledReserved,
    // ledHeld, `scratch` rows after spreadLive), and the format digest covers scratch rows too. With those two
    // rows cut the same run reads 3624532085 again. 3423221345 is read off a fresh run.
    // Was 3423221345. GH-976 camp exits appended two `state` columns (stExitX, stExitY, Int16Array x 256, the authored
    // structure exit override, -1 = none; unhashed static setup data), encoded even when no exit is set. With those two
    // rows cut from snapshot-schema.ts the same run reads 3423221345 again, so the move is exactly the new rows.
    // 166735965 is read off a fresh run.
    // Was 166735965. GH-884 (APS stock) appended three `state` rows (apsReserveLeft, apsRearmClock, Int32Array x capacity,
    // and the `apsStockLive` scalar), encoded even when no type carries a reserve. With those three rows cut from
    // snapshot-schema.ts the same run reads 166735965 again (watched), so the move is exactly the new rows. 355222469 is
    // read off a fresh run. The golden hash did not move: nothing folds the columns until a type declares `reserve`.
    // Was 355222469. GH-976 (capture the flag v2 set-up) appended three `state` rows (setupLive, setupUntil, readyMask,
    // scalars) and one `config` row (setupRegion, Int8Array x cells; the format digest covers it), present even when no world begins a set-up. With those
    // four rows cut from snapshot-schema.ts the same run reads 355222469 again (watched), so the move is exactly the new
    // rows. 1873871182 is read off a fresh run. The golden hash did not move: nothing folds the block until `beginSetup`.
    // Was 1873871182. GH-976 WP3 (the set-up kit) appended three `state` rows (kitLeft Int16Array x 6, kitPlaced Int16Array x 2,
    // stKit Int8Array x 256) and two `config` rows (kitStructType Int16Array x 3, kitBans, an array), present even when no world
    // sets a kit. With those five rows cut from snapshot-schema.ts the same run reads 1873871182 again (watched), so the move is
    // exactly the new rows. 3026783768 is read off a fresh run. The golden hash did not move: nothing folds the kit until `beginSetup`.
    // Was 3026783768. GH-1360 S5a-1 (foot separation groundwork) appended four rows, three `scratch` (sepFootHead,
    // sepFootN, sepOff) and one `config` (sepFootCols), and no `state` row; the header's schema digest covers every
    // row, so only those digest bytes move. With the four rows cut from snapshot-schema.ts the same run reads
    // 3026783768 again (watched), so the move is exactly the new rows. 3165750916 is read off a fresh run. The golden
    // hash did not move: nothing new folds into hash().
    // Was 3165750916. GH-1438 E1 (the compound gate) appended four `state` rows (stGateState Uint8Array x 256, stGateTimer
    // and stGateHold Int32Array x 256, and the `gateLive` scalar), encoded even when no gate is raised. With those four rows
    // cut from snapshot-schema.ts the same run reads 3165750916 again (watched), so the move is exactly the new rows.
    // 2772551002 is read off a fresh run. The golden hash did not move: nothing folds the block until a gate is raised.
    // Was 2772551002. GH-1438 E6 (fires on civilians) appended two `state` rows (civFire Uint8Array x capacity, and the
    // `civFireLive` scalar), encoded even when nothing is flagged. With those two rows cut from snapshot-schema.ts the
    // same run reads 2772551002 again (watched), so the move is exactly the new rows. 303144036 is read off a fresh run.
    // The golden hash did not move: nothing folds the column until a shooter is flagged.
    // Was 3851689548 on dev (after GH-66 S1's two rows; 303144036 before them). GH-1896 (the aircraft-only end rule) then appended one `config` row (airOnlyGrace, a scalar: never encoded, it moves only the schema digest) and one `state` row
    // (airOnlySince, Int32Array x 2), encoded even when the rule is off. With those two rows cut from snapshot-schema.ts the same run
    // reads 3851689548 again (watched), so the move is exactly the new rows. 636250187 is read off a fresh run. The golden hash did not
    // move: nothing folds the clocks until a room switches the rule on.
    // Was 636250187. GH-1360 S5b (VEHICLE_TO_INFANTRY_GAP 1 -> 2): the 1000-tick world's plain mixed group orders seat their infantry one row further back, so positions at tick 500
    // differ (the golden flat hash moves with them). With the constant put back to 1 the same run reads 636250187 again (watched), so the move is exactly the gap and no schema row.
    // 2028762725 is read off a fresh run.
    // Was 2028762725. GH-7 S1 (mission-declared explosive devices) appended one `config` row (deviceTypes, never encoded: it moves
    // only the schema digest) and eight `state` rows (dvAlive, dvX, dvY, dvType, dvOwner and dvRng, MAX_DEVICES long each, and the
    // dvCount and devLive scalars), encoded even when no device is placed. With those nine rows cut from snapshot-schema.ts the same
    // run reads 2028762725 again (watched), so the move is exactly the new rows. 1814286655 is read off a fresh run. The golden hash
    // did not move: nothing folds the device block until a device is placed.
    // Was 1814286655. GH-7 S2 (the device contact ladder) appended two `state` rows, dvContact and dvContactState (2 x MAX_DEVICES
    // each), encoded even when no device is placed. With those two rows cut the same run reads 1814286655 again (watched).
    // 558364715 is read off a fresh run. The golden hash did not move.
    // Was 558364715. GH-7 S3 (the defuse order) appended two `state` rows, defuseOrder and defuseTicks (capacity long each), encoded on
    // every world. With those two rows cut the same run reads 558364715 again (watched). 2064342710 is read off a fresh run.
    // Was 2064342710. GH-298 (officers, build plan GH-2796 S3), after the device rows, appended sixteen rows at once: fourteen per-unit `state` columns
    // (auraSuppDecay, auraRoutTicks, auraDistribute, auraWorkRate, auraBuildRate, auraSigMult, ordCharges and ordCooldown at
    // capacity x 2, sigBoostUntil, assaultUntil, recoverUntil, digSettle, dugIn, bornOfOfficer), the `officerLive` scalar (state)
    // and `firstEngager` (scratch: in the schema digest only). The state rows are encoded even when no officer exists, and this
    // world fields none. With those sixteen rows cut from snapshot-schema.ts the same run reads 2064342710 again (watched), so
    // the move is exactly the new rows. 3495666988 is read off a fresh run. No golden hash moved: nothing folds the block, and
    // nothing reads a column, until an officer spawns.
    // Was 3495666988. GH-3016 (weapon magazines) appended two `state` rows, storesLeft (Int32Array, capacity x 2) and the `storesLive`
    // scalar, encoded even when no type has a magazine. With those two rows cut from snapshot-schema.ts the same run reads 3495666988
    // again (watched), so the move is exactly the new rows. 1082374578 is read off a fresh run. No golden hash moved.
    // Was 3495666988. GH-3031 S1 (the player's breach) appended two `state` rows, `demoMode` (capacity long) and the `breachLive`
    // scalar, encoded on every world, and one `config` row, `breachOpen` (in the schema digest only). With the three rows cut
    // from snapshot-schema.ts the same run reads 3495666988 again (watched), so the move is exactly the new rows. 3427402208 is
    // read off a fresh run. No golden hash moved: this world is built without the option, so it takes no breach order and nothing
    // folds the column.
    // Was 2028762725. GH-18 B1 (surrender and prisoners, GH-2813) added seven `state` rows after `routed` (prisoner, rearSent,
    // prisonerBy, prisonerGuard, lastHostileTick, surrenderExempt and the `surrenderLive` scalar), encoded even when surrender
    // is off. With those seven rows cut from snapshot-schema.ts the same run reads 2028762725 again (watched), so the move is
    // exactly the new rows. 4122758642 is read off a fresh run. The golden hash did not move: nothing folds the block until
    // `enableSurrender()`, and nothing calls it yet.
    // Was 2028762725. GH-73 B1 (runs and the anchor seal) appended seven `state` rows (siteDir Int8Array x 8, siteLen and siteCursor
    // Uint8Array x 8, the `runLive` scalar, sealAnchorTile Int32Array x 128, and the sealAnchorCount and sealAnchorSkipped scalars)
    // and three `scratch` rows (sealBar, anchorBefore, anchorAfter), encoded even when no run is laid. With those ten rows cut from
    // snapshot-schema.ts the same run reads 2028762725 again (watched), so the move is exactly the new rows. 840261824 is read off a
    // fresh run. The golden hash did not move: nothing folds the block until a run is queued.
    // Was 840261824. GH-73 B5 (the foot cost, GH-66 S4) appended two `state` rows (footCost Uint8Array x cells, and the
    // `footCostLive` scalar), encoded even when no costed barrier stands. With those two rows cut from snapshot-schema.ts the
    // same run reads 840261824 again (watched), so the move is exactly the new rows. 3098971302 is read off a fresh run. The
    // golden hash did not move: nothing folds the column until a costed barrier is raised.
    // Was 3495666988. GH-2962 appended one `scratch` row (sepGoalCap, in the schema digest only). With that row cut from
    // snapshot-schema.ts the same run reads 3495666988 again (watched), so the move is exactly the row. 1301171655 is read off a
    // fresh run. No golden hash moved.
    // Was 1301171655. GH-2990 (the pass-through rule) appended four `state` rows: sepThru (capacity long), its hash latch
    // sepThruLive, and sepThruX and sepThruY (where a stop was last refused), encoded on every world. With those four rows cut
    // from snapshot-schema.ts the same run reads 1301171655 again (watched), so the move is exactly the rows. 3533060981 is read
    // off a fresh run. No golden hash moved: nothing folds the columns until the rule has refused a stop.
    // Was 1082374578. Save epoch 11, closed once on the joined tree (the rehearsal of 25 Dec 2026 on dev a7046a608: GH-3008's landing table with PR 3075, GH-3158, GH-3113 and GH-3126; the officers are not in it). 34 snapshot rows are appended (surrender and prisoners, the passing rule, repair, magazines and resupply, the breach, field works) and the runtime gains the surrender row kind, so an older mission save is refused once. The witness bytes pin, the one old-save pair, the runtime digest and the fingerprint are read here, each once; the credit ladder stands at 11269 (the old sum +42 over dev, GH-3158 -40, GH-3113 +40 on the sum). Rows appended: prisoner, rearSent, prisonerBy, prisonerGuard, lastHostileTick, surrenderExempt, surrenderLive, sepThru, sepThruLive, sepThruX, sepThruY, sepGoalCap, repairTarget, repairBy, repairStep, repairTicks, repairLive, storesLeft, storesLive, demoMode, breachOpen, breachLive, siteDir, siteLen, siteCursor, runLive, sealAnchorTile, sealAnchorCount, sealAnchorSkipped, sealBar, anchorBefore, anchorAfter, footCost, footCostLive. 915959718 is read off a fresh run.
    // Was 915959718. GH-2978 (a chase to a target with no route, the lead's ruling of 22 Dec 2026), joined to the closed epoch-11 tree on 26 Dec 2026. A unit ordered to attack a target its own ground does not reach drives to the nearest tile it can reach and holds there, where it used to drive at the target and grind on the wall with its leg live. No golden pin, tuning.ts export or content file moved, so the fingerprint stays; a shipped mission plays differently (bir_tarsha_4_clearance: every seed still won, with the same stars, and its times move by seconds) and four scratch snapshot rows move the schema digest, so a save made before it is refused either way and the change belongs inside epoch 11. Rows appended: reachFoot, reachVehicle, reachFootOk, reachVehicleOk. None is encoded: the only bytes that move are the four of the schema digest in the header. With those four rows cut from snapshot-schema.ts the same run reads 915959718 again (watched). 937504772 is read off a fresh run. No golden hash moved.
    // Was 937504772. GH-3282 (missile resupply S2) appended three `state` rows: auraRestock and restockClock (Int32Array, capacity long
    // each) and the `restockLive` scalar, encoded on every world. With those three rows cut from snapshot-schema.ts the same run reads
    // 937504772 again (watched), so the move is exactly the new rows. 3938442614 is read off a fresh run. No golden hash moved: nothing
    // folds the columns until a type with a magazine AND a type with a `restock_s` effect are both registered. The save epoch moves
    // with these rows (to 12) and is NOT closed by this change: it is closed once, on the joined tree.
    // Was 3938442614. Save epoch 12, closed once on the joined tree of 30 Dec 2026. Play changes for a save an earlier build made: a repair order holds a demolisher (GH-3290); a Shift move waits behind a defuse, a charge, a demolition or a breach (GH-3289, GH-3306); an order to go inside or aboard ends the old job (GH-3320), and one to a carrier ends the one to a house (GH-3331); a hull sent where a knocked-out hull stands gets past it (GH-3322); an aircraft down on its formation's call is released (GH-2415, GH-3254); First Light has wire outside its wall (GH-3271, data/missions/beit_sahwan_breach.json). Seven snapshot rows are appended, three for the restock (GH-3282) and four for the sortie (GH-3261), and one runtime row, tunnelsSeen (GH-3374), so an older mid-mission save is refused. Three golden pins are ADDED and none moved: WING_WORLD_PIN, the replay with a fixed-wing type in it (GH-3260), SORTIE_WORLD_PIN (GH-3261) and RESTOCK_WORLD_PIN (GH-3282). tuning.ts gains AIR_WANT_EGRESS, AIR_WANT_REARM and AIR_WANT_REARM_ORDERED. No shipped unit flies fixed-wing, has a sortie or restocks yet. Rows appended: auraRestock, restockClock, restockLive, sortieHome, sortieHomeX, sortieHomeY, sortieLive. 194989695 is read off a fresh run.
    // Was 194989695. GH-3293 (teams on foot on crossing courses) appended four `scratch` rows (sepCrsX, sepCrsY, sepDstX,
    // sepDstY: each foot-grid circle's course and the place it is bound for, rewritten at the top of every stepMovement).
    // They are not encoded; the header's schema digest covers every row of the table, and it is the only thing that moved:
    // with those four rows cut from snapshot-schema.ts the same run reads 194989695 again (watched). 94221712 is read
    // off a fresh run. No golden hash moved: this world has no two teams with bodies on crossing courses.
    // Was 94221712. the field-build budget (GH-2779), joined to dev with GH-3341. A side's group orders build at most half of FIELD_BUILD_BUDGET_CELLS (524,288 cells) of slot fields a tick; a member past it walks toward the order's point and gets its own field on a later tick. FIELD_BUDGET_WORLD_PIN and the tuning export are ADDED and no golden pin moved. Nine snapshot rows are appended, so the schema digest refuses a save an earlier build made; epoch 12 has not been released (v0.142.1 records 11), so the epoch stays 12, as it did for GH-2978's rows at 11. No scripted mission reaches the budget: all 82 mission worlds play as on dev, hash for hash. Rows appended: fbCells, fbSide, fpNext, fpFirst, fpLast, fpCount, fpTile, fpDomain, fpAnchor. 1243244905 is read off a fresh run.
    expect(h >>> 0).toBe(1243244905);
  });
});

// ---- the formation world (GH-859 P1a Task 4) -------------------------------------------------
//
// The 600-tick world that orders a Column, an Attack and an Ambush ring (golden-worlds.test-helper.ts,
// FORMATION_WORLD_PIN's replay), cut at the four moments the formation columns do something: while the
// ring is still walking, once every ring member has set its ambush stance and before the group has
// sprung, at the state after tick 444 (the group found by fire and MARKED, `fgPending` 1, the one column
// whose life crosses a tick boundary), and after it has sprung; and, since GH-859 P1b Task 3, in the middle
// of the march (the Column walking at the mortar's pace), in the middle of a dress (a member waiting
// with the dress clock running) and, since GH-859 P1b Task 4, in contact (the side-1 Column halted at 445,
// the Attack pressing from 542: state 3 with the quiet clock running). Measured on the scouting run below: the first ring member sets its
// stance at tick 196, the last at 344, and the group is marked at 445 (the side-1 riflemen find the ring
// by fire; it was 404 before the Column grew a slow member and the march began); the stances clear at the
// start of the following tick.
// Every formation column is `state` (none is `scratch`), so nothing here is poisoned that was not
// before; the proof is that each restored world agrees with the uninterrupted one at every hash tick
// of the next 200 and re-encodes to the same bytes.

interface FormationWorld extends World {
  readonly ids: ReturnType<typeof formationSetup>['ids'];
}
const FORMATION: Golden = {
  name: 'the formation world (1000 ticks)',
  ticks: 1000,
  build: () => formationSetup(FM_SEED),
  drive: (w, t) => formationDrive(w.sim, t, (w as FormationWorld).ids),
  poisonAt: [150, 350, 460],
  poisonsPool: false,
};

/** `UnitType.woundedTypeIdx` is a lazy cache the sim writes on a `unitTypes` config object at the first man to fall (GH-859 P1b Task 5
 *  gives this world wound content): A has it filled where a man has fallen, a fresh B has -1, which `configDiff` reads as a
 *  config row that differs. B asks the sim's own resolver for the types A has resolved (tools/src/net/snapshot-witness.ts,
 *  `resolveLazyConfig`, does the same for the matrix); the continued hash proves the index is the same. */
function resolveLazyConfig(b: World, a: World): void {
  const ta = internals(a.sim).unitTypes as { woundedTypeIdx: number }[];
  const tb = internals(b.sim).unitTypes as { woundedTypeIdx: number }[];
  const resolve = (internals(b.sim) as unknown as { woundedTypeOf: (t: unknown) => number }).woundedTypeOf.bind(b.sim);
  ta.forEach((t, i) => {
    if (t.woundedTypeIdx >= 0 && tb[i].woundedTypeIdx < 0) resolve(tb[i]);
  });
}
const forkFm = (T: number, extra: { poison?: boolean; mutate?: (b: World, a: World) => void } = {}): ForkVerdict<World> => fork(FORMATION, T, { afterRestore: resolveLazyConfig, ...extra });

describe('fork witness: the formation world, mid-march, mid-dress, before the ring arrives, after it arrives, after it springs, in contact', () => {
  it('scouting: the ring arms at tick 344 and is found at 445 (marks set); 100 is mid-pace, 110 mid-dress, 560 in contact', () => {
    const w = FORMATION.build() as FormationWorld;
    const it = internals(w.sim);
    const column = (w.ids.col as number[]).slice(0, 5);
    let firstArmed = -1;
    let allArmed = -1;
    let sprung = -1;
    let pendingAtCut: number[] = [];
    let contactAtCut: number[] = [];
    // GH-859 P1b Task 5: the calls. Ids: the Column's medic is col[6], the Attack's helicopter and drone are 20 and 21.
    const medic = (w.ids.col as number[])[6];
    const air = [20, 21];
    let medicOut: number[] = [];
    let medicHome: number[] = [];
    let sortieAtCut: number[] = [];
    let returnAtCut: number[] = [];
    let paceAtCut: number[] = [];
    let dressAtCut: number[] = [];
    for (let t = 0; t < FORMATION.ticks; t++) {
      FORMATION.drive(w, t);
      for (const e of w.sim.tick()) if (e.kind === 'formationSprung') sprung = w.sim.tickCount;
      if (firstArmed < 0 && w.ids.amb.some((i) => w.sim.ambushRadiusSqOf(i) > 0)) firstArmed = w.sim.tickCount;
      if (allArmed < 0 && w.ids.amb.every((i) => w.sim.ambushRadiusSqOf(i) > 0)) allArmed = w.sim.tickCount;
      // `fgPending` has a one-tick life across a tick boundary: set while the hit tick runs, consumed at
      // the top of the next one. The state after the 445th tick holds it set.
      if (w.sim.tickCount === 445) pendingAtCut = [(it.fgPending as Uint8Array)[2], (it.fgPending as Uint8Array)[16]];
      // In contact: the Attack (row 1) pressing (first contact id 6 at 451), the side-1 Column (row 16) halted. The Attack's
      // quiet clock counts ticks since its last exchange of fire; from 505 a member of the row fires every 4 ticks (the clock reads 1 at
      // tickCount 505, 509, ... 553, 557), so at 560 it is 4. (The other two rows are still being hit and restart theirs.)
      if (w.sim.tickCount === 560) {
        const st = it.fgState as Uint8Array;
        contactAtCut = [st[1], st[16], (it.fgQuiet as Uint16Array)[1], (it.fgCallX as Int32Array)[1]];
      }
      // Mid-rescue (250): the Column's medic is OUT, treating the man who went down at 180; mid-return (380): he is coming home.
      if (w.sim.tickCount === 250) medicOut = [(it.fmDuty as Uint8Array)[medic], (it.fgAway as Uint16Array)[0], (it.fmHomeX as Int32Array)[medic], (it.fmHomeY as Int32Array)[medic]];
      if (w.sim.tickCount === 380) medicHome = [(it.fmDuty as Uint8Array)[medic], (it.fgAway as Uint16Array)[0]];
      // Mid-sortie (700): the Attack's helicopter and drone are OUT, the call latched, home recorded; mid-return (965): both
      // are RETURN, the call over, still counted away, the quiet clock past its 200.
      if (w.sim.tickCount === 700) sortieAtCut = [...air.map((i) => (it.fmDuty as Uint8Array)[i]), (it.fgAway as Uint16Array)[1], (it.fgCalled as Uint8Array)[1], (it.fmHomeX as Int32Array)[20]];
      if (w.sim.tickCount === 965) returnAtCut = [...air.map((i) => (it.fmDuty as Uint8Array)[i]), (it.fgAway as Uint16Array)[1], (it.fgCalled as Uint8Array)[1], (it.fgQuiet as Uint16Array)[1]];
      // Mid-pace: the Column walks capped (fgPace 2293), every member still on its way to checkpoint 1.
      if (w.sim.tickCount === 100) paceAtCut = [(it.fgPace as Int32Array)[0], (it.fgLegs as Uint8Array)[0], ...column.map((i) => (it.moving as Uint8Array)[i])];
      // Mid-dress: one member waiting (duty 1) with the dress clock running; the mortar still on its way.
      if (w.sim.tickCount === 110) {
        dressAtCut = [(it.fgAtCp as Uint16Array)[0], (it.fgDress as Uint16Array)[0], (w.ids.col as number[]).filter((i) => (it.fmDuty as Uint8Array)[i] === 1).length];
      }
    }
    expect([firstArmed, allArmed, sprung]).toEqual([196, 344, 445]);
    // G-6 re-derivation (P1b Task 4): the ring's mark (row 2) was 1 and reads 3 (drill and call bit, 1 + 2); the side-1
    // Column (row 16) that fired first on it is marked 3 too (a halt drill) and was not marked before.
    expect(pendingAtCut, 'T = 445 cuts while two groups are marked and not yet consumed: the ring (row 2) and the side-1 Column (row 16), each drill + call').toEqual([3, 3]);
    // The Attack (row 1) at the T = 560 cut: pressing and in contact since 451 (a ground member, entity 6, at (38.5, 16.5): the call
    // point x 38.5 is 2523136 raw), its aircraft called at 452 and sent home at 945, so the mid-return cut is 965. The quiet clock
    // reads 4 because the row's members fire every 4 ticks through this stretch and the last exchange before the cut was at
    // tickCount 557 (it reads 1 there, then 2, 3, 4; probed tick by tick on the current world).
    expect(contactAtCut, 'T = 560 cuts in contact: the Attack and the Column in state 3, the Attack\'s quiet clock at 4 (it fires every 4 ticks, last at 557), its call point x 38.5').toEqual([3, 3, 4, 2523136]);
    expect(paceAtCut, 'T = 100 cuts mid-march: capped at 2293 raw, two checkpoints, all five moving').toEqual([2293, 2, 1, 1, 1, 1, 1]);
    // G-6 re-derivation (P1b Task 5): the cut was 170 with [1, 27, 1]. The Column has a medic and an ambulance now, the ambulance
    // (a fast vehicle) reaches checkpoint 1 first at tick 58, and the dress is released by the clock at 117; 170 is past it.
    expect(dressAtCut, 'T = 110 cuts mid-dress: one waiting, dressing for 52 ticks').toEqual([1, 52, 1]);
    expect(medicOut, 'T = 250 cuts mid-rescue: the medic OUT, one away, its home the checkpoint (8.5, 36.5) it was walking to').toEqual([2, 1, 557056, 2392064]);
    expect(medicHome, 'T = 380 cuts the medic coming home: RETURN, still counted away').toEqual([3, 1]);
    expect(sortieAtCut, 'T = 700 cuts mid-sortie: both OUT, two away, the call latched, the helicopter home at x 40.5').toEqual([2, 2, 2, 1, 2654208]);
    expect(returnAtCut, 'T = 965 cuts mid-return: both RETURN, two away, the call over, the quiet clock at 219').toEqual([3, 3, 2, 0, 219]);
  });

  for (const [label, T] of [
    ['early in the march, the pace cap live before the first arrival', 40],
    ['mid-pace, the Column capped at the mortar\'s step', 100],
    ['mid-approach', 150],
    ['mid-dress, a member waiting and the dress clock running', 110],
    ['after arrival, before the spring', 350],
    ['found, marks set and not yet consumed (fgPending 3 and 3)', 445],
    ['after the spring', 460],
    ['in contact, the Attack pressing and the Column halted (state 3, the quiet clock running)', 560],
    ['mid-rescue, the Column\'s medic OUT with his home recorded (duty 2)', 250],
    ['the medic coming home (duty 3)', 380],
    ['mid-sortie, the Attack\'s helicopter and drone OUT (duty 2, the call latched)', 700],
    ['mid-return, both RETURN (duty 3, the call over)', 965],
  ] as const) {
    it(`${label} (T = ${T}): every hash tick of the next 200 agrees, and so do the bytes`, () => {
      expectClean(forkFm(T), `${FORMATION.name} T=${T}`);
      expectClean(forkFm(T, { poison: true }), `${FORMATION.name} poisoned T=${T}`);
    }, 60_000);
  }

  it('every T = 0, 50, ... 400', () => {
    let forks = 0;
    for (let T = 0; T <= 400; T += 50) {
      expectClean(forkFm(T), `${FORMATION.name} T=${T}`);
      forks++;
    }
    expect(forks).toBe(9);
  }, 60_000);

  // Self-checks: the witness must go red when a formation column is lost across the restore.
  it('a member lost from its group after the restore turns the fork red (T = 350)', () => {
    const v = forkFm(350, {
      mutate: (b) => {
        const ring = (b as FormationWorld).ids.amb[0];
        (internals(b.sim).fmGroup as Int16Array)[ring] = -1;
      },
    });
    expect(fails(v)).toBe(true);
    expect(v.hashDivergedAt, 'the formation block is in the hash').not.toBeNull();
  });

  it('the one-tick mark lost after the restore turns the fork red (T = 445, fgPending set)', () => {
    const v = forkFm(445, {
      mutate: (b) => {
        (internals(b.sim).fgPending as Uint8Array).fill(0);
      },
    });
    expect(fails(v)).toBe(true);
  });

  // GH-859 P1b Task 3: one self-check per column the new cuts assert (the cut must see the column, else it is re-picked).
  for (const [label, T, column, set] of [
    ['the pace cap, before the first arrival', 40, 'fgPace', 0],
    ['a member\'s leg, before the first arrival', 40, 'fmLeg', 0],
    ['the pace cap', 100, 'fgPace', 0],
    ['the checkpoint count', 100, 'fgLegs', 0],
    ['a member\'s leg', 100, 'fmLeg', 0],
    ['the dress clock', 110, 'fgDress', 0],
    ['the waiting count', 110, 'fgAtCp', 0],
    ['a member\'s waiting duty', 110, 'fmDuty', 0],
    // P1b Task 4: the contact columns, at the in-contact cut.
    ['the quiet clock', 560, 'fgQuiet', 0],
    ['the call point', 560, 'fgCallX', 0],
    // GH-859 P1b final review M-2: the two columns that had no zeroing self-check.
    ['the call point\'s row', 560, 'fgCallY', 0],
    ['the release clock', 250, 'fgRelease', 0],
    // P1b Task 5: the calls.
    ['a member\'s duty on a rescue', 250, 'fmDuty', 0],
    ['the medic\'s home', 250, 'fmHomeX', 0],
    ['the count away on a rescue', 250, 'fgAway', 0],
    ['a member\'s duty on a sortie', 700, 'fmDuty', 0],
    ['the aircraft\'s home', 700, 'fmHomeY', 0],
    ['the count away on a sortie', 700, 'fgAway', 0],
    ['the call latch', 700, 'fgCalled', 0],
    ['a member\'s duty coming home', 965, 'fmDuty', 0],
  ] as const) {
    it(`${label} lost after the restore turns the fork red (T = ${T}, ${column} zeroed)`, () => {
      const v = forkFm(T, {
        mutate: (b) => {
          const col = internals(b.sim)[column] as Uint8Array | Uint16Array | Int32Array;
          expect(col.some((x) => x !== 0), `${column} is non-zero at T = ${T}`).toBe(true);
          col.fill(set);
        },
      });
      expect(fails(v)).toBe(true);
    });
  }

  it('the Attack not in contact in B turns the fork red (T = 560, state 3 reset to 1)', () => {
    const v = forkFm(560, {
      mutate: (b) => {
        const st = internals(b.sim).fgState as Uint8Array;
        expect(st[1], 'the Attack is in contact at the cut').toBe(3);
        st[1] = 1;
      },
    });
    expect(fails(v)).toBe(true);
  });

  it('the group sprung early in B turns the fork red (T = 350)', () => {
    const v = forkFm(350, {
      mutate: (b) => {
        (internals(b.sim).fgState as Uint8Array)[2] = 4;
      },
    });
    expect(fails(v)).toBe(true);
  });
});
