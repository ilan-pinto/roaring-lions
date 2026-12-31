import { fx } from './fixed';
import { FWD_SQUAD } from './runtime-forward-world.test-helper';
import { MissionRuntime, type MissionJson } from './mission';
import { Sim } from './sim';

// The high-ground world (GH-3293): one squad walks up a rise, holds it for the ten seconds that pay, and walks off, and a second
// squad starts the count on a second rise and leaves before it pays. It is the snapshot witness's world for the runtime rows
// `riseHold` and `risePaid`, which until now moved only when some fight of a versus room happened to leave a squad standing on a
// rise: a change to how squads walk moved one row out of the census and the other into it. Nobody fights here, so no change to
// combat or to the way units pass each other reaches it. The file name is not matched by vitest's `*.test.ts` glob on purpose, as
// `golden-worlds.test-helper.ts`.

/** Two plateaus of level 3 on flat ground: rise 0 at x 8..11 and rise 1 at x 20..23, both y 4..6 (ids in row-major order). */
export const RISE_X: readonly [number, number] = [8, 20];

function riseMission(): MissionJson {
  return {
    id: 'rises',
    map: { file: 'none', player_start: [3, 9] },
    ledger: { requires: [], produces: [] },
    resources: { intel_start: 0 },
    objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
    starting_force: [
      { unit: 'fwd_squad', count: 1, at: [5, 5] },
      { unit: 'fwd_squad', count: 1, at: [17, 5] },
    ],
  } as MissionJson;
}

export function riseWorld(): { sim: Sim; rt: MissionRuntime } {
  const sim = new Sim({ seed: 0x3293, width: 32, height: 12, capacity: 8 });
  const squad = sim.addUnitType(FWD_SQUAD);
  for (const x0 of RISE_X) for (let y = 4; y <= 6; y++) for (let x = x0; x < x0 + 4; x++) sim.setElevation(x, y, 3);
  const rt = new MissionRuntime(sim, riseMission(), {
    typeIdOf: (u) => {
      if (u !== FWD_SQUAD.id) throw new Error(`unknown unit ${u}`);
      return squad;
    },
    markers: {},
    zones: {},
  });
  rt.start();
  return { sim, rt };
}

/** The inputs. `i` is the tick count BEFORE the tick: both squads walk up at 1; the second leaves its rise at 200, unpaid; the first leaves at 400, paid. */
export function riseDrive(sim: Sim, i: number): void {
  const go = (id: number, x: number): void => sim.queueCommand({ kind: 'move', ids: [id], x: fx.from(x), y: fx.from(5.5) });
  if (i === 1) {
    go(0, RISE_X[0] + 2);
    go(1, RISE_X[1] + 2);
  }
  if (i === 200) go(1, 28);
  if (i === 400) go(0, 14);
}

export function riseAdvance(w: { readonly sim: Sim; readonly rt: MissionRuntime }): void {
  w.rt.step(w.sim.tick());
}

/** The world's length, in ticks. */
export const RISE_TICKS = 700;
