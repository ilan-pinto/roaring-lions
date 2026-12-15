// GH-2104: a finished single-player mission replays to the SAME tick and hash as the live run, from its command log and its start descriptor.
//
// The live mission is a real scripted one (`mission-game.test-helper.ts`): a real world built the way the boot builds it, orders through a
// `LocalTransport`, frames through `runFrames` with the recording wired where `main.ts` wires it, the `missionEnd` event closing it. The
// replay is the viewer's path: the descriptor the FILE carries, the recorded frames through `ReplayTransport` and `runFrames`. Expected
// values come from the LIVE sim at the end of the mission, never from the replay code. Every check was seen red under the mutations listed
// in the commit that landed it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { challengeOf } from '@lions/data';
import { dropHeldReplay, heldReplay } from './replay-store';
import { MissionRecording } from './mission-recording';
import { MISSION_START_MAX_CHARS, REPLAY_MISSION_VERSION, parseAnyReplay, parseReplay, ReplayRefused, serializeReplay, type MissionReplayFile } from './replay-file';
import { MISSION_BUILD, MISSION_ID, MISSION_SEED, buildMissionWorld, playScriptedMission, plainInputs, replayMissionToEnd } from './mission-game.test-helper';
import { inputsOf, type MissionReplayInputs } from './mission-replay';
import { parseStartInputs, startInputsJson } from '../mission-resume';

afterEach(() => { dropHeldReplay(); vi.restoreAllMocks(); });

const mission = playScriptedMission();
/** What the store held when the mission ended, taken before any other run replaces it. */
const heldAtEnd = heldReplay();
const clone = (f: MissionReplayFile): MissionReplayFile => parseAnyReplay(serializeReplay(f), { build: MISSION_BUILD }) as MissionReplayFile;
/** The log without its `index`th command in the frame at `tick` (the frame goes if it had only that one). */
function without(f: MissionReplayFile, tick: number, index: number): MissionReplayFile {
  const c = clone(f);
  const fr = c.frames.find((x) => x.t === tick);
  if (fr === undefined) throw new Error(`no frame at tick ${tick}`);
  fr.c.splice(index, 1);
  if (fr.c.length === 0) c.frames.splice(c.frames.indexOf(fr), 1);
  return c;
}

describe('a finished mission replays to where the live run ended', () => {
  it('the live run won, and its end state is a state of the orders and not a constant', () => {
    expect(mission.result).toBe('victory');
    expect(mission.file.end).toMatchObject({ kind: 'end', outcome: 'victory', by: 'objectives', ticks: mission.live.tick, referee: mission.live });
    expect(mission.file.frames.map((f) => f.t)).toEqual([0, 60, 140]);
    // The same mission with nobody ordered ends elsewhere: the hash moved because of the orders.
    expect(replayMissionToEnd({ ...mission.file, frames: [] }).hash).not.toBe(mission.live.hash);
  });

  it('the held recording, run through the viewer\'s own path, reaches the live tick and hash', () => {
    expect(heldAtEnd).toBe(mission.file);
    expect(replayMissionToEnd(mission.file)).toEqual(mission.live);
  }, 20_000);

  it('so does the same recording saved to a file and read back, at another speed and frame size', () => {
    const back = clone(mission.file);
    expect(back).toEqual(mission.file);
    expect(replayMissionToEnd(back, { speed: 4, frameMs: 33, perFrame: 16 })).toEqual(mission.live);
  }, 20_000);

  it('GH-2316: the end line carries the live runtime\'s economy hash, and the file keeps it', () => {
    expect(mission.file.end.economy).toBe(mission.economy);
    expect(clone(mission.file).end.economy).toBe(mission.economy);
  });

  it('GH-2316: a recording given no runtime writes no economy word', () => {
    const rec = new MissionRecording({ build: MISSION_BUILD, missionId: MISSION_ID, seed: MISSION_SEED, start: {}, sim: { tickCount: 1, hash: () => 9 } });
    rec.beforeFrame({ tick: 0, cmds: [] });
    rec.markEnded('victory', 'objectives');
    rec.afterFrame();
    expect(rec.kept).not.toBeNull();
    expect(rec.kept !== null && 'economy' in rec.kept.end).toBe(false);
    const withRt = new MissionRecording({ build: MISSION_BUILD, missionId: MISSION_ID, seed: MISSION_SEED, start: {}, sim: { tickCount: 1, hash: () => 9 }, runtime: { economyHash: () => 77 } });
    withRt.beforeFrame({ tick: 0, cmds: [] });
    withRt.markEnded('victory', 'objectives');
    withRt.afterFrame();
    expect(withRt.kept?.end.economy).toBe(77);
  });

  it('the header says it is a mission and carries the start the run was built from', () => {
    const h = mission.file.header;
    expect(h).toMatchObject({ kind: 'header', v: REPLAY_MISSION_VERSION, build: MISSION_BUILD, mission: { id: MISSION_ID, seed: MISSION_SEED } });
    expect('config' in h).toBe(false);
    expect(parseStartInputs(h.mission.start)).not.toBeNull();
  });

  it('the officer a run was sent in with comes back out of its file: without him the replay is another mission (GH-298)', () => {
    const officerOf = (officer: { unit: string; replaces?: string } | null): unknown => {
      const start = startInputsJson({ ledger: {}, tiers: {}, picks: {}, unlocks: [], deploy: null, officer }) as Record<string, unknown>;
      const { header } = mission.file;
      const read = parseStartInputs(clone({ ...mission.file, header: { ...header, mission: { ...header.mission, start } } }).header.mission.start);
      if (read === null) throw new Error('the file carries no readable start');
      return inputsOf(read).officer;
    };
    expect(officerOf({ unit: 'officer_armour', replaces: 'mbt_lavi' })).toEqual({ unit: 'officer_armour', replaces: 'mbt_lavi' });
    expect(officerOf(null)).toBeNull();
  });
});

