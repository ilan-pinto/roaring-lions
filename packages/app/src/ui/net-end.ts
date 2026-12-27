// The match-over panel (N1b task 10): Victory, Defeat or Draw from THIS
// seat's side, the reason, and two ways out -- "Play again" to `/versus` and
// "Main menu". Framed by `end-panel.ts` like the after-action report (centred,
// the action row in a foot, focus on the primary, a held Enter ignored).
//
// It writes nothing: no ledger, no account, no credits, no save. A friend
// match is not a campaign mission and pays nothing (spec §2.3); the test
// beside this file spies on storage to hold that.

import type { ReportState } from '../feedback/report-once';
import { t } from '../i18n/t';
import type { Faction } from '@lions/net';
import type { MatchResult, NoResult } from '../net/outcome';
import type { PointsView } from '../net/points-view';
import type { MatchScore } from '../net/scoreboard';
import type { Disposer } from '../shell/router';
import { mountEndPanel } from './end-panel';
import { amount, scoreTable, type ScoreNames } from './net-score';
import { focusTrap } from './focus-trap';
import { matchClock } from './net-status';
import { screenFoot } from './foot';
import { panel, type Panel } from './panel';
import { symbolLabel } from './symbol';

export interface NetEndDeps {
  /** The main button. In a public match (`publicMatch`) it is "Find another opponent"; in a room between friends, "Play again". */
  again(): void;
  menu(): void;
  /** The match came from the public queue. */
  publicMatch?: boolean;
  /** GH-2062: open the replay viewer on this match. Absent when the match was not recorded whole (a rejoin), and then no button is drawn. */
  replay?(): void;
  /** GH-2911: Report the other player. Present only for a PUBLIC match (`net/report-target.ts`); absent, no button is drawn. The
   *  caller opens the report dialog (`report-dialog.ts`) over this panel. */
  report?(): void;
  /** GH-2249 (GH-2920 part 2): one report per match. While one is on its way the Report button is disabled; once sent it says so, live. */
  reportState?: ReportState;
  /** The match's scoreboard as it stood when the result was decided
   *  (`net/scoreboard.ts`): the full table under the reason line. */
  score?: { readonly score: MatchScore; readonly names: ScoreNames };
  /** Each SIDE's faction (index 0 is side 0), in a KDF-vs-Sarim room: the
   *  panel names the force this seat commanded and the one it fought. Absent
   *  or the mirror, nothing is added. */
  factions?: readonly [Faction, Faction];
  /** The points race as it stood when the result was decided (GH-976 P2): a points room's panel names both totals. */
  points?: Pick<PointsView, 'mine' | 'theirs' | 'target'>;
}

/** Won, lost or drawn, as `viewer` sees `o`. */
function verdictOf(o: MatchResult, viewer: 0 | 1): 'won' | 'lost' | 'draw' {
  if (o.kind === 'draw') return 'draw';
  return o.side === viewer ? 'won' : 'lost';
}

/** The reason line, from `viewer`'s side. A result on surviving value (a
 *  stalemate, the time limit) names its cause and both totals, this seat's
 *  first: "Stalemate — won on remaining forces (2,450 vs 1,900)". */
export function netEndReason(o: MatchResult, viewer: 0 | 1): string {
  const verdict = verdictOf(o, viewer);
  if (o.by === 'stalemate' || o.by === 'time') {
    const theirs = viewer === 0 ? 1 : 0;
    // GH-976 P3: the time limit of a points room was decided on the points, so the panel says points, not forces.
    if (o.by === 'time' && o.points !== undefined) return t(`versus.end.points.time.${verdict}`, { mine: amount(o.points[viewer]), theirs: amount(o.points[theirs]) });
    return t(`versus.end.forces.${verdict}`, { cause: o.by, mine: amount(o.forces[viewer]), theirs: amount(o.forces[theirs]) });
  }
  // GH-976 P3: a draw in a win-mode room names the goal both sides finished together, not "both forces destroyed".
  if (o.kind === 'draw' && o.by === 'mutual' && o.mode !== undefined) return t('versus.end.mutual.mode', { mode: o.mode });
  // GH-976: a win mode names its goal, and each seat reads its own side of it.
  if (o.by === 'objective') return t(verdict === 'lost' ? 'versus.end.objective.lost' : 'versus.end.objective.won', { mode: o.mode });
  // GH-2958 part 2: a forfeit for holding the match stalled is not a disconnect, and says so.
  if (o.by === 'forfeit' && o.kind === 'won' && o.cause === 'held') return t(verdict === 'lost' ? 'versus.end.held.lost' : 'versus.end.held');
  // The loser reads its own side of the same reason: "Your force is destroyed".
  return t(verdict === 'lost' ? 'versus.end.reason.lost' : 'versus.end.reason', { by: o.by });
}

