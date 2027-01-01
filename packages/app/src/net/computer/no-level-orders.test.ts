/**
 * The march under fog (the fog PR): a computer seat with NO level gives the orders it always gave, order for order.
 *
 * The contact memory (`contact-memory.ts`) is an option that only the Medium and Hard levels turn on. The arena, the probes and a
 * room opened with no level build the commander from `{}` and must not change by one command. These two rooms were played on the
 * tree BEFORE the memory existed (epoch-11/fog 4683f3782), eight seeds each, and every command the seat released was folded into the
 * numbers below, in order, with its tick (per seed: how many commands, and their hash). The human marches on the middle of the map at tick 100, so contacts come into sight and leave it again.
 *
 * Read again for GH-3293 (30 Dec 2026): teams on foot have bodies, so the same seat sees other fights and orders other units. The seat's own code is not
 * touched there, and on dev it still read the numbers of the tree before the memory, so today's stand for the same seat.
 *
 * Read again for GH-3507 (1 January 2027): guided missiles and shoulder rockets fly faster, so the fights go another way. The seat's code is not touched there
 * either. (Mirror seeds 1234, 1235 and 1237 and camp seed 1241 give the same orders as before.)
 *
 * Falsified in the commit that added the memory: with it turned on for a commander that names none, the camp room's lines move. The
 * mirror room's do not, and cannot: a seat with no level sends no scout, so the tile it last saw a contact on is still in its own sight
 * at the next decision and the entry is dropped there (the same held with the human walking home again at tick 500). That room pins the
 * orders against any other change; the camp room is the one that sees a memory switched on by mistake.
 */
import { describe, expect, it } from 'vitest';
import { fx, type Command } from '@lions/sim';
import { buildMatchWorld, matchTick } from '../match-world';
import { runFrames, seatWorldFor } from '../frame-step';
import { offlineMatch, HUMAN_SEAT, type OfflineRequest } from '../offline-match';

const MIRROR: OfflineRequest = { map: 'tel_marum', matchup: 'mirror', callsign: 'Ari', computerName: 'Basic computer', build: 'test+0', seed: 1234 };
const CAMP_ROOM: OfflineRequest = { map: 'wadi_tarfan', matchup: 'kdf', winMode: 'camp', callsign: 'Ari', computerName: 'Basic computer', build: 'test+0', seed: 1234 };

/** FNV-1a over the text of every command the computer seat released, each with the tick of its frame. */
function ordersOf(req: OfflineRequest, ticks: number): { hash: number; count: number } {
  const { transport, config, computer } = offlineMatch(req);
  // GH-3508: the medics are taken out. These numbers pin the COMMANDER, and a unit more on the field is not a change to it; the
  // same literals hold without them, so the medic is all that moved.
  const w = buildMatchWorld({ ...config, seats: config.seats.map((s) => ({ ...s, medic: undefined })) as typeof config.seats });
  transport.attach(w);
  let hash = 0x811c9dc5;
  let count = 0;
  const original = computer.commandsFor.bind(computer);
  computer.commandsFor = (tick) => {
    const out = original(tick);
    for (const s of out) {
      count++;
      const text = `${tick}:${JSON.stringify(s.cmd)}\n`;
      for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
    }
    return out;
  };
  const humanSide = config.seats[HUMAN_SEAT].side;
  const step = { transport, sim: w.sim, seatWorld: seatWorldFor(config, w.sim), config, runTick: () => { matchTick(w); }, runtimeDigest: () => w.runtime?.digest() ?? 0 };
  let sent = false;
  const ids = w.bySide[humanSide].slice(0, 256);
  while (w.sim.tickCount < ticks) {
    if (!sent && w.sim.tickCount >= 100) {
      sent = true;
      const cmd: Command = { kind: 'attackMove', ids, x: fx.from(w.sim.width / 2), y: fx.from(w.sim.height / 2) };
      transport.queueCommand(cmd);
    }
    if (runFrames(step, 4).ran === 0) break;
  }
  return { hash, count };
}

/** Seeds 1234 to 1241 of each room, to tick 6,000 (five minutes: every one of these games is decided by then). */
const SEEDS = [1234, 1235, 1236, 1237, 1238, 1239, 1240, 1241];
const read = (req: OfflineRequest): string[] => SEEDS.map((seed) => { const r = ordersOf({ ...req, seed }, 6000); return `${seed} ${r.count} ${r.hash}`; });

describe('a computer seat with no level gives the orders it gave before the contact memory', () => {
  it('tel_marum, mirror room', () => {
    expect(read(MIRROR)).toEqual([
      '1234 32 3029384852', '1235 27 2639906476', '1236 3 4030843389', '1237 5 528967187',
      '1238 27 2582544829', '1239 28 530477684', '1240 21 1931579482', '1241 2 30282127',
    ]);
  }, 300_000);

  it('wadi_tarfan, camp room (production and the guard are live)', () => {
    expect(read(CAMP_ROOM)).toEqual([
      '1234 5 1731498756', '1235 37 86911752', '1236 3 2961960840', '1237 21 4080604382',
      '1238 36 2785748277', '1239 25 2231898195', '1240 3 847002430', '1241 1 2282600360',
    ]);
  }, 300_000);
});
