// GH-3050 (GH-1383 slice 3), T3d and T6: what a doctrine pick in a room's config does inside a CLIENT. The room's side (T3c) is
// `packages/worker/src/match/doctrine-room.test.ts`; the config's validation (T3a) is `packages/net/src/doctrines.test.ts`.
//
// T3d: the pick folds into the network hash (design §2.6): two clients that disagree on it report different digests at the first hash
// tick, before any purchase moves `sim.hash()`; a room with no pick reports today's number to the bit.
// T6: a room with both seats picked is recorded, written, read back and replayed, and the replay ends where the live match did.
import { describe, expect, it } from 'vitest';
import {
  fold, matchDigest, validateConfig, type Frame, type MatchConfig, type MatchTransport, type TransportStatus,
} from '@lions/net';
import { picksOfConfig, NO_PICKS } from '../doctrine-prepass';
import { roomDataDigest, shippedContentDigest } from './content-digest';
import { economyStreamConfig } from './economy-stream.test-helper';
import { runFrames, seatWorldFor } from './frame-step';
import { buildMatchWorld, matchTick } from './match-world';
import { denseFrames, parseReplay, ReplayRefused, serializeReplay, type ReplayFile } from './replay-file';
import { ReplayTransport } from './replay-transport';
import { SCRIPT_BUILD, economyConfig, playEconomyMatch } from './replay-game.test-helper';

const PICKS = ['kdf_armour', 'sarim_raid'] as const;
const OPEN = true;
const withPicks = (c: MatchConfig, picks: readonly [string | undefined, string | undefined]): MatchConfig => {
  const v = validateConfig({ ...c, seats: c.seats.map((s, i) => ({ ...s, ...(picks[i] === undefined ? {} : { doctrine: picks[i] }) })) }, OPEN);
  if (v === null) throw new Error('withPicks: the fixture does not validate');
  return v;
};

/** A transport of empty frames that remembers what the client reported. */
class Feed implements MatchTransport {
  readonly local = false;
  readonly digests = new Map<number, number>();
  private frames: Frame[];
  constructor(ticks: number) { this.frames = Array.from({ length: ticks }, (_, tick) => ({ tick, cmds: [] })); }
  queueCommand(): void {}
  take(max: number): Frame[] { return this.frames.splice(0, max); }
  reportTick(tick: number, digest: number | null): void { if (digest !== null) this.digests.set(tick, digest); }
  status(): TransportStatus { return { kind: 'live', behind: this.frames.length }; }
  close(): void {}
}

/** One client over `ticks` empty frames, reporting as the browser does (`runFrames` over `matchTick`, the room's own data digest). */
function client(config: MatchConfig, ticks = 40): { digests: Map<number, number>; oracle: Map<number, number>; simHash: number } {
  const w = buildMatchWorld(config);
  const feed = new Feed(ticks);
  const oracle = new Map<number, number>();
  const step = {
    transport: feed, sim: w.sim, seatWorld: seatWorldFor(config, w.sim), config,
    runTick: () => { matchTick(w); },
    // No `runtimeDigest`, on purpose: the economy runtime's own digest (purses, lines) ALSO moves with a pick, and would let a fold that
    // was never written pass these checks. With it left out the hash is the sim's plus the DATA digest, and only the fold tells two picks apart.
    // What the network hash was BEFORE the pick existed: the sim, the runtime and this build's shipped content, read after the frame.
    afterFrame: (tick: number) => { if ((tick + 1) % 20 === 0) oracle.set(tick, matchDigest(w.sim.hash(), 0, shippedContentDigest())); },
  };
  expect(runFrames(step, ticks).ran).toBe(ticks);
  return { digests: feed.digests, oracle, simHash: w.sim.hash() };
}

