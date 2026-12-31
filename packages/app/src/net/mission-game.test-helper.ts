/**
 * A real scripted single-player mission, played the way the battlefield plays one, with the mission recording wired where `main.ts` wires
 * it (GH-2104): orders go to a `LocalTransport` (the next tick takes them, stamped seat 0), frames go through `runFrames` with
 * `beforeFrame: rec.beforeFrame`, the tick body is the sim-affecting half of `runTick` (`runtime.applyQueued()`, `sim.tick()`,
 * `runtime.step(events)`), the `missionEnd` event marks the recording ended, and `afterFrame` closes it on the sim's own tick and hash.
 *
 * `buildMissionWorld` is the headless twin of what `bootBattlefield` builds between "the player's stores are read" and `startMission`: the
 * same functions in the same order (`upgradePrepass` over the bought kit, the terrain, the map's structures and tunnels, the unit types in
 * roster order, the formations, `resolveUpgrades`, `loanedPlacements`, `loanedReinforcements`, `deployedLedger`, `startMission`), fed
 * from `MissionReplayInputs`, which is the one shape the replay boot overrides (`BattlefieldRequest.replay`). It is a TWIN, not the boot
 * itself: `main.ts` cannot be loaded by a spec, and `replay-wiring.test.ts` holds the lines of `main.ts` that feed the same shape.
 *
 * Shared by the recording's spec (`tools/src/net/mission-recording.test.ts`) and the viewer's spec. A helper, not a spec: it asserts nothing.
 */
import { applyTerrain, assemblyLayout, formations, parseMap, roadMaskOf, units } from '@lions/data';
import { missions, maps } from '@lions/data/content';
import { seatRules, LocalTransport, type Frame } from '@lions/net';
import { compileFormation, fx, loanedPlacements, loanedReinforcements, resolveUpgrades, Sim, type Command, type FormationJson, type MissionEvent, type MissionJson, type MissionRuntime, type TunnelRouteJson } from '@lions/sim';
import { campaignMission, amended, withReliefOnLoan } from '../posture';
import { amendmentsForRun } from '../challenge';
import { kdfUnlockGate } from '../kdf-gate';
import { standMapStructures } from '../map-sim';
import { startInputsJson, parseStartInputs } from '../mission-resume';
import { startMission } from '../mission-start';
import { deployedLedger } from '../ui/deploy-select';
import { upgradePrepass } from '../upgrade-prepass';
import { localizedUnit } from '../unit-text';
import { runFrames, seatWorldFor } from './frame-step';
import { MissionRecording } from './mission-recording';
import { SCRIPT_BUILD } from './replay-game.test-helper';
import { inputsOf, type MissionReplayInputs } from './mission-replay';
import { tunnelRouteOf } from './tunnel-route';
import { breachOpenIn } from './versus-breach';
import { denseFrames, isMissionReplay, type MissionReplayFile, type ReplayDigest } from './replay-file';
import { ReplayTransport, type ReplaySpeed } from './replay-transport';
import { heldReplay } from './replay-store';
import type { LedgerData } from '@lions/sim';

/** The build a scripted mission is recorded on: the versus helper's, so one viewer rig reads both kinds of file. */
export const MISSION_BUILD = SCRIPT_BUILD;
/** Foothold fields two `inf_squad` and an `at_team` FROM THE LEDGER, so a roster, a deploy pick and a kit tier each change who stands where. */
export const MISSION_ID = 'beit_sahwan_2_foothold';
export const MISSION_SEED = 20260727;

/** The inputs of a plain run: a campaign that has played nothing, no kit, no pick. */
export function plainInputs(): MissionReplayInputs & { ledger: LedgerData } {
  return { ledger: {}, boughtUnits: new Set(), ownedTiers: {}, ownedPicks: {}, deploy: null, amendments: [], officer: null };
}

export interface MissionWorld {
  sim: Sim;
  runtime: MissionRuntime;
  /** The side-0 entity ids the starting force spawned, in id order. */
  side0: number[];
}