/** Mounts the panel on `host`; the disposer removes it and releases its focus trap. */
export function showNetEnd(host: HTMLElement, o: MatchResult, viewer: 0 | 1, deps: NetEndDeps): Disposer {
  const verdict = verdictOf(o, viewer);
  const p = panel({ rank: 'mission', title: t('versus.end.title', { verdict }), mark: true });
  p.el.classList.add('rl-net-end');
  p.el.dataset.result = verdict;

  const reason = document.createElement('p');
  reason.className = 'rl-net-end__reason';
  reason.textContent = netEndReason(o, viewer);
  p.body.appendChild(reason);
  const factions = deps.factions;
  if (factions !== undefined && factions[0] !== factions[1]) {
    const played = document.createElement('p');
    played.className = 'rl-net-end__played';
    played.textContent = t('versus.end.played', { f: factions[viewer], them: factions[viewer === 0 ? 1 : 0] });
    p.body.appendChild(played);
  }
  if (deps.points !== undefined) {
    const points = document.createElement('p');
    points.className = 'rl-net-end__points';
    points.textContent = t('versus.end.points', { mine: amount(deps.points.mine), theirs: amount(deps.points.theirs), target: amount(deps.points.target) });
    p.body.appendChild(points);
  }
  if (deps.score !== undefined) p.body.appendChild(scoreTable(deps.score.score, viewer, deps.score.names, { remaining: true }));

  return finish(host, p, deps);
}

/** A match that ended with no result (`NoResult`), on the same panel: what happened, in a sentence, and the same ways out. No score and
 *  no replay: nothing on it counted. `problem` reports a desync (the status line's Report, whose line this panel replaces). */
export function showNoResult(host: HTMLElement, o: NoResult, code: string, deps: Omit<NetEndDeps, 'replay' | 'score' | 'points' | 'factions'> & { problem?(): void }): Disposer {
  // DRAFT wording: not approved by the lead yet.
  const p = panel({ rank: 'mission', title: t('versus.end.none.title', { why: o.why }), mark: true });
  p.el.classList.add('rl-net-end');
  p.el.dataset.result = 'none';
  const reason = document.createElement('p');
  reason.className = 'rl-net-end__reason';
  reason.textContent = o.why === 'desync' ? t('versus.end.none.desync', { time: matchClock(o.tick), code }) : t(`versus.end.none.${o.why}`);
  p.body.appendChild(reason);
  return finish(host, p, deps, o.why === 'desync' ? deps.problem : undefined);
}

/** The panel's foot, its mounting and its disposer, shared by a result and a match with none. */
function finish(host: HTMLElement, p: Panel, deps: NetEndDeps, problem?: () => void): Disposer {
  let unwatchReport: (() => void) | null = null;
  const foot = screenFoot();
  const menu = document.createElement('button');
  menu.type = 'button';
  menu.className = 'rl-btn';
  menu.dataset.act = 'menu';
  menu.dataset.kind = 'back';
  menu.innerHTML = symbolLabel('back', t('nav.menu'));
  menu.addEventListener('click', () => deps.menu());
  const again = document.createElement('button');
  again.type = 'button';
  again.className = 'rl-btn';
  again.dataset.act = 'again';
  again.textContent = t(deps.publicMatch === true ? 'versus.end.find' : 'versus.end.again');   // `find` is DRAFT wording
  again.addEventListener('click', () => deps.again());
  foot.start.append(menu);
  if (deps.report !== undefined) {
    const report = document.createElement('button');
    report.type = 'button';
    report.className = 'rl-btn';
    report.dataset.act = 'report';
    const open = deps.report;
    const state = deps.reportState;
    const paint = (): void => {
      report.textContent = t(state?.sent() === true ? 'report.done' : 'report.open');
      report.disabled = state?.busy() === true;
    };
    paint();
    unwatchReport = state?.onChange(paint) ?? null;
    report.addEventListener('click', () => {
      if (state?.busy() !== true) open();
    });
    foot.start.append(report);
  }
  if (problem !== undefined) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rl-btn';
    b.dataset.act = 'problem';
    b.textContent = t('versus.end.problem');
    b.addEventListener('click', () => problem());
    foot.start.append(b);
  }
  if (deps.replay !== undefined) {
    const replay = document.createElement('button');
    replay.type = 'button';
    replay.className = 'rl-btn';
    replay.dataset.act = 'replay';
    replay.textContent = t('versus.end.replay');
    const open = deps.replay;
    replay.addEventListener('click', () => open());
    foot.end.append(replay);
  }
  foot.end.append(again);

  mountEndPanel(host, p, foot.el, again);
  const releaseTrap = focusTrap(p.el);
  return () => {
    unwatchReport?.();
    releaseTrap();
    p.el.remove();
  };
}
