// The Stores' pure half (GH-317): prices, item states and the honest line,
// derived from the unit JSON and the account at LOAD time. Nothing here is a
// hand-keyed price: every coin figure is `coinPrice(credits)` of a credit
// price the unit's own JSON authors, so a retuned unit re-prices itself.
//
// Every player has a free Roar-coin wallet (`roar-wallet.ts`, GH-317), earned in
// the campaign (`roar-earn.ts`), and a Buy sells for coins at 1 coin = 10 credits
// (rounded up): one price list, two ways to pay. The game is sold once and nothing in it
// is bought with money (the lead, 4 Dec 2026, GH-2043), so there are no coin packs.
// With no durable storage the Stores is the PREVIEW it was (the balance reads 0 and
// nothing is enabled). `buyEnabled` is the one predicate every Buy control asks.
import { conductAtLeast, isBoughtOnly, starsEarned, type LedgerData, type UnlockGate } from '@lions/sim';
import type { UpgradeTracks } from '@lions/data';
import { buyBranchWithCoins, buyTierWithCoins, buyUnitWithCoins, spendable, type RoarWallet } from './wallet';
import { isPick, shippedBranched, type BranchedTable, type BranchPick, type PicksMap } from './branches';


/** Spec §1.3, decision 1 (the lead's ruling): 1 Roar coin = 10 credits. */
export const CREDITS_PER_COIN = 10;
/** Coin prices are multiples of this (spec §1.4 / §5.2: "no orphans"). */
export const COIN_STEP = 5;

/** A credit price in Roar coins: `credits / 10`, rounded UP to a multiple of
 *  5. Integer arithmetic only, so 850 credits is exactly 85 coins and 851 is
 *  90 -- never 85.1 rounded to taste. */
export function coinPrice(credits: number): number {
  if (!Number.isInteger(credits) || credits <= 0) return 0;
  const unit = CREDITS_PER_COIN * COIN_STEP;
  return Math.ceil(credits / unit) * COIN_STEP;
}

/** What one campaign pays at most, measured: `pnpm playtest`'s optimal-play
 *  ladder pin (`LADDER_CREDITS` in tools/src/backtest/playtest.ts, 6,929 over
 *  the 29 missions in `world.json`), and pinned to it as text by
 *  `tools/src/campaign_credits.test.ts`, so a ladder re-pin that forgets this
 *  copy goes red. Since GH-330 a new campaign pays again, so this is a PER
 *  CAMPAIGN figure, not a lifetime: every credit price is reachable by play in
 *  a finite number of campaigns, and guard G1 (spec §1.7) keeps no credit item
 *  off sale. (It was `LIFETIME_CREDITS = 5849`, stale since GH-345 moved the
 *  ladder, with nothing pinning it.) */