describe('a recording that lost a command is not a replay of the mission', () => {
  for (const [tick, index] of [[0, 0], [60, 0], [140, 0]] as const) {
    it(`the log without the order at tick ${tick} ends elsewhere`, () => {
      const replayed = replayMissionToEnd(without(mission.file, tick, index));
      expect(replayed.hash, `tick ${tick}`).not.toBe(mission.live.hash);
    }, 20_000);
  }

  it('a recorder that dropped an order from what it kept is caught by the same comparison', () => {
    const lossy = playScriptedMission({ dropFromLog: { tick: 60, index: 0 } });
    expect(lossy.live.hash).toBe(mission.live.hash);   // the live mission ran the whole script
    expect(lossy.file.frames.map((f) => f.t)).toEqual([0, 140]);
    expect(replayMissionToEnd(lossy.file).hash).not.toBe(lossy.live.hash);
  }, 20_000);
});

/** Not what a fresh campaign sends in: a roster of five with a veteran, a kit tier on the squad, and a deploy pick that fields the veteran. */
function richInputs(): MissionReplayInputs {
  return {
    ledger: {
      'roster.surviving_units': [
        { type: 'inf_squad', veterancy: 0 },
        { type: 'inf_squad', veterancy: 1 },
        { type: 'inf_squad', veterancy: 3, name: 'Sgt. Test' },
        { type: 'at_team', veterancy: 2 },
      ],
    },
    boughtUnits: new Set(['inf_grenadier']),
    ownedTiers: { inf_squad: { armour: 3, firepower: 2 } },
    ownedPicks: {},
    deploy: { chosen: new Set([2]) },
    amendments: [], officer: null,
  };
}

