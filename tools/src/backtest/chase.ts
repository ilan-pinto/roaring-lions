// A player who tries (GH-3266): when an enemy fighting team breaks and one of our foot teams is within `reach` tiles,
// the nearest is sent after it with a plain move, which holds fire. Tool-side only: it issues ordinary commands.
// While a man is chasing, an order the plan gives him waits; when the rout is over he gets that order, or else goes
// back to what he was doing.
import { fx, type Command, type Sim, type SimEvent } from '@lions/sim';
import type { RoutEnd } from './surrender-count';

/** One chased rout from the team breaking to its end. Distances in tiles. */
export interface ChasedRout {
  end: 'close' | 'rally' | 'died' | 'tooFar' | 'pinned' | 'dead' | 'underFire' | 'unidentified' | 'held' | 'allMet';
  seconds: number;
  /** How far off the man was when sent, and at the end. */
  from: number;
  to: number;
  /** The ground he covered himself, and his type's top speed in tiles a second. */
  walked: number;
  top: number;
}

export interface ChaseTally {
  chased: number;
  /** Fighting-team routs with no man of ours free within reach when the team broke. */
  notChased: number;
  /** Chased routs that ended in a surrender: with a captor within 2 tiles, or at the rally; and how many of those
   *  captors were the man sent. */
  close: number;
  atRally: number;
  takenByChaser: number;
  /** Chased routs that rallied: the man sent was still further than 4 tiles; he was pinned (or routed, or down); he was
   *  dead; the enemy
   *  was fired on in the last 2 s; nobody had him identified; he cannot surrender; every condition met. */
  tooFar: number;
  chaserPinned: number;
  chaserDead: number;
  underFire: number;
  unidentified: number;
  held: number;
  allMet: number;
  killedFirst: number;
  stillRouted: number;
  routs: ChasedRout[];
}

interface Inside {
  unitTypes: { wheeled: boolean; isAir: boolean; isWounded: boolean; speed: number }[];
  typeIdx: ArrayLike<number>;
  goalX: ArrayLike<number>;
  goalY: ArrayLike<number>;
  attackMove: ArrayLike<number>;
  tickCount: number;
  canTakePrisoners(j: number): boolean;
}

interface Chase {
  by: number;
  /** What he was doing when he was sent. */
  moving: boolean;
  attack: boolean;
  x: number;
  y: number;
  /** The plan's latest order to him since. */
  order?: Extract<Command, { ids: number[] }>;
  aimX: number;
  aimY: number;
  sentAt: number;
  brokeAt: number;
  from: number;
  walked: number;
  lastX: number;
  lastY: number;
}

const tiles = (sim: Sim, a: number, b: number): number =>
  Math.hypot(sim.state.posX[a] - sim.state.posX[b], sim.state.posY[a] - sim.state.posY[b]) / 65536;

export class Chaser {
  readonly tally: ChaseTally = {
    chased: 0, notChased: 0, close: 0, atRally: 0, takenByChaser: 0, tooFar: 0, chaserPinned: 0, chaserDead: 0, underFire: 0,
    unidentified: 0, held: 0, allMet: 0, killedFirst: 0, stillRouted: 0, routs: [],
  };
  private readonly chases = new Map<number, Chase>();
  private readonly busy = new Map<number, Chase>();
  private readonly send: (cmd: Command) => void;

  constructor(private readonly sim: Sim, private readonly reach = 10) {
    this.send = sim.queueCommand.bind(sim);
    sim.queueCommand = (cmd: Command): void => {
      if (!('ids' in cmd)) return this.send(cmd);
      const free = cmd.ids.filter((id) => {
        const chase = this.busy.get(id);
        if (chase === undefined) return true;
        chase.order = cmd;
        return false;
      });
      if (free.length === cmd.ids.length) return this.send(cmd);
      if (free.length > 0) this.send({ ...cmd, ids: free });
    };
  }