/** The world a mission starts in from these inputs, at tick 0 with its starting force on the map. */
export function buildMissionWorld(o: { missionId: string; seed: number; inputs: MissionReplayInputs }): MissionWorld {
  const { inputs } = o;
  const ledger = inputs.ledger;
  const roster = Object.values(units);
  const prepass = upgradePrepass(roster, inputs.ownedTiers, inputs.ownedPicks);
  const raw = (missions as Record<string, unknown>)[o.missionId] as MissionJson | undefined;
  if (raw === undefined) throw new Error(`unknown mission ${o.missionId}`);
  // The same two overlays `bootBattlefield` applies, in its order: the posture (read from the ledger), then the amendments this run played.
  const run = amendmentsForRun({ mission: raw, ledger, saved: inputs.amendments });
  if ('refused' in run) throw new Error('the amendments of this recording are not ones the mission offers');
  let mission = campaignMission(raw, ledger);
  if (run.ids.length > 0) mission = amended(mission, run.ids);

  const map = parseMap((maps as Record<string, unknown>)[mission.map.file] as Parameters<typeof parseMap>[0]);
  // GH-3031 slice 2: this stands in for main.ts's mission world, so it takes the player's breach as that world does.
  const sim = new Sim({ seed: o.seed, width: map.width, height: map.height, capacity: 256, humanHeld: seatRules(null).humanHeld, breach: breachOpenIn(undefined) });
  applyTerrain(map, sim);
  standMapStructures(sim, map);
  const tunnelRoutes: TunnelRouteJson[] = map.tunnels.map(tunnelRouteOf);
  for (let i = 0; i < tunnelRoutes.length; i++) if (sim.addTunnel(tunnelRoutes[i]) !== i) throw new Error('tunnel registered out of order');
  const typeOf = new Map<string, number>();
  for (const registered of prepass.registered) typeOf.set(registered.id, sim.addUnitType(localizedUnit(registered) as Parameters<typeof sim.addUnitType>[0]));
  for (const f of formations) sim.addFormationType(f);

  const gateOf = (id: string): ReturnType<typeof kdfUnlockGate> | undefined => {
    const u = (units as Record<string, (typeof units)[keyof typeof units] | undefined>)[id];
    return u ? kdfUnlockGate(u, inputs.boughtUnits as Set<string>) : undefined;
  };
  const resolved = resolveUpgrades(mission, ledger, gateOf);
  const loaned = loanedPlacements(mission, ledger, gateOf);
  const loanedReinforce = withReliefOnLoan(mission, loanedReinforcements(mission, ledger, gateOf));
  const sent = deployedLedger(ledger, inputs.deploy);
  const runtime = startMission(sim, resolved, {
    startLayout: compileFormation(assemblyLayout as unknown as FormationJson),
    surrender: true, // GH-18 B2: as main.ts's campaign start sets it
    typeIdOf: (id) => {
      const t = typeOf.get(id);
      if (t === undefined) throw new Error(`mission references unknown unit ${id}`);
      return t;
    },
    markers: map.markers,
    zones: map.zones,
    roadMask: roadMaskOf(map),
    tunnels: tunnelRoutes,
    ledger: sent,
    loaned,
    loanedReinforce,
    unitInfo: (id) => {
      const u = (units as Record<string, (typeof units)[keyof typeof units] | undefined>)[id];
      if (!u || u.faction !== 'kdf') return null;
      return {
        logistics: u.cost.logistics,
        buildTimeS: 'build_time_s' in u.cost ? u.cost.build_time_s : 20,
        population: 'population' in u.cost ? u.cost.population : 1,
        unlock: kdfUnlockGate(u, inputs.boughtUnits as Set<string>),
        role: u.role,
      };
    },
  }, { reseed: () => {} });
  const side0: number[] = [];
  for (let id = 0; id < sim.entityCount; id++) if (sim.state.side[id] === 0 && sim.state.alive[id] === 1) side0.push(id);
  return { sim, runtime, side0 };
}

/** The sim-affecting half of `runTick`: what the battlefield runs for each frame, and the events the mission raised. */
export function missionTick(w: MissionWorld): MissionEvent[] {
  w.runtime.applyQueued();
  const events = w.sim.tick();
  return w.runtime.step(events);
}

/** The orders of the script, by tick: the survivors to the crest at 0 (what wins the mission), then re-routes. Built from the world's own ids. */
export function scriptedOrders(w: MissionWorld): Map<number, Command[]> {
  const ids = w.side0;
  const [first, ...rest] = ids;
  return new Map<number, Command[]>([
    [0, [{ kind: 'attackMove', ids, x: fx.from(8), y: fx.from(23) }]],
    [60, first === undefined ? [] : [{ kind: 'move', ids: [first], x: fx.from(10), y: fx.from(25) }]],
    [140, rest.length === 0 ? [] : [{ kind: 'attackMove', ids: rest, x: fx.from(9), y: fx.from(22) }]],
  ]);
}

