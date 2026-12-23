/**
 * GH-2104: `main.ts` cannot be booted by a unit test, so the edit points that make a finished mission replayable, and make the replay
 * inert, are held by what they say. Each assertion names one thing a regression would remove; each was seen red under that removal (the
 * commit lists them). The behaviour behind them is tested where it can be: `net/mission-recording.test.ts` (a real scripted mission,
 * recorded and replayed through the headless twin of the boot), `ui/replay-viewer.test.ts`, `ui/debrief.test.ts`, `net/replay-file.test.ts`.
 *
 * The twin is a TWIN: it builds the world from the same functions in the same order, fed from the one shape the replay boot overrides
 * (`MissionReplayInputs`). Where `main.ts` takes a start input from somewhere, the first block below is what holds that it takes it from
 * `replay.inputs` for a replay and from this machine's stores otherwise.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { routes } from './shell/links';

const main = readFileSync(join(__dirname, 'main.ts'), 'utf8');
const kit = readFileSync(join(__dirname, 'mission-save-kit.ts'), 'utf8');

/** The `{ ... }` that opens at the first `{` at or after `from`, braces counted. */
function braced(src: string, from: number): string {
  const open = src.indexOf('{', from);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(open, i + 1);
  }
  throw new Error('unbalanced');
}
const guardedEnd = braced(main, main.indexOf("if (mev.kind === 'missionEnd' && !replaying) {"));
const route = main.slice(main.indexOf("name: 'replay'"), main.indexOf("name: 'versus'"));