// Was 6025: the garrison overhaul (2026-10-14). The per-mission reasons sit beside `LADDER_CREDITS`
// in tools/src/backtest/playtest.ts: Wadi Halam IV +34 and V +20, Umm Zeitoun IV +20, Beit Sahwan IV -56,
// Deir Amun II -40, Khan Rafid III -24, Qarn Hadid II -20 and III -19.
// Was 5940: GH-598 (2026-10-15), the D9 a vehicle; Wadi Halam V -10 (one fewer survivor).
// Was 5930: fix/air-pathing (2026-10-21), aircraft fly straight; Khan Rafid I -10 (its drone dies before the win).
// Was 5920: GH-707 P3 (2026-10-22), infantry falls wounded; -78 over 15 missions, per-mission reasons
// beside `LADDER_CREDITS`.
// Was 5842: the lead's wound rules (2026-10-23), +111; per-mission reasons beside `LADDER_CREDITS`.
// Was 5953: GH-421 Stage 2 (2026-10-25), vehicle avoidance; +18 over ten missions, per-mission reasons beside
// `LADDER_CREDITS`.
// Was 5953: GH-802 (2026-10-25), Tel Marum III's plan takes the flank and cuts the relay, +40.
// Was 5993 (main) and 5971 (GH-421): both together, 5953 + 18 + 40; reasons beside `LADDER_CREDITS`.
// Was 5993: GH-274 item 5 (2026-10-25), the swarm missions; Umm Zeitoun II +10, Wadi Halam III -20.
// Was 5983: GH-421 Stage 2 merged with the swarm missions, read off a fresh run; reasons beside `LADDER_CREDITS`.
// Was 5983: GH-161 (2026-10-25), Wadi Halam I's east-bank crest and re-solved plan; WH I, II, III +10 each.
// Was 5991: GH-828 (2026-10-26), Wadi Halam I's crest merged with vehicle avoidance and a plan re-solved; Wadi Halam I-III pay 490, not 530; per-mission reasons beside `LADDER_CREDITS`.
// Was 5951: GH-707 ruling 2 (2026-10-26), First Light fields a loaned medic team; First Light 170 -> 180 (+10); reasons beside `LADDER_CREDITS`.
// Was 5961: GH-865 (2026-10-28), Sarim ATGM cells moved into cover 2 in three missions, +12; reasons beside `LADDER_CREDITS`.
// Was 5973: GH-707 (2026-10-30), a loaned medic team in 18 more missions' starting forces; +228, per-mission reasons beside `LADDER_CREDITS`.
// Was 6201: GH-707 (2026-10-30), the loaned medic team in the last seven missions; +78, per-mission reasons beside `LADDER_CREDITS`.
// Was 6279: GH-912 (2026-10-31), the three Ein Qasab missions, +650 (250 + 250 + 150); reasons beside `LADDER_CREDITS`.
// Was 6929: GH-912 (2026-11-01), three Ein Qasab beats re-keyed, II 250 -> 255 and III 150 -> 195, +50; reasons beside `LADDER_CREDITS`.
// Was 6979: GH-277 (2026-11-04), the three footholds lent a demo squad, +15 (Beit Sahwan II 210 -> 220, Khan Rafid II 235 -> 240); reasons beside `LADDER_CREDITS`.
// Was 6994: GH-277 (2026-11-04), the militia works placed in eight missions, +13 (Wadi Halam V 210 -> 220, Umm Zeitoun IV 259 -> 262); reasons beside `LADDER_CREDITS`.
// Was 7007: first_contact means the two combat sides meeting (2026-11-08), Beit Sahwan Breach 190 -> 180 (-10); reasons beside `LADDER_CREDITS`.
// Was 6997: a side no longer cuts a structure it owns (2026-11-08, GH-1183), Wadi Halam V 220 -> 200 (-20); reasons beside `LADDER_CREDITS`.
// Was 6977: Khan Rafid III gets a real first contact (2026-11-09, GH-1173), Khan Rafid III 260 -> 238 (-22); reasons beside `LADDER_CREDITS`.
// Was 6955: GH-1360 S3b (2026-11-15), the shipped missions start in the assembly layout, -32 over sixteen missions; reasons beside `LADDER_CREDITS`.
// Was 6923: Qasr Liwan (2026-11-16, GH-1438), the five new missions on the assembly layout, +1170 (240 + 220 + 250 + 230 + 230); reasons beside `LADDER_CREDITS`.
// Was 8093: Bir Tarsha (2026-11-17, GH-1438), the four missions I, II, III and V on the assembly layout, +834 (reasons beside `LADDER_CREDITS`).
// Was 8927: Bir Tarsha IV (2026-11-17, GH-1438), +315 (IV 305 and V +10 on seed 424242); reasons beside `LADDER_CREDITS`.
// Was 9242: Jurf Nadi (2026-11-22, GH-1438), +784 (225 + 174 + 180 + 205) and Mina Sahil I to IV (2026-11-22, GH-1438), +970 (I 275, II 210, III 275, IV 210 on seed 424242); reasons beside `LADDER_CREDITS`.
// Was 10996: Khan Rafid IV (2026-11-22, PR 1733), +180 (IV 180 on seed 424242), 11176 over 48 missions, the printed ladder of a full playtest on the merged tree; reasons beside `LADDER_CREDITS`.
// Was 11176: GH-1907 (2026-11-30, -16: an unordered enemy no longer cuts walls) and GH-1963 (2026-12-02, +12: tracked hulls pivot at 35 to 40 deg/s) together, merged on PR 1937: 11128 over 48 missions, the printed seed-424242 ladder of the merged branch (`PT_PLAN_SWEEP=0`); the two moves
// share missions (Wadi Halam V, Bir Tarsha II, Khan Rafid III, Ein Qasab III), so the total is measured (summed: 11172), not summed; reasons beside `LADDER_CREDITS`.
// Was 11128: GH-1807 (2026-12-07, the plain group order's origin is the tile that holds the members' mean): +20 (Wadi Halam I 180 -> 190 and II 180 -> 190 on seed 424242), 11148 over 48 missions, the printed ladder of a full playtest on the merged branch (`PT_PLAN_SWEEP=0`; dev printed 11128 on the same run, per mission the same but those two); reasons beside `LADDER_CREDITS`.
// Was 11148: GH-1889 T1 (2026-12-14, the Bir Tarsha II plan re-authored for a turret that traverses): +20 (Bir Tarsha II 159 -> 169 and IV 295 -> 305 on seed 424242), 11168 over 48 missions, the printed ladder of a full playtest on the branch; reasons beside `LADDER_CREDITS`.
// Was 11168: GH-2206 (2026-12-14, a fleeing civilian never takes a medic team's stretcher seat): +6 (Jurf Nadi II 174 -> 180 on seed 424242), 11174 over 48 missions, the printed ladder of a full playtest on the branch; reasons beside `LADDER_CREDITS`.
// Was 11174: GH-1360 S5b (2026-12-15, VEHICLE_TO_INFANTRY_GAP 1 -> 2): -3, 11171 over 48 missions, the printed ladder of a full playtest on the branch (13 missions' credits moved, net -3); reasons beside `LADDER_CREDITS`. `tools/src/credit_bounds.test.ts` ties this constant to the playtest's `LADDER_CREDITS`.
// Was 11171: GH-2829 (2026-12-21, GH-7 S6: Beit Sahwan IV +56, 174 -> 230) and GH-73 B3 (2026-12-21, the first barrier works' resist: Jurf Nadi IV +20, 195 -> 215): +76, 11247 over 48 missions, each branch's own printed ladder added (REHEARSAL: the sum's full playtest is the check); reasons beside `LADDER_CREDITS`.
// Was 11269: GH-3271 (2026-12-28, concertina wire outside First Light's wall): +10 (Beit Sahwan Breach 190 -> 200 on seed 424242), 11279 over 48 missions, the printed ladder of a full playtest on the branch; reasons beside `LADDER_CREDITS`.
// Was 11279: GH-3293 (2026-12-31, teams on foot have bodies): -128, 11151 over 48 missions; reasons beside `LADDER_CREDITS`.
// Was 11151: GH-1387 (Tel Marum III's purse trial: loan 12 -> 7, the winning plan buys the rest and no longer cuts the relay): -181, 10970 over 48 missions, the
// printed ladder of a full playtest on the merged tree; reasons beside `LADDER_CREDITS`.
export const CAMPAIGN_CREDITS = 10970;
/** The same ladder's mission count, for a mean pay a fresh account can quote
 *  before it has been paid for anything. */
