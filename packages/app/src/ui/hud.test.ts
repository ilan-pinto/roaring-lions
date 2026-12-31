// @vitest-environment jsdom
//
// The top strip, in the DOM.
//
// hud-model.test.ts proves the arithmetic; this file proves the JOIN, which is
// where the floating layout can go wrong in a way no pure function sees. Three
// joins specifically:
//
//   - the strip's inline clock and the big centred clock come from ONE
//     derivation, so they can never disagree;
//   - the persistent controls (speed, mute, campaign) survive the 4 Hz
//     innerHTML rebuild that replaces every mission field beside them;
//   - a field that would report nothing (`0 pinned`, `+0 secondary`) is absent
//     rather than present and empty.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { units, type KitLevel } from '@lions/data';
import { Sim, fx, type HitProjection, type UnitTypeJson } from '@lions/sim';
import { EARN_PULSE_MS, Hud as HudClass, type HudCommanderInfo, type HudDeps, type MissionView } from './hud';
import type { KitSummary } from './kit-sign';
import { textToneClass } from './hud-model';
import type { IncomeView, IncomeZoneView } from './income-view';
import { alertNotice, coalesceCivilianEvents, writeCivilianLines, type CivilianLine } from './mission-notice';
import { closeTip } from './tooltip';
import type { CursorName } from '../input/cursor';
import en from '../i18n/en.json';
import { pseudo } from '../i18n/pseudo';
import { setCatalogue, t } from '../i18n/t';

/** A stand-in resolved commander, the shape `main.ts` would hand over from
 *  `commanderForMission` -- this suite is about the DOM join, not about rank
 *  resolution, which `campaign.test.ts` already covers on its own. */
const TEST_COMMANDER: HudCommanderInfo = {
  shai: { name: 'Shai Hammai', plate: 'Hammai', rank: 'Captain', stars: 2 },
  idit: { name: 'Idit Zohar', plate: 'Zohar' },
};

/** The same shape, but with a portrait URL already resolved for both
 *  people -- `main.ts` hands over exactly this after `portraitUrl` runs, so
 *  this suite never has to touch `import.meta.glob` to prove the DOM join. */
const TEST_COMMANDER_WITH_PORTRAITS: HudCommanderInfo = {
  shai: {
    name: 'Shai Hammai',
    plate: 'Hammai',
    rank: 'Captain',
    stars: 2,
    portrait: '/ui/portraits/shai_hammai.png',
  },
  idit: { name: 'Idit Zohar', plate: 'Zohar', portrait: '/ui/portraits/idit_zohar.png' },
};

/** Same again, plus the front's villain (storyline.md G18) -- what `main.ts`
 *  hands over once `regionForTown`/`villainPortrait` (`campaign.ts`) resolve
 *  a mission's `town` to a face. No name or plate on this entry at all: the
 *  bar shows a face beside the literal word ENEMY, never a lookup. */
const TEST_COMMANDER_WITH_ENEMY: HudCommanderInfo = {
  ...TEST_COMMANDER_WITH_PORTRAITS,
  enemy: { portrait: '/ui/portraits/nadir_sahim.png' },
};

/** A two-unit force on an 8x8 field: enough for the suppression counter to have
 *  something to count, and nothing else. The type is the shipped `inf_squad`
 *  rather than a hand-written stand-in — a stand-in here would only be testing
 *  that the stand-in matches itself. */
// Nothing a HUD armed may outlive its test. Most of this file builds a `Hud`
// and never tears it down, which left every feed row's 6-12 s dwell timer and
// the commander bar's beat-fold timer pending when the file ended -- 40 live
// `window` timers on a run of 181 tests, counted below. A pending timer closes
// over the HUD, the HUD holds its deps, and the file's jsdom is torn down
// around them: harmless on a quiet machine, a "caught after test environment
// was torn down" error on a starved one that lets the worker outlive its
// environment. So every `Hud` this file constructs is registered, destroyed
// after its test, and the timers it armed are counted.
const madeHuds: HudClass[] = [];
class Hud extends HudClass {
  constructor(...args: ConstructorParameters<typeof HudClass>) {
    super(...args);
    madeHuds.push(this);
  }
}

/** `window` timers armed and neither fired nor cleared, id -> delay. */
const LONG_TIMER_MS = 1000;
let liveTimers = new Map<number, number>();
let realSetTimeout: typeof window.setTimeout;
let realClearTimeout: typeof window.clearTimeout;

beforeEach(() => {
  liveTimers = new Map();
  realSetTimeout = window.setTimeout;
  realClearTimeout = window.clearTimeout;
  window.setTimeout = ((fn: TimerHandler, ms?: number, ...rest: unknown[]) => {
    const id = realSetTimeout.call(
      window,
      (...a: unknown[]) => {
        liveTimers.delete(id);
        if (typeof fn === 'function') fn(...a);
      },
      ms,
      ...rest
    ) as unknown as number;
    liveTimers.set(id, ms ?? 0);
    return id;
  }) as typeof window.setTimeout;
  window.clearTimeout = ((id?: number) => {
    if (id !== undefined) liveTimers.delete(id);
    realClearTimeout.call(window, id);
  }) as typeof window.clearTimeout;
});

afterEach(() => {
  try {
    for (const hud of madeHuds.splice(0)) hud.destroy();
    // Only the dwell and beat-fold timers (6-12 s) are the leak: they close over
    // the HUD, and a 7 s timer is what outlives a file. The short tail is by
    // design -- `destroy()` fades a title card over 250 ms, a punctuated field
    // flashes for 300 ms, and jsdom arms its own 0 ms timers on `focus()`.
    const left = [...liveTimers.values()].filter((ms) => ms > LONG_TIMER_MS);
    expect(left, 'window timers over 1 s still pending after every Hud was destroyed (ms)').toEqual([]);
  } finally {
    window.setTimeout = realSetTimeout;
    window.clearTimeout = realClearTimeout;
    liveTimers.forEach((_ms, id) => realClearTimeout.call(window, id));
  }
});

function makeSim(): { sim: Sim; ids: number[] } {
  const sim = new Sim({ seed: 1, width: 8, height: 8, capacity: 8 });
  const t = sim.addUnitType(units.inf_squad as unknown as UnitTypeJson);
  const ids = [
    sim.spawn(t, 0, fx.from(1), fx.from(1)),
    sim.spawn(t, 0, fx.from(2), fx.from(2)),
  ];
  return { sim, ids };
}

function mission(over: Partial<MissionView> = {}): MissionView {
  return {
    name: 'Beit Sahwan II',
    result: 'ongoing',
    objectives: [
      {
        id: 'hold_west',
        text: 'Hold the west',
        primary: true,
        status: 'active',
        ticksLeft: 160 * 20,
        paused: 'contested',
      },
    ],
    ...over,
  };
}

interface Rig {
  hud: Hud;
  host: HTMLElement;
  sim: Sim;
  ids: number[];
  strip: () => string;
  stripEl: () => HTMLElement;
  tick: () => void;
}

function rig(m: MissionView | null, over: Partial<HudDeps> = {}): Rig {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const { sim, ids } = makeSim();
  const hud = new Hud(host, {
    sim,
    getSelection: () => [],
    getMission: () => m,
    hoverStructure: () => -1,
    hoverEntity: () => -1,
    gameVersion: '0.1',
    commander: TEST_COMMANDER,
    ...over,
  });
  const tick = (): void => hud.onTick();
  tick();
  return {
    hud,
    host,
    sim,
    ids,
    tick,
    strip: () => host.querySelector('.rl-strip')!.textContent!.replace(/\s+/g, ' ').trim(),
    stripEl: () => host.querySelector<HTMLElement>('.rl-strip')!,
  };
}

describe('top strip', () => {
  it('stamps the hold clock beside the objective it belongs to', () => {
    const r = rig(mission());
    // `strip()` collapses runs of whitespace, so the clock's double space
    // between the time and the reason arrives as one.
    expect(r.strip()).toContain('Hold the west 2:40 CONTESTED');
  });

  it('and the big clock says exactly the same thing — one derivation, two places', () => {
    const r = rig(mission());
    const big = r.host.querySelector<HTMLElement>('.rl-clock')!;
    expect(big.textContent).toBe('2:40  CONTESTED');
    expect(big.dataset.tone).toBe('bad');
    expect(big.classList.contains('rl-pulse')).toBe(true);
    expect(r.strip()).toContain(big.textContent!.replace(/\s+/g, ' '));
  });

  it('gives the CONTESTED hold clock the readable red in both places it is drawn', () => {
    const r = rig(mission());
    const big = r.host.querySelector<HTMLElement>('.rl-clock')!;
    expect(big.className.split(/\s+/)).toContain('rl-plate');
    const inline = r.host.querySelector<HTMLElement>('[data-obj="hold_west"] b')!;
    const classes = inline.className.split(/\s+/);
    expect(classes).toContain('rl-bad-text');
    expect(classes).not.toContain('rl-bad');
  });

  it('does not stamp a clock that belongs to a different objective', () => {
    // The strip shows the active PRIMARY; the only timed objective here is a
    // secondary. Its deadline is the big clock's, never the primary's.
    const r = rig(
      mission({
        objectives: [
          { id: 'take_town', text: 'Take the town', primary: true, status: 'active' },
          {
            id: 'evac',
            text: 'Evacuate',
            primary: false,
            status: 'active',
            ticksLeft: 90 * 20,
          },
        ],
      })
    );
    expect(r.strip()).toContain('Take the town');
    expect(r.strip()).not.toContain('1:30');
    expect(r.host.querySelector('.rl-clock')!.textContent).toBe('1:30');
  });

  // GH-3258: the count beside the objective in hand is that objective's own, whatever row is listed before it. Tel Marum I
  // lists its optional screen before its evacuation; the strip showed the evacuation with no count while the screen ran.
  it('stamps the count of the objective in hand when an earlier row is still counting', () => {
    const r = rig(
      mission({
        objectives: [
          { id: 'screen', type: 'survive_until', text: 'Stay in the field', primary: false, status: 'active', ticksLeft: 172 * 20 },
          { id: 'evac', type: 'evacuate_before', text: 'Get them out', primary: true, status: 'active', ticksLeft: 232 * 20 },
        ],
      })
    );
    const row = r.host.querySelector('[data-obj="evac"]');
    expect(row?.textContent).toContain('Get them out');
    expect(row?.querySelector('b')?.textContent).toBe('3:52');
    expect(r.host.querySelectorAll('.rl-strip__deadline')).toHaveLength(0);
    expect(r.strip()).not.toContain('2:52'); // the screen's own count is the big clock's, not the strip's
    expect(r.host.querySelector('.rl-clock')!.textContent).toBe('2:52');
  });

  // GH-3258, seen in the browser: Tel Marum I's evacuation text is long enough to be cut at 1440 px, and the count rode at the
  // END of the same shrinking span, so the ellipsis took the count with it ("...muster ground insid…") and the strip looked
  // exactly as it did before. The count is a stamp beside the text, outside what shrinks: the text gets its own span.
  describe('the count beside the objective in hand is never part of what the ellipsis cuts (GH-3258)', () => {
    const timed = () =>
      rig(
        mission({
          objectives: [
            { id: 'screen', type: 'survive_until', text: 'Stay in the field', primary: false, status: 'active', ticksLeft: 172 * 20 },
            { id: 'evac', type: 'evacuate_before', text: 'Get them out', primary: true, status: 'active', ticksLeft: 232 * 20 },
          ],
        })
      );

    it('puts the text, with its mark, in a span of its own and the count after it, as the row\'s own child', () => {
      const row = timed().host.querySelector('[data-obj="evac"]')!;
      expect(row.classList.contains('rl-strip__obj--counted')).toBe(true);
      const kids = [...row.children];
      expect(kids.map((k) => k.tagName)).toEqual(['SPAN', 'B']);
      expect(kids[0].className).toBe('rl-strip__obj-text');
      expect(kids[0].textContent).toContain('Get them out');
      expect(kids[0].textContent).not.toContain('3:52');
      expect(kids[0].querySelector('svg')?.getAttribute('data-symbol')).toBe('objectiveOpen');
      expect(kids[1].textContent).toBe('3:52');
      // Nothing loose in the row: every character is in one of the two.
      expect([...row.childNodes].filter((n) => n.nodeType === 3 && n.textContent!.trim() !== '')).toEqual([]);
    });

    it('leaves a row with no count exactly as it was: no extra span, no extra class', () => {
      const untimed = mission({ objectives: [{ id: 'town', type: 'capture', text: 'Take the town', primary: true, status: 'active' }] });
      const row = rig(untimed).host.querySelector('.rl-strip__obj')!;
      expect(row.className.trim()).toBe('rl-strip__obj');
      expect([...row.children].map((k) => k.tagName.toLowerCase())).toEqual(['svg']);
      expect(row.textContent).toContain('Take the town');
      expect(row.querySelector('.rl-strip__obj-text')).toBeNull();
      expect(row.querySelector('b')).toBeNull();
    });

    // What a DOM test cannot see is the cut itself; the rules that make it are read back off theme.css.
    it('theme.css lets only the text shrink: the row lays the two side by side, and the count keeps its width', () => {
      const css = readFileSync(resolve(process.cwd(), 'packages/app/src/ui/theme.css'), 'utf8');
      const rule = (sel: string): string => new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';
      expect(rule('.rl-strip__obj--counted')).toMatch(/display:\s*flex/);
      expect(rule('.rl-strip__obj--counted > .rl-strip__obj-text')).toMatch(/min-width:\s*0/);
      expect(rule('.rl-strip__obj--counted > .rl-strip__obj-text')).toMatch(/overflow:\s*hidden/);
      expect(rule('.rl-strip__obj--counted > .rl-strip__obj-text')).toMatch(/text-overflow:\s*ellipsis/);
      expect(rule('.rl-strip__obj--counted > b')).toMatch(/flex:\s*none/);
    });
  });

  it('marks a failed primary with the readable red, not the fill-only one', () => {
    const r = rig(
      mission({
        objectives: [{ id: 'hold_west', text: 'Hold the west', primary: true, status: 'failed' }],
      })
    );
    const obj = r.host.querySelector<HTMLElement>('[data-obj="hold_west"]')!;
    expect(obj.className).toContain('rl-bad-text');
  });

  it('tone-colours ROE by the campaign gate it is heading for', () => {
    const roeClass = (n: number): string =>
      rig(mission({ roe: n })).host.querySelector('[data-roe]')!.className;
    expect(roeClass(95)).toBe('rl-good');
    expect(roeClass(70)).toBe('rl-warn');
    expect(roeClass(20)).toBe('rl-bad');
  });

  // Task 7: this used to be a bare `title=`, which a touch player and a
  // keyboard user could never reach. `data-tip="conduct"` is delegated on
  // `this.strip` (`bindDelegatedTip`, not one bound per field, since the
  // strip is innerHTML'd at 4 Hz), so a real hover event -- bubbled, the way
  // a browser's own would be -- has to reach `.rl-tip` for the definition to
  // show at all.
  it('labels the figure Conduct, never ROE, and defines it on hover', () => {
    const r = rig(mission({ roe: 95 }));
    expect(r.strip()).toContain('95 Conduct');
    expect(r.strip()).not.toContain('ROE');
    const figure = r.host.querySelector<HTMLElement>('[data-tip="conduct"]')!;
    expect(figure.querySelector('[data-roe]')).not.toBeNull();
    expect(figure.hasAttribute('title')).toBe(false);
    figure.dispatchEvent(new Event('mouseover', { bubbles: true }));
    const tip = r.host.querySelector<HTMLElement>('.rl-tip')!;
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toContain('how cleanly you fight');
  });

  it('shows broken and the pinned mark only when there are some', () => {
    const r = rig(mission());
    expect(r.strip()).not.toContain('pinned');
    expect(r.strip()).not.toContain('broken');

    r.sim.state.pinned[r.ids[0]] = 1;
    r.sim.state.routed[r.ids[1]] = 1;
    r.sim.state.pinned[r.ids[1]] = 1; // the sim flags a routed unit pinned too
    for (let i = 0; i < 5; i++) r.tick(); // the rebuild is 4 Hz, not every tick
    // GH-262: `▼` is retired; the drawn mark stands where it stood.
    expect(r.strip()).toContain('1 pinned');
    expect(r.strip()).not.toContain('▼');
    expect(r.stripEl().querySelector('[data-tip="pinned"] [data-symbol="pinned"]')).not.toBeNull();
    // GH-261: likewise `⚑`, for the notched control-measure flag.
    expect(r.strip()).toContain('1 broken');
    expect(r.strip()).not.toContain('⚑');
    expect(r.stripEl().querySelector('[data-tip="broken"] [data-symbol="broken"]')).not.toBeNull();
  });

  it('draws the pinned mark on chip art, card frame, card flag and strip, and nowhere when nobody is pinned', () => {
    const sel: number[] = [];
    const r = rig(mission(), { getSelection: () => sel });
    const marks = (): number => r.host.querySelectorAll('[data-symbol="pinned"]').length;
    expect(marks()).toBe(0);
    r.sim.state.pinned[r.ids[0]] = 1;
    sel.push(r.ids[0]);
    for (let i = 0; i < 5; i++) r.tick();
    expect(r.host.querySelector('.rl-card__frame > .rl-pin-mark [data-symbol="pinned"]')?.getAttribute('width')).toBe('16');
    expect(r.host.querySelector('.rl-card__frame > .rl-pin-mark')?.getAttribute('aria-label')).toBe('Pinned');
    expect(r.host.querySelector('.rl-card__cond [data-symbol="pinned"]')).not.toBeNull();
    expect(r.host.querySelector('.rl-strip [data-symbol="pinned"]')).not.toBeNull();
    expect(r.strip()).toContain('1 pinned');
    expect(r.strip()).not.toContain('▼');
    sel.push(r.ids[1]);
    for (let i = 0; i < 5; i++) r.tick();
    expect(r.host.querySelector('.rl-chip .rl-pin-mark [data-symbol="pinned"]')?.getAttribute('width')).toBe('12');
    // an unkitted chip still gets a positioned host for the corner mark
    expect(r.host.querySelector('.rl-chip .rl-kit-host > .rl-chip__art')).not.toBeNull();
    // and the mark goes when the pin lifts
    r.sim.state.pinned[r.ids[0]] = 0;
    for (let i = 0; i < 5; i++) r.tick();
    expect(marks()).toBe(0);
  });

  it('omits the secondary count when nothing secondary is open', () => {
    expect(rig(mission()).strip()).not.toContain('secondary');
    const two = rig(
      mission({
        objectives: [
          { id: 'p', text: 'Hold', primary: true, status: 'active' },
          { id: 's1', text: 'A', primary: false, status: 'active' },
          { id: 's2', text: 'B', primary: false, status: 'active' },
          { id: 's3', text: 'C', primary: false, status: 'complete' },
        ],
      })
    );
    expect(two.strip()).toContain('+2 secondary');
  });

  // GH-229 fix round 2 (GH-77's minimal slice): the icon alone named nothing
  // to a player who had not memorised it, which read especially badly once
  // the dock's own credit balance sat beside a bare "520" on a tile with no
  // icon at all. Both fields now carry a short visible WORD, not only the
  // hover tooltip's full sentence -- rather than only the icon and the rate.
  it('stamps logistics with its rate and intel as separate fields, each with a visible word', () => {
    const r = rig(mission({ logistics: 410, logisticsRate: 120, intel: 40 }));
    expect(r.strip()).toContain('410 logistics +120/min');
    expect(r.strip()).toContain('40 intel');
  });

  // S3e: the two currencies are named by the G1 sheet's drawn marks, not by
  // `▣`/`◎` -- a character whose look is the player's font's to decide.
  it('names logistics and intel with drawn marks, and keeps the words', () => {
    const r = rig(mission({ logistics: 410, logisticsRate: 120, intel: 40 }));
    expect(r.stripEl().querySelector('[data-tip="logistics"] [data-symbol="logistics"]')).not.toBeNull();
    expect(r.strip()).toContain('410 logistics +120/min');
    expect(r.stripEl().querySelector('[data-tip="intel"] [data-symbol="intel"]')).not.toBeNull();
    expect(r.strip()).not.toContain('▣');
    expect(r.strip()).not.toContain('◎');
  });

  // F-Q11: intel is earned by doing, so the strip names the last earn where
  // logistics names its rate -- and carries no intel `+N/min` at all.
  it('shows the last intel earn beside the word, and no intel rate', () => {
    const r = rig(mission({ logistics: 410, logisticsRate: 12, intel: 40, intelLastEarn: { amount: 30, cause: 'highGround', tick: 100 } }));
    const intel = r.stripEl().querySelector('[data-tip="intel"]')?.textContent ?? '';
    expect(intel).toContain('+30 high ground');
    expect(intel).not.toContain('/min');
    const labels: [ 'identified' | 'objective', string ][] = [['identified', '+10 spotted'], ['objective', '+30 objective']];
    for (const [cause, text] of labels) {
      const amount = cause === 'identified' ? 10 : 30;
      const w = rig(mission({ intel: 40, intelLastEarn: { amount, cause, tick: 100 } }));
      expect(w.stripEl().querySelector('[data-tip="intel"]')?.textContent).toContain(text);
    }
  });

  it('shows a mixed batch as a bare total', () => {
    const r = rig(mission({ intel: 70, intelLastEarn: { amount: 40, cause: 'mixed', tick: 100 } }));
    const intel = r.stripEl().querySelector('[data-tip="intel"]')?.textContent ?? '';
    expect(intel).toContain('+40');
    expect(intel).not.toContain('spotted');
    expect(intel).not.toContain('high ground');
    expect(intel).not.toContain('objective');
  });

  it('calls onStripRendered once per strip render', () => {
    const onStripRendered = vi.fn();
    const r = rig(mission({ intel: 40 }), { onStripRendered });
    // `rig` ticks once on construction, which draws the strip once.
    expect(onStripRendered).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 5; i++) r.tick();
    expect(onStripRendered).toHaveBeenCalledTimes(2);
  });

  it('shows no earn when none is set, and logistics keeps its own rate', () => {
    const r = rig(mission({ logistics: 410, logisticsRate: 12, intel: 40 }));
    expect(r.stripEl().querySelector('[data-tip="intel"]')?.textContent).not.toContain('/min');
    expect(r.stripEl().querySelector('[data-tip="intel"]')?.textContent).not.toContain('+');
    expect(r.stripEl().querySelector('[data-tip="logistics"]')?.textContent).toContain('+12/min');
  });

  // GH-77 / F-Q7: an objective's earn writes no feed line, so the figure
  // pulses itself, once per earn -- across the strip's 4 Hz markup rebuilds.
  describe('the intel figure pulse', () => {
    let nowMs = 1000;
    beforeEach(() => {
      nowMs = 1000;
      vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
    });
    afterEach(() => vi.restoreAllMocks());

    const earnRig = (): { r: Rig; set: (m: MissionView) => void } => {
      let cur = mission({ logistics: 100, intel: 40 });
      const r = rig(cur, { getMission: () => cur });
      return { r, set: (m) => (cur = m) };
    };
    // The strip rebuilds on every fifth `onTick` (4 Hz).
    const rebuild = (r: Rig): void => {
      for (let i = 0; i < 5; i++) r.tick();
    };
    const figure = (r: Rig): HTMLElement =>
      r.stripEl().querySelector<HTMLElement>('[data-tip="intel"] b')!;
    const earn = (tick: number): MissionView =>
      mission({ logistics: 100, intel: 70, intelLastEarn: { amount: 30, cause: 'objective', tick } });

    it('an earn pulses the intel figure once', () => {
      const { r, set } = earnRig();
      set(earn(100));
      rebuild(r);
      expect(figure(r).classList.contains('rl-earn-pulse')).toBe(true);
      expect(figure(r).getAttribute('style')).toContain('animation-delay:-0ms');
      // A rebuild with changed markup (logistics moved) resumes it, it does not restart it.
      nowMs = 1300;
      set({ ...earn(100), logistics: 101 });
      rebuild(r);
      expect(figure(r).classList.contains('rl-earn-pulse')).toBe(true);
      expect(figure(r).getAttribute('style')).toContain('animation-delay:-300ms');
      nowMs = 1000 + EARN_PULSE_MS;
      set({ ...earn(100), logistics: 102 });
      rebuild(r);
      expect(figure(r).classList.contains('rl-earn-pulse')).toBe(false);
    });

    it('an earn joining an open batch does not restart the pulse', () => {
      const { r, set } = earnRig();
      set(earn(100));
      rebuild(r);
      nowMs = 1300;
      // The batch grew (same first tick, later last tick): same pulse, resumed.
      set({ ...earn(100), intelLastEarn: { amount: 60, cause: 'objective', tick: 100 } });
      rebuild(r);
      expect(figure(r).getAttribute('style')).toContain('animation-delay:-300ms');
    });

    it('a second earn restarts it', () => {
      const { r, set } = earnRig();
      set(earn(100));
      rebuild(r);
      nowMs = 1500;
      set(earn(140));
      rebuild(r);
      expect(figure(r).classList.contains('rl-earn-pulse')).toBe(true);
      expect(figure(r).getAttribute('style')).toContain('animation-delay:-0ms');
    });

    it('no earn, no pulse', () => {
      const { r, set } = earnRig();
      set(mission({ logistics: 100, intel: 40 }));
      rebuild(r);
      expect(r.stripEl().innerHTML).not.toContain('rl-earn-pulse');
    });

    it('keeps keyboard focus on the intel span across rebuilds inside the window', () => {
      const { r, set } = earnRig();
      set(earn(100));
      rebuild(r);
      const span = (): HTMLElement => r.stripEl().querySelector<HTMLElement>('[data-tip="intel"]')!;
      span().focus();
      expect(document.activeElement).toBe(span());
      nowMs = 1300;
      set({ ...earn(100), logistics: 101 });
      rebuild(r);
      nowMs = 1600;
      set({ ...earn(100), logistics: 102 });
      rebuild(r);
      expect(figure(r).classList.contains('rl-earn-pulse')).toBe(true);
      expect(document.activeElement).toBe(span());
    });

    it('the CSS window matches EARN_PULSE_MS, and reduced motion holds still', () => {
      const css = readFileSync(resolve(process.cwd(), 'packages/app/src/ui/theme.css'), 'utf8');
      // Every duration in the sheet names a rung (chrome-register VR-29), so
      // the animation names one and the rung's value is what is pinned.
      const rule = /\.rl-earn-pulse\s*\{[^}]*animation:\s*rl-earn-pulse\s+var\((--dur-[a-z-]+)\)/.exec(css);
      expect(rule).not.toBeNull();
      const rung = new RegExp(`${rule![1]}:\\s*(\\d+)ms`).exec(css);
      expect(rung).not.toBeNull();
      expect(Number(rung![1])).toBe(EARN_PULSE_MS);
      const media = /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\n\}/.exec(css)![0];
      // The figure already sits in --info, so reduced motion holds an underline, not a colour.
      const holds = (block: string): void => {
        expect(block).toMatch(/animation:\s*none/);
        expect(block).toMatch(/text-decoration:\s*underline/);
      };
      holds(/\.rl-earn-pulse\s*\{[^}]*\}/.exec(media)![0]);
      holds(/:root\[data-motion='reduce'\] \.rl-earn-pulse\s*\{[^}]*\}/.exec(css)![0]);
      const keyframes = /@keyframes rl-earn-pulse\s*\{(?:[^{}]*\{[^}]*\})+\s*\}/.exec(css)![0];
      expect(keyframes).toContain('scale: 1.3');
      expect(keyframes).not.toMatch(/color\s*:/);
    });
  });

  it('drops the rate when the mission pays none, rather than printing +0/min', () => {
    expect(rig(mission({ logistics: 410, logisticsRate: 0 })).strip()).not.toContain('/min');
  });

  // Task 7: Logistics, Intel, Pinned and Broken -- the strip's four other
  // fields never had a `title` at all, and each is a state a player sees
  // before they have a name for it. All four are delegated on the SAME
  // `this.strip` listener as Conduct above, so one hover call proves the
  // whole set rather than just the first one bound.
  it('explains logistics, intel, pinned and broken on hover, with none of them a bare title', () => {
    const r = rig(mission({ logistics: 410, logisticsRate: 120, intel: 40 }));
    r.sim.state.pinned[r.ids[0]] = 1;
    r.sim.state.routed[r.ids[1]] = 1;
    r.sim.state.pinned[r.ids[1]] = 1;
    for (let i = 0; i < 5; i++) r.tick();

    const hover = (sel: string): string => {
      const el = r.host.querySelector<HTMLElement>(sel)!;
      expect(el.hasAttribute('title')).toBe(false);
      el.dispatchEvent(new Event('mouseover', { bubbles: true }));
      return r.host.querySelector<HTMLElement>('.rl-tip')!.textContent!;
    };
    expect(hover('[data-tip="logistics"]')).toContain('spent to build reinforcements');
    expect(hover('[data-tip="logistics"]')).toContain('120 more a minute');
    expect(hover('[data-tip="intel"]')).toContain('fire support');
    expect(hover('[data-tip="pinned"]')).toContain('suppressed');
    expect(hover('[data-tip="broken"]')).toContain('routed');
  });

  // Fix round 1, I1: `renderStrip` replaces `[data-tip="logistics"]` wholesale
  // every 4 Hz repaint, with no event of its own -- a tip shown for the OLD
  // node used to freeze on the rate it read at the moment of the hover and
  // never move again, however long the mouse sat still over it.
  it('keeps a shown tooltip live across the 4 Hz rebuild instead of freezing it', () => {
    const m = mission({ logistics: 400, logisticsRate: 100, intel: 20 });
    const r = rig(m);
    const tipText = (): string => r.host.querySelector<HTMLElement>('.rl-tip')!.textContent!;
    r.host
      .querySelector<HTMLElement>('[data-tip="logistics"]')!
      .dispatchEvent(new Event('mouseover', { bubbles: true }));
    expect(tipText()).toContain('100 more a minute');

    // The rate changes and the strip repaints at 4 Hz -- no new hover.
    m.logisticsRate = 250;
    for (let i = 0; i < 5; i++) r.tick();
    expect(tipText()).toContain('250 more a minute');
    expect(r.host.querySelector<HTMLElement>('.rl-tip')?.hidden).toBe(false);
  });

  it('draws the time limit only in the last minute, as a label and a clock (GH-540)', () => {
    const early = rig(mission({ limitTicksLeft: 61 * 20 }));
    expect(early.host.querySelector('.rl-strip__limit')).toBeNull();
    const late = rig(mission({ limitTicksLeft: 59 * 20 }));
    const seg = late.host.querySelector('.rl-strip__limit');
    expect(seg?.textContent?.trim()).toBe('Time left 0:59');
    expect(seg?.querySelector('b')?.className).toBe(textToneClass('warn'));
    const last = rig(mission({ limitTicksLeft: 20 * 20 }));
    expect(last.host.querySelector('.rl-strip__limit b')?.className).toBe(textToneClass('bad'));
  });

  // The strip's focus invariant (STRIP_FOCUS_KEYS in hud.ts): the 4 Hz rebuild restores focus
  // by a stable key, so a focusable segment with none loses focus to <body> within a second.
  // The limit segment is a read-only label and takes no focus at all.
  //
  // Falsified by hand: putting `tabindex="0"` back on the `.rl-strip__limit` span turns this red.
  it('keeps the time-limit segment out of the tab order, so no strip focusable lacks a focus key (GH-540)', () => {
    const r = rig(mission({ limitTicksLeft: 59 * 20 }));
    expect(r.host.querySelector('.rl-strip__limit')).not.toBeNull();
    expect(r.host.querySelector('.rl-strip__limit')?.hasAttribute('tabindex')).toBe(false);
    const keys = ['data-obj', 'data-tip', 'data-open-objectives'];
    for (const el of r.host.querySelectorAll<HTMLElement>('.rl-strip [tabindex]')) {
      expect(
        keys.some((k) => el.hasAttribute(k)),
        `${el.className} is focusable without a focus key`
      ).toBe(true);
    }
  });
});

