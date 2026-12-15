// The after-action report (GH-417, H4 + H5, direction A "Field order", ruled
// 7 Oct 2026): the one screen after a mission. It replaces BOTH the small end
// panel and the debrief it led to (ruling L-7) -- the outcome moment
// (`outcome-moment.ts`) hands over straight to this.
//
// What it answers, top to bottom: the verdict and its reason; on a win, the
// star ladder; the closing word of whoever speaks for the mission; then three
// columns that always appear in the same order -- done well, cost you (what
// went wrong, on a defeat), what changed -- beside the ground with the
// battle's pins on it. One primary action.
//
// Every word comes from `after-action.ts` (pure, tested) or the catalogue;
// this file only draws. It sits on an opaque backdrop so the live HUD -- the
// radio panel, the feed, the dock -- cannot show through or collide with it
// (PA-21). Framing is `end-panel.ts`'s: centred, height-capped, the action row
// in a foot outside the scrolling body, focus on the primary action, a held
// Enter ignored (PR 434).

import type { Stars } from '@lions/sim';
import { t } from '../i18n/t';
import { objectiveGlyph } from './hud-model';
import { symbolLabel } from './symbol';
import { footBack, footLink, screenFoot } from './foot';
import { panel } from './panel';
import { mountEndPanel } from './end-panel';
import { focusTrap } from './focus-trap';
import { scrollerFocusable } from './scroll-focus';
import { tierName } from './grade-copy';
import { markSvg } from './mark';
import { unitIcon } from './portrait';
import { groundView } from './ground-view';
import type { AfterAction, AfterActionItem } from './after-action';
import type { GroundMark } from './ground-marks';
import type { PreviewMap, PreviewTones } from './map-preview';
import { markConfirm } from './confirm-cue';
import { routes } from '../shell/links';
import type { Disposer } from '../shell/router';

/** The mission's own closing word (`mission.debrief.victory`/`.defeat`). */
export interface ReportSpeaker {
  plate: string;
  text: string;
  /** Already-resolved portrait URL; absent falls back to the hatch. */
  portrait?: string;
  /** The raw `say` speaker id: `net` paints the brigade mark, not a face. */
  speaker: string;
}

/**
 * A signed-in victory's coin line (GH-1075 A2, §0.9). The server alone moves coins, so the figure the report opens on is
 * PROVISIONAL (the local earn table, read against the start nonce), and it is corrected in place when the server's arrives:
 *  - `provisional`: the win is queued; the line is the local estimate;
 *  - `saved`: the server answered; `coins` and `balance` are ITS figures (the floor may pay less than the estimate, even 0);
 *  - `willSync`: the win is kept on this device and goes up when the connection does.
 */
export interface CoinLineState {
  coins: number;
  balance: number;
  phase: 'provisional' | 'saved' | 'willSync';
}
export interface DebriefCoins {
  initial: CoinLineState;
  /** Calls `cb` with each newer state; returns the unsubscribe. The report keeps ONE node and rewrites its text. */
  subscribe: (cb: (s: CoinLineState) => void) => () => void;
}

/**
 * GH-1680 C5: a victory's credit line while the SERVER holds the member's credits. Built like the coin line: it opens on the
 * local estimate (`provisional`, the improvement rule run against the server's own records) and is corrected in place to
 * what the server granted (`saved`), or says the win is kept on this device (`willSync`). Its words are the report's own
 * credit row and the coin line's three status strings (HOLD FOR LEAD: copy).
 */
export interface CreditLineState {
  paid: number;
  balance: number;
  phase: 'provisional' | 'saved' | 'willSync';
}
export interface DebriefCredits {
  initial: CreditLineState;
  subscribe: (cb: (s: CreditLineState) => void) => () => void;
}

