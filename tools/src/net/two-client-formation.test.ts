// GH-2324 (part of GH-859): a two-human SANDBOX room marches a formation order, and both clients stay in step.
//
// Formations are open in the sandbox room (`formationsOpenIn('sandbox')` is true whatever the versus gate says), so the march, the
// dress and the calls run in lockstep there and both clients simulate them; until this file nothing played that room with one. The
// sibling of `two-client.test.ts`'s first block: the same mission world (both seats on side 0, as the sandbox room is), fed ONE frame
// stream through the lockstep core, but with the room's REAL receiver guard (`seatWorldFor` on a `mode: 'sandbox'` config) and the
// shipped formations registered after the unit types, in `formations`' own order, as `main.ts` does for every non-versus world.
import { describe, expect, it } from 'vitest';
import { formations } from '@lions/data';
import { LockstepClock, applyFrame, canonicalOrder, validateConfig, type Frame, type MatchConfig, type Stamped } from '@lions/net';
import { fx, type Command } from '@lions/sim';
import { missionWorld } from '../mission-harness';
import { isHashTick, seatWorldFor } from '../../../packages/app/src/net/frame-step';
import { withoutFormation } from '../../../packages/app/src/net/room-pause';
import { formationsOpenIn } from '../../../packages/app/src/net/versus-formations';

const MISSION = 'beit_sahwan_1_recon';
const TICKS = 600;
const ORDER_TICK = 10;
/** When the group is read: the order has run, and the Column is marching. */
const READ_TICK = 60;
const COLUMN = formations.findIndex((f) => f.id === 'column');

/** A two-human sandbox room: both seats KDF on side 0. */
function sandboxConfig(): MatchConfig {
  const seat = (s: 0 | 1) => ({ seat: s, side: 0 as const, faction: 'kdf' as const, kit: 'matched', tiers: {}, unlocks: [], player: `p${s}`, callsign: `c${s}`, kind: 'human' as const });
  const c = validateConfig({ matchId: 'M', code: 'ABCDEF', seed: 1234, map: 'beit_sahwan_outskirts', mode: 'sandbox', seats: [seat(0), seat(1)], pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'test', dataDigest: 0 });
  if (c === null) throw new Error('sandboxConfig: the fixture no longer validates');
  return c;
}
const CONFIG = sandboxConfig();

/** One client's world: the mission, the shipped formations, and the room's own guard. */
function client() {
  const w = missionWorld(MISSION, {});
  for (const f of formations) w.sim.addFormationType(f);
  return { ...w, seatWorld: seatWorldFor(CONFIG, w.sim) };
}

function playerIds(sim: ReturnType<typeof client>['sim']): number[] {
  const ids: number[] = [];
  for (let i = 0; i < sim.entityCount; i++) if (sim.state.side[i] === 0 && sim.state.alive[i] === 1) ids.push(i);
  return ids;
}

/** Seat 0 orders four units into a Column; seat 1 moves the rest plainly, then attack-moves them. */
function script(ids: readonly number[], formation: string | undefined): Frame[] {
  const four = ids.slice(0, 4);
  const rest = ids.slice(4);
  const column: Command = { kind: 'move', ids: four, x: fx.from(20.5), y: fx.from(20.5), ...(formation === undefined ? {} : { formation }) };
  const byTick = new Map<number, Stamped[]>([
    [ORDER_TICK, [{ seat: 0, seq: 0, cmd: column }, { seat: 1, seq: 0, cmd: { kind: 'move', ids: rest, x: fx.from(26.5), y: fx.from(18.5) } }]],
    [300, [{ seat: 1, seq: 1, cmd: { kind: 'attackMove', ids: rest, x: fx.from(30.5), y: fx.from(24.5) } }]],
  ]);
  const frames: Frame[] = [];
  for (let t = 0; t < TICKS; t++) frames.push({ tick: t, cmds: canonicalOrder(byTick.get(t) ?? []) });
  return frames;
}

interface Played { hashes: number[]; checkpoints: Map<number, number>; dropped: number; groups: number[]; type: number; members: number }

