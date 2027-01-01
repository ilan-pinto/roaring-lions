/**
 * The fog PR (GH-3054): the commander's memory of contacts that have left its sight, and the march that aims by it.
 *
 * Three kinds of check. The memory by itself (what enters, what leaves). The commander on fixture views (with nobody in sight it
 * aims by what it remembers, under its level's rule, before the enemy camp). And real rooms played against a SECOND fog that this
 * file keeps for itself: at every decision, each thing the seat remembers must be a unit that fog showed, on the tile it showed it,
 * at the decision the memory names. Every check was seen red under the mutation named in the commit.
 */
import { describe, expect, it } from 'vitest';
import { fx, type Command } from '@lions/sim';
import { buildMatchWorld, matchTick } from '../match-world';
import { runFrames, seatWorldFor } from '../frame-step';
import { offlineConfig, offlineMatch, COMPUTER_SEAT, HUMAN_SEAT, type OfflineRequest } from '../offline-match';
import { ContactMemory } from './contact-memory';
import { createCommander, type CommanderContext, type CommanderOptions } from './commander';
import { ComputerSeat, sweepStragglers } from './computer-seat';
import { FogTracker } from './fog-tracker';
import { commanderOptionsOf, LEVEL_BEHAVIOUR } from './level-behaviour';
import { inSightOf, sideView, type ContactLine, type SideView, type UnitLine } from './view';

const CAMP: [number, number] = [10, 40];
const ENEMY_CAMP: [number, number] = [40, 8];
const unit = (id: number, tile: [number, number], flags: string[] = ['idle']): UnitLine => ({ id, type: 'inf_squad', tile, hp: 100, flags, stance: 'free' });
const contact = (id: number, tile: [number, number], type = 'inf_squad', hp = 100): ContactLine => ({ id, type, tile, hp, inSight: true, seenTick: 0 });
const view = (o: Partial<SideView> = {}): SideView => ({
  tick: 100, clock: '0:05', side: 0, faction: 'kdf', map: 'tel_marum', size: [48, 48], camp: CAMP, enemyCamp: ENEMY_CAMP,
  units: [], contacts: [], casualties: { mine: [], theirs: [] }, held: [], stances: [], score: { mine: {}, theirs: {} } as never,
  mode: 'annihilation', win: '', result: null, by: null, ...o,
} as SideView);
const ctx: CommanderContext = { zones: [] };
const marches = (cs: readonly Command[]) => cs.filter((c): c is Extract<Command, { kind: 'attackMove' }> => c.kind === 'attackMove');
const tileOf = (c: Extract<Command, { kind: 'attackMove' }>): [number, number] => [Math.floor(c.x / 65536), Math.floor(c.y / 65536)];
/** The slice the memory is tested on: no scout, no group pacing, no zones or production, so the only orders are the march's. */
const bare = (o: CommanderOptions): CommanderOptions => ({ zones: false, produce: false, scout: false, ...o });
const HOME = [unit(1, [10, 41]), unit(2, [11, 40])];
/** Far from the camp, so the defence does not take it. */
const SEEN_AT: [number, number] = [30, 20];

describe('the memory by itself', () => {
  it('a contact that leaves sight is remembered on the tile it was last listed on, with the tick of that decision', () => {
    const m = new ContactMemory(1200);
    m.note(100, [contact(7, [30, 20])]);
    expect(m.remembered()).toEqual([]); // in sight: not "remembered"
    m.note(200, []);
    expect(m.remembered().map((r) => [r.line.id, r.line.tile, r.tick])).toEqual([[7, [30, 20], 100]]);
  });

  it('it leaves when it is older than the memory length, and not a decision sooner', () => {
    const m = new ContactMemory(1200);
    m.note(100, [contact(7, [30, 20])]);
    m.note(1300, []);
    expect(m.remembered()).toHaveLength(1); // 1,200 ticks old: kept
    m.note(1400, []);
    expect(m.remembered()).toEqual([]);
  });

  it('it leaves when its tile is in sight and it is not listed; a tile out of sight keeps it', () => {
    const m = new ContactMemory(1200);
    m.note(100, [contact(7, [30, 20]), contact(8, [33, 22])]);
    m.note(200, [], (t) => t[0] === 30 && t[1] === 20);
    expect(m.remembered().map((r) => r.line.id)).toEqual([8]);
  });

  it('seen again, the fresh line replaces the old one', () => {
    const m = new ContactMemory(1200);
    m.note(100, [contact(7, [30, 20])]);
    m.note(200, []);
    m.note(300, [contact(7, [28, 25])]);
    m.note(400, []);
    expect(m.remembered().map((r) => [r.line.tile, r.tick])).toEqual([[[28, 25], 300]]);
  });
});