export interface DebriefOptions {
  result: 'victory' | 'defeat';
  stars: Stars;
  report: AfterAction;
  speaker?: ReportSpeaker;
  /** A victory's closing narration (`mission.aftermath`). */
  aftermath?: string;
  /** The end of the war (`campaign-close.ts`): Idit and Shai, alternating,
   *  on the report of the victory that finished the campaign, and only there. */
  closing?: readonly { plate: string; text: string }[];
  /** The brigade's word on the grade (`grade.tier.N.line`). */
  tierLine?: { plate: string; text: string };
  /** The commander's own promotion, when this win earned one. */
  promotion?: { rank: string; stars: number; line?: { plate: string; text: string } };
  /** The ground, for the battle's pins. Drawn when present. */
  ground?: { map: PreviewMap; tones: PreviewTones; marks: readonly GroundMark[]; photo?: ImageData | null };
  next?: { id: string; name: string; villainLine?: string };
  missionId: string;
  /** A signed-in victory's server-backed coin line; absent for a guest, whose awards ride in `report.changed`. */
  coins?: DebriefCoins;
  /** GH-1680 C5: the live credit line while the server holds the credits; the report then carries no static credit row. */
  credits?: DebriefCredits;
  /** The guest's "Save your progress" line (A2-13): whether to show it is `account/prompt.ts`'s call, made by the caller. */
  accountPrompt?: { onShown(): void; onSave(): void; onNever(): void };
  /** The rating prompt (GH-464), mounted in the foot above the nav. Built and
   *  disposed by the caller; this only places it. */
  prompt?: HTMLElement;
  /** GH-1394 (D11): a defeat's one line suggesting Easier, already worded (`ui/posture-ui.ts` decides whether). Words only. */
  suggestion?: string;
  /** GH-2104: open the replay viewer on this mission (the run's own command log, kept in memory). Absent when the run was not recorded whole
   *  (a resumed mission, the tutorial, a log that outgrew its cap), and then no button is drawn. */
  watchReplay?: () => void;
  /** GH-2104: the run was to be recorded and the recording had to be given up (too large, out of order). The report says there is no
   *  replay of it, so that a missing "Watch replay" is explained. Ignored when `watchReplay` is given. */
  replayLost?: boolean;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

export function clock(ticks: number): string {
  const s = Math.floor(ticks / 20);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function speakerFace(s: ReportSpeaker): HTMLElement {
  const face = el('div', 'rl-enddebrief__face');
  if (s.speaker === 'net') face.classList.add('rl-enddebrief__face--net');
  const img = el('img', 'rl-enddebrief__face-img');
  img.alt = '';
  img.hidden = true;
  img.addEventListener('error', () => {
    img.hidden = true;
    img.removeAttribute('src');
  });
  if (s.speaker !== 'net' && s.portrait !== undefined) {
    img.src = s.portrait;
    img.hidden = false;
  }
  const mark = el('div', 'rl-enddebrief__face-mark');
  mark.innerHTML = markSvg(86, 52);
  face.append(img, mark);
  return face;
}

function item(i: AfterActionItem): HTMLLIElement {
  const li = el('li', `rl-aar__item rl-aar__item--${i.tone}`);
  const mark = el('span', 'rl-aar__mark');
  if (i.person) {
    mark.classList.add('rl-aar__mark--person');
    if (i.person.lost) mark.classList.add('rl-aar__mark--lost');
    const icon = unitIcon(i.person.type, 'chip');
    if (icon) {
      const img = el('img', '');
      img.alt = '';
      img.src = icon.url;
      img.addEventListener('error', () => img.remove());
      mark.appendChild(img);
    }
  } else if (i.glyph) {
    mark.innerHTML = objectiveGlyph(i.glyph);
  } else {
    mark.textContent = i.mark;
  }
  const body = el('span', 'rl-aar__text', i.text);
  if (i.sub) body.appendChild(el('small', 'rl-aar__sub', i.sub));
  li.append(mark, body);
  return li;
}

function column(cls: string, title: string, items: readonly AfterActionItem[], extra?: HTMLElement[]): HTMLElement {
  const col = el('section', `rl-aar__col rl-aar__col--${cls}`);
  col.appendChild(el('h3', 'rl-aar__col-title', title));
  const ul = el('ul', 'rl-aar__items');
  for (const i of items) ul.appendChild(item(i));
  col.appendChild(ul);
  for (const e of extra ?? []) col.appendChild(e);
  return col;
}

export function showDebrief(host: HTMLElement, o: DebriefOptions): Disposer {
  const won = o.result === 'victory';
  const r = o.report;

  // Behind everything: the live HUD must not show through (PA-21).
  const backdrop = el('div', 'rl-aar-backdrop');
  host.appendChild(backdrop);

  const p = panel({
    // The document the player reads after either outcome: the briefing's
    // rank, always (VR-24). Defeat is told by the grade and the reason, never
    // by borrowing the transient alert band.
    rank: 'mission',
    title: t(won ? 'outcome.victory' : 'outcome.defeat'),
    tag: t('debrief.tag'),
    mark: true,
  });
  p.el.classList.add('rl-debrief', 'rl-aar', 'rl-enter');
  p.el.dataset.result = o.result;
  const b = p.body;

  // --- the verdict ---------------------------------------------------------
  const verdict = el('div', 'rl-aar__verdict');
  const grade = el('div', 'rl-aar__grade');
  if (won) {
    grade.appendChild(el('div', 'rl-debrief__tier rl-aar__tier', tierName(o.stars) || tierName(1)));
    const stars = el('div', 'rl-debrief__stars rl-aar__stars');
    // The countable mark (validate_ui_palette.mjs's Q5 exception): earned
    // stars lit, the rest dim, so the missing one is visible as missing.
    stars.appendChild(el('span', 'rl-aar__star-on', '★'.repeat(o.stars)));
    stars.appendChild(el('span', 'rl-aar__star-off', '★'.repeat(Math.max(0, 3 - o.stars))));
    grade.appendChild(stars);
  }
  verdict.appendChild(grade);
  if (r.reason.length > 0) {
    const why = el('ul', 'rl-aar__reason');
    for (const line of r.reason) why.appendChild(el('li', '', line));
    verdict.appendChild(why);
  }
  b.appendChild(verdict);
  if (!won && o.suggestion) b.appendChild(el('p', 'rl-aar__suggest', o.suggestion));
  if (o.replayLost === true && o.watchReplay === undefined) b.appendChild(el('p', 'rl-aar__replay-lost', t('replay.lost')));

  // --- the ladder (a win) ---------------------------------------------------
  if (r.ladder.length > 0) {
    const ladder = el('ol', 'rl-aar__ladder');
    for (const rung of r.ladder) {
      const li = el('li', `rl-aar__rung rl-aar__rung--${rung.met ? 'met' : 'missed'}`);
      li.dataset.stars = String(rung.stars);
      li.append(el('span', 'rl-aar__rung-stars', '★'.repeat(rung.stars)), el('span', 'rl-aar__rung-text', rung.text));
      ladder.appendChild(li);
    }
    // GH-1395 slice 2: the challenge, after the stars, with the coin mark rather than a star (D2).
    if (r.challenge) {
      const li = el('li', `rl-aar__rung rl-aar__rung--challenge rl-aar__rung--${r.challenge.met ? 'met' : 'missed'}`);
      li.append(el('span', 'rl-aar__rung-coin'), el('span', 'rl-aar__rung-text', r.challenge.text));
      ladder.appendChild(li);
    }
    b.appendChild(ladder);
  }

  // --- the closing word -----------------------------------------------------
  if (o.speaker || o.aftermath) {
    const word = el('div', 'rl-aar__word');
    if (o.speaker) {
      word.appendChild(speakerFace(o.speaker));
      const q = el('blockquote', 'rl-aar__quote', t('menu.end.quote', { text: o.speaker.text }));
      q.appendChild(el('cite', 'rl-aar__cite', o.speaker.plate));
      word.appendChild(q);
    }
    if (o.aftermath) word.appendChild(el('p', 'rl-endaftermath rl-aar__aftermath', o.aftermath));
    b.appendChild(word);
  }

  // --- the end of the war: two voices, one line each, after the mission's own
  // word and before the columns, so it is read before anything is counted.
  if (o.closing && o.closing.length > 0) {
    const close = el('div', 'rl-aar__closing');
    for (const line of o.closing) {
      const q = el('blockquote', 'rl-debrief__line', t('debrief.tierLine.quote', { text: line.text }));
      q.appendChild(el('cite', 'rl-debrief__who', line.plate));
      close.appendChild(q);
    }
    b.appendChild(close);
  }

  // --- the ground and the three answers ------------------------------------
  const grid = el('div', 'rl-aar__grid');
  if (o.ground) {
    const g = groundView({ map: o.ground.map, tones: o.ground.tones, marks: o.ground.marks, pins: r.pins, caption: t('aar.ground') });
    if (o.ground.photo) g.setPhoto(o.ground.photo);
    g.el.classList.add('rl-aar__ground');
    grid.appendChild(g.el);
  }
  const wellExtra: HTMLElement[] = [];
  if (o.tierLine) {
    const q = el('blockquote', 'rl-debrief__line rl-aar__brigade', t('debrief.tierLine.quote', { text: o.tierLine.text }));
    q.appendChild(el('cite', 'rl-debrief__who', o.tierLine.plate));
    wellExtra.push(q);
  }
  const changedExtra: HTMLElement[] = [];
  if (o.promotion) {
    const pr = el('div', 'rl-debrief__promotion rl-aar__promotion', t('debrief.promotion.value', { rank: o.promotion.rank, stars: '★'.repeat(o.promotion.stars) }));
    if (o.promotion.line) {
      pr.appendChild(el('blockquote', 'rl-debrief__line', t('debrief.promotion.line', { text: o.promotion.line.text, plate: o.promotion.line.plate })));
    }
    changedExtra.push(pr);
  }
  let unsubscribeCredits: (() => void) | null = null;
  if (o.credits) {
    const line = el('p', 'rl-aar__credits');
    line.setAttribute('aria-live', 'polite');
    const n = el('span', 'rl-aar__credits-n');
    const text = el('span', 'rl-aar__credits-text');
    const status = el('small', 'rl-aar__credits-status');
    line.append(n, text, status);
    const draw = (s: CreditLineState): void => {
      const paid = Math.max(0, s.paid);
      const balance = Math.max(0, s.balance);
      line.dataset.phase = s.phase;
      n.dataset.value = String(paid);
      n.textContent = `+${paid}`;
      text.textContent = t(paid > 0 ? 'aar.changed.credits' : 'aar.changed.creditsNone', { n: balance });
      status.textContent = t(s.phase === 'saved' ? 'debrief.coins.saved' : s.phase === 'willSync' ? 'debrief.coins.willSync' : 'debrief.coins.provisional');
    };
    draw(o.credits.initial);
    unsubscribeCredits = o.credits.subscribe(draw);
    changedExtra.push(line);
  }
  let unsubscribeCoins: (() => void) | null = null;
  if (o.coins) {
    const line = el('p', 'rl-aar__coins');
    line.setAttribute('aria-live', 'polite');
    const n = el('span', 'rl-aar__coins-n');
    const status = el('small', 'rl-aar__coins-status');
    const total = el('span', 'rl-aar__coins-total');
    line.append(n, status, total);
    const draw = (s: CoinLineState): void => {
      const coins = Math.max(0, s.coins);
      const balance = Math.max(0, s.balance);
      line.dataset.phase = s.phase;
      n.dataset.value = String(coins);
      n.textContent = t('debrief.coins.earned', { n: coins });
      status.textContent = t(s.phase === 'saved' ? 'debrief.coins.saved' : s.phase === 'willSync' ? 'debrief.coins.willSync' : 'debrief.coins.provisional');
      total.dataset.value = String(balance);
      total.textContent = t('debrief.coins.total', { n: balance });
    };
    draw(o.coins.initial);
    unsubscribeCoins = o.coins.subscribe(draw);
    changedExtra.push(line);
  }
  if (won && o.next?.villainLine) changedExtra.push(el('div', 'rl-debrief__villain rl-aar__villain', o.next.villainLine));
  grid.append(
    column('well', t('aar.col.well'), r.well, wellExtra),
    column('poor', t(won ? 'aar.col.poor' : 'aar.col.poor.defeat'), r.poor),
    column('changed', t('aar.col.changed'), r.changed, changedExtra)
  );
  b.appendChild(grid);

  // --- the guest's save prompt (A2-13) ------------------------------------------
  if (o.accountPrompt) {
    const ap = o.accountPrompt;
    const line = el('p', 'rl-aar__prompt');
    const save = el('button', 'rl-btn rl-aar__prompt-save', t('account.prompt.save'));
    save.type = 'button';
    save.dataset.action = 'save';
    save.addEventListener('click', () => ap.onSave());
    const link = (action: 'notNow' | 'never', label: string, then?: () => void): HTMLButtonElement => {
      const l = el('button', 'rl-linkbtn', label);
      l.type = 'button';
      l.dataset.action = action;
      l.addEventListener('click', () => {
        then?.();
        line.remove();
      });
      return l;
    };
    line.append(el('span', 'rl-aar__prompt-lead', t('account.prompt.lead')), save, link('notNow', t('account.prompt.notNow')), link('never', t('account.prompt.never'), ap.onNever));
    b.appendChild(line);
    ap.onShown();
  }

  // --- one primary action ------------------------------------------------------
  // The one footer row (`foot.ts`, GH-498): the ways out first -- the campaign
  // map as the way back, then the main menu -- and Replay beside the one
  // primary at the far edge. Every control takes the stamp's height, its
  // label centred, so the plain buttons no longer hang off the top of a box
  // stretched to the stamp's size.
  const foot = screenFoot();
  foot.el.classList.add('rl-aar__nav');
  const replay = footLink(t('debrief.replay', { result: o.result }), routes.mission(o.missionId), 'rl-btn rl-aar__replay');
  const campaign = footBack(t('nav.campaignMap'), routes.campaign());
  const menu = footLink(t('nav.menu'), routes.menu());
  // GH-2104: "Watch replay" is a button, not a link: the replay is what this page held in memory, and the route reads it from there.
  const watch: HTMLButtonElement[] = [];
  if (o.watchReplay !== undefined) {
    const open = o.watchReplay;
    const b = el('button', 'rl-btn rl-aar__watch', t('replay.watch'));
    b.type = 'button';
    b.dataset.act = 'watch-replay';
    b.addEventListener('click', () => open());
    watch.push(b);
  }
  let primary: HTMLAnchorElement;
  if (won && o.next) {
    primary = el('a', 'rl-btn rl-debrief__next rl-aar__primary');
    primary.href = routes.mission(o.next.id);
    primary.innerHTML = symbolLabel('next', t('debrief.next', { name: o.next.name }), { after: true });
    foot.start.append(campaign, menu);
    foot.end.append(...watch, replay, primary);
  } else if (won) {
    // The campaign is done: the map is where the player goes on, so it is the
    // primary, and the main menu is the way back.
    primary = footLink(t('nav.campaignMap'), routes.campaign(), 'rl-btn rl-aar__primary');
    foot.start.append(footBack(t('nav.menu'), routes.menu()));
    foot.end.append(...watch, replay, primary);
  } else {
    primary = replay;
    primary.classList.add('rl-aar__primary');
    foot.start.append(campaign, menu);
    foot.end.append(...watch, primary);
  }
  const nav = foot.el;
  // The onward action is the report's primary: the confirm cue marks it, as
  // it marked the end screen's next-mission link.
  markConfirm(primary);
  mountEndPanel(host, p, nav, primary, o.prompt);
  // KS-14 (GH-1408): on a short window the body scrolls and the action row is outside it, so a keyboard could not read the end
  // of the report. The body takes a tab stop only while it overflows.
  const releaseScroller = scrollerFocusable(b, t('debrief.scrollRegion'));
  // Keyboard walk (polish/keyboard-and-saves): the backdrop hides the live
  // HUD, but Tab still walked out onto its strip -- leave, pause, the speed
  // chips -- invisible and live. One trap, released with the report.
  const releaseTrap = focusTrap(p.el);
  return () => {
    unsubscribeCoins?.();
    unsubscribeCredits?.();
    releaseTrap();
    releaseScroller();
    p.el.remove();
    backdrop.remove();
  };
}
