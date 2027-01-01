/** The whole input to both simulations (spec §2.1). `mode: 'sandbox'` is
 *  N0's two-humans-on-side-0 room; `'versus'` arrives with N1. */
export type Seat = 0 | 1;
export type Faction = 'kdf' | 'sarim';

export interface SeatConfig {
  seat: Seat;
  side: 0 | 1;
  faction: Faction;
  /** Standard kit only (GH-2045): the "Bring your brigade" room kind is gone, so every seat of every room is `matched` and
   *  `validateConfig` refuses anything else. The field stays so a stored config or a replay still round-trips. */
  kit: 'matched';
  /** GH-2045: always `{}`. A bought kit no longer travels in a versus room; the field stays so a stored config or a replay
   *  still round-trips, and `validateConfig` refuses a non-empty one. */
  tiers: Record<string, Record<string, number>>;
  /** GH-2045: absent or `{}`, for the reason `tiers` is. */
  picks?: Record<string, Record<string, 1 | 2>>;
  /** `[]` in every ROOM (GH-2045: no Store special joins a room's force). GH-2362 (the lead's ruling of 15 Dec 2026, option B):
   *  the one exception is an OFFLINE match against the computer (`OFFLINE_MATCH_CODE`), where the HUMAN seat's owned Store
   *  specials ride here so a stored config or a replay rebuilds the same world (`offlineConfig` writes it; the app's
   *  `offlineSpecialsBySide` reads it). `validateConfig` refuses a non-empty one anywhere else (`offlineSpecialsAllowed`). */
  unlocks: string[];
  /** GH-1389: the units this seat's placed force leaves at home, unit type id -> how many, the STATED force handicap of
   *  a computer level (data/computer/levels.json). Only on a `bot` seat in a versus config, and only an OFFLINE match
   *  against the computer seat sets it (`offlineConfig`); the room never mints it. Absent is the whole force, as every
   *  room before it. It names units to leave out and nothing else: no purse, income or vision field exists here. */
  withhold?: Record<string, number>;
  /** GH-2202 (Multiplayer B2b): the computer level the offline skirmish was started at (`easy`, `medium` or `hard`), so a stored
   *  config or a replay says which computer it played. Only on a `bot` seat in a versus config, and only an OFFLINE match against the
   *  computer seat sets it (`offlineConfig`); the room never mints it. Absent is the commander with no level, as every match before
   *  the picker. The handicap itself is `withhold`; the commander's behaviour per level is the app's (`level-behaviour.ts`), so this
   *  names the level and nothing else. `hard` fields the whole force, so without this field it could not be told from no level. */
  level?: ComputerLevel;
  /** GH-3349 (the lead's ruling of 29 Dec 2026 on GH-3345: "Yes, swap them"): the Store specials that take a standard unit's place
   *  in this seat's PLACED force, each standing where one placement of its partner stood. Only in an OFFLINE match against the
   *  computer that has no camp (`offlineSwapsAllowed`): on the human KDF seat, and on the computer's seat only in KDF against KDF,
   *  where it makes the same swaps. `offlineConfig` writes it and `validateConfig` refuses it anywhere else. Absent is the
   *  standard force, as every match before it; an empty list is refused, so "none" has one spelling. Which unit a special
   *  replaces is the app's and the data's (`data/computer/swaps.json`, `offline-swaps.ts`): this names the specials and nothing else. */
  swaps?: string[];
  /** GH-3508 (the lead's ruling of 1 Jan 2027: matches against the computer also start with a medic; online matches stay as they
   *  are): this seat's placed force has a medic team on top of its table. Only on a KDF seat of an offline match against the
   *  computer (`offlineMedicAllowed`); `offlineConfig` writes it, so a stored config or a replay rebuilds the same world.
   *  Strictly `true`; absent is the force as it always was. */
  medic?: true;
  player: string;
  callsign: string;
  kind: 'human' | 'bot';
}

/** How a versus room is WON beside annihilation (GH-976): `camp` razes the enemy camp, `points` is a points race, `flag` is
 *  capture the flag, v1 a RAID (GH-976 P3): hold the enemy flag zone alone for the mode file's `hold_s`; no carried flag.
 *  A twin of @lions/data's `WIN_MODES` (the Worker imports net and not data), held to it by
 *  `tools/src/validate_versus_modes.test.ts`. Absent on a config is annihilation, the default, and every room
 *  that has ever been played. */
export const WIN_MODES = ['camp', 'points', 'flag'] as const;
export type WinMode = (typeof WIN_MODES)[number];