describe('the march with nobody in sight', () => {
  const two = (o: CommanderOptions, c: CommanderContext = ctx, later = 200) => {
    const commander = createCommander(bare(o));
    commander(view({ tick: 100, units: [unit(1, [10, 41], ['moving']), unit(2, [11, 40], ['moving'])], contacts: [contact(7, SEEN_AT)] }), c);
    return commander(view({ tick: later, units: HOME, contacts: [] }), c);
  };

  it('with the memory, it aims at where the contact was last seen; without it, at the enemy camp', () => {
    expect(marches(two({ rememberSeconds: 60 }).commands).map(tileOf)).toEqual([SEEN_AT]);
    expect(marches(two({}).commands).map(tileOf)).toEqual([ENEMY_CAMP]);
  });

  it('a contact in sight wins over a remembered one', () => {
    const commander = createCommander(bare({ rememberSeconds: 60 }));
    commander(view({ tick: 100, units: [], contacts: [contact(7, SEEN_AT)] }), ctx);
    const out = commander(view({ tick: 200, units: HOME, contacts: [contact(8, [26, 30])] }), ctx);
    expect(marches(out.commands).map(tileOf)).toEqual([[26, 30]]);
    expect(out.aim).toBeUndefined();
  });

  it('after the memory length it is the enemy camp again', () => {
    expect(marches(two({ rememberSeconds: 60 }, ctx, 100 + 1200).commands).map(tileOf)).toEqual([SEEN_AT]);
    expect(marches(two({ rememberSeconds: 60 }, ctx, 100 + 1300).commands).map(tileOf)).toEqual([ENEMY_CAMP]);
  });

  it('a remembered tile the seat can see is empty is dropped: the enemy camp', () => {
    expect(marches(two({ rememberSeconds: 60 }, { zones: [], inSight: () => true }).commands).map(tileOf)).toEqual([ENEMY_CAMP]);
    expect(marches(two({ rememberSeconds: 60 }, { zones: [], inSight: () => false }).commands).map(tileOf)).toEqual([SEEN_AT]);
  });

  it('`camp` (Easy) never reads a memory, even handed one', () => {
    expect(marches(two({ target: 'camp', rememberSeconds: 60 }).commands).map(tileOf)).toEqual([ENEMY_CAMP]);
    expect(two({ target: 'camp', rememberSeconds: 60 }).aim).toBeUndefined();
  });

  it('`contacts` (Medium) aims at the centre of what it remembers, `weakest` (Hard) at the remembered contact worth least', () => {
    const play = (target: 'contacts' | 'weakest') => {
      const commander = createCommander(bare({ target, rememberSeconds: 60 }));
      commander(view({ tick: 100, units: [], contacts: [contact(7, [30, 20], 'inf_squad', 100), contact(8, [34, 24], 'inf_squad', 40)] }), ctx);
      return commander(view({ tick: 200, units: HOME, contacts: [] }), ctx);
    };
    expect(marches(play('contacts').commands).map(tileOf)).toEqual([[32, 22]]);
    expect(marches(play('weakest').commands).map(tileOf)).toEqual([[34, 24]]);
    expect(play('weakest').aim?.map((c) => c.id)).toEqual([8]);
  });

  it('the straggler sweep aims by the same remembered contacts (`aim`), not at the camp', () => {
    const commander = createCommander(bare({ rememberSeconds: 60 }));
    commander(view({ tick: 100, units: [], contacts: [contact(7, SEEN_AT)] }), ctx);
    const stray = unit(5, [28, 28]);
    const v = view({ tick: 200, units: [stray], contacts: [] });
    const out = commander(v, ctx);
    expect(out.aim?.map((c) => c.tile)).toEqual([SEEN_AT]);
    expect(marches(sweepStragglers({ ...v, contacts: out.aim ?? [] }, out.commands, out.keep)).map(tileOf)).toEqual([SEEN_AT]);
  });
});

