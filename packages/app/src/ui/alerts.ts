/**
 * One tick of events, turned into the few things worth telling a commander
 * about. Pure: no DOM, no `Sim`, no clock of its own -- everything it needs
 * about the world arrives through `AlertWorld`, so the whole model is
 * node-testable and a caller can hand it a fixture instead of a battle.
 *
 * Four jobs, and the middle two are the point:
 *
 *  - CLASSIFY. A tick's `SimEvent`s and `MissionEvent`s say a great many
 *    things; a few are worth an alert -- a unit lost, a unit taking fire, an
 *    objective moving, (WP-P5) something ARRIVING: an enemy wave, a unit
 *    from the dock, a scripted reinforcement, and (PA-19) an enemy the
 *    player's own units killed. Each gets a TIER --
 *    minor / important / major (audit pass C3, and the same three names the
 *    audio plan's cue tiers use, `docs/polish/audio-plan.md` §3 and D-A2) --
 *    which the feed styles by and the jump key ranks by.
 *  - SAY WHO AND WHERE (WP-P5, PA-06). Every line names the unit and a
 *    `Place` (`alert-place.ts`): "in view", or a compass bearing from the
 *    camera. "under fire — 1 unit" told a commander that something,
 *    somewhere, was wrong; he could not act on it.
 *  - COALESCE. A transport dying disembarks its riders hurt and kills some of
 *    them in the SAME tick, so several `unitLost` events arrive together. One
 *    line per unit TYPE per tick, with a count, is the answer: a squad wipe
 *    reads "Rifle squad lost (3)" rather than three identical lines, and a
 *    burst spanning two types is two lines by design, because "you lost 4
 *    things" tells a commander nothing he can act on.
 *  - COOL DOWN. Under fire is a CONDITION, not an event, and the sim reports
 *    it as one `fire` per round. Without a per-entity cooldown the feed is a
 *    firehose that says the same thing forty times a second.
 *
 * Two exclusions, both deliberate.
 *
 * `nearMiss` is not read at all. It carries `shooter`, `weaponId`, `x` and
 * `y` and NO target (`packages/sim/src/sim.ts`, the `nearMiss` member of
 * `SimEvent`) -- so it cannot name a victim without a spatial query this
 * model has no world for. `fire` and `impact` both carry `target`, and that
 * is the whole of the under-fire signal here.
 *
 * A unit lost this tick raises no under-fire alert, even though the round
 * that killed him lands in the same tick and is in the same array. The loss
 * is the louder fact; two lines for one event is exactly the noise this
 * model exists to stop.
 *
 * No `t()` call in this file. It returns catalogue KEYS and params, and the
 * caller resolves them where it renders -- the convention
 * `selection-model.ts`'s `ORDERS[].label` and `input/keymap.ts`'s
 * `ACTIONS[].label` already follow, for the identical reason: a table
 * resolved at import time freezes in whatever locale was active before
 * `main.ts`'s boot ever calls `setCatalogue`.
 */

import type { MissionEvent, ObjectiveStatus, SimEvent } from '@lions/sim';
import { FM_DRILL_HALT, TICKS_PER_SECOND, fx } from '@lions/sim';
import { isHostileSide, isOwnSide } from '@lions/render';
import { distinctPlaces, type Place } from './alert-place';
import { ALERT_CUE, OBJECTIVE_CUE, type CueId } from './cues';
import type { Tone } from './hud-model';

/**
 * How loud an event is (audit pass C3; B1's Level 1 is `important` and
 * `major`). The names are shared with the audio cue tiers on purpose -- one
 * vocabulary for what the player hears and what the feed shows:
 *
 *  - `minor`: under fire, a man pinned; an enemy on foot killed (PA-19);
 *    an arrival of ours, dock or scripted (VR-37). Glanceable,
 *    never nagging.
 *  - `important`: a foot unit lost, an enemy wave, a new tasking, a man or a
 *    civilian taken, an ambush (VR-37),
 *    a Conduct penalty, one of ours broken, one of our vehicles immobilised
 *    or its gun knocked out (pass C2/C4, A1) -- something went wrong or
 *    changed, and here is where.
 *  - `major`: a vehicle, an aircraft or a named veteran lost; an enemy
 *    vehicle or aircraft killed (PA-19); an objective completed or failed;
 *    the mission ending -- a fact that changes the plan.
 */
export type AlertTier = 'minor' | 'important' | 'major';

export const TIER_RANK: Readonly<Record<AlertTier, number>> = { minor: 0, important: 1, major: 2 };

/** A line for the feed, as a catalogue key and its params -- never wording.
 *  `tone` is semantic and never a colour (`hud-model.ts`'s own rule).
 *  `place` is worded where the line is rendered (`alertNotice` resolves it
 *  into the `{place}` param), for the same import-time-locale reason this
 *  file never calls `t()`. */
export interface AlertLine {
  key: string;
  params: Readonly<Record<string, string | number>>;
  tone: Tone;
  place?: readonly Place[];
}

export interface Alert {
  kind: 'unitLost' | 'kill' | 'surrendered' | 'wounded' | 'conductGain' | 'underFire' | 'objective' | 'wave' | 'arrival' | 'pinned' | 'ambush' | 'ambushSprung' | 'formationContact' | 'formationCall' | 'landRefused' | 'removed' | 'roe' | 'broken' | 'damaged' | 'tunnel' | 'device' | 'zone' | 'supply' | 'production' | 'rounds';
  tier: AlertTier;
  /** Good or bad, as the minimap ring wears it (VR-36): the line's own tone
   *  where there is a line, and for a lineless alert the tone its line would
   *  have had -- an objective by its status, a man taken `bad`, a pinned man
   *  `warn`. Semantic, never a colour (`hud-model.ts`'s rule). */
  tone: Tone;
  /** The feed line, or `null` when another part of the HUD owns the wording
   *  -- an objective's text is `describeMissionEvent`'s, not this model's. */
  line: AlertLine | null;
  /** The cue the mixer plays for it (polish pass F, `cues.ts` ->
   *  `data/audio.json`), or null. An alert's cue is its TIER's
   *  (`ALERT_CUE`), so what the feed shows and what the player hears are one
   *  vocabulary; an objective sounds its own status instead (new, complete
   *  and failed are three cues), and an arrival is silent -- the announcer
   *  and the dock carry it. The caller plays one cue a tick (`tickCue`). */
  cue: CueId | null;
  /** Where the camera jumps when the player acts on the alert, in tiles, or
   *  `null` when nothing on the map can be pointed at. */
  at: { x: number; y: number } | null;
  /** Every point the minimap should flash: `at` and, for a wave that enters
   *  from several markers at once, each of the others. */
  marks: readonly { x: number; y: number }[];
  /** How many events this one alert stands for. */
  count: number;
}

/** A mission wave as the alert layer needs it: a structural subset of
 *  `MissionJson`'s `enemy.waves[]`, so a test can hand it a literal. */
export interface AlertWave {
  at_seconds: number;
  trigger?: string;
  units: readonly { count: number; from?: string }[];
}