// S-F F2 C3 (Review Focus 4): the world supply route shows while the logistics figure is
// hovered OR keyboard-focused, the two alike, and goes on mouseleave / blur. `main.ts` reads
// `logisticsHeld` every frame.
describe('top strip: the logistics figure held, for the world supply route (S-F F2 C3)', () => {
  const logi = (r: Rig): HTMLElement => r.host.querySelector<HTMLElement>('[data-tip="logistics"]')!;
  const m = () => mission({ logistics: 410, logisticsRate: 120 });

  it('is not held until the figure is hovered, and hover holds it', () => {
    const r = rig(m());
    expect(r.hud.logisticsHeld).toBe(false);
    logi(r).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(r.hud.logisticsHeld).toBe(true);
    // The pointer leaves the strip for the battlefield.
    logi(r).dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
    expect(r.hud.logisticsHeld).toBe(false);
    r.hud.destroy();
  });

  it('holds over a child of the figure (its glyph, its number), and lets go on another field', () => {
    const r = rig(mission({ logistics: 410, logisticsRate: 120, intel: 40 }));
    const b = logi(r).querySelector('b')!;
    b.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(r.hud.logisticsHeld).toBe(true);
    b.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: logi(r) }));
    expect(r.hud.logisticsHeld).toBe(true);
    const intel = r.host.querySelector<HTMLElement>('[data-tip="intel"]')!;
    logi(r).dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: intel }));
    intel.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(r.hud.logisticsHeld).toBe(false);
    r.hud.destroy();
  });

  it('keyboard focus holds it exactly as hover does, and blur lets go', () => {
    const r = rig(m());
    logi(r).focus();
    expect(document.activeElement).toBe(logi(r));
    expect(r.hud.logisticsHeld).toBe(true);
    logi(r).blur();
    expect(r.hud.logisticsHeld).toBe(false);
    r.hud.destroy();
  });

  it('focus and hover are separate: the pointer leaving does not drop a focused figure', () => {
    const r = rig(m());
    logi(r).focus();
    logi(r).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    logi(r).dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
    expect(r.hud.logisticsHeld).toBe(true);
    r.hud.destroy();
  });

  it('stays held across the 4 Hz rebuild that replaces the figure under a still pointer', () => {
    const mm = m();
    const r = rig(mm);
    logi(r).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    const before = logi(r);
    mm.logistics = 450;
    for (let i = 0; i < 5; i++) r.tick();
    expect(logi(r)).not.toBe(before);
    expect(r.hud.logisticsHeld).toBe(true);
    r.hud.destroy();
  });

  it('is not held when the strip carries no logistics figure at all', () => {
    const mm = m();
    const r = rig(mm);
    logi(r).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    mm.logistics = undefined;
    for (let i = 0; i < 5; i++) r.tick();
    expect(r.host.querySelector('[data-tip="logistics"]')).toBeNull();
    expect(r.hud.logisticsHeld).toBe(false);
    r.hud.destroy();
  });
});

describe('top strip: held-ground income (S-F F2, P2-8)', () => {
  const zone = (over: Partial<IncomeZoneView>): IncomeZoneView => ({
    id: 'hamlet', rect: [0, 0, 1, 1], ratePerMin: 20, paysPerMin: 20, state: 'held', cut: null,
    route: null, cutSpan: null, ...over,
  });
  const income = (over: Partial<IncomeView> = {}): IncomeView => ({
    base: 100, zones: 20, total: 120, halved: false, halvedBy: null, zoneViews: [zone({})], convoy: null, ...over,
  });
  const logi = (r: Rig): HTMLElement => r.host.querySelector<HTMLElement>('[data-tip="logistics"]')!;
  const tipOf = (r: Rig): string => {
    logi(r).dispatchEvent(new Event('mouseover', { bubbles: true }));
    return r.host.querySelector<HTMLElement>('.rl-tip')!.innerHTML;
  };

  it('with no income the strip span and the tip are byte-identical to the old output', () => {
    for (const inc of [undefined, null]) {
      const r = rig(mission({ logistics: 410, logisticsRate: 120, intel: 40, income: inc }));
      expect(logi(r).innerHTML).toBe(
        `<svg` + logi(r).innerHTML.slice(4, logi(r).innerHTML.indexOf('</svg>')) +
          `</svg> <b>410</b> <span class="rl-dim">logistics</span> <span class="rl-dim">+120/min</span>`
      );
      expect(tipOf(r)).toBe(t('hud.strip.logistics.tip', { rate: 120 }));
      closeTip();
    }
  });

  it('reads base + zones, and a fractional total keeps its .5', () => {
    const r = rig(mission({ logistics: 410, logisticsRate: 999, income: income({ total: 127.5 }) }));
    expect(r.strip()).toContain('410 logistics +127.5/min');
    expect(r.strip()).not.toContain('999');
    expect(logi(r).querySelector('.rl-warn')).toBeNull();
  });

  it('adds a .rl-warn half mark while anything is halved, and names the cause in the tip', () => {
    const r = rig(
      mission({
        logistics: 410,
        income: income({
          total: 60, halved: true, halvedBy: 'interdicted',
          zoneViews: [zone({ paysPerMin: 10, cut: 'vent' })],
        }),
      })
    );
    const mark = logi(r).querySelector('.rl-warn')!;
    expect(mark.textContent).toBe('½');
    expect(r.strip()).toContain('+60/min½');
    const tip = tipOf(r);
    expect(tip).toContain('Convoy 100/min');
    expect(tip).toContain('supply line cut: enemy on the road');
    expect(tip).toContain('Held ground +10/min');
    expect(tip).toContain('supply line cut: a tunnel vent beside the road');
  });

  it('says "pays nothing, enemy inside" for a contested zone and nothing for empty or enemy-held', () => {
    const r = rig(
      mission({
        logistics: 410,
        income: income({
          total: 100,
          zoneViews: [zone({ id: 'a', state: 'contested', paysPerMin: 0 }), zone({ id: 'b', state: 'unheld', paysPerMin: 0 })],
        }),
      })
    );
    const tip = tipOf(r);
    expect(tip).toContain('Contested ground: pays nothing, enemy inside');
    expect(tip).not.toContain('Held ground');
    expect(tip.match(/pays nothing/g)).toHaveLength(1);
  });

  // A dimetric projection, as the renderer draws the map: up the screen is north.
  // `pan`/`zoom` stand for the camera; the zone lines must not depend on them.
  const dimetric = (pan = { x: 0, y: 0 }, zoom = 1) => (x: number, y: number) => ({
    x: ((x - y) * 32) * zoom + pan.x,
    y: ((x + y) * 16) * zoom + pan.y,
  });
  const zoneLines = (zs: IncomeZoneView[], project: (x: number, y: number) => { x: number; y: number } = dimetric()): string[] => {
    const r = rig(mission({ logistics: 410, income: income({ zoneViews: zs }) }), { project });
    const d = new DOMParser().parseFromString(tipOf(r), 'text/html');
    closeTip();
    return [...d.querySelectorAll('.rl-tip__blurb')].map((e) => e.textContent ?? '').filter((x) => /Held ground|pays nothing/.test(x));
  };
  // The test sim is 8x8, so its centre is (4,4); (1,1) lies north of it on screen, (7,7) south.
  const north = (state: 'held' | 'contested'): IncomeZoneView =>
    zone({ id: 'hamlet', state, rect: [0, 0, 2, 2], paysPerMin: state === 'held' ? 20 : 0 });
  const south = (state: 'held' | 'contested'): IncomeZoneView =>
    zone({ id: 'staging', state, rect: [6, 6, 2, 2], paysPerMin: state === 'held' ? 20 : 0 });

  it('names each zone by where it lies on the map, so two contested or two held zones read apart', () => {
    for (const state of ['contested', 'held'] as const) {
      const out = zoneLines([north(state), south(state)]);
      expect(out).toHaveLength(2);
      expect(out[0]).not.toBe(out[1]);
      expect(out[0]).toContain(t('alert.place.n'));
      expect(out[1]).toContain(t('alert.place.s'));
      expect(out.join('')).not.toMatch(/hamlet|staging|in view/);
    }
  });

  it('keeps the phrase when the camera pans or zooms', () => {
    const base = zoneLines([north('held'), south('held')]);
    for (const [pan, zoom] of [[{ x: 900, y: -400 }, 1], [{ x: 0, y: 0 }, 2.5], [{ x: -300, y: 700 }, 0.35]] as const) {
      expect(zoneLines([north('held'), south('held')], dimetric(pan, zoom))).toEqual(base);
    }
  });

  it('reads "centre" for a zone beside the map centre', () => {
    const out = zoneLines([zone({ state: 'held', rect: [3, 3, 2, 2] })]);
    expect(out[0]).toContain(t('hud.strip.logistics.centre'));
  });

  it('numbers zones that share a place, in authored order', () => {
    const a = zone({ id: 'a', state: 'held', rect: [0, 0, 2, 2] });
    const b = zone({ id: 'b', state: 'contested', rect: [0, 0, 1, 1], paysPerMin: 0 });
    const out = zoneLines([a, b, south('held')]);
    expect(out).toHaveLength(3);
    expect(out[0]).toContain(`${t('alert.place.n')} 1`);
    expect(out[1]).toContain(`${t('alert.place.n')} 2`);
    expect(out[2]).not.toMatch(/south 1|south 2/);
    expect(new Set(out).size).toBe(3);
  });

  it('falls back to the line without a place when the HUD cannot place a zone', () => {
    const r = rig(mission({ logistics: 410, income: income({ zoneViews: [zone({ state: 'contested', paysPerMin: 0 })] }) }));
    const tip = tipOf(r);
    expect(tip).toContain('pays nothing');
    expect(tip).not.toContain('· ');
  });

  it('shows no unbracketed word under the pseudo-locale', () => {
    setCatalogue('pseudo', en, pseudo);
    try {
      const r = rig(
        mission({
          logistics: 410,
          income: income({
            halved: true, halvedBy: 'unreachable',
            zoneViews: [zone({ cut: 'vent' }), zone({ id: 'c', state: 'contested', paysPerMin: 0 })],
          }),
        })
      );
      const text = new DOMParser().parseFromString(tipOf(r), 'text/html').body.textContent ?? '';
      const lines = text.match(/⟦[^⟧]*⟧/g) ?? [];
      expect(lines).toHaveLength(6);
      expect(text.replace(/⟦[^⟧]*⟧/g, '')).toBe('');
      expect(text).not.toMatch(/\b(Convoy|Held ground|Contested ground|supply line|pays nothing)\b/);
    } finally {
      setCatalogue('en', en);
    }
  });
});

describe('top strip: the persistent controls', () => {
  it('keeps its listeners across the 4 Hz rebuild that replaces the mission fields', () => {
    // This is the whole reason the strip is built in three runs. One innerHTML
    // over the lot would drop these listeners four times a second, and the
    // symptom is a pause button that works only if you click it fast enough.
    let speed = 1;
    const r = rig(mission(), {
      getSpeed: () => speed,
      setSpeed: (s: number) => {
        speed = s;
      },
    });
    for (let i = 0; i < 20; i++) r.tick(); // four full rebuilds
    const chips = r.host.querySelectorAll<HTMLButtonElement>('.rl-strip__chip');
    chips[0].click(); // pause
    expect(speed).toBe(0);
    expect(chips[0].dataset.on).toBe('1');
    expect(chips[1].dataset.on).toBe('0');
    chips[2].click(); // 2x
    expect(speed).toBe(2);
    expect(chips[2].dataset.on).toBe('1');
  });

  it('mirrors mute in both directions — the chip and the key are one state', () => {
    let muted = false;
    const r = rig(mission(), {
      isMuted: () => muted,
      toggleMute: () => {
        muted = !muted;
      },
    });
    const chip = r.host.querySelectorAll<HTMLButtonElement>('.rl-strip__chip')[3];
    expect(chip.dataset.on).toBe('1');
    chip.click();
    expect(muted).toBe(true);
    expect(chip.dataset.on).toBe('0');
    muted = false; // as if the `m` key had been pressed
    r.hud.paintMute();
    expect(chip.dataset.on).toBe('1');
  });

  // Task 6: the pause menu calls `hud.paintSpeed()` directly (it is public
  // now) from `main.ts`'s own `pause`/`resume`, since at `paused` no tick
  // ever comes to repaint it otherwise -- the same reason a speed-chip click
  // already repaints itself inline, above.
  it('dims the speed cluster while paused, distinct from a deliberate 0x hold', () => {
    let paused = false;
    const r = rig(mission(), { getSpeed: () => 1, isPaused: () => paused });
    const cluster = r.host.querySelector<HTMLElement>('.rl-strip__chips')!;
    expect(cluster.dataset.paused).toBe('0');
    paused = true;
    r.hud.paintSpeed();
    expect(cluster.dataset.paused).toBe('1');
    paused = false;
    r.hud.paintSpeed();
    expect(cluster.dataset.paused).toBe('0');
  });

  it('offers to leave the mission at all times, mid-mission included -- confirmed, not a plain navigation', async () => {
    let left = false;
    const r = rig(mission(), { leave: () => { left = true; } });
    const btn = r.host.querySelector<HTMLButtonElement>('.rl-strip__link')!;
    expect(btn.tagName).toBe('BUTTON');
    expect(btn.textContent).toContain('leave');
    btn.click();
    // Confirmed first: clicking the strip control alone must not navigate.
    expect(left).toBe(false);
    const dialog = document.body.querySelector<HTMLElement>('.rl-confirm')!;
    expect(dialog).not.toBeNull();
    dialog.querySelector<HTMLButtonElement>('.rl-confirm__yes')!.click();
    await Promise.resolve();
    expect(left).toBe(true);
  });

  // N1b final fix wave (M-1): a room's exit is the battlefield's own (the
  // pause menu's confirmed Surrender), not the HUD's free-play leave.
  it('a room\'s exit runs the battlefield\'s own confirm, with its own tooltip, and never the HUD\'s leave confirm', () => {
    let runs = 0;
    let left = false;
    let tipNow = 'surrender the match';
    const r = rig(null, { leave: () => { left = true; }, freePlay: true, exit: { tip: () => tipNow, run: () => { runs++; } } });
    const btn = r.host.querySelector<HTMLButtonElement>('.rl-hud__leave')!;
    expect(btn.title).toBe('surrender the match');
    // L-3: the match ends under a HUD built mid-match -- the tooltip follows on the next hover or focus.
    tipNow = 'leave the match';
    btn.dispatchEvent(new Event('pointerenter'));
    expect(btn.title).toBe('leave the match');
    tipNow = 'surrender the match';
    btn.dispatchEvent(new Event('focus'));
    expect(btn.title).toBe('surrender the match');
    btn.click();
    expect(runs).toBe(1);
    expect(left).toBe(false);
    expect(document.body.querySelector('.rl-confirm')).toBeNull();
  });

  // K-13. Falsified: leaveCopy ignoring its argument -> the sandbox arm goes red.
  it('free play words its leave confirm for free play, with no campaign claim', () => {
    const r = rig(null, { leave: () => undefined, freePlay: true });
    const btn = r.host.querySelector<HTMLButtonElement>('.rl-hud__leave')!;
    expect(btn.title).toBe('leave free play');
    btn.click();
    const dialog = document.body.querySelector<HTMLElement>('.rl-confirm')!;
    expect(dialog.textContent).toContain('Leave free play?');
    expect(dialog.textContent).toContain('Nothing in your campaign changes.');
    expect(dialog.textContent).not.toContain('keeps everything');
    expect(dialog.textContent).not.toContain('Leave the mission?');
    dialog.querySelector<HTMLButtonElement>('.rl-confirm__no, .rl-confirm__cancel')?.click();
    document.body.querySelector('.rl-confirm')?.remove();
  });

  it('a mission keeps the attempt-is-lost wording', () => {
    const r = rig(mission(), { leave: () => undefined });
    r.host.querySelector<HTMLButtonElement>('.rl-hud__leave')!.click();
    const dialog = document.body.querySelector<HTMLElement>('.rl-confirm')!;
    expect(dialog.textContent).toContain('Leave the mission?');
    expect(dialog.textContent).toContain('The campaign keeps everything from before it.');
    document.body.querySelector('.rl-confirm')?.remove();
  });

  it('sits leftmost in the strip -- the one control here that ends the attempt, not one of the instruments', () => {
    const r = rig(mission());
    expect(r.host.querySelector('.rl-strip')!.firstElementChild?.classList.contains('rl-strip__link')).toBe(true);
  });
});

describe('commander', () => {
  it('stays hidden for a mission with no briefing', () => {
    // Two ways to have no briefing: never handed one, and handed an empty one.
    // A mission whose `briefing` is absent takes the first path and every
    // sandbox takes the second, so both have to leave the portrait off screen
    // rather than parking an empty frame over the map corner.
    const r = rig(mission());
    const cmd = r.host.querySelector<HTMLElement>('.rl-cmd')!;
    expect(cmd.style.display).toBe('none');
    r.hud.brief([]);
    expect(cmd.style.display).toBe('none');
    expect(cmd.dataset.open).toBe('0');
  });

  it('opens on the first beat and pages without wrapping', () => {
    const r = rig(mission());
    r.hud.brief(['One.', 'Two.', 'Three.']);
    const cmd = r.host.querySelector<HTMLElement>('.rl-cmd')!;
    const who = (): string => r.host.querySelector('.rl-cmd__who')!.textContent!;
    const buttons = r.host.querySelectorAll<HTMLButtonElement>('.rl-cmd__page button');
    expect(cmd.style.display).toBe('');
    expect(cmd.dataset.open).toBe('1');
    expect(who()).toContain('1 / 3');
    expect(buttons[0].disabled).toBe(true);

    buttons[1].click();
    buttons[1].click();
    expect(who()).toContain('3 / 3');
    expect(buttons[1].disabled).toBe(true);
    buttons[1].click();
    expect(who()).toContain('3 / 3'); // clamped, not wrapped back to beat 1
  });

  it('folds to the portrait and reopens from it', () => {
    const r = rig(mission());
    r.hud.brief(['One.', 'Two.']);
    const cmd = r.host.querySelector<HTMLElement>('.rl-cmd')!;
    cmd.dataset.open = '0'; // as the dwell timer leaves it
    r.host.querySelector<HTMLElement>('.rl-cmd__face')!.click();
    expect(cmd.dataset.open).toBe('1');
  });

  it('a say line forces the bar visible and shows the speaker plate, even with no briefing at all', () => {
    const r = rig(mission()); // no brief() call -- no authored briefing
    const cmd = r.host.querySelector<HTMLElement>('.rl-cmd')!;
    expect(cmd.style.display).toBe('none');

    r.hud.say('idit', 'Contact on the west ridge.');

    expect(cmd.style.display).toBe('');
    expect(cmd.dataset.open).toBe('1');
    expect(r.host.querySelector('.rl-cmd__who')!.textContent).toBe('Zohar');
    expect(cmd.textContent).toContain('Contact on the west ridge.');
  });

  it('shows Shai and Idit by their own plates, and never looks a name up for the enemy', () => {
    // A bar each: one bar would keep the first line for its reading time (GH-3061).
    const who = (speaker: string): string => {
      const r = rig(mission());
      r.hud.say(speaker, 'We see you.');
      return r.host.querySelector('.rl-cmd__who')!.textContent!;
    };
    expect(who('shai')).toBe('Hammai');
    expect(who('net')).toBe('NET');
    expect(who('enemy')).toBe('ENEMY');
  });

  it('stays ENEMY -- never the villain\'s name -- even once a face is resolved for him (storyline.md G18)', () => {
    const r = rig(mission(), { commander: TEST_COMMANDER_WITH_ENEMY });
    r.hud.say('enemy', 'We see you.');
    expect(r.host.querySelector('.rl-cmd__who')!.textContent).toBe('ENEMY');
  });

  it('the pager keeps stepping the underlying beat regardless of a say overlay, and paging dismisses it', () => {
    const r = rig(mission());
    r.hud.brief(['One.', 'Two.']);
    const cmd = r.host.querySelector<HTMLElement>('.rl-cmd')!;
    const who = (): string => r.host.querySelector('.rl-cmd__who')!.textContent!;
    const buttons = r.host.querySelectorAll<HTMLButtonElement>('.rl-cmd__page button');

    buttons[1].click(); // beat 2 / 2, the last one
    expect(who()).toContain('2 / 2');

    r.hud.say('net', 'Reinforcements are twelve minutes out.');
    expect(who()).toBe('NET');
    expect(cmd.dataset.open).toBe('1');
    // The paging buttons still reflect the BEAT position underneath the
    // overlay, not the say -- "keep the beat paging working" means this
    // never has to reason about which of the two is currently showing.
    expect(buttons[1].disabled).toBe(true); // already the last beat
    expect(buttons[0].disabled).toBe(false);

    buttons[0].click(); // pages away from the say, back to beat 1 / 2
    expect(who()).toContain('1 / 2');
  });
});

describe('commander portrait', () => {
  const face = (host: HTMLElement): HTMLImageElement =>
    host.querySelector<HTMLImageElement>('.rl-cmd__face-img')!;

  it('shows the hatch -- the image stays hidden -- when nobody on the roster has a portrait', () => {
    const r = rig(mission(), { commander: TEST_COMMANDER });
    r.hud.brief(['One.']);
    expect(face(r.host).hidden).toBe(true);
  });

  it("shows Shai's portrait while the bar is delivering his own beats", () => {
    const r = rig(mission(), { commander: TEST_COMMANDER_WITH_PORTRAITS });
    r.hud.brief(['One.', 'Two.']);
    const img = face(r.host);
    expect(img.hidden).toBe(false);
    expect(img.src).toContain('shai_hammai.png');
  });

  it("a say line from Idit swaps the face to hers, and paging back to a beat swaps it back to Shai's", () => {
    const r = rig(mission(), { commander: TEST_COMMANDER_WITH_PORTRAITS });
    r.hud.brief(['One.', 'Two.']);
    expect(face(r.host).src).toContain('shai_hammai.png');

    r.hud.say('idit', 'Contact on the west ridge.');
    expect(face(r.host).src).toContain('idit_zohar.png');

    // pageCommander's own doc comment: paging clears the say overlay, which
    // is how one is dismissed by hand -- the very next render should show
    // the beat paging landed on, face included.
    const buttons = r.host.querySelectorAll<HTMLButtonElement>('.rl-cmd__page button');
    buttons[1].click();
    expect(face(r.host).src).toContain('shai_hammai.png');
  });

  it('falls to the hatch for enemy, who is not a person on the roster', () => {
    const r = rig(mission(), { commander: TEST_COMMANDER_WITH_PORTRAITS });
    r.hud.say('enemy', 'We see you.');
    expect(face(r.host).hidden).toBe(true);
    expect(r.host.querySelector('.rl-cmd__face')!.classList.contains('rl-cmd__face--net')).toBe(
      false
    );
  });

  it('paints the brigade mark for net -- not the hatch, no <img> -- and restores Shai\'s portrait on his next beat', () => {
    const r = rig(mission(), { commander: TEST_COMMANDER_WITH_PORTRAITS });
    r.hud.brief(['One.', 'Two.']);
    expect(face(r.host).src).toContain('shai_hammai.png');

    r.hud.say('net', 'Reinforcements are twelve minutes out.');
    const frame = r.host.querySelector('.rl-cmd__face')!;
    expect(frame.classList.contains('rl-cmd__face--net')).toBe(true);
    expect(face(r.host).hidden).toBe(true);
    expect(face(r.host).hasAttribute('src')).toBe(false);
    expect(frame.querySelector('.rl-cmd__face-mark svg')).not.toBeNull();

    // Paging clears the say overlay the same way it does for Idit/enemy.
    const buttons = r.host.querySelectorAll<HTMLButtonElement>('.rl-cmd__page button');
    buttons[1].click();
    expect(r.host.querySelector('.rl-cmd__face')!.classList.contains('rl-cmd__face--net')).toBe(
      false
    );
    expect(face(r.host).src).toContain('shai_hammai.png');
  });

  it("an enemy say paints the front's villain face (G18), and Shai's next beat restores his own", () => {
    const r = rig(mission(), { commander: TEST_COMMANDER_WITH_ENEMY });
    r.hud.brief(['One.', 'Two.']);
    expect(face(r.host).src).toContain('shai_hammai.png');

    r.hud.say('enemy', 'We see you.');
    expect(face(r.host).hidden).toBe(false);
    expect(face(r.host).src).toContain('nadir_sahim.png');
    // The plate beside that face stays unnamed regardless of the resolved
    // portrait -- covered on its own in the `commander` describe above.
    expect(r.host.querySelector('.rl-cmd__who')!.textContent).toBe('ENEMY');

    // Paging clears the say overlay the same way it does for Idit above.
    const buttons = r.host.querySelectorAll<HTMLButtonElement>('.rl-cmd__page button');
    buttons[1].click();
    expect(face(r.host).src).toContain('shai_hammai.png');
  });

  it('falls back to the hatch when a resolved URL fails to load, rather than a broken-image glyph', () => {
    const r = rig(mission(), { commander: TEST_COMMANDER_WITH_PORTRAITS });
    r.hud.brief(['One.']);
    const img = face(r.host);
    expect(img.hidden).toBe(false);

    img.dispatchEvent(new Event('error'));
    expect(img.hidden).toBe(true);
    expect(img.getAttribute('src')).toBeNull();
  });
});

describe('bottom-centre controls hint', () => {
  // Task 9: the line used to hide the instant anything was selected -- the
  // opposite of what a new player needs. `renderHint` no longer hides it for
  // any reason; a HUD with no `hint` dep wired (every other rig in this file)
  // falls back to the plain controls line, unconditionally, which is "today's
  // behaviour" for a dep every OTHER test here still omits.
  it('shows the plain controls line, with or without a selection, when no hint dep is wired', () => {
    let sel: number[] = [];
    const r = rig(mission(), { getSelection: () => sel });
    const hint = r.host.querySelector<HTMLElement>('.rl-hint')!;
    expect(hint.style.display).toBe('');
    expect(hint.className).toContain('rl-plate');
    expect(hint.textContent).toContain('click/drag select');
    sel = [0];
    for (let i = 0; i < 5; i++) r.tick(); // the rebuild is 4 Hz, not every tick
    // The inversion this task exists for: still on screen, still saying
    // something, with a selection.
    expect(hint.style.display).toBe('');
    expect(hint.textContent).toContain('click/drag select');
  });

  it('prints whatever the hint dep returns, selection or not', () => {
    const r = rig(mission(), { getSelection: () => [0], hint: () => ({ key: 'hud.hint.selected' }) });
    const hint = r.host.querySelector<HTMLElement>('.rl-hint')!;
    expect(hint.style.display).toBe('');
    expect(hint.textContent).toContain('order row above');
  });

  // GH-920: the hint is ellipsised at narrow widths, so its title carries the whole line.
  it('titles the hint with its full text, and clears it when there is no line', () => {
    const plain = rig(mission(), { getSelection: () => [] }).host.querySelector<HTMLElement>('.rl-hint')!;
    expect(plain.title).toContain('click/drag select');
    const fed = rig(mission(), { getSelection: () => [0], hint: () => ({ key: 'hud.hint.selected' }) }).host.querySelector<HTMLElement>('.rl-hint')!;
    expect(fed.title).toContain('order row above');
    const none = rig(mission(), { getSelection: () => [0], hint: () => null }).host.querySelector<HTMLElement>('.rl-hint')!;
    expect(none.title).toBe('');
  });

  // WP-P5 (PA-16): `hintFor` answers null once the order-row line has
  // retired, and an empty plate over the battlefield is still a plate.
  it('draws no line at all when the hint dep answers null', () => {
    const r = rig(mission(), { getSelection: () => [0], hint: () => null });
    const hint = r.host.querySelector<HTMLElement>('.rl-hint')!;
    expect(hint.style.display).toBe('none');
    expect(hint.textContent).toBe('');
  });

  // hint-model.test.ts pins the priority order itself; this is the one thing
  // only the DOM join can prove -- `hintFor` never sees a keybinding, so the
  // dock hint's key name has to be merged in here, from `keyFor`, the same
  // way the order row's own key caps are.
  it('names the CURRENT key for the dock hint, through keyFor -- never a literal letter', () => {
    const r = rig(mission(), {
      hint: () => ({ key: 'hud.hint.dock' }),
      keyFor: (action) => (action === 'production' ? 'J' : action),
    });
    const hint = r.host.querySelector<HTMLElement>('.rl-hint')!;
    expect(hint.textContent).toBe('press J to open the reinforcements dock and call in support');
  });

  it('falls back to the raw action id for the dock hint when keyFor is absent', () => {
    const r = rig(mission(), { hint: () => ({ key: 'hud.hint.dock' }) });
    const hint = r.host.querySelector<HTMLElement>('.rl-hint')!;
    expect(hint.textContent).toContain('press production to open');
  });

  it('merges live key caps into a first-use line from its `keys` map', () => {
    const r = rig(mission(), {
      hint: () => ({ key: 'hud.hint.first.mount_up', keys: { load: 'load', unload: 'unload' } }),
      keyFor: (action) => (action === 'load' ? 'K' : action === 'unload' ? 'L' : action),
    });
    const hint = r.host.querySelector<HTMLElement>('.rl-hint')!;
    expect(hint.textContent).toBe('K loads the selected infantry into a carrier, L dismounts them');
  });

  it('the hint is the last thing in the bottom stack, in the row of the card or chips', () => {
    const r = rig(mission());
    const sel = r.host.querySelector<HTMLElement>('.rl-sel')!;
    const row = sel.lastElementChild!;
    expect(row.className).toBe('rl-sel__cards');
    expect([...row.children].map((c) => c.classList[0])).toEqual(['rl-cluster', 'rl-hint']);
  });
});

