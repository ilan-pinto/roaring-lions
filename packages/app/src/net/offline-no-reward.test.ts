// @vitest-environment jsdom
/**
 * GH-3351 (the gap named in section 8 of the GH-3345 design): a skirmish against the computer feeds no ranking, no recorded
 * result and no coins. Each guard has its own test; this one plays a match END TO END and looks at everything afterwards.
 *
 * It plays the real offline match (`offlineMatch`, `OfflineMatchTransport`, the battlefield's own loop) with the owned Store
 * specials swapped in, to a WIN for the player, the one result that could pay. Then it does what the shell does when a match
 * ends: asks for the room to report to (`reportingRoom`), tells it the result (`reportOver`), puts the end panel up
 * (`showNetEnd`) and leaves by its button. Around all of it: a counting storage holding a wallet, an account, a ledger, the
 * saves, the tutorial flag and the settings, and every way a page reaches a network.
 *
 * The player is driven by the shipped commander (Hard's), whose orders go down the transport's own queue as a person's do.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { matchCapTicksOf, WsTransport } from '@lions/net';
import { runFrames, seatWorldFor } from './frame-step';
import { buildMatchWorld, matchTick } from './match-world';
import { decideOnHashTick, goalsOf, productionOf, reportOver, type LocalDecision, type MatchResult } from './outcome';
import { reportingRoom } from './reporting-room';
import { COMPUTER_SEAT, HUMAN_SEAT, offlineMatch, type OfflineRequest } from './offline-match';
import { STORE_SPECIAL_IDS } from './offline-specials';
import { dropOffline } from './offline-slot';
import { ComputerSeat } from './computer/computer-seat';
import { createCommander } from './computer/commander';
import { commanderOptionsOf } from './computer/level-behaviour';
import { showNetEnd } from '../ui/net-end';
import { LEDGER_KEY, TUTORIAL_DONE_KEY } from '../main-keys';
import { ACCOUNT_KEY } from '../brigade-account';
import { ROAR_KEY } from '../roar-wallet';
import { SAVES_KEY } from '../profile';
import { SETTINGS_KEY } from '../settings';

/** KDF against KDF on The Salt Flats (large), Easy, every owned special picked. Seed 335100 is a win for the player (asserted below). */
const REQ: OfflineRequest = { map: 'milh_flats_l', matchup: 'mirror', level: 'easy', callsign: 'Ari', computerName: 'Computer', build: 'test+0', seed: 335100, owned: STORE_SPECIAL_IDS, swaps: STORE_SPECIAL_IDS };

/** What a player has on this device, as text nobody may touch. The values need not parse: anything that read one and "repaired" it would be a write. */
const HELD: Readonly<Record<string, string>> = {
  [LEDGER_KEY]: '{"version":1,"missions":{"beit_sahwan_1":{"stars":2}},"credits":140}',
  [ACCOUNT_KEY]: '{"version":1,"credits":900,"bought":["mbt_lavi_camo","spg_long_range"]}',
  [ROAR_KEY]: '{"version":1,"free":350,"paid":0}',
  [SAVES_KEY]: '{"version":1,"slots":[{"name":"one","at":1}]}',
  [TUTORIAL_DONE_KEY]: '1',
  [SETTINGS_KEY]: '{"version":1,"music":0}',
};

/** Every way the page could reach a network: all of them count, none answers. */
function networkSpies() {
  const fetchSpy = vi.fn(async () => { throw new Error('network is off'); });
  const wsSpy = vi.fn(function WebSocketSpy() { throw new Error('network is off'); });
  const beacon = vi.fn(() => false);
  vi.stubGlobal('fetch', fetchSpy);
  vi.stubGlobal('WebSocket', wsSpy);
  vi.stubGlobal('XMLHttpRequest', wsSpy);
  Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true });
  return { calls: () => fetchSpy.mock.calls.length + wsSpy.mock.calls.length + beacon.mock.calls.length };
}

