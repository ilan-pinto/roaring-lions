import { describe, expect, it } from 'vitest';
import { runSoak, report } from './soak';
import { parseArgs, type Args, type RoomPlan } from './soak-plan';

// GH-1790: the soak end to end, small. The relay, the real routes and the real room, the seats in this process, a
// 5 ms tick and a 400-tick cap, so a "35-minute" room is a few seconds. The drops are real wall-clock drops of 2 s.
// The 61 s forfeit is NOT run here (it would take 61 s of wall time); the judge's forfeit rule is unit-tested in
// soak-plan.test.ts and the acceptance run plays it.

const args = (over: Partial<Args> = {}): Args => {
  const a = parseArgs(['--cap-ticks=400', '--tick-ms=5', '--snapshot-every=40', '--in-process', '--hosts=1'], 4);
  if ('error' in a) throw new Error(a.error);
  return { ...a, ...over };
};
const plan = (id: string, play: RoomPlan['play'], probe: RoomPlan['probe'], extra: Partial<RoomPlan> = {}): RoomPlan => ({ id, map: 'milh_flats_l', play, probe, ...extra });
const quiet = (): void => {};

describe('net:soak, small, in this process', () => {
  it('plays a heavy room through a 2 s cut and a 150-a-side room through a 2 s reload, with no desync', async () => {
    const a = args({
      plan: [
        plan('heavy+cut', 'heavy', { kind: 'cut', seat: 1, afterTick: 100, dropMs: 2000, expect: 'resume' }),
        plan('mass+reload', 'mass-heavy', { kind: 'reload', seat: 1, afterTick: 120, dropMs: 2000, expect: 'resume' }),
      ],
    });
    const r = await runSoak(a, quiet);
    expect(r.verdict.failures).toEqual([]);
    expect(r.verdict.ok).toBe(true);
    const [cut, reload] = r.readings;
    // the cut seat reconnected by itself and was away about as long as the cut
    expect(cut.seats[1].reconnects.count).toBeGreaterThanOrEqual(1);
    expect(cut.seats[1].drop?.awayMs).toBeGreaterThanOrEqual(2000);
    expect(cut.seats[1].drop?.awayMs).toBeLessThan(4500);
    // the seat that was not dropped never was
    expect(cut.seats[0].drop).toBeNull();
    expect(cut.seats[0].reconnects.count).toBe(0);
    expect(reload.seats[0].rejoin).toBeNull();
    // the reloaded seat came back on a snapshot, in a world that still holds the 150-a-side bodies
    expect(reload.seats[1].rejoin).toMatch(/^snapshot from tick \d+/);
    expect(reload.seats[1].maxEntities).toBe(300);
    // both seats of every room read one world at one tick
    for (const room of r.readings) {
      expect(room.seats[0].tick).toBe(400);
      expect(room.seats[0].hash).toBe(room.seats[1].hash);
      expect(room.seats[0].hash).not.toBeNull();
    }
    // the heavy script really sent orders, and the relay stored them
    expect(cut.seats[0].orders).toBeGreaterThan(0);
    expect(cut.relay?.commands).toBeGreaterThan(0);
    const text = report(r).join('\n');
    expect(text).toContain('PASS heavy+cut');
    expect(text).toContain('came back by snapshot from tick');
    expect(text).toContain('net:soak: PASS');
  }, 90_000);

  it('FAILS when one seat of a 150-a-side room spawns the bodies and the other does not: the soak can see a desync', async () => {
    const a = args({ plan: [plan('mass+skew', 'mass-heavy', null, { massSeats: [0] })] });
    const r = await runSoak(a, quiet);
    expect(r.verdict.ok).toBe(false);
    expect(r.verdict.failures.join(' | ')).toMatch(/desync|hashes differ|different ticks/);
    expect(report(r).join('\n')).toContain('net:soak: FAIL');
  }, 90_000);
});