// Was 26: GH-912 (2026-10-31), the ladder is over 29 missions now (`pnpm playtest` prints "credit ladder: 7007 over 29
// missions"); left at 26 the mean pay would read 267 where the ladder's own mean is 239.
// Was 29: Qasr Liwan (2026-11-15, GH-1438), the ladder is over 34 missions (`pnpm playtest` prints "credit ladder: 8093 over 34 missions").
// Was 34: Bir Tarsha (2026-11-17, GH-1438), the ladder is over 38 missions (`pnpm playtest` prints "credit ladder: 8927 over 38 missions").
// Was 38: Bir Tarsha IV (2026-11-17, GH-1438), the ladder is over 39 missions (`pnpm playtest` prints "credit ladder: 9242 over 39 missions").
// Was 39: Jurf Nadi and Mina Sahil (2026-11-22, GH-1438), the ladder is over 47 missions (`pnpm playtest` prints "credit ladder: 10996 over 47 missions").
// Was 47: Khan Rafid IV (2026-11-22), the ladder is over 48 missions (`pnpm playtest` prints "credit ladder: 11176 over 48 missions").
export const LADDER_MISSIONS = 48;

/** The most a Conduct floor can ask: the rating is out of 100, so a floor of 101 is a gate no play opens. */
export const PLAY_MAX_CONDUCT = 100;
/** The most stars a campaign can ever hold: a mission grades to at most 3, over the ladder's `LADDER_MISSIONS`. */
export const PLAY_MAX_STARS = 3 * LADDER_MISSIONS;