/** Everything about the world this model may ask, and nothing more. Kept
 *  structural so a test supplies plain functions rather than a `Sim`. */
export interface AlertWorld {
  posOf(entity: number): { x: number; y: number } | null;
  sideOf(entity: number): number;
  /** The unit type id an entity is (`sim.unitTypes[typeIdx].id`). */
  typeOf(entity: number): string;
  unitName(typeId: string): string;
  objectiveAt(id: string): { x: number; y: number } | null;
  /** WP-P5: where a tile point lies from the camera, right now. */
  placeOf(x: number, y: number): Place;
  /** WP-P5: how heavy a loss of this unit is -- `major` for a vehicle, an
   *  aircraft or a named veteran, `important` for anything on foot. PA-19
   *  reads it for an enemy kill too: `major` there is a vehicle or an
   *  aircraft, and anything else is a minor line. */
  lossTier(entity: number, typeId: string): AlertTier;
  /** GH-707: is this a `wounded`-role type (a man down), whose "loss" is a bleed-out and is worded so.
   *  Optional so a fixture with no wounded need not carry it; absent reads false. */
  isWoundedType?(typeId: string): boolean;
  /** WP-P5: the mission's waves, in authored order (`[]` without one). */
  waves: readonly AlertWave[];
  /** WP-P5: is this objective complete now -- the gate a `trigger` wave
   *  waits on (`MissionRuntime.stepWaves`). */
  objectiveDone(id: string): boolean;
  /** WP-P5: a named map marker, in tiles, or null. */
  markerAt(name: string): { x: number; y: number } | null;
  /** WP-P5: the unit the dock just delivered -- the newest living unit of
   *  this type on the viewer's side -- in tiles, or null. */
  arrivedAt(typeId: string): { x: number; y: number } | null;
  /** WP-P5: for a LABELLED `reinforce` trigger, its label and where its
   *  units arrive; null for any other trigger. */
  reinforcement(triggerId: string): { label: string; points: readonly { x: number; y: number }[] } | null;
  /** The side the player commands (network design §5.1), 0 in single-player:
   *  "ours" and "the enemy" in every line below are relative to it. */
  readonly viewer: number;
  /** GH-3284: has this unit nothing left to fire, and is every weapon of it that can run out full (`rounds-card.ts`'s
   *  `roundsSpent` and `roundsFull`)? Optional: a world whose units never run out supplies neither, and hears neither line. */
  roundsSpent?(entity: number): boolean;
  roundsFull?(entity: number): boolean;
  /** F2 P2-4: the centre of a named map zone, in tiles, or null. */
  zoneAt(zone: string): { x: number; y: number } | null;
  /** F2 P2-4: who holds an income zone right now (-1 when nobody, or when the
   *  mission has no such zone). Read at alert time: the runtime's zone list is
   *  reused storage and nothing here keeps it. */
  zoneHolder(zone: string): number;
  /** F2 P2-4: the first cut tile of a supply line -- `route[cutSpan[0]]` --
   *  or the route's midpoint when the span is unknown; `zone` null is the
   *  convoy. Null when there is no route (so no place). It answers for an
   *  OPEN line too -- it places, it does not judge; `supplyCut` judges. */
  supplyCutAt(zone: string | null): { x: number; y: number } | null;
  /** F2 P2-4: why the live supply line is cut right now (the runtime's own
   *  `CutCause`), or null while it is open or absent; `zone` null is the
   *  convoy. Read at alert time, like `zoneHolder`. */
  supplyCut(zone: string | null): string | null;
  /** F4: the viewer's production lines, in line order -- whether each is
   *  paused by an enemy near its camp exit (`productionLines(side)[i]
   *  .contested`) and where that exit is, in tiles. Read at alert time; the
   *  pause is a FIELD, not an event, so the alert is this model's edge of it.
   *  Optional: a sandbox, a fixture or a mission without camps supplies none. */
  productionLines?(): readonly { readonly contested: boolean; readonly exit: { readonly x: number; readonly y: number } }[];
}

/** What has to survive between ticks. Read-only on the way in and
 *  copy-on-write on the way out, so a caller holding an older state cannot
 *  have it changed underneath. */
export interface AlertState {
  /** When each entity last made the feed as under fire. */
  readonly lastUnderFire: ReadonlyMap<number, number>;
  /** Indices into `AlertWorld.waves` already announced. */
  readonly wavesSeen: ReadonlySet<number>;
  /** The tick the pinned cue last sounded (polish pass F), for its own
   *  cooldown. */
  readonly lastPinned: number;
  /** GH-471: tunnel routes whose discovery has been announced this mission. */
  readonly tunnelsAnnounced: ReadonlySet<number>;
  /** F2 P2-4: the viewer's income zones by name -- `own` while held,
   *  `contested` while held and fought over. A zone absent here is not ours;
   *  the event carries only the NEW holder, so the old one lives here. */
  readonly zones: ReadonlyMap<string, 'own' | 'contested'>;
  /** F2 P2-4: supply lines remembered as cut, by zone name (`''` is the
   *  convoy). A line lost with its holder clears silently (C-R19), so the
   *  zone's `zoneHolder` event drops its entry. */
  readonly cuts: ReadonlyMap<string, string>;
  /** F2 P2-4: the tick each zone last RAISED a cue, for `ZONE_COOLDOWN_TICKS`. */
  readonly zoneCued: ReadonlyMap<string, number>;
  /** F4: each production line's `contested` as last read, by line index --
   *  the false -> true edge is the paused alert. */
  readonly linesPaused: readonly boolean[];
  /** F4: the tick each line last raised its paused alert, for
   *  `PRODUCTION_PAUSED_COOLDOWN_TICKS`. */
  readonly lineCued: ReadonlyMap<number, number>;
  /** GH-707 P2: the tick each squad (or, for a man downed with no squad, each wounded TYPE) last
   *  raised a "man down" line, for `MAN_DOWN_COOLDOWN_TICKS`. */
  readonly lastManDown: ReadonlyMap<string, number>;
  /** GH-707: has a man of ours gone down this mission yet. The FIRST is `important`, so the jump key
   *  takes the player to him; every later one is `minor`. */
  readonly manDownRaised: boolean;
  /** GH-3284: units of ours the feed has said have no rounds left, until they are full again; the value is whether running out again
   *  would be news. It is false while a unit fires each round as it is handed over beside a supply point (that is one line, not one a
   *  round) and true once it has held two rounds or more since. */
  readonly roundsOut: ReadonlyMap<number, boolean>;
}

/**
 * Five seconds at the sim's 20 Hz tick.
 *
 * A number rather than "once per engagement" because an engagement has no
 * end this function can see: it is handed one tick's events and no history
 * beyond a map of stamps, and nothing in the sim's event stream says "that
 * firefight is over". A fixed window is the only thing a pure function can
 * answer with, and five seconds is long enough that a sustained burst is one
 * line while a unit pinned for a minute still speaks up a dozen times --
 * each of which the feed now merges into the line already saying so
 * (`feed-model.ts`), rather than stacking.
 */
export const UNDER_FIRE_COOLDOWN_TICKS = 100;

