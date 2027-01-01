// Tel Marum III (`tel_marum_3_clearance`): the scripted plans (GH-382, GH-802, GH-1387).
//
// Lifted out of `playtest.ts` (which runs its whole gate at import and so cannot be imported). No side
// effects here: closures and constants only. `playtest.ts` runs the plan down its ledger chain; the
// tools that used to hold a hand copy of it import this one object (GH-830 found a copy that had
// drifted), and `plans/plans.test.ts` pins that they do.
//
// GH-1387, the purse trial: the loan is seven bodies (an Eitan, two foot teams, a mortar, a drone, a medic)
// and the Yanshuf at 45 s, with no Lavi and no Namer. The loan takes the pass and cannot keep it
// (`hold_pass`, 150 s, under LANTERN's counterattack); the 1200 logistics are what keeps it. Two plans:
//
//   telMarum3Plan        the sensible SPEND plan: stage behind the rib, push the foot to the pass at 130 s,
//                        fetch the families at 170 s, and buy infantry, a mortar, an Eitan in rotation.
//   telMarum3NoSpendPlan the SAME orders with every spend refused (`spend-table.ts`'s `installRefusal`, on
//                        the runtime). It commits the whole loaned force; it loses because the purse is
//                        what the mission asks for, never because it did not attack.
//
// The halves are separate parts so that `saddle-price.ts`, whose experiment varies only the foot's orders,
// can share the carrier and mortar half instead of keeping a copy (GH-830 follow-up):
//
//   telMarum3ArmourPlan = the Eitan column, the families' run, the mortar and the drone
//   telMarum3FootPlan   = the foot, the medic, the Yanshuf, and the purchases
//   telMarum3Plan       = telMarum3ArmourPlan + telMarum3FootPlan
import { fx } from '@lions/sim';
import type { Sim } from '@lions/sim';
import type { Plan } from '../playtest-run';
import { installRefusal } from '../spend-table';

const M = (x: number, y: number) => ({ x: fx.from(x), y: fx.from(y) });

/** What a bought unit is ordered, in rotation: infantry, a mortar, an Eitan (the design's 30/30 mix). */
export const TEL_MARUM_3_BUYS: readonly string[] = ['inf_squad', 'mortar_team', 'apc_eitan'];
/** The last second a purchase is attempted. */
const BUY_UNTIL_S = 600;
/** The families' run: every Eitan to the block at 170 s, to the refuge 18 s later. Earlier pulls the Eitan out of the pass (measured). */
const FAM_A = 170;
const FAM_B = FAM_A + 18;
/** Seconds between the plan's re-orders of the units it has bought. */
const PERIOD_S = 15;
/** The families' block and the refuge approach (the carriers' two stops). */
const FAMILIES = M(28, 6);
const REFUGE = M(29, 36);

/** Queue an order, unless it names nobody (a unit class that is dead, or not yet bought, is not an order). */
function send(sim: Sim, kind: 'move' | 'attackMove', ids: number[], to: { x: number; y: number }): void {
  if (ids.length > 0) sim.queueCommand({ kind, ids, ...to });
}

const tileY = (sim: Sim, i: number): number => sim.state.posY[i] / 65536;

/** The living side-0 units of `type`, in id order, that are not in `except`. */
function fresh(ids: (t: string) => number[], type: string, except: ReadonlySet<number>): number[] {
  return ids(type).filter((i) => !except.has(i));
}

/** The Eitans and the mortar: staging behind the rib, the families' run, the return to the pass. */
export const telMarum3ArmourPlan: Plan = (sim, _rt, ids, at) => {
  const loanedMortar = new Set(ids('mortar_team'));
  const drone = ids('recon_drone');
  // The column stages in the L2 leg, behind the rib: nothing on the plateau sees it (the rock rim blocks
  // every line), and the exit column is the only way up for wheels.
  at(2, () => {
    send(sim, 'move', ids('apc_eitan'), M(28, 19));
    send(sim, 'move', [...loanedMortar], M(30, 19));
    send(sim, 'move', drone, M(33, 16));
  });
  for (let t = 20; t <= 840; t += PERIOD_S) {
    at(t, () => {
      // Every Eitan the purse has bought and not yet sent stages behind the rib, until the families' run.
      if (t < FAM_A) {
        const south = ids('apc_eitan').filter((i) => tileY(sim, i) > 22);
        if (south.length > 0) send(sim, 'move', south, M(28, 19));
      }
      // Bought mortars park on the second leg at (24 + 2k, 19), where the 18-tile gun covers the plateau.
      const bought = fresh(ids, 'mortar_team', loanedMortar);
      bought.forEach((id, k) => {
        if (tileY(sim, id) > 22) sim.queueCommand({ kind: 'move', ids: [id], ...M(24 + 2 * (k % 4), 19) });
      });
      // After the families are out, an Eitan standing at the refuge goes back to the pass (an attack-move:
      // its gun fights on the way).
      if (t > FAM_B) {
        const home = ids('apc_eitan').filter((i) => tileY(sim, i) > 35);
        if (home.length > 0) send(sim, 'attackMove', home, M(33, 13));
      }
    });
  }
  // One carrier run for the families: every Eitan up to the block, then to the refuge 18 s later.
  at(FAM_A, () => send(sim, 'move', ids('apc_eitan').filter((i) => tileY(sim, i) < 30), FAMILIES));
  at(FAM_B, () => send(sim, 'move', ids('apc_eitan').filter((i) => tileY(sim, i) < 30), REFUGE));
};

