/**
 * GH-3129: how many requests one seven-minute mission costs, counted through the page's own wiring of queue, gate and interval rule
 * (`reportLine`, the function `initTelemetry` calls) and the real event code (`createTelemetry`), on a hand-stepped clock. Only the
 * network is a fake: each `post` or `beacon` is one request, its body is kept, and a `post` is answered by the test's `server`.
 *
 * The same script is run twice: with `holdMs` 0, which is the rule before this change (every queued event leaves at the next interval
 * flush), and with the shipped `HOLD_MS`. What must NOT change between the two is what arrives: the same events, and so the same play
 * time, because the server counts 60 s for every heartbeat in a request however many arrive together (`ingest.ts` `upsertPlayer`; the
 * Worker's own test of that sum is `ingest.test.ts`).
 */
import { describe, it, expect } from 'vitest';
import type { TelemetryEvent } from '@lions/data/telemetry';
import type { MissionEvent } from '@lions/sim';
import { createTelemetry, reportLine, FLUSH_MS, HEARTBEAT_MS, type MissionTelemetry, type Telemetry } from './index';
import { HOLD_MS, WAITING_TYPES } from './sender';
import { REST_MAX_S } from './send-rest';
import type { RuntimeView } from './events';

/** What the server adds to a player's time for one request: 60 s a heartbeat (a literal here, not the Worker's constant). */
const secondsCredited = (body: TelemetryEvent[]): number => 60 * body.filter((e) => e.type === 'heartbeat').length;

interface Page {
  tel: Telemetry;
  /** Every request sent, in order: its events, and whether it went by the beacon. */
  requests: { events: TelemetryEvent[]; beacon: boolean }[];
  /** Runs the clock forward `seconds`, one second at a time: intervals fire when due, and `each` runs once a second after them. */
  run(seconds: number, each?: (second: number) => void): void;
  pagehide(): void;
  hidden(): void;
  setVisible(v: boolean): void;
  optOut(): void;
  queued(): number;
  resting(): boolean;
  /** The page's clock, and a way to set it (a player who changes the time). */
  now(): number;
  setNow(ms: number): void;
}

/** What the fake server answers a `post`: the `retry-after` header's value, or null for none (the answer of every server before GH-3129). */
type Server = (now: number, events: TelemetryEvent[]) => string | null;
const OLD_SERVER: Server = () => null;
const NOON = Date.UTC(2026, 11, 24, 12, 0, 0);

/** One page load, at 12:00:00.000 UTC on a fixed day unless told otherwise. `holdMs` 0 is the rule before GH-3129. */
function page(holdMs: number, server: Server = OLD_SERVER, start = NOON): Page {
  let now = start;
  let visible = true;
  let optedOut = false;
  const requests: Page['requests'] = [];
  const intervals: { fn: () => void; ms: number; next: number; cleared: boolean }[] = [];
  const every = (fn: () => void, ms: number): unknown => {
    const t = { fn, ms, next: now + ms, cleared: false };
    intervals.push(t);
    return t;
  };
  let onPagehide: (() => void) | undefined;
  let onHidden: (() => void) | undefined;
  const parse = (body: string): TelemetryEvent[] => (JSON.parse(body) as { events: TelemetryEvent[] }).events;
  const line = reportLine({
    transport: (heed) => ({
      post: (body) => {
        const events = parse(body);
        requests.push({ events, beacon: false });
        heed(server(now, events));
      },
      // A beacon has no answer to read: the server is not asked.
      beacon: (body) => {
        requests.push({ events: parse(body), beacon: true });
        return true;
      },
    }),
    now: () => now,
    optedOut: () => optedOut,
    holdMs,
  });
  const sink = line.sink;
  // The page's own interval is registered FIRST, at boot, as `initTelemetry` does; a mission's heartbeat interval comes later.
  every(line.tick, FLUSH_MS);
  const tel = createTelemetry({
    identity: { player: '0f8fad5b-d9cb-469f-a165-70867728950e', returning: true, optedOut: false },
    newSession: () => '7c9e6679-7425-40de-944b-e07fc1f90ae7',
    build: '0.140.0',
    dev: false,
    now: () => now,
    viewport: () => [1440, 900],
    visible: () => visible,
    setInterval: every,
    clearInterval: (h) => {
      (h as { cleared: boolean }).cleared = true;
    },
    onPagehide: (fn) => {
      onPagehide = fn;
    },
    onHidden: (fn) => {
      onHidden = fn;
    },
    sink,
  });
  return {
    tel,
    requests,
    run: (seconds, each) => {
      for (let s = 1; s <= seconds; s++) {
        now += 1000;
        for (const t of intervals) {
          if (t.cleared || now < t.next) continue;
          t.next += t.ms;
          t.fn();
        }
        each?.(s);
      }
    },
    pagehide: () => onPagehide?.(),
    hidden: () => onHidden?.(),
    setVisible: (v) => {
      visible = v;
    },
    optOut: () => {
      optedOut = true;
    },
    queued: line.pending,
    resting: line.resting,
    now: () => now,
    setNow: (ms) => {
      now = ms;
    },
  };
}