/** The maps each win mode has been READ fair on (GH-976 P1; `pnpm versus:probe -- --mode=...`, 288 held-out seeds, 4000-4287,
 *  both ends active and each end passive in turn): the lobby of a later phase offers a mode on these maps and no others
 *  (`winModeAllowed`). Nothing consults it in phase 1 -- no room offers a mode yet -- and `validateConfig` does not (the probe
 *  and the tests play modes anywhere a mode file stands).
 *
 *  - `points` reads fair on both: wadi_tarfan east 56.3% (within the 60/40 bar), 93.8% of games decided by the goal, the passive
 *    end lost 288 of 288 from each end; milh_flats west 57.3%, 98.3% by the goal, the passive end lost 288 of 288 from each end.
 *  - `camp` (GH-976 P1) read fair (53.5% and 58.0%) and FAILED the other two bars on both maps at the camps' first positions, so it was
 *    listed on none: 4.9% (wadi_tarfan) and 58.3% (milh_flats) of games were decided by the camp, against 70% required, because two
 *    blobs that attack-move on the other's camp meet and one wipes the other first; and a passive end won 29 and 8 of 288 games
 *    (wadi_tarfan), 47 and 38 (milh_flats), where it must lose them all. GH-976 camp-mode: the camp stands INSIDE the defender's
 *    reach, so a passive force beat an all-in attacker on the way to it. The camp is data (`camps` in the mode file, any open
 *    2x2 within `CAMP_REACH` of the seat's anchor), so it was moved forward, toward the enemy. **`milh_flats` only**, at (15,39) and
 *    (31,7) (it was (4,40) and (42,6)); fitted on seeds 0-191 (192 games a cell: 92 / 100, 96.4% by the goal, the passive end
 *    lost 384 of 384), read once on 4000-4287: west 137 / east 151 / draw 0 (52.4%), 96.5% by the goal, the passive end lost 288
 *    of 288 from each end. Not unfair for this probe's play, which is a race: the raid runs 32 s (east camp) to 82 s (west camp)
 *    and a defender that stands ON its camp (not the probe's passive seat) holds it 55 times of 96 in the west and 8 in the
 *    east. wadi_tarfan, rujm_sawda, wadi_tarfan_l, milh_flats_l, tel_marum and beit_sahwan_outskirts were screened over the camp
 *    ground the reach allows and none gets past 33% decided by the goal (best 22%, wadi_tarfan): their blobs meet, and the wipe
 *    ends the game before a camp falls. That needs an engine rule (annihilation off, or a goal-aware wipe), not data.
 *  - **GH-976, 5 Nov: `camp` on `wadi_tarfan` and `wadi_tarfan_l` too**, with forward camps and `modes.camp.wipe: after_camp` (a wiped side keeps
 *    playing while its camp stands; the screen over the ground the reach allows is above, and it now reads differently once the camp may stand 8-10
 *    tiles out; `MODE_CAMP_REACH` is 10 in `tools/validate_versus_modes.mjs`, the economy camps keep `CAMP_REACH` 6): wadi_tarfan (13,18) / (33,28) (the screened (12,18) / (34,28) put a spawned unit on a camp tile), wadi_tarfan_l (26,30) / (68,64),
 *    exits point-mirrored. The fresh-seed read (28000-28191, 192 per arm) is in the PR that added them; milh_flats_l, rujm_sawda and tel_marum stay out
 *    (no placement passed every gate there: GH-976).
 *  - `flag` (GH-976 P3; the raid probe: two infantry squads go for the flag, the rest of the force plays the base probe) reads
 *    fair on both, flag zones fitted on seeds 0-191 and read on 4000-4287 (288 each): wadi_tarfan east 164 / west 114 / draw 10,
 *    leader 56.9%, 96.5% decided by the goal, the passive end lost 288 of 288 from each end; milh_flats east 150 / west 134 /
 *    draw 4, leader 52.1%, 78.5% by the goal, the passive end lost 288 of 288 from each end. A same-tick double capture is a draw
 *    (the two raids are exact mirrors), not a goal win, in that share.
 *  - GH-976 P4 added the five other open maps, each fitted on seeds 0-191 and read once on 4000-4287 (288 each). The leader's
 *    share is over ALL the games, then over the DECISIVE games alone (a draw is nobody's), both inside 60/40 on every row below,
 *    and the passive end lost 288 of 288 from each end on every row:
 *
 *    | map | mode | west / east / draw | leader (all / decisive) | decided by the goal |
 *    |---|---|---|---|---|
 *    | tel_marum | points | 155 / 133 / 0 | 53.8% / 53.8% | 79.2% |
 *    | tel_marum | flag | 158 / 130 / 0 | 54.9% / 54.9% | 99.7% |
 *    | beit_sahwan_outskirts | points | 140 / 148 / 0 | 51.4% / 51.4% | 73.6% |
 *    | beit_sahwan_outskirts | flag | 148 / 140 / 0 | 51.4% / 51.4% | 100.0% |
 *    | rujm_sawda | points | 158 / 130 / 0 | 54.9% / 54.9% | 93.8% |
 *    | rujm_sawda | flag | 127 / 115 / 46 | 44.1% / 52.5% | 80.6% |
 *    | wadi_tarfan_l | points | 135 / 153 / 0 (12000-12287, see below) | 53.1% / 53.1% | 96.2% |
 *    | wadi_tarfan_l | flag | 122 / 129 / 37 | 44.8% / 51.4% | 87.2% |
 *    | milh_flats_l | points | 139 / 149 / 0 | 51.7% / 51.7% | 99.7% |
 *    | milh_flats_l | flag | 144 / 144 / 0 | 50.0% / 50.0% | 97.9% |
 *
 *    The fits are brittle in position and in the rates (a one-tile move of a flag, or one point of the kill weight on tel_marum,
 *    swings a cell by 5-30 points), so read each as "this ground, at these numbers, is not unfair for this probe's play".
 *    A second look on a range nobody had fitted or read (9000-9287, the PR 1020 review; same files except wadi_tarfan_l points,
 *    which was then at another weight, see below) passed every mirror row it re-read: tel_marum points 158 / 130 / 0, 54.9%,
 *    84.4% by the goal; wadi_tarfan_l flag 126 / 125 / 37, 43.8% / 50.2% decisive, 87.2%; beit_sahwan_outskirts points
 *    133 / 155 / 0, 53.8%, 74.3%. wadi_tarfan_l points (1 point per 100, target 600) was read on a third range, 12000-12287:
 *    135 / 153 / 0, 53.1% over all and decisive games, 96.2% by the goal, the passive end lost 288 of 288 from each end.
 *    KDF against Sarim is `WIN_MODE_FAIR_FACTION_CELLS`'s question.
 *
 *  - **GH-976, 12 Nov: `points` RELISTED on `beit_sahwan_outskirts` and `rujm_sawda` with re-fitted targets (300 and 250).** The lead
 *    delisted both on 12 Nov (PR 1287) after the probes machine's part-2 read (active arm, seeds 4000-4287) put them outside 60/40:
 *    beit_sahwan_outskirts 82 / 206 (71.5% east), rujm_sawda 188 / 100 (65.3% west). The cause is PR 1050 (finite APS, GH-884): after
 *    it about half of the beit_sahwan_outskirts games and a sixth of the rujm_sawda games end by annihilation before the target is
 *    reached. The probes machine's "Re-fit of the two delisted points cells with the finite APS kept" (12 Nov 12:57Z) found that a
 *    lower `target` alone passes the full bars (leader inside 60/40 over all and decisive games, the passive seat losing every game
 *    from either end, at least 70% decided by the goal): beit_sahwan_outskirts 600 -> 325 passes both ranges (55.6% / 95.5% on
 *    4000-4287, 56.6% / 93.4% on 32000-32287), 300 passes the fresh range with more margin (52.1% / 95.8%; not run on 4000-4287);
 *    rujm_sawda 350 -> 275 passes both (57.6% / 95.8%, 53.1% / 94.4%), 250 passes both with more margin (54.2% / 97.6%, 53.1% /
 *    96.9%). The shipped values are the MARGIN steps, 300 and 250, because the smallest passers sat close to the bar (350 on
 *    beit_sahwan_outskirts passed the first range by 0.3 points and failed the fresh one) and a read carries about 5 points of
 *    noise. The race gets shorter (mean game 345 s -> ~200 s and 227 s -> ~186 s). Camp, flag, zones, weights and every other map
 *    are unchanged. */