export function initAlertState(): AlertState {
  return { lastUnderFire: new Map(), wavesSeen: new Set(), lastPinned: -Infinity, tunnelsAnnounced: new Set(), zones: new Map(), cuts: new Map(), zoneCued: new Map(), linesPaused: [], lineCued: new Map(), lastManDown: new Map(), manDownRaised: false, roundsOut: new Map() };
}

/** Five seconds at 20 Hz. A squad that loses several men in one burst says "man down" ONCE
 *  (the men of one tick share a line with a count, below), and a squad still falling after
 *  that stays quiet until the window passes -- the feed merges a repeat inside 8 s anyway, and
 *  the radio call has its own 8 s cooldown. Keyed by the squad, so two squads under fire each
 *  get their line. */
export const MAN_DOWN_COOLDOWN_TICKS = 100;

/** The catalogue key of a Conduct gain's feed line, by the reason the runtime gave
 *  (`mission.ts`'s `credit` calls). An unknown reason keeps the sim's own words. */
function conductGainKey(reason: string): string {
  if (reason === 'enemy wounded rescued') return 'alert.conductGain.enemy';
  if (reason === 'civilian wounded rescued') return 'alert.conductGain.civilian';
  if (reason === 'prisoner taken') return 'alert.conductGain.prisoner';
  return 'alert.conductGain.other';
}

/** A man pinned sounds the minor cue at most once in four seconds, whoever
 *  he is (the audio plan's "first in 4 s"): a pinned squad pins in a ripple,
 *  and the feed's own pinned line (GH-262) already names each one. */
export const PINNED_COOLDOWN_TICKS = 80;

/** Ten seconds at 20 Hz. A zone on the edge of a fight flips holder every few
 *  ticks, and each flip would otherwise chime, flash the minimap and re-arm
 *  the jump key. Inside this window of a zone's last CUED alert, a further
 *  transition keeps its feed line (the feed merges it) but takes no cue, no
 *  flash and no jump target. Longer than the feed's 8 s merge window, so a
 *  flicker is one chime per merged line; a real change after it cues again. */
export const ZONE_COOLDOWN_TICKS = 200;

/** Ten seconds at 20 Hz. A camp on the edge of a fight pauses and resumes as an
 *  enemy steps in and out of the six-tile radius round its exit; one line a
 *  pause, not one a step. Inside this window of a line's last paused alert, a
 *  fresh pause of the same line says nothing -- the row's own glyph and word
 *  still say it, on the dock. There is no resume alert at all (the row clears). */
export const PRODUCTION_PAUSED_COOLDOWN_TICKS = 200;

/**
 * Which authored wave a `wave` event is. The event carries only its tick and
 * its head count (`MissionEvent`), and the sim is not to be changed for a
 * presentation fact -- so this replays `MissionRuntime.stepWaves`' own rule:
 * waves are visited in authored order, each spawns once, a `trigger` wave is
 * due once its objective is complete and any other once the clock passes
 * `at_seconds`. Several waves due in one tick emit their events in that same
 * order, so the k-th event of a tick is the k-th due, unannounced wave.
 * Returns -1 when no authored wave fits (a mission edited under a running
 * game, or a fixture), and the line then goes out without a place.
 */
function dueWave(world: AlertWorld, seen: ReadonlySet<number>, tick: number): number {
  for (let i = 0; i < world.waves.length; i++) {
    if (seen.has(i)) continue;
    const w = world.waves[i];
    const due = w.trigger !== undefined ? world.objectiveDone(w.trigger) : tick >= w.at_seconds * TICKS_PER_SECOND;
    if (due) return i;
  }
  return -1;
}