const OBJECTIVES = ['reach', 'clear', 'hold'] as const;
const viewAt = (tick: number): RuntimeView => ({
  tick,
  result: 'ongoing',
  defeatCause: undefined,
  roe: 100,
  fielded: 12,
  lost: 0,
  objectives: OBJECTIVES.map((id) => ({ id, type: 'hold_for', primary: true, status: 'active' as const })),
});
const ACCOUNT = { balance: 300, earned_total: 900, unlocks: ['mbt_lavi'], upgrades: {} };

/**
 * The script, the same for both rules. The page boots and sits on the menu for 40 s (so the boot's own request has left); a seven-minute mission follows, with a frame five
 * times a second (enough for a `perf_sample` every two minutes), three objectives completed at 2:30, 4:50 and 6:50, and a win at 7:00;
 * the debrief then sends the campaign progress and the payout, and the player reads it for a minute.
 */
function sevenMinuteWin(p: Page): { mission: MissionTelemetry } {
  p.tel.sessionStart('menu', 'three');
  p.tel.boot(1800);
  p.run(40);
  let second = 0;
  const mission = p.tel.missionStarted('deir_amun_2', false, () => viewAt(second * 20));
  p.tel.account('mission_start', ACCOUNT, { mission: 'deir_amun_2' });
  const done: Record<number, string> = { 150: 'reach', 290: 'clear', 410: 'hold' };
  p.run(420, (s) => {
    second = s;
    for (let f = 0; f < 5; f++) mission.onFrame(16);
    const id = done[s];
    if (id !== undefined) mission.onEvent({ kind: 'objective', id, status: 'complete', tick: s * 20 } as MissionEvent);
  });
  mission.onEvent({ kind: 'missionEnd', tick: 8400, result: 'victory', roeRating: 90, survivors: [], ledger: {} } as MissionEvent);
  p.tel.campaignProgress('deir_amun_2', 4);
  p.tel.account('payout', ACCOUNT, { mission: 'deir_amun_2', paid: 120 });
  p.run(60);
  return { mission };
}

const typesOf = (p: Page): string[] => p.requests.flatMap((r) => r.events.map((e) => e.type));
const count = (types: string[], t: string): number => types.filter((x) => x === t).length;

