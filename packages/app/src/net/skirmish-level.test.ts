// @vitest-environment jsdom
//
// GH-2202 (Multiplayer B2b): the skirmish setup's level reaches the computer seat, through the REAL path: the screen's own radio and side
// buttons, then the real `armOfflineMatch` (the very function `main.ts`'s `playComputer` calls), then what the battlefield takes
// (`takeOffline`). Every oracle is a literal; nothing is read back out of the code under test.
import { validateConfig, type MatchConfig } from '@lions/net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { showSkirmish } from '../ui/skirmish';
import { versusMaps } from '../ui/versus-maps';
import { armOfflineMatch } from './offline-match';
import { dropOffline, takeOffline } from './offline-slot';
import { createCommander } from './computer/commander';

// The commander the seat is built with is recorded, so the test reads the options the LEVEL gave it (the real `createCommander` still runs).
vi.mock('./computer/commander', async (orig) => {
  const m = await orig<typeof import('./computer/commander')>();
  return { ...m, createCommander: vi.fn(m.createCommander) };
});

afterEach(() => {
  dropOffline();
  document.body.innerHTML = '';
});

/** A skirmish screen whose `playComputer` is the real arming, with a fixed seed, and the level chosen on its radio. */
async function startAt(level: 'easy' | 'medium' | 'hard' | null, map: string, matchup: 'kdf' | 'sarim' | 'mirror') {
  const stage = document.createElement('div');
  document.body.appendChild(stage);
  const navigate = vi.fn();
  showSkirmish(stage, {
    maps: versusMaps(),
    playComputer: async (req) => armOfflineMatch({ ...req, computerName: 'Computer', build: 'test', seed: 20260213 }),
    callsign: () => 'Tester',
    navigate,
    back: '/',
  });
  if (level !== null) {
    const radio = stage.querySelector<HTMLInputElement>(`input[data-level="${level}"]`)!;
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
  }
  // GH-2749: the setup screen -- choose the ground, then the side, then Start.
  for (const sel of [`[data-map="${map}"] input[name="rl-skirmish-map"]`, `[data-matchup="${matchup}"] input[name="rl-skirmish-side"]`]) {
    const input = stage.querySelector<HTMLInputElement>(sel)!;
    input.checked = true;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  stage.querySelector<HTMLButtonElement>('.rl-skirmish__start')!.click();
  await vi.waitFor(() => expect(navigate).toHaveBeenCalled());
  const taken = takeOffline();
  expect(taken?.config).not.toBeNull();
  return { transport: taken!.transport, config: taken!.config as MatchConfig };
}

describe('the chosen level reaches the computer seat, through the real setup path', () => {
  // The human plays KDF on wadi_tarfan, so the computer is Sarim: its handicap row is the Kornet cells (data/computer/levels.json).
  it.each([
    ['easy', { atgm_cell: 8 }, { scout: false, retreat: false, target: 'camp', group: true, groupSlack: 1, retreatRatio: 1, flagRaid: 'none', flagRaidFromSeconds: 0, flagGuard: 'cheapest', rememberSeconds: 0 }],
    ['medium', { atgm_cell: 4 }, { scout: true, retreat: false, target: 'contacts', group: true, groupSlack: 1.15, retreatRatio: 1, flagRaid: 'round', flagRaidFromSeconds: 255, flagGuard: 'cheapest', rememberSeconds: 60 }],
    ['hard', undefined, { scout: true, retreat: true, target: 'weakest', group: true, groupSlack: 1.5, retreatRatio: 3, flagRaid: 'round', flagRaidFromSeconds: 0, flagGuard: 'armoured', rememberSeconds: 60 }],
  ] as const)('%s: the config names it on the computer seat, the seat is built for it, the handicap is its row', async (level, withhold, options) => {
    const c = await startAt(level, 'wadi_tarfan', 'kdf');
    const cpu = c.config.seats[1];
    expect(cpu.kind).toBe('bot');
    expect(cpu.faction).toBe('sarim');
    expect(cpu.level).toBe(level);
    expect(cpu.withhold).toEqual(withhold);
    // The human seat carries neither.
    expect(c.config.seats[0].level).toBeUndefined();
    expect(c.config.seats[0].withhold).toBeUndefined();
    // The seat that plays is built for the level the config names.
    const seat = (c.transport as unknown as { computer: { level: string | undefined; kind: string } }).computer;
    expect(seat.kind).toBe('commander');
    expect(seat.level).toBe(level);
    // And its commander plays that level: the options it was made with are the level's own (literals: scout, retreat, who the march aims at, and from GH-1626 the group march: group, groupSlack, retreatRatio; from the fog PR, how long it remembers a contact: rememberSeconds).
    expect(vi.mocked(createCommander).mock.calls.at(-1)?.[0]).toEqual(options);
  });

  it.each([
    ['easy', { mbt_lavi: 2 }],
    ['medium', { mbt_lavi: 1 }],
    ['hard', undefined],
  ] as const)('%s on the mirror ground: the computer is KDF, so its handicap is the Lavi row', async (level, withhold) => {
    const c = await startAt(level, 'tel_marum', 'mirror');
    expect(c.config.seats[1].faction).toBe('kdf');
    expect(c.config.seats[1].level).toBe(level);
    expect(c.config.seats[1].withhold).toEqual(withhold);
  });

  it('with no pick the setup starts the computer at Medium', async () => {
    const c = await startAt(null, 'wadi_tarfan', 'kdf');
    expect(c.config.seats[1].level).toBe('medium');
    expect(c.config.seats[1].withhold).toEqual({ atgm_cell: 4 });
  });

  it('the level is in the config a replay or a stored match reads back: it survives JSON and validateConfig, Hard included', async () => {
    for (const level of ['easy', 'medium', 'hard'] as const) {
      const c = await startAt(level, 'wadi_tarfan', 'sarim');
      const back = validateConfig(JSON.parse(JSON.stringify(c.config)));
      expect(back, level).not.toBeNull();
      expect(back?.seats[1].level, level).toBe(level);
      expect(back).toEqual(c.config);
    }
  });
});
