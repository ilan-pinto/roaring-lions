/**
 * An offline versus match against the computer seat (GH-1388): the config both sides run, the transport that is the whole "room", and
 * the arming the lobby does. Loaded on demand (a dynamic import from `main.ts`) so the script, the view and the fog tracker stay out of
 * the main chunk until a player asks for them.
 *
 * There is no room, no socket and no request. The human is seat 0 and the host end; the computer is seat 1. `OfflineMatchTransport` is a
 * `LocalTransport` with a second seat: a frame per requested tick, the human's queued commands in the first frame of a batch, the
 * computer's in the frame of the tick they were decided for. The battlefield runs it down the same path as a room (`runFrames`,
 * `applyFrame`'s ownership check, the hash-tick outcome), and local pacing, pause and speed apply as in single-player.
 */
import { canonicalOrder, callsignOrDefault, factionsOfMatchup, flagSetupFor, offlineSpecialsAllowed, offlineSwapsAllowed, sidesOfFactions, validateConfig, type Frame, type Matchup, type MatchConfig, type MatchTransport, type Seat, type Stamped, type TransportStatus, type WinMode } from '@lions/net';
import type { Command } from '@lions/sim';
import { computerLevelOf, withholdOf, type ComputerLevelId } from '@lions/data';
import { createCommander } from './computer/commander';
import { commanderOptionsOf } from './computer/level-behaviour';
import { ComputerSeat, type ComputerSeatOptions } from './computer/computer-seat';
import { computerSeatOpen } from './computer/open-cells';
import type { MatchWorld } from './match-world';
import { OFFLINE_CODE, armOffline, type OfflineHandle } from './offline-slot';
import { ownedOfflineSpecials } from './offline-specials';
import { pickedOfflineSwaps, swapsAfterLevel } from './offline-swaps';

/** The human's seat. The computer takes the other. */
export const HUMAN_SEAT: Seat = 0;
export const COMPUTER_SEAT: Seat = 1;

/** GH-3508: whether the computer's own KDF seat starts with a medic team too, as the player's does, so that playing Sarim against
 *  it is not a different deal from playing KDF. Set `false` to give the player's seat alone. */
export const COMPUTER_KDF_STARTS_WITH_MEDIC = true;

export class OfflineMatchTransport implements MatchTransport, OfflineHandle {
  readonly local = true;
  readonly offline = true as const;
  private nextTick = 0;
  private seq = 0;
  private pending: Stamped[] = [];
  private closed = false;

  constructor(readonly computer: ComputerSeat) {}

  attach(world: MatchWorld): void {
    this.computer.attach(world);
  }

  queueCommand(cmd: Command): void {
    if (this.closed) return;
    this.pending.push({ seat: HUMAN_SEAT, seq: this.seq++, cmd });
  }

  take(maxTicks: number): Frame[] {
    const out: Frame[] = [];
    if (this.closed) return out;
    for (let i = 0; i < maxTicks; i++) {
      const tick = this.nextTick;
      // The computer decides from the world as it stands at the start of `tick`, so a decision tick opens a batch: the frames before it
      // have all been run by the caller (the next `take` comes after them).
      if (i > 0 && this.computer.decidesAt(tick)) break;
      const human = i === 0 ? this.pending : [];
      if (i === 0) this.pending = [];
      out.push({ tick, cmds: canonicalOrder([...human, ...this.computer.commandsFor(tick)]) });
      this.nextTick++;
    }
    return out;
  }

  reportTick(): void {}
  status(): TransportStatus { return { kind: 'local' }; }
  close(): void { this.closed = true; }
}