describe('projected fire: taught once, after it has actually shown', () => {
  /** A rig with a knob for whether the panel is visible this tick, and a
   *  count of how many times `onProjectedFireShown` fired -- `contentTick`
   *  drives `onTick` five times, since `renderFire` only actually runs on
   *  every FIFTH call (the 4Hz throttle `onTick`'s own comment explains),
   *  so "three consecutive HUD ticks" means three consecutive CONTENT
   *  ticks, not three raw `onTick` calls. */
  function fireRig(): { setVisible: (v: boolean) => void; shownCount: () => number; contentTick: () => void } {
    let visible = false;
    let shownCount = 0;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const { sim, ids } = makeSim();
    const hud = new Hud(host, {
      sim,
      getSelection: () => (visible ? [ids[0]] : []),
      getMission: () => null,
      hoverStructure: () => -1,
      hoverEntity: () => (visible ? ids[1] : -1),
      gameVersion: '0.1',
      commander: TEST_COMMANDER,
      onProjectedFireShown: () => {
        shownCount++;
      },
    });
    const contentTick = (): void => {
      for (let i = 0; i < 5; i++) hud.onTick();
    };
    return { setVisible: (v) => (visible = v), shownCount: () => shownCount, contentTick };
  }

  it('is not learned from a two-tick glimpse, only from a three-tick hold, and re-learnable after a gap', () => {
    const r = fireRig();
    r.setVisible(true);
    r.contentTick(); // streak 1
    r.contentTick(); // streak 2
    expect(r.shownCount()).toBe(0);
    r.contentTick(); // streak 3 -- the streak this task exists to teach from
    expect(r.shownCount()).toBe(1);
    r.contentTick(); // streak 4 -- once per streak, not once per tick after
    expect(r.shownCount()).toBe(1);

    r.setVisible(false);
    r.contentTick(); // hidden: the streak resets to 0
    expect(r.shownCount()).toBe(1);

    r.setVisible(true);
    r.contentTick(); // streak 1
    r.contentTick(); // streak 2
    expect(r.shownCount()).toBe(1);
    r.contentTick(); // streak 3 again -- a second, independent streak
    expect(r.shownCount()).toBe(2);
  });

  it('never calls the dep at all when it is absent -- a HUD built without it behaves as before', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const { sim, ids } = makeSim();
    const hud = new Hud(host, {
      sim,
      getSelection: () => [ids[0]],
      getMission: () => null,
      hoverStructure: () => -1,
      hoverEntity: () => ids[1],
      gameVersion: '0.1',
      commander: TEST_COMMANDER,
    });
    // No onProjectedFireShown -- five full content ticks, well past the
    // streak, must not throw on the missing optional dep.
    expect(() => {
      for (let i = 0; i < 25; i++) hud.onTick();
    }).not.toThrow();
  });
});

describe('event feed', () => {
  it('keeps four lines, newest first, and carries the tone as a class', () => {
    const r = rig(mission());
    for (const [text, tone] of [
      ['one', 'good'],
      ['two', 'bad'],
      ['three', 'warn'],
      ['four', 'info'],
      ['five', 'live'],
    ] as const) {
      r.hud.note(text, tone);
    }
    const feed = r.host.querySelector<HTMLElement>('.rl-feed')!;
    expect(feed.childElementCount).toBe(4);
    expect(feed.firstElementChild!.textContent).toBe('five');
    expect(feed.firstElementChild!.className).toContain('rl-live');
    expect([...feed.children].map((c) => c.textContent)).not.toContain('one');
  });

  // WP-P5 (PA-06): play-22 was four identical "under fire" lines filling the
  // four-line feed. The same line again is the same line, with a count.
  it('merges a repeated line into one, with a count, back at the top', () => {
    const r = rig(mission());
    for (let i = 0; i < 4; i++) r.hud.note('<b>under fire</b> — Rifle Squad · in view', 'warn', { tier: 'minor' });
    r.hud.note('<b>lost</b> — Lavi · east', 'bad', { tier: 'major' });
    r.hud.note('<b>under fire</b> — Rifle Squad · in view', 'warn', { tier: 'minor' });
    const feed = r.host.querySelector<HTMLElement>('.rl-feed')!;
    expect([...feed.children].map((c) => c.textContent)).toEqual([
      'under fire — Rifle Squad · in view×5',
      'lost — Lavi · east',
    ]);
    expect(feed.querySelector('.rl-notice__count')?.textContent).toBe('×5');
  });

  it('takes back a tiered line by its words, tone and tier, and only that one', () => {
    const r = rig(mission());
    r.hud.note('<b>taken</b> (2)', 'bad', { tier: 'important' });
    r.hud.note('<b>taken</b> (2)', 'bad');
    const live = (): string[] => [...r.host.querySelectorAll('.rl-feed .rl-notice:not(.rl-leave)')].map((n) => n.textContent ?? '');
    expect(live()).toEqual(['taken (2)', 'taken (2)']);
    r.hud.retireNote('<b>taken</b> (2)', 'bad', { tier: 'important' });
    expect(live()).toEqual(['taken (2)']);
    expect(r.host.querySelector('.rl-feed .rl-notice:not(.rl-leave)')!.getAttribute('data-tier')).toBeNull();
    // Faded by default (it lingers for its fade); `fade: false` takes it out of the feed at once.
    expect(r.host.querySelector('.rl-feed')!.childElementCount).toBe(2);
    r.hud.retireNote('<b>taken</b> (2)', 'bad', { fade: false });
    expect(r.host.querySelector('.rl-feed')!.childElementCount).toBe(1);
  });

  // Civilian drama E4 (GH-1438): a crowd of 100 coming in at three a second
  // through a four-line feed, with a trigger label every ten seconds. The
  // arrivals hold ONE row, whose count is everyone so far; the labels keep
  // their slots.
  it('E4: a hundred arrivals hold one feed row that counts them all', () => {
    const r = rig(mission());
    const events: Parameters<typeof coalesceCivilianEvents>[0][number][] = [];
    for (let i = 0; i < 100; i++) {
      const tick = Math.floor((i * 20) / 3);
      if (i > 0 && i % 30 === 0) events.push({ kind: 'trigger', tick, id: `label_${i / 30}` });
      events.push({ kind: 'evacuated', tick, entity: 500 + i });
    }
    const entries = coalesceCivilianEvents(events, 20, (e) => (e.kind === 'trigger' ? e.id : null));
    for (const entry of entries) {
      if ('civilian' in entry) writeCivilianLines(r.hud, [entry.civilian]);
      else r.hud.note(entry.line, 'warn', { tier: 'important' });
    }
    const live = [...r.host.querySelectorAll('.rl-feed .rl-notice:not(.rl-leave)')].map((n) => n.textContent ?? '');
    expect(live).toEqual(['clear (100)', 'label_3', 'label_2', 'label_1']);
    const lines = entries.filter((e): e is { civilian: CivilianLine } => 'civilian' in e);
    expect(lines.reduce((n, e) => n + e.civilian.n, 0)).toBe(100);
  });

  it('does not merge a line that differs in words, tone or tier', () => {
    const r = rig(mission());
    r.hud.note('under fire — Rifle Squad · in view', 'warn', { tier: 'minor' });
    r.hud.note('under fire — Rifle Squad · north', 'warn', { tier: 'minor' });
    r.hud.note('under fire — Rifle Squad · in view', 'bad', { tier: 'minor' });
    r.hud.note('under fire — Rifle Squad · in view', 'warn', { tier: 'major' });
    expect(r.host.querySelector('.rl-feed')!.childElementCount).toBe(4);
    expect(r.host.querySelector('.rl-notice__count')).toBeNull();
  });

  it('marks each line with its tier, and leaves an untiered line plain', () => {
    const r = rig(mission());
    r.hud.note('a', 'live');
    r.hud.note('b', 'bad', { tier: 'major' });
    const [major, plain] = [...r.host.querySelector('.rl-feed')!.children] as HTMLElement[];
    expect(major.dataset.tier).toBe('major');
    expect(plain.dataset.tier).toBeUndefined();
  });

  it('carries no panel chrome — it is type on the map', () => {
    const r = rig(mission());
    r.hud.note('contact', 'bad');
    const line = r.host.querySelector('.rl-feed')!.firstElementChild!;
    expect(line.className).toContain('rl-plate');
    expect(line.className).not.toContain('rl-panel');
  });

  it('gives a bad-tone notice the readable red -- it sits on the same rl-plate the fill-only red measures 4.01:1 on', () => {
    const r = rig(mission());
    r.hud.note('contact', 'bad');
    const line = r.host.querySelector('.rl-feed')!.firstElementChild!;
    const classes = line.className.split(/\s+/);
    expect(classes).toContain('rl-bad-text');
    expect(classes).not.toContain('rl-bad');
  });

  it('stands the feed on its own, out of the bottom stack (GH-3347)', () => {
    const r = rig(mission());
    const feed = r.host.querySelector('.rl-feed');
    expect(feed?.parentElement).toBe(r.host);
    expect(r.host.querySelector('.rl-sel .rl-feed')).toBeNull();
  });

  it('a notice stays visible with nothing selected', () => {
    // review finding (task-5 fix round 1): .rl-sel used to be hidden
    // wholesale whenever nothing was selected -- the default state, and true
    // for most of a mission -- which took the feed down with it. .rl-sel
    // itself must never be display:none; only the order row and the card
    // hide.
    const r = rig(mission()); // default getSelection: () => []
    r.hud.note('contact', 'live');
    r.tick();
    expect(r.host.querySelector<HTMLElement>('.rl-sel')!.style.display).not.toBe('none');
    expect(r.host.querySelector<HTMLElement>('.rl-feed')!.style.display).not.toBe('none');
    const notice = r.host.querySelector('.rl-feed .rl-notice');
    expect(notice).not.toBeNull();
    expect(notice?.textContent).toBe('contact');
  });
});

// ======================================================================
// The selection cluster (GH-153 slice 2)
//
// selection-model.test.ts proves the rules; this proves the JOIN — that the
// rules reach the DOM, that a button's click goes to the same function the
// hotkey calls, and that Tab moves something a player can see.
// ======================================================================

/** The spec's own state 2a: two rifle squads, one AT team, one Namer. */
function makeForce(): { sim: Sim; squads: number[]; at: number; namer: number } {
  const sim = new Sim({ seed: 1, width: 16, height: 16, capacity: 16 });
  const inf = sim.addUnitType(units.inf_squad as unknown as UnitTypeJson);
  const atT = sim.addUnitType(units.at_team as unknown as UnitTypeJson);
  const ifv = sim.addUnitType(units.ifv_namer as unknown as UnitTypeJson);
  const squads = [
    sim.spawn(inf, 0, fx.from(1), fx.from(1)),
    sim.spawn(inf, 0, fx.from(2), fx.from(1)),
  ];
  const at = sim.spawn(atT, 0, fx.from(3), fx.from(1));
  const namer = sim.spawn(ifv, 0, fx.from(4), fx.from(1));
  return { sim, squads, at, namer };
}

interface ClusterRig {
  hud: Hud;
  host: HTMLElement;
  sim: Sim;
  tick: () => void;
  chips: () => HTMLElement[];
  order: (id: string) => HTMLButtonElement | null;
  calls: string[];
  selected: number[][];
  queued: number;
}

function clusterRig(
  sel: () => number[],
  over: Partial<HudDeps> = {},
  world = makeForce()
): ClusterRig {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const calls: string[] = [];
  const selected: number[][] = [];
  const rigOut = { queued: 0 };
  const realQueue = world.sim.queueCommand.bind(world.sim);
  world.sim.queueCommand = (cmd) => {
    rigOut.queued++;
    realQueue(cmd);
  };
  const hud = new Hud(host, {
    sim: world.sim,
    getSelection: sel,
    getMission: () => null,
    hoverStructure: () => -1,
    hoverEntity: () => -1,
    gameVersion: '0.1',
    commander: TEST_COMMANDER,
    orders: {
      attackMove: () => calls.push('attackMove'),
      move: () => calls.push('move'),
      patrol: () => calls.push('patrol'),
      halt: () => calls.push('halt'),
      smoke: () => calls.push('smoke'),
      load: () => calls.push('load'),
      unload: () => calls.push('unload'),
    },
    portrait: (id) => (id === 'civilians' ? null : `/sprites/${id}/idle_f03_000.png`),
    setSelection: (ids) => selected.push(ids),
    ...over,
  });
  const tick = (): void => hud.onTick();
  tick();
  return {
    hud,
    host,
    sim: world.sim,
    tick,
    chips: () => [...host.querySelectorAll<HTMLElement>('.rl-chip')],
    order: (id) => host.querySelector<HTMLButtonElement>(`[data-order="${id}"]`),
    calls,
    selected,
    get queued() {
      return rigOut.queued;
    },
  };
}

describe('multi-select chips', () => {
  // GH-3387: at the larger text sizes the row scrolls sideways. jsdom lays nothing out, so its widths are given.
  it('takes the wheel sideways and brings a card picked by key into view', () => {
    const world = makeForce();
    const r = clusterRig(() => [...world.squads, world.at, world.namer], {}, world);
    const row = r.host.querySelector<HTMLElement>('.rl-cluster')!;
    Object.defineProperty(row, 'scrollWidth', { value: 900 });
    Object.defineProperty(row, 'clientWidth', { value: 100 });
    row.getBoundingClientRect = () => ({ left: 0, right: 100 }) as DOMRect;
    r.chips().forEach((chip, i) => {
      chip.getBoundingClientRect = () => ({ left: i * 80, right: i * 80 + 60 }) as DOMRect;
    });
    expect(r.hud.cycleChipFocus()).toBe(true);
    expect(row.scrollLeft).toBe(40);
    row.dispatchEvent(new WheelEvent('wheel', { deltaY: 50, cancelable: true }));
    expect(row.scrollLeft).toBe(90);
    r.hud.destroy();
    row.dispatchEvent(new WheelEvent('wheel', { deltaY: 50, cancelable: true }));
    expect(row.scrollLeft).toBe(90);
  });

  it('starts a new selection’s row at its left end, and leaves it where it was when a unit dies', () => {
    const world = makeForce();
    let list = [...world.squads, world.at];
    const r = clusterRig(() => list, {}, world);
    const row = r.host.querySelector<HTMLElement>('.rl-cluster')!;
    // The card redraws on every fifth tick.
    const redraw = (): void => {
      for (let i = 0; i < 5; i++) r.tick();
    };
    const scrolledThen = (change: () => void): number => {
      row.scrollLeft = 30;
      change();
      redraw();
      return row.scrollLeft;
    };
    expect(scrolledThen(() => {})).toBe(30);
    expect(scrolledThen(() => (world.sim.state.alive[world.at] = 0))).toBe(30);
    // One more unit: a new selection.
    expect(scrolledThen(() => (list = [...world.squads, world.namer]))).toBe(0);
    // A living unit let go: a new selection too.
    expect(scrolledThen(() => (list = [...world.squads]))).toBe(0);
    // Nothing selected, then the same units again.
    list = [];
    redraw();
    expect(scrolledThen(() => (list = [...world.squads]))).toBe(0);
    r.hud.destroy();
  });

  it('draws one chip per unit type, with the count and the name', () => {
    const world = makeForce();
    const r = clusterRig(() => [...world.squads, world.at, world.namer], {}, world);
    const chips = r.chips();
    expect(chips.map((c) => c.dataset.type)).toEqual(['inf_squad', 'at_team', 'ifv_namer']);
    expect(chips[0].textContent).toContain('Rifle Squad');
    expect(chips[0].textContent).toContain('×2');
    expect(chips[1].textContent).toContain('×1');
  });

  it('reports the sub-group’s health, not its first member’s', () => {
    const world = makeForce();
    const r = clusterRig(() => world.squads, {}, world);
    // Halve one of the two squads: the group is at 75%, the first member 100%.
    world.sim.state.hp[world.squads[1]] = world.sim.state.hp[world.squads[1]] / 2;
    for (let i = 0; i < 5; i++) r.tick();
    const fill = r.chips()[0].querySelector<HTMLElement>('.rl-track > i')!;
    expect(fill.style.width).toBe('75%');
    expect(fill.className).toBe('rl-fill-good');
  });

  it('gives a BROKEN chip status the readable red -- this chip sits on the same rl-plate background as the notice/strip', () => {
    const world = makeForce();
    const r = clusterRig(() => world.squads, {}, world);
    world.sim.state.routed[world.squads[0]] = 1;
    for (let i = 0; i < 5; i++) r.tick();
    const status = r.chips()[0].querySelector<HTMLElement>('.rl-chip__status')!;
    expect(status.textContent).toContain('BROKEN');
    const classes = status.className.split(/\s+/);
    expect(classes).toContain('rl-bad-text');
    expect(classes).not.toContain('rl-bad');
  });

  it('frames one chip and moves the frame on Tab, wrapping', () => {
    const world = makeForce();
    const r = clusterRig(() => [...world.squads, world.at, world.namer], {}, world);
    const focused = (): number => r.chips().findIndex((c) => c.dataset.focus === '1');
    expect(focused()).toBe(0);
    expect(r.hud.cycleChipFocus()).toBe(true);
    expect(focused()).toBe(1);
    r.hud.cycleChipFocus();
    r.hud.cycleChipFocus();
    expect(focused()).toBe(0);
  });

  it('refuses to swallow Tab when there is nothing to cycle', () => {
    // main.ts only calls preventDefault when this returns true, so a false
    // here is what leaves the browser's own focus traversal alone.
    const world = makeForce();
    const r = clusterRig(() => [world.namer], {}, world);
    expect(r.hud.cycleChipFocus()).toBe(false);
  });

  // S3e (Q7): an APP-6 mark at 8 px is a smudge -- the chip badge is 10 now,
  // the same as the card's.
  it('badges a chip with the drawn role mark at 10 px, never below', () => {
    const world = makeForce();
    const r = clusterRig(() => world.squads, {}, world);
    const badge = r.host.querySelector('.rl-chip__name svg.rl-badge');
    expect(badge?.getAttribute('data-symbol')).toBe('soft');
    expect(Number(badge?.getAttribute('width'))).toBeGreaterThanOrEqual(10);
  });

  it('puts the name in its own element so a long one can wrap without cutting', () => {
    // A 150px chip is narrower than several shipped unit names. Task 7 widened
    // `--chip-w` and let this span wrap instead of ellipsising (theme.css's
    // own `.rl-chip__name > span`, pinned below), but the name still has to
    // be an element of its own for either rule to have anything to act on —
    // `text-overflow`/wrapping does nothing to a flex CONTAINER's own text.
    const world = makeForce();
    const r = clusterRig(() => [...world.squads, world.at], {}, world);
    const name = r.chips()[0].querySelector('.rl-chip__name')!;
    const inner = name.querySelector('span:not(.rl-badge)');
    expect(inner).not.toBeNull();
    expect(inner!.textContent).toBe('Rifle Squad');
  });

  it('narrows the selection to a sub-group when its chip is clicked', () => {
    const world = makeForce();
    const r = clusterRig(() => [...world.squads, world.at, world.namer], {}, world);
    r.chips()[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(r.selected).toEqual([world.squads]);
  });

  it('drops a unit that has died rather than reporting a corpse', () => {
    const world = makeForce();
    const r = clusterRig(() => [...world.squads, world.at], {}, world);
    world.sim.state.alive[world.at] = 0;
    for (let i = 0; i < 5; i++) r.tick();
    expect(r.chips().map((c) => c.dataset.type)).toEqual(['inf_squad']);
  });

  // Task 7: `title` used to carry the name; it is a bound tip now, delegated
  // on `this.cluster` (`bindDelegatedTip`) since the chip row is innerHTML'd
  // at 4 Hz the same way the strip is. `mouseover` (not `mouseenter`, which
  // does not bubble) dispatched on a descendant proves the delegation, not
  // merely a listener on the chip itself.
  it('names the unit and its count in a real tooltip, not a bare title', () => {
    const world = makeForce();
    const r = clusterRig(() => [...world.squads, world.at, world.namer], {}, world);
    const chip = r.chips()[0];
    expect(chip.hasAttribute('title')).toBe(false);
    chip.querySelector('.rl-chip__name > span')!.dispatchEvent(new Event('mouseover', { bubbles: true }));
    const tip = r.host.querySelector<HTMLElement>('.rl-tip')!;
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toContain('Rifle Squad');
    expect(tip.textContent).toContain('×2');
  });

  // Fix round 1, I1: `renderChips` replaces every `.rl-chip` wholesale each
  // 4 Hz repaint, with no event of its own -- a tip shown for the OLD chip
  // used to freeze at the count it read on hover, however long the mouse
  // sat still, and however many of the group then died.
  it('keeps a shown chip tooltip live across the 4 Hz rebuild instead of freezing it', () => {
    const world = makeForce();
    // Three selected (two rifle squads, one AT team) so the group still has
    // more than one member once the first drops -- otherwise `renderCard`
    // takes the single-unit CARD path instead, which is a different bug.
    const r = clusterRig(() => [...world.squads, world.at], {}, world);
    const tipText = (): string => r.host.querySelector<HTMLElement>('.rl-tip')!.textContent!;
    r.chips()[0]
      .querySelector('.rl-chip__name > span')!
      .dispatchEvent(new Event('mouseover', { bubbles: true }));
    expect(tipText()).toContain('×2');

    // One squad falls: the group's count drops to one, the chip row
    // rebuilds at 4 Hz with a brand-new node for the same type, and no new
    // mouse event fires.
    world.sim.state.alive[world.squads[1]] = 0;
    for (let i = 0; i < 5; i++) r.tick();
    expect(tipText()).toContain('×1');
    expect(r.host.querySelector<HTMLElement>('.rl-tip')?.hidden).toBe(false);
  });
});

describe('the single-unit card', () => {
  // VR-03 (lead, 8 Oct): `--bad` is the ENEMY red. The player's own unit
  // reads its low health in the warn ink -- track and word alike -- and a
  // hostile keeps the red.
  it("VR-03: the player's own unit at a tenth of its health reads warn, never the enemy red", () => {
    const world = makeForce();
    world.sim.state.hp[world.namer] = world.sim.state.hp[world.namer] / 10;
    const r = clusterRig(() => [world.namer], {}, world);
    const card = r.host.querySelector<HTMLElement>('.rl-card')!;
    expect(card.querySelector('.rl-track > i')?.className).toBe('rl-fill-warn');
    const word = card.querySelector<HTMLElement>('.rl-card__hp > span')!;
    expect(word.textContent).toBe(en['hud.hp.critical']);
    expect(word.className).toBe('rl-warn');
    expect(card.querySelector('.rl-fill-bad, .rl-bad-text')).toBeNull();
  });

  it('VR-03: a hostile unit at a tenth of its health keeps the red track and the red word', () => {
    const world = makeForce();
    world.sim.state.side[world.namer] = 1;
    world.sim.state.hp[world.namer] = world.sim.state.hp[world.namer] / 10;
    const r = clusterRig(() => [world.namer], {}, world);
    const card = r.host.querySelector<HTMLElement>('.rl-card')!;
    expect(card.querySelector('.rl-track > i')?.className).toBe('rl-fill-bad');
    expect(card.querySelector<HTMLElement>('.rl-card__hp > span')?.className).toBe('rl-bad-text');
  });

  it('names the unit, its armament and its capabilities in one 460px card', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], {}, world);
    const card = r.host.querySelector<HTMLElement>('.rl-card')!;
    expect(r.host.querySelector('.rl-chip')).toBeNull();
    expect(card.querySelector('.rl-card__name')!.textContent).toBe('Namer IFV');
    expect(card.textContent).toContain('Armament');
    // PA-01: the weapon's name, never its data id.
    expect(card.textContent).toContain('30 mm cannon');
    expect(card.textContent).not.toContain('cannon_30');
    expect(card.textContent).toContain('Capabilities');
    expect(card.textContent).toContain('smoke screen');
  });

  // The pseudo-locale check for the card (WP-P2): every word on it went
  // through t(), so under ?pseudo=1 no raw id -- nothing lower_snake_case --
  // and no unbracketed weapon name is left on it.
  it('shows no raw id under the pseudo-locale', () => {
    setCatalogue('pseudo', en, pseudo);
    try {
      const world = makeForce();
      const r = clusterRig(() => [world.namer], {}, world);
      const card = r.host.querySelector<HTMLElement>('.rl-card')!;
      const text = card.textContent ?? '';
      expect(text).toContain(pseudo('30 mm cannon'));
      expect(text).not.toMatch(/\b[a-z0-9]+_[a-z0-9_]+\b/);
    } finally {
      setCatalogue('en', en);
    }
  });

  it('keeps the condition line’s existing flags', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], {}, world);
    world.sim.state.pinned[world.namer] = 1;
    world.sim.state.moving[world.namer] = 1;
    for (let i = 0; i < 5; i++) r.tick();
    const cond = r.host.querySelector<HTMLElement>('.rl-card__cond')!;
    // Pass C2/C4: the state word is set in display caps by CSS, so the text
    // is the catalogue's own "Pinned".
    expect(cond.textContent).toContain('Pinned');
    expect(cond.textContent).toContain('moving');
  });

  // Pass C2/C4 (PA-15): no percentage over 100 -- the state, what it costs
  // and when it ends. Break: put `suppression {pct}%` back on the line.
  it('says what suppression costs and when it ends, never as a percentage', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], {}, world);
    world.sim.state.suppression[world.namer] = Math.round(0.62 * 65536);
    for (let i = 0; i < 5; i++) r.tick();
    let card = r.host.querySelector<HTMLElement>('.rl-card')!;
    expect(card.querySelector('.rl-card__cond')!.textContent).toContain('Suppressed');
    expect(card.querySelector('.rl-card__cond')!.textContent).toContain('aim −48%');
    expect(card.querySelector('.rl-supp')).not.toBeNull();
    expect(card.textContent).not.toMatch(/\d%\s*$|suppression \d+%/);
    world.sim.state.suppression[world.namer] = Math.round(1.7 * 65536);
    world.sim.state.pinned[world.namer] = 1;
    for (let i = 0; i < 5; i++) r.tick();
    card = r.host.querySelector<HTMLElement>('.rl-card')!;
    expect(card.querySelector('.rl-card__why')!.textContent).toContain('up ~9 s after the fire stops');
    expect(card.textContent).not.toContain('170');
  });

  it('heads a vehicle with both kills OUT OF ACTION, with its mark on the art', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], {}, world);
    world.sim.state.mobilityKilled[world.namer] = 1;
    world.sim.state.firepowerKilled[world.namer] = 1;
    for (let i = 0; i < 5; i++) r.tick();
    const card = r.host.querySelector<HTMLElement>('.rl-card')!;
    expect(card.querySelector('.rl-card__cond')!.textContent).toContain('Out of action');
    expect(card.querySelector('.rl-pin-mark')!.getAttribute('data-mark')).toBe('gunOut');
  });

  // GH-706: slowed is its own state, under the kills, with the immobilised mark
  // at half ink on the card's state word and on the art.
  it('heads a slowed vehicle RUNNING GEAR HIT -- SLOWED, the half-ink immobilised mark on the art', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], {}, world);
    world.sim.state.mobilityDamaged[world.namer] = 1;
    for (let i = 0; i < 5; i++) r.tick();
    const card = r.host.querySelector<HTMLElement>('.rl-card')!;
    const cond = card.querySelector('.rl-card__cond')!;
    expect(cond.textContent).toContain('Running gear hit — slowed');
    expect(cond.textContent).toContain('half speed, can still fire');
    expect(cond.textContent).not.toContain('Immobilised');
    expect(cond.querySelector('.rl-card__state .rl-sym--half[data-symbol="immobilised"]')).not.toBeNull();
    const mark = card.querySelector('.rl-pin-mark')!;
    expect(mark.getAttribute('data-mark')).toBe('slowed');
    expect(mark.querySelector('.rl-sym--half[data-symbol="immobilised"]')).not.toBeNull();
    // Stuck again (a second hit): immobilised wins, at full ink.
    world.sim.state.mobilityKilled[world.namer] = 1;
    for (let i = 0; i < 5; i++) r.tick();
    const again = r.host.querySelector<HTMLElement>('.rl-card')!;
    expect(again.querySelector('.rl-card__cond')!.textContent).toContain('Immobilised');
    expect(again.querySelector('.rl-pin-mark')!.getAttribute('data-mark')).toBe('immobilised');
    expect(again.querySelector('.rl-pin-mark .rl-sym--half')).toBeNull();
  });

  // GH-706: the stuck hull's countdown, from the hashed clock at the sim's rate.
  it('counts a stuck hull of ours down to its field fix, at twice the pace with an engineer by', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], {}, world);
    world.sim.state.mobilityKilled[world.namer] = 1;
    world.sim.state.fieldFixTicks[world.namer] = 860; // 940 ticks left: 47 s
    for (let i = 0; i < 5; i++) r.tick();
    expect(r.host.querySelector('.rl-card')!.textContent).toContain('Repairing 0:47');
    const demo = world.sim.addUnitType(units.demo_squad as unknown as UnitTypeJson);
    world.sim.spawn(demo, 0, fx.from(5), fx.from(1)); // 1 tile off, standing still
    for (let i = 0; i < 5; i++) r.tick();
    expect(r.host.querySelector('.rl-card')!.textContent).toContain('Repairing 0:24'); // 470 ticks
    // Freed: slowed, and no countdown.
    world.sim.state.mobilityKilled[world.namer] = 0;
    world.sim.state.mobilityDamaged[world.namer] = 1;
    for (let i = 0; i < 5; i++) r.tick();
    expect(r.host.querySelector('.rl-card')!.textContent).not.toContain('Repairing');
  });

  it('shows no repair countdown for an aircraft (no field fix) or for an enemy hull', () => {
    const world = makeForce();
    const heliT = world.sim.addUnitType(units.heli_peten as unknown as UnitTypeJson);
    const heli = world.sim.spawn(heliT, 0, fx.from(8), fx.from(8));
    const enemyT = world.sim.addUnitType(units.ifv_namer as unknown as UnitTypeJson);
    const enemy = world.sim.spawn(enemyT, 1, fx.from(12), fx.from(12));
    for (const id of [heli, enemy]) {
      const r = clusterRig(() => [id], {}, world);
      world.sim.state.mobilityKilled[id] = 1;
      for (let i = 0; i < 5; i++) r.tick();
      const card = r.host.querySelector('.rl-card')!;
      expect(card.textContent).toContain('Immobilised');
      expect(card.textContent).not.toContain('Repairing');
    }
  });

  it('paints a veteran’s stripe as a commendation, never as a caution', () => {
    // The stripe is earned, not a warning, and `--commend` exists so a reward
    // never borrows the caution colour. The card is the one place the stripe
    // is drawn for a single unit, and it wore `rl-warn` until 2026-09-11 --
    // the same red-amber that means "collateral risk: heavy" two lines up.
    const world = makeForce();
    const r = clusterRig(() => [world.namer], {}, world);
    world.sim.state.veterancy[world.namer] = 2;
    for (let i = 0; i < 5; i++) r.tick();
    const card = r.host.querySelector<HTMLElement>('.rl-card')!;
    const stripe = card.querySelector('.rl-commend')!;
    expect(stripe.textContent).toBe('★★');
    expect(card.querySelector('.rl-warn')).toBeNull();
  });

  it('hides the order row and the card, never the whole .rl-sel stack, when nothing is selected', () => {
    // .rl-sel is the bottom-centre stack that also holds the feed and the
    // hint -- hiding it wholesale (the old behaviour) took the feed down
    // with it any time nothing was selected, which is most of a mission.
    // Only the order row and the card/chips body go away now.
    const world = makeForce();
    let sel: number[] = [world.namer];
    const r = clusterRig(() => sel, {}, world);
    expect(r.host.querySelector<HTMLElement>('.rl-sel')!.style.display).not.toBe('none');
    sel = [];
    for (let i = 0; i < 5; i++) r.tick();
    expect(r.host.querySelector<HTMLElement>('.rl-sel')!.style.display).not.toBe('none');
    expect(r.host.querySelector<HTMLElement>('.rl-orders')!.style.display).toBe('none');
    expect(r.host.querySelector<HTMLElement>('.rl-cluster')!.style.display).toBe('none');
  });

  it('names a unit drawn from the roster and shows its service record on the card', () => {
    const world = makeForce();
    const r = clusterRig(
      () => [world.namer],
      {
        rosterEntryOf: (id) =>
          id === world.namer
            ? { type: 'inf_squad', veterancy: 2, name: 'Sela', missions: 3, kills: 4 }
            : undefined,
      },
      world
    );
    const card = r.host.querySelector<HTMLElement>('.rl-card')!;
    expect(card.querySelector('.rl-card__callsign')?.textContent).toBe('Sela');
    expect(card.querySelector('.rl-card__record')?.textContent).toBe('3 missions · 4 kills');
  });

  it('reads the singular for exactly one mission and one kill -- both plurals, independently', () => {
    const world = makeForce();
    const r = clusterRig(
      () => [world.namer],
      {
        rosterEntryOf: (id) =>
          id === world.namer
            ? { type: 'inf_squad', veterancy: 0, name: 'Dror', missions: 1, kills: 1 }
            : undefined,
      },
      world
    );
    const card = r.host.querySelector<HTMLElement>('.rl-card')!;
    expect(card.querySelector('.rl-card__record')?.textContent).toBe('1 mission · 1 kill');
  });

  it('shows the callsign alone for a named unit that carries no record', () => {
    // An old save's entry: named on a victory before `missions`/`kills` were
    // written at all, and never fielded since. The callsign is still its name
    // and must show; "0 missions - 0 kills" would be a fact nobody recorded.
    const world = makeForce();
    const r = clusterRig(
      () => [world.namer],
      { rosterEntryOf: (id) => (id === world.namer ? { type: 'inf_squad', veterancy: 0, name: 'Keshet' } : undefined) },
      world
    );
    const card = r.host.querySelector<HTMLElement>('.rl-card')!;
    expect(card.querySelector('.rl-card__callsign')?.textContent).toBe('Keshet');
    expect(card.querySelector('.rl-card__record')).toBeNull();
  });

  // PA-28: the veteran's name is the title; the type steps back.
  it('a named veteran leads the card and its type name is the secondary line (PA-28)', () => {
    const world = makeForce();
    const r = clusterRig(
      () => [world.namer],
      { rosterEntryOf: (id) => (id === world.namer ? { type: 'inf_squad', veterancy: 1, name: 'Sela' } : undefined) },
      world
    );
    const top = r.host.querySelector<HTMLElement>('.rl-card__top')!;
    expect(top.firstElementChild?.className).toBe('rl-card__callsign');
    expect(top.querySelector('.rl-card__name')?.classList.contains('rl-card__name--type')).toBe(true);
  });

  it('an unnamed unit keeps the type as the card title (PA-28)', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], { rosterEntryOf: () => undefined }, world);
    const name = r.host.querySelector('.rl-card__name')!;
    expect(name.classList.contains('rl-card__name--type')).toBe(false);
  });

  it('a fresh unit has no callsign and no record line', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], { rosterEntryOf: () => undefined }, world);
    const card = r.host.querySelector<HTMLElement>('.rl-card')!;
    expect(card.querySelector('.rl-card__callsign')).toBeNull();
    expect(card.querySelector('.rl-card__record')).toBeNull();
  });

  // Shell upgrade Phase 3, Task 10 moved the card's escaper into
  // `escape-html.ts`. The callsign escape it re-points had no test of its own
  // until then -- deleting it left this whole file green.
  it('shows an entity-shaped callsign as the characters it was given', () => {
    const world = makeForce();
    const r = clusterRig(
      () => [world.namer],
      { rosterEntryOf: (id) => (id === world.namer ? { type: 'inf_squad', veterancy: 0, name: 'Fish &amp; Chips' } : undefined) },
      world
    );
    expect(r.host.querySelector('.rl-card__callsign')?.textContent).toBe('Fish &amp; Chips');
  });
});

