// The after-action report's content (GH-417, H4 + H5, Field order): what the
// player did well, what it cost them, what changed. Pure: every rule here is
// proved without a DOM, and `debrief.ts` only draws what this returns.
//
// Three columns that ALWAYS appear, in the same order, on a win and on a
// loss, so the screen teaches where to look. Above them, the verdict with its
// reason and -- on a win -- the star ladder, which says what earned each star
// and what the missing one needs (`grade.ts`'s `starsFor`: a win; Conduct at
// the star floor; every carrying secondary).

import type { Stars } from '@lions/sim';
import { t } from '../i18n/t';
import type { MissionLog } from '../mission-log';
import type { EarnAward } from '../roar-earn';
import { causeSummary, causeText, type KillCause } from '../kill-cause';
import type { LoggedLoss } from '../mission-log';
import type { InvoiceLine } from './conduct-invoice';
import type { GroundPin } from './ground-view';
import type { OfficerReport } from '../officer-record';
import { stepText } from './officer-text';

/** Losses closer than this, in tiles, share one pin on the ground. */
export const PIN_MERGE_TILES = 2;

/** The "Lost at …" line under a named loss, with the cause when the events gave one (GH-1380). */
function lostSub(l: LoggedLoss, replacement: string | undefined, typeName: (id: string) => string): string {
  const at = mmss(l.tick);
  if (l.cause === undefined) {
    return replacement !== undefined ? t('aar.poor.lostAtReplaced', { at, name: replacement }) : t('aar.poor.lostAt', { at });
  }
  const cause = causeText(l.cause, typeName);
  return replacement !== undefined ? t('aar.poor.lostAtReplacedCause', { at, cause, name: replacement }) : t('aar.poor.lostAtCause', { at, cause });
}

