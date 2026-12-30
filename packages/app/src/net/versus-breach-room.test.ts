/**
 * GH-3031 slice 2, the design's gate (section 5): a breach sent into a closed room is dropped WHOLE. It is never run, and it
 * is never run without its `mode`, which is a plain demolition: the building the sender meant to leave standing comes down.
 *
 * A real mirror room on `tel_marum`, driven the way a room's frames reach the sim (`runFrames` -> `applyFrame` ->
 * `validateCommand`), with one demolition squad of seat 0's stood four tiles from a building and the other seat's force taken
 * off the field. Five runs of the same world:
 * nothing ordered (the control), a forged breach in a frame, the same order with its `mode` stripped (the instrument: what
 * the gate must never let happen), a breach let past the receiver by an injected open gate, and a breach handed straight to
 * the sim. The three belts are the receiver (`seatWorldFor`), the room's own sim (`buildMatchWorld`) and the sender
 * (`room-pause.test.ts`).
 */
import { describe, expect, it } from 'vitest';
import { sidesOfFactions, validateConfig, type Frame, type MatchConfig, type MatchTransport, type TransportStatus } from '@lions/net';
import { fx, type Command } from '@lions/sim';
import { runFrames, seatWorldFor } from './frame-step';
import { buildMatchWorld, matchTick, type MatchWorld } from './match-world';
import { VERSUS_BREACH_OPEN } from './versus-breach';

const TICKS = 700;
const ORDER_TICK = 5;

function roomConfig(): MatchConfig {
  const factions = ['kdf', 'kdf'] as const;
  const sides = sidesOfFactions([...factions]);
  const seat = (s: 0 | 1) => ({ seat: s, side: sides[s], faction: factions[s], kit: 'matched', tiers: {}, unlocks: [], player: `p${s}`, callsign: `c${s}`, kind: 'human' });
  const c = validateConfig({ matchId: 'M', code: 'ABCDEF', seed: 3031, map: 'tel_marum', mode: 'versus', seats: [seat(0), seat(1)], pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0 });
  if (c === null) throw new Error('bad fixture');
  return c;
}

class Feed implements MatchTransport {
  readonly local = false;
  private readonly byTick = new Map<number, Frame['cmds']>();
  private next = 0;
  constructor(private readonly last: number) {}
  at(tick: number, seat: 0 | 1, cmd: Command): void {
    const list = this.byTick.get(tick) ?? [];
    list.push({ seat, seq: list.length, cmd });
    this.byTick.set(tick, list);
  }
  queueCommand(): void {}
  take(max: number): Frame[] {
    const out: Frame[] = [];
    while (out.length < max && this.next <= this.last) {
      out.push({ tick: this.next, cmds: this.byTick.get(this.next) ?? [] });
      this.next++;
    }
    return out;
  }
  reportTick(): void {}
  status(): TransportStatus { return { kind: 'live', behind: 0 }; }
  close(): void {}
}

interface Stage { w: MatchWorld; squad: number; house: number }

/** The room at tick 0, plus seat 0's demolition squad four tiles from the standing building nearest its force. */
function stage(cfg: MatchConfig): Stage {
  const w = buildMatchWorld(cfg);
  const sim = w.sim;
  const st = sim.structures;
  const first = w.bySide[0][0];
  const ux = sim.state.posX[first];
  const uy = sim.state.posY[first];
  let house = -1;
  let best = Infinity;
  for (let s = 0; s < sim.structureCount; s++) {
    if (st.alive[s] !== 1 || st.owner[s] !== -1 || st.maxX[s] === st.minX[s]) continue; // a building of two tiles or more, nobody's
    const d = Math.hypot((st.cx[s] - ux) / 65536, (st.cy[s] - uy) / 65536);
    if (d < best) { best = d; house = s; }
  }
  if (house < 0) throw new Error('the map stands no building');
  const open = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < sim.width && y < sim.height && sim.blocked[y * sim.width + x] === 0;
  const cy = Math.floor(st.cy[house] / 65536);
  const cx = Math.floor(st.cx[house] / 65536);
  const spots: [number, number][] = [[st.minX[house] - 4, cy], [st.maxX[house] + 4, cy], [cx, st.minY[house] - 4], [cx, st.maxY[house] + 4]];
  const spot = spots.find(([x, y]) => open(x, y));
  if (spot === undefined) throw new Error('no open tile four tiles from the building');
  const type = sim.unitTypes.findIndex((t) => t.id === 'demo_squad');
  if (type < 0) throw new Error('a room registers no demo_squad');
  const squad = sim.spawn(type, 0, fx.from(spot[0] + 0.5), fx.from(spot[1] + 0.5));
  // The other seat's force is taken off the field at tick 0, in every run alike: its mortars and missiles reach the squad on
  // this map, and a dead squad demolishes nothing. Killed, never removed, so no later unit's stream moves.
  for (const id of w.bySide[1]) sim.debugKill(id);
  return { w, squad, house };
}