export const WIN_MODE_FAIR_MAPS: Readonly<Record<WinMode, readonly string[]>> = {
  camp: ['wadi_tarfan', 'milh_flats', 'wadi_tarfan_l'],
  points: ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats', 'rujm_sawda', 'wadi_tarfan_l', 'milh_flats_l'],
  // GH-976 (the lead's ruling of 12 Nov, relisting what GH-1139 pulled on 8 Nov): flag is offered on the five maps with a staged
  // `flag_setup` block, in the MIRROR only (KDF v KDF), and always with the set-up rules: these five are also `FLAG_SETUP_MAPS`, and the
  // two lists change together (a listed map missing from `FLAG_SETUP_MAPS` would offer the v1 raid GH-1139 pulled, which an opening
  // attack-move won in 32-62 s). The evidence is the "Flag-mode fairness audit" comment on GH-976 (11 Nov, base e8da511): every leader
  // 52-58%, no flag win under 2 minutes, no G1/G4 watch item. The lead's 11 Nov ruling is "ship as it is": capture the flag ships with the
  // shipped placements, the shipped hold, the minute-12 backstop of PR 1201 and the set-up rules. KDF v Sarim stays unlisted
  // (`WIN_MODE_FAIR_FACTION_CELLS.flag` is `{}`: the audit read the mirror only). tel_marum and beit_sahwan_outskirts have no staged
  // block and stay out. The per-map table above is NOT the relist's evidence: its flag rows are the v1 raid, which GH-1139 pulled. The
  // relist's rows are the audit's, in the next comment. Tools and tests build flag worlds directly (`validateConfig` does not read this
  // table), and a test that needs a flag ROOM on another map stands it here for its own duration (read at call time, like
  // `FLAG_SETUP_MAPS`).
  //
  // The audit's mirror rows (set-up rules on, KDF v KDF, strong scripted attacker both seats, early Ready, shipped placements, 45 s hold,
  // minute-12 backstop; seeds 53200-53295, 96 a cell; leader by DECISIVE games / by ALL games; flag wins under 2:00; draws):
  //
  //   | map | W/E decisive | leader (decisive / all) | flag / annihilation / rule | draws | flag wins < 2:00 |
  //   |---|---|---|---|---|---|
  //   | wadi_tarfan | 41 / 30 | 58% / 43% | 1% / 32% / 67% | 26% | 0 |
  //   | milh_flats | 35 / 48 | 58% / 50% | 11% / 25% / 64% | 14% | 0 |
  //   | rujm_sawda | 44 / 39 | 53% / 46% | 10% / 23% / 67% | 14% | 0 |
  //   | wadi_tarfan_l | 46 / 43 | 52% / 48% | 19% / 11% / 70% | 7% | 0 |
  //   | milh_flats_l | 50 / 44 | 53% / 52% | 29% / 21% / 50% | 2% | 0 |
  //
  // 12 Nov DELIST (GH-976, the lead's ruling, amended by his latest LEAD RULING): `milh_flats` is OFF the flag list (and off `FLAG_SETUP_MAPS`;
  // the two change together); `milh_flats_l` STAYS ON. The evidence is the probe's set-up room (`versus:probe --mode=flag`, PR 1306, comment 6831169313; mirror, 288 seeds
  // a map from 4000, a plain attack-move bot, Ready at 20 s): on milh_flats 141 of 288 games (49%) were won by the flag within 2 minutes of
  // the bell, median 83 s (the GH-1139 rush; the bar is 5%); on milh_flats_l the plain bot's west seat won 65.6% (189 / 98). The audit's table above
  // read both maps clean with a strong attacker that masses before it moves, which is a different bot. The lead kept milh_flats_l on the
  // strong-attacker numbers: leader 50-54%, 0 rushes on seeds 4000-4287 and 38000-38287. milh_flats stays offered for every other mode it
  // keeps (camp, points) and comes back only once the strong attacker is re-run on that exact set-up room and the cell passes G1 and G4.
  // wadi_tarfan, rujm_sawda, wadi_tarfan_l and milh_flats_l stay offered.
  //
  // Caveats, from the audit: one scripted attacker that masses before it moves (a bot that attack-moves from the bell may still win
  // early, GH-1139's 0:55); each leader share carries 5-6 points of standard error; wadi_tarfan is a poor balance test (1% by the flag,
  // 26% draws).
  flag: ['wadi_tarfan', 'rujm_sawda', 'wadi_tarfan_l', 'milh_flats_l'],
};

/** The KDF-v-Sarim cells each win mode has been read fair on (GH-976 P4): per mode, per map, the HOSTS (the matchup is the
 *  host's faction, `kdf` or `sarim`, so the two entries are the two seat orders) whose cell passed every bar. The mirror's
 *  table is `WIN_MODE_FAIR_MAPS`; a faction cell is its own read, because a faction pairing in a mode room plays the two
 *  PLACED forces with no economy (`economyRoom` is false for it), and a mode that is fair between two KDF forces says
 *  nothing about KDF against Sarim.
 *
 *  A cell is in this table only if it passed the bars of the mirror's table on its own held-out seeds (4000-4287): the leader
 *  inside 60/40 over all the games and over the decisive games alone, the passive seat lost every game from either end,
 *  and at least 70% of the games decided by the goal.
 *
 *  - Nothing was listed after the GH-976 P4 review, until GH-1381 (below). The one cell that passed, `points` on wadi_tarfan_l at 10 points per 100 value and a
 *    target of 400 (4000-4287: 130 / 158 and 125 / 163, 54.9% and 56.6%), was a kill race, not a points race: about 80% of its
 *    points came from kills (held ground 20%, against 87-91% on the other maps), and at the real race (1 per 100, target 600) the
 *    faction cells read Sarim 63.2% and 64.2% on 9000-9287. It was removed, and the mirror file went back to 1 per 100.
 *  - Read on 4000-4287 and NOT fair, so not listed (leader / decided by the goal, host KDF then host Sarim): `flag` on
 *    wadi_tarfan 100% and 100% / 100.0% (Sarim wins every raid), on tel_marum 88.9% and 100% / 99.7% and 100.0% (Sarim), on
 *    wadi_tarfan_l 100% and 100% / 100.0% (the KDF wins every raid); `points` on wadi_tarfan 88.9% and 93.8% / 15.3% and 17.7%
 *    (Sarim; the two forces annihilate each other first), on tel_marum 72.9% and 94.8% / 24.3% and 4.9% (Sarim). The full table,
 *    with the fitting reads and the levers screened, is in the PR that added this list.
 *
 *  - **GH-1381, 16 Nov (the lead's ruling GH-1378 Q11: the probe runs report-only, and an opening that passes the existing bar may
 *    proceed, no tuning): `camp` on wadi_tarfan and wadi_tarfan_l, both hosts.** Read once on 4000-4287 with the shipped mode files
 *    (forward camps, `wipe: after_camp`), every arm of the camp room's gates (`pnpm versus:probe -- --mode=camp --maps=<id>
 *    --arr=kdf/sarim,sarim/kdf --seed-from=4000 --seeds=288`); west / east, leader, by the goal, then the passive and defend arms:
 *
 *    | map | host | active W / E | leader | by the goal | passive lost (W / E end) | G4 holds W / E | G5 active mean raze |
 *    |---|---|---|---|---|---|---|---|
 *    | wadi_tarfan | kdf | 159 / 129 | 55.2% | 100% | 288 / 288 | 3 / 6 | 23 s of 120 |
 *    | wadi_tarfan | sarim | 144 / 144 | 50.0% | 100% | 288 / 288 | 1 / 0 | 23 s of 120 |
 *    | wadi_tarfan_l | kdf | 139 / 149 | 51.7% | 100% | 288 / 288 | 0 / 7 | 55 s of 240 |
 *    | wadi_tarfan_l | sarim | 155 / 133 | 53.8% | 100% | 288 / 288 | 6 / 0 | 55 s of 240 |
 *
 *    No draw, no cap in an active or passive arm, no wiped-but-unrazed game. A race, like the mirror's (median win 160-210 s; 44 and
 *    51 of 288 won inside 120 s on wadi_tarfan, 3 and 4 on wadi_tarfan_l: report only, no camp gate reads it). Read on the same
 *    seeds and NOT fair, so still not listed: `points` on wadi_tarfan (Sarim 89.2% / 94.4%, 13-16% by the goal), on wadi_tarfan_l
 *    (Sarim 70.5% / 68.4%, 76% by the goal), on tel_marum (48-seed screen: 75.0% / 100%, 2-19% by the goal); `flag` on wadi_tarfan (48-seed screen:
 *    0-2% by the goal) and on wadi_tarfan_l (48-seed screen: 2.1% by the goal).
 *
 *  Absent maps and absent hosts are not offered, and the Worker answers 400 for them (`winModeRequest`). */
