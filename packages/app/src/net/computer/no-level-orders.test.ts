/**
 * The march under fog (the fog PR): a computer seat with NO level gives the orders it always gave, order for order.
 *
 * The contact memory (`contact-memory.ts`) is an option that only the Medium and Hard levels turn on. The arena, the probes and a
 * room opened with no level build the commander from `{}` and must not change by one command. These two rooms were played on the
 * tree BEFORE the memory existed (epoch-11/fog 4683f3782), eight seeds each, and every command the seat released was folded into the
 * numbers below, in order, with its tick (per seed: how many commands, and their hash). The human marches on the middle of the map at tick 100, so contacts come into sight and leave it again.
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
  const w = buildMatchWorld(config);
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
      '1234 33 2361230207', '1235 34 2140830383', '1236 39 1170490014', '1237 2 111365733',
      '1238 13 238387846', '1239 26 1133383097', '1240 1 2204113909', '1241 16 1259566576',
    ]);
  }, 300_000);

  it('wadi_tarfan, camp room (production and the guard are live)', () => {
    expect(read(CAMP_ROOM)).toEqual([
      '1234 25 1480261086', '1235 11 2176604414', '1236 2 1596527770', '1237 27 284352332',
      '1238 17 3911779075', '1239 30 939168266', '1240 4 4070400392', '1241 1 2282600360',
    ]);
  }, 300_000);
});