describe('the start descriptor is what makes a replay the same mission', () => {
  const rich = playScriptedMission({ inputs: richInputs() });

  it('a mission that started from another ledger, kit and pick ends in another state than the plain one', () => {
    expect(rich.live.hash).not.toBe(mission.live.hash);
  });

  it('replayed with the descriptor the FILE carries it ends where the live run did', () => {
    expect(replayMissionToEnd(rich.file)).toEqual(rich.live);
    expect(replayMissionToEnd(clone(rich.file))).toEqual(rich.live);
  }, 20_000);

  it('the descriptor is in the header, in the shape `mission-resume.ts` reads', () => {
    const start = parseStartInputs(rich.file.header.mission.start);
    expect(start).not.toBeNull();
    expect(start?.tiers).toEqual({ inf_squad: { armour: 3, firepower: 2 } });
    expect(start?.deploy).toEqual([2]);
    expect(start?.unlocks).toEqual(['inf_grenadier']);
    expect(start?.ledger['roster.surviving_units']).toHaveLength(4);
  });

  const alter: [string, (i: MissionReplayInputs) => MissionReplayInputs][] = [
    ['the descriptor omitted (a fresh campaign)', () => plainInputs()],
    ['one veteran made a recruit', (i) => ({ ...i, ledger: { 'roster.surviving_units': (i.ledger['roster.surviving_units'] ?? []).map((e) => (e.veterancy === 3 ? { ...e, veterancy: 0 } : e)) } })],
    ['one kit tier lower', (i) => ({ ...i, ownedTiers: { inf_squad: { armour: 2, firepower: 2 } } })],
    ['the deploy pick omitted', (i) => ({ ...i, deploy: null })],
    ['another body picked', (i) => ({ ...i, deploy: { chosen: new Set([1]) } })],
  ];
  for (const [name, f] of alter) {
    it(`replayed with ${name} it ends elsewhere`, () => {
      expect(replayMissionToEnd(rich.file, { inputs: f }).hash).not.toBe(rich.live.hash);
    }, 20_000);
  }

  it('the seed is part of the header, and another seed is another mission', () => {
    const w = buildMissionWorld({ missionId: MISSION_ID, seed: MISSION_SEED + 1, inputs: plainInputs() });
    const base = buildMissionWorld({ missionId: MISSION_ID, seed: MISSION_SEED, inputs: plainInputs() });
    expect(w.sim.hash()).not.toBe(base.sim.hash());
  });

  it('an amendment the run played is part of the descriptor and changes the state it ends in', () => {
    const offers = challengeOf(MISSION_ID)?.offers ?? [];
    expect(offers.length).toBeGreaterThan(0);
    const amended = playScriptedMission({ inputs: { ...plainInputs(), amendments: [offers[0]] } });
    expect(parseStartInputs(amended.file.header.mission.start)?.amendments).toEqual([offers[0]]);
    expect(replayMissionToEnd(amended.file)).toEqual(amended.live);
    expect(replayMissionToEnd(amended.file, { inputs: (i) => ({ ...i, amendments: [] }) }).hash).not.toBe(amended.live.hash);
  }, 30_000);
});