export interface OfflineRequest {
  map: string;
  /** The human's side of the pairing: `kdf` or `sarim` plays the skirmish economy in annihilation (a win mode there is the placed forces), `mirror` the placed forces. The computer plays the other faction. */
  matchup: Matchup;
  /** How the match is won; absent is annihilation. Only the modes `winModesOffered` lists for the ground and pairing are valid (`computerSeatOpen`). */
  winMode?: WinMode;
  /** The human's name; the computer's is `computerName`. */
  callsign: string;
  /** What the computer seat is called wherever a seat is named: the caller passes `t('versus.cpu.callsign')`, so every word is a catalogue key. */
  computerName: string;
  /** The build string; informational offline. */
  build: string;
  seed: number;
  /** GH-1389: the computer level (data/computer/levels.json), a stated handicap on the computer's force size. Absent: the
   *  computer fields its whole force, exactly as before levels existed. */
  level?: ComputerLevelId;
  /** GH-2362: the unit ids the player's account has bought (`main.ts`: `accountState().boughtUnits`, the single-player view, earned
   *  or bought with coins). The Store specials among them join the HUMAN seat's camp menu (`unlocks`), only where `offlineSpecialsAllowed`
   *  says so: a KDF human against Sarim, to annihilation. Absent or empty, the config is the one it always was. */
  owned?: Iterable<string>;
  /** GH-3349: the owned Store specials the player chose to field in place of standard units, for a match with no camp (a mirror or a
   *  goal match, the player on KDF). Only those also in `owned`, with a partner (`data/computer/swaps.json`), are written; in KDF
   *  against KDF the computer's seat gets the same list, less the ones its level left no partner for. Absent or empty, or in a match
   *  where a swap is not allowed (`offlineSwapsAllowed`), the config is the one it always was. The setup screens' tick list passes it
   *  (GH-3350, `fieldedRequest`). */
  swaps?: Iterable<string>;
}

/**
 * GH-3350: what a setup screen's tick list becomes in a request. `ticked` is what the screen sent (the Skirmish screen and the versus
 * screen's computer button both send it); `bought` is the account's own list, read by the shell. A screen cannot grant a unit: only
 * the ticked ids the account owns go on, as BOTH `owned` (the camp menu, where the match has a camp) and `swaps` (where it has none).
 * Which of the two a match reads, if either, is `offlineConfig`'s rule, not this function's. A caller with no tick list (`ticked`
 * absent) is the request it always was: everything owned on the camp menu, and no swap.
 */
export function fieldedRequest(bought: Iterable<string>, ticked: readonly string[] | undefined): Pick<OfflineRequest, 'owned' | 'swaps'> {
  if (ticked === undefined) return { owned: [...bought] };
  const has = new Set(bought);
  const fielded = ticked.filter((id) => has.has(id));
  return { owned: fielded, swaps: fielded };
}

/** The match both sides run: matched kits, real time, the human at the host end. */
export function offlineConfig(r: OfflineRequest): MatchConfig {
  // GH-1390: the lobby seats the computer on every ground, pairing and win mode the coverage probe read clean (`OPEN_COMPUTER_CELLS`), and a win mode is played
  // as a room plays it. A cell the probe read as a seat that stopped playing, or has not read, is closed; the lobby never offers it, and this refuses it too.
  if (!computerSeatOpen(r.map, r.matchup, r.winMode ?? null)) throw new Error(`offline match: the computer seat is not open on ${r.map} (${r.matchup}, ${r.winMode ?? 'annihilation'})`);
  const factions = factionsOfMatchup(r.matchup);
  const sides = sidesOfFactions(factions);
  // GH-1389: the level's handicap goes on the COMPUTER seat's `withhold`, read for the faction THAT seat plays (Kornets when the
  // computer is Sarim, Lavis when it is KDF: lead ruling, 19 Nov 2026), and only when it leaves something at home, so a level
  // that fields the whole force (and no level at all) mints the very config it always did.
  const withhold = r.level === undefined ? {} : withholdOf(computerLevelOf(r.level), factions[COMPUTER_SEAT]);
  const handicap = Object.keys(withhold).length > 0 ? { withhold } : {};
  const seat = (s: Seat, kind: 'human' | 'bot', name: string) => ({
    seat: s, side: sides[s], faction: factions[s], kit: 'matched', tiers: {}, unlocks: [],
    player: kind === 'bot' ? 'computer' : 'you', callsign: name, kind,
    ...(kind === 'bot' ? handicap : {}),
    // GH-2202: the level's NAME rides the computer seat, so the config (a stored one, a replay) says which computer it played, `hard` included.
    ...(kind === 'bot' && r.level !== undefined ? { level: r.level } : {}),
    // GH-3508: a KDF seat of a match against the computer starts with a medic team (Sarim has none).
    ...(factions[s] === 'kdf' && (kind === 'human' || COMPUTER_KDF_STARTS_WITH_MEDIC) ? { medic: true as const } : {}),
  });
  const c = validateConfig({
    matchId: OFFLINE_CODE, code: OFFLINE_CODE, seed: r.seed, map: r.map, mode: 'versus',
    seats: [seat(HUMAN_SEAT, 'human', callsignOrDefault(r.callsign)), seat(COMPUTER_SEAT, 'bot', r.computerName)],
    pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: r.build, dataDigest: 0,
    ...(r.winMode !== undefined ? { winMode: r.winMode } : {}), ...(flagSetupFor(r.map, r.winMode) !== undefined ? { flagSetup: true as const } : {}),
  });
  if (c === null) throw new Error(`offline match: the config for ${r.map} (${r.matchup}) did not validate`);
  // GH-2362 (the lead's ruling of 15 Dec 2026, option B): the human's owned Store specials ride on its seat's `unlocks`, so a replay
  // rebuilds the world from the config alone. Only where the match has a camp menu for them (a KDF human, an economy match): a mirror, a
  // Sarim human or a win-mode match gets none and is the config it always was. No special owned is no change at all.
  const specials = r.owned === undefined ? [] : ownedOfflineSpecials(r.owned);
  const human = c.seats[HUMAN_SEAT];
  // GH-3349: where the match has no camp, the player's picked specials take standard units' places instead (never both: a swap is
  // refused in an economy match, `offlineSwapsAllowed`, and a camp menu needs one).
  const swapped = withSwaps(c, r);
  if (swapped !== null) return swapped;
  if (specials.length === 0 || !offlineSpecialsAllowed(c, human)) return c;
  const withSpecials = validateConfig({ ...c, seats: c.seats.map((s) => (s === human ? { ...s, unlocks: specials } : s)) });
  if (withSpecials === null) throw new Error(`offline match: the config for ${r.map} (${r.matchup}) with Store specials did not validate`);
  return withSpecials;
}