/** Plays the frames on one client: the hash every tick, the room's hash checkpoints, and the four's group at `READ_TICK`. */
function play(frames: readonly Frame[], four: readonly number[]): Played {
  const c = client();
  const clock = new LockstepClock(0);
  const out: Played = { hashes: [], checkpoints: new Map(), dropped: 0, groups: [], type: -1, members: 0 };
  for (const f of frames) {
    expect(clock.push(f)).toBe('ok');
    for (const ready of clock.take(1)) {
      out.dropped += applyFrame(ready, c.sim, c.seatWorld).dropped;
      c.runtime.step(c.sim.tick());
      const h = c.sim.hash();
      out.hashes.push(h);
      if (isHashTick(ready.tick, CONFIG) || ready.tick === TICKS - 1) out.checkpoints.set(ready.tick, h);
      if (ready.tick === READ_TICK) {
        out.groups = four.map((id) => c.sim.formationGroupOf(id));
        const g = out.groups[0] ?? -1;
        out.type = g >= 0 ? c.sim.formationTypeOfGroup(g) : -1;
        out.members = g >= 0 ? c.sim.formationMembersOfGroup(g) : 0;
      }
    }
  }
  return out;
}

describe('a two-human sandbox room marches a formation order (GH-2324, GH-859)', () => {
  const ids = playerIds(client().sim);
  const four = ids.slice(0, 4);
  const frames = script(ids, 'column');

  it('the room is the one formations are open in, and its guard passes the order', () => {
    expect(CONFIG.mode).toBe('sandbox');
    expect(formationsOpenIn(CONFIG.mode, false)).toBe(true); // open whatever the versus gate says
    expect(four).toHaveLength(4);
    expect(COLUMN).toBeGreaterThanOrEqual(0);
  });

  it('both clients reach the same hash at every checkpoint and at the end, with the Column live on both', () => {
    const a = play(frames, four);
    const b = play(frames, four);
    expect(a.dropped).toBe(0); // the guard took the formation order on both
    expect(b.dropped).toBe(0);
    expect(a.checkpoints.size).toBe(TICKS / CONFIG.hashEveryTicks); // the room's hash ticks 19, 39, ..., 599 (599 is also the end)
    expect([...b.checkpoints]).toEqual([...a.checkpoints]);
    expect(b.hashes[TICKS - 1]).toBe(a.hashes[TICKS - 1]);
    // The group table is live on both: the four share one group, of type Column, with four members. A stripped field or a closed
    // room forms no group, so this cannot pass without the formation.
    for (const r of [a, b]) {
      expect(new Set(r.groups).size).toBe(1);
      expect(r.groups[0]).toBeGreaterThanOrEqual(0);
      expect(r.type).toBe(COLUMN);
      expect(r.members).toBe(4);
    }
    // And the formation changed the march: the same script with a plain move ends elsewhere and forms nothing.
    const plain = play(script(ids, undefined), four);
    expect(plain.groups).toEqual([-1, -1, -1, -1]);
    expect(plain.hashes[TICKS - 1]).not.toBe(a.hashes[TICKS - 1]);
  }, 120_000);

  // The instrument: a client whose copy of the order lost its formation field (as `withoutFormation` strips it) parts from the other
  // at the first checkpoint after the order, and forms no group. What the test above would see if one client dropped the field.
  it('a client whose copy of the order lost the formation field disagrees by the next checkpoint, and has no group', () => {
    const stripped = frames.map((f) => (f.tick === ORDER_TICK ? { tick: f.tick, cmds: f.cmds.map((s) => ({ ...s, cmd: withoutFormation(s.cmd) })) } : f));
    expect(JSON.stringify(stripped)).not.toBe(JSON.stringify(frames));
    const a = play(frames, four);
    const b = play(stripped, four);
    expect(b.hashes[ORDER_TICK - 1]).toBe(a.hashes[ORDER_TICK - 1]); // the same until the order
    expect(b.checkpoints.get(19)).not.toBe(a.checkpoints.get(19)); // the room's first hash tick after it
    expect(b.groups).toEqual([-1, -1, -1, -1]);
  }, 120_000);
});