export const WIN_MODE_FAIR_FACTION_CELLS: Readonly<Record<WinMode, Readonly<Record<string, readonly ('kdf' | 'sarim')[]>>>> = {
  camp: { wadi_tarfan: ['kdf', 'sarim'], wadi_tarfan_l: ['kdf', 'sarim'] },
  points: {},
  flag: {},
};

/** Whether `map` is one `mode` has been read fair on in `matchup` (the lobby's question): the mirror reads
 *  `WIN_MODE_FAIR_MAPS`, a faction pairing `WIN_MODE_FAIR_FACTION_CELLS` by the host's faction. */
export function winModeAllowed(mode: WinMode, map: string, matchup: Matchup = 'mirror'): boolean {
  if (matchup === 'mirror') return WIN_MODE_FAIR_MAPS[mode].includes(map);
  const cells = WIN_MODE_FAIR_FACTION_CELLS[mode];
  return Object.hasOwn(cells, map) && cells[map].includes(matchup);
}

/** Whether any lobby offers `mode` at all: on some map in the mirror, or in some faction cell. A tool that is TOLD a mode
 *  (`pnpm bot --mode`) can refuse one no room can play (flag was such a mode from GH-1139 to its relist, GH-976, 12 Nov). */
export function winModeOpen(mode: WinMode): boolean {
  return WIN_MODE_FAIR_MAPS[mode].length > 0 || Object.values(WIN_MODE_FAIR_FACTION_CELLS[mode]).some((hosts) => hosts.length > 0);
}

/** A win mode from anything a client sent: unknown reads as none (annihilation). */
export function winModeField(v: unknown): WinMode | undefined {
  return WIN_MODES.find((m) => m === v);
}

/** The modes a lobby offers for `map` in a `matchup`, in `WIN_MODES` order: those read fair on that map in that pairing
 *  (GH-976 P2, P4): the mirror's table, or the faction cell of the host's side. Annihilation, the default, is not
 *  listed: every room can play it. */
export function winModesOffered(map: string, matchup: Matchup = 'mirror'): readonly WinMode[] {
  return WIN_MODES.filter((m) => winModeAllowed(m, map, matchup));
}

/** What a create request asked for, judged: `mode` is the win mode to play (undefined: annihilation), or `refused`
 *  names why the room must not be made. The Worker's route and its room both ask this one question, so they cannot
 *  disagree. Absent, null and the string `annihilation` are annihilation; anything else must be a mode that
 *  `winModesOffered` lists for this map and matchup (GH-976 P4: a KDF-v-Sarim room asks the faction table of its host's
 *  side). A sandbox room takes no mode. */
export type WinModeRequest = { mode: WinMode | undefined; refused?: undefined } | { mode?: undefined; refused: string };
export function winModeRequest(v: unknown, room: { mode: 'sandbox' | 'versus'; map: string; matchup: Matchup }): WinModeRequest {
  if (v === undefined || v === null || v === 'annihilation') return { mode: undefined };
  const mode = winModeField(v);
  if (mode === undefined) return { refused: 'unknown win mode' };
  if (room.mode !== 'versus') return { refused: 'win mode is for versus rooms' };
  if (!winModeAllowed(mode, room.map, room.matchup)) return { refused: room.matchup === 'mirror' ? 'win mode not offered on this map' : 'win mode not offered on this map for this matchup' };
  return { mode };
}

export type Pace = { kind: 'realtime' } | { kind: 'paced'; roundTicks: number; roundWallMs: number };

export interface MatchConfig {
  matchId: string;
  code: string;
  seed: number;
  map: string;
  mode: 'sandbox' | 'versus';
  seats: [SeatConfig, SeatConfig];
  pace: Pace;
  hashEveryTicks: number;
  bufferTicks: number;
  build: string;
  /** Minted 0 by the room and kept for wire compatibility; NOT folded into
   *  any hash since ruling L4 (N2-P3). Each client folds the digest of its
   *  OWN content instead (`packages/app/src/net/content-digest.ts`): a number
   *  the room hands both seats alike cannot tell them apart. */
  dataDigest: number;
  /** Frame ticks between snapshots, a multiple of `hashEveryTicks`. Absent or
   *  0 is off. The room mints it (snapshot spec §4.2); a config persisted
   *  before the field existed reads as off. */
  snapshotEveryTicks?: number;
  /** GH-976: the win mode a versus room plays, when it plays one. Absent is annihilation and changes nothing
   *  about the room. A mode room runs a goals-only runtime, mirror included, with production off
   *  (`economyRoom` is false for it); the match ends on the goal, annihilation or the cap (`outcome.ts`). */
  winMode?: WinMode;
  /** GH-976 v2: a flag room that plays the SET-UP rules (the staged `flag_setup` block, a 3:00 set-up, a 30-minute cap). Minted by the
   *  Worker alone, from `FLAG_SETUP_MAPS` and the room's `winMode` -- never from a client value. Strictly `true` or absent
   *  (`validateConfig`); absent is today's flag raid, byte for byte. */
  flagSetup?: true;
  /** Versus field works (the lead's ruling, 18 Nov 2026: "add it to play with a friend, Annihilation mode option", "KDF vs KDF
   *  only"): the host opened the room with field works on. Each seat then raises the shipped KDF works from its own purse of
   *  `FIELD_WORKS_LOGISTICS` (no income), through a works-only runtime (`buildMatchWorld`). Strictly `true` or absent, and
   *  only in an annihilation room (no `winMode`) of two KDF seats (`validateConfig`, `fieldWorksAllowed`). Absent is today's
   *  room, byte for byte. Both machines build from the config, so a world built without it differs in the runtime digest
   *  from tick 0 (`matchDigest`). */
  fieldWorks?: true;
  /** GH-3283 (the missile resupply design, section 6): the room plays the missile STOCK: a missile team carries what its data says and refills
   *  at a carrier or a camp. Strictly `true` or absent, in a versus config only (`validateConfig`). Absent is missiles without limit, as every room
   *  before it. CLOSED: no room mints it and `/create` does not read it, until a fairness read opens it. It travels here, and not as a constant of
   *  the page, so both machines, a rejoin, a spectator and a replay build the same rule from the one config the room sent. */
  missileStock?: true;
}
/** Whether a config plays the missile stock: `missileStock: true` and nothing else. The one reader every world asks. */
export function missileStockRoom(c: Pick<MatchConfig, 'missileStock'>): boolean {
  return c.missileStock === true;
}