describe('GH-3050 T3d: the pick folds into the network hash', () => {
  const base = economyConfig();
  const picked = economyConfig('wadi_tarfan', 77, PICKS);

  it('a room with no pick reports exactly what it always did: the shipped content digest, no fold', () => {
    expect(roomDataDigest(base)).toBe(shippedContentDigest());
    expect(roomDataDigest(null)).toBe(shippedContentDigest());
    const a = client(base);
    expect([...a.digests.keys()]).toEqual([19, 39]);
    for (const tick of [19, 39]) expect(a.digests.get(tick), `tick ${tick}`).toBe(a.oracle.get(tick));
  });

  it('a room with picks reports a different number from the same room without them, at the first hash tick', () => {
    const a = client(base);
    const b = client(picked);
    expect(b.digests.get(19)).not.toBe(a.digests.get(19));
    expect(b.digests.get(39)).not.toBe(a.digests.get(39));
    // ...and it is the DATA digest that moved: the sim itself agrees to the bit before any purchase (T1), and the folded word is the whole difference.
    expect(b.simHash).toBe(a.simHash);
    expect(roomDataDigest(picked)).not.toBe(shippedContentDigest());
    expect(roomDataDigest(picked)).not.toBe(fold(shippedContentDigest(), 0));
  });

  it('two clients that agree on the picks agree on every hash', () => {
    const a = client(picked);
    const b = client(economyConfig('wadi_tarfan', 77, PICKS));
    expect([...a.digests]).toEqual([...b.digests]);
  });

  it('two clients that disagree on ONE seat\'s pick desync at the first hash tick (tick 20), each seat in turn', () => {
    const a = client(picked);
    for (const [label, other] of [
      ['seat 0 picked another KDF doctrine', economyConfig('wadi_tarfan', 77, ['kdf_urban', PICKS[1]])],
      ['seat 1 picked another Sarim doctrine', economyConfig('wadi_tarfan', 77, [PICKS[0], 'sarim_standoff'])],
      ['seat 1 picked none', economyConfig('wadi_tarfan', 77, [PICKS[0], undefined])],
      ['seat 0 picked none', economyConfig('wadi_tarfan', 77, [undefined, PICKS[1]])],
    ] as const) {
      const b = client(other);
      expect(b.digests.get(19), label).not.toBe(a.digests.get(19));
    }
  });

  it('a pick on ONE side alone still moves the digest off the no-pick number, whichever side it is', () => {
    const none = client(base).digests.get(19);
    expect(client(economyConfig('wadi_tarfan', 77, [PICKS[0], undefined])).digests.get(19)).not.toBe(none);
    expect(client(economyConfig('wadi_tarfan', 77, [undefined, PICKS[1]])).digests.get(19)).not.toBe(none);
  });

  it('a client that ignores the room\'s pick (runs it as if there were none) is told apart from one that applies it', () => {
    const a = client(picked);
    const ignoring = client(base);
    expect(ignoring.digests.get(19)).not.toBe(a.digests.get(19));
  });
});

describe('GH-3050: a pick reaches the world by SIDE, never by seat', () => {
  // `economyStreamConfig`: seat 0 is Sarim on SIDE 1, seat 1 is KDF on SIDE 0.
  const sarimHost = withPicks(economyStreamConfig(), ['sarim_standoff', 'kdf_urban']);

  it('picksOfConfig reads each seat\'s pick into its seat\'s side; no pick is NO_PICKS itself', () => {
    expect(sarimHost.seats.map((s) => [s.faction, s.side])).toEqual([['sarim', 1], ['kdf', 0]]);
    expect(picksOfConfig(sarimHost)).toEqual(['kdf_urban', 'sarim_standoff']);
    expect(picksOfConfig(economyStreamConfig())).toBe(NO_PICKS);
  });

  it('the built world runs each side\'s own doctrine: side 0 is KDF\'s pick, side 1 is Sarim\'s', () => {
    const w = buildMatchWorld(sarimHost);
    expect(w.doctrineBySide.map((d) => d.id)).toEqual(['kdf_urban', 'sarim_standoff']);
    expect(w.doctrineBySide.map((d) => d.faction)).toEqual(['kdf', 'sarim']);
    expect(buildMatchWorld(economyStreamConfig()).doctrineBySide.map((d) => d.id)).toEqual([null, null]);
  });

  it('a pick changes what the camp charges: kdf_armour sells the Lavi for 860 logistics (the file\'s own number)', () => {
    const w = buildMatchWorld(economyConfig('wadi_tarfan', 77, PICKS));
    const price = (side: 0 | 1, id: string): number | undefined => w.catalogueBySide[side].find((u) => u.id === id)?.cost.logistics;
    expect(price(0, 'mbt_lavi')).toBe(860);
    expect(price(0, 'mbt_lavi')).not.toBe(buildMatchWorld(economyConfig()).catalogueBySide[0].find((u) => u.id === 'mbt_lavi')?.cost.logistics);
  });

  it('a pick in a room that cannot take one throws rather than being ignored (a mirror room has no menu)', () => {
    const mirrorLike = { ...economyConfig(), seats: economyConfig().seats.map((s) => ({ ...s, faction: 'kdf' as const })) } as unknown as MatchConfig;
    expect(() => buildMatchWorld(mirrorLike, ['kdf_armour', null])).toThrow(/economy room/);
  });
});

