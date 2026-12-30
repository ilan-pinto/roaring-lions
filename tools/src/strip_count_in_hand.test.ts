// GH-3258: the strip keeps the count of the objective in hand. Tel Marum I is the shipped mission with the case: its optional
// four-minute screen (`screen_out`, a `survive_until`) is listed BEFORE its last primary, the five-minute evacuation
// (`clear_the_valley_floor`). Once the four positions are found the evacuation is the primary in hand, and the strip wrote no
// count beside it for as long as the screen was still counting, because the count it stamped was the first timed row's.
//
// Played on the real runtime with `playtest.ts`'s own orders for this mission (copied: that file is a script, not a module),
// with one change: the squad that walks the herders out leaves at 70 s, after the scouting, not at 4 s. Played in the
// playtest's order the herders are in before the last position is found, and the case never arises. Read through the app's
// own seam, `stripObjectives`.
import { describe, expect, it } from 'vitest';
import { TICKS_PER_SECOND, fx } from '@lions/sim';
import { holdClock, stripObjectives, type MissionView } from '../../packages/app/src/ui/hud-model';
import { missionWorld } from './mission-harness';

const M = (x: number, y: number): { x: number; y: number } => ({ x: fx.from(x), y: fx.from(y) });

interface Reading {
  second: number;
  inHand: string | null;
  inHandCount: string | null;
  firstTimed: string | null;
  deadline: string | null;
}

function play(): { readings: Reading[]; result: string } {
  const { sim, runtime } = missionWorld('tel_marum_1_recon', {});
  const ids = (t: string): number[] => {
    const out: number[] = [];
    for (let i = 0; i < sim.entityCount; i++)
      if (sim.state.side[i] === 0 && sim.state.alive[i] === 1 && sim.unitTypes[sim.state.typeIdx[i]].id === t) out.push(i);
    return out;
  };
  const drone = ids('recon_drone');
  const screen = ids('apc_eitan');
  const foot = ids('inf_squad');
  const plan = new Map<number, () => void>([
    [4, () => {
      sim.queueCommand({ kind: 'move', ids: screen, ...M(24, 30) });
      sim.queueCommand({ kind: 'move', ids: foot.slice(1), ...M(23, 31) });
      sim.queueCommand({ kind: 'move', ids: drone, ...M(24, 25) });
    }],
    [34, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(38, 28) })],
    [44, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(45, 22) })],
    [50, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(45, 10) })],
    [58, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(36, 5) })],
    [70, () => sim.queueCommand({ kind: 'move', ids: [foot[0]], ...M(22, 27) })],
  ]);
  const readings: Reading[] = [];
  for (let t = 0; t < 320 * TICKS_PER_SECOND && runtime.result === 'ongoing'; t++) {
    if (t % TICKS_PER_SECOND === 0) plan.get(t / TICKS_PER_SECOND)?.();
    runtime.step(sim.tick());
    if (t % TICKS_PER_SECOND !== 0) continue;
    const view: MissionView = { name: 'Tel Marum I', result: runtime.result, objectives: runtime.objectiveList };
    const strip = stripObjectives(view);
    readings.push({
      second: t / TICKS_PER_SECOND,
      inHand: strip.primary?.id ?? null,
      inHandCount: strip.clock?.text ?? null,
      firstTimed: holdClock(view)?.id ?? null,
      deadline: strip.deadline?.objective.id ?? null,
    });
  }
  return { readings, result: runtime.result };
}

const mmss = (secs: number): string => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

describe('Tel Marum I: the strip keeps the count of the objective in hand (GH-3258)', () => {
  const { readings, result } = play();
  const from = readings.findIndex((r) => r.inHand === 'clear_the_valley_floor');
  const inHand = readings.slice(from);

  it('the case is really played: the evacuation is in hand for a stretch while the optional screen, listed before it, still counts', () => {
    expect(result).toBe('victory');
    expect(from).toBeGreaterThan(58); // the drone's last leg starts at 58 s
    expect(inHand.length).toBeGreaterThan(20);
    for (const r of inHand) {
      expect(r.firstTimed).toBe('screen_out');
      expect(r.deadline).toBeNull(); // the deadline line is for a deadline that is NOT the primary in hand
    }
  });

  it('every second of that stretch the strip counts the evacuation down, from its own five minutes', () => {
    // A reading at second s is taken one tick into it, so the count rounds up to 300 - s.
    expect(inHand.map((r) => r.inHandCount)).toEqual(inHand.map((r) => mmss(300 - r.second)));
    expect(inHand[0].inHandCount).toBe(mmss(300 - inHand[0].second));
  });

  it('before it, the positions in hand have no count, and the evacuation has the one other line', () => {
    const before = readings.slice(0, 20);
    expect(before.map((r) => r.inHandCount)).toEqual(before.map(() => null));
    expect(before.map((r) => r.deadline)).toEqual(before.map(() => 'clear_the_valley_floor'));
  });
});
