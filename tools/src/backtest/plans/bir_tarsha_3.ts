import type { Plan } from '../playtest-run';
import { M } from './bir_tarsha_util';

/**
 * III: Two Houses. The two tagged guards stand inside apartment blocks, and a man in a building cannot be shot without
 * levelling it (14 Conduct, one block is the whole budget). Each block's zone trigger commits the OTHER block's garrison out of
 * its walls, so the plan never fires on a block: the Namer, which the militia rifles cannot hurt, steps into the west zone and
 * back out, the east garrison walks out to meet the force waiting north of the lane and is shot in the open; then the Namer goes
 * round by the east edge into the east zone and the west garrison comes out the same way. Missile teams (range 14, a vehicle
 * or an unscreened squad dies to one hit) are met by closing on them the moment they are identified, inside their twenty-second
 * reload. The taken run for the refuge by themselves under the first rounds, so the plan only keeps clear of them.
 */
export const bt3Plan: Plan = (sim, _rt, ids, at) => {
  const ID = (i: number) => sim.unitTypes[sim.state.typeIdx[i]].id;
  const live = (l: number[]) => l.filter((i) => sim.state.alive[i] === 1 && !ID(i).startsWith('wounded'));
  const at2 = (i: number) => ({ x: Number(sim.state.posX[i]) / 65536, y: Number(sim.state.posY[i]) / 65536 });
  const feet = [...ids('inf_squad'), ...ids('breach_team'), ...ids('yahalom_squad')];
  const snip = ids('sniper_team');
  const bait = ids('ifv_namer');
  // The two garrisons, found by where the mission stands them (the apartments at (33, 14.5) and (43, 23.5)).
  const around = (cx: number, cy: number): number[] => {
    const out: number[] = [];
    for (let i = 0; i < sim.entityCount; i++) {
      if (sim.state.side[i] !== 1) continue;
      const p = at2(i);
      if ((p.x - cx) ** 2 + (p.y - cy) ** 2 <= 6.25) out.push(i);
    }
    return out;
  };
  const isMilitia = (i: number) => ID(i) === 'militia_cell';
  const west = around(33.5, 15.5);
  const east = around(43.5, 22.5);
  const westMilitia = west.filter(isMilitia);
  const eastMilitia = east.filter(isMilitia);
  const blockW = [29, 12, 8, 7];
  const blockE = [39, 20, 8, 8];
  const inside = (l: number[], z: readonly number[]) =>
    live(l).some((i) => {
      const { x, y } = at2(i);
      return x >= z[0] && x < z[0] + z[2] && y >= z[1] && y < z[1] + z[3];
    });
  const nearPt = (i: number, c: readonly number[], r: number) => Math.hypot(at2(i).x - c[0], at2(i).y - c[1]) <= r;
  // A guard still inside its block stands on the block's centre; one that came out is in the open.
  const garrisoned = (i: number) => (eastMilitia.includes(i) && nearPt(i, [43, 23.5], 1.8)) || (westMilitia.includes(i) && nearPt(i, [33, 14.5], 1.8));
  const POSTS = [[37, 20], [46.5, 24.5]]; // the two firing positions on the lane
  let lure: number[] = [];
  const spare = (): number[] => {
    const pool = [...live(ids('yahalom_squad')), ...live(ids('breach_team')), ...live(ids('inf_squad'))].filter((i) => !lure.includes(i));
    return pool.slice(0, 1);
  };
  const force = () => [...live(feet), ...live(bait)];

  // Stage north of both blocks, out of the west garrison's nine tiles; the sniper along the top edge.
  at(0, () => {
    sim.queueCommand({ kind: 'move', ids: [...feet, ...snip], ...M(32, 1.5) });
    sim.queueCommand({ kind: 'move', ids: bait, ...M(37, 4) });
  });
  at(14, () => {
    sim.queueCommand({ kind: 'move', ids: live(feet), ...M(39, 4) });
    sim.queueCommand({ kind: 'move', ids: live(snip), ...M(41, 3) });
  });

  // The lure: block by block.
  let phase = 0;
  let since = 0;
  let nowS = 0;
  for (let s = 20; s < 600; s += 1)
    at(s, () => {
      nowS = s;
      if (phase === 0) {
        phase = 1;
        sim.queueCommand({ kind: 'move', ids: live(bait), ...M(36.5, 12.4) });
      } else if (phase === 1 && inside(bait, blockW)) {
        phase = 2;
        since = s;
        sim.queueCommand({ kind: 'move', ids: live(bait), ...M(40, 3) });
      } else if (phase === 2 && (live(eastMilitia).length === 0 || s - since > 30)) {
        // The second block: round by the east edge, into its zone from the north.
        phase = 3;
        since = s;
        sim.queueCommand({ kind: 'move', ids: live(bait), ...M(46.5, 9) });
      } else if (phase === 3 && (inside(bait, [44, 6, 6, 8]) || s - since > 25)) {
        phase = 4;
        since = s;
        lure = live(bait).length > 0 ? live(bait) : spare();
        sim.queueCommand({ kind: 'move', ids: lure, ...M(46.5, 21.8) });
      } else if (phase === 4 && inside(force(), blockE)) {
        phase = 5;
        since = s;
        // Out of everyone's sight: the rifles wait north of the east yard for the second team; the sniper stays behind them.
        sim.queueCommand({ kind: 'move', ids: [...live(lure), ...live(bait)], ...M(46, 5.5) });
        sim.queueCommand({ kind: 'move', ids: live(feet).filter((i) => !lure.includes(i)), ...M(46, 5) });
        sim.queueCommand({ kind: 'move', ids: live(snip), ...M(47.5, 3) });
      } else if (phase === 4 && s - since >= 8 && s % 4 === 0) {
        // A missile hit can stop the Namer short of the zone, or the lure is dead: the next unit in the line goes.
        if (lure.every((i) => sim.state.alive[i] === 0 || sim.state.moving[i] === 0)) {
          lure = spare();
          if (lure.length > 0) sim.queueCommand({ kind: 'move', ids: lure, ...M(46.5, 21.8) });
        }
      }
    });

  // Only if nothing comes: the force goes and gets the nearest guard or missile team standing in the open.
  // GH-2029: a hull's gun and a squad alike must SEE the man, and a block's walls can stand between the stop point and a cell that fell back behind it (seed 5: a cell at
  // (30.8,18.8) south of the west block, the force stood north of the block for 400 s and never saw it). So a stop point where the force has stood 20 s (over the whole hunt of that target) unable to focus the target, and short of its six-and-a-half-tile stand-off (a clamp kept it out) or already swung once,
  // is swung round the target: the next bearing on a fixed fan, each at six tiles, never inside the two firing positions' reach.
  // A loss at the stage (a missile team that came out and shot from fourteen tiles: seed 10) ends the wait: the hunt starts at once.
  let staged = -1;
  const hunt = () => {
    if (phase !== 5) return false;
    if (staged < 0) staged = live(force()).length;
    return live(snip).length === 0 ? nowS - since > 20 : nowS - since > 120 || force().length < staged;
  };
  let aim = -1;
  let stall = 0;
  let b00 = 0; // the bearing, target to force, when the target was first taken
  const STALL = 5; // hunt ticks (4 s each) unable to focus before the stop point is swung
  const FAN = [0, 50, -50, 100, -100, 150, -150, 180];
  for (let s = 24; s < 600; s += 4)
    at(s, () => {
      if (!hunt()) return;
      const fs = live(feet);
      const foes = [...live(eastMilitia), ...live(westMilitia)].filter((i) => !garrisoned(i)).concat(live(east.concat(west).filter((i) => !isMilitia(i))));
      if (foes.length === 0 || fs.length === 0) return;
      let cx = 0;
      let cy = 0;
      for (const i of fs) { cx += at2(i).x; cy += at2(i).y; }
      cx /= fs.length;
      cy /= fs.length;
      const dist = (i: number) => Math.hypot(at2(i).x - cx, at2(i).y - cy);
      foes.sort((a, b) => dist(a) - dist(b));
      const t = foes[0];
      const p = at2(t);
      const d = dist(t) || 1;
      if (t !== aim) { stall = 0; b00 = Math.atan2(cy - p.y, cx - p.x); }
      // Only a force that has stopped and cannot see the target counts (a column on its way, or one in a firefight it can focus, is not stalled); the count is never reset by sight,
      // because contact flickers on a cell behind a wall and a reset on every flicker would hide the stall (seed 5).
      else if (fs.every((i) => sim.state.moving[i] === 0) && (d > 7.2 || stall >= STALL) && ![...fs, ...live(bait)].some((i) => sim.canFocus(i, t))) stall++;
      const reach = (x: number, y: number) => POSTS.some((c) => Math.hypot(x - c[0], y - c[1]) < 7.6);
      let px = cx + ((p.x - cx) / d) * Math.max(0, d - 6.5);
      let py = cy + ((p.y - cy) / d) * Math.max(0, d - 6.5);
      let sx = cx + ((p.x - cx) / d) * Math.max(0, d - 11);
      let sy = cy + ((p.y - cy) / d) * Math.max(0, d - 11);
      const swing = Math.floor(stall / STALL) % FAN.length;
      if (swing > 0) {
        // Round the target: the bearing from the target to where the force first stood, turned by the next fan angle that leaves the stop point outside the two firing positions' reach,
        // six tiles out (the sniper at nine).
        for (let j = 0; j < FAN.length; j++) {
          const b0 = b00 + (FAN[(swing + j) % FAN.length] * Math.PI) / 180;
          const qx = Math.min(46, Math.max(2, p.x + Math.cos(b0) * 6));
          const qy = Math.min(46, Math.max(2, p.y + Math.sin(b0) * 6));
          if (reach(qx, qy)) continue;
          px = qx;
          py = qy;
          sx = Math.min(46, Math.max(2, p.x + Math.cos(b0) * 9));
          sy = Math.min(46, Math.max(2, p.y + Math.sin(b0) * 9));
          break;
        }
      }
      // Never stop inside the reach of the two firing positions on the lane, unless the target itself stands at one (a cell that fled to a post: nothing else will ever reach it) and the
      // force has stood 40 s unable to focus it.
      const atPost = POSTS.some((c) => Math.hypot(p.x - c[0], p.y - c[1]) < 3) && stall >= 2 * STALL;
      if (!atPost) {
        while (py > 2 && reach(px, py)) py -= 0.5;
        while (sy > 2 && reach(sx, sy)) sy -= 0.5;
      }
      if (t !== aim || s % 16 === 0 || (stall > 0 && stall % STALL === 0)) {
        aim = t;
        sim.queueCommand({ kind: 'attackMove', ids: force(), ...M(px, py) });
        sim.queueCommand({ kind: 'move', ids: live(snip), ...M(sx, sy) });
      }
    });
};