describe('GH-3050 T6: a room with both seats picked, recorded, written, read and replayed', () => {
  const match = playEconomyMatch({ doctrines: PICKS });
  const parse = (text: string): ReplayFile => parseReplay(text, { build: SCRIPT_BUILD, doctrinesOpen: OPEN });
  const clone = (f: ReplayFile): ReplayFile => parse(serializeReplay(f));

  /** The file played to its end as the viewer plays one. */
  function replay(file: ReplayFile): { tick: number; hash: number; runtimeDigest: number | null } {
    const config = file.header.config;
    const w = buildMatchWorld(config);
    let clock = 0;
    const transport = new ReplayTransport(denseFrames(file), { now: () => clock });
    const step = { transport, sim: w.sim, seatWorld: seatWorldFor(config, w.sim), runTick: () => { matchTick(w); }, config: null };
    while (transport.position < transport.total) {
      clock += 16;
      runFrames(step, 4);
    }
    return { tick: w.sim.tickCount, hash: w.sim.hash(), runtimeDigest: w.runtime?.digest() ?? null };
  }
  const header = (f: ReplayFile): { config: { seats: { doctrine?: string }[] } } => f.header as unknown as { config: { seats: { doctrine?: string }[] } };

  it('the recorded header holds both picks, and they survive a write and a read', () => {
    expect(match.file.header.config.seats.map((s) => s.doctrine)).toEqual([...PICKS]);
    expect(clone(match.file).header.config.seats.map((s) => s.doctrine)).toEqual([...PICKS]);
  });

  it('the replay of the held file, and of the file read back, ends where the live match did: tick, sim hash and economy', () => {
    expect(match.file.end.referee).toEqual(match.live);
    for (const file of [match.file, clone(match.file)]) {
      const r = replay(file);
      expect({ tick: r.tick, hash: r.hash }).toEqual(match.live);
      expect(r.runtimeDigest).toBe(match.runtimeDigest);
    }
  }, 60_000);

  it('the same match with no picks ends in another economy (the picks are what the replay hangs on)', () => {
    const plain = playEconomyMatch();
    expect(plain.runtimeDigest).not.toBe(match.runtimeDigest);
    expect(plain.builds.map((b) => b.logistics)).not.toEqual(match.builds.map((b) => b.logistics));
  }, 60_000);

  it('falsification: a header rewritten to another VALID pick replays to another end', () => {
    for (const [seat, other] of [[0, 'kdf_urban'], [1, 'sarim_standoff']] as const) {
      const f = clone(match.file);
      header(f).config.seats[seat].doctrine = other;
      const r = replay(parse(serializeReplay(f)));
      expect(r.runtimeDigest === match.runtimeDigest && r.hash === match.live.hash, `seat ${seat} -> ${other}`).toBe(false);
    }
  }, 60_000);

  it('falsification: a header with the picks removed replays to another end', () => {
    const f = clone(match.file);
    for (const s of header(f).config.seats) delete s.doctrine;
    const r = replay(parse(serializeReplay(f)));
    expect(r.runtimeDigest === match.runtimeDigest && r.hash === match.live.hash).toBe(false);
  }, 60_000);

  it('a header whose pick this build does not ship, or is the other faction\'s, or is not a string, is refused as a malformed file', () => {
    for (const bad of ['kdf_nonexistent', 'sarim_raid', '', 5, null, '__proto__']) {
      const f = clone(match.file);
      (header(f).config.seats[0] as { doctrine?: unknown }).doctrine = bad;
      expect(() => parse(serializeReplay(f)), JSON.stringify(bad)).toThrow(ReplayRefused);
    }
  });

  it('while the gate is shut a file with a pick is refused, and a file with none still reads', () => {
    expect(() => parseReplay(serializeReplay(match.file), { build: SCRIPT_BUILD })).toThrow(ReplayRefused);
    const plain = playEconomyMatch();
    expect(() => parseReplay(serializeReplay(plain.file), { build: SCRIPT_BUILD })).not.toThrow();
  }, 60_000);
});