export function alertsForTick(
  state: AlertState,
  sim: readonly SimEvent[],
  mission: readonly MissionEvent[],
  world: AlertWorld,
  tick: number,
): { state: AlertState; alerts: Alert[] } {
  const alerts: Alert[] = [];
  const { viewer } = world;
  let wavesSeen = state.wavesSeen;
  let zones: ReadonlyMap<string, 'own' | 'contested'> = state.zones;
  let cuts: ReadonlyMap<string, string> = state.cuts;
  let zoneCued: ReadonlyMap<string, number> = state.zoneCued;
  /** Copy-on-write edits of the two maps above. */
  const editZones = (f: (m: Map<string, 'own' | 'contested'>) => void): void => {
    const m = new Map(zones);
    f(m);
    zones = m;
  };
  const editCuts = (f: (m: Map<string, string>) => void): void => {
    const m = new Map(cuts);
    f(m);
    cuts = m;
  };
  /** Whether a zone may cue now; stamps the tick when it may. */
  const zoneMayCue = (zone: string): boolean => {
    if (tick - (zoneCued.get(zone) ?? -Infinity) < ZONE_COOLDOWN_TICKS) return false;
    const m = new Map(zoneCued);
    m.set(zone, tick);
    zoneCued = m;
    return true;
  };
  /** F2 P2-4: held-ground and supply-line alerts, in event order. */
  const ground: Alert[] = [];

  // --- the mission half: what was lost, what moved, what arrived -----------
  const lostByType = new Map<string, number[]>();
  const lostEntities = new Set<number>();
  const objectives: { id: string; status: ObjectiveStatus }[] = [];
  const arrivals: Alert[] = [];
  /** Sound-only alerts (polish pass F): another surface owns their words. */
  const quiet: Alert[] = [];
  for (const e of mission) {
    if (e.kind === 'unitLost') {
      const group = lostByType.get(e.unit);
      if (group) group.push(e.entity);
      else lostByType.set(e.unit, [e.entity]);
      lostEntities.add(e.entity);
    } else if (e.kind === 'objective') {
      objectives.push({ id: e.id, status: e.status });
    } else if (e.kind === 'wave') {
      const index = dueWave(world, wavesSeen, e.tick);
      // Head count per entry marker, in authored order: the camera jumps to
      // the heaviest entry, and the minimap flashes every one of them.
      const byMarker = new Map<string, { at: { x: number; y: number }; n: number }>();
      if (index >= 0) {
        const next = new Set(wavesSeen);
        next.add(index);
        wavesSeen = next;
        for (const u of world.waves[index].units) {
          if (u.from === undefined) continue;
          const at = world.markerAt(u.from);
          if (at === null) continue;
          const entry = byMarker.get(u.from);
          if (entry) entry.n += u.count;
          else byMarker.set(u.from, { at, n: u.count });
        }
      }
      const entries = [...byMarker.values()];
      let heaviest: { at: { x: number; y: number }; n: number } | null = null;
      for (const entry of entries) if (heaviest === null || entry.n > heaviest.n) heaviest = entry;
      arrivals.push({
        kind: 'wave',
        tier: 'important',
        tone: 'bad',
        line: {
          key: 'alert.wave',
          params: { n: e.count },
          tone: 'bad',
          place: distinctPlaces(entries.map((m) => world.placeOf(m.at.x, m.at.y))),
        },
        // New contact is an important alert (polish pass F, A2), on top of
        // the wave's own announcement.
        cue: ALERT_CUE.important,
        at: heaviest?.at ?? null,
        marks: entries.map((m) => m.at),
        count: e.count,
      });
    } else if (e.kind === 'built' && isOwnSide(e.side, viewer)) {
      // R-F4-1: `built` carries the side; an enemy purchase raises no arrival.
      const at = world.arrivedAt(e.unit);
      // VR-37: minor and info, like the scripted reinforcement below. Both are
      // OUR units arriving, both are silent (the dock and the announcer carry
      // them), and the tier that matches a silent alert is the quiet one -- so
      // a delivery never draws the ring a lost tank does.
      arrivals.push({
        kind: 'arrival',
        tier: 'minor',
        tone: 'info',
        line: {
          key: 'alert.arrived',
          params: { name: world.unitName(e.unit) },
          tone: 'info',
          place: at === null ? [] : [world.placeOf(at.x, at.y)],
        },
        // Good news the dock and the announcer already carry: no cue.
        cue: null,
        at,
        marks: at === null ? [] : [at],
        count: 1,
      });
    } else if (e.kind === 'removed' && isOwnSide(e.side, viewer)) {
      // One of ours taken off the board (polish pass F, A2): not a death,
      // but a man gone. Sound only -- `describeMissionEvent` words it.
      const at = world.posOf(e.entity);
      quiet.push(soundOnly('removed', 'important', 'bad', at));
    } else if (e.kind === 'removed' && e.side === 2) {
      // A civilian taken (VR-37): important and bad, the same weight as a
      // man of ours taken -- on an evacuation it is a scored loss. Still
      // silent (MISSION_EVENT_SOUND's contract for a civilian) and still
      // worded by `describeMissionEvent`; what it gains is the ring where
      // they were taken.
      const at = world.posOf(e.entity);
      quiet.push({ kind: 'removed', tier: 'important', tone: 'bad', line: null, cue: null, at, marks: at === null ? [] : [at], count: 1 });
    } else if (e.kind === 'roe') {
      // A Conduct penalty (A9): the game's own mechanic, silent until now.
      quiet.push(soundOnly('roe', 'important', 'bad', null));
    } else if (e.kind === 'roeGain') {
      // GH-707 P2: Conduct earned by rescuing someone else's wounded. Good news, said once in
      // the feed with the quiet tier's chime; nothing on the map to point at.
      quiet.push({
        kind: 'conductGain',
        tier: 'minor',
        tone: 'good',
        line: { key: conductGainKey(e.reason), params: { gain: e.gain, score: e.score, reason: e.reason }, tone: 'good' },
        cue: ALERT_CUE.minor,
        at: null,
        marks: [],
        count: 1,
      });
    } else if (e.kind === 'zoneHolder') {
      // The line is gone with its holder (C-R19): no `corridor` event says so.
      if (cuts.has(e.zone)) {
        editCuts((m) => m.delete(e.zone));
      }
      const prev = zones.get(e.zone);
      const centre = world.zoneAt(e.zone);
      const place = centre === null ? [] : [world.placeOf(centre.x, centre.y)];
      const say = (key: string, tier: AlertTier, tone: Tone): void => {
        const loud = zoneMayCue(e.zone);
        ground.push({
          kind: 'zone',
          tier,
          tone,
          line: { key, params: {}, tone, place },
          cue: loud ? ALERT_CUE[tier] : null,
          at: loud ? centre : null,
          marks: loud && centre !== null ? [centre] : [],
          count: 1,
        });
      };
      const cutAlert = (): void => {
        // A takeover can land on a line already cut with no `corridor` event:
        // read the world, remember it, and say so. Only a line that IS cut:
        // `supplyCutAt` places an open line as readily as a cut one.
        const cause = world.supplyCut(e.zone);
        if (cause === null) return;
        const cutAt = world.supplyCutAt(e.zone);
        if (cutAt === null) return;
        editCuts((m) => m.set(e.zone, cause));
        const loud = zoneMayCue(e.zone + '/cut');
        ground.push({
          kind: 'supply',
          tier: 'important',
          tone: 'warn',
          line: { key: 'alert.supply.cut', params: { what: 'zone' }, tone: 'warn', place: [world.placeOf(cutAt.x, cutAt.y)] },
          cue: loud ? ALERT_CUE.important : null,
          at: loud ? cutAt : null,
          marks: loud ? [cutAt] : [],
          count: 1,
        });
      };
      let next: 'own' | 'contested' | undefined;
      if (e.contested) {
        // Contested ground we never held is the enemy's business, not news.
        next = prev === undefined ? undefined : 'contested';
        if (prev === 'own') say('alert.zone.contested', 'minor', 'warn');
      } else if (isOwnSide(e.holder, viewer)) {
        next = 'own';
        if (prev !== 'own') {
          say('alert.zone.gained', 'minor', 'good');
          cutAlert();
        }
      } else {
        next = undefined;
        if (prev !== undefined) say('alert.zone.lost', 'important', 'warn');
      }
      if (next !== prev) {
        editZones((m) => (next === undefined ? m.delete(e.zone) : m.set(e.zone, next)));
      }
    } else if (e.kind === 'corridor') {
      const name = e.zone ?? '';
      const remembered = cuts.get(name);
      // Only the viewer's lines: the convoy, or a zone the viewer holds.
      if (e.zone !== null && !isOwnSide(world.zoneHolder(e.zone), viewer)) {
        if (remembered !== undefined) editCuts((m) => m.delete(name));
        continue;
      }
      const at = world.supplyCutAt(e.zone);
      const place = at === null ? [] : [world.placeOf(at.x, at.y)];
      const what = e.zone === null ? 'convoy' : 'zone';
      if (e.cut !== null) {
        // A cut that only changes cause (interdicted -> vent -> unreachable)
        // is the same news: store the new cause, say nothing.
        const already = remembered !== undefined;
        editCuts((m) => m.set(name, e.cut as string));
        if (already) continue;
        ground.push({
          kind: 'supply',
          tier: 'important',
          tone: 'warn',
          line: { key: 'alert.supply.cut', params: { what }, tone: 'warn', place },
          cue: ALERT_CUE.important,
          at,
          marks: at === null ? [] : [at],
          count: 1,
        });
      } else if (remembered !== undefined) {
        editCuts((m) => m.delete(name));
        ground.push({
          kind: 'supply',
          tier: 'minor',
          tone: 'good',
          line: { key: 'alert.supply.open', params: { what }, tone: 'good', place },
          cue: ALERT_CUE.minor,
          at,
          marks: at === null ? [] : [at],
          count: 1,
        });
      }
    } else if (e.kind === 'trigger') {
      const r = world.reinforcement(e.id);
      if (r === null) continue;
      arrivals.push({
        kind: 'arrival',
        tier: 'minor',
        tone: 'info',
        line: {
          key: 'alert.reinforced',
          params: { label: r.label },
          tone: 'info',
          place: distinctPlaces(r.points.map((p) => world.placeOf(p.x, p.y))),
        },
        cue: null,
        at: r.points[0] ?? null,
        marks: r.points,
        count: 1,
      });
    }
  }

  // --- the sim half: who is being shot at ---------------------------------
  // Ordered and de-duplicated: the first entity to take a round is the one
  // the camera jumps to, and a unit hit six times is still one unit.
  const underFire: number[] = [];
  const seen = new Set<number>();
  let pinnedAt: number | null = null;
  let ambushed = false;
  /** GH-859 P1a: where our own ambush formation sprang this tick (its first finder), and how many. */
  const sprungOwn: { x: number; y: number }[] = [];
  let sprungOwnCount = 0;
  /** GH-859 P1b: our own entities that made a `halt` group's contact, and answered a call with a sortie, one per event. */
  const contactOwn: number[] = [];
  const answeredOwn: number[] = [];
  /** GH-1007: our carriers whose landing order was refused this tick (no clear ground). */
  const landRefusedOwn: number[] = [];
  const tunnelsFound: number[] = [];
  /** GH-7 S5: explosive devices that went off under one of ours this tick, and ones a team of ours cleared, where they lay. */
  const devicesOff: { x: number; y: number }[] = [];
  const devicesCleared: { x: number; y: number }[] = [];
  let tunnelsAnnounced = state.tunnelsAnnounced;
  /** VR-37: the first of ours a round was aimed at this tick -- where an
   *  ambush is marked. Never the ambusher: pointing at a hidden enemy is
   *  x-ray, and the man it hit is where the player has to look anyway. */
  let firstOwnHit = -1;
  /** PA-19: enemies the player's own units killed this tick, by type. */
  const killsByType = new Map<string, number[]>();
  /** Pass C2/C4 (A1): ours broken this tick, and our vehicles hit in a
   *  component -- by what the hit took. */
  const brokenOwn: number[] = [];
  /** GH-18 B3a: enemies who gave up this tick. */
  const gaveUp: number[] = [];
  const damagedOwn = new Map<'immobilised' | 'gunOut' | 'outOfAction', number[]>();
  /** GH-706: ours slowed (a wheel shot out) this tick, and ours a crew freed
   *  from stuck to slowed -- quieter than a kill, and never "immobilised". */
  const slowedOwn: number[] = [];
  const fieldFixedOwn: number[] = [];
  /** GH-10 S4: ours an ordered repair finished a step on this tick: the running gear, or the gun. The `done` step is not news (the
   *  design's §3 names only these two); `fieldFixed` keeps its wording for the crew's own fix. */
  const repairedGearOwn: number[] = [];
  const repairedGunOwn: number[] = [];
  /** GH-3284: ours that fired their last round this tick, and ours that are full again after having run out. */
  const roundsOutOwn: number[] = [];
  const roundsFullOwn: number[] = [];
  let roundsOut = state.roundsOut;
  /** GH-707 P2: our men downed this tick, grouped by the squad they fell from. */
  const manDown = new Map<string, { typeId: string; entities: number[] }>();
  for (const e of sim) {
    if (e.kind === 'woundedDown') {
      // Ours only: a wounded enemy or civilian is not the viewer's news (and naming one he has
      // not identified would be x-ray). `parent` is -1 for a squad's last man or a man downed
      // in place, who is then named by his own type.
      if (!isOwnSide(world.sideOf(e.entity), viewer)) continue;
      const typeId = world.typeOf(e.parent >= 0 ? e.parent : e.entity);
      const key = e.parent >= 0 ? `p${e.parent}` : `t${typeId}`;
      const group = manDown.get(key);
      if (group) group.entities.push(e.entity);
      else manDown.set(key, { typeId, entities: [e.entity] });
      continue;
    }
    if (e.kind === 'routed') {
      if (isOwnSide(world.sideOf(e.entity), viewer) && !lostEntities.has(e.entity)) brokenOwn.push(e.entity);
      continue;
    }
    if (e.kind === 'surrendered') {
      if (isHostileSide(world.sideOf(e.entity), viewer)) gaveUp.push(e.entity);
      continue;
    }
    if (e.kind === 'fieldFixed') {
      if (isOwnSide(world.sideOf(e.entity), viewer) && !lostEntities.has(e.entity)) fieldFixedOwn.push(e.entity);
      continue;
    }
    if (e.kind === 'repaired') {
      if (e.step !== 'done' && isOwnSide(world.sideOf(e.entity), viewer) && !lostEntities.has(e.entity)) {
        (e.step === 'gear' ? repairedGearOwn : repairedGunOwn).push(e.entity);
      }
      continue;
    }
    if (e.kind === 'storesEmpty') {
      if (roundsOut.get(e.entity) !== false && !lostEntities.has(e.entity) && isOwnSide(world.sideOf(e.entity), viewer) && world.roundsSpent?.(e.entity) === true) {
        roundsOut = new Map(roundsOut).set(e.entity, false);
        roundsOutOwn.push(e.entity);
      }
      continue;
    }
    if (e.kind === 'restocked') {
      if (roundsOut.has(e.entity) && !lostEntities.has(e.entity)) {
        if (world.roundsFull?.(e.entity) === true) {
          const rest = new Map(roundsOut);
          rest.delete(e.entity);
          roundsOut = rest;
          roundsFullOwn.push(e.entity);
        } else if (e.left > 1 && roundsOut.get(e.entity) === false) {
          roundsOut = new Map(roundsOut).set(e.entity, true);
        }
      }
      continue;
    }
    if (e.kind === 'component') {
      if (e.result === 'mobility_damaged') {
        if (isOwnSide(world.sideOf(e.target), viewer) && !lostEntities.has(e.target)) slowedOwn.push(e.target);
        continue;
      }
      const what =
        e.result === 'mobility_kill' ? 'immobilised' : e.result === 'firepower_kill' ? 'gunOut' : e.result === 'combat_ineffective' ? 'outOfAction' : null;
      if (what !== null && isOwnSide(world.sideOf(e.target), viewer) && !lostEntities.has(e.target)) {
        const group = damagedOwn.get(what);
        if (group) group.push(e.target);
        else damagedOwn.set(what, [e.target]);
      }
      continue;
    }
    if (e.kind === 'destroyed') {
      // Only an ENEMY (the other side, never a civilian on side 2) and only
      // one of OURS killed: a unit dying to its own side's fire, to a collapse with
      // no killer, or to anything the player did not do is not his to be
      // told about -- and naming an enemy nobody of ours engaged would be
      // x-ray. A loss of ours is `unitLost`'s, from the mission half.
      if (!isHostileSide(world.sideOf(e.entity), viewer) || e.by < 0 || !isOwnSide(world.sideOf(e.by), viewer)) continue;
      const typeId = world.typeOf(e.entity);
      const group = killsByType.get(typeId);
      if (group) group.push(e.entity);
      else killsByType.set(typeId, [e.entity]);
      continue;
    }
    if (e.kind === 'pinned') {
      if (pinnedAt === null && isOwnSide(world.sideOf(e.entity), viewer) && !lostEntities.has(e.entity)) pinnedAt = e.entity;
      continue;
    }
    // GH-471: a tunnel route identified by our side is the discovery beat --
    // the feed line, the minimap ring and the important cue, beside the
    // renderer's x-ray sweep. Once per route per mission: identification is
    // live, so a carrier walking in and out of sight of the same route
    // re-identifies it every time, and that is not news. `observer` is the
    // carrier (-1 when spoil alone got there): the line is placed where it
    // stands and the ring drawn there, since the carrier is over the route.
    if (e.kind === 'tunnelContact' && isOwnSide(e.side, viewer) && e.level === 'identified') {
      if (!tunnelsAnnounced.has(e.tunnel)) {
        tunnelsFound.push(e.observer);
        tunnelsAnnounced = new Set(tunnelsAnnounced).add(e.tunnel);
      }
      continue;
    }
    // GH-7 S5: a device going off is news when one of OURS set it off (the device is always the other side's, and the blast is
    // where our man stood, so naming it shows nothing he could not see); a device cleared, when our team cleared it. The
    // point is the device's own tile centre, from the event.
    if (e.kind === 'deviceDetonated') {
      if (e.trigger >= 0 && isOwnSide(world.sideOf(e.trigger), viewer)) devicesOff.push({ x: fx.toNumber(e.x), y: fx.toNumber(e.y) });
      continue;
    }
    if (e.kind === 'deviceDefused') {
      if (isOwnSide(world.sideOf(e.by), viewer)) devicesCleared.push({ x: fx.toNumber(e.x), y: fx.toNumber(e.y) });
      continue;
    }
    if (e.kind === 'ambushSprung') {
      // `entity` is the ambusher: one of ours springing is good news. No
      // position: pointing the minimap at a hidden enemy would be x-ray.
      if (!isOwnSide(world.sideOf(e.entity), viewer)) ambushed = true;
      continue;
    }
    // GH-859 P1a: an ambush formation of OURS sprang together. An enemy's raises nothing new --
    // the per-unit `ambushSprung` above already says "ambush" for it -- and the event carries
    // no position of theirs to point at (x-ray). `entity` is OUR unit that found the enemy.
    if (e.kind === 'formationSprung') {
      if (isOwnSide(e.side, viewer)) {
        sprungOwnCount++;
        const at = world.posOf(e.entity);
        if (at !== null) sprungOwn.push(at);
      }
      continue;
    }
    // GH-859 P1b: our own column halted on contact. A `press` group (the Attack) goes on fighting and says nothing new, and
    // an enemy's raises nothing (the event carries a point of theirs, and `entity` is the member of theirs that made it).
    if (e.kind === 'formationContact') {
      if (isOwnSide(e.side, viewer) && e.drill === FM_DRILL_HALT) contactOwn.push(e.entity);
      continue;
    }
    // GH-859 P1b: one of our aircraft answers the group's call (a strike or a spot). A medic's answer, and anyone's coming
    // home, are the group's business and the card's, not news; the enemy's calls are never ours to hear.
    if (e.kind === 'formationCall') {
      if (isOwnSide(e.side, viewer) && (e.call === 'strike' || e.call === 'spot')) answeredOwn.push(e.entity);
      continue;
    }
    // GH-1007 D3: a landing refused for want of ground, a feed line and never a world mark. Ours only: the
    // enemy's refusal is not the viewer's news. One line per event.
    if (e.kind === 'landRefused') {
      if (isOwnSide(world.sideOf(e.carrier), viewer)) landRefusedOwn.push(e.carrier);
      continue;
    }
    if (e.kind !== 'fire' && e.kind !== 'impact') continue;
    const target = e.target;
    // -1 is a round aimed at a building rather than at anybody -- `fire`'s
    // own field doc in `SimEvent`.
    if (target < 0) continue;
    // An enemy under fire is good news, and nobody needs telling about it.
    if (!isOwnSide(world.sideOf(target), viewer)) continue;
    if (firstOwnHit < 0) firstOwnHit = target;
    // He is already the subject of a `unitLost` line this same tick.
    if (lostEntities.has(target)) continue;
    if (seen.has(target)) continue;
    seen.add(target);
    underFire.push(target);
  }

  const kept = underFire.filter(
    (entity) => tick - (state.lastUnderFire.get(entity) ?? -Infinity) >= UNDER_FIRE_COOLDOWN_TICKS,
  );

  // Copy-on-write, and the old object back untouched when nothing changed --
  // so a caller can compare identity to know the tick was quiet.
  let lastUnderFire = state.lastUnderFire;
  if (kept.length > 0) {
    const next = new Map(state.lastUnderFire);
    for (const entity of kept) next.set(entity, tick);
    lastUnderFire = next;
  }
  const pinnedSounds = pinnedAt !== null && tick - state.lastPinned >= PINNED_COOLDOWN_TICKS;
  const lastPinned = pinnedSounds ? tick : state.lastPinned;

  // F4: a camp's line paused by an enemy near its exit. Not an event -- the
  // runtime reports `contested` as a field -- so the alert is this model's
  // false -> true edge of it, one line per line per cooldown, at the exit (so
  // the minimap flashes there, as any alert does). No resume alert.
  const paused: Alert[] = [];
  let linesPaused = state.linesPaused;
  let lineCued = state.lineCued;
  const lines = world.productionLines?.() ?? [];
  const nowPaused = lines.map((l) => l.contested);
  if (nowPaused.length !== linesPaused.length || nowPaused.some((p, i) => p !== linesPaused[i])) {
    lines.forEach((l, i) => {
      if (!l.contested || linesPaused[i] === true) return;
      if (tick - (lineCued.get(i) ?? -Infinity) < PRODUCTION_PAUSED_COOLDOWN_TICKS) return;
      lineCued = new Map(lineCued).set(i, tick);
      paused.push({
        kind: 'production',
        tier: 'important',
        tone: 'warn',
        line: { key: 'alert.productionPaused', params: { n: i + 1 }, tone: 'warn', place: [world.placeOf(l.exit.x, l.exit.y)] },
        cue: ALERT_CUE.important,
        at: { x: l.exit.x, y: l.exit.y },
        marks: [{ x: l.exit.x, y: l.exit.y }],
        count: 1,
      });
    });
    linesPaused = nowPaused;
  }

  // GH-707 P2: one "man down" line per squad per cooldown, counting the men of this tick.
  const downs: Alert[] = [];
  let lastManDown = state.lastManDown;
  let manDownRaised = state.manDownRaised;
  for (const [key, group] of manDown) {
    if (tick - (lastManDown.get(key) ?? -Infinity) < MAN_DOWN_COOLDOWN_TICKS) continue;
    lastManDown = new Map(lastManDown).set(key, tick);
    const at = world.posOf(group.entities[0]);
    // The first man of ours down this mission is `important`: the player has not met a casualty yet,
    // and the alert-jump key should take him there. Later ones stay `minor` (the radio call is the news).
    const tier: AlertTier = manDownRaised ? 'minor' : 'important';
    manDownRaised = true;
    downs.push({
      kind: 'wounded',
      tier,
      tone: 'warn',
      line: {
        key: 'alert.manDown',
        params: { name: world.unitName(group.typeId), n: group.entities.length },
        tone: 'warn',
        place: at === null ? [] : [world.placeOf(at.x, at.y)],
      },
      // The "Medic!" radio call (voice/announce.ts) is the sound; a chime on top would nag.
      cue: null,
      at,
      marks: at === null ? [] : [at],
      count: group.entities.length,
    });
  }

  const nextState: AlertState =
    lastUnderFire === state.lastUnderFire && wavesSeen === state.wavesSeen && lastPinned === state.lastPinned && tunnelsAnnounced === state.tunnelsAnnounced &&
    zones === state.zones && cuts === state.cuts && zoneCued === state.zoneCued && linesPaused === state.linesPaused && lineCued === state.lineCued &&
    lastManDown === state.lastManDown && manDownRaised === state.manDownRaised && roundsOut === state.roundsOut
      ? state
      : { lastUnderFire, wavesSeen, lastPinned, tunnelsAnnounced, zones, cuts, zoneCued, linesPaused, lineCued, lastManDown, manDownRaised, roundsOut };

  // --- emit, loudest first ------------------------------------------------
  for (const [typeId, entities] of lostByType) {
    const at = world.posOf(entities[0]);
    let tier: AlertTier = 'important';
    for (const entity of entities) {
      const t = world.lossTier(entity, typeId);
      if (TIER_RANK[t] > TIER_RANK[tier]) tier = t;
    }
    alerts.push({
      kind: 'unitLost',
      tier,
      tone: 'bad',
      line: {
        // GH-707: a wounded man "lost" is a man who bled out (or was finished off down); the line says so
        // instead of naming "Wounded Soldier" as a unit.
        key: world.isWoundedType?.(typeId) === true ? 'alert.woundedBledOut' : 'alert.unitLost',
        params: { name: world.unitName(typeId), n: entities.length },
        tone: 'bad',
        place: at === null ? [] : [world.placeOf(at.x, at.y)],
      },
      cue: ALERT_CUE[tier],
      at,
      marks: at === null ? [] : [at],
      count: entities.length,
    });
  }
  for (const { id, status } of objectives) {
    const at = world.objectiveAt(id);
    alerts.push({
      kind: 'objective',
      tier: status === 'active' ? 'important' : 'major',
      tone: status === 'complete' ? 'good' : status === 'failed' ? 'bad' : 'info',
      line: null,
      cue: OBJECTIVE_CUE[status],
      at,
      marks: at === null ? [] : [at],
      count: 1,
    });
  }
  alerts.push(...arrivals);
  alerts.push(...ground);
  alerts.push(...paused);
  // PA-19: an enemy kill, one line per type per tick like a loss. Good news,
  // so it is silent -- the blast and the round already sound -- and points
  // the jump key nowhere: Space goes to trouble, never to a wreck of theirs.
  // Tiered like a loss (C3): a vehicle or an aircraft is major, a man on foot
  // minor, so a firefight's dead read quietly and a tank kill lands.
  for (const [typeId, entities] of killsByType) {
    const at = world.posOf(entities[0]);
    let tier: AlertTier = 'minor';
    for (const entity of entities) if (world.lossTier(entity, typeId) === 'major') tier = 'major';
    alerts.push({
      kind: 'kill',
      tier,
      tone: 'good',
      line: {
        key: 'alert.kill',
        params: { name: world.unitName(typeId), n: entities.length },
        tone: 'good',
        place: at === null ? [] : [world.placeOf(at.x, at.y)],
      },
      cue: null,
      at: null,
      marks: [],
      count: entities.length,
    });
  }
  // GH-18 B3a: enemies who gave up, one line a tick, grouped like the broken line and worded by the type (an enemy has no
  // name). As quiet as a kill of a man on foot, and Space goes to trouble, never to a man out of the fight. The Conduct gain
  // beside it is the one with a chime; at full Conduct, or past the rescue cap, there is none, and the line stands alone.
  if (gaveUp.length > 0) {
    const points = gaveUp.map((e) => world.posOf(e)).filter((p): p is { x: number; y: number } => p !== null);
    alerts.push({
      kind: 'surrendered',
      tier: 'minor',
      tone: 'good',
      line: {
        key: 'alert.surrendered',
        params: { unit: world.unitName(world.typeOf(gaveUp[0])), more: gaveUp.length - 1 },
        tone: 'good',
        place: distinctPlaces(points.map((p) => world.placeOf(p.x, p.y))),
      },
      cue: null,
      at: null,
      marks: [],
      count: gaveUp.length,
    });
  }
  // Pass C2/C4 (A1): one of ours broken, and one of our vehicles that can
  // no longer move or fire -- the `important` tier, like a foot unit lost:
  // the plan around that unit just changed. One line per kind per tick,
  // naming the first and counting the rest.
  if (brokenOwn.length > 0) alerts.push(ownStateAlert('broken', 'alert.broken', brokenOwn, world));
  for (const [what, entities] of damagedOwn) alerts.push(ownStateAlert('damaged', `alert.${what}`, entities, world));
  // GH-706: a wheel shot out still drives, and a crew's field fix is good news --
  // both `minor`, glanceable: the plan bends rather than breaks.
  if (slowedOwn.length > 0) alerts.push(ownStateAlert('damaged', 'alert.slowed', slowedOwn, world, 'minor', 'warn'));
  if (fieldFixedOwn.length > 0) alerts.push(ownStateAlert('damaged', 'alert.fieldFixed', fieldFixedOwn, world, 'minor', 'good'));
  // GH-10 S4: an engineer's repair step done is good news of the same weight as the crew's own fix.
  if (repairedGearOwn.length > 0) alerts.push(ownStateAlert('damaged', 'alert.repairedGear', repairedGearOwn, world, 'minor', 'good'));
  if (repairedGunOwn.length > 0) alerts.push(ownStateAlert('damaged', 'alert.repairedGun', repairedGunOwn, world, 'minor', 'good'));
  // GH-3284: when a unit fires its last round and when it is full again (`AlertState.roundsOut` says when a repeat is news); the rounds
  // in between are the card's.
  if (roundsOutOwn.length > 0) alerts.push(ownStateAlert('rounds', 'alert.roundsOut', roundsOutOwn, world, 'minor', 'warn'));
  if (roundsFullOwn.length > 0) alerts.push(ownStateAlert('rounds', 'alert.roundsFull', roundsFullOwn, world, 'minor', 'good'));
  // GH-471: routes found this tick, one line with a count (several routes in
  // sight at once -- a mission start -- read as "3 tunnels found").
  if (tunnelsFound.length > 0) {
    const observer = tunnelsFound.find((o) => o >= 0) ?? -1;
    const at = observer >= 0 ? world.posOf(observer) : null;
    alerts.push({
      kind: 'tunnel',
      tier: 'important',
      tone: 'warn',
      line: { key: 'alert.tunnelFound', params: { n: tunnelsFound.length }, tone: 'warn', place: at === null ? [] : [world.placeOf(at.x, at.y)] },
      cue: ALERT_CUE.important,
      at,
      marks: at === null ? [] : [at],
      count: tunnelsFound.length,
    });
  }
  if (devicesOff.length > 0) {
    const at = devicesOff[0];
    alerts.push({
      kind: 'device',
      tier: 'important',
      tone: 'bad',
      line: { key: 'alert.deviceDetonated', params: { n: devicesOff.length }, tone: 'bad', place: [world.placeOf(at.x, at.y)] },
      cue: ALERT_CUE.important,
      at,
      marks: devicesOff,
      count: devicesOff.length,
    });
  }
  if (devicesCleared.length > 0) {
    const at = devicesCleared[0];
    alerts.push({
      kind: 'device',
      tier: 'minor',
      tone: 'good',
      line: { key: 'alert.deviceDefused', params: { n: devicesCleared.length }, tone: 'good', place: [world.placeOf(at.x, at.y)] },
      cue: ALERT_CUE.minor,
      at,
      marks: devicesCleared,
      count: devicesCleared.length,
    });
  }
  if (ambushed) {
    // VR-37: an ambush gets a line and a mark, not only a sound.
    const at = firstOwnHit >= 0 ? world.posOf(firstOwnHit) : null;
    alerts.push({
      kind: 'ambush',
      tier: 'important',
      tone: 'bad',
      line: { key: 'alert.ambush', params: {}, tone: 'bad', place: at === null ? [] : [world.placeOf(at.x, at.y)] },
      cue: ALERT_CUE.important,
      at,
      marks: at === null ? [] : [at],
      count: 1,
    });
  }
  if (sprungOwnCount > 0) {
    const at = sprungOwn[0] ?? null;
    alerts.push({
      kind: 'ambushSprung',
      tier: 'minor',
      tone: 'good',
      line: { key: 'alert.ambushSprung', params: {}, tone: 'good', place: at === null ? [] : [world.placeOf(at.x, at.y)] },
      cue: ALERT_CUE.minor,
      at,
      marks: at === null ? [] : [at],
      count: sprungOwnCount,
    });
  }
  // GH-859 P1b: one line per event, at OUR unit that made the contact (or answered), never at anything of theirs (x-ray).
  for (const entity of contactOwn) {
    const at = world.posOf(entity);
    alerts.push({
      kind: 'formationContact',
      tier: 'important',
      tone: 'warn',
      line: { key: 'alert.formationContact', params: {}, tone: 'warn', place: at === null ? [] : [world.placeOf(at.x, at.y)] },
      cue: ALERT_CUE.important,
      at,
      marks: at === null ? [] : [at],
      count: 1,
    });
  }
  for (const entity of answeredOwn) {
    const at = world.posOf(entity);
    alerts.push({
      kind: 'formationCall',
      tier: 'minor',
      tone: 'info',
      line: { key: 'alert.formationCall', params: { unit: world.unitName(world.typeOf(entity)) }, tone: 'info', place: at === null ? [] : [world.placeOf(at.x, at.y)] },
      cue: ALERT_CUE.minor,
      at,
      marks: at === null ? [] : [at],
      count: 1,
    });
  }
  for (const entity of landRefusedOwn) {
    const at = world.posOf(entity);
    alerts.push({
      kind: 'landRefused',
      tier: 'minor',
      tone: 'warn',
      line: { key: 'alert.landRefused', params: {}, tone: 'warn', place: at === null ? [] : [world.placeOf(at.x, at.y)] },
      cue: ALERT_CUE.minor,
      at,
      marks: [],
      count: 1,
    });
  }
  alerts.push(...downs);
  alerts.push(...quiet);
  if (kept.length > 0) {
    const points = kept.map((entity) => world.posOf(entity)).filter((p): p is { x: number; y: number } => p !== null);
    alerts.push({
      kind: 'underFire',
      tier: 'minor',
      tone: 'warn',
      line: {
        key: 'alert.underFire',
        // The first unit by name, and how many more: "under fire — Rifle
        // Squad and 2 more". Naming three types in one line is a paragraph.
        params: { name: world.unitName(world.typeOf(kept[0])), more: kept.length - 1 },
        tone: 'warn',
        place: distinctPlaces(points.map((p) => world.placeOf(p.x, p.y))),
      },
      cue: ALERT_CUE.minor,
      at: points[0] ?? null,
      marks: points.slice(0, 1),
      count: kept.length,
    });
  }

  // VR-37: pinned is minor and warn -- the under-fire family, the same ring.
  if (pinnedSounds && pinnedAt !== null) alerts.push(soundOnly('pinned', 'minor', 'warn', world.posOf(pinnedAt)));

  return { state: nextState, alerts };
}

