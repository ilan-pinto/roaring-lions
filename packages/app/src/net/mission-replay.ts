/**
 * What a replayed single-player mission is booted from (GH-2104). The viewer (`ui/replay-viewer.ts`) turns a mission file into a
 * `MissionReplayRun` and hands it to `bootBattlefield` as `BattlefieldRequest.replay`; the battlefield then builds the SAME world it
 * builds for a mission, through the same code, except that every input which is not a command comes from `run.inputs` and not from this
 * machine's stores, its URL or its settings. Pure types and one pure function: nothing here reads a store or draws.
 *
 * WHAT `inputs` HOLDS, AND WHY EXACTLY THIS. The world a mission starts is a function of these and of the build (the unit, structure,
 * map and mission JSON, the tuning): the ledger the run was sent in with (it carries the campaign posture, which rewrites the mission,
 * and the roster pool the starting force is drawn from), the bought kit by track and the branch owned on each (the type table the sim is
 * built with), the bought units (the unlock gates of the loan and of the dock), the deploy pick (which roster bodies go), the amendments
 * to the orders, and the sim's seed. `mission-resume.ts` already names those six for a save; a replay reads them the same way.
 */
import type { MatchTransport } from '@lions/net';
import type { CommandSink } from '../input/intents';
import type { CampaignLedger } from '../ledger-store';
import type { StartInputs } from '../mission-resume';
import type { HudElement } from '../ui/hud-elements';
import type { DeploySelection } from '../ui/deploy-select';
import type { EndDigest } from './replay-file';

/** The inputs a mission boot overrides, in the shapes the boot holds them in. */
export interface MissionReplayInputs {
  ledger: CampaignLedger;
  boughtUnits: ReadonlySet<string>;
  ownedTiers: StartInputs['tiers'];
  ownedPicks: StartInputs['picks'];
  /** The deploy screen's answer, or null when the screen was never touched (the ledger is then handed over as it is). */
  deploy: DeploySelection | null;
  /** The run's amendment ids; empty for an unamended run. */
  amendments: readonly string[];
  /** GH-298: the officer the run was sent in with, or null. */
  officer: NonNullable<StartInputs['officer']> | null;
}

/** The descriptor a file carries, as the values the boot overrides. */
export function inputsOf(start: StartInputs): MissionReplayInputs {
  return {
    ledger: start.ledger,
    boughtUnits: new Set(start.unlocks),
    ownedTiers: start.tiers,
    ownedPicks: start.picks,
    deploy: start.deploy === null ? null : { chosen: new Set(start.deploy) },
    amendments: start.amendments ?? [],
    officer: start.officer ?? null,
  };
}

/** What the battlefield hands the viewer once it is up: two reads and nothing that orders a unit. */
export interface MissionReplayHandle {
  /** The ticks the page's sim has run. */
  read(): { tick: number };
  /** The page's sim at this moment: the ticks it has run and its `sim.hash()`, and (GH-2316) its runtime's `economyHash()` when it has one. */
  digest(): EndDigest;
}

export interface MissionReplayHooks {
  onReady(h: MissionReplayHandle): void;
  /** The last recorded frame has run: the replay is over. Once. */
  onEnd(): void;
}

/** One replay of a mission, as `bootBattlefield` takes it. */
export interface MissionReplayRun {
  missionId: string;
  /** The sim's seed the mission was recorded with. */
  seed: number;
  inputs: MissionReplayInputs;
  /** The recorded frames, released at the viewer's pace (`ReplayTransport`). A replay has no room and no way to speak to one. */
  transport: MatchTransport;
  /** The recording's length: the frame loop stops there. */
  capTicks: number;
  hooks: MissionReplayHooks;
  /** The HUD a watcher gets (the spectator's), and the sink that drops every order: handed in so the entry chunk imports neither. */
  shown: ReadonlySet<HudElement>;
  sink: CommandSink;
}