describe('requests for one seven-minute mission, won (GH-3129)', () => {
  it('the clocks this counts on: a heartbeat a minute, an interval flush every 30 s, a hold of five minutes for heartbeat and perf_sample', () => {
    expect(HEARTBEAT_MS).toBe(60_000);
    expect(FLUSH_MS).toBe(30_000);
    expect(HOLD_MS).toBe(300_000);
    expect([...WAITING_TYPES].sort()).toEqual(['heartbeat', 'perf_sample']);
  });

  /** Each request as the list of its event types, the boot's own request (sent before the mission began) set aside. */
  const missionRequests = (p: Page): string[][] => {
    expect(p.requests[0]?.events.map((e) => e.type)).toEqual(['session_start', 'boot']);
    return p.requests.slice(1).map((r) => r.events.map((e) => e.type));
  };

  it('BEFORE (every event leaves at the next interval flush): 10 requests for the mission, 5 of them a heartbeat with nothing new', () => {
    const p = page(0);
    sevenMinuteWin(p);
    const reqs = missionRequests(p);
    expect(reqs.length).toBe(10);
    expect(reqs.filter((r) => r.every((t) => WAITING_TYPES.has(t as TelemetryEvent['type']))).length).toBe(5);
    expect(p.queued()).toBe(0);
  });

  it('AFTER: 5 requests for the mission, and none carries a heartbeat or a perf_sample alone', () => {
    const p = page(HOLD_MS);
    sevenMinuteWin(p);
    expect(missionRequests(p)).toEqual([
      ['mission_start', 'account'],
      ['heartbeat', 'heartbeat', 'perf_sample', 'objective'],
      ['heartbeat', 'heartbeat', 'perf_sample', 'objective', 'heartbeat'],
      ['heartbeat', 'perf_sample', 'objective', 'heartbeat', 'mission_end'],
      ['campaign_progress', 'account'],
    ]);
    expect(p.queued()).toBe(0);
  });

  it('the SAME events arrive under both rules, and the same play time: 7 heartbeats, 420 s', () => {
    const before = page(0);
    const after = page(HOLD_MS);
    sevenMinuteWin(before);
    sevenMinuteWin(after);
    expect(typesOf(after).sort()).toEqual(typesOf(before).sort());
    expect(count(typesOf(after), 'heartbeat')).toBe(7);
    expect(count(typesOf(after), 'perf_sample')).toBe(3);
    const credited = (p: Page): number => p.requests.reduce((n, r) => n + secondsCredited(r.events), 0);
    expect(credited(before)).toBe(420);
    expect(credited(after)).toBe(420);
    // Each event keeps the time it happened, whenever it is sent: the heartbeats are a minute apart in `t` in both.
    const beats = (p: Page): number[] => p.requests.flatMap((r) => r.events.filter((e) => e.type === 'heartbeat').map((e) => e.t));
    expect(beats(after)).toEqual(beats(before));
    expect(beats(after).map((t, i, all) => (i === 0 ? 0 : t - (all[i - 1] ?? 0)))).toEqual([0, 60_000, 60_000, 60_000, 60_000, 60_000, 60_000]);
  });
});

describe('a mission with no news: heartbeats wait, and are never lost to a closed or hidden tab (GH-3129)', () => {
  /** A mission with no objective reached: the player closes the tab `seconds` in. Frames are not fed, so no perf_sample. */
  function quiet(holdMs: number, seconds: number): { p: Page; mission: MissionTelemetry } {
    const p = page(holdMs);
    p.tel.sessionStart('mission', 'three');
    p.run(40); // the boot's request leaves
    const mission = p.tel.missionStarted('deir_amun_2', false, () => viewAt(0));
    p.run(seconds);
    return { p, mission };
  }
  const beatsIn = (p: Page): number => count(typesOf(p), 'heartbeat');

  it('ten quiet minutes: 9 heartbeat requests before, 1 after (six heartbeats together, the next four waiting)', () => {
    // Both runs begin with the same two requests: the session's start, then the mission's.
    const before = quiet(0, 600).p;
    expect(before.requests.length).toBe(2 + 9);
    const after = quiet(HOLD_MS, 600).p;
    expect(after.requests.length).toBe(2 + 1);
    expect(after.requests[2]?.events.map((e) => e.type)).toEqual(Array(6).fill('heartbeat'));
    expect(after.queued()).toBe(4);
    // The oldest waits the hold and then for the next interval: never longer than the two together.
    const beats = after.requests[2]?.events ?? [];
    expect((beats.at(-1)?.t ?? 0) - (beats[0]?.t ?? 0)).toBeLessThanOrEqual(HOLD_MS + FLUSH_MS);
  });

  it('the tab is CLOSED 4 min 50 s in: the page-hide beacon carries all four heartbeats and the abandoned mission_end (240 s credited, as before)', () => {
    for (const hold of [0, HOLD_MS]) {
      const { p } = quiet(hold, 290);
      p.pagehide();
      expect(beatsIn(p), `hold ${hold}`).toBe(4);
      expect(p.requests.reduce((n, r) => n + secondsCredited(r.events), 0), `hold ${hold}`).toBe(240);
      const last = p.requests.at(-1);
      expect(last?.beacon).toBe(true);
      expect(last?.events.at(-1)).toMatchObject({ type: 'mission_end', result: 'abandoned' });
      expect(p.queued()).toBe(0);
    }
    // After the change the four heartbeats are IN that beacon; before, three had already left a minute at a time.
    const after = quiet(HOLD_MS, 290).p;
    after.pagehide();
    expect(after.requests.at(-1)?.events.filter((e) => e.type === 'heartbeat').length).toBe(4);
  });

  it('the tab is HIDDEN 3 min 10 s in (a phone switching apps): what waits is sent by the beacon then, and the mission is not ended', () => {
    const { p, mission } = quiet(HOLD_MS, 190);
    expect(beatsIn(p)).toBe(0); // three heartbeats are waiting
    expect(p.queued()).toBe(3);
    p.setVisible(false);
    p.hidden();
    expect(beatsIn(p)).toBe(3);
    expect(p.requests.at(-1)?.beacon).toBe(true);
    expect(typesOf(p)).not.toContain('mission_end');
    // Hidden for two minutes: no heartbeat is made, so nothing is queued and nothing is sent.
    const sent = p.requests.length;
    p.run(120);
    expect(p.requests.length).toBe(sent);
    expect(p.queued()).toBe(0);
    // Back, and the mission goes on: the next heartbeats wait again.
    p.setVisible(true);
    p.run(60);
    expect(p.queued()).toBe(1);
    mission.end();
    expect(beatsIn(p)).toBe(4);
  });

  it('the page dies with no signal at all (a browser crash): what waits is lost, 4 heartbeats here and never more than the hold plus one interval', () => {
    const { p } = quiet(HOLD_MS, 290);
    // Nothing is called. What had been sent is all the server has.
    expect(beatsIn(p)).toBe(0);
    expect(p.queued()).toBe(4);
    expect(p.queued() * 60_000).toBeLessThanOrEqual(HOLD_MS + FLUSH_MS);
    // The most that can ever wait: the ten quiet minutes above never hold more than six.
    const long = quiet(HOLD_MS, 1800).p;
    expect(Math.max(...long.requests.map((r) => r.events.filter((e) => e.type === 'heartbeat').length))).toBe(6);
  });

  it('an opt-out empties the queue at the next interval, due or not: waiting heartbeats never leave after it', () => {
    const { p } = quiet(HOLD_MS, 130);
    expect(p.queued()).toBe(2);
    const sent = p.requests.length;
    p.optOut();
    p.run(30);
    expect(p.queued()).toBe(0);
    expect(p.requests.length).toBe(sent);
  });
});