/** A line about the state of one or more of OUR units (pass C2/C4, A1). */
function ownStateAlert(
  kind: 'broken' | 'damaged' | 'rounds',
  key: string,
  entities: readonly number[],
  world: AlertWorld,
  tier: AlertTier = 'important',
  tone: Tone = 'bad'
): Alert {
  const points = entities.map((e) => world.posOf(e)).filter((p): p is { x: number; y: number } => p !== null);
  return {
    kind,
    tier,
    tone,
    line: {
      key,
      params: { name: world.unitName(world.typeOf(entities[0])), more: entities.length - 1 },
      tone,
      place: distinctPlaces(points.map((p) => world.placeOf(p.x, p.y))),
    },
    cue: ALERT_CUE[tier],
    at: points[0] ?? null,
    marks: points.slice(0, 1),
    count: entities.length,
  };
}

/** An alert that only sounds (polish pass F): another surface owns its words,
 *  and its cue is its tier's. */
function soundOnly(kind: Alert['kind'], tier: AlertTier, tone: Tone, at: { x: number; y: number } | null): Alert {
  return { kind, tier, tone, line: null, cue: ALERT_CUE[tier], at, marks: at === null ? [] : [at], count: 1 };
}

/**
 * The feed tier of a `MissionEvent` line `describeMissionEvent` (main.ts)
 * words -- the lines this model leaves to it. `null` for a kind that writes
 * no line or carries no weight worth styling (a story `say`, a rescue's
 * "clear (1)" punctuation).
 */