/** GH-3349: `c` with the request's picked swaps on the human seat (and the computer's, in KDF against KDF), or `null` when the request
 *  picks none the player owns or this match takes none. What it writes is what `swapsRefusal` accepts (the world reads that again). */
function withSwaps(c: MatchConfig, r: OfflineRequest): MatchConfig | null {
  const picked = r.owned === undefined || r.swaps === undefined ? [] : pickedOfflineSwaps(r.owned, r.swaps);
  if (picked.length === 0) return null;
  const bot = c.seats[COMPUTER_SEAT];
  const mirrored = bot.faction === 'kdf' ? swapsAfterLevel(picked, bot.withhold) : [];
  const candidate = { ...c, seats: c.seats.map((s) => (s.seat === HUMAN_SEAT ? { ...s, swaps: picked } : mirrored.length > 0 ? { ...s, swaps: mirrored } : s)) as unknown as MatchConfig['seats'] };
  if (!offlineSwapsAllowed(candidate, candidate.seats[HUMAN_SEAT])) return null;
  const out = validateConfig(candidate);
  if (out === null) throw new Error(`offline match: the config for ${r.map} (${r.matchup}) with swaps does not validate`);
  return out;
}

/** The transport and config for a request, not yet armed. */
export function offlineMatch(r: OfflineRequest, seat: Partial<ComputerSeatOptions> = {}): { transport: OfflineMatchTransport; config: MatchConfig; computer: ComputerSeat } {
  const config = offlineConfig(r);
  // The commander (slice 1: defend, zones, production, guard) unless the caller names a script or another commander. Slices 2 and 3 are off absent a level; a level turns them on (GH-2059, `level-behaviour.ts`).
  // GH-2202: the level is read BACK from the config the match runs on, so the seat plays the level the config names and no other.
  const level = config.seats[COMPUTER_SEAT].level;
  const computer = new ComputerSeat({ seat: COMPUTER_SEAT, side: config.seats[COMPUTER_SEAT].side, ...(level !== undefined ? { level } : {}), ...(seat.policy === undefined && seat.commander === undefined ? { commander: createCommander(commanderOptionsOf(level)) } : {}), ...seat });
  return { transport: new OfflineMatchTransport(computer), config, computer };
}

/** Arms a match for the next `connectMatch` and returns the `?net=` value that opens it. */
export function armOfflineMatch(r: OfflineRequest): string {
  const m = offlineMatch(r);
  armOffline({ transport: m.transport, seat: HUMAN_SEAT, config: m.config });
  return OFFLINE_CODE;
}