/**
 * G1 (spec §1.7), the predicate: can play reach this item? An item is sold for coins only while it can. Since GH-330 a new
 * campaign pays again, so every FINITE credit price is reachable in some number of campaigns; what play cannot reach is a gate
 * that asks for more than play can hold (a Conduct floor over 100, more stars than the ladder grades) or a price that is not a
 * finite number of credits. GH-1385: this used to be a comment, and `unitItem` never returned `offSale`, so the G1 test could not
 * fail. The mission gate (`afterMission`) is not checked here: the store does not carry the world, and the catalogue validator owns it.
 */
export function reachableByPlay(gate: UnlockGate): boolean {
  if (gate.roeMin !== undefined && !(gate.roeMin <= PLAY_MAX_CONDUCT)) return false;
  if (gate.starsMin !== undefined && !(gate.starsMin <= PLAY_MAX_STARS)) return false;
  if (gate.price !== undefined && !(Number.isFinite(gate.price) && gate.price >= 0)) return false;
  return true;
}

/** What the screen and the derivation both read. Every field is the account
 *  or the ledger as it stands; nothing is a fixture. */
export interface StoreInput {
  readonly units: readonly StoreUnit[];
  readonly ledger: LedgerData;
  /** The brigade's earned credits on hand; `undefined` with no account. */
  readonly credits: number | undefined;
  /** Unit id -> track -> tier owned (earned). */
  readonly owned: Readonly<Record<string, Readonly<Record<string, number>>>> | undefined;
  /** GH-1384: the branch owned per branched (unit, track), from the same view as `owned`. */
  readonly ownedPicks?: Readonly<PicksMap>;
  /** What the account has been paid so far, for the player's own mean pay.
   *  Absent: the ladder mean. */
  readonly paid?: Readonly<Record<string, number>>;
  /** The coin half (`roar-wallet.ts`). Absent: nothing was bought with coins,
   *  and `owned` and every `unlock.bought` are the earned half alone. When
   *  present, `owned` and `unlock.bought` are the SINGLE-PLAYER view (earned
   *  OR coins), and these say which part of it came from coins. */
  readonly coin?: CoinHalf;
}

export interface CoinHalf {
  /** Units the brigade account bought with credits (earned). */
  readonly earnedUnits: ReadonlySet<string>;
  /** Units bought with coins. */
  readonly coinUnits: ReadonlySet<string>;
  /** Tiers reached on each path. */
  readonly earnedTiers: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly coinTiers: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** GH-1384: the brigade account's branch per branched (unit, track) it holds at the branched
   *  tier, so a coin branch buy can refuse the OTHER branch. Absent: the account holds none. */
  readonly earnedPicks?: Readonly<PicksMap>;
}

export interface StoreUnit {
  readonly id: string;
  readonly name: string;
  /** The unit's gate as the garage resolves it (`bought` from the account). */
  readonly unlock?: UnlockGate;
  readonly upgrades?: UpgradeTracks;
  /** GH-298 (S9a): never sold for Roar coins. Set by `storeUnitsOf` on an officer type (the unit JSON's `officer`
   *  block; lead, 30 Sep: an officer is earned or bought with credits, never with coins). Its card carries no coin
   *  price, so no Buy is enabled, and `buyWithCoins` refuses any ask that names it, unit or tier. */
  readonly noCoins?: true;
}

/** An item's state, in the brief's own three words plus the guard's fourth:
 *  `earned` (play or credits opened it), `affordable` (the earned credits on
 *  hand cover it), `locked` (they do not, or the unit must open first), and
 *  `offSale` (G1: play cannot reach it, so coins may not sell it). */
export type StoreState = 'earned' | 'coins' | 'affordable' | 'locked' | 'offSale';

/** The honest line (spec §2.4, guard G7): computed from the account, never
 *  copy. A discriminated value the screen turns into a `t()` sentence. */
export type Honest =
  | { kind: 'earnedGate' }
  | { kind: 'earnedCredits' }
  | { kind: 'earnedStart' }
  | { kind: 'coins' }
  | { kind: 'owned' }
  | { kind: 'conduct'; floor: number }
  | { kind: 'stars'; missions: number; have: number; need: number }
  | { kind: 'mission'; missionId: string }
  | { kind: 'pay'; missions: number }
  | { kind: 'payNow' }
  | { kind: 'unlockFirst' }
  | { kind: 'unreachable'; lifetime: number };

