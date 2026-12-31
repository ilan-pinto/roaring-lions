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
//
// GH-2786 re-tuned the table after GH-2750 (Sarim's Kornets now shoot KDF's unarmed D9; seedOf(76000..76287)'s placed kdf/sarim cell read 63.5% on the GH-2678 table) on
// seedOf(0..), (2000..) and (3000..) only, so the block moves again, to seedOf(97000..97287) (93000 was builder-e's read of GH-2750 itself). No table was chosen on
// it, and this is the only re-authored table read there; but the same block also carried the D9 diagnostics that chose a table over a D9 move (the D9 never ordered,
// set back, in the support row) and this table's never-ordered disclosure, so it is not untouched. Read for the decision, on this table: placed 52.4% / 47.2%,
// economy 42.4% / 43.4% (an economy room spawns the table too: on the previous table under GH-2750 the economy cells read 58.6% / 53.4% over seedOf(97000..97383),
// and 45.6% / 44.0% before GH-2750). The S4 build gate against the pre-GH-2750 build passes both placed cells on seedOf(97000..97383). The GH-2678 table reads 62.0%
// on the placed kdf/sarim cell over seedOf(97000..97191) under GH-2750, outside the band. On the previous block, seedOf(76000..76287), this table reads placed 50.7%
// / 52.8%, economy 45.8% / 46.9%.
//
// GH-3293 re-tuned the table once foot squads kept their circles apart (the GH-2786 table then read 60.07% on the placed sarim/kdf cell over seedOf(97000..97287), and
// this file went red on it) on seedOf(0..), (2000..), (3000..) and (4000..) only, so the block moves to seedOf(99000..99287). Read once for the decision, on this
// table: placed 47.2% / 51.4%, economy 43.4% / 46.2%; and on a second fresh block, seedOf(100000..100287): placed 58.3% / 52.8%, economy 49.7% / 47.9%. Both are
// used now: the next re-tune takes a block above 100287.

import { describe, expect, it } from 'vitest';
import { parseMap } from '@lions/data';
import { maps } from '@lions/data/content';
import type { Faction } from '@lions/net';
import { versusAnchors } from '../../packages/app/src/net/versus-seats';
import { play, seedOf } from './backtest/versus-probe';

/** First index (into `seedOf`) of the held-out block. */
const HELD_OUT_FROM = 99000;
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