export interface ScriptedMission {
  /** What the mission left for the viewer, read back from the store (`heldReplay()`), not from the recorder. */
  file: MissionReplayFile;
  /** The live sim's own tick and hash when the mission was decided. */
  live: ReplayDigest;
  /** GH-2316: the live runtime's `economyHash()` when the mission was decided, read off the world here and not from the file. */
  economy: number;
  inputs: MissionReplayInputs;
  result: 'victory' | 'defeat';
}

/** The most ticks a scripted run may take: a mission that does not end inside it is a hang, not a result. */
export const SCRIPT_MAX_TICKS = 20_000;

/**
 * Play the script. `dropFromLog` hands the recorder a copy of one frame with one command removed (what a recorder that lost a command
 * would do); the live mission still runs the whole of it. Used only to prove the checks go red.
 */
export function playScriptedMission(o: { inputs?: MissionReplayInputs; dropFromLog?: { tick: number; index: number } } = {}): ScriptedMission {
  const inputs = o.inputs ?? plainInputs();
  const w = buildMissionWorld({ missionId: MISSION_ID, seed: MISSION_SEED, inputs });
  const start = startInputsJson({ ledger: inputs.ledger, tiers: inputs.ownedTiers, picks: inputs.ownedPicks, unlocks: inputs.boughtUnits, deploy: inputs.deploy === null ? null : inputs.deploy.chosen, amendments: inputs.amendments });
  const rec = new MissionRecording({ build: MISSION_BUILD, missionId: MISSION_ID, seed: MISSION_SEED, start: start as Record<string, unknown>, sim: w.sim, runtime: w.runtime });
  const transport = new LocalTransport();
  const orders = scriptedOrders(w);
  let result: 'victory' | 'defeat' | null = null;
  const beforeFrame = (f: Frame): void => {
    const d = o.dropFromLog;
    if (d !== undefined && f.tick === d.tick) rec.beforeFrame({ tick: f.tick, cmds: f.cmds.filter((_, i) => i !== d.index) });
    else rec.beforeFrame(f);
  };
  const step = {
    transport,
    sim: w.sim,
    seatWorld: seatWorldFor(null, w.sim),
    config: null,
    runTick: () => {
      for (const mev of missionTick(w)) if (mev.kind === 'missionEnd') { result = mev.result; rec.markEnded(mev.result, mev.result === 'victory' ? 'objectives' : 'defeat'); }
    },
    beforeFrame,
    afterFrame: () => rec.afterFrame(),
  };
  for (let t = 0; t < SCRIPT_MAX_TICKS && result === null; t++) {
    for (const cmd of orders.get(t) ?? []) transport.queueCommand(cmd);
    if (runFrames(step, 1).ran !== 1) throw new Error('a frame did not run');
  }
  if (result === null) throw new Error(`the scripted mission did not end inside ${SCRIPT_MAX_TICKS} ticks`);
  const file = heldReplay();
  if (file === null || !isMissionReplay(file)) throw new Error('finish held no mission recording');
  return { file, live: { tick: w.sim.tickCount, hash: w.sim.hash() }, economy: w.runtime.economyHash(), inputs, result };
}

/** What the viewer's boot does for a mission file, headless: the start the FILE carries, the recorded frames through `ReplayTransport`. */
export function replayMissionToEnd(file: MissionReplayFile, o: { speed?: ReplaySpeed; frameMs?: number; perFrame?: number; inputs?: (from: MissionReplayInputs) => MissionReplayInputs } = {}): ReplayDigest {
  const start = parseStartInputs(file.header.mission.start);
  if (start === null) throw new Error('the file carries no readable start');
  const inputs = (o.inputs ?? ((x) => x))(inputsOf(start));
  const w = buildMissionWorld({ missionId: file.header.mission.id, seed: file.header.mission.seed, inputs });
  let clock = 0;
  const transport = new ReplayTransport(denseFrames(file), { now: () => clock, ...(o.speed === undefined ? {} : { speed: o.speed }) });
  const step = { transport, sim: w.sim, seatWorld: seatWorldFor(null, w.sim), config: null, runTick: () => { missionTick(w); } };
  while (transport.position < transport.total) {
    clock += o.frameMs ?? 16;
    runFrames(step, o.perFrame ?? 4);
  }
  return { tick: w.sim.tickCount, hash: w.sim.hash() };
}