// PA-19: the card's "Engaging: <enemy>" line and the projected-fire panel
// both name a target, and both are rebuilt on the 4 Hz content tick. A target
// killed between two content ticks used to stay named for up to 250 ms -- over
// its own fireball. They clear on the very next tick now, and a target that
// is still alive costs no extra rebuild.
describe('a dead target leaves the HUD at once (PA-19)', () => {
  function engagedWorld(): { world: ReturnType<typeof makeForce>; enemy: number } {
    const world = makeForce();
    const enemy = world.sim.spawn(world.sim.state.typeIdx[world.squads[0]], 1, fx.from(8), fx.from(1));
    world.sim.state.curTarget[world.namer] = enemy;
    return { world, enemy };
  }

  it('the card drops "Engaging" on the next tick, not the next content tick', () => {
    const { world, enemy } = engagedWorld();
    const r = clusterRig(() => [world.namer], {}, world);
    expect(r.host.querySelector('.rl-card__engaging')?.textContent).toContain('Engaging');
    world.sim.debugKill(enemy);
    r.tick(); // tick 2 of 5: not a content tick
    expect(r.host.querySelector('.rl-card__engaging')).toBeNull();
  });

  // GH-420: a unit under a fire order says "Ordered", not "Engaging", for as
  // long as its focus lives; the order is what it shoots whenever it can.
  it('the card says Ordered while the unit has a living focus, and Engaging again once it is gone', () => {
    const { world } = engagedWorld();
    // A DIFFERENT type from the one it merely picked, so the line can only
    // name the focus by naming the right unit.
    const other = world.sim.spawn(world.sim.state.typeIdx[world.namer], 1, fx.from(9), fx.from(1));
    const pickedName = world.sim.unitTypes[world.sim.state.typeIdx[world.squads[0]]].name;
    const focusName = world.sim.unitTypes[world.sim.state.typeIdx[other]].name;
    expect(focusName).not.toBe(pickedName);
    world.sim.state.focusTarget[world.namer] = other;
    const r = clusterRig(() => [world.namer], {}, world);
    const text = r.host.querySelector('.rl-card__engaging')?.textContent ?? '';
    expect(text).toContain('Ordered');
    expect(text).toContain(focusName);
    expect(text).not.toContain(pickedName);
    expect(text).not.toContain('Engaging');
    world.sim.debugKill(other);
    r.tick();
    r.tick();
    r.tick();
    r.tick();
    r.tick();
    expect(r.host.querySelector('.rl-card__engaging')?.textContent).toContain('Engaging');
  });

  it('the projected-fire panel hides on the next tick when its target dies', () => {
    const { world, enemy } = engagedWorld();
    vi.spyOn(world.sim, 'projectHit').mockReturnValue({ kind: 'noSolution' });
    const r = clusterRig(() => [world.namer], { hoverEntity: () => enemy }, world);
    const fire = r.host.querySelector<HTMLElement>('.rl-fire')!;
    expect(fire.style.display).toBe('');
    world.sim.debugKill(enemy);
    r.tick();
    expect(fire.style.display).toBe('none');
  });

  it('a living target is not rebuilt off the 4 Hz cadence', () => {
    const { world, enemy } = engagedWorld();
    vi.spyOn(world.sim, 'projectHit').mockReturnValue({ kind: 'noSolution' });
    const r = clusterRig(() => [world.namer], { hoverEntity: () => enemy }, world);
    const card = r.host.querySelector('.rl-card');
    const row = r.host.querySelector('.rl-fire')!.firstElementChild;
    r.tick();
    expect(r.host.querySelector('.rl-card')).toBe(card);
    expect(r.host.querySelector('.rl-fire')!.firstElementChild).toBe(row);
  });
});

// GH-560 follow-up: the hits-to-kill line and the repair-reset cue, against a real Sim and the shipped
// units. Spike (pen 900, damage 400) on a Lavi (3000 hp) is the design table's own pair: 3 penetrations
// on the front plate (shift 8), 2 on the rear or side (shift 30). No mock: the number is the sim's.
describe('the card\'s hits-to-kill line (GH-560 follow-up)', () => {
  const FACING_WEST = 32768; // the Lavi shows its front plate to a shooter at the west
  const FACING_EAST = 0; // ...and its rear

  function duel(targetId: 'mbt_lavi' | 'inf_squad' = 'mbt_lavi', facing = FACING_WEST) {
    const world = makeForce();
    const lavi = world.sim.addUnitType(units[targetId] as unknown as UnitTypeJson);
    const enemy = world.sim.spawn(lavi, 1, fx.from(8), fx.from(1), facing);
    world.sim.identifyTo(0, enemy);
    return { world, enemy };
  }
  const fireText = (r: ClusterRig): string => r.host.querySelector('.rl-fire')!.textContent!.replace(/\s+/g, ' ');

  it('says ~3 penetrating hits on the front plate and ~2 on the rear, from the sim, and follows the hull as it turns', () => {
    const { world, enemy } = duel();
    const r = clusterRig(() => [world.at], { hoverEntity: () => enemy }, world);
    expect(fireText(r)).toContain('~3 penetrating hits to kill');
    world.sim.state.facing[enemy] = FACING_EAST;
    for (let i = 0; i < 5; i++) r.tick();
    expect(fireText(r)).toContain('~2 penetrating hits to kill');
    expect(fireText(r)).not.toContain('~3 penetrating');
  });

  it('counts down with the hull: one hit left reads singular', () => {
    const { world, enemy } = duel('mbt_lavi', FACING_EAST);
    world.sim.state.hp[enemy] = 1000 * 65536; // below one cost (1530 at shift 30)
    const r = clusterRig(() => [world.at], { hoverEntity: () => enemy }, world);
    expect(fireText(r)).toContain('~1 penetrating hit to kill');
    expect(fireText(r)).not.toContain('hits to kill');
  });

  it('says nothing when the selection cannot penetrate, or when the target is soft', () => {
    const rifles = duel();
    const r1 = clusterRig(() => [rifles.world.squads[0]], { hoverEntity: () => rifles.enemy }, rifles.world);
    expect(fireText(r1)).toContain('cannot penetrate');
    expect(fireText(r1)).not.toContain('to kill');
    const soft = duel('inf_squad');
    const r2 = clusterRig(() => [soft.world.at], { hoverEntity: () => soft.enemy }, soft.world);
    expect(r2.host.querySelector('.rl-fire')!.textContent).toContain('Projected fire');
    expect(fireText(r2)).not.toContain('to kill');
  });

  it('takes the fewest across a mixed selection: the rifles add nothing, the Spike team sets the line', () => {
    const { world, enemy } = duel();
    const r = clusterRig(() => [...world.squads, world.at], { hoverEntity: () => enemy }, world);
    expect(fireText(r)).toContain('~3 penetrating hits to kill');
  });

  it('takes the fewest across shooters who see different plates: one team on the front says 3, one on the flank says 2', () => {
    const { world, enemy } = duel(); // the Lavi at (8, 1) faces west
    const flank = world.sim.spawn(world.sim.state.typeIdx[world.at], 0, fx.from(8), fx.from(5)); // due south: its side plate
    const r = clusterRig(() => [world.at, flank], { hoverEntity: () => enemy }, world);
    expect(fireText(r)).toContain('~2 penetrating hits to kill');
    expect(fireText(r)).not.toContain('~3 penetrating');
  });

  it('the unit card\'s Engaging line carries the same number for the unit that is firing', () => {
    const { world, enemy } = duel();
    world.sim.state.curTarget[world.at] = enemy;
    const r = clusterRig(() => [world.at], {}, world);
    expect(r.host.querySelector('.rl-card__engaging')!.textContent).toContain('Engaging');
    expect(r.host.querySelector('.rl-card__engaging')!.textContent).toContain('~3 penetrating hits to kill');
    // A rifle squad engaging the same hull gets none: it cannot penetrate.
    world.sim.state.curTarget[world.squads[0]] = enemy;
    const r2 = clusterRig(() => [world.squads[0]], {}, world);
    expect(r2.host.querySelector('.rl-card__engaging')!.textContent).not.toContain('to kill');
  });
});

describe('the repair countdown\'s reset cue (GH-560 final review N-4)', () => {
  function stuck() {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], {}, world);
    world.sim.state.mobilityKilled[world.namer] = 1;
    world.sim.state.fieldFixTicks[world.namer] = 860;
    const settle = (): void => {
      for (let i = 0; i < 5; i++) r.tick();
    };
    settle();
    return { world, r, settle };
  }
  const hit = (sim: Sim, id: number): void => (sim as unknown as { applyDamage(t: number, d: number, by: number): void }).applyDamage(id, 65536, -1);

  it('is silent while the crew counts down undisturbed, and shows "repair reset" only while fire holds the clock', () => {
    const { world, r, settle } = stuck();
    expect(r.host.querySelector('.rl-card')!.textContent).toContain('Repairing 0:47');
    expect(r.host.querySelector('.rl-card')!.textContent).not.toContain('repair reset');
    // A hit: the sim zeroes the clock this tick; the card says why it is back at 1:30.
    hit(world.sim, world.namer);
    world.sim.tick();
    settle();
    const text = r.host.querySelector('.rl-card__cond')!.textContent!;
    expect(text).toContain('Repairing 1:30');
    expect(text).toContain('repair reset — under fire');
    // Two seconds with no further hit: the clock runs again and the cue is gone.
    for (let k = 0; k < 45; k++) world.sim.tick();
    settle();
    const later = r.host.querySelector('.rl-card__cond')!.textContent!;
    expect(later).toContain('Repairing');
    expect(later).not.toContain('Repairing 1:30');
    expect(later).not.toContain('repair reset');
  });

  it('never shows beside no countdown (a hull that is not stuck)', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], {}, world);
    hit(world.sim, world.namer);
    world.sim.tick();
    for (let i = 0; i < 5; i++) r.tick();
    expect(r.host.querySelector('.rl-card')!.textContent).not.toContain('repair reset');
  });
});

describe('the card\'s service record — whose place this is', () => {
  it('names the predecessor when this unit took a vacant slot', () => {
    const world = makeForce();
    const r = clusterRig(
      () => [world.namer],
      {
        rosterEntryOf: (id) =>
          id === world.namer ? { type: 'inf_squad', veterancy: 1, name: 'Gilad', missions: 1, kills: 0, slot: 7 } : undefined,
        predecessorOf: (slot) => (slot === 7 ? { name: 'Barkai', type: 'inf_squad' } : undefined),
      },
      world
    );
    const card = r.host.querySelector<HTMLElement>('.rl-card')!;
    expect(card.querySelector('.rl-card__replaces')?.textContent).toContain('Barkai');
  });

  // GH-1380. Falsified: dropping the `cause` branch prints the plain "in X's place" line and loses the why.
  it('says why the predecessor fell, escaped, when the record has a cause', () => {
    const world = makeForce();
    const r = clusterRig(
      () => [world.namer],
      {
        rosterEntryOf: (id) =>
          id === world.namer ? { type: 'inf_squad', veterancy: 1, name: 'Gilad', missions: 1, kills: 0, slot: 7 } : undefined,
        predecessorOf: () => ({ name: 'Barkai', type: 'inf_squad', cause: 'Penetrated through the rear by <b>AT</b> team.' }),
      },
      world
    );
    const line = r.host.querySelector<HTMLElement>('.rl-card__replaces')!;
    expect(line.textContent).toBe("in Barkai's place. Penetrated through the rear by <b>AT</b> team.");
    expect(line.querySelector('b')).toBeNull();
  });

  // Do not regress the plain record line: a unit that has always held its own
  // place is the common case and must gain nothing.
  it('shows nothing extra for a unit whose slot has no history', () => {
    const world = makeForce();
    const r = clusterRig(
      () => [world.namer],
      {
        rosterEntryOf: (id) =>
          id === world.namer ? { type: 'inf_squad', veterancy: 0, name: 'Gilad', missions: 1, kills: 0, slot: 7 } : undefined,
        predecessorOf: () => undefined,
      },
      world
    );
    const card = r.host.querySelector<HTMLElement>('.rl-card')!;
    expect(card.querySelector('.rl-card__replaces')).toBeNull();
    expect(card.querySelector('.rl-card__record')?.textContent).toBe('1 mission · 0 kills');
  });

  // A fresh spawn has no ledger entry at all (`drawn = [null]`, mission.ts:1264),
  // so there is no slot to look up and the lookup must not be attempted with
  // `undefined`.
  it('shows nothing for a fresh spawn with no roster entry', () => {
    const world = makeForce();
    const r = clusterRig(
      () => [world.namer],
      {
        rosterEntryOf: () => undefined,
        predecessorOf: () => {
          throw new Error('must not be called');
        },
      },
      world
    );
    const card = r.host.querySelector<HTMLElement>('.rl-card')!;
    expect(card.querySelector('.rl-card__replaces')).toBeNull();
  });

  it('escapes a predecessor\'s name like every other name on the card', () => {
    const world = makeForce();
    const r = clusterRig(
      () => [world.namer],
      {
        rosterEntryOf: (id) => (id === world.namer ? { type: 'inf_squad', veterancy: 0, slot: 7 } : undefined),
        predecessorOf: () => ({ name: '<img src=x onerror=1>', type: 'inf_squad' }),
      },
      world
    );
    const card = r.host.querySelector<HTMLElement>('.rl-card')!;
    expect(card.querySelector('.rl-card__replaces img')).toBeNull();
  });

  // jsdom computes no stylesheet, so -- the same disk-read shape "the chip
  // name slot" below uses for its own rule -- this reads `theme.css` back off
  // disk rather than asking a computed style for a rule no rendering engine
  // here applies.
  //
  // Falsified by hand: dropping `.rl-card__replaces` from the grouped
  // selector (leaving `.rl-card__record` alone) turns this red.
  it('sizes the replaces line the same as the record line above it', () => {
    const css = readFileSync(resolve(process.cwd(), 'packages/app/src/ui/theme.css'), 'utf8');
    let found = false;
    for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selectors = rule[1]
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split(',')
        .map((s) => s.trim());
      if (!selectors.includes('.rl-card__replaces')) continue;
      found = true;
      const fontSize = /font-size\s*:\s*([^;]+);/.exec(rule[2]);
      expect(fontSize?.[1].trim()).toBe('var(--t-s)');
    }
    // A selector that stopped matching (a rename, a merge into another rule)
    // would otherwise report zero offenders forever.
    expect(found).toBe(true);
  });

  // PA-28: the veteran's name is read as the title, which is a size, and the
  // type beside it is smaller. Falsified by hand: setting the callsign's
  // font-size to `var(--t-s)` turns this red.
  it('draws a veteran name at the title size and its type smaller (PA-28)', () => {
    const css = readFileSync(resolve(process.cwd(), 'packages/app/src/ui/theme.css'), 'utf8');
    const sizeOf = (selector: string): string | undefined => {
      for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selectors = rule[1]
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .split(',')
          .map((x) => x.trim());
        if (!selectors.includes(selector)) continue;
        const m = /font-size\s*:\s*([^;]+);/.exec(rule[2]);
        if (m) return m[1].trim();
      }
      return undefined;
    };
    expect(sizeOf('.rl-card__callsign')).toBe('var(--t-card)');
    expect(sizeOf('.rl-card__name')).toBe('var(--t-card)');
    expect(sizeOf('.rl-card__name--type')).toBe('var(--t-s)');
  });
});

describe('unit art the pipeline has not produced', () => {
  it('draws the reserved hatch with the role mark, never an empty box', () => {
    // `civilians` is the one shipped type absent from SPRITE_MAP, and a left
    // click can select one. A bare 40px hole reads as a broken image.
    const world = makeForce();
    const r = clusterRig(() => [world.namer], { portrait: () => null }, world);
    const art = r.host.querySelector<HTMLElement>('.rl-card__art')!;
    expect(art.tagName).toBe('DIV');
    expect(art.dataset.nosprite).toBe('1');
    expect(art.querySelector('svg')).not.toBeNull();
    // By the unit's name, never its id (PA-01).
    expect(art.title).toBe('Namer IFV: no picture yet');
    expect(r.host.querySelector('.rl-card__art img')).toBeNull();
  });

  it('draws the unit’s own frame where there is one', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], {}, world);
    const art = r.host.querySelector<HTMLImageElement>('.rl-card__art')!;
    expect(art.tagName).toBe('IMG');
    expect(art.getAttribute('src')).toBe('/sprites/ifv_namer/idle_f03_000.png');
  });
});

describe('data-icon: telling a cropped unit icon from a sheet frame', () => {
  it('marks the art data-icon="1" when the deps say this picture is a cropped icon', () => {
    const world = makeForce();
    const r = clusterRig(
      () => [world.namer],
      { portraitIsIcon: (id) => id === 'ifv_namer' },
      world
    );
    const art = r.host.querySelector<HTMLImageElement>('.rl-card__art')!;
    expect(art.dataset.icon).toBe('1');
  });

  it('leaves data-icon unset for an ordinary sheet frame', () => {
    const world = makeForce();
    // No `portraitIsIcon` at all -- the same as every caller before this
    // feature existed, and the same as a type whose picture came from the
    // sheet-frame fallback.
    const r = clusterRig(() => [world.namer], {}, world);
    const art = r.host.querySelector<HTMLImageElement>('.rl-card__art')!;
    expect(art.dataset.icon).toBeUndefined();
  });
});

describe('the carrier card (GH-698)', () => {
  function yanshufForce(): { sim: Sim; squads: number[]; at: number; namer: number } {
    const sim = new Sim({ seed: 1, width: 16, height: 16, capacity: 16 });
    const inf = sim.addUnitType(units.inf_squad as unknown as UnitTypeJson);
    const heli = sim.addUnitType(units.heli_yanshuf as unknown as UnitTypeJson);
    const squads = [sim.spawn(inf, 0, fx.from(6), fx.from(6)), sim.spawn(inf, 0, fx.from(7), fx.from(6))];
    const yanshuf = sim.spawn(heli, 0, fx.from(6), fx.from(7));
    return { sim, squads, at: squads[0], namer: yanshuf };
  }

  it('reads seats filled over seats, a badge per rider, and the flight state', () => {
    const world = yanshufForce();
    const r = clusterRig(() => [world.namer], {}, world);
    const carry = (): string => r.host.querySelector('.rl-card__carry')?.textContent ?? '';
    expect(carry()).toContain('airborne');
    expect(carry()).toContain('0 / 6 aboard');
    world.sim.queueCommand({ kind: 'load', ids: world.squads, carrier: world.namer });
    for (let i = 0; i < 400 && world.sim.passengerCount(world.namer) < 2; i++) world.sim.tick();
    expect(world.sim.passengerCount(world.namer)).toBe(2);
    // The cluster redraws on its own cadence, not every tick.
    for (let i = 0; i < 5; i++) r.tick();
    expect(carry()).toContain('2 / 6 aboard');
    expect(r.host.querySelectorAll('.rl-card__carry svg').length).toBe(2);
    const st = world.sim.state as unknown as { airState: Uint8Array };
    for (const [s, word] of [[1, 'landing'], [2, 'on the ground'], [3, 'lifting off']] as const) {
      st.airState[world.namer] = s;
      for (let i = 0; i < 5; i++) r.tick();
      expect(carry()).toContain(word);
    }
  });

  it('gives a ground carrier seats and no flight line', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], {}, world);
    const carry = r.host.querySelector('.rl-card__carry')?.textContent ?? '';
    expect(carry).toContain('0 / 5 aboard');
    expect(carry).not.toContain('airborne');
  });

  it('draws no carry line for a unit with no seats', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.at], {}, world);
    expect(r.host.querySelector('.rl-card__carry')).toBeNull();
  });
});