export interface UnitItem {
  readonly kind: 'unit';
  readonly id: string;
  readonly name: string;
  readonly state: StoreState;
  /** `undefined` for a unit with no price at all (the starting roster). */
  readonly credits: number | undefined;
  readonly coins: number | undefined;
  readonly honest: Honest;
  readonly specialForces: boolean;
}

export interface TierItem {
  readonly kind: 'tier';
  readonly unitId: string;
  readonly unitName: string;
  readonly track: string;
  /** Tiers owned, and the track's length. */
  readonly owned: number;
  readonly length: number;
  /** Of `owned`, the tiers reached on the earned path (the rest are coins). */
  readonly earned: number;
  /** The next rung, or `null` when the track is maxed. */
  readonly next: { tier: number; credits: number; coins: number } | null;
  /** GH-298 (S9a): the unit is never sold for coins (`StoreUnit.noCoins`), so no coin Buy of this tier is enabled. */
  readonly noCoins?: true;
  readonly state: StoreState;
  readonly honest: Honest;
}

/** Credits a mission pays on average: the account's own record when it has
 *  one, otherwise the measured ladder's mean. */
export function meanPay(paid: Readonly<Record<string, number>> | undefined): number {
  const values = Object.values(paid ?? {}).filter((v) => Number.isInteger(v) && v > 0);
  if (values.length > 0) return Math.max(1, Math.round(values.reduce((a, b) => a + b, 0) / values.length));
  return Math.round(CAMPAIGN_CREDITS / LADDER_MISSIONS);
}

/** Stars a mission earns on average for THIS player (their stars over the
 *  missions they have graded), or 3 -- the most a mission grades to -- before
 *  any is. Never below 1, so an estimate always ends. */
function starsPerMission(ledger: LedgerData): number {
  const results = ledger['campaign.mission_results'];
  const graded = results !== null && typeof results === 'object' ? Object.keys(results).length : 0;
  if (graded === 0) return 3;
  return Math.max(1, starsEarned(ledger) / graded);
}

function payLine(price: number, credits: number | undefined, mean: number): Honest {
  const short = price - (credits ?? 0);
  if (short <= 0) return { kind: 'payNow' };
  return { kind: 'pay', missions: Math.ceil(short / mean) };
}

/** The gate's own honest line for a still-closed unit, in `unlockReason`'s
 *  order (Conduct, stars, mission), else the credit path. */
function gateLine(gate: UnlockGate, input: StoreInput, mean: number): Honest {
  const { ledger } = input;
  if (gate.roeMin !== undefined && !conductAtLeast(ledger, gate.roeMin)) return { kind: 'conduct', floor: gate.roeMin };
  if (gate.starsMin !== undefined) {
    const have = starsEarned(ledger);
    if (have < gate.starsMin) {
      return { kind: 'stars', missions: Math.ceil((gate.starsMin - have) / starsPerMission(ledger)), have, need: gate.starsMin };
    }
  }
  if (gate.afterMission !== undefined) {
    const done = ledger['campaign.completed_missions'];
    if (!Array.isArray(done) || !done.includes(gate.afterMission)) return { kind: 'mission', missionId: gate.afterMission };
  }
  return payLine(gate.price ?? 0, input.credits, mean);
}

/** Whether a gate is open by PLAY alone (no purchase). */
function earnedOpen(gate: UnlockGate, ledger: LedgerData): boolean {
  if (isBoughtOnly(gate)) return false;
  if (gate.roeMin !== undefined && !conductAtLeast(ledger, gate.roeMin)) return false;
  if (gate.starsMin !== undefined && starsEarned(ledger) < gate.starsMin) return false;
  if (gate.afterMission !== undefined) {
    const done = ledger['campaign.completed_missions'];
    if (!Array.isArray(done) || !done.includes(gate.afterMission)) return false;
  }
  return true;
}

/** One unit's card. A unit with no gate at all is in the brigade from the
 *  start -- earned, unpriced. */
