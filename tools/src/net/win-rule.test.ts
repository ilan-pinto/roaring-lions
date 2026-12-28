// GH-2375 (a GH-1896 follow-up): `observe.win` names the aircraft-only end rule when the room's own sim has it on. Text for bots only:
// no en.json key, no t(). Every expected paragraph here is a literal string, typed out, never rebuilt from `win-rule.ts`.
import { describe, expect, it } from 'vitest';
import { buildMatchWorld } from '../../../packages/app/src/net/match-world';
import { modeConfig } from '../backtest/versus-modes';
import { FogTracker } from './fog-tracker';
import { sideView } from './view';
import { winConditionOf } from './win-rule';

const AIR_60 = ' AIRCRAFT ONLY: a side whose only living units have been aircraft for 60 s in a row loses (both sides at once: a draw), whatever they are armed with; a living ground unit anywhere inside that time resets the clock to 0 (a passenger aboard counts, a wounded man does not); after it, the loss stands.';
const AIR_45 = ' AIRCRAFT ONLY: a side whose only living units have been aircraft for 45 s in a row loses (both sides at once: a draw), whatever they are armed with; a living ground unit anywhere inside that time resets the clock to 0 (a passenger aboard counts, a wounded man does not); after it, the loss stands.';

/** Today's paragraphs at a 25-minute cap, byte for byte. */
const ANNIHILATION = 'ANNIHILATION. You win when the enemy has no combat unit left. At the time limit (25 minutes; an arena match may stop sooner), or if no unit on either side can move, the larger surviving force value wins; equal values draw.';
const POINTS = 'POINTS RACE. The first side to bank 600 points (`points.target`) wins at once: a zone pays its holder each second it holds it alone, and destroying enemy units pays 1 point per 100 of their value. Destroying every enemy combat unit also wins. At the time limit (25 minutes; an arena match may stop sooner), the side with more points wins and level points draw; if instead no unit on either side can move, the larger surviving force value wins.';
const CAMP = 'DESTROY THE ENEMY CAMP. You win at once by razing the enemy camp (`enemyCamp`), and lose if yours (`camp`) falls. Destroying every enemy combat unit also wins. At the time limit (25 minutes; an arena match may stop sooner), or if no unit on either side can move, the larger surviving force value wins; equal values draw.';
const FLAG = 'CAPTURE THE FLAG. You win at once by holding the enemy flag ground (`flags.theirs.at`) for 30 s in one go: at least one of your units inside it and no enemy unit inside. An enemy unit entering it, or your units leaving it, sets the count back to 0. You LOSE the same way if the enemy holds your flag ground (`flags.mine.at`) for 30 s: keep a unit inside it to contest a raid, and send a force there when `flags.mine.holder` is `enemy`. Any unit holds or contests a flag, aircraft included. Each flag line names its `raider` (whose raid it is), its `holder` (whose count is running now: `you`, `enemy`, or null) and `secondsLeft` (until that raid wins). Destroying every enemy combat unit also wins. At the time limit (25 minutes; an arena match may stop sooner), or if no unit on either side can move, the larger surviving force value wins; equal values draw.';

describe('observe.win names the aircraft-only end rule when the room has it on (GH-2375)', () => {
  it('pure: annihilation with a 60 s grace carries the line; with the rule off (0, or absent) it is today\'s paragraph, byte for byte', () => {
    expect(winConditionOf({ mode: 'annihilation', capMinutes: 25, airOnlySeconds: 60 })).toBe(ANNIHILATION + AIR_60);
    expect(winConditionOf({ mode: 'annihilation', capMinutes: 25, airOnlySeconds: 45 })).toBe(ANNIHILATION + AIR_45); // the grace given, not a fixed 60
    expect(winConditionOf({ mode: 'annihilation', capMinutes: 25, airOnlySeconds: 0 })).toBe(ANNIHILATION);
    expect(winConditionOf({ mode: 'annihilation', capMinutes: 25 })).toBe(ANNIHILATION);
  });

  it('pure: a win mode carries the line only when its facts say the rule is on (the sim, not the mode, decides)', () => {
    expect(winConditionOf({ mode: 'points', capMinutes: 25, pointsTarget: 600, airOnlySeconds: 0 })).toBe(POINTS);
    expect(winConditionOf({ mode: 'points', capMinutes: 25, pointsTarget: 600, airOnlySeconds: 60 })).toBe(POINTS + AIR_60);
    expect(winConditionOf({ mode: 'camp', capMinutes: 25, airOnlySeconds: 60 })).toBe(CAMP + AIR_60);
    expect(winConditionOf({ mode: 'flag', capMinutes: 25, holdSeconds: 30, groundOnly: false, airOnlySeconds: 60 })).toBe(FLAG + AIR_60);
  });

  // The rooms as they are built: `buildMatchWorld` switches the rule on (1,200 ticks) for an annihilation room only, so only that
  // room's `observe.win` names it. Each answer pinned whole.
  const winOf = (c: Parameters<typeof buildMatchWorld>[0]): { win: string; grace: number } => {
    const w = buildMatchWorld(c);
    return { win: sideView(w, 0, new FogTracker(w.sim, 0), null).win, grace: w.sim.airOnlyRule };
  };
  it('the real rooms: annihilation names the 60 s rule; flag, points and camp rooms (the rule off in their sims) do not', () => {
    const annihilation = winOf({ ...modeConfig('wadi_tarfan', 'flag', 4000), winMode: undefined });
    expect(annihilation.grace).toBe(1200);
    expect(annihilation.win).toBe(ANNIHILATION + AIR_60);
    for (const [c, text] of [
      [modeConfig('wadi_tarfan_l', 'flag', 4000), FLAG.replace('(25 minutes;', '(35 minutes;')], // the large map's own 35-minute cap
      [modeConfig('wadi_tarfan', 'points', 4000), POINTS],
      [modeConfig('wadi_tarfan', 'camp', 4000), CAMP],
    ] as const) {
      const r = winOf(c);
      expect(r.grace).toBe(0);
      expect(r.win).toBe(text);
    }
  });
});