describe('the order row', () => {
  it('offers only the orders the selection can give', () => {
    const world = makeForce();
    const r = clusterRig(() => world.squads, {}, world);
    // Rifle squads: no smoke, no transport.
    expect(r.order('attackMove')!.style.display).toBe('');
    expect(r.order('halt')!.style.display).toBe('');
    expect(r.order('smoke')!.style.display).toBe('none');
    expect(r.order('load')!.style.display).toBe('none');
    expect(r.order('unload')!.style.display).toBe('none');
  });

  it('shows an empty transport’s Unload dimmed rather than absent', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], {}, world);
    const unload = r.order('unload')!;
    expect(unload.style.display).toBe('');
    expect(unload.dataset.inert).toBe('1');
    // Dim, not disabled: the handler's own refusal note is the explanation,
    // and a disabled button explains nothing.
    expect(unload.disabled).toBe(false);
    unload.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(r.calls).toEqual(['unload']);
  });

  it('undims Unload the moment there is somebody aboard', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], {}, world);
    // Stand the squads on the Namer's kerb: boarding seats them only inside
    // LOAD_RANGE, and walking them there would be testing the pathfinder.
    for (const s of world.squads) {
      world.sim.state.posX[s] = world.sim.state.posX[world.namer];
      world.sim.state.posY[s] = world.sim.state.posY[world.namer];
    }
    world.sim.queueCommand({ kind: 'load', ids: world.squads, carrier: world.namer });
    world.sim.tick();
    expect(world.sim.passengerCount(world.namer)).toBeGreaterThan(0);
    for (let i = 0; i < 5; i++) r.tick();
    expect(r.order('unload')!.dataset.inert).toBe('0');
  });

  it('states the transport’s capacity beside Load, and only there', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], {}, world);
    expect(r.order('load')!.textContent).toContain('0/5');
    expect(r.order('unload')!.textContent).not.toContain('/');
  });

  // GH-2201: the Load row mirrors the `g` key, which seats riders only in a carrier
  // `isMountCarrier` accepts. A carrier that takes only the wounded (the medevac, the
  // ambulance) offers no Load and adds no seats to Load's count. It still offers Unload,
  // because it does carry, and unloads, the wounded.
  it('offers no Load for a wounded-only carrier, counts none of its seats, and keeps its Unload (GH-2201)', () => {
    const world = makeForce();
    const medevac = world.sim.spawn(world.sim.addUnitType(units.air_medevac_heli as unknown as UnitTypeJson), 0, fx.from(6), fx.from(6));
    const alone = clusterRig(() => [medevac, ...world.squads], {}, world);
    expect(alone.order('load')!.style.display).toBe('none');
    expect(alone.order('unload')!.style.display).toBe('');
    const mixed = clusterRig(() => [medevac, world.namer, ...world.squads], {}, world);
    expect(mixed.order('load')!.style.display).toBe('');
    expect(mixed.order('load')!.textContent).toContain('0/5');
  });

  // Lane A mock (Q13): a patroller says so on the card, with its beat's point count, in place of
  // "moving"; no mark in the world. Once the beat ends, the card goes back to what it was.
  it('says "on patrol -- N points" on its own unit\'s card while it walks a beat', () => {
    const world = makeForce();
    const id = world.squads[0];
    world.sim.queueCommand({
      kind: 'setStance', ids: [id], stance: 'patrol',
      waypoints: [[fx.from(1.5), fx.from(1.5)], [fx.from(8.5), fx.from(1.5)], [fx.from(8.5), fx.from(8.5)]],
    });
    world.sim.tick();
    const r = clusterRig(() => [id], {}, world);
    const cond = () => r.host.querySelector('.rl-card__cond')?.textContent ?? '';
    expect(cond()).toContain('on patrol — 3 points');
    expect(cond()).not.toContain('moving');
    world.sim.queueCommand({ kind: 'halt', ids: [id] });
    world.sim.tick();
    for (let i = 0; i < 5; i++) r.tick();
    expect(cond()).not.toContain('on patrol');
  });

  it('dims Halt while nothing is under way', () => {
    const world = makeForce();
    const r = clusterRig(() => world.squads, {}, world);
    expect(r.order('halt')!.dataset.inert).toBe('1');
    world.sim.state.moving[world.squads[0]] = 1;
    for (let i = 0; i < 5; i++) r.tick();
    expect(r.order('halt')!.dataset.inert).toBe('0');
  });

  // S3e (Q6): each order is the G1 sheet's surround at rest, in one ink,
  // and the family colour rides on the glyph span alone through theme.css's
  // `.rl-order__glyph[data-family=...]` -- the label beside it stays in ink.
  it('draws the order row as seven drawn marks, each tagged with its family', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], {}, world);
    const el = r.host;
    expect(el.querySelectorAll('.rl-order__glyph svg[data-symbol]')).toHaveLength(7);
    expect(el.querySelector('.rl-order__glyph[data-family="manoeuvre"] [data-symbol="patrol"]')).not.toBeNull();
    expect(el.querySelector('.rl-order__glyph [data-symbol="move"]')).not.toBeNull();
    expect(el.querySelector('.rl-order__glyph[data-family="offensive"] [data-symbol="attackMove"]')).not.toBeNull();
    expect(el.querySelector('.rl-order__glyph[data-family="control"] [data-symbol="halt"]')).not.toBeNull();
    expect(el.querySelector('.rl-order__glyph[data-family="obscurant"] [data-symbol="smoke"]')).not.toBeNull();
    expect(el.querySelector('.rl-order__glyph[data-family="transport"] [data-symbol="load"]')).not.toBeNull();
    expect(el.querySelector('.rl-order__glyph[data-family="transport"] [data-symbol="unload"]')).not.toBeNull();
    for (const id of ['attackMove', 'move', 'patrol', 'halt', 'smoke', 'load', 'unload']) {
      expect(r.order(id)!.textContent).not.toMatch(/[⟶■◌⤓⤒]/);
    }
    // Fix round 1: cropped to the surround, not the cursor's full 24-box.
    for (const svg of el.querySelectorAll('.rl-order__glyph svg')) {
      expect(svg.getAttribute('viewBox')).not.toBe('0 0 24 24');
    }
  });

  it('sends every button to the handler its key is bound to, and queues nothing itself', () => {
    // The whole contract of the row: `orders` is the object main.ts's keydown
    // listener calls, so a button and its key are one function. The HUD may
    // never construct a command of its own (invariant 4).
    const world = makeForce();
    const r = clusterRig(() => [world.namer], {}, world);
    for (const id of ['attackMove', 'move', 'halt', 'smoke', 'load', 'unload']) {
      r.order(id)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }
    expect(r.calls).toEqual(['attackMove', 'move', 'halt', 'smoke', 'load', 'unload']);
    expect(r.queued).toBe(0);
  });

  it('prints the CURRENT keycap for a rebound order, through keyFor', () => {
    // `ORDERS[].key` carries an action id ('halt'), not a letter -- this is
    // what proves the row asks `keyFor` for the label instead of printing the
    // id itself, so a rebind (Task 5) changes the button along with the key.
    const world = makeForce();
    const r = clusterRig(
      () => [world.namer],
      { keyFor: (action) => (action === 'halt' ? 'J' : action) },
      world
    );
    expect(r.order('halt')!.textContent).toContain('J');
  });

  it('escapes the keycap: a key label is data, never markup (security review #559, F3)', () => {
    const world = makeForce();
    const r = clusterRig(
      () => [world.namer],
      { keyFor: (action) => (action === 'halt' ? '<img src=x data-pwn=1>' : action) },
      world
    );
    const btn = r.order('halt')!;
    expect(btn.querySelector('img')).toBeNull();
    expect(btn.textContent).toContain('<img src=x data-pwn=1>');
  });

  it('lights the armed order and only that one', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], { armedOrder: () => 'attackMove' }, world);
    expect(r.order('attackMove')!.dataset.armed).toBe('1');
    expect(r.order('halt')!.dataset.armed).toBe('0');
  });

  it('offers nothing at all for a selection of somebody else’s units', () => {
    // pickUnit does not filter by side — inspecting a contact is how a player
    // reads the battlefield — but no order in this row applies to one.
    const world = makeForce();
    const enemy = world.sim.spawn(
      world.sim.state.typeIdx[world.at],
      1,
      fx.from(9),
      fx.from(9)
    );
    const r = clusterRig(() => [enemy], {}, world);
    for (const id of ['attackMove', 'move', 'halt', 'smoke', 'load', 'unload']) {
      expect(r.order(id)!.style.display).toBe('none');
    }
    // The card still draws: the player asked what that thing is.
    expect(r.host.querySelector('.rl-card')).not.toBeNull();
  });

  // Task 7: `btn.title` is gone -- every order button is bound once, directly
  // (`bindTip`, not delegated: the row is built once and only repainted), so
  // a plain `mouseenter` on the button itself is enough to show it.
  it('explains what the order does in a real tooltip, not a bare title', () => {
    const world = makeForce();
    const r = clusterRig(() => world.squads, {}, world);
    const btn = r.order('attackMove')!;
    expect(btn.hasAttribute('title')).toBe(false);
    btn.dispatchEvent(new Event('mouseenter'));
    const tip = r.host.querySelector<HTMLElement>('.rl-tip')!;
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toContain('Attack-move');
    expect(tip.textContent).toContain('engaging anything in the way');
  });

  it('says why an inert order would do nothing, in the same tooltip', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], {}, world);
    const btn = r.order('unload')!;
    expect(btn.dataset.inert).toBe('1');
    btn.dispatchEvent(new Event('mouseenter'));
    const tip = r.host.querySelector<HTMLElement>('.rl-tip')!;
    expect(tip.textContent).toContain('Step out of the transport');
    // K-09: the tooltip names the missing thing, not just that nothing would happen.
    expect(tip.textContent).toContain('Unload — no one is aboard');
    expect(tip.textContent).not.toContain('nothing in the selection would act on it right now');
  });

  it('gives each inert verb its own reason (K-09)', () => {
    const world = makeForce();
    const tipOf = (r: ReturnType<typeof clusterRig>, id: 'halt' | 'load' | 'unload'): string => {
      r.order(id)!.dispatchEvent(new Event('mouseenter'));
      return r.host.querySelector<HTMLElement>('.rl-tip')!.textContent ?? '';
    };
    // A lone transport: Load has nobody selected to board, Unload nobody aboard.
    const alone = clusterRig(() => [world.namer], {}, world);
    expect(tipOf(alone, 'load')).toContain('Load — no selected unit can board a transport');
    expect(tipOf(alone, 'unload')).toContain('Unload — no one is aboard');
    expect(tipOf(alone, 'halt')).toContain('Halt — nobody selected is moving or has a route queued');
  });

  it('drops the inert reason once the order stops being inert', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], {}, world);
    for (const s of world.squads) {
      world.sim.state.posX[s] = world.sim.state.posX[world.namer];
      world.sim.state.posY[s] = world.sim.state.posY[world.namer];
    }
    world.sim.queueCommand({ kind: 'load', ids: world.squads, carrier: world.namer });
    world.sim.tick();
    for (let i = 0; i < 5; i++) r.tick();
    const btn = r.order('unload')!;
    expect(btn.dataset.inert).toBe('0');
    btn.dispatchEvent(new Event('mouseenter'));
    const tip = r.host.querySelector<HTMLElement>('.rl-tip')!;
    expect(tip.textContent).not.toContain('nothing in the selection would act on it right now');
  });
});

describe('victory banner', () => {
  it('appends the aftermath line to a victory, and never to a defeat', () => {
    const rVictory = rig(mission({ result: 'victory', aftermath: 'The town is quiet tonight.' }));
    const bannerV = rVictory.host.querySelector<HTMLElement>('.rl-bigbanner')!;
    expect(bannerV.querySelector('.rl-bigbanner__head')!.textContent).toBe('Mission accomplished');
    expect(bannerV.textContent).toContain('The town is quiet tonight.');

    // `mission.ts`'s own doc comment on `aftermath`: "Shown on the victory
    // banner." -- a defeat's retry prompt speaks for itself.
    const rDefeat = rig(mission({ result: 'defeat', aftermath: 'Should never show.' }));
    const bannerD = rDefeat.host.querySelector<HTMLElement>('.rl-bigbanner')!;
    expect(bannerD.querySelector('.rl-bigbanner__head')!.textContent).toBe('Mission failed');
    expect(bannerD.textContent).not.toContain('Should never show.');
  });

  it('shows the plain headline when the mission declares no aftermath', () => {
    const r = rig(mission({ result: 'victory' }));
    const banner = r.host.querySelector<HTMLElement>('.rl-bigbanner')!;
    expect(banner.querySelector('.rl-bigbanner__head')!.textContent).toBe('Mission accomplished');
    expect(banner.querySelector('.rl-bigbanner__aftermath')).toBeNull();
  });
});

// Final review of shell-upgrade Phase 3, ruling 9. At a mission's end the
// player used to be told the outcome three times in three wordings: the
// held moment ("Objective secured", `ui/outcome-moment.ts`), this banner
// behind it ("Mission accomplished", still up once the moment had gone) and
// the end screen under both ("Town is quiet"). The moment is the verdict, so
// `main.ts` stands this banner down the moment it mounts one. The two tests
// above are the path where no moment shows, and there the banner is kept.
// (WP-P2 then gave all three the same name -- `outcome-names.test.ts`.)
describe('the end banner stands down for the outcome moment', () => {
  it('never goes up once the moment has the verdict', () => {
    const m = mission();
    const r = rig(m);
    r.hud.suppressEndBanner();
    m.result = 'victory';
    m.aftermath = 'The town is quiet tonight.';
    for (let i = 0; i < 5; i++) r.tick();
    const banner = r.host.querySelector<HTMLElement>('.rl-bigbanner');
    expect(banner?.style.display).toBe('none');
    expect(banner?.textContent).toBe('');
  });

  it('takes down one that a tick already put up', () => {
    const r = rig(mission({ result: 'defeat' }));
    const banner = r.host.querySelector<HTMLElement>('.rl-bigbanner');
    expect(banner?.style.display, 'premise: the banner went up').toBe('block');
    r.hud.suppressEndBanner();
    r.tick();
    expect(banner?.style.display).toBe('none');
  });
});

/** The HUD mounts on `document.body` in the real app, not on the stage the
 *  router clears -- so leaving a mission softly means the HUD has to take
 *  itself off. These two mount on the body deliberately, rather than through
 *  `rig()`'s scratch host, because "the body is back where it started" is the
 *  actual claim. */