/** The logistics each seat of a field-works room starts with (the lead's ruling, 18 Nov 2026), whole logistics. No income. */
export const FIELD_WORKS_LOGISTICS = 1000;

/** Whether a room may carry `fieldWorks`: a versus room, annihilation (no win mode), both seats KDF. The one predicate the
 *  validator, the Worker's `/create` and the lobby's toggle read. */
export function fieldWorksAllowed(c: { readonly mode: 'sandbox' | 'versus'; readonly winMode?: WinMode | null; readonly factions: readonly [Faction, Faction] }): boolean {
  return c.mode === 'versus' && (c.winMode ?? undefined) === undefined && c.factions[0] === 'kdf' && c.factions[1] === 'kdf';
}

/** Whether a config plays field works: `fieldWorks: true` (which `validateConfig` admits only where `fieldWorksAllowed`). */
export function fieldWorksRoom(c: Pick<MatchConfig, 'fieldWorks'>): boolean {
  return c.fieldWorks === true;
}

/** What `/create` asked for: `true` on, anything else off. A request for it where it is not allowed is refused (the Worker
 *  answers 400), never quietly dropped, so a host is never shown a room without the works they asked for. */
export type FieldWorksRequest = { on: boolean; refused?: undefined } | { on?: undefined; refused: string };
export function fieldWorksRequest(v: unknown, room: { mode: 'sandbox' | 'versus'; matchup: Matchup; winMode?: WinMode }): FieldWorksRequest {
  if (v !== true) return { on: false };
  if (!fieldWorksAllowed({ mode: room.mode, winMode: room.winMode, factions: factionsOfMatchup(room.matchup) })) return { refused: 'field works are for an annihilation room, KDF against KDF' };
  return { on: true };
}

/** The cadence the room mints, in frame ticks: one a minute at 20 Hz (D2). */
export const SNAPSHOT_EVERY_TICKS = 1200;
/** The largest cadence a config may carry: one an hour at 20 Hz. */
export const SNAPSHOT_EVERY_TICKS_MAX = 72_000;

/** A config's snapshot cadence in frame ticks; 0 means off. */
export function snapshotEvery(c: Pick<MatchConfig, 'snapshotEveryTicks'>): number {
  return c.snapshotEveryTicks ?? 0;
}

/** Whether frame `tick` is a snapshot tick for cadence `every`: the last tick
 *  of each interval, so tick 1199 for 1200 (the state AFTER that tick's frame
 *  is what a snapshot holds). Off (`every` <= 0) is never a snapshot tick. */
export function isSnapshotTick(tick: number, every: number): boolean {
  return every > 0 && tick >= 0 && (tick + 1) % every === 0;
}

/** What the host of a versus room picks (2026-10-14, the quick version before
 *  N3): `mirror` is KDF against KDF, as every room was before; `kdf` and
 *  `sarim` are the HOST's faction, and the guest gets the other. */
export type Matchup = 'mirror' | 'kdf' | 'sarim';
export const MATCHUPS: readonly Matchup[] = ['mirror', 'kdf', 'sarim'];

/** A matchup from anything a client sent: unknown reads as the mirror. */
export function matchupField(v: unknown): Matchup {
  return v === 'kdf' || v === 'sarim' ? v : 'mirror';
}

/** Each SEAT's faction for a matchup (index 0 is the host's seat). */
export function factionsOfMatchup(m: Matchup): [Faction, Faction] {
  if (m === 'kdf') return ['kdf', 'sarim'];
  if (m === 'sarim') return ['sarim', 'kdf'];
  return ['kdf', 'kdf'];
}

/** Each SEAT's sim side for a pair of seat factions (LD1, N3 Task 2): in a
 *  KDF-vs-Sarim pairing the KDF seat is side 0 and the Sarim seat side 1,
 *  whichever seat hosts; in a mirror (or a sandbox room's KDF pair) seat s is
 *  side s, as every room was before. Where a side STANDS is the seat's, not
 *  the side's (`endOfSeat`): a Sarim host is side 1 at the friendly end. */
export function sidesOfFactions(f: readonly [Faction, Faction]): [0 | 1, 0 | 1] {
  return f[0] !== f[1] && f[0] === 'sarim' ? [1, 0] : [0, 1];
}

/** Each SEAT's sim side for a host's matchup: `sidesOfFactions` of `factionsOfMatchup`. */
export function sidesOfMatchup(m: Matchup): [0 | 1, 0 | 1] {
  return sidesOfFactions(factionsOfMatchup(m));
}

/** Whether a room plays on the skirmish economy (N3 Task 3, Q1): a versus room
 *  whose two seats field different factions. Such a room builds a
 *  `MissionRuntime` (camps, purses, doctrine menus, income zones); a mirror
 *  room -- KDF against KDF -- keeps today's placed-force match and builds none. */
export function economyRoom(config: Pick<MatchConfig, 'mode' | 'seats' | 'winMode'>): boolean {
  // GH-976: a win-mode room plays goals, not an economy, whoever the two factions are.
  return config.mode === 'versus' && config.seats[0].faction !== config.seats[1].faction && config.winMode === undefined;
}

/** Where a seat's force spawns: the host (seat 0) on the map's `friendly`
 *  anchor, the guest on `hostile` -- by SEAT, never by side, so picking Sarim
 *  does not move the host's end (LD1, N3 Task 2). */
export type SpawnEnd = 'friendly' | 'hostile';
export function endOfSeat(seat: Seat): SpawnEnd {
  return seat === 0 ? 'friendly' : 'hostile';
}

/** The maps a versus room is offered on (the lead's ruling on #561,
 *  2026-10-14, "Limit, then fix"): the two the versus probe measured close to
 *  even in a mirror match (#589, `pnpm versus:probe`). On
 *  `beit_sahwan_outskirts` the west spawn's Lavis once survived 75% of the
 *  time against 15% for the east -- terrain, not side logic -- so a map
 *  nobody has measured is not a fair contest. The lobby offers only these
 *  (`versusMaps`) and the route and the room both refuse any other with a 400
 *  before a room exists (`versusMapAllowed`); a sandbox room, two humans on
 *  one side, has no contest to be fair about and is not limited.
 *
 *  A further map re-opens only after its per-map fair start points are
 *  authored and measured within 60/40 at 48 seeds per spawn order. The two
 *  dedicated versus maps (2026-10-14) are those: point-symmetric, with their
 *  seats named `versus_0`/`versus_1` and read by name (`sandboxAnchors`), and
 *  the probe's mirror read at 48 seeds is wadi_tarfan west 22 / east 25 /
 *  1 draw and milh_flats 24 / 24. wadi_tarfan's room seats moved to
 *  `VERSUS_SEATS` in GH-769 (mirror at 96 seeds: west 45 / east 51).
 *
 *  `beit_sahwan_outskirts`' room seats are no longer the heuristic's: after
 *  PR #721 the mirror read west 38 / east 10 there, and its measured seats
 *  live in `VERSUS_SEATS` (packages/app/src/net/versus-seats.ts). */