describe('the recording keeps itself whole or not at all', () => {
  /** A sim that has run as many ticks as `run` says: a recording closes on `tickCount`, which the frames it kept must equal. */
  const sim = { tickCount: 0, hash: () => 77 };
  const make = (o: Partial<ConstructorParameters<typeof MissionRecording>[0]> = {}): MissionRecording => {
    sim.tickCount = 0;
    return new MissionRecording({ build: 'B', missionId: 'm', seed: 1, start: { ledger: {} }, sim, ...o });
  };
  const frame = (tick: number, n = 0) => ({ tick, cmds: n === 0 ? [] : [{ seat: 0 as const, seq: tick, cmd: { kind: 'halt', ids: [1] } as never }] });

  it('closes on the frame that decided the mission, with the sim\'s tick and hash, and holds it', () => {
    const r = make();
    r.beforeFrame(frame(0)); r.beforeFrame(frame(1, 1)); r.beforeFrame(frame(2));
    sim.tickCount = 3;
    expect(heldReplay()).toBeNull();
    r.markEnded('defeat', 'force_destroyed');
    expect(heldReplay()).toBeNull();                 // not until the frame is over
    r.afterFrame();
    const f = heldReplay() as MissionReplayFile;
    expect(f.end).toMatchObject({ ticks: 3, referee: { tick: 3, hash: 77 }, outcome: 'defeat', by: 'force_destroyed' });
    expect(f.frames.map((x) => x.t)).toEqual([1]);
    expect(r.kept).toBe(f);
  });

  it('keeps nothing while the mission runs, and records nothing after it ended', () => {
    const r = make();
    r.beforeFrame(frame(0, 1)); sim.tickCount = 1;
    r.afterFrame();
    expect(heldReplay()).toBeNull();
    r.markEnded('victory', 'objectives');
    r.afterFrame();
    const kept = heldReplay() as MissionReplayFile;
    r.beforeFrame(frame(1, 1)); sim.tickCount = 2; r.afterFrame();      // the sim keeps ticking after the end: nothing more is kept
    expect(heldReplay()).toBe(kept);
    expect(kept.end.ticks).toBe(1);
    expect(kept.frames.map((f) => f.t)).toEqual([0]);
  });

  it('drops a recording that saw a frame out of order, or a sim that ran other frames than it kept', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const a = make();
    a.beforeFrame(frame(0)); a.beforeFrame(frame(2));
    a.markEnded('victory', 'objectives'); a.afterFrame();
    expect(heldReplay()).toBeNull();
    const b = make();
    b.beforeFrame(frame(0)); b.beforeFrame(frame(1)); b.beforeFrame(frame(2)); sim.tickCount = 9;
    b.markEnded('victory', 'objectives'); b.afterFrame();
    expect(heldReplay()).toBeNull();
    expect(b.kept).toBeNull();
  });

  it('refuses to record a start it could not write back out', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = make({ start: { ledger: { pad: 'x'.repeat(MISSION_START_MAX_CHARS) } } });
    expect(r.whole).toBe(false);
    r.beforeFrame(frame(0)); r.beforeFrame(frame(1)); r.beforeFrame(frame(2));
    r.markEnded('victory', 'objectives'); r.afterFrame();
    expect(heldReplay()).toBeNull();
  });

  it('says a recording was given up (`dropped`) for every way it is, and not for one that was kept or is still running', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const run = (r: MissionRecording, ticks: number): void => { for (let i = 0; i < ticks; i++) r.beforeFrame(frame(i)); sim.tickCount = ticks; r.markEnded('victory', 'objectives'); r.afterFrame(); };
    const kept = make(); run(kept, 3);
    expect(kept.kept).not.toBeNull();
    expect(kept.dropped).toBe(false);                                   // closed whole: `whole` reads false now (nothing more is kept), `dropped` does not
    const running = make(); running.beforeFrame(frame(0));
    expect(running.dropped).toBe(false);
    const big = make({ start: { ledger: { pad: 'x'.repeat(MISSION_START_MAX_CHARS) } } });
    expect(big.dropped).toBe(true);
    const outOfOrder = make(); outOfOrder.beforeFrame(frame(0)); outOfOrder.beforeFrame(frame(2));
    expect(outOfOrder.dropped).toBe(true);
    const wrongTick = make(); wrongTick.beforeFrame(frame(0)); wrongTick.beforeFrame(frame(1)); wrongTick.beforeFrame(frame(2)); sim.tickCount = 9;
    wrongTick.markEnded('victory', 'objectives'); wrongTick.afterFrame();
    expect(wrongTick.dropped).toBe(true);
  });
});