describe('destroy', () => {
  const bodyHud = (): Hud =>
    new Hud(document.body, {
      sim: makeSim().sim,
      getSelection: () => [],
      getMission: () => null,
      hoverStructure: () => -1,
      hoverEntity: () => -1,
      gameVersion: '0.1',
      commander: TEST_COMMANDER,
    });

  // H3: the briefing card folds onto the commander bar, and a skip of the
  // transition dismisses the title card through the HUD.
  it('dismissTitle() takes the card down through its own fade', () => {
    vi.useFakeTimers();
    try {
      const hud = bodyHud();
      hud.announce('Beit Sahwan II', '2 primary objective(s)', 'Move out.');
      const card = document.body.querySelector('.rl-titlecard');
      hud.dismissTitle();
      expect(card?.classList.contains('rl-leave')).toBe(true);
      vi.advanceTimersByTime(250);
      expect(document.body.querySelector('.rl-titlecard')).toBeNull();
      hud.dismissTitle();
      hud.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('commanderRect() is null while the bar is not drawn, the rect once it is', () => {
    const hud = bodyHud();
    hud.brief([]);
    expect(hud.commanderRect()).toBeNull();
    hud.brief(['Move out.']);
    const cmd = document.body.querySelector<HTMLElement>('.rl-cmd');
    expect(cmd).not.toBeNull();
    if (!cmd) return;
    // jsdom lays nothing out: an empty rect is "not drawn" too.
    expect(hud.commanderRect()).toBeNull();
    cmd.getBoundingClientRect = () => new DOMRect(8, 56, 520, 96);
    expect(hud.commanderRect()).toEqual(new DOMRect(8, 56, 520, 96));
    cmd.setAttribute('data-hud-hidden', '');
    expect(hud.commanderRect()).toBeNull();
    hud.destroy();
  });

  it('landCommander() pulses the bar once, and destroy() clears the pulse timer', () => {
    vi.useFakeTimers();
    try {
      const hud = bodyHud();
      hud.landCommander(700);
      const cmd = document.body.querySelector<HTMLElement>('.rl-cmd');
      expect(cmd?.classList.contains('rl-cmd--landed')).toBe(true);
      vi.advanceTimersByTime(700);
      expect(cmd?.classList.contains('rl-cmd--landed')).toBe(false);
      hud.landCommander(700);
      hud.destroy();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('removes everything it put on the body, and can be called twice', () => {
    const before = document.body.children.length;
    const hud = bodyHud();
    expect(document.body.children.length).toBeGreaterThan(before);
    hud.destroy();
    expect(document.body.children.length).toBe(before);
    // Idempotent: a stale battlefield mount resolving onto an already-aborted
    // route runs its disposer after the teardown that aborted it.
    hud.destroy();
    expect(document.body.children.length).toBe(before);
  });

  // GH-469: a pending feed dwell or beat-fold timer closes over the HUD, and
  // the HUD holds the sim, the renderer and the runtime -- so a timer that
  // outlived `destroy()` kept the left battlefield reachable until it fired.
  it('leaves no timer of its own pending', () => {
    vi.useFakeTimers();
    try {
      const hud = bodyHud();
      hud.brief(['One.', 'Two.']);
      hud.note('<b>under fire</b>', 'warn', { tier: 'major' });
      hud.note('<b>lost</b>', 'bad', { tier: 'minor' });
      hud.destroy();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  // `announce` mounts a title card that holds for up to five seconds and
  // registers two window listeners and a timer to dismiss itself. Leaving a
  // mission inside that window stranded all three on the document, because
  // `announce` discarded the dismisser `titleCard` hands back.
  it('takes a mid-hold title card down with it', () => {
    const before = document.body.children.length;
    const hud = bodyHud();
    hud.announce('Beit Sahwan II', '2 primary objective(s)', 'Move out.');
    expect(document.body.querySelector('.rl-titlecard')).not.toBeNull();
    hud.destroy();
    expect(document.body.querySelector('.rl-titlecard')).toBeNull();
    expect(document.body.children.length).toBe(before);
  });

  // fix round 1: `destroy()` used to sweep `.rl-titlecard` off `this.host`,
  // which in the real app is `document.body` -- a host other screens mount on
  // too. It now removes the card `announce` itself created, by reference, so a
  // card that is not this HUD's is none of its business.
  it('removes only the card it created, not every title card on the host', () => {
    const foreign = document.createElement('div');
    foreign.className = 'rl-titlecard';
    foreign.dataset.owner = 'someone-else';
    document.body.appendChild(foreign);

    const hud = bodyHud();
    hud.announce('Beit Sahwan II', '2 primary objective(s)');
    expect(document.body.querySelectorAll('.rl-titlecard').length).toBe(2);
    hud.destroy();

    const left = document.body.querySelectorAll<HTMLElement>('.rl-titlecard');
    expect(left.length).toBe(1);
    expect(left[0].dataset.owner).toBe('someone-else');
    foreign.remove();
  });

  // Task 7 fix round 1 (minor a): `production.test.ts` already proves this
  // for the dock's tip; this is the HUD's own equivalent, mirrored for the
  // same reason -- `Element.remove()` on `this.roots` cannot reach the
  // shared tooltip's Escape listener on `window`, which is why `destroy()`
  // runs `tipDisposers` explicitly first.
  it('releases its tooltip even mid-hover, leaving no window listener behind', () => {
    // Fix wave I2: `not.toThrow()` used to be the whole assertion here, and
    // dispatching a keydown never throws whether or not anything is still
    // listening for it -- this test could not have caught the mutation it
    // is now named for (dropping `hide()` from `bindTip`'s disposer). It now
    // spies on the shared listener itself. `closeTip()` first, because
    // `tooltip.ts`'s Escape listener is a single MODULE-level singleton
    // shared by every host in this file -- an earlier suite's hover left
    // open (nothing else in this file calls `closeTip`) would otherwise
    // mean `escBound` is already true before this test's own hover runs, so
    // the `addEventListener` call below would never happen and there would
    // be no call to find.
    closeTip();

    // Other suites in this file mount a `Hud` on their own scratch `host`
    // and never destroy it (only this describe block cares to), so
    // `document.body` carries other Huds' order buttons and tips by the
    // time this runs -- a plain `document.body.querySelector` would as
    // easily find one of THOSE. The six elements `bodyHud`'s constructor
    // appends (`roots.push(strip, cmd, clock, sel, fire, banner)`) are what
    // scope every query below to THIS Hud alone, the same way `rig()`'s own
    // `host` scopes its -- the order button lives under `sel`, the tip's
    // host is `strip`, so both have to be searched.
    const before = document.body.children.length;
    const hud = bodyHud();
    const roots = [...document.body.children].slice(before, before + 6) as HTMLElement[];
    const findIn = (sel: string): HTMLElement | null => {
      for (const root of roots) {
        const found = root.querySelector<HTMLElement>(sel);
        if (found) return found;
      }
      return null;
    };
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    findIn('[data-order="halt"]')!.dispatchEvent(new Event('mouseenter'));
    expect(findIn('.rl-tip')?.hidden).toBe(false);
    const keydownAdd = addSpy.mock.calls.find(([type]) => type === 'keydown');
    expect(keydownAdd).toBeDefined();
    const listener = keydownAdd![1];

    hud.destroy();
    // The tip is a descendant of `this.strip`, itself in `this.roots`, and
    // goes down with it -- no node left over for the next mission's HUD to
    // collide with.
    expect(roots.some((root) => document.body.contains(root))).toBe(false);
    expect(document.body.children.length).toBe(before);
    // The SAME listener reference that went on -- proof the one the hover
    // installed is the one that came off, not merely that something did.
    expect(removeSpy).toHaveBeenCalledWith('keydown', listener);
  });
});

// Task 6: the strip's `+N` counts, collapsed into one button that opens the
// in-mission tracker (`main.ts`'s `objectivesPanel` popover).
describe('top strip: the objectives control', () => {
  it('the +N counts are a button, and clicking one opens the tracker', () => {
    const opened: number[] = [];
    const { hud, host } = rig(mission(), { openObjectives: () => opened.push(1) }); // hud.test.ts:66, :93
    hud.onTick();
    const btn = host.querySelector<HTMLButtonElement>('.rl-strip__more');
    expect(btn).not.toBeNull();
    expect(btn?.tagName).toBe('BUTTON');
    btn?.click();
    expect(opened).toEqual([1]);
  });

  it('with nothing left open there is no control at all, not a disabled one', () => {
    const { hud, host } = rig(mission({ objectives: [{ id: 'a', text: 'Done', primary: true, status: 'complete' }] }));
    hud.onTick();
    expect(host.querySelector('.rl-strip__more')).toBeNull();
  });

  // `renderStrip` innerHTMLs `stripBody` four times a second (hud.ts:894). A
  // listener bound to the button itself would be dropped 4 Hz and the first
  // click would land only if it beat the next rebuild.
  it('the control survives a rebuild -- the click is delegated', () => {
    const opened: number[] = [];
    const { hud, host } = rig(mission(), { openObjectives: () => opened.push(1) });
    hud.onTick();
    for (let i = 0; i < 10; i++) hud.onTick();
    host.querySelector<HTMLButtonElement>('.rl-strip__more')?.click();
    expect(opened).toEqual([1]);
  });

  // Fix round 1 (task 6 review, I3): a keyboard/screen-reader user reads the
  // tracker's state off `aria-expanded`, not off the CSS-only `data-open` on
  // the strip -- and since the button is rebuilt at 4 Hz, the attribute has
  // to be read back from `Hud`'s own stored flag on every rebuild rather
  // than written once and left to survive.
  // Fix round 1 (review, minor): a button keeps focus after the click that
  // pressed it, and Space is `jumpToAlert` -- which yields to a focused button
  // (`shouldYieldSpace`), so after one mouse click Space toggled the tracker
  // instead of jumping. A mouse click lets go (`detail > 0`, the same rule
  // the dock's tiles follow); Enter or Space on a focused button arrives as a
  // click with `detail` 0 and keeps it, so the keyboard stays where it was.
  it('lets go of the objectives button after a mouse click, and keeps it after a key press', () => {
    const opened: number[] = [];
    const { host } = rig(mission(), { openObjectives: () => opened.push(1) });
    const btn = (): HTMLButtonElement | null => host.querySelector('.rl-strip__more');
    btn()?.focus(); // what the mousedown before a real click does
    btn()?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(opened).toEqual([1]);
    expect(document.activeElement).not.toBe(btn());

    btn()?.focus();
    btn()?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    expect(opened).toEqual([1, 1]);
    expect(document.activeElement).toBe(btn());
  });

  it('setObjectivesOpen mirrors onto the button\'s own aria-expanded, both ways', () => {
    const { hud, host } = rig(mission());
    hud.onTick();
    const btn = (): HTMLButtonElement | null => host.querySelector('.rl-strip__more');
    expect(btn()?.getAttribute('aria-expanded')).toBe('false');

    hud.setObjectivesOpen(true);
    for (let i = 0; i < 10; i++) hud.onTick();
    expect(btn()?.getAttribute('aria-expanded')).toBe('true');

    hud.setObjectivesOpen(false);
    for (let i = 0; i < 10; i++) hud.onTick();
    expect(btn()?.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('the smaller battle screen (GH-3347)', () => {
  const css = (): string => readFileSync(resolve(process.cwd(), 'packages/app/src/ui/theme.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  /** The declarations of the one rule with exactly this selector. */
  const rule = (selector: string): Map<string, string> => {
    const found = [...css().matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === selector);
    expect(found, selector).toHaveLength(1);
    return new Map(found[0][2].split(';').map((d) => d.split(':').map((x) => x.trim())).filter((d) => d.length === 2) as [string, string][]);
  };

  // jsdom evaluates no media query, so the scale rules are read off the sheet and applied here:
  // `:root[data-battle]` outranks `:root`, and among equals the later rule wins.
  const autoScale = (w: number, h: number, battle: boolean): number => {
    const re = /(?:@media \(min-width: (\d+)px\)(?: and \(min-height: (\d+)px\))? \{\s*)?:root(\[data-battle\])? \{ --ui-scale: ([\d.]+); \}/g;
    let best = { scale: 1, rank: 0 };
    for (const m of css().matchAll(re)) {
      const [, minW, minH, marked, scale] = m;
      if (marked && !battle) continue;
      if (w < Number(minW ?? 0) || h < Number(minH ?? 0)) continue;
      const rank = marked ? 2 : 1;
      if (rank >= best.rank) best = { scale: Number(scale), rank };
    }
    return best.scale;
  };

  it('steps the battle scale by height as well as width, and leaves the menus as they were', () => {
    const sizes = [[1280, 720], [1440, 900], [1920, 1080], [1920, 1200], [2560, 1440], [3440, 1440], [3840, 2160]] as const;
    expect(sizes.map(([w, h]) => autoScale(w, h, true))).toEqual([1, 1, 1, 1.15, 1.15, 1.15, 1.4]);
    expect(sizes.map(([w, h]) => autoScale(w, h, false))).toEqual([1, 1, 1.15, 1.15, 1.4, 1.4, 1.4]);
  });

  it('marks the page while the HUD is up, and an older HUD leaving late keeps the newer mark', () => {
    delete document.documentElement.dataset.battle;
    const first = rig(mission());
    expect(document.documentElement.dataset.battle).toBeDefined();
    const second = rig(mission());
    first.hud.destroy();
    expect(document.documentElement.dataset.battle).toBeDefined();
    second.hud.destroy();
    expect(document.documentElement.dataset.battle).toBeUndefined();
  });

  it('starts the messages below a versus score table while one is up', () => {
    const score = document.createElement('div');
    score.className = 'rl-net-score';
    score.getBoundingClientRect = () => ({ bottom: 131.4 }) as DOMRect;
    document.body.appendChild(score);
    const r = rig(mission());
    const feed = r.host.querySelector<HTMLElement>('.rl-feed')!;
    expect(feed.style.top).toBe('calc(132px + var(--s2))');
    score.hidden = true;
    for (let i = 0; i < 5; i++) r.tick();
    expect(feed.style.top).toBe('');
    score.remove();
  });

  it('keeps the messages at the top right and clear of the commander box', () => {
    const feed = rule('.rl-feed');
    expect(feed.get('position')).toBe('absolute');
    expect(feed.get('right')).toBe('var(--s2)');
    // Below the hold clock's row: the clock starts one --s2 under the strip and is --t-clock tall.
    expect(feed.get('top')).toBe('calc(var(--hud-strip-h) + var(--s2) + var(--t-clock) + var(--s2))');
    expect(rule('.rl-clock').get('top')).toBe('calc(var(--hud-strip-h) + 0.5rem)');
    // Clear of the commander's slot at its widest: the tutorial panel's 32.5rem.
    expect(feed.get('width')).toBe('min(25rem, calc(100vw - min(32.5rem, 55vw) - 4 * var(--s2)))');
    expect(rule('.rl-cmd').get('width')).toBe('min(var(--cmd-w), 55vw)');
    expect([...css().matchAll(/--cmd-w:\s*([^;]+);/g)].map((m) => m[1])).toEqual(['32rem']); // 28rem wrapped a radio line once more
    expect(rule('.rl-notice').get('font-size')).toBe('var(--t-read)'); // moved, not shrunk
  });

  it('draws the chips as small cards with a larger, brighter picture', () => {
    expect(rule('.rl-chip').get('flex-direction')).toBe('column');
    expect(rule('.rl-chip').get('min-width')).toBe('3rem'); // a touch target, 48 px at 1x
    expect(rule('.rl-chip').has('width')).toBe(false);
    expect(rule('.rl-chip .rl-chip__art').get('width')).toBe('2.25rem');
    expect(rule('.rl-chip .rl-chip__art').get('filter')).toContain('brightness(1.35)');
  });

  it('keeps the count on the picture and the loan words inside the card', () => {
    const top = rule('.rl-chip__top');
    expect(top.get('inset-inline')).toBe('1px'); // the row spans the card
    expect(top.get('justify-content')).toBe('space-between'); // role sign and count at opposite corners
    expect(rule('.rl-chip__top > *').get('background')).toBe('var(--panel-bg)');
    const loan = rule('.rl-chip .rl-loan--tab');
    expect(loan.get('position')).toBe('static');
    expect(loan.get('max-width')).toBe('3rem');
    expect(loan.get('white-space')).toBe('normal');
    expect(loan.get('min-width')).toBe('min-content'); // one long word widens the card instead
  });

  it('names each card with today\'s name, hidden from a reader that already has it', () => {
    const world = makeForce();
    const r = clusterRig(() => world.squads, {}, world);
    const chips = [...r.host.querySelectorAll<HTMLElement>('.rl-cluster .rl-chip')];
    expect(chips.length).toBeGreaterThan(0);
    for (const chip of chips) {
      const label = chip.querySelector('.rl-chip__label')!;
      expect(label.textContent).toBe(chip.querySelector('.rl-chip__name .rl-sr-only')!.textContent);
      expect(label.textContent).not.toBe('');
      expect(label.getAttribute('aria-hidden')).toBe('true');
    }
  });

  // jsdom lays nothing out, so the sheet is read. A real layout found what these two declarations guard:
  // a row that may not wrap, or a card with a fixed narrowest width, runs past the row or spills its state word.
  it('shows the names only from 1440 wide; a card never goes under its content and the name gives way', () => {
    expect(rule('.rl-chip__label').get('display')).toBe('none');
    const wide = css().match(/@media \(min-width: 1440px\) \{\s*((?:[^{}]*\{[^{}]*\})*)\s*\}/)?.[1] ?? '';
    const inside = new Map(
      [...wide.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2].replace(/\s+/g, ' ').trim()])
    );
    const few = ':not(:has(> :nth-child(13)))'; // thirteen kinds or more: no names, and the cards are as before
    expect(inside.get(`.rl-cluster[data-view='chips']${few}`)).toBe('min-width: 0;'); // and may still wrap
    expect(inside.get(`.rl-cluster${few} > .rl-chip`)).toBe('flex: 1 1 0; min-width: min-content; max-width: max-content;');
    expect(inside.get(`.rl-cluster${few} .rl-chip__label`)).toBe(
      'display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; overflow: hidden; word-break: break-all; ' +
        'margin-inline: auto; min-width: 3rem; max-width: 7rem; text-align: center; font-size: var(--t-s); line-height: 1.2;'
    );
  });

  it('keeps the commander\'s line under the hold clock while it is up, and only on a narrower window', () => {
    const up = '.rl-cmd:has(~ .rl-clock[data-up]:not([data-hud-hidden]))';
    const narrow = css().match(/@media \(max-width: 1679px\) \{\s*((?:[^{}]*\{[^{}]*\})*)\s*\}/)?.[1] ?? '';
    const inside = new Map(
      [...narrow.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2].replace(/\s+/g, ' ').trim()])
    );
    expect(inside.get(`${up} .rl-cmd__quote`)).toBe('margin-top: var(--s3);');
    expect(inside.get(`${up} .rl-cmd__page`)).toBe('margin-inline-start: 0;');
  });

  it('marks the clock up only while a hold is on, after the commander in the page', () => {
    let state = mission();
    const r = rig(state, { getMission: () => state });
    const clock = r.host.querySelector<HTMLElement>('.rl-clock')!;
    const cmd = r.host.querySelector<HTMLElement>('.rl-cmd')!;
    expect(cmd.compareDocumentPosition(clock) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // the rule uses `~`
    expect(cmd.parentElement).toBe(clock.parentElement);
    expect(clock.dataset.up).toBe('1');
    state = mission({ objectives: [] });
    for (let i = 0; i < 5; i++) r.tick();
    expect(clock.style.display).toBe('none');
    expect(clock.hasAttribute('data-up')).toBe(false);
  });

  it('gives the hint a place beside the cards, not a row of its own', () => {
    expect(rule('.rl-sel__cards > .rl-cluster[data-view] + .rl-hint').get('flex')).toBe('1 1 8rem');
    const world = makeForce();
    let picked: number[] = world.squads;
    const r = clusterRig(() => picked, {}, world);
    const cluster = r.host.querySelector<HTMLElement>('.rl-cluster')!;
    expect(cluster.dataset.view).toBe('chips');
    picked = [world.at];
    for (let i = 0; i < 5; i++) r.tick();
    expect(cluster.dataset.view).toBe('card');
    picked = [];
    for (let i = 0; i < 5; i++) r.tick();
    expect(cluster.dataset.view).toBeUndefined();
  });

  it('keeps both button rows in one wrapping line', () => {
    const r = clusterRig(() => []);
    const rows = r.host.querySelector('.rl-sel__orders')!;
    expect([...rows.children].map((c) => c.className)).toEqual(['rl-orders rl-orders--formation', 'rl-orders']);
    expect(rule('.rl-sel__orders,\n.rl-sel__cards').get('flex-wrap')).toBe('wrap');
  });

  it('keeps the unit name and the quiet state off the card, but in it for a screen reader and on the tip', () => {
    const world = makeForce();
    const r = clusterRig(() => [...world.squads, world.at], {}, world);
    const chip = r.chips()[0];
    const name = chip.querySelector('.rl-chip__name > span:not(.rl-badge)')!;
    expect(name.textContent).toBe('Rifle Squad');
    expect(name.classList.contains('rl-sr-only')).toBe(true);
    const status = chip.querySelector('.rl-chip__status')!;
    expect(status.textContent).toBe('holding');
    expect(status.classList.contains('rl-sr-only')).toBe(true);
    chip.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    const tip = document.querySelector('.rl-tip')!.textContent!;
    expect(tip).toContain('Rifle Squad ×2');
    expect(tip).toContain('holding');
  });

  it('keeps a combat state on the card', () => {
    const world = makeForce();
    world.sim.state.pinned[world.squads[0]] = 1;
    const r = clusterRig(() => [...world.squads, world.at], {}, world);
    const status = r.chips()[0].querySelector('.rl-chip__status')!;
    expect(status.textContent).toContain('1 PINNED');
    expect(status.classList.contains('rl-sr-only')).toBe(false);
  });
});

describe('the strip tooltips (final review, C1/C2)', () => {
  // C1: `.rl-strip` is `pointer-events: none` furniture, re-enabled only for
  // `a`/`button` -- so the five `[data-tip]` spans (Conduct, Logistics,
  // Intel, Pinned, Broken) never received a real hover at all; only a test
  // dispatching `mouseover` directly on the element, bypassing hit-testing,
  // could ever show one. Same disk-read shape as "the chip name slot" above.
  //
  // Falsified by hand: deleting the `.rl-strip [data-tip]` rule turns this
  // red.
  it('re-enables pointer events on the strip field tooltip triggers', () => {
    const css = readFileSync(resolve(process.cwd(), 'packages/app/src/ui/theme.css'), 'utf8');
    let found = false;
    for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = rule[1].replace(/\/\*[\s\S]*?\*\//g, '').trim();
      if (!selector.includes('.rl-strip [data-tip]')) continue;
      found = true;
      const pointerEvents = /pointer-events\s*:\s*([^;]+);/.exec(rule[2]);
      expect(pointerEvents?.[1].trim()).toBe('auto');
    }
    expect(found).toBe(true);
  });

  // C1: a keyboard/touch player has no `mouseover` at all, and the delegated
  // `focusin` path in `bindDelegatedTip` only fires for an element that can
  // actually TAKE focus -- a bare `<span data-tip>` cannot without
  // `tabindex="0"`, so every field beyond Conduct was unreachable by
  // keyboard even after C1's pointer-events fix landed for the mouse.
  //
  // Falsified by hand: dropping `tabindex="0"` from any one of the five
  // spans in `renderStrip` turns this red.
  it('makes every strip field tooltip trigger focusable', () => {
    const r = rig(mission({ roe: 80, logistics: 410, logisticsRate: 120, intel: 40 }));
    r.sim.state.pinned[r.ids[0]] = 1;
    r.sim.state.routed[r.ids[1]] = 1;
    r.sim.state.pinned[r.ids[1]] = 1;
    for (let i = 0; i < 5; i++) r.tick();

    const tipped = [...r.host.querySelectorAll<HTMLElement>('.rl-strip [data-tip]')];
    const keys = tipped.map((el) => el.dataset.tip).sort();
    expect(keys).toEqual(['broken', 'conduct', 'intel', 'logistics', 'pinned']);
    for (const el of tipped) expect(el.tabIndex).toBe(0);
  });

  // Task 4 (GH-262): one explanation, reachable from all three surfaces a
  // pinned unit shows up on -- the strip's aggregate count (nothing
  // selected), the single-unit card's PINNED flag (one selected), and the
  // chip's status line (more than one selected). Same text everywhere, so a
  // player who learns what pinned means from any one of them has it for
  // the other two.
  //
  // Final fix wave (GH-262): tightened from a `toMatch` on one fragment to
  // an exact-text equality check across all three surfaces, plus the two
  // corrected phrases from the Task 4 review ruling ("holding fire and
  // barely moving" in place of "holding in place and holding fire";
  // "pinned continuously for about 10 seconds breaks and routs" in place
  // of the "stays under fire" phrasing). The strip used to read a SEPARATE
  // key, `hud.strip.pinned.tip`, which drifted from the card/chip key
  // (`hud.pinned.explain`) -- a `toMatch` on a short fragment could not see
  // that, since both keys shared the fragment while differing elsewhere.
  //
  // Falsified by hand: before the fix, the strip's text (from the old
  // `hud.strip.pinned.tip` key, still saying "holding in place and holding
  // fire" / "stays under fire about 10 seconds") differed from the card's
  // and chip's (`hud.pinned.explain`), so `texts[0]` !== `texts[1]` failed
  // this test red.
  it('explains pinned identically on the strip, the card flag and the chip status', () => {
    const sel: number[] = [];
    const r = rig(mission(), { getSelection: () => sel });
    r.sim.state.pinned[r.ids[0]] = 1;
    const texts: string[] = [];
    for (const selection of [[], [r.ids[0]], [r.ids[0], r.ids[1]]]) {
      sel.splice(0, sel.length, ...selection);
      for (let i = 0; i < 5; i++) r.tick();
      const el = r.host.querySelector<HTMLElement>(
        selection.length === 1
          ? '.rl-card__cond [data-tip="pinned"]'
          : selection.length === 2
            ? '.rl-chip__status[data-tip="pinned"]'
            : '.rl-strip [data-tip="pinned"]'
      )!;
      el.dispatchEvent(new Event('mouseover', { bubbles: true }));
      texts.push(r.host.querySelector<HTMLElement>('.rl-tip')!.textContent ?? '');
      closeTip();
    }
    expect(texts[0]).toBe(texts[1]);
    expect(texts[1]).toBe(texts[2]);
    expect(texts[0]).toMatch(/holding fire and barely moving/);
    expect(texts[0]).toMatch(/pinned continuously for about 10 seconds breaks and routs/);
  });
});

describe('the strip tooltip element (final review, C2)', () => {
  // C2: `.rl-strip` sets `white-space: nowrap` and `.rl-tip` is
  // `position: fixed`, which does not cut the inheritance chain -- every
  // strip tooltip rendered as one unbroken line running off its own
  // 14.375rem box instead of wrapping.
  //
  // Falsified by hand: removing the `white-space: normal;` declaration from
  // `.rl-tip` turns this red.
  it('lets the tip text wrap instead of running off the box', () => {
    const css = readFileSync(resolve(process.cwd(), 'packages/app/src/ui/theme.css'), 'utf8');
    let found = false;
    for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = rule[1].replace(/\/\*[\s\S]*?\*\//g, '').trim();
      if (selector !== '.rl-tip') continue;
      found = true;
      // The rule's own body carries a comment that mentions `white-space:
      // nowrap` in prose (explaining what this declaration overrides) --
      // stripped first so the regex below cannot match inside it.
      const body = rule[2].replace(/\/\*[\s\S]*?\*\//g, '');
      const whiteSpace = /white-space\s*:\s*([^;]+);/.exec(body);
      expect(whiteSpace?.[1].trim()).toBe('normal');
    }
    expect(found).toBe(true);
  });
});

// Shell upgrade Phase 3, Task 10. `renderStrip` put three mission-authored
// strings straight into `innerHTML`: the mission's `name`, the shown
// primary's `text`, and a deadline objective's `text` (the third sink, which
// the plan missed and the pre-flight scan found). All three can also come
// from a translator's `data/locales/<lang>/missions.json` overlay. Every input
// below renders WRONG before the fix -- an entity that decodes, a tag that
// opens -- rather than a bare `&`, which a parser already shows literally and
// which would pass with or without escaping (pre-flight M7).
describe('the strip and the feed show what a mission authored as text', () => {
  it('shows an entity-shaped mission name as the characters it was authored with', () => {
    const r = rig(mission({ name: 'Fish &amp; Chips' }));
    expect(r.host.querySelector('.rl-strip__name')?.textContent).toBe('Fish &amp; Chips');
  });

  // Green before the fix too -- `escapeAttr` escaped `"` -- and kept because
  // it is what the consolidation could break: `hud.ts`'s old TEXT body did not
  // escape `"`, and choosing it as "the one" would end this attribute early.
  it('keeps the campaign tooltip whole when it carries a double quote', () => {
    const r = rig(mission({ campaign: 'Roster 9 · "Conduct" 82' }));
    expect(r.host.querySelector('.rl-strip__name')?.getAttribute('title')).toBe('Roster 9 · "Conduct" 82');
  });

  it('does not let the shown objective open a tag', () => {
    const r = rig(
      mission({ objectives: [{ id: 'hold', text: 'Hold <i>the</i> line', primary: true, status: 'active' }] })
    );
    const row = r.host.querySelector('[data-obj="hold"]');
    expect(row?.querySelector('i')).toBeNull();
    expect(row?.textContent).toContain('Hold <i>the</i> line');
  });

  it('does not let a deadline objective open a tag either -- the third sink', () => {
    const r = rig(
      mission({
        objectives: [
          { id: 'hold', text: 'Hold the line', primary: true, status: 'active' },
          { id: 'raze', type: 'raze', text: 'Raze <i>the</i> cache', primary: true, status: 'active', ticksLeft: 200 * 20 },
        ],
      })
    );
    const row = r.host.querySelector('.rl-strip__deadline');
    expect(row?.getAttribute('data-obj')).toBe('raze');
    expect(row?.querySelector('i')).toBeNull();
    expect(row?.textContent).toContain('Raze <i>the</i> cache');
  });

  // `hud.note` takes HTML by name and keeps doing so -- its callers pass
  // catalogue markup. What is tested is the CALL SITE's output (M7): the lost-
  // unit alert used to be `t(a.line.key, a.line.params)` inline in `main.ts`,
  // with `{name}` a unit's display name from `data/units/*.json`, unescaped.
  it('names a lost unit in the feed as text, and keeps the catalogue\'s own markup', () => {
    const r = rig(mission());
    r.hud.note(...alertNotice({ key: 'alert.unitLost', params: { name: '<i>Doobi</i>', n: 1 }, tone: 'bad' }));
    const line = r.host.querySelector('.rl-notice');
    expect(line?.querySelector('i')).toBeNull();
    expect(line?.textContent).toContain('<i>Doobi</i>');
    expect(line?.querySelector('b')?.textContent).toBe('lost');
  });
});

// Final review of shell-upgrade Phase 3, ruling 5. Task 10 escaped what a
// MISSION authors; a unit's display NAME comes from the catalogue
// (`data/units/*.json`) and still reached `innerHTML` raw at five sinks: the
// projected-fire row and its target, the selection chip, the chip's tooltip
// and the single-unit card. No shipped name carries `<` or `&`, so nothing a
// player could see was wrong -- but a name is data, the unit schema does not
// forbid either character, and a locale overlay for unit names is the named
// next step (CLAUDE.md, "Unit names ... have no overlay yet"). Each name
// below renders WRONG unescaped: an entity that decodes and a tag that opens
// (pre-flight M7's rule -- a bare `&` shows literally and would pass anyway).
describe('catalogue names reach the HUD as text', () => {
  const OURS = 'Fish &amp; <i>Chips</i>';
  const THEIRS = 'Cell &lt;7&gt; <b>Nord</b>';

  /** Two of ours (a chip needs two), one of theirs three tiles off. */
  function namedWorld(): { sim: Sim; ours: number[]; theirs: number } {
    const sim = new Sim({ seed: 1, width: 16, height: 16, capacity: 8 });
    const base = units.inf_squad as unknown as UnitTypeJson;
    const oursT = sim.addUnitType({ ...base, id: 'x_ours', name: OURS });
    const theirsT = sim.addUnitType({ ...base, id: 'x_theirs', name: THEIRS });
    const ours = [sim.spawn(oursT, 0, fx.from(2), fx.from(2)), sim.spawn(oursT, 0, fx.from(2), fx.from(3))];
    const theirs = sim.spawn(theirsT, 1, fx.from(5), fx.from(2));
    return { sim, ours, theirs };
  }

  function namedHud(sim: Sim, sel: () => number[], hover = -1): HTMLElement {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const hud = new Hud(host, {
      sim,
      getSelection: sel,
      getMission: () => null,
      hoverStructure: () => -1,
      hoverEntity: () => hover,
      gameVersion: '0.1',
      commander: TEST_COMMANDER,
    });
    // One content tick: `onTick` renders on every fifth call.
    for (let i = 0; i < 5; i++) hud.onTick();
    return host;
  }

  it('the selection chip', () => {
    const w = namedWorld();
    const host = namedHud(w.sim, () => w.ours);
    const name = host.querySelector('.rl-chip__name > span:not(.rl-badge)');
    expect(name?.querySelector('i')).toBeNull();
    expect(name?.textContent).toBe(OURS);
  });

  it('the chip\'s tooltip', () => {
    const w = namedWorld();
    const host = namedHud(w.sim, () => w.ours);
    host.querySelector('.rl-chip__name > span')?.dispatchEvent(new Event('mouseover', { bubbles: true }));
    const tip = host.querySelector<HTMLElement>('.rl-tip');
    expect(tip?.hidden).toBe(false);
    expect(tip?.querySelector('i')).toBeNull();
    expect(tip?.textContent).toContain(OURS);
    closeTip();
  });

  it('the single-unit card', () => {
    const w = namedWorld();
    const host = namedHud(w.sim, () => [w.ours[0]]);
    const name = host.querySelector('.rl-card__name');
    expect(name?.querySelector('i')).toBeNull();
    expect(name?.textContent).toBe(OURS);
  });

  it('the projected-fire row and its target', () => {
    const w = namedWorld();
    // Tick until the shooter has identified the target -- the row is drawn
    // only for a shot, never for `unidentified`.
    for (let t = 0; t < 200 && w.sim.projectHit(w.ours[0], w.theirs).kind !== 'shot'; t++) w.sim.tick();
    expect(w.sim.projectHit(w.ours[0], w.theirs).kind, 'premise: a shot to draw a row for').toBe('shot');
    const host = namedHud(w.sim, () => [w.ours[0]], w.theirs);
    const fire = host.querySelector<HTMLElement>('.rl-fire');
    expect(fire?.style.display).not.toBe('none');
    expect(fire?.querySelector('i')).toBeNull();
    expect(fire?.querySelector('.rl-label b')).toBeNull();
    expect(fire?.querySelector('.rl-label')?.textContent).toContain(THEIRS);
    expect(fire?.textContent).toContain(OURS);
  });
});

// Shell upgrade Phase 3, Task 10, second half (R-9: the Phase 2 deferral
// HANDOVER assigns here). `renderStrip` innerHTMLs `stripBody`/`stripInfo`
// four times a second, so keyboard focus on any strip field lasted 250 ms at
// most: the element holding it was destroyed and focus fell to <body>. The
// strip now remembers the focused control's STABLE key -- its `data-obj`, its
// `data-tip`, or the objectives button's own attribute -- and focuses the
// node carrying the same key after the swap. Never an index (M8).
describe('the strip does not eat the keyboard', () => {
  /** One 4 Hz rebuild: `onTick` renders the strip on every fifth call. */
  const rebuild = (r: Rig): void => {
    for (let i = 0; i < 5; i++) r.tick();
  };

  it('keeps focus on the same field, objective or control across rebuilds', () => {
    const m = mission({ roe: 80, logistics: 410, intel: 40 });
    const r = rig(m);
    for (const sel of [
      '[data-tip="conduct"]',
      '[data-tip="logistics"]',
      '[data-tip="intel"]',
      '[data-obj="hold_west"]',
      '.rl-strip__more',
    ]) {
      const before = r.host.querySelector<HTMLElement>(sel);
      before?.focus();
      expect(document.activeElement, `${sel} takes focus at all`).toBe(before);
      // Both runs must have something new to draw, or (fix round 1) the
      // rebuild keeps the node it has and this would prove nothing.
      for (let i = 0; i < 2; i++) {
        m.roe = (m.roe ?? 80) - 1;
        m.logistics = (m.logistics ?? 410) + 1;
        rebuild(r);
      }
      const after = r.host.querySelector<HTMLElement>(sel);
      // Not the same node: the rebuild really happened, so this cannot pass
      // by the strip simply not having been touched.
      expect(after, `${sel} was rebuilt`).not.toBe(before);
      expect(document.activeElement, `${sel} still has focus`).toBe(after);
    }
  });

  // M8. Two primaries, the second a failable deadline. The strip shows the
  // first as its primary and gives the deadline its own row AFTER it.
  // Completing the first promotes the deadline to the primary row, one place
  // earlier, and the deadline row goes away. A restore by position -- the nth
  // keyed control, or the nth objective row -- lands on a different control
  // or on none, and only a restore by the objective's own id holds.
  it('keeps focus on an objective by its own id when completing another reorders the rows', () => {
    const m = mission({
      objectives: [
        { id: 'take_ridge', text: 'Take the ridge', primary: true, status: 'active' },
        { id: 'raze_cache', type: 'raze', text: 'Raze the cache', primary: true, status: 'active', ticksLeft: 200 * 20 },
      ],
    });
    const r = rig(m);
    const keyed = (): HTMLElement[] => [
      ...r.host.querySelectorAll<HTMLElement>('.rl-strip [data-obj], .rl-strip [data-tip], .rl-strip [data-open-objectives]'),
    ];
    const cache = r.host.querySelector<HTMLElement>('[data-obj="raze_cache"]');
    expect(cache?.classList.contains('rl-strip__deadline')).toBe(true);
    const placeBefore = cache ? keyed().indexOf(cache) : -1;
    cache?.focus();
    expect(document.activeElement).toBe(cache);

    m.objectives[0].status = 'complete';
    rebuild(r);

    const now = r.host.querySelector<HTMLElement>('[data-obj="raze_cache"]');
    // The reorder the test exists for, asserted rather than assumed.
    expect(now?.classList.contains('rl-strip__deadline')).toBe(false);
    expect(now ? keyed().indexOf(now) : -1).toBeLessThan(placeBefore);
    expect(document.activeElement).toBe(now);
  });

  it('lets focus go when the control it was on is gone, rather than handing it to a neighbour', () => {
    const m = mission({
      objectives: [
        { id: 'take_ridge', text: 'Take the ridge', primary: true, status: 'active' },
        { id: 'hold_town', text: 'Hold the town', primary: true, status: 'active' },
      ],
    });
    const r = rig(m);
    r.host.querySelector<HTMLElement>('[data-obj="take_ridge"]')?.focus();
    expect(document.activeElement?.getAttribute('data-obj')).toBe('take_ridge');

    m.objectives[0].status = 'complete';
    rebuild(r);

    expect(r.host.querySelector('[data-obj="take_ridge"]')).toBeNull();
    expect(r.host.querySelector('[data-obj="hold_town"]')).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  // The strip is rebuilt 4 Hz for the whole mission; a restore that fires when
  // focus is somewhere else takes the keyboard off the battlefield 4 Hz.
  it('does not take the keyboard back once it has left the strip', () => {
    const r = rig(mission({ roe: 80 }));
    r.host.querySelector<HTMLElement>('[data-tip="conduct"]')?.focus();
    rebuild(r);
    expect(document.activeElement?.getAttribute('data-tip')).toBe('conduct');

    // Outside the strip, and carrying the SAME key -- the HUD's own selection
    // chips carry `data-tip` too -- so neither a key remembered from before
    // nor a restore that skips the "was it in the strip" check can pass.
    const outside = document.createElement('span');
    outside.tabIndex = 0;
    outside.dataset.tip = 'conduct';
    document.body.appendChild(outside);
    try {
      outside.focus();
      rebuild(r);
      rebuild(r);
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });

  // Fix round 1 (review, Important). The restore's `focus()` fires `focusin`,
  // and the strip's delegated tip opens on `focusin` -- so a field the MOUSE
  // had clicked (it has `tabindex`, so a click focuses it) re-opened its tip
  // on every rebuild after the pointer left, and kept it open until the
  // player clicked the battlefield. Two answers: a rebuild with nothing new
  // to draw keeps the node it already has, and one that does replace it hands
  // focus over without opening a tip the old node did not have open.
  const tip = (r: Rig): HTMLElement | null => r.host.querySelector<HTMLElement>('.rl-tip');
  const pointerLeaves = (el: HTMLElement | null): void => {
    el?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
  };

  it('does not re-open a tip the pointer closed, when nothing changed', () => {
    const r = rig(mission({ roe: 80 }));
    const conduct = r.host.querySelector<HTMLElement>('[data-tip="conduct"]');
    conduct?.focus();
    pointerLeaves(conduct);
    rebuild(r);
    rebuild(r);
    expect(tip(r)?.hidden).toBe(true);
  });

  it('keeps the very node, not a copy, when a rebuild has nothing new to draw', () => {
    const m = mission({ roe: 80, logistics: 410, intel: 40 });
    const r = rig(m);
    const conduct = r.host.querySelector<HTMLElement>('[data-tip="conduct"]');
    conduct?.focus();
    rebuild(r);
    rebuild(r);
    expect(r.host.querySelector('[data-tip="conduct"]')).toBe(conduct);
    expect(document.activeElement).toBe(conduct);
    // The two runs are judged separately: new logistics repaints the right
    // half and leaves the left half's nodes -- and the focus on one -- alone.
    m.logistics = 411;
    rebuild(r);
    expect(r.host.querySelector('[data-tip="logistics"]')?.textContent).toContain('411');
    expect(r.host.querySelector('[data-tip="conduct"]')).toBe(conduct);
  });

  it('does not re-open a tip the pointer closed, when the field did change', () => {
    const m = mission({ roe: 80 });
    const r = rig(m);
    const conduct = r.host.querySelector<HTMLElement>('[data-tip="conduct"]');
    conduct?.focus();
    pointerLeaves(conduct);
    expect(tip(r)?.hidden).toBe(true);
    m.roe = 79;
    rebuild(r);
    m.roe = 78;
    rebuild(r);
    const now = r.host.querySelector<HTMLElement>('[data-tip="conduct"]');
    expect(now).not.toBe(conduct);
    expect(document.activeElement).toBe(now);
    expect(tip(r)?.hidden).toBe(true);
    // Quiet for the restore only: the player's own next hover still opens it.
    // A quiet flag left set would leave every strip tip dead for the mission.
    now?.dispatchEvent(new Event('mouseover', { bubbles: true }));
    expect(tip(r)?.hidden).toBe(false);
  });

  // The other half of the same rule: a tip that WAS open on the focused field
  // follows it to the new node. jsdom fires no `focusout` when `innerHTML`
  // removes the focused node, and some engines do -- which closes the tip
  // before the successor is focused, so `refreshStripTip` has nothing left to
  // re-point and only the restore itself can put it back. The wrapper below
  // installs that engine behaviour for the length of the test.
  it('carries a tip that was open over to the new node, even where removal fires focusout', () => {
    const m = mission({ roe: 80 });
    const r = rig(m);
    withFocusoutOnRemoval(() => {
      r.host.querySelector<HTMLElement>('[data-tip="conduct"]')?.focus();
      expect(tip(r)?.hidden).toBe(false);
      m.roe = 79;
      rebuild(r);
    });
    const now = r.host.querySelector<HTMLElement>('[data-tip="conduct"]');
    expect(document.activeElement).toBe(now);
    expect(tip(r)?.hidden).toBe(false);
    expect(now?.getAttribute('aria-describedby')).toBe(tip(r)?.id);
  });
});

/** For the length of `body`, fire `focusout` on the focused element whenever
 *  an `innerHTML` write is about to remove it -- what some engines do and
 *  jsdom does not. Restores the real accessor however `body` exits. */
function withFocusoutOnRemoval(body: () => void): void {
  const real = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  const get = real?.get;
  const set = real?.set;
  if (!real || !get || !set) throw new Error('no innerHTML accessor on Element.prototype');
  Object.defineProperty(Element.prototype, 'innerHTML', {
    configurable: true,
    enumerable: real.enumerable,
    get(this: Element): string {
      return get.call(this);
    },
    set(this: Element, html: string) {
      const active = document.activeElement;
      if (active !== null && active !== this && this.contains(active)) {
        active.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
      }
      set.call(this, html);
    },
  });
  try {
    body();
  } finally {
    Object.defineProperty(Element.prototype, 'innerHTML', real);
  }
}

describe('the single-unit card — kit (WP-S3g §3.4, D2)', () => {
  const summary = (over: Partial<KitSummary> = {}): KitSummary => ({
    level: 1,
    maxed: false,
    pips: [
      { track: 'armour', owned: 2, length: 3 },
      { track: 'sensors', owned: 1, length: 3 },
      { track: 'firepower', owned: 0, length: 3 },
    ],
    hpKit: 750,
    spent: 385,
    total: 1655,
    branches: [],
    ...over,
  });

  it('draws all three tracks’ pips and the kit’s share of the hit points', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], { kitOf: () => summary() }, world);
    const card = r.host.querySelector('.rl-card');
    expect(card?.querySelectorAll('.rl-card__kit .rl-kit-pips__col')).toHaveLength(3);
    expect(card?.querySelector('.rl-card__hp')?.textContent).toMatch(/ · \+750 kit$/);
  });

  it('draws a fresh account’s card exactly as it did before', () => {
    const a = makeForce();
    const cardA = clusterRig(() => [a.namer], {}, a).host.querySelector('.rl-card');
    const plain = cardA?.innerHTML;
    const b = makeForce();
    const cardB = clusterRig(() => [b.namer], { kitOf: () => summary({ level: 0, hpKit: 0, spent: 0 }) }, b).host.querySelector(
      '.rl-card'
    );
    const zero = cardB?.innerHTML;
    expect(zero).toBe(plain);
    expect(cardA?.querySelector('.rl-kit-host')).toBeNull();
    expect(cardA?.querySelector('.rl-kit-icon')).toBeNull();
    expect(cardB?.querySelector('.rl-kit-host')).toBeNull();
    expect(cardB?.querySelector('.rl-kit-icon')).toBeNull();
  });

  it('never marks a unit the player does not command', () => {
    const world = makeForce();
    const enemy = world.sim.spawn(world.sim.state.typeIdx[world.namer], 1, fx.from(6), fx.from(6));
    const r = clusterRig(() => [enemy], { kitOf: () => summary() }, world);
    expect(r.host.querySelector('.rl-card .rl-kit-pips')).toBeNull();
    expect(r.host.querySelector('.rl-card__hp')?.textContent).not.toContain('kit');
  });

  it('a seat on side 1 reads its own kit for its own unit, and none for side 0\'s of the same id', () => {
    // Per-seat kit (Task 5): in a versus room side 1's kitted type shares side
    // 0's id, so `kitOf` (the viewer's side's table) must be asked only about
    // an OWN unit -- asked about side 0's namer it would mark side 0 with side
    // 1's kit.
    const world = makeForce();
    world.sim.state.side[world.namer] = 1;
    const own = clusterRig(() => [world.namer], { viewer: 1, kitOf: () => summary() }, world);
    expect(own.host.querySelector('.rl-card .rl-kit-pips')).not.toBeNull();
    expect(own.host.querySelector('.rl-card__hp')?.textContent).toMatch(/ · \+750 kit$/);
    const foe = makeForce();
    const r = clusterRig(() => [foe.namer], { viewer: 1, kitOf: () => summary() }, foe);
    expect(r.host.querySelector('.rl-card .rl-kit-pips')).toBeNull();
    expect(r.host.querySelector('.rl-card__hp')?.textContent).not.toContain('kit');
  });
});

describe('the split corner star on the chip and the card (GH-1994)', () => {
  const fork = { track: 'sensors', pick: 1 as const, label: 'garage.branch.ifv_namer.stabilised_sight' };
  const summaryOf = (branches: readonly (typeof fork)[]): KitSummary => ({
    level: 3,
    maxed: false,
    pips: [
      { track: 'armour', owned: 3, length: 3 },
      { track: 'sensors', owned: 3, length: 3 },
      { track: 'firepower', owned: 0, length: 3 },
    ],
    hpKit: 10,
    spent: 1,
    total: 2,
    branches,
  });
  const levels = (): ((t: string) => KitLevel) => () => 3;

  it('splits the corner star on an own unit\'s chip, announcing the branch by name', () => {
    const world = makeForce();
    const r = clusterRig(() => [...world.squads, world.namer], { kitLevelOf: levels(), kitOf: () => summaryOf([fork]) }, world);
    const chip = r.chips().find((c) => c.dataset.type === 'ifv_namer');
    const sign = chip?.querySelector<HTMLElement>('.rl-kit-icon');
    expect(sign?.dataset.branch).toBe('1');
    expect(sign?.getAttribute('aria-label')).toBe('Kit III, Stabilised sight');
  });

  it('splits it on the single-unit card too, as the aria-hidden copy', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], { kitLevelOf: levels(), kitOf: () => summaryOf([fork]) }, world);
    const sign = r.host.querySelector<HTMLElement>('.rl-card .rl-kit-icon');
    expect(sign?.dataset.branch).toBe('1');
    expect(sign?.getAttribute('aria-hidden')).toBe('true');
  });

  it('draws today\'s star with no branch, and never marks a unit the viewer does not command', () => {
    const a = makeForce();
    const plain = clusterRig(() => [a.namer], { kitLevelOf: levels(), kitOf: () => summaryOf([]) }, a).host.querySelector('.rl-card')?.innerHTML;
    const b = makeForce();
    const none = clusterRig(() => [b.namer], { kitLevelOf: levels() }, b).host.querySelector('.rl-card')?.innerHTML;
    expect(plain).toContain('rl-kit-icon');
    expect(plain).not.toContain('data-branch');
    expect(none).not.toContain('data-branch');
    const foe = makeForce();
    const enemy = foe.sim.spawn(foe.sim.state.typeIdx[foe.namer], 1, fx.from(6), fx.from(6));
    const r = clusterRig(() => [enemy], { kitLevelOf: levels(), kitOf: () => summaryOf([fork]) }, foe);
    expect(r.host.querySelector('.rl-kit-icon')).toBeNull();
  });
});

describe('"On loan" on the card and the chip (F3 Task 8, C2)', () => {
  const lent = (...ids: number[]): ((id: number) => boolean) => {
    const set = new Set(ids);
    return (id) => set.has(id);
  };
  const chipOf = (r: ClusterRig, type: string): HTMLElement | undefined =>
    r.chips().find((c) => c.dataset.type === type);
  const tab = (c: HTMLElement | undefined): HTMLElement | null =>
    c?.querySelector<HTMLElement>('.rl-loan') ?? null;

  it('stamps the card of a lent unit, right after the name, and not the card of an owned one', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], { isOnLoan: lent(world.namer) }, world);
    const name = r.host.querySelector('.rl-card__name');
    const stamp = r.host.querySelector<HTMLElement>('.rl-card .rl-loan');
    expect(stamp?.textContent).toBe(en['hud.onLoan']);
    expect(name?.nextElementSibling).toBe(stamp);
    expect(stamp?.classList.contains('rl-loan--tab')).toBe(false);
    const w2 = makeForce();
    const owned = clusterRig(() => [w2.namer], { isOnLoan: lent() }, w2);
    expect(owned.host.querySelector('.rl-loan')).toBeNull();
  });

  it('gives the card stamp a reachable reason: a delegated, focusable tip that survives the 4 Hz rebuild', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], { isOnLoan: lent(world.namer) }, world);
    const stamp = (): HTMLElement => r.host.querySelector<HTMLElement>('.rl-card .rl-loan')!;
    expect(stamp().dataset.tip).toBe('onLoan');
    expect(stamp().getAttribute('tabindex')).toBe('0');
    expect(stamp().hasAttribute('title')).toBe(false);
    stamp().dispatchEvent(new Event('mouseover', { bubbles: true }));
    expect(r.host.querySelector<HTMLElement>('.rl-tip')?.textContent).toContain(en['hud.onLoan.tip']);
    // The 4 Hz rebuild PATCHES the card in place: the stamp is the same node
    // and keeps focus, so nothing is re-announced (S-F polish, Task 2).
    const before = stamp();
    before.focus(); // focusin opens the tip...
    closeTip(); // ...which the player then dismisses; focus stays.
    expect(document.activeElement).toBe(before);
    for (let i = 0; i < 5; i++) r.tick();
    expect(stamp()).toBe(before);
    expect(document.activeElement).toBe(before);
    // ...and no tip was opened that the player had not asked for.
    expect(r.host.querySelector<HTMLElement>('.rl-tip')?.hidden).toBe(true);
  });

  it('keeps the stamp node, its focus and its open tip while the card changes under it (no focusout, no re-announce)', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], { isOnLoan: lent(world.namer) }, world);
    const cluster = r.host.querySelector<HTMLElement>('.rl-cluster')!;
    const stamp = (): HTMLElement => r.host.querySelector<HTMLElement>('.rl-card .rl-loan')!;
    const hp = (): string => r.host.querySelector('.rl-card__hp')?.textContent ?? '';
    const before = stamp();
    before.focus(); // opens the tip
    const tipEl = r.host.querySelector<HTMLElement>('.rl-tip')!;
    expect(tipEl.hidden).toBe(false);
    const hpBefore = hp();
    let focusouts = 0;
    cluster.addEventListener('focusout', () => focusouts++);
    world.sim.state.hp[world.namer] = Math.round(world.sim.state.hp[world.namer] / 2);
    for (let i = 0; i < 5; i++) r.tick();
    expect(hp()).not.toBe(hpBefore); // the card really did change
    expect(stamp()).toBe(before);
    expect(document.activeElement).toBe(before);
    expect(focusouts).toBe(0);
    // The patch does not strip the attribute the tip machinery put on the node.
    expect(tipEl.hidden).toBe(false);
    expect(before.getAttribute('aria-describedby')).toBe(tipEl.id);
  });

  it('draws the right card when the selection moves to a unit of another type', () => {
    const world = makeForce();
    let pick = world.namer;
    const r = clusterRig(() => [pick], {}, world);
    const name = (): string => r.host.querySelector('.rl-card__name')?.textContent ?? '';
    const namerName = name();
    pick = world.at;
    for (let i = 0; i < 5; i++) r.tick();
    expect(name()).not.toBe(namerName);
    expect(r.host.querySelectorAll('.rl-card')).toHaveLength(1);
    // The patched card is byte-for-byte what a fresh render of that unit draws.
    const fresh = clusterRig(() => [world.at], {}, world);
    expect(r.host.querySelector('.rl-card')?.innerHTML).toBe(fresh.host.querySelector('.rl-card')?.innerHTML);
  });

  it('refocuses a flag the patch could not keep, by its tip key, quietly', () => {
    const world = makeForce();
    let named = false;
    const r = clusterRig(
      () => [world.namer],
      {
        isOnLoan: lent(world.namer),
        // A callsign appears above the stamp: every sibling shifts one place,
        // so the positional patch hands the stamp's node a different job.
        rosterEntryOf: (id) => (named && id === world.namer ? { type: 'ifv_namer', veterancy: 0, name: 'Keshet' } : undefined),
      },
      world
    );
    const stamp = (): HTMLElement => r.host.querySelector<HTMLElement>('.rl-card .rl-loan')!;
    const before = stamp();
    before.focus();
    closeTip();
    named = true;
    for (let i = 0; i < 5; i++) r.tick();
    expect(r.host.querySelector('.rl-card__callsign')).not.toBeNull();
    expect(stamp()).not.toBe(before); // the old node now plays another part...
    expect(stamp().dataset.tip).toBe('onLoan');
    expect(document.activeElement).toBe(stamp()); // ...and focus followed the flag, by key
    expect(r.host.querySelector<HTMLElement>('.rl-tip')?.hidden).toBe(true);
  });

  it('closes the tip of a hovered flag that stops being that flag (no stale tip or aria-describedby)', () => {
    const world = makeForce();
    world.sim.state.pinned[world.namer] = 1;
    const r = clusterRig(() => [world.namer], {}, world);
    const flag = r.host.querySelector<HTMLElement>('.rl-card [data-tip="pinned"]')!;
    flag.dispatchEvent(new Event('mouseover', { bubbles: true }));
    const tipEl = r.host.querySelector<HTMLElement>('.rl-tip')!;
    expect(tipEl.hidden).toBe(false);
    expect(flag.getAttribute('aria-describedby')).toBe(tipEl.id);
    // Recovers to "Suppressed": a state span stays at the same place, with no tip.
    world.sim.state.pinned[world.namer] = 0;
    world.sim.state.suppression[world.namer] = Math.round(0.62 * 65536);
    for (let i = 0; i < 5; i++) r.tick();
    expect(r.host.querySelector('.rl-card__cond')?.textContent).toContain('Suppressed');
    expect(r.host.querySelector('.rl-card [data-tip="pinned"]')).toBeNull();
    expect(tipEl.hidden).toBe(true);
    expect(r.host.querySelector('.rl-card [aria-describedby]')).toBeNull();
  });

  it('patches the same unit’s card in place (the hp fill is reused) but replaces the card for a different unit', () => {
    const world = makeForce();
    let pick = world.namer;
    const r = clusterRig(() => [pick], { isOnLoan: lent(world.namer, world.at) }, world);
    const fill = (): Element => r.host.querySelector('.rl-card .rl-track > i')!;
    const stamp = (): Element => r.host.querySelector('.rl-card .rl-loan')!;
    const fill0 = fill();
    const stamp0 = stamp();
    world.sim.state.hp[world.namer] = Math.round(world.sim.state.hp[world.namer] / 2);
    for (let i = 0; i < 5; i++) r.tick();
    expect(fill()).toBe(fill0);
    expect((fill() as HTMLElement).style.width).toBe('50%');
    pick = world.at;
    for (let i = 0; i < 5; i++) r.tick();
    expect(fill()).not.toBe(fill0);
    expect(stamp()).not.toBe(stamp0);
  });

  it('gives a lent chip the tab on its frame, and a chip with none lent nothing', () => {
    const world = makeForce();
    const r = clusterRig(
      () => [...world.squads, world.at, world.namer],
      { isOnLoan: lent(world.namer) },
      world
    );
    expect(tab(chipOf(r, 'ifv_namer'))?.textContent).toBe(en['hud.onLoan']);
    expect(tab(chipOf(r, 'ifv_namer'))?.classList.contains('rl-loan--tab')).toBe(true);
    expect(chipOf(r, 'ifv_namer')?.dataset.loan).toBe('1');
    for (const type of ['inf_squad', 'at_team']) {
      expect(tab(chipOf(r, type)), type).toBeNull();
      expect(chipOf(r, type)?.hasAttribute('data-loan'), type).toBe(false);
    }
  });

  it('stamps a chip when ANY of its units is lent, and never splits it', () => {
    const world = makeForce();
    const r = clusterRig(() => [...world.squads, world.at], { isOnLoan: lent(world.squads[1]) }, world);
    expect(r.chips().map((c) => c.dataset.type)).toEqual(['inf_squad', 'at_team']);
    expect(tab(chipOf(r, 'inf_squad'))).not.toBeNull();
    expect(chipOf(r, 'inf_squad')?.textContent).toContain('×2');
  });

  it('keeps the tab out of the name’s text flow and out of the status line (a long name must not wrap for it)', () => {
    const world = makeForce();
    const r = clusterRig(() => [...world.squads, world.at, world.namer], { isOnLoan: lent(world.namer) }, world);
    const chip = chipOf(r, 'ifv_namer')!;
    const stamp = tab(chip)!;
    expect(stamp.parentElement).toBe(chip);
    expect(stamp.closest('.rl-chip__top')).toBeNull();
    expect(stamp.closest('.rl-chip__name')).toBeNull();
    expect(stamp.closest('.rl-chip__status')).toBeNull();
    // The name row reads exactly as it does with nothing on loan.
    const plain = clusterRig(() => [...world.squads, world.at, world.namer], {}, world);
    expect(chip.querySelector('.rl-chip__top')?.outerHTML).toBe(
      chipOf(plain, 'ifv_namer')?.querySelector('.rl-chip__top')?.outerHTML
    );
  });

  it('keeps the kit sign, the pinned mark and the stamp together, and the status line unchanged', () => {
    const world = makeForce();
    world.sim.state.pinned[world.namer] = 1;
    const sel = (): number[] => [...world.squads, world.namer];
    const base = clusterRig(sel, { kitLevelOf: (t) => (t === 'ifv_namer' ? 2 : 0) }, world);
    const status = chipOf(base, 'ifv_namer')?.querySelector('.rl-chip__status')?.outerHTML;
    const r = clusterRig(
      sel,
      { kitLevelOf: (t) => (t === 'ifv_namer' ? 2 : 0), isOnLoan: lent(world.namer) },
      world
    );
    const chip = chipOf(r, 'ifv_namer')!;
    expect(chip.querySelector('.rl-kit-host > .rl-kit-icon')?.getAttribute('data-kit')).toBe('2');
    expect(chip.querySelector('.rl-kit-host > .rl-pin-mark')?.getAttribute('data-mark')).toBe('pinned');
    expect(tab(chip)).not.toBeNull();
    expect(tab(chip)?.closest('.rl-kit-host')).toBeNull();
    expect(chip.querySelector('.rl-chip__status')?.outerHTML).toBe(status);
    expect(chip.querySelector('.rl-chip__status')?.textContent).toContain('1 PINNED');
  });

  it('says "N of M on loan" and why in the chip tooltip, only on a stamped chip', () => {
    const world = makeForce();
    const r = clusterRig(() => [...world.squads, world.at], { isOnLoan: lent(world.squads[0]) }, world);
    const tipOver = (type: string): string => {
      chipOf(r, type)!.querySelector('.rl-chip__name > span')!.dispatchEvent(new Event('mouseover', { bubbles: true }));
      return r.host.querySelector<HTMLElement>('.rl-tip')!.textContent!;
    };
    const lentTip = tipOver('inf_squad');
    expect(lentTip).toContain('1 of 2 on loan');
    expect(lentTip).toContain(en['hud.onLoan.tip']);
    const plainTip = tipOver('at_team');
    expect(plainTip).not.toContain('on loan');
    expect(plainTip).not.toContain(en['hud.onLoan.tip']);
  });

  it('stamps nothing when the HUD has no isOnLoan dep', () => {
    const world = makeForce();
    const chips = clusterRig(() => [...world.squads, world.at, world.namer], {}, world);
    expect(chips.host.querySelector('.rl-loan')).toBeNull();
    expect(chips.host.querySelector('[data-loan]')).toBeNull();
    const w2 = makeForce();
    const card = clusterRig(() => [w2.namer], {}, w2);
    expect(card.host.querySelector('.rl-loan')).toBeNull();
  });
});

describe('the kit sign on the HUD’s icons (WP-S3g plan 2b)', () => {
  const levels =
    (map: Record<string, KitLevel>) =>
    (typeId: string): KitLevel =>
      map[typeId] ?? 0;
  const signOf = (el: Element | null | undefined): string | null =>
    el?.querySelector<HTMLElement>('.rl-kit-icon')?.dataset.kit ?? null;
  const chipOf = (r: ClusterRig, type: string): HTMLElement | undefined =>
    r.chips().find((c) => c.dataset.type === type);

  it('puts each chip’s type level on its icon, and nothing on an unkitted type', () => {
    const world = makeForce();
    const r = clusterRig(
      () => [...world.squads, world.at, world.namer],
      { kitLevelOf: levels({ inf_squad: 1, at_team: 3 }) },
      world
    );
    expect(signOf(chipOf(r, 'inf_squad'))).toBe('1');
    expect(signOf(chipOf(r, 'at_team'))).toBe('3');
    expect(signOf(chipOf(r, 'ifv_namer'))).toBeNull();
    // On the icon, not in the text column.
    expect(chipOf(r, 'inf_squad')?.querySelector(':scope > .rl-kit-host > .rl-chip__art + .rl-kit-icon')).not.toBeNull();
  });

  it('signs a chip whose portrait returns null exactly the same as one with a sprite', () => {
    const world = makeForce();
    const r = clusterRig(
      () => [...world.squads, world.at],
      { portrait: () => null, kitLevelOf: levels({ inf_squad: 1 }) },
      world
    );
    const sign = chipOf(r, 'inf_squad')?.querySelector<HTMLElement>(
      ':scope > .rl-kit-host > .rl-chip__art[data-nosprite] + .rl-kit-icon'
    );
    expect(sign?.dataset.kit).toBe('1');
  });

  it('leaves an unkitted selection’s chips byte-identical to a HUD with no kit at all', () => {
    const a = makeForce();
    const chipsA = clusterRig(() => [...a.squads, a.at], {}, a).chips();
    const plain = chipsA.map((c) => c.outerHTML).join('');
    const b = makeForce();
    const chipsB = clusterRig(() => [...b.squads, b.at], { kitLevelOf: () => 0 }, b).chips();
    const zero = chipsB.map((c) => c.outerHTML).join('');
    expect(zero).toBe(plain);
    for (const c of [...chipsA, ...chipsB]) {
      expect(c.querySelector('.rl-kit-host')).toBeNull();
      expect(c.querySelector('.rl-kit-icon')).toBeNull();
    }
  });

  it('marks a kitted own chip’s root with its level for the border tint, and an unkitted one not at all (G-P3)', () => {
    const world = makeForce();
    const r = clusterRig(
      () => [...world.squads, world.at, world.namer],
      { kitLevelOf: levels({ inf_squad: 1, at_team: 2, ifv_namer: 3 }) },
      world
    );
    expect(chipOf(r, 'inf_squad')?.dataset.kit).toBe('1');
    expect(chipOf(r, 'at_team')?.dataset.kit).toBe('2');
    expect(chipOf(r, 'ifv_namer')?.dataset.kit).toBe('3');
    const b = makeForce();
    const zero = clusterRig(() => [...b.squads, b.at], { kitLevelOf: () => 0 }, b);
    for (const c of zero.chips()) expect(c.hasAttribute('data-kit'), c.dataset.type).toBe(false);
    // A chip the player does not wholly command is not tinted either.
    const w2 = makeForce();
    const enemy = w2.sim.spawn(w2.sim.state.typeIdx[w2.namer], 1, fx.from(6), fx.from(6));
    const mixed = clusterRig(() => [w2.namer, enemy], { kitLevelOf: levels({ ifv_namer: 3 }) }, w2);
    expect(chipOf(mixed, 'ifv_namer')?.hasAttribute('data-kit')).toBe(false);
  });

  it('never signs a chip that holds a unit the player does not command', () => {
    const world = makeForce();
    const enemy = world.sim.spawn(world.sim.state.typeIdx[world.namer], 1, fx.from(6), fx.from(6));
    const r = clusterRig(
      () => [world.squads[0], world.namer, enemy],
      { kitLevelOf: levels({ inf_squad: 2, ifv_namer: 3 }) },
      world
    );
    expect(signOf(chipOf(r, 'inf_squad'))).toBe('2');
    expect(signOf(chipOf(r, 'ifv_namer'))).toBeNull(); // mixed sides: the chip cannot prove it
  });

  it('puts the level on the single-unit card’s frame, opposite its role badge', () => {
    const world = makeForce();
    const r = clusterRig(() => [world.namer], { kitLevelOf: levels({ ifv_namer: 2 }) }, world);
    const frame = r.host.querySelector('.rl-card__frame');
    expect(frame?.querySelector<HTMLElement>(':scope > .rl-kit-icon')?.dataset.kit).toBe('2');
    expect(frame?.querySelector(':scope > .rl-card__badge')).not.toBeNull();
    expect(r.host.querySelectorAll('.rl-card .rl-kit-icon')).toHaveLength(1);
  });

  it('announces the card’s kit level exactly once — the pips, never the frame’s sign', () => {
    const world = makeForce();
    const kitSummary: KitSummary = {
      level: 2,
      maxed: false,
      pips: [
        { track: 'armour', owned: 2, length: 3 },
        { track: 'sensors', owned: 1, length: 3 },
        { track: 'firepower', owned: 0, length: 3 },
      ],
      hpKit: 750,
      spent: 385,
      total: 1655,
      branches: [],
    };
    const r = clusterRig(
      () => [world.namer],
      {
        kitLevelOf: levels({ ifv_namer: 2 }),
        kitOf: () => kitSummary,
      },
      world
    );
    const sign = r.host.querySelector<HTMLElement>('.rl-card__frame > .rl-kit-icon');
    expect(sign?.getAttribute('aria-hidden')).toBe('true');
    expect(sign?.hasAttribute('role')).toBe(false);
    expect(sign?.hasAttribute('aria-label')).toBe(false);
    const pips = r.host.querySelector('.rl-kit-pips');
    expect(pips?.getAttribute('role')).toBe('img');
    expect(pips?.getAttribute('aria-label')).toMatch(/^Kit:/);
  });

  it('draws an unkitted card exactly as before, and never signs a unit the player does not command', () => {
    const a = makeForce();
    const plain = clusterRig(() => [a.namer], {}, a).host.querySelector('.rl-card')?.outerHTML;
    const b = makeForce();
    const zero = clusterRig(() => [b.namer], { kitLevelOf: () => 0 }, b).host.querySelector('.rl-card')?.outerHTML;
    expect(zero).toBe(plain);
    const world = makeForce();
    const enemy = world.sim.spawn(world.sim.state.typeIdx[world.namer], 1, fx.from(6), fx.from(6));
    const r = clusterRig(() => [enemy], { kitLevelOf: levels({ ifv_namer: 3 }) }, world);
    expect(r.host.querySelector('.rl-card .rl-kit-icon')).toBeNull();
  });
});

describe('the voice caption slot (WP-AU1 D8)', () => {
  it('sits at the head of the bottom stack, never inside the feed', () => {
    const r = rig(mission());
    const feed = r.host.querySelector('.rl-feed');
    const cap = r.host.querySelector('.rl-caption');
    expect(cap?.parentElement?.classList.contains('rl-sel')).toBe(true);
    expect(cap?.parentElement?.firstElementChild).toBe(cap);
    r.hud.caption('moving', 1);
    expect(cap?.textContent).toBe('moving');
    expect(feed?.textContent ?? '').not.toContain('moving');
  });

  it('clearCaption takes a standing caption down at once (AU-5)', () => {
    const r = rig(mission());
    const cap = r.host.querySelector<HTMLElement>('.rl-caption');
    r.hud.caption('moving', 1);
    r.hud.clearCaption();
    expect(cap?.textContent).toBe('');
    expect(cap?.hidden).toBe(true);
    r.hud.clearCaption();
  });

  it('goes down with the HUD', () => {
    const r = rig(mission());
    r.hud.caption('moving', 1);
    r.hud.destroy();
    expect(r.host.querySelector('.rl-caption')).toBeNull();
  });
});

// GH-261: the Military set the lead picked on 29 Sep, drawn at every HUD site
// that used to print a character.
describe('GH-261 drawn marks', () => {
  const mark = (el: Element | null): string | null | undefined => el?.querySelector('svg')?.getAttribute('data-symbol');

  it('draws the pause chip as bars in the unit frame, and leaves 1x/2x as type', () => {
    const r = rig(mission());
    const chips = r.host.querySelectorAll<HTMLButtonElement>('.rl-strip__chip');
    expect(mark(chips[0])).toBe('pause');
    expect(chips[0].textContent).toBe('');
    expect(chips[1].textContent).toBe('1×');
  });

  it('draws the commander pager as phase-line arrows', () => {
    const r = rig(mission());
    const [prev, next] = r.host.querySelectorAll<HTMLButtonElement>('.rl-cmd__page button');
    expect(mark(prev)).toBe('pagePrev');
    expect(mark(next)).toBe('pageNext');
  });

  it('draws the mute chip as a speaker, struck through when muted (VR-15)', () => {
    let muted = false;
    const r = rig(mission(), { isMuted: () => muted, toggleMute: () => void (muted = !muted) });
    const chip = r.host.querySelectorAll<HTMLButtonElement>('.rl-strip__chip')[3];
    expect(mark(chip)).toBe('audioOn');
    // The speaker's outline as a LITERAL, and two arc-drawn waves; the bolt
    // it replaced read as power, not sound.
    expect(chip.innerHTML).toContain('d="M2 8.5 L7 8.5 L12.5 3.5 L12.5 20.5 L7 15.5 L2 15.5 Z"');
    expect(chip.innerHTML.match(/ A/g)?.length).toBe(4);
    expect(chip.innerHTML).not.toContain('M15 1.5 L5 13.5');
    chip.click();
    expect(mark(chip)).toBe('audioOff');
    // Silent: no waves, and the body cut by the slash.
    expect(chip.innerHTML).not.toContain(' A');
    expect(chip.innerHTML).not.toContain('M2 8.5 L7 8.5 L12.5 3.5 L12.5 20.5 L7 15.5 L2 15.5 Z');
    expect(chip.textContent).not.toMatch(/🔇|🔊/);
  });

  it('draws the strip objective with its status mark, toned by the row', () => {
    const r = rig(mission());
    const row = r.host.querySelector('.rl-strip__obj');
    expect(mark(row)).toBe('objectiveOpen');
  });

  it('draws the leave button as the line of departure beside the word', () => {
    const r = rig(mission());
    const btn = r.host.querySelector<HTMLButtonElement>('.rl-hud__leave')!;
    expect(mark(btn)).toBe('leave');
    expect(btn.textContent?.trim()).toBe('leave');
  });

  it('draws broken as the notched flag beside the count', () => {
    const r = rig(mission());
    r.sim.state.routed[r.ids[1]] = 1;
    for (let i = 0; i < 5; i++) r.tick();
    const field = r.host.querySelector('[data-tip="broken"]');
    expect(mark(field)).toBe('broken');
    expect(field?.textContent?.trim()).toBe('1 broken');
  });

  it('draws a heavy weapon as the danger-close burst beside the word', () => {
    const world = makeForce();
    const lavi = world.sim.spawn(world.sim.addUnitType(units.mbt_lavi as unknown as UnitTypeJson), 0, fx.from(6), fx.from(1));
    const r = clusterRig(() => [lavi], {}, world);
    for (let i = 0; i < 5; i++) r.tick();
    const heavy = r.host.querySelector('.rl-card .rl-warn');
    expect(mark(heavy)).toBe('heavy');
    expect(heavy?.textContent?.trim()).toBe('heavy');
  });
});

// GH-345: progressive disclosure. The Hud asks `isShown` and nothing else; the
// rule that builds the set is `tutorial/hud-visibility.ts`'s, tested there.
describe('HUD disclosure (isShown)', () => {
  it('a hidden surface is off the strip, and its pane carries data-hud-hidden', () => {
    const hidden = new Set(['conduct', 'objective', 'objectives', 'clock', 'speed', 'mute', 'radio', 'feed', 'hint']);
    const r = rig(mission({ roe: 90 }), { isShown: (el) => !hidden.has(el) });
    expect(r.host.querySelector('[data-tip="conduct"]')).toBeNull();
    expect(r.host.querySelector('[data-obj]')).toBeNull();
    expect(r.host.querySelector('[data-open-objectives]')).toBeNull();
    expect(r.host.querySelector('.rl-strip__chips')!.hasAttribute('data-hud-hidden')).toBe(true);
    expect(r.host.querySelector('.rl-cmd')!.hasAttribute('data-hud-hidden')).toBe(true);
    expect(r.host.querySelector('.rl-clock')!.hasAttribute('data-hud-hidden')).toBe(true);
    expect(r.host.querySelector('.rl-hint')!.hasAttribute('data-hud-hidden')).toBe(true);
    // The leave button and the mission name are never part of the set.
    expect(r.host.querySelector('.rl-hud__leave')).not.toBeNull();
    expect(r.strip()).toContain('Beit Sahwan II');
  });

  it('a hidden feed is inert: a note written while hidden never surfaces', () => {
    let feedOn = false;
    const r = rig(mission(), { isShown: (el) => el !== 'feed' || feedOn });
    r.hud.note('Contact east', 'live');
    feedOn = true;
    r.tick();
    expect(r.host.querySelector('.rl-feed')!.textContent).not.toContain('Contact east');
    r.hud.note('Second line', 'live');
    expect(r.host.querySelector('.rl-feed')!.textContent).toContain('Second line');
  });

  it('a reveal lands on the next tick, and everything shows with no isShown at all', () => {
    let on = false;
    const r = rig(mission({ roe: 90 }), { isShown: (el) => el !== 'conduct' || on });
    expect(r.host.querySelector('[data-tip="conduct"]')).toBeNull();
    on = true;
    for (let i = 0; i < 5; i++) r.tick();
    expect(r.host.querySelector('[data-tip="conduct"]')).not.toBeNull();
    const plain = rig(mission({ roe: 90 }));
    expect(plain.host.querySelector('[data-hud-hidden]')).toBeNull();
    expect(plain.host.querySelector('[data-tip="conduct"]')).not.toBeNull();
  });
});

// GH-345 (spec §a beat 5, decisions 1 and 5): the four states the tutorial
// teaches, worded by the panel itself. `projectHit` is stubbed so each test
// names the sim's answer outright -- the classifier is `fire-state.ts`'s, and
// its own suite covers the choice; this covers the words.
describe('projected fire wording (GH-345)', () => {
  function firePanel(answer: HitProjection, cursor?: CursorName): string {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const { sim, ids } = makeSim();
    vi.spyOn(sim, 'projectHit').mockReturnValue(answer);
    const hud = new Hud(host, {
      sim,
      getSelection: () => [ids[0]],
      getMission: () => null,
      hoverStructure: () => -1,
      hoverEntity: () => ids[1],
      ...(cursor ? { hoverCursor: () => cursor } : {}),
      gameVersion: '0.1',
      commander: TEST_COMMANDER,
    });
    hud.onTick();
    return host.querySelector('.rl-fire')!.textContent!.replace(/\s+/g, ' ');
  }
  const factors = (o: Partial<Record<'coverMod' | 'motionMod' | 'rangeFalloff' | 'sizeMod', number>>) => ({
    p: fx.from(0.1),
    accuracy: fx.from(0.6),
    rangeFalloff: fx.from(o.rangeFalloff ?? 1),
    coverMod: fx.from(o.coverMod ?? 1),
    motionMod: fx.from(o.motionMod ?? 1),
    stanceMod: fx.from(1),
    suppressionMod: fx.from(1),
    sizeMod: fx.from(o.sizeMod ?? 1),
  });

  it('GH-1946: over a casualty the cursor calls a rescue, the panel names the rescue and not a shot', () => {
    const text = firePanel({ kind: 'noSolution' }, 'rescue');
    expect(text).toContain('Rescue ·');
    expect(text).toContain('send a medic to bring him in');
    expect(text).not.toContain('Projected fire');
    // the same hover under any other cursor is still the shot panel
    expect(firePanel({ kind: 'unidentified' }, 'attack')).toContain('Projected fire');
  });
  it('A: not identified says so and says what to do about it', () => {
    const text = firePanel({ kind: 'unidentified' });
    expect(text).toContain('Not identified · no firing solution');
    expect(text).toContain('Keep eyes on it');
  });
  it('B: cover prints as a penalty, never as the multiplier, with its remedy', () => {
    const text = firePanel({ kind: 'shot', weaponId: 'rifles', pHit: fx.from(0.09), hurts: true, factors: factors({ coverMod: 0.14 }) });
    expect(text).toContain('cover −86%');
    expect(text).not.toContain('cover 14%');
    expect(text).toContain('Flank it');
  });
  it('C: a moving target prints its penalty and its remedy', () => {
    const text = firePanel({ kind: 'shot', weaponId: 'rifles', pHit: fx.from(0.38), hurts: true, factors: factors({ motionMod: 0.6 }) });
    expect(text).toContain('target moving −40%');
    expect(text).toContain('Wait for it to stop');
  });
  it('E: a swarm\'s size prints as a penalty on the target, named, never as the multiplier (E6 N2)', () => {
    const text = firePanel({ kind: 'shot', weaponId: 'rifles', pHit: fx.from(0.04), hurts: true, factors: factors({ sizeMod: 0.08 }) });
    expect(text).toContain('small target −92%');
    expect(text).not.toContain('small target 8%');
  });
  // Pass C2/C4 (D4, PA-15): it says WHICH -- here the target stands inside
  // the rifles' 8 tiles, so the one reason left in `projectHit` is sight.
  it('D: no shot names which reason, not "range or sight"', () => {
    const text = firePanel({ kind: 'noSolution' });
    expect(text).toContain('No line of sight · in range, but something is in the way');
    expect(text).not.toContain('Out of range or out of sight');
    expect(text).not.toContain('no unit can engage');
  });
  // WP-P4 (PA-08): the heading names one target and gives odds on it, and
  // a right-click there is an attack-move to the TILE. The line says so,
  // whenever -- and only when -- the cursor says `advance`.
  it('says a right-click advances and engages when the cursor is advance', () => {
    const shot = { kind: 'shot', weaponId: 'rifles', pHit: fx.from(0.5), hurts: true, factors: factors({}) } as const;
    expect(firePanel(shot, 'advance')).toContain('Right-click: advance and engage · each unit picks its own target');
    // A refused click (protected), a pinned order and no cursor at all get no
    // line: it reads the cursor, it does not second-guess it.
    for (const other of ['protected', 'pinned', undefined] as const) {
      expect(firePanel(shot, other)).not.toContain('Right-click');
    }
  });
  // GH-420: over an identified enemy someone selected can hurt, the click is
  // a targeted order and the line says that instead.
  it('says a right-click fires on the target when the cursor is attack, and never both lines', () => {
    const shot = { kind: 'shot', weaponId: 'rifles', pHit: fx.from(0.5), hurts: true, factors: factors({}) } as const;
    const text = firePanel(shot, 'attack');
    expect(text).toContain('Right-click: fire on this target');
    expect(text).not.toContain('advance and engage');
    expect(firePanel(shot, 'advance')).not.toContain('fire on this target');
  });
  it('a clean shot carries no remedy line', () => {
    const text = firePanel({ kind: 'shot', weaponId: 'rifles', pHit: fx.from(0.5), hurts: true, factors: factors({}) });
    expect(text).toContain('50%');
    expect(text).not.toContain('Flank');
    expect(text).not.toContain('Wait for it');
  });
});

describe('the Conduct invoice under the strip (GH-345)', () => {
  const lines = [{ label: 'Clinic struck', cause: 'struck' as const, count: 2, total: 10, ticks: [820, 1040] }];
  it('a click on Conduct pins the running ledger open, and a second click closes it', () => {
    const r = rig(mission({ roe: 90 }), { conductInvoice: () => ({ lines, floor: 70 }) });
    const inv = r.host.querySelector<HTMLElement>('.rl-invoice')!;
    expect(inv.style.display).toBe('none');
    r.host.querySelector<HTMLElement>('[data-tip="conduct"]')!.click();
    expect(inv.style.display).toBe('');
    expect(inv.textContent).toContain('Conduct 90 · floor 70');
    expect(inv.textContent).toContain('Clinic struck ×2');
    expect(inv.textContent).toContain('0:41');
    expect(inv.textContent).toContain('−10');
    r.host.querySelector<HTMLElement>('[data-tip="conduct"]')!.click();
    expect(inv.style.display).toBe('none');
  });
  it('opened with nothing deducted, it reads the definition; hidden Conduct cannot open it', () => {
    const r = rig(mission({ roe: 100 }), { conductInvoice: () => ({ lines: [] }) });
    r.hud.setInvoiceOpen(true);
    expect(r.host.querySelector('.rl-invoice')!.textContent).toContain('Conduct');
    const q = rig(mission({ roe: 100 }), { conductInvoice: () => ({ lines }), isShown: (el) => el !== 'conduct' });
    q.hud.setInvoiceOpen(true);
    expect(q.host.querySelector<HTMLElement>('.rl-invoice')!.style.display).toBe('none');
  });
  // PA-11: tutorial beat 9 opens the invoice and leaves it open past the last
  // beat, so it hung over the end panel and the debrief header. It is a
  // battle instrument: once the result is in, it closes and stays closed.
  it('closes when the mission ends, and nothing reopens it over the end screen', () => {
    const m = mission({ roe: 100 });
    const r = rig(m, { conductInvoice: () => ({ lines: [] }) });
    const inv = r.host.querySelector<HTMLElement>('.rl-invoice')!;
    r.hud.setInvoiceOpen(true);
    expect(inv.style.display).toBe('');
    m.result = 'victory';
    for (let i = 0; i < 5; i++) r.tick();
    expect(inv.style.display).toBe('none');
    r.hud.setInvoiceOpen(true);
    expect(inv.style.display).toBe('none');
  });
});

describe('the invoice head with no floor (GH-345)', () => {
  it('never prints "floor 0" for a mission that declares none', () => {
    const lines = [{ label: 'Clinic struck', cause: 'struck' as const, count: 1, total: 5, ticks: [7200] }];
    const r = rig(mission({ roe: 95 }), { conductInvoice: () => ({ lines }) });
    r.hud.setInvoiceOpen(true);
    const text = r.host.querySelector('.rl-invoice')!.textContent!;
    expect(text).toContain('Conduct 95');
    expect(text).not.toContain('floor');
  });
});

// PA-25: a sandbox has no mission, and its strip read the game's own name
// ("ROARING LIONS") where every mission names where you are.
describe('the strip with no mission (PA-25)', () => {
  it('names the sandbox map, escaped', () => {
    const r = rig(null, { placeName: 'Beit Sahwan — Outskirts <b>' });
    expect(r.strip()).toContain('Beit Sahwan — Outskirts <b>');
    expect(r.strip()).not.toContain('Roaring Lions');
    expect(r.stripEl().querySelector('b')).toBeNull();
  });
  it('falls back to the game name with no place to name', () => {
    expect(rig(null).strip()).toContain('Roaring Lions');
  });
  // The second half of PA-25: a player-facing mode with no objective read as
  // a broken mission. It says so, and says how to leave.
  it('says a sandbox is free play, with no objectives, and how to reach the menu', () => {
    const r = rig(null, { placeName: 'Tel Marum' });
    const line = r.stripEl().querySelector<HTMLElement>('[data-free-play]');
    expect(line).not.toBeNull();
    expect(line!.textContent).toBe(t('hud.strip.freePlay'));
    expect(line!.textContent).not.toBe('hud.strip.freePlay');
    expect(r.strip()).toContain('Tel Marum');
  });
  it('a versus room names the force this seat commands, not free play (2026-10-14)', () => {
    for (const f of ['sarim', 'kdf'] as const) {
      const r = rig(null, { placeName: 'Tel Marum', versusFaction: f });
      expect(r.stripEl().querySelector('[data-free-play]')).toBeNull();
      const line = r.stripEl().querySelector<HTMLElement>('[data-versus]');
      expect(line?.dataset.versus).toBe(f);
      expect(line?.textContent).toBe(f === 'sarim'
        ? 'You command Sarim — destroy their force · Escape for the menu'
        : 'You command the KDF — destroy their force · Escape for the menu');
    }
    expect(rig(null, { placeName: 'Tel Marum' }).stripEl().querySelector('[data-versus]')).toBeNull();
  });
  it('GH-976 P2: a win-mode room says how it is won, and an annihilation room keeps its line byte for byte', () => {
    const line = (mode?: 'camp' | 'points' | 'flag') =>
      rig(null, { placeName: 'Wadi Tarfan', versusFaction: 'kdf', ...(mode === undefined ? {} : { versusMode: mode }) }).stripEl().querySelector<HTMLElement>('[data-versus]')?.textContent;
    expect(line('points')).toBe('You command the KDF — win the points race · Escape for the menu');
    expect(line('camp')).toBe('You command the KDF — destroy their camp · Escape for the menu');
    expect(line('flag')).toBe('You command the KDF — capture their flag · Escape for the menu');
    expect(line()).toBe('You command the KDF — destroy their force · Escape for the menu');
  });
  // N3 Task 6: an economy room's purse is the viewer's side's; Conduct is the KDF seat's
  // only (LD7); no versus room shows an intel figure (LD5).
  it('an economy room: the viewer\'s purse and rate, Conduct for the KDF seat only, never intel', () => {
    const sarim = rig(null, { placeName: 'Wadi Tarfan', versusFaction: 'sarim', roomEconomy: () => ({ logistics: 4800, ratePerMin: 40 }) });
    const purse = sarim.stripEl().querySelector<HTMLElement>('[data-tip="logistics"]');
    expect(purse?.querySelector('b')?.textContent).toBe('4800');
    expect(purse?.textContent).toContain(t('hud.strip.rate', { n: 40 }));
    expect(sarim.stripEl().querySelector('[data-tip="conduct"]')).toBeNull();
    expect(sarim.stripEl().querySelector('[data-tip="intel"]')).toBeNull();
    const kdf = rig(null, { placeName: 'Wadi Tarfan', versusFaction: 'kdf', roomEconomy: () => ({ logistics: 3000, ratePerMin: 0, conduct: 100 }) });
    expect(kdf.stripEl().querySelector('[data-roe]')?.textContent).toBe('100');
    expect(kdf.stripEl().querySelector('[data-tip="logistics"] b')?.textContent).toBe('3000');
    expect(kdf.stripEl().querySelector('[data-tip="intel"]')).toBeNull();
    // A mirror room (no economy) shows neither purse nor Conduct.
    const mirror = rig(null, { placeName: 'Tel Marum', versusFaction: 'kdf' });
    expect(mirror.stripEl().querySelector('[data-tip="logistics"]')).toBeNull();
    expect(mirror.stripEl().querySelector('[data-tip="conduct"]')).toBeNull();
  });
  it('says nothing of free play in a mission, or with no place to name', () => {
    expect(rig(mission()).stripEl().querySelector('[data-free-play]')).toBeNull();
    expect(rig(null).stripEl().querySelector('[data-free-play]')).toBeNull();
  });
});

// N1a task 6: in a versus room seat 1 commands sim side 1. Its own force is
// side 1 here (every unit `makeForce` spawned, flipped), and every HUD site
// that read "side 0 is the player" reads the viewer instead.
describe('the HUD for a seat on side 1 (N1a task 6)', () => {
  function seat1Force(): ReturnType<typeof makeForce> {
    const world = makeForce();
    for (const i of [...world.squads, world.at, world.namer]) world.sim.state.side[i] = 1;
    return world;
  }

  it('reads its own unit\'s low health in the warn ink, and side 0\'s in the enemy red', () => {
    const world = seat1Force();
    world.sim.state.hp[world.namer] = world.sim.state.hp[world.namer] / 10;
    const own = clusterRig(() => [world.namer], { viewer: 1 }, world);
    expect(own.host.querySelector('.rl-card .rl-track > i')?.className).toBe('rl-fill-warn');
    const foe = clusterRig(() => [world.namer], { viewer: 0 }, world);
    expect(foe.host.querySelector('.rl-card .rl-track > i')?.className).toBe('rl-fill-bad');
  });

  it('gives orders to its own selection and none to side 0\'s', () => {
    const world = seat1Force();
    const own = clusterRig(() => world.squads, { viewer: 1 }, world);
    expect(own.order('move')?.style.display).toBe('');
    const zero = makeForce();
    const foe = clusterRig(() => zero.squads, { viewer: 1 }, zero);
    expect(foe.order('move')?.style.display).toBe('none');
  });

  it('shows its own unit\'s kit on the card and the chips, never side 0\'s', () => {
    const kit = (): KitLevel => 2;
    const world = seat1Force();
    const card = clusterRig(() => [world.namer], { viewer: 1, kitLevelOf: kit }, world);
    expect(card.host.querySelector<HTMLElement>('.rl-card .rl-kit-icon')?.dataset.kit).toBe('2');
    const chips = clusterRig(() => [...world.squads, world.at], { viewer: 1, kitLevelOf: kit }, world);
    expect(chips.chips()[0].dataset.kit).toBe('2');
    const asZero = clusterRig(() => [...world.squads, world.at], { viewer: 0, kitLevelOf: kit }, world);
    expect(asZero.chips()[0].dataset.kit).toBeUndefined();
  });

  it('says what its own unit is engaging', () => {
    const world = seat1Force();
    world.sim.state.curTarget[world.namer] = world.sim.spawn(world.sim.state.typeIdx[world.squads[0]], 0, fx.from(8), fx.from(1));
    const r = clusterRig(() => [world.namer], { viewer: 1 }, world);
    expect(r.host.querySelector('.rl-card__engaging')?.textContent).toContain('Engaging');
  });

  it('counts its own pinned and broken in the strip', () => {
    const r = rig(mission(), { viewer: 1 });
    for (const i of r.ids) r.sim.state.side[i] = 1;
    r.sim.state.pinned[r.ids[0]] = 1;
    for (let i = 0; i < 5; i++) r.tick();
    expect(r.strip()).toContain('1 pinned');
  });
});

describe('held building count (lead ruling 2026-10-14: the badge left the world)', () => {
  /** A house (2 places) held by side 0's squad, a second held by side 1's,
   *  both garrisoned by the sim's own order. */
  function heldWorld(): { sim: Sim; own: number; theirs: number; ours: number; foe: number } {
    const sim = new Sim({ seed: 1, width: 16, height: 16, capacity: 8 });
    const t = sim.addUnitType(units.inf_squad as unknown as UnitTypeJson);
    const house = sim.addStructureType({ id: 'card_house', name: 'House', hp_per_tile: 200, garrison_slots: 2 });
    const own = sim.addStructure(house, [2 * 16 + 2, 2 * 16 + 3]);
    const theirs = sim.addStructure(house, [12 * 16 + 12, 12 * 16 + 13]);
    const ours = sim.spawn(t, 0, fx.from(4.5), fx.from(2.5));
    const foe = sim.spawn(t, 1, fx.from(14.5), fx.from(12.5));
    sim.queueCommand({ kind: 'garrison', ids: [ours], structure: own });
    sim.queueCommand({ kind: 'garrison', ids: [foe], structure: theirs });
    for (let k = 0; k < 200 && (sim.state.garrisonedIn[ours] !== own || sim.state.garrisonedIn[foe] !== theirs); k++) sim.tick();
    expect(sim.state.garrisonedIn[ours]).toBe(own);
    expect(sim.state.garrisonedIn[foe]).toBe(theirs);
    return { sim, own, theirs, ours, foe };
  }

  function heldRig(over: Partial<HudDeps>): { host: HTMLElement; hud: HudClass } {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const hud = new Hud(host, {
      sim: over.sim as Sim,
      getSelection: () => [],
      getMission: () => null,
      hoverStructure: () => -1,
      hoverEntity: () => -1,
      gameVersion: '0.1',
      commander: TEST_COMMANDER,
      ...over,
    });
    hud.onTick();
    return { host, hud };
  }

  it('the card of a unit inside a building says how full it is', () => {
    const w = heldWorld();
    const { host } = heldRig({ sim: w.sim, getSelection: () => [w.ours] });
    const cond = host.querySelector('.rl-card__cond')!.textContent!;
    expect(cond).toContain(t('hud.card.inBuilding'));
    expect(cond).toContain(t('hud.held.inside', { n: 1, cap: 2 }));
  });

  describe('why a garrisoned mortar is silent (GH-588, ruling G4)', () => {
    /** One shipped unit type garrisoned by the sim's own order, or left standing outside. */
    function oneUnit(typeJson: unknown, garrison: boolean): { sim: Sim; id: number } {
      const sim = new Sim({ seed: 1, width: 16, height: 16, capacity: 8 });
      const ty = sim.addUnitType(typeJson as UnitTypeJson);
      const house = sim.addStructureType({ id: 'silent_house', name: 'House', hp_per_tile: 200, garrison_slots: 2 });
      const s = sim.addStructure(house, [2 * 16 + 2, 2 * 16 + 3]);
      const id = sim.spawn(ty, 0, fx.from(4.5), fx.from(2.5));
      if (garrison) {
        sim.queueCommand({ kind: 'garrison', ids: [id], structure: s });
        for (let k = 0; k < 200 && sim.state.garrisonedIn[id] !== s; k++) sim.tick();
        expect(sim.state.garrisonedIn[id]).toBe(s);
      }
      return { sim, id };
    }
    const why = (host: HTMLElement): string => host.querySelector('.rl-card__why')?.textContent ?? '';

    it('a garrisoned mortar team says it cannot fire from inside and how to make it fire', () => {
      const w = oneUnit(units.mortar_team, true);
      const { host } = heldRig({ sim: w.sim, getSelection: () => [w.id] });
      expect(why(host)).toBe(t('hud.card.silentInside'));
      expect(why(host)).toBe("can't fire from inside — leave the building to fire");
    });

    it('a garrisoned rifle squad fires from its window, so its card has no such line', () => {
      const w = oneUnit(units.inf_squad, true);
      const { host } = heldRig({ sim: w.sim, getSelection: () => [w.id] });
      expect(host.querySelector('.rl-card__cond')!.textContent).toContain(t('hud.card.inBuilding'));
      expect(host.innerHTML).not.toContain(t('hud.card.silentInside'));
    });

    it('a mortar team standing outside is not silent', () => {
      const w = oneUnit(units.mortar_team, false);
      const { host } = heldRig({ sim: w.sim, getSelection: () => [w.id] });
      expect(host.querySelector('.rl-card')).not.toBeNull();
      expect(host.innerHTML).not.toContain(t('hud.card.silentInside'));
    });
  });

  it('hovering your own held building shows the tag, edged as your own', () => {
    const w = heldWorld();
    const { host, hud } = heldRig({ sim: w.sim, hoverStructure: () => w.own });
    const tag = host.querySelector<HTMLElement>('.rl-held')!;
    expect(tag.style.display).toBe('');
    expect(tag.dataset.side).toBe('own');
    expect(tag.textContent).toContain('House');
    expect(tag.textContent).toContain(t('hud.held.inside', { n: 1, cap: 2 }));
    expect(hud.heldTarget).toBe(w.own);
  });

  it('a hostile building out of sight gives no count; in sight it does', () => {
    const w = heldWorld();
    const dark = heldRig({ sim: w.sim, hoverStructure: () => w.theirs, isVisible: () => false });
    expect(dark.host.querySelector<HTMLElement>('.rl-held')!.style.display).toBe('none');
    expect(dark.hud.heldTarget).toBe(-1);
    const lit = heldRig({ sim: w.sim, hoverStructure: () => w.theirs, isVisible: () => true });
    const tag = lit.host.querySelector<HTMLElement>('.rl-held')!;
    expect(tag.style.display).toBe('');
    expect(tag.dataset.side).toBe('hostile');
  });

  it('hovering a unit inside names its building', () => {
    const w = heldWorld();
    const { hud } = heldRig({ sim: w.sim, hoverFriendly: () => w.ours });
    expect(hud.heldTarget).toBe(w.own);
  });
});

describe('field works on the card (GH-277)', () => {
  // REGEN_FRAC is 16; the oracles below are literals.
  it('the medic chip shows only for an own foot unit healed above field regen while hurt', () => {
    let sel: number[] = [];
    const r2 = rig(null, { getSelection: () => sel });
    sel = [r2.ids[0]];
    const card = (): string => r2.host.querySelector('.rl-cluster')!.textContent ?? '';
    const id2 = r2.ids[0];
    const max2 = r2.sim.unitTypes[r2.sim.state.typeIdx[id2]].hp;
    r2.sim.state.hp[id2] = max2 - fx.from(2);
    r2.sim.state.auraHealRate[id2] = 100;
    for (let i = 0; i < 5; i++) r2.tick();
    expect(card()).toContain('Medic: healing');
    // Field regen alone (== REGEN_FRAC) must not light it.
    r2.sim.state.auraHealRate[id2] = 16;
    for (let i = 0; i < 5; i++) r2.tick();
    expect(card()).not.toContain('Medic: healing');
    // Healed above the floor but at full health: nothing to heal.
    r2.sim.state.auraHealRate[id2] = 100;
    r2.sim.state.hp[id2] = max2;
    for (let i = 0; i < 5; i++) r2.tick();
    expect(card()).not.toContain('Medic: healing');
  });

  it('the works card names the work, its progress and the refund, escapes the name, and cancels', () => {
    const cancelled: number[] = [];
    const r = rig(null, {
      selectedWorks: () => 7,
      worksCardOf: () => ({ name: '<i>Clinic</i>', percent: 40, refund: 180, tiles: null }),
      onCancelWorks: (s) => cancelled.push(s),
    });
    const cluster = r.host.querySelector<HTMLElement>('.rl-cluster')!;
    expect(cluster.style.display).toBe('');
    expect(cluster.textContent).toContain('Cancel works (refund 180)');
    expect(cluster.textContent).toContain('40% built');
    expect(cluster.innerHTML).not.toContain('<i>Clinic</i>');
    cluster.querySelector<HTMLButtonElement>('[data-works-cancel]')!.click();
    expect(cancelled).toEqual([7]);
  });

  it('the works card keeps the SAME Cancel button node while progress changes', () => {
    let percent = 40;
    const r = rig(null, {
      selectedWorks: () => 7,
      worksCardOf: () => ({ name: 'Clinic', percent, refund: percent * 4, tiles: null }),
      onCancelWorks: () => {},
    });
    const cluster = r.host.querySelector<HTMLElement>('.rl-cluster')!;
    const btn = cluster.querySelector('[data-works-cancel]')!;
    percent = 65;
    for (let i = 0; i < 5; i++) r.tick();
    expect(cluster.querySelector('[data-works-cancel]')).toBe(btn);
    expect(cluster.textContent).toContain('65% built');
    expect(cluster.textContent).toContain('refund 260');
    expect(cluster.querySelector<HTMLElement>('.rl-track > i')!.style.width).toBe('65%');
  });

  it('a run card (GH-73 B2) counts its tiles built, and patches them in place as the run goes on', () => {
    let built = 1;
    const r = rig(null, {
      selectedWorks: () => 7,
      worksCardOf: () => ({ name: 'Wire', percent: built * 25, refund: 40 - built * 10, tiles: { built, total: 4 } }),
      onCancelWorks: () => {},
    });
    const cluster = r.host.querySelector<HTMLElement>('.rl-cluster')!;
    expect(cluster.textContent).toContain('1 of 4 tiles built');
    expect(cluster.textContent).not.toContain('% built');
    expect(cluster.textContent).toContain('Cancel works (refund 30)');
    built = 3;
    for (let i = 0; i < 5; i++) r.tick();
    expect(cluster.textContent).toContain('3 of 4 tiles built');
    expect(cluster.textContent).toContain('refund 10');
  });

  it('a complete works has no card: the cluster stays hidden', () => {
    const r = rig(null, { selectedWorks: () => 7, worksCardOf: () => null });
    expect(r.host.querySelector<HTMLElement>('.rl-cluster')!.style.display).toBe('none');
  });
});

// GH-707 P2: the wound half of the service record, and the bleed ring of a down wounded.
describe('the unit card: wound record and bleed ring (GH-707 P2)', () => {
  it('shows the wound counts under the record only once there are some', () => {
    const world = makeForce();
    const named = (extra: object) =>
      clusterRig(
        () => [world.namer],
        { rosterEntryOf: (id) => (id === world.namer ? { type: 'inf_squad', veterancy: 1, name: 'Sela', missions: 3, kills: 4, ...extra } : undefined) },
        world
      );
    const plain = named({}).host;
    expect(plain.querySelectorAll('.rl-card__record')).toHaveLength(1);
    const scarred = named({ wounded_in_action: 3, rescued: 2 }).host;
    const lines = [...scarred.querySelectorAll('.rl-card__record')].map((n) => n.textContent);
    expect(lines).toEqual(['3 missions · 4 kills', '3 men wounded · 2 rescued']);
  });

  it('a unit that is not down draws no ring; a down wounded draws it with the seconds left', () => {
    const world = makeForce();
    const squad = world.squads[0];
    expect(clusterRig(() => [squad], {}, world).host.querySelector('.rl-bleed')).toBeNull();

    const sim = world.sim;
    const t = sim.unitTypes[sim.state.typeIdx[squad]] as { wounds: unknown };
    t.wounds = { chance: 0, bleedTicks: 1200, typeId: 'none', inPlace: true };
    (sim.state.woundState as Uint8Array)[squad] = 1;
    (sim.state.bleedTicks as Int32Array)[squad] = 600;
    const ring = clusterRig(() => [squad], {}, world).host.querySelector<HTMLElement>('.rl-bleed');
    expect(ring?.textContent).toContain('30 s left');
    expect(ring?.getAttribute('data-held')).toBeNull();
    expect(ring?.querySelector<HTMLElement>('.rl-bleed__ring')?.getAttribute('style')).toContain('--bleed:50%');

    (sim.state.woundState as Uint8Array)[squad] = 2;
    const held = clusterRig(() => [squad], {}, world).host.querySelector<HTMLElement>('.rl-bleed');
    expect(held?.getAttribute('data-held')).toBe('1');
    expect(held?.textContent).toContain('Stabilised');
  });
});

// GH-18 B3a (design GH-2794 section 8.2): a prisoner is out of the fight, so the card and the shot panel say that and
// nothing about suppression, whatever his decaying `pinned` column still reads.
describe('the enemy card: a prisoner', () => {
  function captive(pinned: 0 | 1, prisoner: 0 | 1 = 1) {
    const world = makeForce();
    const rpg = world.sim.addUnitType(units.rpg_team as unknown as UnitTypeJson);
    const enemy = world.sim.spawn(rpg, 1, fx.from(6), fx.from(1));
    world.sim.identifyTo(0, enemy);
    world.sim.state.prisoner[enemy] = prisoner;
    world.sim.state.pinned[enemy] = pinned;
    world.sim.state.suppression[enemy] = Math.round(1.2 * 65536);
    return { world, enemy };
  }

  it('leads with Prisoner in the information ink, and says nothing of pinned, recovery or the meter', () => {
    for (const pinned of [1, 0] as const) {
      const { world, enemy } = captive(pinned);
      const card = clusterRig(() => [enemy], {}, world).host.querySelector<HTMLElement>('.rl-card')!;
      const word = card.querySelector<HTMLElement>('.rl-card__cond .rl-card__state')!;
      expect(word.textContent).toBe(t('unit.state.prisoner'));
      expect(word.classList.contains('rl-info')).toBe(true);
      expect(card.querySelectorAll('.rl-card__state')).toHaveLength(1);
      expect(card.querySelector('.rl-card__why')).toBeNull();
      expect(card.querySelector('.rl-supp')).toBeNull();
      expect(card.querySelector('.rl-pin-mark')).toBeNull();
    }
    // The control: the same man, still fighting, has every one of them.
    const free = captive(1, 0);
    const card = clusterRig(() => [free.enemy], {}, free.world).host.querySelector<HTMLElement>('.rl-card')!;
    expect(card.querySelector('.rl-card__state')!.textContent).toContain('Pinned');
    expect(card.querySelector('.rl-supp')).not.toBeNull();
    expect(card.querySelector('.rl-pin-mark')).not.toBeNull();
  });

  it('explains it on hover and on keyboard focus, by a tip and not a title', () => {
    const { world, enemy } = captive(0);
    const r = clusterRig(() => [enemy], {}, world);
    const word = r.host.querySelector<HTMLElement>('[data-tip="prisoner"]')!;
    expect(word.tabIndex).toBe(0);
    expect(word.hasAttribute('title')).toBe(false);
    word.dispatchEvent(new Event('mouseover', { bubbles: true }));
    const tips = [...r.host.querySelectorAll<HTMLElement>('.rl-tip')].map((el) => el.textContent);
    expect(tips).toContain(t('unit.state.prisoner.tip'));
  });

  it('the shot panel names him a prisoner beside the target, not "pinned"', () => {
    const { world, enemy } = captive(1);
    vi.spyOn(world.sim, 'projectHit').mockReturnValue({ kind: 'noSolution' });
    const head = clusterRig(() => [world.at], { hoverEntity: () => enemy }, world).host.querySelector<HTMLElement>('.rl-fire .rl-label')!;
    expect(head.querySelector('.rl-fire__note')!.textContent).toBe(t('unit.state.prisoner'));
    expect(head.querySelector('[data-symbol="pinned"]')).toBeNull();
  });
});

// GH-3374: the strip's short form of the same count, as its own segment after the line it belongs to.
describe('the tunnel count on the strip', () => {
  const seal = (found: number, down: number) => ({
    id: 'seal', type: 'collapse', text: 'Close the routes', primary: true, status: 'active', tunnels: { total: 4, found, down },
  });
  const tally = (r: Rig, id = 'seal'): string | null => r.host.querySelector(`[data-tally="${id}"]`)?.textContent ?? null;

  it('reads each state', () => {
    expect(tally(rig(mission({ objectives: [seal(0, 0)] })))).toBe('tunnels 0/4');
    expect(tally(rig(mission({ objectives: [seal(2, 0)] })))).toBe('tunnels 2/4');
    expect(tally(rig(mission({ objectives: [seal(3, 1)] })))).toBe('tunnels 3/4 · 1 down');
    expect(tally(rig(mission({ objectives: [seal(4, 4)] })))).toBe('tunnels 4/4 down');
  });

  it('follows the deadline line when the strip is showing another objective', () => {
    const r = rig(
      mission({
        objectives: [
          { id: 'hold', type: 'hold_for', text: 'Hold the gate', primary: true, status: 'active' },
          { ...seal(2, 0), ticksLeft: 90 * 20 },
        ],
      })
    );
    const segment = r.host.querySelector('[data-tally="seal"]')!;
    expect(segment.previousElementSibling?.getAttribute('data-obj')).toBe('seal');
    expect(segment.textContent).toBe('tunnels 2/4');
  });

  it('draws nothing for an objective without a count', () => {
    const r = rig(mission({ objectives: [{ id: 'a', text: 'Take the town', primary: true, status: 'active' }] }));
    expect(r.host.querySelector('[data-tally]')).toBeNull();
  });

  it('never shrinks, since the line beside it can be cut to nothing', () => {
    const block = readFileSync(resolve(process.cwd(), 'packages/app/src/ui/theme.css'), 'utf8').match(/\n\.rl-strip__tally \{([^}]*)\}/);
    expect(block?.[1]).toMatch(/flex-shrink:\s*0;/);
  });

  it('is hidden at no width: below 1600 it stands on the second row (GH-3384, GH-3439)', () => {
    const css = readFileSync(resolve(process.cwd(), 'packages/app/src/ui/theme.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const blocks = [...css.matchAll(/([^{}]*\.rl-strip__tally[^{}]*)\{([^{}]*)\}/g)].map((m) => m[2]);
    expect(blocks.length).toBeGreaterThanOrEqual(2); // its own rule, and the second row's
    expect(blocks.filter((b) => /display:\s*none/.test(b))).toEqual([]);
  });
});

// GH-3374: the count beside it takes room, so the line is shorter. The words give it up, never the time. On the joined tree the
// box is GH-3258's (`rl-strip__obj--counted`, `rl-strip__obj-text`), which landed first; GH-3374's own pair of classes is gone.
describe('an objective line that carries its clock', () => {
  const sheet = (): string => readFileSync(resolve(process.cwd(), 'packages/app/src/ui/theme.css'), 'utf8');
  const decls = (selector: string): string => sheet().split(`\n${selector} {`)[1]?.split('}')[0] ?? '';

  it('boxes the words and leaves the clock outside the box', () => {
    const r = rig(mission());
    const line = r.host.querySelector('[data-obj="hold_west"]')!;
    expect(line.classList.contains('rl-strip__obj--counted')).toBe(true);
    const words = line.querySelector(':scope > .rl-strip__obj-text')!;
    expect(words.textContent?.trim()).toBe('Hold the west');
    expect(words.querySelector('b')).toBeNull();
    expect(line.querySelector(':scope > b')?.textContent).toContain('2:40');
  });

  it('leaves a line without a clock as one run of text', () => {
    const r = rig(mission({ objectives: [{ id: 'a', text: 'Take the town', primary: true, status: 'active' }] }));
    const line = r.host.querySelector('[data-obj="a"]')!;
    expect(line.classList.contains('rl-strip__obj--counted')).toBe(false);
    expect(line.querySelector('.rl-strip__obj-text')).toBeNull();
  });

  it('cuts the words with an ellipsis and never shrinks the clock', () => {
    expect(decls('.rl-strip__obj--counted')).toMatch(/display:\s*flex;/);
    expect(decls('.rl-strip__obj--counted > .rl-strip__obj-text')).toMatch(/min-width:\s*0;/);
    expect(decls('.rl-strip__obj--counted > .rl-strip__obj-text')).toMatch(/overflow:\s*hidden;/);
    expect(decls('.rl-strip__obj--counted > .rl-strip__obj-text')).toMatch(/text-overflow:\s*ellipsis;/);
    expect(decls('.rl-strip__obj--counted > b')).toMatch(/flex:\s*none;/);
  });
});