/** The foot (and a Lavi, when a ledger lets the purse buy one), the medic, the Yanshuf, and the purchases `buys` names, in rotation. */
const footPlanBuying = (buys: readonly string[]): Plan => (sim, rt, ids, at) => {
  const footTypes = ['inf_squad', 'at_team', 'mbt_lavi'];
  const foot = (): number[] => footTypes.flatMap((t) => ids(t));
  // The foot stage with the column at 2 s, behind the rib.
  at(2, () => {
    send(sim, 'move', foot(), M(26, 19));
    send(sim, 'move', ids('inf_medic_squad'), M(27, 20));
  });
  // The Yanshuf is parked at (38, 9), off the families' road on purpose: at (33, 13) it boarded them (script-losable.md).
  for (let t = 20; t <= 840; t += PERIOD_S) {
    at(t, () => {
      send(sim, 'attackMove', ids('heli_yanshuf'), M(38, 9));
      const f = foot();
      const south = f.filter((i) => tileY(sim, i) > 22);
      if (south.length > 0) send(sim, 'move', south, M(26, 19));
      // From 130 s the foot at the stage attack-move to the pass, the medic behind them.
      if (t >= 130) {
        const staged = f.filter((i) => tileY(sim, i) <= 22);
        if (staged.length > 0) send(sim, 'attackMove', staged, M(33, 12));
        send(sim, 'move', ids('inf_medic_squad'), M(33, 15));
      }
    });
  }
  // The purse: the next item of the rotation every 2 s, taken only when the build is accepted.
  let next = 0;
  for (let t = 2; t <= BUY_UNTIL_S; t += 2) {
    at(t, () => {
      if (rt.requestBuild(buys[next % buys.length])) next++;
    });
  }
};

/** The foot, the medic, the Yanshuf and the purchases of the sensible spend plan. */
export const telMarum3FootPlan: Plan = footPlanBuying(TEL_MARUM_3_BUYS);

/** The whole spend plan. */
export const telMarum3Plan: Plan = (sim, rt, ids, at) => {
  telMarum3ArmourPlan(sim, rt, ids, at);
  telMarum3FootPlan(sim, rt, ids, at);
};

/** The N-1 arm (report-only, `tm3-n1-probe.ts`): a ledger that carries the Lavi unlock, and the purse buys one FIRST (906 of the 1200),
 *  then the rotation. It goes where the foot go: the stage, then the pass at 130 s. */
export const telMarum3LaviFirstPlan: Plan = (sim, rt, ids, at) => {
  telMarum3ArmourPlan(sim, rt, ids, at);
  footPlanBuying(['mbt_lavi', ...TEL_MARUM_3_BUYS])(sim, rt, ids, at);
};

/**
 * The no-spend arm: `telMarum3Plan` to the order, with every `requestBuild`, `requestSupport` and `requestConstruct`
 * refused on THIS runtime (`installRefusal` on the instance, so no other run in the process is touched). The plan still
 * asks for what it would buy and is told no; the loaned force is committed whole. The acceptance (the lead, 4 Dec 2026):
 * this loses on every sweep seed, and the purse is why.
 */
export const telMarum3NoSpendPlan: Plan = (sim, rt, ids, at) => {
  const refused = installRefusal(rt, () => {});
  telMarum3Plan(sim, rt, ids, at);
  // A control that proves it refuses: the plan asks for a build every 2 s from the first, so by 30 s a refusal that refused nothing has
  // left the arm spending, and a loss or a win here would say nothing about the purse.
  at(30, () => {
    if (refused() === 0) throw new Error('the no-spend arm refused no spend: it is the ordinary spend plan, not a no-spend one');
  });
};
