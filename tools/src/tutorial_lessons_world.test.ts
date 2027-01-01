// PA-12 and GH-420 T4, the world half: tutorial beats 6 and 9 can be COMPLETED
// by a player who does the lesson, in the real mission, through the real step
// reducer. Beat 6 is walked both ways it can end: the right-click on an
// identified enemy (the `attack` intent, which names the man) and H (a halt).
//
// `packages/app/src/tutorial/lessons.test.ts` proves the step data ends each
// beat on the lesson and never on a clock. That is only half a fix: a beat
// with no timer that the world cannot satisfy is a stalled tutorial, which is
// worse than a beat that ends early. So this walks `beit_sahwan_0_tutorial`
// headlessly to the moment each beat opens, does what the beat's text tells
// the player to do, translates what the world then emits into the reducer's
// inputs exactly as `main.ts` does (sim events, mission events, the hover
// panel's own `fireState` over `projectHit`), and requires the beat to clear.
//
// Beat 9 is walked at its WORST case: the drone is dead, so nobody but the
// mortar itself can identify the diggers by the clinic. Before this change the
// mortar arrived at `rp_mortar` (20,31), 14 tiles out and twice its sight, and
// halted there it never fired at all; ordered toward the clinic, as the old
// nudge said, it walked onto the diggers before it saw them and stood inside
// its own 4-tile minimum range for the rest of the mission. Both are pinned
// here as the controls.
import { describe, expect, it } from 'vitest';
import { START_LAYOUT } from './mission-harness';
import { applyTerrain, parseMap, structures as structureCatalogue, tutorials, units } from '@lions/data';
import { maps, missions } from '@lions/data/content';
import { fx } from '../../packages/sim/src/fixed';
import { Sim, TICKS_PER_SECOND, type SimEvent } from '../../packages/sim/src/sim';
import { MissionRuntime, type MissionEvent, type MissionJson } from '../../packages/sim/src/mission';
import { applyIntent, type PlayerIntent } from '../../packages/app/src/input/intents';
import { fireState, type FireState } from '../../packages/app/src/ui/fire-state';
import { advance, fieldCensus, initTutorial, type PredicateJson, type StepJson, type TutorialInput, type TutorialState } from '../../packages/app/src/tutorial/runtime';

const MS_PER_TICK = 1000 / TICKS_PER_SECOND;
const steps = (tutorials as Record<string, { steps: StepJson[] }>).beit_sahwan_0.steps;

function openAt(id: string, nowMs: number): TutorialState {
  const index = steps.findIndex((s) => s.id === id);
  if (index < 0) throw new Error(`no step ${id}`);
  return { ...initTutorial(steps, nowMs), index };
}

type FireEvent = Extract<SimEvent, { kind: 'fire' }>;

interface World {
  sim: Sim;
  rt: MissionRuntime;
  ids: (type: string, side?: number) => number[];
  size: { width: number; height: number };
  /** The shipped map's named zones, `[x, y, w, h]` in tiles. */
  zones: Readonly<Record<string, readonly number[]>>;
  /** Every `fire` event `step` has seen, in order. */
  fires: FireEvent[];
  /** The tick each entity `step` has seen destroyed died on. */
  deaths: Map<number, number>;
}