export const VERSUS_FAIR_MAPS: readonly string[] = ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats', 'rujm_sawda', 'wadi_tarfan_l', 'milh_flats_l', 'long_crest'];

// The large 80x80 map (GH-913 L8) joins as a MIRROR-ONLY map, the lead's ruling of 1 Nov: its mirror was
// accepted at the shipped seat (12,12) on the 576-seed reading (west 52.3%), while its KDF-vs-Sarim cells
// read KDF 66-74% and the tunnels cell about 96%, so it is in `FACTION_MATCHUP_MAPS` never. Opened after
// the ground and decor chunking (PR 932) and a frame re-check on high. Formations are open on it since its own S4 run of 3 Nov (GH-913): mirror cell, 0 TRIP of 3.
//
// The large 96x96 Wadi Tarfan (GH-920 B7) joins for the mirror AND both faction cells (it is in
// `FACTION_MATCHUP_MAPS` too): B4 read every offered cell at its shipped seats (20,20)/(75,75) inside 60/40 on held-out
// seeds (set C, 4000-4287, 288 seeds a cell; the lead's ruling of 2 Nov: fair at its seats, the one-tile seat
// neighbourhood is a report, not a gate). Formations are open on it since 7 Nov (GH-859): its S4 run of 3 Nov tripped one cell of 21, the 6 Nov re-run none of 21.
//
// The large 96x96 Milh Flats (GH-920 B7) joins as a MIRROR-ONLY map, like its 48x48 original, and is in
// `FACTION_MATCHUP_MAPS` never: B4 read only the mirror cells at its seats (20,75)/(75,20), KDF v KDF 50.0% pooled over
// 480 seeds (49.7% on the held-out 4000-4287), Sarim v Sarim 55.4% (report only). Formations are open on it since its own S4 run of 3 Nov (GH-913): mirror cell, 0 TRIP of 3.

/** Whether a versus room may be hosted on `map`. */
export function versusMapAllowed(map: string): boolean {
  return VERSUS_FAIR_MAPS.includes(map);
}

/** The maps a KDF-vs-Sarim matchup is offered on (the lead's ruling,
 *  2026-10-14): Tel Marum -- the map the versus probe balanced the Sarim
 *  force on -- and Wadi Tarfan, which was opened on a 48-seed reading inside
 *  sampling noise; at 96 seeds it read outside (GH-769), and it now stands on
 *  measured seats (10,10)/(37,37) in `VERSUS_SEATS` with every tunnel route at
 *  capacity 3 (GH-945; before it, seats (11,11)/(36,36) and capacities 1 / 2 and 1 / 3, GH-421 and GH-560), reading within 60/40 at 384 seeds (placed Sarim-friendly about 56 pooled over 768, unchanged by GH-945) on placed force, economy and
 *  tunnel cell 3 in both spawn orders. Milh Flats is NOT here: Sarim on the west seat lost 33 of 48
 *  (KDF 68.8%), so it is a mirror-only map. The mirror plays on the fair maps
 *  (`VERSUS_FAIR_MAPS`); a non-mirror pairing is narrower still. The lobby
 *  offers no other pairing and the room refuses one (`matchupAllowed`). */
export const FACTION_MATCHUP_MAPS: readonly string[] = ['tel_marum', 'wadi_tarfan', 'wadi_tarfan_l'];

/** The match cap, in minutes, of a room on a map whose rules file says more than the default (GH-913 L8).
 *  A TWIN of `cap_minutes` in data/versus/<map>.json, kept here because the Worker imports @lions/net and
 *  not @lions/data (it would pull every map into the bundle for one number).
 *  `tools/src/validate_versus_rules.test.ts` holds this table to every rules file, both ways. */
export const MAP_CAP_MINUTES: Readonly<Record<string, number>> = { rujm_sawda: 35, wadi_tarfan_l: 35, milh_flats_l: 35, long_crest: 35 };

/** GH-976 v2: the maps a FLAG room plays the set-up rules on: the four `WIN_MODE_FAIR_MAPS.flag` lists (the lead's rulings of
 *  12 Nov: relisted five, then milh_flats delisted; change both together). milh_flats keeps a staged
 *  `flag_setup` block on disk but is not offered. Read at CALL time (`flagSetupFor`), so a
 *  test may stand a map in it. */
export const FLAG_SETUP_MAPS: readonly string[] = ['wadi_tarfan', 'rujm_sawda', 'wadi_tarfan_l', 'milh_flats_l'];

/** The flag match cap, in minutes, of a set-up room on every map, set-up included. A TWIN of `FLAG_SETUP_CAP_MINUTES` in
 *  @lions/data (the Worker imports net and not data), held to it by `tools/src/validate_versus_modes.test.ts`. */
export const FLAG_SETUP_CAP_MINUTES = 30;

/** What the Worker mints into a room's config: `true` for a FLAG room on a map in `FLAG_SETUP_MAPS`, else undefined. The one place the
 *  rule lives; the lobby asks it too, to read the hold a room will play. */
export function flagSetupFor(map: string, winMode: WinMode | null | undefined): true | undefined {
  return winMode === 'flag' && FLAG_SETUP_MAPS.includes(map) ? true : undefined;
}

/** Whether a config plays the flag set-up rules: a FLAG room carrying `flagSetup: true`. */
export function flagSetupRoom(c: Pick<MatchConfig, 'winMode' | 'flagSetup'>): boolean {
  return c.winMode === 'flag' && c.flagSetup === true;
}

/** The match cap every map has unless `MAP_CAP_MINUTES` says more: 25 minutes. */
export const MATCH_CAP_MINUTES_DEFAULT = 25;

/** The cap of a room on `map`, in minutes. */
export function matchCapMinutes(map: string | null | undefined): number {
  if (map === null || map === undefined) return MATCH_CAP_MINUTES_DEFAULT;
  return Object.hasOwn(MAP_CAP_MINUTES, map) ? MAP_CAP_MINUTES[map] : MATCH_CAP_MINUTES_DEFAULT;
}

/** The cap of a room on `map`, in 20 Hz ticks (`outcomeOf` decides a standing match here). */
export function matchCapTicks(map: string | null | undefined): number {
  return matchCapMinutes(map) * 60 * 20;
}

/** The slice of a config the cap is read from. */
export type CapConfig = Pick<MatchConfig, 'map' | 'winMode' | 'flagSetup'>;