describe('a replay is built from the start its file carries, never from this machine', () => {
  it('the account kit (bought units, kit tiers, branch picks) is the recorded one', () => {
    expect(main).toMatch(/replay !== undefined \? \{ boughtUnits: new Set\(replay\.inputs\.boughtUnits\), ownedTiers: replay\.inputs\.ownedTiers, ownedPicks: replay\.inputs\.ownedPicks \} : accountState\(\)/);
  });
  it('the ledger (posture and roster pool) is the recorded one', () => {
    expect(main).toMatch(/const ledger: CampaignLedger = replay !== undefined \? replay\.inputs\.ledger : /);
  });
  it('the amendments are the recorded ones', () => {
    expect(main).toMatch(/saved: replay !== undefined \? replay\.inputs\.amendments : resumed === null/);
  });
  // GH-2104 follow-up: a recorded amendment this build no longer offers refuses the REPLAY to boot (the viewer words it); it must not
  // navigate a player who is watching onto the campaign board, as a refused save does.
  it('a refused amendment fails a replay\'s boot instead of leaving for the campaign board', () => {
    const arm = main.match(/if \('refused' in amendmentRun && replay !== undefined\) \{([^}]*)\}/);
    expect(arm).not.toBeNull();
    expect(arm?.[1]).toMatch(/teardown\(\);\s*throw new Error\(/);
    expect(arm?.[1]).not.toMatch(/navigate/);
    // ...and it comes BEFORE the live and resumed path, which still goes to the board.
    expect(main.indexOf("if ('refused' in amendmentRun && replay !== undefined)")).toBeLessThan(main.indexOf("if ('refused' in amendmentRun) {"));
    expect(main).toMatch(/if \('refused' in amendmentRun\) \{\s*resumeKit\?\.noteResumeProblem\('failed'\);\s*req\.navigate\(routes\.campaign\(\), \{ replace: true \}\);/);
  });
  it('the deploy pick is the recorded one', () => {
    expect(main).toMatch(/let deploySelection: DeploySelection \| null = replay !== undefined \? replay\.inputs\.deploy : /);
  });
  it('the sim\'s seed is the recorded one', () => {
    expect(main).toMatch(/new Sim\(\{ seed: replay\?\.seed \?\? netConfig\?\.seed \?\? SIM_SEED,/);
  });
  it('the frames are the recorded ones: the replay\'s transport is the match, with no seat and no config', () => {
    expect(main).toMatch(/match = replay !== undefined \? \{ transport: replay\.transport, seat: null, config: null \} : spectate !== undefined/);
  });
  it('a `?resume` on the replay\'s boot is ignored, and a replay of nothing or of a room is refused', () => {
    expect(main).toMatch(/params\.has\('resume'\) && req\.missionId !== null && !inRoom && !replaying\)/);
    expect(main).toMatch(/if \(replaying && \(req\.missionId === null \|\| spectating\)\) throw new Error\(/);
  });
  it('the replay is not briefed, deployed, set to a posture or offered amendments', () => {
    expect(main).toMatch(/const field: FieldOrder \| undefined = resolvedMission && !replaying/);
    expect(main).toMatch(/const briefing = replaying \? undefined : mission\?\.briefing;/);
    expect(main).toMatch(/deployView && !replaying\s*\?/);
    expect(main).toMatch(/resumed === null && !replaying && posture\.showsPosture\(mission\)/);
    expect(main).toMatch(/resumed === null && !replaying && amendmentRun\.offer !== null/);
    expect(main).toMatch(/resumed: resumed !== null \|\| replaying,/);
  });
});

describe('the viewer\'s mission name', () => {
  it('is the translator\'s overlay over the manifest\'s English, read once when the screen opens', () => {
    expect(route).toMatch(/const missionOverlay = await loadMissionOverlay\(currentLocale\(\), BASE\);/);
    expect(route).toMatch(/missionName: \(id\) => \(Object\.hasOwn\(missionManifest, id\) \? missionOverlay\?\.\[id\]\?\.name \?\? /);
  });
});

describe('a replay does nothing to the player\'s world', () => {
  it('the mission-end block (save drop, roster carry-over, credits, coins, ledger, account, telemetry, debrief, rating prompt) is the live mission\'s alone', () => {
    const from = main.indexOf(guardedEnd);
    const to = from + guardedEnd.length;
    for (const w of ['dropSavedMission(mission.id)', 'applyRosterCarryover(', 'payVictory(', 'posture.settleVictory(', "telemetry().account('payout'", 'ratingPrompt(', 'showDebrief(']) {
      const at = [...main.matchAll(new RegExp(w.replace(/[.()]/g, '\\$&'), 'g'))].map((m) => m.index ?? -1);
      expect(at.length, `${w} is no longer used`).toBeGreaterThan(0);
      for (const i of at) expect(i > from && i < to, `${w} at ${i} is outside the end block a replay skips`).toBe(true);
    }
    // The ONLY two places that read the mission's end, and the first is the recorder's.
    expect(main.match(/mev\.kind === 'missionEnd'/g)).toHaveLength(2);
  });
  it('telemetry opens no session for a replay and tells the Worker nothing of it', () => {
    expect(main).toMatch(/const telOn = !replaying && telemetry\(\) !== NOOP_TELEMETRY;/);
    expect(main).toMatch(/if \(!replaying\) \{\s*const missionTel: MissionTelemetry = telemetry\(\)\.missionStarted\(/);
  });
  it('the server is not asked for a mission start (the nonce a victory pays against)', () => {
    expect(main).toMatch(/campaign: !replaying && paysCredits && mission !== undefined/);
  });
  it('no save is offered, no save kit loaded, no tutorial run, no dock built, no bug-note log begun', () => {
    expect(main).toMatch(/resolvedMission && !replaying \? await saveKit\(\)/);
    expect(main).toMatch(/&& netSeat === null && !watching && netEnd === null && runtime\.result === 'ongoing'/);
    expect(main).toMatch(/mission &&\s*!replaying &&\s*stepList &&/);
    expect(main).toMatch(/const dockRt: ProductionRuntime \| null = replaying \? null :/);
    expect(main).toMatch(/if \(resumed === null && !replaying\) replayLog\.begin\(/);
  });
  it('a hint it showed is not written into the settings as seen', () => {
    expect(main).toMatch(/const noteHintSeen = \(key: Parameters<typeof markSeen>\[1\]\): void => \{\s*if \(!replaying\) markSeen\(settingsStore, key\);/);
    expect(main).toMatch(/if \(!replaying\) markHintSeen\(settingsStore, shown\);/);
    // The one `markSeen` write is that wrapper's; every other site goes through it.
    expect(main.match(/\bmarkSeen\(settingsStore/g)).toHaveLength(1);
  });
  it('a replay has no way to order a unit: the watcher\'s HUD, a sink that drops, no dispatch, no pause', () => {
    expect(main).toMatch(/const watcherHud = \(\): ReadonlySet<HudElement> \| null => \(replay !== undefined \? replay\.shown : spectating/);
    expect(main).toMatch(/const cmdSink: CommandSink = replay !== undefined\s*\? replay\.sink/);
    expect(main).toMatch(/const dispatch = \(intent: PlayerIntent\): void => \{[^}]*?if \(watching\) return;/);
    expect(main).toMatch(/const pause = \(\): void => \{\s*if \(watching\) return;/);
    expect(main).toMatch(/hudShown = watcherHud\(\) \?\? hudVisibility\(tut,/);
  });
  it('the replay is not recorded again: no recording is made for it, and the route holds nothing', () => {
    expect(main).toMatch(/resumed === null && !replaying && !isTutorialMission\) \{\s*missionRec = new sk\.MissionRecording\(/);
    expect(route).not.toMatch(/MissionRecording|holdReplay/);
  });
});

describe('a finished mission is recorded where the sim runs it, and offered after the report', () => {
  it('the recording is made once the mission has started, from its own start descriptor, the seed and this build, over the live sim', () => {
    expect(main).toMatch(/missionRec = new sk\.MissionRecording\(\{ build: `\$\{__APP_BUILD__\}\+\$\{__APP_COMMIT__\}`, missionId: resolvedMission\.id, seed: SIM_SEED, start: startInputs, sim, runtime \}\);/);
  });
  it('the frame loop gives it the frame it is about to run, and the frame it has run', () => {
    expect(main).toMatch(/\.\.\.\(recording !== null \? \{ beforeFrame: recording\.beforeFrame \} : missionRec !== null \? \{ beforeFrame: missionRec\.beforeFrame \} : \{\}\),/);
    expect(main).toMatch(/afterFrame: \(tick, digest\) => \{\s*producer\?\.onFrame\(tick, digest\);\s*missionRec\?\.afterFrame\(\);/);
  });
  it('the mission\'s end event closes it, with the result and the cause the report names', () => {
    expect(main).toMatch(/if \(mev\.kind === 'missionEnd'\) \{\s*const cause = runtime\?\.defeatCause;\s*missionRec\?\.markEnded\(mev\.result, /);
  });
  it('the report offers "Watch replay" only for a recording that closed whole, and it opens the route', () => {
    expect(main).toMatch(/\.\.\.\(missionRec !== null && missionRec\.kept !== null \? \{ watchReplay: \(\) => req\.navigate\(routes\.replay\(\)\) \} : \{\}\),/);
    expect(routes.replay()).toBe('/replay');
    expect(main.match(/'\/replay'/g)).toHaveLength(1);
  });
  it('the recorder lives in the save kit, a chunk of its own: the entry imports no value from it', () => {
    expect(kit).toMatch(/export \{[^}]*\bMissionRecording\b[^}]*\} from '\.\/net\/mission-recording'/);
    expect(main).not.toMatch(/^import (?!type)[^;]*from '\.\/net\/mission-(recording|replay)'/m);
    expect(main).toMatch(/^import type \{ MissionReplayRun \} from '\.\/net\/mission-replay';/m);
  });
});

describe('the viewer route boots a mission through the mission\'s own boot', () => {
  it('bootMission runs bootBattlefield on the recorded mission with the viewer\'s request and no URL of its own', () => {
    expect(route).toMatch(/bootMission: \(stageEl, signal, run\) =>\s*bootBattlefield\(stageEl, \{\s*missionId: run\.missionId,\s*sandboxMap: null,\s*query: new URLSearchParams\(\),\s*signal,[\s\S]*?replay: run,\s*\}\)/);
  });
  it('the bar names the mission by its catalogue name', () => {
    expect(route).toMatch(/missionName: \(id\) => \(Object\.hasOwn\(missionManifest, id\)/);
  });
  it('a replayed mission stops where the recording does and tells the viewer once; the viewer reads two things off it', () => {
    expect(main).toMatch(/const cap = replay\?\.capTicks \?\? spectate\?\.capTicks;/);
    expect(main).toMatch(/if \(replay !== undefined && sim\.tickCount >= replay\.capTicks\) endReplay\(\);/);
    expect(main).toMatch(/const endReplay = \(\): void => \{\s*if \(netEnd !== null \|\| replay === undefined\) return;\s*netEnd = \(\): void => \{\};\s*replay\.hooks\.onEnd\(\);/);
    expect(main).toMatch(/replay\?\.hooks\.onReady\(\{ read: \(\) => \(\{ tick: sim\.tickCount \}\), digest: \(\) => \(\{ tick: sim\.tickCount, hash: sim\.hash\(\), \.\.\.\(runtime === null \? \{\} : \{ economy: runtime\.economyHash\(\) \}\) \}\) \}\);/);
  });
});

describe('the frame after a replay ends keeps running (GH-2117)', () => {
  // `endReplay` sets `netEnd`, and a replay is not a room: the versus kit (`vk`) is null, so `rk()` throws. Every frame after the end
  // reached `rk().lineOverMatchEnd` through `netEnd !== null`, threw, and skipped the rest of the frame: the scene froze and the camera
  // was dead. The status line is the only thing that line serves, and a replay mounts none, so it is asked first, and only a mounted line
  // may reach the kit.
  const at = main.indexOf('rk().lineOverMatchEnd(transport.status())');
  const line = main.slice(main.lastIndexOf('\n', at) + 1, main.indexOf('\n', at));

  it('is found once', () => {
    expect(at).toBeGreaterThan(0);
    expect(main.indexOf('rk().lineOverMatchEnd(', at + 1)).toBe(-1);
  });
  it('asks whether a status line is mounted before it asks the kit', () => {
    expect(line).toMatch(/^\s*if \(netStatus !== null && \(netEnd === null \|\| rk\(\)\.lineOverMatchEnd\(transport\.status\(\)\)\)\) netStatus\.paint\(/);
  });
  it('a replay mounts no status line, which is what makes the guard enough', () => {
    expect(main).toMatch(/const netStatus = netSeat !== null && !spectating\s*\?/);
    expect(main).toMatch(/replay !== undefined \? \{ transport: replay\.transport, seat: null, config: null \}/);
  });
});