export function unitItem(u: StoreUnit, input: StoreInput): UnitItem {
  const mean = meanPay(input.paid);
  const gate = u.unlock;
  const price = gate?.price;
  const base = {
    kind: 'unit' as const,
    id: u.id,
    name: u.name,
    credits: price,
    coins: price === undefined || u.noCoins === true ? undefined : coinPrice(price),
    specialForces: gate !== undefined && isBoughtOnly(gate),
  };
  if (gate === undefined) return { ...base, state: 'earned', honest: { kind: 'earnedStart' } };
  // Play opening the gate makes it earned even if coins bought it first
  // (spec §1.6): it counts online from then on, and no coins come back.
  if (earnedOpen(gate, input.ledger)) return { ...base, state: 'earned', honest: { kind: 'earnedGate' } };
  const coin = input.coin;
  if (gate.bought === true && (coin === undefined || coin.earnedUnits.has(u.id) || !coin.coinUnits.has(u.id))) {
    return { ...base, state: 'earned', honest: { kind: 'earnedCredits' } };
  }
  if (coin?.coinUnits.has(u.id) === true) return { ...base, state: 'coins', honest: { kind: 'coins' } };
  // G1: only an item play cannot reach goes off sale (`reachableByPlay`). Since GH-330 a new
  // campaign pays again, so every finite credit price is reachable; a bought-only unit above one campaign's pay
  // reads the same "about N missions of pay" line as any other.
  if (!reachableByPlay(gate)) return { ...base, state: 'offSale', honest: { kind: 'unreachable', lifetime: CAMPAIGN_CREDITS } };
  const affordable = price !== undefined && input.credits !== undefined && input.credits >= price;
  return { ...base, state: affordable ? 'affordable' : 'locked', honest: gateLine(gate, input, mean) };
}

/** One track's next rung. A locked unit's tiers are `locked` with "unlock
 *  the unit first" -- the garage's own rule (`garage.locked.unlockFirst`). */
export function tierItem(u: StoreUnit, track: string, input: StoreInput, unitOpen: boolean): TierItem {
  const tiers = u.upgrades?.[track]?.tiers ?? [];
  const owned = Math.min(input.owned?.[u.id]?.[track] ?? 0, tiers.length);
  const rung = owned < tiers.length ? tiers[owned] : undefined;
  const next = rung === undefined ? null : { tier: owned + 1, credits: rung.price, coins: coinPrice(rung.price) };
  const earned = Math.min(input.coin?.earnedTiers[u.id]?.[track] ?? owned, owned);
  const base = {
    kind: 'tier' as const, unitId: u.id, unitName: u.name, track, owned, earned, length: tiers.length, next,
    ...(u.noCoins === true ? { noCoins: true as const } : {}),
  };
  if (next === null) {
    return earned === tiers.length ? { ...base, state: 'earned', honest: { kind: 'owned' } } : { ...base, state: 'coins', honest: { kind: 'coins' } };
  }
  if (!unitOpen) return { ...base, state: 'locked', honest: { kind: 'unlockFirst' } };
  const affordable = input.credits !== undefined && input.credits >= next.credits;
  return { ...base, state: affordable ? 'affordable' : 'locked', honest: payLine(next.credits, input.credits, meanPay(input.paid)) };
}

/** Every item on the Early access shelf: the priced units (unlocks and the
 *  bought-only special forces), then each unit's tracks. Starting-roster
 *  units carry no unit card -- there is nothing to sell -- but their tracks
 *  do. */
export function storeItems(input: StoreInput): { units: UnitItem[]; tiers: TierItem[] } {
  const units: UnitItem[] = [];
  const tiers: TierItem[] = [];
  for (const u of input.units) {
    const item = unitItem(u, input);
    if (item.credits !== undefined) units.push(item);
    const open = item.state === 'earned' || item.state === 'coins';
    for (const track of Object.keys(u.upgrades ?? {})) tiers.push(tierItem(u, track, input, open));
  }
  return { units, tiers };
}

/** The coin wallet as the preview holds it: always 0, never written. */
export const PREVIEW_BALANCE = 0;

/** The coin wallet a Buy is asked against. `live: false` is the preview (no
 *  durable storage to hold a wallet in). */
export interface CoinWallet {
  readonly live: boolean;
  /** Coins a Buy may spend: free plus paid (`spendable`). */
  readonly coins: number;
}
export const PREVIEW_WALLET: CoinWallet = { live: false, coins: PREVIEW_BALANCE };

/** The wallet a Buy is asked against, off the stored one. */
export function walletOf(roar: RoarWallet): CoinWallet {
  return { live: true, coins: spendable(roar) };
}