describe('the seat hands the memory\'s aim to its own straggler sweep', () => {
  it('a commander that returns `aim` has the seat\'s idle units swept at it, not at the enemy camp; with no `aim` they go at the camp', () => {
    const config = offlineConfig({ map: 'tel_marum', matchup: 'mirror', callsign: 'Ari', computerName: 'Basic computer', build: 'test+0', seed: 1234 });
    const side = config.seats[COMPUTER_SEAT].side;
    const sweptAt = (aim: ContactLine[] | undefined): string[] => {
      const w = buildMatchWorld(config);
      const seat = new ComputerSeat({ seat: COMPUTER_SEAT, side, commander: () => ({ commands: [], keep: new Set<number>(), ...(aim !== undefined ? { aim } : {}) }) });
      seat.attach(w);
      return seat.commandsFor(seat.every).filter((s) => s.cmd.kind === 'attackMove').map((s) => (s.cmd.kind === 'attackMove' ? `${Math.floor(s.cmd.x / 65536)},${Math.floor(s.cmd.y / 65536)}` : ''));
    };
    const camp = sideView(buildMatchWorld(config), side, new FogTracker(buildMatchWorld(config).sim, side), null).enemyCamp;
    expect(sweptAt([contact(7, [24, 24])])).toEqual(['24,24']);
    expect(sweptAt(undefined)).toEqual([`${camp[0]},${camp[1]}`]);
  });
});

describe('the levels: Easy remembers nothing, Medium and Hard the same length', () => {
  it('the table', () => {
    expect([LEVEL_BEHAVIOUR.easy.rememberSeconds, LEVEL_BEHAVIOUR.medium.rememberSeconds, LEVEL_BEHAVIOUR.hard.rememberSeconds]).toEqual([0, 60, 60]);
    expect(commanderOptionsOf('medium').rememberSeconds).toBe(60);
    expect(commanderOptionsOf(undefined)).toEqual({});
    // Medium must never know more than Hard.
    expect(LEVEL_BEHAVIOUR.hard.rememberSeconds).toBeGreaterThanOrEqual(LEVEL_BEHAVIOUR.medium.rememberSeconds);
  });
});

/**
 * A real room, the seat's own decisions, and a fog this test keeps for itself (a second `FogTracker`, stepped as the seat steps its
 * own). Returns how many remembered entries were checked, and how many swept or marched orders went out while nobody was in sight.
 */
function playChecked(req: OfflineRequest, ticks: number): { checked: number; remembered: number; byMemory: number; problems: string[] } {
  const { transport, config, computer } = offlineMatch(req);
  // GH-3508: the medics are taken out. The seeds below were picked for what these games make the memory do, a medic has no part in
  // that, and a unit more on the field changes which seeds show it.
  const w = buildMatchWorld({ ...config, seats: config.seats.map((s) => ({ ...s, medic: undefined })) as typeof config.seats });
  transport.attach(w);
  const side = config.seats[COMPUTER_SEAT].side;
  const humanSide = config.seats[HUMAN_SEAT].side;
  const fog = new FogTracker(w.sim, side);
  let fogged = 0;
  /** Per enemy id, per decision tick: the tile this test's own fog showed it on. */
  const shown = new Map<number, Map<number, string>>();
  const problems: string[] = [];
  let checked = 0;
  let remembered = 0;
  /** Swept orders released at a decision where this fog showed nobody and the seat remembered somebody. */
  let byMemory = 0;
  /** How many contacts the last decision remembered, if it saw nobody; 0 otherwise. */
  let byMemoryNow = 0;
  const enemyCamp = sideView(w, side, fog, null).enemyCamp;
  const original = computer.commandsFor.bind(computer);
  computer.commandsFor = (tick) => {
    while (fogged < tick) { fog.step(); fogged++; }
    const deciding = computer.decidesAt(tick);
    let inSightNow = 0;
    if (deciding) {
      const st = w.sim.state;
      for (let i = 0; i < w.sim.entityCount; i++) {
        if (st.alive[i] === 0 || st.side[i] !== humanSide) continue;
        if (!inSightOf(w.sim, i, side, (x, y) => fog.visibleTile(x, y))) continue;
        let at = shown.get(i);
        if (at === undefined) { at = new Map(); shown.set(i, at); }
        at.set(tick, `${st.posX[i] >> 16},${st.posY[i] >> 16}`);
        inSightNow++;
      }
    }
    const out = original(tick);
    if (deciding) {
      for (const r of computer.remembered) {
        checked++;
        const was = shown.get(r.line.id)?.get(r.tick);
        if (was === undefined) problems.push(`tick ${tick}: remembers ${r.line.id} from tick ${r.tick}, which this fog did not show then`);
        else if (was !== `${r.line.tile[0]},${r.line.tile[1]}`) problems.push(`tick ${tick}: remembers ${r.line.id} on ${r.line.tile.join(',')}, shown on ${was}`);
        if (tick - r.tick > 1200) problems.push(`tick ${tick}: still remembers ${r.line.id} from tick ${r.tick}`);
      }
      if (computer.remembered.length > 0) remembered++;
      // With nobody in sight and somebody remembered, the march and the seat's own sweep aim by the memory: no swept order of THIS decision goes at
      // the enemy camp. The desk releases four commands every twenty ticks, so a decision's orders leave over the ticks up to the next decision.
      byMemoryNow = inSightNow === 0 && computer.remembered.length > 0 ? computer.remembered.length : 0;
    }
    if (byMemoryNow > 0) {
      for (const s of out) {
        if (s.cmd.kind !== 'attackMove' || s.cmd.sweep !== true) continue;
        byMemory++;
        if (Math.floor(s.cmd.x / 65536) === enemyCamp[0] && Math.floor(s.cmd.y / 65536) === enemyCamp[1]) problems.push(`tick ${tick}: a swept order at the enemy camp while ${byMemoryNow} contact(s) are remembered`);
      }
    }
    return out;
  };
  const step = { transport, sim: w.sim, seatWorld: seatWorldFor(config, w.sim), config, runTick: () => { matchTick(w); }, runtimeDigest: () => w.runtime?.digest() ?? 0 };
  let sent = false;
  while (w.sim.tickCount < ticks) {
    if (!sent && w.sim.tickCount >= 100) {
      sent = true;
      transport.queueCommand({ kind: 'attackMove', ids: w.bySide[humanSide].slice(0, 256), x: fx.from(w.sim.width / 2), y: fx.from(w.sim.height / 2) });
    }
    if (runFrames(step, 4).ran === 0) break;
  }
  return { checked, remembered, byMemory, problems };
}