interface Run extends Stage { dropped: number; hash: number; standing: boolean; moved: boolean }

/** Plays one room to `TICKS`. `order` builds the frame's command; `direct` hands a command straight to the sim instead. */
function play(o: { order?: (s: Stage) => Command; direct?: (s: Stage) => Command; versusBreachOpen?: boolean } = {}): Run {
  const cfg = roomConfig();
  const s = stage(cfg);
  const feed = new Feed(TICKS - 1);
  if (o.order !== undefined) feed.at(ORDER_TICK, 0, o.order(s));
  const x0 = s.w.sim.state.posX[s.squad];
  const y0 = s.w.sim.state.posY[s.squad];
  let dropped = 0;
  const step = {
    transport: feed, sim: s.w.sim, seatWorld: seatWorldFor(cfg, s.w.sim, undefined, 'kdf', o.versusBreachOpen), config: cfg,
    beforeFrame: (f: Frame) => { if (f.tick === ORDER_TICK && o.direct !== undefined) s.w.sim.queueCommand(o.direct(s)); },
    runTick: () => { matchTick(s.w); },
  };
  for (let i = 0; i < TICKS; i++) {
    const r = runFrames(step, 1);
    if (r.ran === 0) break;
    dropped += r.dropped;
  }
  return {
    ...s, dropped, hash: s.w.sim.hash(), standing: s.w.sim.structures.alive[s.house] === 1,
    moved: s.w.sim.state.posX[s.squad] !== x0 || s.w.sim.state.posY[s.squad] !== y0,
  };
}

const breach = (s: Stage): Command => ({ kind: 'demolish', ids: [s.squad], structure: s.house, mode: 'breach' });
const demolition = (s: Stage): Command => ({ kind: 'demolish', ids: [s.squad], structure: s.house });

describe('a breach sent into a closed versus room is dropped whole (GH-3031 slice 2)', () => {
  const control = play();

  it('premises: the gate ships closed, the squad is seat 0\'s and can breach and demolish, and left alone it levels nothing', () => {
    expect(VERSUS_BREACH_OPEN).toBe(false);
    const type = control.w.sim.unitTypes[control.w.sim.state.typeIdx[control.squad]];
    expect(type.id).toBe('demo_squad');
    expect(type.canBreach).toBe(true);
    expect(type.canDemolish).toBe(true);
    expect(control.w.sim.state.side[control.squad]).toBe(0);
    expect(control.dropped).toBe(0);
    expect(control.standing).toBe(true);
    expect(control.moved).toBe(false);
  });

  // The instrument: what the room does with the order once its `mode` is gone. Without this the next test could pass in a
  // world where a demolition does nothing either.
  it('the same order with its mode stripped is a demolition: the squad walks over and the building comes down', () => {
    const stripped = play({ order: demolition });
    expect(stripped.dropped).toBe(0);
    expect(stripped.moved).toBe(true);
    expect(stripped.standing).toBe(false);
    expect(stripped.hash).not.toBe(control.hash);
  }, 120_000);

  // Mutations: `breachAllowed` answering true in a versus room (belt 2 then holds it: the next test); the `demolish` case of
  // `validateCommand` passing a breach on, or stripping it (the building falls).
  it('a forged breach in a frame is dropped by the receiver: nobody moves, the building stands, and the room is the control\'s to the bit', () => {
    const forged = play({ order: breach });
    expect(forged.dropped).toBe(1);
    expect(forged.moved).toBe(false);
    expect(forged.standing).toBe(true);
    expect(forged.hash).toBe(control.hash);
  }, 120_000);

  // Mutation: `buildMatchWorld` building its sim with `breach: true` (the squad then walks to the wall on a breach order).
  it('the room\'s own sim refuses it too: let past the receiver, or handed straight to the sim, it changes nothing', () => {
    const past = play({ order: breach, versusBreachOpen: true });
    expect(past.dropped).toBe(0); // the receiver took it, so the sim is what refused
    expect(past.moved).toBe(false);
    expect(past.standing).toBe(true);
    expect(past.hash).toBe(control.hash);
    const direct = play({ direct: breach });
    expect(direct.moved).toBe(false);
    expect(direct.standing).toBe(true);
    expect(direct.hash).toBe(control.hash);
  }, 120_000);
});