/** A storage per area that holds `seed` and records every write (jsdom's own differs by Node version). */
function countingStorage() {
  const writes: string[] = [];
  const areas: Record<string, Map<string, string>> = { local: new Map(Object.entries(HELD)), session: new Map() };
  const store = (area: string): Storage => {
    const m = areas[area];
    return {
      get length() { return m.size; },
      key: (i: number) => [...m.keys()][i] ?? null,
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => { writes.push(`${area}.setItem ${k}`); m.set(k, v); },
      removeItem: (k: string) => { writes.push(`${area}.removeItem ${k}`); m.delete(k); },
      clear: () => { writes.push(`${area}.clear`); m.clear(); },
    };
  };
  const saved = { local: Object.getOwnPropertyDescriptor(window, 'localStorage'), session: Object.getOwnPropertyDescriptor(window, 'sessionStorage') };
  Object.defineProperty(window, 'localStorage', { value: store('local'), configurable: true });
  Object.defineProperty(window, 'sessionStorage', { value: store('session'), configurable: true });
  return {
    writes,
    held: (): Record<string, string> => Object.fromEntries(areas.local),
    restore: (): void => {
      if (saved.local) Object.defineProperty(window, 'localStorage', saved.local);
      else Reflect.deleteProperty(window, 'localStorage');
      if (saved.session) Object.defineProperty(window, 'sessionStorage', saved.session);
      else Reflect.deleteProperty(window, 'sessionStorage');
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  dropOffline();
  document.body.innerHTML = '';
});

describe('a skirmish against the computer, played to its end, pays and records nothing (GH-3351)', () => {
  it('a won match with swapped-in specials: no room, no report, no network call, no storage write, and every held byte as it was', () => {
    const storage = countingStorage();
    const net = networkSpies();
    try {
      // ---- the match, on the offline transport, down the battlefield's own loop ----
      const { transport, config } = offlineMatch(REQ);
      expect(config.seats[HUMAN_SEAT].swaps).toHaveLength(8);
      const world = buildMatchWorld(config);
      transport.attach(world);
      const hs = config.seats[HUMAN_SEAT].side;
      const player = new ComputerSeat({ seat: HUMAN_SEAT, side: hs, commander: createCommander(commanderOptionsOf('hard')) });
      player.attach(world);
      const missionKinds = new Set<string>();
      let decided: LocalDecision | null = null;
      const step = {
        transport, sim: world.sim, seatWorld: seatWorldFor(config, world.sim), config,
        runTick: () => { for (const e of matchTick(world).mission) missionKinds.add(e.kind); },
        runtimeDigest: () => world.runtime?.digest() ?? 0,
        stopAfter: (tick: number): boolean => {
          decided = decideOnHashTick(decided, tick, config, world.sim, productionOf(world), goalsOf(world));
          return decided !== null;
        },
      };
      const cap = matchCapTicksOf(config);
      while (decided === null && world.sim.tickCount <= cap) {
        for (const s of player.commandsFor(world.sim.tickCount)) transport.queueCommand(s.cmd);
        if (runFrames(step, 1).ran === 0) break;
      }
      const local = decided as LocalDecision | null;
      if (local === null) throw new Error('the match reached no result');
      const result: MatchResult = local.result;
      // The paying case: the player WON, by the sim's own rule.
      expect(result).toEqual({ kind: 'won', side: hs, by: 'annihilation' });

      // ---- what the shell does when a match ends ----
      // 1. The room to report to. The battlefield has a seat, and its transport is the offline one: there is none.
      const room = reportingRoom(HUMAN_SEAT, transport);
      expect(transport instanceof WsTransport).toBe(false);
      expect(room).toBeNull();
      // 2. The result is told to the room. With none, to nobody.
      reportOver(room, result, local, config);
      // 3. The end panel, and out by its button.
      const again = vi.fn();
      const menu = vi.fn();
      const dispose = showNetEnd(document.body, result, hs, { again, menu });
      expect(document.querySelector('.rl-net-end')?.getAttribute('data-result')).not.toBeNull();
      document.querySelector<HTMLButtonElement>('.rl-net-end button[data-act="menu"]')?.click();
      expect(menu).toHaveBeenCalledTimes(1);
      dispose();
      transport.close();

      // ---- nothing happened anywhere ----
      // No mission ended: the one event the shell pays coins and credits on (pinned below) is never raised by a match.
      expect([...missionKinds]).not.toContain('missionEnd');
      expect(net.calls()).toBe(0);
      expect(storage.writes).toEqual([]);
      expect(storage.held()).toEqual(HELD);
      expect(config.seats[COMPUTER_SEAT].kind).toBe('bot');
    } finally {
      storage.restore();
    }
  }, 60_000);

  it('a room that could be told IS told: the same result on a network transport reaches `over` once, so the silence above is the guards\' doing', () => {
    const { config } = offlineMatch(REQ);
    const over = vi.fn();
    const local: LocalDecision = { result: { kind: 'won', side: 0, by: 'annihilation' }, tick: 400 };
    reportOver({ over }, local.result, local, config);
    expect(over).toHaveBeenCalledTimes(1);
    expect(over).toHaveBeenCalledWith(400, { winner: config.seats.find((s) => s.side === 0)?.seat, by: 'annihilation' });
    // A real network transport with a seat is a room; without a seat (single-player) it is not.
    const ws = Object.create(WsTransport.prototype) as WsTransport;
    expect(reportingRoom(HUMAN_SEAT, ws)).toBe(ws);
    expect(reportingRoom(null, ws)).toBeNull();
    expect(reportingRoom(HUMAN_SEAT, null)).toBeNull();
  });

  it("the shell: main.ts takes its room from `reportingRoom` alone, reports through it, and pays only where a MISSION ends", () => {
    const main = readFileSync(join(__dirname, '../main.ts'), 'utf8');
    expect(main).toContain('const room = netSeat !== null ? rk().reportingRoom(netSeat, transport) : null;');
    expect(main.match(/\bconst room = /g)).toHaveLength(1);
    expect(main).toContain('rk().reportOver(room, result, matchDecided, netConfig);');
    expect(main.match(/reportOver\(/g)).toHaveLength(1);
    // Coins and credits: every payment call in the file sits inside the live mission-end branch.
    const from = main.indexOf("if (mev.kind === 'missionEnd' && !replaying) {");
    const to = main.indexOf('missionEnded = true;', from);
    expect(from).toBeGreaterThan(0);
    expect(to).toBeGreaterThan(from);
    const paid = [...main.matchAll(/\b(?:settleVictory|creditsFor)\(/g)].map((m) => m.index);
    expect(paid.length).toBeGreaterThanOrEqual(2);
    for (const at of paid) {
      expect(at).toBeGreaterThan(from);
      expect(at).toBeLessThan(to);
    }
  });
});