/** The cap of a ROOM, in minutes: `FLAG_SETUP_CAP_MINUTES` in a set-up room, else the map's (GH-976 R0.8). Every site that holds a config reads this. */
export function matchCapMinutesOf(c: CapConfig): number {
  return flagSetupRoom(c) ? FLAG_SETUP_CAP_MINUTES : matchCapMinutes(c.map);
}

/** The cap of a ROOM, in 20 Hz ticks: 30 minutes in a set-up room, else `matchCapTicks(map)`. */
export function matchCapTicksOf(c: CapConfig): number {
  return matchCapMinutesOf(c) * 60 * 20;
}

/** The most command JSON characters one room stores, both seats together (GH-913 L8). The Worker's
 *  `MAX_LOG_CMD_CHARS` was written for the 25-minute cap; a longer match gets proportionally more, so a
 *  heavy pair (120 orders a minute a seat, 30 ids each: 87% of the old cap at 35 minutes) cannot void it.
 *  Whole characters: `base` x cap / 25, so 2,800,000 at 35 minutes. */
export function maxLogCmdChars(room: string | null | undefined | CapConfig, base: number): number {
  const minutes = typeof room === 'object' && room !== null ? matchCapMinutesOf(room) : matchCapMinutes(room);
  return Math.floor((base * minutes) / MATCH_CAP_MINUTES_DEFAULT);
}

/** Whether `m` may be played on `map`, among the maps a room is offered on at
 *  all: the mirror anywhere, a KDF-vs-Sarim pairing on `FACTION_MATCHUP_MAPS`.
 *  Whether the map is offered is `versusMapAllowed`'s question, asked beside it. */
export function matchupAllowed(m: Matchup, map: string): boolean {
  return m === 'mirror' || FACTION_MATCHUP_MAPS.includes(map);
}