// GH-2104 follow-up: the start descriptor of a LONG campaign. `roster.lost` is append-only and never counted against the roster cap, so a
// campaign's ledger only grows; the cap on a start (32 KiB, chosen for "a few KiB") dropped a mid-campaign run's recording with a console
// line nobody reads. The ledgers below are the shapes the carry-over writes (`roster-carryover.ts`), through the real `startInputsJson`.
describe('the start descriptor of a long campaign', () => {
  const body = (survivors: number, lost: number) => startInputsJson({
    ledger: {
      'roster.surviving_units': Array.from({ length: survivors }, (_, i) => ({ type: 'inf_squad', veterancy: 2, name: 'Yonatan Ben-David', missions: 14, kills: 37, slot: 100 + i, enlisted: 'umm_zeitoun_4_clearance', wounded_in_action: 2, rescued: 1 })),
      'roster.lost': Array.from({ length: lost }, (_, i) => ({ slot: i, name: 'Yonatan Ben-David', type: 'inf_squad', veterancy: 1, missions: 9, kills: 12, missionId: 'qarn_hadid_3_breakthrough', tick: 4821, cause: { kind: 'gun' as const, attacker: 'sarim_rifles', weapon: 'rifle', suppressed: false } })),
    },
    tiers: {}, picks: {}, unlocks: [], deploy: null,
  });
  const sizeOf = (survivors: number, lost: number): number => JSON.stringify(body(survivors, lost)).length;

  it('passes the old 32 KiB cap well inside a real campaign, and stays inside the cap now at the roster cap and 300 memorial records', () => {
    // Literals, from the measurement: 60 men and 100 lost is 31.6 KB (about the old cap), 150 and 300 is about 90 KB.
    expect(sizeOf(60, 100)).toBeGreaterThan(30_000);
    expect(sizeOf(60, 120)).toBeGreaterThan(32 * 1024);
    expect(sizeOf(150, 300)).toBeGreaterThan(80_000);
    expect(sizeOf(150, 300)).toBeLessThan(MISSION_START_MAX_CHARS);
    expect(MISSION_START_MAX_CHARS).toBeGreaterThan(32 * 1024);
  });

  it('is recorded whole at that size, and the file it makes is read back', () => {
    const start = body(150, 300) as Record<string, unknown>;
    const sim = { tickCount: 0, hash: () => 5 };
    const r = new MissionRecording({ build: MISSION_BUILD, missionId: MISSION_ID, seed: 1, start, sim });
    expect(r.dropped).toBe(false);
    const f = (tick: number) => ({ tick, cmds: [] });
    r.beforeFrame(f(0)); r.beforeFrame(f(1)); sim.tickCount = 2;
    r.markEnded('victory', 'objectives'); r.afterFrame();
    const file = heldReplay() as MissionReplayFile;
    expect(file).not.toBeNull();
    expect(parseAnyReplay(serializeReplay(file), { build: MISSION_BUILD })).toEqual(file);
  });
});

describe('the mission file', () => {
  const text = serializeReplay(mission.file);
  const lines = text.trimEnd().split('\n');
  const code = (t: string, build = MISSION_BUILD): string => { try { parseAnyReplay(t, { build }); return 'ok'; } catch (e) { return e instanceof ReplayRefused ? e.code : 'other'; } };

  it('round-trips, with its descriptor', () => {
    expect(parseAnyReplay(text, { build: MISSION_BUILD })).toEqual(mission.file);
    expect(lines).toHaveLength(2 + mission.file.frames.length);
  });

  it('is not a match file: the versus reader still refuses it, and the mission reader still reads a match file', () => {
    expect(() => parseReplay(text, { build: MISSION_BUILD })).toThrow(ReplayRefused);
    expect(code(text)).toBe('ok');
  });

  it('is refused on another build before anything else is read', () => {
    expect(code(text, '0.0.0+other')).toBe('build_mismatch');
    expect(code(`${lines[0]}\nnot json`, '0.0.0+other')).toBe('build_mismatch');
  });

  it('is refused when cut short, over the byte cap, or with a start too large or no mission named', () => {
    expect(code(lines.slice(0, -1).join('\n'))).toBe('incomplete');
    expect(code(text + ' '.repeat(33 * 1024 * 1024))).toBe('too_big');
    const header = JSON.parse(lines[0]) as { mission: { start: Record<string, unknown> } };
    const fat = { ...header, mission: { ...header.mission, start: { ledger: { pad: 'x'.repeat(MISSION_START_MAX_CHARS) } } } };
    expect(code([JSON.stringify(fat), ...lines.slice(1)].join('\n'))).toBe('too_big');
    expect(() => serializeReplay({ ...mission.file, header: { ...mission.file.header, mission: { ...mission.file.header.mission, start: fat.mission.start } } })).toThrow();
    expect(code([JSON.stringify({ ...header, mission: { id: '', seed: 1, start: {} } }), ...lines.slice(1)].join('\n'))).toBe('bad_file');
    expect(code([JSON.stringify({ ...header, mission: undefined }), ...lines.slice(1)].join('\n'))).toBe('bad_file');
  });
});