function world(edit?: (m: MissionJson) => void, seed = 424242): World {
  const mission = structuredClone(missions.beit_sahwan_0_tutorial) as unknown as MissionJson;
  edit?.(mission);
  const map = parseMap(maps[mission.map.file as keyof typeof maps]);
  const sim = new Sim({ seed, width: map.width, height: map.height, capacity: 256 });
  applyTerrain(map, sim);
  const structIdx = new Map<string, number>();
  for (const [id, spec] of Object.entries(structureCatalogue)) {
    structIdx.set(id, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  }
  for (const b of map.structures) sim.addStructure(structIdx.get(b.type) as number, b.tiles);
  const typeOf = new Map<string, number>();
  for (const u of Object.values(units)) typeOf.set(u.id, sim.addUnitType(u as Parameters<typeof sim.addUnitType>[0]));
  const rt = new MissionRuntime(sim, mission, {
    startLayout: START_LAYOUT, // GH-1360 S3b: the shipped missions start in the assembly layout
    typeIdOf: (u) => typeOf.get(u) as number,
    markers: map.markers,
    zones: map.zones,
    tunnels: [],
    ledger: {},
    surrender: true, // GH-18 B2: as the campaign mission start sets it
    unitInfo: () => null,
  });
  rt.start();
  const ids = (type: string, side = 0): number[] => {
    const out: number[] = [];
    for (let i = 0; i < sim.entityCount; i++) {
      if (sim.state.side[i] === side && sim.state.alive[i] === 1 && sim.unitTypes[sim.state.typeIdx[i]].id === type) {
        out.push(i);
      }
    }
    return out;
  };
  return { sim, rt, ids, size: { width: map.width, height: map.height }, zones: map.zones, fires: [], deaths: new Map() };
}

const sideOf = (w: World) => (e: number) => w.sim.state.side[e];
const typeIdOf = (w: World) => (e: number) => w.sim.unitTypes[w.sim.state.typeIdx[e]].id;

/** One tick of the sim and the mission runtime, keeping the `fires` / `deaths`
 *  record. Returns what the tick emitted. */
function tickOnly(w: World): { evs: SimEvent[]; missionEvents: MissionEvent[]; now: number } {
  const evs = w.sim.tick();
  const now = w.sim.tickCount * MS_PER_TICK;
  for (const e of evs) {
    if (e.kind === 'fire') w.fires.push(e);
    else if (e.kind === 'destroyed') w.deaths.set(e.entity, e.tick);
  }
  return { evs, missionEvents: w.rt.step(evs), now };
}

/** One tick, everything it emits handed to the reducer the way main.ts does. */
function step(w: World, tut: TutorialState): TutorialState {
  const { evs, missionEvents, now } = tickOnly(w);
  for (const me of missionEvents) tut = advance(tut, { kind: 'mission', event: me }, now);
  for (const e of evs) tut = advance(tut, { kind: 'sim', event: e, sideOf: sideOf(w), typeIdOf: typeIdOf(w) }, now);
  return advance(tut, { kind: 'tick' }, now);
}

/** Run until the beat clears or `seconds` pass; returns the seconds it took, or null. */
function runBeat(w: World, tut: TutorialState, id: string, seconds: number, each?: (t: TutorialState) => TutorialState) {
  const start = w.sim.tickCount;
  for (let k = 0; k < seconds * TICKS_PER_SECOND; k++) {
    tut = step(w, tut);
    if (each) tut = each(tut);
    if (tut.done || tut.steps[tut.index].id !== id) return (w.sim.tickCount - start) / TICKS_PER_SECOND;
  }
  return null;
}

/** Walk until a predicate holds, ticking the sim and runtime only. */
function until(w: World, ok: () => boolean, seconds: number): void {
  for (let k = 0; k < seconds * TICKS_PER_SECOND && !ok(); k++) w.rt.step(w.sim.tick());
  if (!ok()) throw new Error('world never reached the beat');
}

/** What the right-click on an identified enemy does in the app: the `attack`
 *  intent, handed to the sim by `applyIntent` (the same function `dispatch`
 *  calls) and heard by the tutorial the way `main.ts`'s intent listener
 *  hears it. */
function rightClick(w: World, tut: TutorialState, ids: number[], target: number): TutorialState {
  const intent: PlayerIntent = { kind: 'attack', ids, target };
  applyIntent(w.sim, intent, w.size);
  return advance(tut, { kind: 'intent', intent }, w.sim.tickCount * MS_PER_TICK);
}

/** The shots `shooter` fired after tick `since` while `target` still lived:
 *  once the ordered man is dead the order is spent, and what the unit shoots
 *  next is its own choice again. */
function shotsWhileLiving(w: World, shooter: number, target: number, since: number): FireEvent[] {
  const died = w.deaths.get(target) ?? Infinity;
  return w.fires.filter((f) => f.shooter === shooter && f.tick > since && f.tick <= died);
}

/** Tick on with nothing else going on, to see what an ordered unit does next. */
function settle(w: World, seconds: number): void {
  for (let n = 0; n < seconds * TICKS_PER_SECOND; n++) tickOnly(w);
}

function livingEnemies(w: World): number[] {
  const out: number[] = [];
  for (let i = 0; i < w.sim.entityCount; i++) if (w.sim.state.side[i] === 1 && w.sim.state.alive[i] === 1) out.push(i);
  return out;
}

/** The living enemy of `ids` farthest from `from`. */
function farthestFrom(w: World, from: number, ids: number[]): number {
  const dist = (e: number): number => {
    const dx = w.sim.state.posX[e] - w.sim.state.posX[from];
    const dy = w.sim.state.posY[e] - w.sim.state.posY[from];
    return dx * dx + dy * dy;
  };
  return ids.reduce((far, e) => (dist(e) > dist(far) ? e : far));
}

/** Whom the mortar fires on FIRST after `tick`, in a twin of the world a
 *  right-click was given in: same seed, same prelude, nobody clicks. -1 if it
 *  fires on no one in 40 s. */
function firstTargetAfter(seed: number, tick: number): number {
  const { w, mortar } = mortarBeat(undefined, seed);
  while (w.sim.tickCount < tick) tickOnly(w);
  const from = w.fires.length;
  for (let n = 0; n < 40 * TICKS_PER_SECOND; n++) {
    tickOnly(w);
    const f = w.fires.slice(from).find((x) => x.shooter === mortar);
    if (f !== undefined) return f.target;
  }
  return -1;
}

/** Beat 9's world: the jeep has brought the civilians home (the refuge entry
 *  that delivers the mortar and spawns the clinic diggers), the range is
 *  clear, and the drone is gone. */
function mortarBeat(edit?: (m: MissionJson) => void, seed?: number): { w: World; mortar: number } {
  const w = world(edit, seed);
  w.sim.queueCommand({ kind: 'move', ids: w.ids('inf_squad'), x: fx.from(23), y: fx.from(39) });
  until(w, () => w.ids('mortar_team').length > 0, 120);
  for (const d of w.ids('digger_crew', 1)) if (w.sim.state.posY[d] < fx.from(33)) w.sim.debugKill(d);
  for (const c of w.ids('civilians', 2)) w.sim.debugKill(c);
  for (const d of w.ids('recon_drone')) w.sim.debugKill(d);
  return { w, mortar: w.ids('mortar_team')[0] };
}

describe('tutorial beat 12 in the world (PA-12)', () => {
  // Seeds 12 and 20 are the slowest of thirty measured (58 s); most clear on
  // the beat's own 12 s floor. The two-minute bound is the old timer's.
  it.each([424242, 1, 12, 20])('seed %i: a mortar held where it arrives bills a round into the flagged zone, with no one else spotting', (seed) => {
    const { w, mortar } = mortarBeat(undefined, seed);
    const x0 = w.sim.state.posX[mortar];
    const y0 = w.sim.state.posY[mortar];
    let tut = openAt('what_a_shot_costs', w.sim.tickCount * MS_PER_TICK);
    w.sim.queueCommand({ kind: 'halt', ids: [mortar] });
    tut = advance(tut, { kind: 'intent', intent: { kind: 'halt', ids: [mortar] } }, w.sim.tickCount * MS_PER_TICK);
    const took = runBeat(w, tut, 'what_a_shot_costs', 120);
    expect(took, 'beat 12 never cleared: no Conduct line within two minutes').not.toBeNull();
    // Fired from where it stood: the lesson is "from the road", not "walk in".
    expect(w.sim.state.posX[mortar]).toBe(x0);
    expect(w.sim.state.posY[mortar]).toBe(y0);
  });

  it('control: at the old rally point the same held mortar never fires', () => {
    const { w, mortar } = mortarBeat((m) => {
      const t = m.triggers?.find((x) => x.id === 'deliver_mortar');
      const u = t?.do.units?.[0];
      if (!u) throw new Error('deliver_mortar moved');
      delete u.at;
      u.marker = 'rp_mortar';
    });
    let tut = openAt('what_a_shot_costs', w.sim.tickCount * MS_PER_TICK);
    w.sim.queueCommand({ kind: 'halt', ids: [mortar] });
    tut = advance(tut, { kind: 'intent', intent: { kind: 'halt', ids: [mortar] } }, w.sim.tickCount * MS_PER_TICK);
    expect(runBeat(w, tut, 'what_a_shot_costs', 120)).toBeNull();
  });

  // GH-420 T4: the beat's order leg also takes the right-click, so a player who
  // picks the mortar's target is not stranded waiting for an H they were never
  // told to press. The drone is dead here too, so the mortar's own sight is the
  // only eye on the diggers and the click has to wait for it.
  //
  // What this proves: the beat clears on an `attack` intent in the real
  // mission, and the order REACHES THE SIM. The click waits until two men pass
  // `canFocus && focusHurts` and takes the FARTHER one, and a twin world with
  // the same seed and no click says whom the mortar fires on unprompted; the
  // test requires that to be the other man, so a click that never reached the
  // sim (`applyIntent` deleted from `rightClick`) leaves the mortar shooting
  // the wrong one and goes red. What it does NOT prove: the order's semantics
  // (reach, release, refusal) -- `packages/sim/src/focus.test.ts` owns those --
  // or that the mortar stays put BECAUSE of the order. The position check below
  // pins the other direction: an ordered mortar is not walked in. It stays
  // green with `applyIntent` deleted (a mortar that was never ordered does not
  // move either) and goes red when `mortar_team`'s effective_range_tiles is cut
  // from 14 to 5: the ordered mortar then closes on its man and ends 0.7 tile
  // from where it stood.
  it.each([424242, 1, 12, 20])('seed %i: a mortar right-clicked onto the farther of two identified enemies fires on that man, not its own pick, and bills a round', (seed) => {
    const { w, mortar } = mortarBeat(undefined, seed);
    const x0 = w.sim.state.posX[mortar];
    const y0 = w.sim.state.posY[mortar];
    let ordered = -1;
    let orderedAtTick = -1;
    const took = runBeat(w, openAt('what_a_shot_costs', w.sim.tickCount * MS_PER_TICK), 'what_a_shot_costs', 120, (t) => {
      if (ordered >= 0) return t;
      const open = livingEnemies(w).filter((x) => w.sim.canFocus(mortar, x) && w.sim.focusHurts(mortar, x));
      if (open.length < 2) return t;
      ordered = farthestFrom(w, mortar, open);
      orderedAtTick = w.sim.tickCount;
      return rightClick(w, t, [mortar], ordered);
    });
    expect(ordered, 'the mortar never identified two enemies it could be ordered onto').toBeGreaterThanOrEqual(0);
    expect(took, 'beat 12 never cleared after the right-click: no Conduct line within two minutes').not.toBeNull();
    // The bill can come from a round fired before the click, so tick on past
    // the mortar's reload (15 s) to see the ordered one.
    settle(w, 20);
    expect(w.sim.state.posX[mortar]).toBe(x0);
    expect(w.sim.state.posY[mortar]).toBe(y0);
    // The control: the same world with no click shoots the other man.
    const unprompted = firstTargetAfter(seed, orderedAtTick);
    expect(unprompted, 'the unordered mortar never fired, so the order proves nothing').toBeGreaterThanOrEqual(0);
    expect(unprompted, 'the mortar would have picked the ordered man anyway: the click is not tested').not.toBe(ordered);
    // And every round it fires after the order is on the man it was told to.
    const after = shotsWhileLiving(w, mortar, ordered, orderedAtTick);
    expect(after.length, 'the ordered mortar never fired').toBeGreaterThan(0);
    for (const f of after) expect(f.target, 'the mortar fired on someone it was not ordered onto').toBe(ordered);
  });
});

/** Beat 6's world: beats 3-5 walked (advance on the field, then up to the
 *  range post), and the squad on the attack-move toward the far post that
 *  beat 6 opens with. */
function rangeBeat(): { w: World; squad: number } {
  const w = world();
  const squad = w.ids('inf_squad')[0];
  w.sim.queueCommand({ kind: 'attackMove', ids: [squad], x: fx.from(26), y: fx.from(24) });
  until(w, () => w.sim.tickCount >= 40 * TICKS_PER_SECOND, 41);
  w.sim.queueCommand({ kind: 'attackMove', ids: [squad], x: fx.from(18), y: fx.from(22) });
  until(w, () => w.sim.tickCount >= 70 * TICKS_PER_SECOND, 31);
  w.sim.queueCommand({ kind: 'attackMove', ids: [squad], x: fx.from(29.5), y: fx.from(18.5) });
  return { w, squad };
}

/** The player sweeps the cursor over each living enemy in turn, once a
 *  second, and the panel answers exactly as main.ts's hover dispatch asks it.
 *  `n` is the frame count, so the same second never hovers twice. */
function hoverNext(
  w: World,
  squad: number,
  tut: TutorialState,
  n: number
): { tut: TutorialState; enemy: number; projection: FireState | null } | null {
  if (n % TICKS_PER_SECOND !== 0) return null;
  const enemies = livingEnemies(w);
  if (enemies.length === 0) return null;
  const enemy = enemies[(n / TICKS_PER_SECOND) % enemies.length];
  const projection = fireState([w.sim.projectHit(squad, enemy)]);
  const next = advance(tut, { kind: 'hover', entity: enemy, structure: -1, sideOf: sideOf(w), projection }, w.sim.tickCount * MS_PER_TICK);
  return { tut: next, enemy, projection };
}

describe('tutorial beat 6 in the world (PA-12, GH-420)', () => {
  const id = 'identify_then_shoot';

  it('a squad halted at the range, with the cursor on an enemy, takes a shot the panel gave odds for', () => {
    const { w, squad } = rangeBeat();
    let tut = openAt(id, w.sim.tickCount * MS_PER_TICK);
    w.sim.queueCommand({ kind: 'halt', ids: [squad] });
    tut = advance(tut, { kind: 'intent', intent: { kind: 'halt', ids: [squad] } }, w.sim.tickCount * MS_PER_TICK);
    let halted: { x: number; y: number } | null = null;
    let k = 0;
    const took = runBeat(w, tut, id, 60, (t) => {
      if (halted === null) halted = { x: w.sim.state.posX[squad], y: w.sim.state.posY[squad] };
      return hoverNext(w, squad, t, ++k)?.tut ?? t;
    });
    expect(took, 'beat 6 never cleared after the halt').not.toBeNull();
    expect(took as number).toBeLessThan(20);
    // And it stood still to do it.
    expect(halted).not.toBeNull();
    expect(w.sim.state.posX[squad]).toBe((halted as unknown as { x: number }).x);
    expect(w.sim.state.posY[squad]).toBe((halted as unknown as { y: number }).y);
  });

  it('a squad right-clicked onto an identified enemy stands still and fires on that man, and the beat clears (GH-420)', () => {
    const { w, squad } = rangeBeat();
    const tut = openAt(id, w.sim.tickCount * MS_PER_TICK);
    // The player holds the cursor on each enemy in turn and right-clicks the
    // first one the panel has given odds for AND the click would accept: the
    // sim's own `canFocus` (identified, an enemy) and `focusHurts` are what
    // the app asks before it issues an `attack`.
    const odds: ReadonlySet<FireState | null> = new Set<FireState | null>(['shot', 'cover', 'moving']);
    let ordered = -1;
    let orderedAtTick = -1;
    let at: { x: number; y: number } | null = null;
    let k = 0;
    const took = runBeat(w, tut, id, 60, (t) => {
      const h = hoverNext(w, squad, t, ++k);
      if (h === null) return t;
      if (ordered >= 0 || !odds.has(h.projection) || !w.sim.canFocus(squad, h.enemy) || !w.sim.focusHurts(squad, h.enemy)) return h.tut;
      ordered = h.enemy;
      orderedAtTick = w.sim.tickCount;
      at = { x: w.sim.state.posX[squad], y: w.sim.state.posY[squad] };
      return rightClick(w, h.tut, [squad], h.enemy);
    });
    expect(ordered, 'the walk never found an enemy the click would accept').toBeGreaterThanOrEqual(0);
    expect(took, 'beat 6 never cleared after the right-click').not.toBeNull();
    expect(took as number).toBeLessThan(20);
    // Then three more seconds, to see what the ordered squad does with the order.
    settle(w, 3);
    const after = shotsWhileLiving(w, squad, ordered, orderedAtTick);
    expect(after.length, 'the ordered squad never fired').toBeGreaterThan(0);
    for (const f of after) expect(f.target, 'the squad fired on someone it was not ordered onto').toBe(ordered);
    // In reach already, it did not walk on: the order stops an attack-move.
    // `moving` CARRIES THE DISCRIMINATION for the click, and it is the only
    // check here seen red: with `applyIntent` deleted from `rightClick` it
    // stays 1 (the attack-move runs on). The shots above do not discriminate
    // (an attack-moving squad is already firing on the man nearest it), and
    // the position checks below were never seen red on their own, so they
    // are not claimed to.
    expect(w.sim.state.moving[squad]).toBe(0);
    expect(w.sim.state.posX[squad]).toBe((at as unknown as { x: number }).x);
    expect(w.sim.state.posY[squad]).toBe((at as unknown as { y: number }).y);
  });

  it('control: a squad left to fire on its own, with the panel read, never clears the beat', () => {
    // The first-session failure, in the world: the attack-moving squad fires
    // by itself and the cursor finds odds -- two legs of three, forever.
    const { w, squad } = rangeBeat();
    const tut = openAt(id, w.sim.tickCount * MS_PER_TICK);
    let k = 0;
    const took = runBeat(w, tut, id, 60, (t) => hoverNext(w, squad, t, ++k)?.tut ?? t);
    expect(w.fires.some((f) => f.shooter === squad), 'the control squad never fired, so it proves nothing').toBe(true);
    expect(took).toBeNull();
  });
});

/** `main.ts`'s tutorial intent listener hands the reducer this lookup (GH-2077): the take-command beat waits for the squad, so a select
 *  heard without it never matches. The same expression, over the world's own sim. */
function typeIdOfIn(w: World): (entity: number) => string {
  return (id) => w.sim.unitTypes[w.sim.state.typeIdx[id]]?.id ?? '';
}

/** GH-1408: a player who FIGHTS before reading. Beats 1-4 as a player plays them
 *  (look, select, order, the first contact), then every enemy the squad can
 *  name is attacked in turn, with the cursor never held on one: the range is
 *  empty before the four panel readings of beat 5 were ever taken. The census is
 *  fed to the reducer every tick, as `main.ts` does. Returns the beats seen. */
function fighterFirst(stepList: readonly StepJson[], seed: number, seconds: number): { beats: string[]; alive: number; spawned: number } {
  const w = world(undefined, seed);
  const squad = w.ids('inf_squad')[0];
  let tut = initTutorial(stepList, 0);
  w.sim.queueCommand({ kind: 'attackMove', ids: [squad], x: fx.from(26), y: fx.from(24) });
  const beats: string[] = [];
  const census = (): TutorialInput => fieldCensus(w.sim.state.side, w.sim.state.alive, w.sim.entityCount, (id) => w.sim.isDown(id));
  for (let k = 0; k < seconds * TICKS_PER_SECOND; k++) {
    if (k === 0) tut = advance(tut, { kind: 'camera', tilesFromStart: 9 }, 0);
    tut = step(w, tut);
    const now = w.sim.tickCount * MS_PER_TICK;
    if (tut.index === 1) tut = advance(tut, { kind: 'intent', intent: { kind: 'select', ids: [squad], via: 'click' } as PlayerIntent, typeIdOf: typeIdOfIn(w) }, now);
    if (tut.index === 2) tut = advance(tut, { kind: 'intent', intent: { kind: 'order', ids: [squad], verb: 'attackMove', append: false } as unknown as PlayerIntent }, now);
    tut = advance(tut, census(), now);
    const id = tut.done ? 'done' : tut.steps[tut.index].id;
    if (beats[beats.length - 1] !== id) beats.push(id);
    if (w.sim.tickCount % (2 * TICKS_PER_SECOND) === 0) {
      const en = livingEnemies(w);
      const named = en.filter((e) => w.sim.canFocus(squad, e) && w.sim.focusHurts(squad, e));
      if (named.length > 0) w.sim.queueCommand({ kind: 'attack', ids: [squad], target: named[0] });
      else if (en.length > 0) w.sim.queueCommand({ kind: 'attackMove', ids: [squad], x: w.sim.state.posX[en[0]], y: w.sim.state.posY[en[0]] });
    }
  }
  const c = census() as { alive: number; spawned: number };
  return { beats, alive: c.alive, spawned: c.spawned };
}

/** The shipped steps with every `field` leaf made unsatisfiable: today's data
 *  shape, for the control. */
function withoutField(list: readonly StepJson[]): StepJson[] {
  const strip = (p: PredicateJson): PredicateJson =>
    p.kind === 'field' ? { kind: 'elapsed_s', seconds: 1e9 } : p.of ? { ...p, of: p.of.map(strip) } : p;
  return list.map((st) => ({ ...st, await: strip(st.await) }));
}

describe('the take-command beat in the real tutorial world (GH-2077)', () => {
  const at1 = (): { w: World; tut: TutorialState; squad: number } => {
    const w = world(undefined, 424242);
    const squad = w.ids('inf_squad')[0];
    let tut = initTutorial(steps, 0);
    tut = advance(tut, { kind: 'camera', tilesFromStart: 9 }, 0);
    expect(tut.index, 'the camera beat did not release').toBe(1);
    return { w, tut, squad };
  };
  const click = (w: World, tut: TutorialState, ids: number[]): TutorialState =>
    advance(tut, { kind: 'intent', intent: { kind: 'select', ids, via: 'click' } as PlayerIntent, typeIdOf: typeIdOfIn(w) }, 1000);

  it('a click on the squad clears it', () => {
    const { w, tut, squad } = at1();
    expect(click(w, tut, [squad]).index).toBe(2);
  });
  it('a click on empty ground does not', () => {
    const { w, tut } = at1();
    expect(click(w, tut, []).index).toBe(1);
  });
});

describe('tutorial beats 5 and 6 when the range is cleared first (GH-1408)', () => {
  // Seed 424242 kills all seven enemies the mission fields by 349 s.
  const SECONDS = 900;

  it.each([424242, 1, 2, 3])('seed %i: a player who clears the range before reading it is not stuck on its lessons', (seed) => {
    const r = fighterFirst(steps, seed, SECONDS);
    expect(r.alive, 'the world never emptied, so this proves nothing').toBe(0);
    expect(r.spawned).toBeGreaterThanOrEqual(5);
    expect(r.beats).toContain('read_before_you_fire');
    expect(r.beats, 'beat 5 never released the player: no enemy left to hover').toContain('identify_then_shoot');
    expect(r.beats, 'beat 6 never released the player: no enemy left to hover').toContain('use_the_ground');
  });

  it('control: the same player on steps with no field leaf is still on beat 5', () => {
    const r = fighterFirst(withoutField(steps), 424242, SECONDS);
    expect(r.alive).toBe(0);
    expect(r.beats[r.beats.length - 1]).toBe('read_before_you_fire');
  });
});

/** The census `main.ts` feeds the reducer every tutorial tick, over the world's own sim and the shipped map's zones. */
function censusIn(w: World): TutorialInput {
  const s = w.sim.state;
  return fieldCensus(s.side, s.alive, w.sim.entityCount, (id) => w.sim.outOfFight(id), {
    zones: w.zones,
    tileX: (id) => s.posX[id] >> 16,
    tileY: (id) => s.posY[id] >> 16,
  });
}

/** GH-2650: a player who fights all the way to the clinic. Every squad
 *  attack-moves through the field and the range, into the refuge (which
 *  delivers the mortar and spawns the clinic pair), then onto the clinic pair.
 *  Beat 12 opens on the first evacuation, as beat 11 hands it over, and the
 *  player then does what it says: holds the mortar. The census is fed every
 *  tick, as `main.ts` does. `play` is how they get there: `clear_all` fights
 *  through the range first, `leave_range` walks past it. Returns how long beat
 *  12 took (null: it never cleared), and the census and the living enemies when
 *  it ended, over the map and inside the clinic. */
function clinicFirst(
  stepList: readonly StepJson[],
  seed: number,
  seconds: number,
  play: 'clear_all' | 'leave_range' = 'clear_all'
): { took: number | null; alive: number; atClinic: number; billed: boolean; down: number } {
  const w = world(undefined, seed);
  const go = (x: number, y: number): void => w.sim.queueCommand({ kind: 'attackMove', ids: w.ids('inf_squad'), x: fx.from(x), y: fx.from(y) });
  const at = (s: number): void => until(w, () => w.sim.tickCount >= s * TICKS_PER_SECOND, s);
  go(26, 24);
  at(40);
  go(18, 22);
  at(70);
  if (play === 'clear_all') {
    go(29.5, 18.5);
    at(120);
    go(16.5, 15.5);
    at(160);
    go(23, 39);
  } else {
    w.sim.queueCommand({ kind: 'move', ids: w.ids('inf_squad'), x: fx.from(23), y: fx.from(39) });
  }
  let onClinic = false;
  let evacuated = false;
  for (let k = 0; k < 400 * TICKS_PER_SECOND && !evacuated; k++) {
    evacuated = tickOnly(w).missionEvents.some((me) => me.kind === 'evacuated');
    if (!onClinic && w.ids('digger_crew', 1).some((e) => w.sim.state.posY[e] > fx.from(33))) {
      go(33.5, 35.5);
      onClinic = true;
    }
  }
  if (!evacuated) throw new Error('nobody reached the refuge: beat 12 never opened');
  const mortar = w.ids('mortar_team')[0];
  if (mortar === undefined) throw new Error('the mortar never arrived');
  const scoreAtOpen = w.rt.roeScore;
  let tut: TutorialState = { ...openAt('what_a_shot_costs', w.sim.tickCount * MS_PER_TICK), steps: stepList };
  w.sim.queueCommand({ kind: 'halt', ids: [mortar] });
  tut = advance(tut, { kind: 'intent', intent: { kind: 'halt', ids: [mortar] } }, w.sim.tickCount * MS_PER_TICK);
  const census = (): TutorialInput => censusIn(w);
  const took = runBeat(w, tut, 'what_a_shot_costs', seconds, (t) => advance(t, census(), w.sim.tickCount * MS_PER_TICK));
  // z_clinic is [32, 35, 4, 4] on the shipped map, written out here so the check does not lean on the census it judges.
  const inClinic = livingEnemies(w).filter((e) => {
    const x = w.sim.state.posX[e] >> 16;
    const y = w.sim.state.posY[e] >> 16;
    return x >= 32 && x < 36 && y >= 35 && y < 39;
  });
  // At the clinic: enemies there who can still fight. Down: those there who live but are out of the fight (`sim.isDown`, a wounded man).
  const down = inClinic.filter((e) => w.sim.isDown(e)).length;
  const atClinic = inClinic.length - down;
  // Billed: a Conduct deduction landed while the beat was open (the score only falls on a `roe` event).
  return { took, alive: (census() as { alive: number }).alive, atClinic, billed: w.rt.roeScore < scoreAtOpen, down };
}

describe('tutorial beat 12 when the clinic is cleared first (GH-2650)', () => {
  // Measured: 424242 and 12 starve on the shipped data before this change (the
  // squads kill the clinic pair before the held mortar bills a round, and 12
  // has only a wounded man left when the beat opens); with the field leaf they
  // cleared in 94.6 s and 49.9 s. 1 and 20 still clear on the mortar's own bill.
  // GH-1408: they waited on a man left on the range; reading the clinic alone
  // they clear in 34.6 s and 12.05 s, so what they pin is the clinic, not the map.
  // GH-1408: the first man then came to arrive on the clock, which re-rolls every
  // walk, so the seeds below were measured again (90 seeds, both plays: beat 12
  // releases on every seed that opens it). Each names the branch it witnesses:
  // 17 and 18 an empty clinic, 5 and 20 the mortar's bill, 2 a wounded man, 23
  // and leave_range 13 an enemy still on the range, 25 an empty field.
  const SECONDS = 300;

  it.each([17, 18])('seed %i: a player who empties the clinic is released once nobody is left at the clinic', (seed) => {
    const r = clinicFirst(steps, seed, SECONDS);
    expect(r.took, 'beat 12 never released the player: nothing left for the mortar to bill').not.toBeNull();
    // 75.45 s and 49.85 s when the beat waited for the whole map.
    expect(r.took as number, 'it waited for an enemy who is not at the clinic').toBeLessThan(45);
    expect(r.atClinic, 'it cleared with an enemy fighting at the clinic').toBe(0);
    expect(r.billed, 'a round was billed, so it may have ended on the roe event, not the field').toBe(false);
  });

  it.each([5, 20])('seed %i: with enemies left by the clinic the mortar\'s own bill still ends it', (seed) => {
    const r = clinicFirst(steps, seed, SECONDS);
    expect(r.took).not.toBeNull();
    expect(r.billed, 'the beat ended without a billed round').toBe(true);
    expect(r.alive, 'the field was empty, so the field leaf may have ended it').toBeGreaterThan(0);
  });

  // GH-2683: a wounded man is DOWN (`sim.isDown`): nothing may fire on him and he never gets up, yet dev's census counted
  // him alive, so he held the beat until he bled out (up to 60 s), under the nudge to hold the mortar. Measured over 20 seeds,
  // dev's census against this one: 10 released at 109.75 s against 49.8 s, 9 at 154.8 against 94.85, 424242 at 94.55 against
  // 75.45, every other seed the same (12 is held by a live digger crew on the range, not by its wounded). Pinned as a fact,
  // not a time: the beat ends while a wounded man is still down, which dev's census can never do.
  // GH-1408: read at the clinic now, so the seed is one where the wounded man lies there (2 since the first man's timer).
  it('seed 2: the beat releases while a wounded man is still down: he no longer holds it until he bleeds out', () => {
    const r = clinicFirst(steps, 2, SECONDS);
    expect(r.took, 'beat 12 never released the player').not.toBeNull();
    expect(r.atClinic).toBe(0);
    expect(r.down, 'no wounded man lay at the clinic when it released, so this seed proves nothing about him').toBeGreaterThan(0);
    expect(r.billed).toBe(false);
  });

  // GH-3188: surrender is on in the tutorial, and a prisoner is alive but never fights: a round on him is refused, so a prisoner
  // left at the clinic would hold the beat as the wounded man did. No scripted run takes one, so he is marked here by hand.
  it('a prisoner is out of the census as a wounded man is: alive, still fielded, and no reason to wait', () => {
    const w = world();
    w.sim.queueCommand({ kind: 'attackMove', ids: w.ids('inf_squad'), x: fx.from(26), y: fx.from(24) });
    until(w, () => livingEnemies(w).length > 1, 120);
    const before = censusIn(w) as { alive: number; spawned: number };
    const [man] = livingEnemies(w);
    (w.sim.state.prisoner as Uint8Array)[man] = 1;
    expect(w.sim.state.alive[man]).toBe(1);
    expect(w.sim.isDown(man)).toBe(false);
    expect(censusIn(w)).toMatchObject({ alive: before.alive - 1, spawned: before.spawned });
  });

  // GH-1408: the clinic is empty but an enemy still lives on the range, so the whole-field leaf never matches and nothing the
  // nudge asks for can bill a round. Measured over 20 seeds of each play on dev: these two never cleared before the mission's
  // 720 s end (nudged for 435 s and 528 s), and five more sat 10 to 70 s under the nudge with nobody at the clinic.
  it.each([
    [23, 'clear_all'],
    [13, 'leave_range'],
  ] as const)('seed %i, %s: a player who empties the clinic is released though an enemy still lives on the range', (seed, play) => {
    const r = clinicFirst(steps, seed, SECONDS, play);
    expect(r.alive, 'the whole field was empty, so this seed proves nothing about the clinic alone').toBeGreaterThan(0);
    expect(r.atClinic, 'an enemy still fought at the clinic').toBe(0);
    expect(r.billed).toBe(false);
    expect(r.took, 'beat 12 never released the player: nobody at the clinic to bill a round on').not.toBeNull();
    // On the beat's own twelve seconds: before the 25 s nudge can ask for a shot that has no target.
    expect(r.took as number).toBeLessThan(25);
  });

  it('control: the same player on steps with no field leaf is never released', () => {
    const r = clinicFirst(withoutField(steps), 25, SECONDS);
    expect(r.alive).toBe(0);
    expect(r.took).toBeNull();
  });
});

describe('the app feeds the field census to the tutorial (GH-1408)', () => {
  it('main.ts reads the sim side and alive columns into the reducer every tutorial tick', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../../packages/app/src/main.ts', import.meta.url), 'utf8');
    // GH-2683: with the sim's own down read, so a wounded man is not counted as alive.
    // GH-1408: and with the map's zones, so a lesson can ask about one place.
    expect(src).toMatch(
      /fieldCensus\(sim\.state\.side,\s*sim\.state\.alive,\s*sim\.entityCount,\s*\(id\)\s*=>\s*sim\.outOfFight\(id\),\s*\{\s*zones:\s*map\.zones,\s*tileX:\s*\(id\)\s*=>\s*sim\.state\.posX\[id\]\s*>>\s*16,\s*tileY:\s*\(id\)\s*=>\s*sim\.state\.posY\[id\]\s*>>\s*16,?\s*\}\s*\)/
    );
  });
});