/** Whether `v` is a faction pair, by seat. */
export function isFactionPair(v: unknown): v is [Faction, Faction] {
  return Array.isArray(v) && v.length === 2 && v.every((f) => f === 'kdf' || f === 'sarim');
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** GH-2045: a seat's `tiers`, `picks` and `unlocks` carry nothing any more (the "Bring your brigade" room is gone), so a
 *  stored or relayed config is valid only with each of them empty. An own key of any name, `__proto__` included, makes a
 *  parsed record non-empty, so nothing can ride in under a reserved name. */
function isEmptyRecord(v: unknown): boolean {
  return isRecord(v) && Object.keys(v).length === 0;
}

/** The computer's levels (GH-2202), easiest first: a twin of @lions/data's `COMPUTER_LEVEL_IDS` (the Worker imports net and not data),
 *  held to it by `tools/src/computer_level_twin.test.ts`. */
export const COMPUTER_LEVELS = ['easy', 'medium', 'hard'] as const;
export type ComputerLevel = (typeof COMPUTER_LEVELS)[number];
const isComputerLevel = (v: unknown): v is ComputerLevel => typeof v === 'string' && (COMPUTER_LEVELS as readonly string[]).includes(v);

/** Bounds on a seat's `withhold` (GH-1389): at most `WITHHOLD_MAX_TYPES` type ids, each a positive count of at most
 *  `WITHHOLD_MAX_COUNT`. The placed force is 15 units of 10 types, so neither bound refuses a real level. */
export const WITHHOLD_MAX_TYPES = 16;
export const WITHHOLD_MAX_COUNT = 64;
const RESERVED_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
function isWithhold(v: unknown): v is Record<string, number> {
  if (!isRecord(v) || Object.keys(v).length > WITHHOLD_MAX_TYPES) return false;
  return Object.entries(v).every(([id, n]) => !RESERVED_KEYS.has(id) && isInt(n) && n >= 1 && n <= WITHHOLD_MAX_COUNT);
}

/**
 * GH-2362: the `matchId` and `code` of an OFFLINE match against the computer seat (`offlineConfig` in the app). A room's code is
 * six characters from an alphabet with neither O nor I (the Worker's `mintCode`), so no room config can ever carry this one.
 */
export const OFFLINE_MATCH_CODE = 'OFFLINE';

/** GH-2362: at most this many ids in a seat's `unlocks` (twelve Store specials ship), so a stored config is bounded. */
export const OFFLINE_SPECIALS_MAX = 16;

/** A seat's `unlocks` as the wire may carry it: an array of at most `OFFLINE_SPECIALS_MAX` distinct non-empty strings. */
function isUnlocks(v: unknown): v is string[] {
  return Array.isArray(v) && v.length <= OFFLINE_SPECIALS_MAX && v.every((id) => isStr(id) && id.length > 0 && !RESERVED_KEYS.has(id)) && new Set(v).size === v.length;
}

/**
 * GH-2362 (the lead's ruling of 15 Dec 2026, option B): THE ROOM GUARD, net's half. A seat may carry Store specials (`unlocks`)
 * only in an offline match against the computer: a versus config whose `matchId` and `code` are both `OFFLINE_MATCH_CODE`, a HUMAN
 * KDF seat facing a BOT seat, in an economy match (the only kind with a camp menu: `economyRoom`). Every room config, every lobby
 * message a client parses, every stored replay passes `validateConfig`, so a config that fails this never reaches a world. The app's
 * world reads them again through the same rule (`offlineSpecialsBySide`), for a config that skipped this validator.
 */
export function offlineSpecialsAllowed(c: Pick<MatchConfig, 'matchId' | 'code' | 'mode' | 'seats' | 'winMode' | 'fieldWorks'>, seat: SeatConfig): boolean {
  const other = c.seats.find((s) => s !== seat);
  return c.mode === 'versus' && c.matchId === OFFLINE_MATCH_CODE && c.code === OFFLINE_MATCH_CODE &&
    seat.kind === 'human' && seat.faction === 'kdf' && other !== undefined && other.kind === 'bot' &&
    c.fieldWorks === undefined && economyRoom(c);
}

/** A seat's `swaps` as the wire may carry it: `unlocks`' shape, and never empty (absent is the one spelling of "none"). */
function isSwaps(v: unknown): v is string[] {
  return isUnlocks(v) && v.length > 0;
}

/**
 * GH-3349: THE ROOM GUARD for a seat's `swaps`, net's half. A seat may field Store specials in place of standard units only in an
 * offline match against the computer (a versus config whose `matchId` and `code` are both `OFFLINE_MATCH_CODE`) that has NO camp:
 * a mirror or a win-mode match, never an economy one (there the camp menu is the way in, `offlineSpecialsAllowed`). Every Store
 * special is KDF, so the seat is KDF. It is either the HUMAN seat facing the computer, or the COMPUTER's seat in KDF against KDF
 * naming nothing the human's does not (it makes the same swaps and no others). No room's code is the offline one, so every room
 * config, lobby message and stored replay that carries the field fails `validateConfig`. Which special replaces which unit, and
 * whether that unit is still in the seat's force, is the app's half (`swapsRefusal`): this package does not know the force.
 */
export function offlineSwapsAllowed(c: Pick<MatchConfig, 'matchId' | 'code' | 'mode' | 'seats' | 'winMode' | 'fieldWorks'>, seat: SeatConfig): boolean {
  const other = c.seats.find((s) => s !== seat);
  if (c.mode !== 'versus' || c.matchId !== OFFLINE_MATCH_CODE || c.code !== OFFLINE_MATCH_CODE) return false;
  if (other === undefined || seat.faction !== 'kdf' || c.fieldWorks !== undefined || economyRoom(c)) return false;
  if (seat.kind === 'human') return other.kind === 'bot';
  // The computer's seat: nothing the human's seat does not name. A Sarim human names none (the clause above refuses it), so this
  // is KDF against KDF without saying so.
  if (other.kind !== 'human') return false;
  const humans = new Set(other.swaps ?? []);
  return (seat.swaps ?? []).every((id) => humans.has(id));
}

/**
 * GH-3508: THE ROOM GUARD for a seat's `medic`, net's half. Only an offline match against the computer (a versus config whose
 * `matchId` and `code` are both `OFFLINE_MATCH_CODE`, one human seat and one bot seat) may carry it, and only on a KDF seat (Sarim
 * has no medic). No room's code is the offline one, so a room config, a lobby message or a room's replay that carries the field
 * fails `validateConfig`.
 */
export function offlineMedicAllowed(c: Pick<MatchConfig, 'matchId' | 'code' | 'mode' | 'seats'>, seat: SeatConfig): boolean {
  const other = c.seats.find((s) => s !== seat);
  return c.mode === 'versus' && c.matchId === OFFLINE_MATCH_CODE && c.code === OFFLINE_MATCH_CODE &&
    seat.faction === 'kdf' && other !== undefined && seat.kind !== other.kind;
}

function isSeatConfig(v: unknown, seat: Seat): v is SeatConfig {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as Record<string, unknown>;
  return s.seat === seat && (s.side === 0 || s.side === 1) && (s.faction === 'kdf' || s.faction === 'sarim') &&
    // GH-2045: a standard kit only. A brigade config, a bought tier and a branch pick are all refused here, so no room, replay
    // or relayed message can carry one into a world (the fields stay on the type, always empty). A Store special (`unlocks`) is
    // refused too, except in an offline match against the computer (GH-2362): `validateConfig` checks that against the whole config.
    s.kit === 'matched' && isEmptyRecord(s.tiers) && (s.picks === undefined || isEmptyRecord(s.picks)) &&
    isUnlocks(s.unlocks) &&
    isStr(s.player) && isStr(s.callsign) && (s.kind === 'human' || s.kind === 'bot') &&
    // GH-1389: a force handicap is a computer level's, so only a bot seat carries one.
    (s.withhold === undefined || (s.kind === 'bot' && isWithhold(s.withhold))) &&
    // GH-2202: so is the level's name.
    (s.level === undefined || (s.kind === 'bot' && isComputerLevel(s.level))) &&
    // GH-3349: a swap list is a list of ids; where one may ride is `validateConfig`'s question, asked of the whole config.
    (s.swaps === undefined || isSwaps(s.swaps)) &&
    // GH-3508: strictly `true`; where it may ride is `validateConfig`'s question too.
    (s.medic === undefined || s.medic === true);
}

function isPace(v: unknown): v is Pace {
  if (typeof v !== 'object' || v === null) return false;
  const p = v as Record<string, unknown>;
  if (p.kind === 'realtime') return true;
  return p.kind === 'paced' && isInt(p.roundTicks) && p.roundTicks > 0 && isInt(p.roundWallMs) && p.roundWallMs > 0;
}

export function validateConfig(v: unknown): MatchConfig | null {
  if (typeof v !== 'object' || v === null) return null;
  const c = v as Record<string, unknown>;
  if (!isStr(c.matchId) || !isStr(c.code) || !isInt(c.seed) || !isStr(c.map)) return null;
  if (c.mode !== 'sandbox' && c.mode !== 'versus') return null;
  if (!Array.isArray(c.seats) || c.seats.length !== 2 || !isSeatConfig(c.seats[0], 0) || !isSeatConfig(c.seats[1], 1)) return null;
  // GH-2362: the room guard. Store specials ride only on the human seat of an offline match against the computer.
  const seated = c.seats as [SeatConfig, SeatConfig];
  if (seated.some((s) => s.unlocks.length > 0 && !offlineSpecialsAllowed(c as unknown as MatchConfig, s))) return null;
  // GH-3349: the same guard for `swaps`: only an offline match against the computer with no camp, on a KDF seat.
  if (seated.some((s) => s.swaps !== undefined && !offlineSwapsAllowed(c as unknown as MatchConfig, s))) return null;
  // GH-3508: and for `medic`: only an offline match against the computer, on a KDF seat.
  if (seated.some((s) => s.medic !== undefined && !offlineMedicAllowed(c as unknown as MatchConfig, s))) return null;
  // GH-1389: a placed force is a versus room's, so a sandbox config carries no handicap on one.
  if (c.mode !== 'versus' && (c.seats as Record<string, unknown>[]).some((s) => s.withhold !== undefined || s.level !== undefined)) return null;
  if (!isPace(c.pace) || !isInt(c.hashEveryTicks) || c.hashEveryTicks < 1 || !isInt(c.bufferTicks) || c.bufferTicks < 0) return null;
  if (!isStr(c.build) || !isInt(c.dataDigest)) return null;
  if (c.winMode !== undefined && (c.mode !== 'versus' || winModeField(c.winMode) === undefined)) return null;
  // GH-976 R0.25: strictly `true`, and only in a flag room. `1`, `'true'` and `false` are refused, not coerced.
  if (c.flagSetup !== undefined && (c.flagSetup !== true || c.winMode !== 'flag')) return null;
  // Versus field works: strictly `true`, and only in an annihilation room of two KDF seats. `1`, `'true'` and `false` are refused.
  if (c.fieldWorks !== undefined) {
    const seats = c.seats as [SeatConfig, SeatConfig];
    if (c.fieldWorks !== true || !fieldWorksAllowed({ mode: c.mode, winMode: c.winMode as WinMode | undefined, factions: [seats[0].faction, seats[1].faction] })) return null;
  }
  // GH-3283: strictly `true`, and only in a versus config (a sandbox room fields no versus roster).
  if (c.missileStock !== undefined && (c.missileStock !== true || c.mode !== 'versus')) return null;
  if (c.snapshotEveryTicks !== undefined) {
    const e = c.snapshotEveryTicks;
    if (!isInt(e) || e < 0 || e > SNAPSHOT_EVERY_TICKS_MAX || (e !== 0 && e % c.hashEveryTicks !== 0)) return null;
  }
  return c as unknown as MatchConfig;
}

/** Standard 32-bit FNV-1a over UTF-8 bytes: the data digest of the JSON a
 *  build ships (spec §2.1), computed the same way in a browser and in Node. */
export function fnv1a32(s: string): number {
  let h = 0x811c9dc5 | 0;
  const bytes = new TextEncoder().encode(s);
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 16777619);
  return h | 0;
}