describe('the server has enough for the day: the page stops sending until the next UTC day (GH-3129)', () => {
  /** A server whose day is full: every answer carries the whole seconds to the next 00:00 UTC, worked out here from the page's clock. */
  const FULL: Server = (now) => String(Math.ceil((86_400_000 - (now % 86_400_000)) / 1000));

  it('a full day, a seven-minute win: 6 requests go to a server that says nothing (all refused), 1 to a server that says so', () => {
    // The old answer: the page cannot know, and sends everything.
    const blind = page(HOLD_MS, OLD_SERVER);
    sevenMinuteWin(blind);
    expect(blind.requests.length).toBe(6);
    expect(blind.resting()).toBe(false);
    // The new answer: the boot's request is told, and nothing follows it. Nothing is queued either.
    const told = page(HOLD_MS, FULL);
    sevenMinuteWin(told);
    expect(told.requests.map((r) => r.events.map((e) => e.type))).toEqual([['session_start', 'boot']]);
    expect(told.resting()).toBe(true);
    expect(told.queued()).toBe(0);
  });

  it('nothing leaves by any door while it rests: not the interval, a mission end, a hidden page or a closed tab', () => {
    const p = page(HOLD_MS, FULL);
    p.tel.sessionStart('menu', 'three');
    p.run(40);
    expect(p.requests.length).toBe(1);
    const mission = p.tel.missionStarted('deir_amun_2', false, () => viewAt(0));
    p.run(400);
    p.hidden();
    mission.end();
    p.tel.missionStarted('deir_amun_2', true, () => viewAt(0));
    p.run(100);
    p.pagehide();
    expect(p.requests.length).toBe(1);
    expect(p.queued()).toBe(0);
  });

  it('it starts again at the next UTC day, with that day\'s events only: nothing from the rest is sent late', () => {
    // 23:50:00 UTC. The first request is answered "600 seconds".
    const start = Date.UTC(2026, 11, 24, 23, 50, 0);
    const midnight = Date.UTC(2026, 11, 25, 0, 0, 0);
    let full = true;
    const p = page(HOLD_MS, (now) => (full ? String(Math.ceil((midnight - now) / 1000)) : null), start);
    p.tel.sessionStart('menu', 'three');
    p.run(30);
    expect(p.requests.length).toBe(1);
    const mission = p.tel.missionStarted('deir_amun_2', false, () => viewAt(0));
    // To 23:59:59: resting, nothing sent.
    p.run(569);
    expect(p.now()).toBe(midnight - 1000);
    expect(p.resting()).toBe(true);
    expect(p.requests.length).toBe(1);
    // Midnight: the rest is over and the server's new day has room.
    full = false;
    p.run(1);
    expect(p.resting()).toBe(false);
    p.run(200);
    mission.end();
    const after = p.requests.slice(1).flatMap((r) => r.events);
    expect(after.length).toBeGreaterThan(0);
    for (const e of after) expect(e.t).toBeGreaterThanOrEqual(midnight);
    // The mission's start was dropped during the rest; its end, on the new day, is sent.
    expect(after.map((e) => e.type)).not.toContain('mission_start');
    expect(after.at(-1)?.type).toBe('mission_end');
  });

  it('an answer of the old kind in the middle of a day changes nothing: the page goes on sending', () => {
    const p = page(HOLD_MS, OLD_SERVER);
    sevenMinuteWin(p);
    const again = page(HOLD_MS);
    sevenMinuteWin(again);
    expect(p.requests.map((r) => r.events.map((e) => e.type))).toEqual(again.requests.map((r) => r.events.map((e) => e.type)));
    expect(p.requests.length).toBe(6);
  });

  it('a nonsense answer is not heeded, and a huge one is cut to a day', () => {
    for (const junk of ['', '0', '-5', '1.5', '1e9', ' 60', 'soon', 'Wed, 21 Oct 2026 07:28:00 GMT', '1234567890']) {
      const p = page(HOLD_MS, () => junk);
      p.tel.sessionStart('menu', 'three');
      p.run(30);
      expect(p.resting(), JSON.stringify(junk)).toBe(false);
    }
    const p = page(HOLD_MS, () => '999999999');
    p.tel.sessionStart('menu', 'three');
    p.run(30);
    expect(p.resting()).toBe(true);
    p.run(REST_MAX_S - 1);
    expect(p.resting()).toBe(true);
    p.run(1);
    expect(p.resting()).toBe(false);
  });

  it('a clock set back during a rest does not lengthen it past a day', () => {
    const p = page(HOLD_MS, () => '600');
    p.tel.sessionStart('menu', 'three');
    p.run(30);
    expect(p.resting()).toBe(true);
    p.setNow(p.now() - 30 * 86_400_000);
    expect(p.resting()).toBe(false);
  });

  it('a short rest is heeded too (any whole seconds): 90 s of silence, then sending again', () => {
    let first = true;
    const p = page(HOLD_MS, () => (first ? ((first = false), '90') : null));
    p.tel.sessionStart('menu', 'three');
    p.run(30);
    p.tel.tutorialStep(1, 5);
    p.run(60);
    expect(p.requests.length).toBe(1);
    p.run(30);
    p.tel.tutorialStep(2, 5);
    p.run(30);
    expect(p.requests.length).toBe(2);
    expect(p.requests[1]?.events.map((e) => e.type)).toEqual(['tutorial_step']);
  });

  it('an answer that arrives late: what was queued meanwhile is dropped at the next interval, not kept for tomorrow', () => {
    // The network here answers when the test says, as a real one does, not inside `post`.
    let now = NOON;
    let heed: (h: string | null) => void = () => {};
    const posts: string[] = [];
    const line = reportLine({
      transport: (h) => {
        heed = h;
        return { post: (b) => void posts.push(b), beacon: () => true };
      },
      now: () => now,
      optedOut: () => false,
    });
    const envelope = { v: 1 as const, player: '0f8fad5b-d9cb-469f-a165-70867728950e', session: '7c9e6679-7425-40de-944b-e07fc1f90ae7', build: '0.140.0' };
    const beat = (t: number): TelemetryEvent => ({ ...envelope, t, type: 'heartbeat', mission: 'm', tick: 1 });
    line.sink.push({ ...envelope, t: now, type: 'mission_start', mission: 'm', replay: false });
    line.tick();
    expect(posts.length).toBe(1);
    // A heartbeat is queued while that request is in the air; then its answer lands.
    line.sink.push(beat(now));
    expect(line.pending()).toBe(1);
    heed('600');
    now += FLUSH_MS;
    line.tick();
    expect(line.pending()).toBe(0);
    expect(posts.length).toBe(1);
  });
});