// GH-1408: beat 4 names a man ("Someone is in the open ahead"). He used to be
// spawned by a walk into `z_field`, a 5x7 patch, while beat 3 is passed by ANY
// order, so a first order that missed the patch left beat 4 open with nobody on
// the map and nothing but "skip tutorial" to leave it. He now arrives on the
// mission clock, whatever the player did.
describe('tutorial beat 4 after any first order (GH-1408)', () => {
  const FIRST_ORDERS: [string, { x: number; y: number } | null][] = [
    ['north', { x: 11, y: 16 }],
    ['south', { x: 11, y: 32 }],
    ['east, onto the marked ground', { x: 15, y: 24 }],
    ['west', { x: 7, y: 24 }],
    ['no order at all', null],
  ];
  const order = (w: World, tut: TutorialState, at: { x: number; y: number }): TutorialState => {
    const intent: PlayerIntent = { kind: 'order', verb: 'attackMove', ids: [w.ids('inf_squad')[0]], x: at.x, y: at.y, append: false };
    applyIntent(w.sim, intent, w.size);
    return advance(tut, { kind: 'intent', intent }, w.sim.tickCount * MS_PER_TICK);
  };

  it.each(FIRST_ORDERS)('%s: the man is on the range by 16 s, and the beat can still be finished', (_name, to) => {
    const w = world();
    let tut = openAt('advance', 0);
    if (to !== null) tut = order(w, tut, to);
    while (w.sim.tickCount < 16 * TICKS_PER_SECOND) tut = step(w, tut);
    // By where he stands, not by a head count: a squad sent south also sets off the camp's digger, who is not this man.
    const man = livingEnemies(w).filter((e) => Math.abs(fx.toNumber(w.sim.state.posX[e]) - 26.5) < 1 && Math.abs(fx.toNumber(w.sim.state.posY[e]) - 24.5) < 1);
    expect(man).toHaveLength(1);
    expect(typeIdOf(w)(man[0])).toBe('digger_crew');
    expect(tut.steps[tut.index].id).toBe(to === null ? 'advance' : 'make_contact');
    // What the card then asks: a right-click past him.
    tut = order(w, tut, { x: 28, y: 24 });
    if (tut.steps[tut.index].id === 'advance') throw new Error('the order did not pass beat 3');
    expect(runBeat(w, tut, 'make_contact', 90)).not.toBeNull();
  });

  // The feed line "Movement in the open to the east" is the trigger's label, and
  // a line written while the feed is hidden is dropped (GH-345). So he must not
  // arrive before a player can have reached the step that shows the feed, and
  // that step must be no later than the one that sends the squad east.
  // A player who takes longer than 15 s to reach it still misses the line; step 4's card says the same.
  it('arrives after the opening seconds, with the feed shown from the step that sends the squad east', () => {
    const w = world();
    until(w, () => w.sim.tickCount >= 14 * TICKS_PER_SECOND, 20);
    expect(livingEnemies(w)).toHaveLength(0);
    const shownAt = steps.findIndex((s) => (s as { reveal?: string[] }).reveal?.includes('feed'));
    expect(steps[shownAt].id).toBe('advance');
  });
});