  /** Call after the counter has observed a tick, with that tick's events. */
  step(events: readonly SimEvent[]): void {
    const sim = this.sim;
    const s = sim as unknown as Inside;
    const st = sim.state;
    for (const e of events) {
      if (e.kind !== 'routed' || this.chases.has(e.entity)) continue;
      const type = s.unitTypes[s.typeIdx[e.entity]];
      if (st.side[e.entity] !== 1 || type.wheeled || type.isAir || type.isWounded) continue;
      let by = -1;
      let best = this.reach;
      for (let j = 0; j < sim.entityCount; j++) {
        if (this.busy.has(j) || !s.canTakePrisoners(j)) continue;
        const d = tiles(sim, j, e.entity);
        if (d <= best) {
          by = j;
          best = d;
        }
      }
      if (by < 0) {
        this.tally.notChased++;
        continue;
      }
      const moving = st.moving[by] === 1;
      const chase: Chase = {
        by,
        moving,
        attack: s.attackMove[by] === 1,
        x: moving ? s.goalX[by] : st.posX[by],
        y: moving ? s.goalY[by] : st.posY[by],
        aimX: 0,
        aimY: 0,
        sentAt: -1,
        brokeAt: s.tickCount,
        from: best,
        walked: 0,
        lastX: st.posX[by],
        lastY: st.posY[by],
      };
      this.tally.chased++;
      this.chases.set(e.entity, chase);
      this.busy.set(by, chase);
      this.go(e.entity, chase);
    }
    for (const [target, chase] of this.chases) {
      this.walk(chase);
      if (st.alive[chase.by] !== 1 || s.tickCount - chase.sentAt < 10) continue;
      const moved = Math.hypot(st.posX[target] - chase.aimX, st.posY[target] - chase.aimY) > 65536;
      // Sent again if the enemy has gone on, or the man has stopped short of him.
      if (moved || (st.moving[chase.by] === 0 && tiles(sim, chase.by, target) > 1.5)) this.go(target, chase);
    }
  }

  private go(target: number, chase: Chase): void {
    const st = this.sim.state;
    chase.aimX = st.posX[target];
    chase.aimY = st.posY[target];
    chase.sentAt = (this.sim as unknown as Inside).tickCount;
    this.send({ kind: 'move', ids: [chase.by], x: chase.aimX as ReturnType<typeof fx.from>, y: chase.aimY as ReturnType<typeof fx.from> });
  }

  private walk(chase: Chase): void {
    const st = this.sim.state;
    chase.walked += Math.hypot(st.posX[chase.by] - chase.lastX, st.posY[chase.by] - chase.lastY) / 65536;
    chase.lastX = st.posX[chase.by];
    chase.lastY = st.posY[chase.by];
  }

  /** The counter's word that a rout is over. */
  routEnded(target: number, how: RoutEnd, by: number): void {
    const chase = this.chases.get(target);
    if (chase === undefined) return;
    const t = this.tally;
    const s = this.sim as unknown as Inside;
    const alive = this.sim.state.alive[chase.by] === 1;
    let end: ChasedRout['end'];
    if (how === 'close' || how === 'rally') {
      end = how;
      if (how === 'close') t.close++;
      else t.atRally++;
      if (by === chase.by) t.takenByChaser++;
    } else if (how === 'died') {
      end = 'died';
      t.killedFirst++;
    } else if (how === 'rallyNoCaptor') {
      end = !alive ? 'dead' : s.canTakePrisoners(chase.by) ? 'tooFar' : 'pinned';
      if (end === 'dead') t.chaserDead++;
      else if (end === 'tooFar') t.tooFar++;
      else t.chaserPinned++;
    } else if (how === 'rallyUnderFire') {
      end = 'underFire';
      t.underFire++;
    } else if (how === 'rallyUnidentified') {
      end = 'unidentified';
      t.unidentified++;
    } else if (how === 'rallyHeld') {
      end = 'held';
      t.held++;
    } else {
      end = 'allMet';
      t.allMet++;
    }
    this.walk(chase);
    t.routs.push({
      end,
      seconds: (s.tickCount - chase.brokeAt) / 20,
      from: chase.from,
      to: tiles(this.sim, chase.by, target),
      walked: chase.walked,
      top: s.unitTypes[s.typeIdx[chase.by]].speed / 65536,
    });
    this.chases.delete(target);
    this.busy.delete(chase.by);
    if (!alive) return;
    if (chase.order !== undefined) this.send({ ...chase.order, ids: [chase.by] });
    else {
      const x = chase.x as ReturnType<typeof fx.from>;
      const y = chase.y as ReturnType<typeof fx.from>;
      this.send({ kind: chase.moving && !chase.attack ? 'move' : 'attackMove', ids: [chase.by], x, y });
    }
  }

  /** The run is over: count what was still running, and give the sim its own `queueCommand` back. */
  stop(): void {
    this.tally.stillRouted = this.chases.size;
    this.chases.clear();
    this.busy.clear();
    delete (this.sim as unknown as { queueCommand?: unknown }).queueCommand;
  }
}
