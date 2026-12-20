// GH-2023: Tel Marum's KDF v Sarim cells, read on a HELD-OUT block of seeds.
//
// The table `VERSUS_SARIM_TEL_MARUM` was re-authored on seedOf(2000..), seedOf(3000..) and seedOf(4000..) (tuning blocks, 96 to 192 games a cell), and judged on
// seedOf(73000..73287): a block no table was ever tuned on, read once for the accept/reject decision. `start_layout_s4.test.ts` reads seedOf(0..191) only, a block the previous
// table was tuned on, so it could not see that table sit outside 60/40 on fresh seeds (placed KDF-friendly 67.7% on this block). Seeds from HELD_OUT_FROM upward are for
// JUDGING: do not tune a table on them. A re-tune takes a new block (the next free index above this one) and moves HELD_OUT_FROM.
//
// Every offered cell: placed and economy, both spawn orders, 288 games each, the D12 band 0.40-0.60 on KDF's share of the decided games.
//
// Falsified: with the table the branch started from (dx 1, three clusters of 5, 4 and 5) the placed kdf/sarim cell reads KDF 67.7% here and the first test goes red (the
// commit message has the run); the control below proves the instrument reads outside the band on this block with a table known to be unfair.
//
// GH-2678 re-tuned the table for VEHICLE_TO_INFANTRY_GAP 2 (GH-1360 S5b) on seedOf(0..), (2000..), (3000..) and (4000..) only, so the block moved to a fresh one,
// seedOf(76000..76287) (74000 was GH-2023's second read, and 75000 judged a table refused afterwards for a tick-0 overlap). Read once for the decision, on this table:
// placed 50.0% / 53.8%, economy 42.7% / 43.4%. GH-2023's table reads 56.2% on the placed kdf/sarim cell here, inside the band: what it fails is the fixed block in
// `start_layout_s4.test.ts` (62.5%), so this file's own red is the control below.
import { describe, expect, it } from 'vitest';
import { parseMap } from '@lions/data';
import { maps } from '@lions/data/content';
import type { Faction } from '@lions/net';
import { versusAnchors } from '../../packages/app/src/net/versus-seats';
import { play, seedOf } from './backtest/versus-probe';

/**
 * GH-2786, a NAMED exemption (the lead's ruling of 20 Dec 2026 on PR 2756): GH-2750 (anti-armour weapons rank an unarmed hard hull at its plain distance) moved
 * the placed cell KDF-friendly (KDF's D9 stands in the front armour rank and draws Sarim's Kornets off the Namers). The lead shipped the rule and accepted the
 * cell outside the band until GH-2786 re-tunes it. On this block only the kdf/sarim order is outside (183 of 288, 63.5%); sarim/kdf reads 166 of 288 (57.6%),
 * inside, and stays under the band check. The listed order is PINNED at the count measured on PR 2756's head (b9600aa8a), so it goes red if the cell moves at
 * all, out or back in. GH-2786 deletes this table in the same PR that brings the cell back.
 */
const HELD_OUT_EXEMPT_GH2786: Readonly<Record<string, { kdf: number; decided: number }>> = {
  'placed kdf/sarim': { kdf: 183, decided: 288 },
};

/** First index (into `seedOf`) of the held-out block. */
const HELD_OUT_FROM = 76000;
const HELD_OUT_SEEDS = 288;
const BAND_LOW = 0.4;
const BAND_HIGH = 0.6;

type Arrangement = readonly [Faction, Faction];
const ORDERS: readonly Arrangement[] = [
  ['kdf', 'sarim'],
  ['sarim', 'kdf'],
];

/** KDF's share of the DECIDED games of a cell over `seeds` games from `from`. A draw is left out of both counts, as the probe's own reading does. */
function kdfShare(arrangement: Arrangement, economy: boolean, from: number, seeds: number, anchors?: ReturnType<typeof versusAnchors>): { share: number; decided: number } {
  let kdf = 0;
  let decided = 0;
  for (let n = from; n < from + seeds; n++) {
    const g = play('tel_marum', arrangement as never, seedOf(n), { ...(economy ? { economy: true } : {}), ...(anchors === undefined ? {} : { anchors }) });
    if (g.winner === null) continue;
    decided++;
    if (arrangement[g.winner] === 'kdf') kdf++;
  }
  return { share: kdf / decided, decided };
}

describe('Tel Marum KDF v Sarim on a held-out block of seeds (GH-2023)', () => {
  for (const economy of [false, true]) {
    it(`${economy ? 'economy' : 'placed'}: both spawn orders read inside ${BAND_LOW * 100}-${BAND_HIGH * 100}% KDF over seedOf(${HELD_OUT_FROM}..${HELD_OUT_FROM + HELD_OUT_SEEDS - 1})`, () => {
      for (const arrangement of ORDERS) {
        const { share, decided } = kdfShare(arrangement, economy, HELD_OUT_FROM, HELD_OUT_SEEDS);
        // A cell that decides almost nothing reads a share of nothing: the count has to be there before the share means anything.
        expect(decided, `${economy ? 'economy' : 'placed'} ${arrangement.join('/')} decided games`).toBeGreaterThan(HELD_OUT_SEEDS * 0.9);
        const exempt = HELD_OUT_EXEMPT_GH2786[`${economy ? 'economy' : 'placed'} ${arrangement.join('/')}`];
        if (exempt !== undefined) {
          // Only while the cell is outside the band (a stale exemption is deleted, not kept), and only at the count it was granted for.
          expect(exempt.kdf / exempt.decided > BAND_HIGH || exempt.kdf / exempt.decided < BAND_LOW, `GH-2786 exemption for ${arrangement.join('/')} is inside the band: delete it`).toBe(true);
          expect({ kdf: Math.round(share * decided), decided }, `${economy ? 'economy' : 'placed'} ${arrangement.join('/')} (GH-2786 exemption)`).toEqual(exempt);
          continue;
        }
        expect(share, `${economy ? 'economy' : 'placed'} ${arrangement.join('/')}`).toBeLessThan(BAND_HIGH);
        expect(share, `${economy ? 'economy' : 'placed'} ${arrangement.join('/')}`).toBeGreaterThan(BAND_LOW);
      }
    }, 1_800_000);
  }

  it('the reading CAN go red on this block: the generic Sarim table (a COPY of the seat entry has no per-map table) puts KDF at 60% or more in both orders', () => {
    const generic = { ...versusAnchors(parseMap(maps.tel_marum)) };
    for (const arrangement of ORDERS) {
      const { share } = kdfShare(arrangement, false, HELD_OUT_FROM, 24, generic);
      expect(share, `tel_marum ${arrangement.join('/')} on the generic table`).toBeGreaterThanOrEqual(BAND_HIGH);
    }
  }, 600_000);
});