describe('real rooms: the memory never holds a contact the seat\'s own sight did not show', () => {
  const REQ: OfflineRequest = { map: 'tel_marum', matchup: 'mirror', callsign: 'Ari', computerName: 'Basic computer', build: 'test+0', seed: 1234 };

  // Hard seeds: on them a swept order does go out with nobody in sight (on many none does, and that check would have nothing to read).
  // 1238 and 1239 since GH-3156 (were 1235 and 1241): with shared march legs fewer contacts leave the seat's sight alive.
  // 1237 since GH-3507 (was 1238, where the seat now remembers and sends no swept order out with nobody in sight): of 1230 to 1259 ten give the check something to read
  // (1230, 1232, 1233, 1234, 1237, 1239, 1248, 1251, 1255, 1257).
  it.each([['medium', 1234], ['medium', 1236], ['hard', 1237], ['hard', 1239]] as const)('%s, seed %i: every remembered contact was shown, on that tile, at that decision', (level, seed) => {
    const r = playChecked({ ...REQ, level, seed }, 6000);
    expect(r.problems).toEqual([]);
    // Not vacuous: the seat did remember something, at more than a few decisions.
    expect(r.remembered).toBeGreaterThan(5);
    expect(r.checked).toBeGreaterThan(10);
    expect(r.byMemory).toBeGreaterThan(0);
  }, 300_000);

  // The two seeds above are two of several. This fails when none of 1230 to 1259 gives the check above anything to read (9 did when it was written),
  // so a change that takes the last one says so here rather than in a re-picked seed.
  it('hard: some seed of 1230 to 1259 still sends a swept order out with nobody in sight', () => {
    let found: number | undefined;
    for (let seed = 1230; seed < 1260 && found === undefined; seed++) {
      const r = playChecked({ ...REQ, level: 'hard', seed }, 6000);
      if (r.problems.length === 0 && r.remembered > 5 && r.checked > 10 && r.byMemory > 0) found = seed;
    }
    expect(found).toBeDefined();
  }, 600_000);

  it('a seat with no level, and Easy, remember nothing', () => {
    expect(playChecked(REQ, 3000).remembered).toBe(0);
    expect(playChecked({ ...REQ, level: 'easy' }, 3000).remembered).toBe(0);
  }, 300_000);
});