export function missionEventTier(e: MissionEvent): AlertTier | null {
  switch (e.kind) {
    case 'objective':
      return e.status === 'active' ? 'important' : 'major';
    case 'missionEnd':
      return 'major';
    case 'roe':
    case 'trigger':
      return 'important';
    case 'removed':
      // VR-37: a civilian taken is as heavy as a man of ours taken -- it was
      // minor here while its tone was bad (`removedNotice`).
      return 'important';
    default:
      return null;
  }
}

/**
 * Where the jump key goes (WP-P5): the latest `important` or `major` alert.
 * A minor one -- under fire -- takes the key only while nothing heavier has
 * happened yet, so the key is never dead in a mission's opening firefight,
 * and is never stolen from a lost tank by the next rifle round.
 */
export interface JumpTarget {
  at: { x: number; y: number };
  tier: AlertTier;
  /** The alert's kind, when the caller had one (S-F F2 C3: a jump that lands
   *  on a `supply` alert shows the world supply route for a moment). */
  kind?: Alert['kind'];
}

export function nextJump(
  current: JumpTarget | null,
  tier: AlertTier,
  at: { x: number; y: number } | null,
  kind?: Alert['kind']
): JumpTarget | null {
  if (at === null) return current;
  if (tier !== 'minor' || current === null || current.tier === 'minor') return { at, tier, kind };
  return current;
}