const mmss = (ticks: number): string => {
  const s = Math.floor(ticks / 20);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export interface AfterActionObjective {
  id: string;
  text: string;
  primary: boolean;
  carries: boolean;
  /** Who reads what this objective carries (GH-912 G-T): `undefined` for an objective with
   *  no recon tag (a count, an HVT kill), which keeps naming the town's `next`; `null` when
   *  it has a tag nothing later reads; else the mission that does. */
  carriesInto?: { name: string } | null;
  status: 'active' | 'complete' | 'failed';
}

/** A body that went up a stripe this mission. */
export interface Promotion {
  name?: string;
  type: string;
  from: number;
  to: number;
}

/** A unit type the campaign can now BUY in the garage -- never a unit added
 *  to the force (PA-21: "Lavi MBT available" read as a Lavi in the next
 *  mission's force). */
export interface Unlock {
  name: string;
  /** What opened it ("11 stars earned"), already worded. */
  why?: string;
}

export interface AfterActionInputs {
  result: 'victory' | 'defeat';
  stars: Stars;
  roe: number;
  roeFloor: number;
  ticks: number;
  targetMinutes?: number;
  objectives: readonly AfterActionObjective[];
  log: MissionLog;
  invoice: readonly InvoiceLine[];
  /** Why the mission was lost (`mission-failure.ts`), already worded. */
  failure?: string | null;
  /** Hostile units still alive at the end (victory only). */
  withdrew?: number;
  credits?: { paid: number; balance: number };
  /** GH-317: what this win paid in Roar coins (`roar-earn.ts`), one row each, and the
   *  balance after. Absent when it paid none (a replay, the tutorial, a refused write). */
  coins?: { awards: readonly EarnAward[]; balance: number };
  /** KS-12: the victory write was refused (`writeVictory` answered
   *  `'refused'`), so nothing from this win was kept. */
  unsaved?: boolean;
  promotions: readonly Promotion[];
  replacements: readonly { name: string; predecessor: string }[];
  unlocks: readonly Unlock[];
  next?: { name: string };
  /** Every front is closed (`campaign-close.ts`): no "choose the next one"
   *  row, because there is no next one to choose. */
  campaignOver?: boolean;
  /** The hostages line (`hostagesLine`), already worded. */
  taken?: string;
  /** Positions this run's recon marked (`intel.marked_positions`). */
  marked?: number;
  /** A unit type's display name. */
  typeName(type: string): string;
  /** GH-1395 slice 2: the challenge rung, already worded by the lazy challenge code (`challengeRung`); present only on a
   *  run played with amendments on. Drawn after the three stars, on a win only. Not a star (D2). */
  challenge?: ChallengeRung | null;
  /** GH-2847: the officer who was sent in (`officerReport`); absent when none was. */
  officer?: OfficerReport | null;
  /** GH-2847: the officers this mission opened, by first name. Not in `unlocks`, which says "can now be bought". */
  newOfficers?: readonly { readonly type: string; readonly name: string }[];
}

/** One Roar-coin payout as the report words it. A function, never a table resolved at
 *  module load (the catalogue is not ready then). */
export function coinAwardText(a: EarnAward): string {
  switch (a.source) {
    case 'welcome':
      return t('debrief.coins.welcome');
    case 'first_win':
      return t('debrief.coins.firstWin');
    case 'star':
      return t('debrief.coins.star', { stars: a.stars ?? 0 });
    case 'campaign':
      return t('debrief.coins.campaign');
    case 'backfill':
      return t('debrief.coins.backfill');
    case 'challenge':
      return t('debrief.coins.challenge');
  }
}

export type ItemTone = 'good' | 'bad' | 'commend' | 'plain';

export interface AfterActionItem {
  /** The short mark in the left gutter: a time, a cost, a count. */
  mark: string;
  tone: ItemTone;
  text: string;
  sub?: string;
  /** A person: the report draws their portrait, greyed when `lost`. */
  person?: { type: string; lost: boolean };
  /** An objective outcome with no time to show: drawn as the objective
   *  tracker's own GH-261 mark rather than a character. */
  glyph?: 'complete' | 'failed';
}

export interface LadderRung {
  stars: 1 | 2 | 3;
  met: boolean;
  text: string;
}

/** GH-1395 slice 2: the challenge's rung, beside the ladder and never in it: `LadderRung.stars` stays 1 to 3. */
export interface ChallengeRung {
  met: boolean;
  text: string;
}

export interface AfterAction {
  reason: string[];
  ladder: LadderRung[];
  /** The challenge rung (a win played with amendments on), else absent. */
  challenge?: ChallengeRung;
  well: AfterActionItem[];
  poor: AfterActionItem[];
  changed: AfterActionItem[];
  pins: GroundPin[];
}

export function afterAction(i: AfterActionInputs): AfterAction {
  const won = i.result === 'victory';
  const doneAt = new Map(i.log.objectives.filter((o) => o.status === 'complete').map((o) => [o.id, o.tick]));
  const failedAt = new Map(i.log.objectives.filter((o) => o.status === 'failed').map((o) => [o.id, o.tick]));

  // --- the verdict's reason ---------------------------------------------
  const reason: string[] = [];
  if (won) {
    for (const o of i.objectives.filter((x) => x.primary && x.status === 'complete').slice(0, 3)) {
      const at = doneAt.get(o.id);
      reason.push(at !== undefined ? t('aar.reason.done', { text: o.text, at: mmss(at) }) : o.text);
    }
    reason.push(
      i.targetMinutes !== undefined
        ? t('aar.reason.clock', { clock: mmss(i.ticks), target: i.targetMinutes })
        : t('aar.reason.clockBare', { clock: mmss(i.ticks) })
    );
  } else if (i.failure) {
    reason.push(i.failure);
  }

  // --- the star ladder (a win only) -------------------------------------
  const ladder: LadderRung[] = [];
  if (won) {
    const carrying = i.objectives.filter((o) => !o.primary && o.carries);
    const carried = carrying.filter((o) => o.status === 'complete');
    ladder.push({ stars: 1, met: true, text: t('aar.ladder.won') });
    ladder.push({ stars: 2, met: i.roe >= i.roeFloor, text: t('aar.ladder.conduct', { roe: i.roe, floor: i.roeFloor }) });
    ladder.push(
      carrying.length === 0
        ? { stars: 3, met: false, text: t('aar.ladder.none') }
        : {
            stars: 3,
            met: i.roe >= i.roeFloor && carried.length === carrying.length,
            text: t('aar.ladder.carries', { n: carried.length, of: carrying.length }),
          }
    );
  }

  // --- done well ---------------------------------------------------------
  const well: AfterActionItem[] = [];
  for (const o of i.objectives.filter((x) => x.status === 'complete')) {
    const at = doneAt.get(o.id);
    well.push({
      mark: at !== undefined ? mmss(at) : '',
      ...(at === undefined ? { glyph: 'complete' as const } : {}),
      tone: 'good',
      text: o.text,
      sub: o.carries ? t('aar.carries') : undefined,
    });
  }
  if (i.roe >= i.roeFloor) well.push({ mark: String(i.roe), tone: 'good', text: t('aar.well.conduct', { floor: i.roeFloor }) });
  const withdrew = won && i.withdrew !== undefined && i.withdrew > 0 ? i.withdrew : 0;
  if (i.log.kills > 0) {
    well.push({
      mark: String(i.log.kills),
      tone: 'good',
      text: withdrew > 0 ? t('aar.well.killsWithdrew', { n: i.log.kills, w: withdrew }) : t('aar.well.kills', { n: i.log.kills }),
    });
  } else if (withdrew > 0) {
    well.push({ mark: String(withdrew), tone: 'good', text: t('aar.well.withdrew', { n: withdrew }) });
  }
  // GH-707 P2: wounded men our side got out alive. Shown only when there were any.
  const evacuated = i.log.evacuated ?? 0;
  if (evacuated > 0) well.push({ mark: String(evacuated), tone: 'good', text: t('aar.well.evacuated', { n: evacuated }) });
  if (won && i.marked !== undefined && i.marked > 0) {
    well.push({ mark: String(i.marked), tone: 'good', text: t('aar.well.marked', { n: i.marked }) });
  }

  // --- cost you / what went wrong ------------------------------------------
  const poor: AfterActionItem[] = [];
  // A defeat has no ladder to carry the rating, so the rating is said here
  // when it fell short of the second-star line.
  if (!won && i.roe < i.roeFloor) poor.push({ mark: String(i.roe), tone: 'bad', text: t('aar.poor.conduct', { roe: i.roe, floor: i.roeFloor }) });
  if (!won) {
    for (const o of i.objectives.filter((x) => x.status === 'failed')) {
      const at = failedAt.get(o.id);
      poor.push({
        mark: at !== undefined ? mmss(at) : '',
        ...(at === undefined ? { glyph: 'failed' as const } : {}),
        tone: 'bad',
        text: t('aar.poor.failed', { text: o.text }),
      });
    }
  }
  for (const line of i.invoice) {
    poor.push({
      mark: `−${line.total}`,
      tone: 'bad',
      text: line.count > 1 ? t('aar.poor.deductionTimes', { label: line.label, n: line.count }) : line.label,
      sub: line.ticks.map(mmss).join(', '),
    });
  }
  const named = i.log.losses.filter((l) => l.name !== undefined);
  for (const l of named) {
    const took = i.replacements.find((r) => r.predecessor === l.name);
    poor.push({
      mark: '',
      tone: 'bad',
      text: t('aar.poor.lostNamed', { name: l.name as string, type: i.typeName(l.type) }),
      sub: lostSub(l, took?.name, i.typeName),
      person: { type: l.type, lost: true },
    });
  }
  const fresh = new Map<string, (KillCause | undefined)[]>();
  for (const l of i.log.losses) if (l.name === undefined) fresh.set(l.type, [...(fresh.get(l.type) ?? []), l.cause]);
  for (const [type, causes] of fresh) {
    const n = causes.length;
    // One crew lost of that type names its cause, when there is one. Several print a tally of their causes (GH-1380), unless none was
    // recorded at all (a log from before the kill-cause line), which says nothing rather than "n× Cause not recorded".
    const lone = causes[0];
    const sub =
      n === 1
        ? lone === undefined ? undefined : causeText(lone, i.typeName)
        : causes.every((c) => c === undefined) ? undefined : causeSummary(causes, i.typeName);
    poor.push({ mark: `−${n}`, tone: 'bad', text: t('aar.poor.lostFresh', { type: i.typeName(type), n }), ...(sub !== undefined ? { sub } : {}) });
  }
  // GH-2847: a wounded officer, once: he is no lost crew (`mission-log.ts` leaves him out). Not when the win was not kept
  // (KS-12): then his wound was not written either.
  if (i.officer && !i.officer.lived && !(won && i.unsaved)) {
    poor.push({ mark: '', tone: 'bad', text: t(won ? 'aar.officer.fell' : 'aar.officer.fellLost', { name: i.officer.name }), person: { type: i.officer.type, lost: true } });
  }
  if (won) {
    for (const o of i.objectives.filter((x) => !x.primary && x.status !== 'complete')) {
      poor.push({ mark: o.carries ? '★★★' : '—', tone: 'bad', text: t('aar.poor.missed', { text: o.text }) });
    }
  }

  // --- what changed ----------------------------------------------------------
  const changed: AfterActionItem[] = [];
  if (!won) {
    // Pass K (K-07, PR 437): what a defeat means for the campaign, and what next
    // -- the end screen's own wording, carried into the report that replaced it.
    changed.push({ mark: '0', tone: 'commend', text: t('aar.changed.nothing'), sub: t('menu.end.defeatKept') });
  } else if (i.unsaved) {
    // KS-12 (keyboard-and-saves): the write that keeps a win was refused and
    // put back, so the pay, the promotions, the unlocks and the carried
    // objectives below were never kept. Claiming them would be false; this
    // one line replaces all of them.
    changed.push({ mark: '0', tone: 'bad', text: t('aar.changed.unsaved'), sub: t('aar.changed.unsavedSub') });
  } else {
    if (i.credits) {
      changed.push(
        i.credits.paid > 0
          ? { mark: `+${i.credits.paid}`, tone: 'commend', text: t('aar.changed.credits', { n: i.credits.balance }), sub: t('aar.changed.creditsSub') }
          : { mark: '+0', tone: 'plain', text: t('aar.changed.creditsNone', { n: i.credits.balance }) }
      );
    }
    if (i.coins) {
      for (const a of i.coins.awards) {
        changed.push({ mark: `+${a.coins}`, tone: 'commend', text: coinAwardText(a) });
      }
      changed.push({ mark: '', tone: 'plain', text: t('debrief.coins.total', { n: i.coins.balance }), sub: t('debrief.coins.totalSub') });
    }
    if (i.officer?.lived) {
      const { name, missions, reached, type } = i.officer;
      const sub = reached.map((s) => t('aar.officer.step', { step: stepText(s) })).join(' ');
      changed.push({ mark: '', tone: 'commend', text: t('aar.officer.lived', { name, n: missions }), ...(sub === '' ? {} : { sub }), person: { type, lost: false } });
    }
    for (const { type, name } of i.newOfficers ?? []) {
      changed.push({ mark: '', tone: 'commend', text: t('aar.officer.opened', { name }), person: { type, lost: false } });
    }
    for (const p of i.promotions) {
      changed.push({
        mark: '',
        tone: 'commend',
        text: t('aar.changed.promoted', { name: p.name ?? i.typeName(p.type), from: '★'.repeat(p.from), to: '★'.repeat(p.to) }),
        sub: i.typeName(p.type),
        person: { type: p.type, lost: false },
      });
    }
    for (const r of i.replacements) changed.push({ mark: '', tone: 'plain', text: t('aar.changed.replaced', { name: r.name, predecessor: r.predecessor }) });
    if (i.unlocks.length > 0) {
      const whys = [...new Set(i.unlocks.map((u) => u.why).filter((w): w is string => w !== undefined))];
      const sub = whys.length > 0 ? t('aar.changed.buyableWhy', { why: whys.join(' · ') }) : t('aar.changed.buyableSub');
      changed.push({ mark: t('aar.mark.garage'), tone: 'commend', text: t('aar.changed.buyable', { list: i.unlocks.map((u) => u.name).join(', ') }), sub });
    }
    for (const o of i.objectives.filter((x) => !x.primary && x.carries && x.status === 'complete')) {
      const reader = o.carriesInto === undefined ? i.next : o.carriesInto;
      changed.push({
        mark: t('aar.mark.carries'),
        tone: 'commend',
        text: reader ? t('aar.changed.carriesInto', { text: o.text, next: reader.name }) : t('aar.changed.carries', { text: o.text }),
      });
    }
  }
  if (i.taken) changed.push({ mark: t('aar.mark.taken'), tone: 'plain', text: i.taken, sub: t('aar.changed.takenSub') });
  // K-07's other half: a won town with nothing to follow says where to go
  // next, where the "next mission" action would otherwise simply be absent.
  // Not once the war is over: the board has nothing left to choose.
  if (won && !i.unsaved && !i.next && !i.campaignOver) changed.push({ mark: t('aar.mark.next'), tone: 'commend', text: t('menu.end.townDone') });

  // --- pins on the ground ----------------------------------------------------
  const pins: GroundPin[] = [];
  // Losses that fell together are one pin: four labels stacked on one tile
  // read as a smear. Grouped greedily, in the order they fell, within
  // PIN_MERGE_TILES of the group's first loss.
  const groups: { x: number; y: number; losses: typeof i.log.losses }[] = [];
  for (const l of i.log.losses) {
    const g = groups.find((k) => Math.hypot(k.x - l.x, k.y - l.y) <= PIN_MERGE_TILES);
    if (g) g.losses.push(l);
    else groups.push({ x: l.x, y: l.y, losses: [l] });
  }
  for (const g of groups) {
    const first = g.losses[0];
    const last = g.losses[g.losses.length - 1];
    pins.push({
      kind: 'loss',
      x: g.x,
      y: g.y,
      label:
        g.losses.length === 1
          ? t('aar.pin.loss', { who: first.name ?? i.typeName(first.type), at: mmss(first.tick) })
          : t('aar.pin.lossMany', { n: g.losses.length, at: mmss(last.tick) }),
    });
  }
  for (const d of i.log.deductions) {
    if (d.x === undefined || d.y === undefined) continue;
    pins.push({ kind: 'deduction', x: d.x, y: d.y, label: t('aar.pin.deduction', { n: d.penalty, at: mmss(d.tick) }) });
  }

  return { reason, ladder, ...(won && i.challenge ? { challenge: i.challenge } : {}), well, poor, changed, pins };
}

/**
 * Who went up a stripe: the roster after a win against the roster before it,
 * matched by `slot` (the durable place id E4 issues). A place a replacement
 * took is not a promotion of the replacement -- the body changed -- so a slot
 * whose NAME changed is skipped.
 */
export function promotionsBetween(
  before: readonly { slot?: number; name?: string; type: string; veterancy: number }[],
  after: readonly { slot?: number; name?: string; type: string; veterancy: number }[]
): Promotion[] {
  const was = new Map<number, { name?: string; veterancy: number }>();
  for (const e of before) if (e.slot !== undefined) was.set(e.slot, e);
  const out: Promotion[] = [];
  for (const e of after) {
    if (e.slot === undefined) continue;
    const b = was.get(e.slot);
    if (!b || b.name !== e.name || e.veterancy <= b.veterancy) continue;
    out.push({ ...(e.name !== undefined ? { name: e.name } : {}), type: e.type, from: b.veterancy, to: e.veterancy });
  }
  return out;
}