/** The coin price of what a Buy would buy, or `null` when nothing is for sale. */
export function coinCost(item: UnitItem | TierItem): number | null {
  if (item.state !== 'affordable' && item.state !== 'locked') return null;
  if (item.kind === 'unit') return item.coins ?? null;
  // GH-298 (S9a): an officer's tier is off the coin path, as his unit card is (the screen and `buyWithCoins` agree).
  if (item.noCoins === true) return null;
  // A tier of a unit that is not open yet ("Unlock the unit first").
  if (item.honest.kind === 'unlockFirst') return null;
  return item.next?.coins ?? null;
}

/**
 * Whether a Buy may be pressed, against `wallet`. Every Buy control on the
 * screen asks this and nothing else, which makes the guards in
 * `stores.test.ts` tests of the screen.
 *
 * - An item needs a live wallet, an item for sale (G1 keeps `offSale` off;
 *   earned and coin-bought items have nothing left to buy), and coins enough
 *   to cover it. With no live wallet this is `false` for every item: the
 *   preview.
 */
export function buyEnabled(item: UnitItem | TierItem, wallet: CoinWallet = PREVIEW_WALLET): boolean {
  if (!wallet.live) return false;
  const cost = coinCost(item);
  return cost !== null && cost > 0 && wallet.coins >= cost;
}


/** What a coin Buy asks for. */
export type CoinAsk =
  | { kind: 'unit'; unitId: string }
  /** `branch` (GH-1384) is REQUIRED on a branched tier and refused on any other. */
  | { kind: 'tier'; unitId: string; track: string; tier: number; branch?: BranchPick };

/**
 * A coin purchase, decided by the SAME derivation the screen draws from: the
 * item is found in `storeItems(input)`, and `buyEnabled` against the wallet must
 * say yes. So the screen and the purchase cannot disagree -- nothing earned,
 * coin-bought, off sale (G1), unopened ("unlock the unit first") or unaffordable
 * is ever bought, and a stale ask (two tabs) is refused. The coin price is the
 * item's own `coinPrice` of its JSON price; the ask carries no price at all.
 * Writes only the wallet: credits, and the brigade account, are untouched.
 * Free coins are spent before paid ones (`roar-wallet.ts`).
 */
export function buyWithCoins(
  input: StoreInput,
  roar: RoarWallet,
  ask: CoinAsk,
  at: number,
  branched: BranchedTable = shippedBranched()
): { account: RoarWallet; ok: boolean } {
  const refuse = { account: roar, ok: false };
  // GH-298 (S9a): an officer is off the coin path whatever the ask, a tier as much as the unit.
  if (input.units.some((u) => u.id === ask.unitId && u.noCoins === true)) return refuse;
  const wallet = walletOf(roar);
  const items = storeItems(input);
  if (ask.kind === 'unit') {
    const item = items.units.find((u) => u.id === ask.unitId);
    if (item === undefined || !buyEnabled(item, wallet) || item.coins === undefined || item.credits === undefined) return refuse;
    return buyUnitWithCoins(roar, item.id, item.coins, item.credits, at);
  }
  const item = items.tiers.find((x) => x.unitId === ask.unitId && x.track === ask.track);
  if (item === undefined || item.next === null || item.next.tier !== ask.tier || !buyEnabled(item, wallet)) return refuse;
  const fork = branched[item.unitId]?.[item.track];
  if (fork !== undefined && item.next.tier >= fork.tier) {
    // GH-1384: a branched tier is bought only as a named branch, and never the other branch of one
    // the account holds (`buyBranchWithCoins`'s guard reads the account's earned tier and pick).
    if (!isPick(ask.branch)) return refuse;
    const earned = { upgrades: (input.coin?.earnedTiers ?? input.owned ?? {}) as Record<string, Record<string, number>>, picks: (input.coin?.earnedPicks ?? {}) as PicksMap };
    return buyBranchWithCoins(roar, earned, item.unitId, item.track, item.next.tier, item.owned, ask.branch, item.next.coins, item.next.credits, at, branched);
  }
  if (ask.branch !== undefined) return refuse;
  return buyTierWithCoins(roar, item.unitId, item.track, item.next.tier, item.owned, item.next.coins, item.next.credits, at, branched);
}
