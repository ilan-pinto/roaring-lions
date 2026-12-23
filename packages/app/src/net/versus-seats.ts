import { sandboxAnchors, type SandboxAnchors } from '../sandbox-anchors';

/**
 * Per-map fair start points for a versus room (GH-561's "then fix"), for
 * campaign maps whose heuristic seats (`sandboxAnchors`) measured unfair.
 *
 * VERSUS-ROOM CONFIGURATION, not map data: the map JSON is a campaign map's,
 * and the single-player sandbox still stands on `sandboxAnchors`' pick (the
 * golden gate photographs it there). A dedicated versus map names its seats
 * in its own JSON (`versus_0`/`versus_1`) and needs no entry here.
 *
 * Every entry is a measurement, not a taste: `pnpm versus:probe` at 48 seeds
 * per spawn order, after air units began pathing over terrain (PR GH-721), the
 * cells a room offers on that map (`matchupAllowed`) all inside 60/40. The
 * probe's world registers no tunnel routes where a room's does; nothing digs
 * in a versus room, so the routes stay inert there.
 *
 * - `beit_sahwan_outskirts` (mirror only): the heuristic put seat 1 on
 *   `town_center` (31,22), inside the town, and the west seat won 38 of 48
 *   (79.2%). Seat 1 on the open ground east of the town at (40,24) reads
 *   west 22 / east 26 of 48, no draws. Seat 0 was the heuristic's own `kdf_assembly`
 *   (4,23) until GH-560 (below).
 *   At 96 seeds (GH-561, 24 Oct) that seat read east 57 / west 39 (59.4%).
 *   One tile north, at (40,23), it reads west 49 / east 47; its neighbours
 *   (40,22), (40,25) and (40,26) read 50-54%, so it is not a one-tile spike.
 *   Under vehicle health (GH-560) that pair read west 58 / east 38 at 96
 *   seeds (60.4%; 160 / 128 at 288). Seat 0 one tile north of `kdf_assembly`,
 *   at (4,22), reads west 47 / east 49 at 96, 97 / 95 at 192 and 145 / 143
 *   at 288; its neighbours (3,22) 51%, (5,22) 59.4%, (4,21) west 74%.
 * - `tel_marum` (mirror and KDF-vs-Sarim; the lead's ruling, 22 Oct): the
 *   heuristic's `start_line` (24,44) read Sarim 29 of 48 with Sarim on seat 0
 *   (60.4%). Seat 0 two tiles further south at (24,46) reads the mirror
 *   west 20 / east 28, KDF-on-seat-0 KDF 24 / Sarim 24, Sarim-on-seat-0
 *   Sarim 22 / KDF 26. Seat 1 is the heuristic's own `overwatch_east`.
 *   At 96 seeds with wounds on (GH-774, 23 Oct) that pair read
 *   Sarim-on-seat-0 Sarim 60 / KDF 36 (62.5%). Seat 0 at (27,45), three tiles
 *   east and one north, with the south tunnel pair back at capacity 4
 *   (`data/versus/tel_marum.json`), reads the mirror west 39 / east 57,
 *   KDF-on-seat-0 Sarim 50 / KDF 46, Sarim-on-seat-0 KDF 52 / Sarim 44; the
 *   economy cells (600 s and 1500 s) and tunnel cell 3 stay inside too.
 *   Under 3-deep vehicle ranks (GH-421) tunnel cell 3 with Sarim on seat 0
 *   read KDF 61 / Sarim 35 (63.5%); the south pair at capacity 5 reads KDF 49 /
 *   Sarim 47 (capacity 2, 3, 4 and 6 read 60.4-63.5%, 6 on the Sarim side).
 *   Under vehicle avoidance (GH-421 Stage 2) the mirror read east 60 / west
 *   36 (62.5%) and cell 3 with KDF on seat 0 KDF 65.6%. Seat 1 one tile east
 *   and one south at (29,17) reads the mirror 48 / 48 and cell 3 KDF 54.2%;
 *   the south pair back at capacity 4 keeps cell 3 with Sarim on seat 0 at
 *   Sarim 58.3% and cell 2's Sarim edge (capacity 3 read 51.0% with no edge,
 *   5 read 67.7%).
 *   Under vehicle health (GH-560, 28 Oct) the economy cell with Sarim friendly
 *   read Sarim 64.6% and tunnel cell 3 with KDF friendly read KDF 62.5%, at
 *   seeds 1000 + 7919n, n = 0..95. The friendly camp at (21,46), not (23,44),
 *   reads economy KDF 51.0% / Sarim 52.1% and cell 3 level / Sarim 55.2%; the
 *   seats and the south pair at 4 stay. The 2x2 on the map's south rows reads
 *   inside for x = 20, 21 and 22; row 45 is mixed ((21,45) Sarim friendly
 *   61%).
 *   GH-990 (3 Nov, after the faster Spike, PR 987): the economy cell with Sarim friendly read Sarim
 *   62.5-64.9% on 4000-4287 (medic off / on) and 63.2% on 6000-6287 at the seat (27,45), outside 60/40.
 *   Income rates and camp moves were screened and failed (lever-report.md of the GH-707 search; four more
 *   hostile camps here, (25,18) (25,20) (22,20) (28,20): 58.6-59.6%, and Sarim 91.4% at (28,20)). A Sarim
 *   opening purse of 1800 / 1500 (instead of 2400) moves the cell 4 / 6 points but sends tunnel cell 3 to
 *   KDF 60.9% / 64.1%. The friendly seat one tile west, (26,45), reads, seeds 0-383: economy Sarim
 *   friendly KDF 54.9% and KDF friendly Sarim 55.5%, tunnel cell 3 Sarim 53.1% (KDF friendly) / KDF 54.2%
 *   (Sarim friendly), mirror east 54.9%, placed Sarim 50.3% (KDF friendly) / KDF 59.1% (Sarim friendly).
 *   At the new seat the Sarim force's row 47 stands on the camp's tile (22,47) (the placed-force camp test
 *   refuses it), so the friendly camp moved with it, (21,46) -> (20,46): the same offset from the seat. At
 *   (20,46) the same 0-383 reads economy KDF 50.8% (Sarim friendly) / KDF 51.3% (KDF friendly), tunnel cell 3
 *   Sarim 54.2% (KDF friendly) / KDF 51.6% (Sarim friendly). The seat's neighbours swing: (27,44) mirror west 59.4%, (27,46) tunnel cell 3
 *   KDF 64.1% and the Sarim mirror 87.2%, (26,44) the Sarim mirror 71.4%, (28,46) economy Sarim 60.1%,
 *   (26,46) mirror east 62%.
 *   With the medic on the menu (PR 985) the seat and camp send tunnel cell 3 with Sarim friendly Sarim-ward
 *   (Sarim 58.6% pooled over five ranges, 60.8% on 6000-6287, 64.1% on 8000-8191; the old seat 50.5%), so the
 *   south tunnel pair went 4 / 4 -> 3 / 3 (`data/versus/tel_marum.json`; it is the Sarim seat's routes only
 *   when Sarim stands south, so it touches that one cell): Sarim 55.5% -> 52.9% (0-383), 60.8% -> 53.5%
 *   (6000-6287). 4 / 3 read 54.2% / 52.8% medic on and is worse medic off; 3 / 4 read 63.3% / 61.5%.
 *   Held out, 7000-7287, 4000-4287 and a fresh 9000-9287 (288 a cell, medic on / off): economy Sarim
 *   friendly, main Sarim 56.9 / 56.6, 68.1 / 62.5 and 67.7 / 60.8%, now Sarim 52.1 / KDF 55.2, Sarim 50.3 /
 *   KDF 54.2 and Sarim 56.3 / KDF 51.7%. On 7000 and 4000 every other economy, tunnel cell 3, placed and
 *   mirror cell is inside 60/40 but one: cell 3 with Sarim friendly, medic off, KDF 62.5% on 7000 (KDF 57.3%
 *   on 4000, 55.6% on 9000, 58.4% pooled). 9000 ran the two Sarim-friendly cells only. The Sarim-v-Sarim
 *   mirror (a report cell) read east 62.8 / 70.8% and now reads 55.6 / 55.9%.
 * - `wadi_tarfan` (mirror and KDF-vs-Sarim; the lead's ruling, 23 Oct,
 *   GH-769): its own `versus_0`/`versus_1` markers (10,10)/(37,37) read
 *   KDF-vs-Sarim outside 60/40 at 96 seeds with wounds on (placed force, KDF
 *   friendly: KDF 64.6%; economy, KDF friendly: KDF 62.5%), while the tunnel
 *   arm's cell 3 leaned Sarim (59.4% both ways). Both seats one tile toward
 *   the centre, (11,11)/(36,36), keeps the map point-symmetric and reads at 96
 *   seeds: placed KDF 57.3% / Sarim 51%, economy (600 s and 1500 s caps alike)
 *   KDF 53.1% / KDF 51%, mirror east 53.1%. Seats alone could not hold cell 3
 *   (Sarim 67.7% / 72.9% at these seats), so the map's tunnel routes carry
 *   capacity 3, not 4 (data/versus/wadi_tarfan.json): cell 3 Sarim 54.2% /
 *   57.3%. Seventeen seat pairs were screened; the reading swings up to ~25
 *   points for a one-tile move, and a pair inside at 48 seeds failed at 96, so
 *   judge this map at 96.
 *   Under 3-deep vehicle ranks (GH-421) cell 3 with Sarim on seat 0 read
 *   Sarim 60 / KDF 36 (62.5%) at capacity 3; all four routes at capacity 2
 *   read cell 3 Sarim 56.3% / 59.4% (capacity 4 and 5 read 67.7-74.0%).
 *   Under vehicle avoidance (GH-421 Stage 2) cell 3 with Sarim on seat 0 read
 *   60.4% and cell 2 with KDF on seat 0 lost its Sarim edge. The friendly pair
 *   at capacity 1 and the hostile pair at 2 (south) / 3 (east) read cell 3
 *   Sarim 56.3% / 57.3% with a Sarim edge in cell 2 both ways; the hostile pair
 *   at 2 / 2 had no edge and at 3 / 3 read 65.6%.
 *   Under vehicle health (GH-560, 28 Oct) cell 3 read Sarim 64.6% (KDF
 *   friendly) and 61.5% (Sarim friendly). The hostile south route at capacity
 *   1 (east stays 3) reads KDF friendly 51.0%; the friendly west route at
 *   capacity 2 (north stays 1) reads Sarim friendly 52.1% with cell 2's Sarim
 *   edge at +2 (50 v 48), thin: at 192 seeds it is lost, and today's 1 / 1
 *   reads inside there. A noise call, not a verdict.
 *   GH-945 (1 Nov, after the group-order fix GH-929 seated the Sarim force's last four infantry,
 *   2 Kornet and 2 MANPAD teams, at the click): (11,11) read Sarim 60.7% / 52.3% on placed force
 *   (KDF / Sarim friendly) and 60.9% / 54.9% on the economy, at seeds 2000-2383. The cause is the
 *   Kornet wall: 14 of Sarim's 26 units, and the fight is decided between 40 s and 100 s, when the
 *   wall meets the KDF armour; killing its two rear teams moves the placed read by 20 points, so
 *   a map that sits on the edge of the seat landscape (a one-tile step reads 31% or 82%) leans
 *   with them. A formation makes it worse: it removes the noise, and a 53% base read 61-66% with
 *   both ends in the Attack. So the base had to be level, not merely inside 60/40. 100 point-symmetric
 *   seat pairs (fx, fy in 5..14) were screened at 192 seeds; the best of them regressed 7 points on
 *   fresh seeds, so the finalists were read again at 384 fresh seeds and the winner at a third range.
 *   The map's own named markers (10,10)/(37,37) read, at seeds 2000-2383: placed Sarim 51.3% / 52.3%,
 *   economy 47.9% / 47.7%, tunnel cell 3 54.9% / 49.0%, mirror east 48.2%. Every tunnel route at
 *   capacity 3 (friendly north 1 -> 3 and west 2 -> 3, hostile south 1 -> 3, east stays 3): cell 3
 *   with the old 1 / 2 and 1 / 3 read Sarim 36.6% at these seats, all 2 42.8%, all 3 50.4%, all 4
 *   55.1%, all 5 70.4% (seeds 1000-1383). The Attack on both ends, on one end: 0 trips of 21 cells.
 *
 * - `milh_flats` (mirror only) has no entry: it stands on its own named seats
 *   (`versus_0` (9,38), `versus_1` (38,9)). Under 3-deep vehicle ranks
 *   (GH-421 Stage 1) its mirror read west 63.5% there and seat 0 moved to
 *   (9,37); under vehicle avoidance (Stage 2) (9,37) read east 62 / west 34
 *   (64.6%) and the named seats read east 49 / west 47, so the entry went.
 *
 * The reading is sensitive to a tile or two (seat 1 at (38,23) reads west
 * 17 / east 6 at 24 seeds, at (43,24) 3 / 21), so a change to a map's
 * terrain, a force, or the sim's movement re-opens the question: re-run the
 * probe.
 */
export const VERSUS_SEATS: Readonly<Record<string, SandboxAnchors>> = {
  beit_sahwan_outskirts: { friendly: [4, 22], hostile: [40, 23] },
  tel_marum: { friendly: [26, 45], hostile: [29, 17] },
  wadi_tarfan: { friendly: [10, 10], hostile: [37, 37] },
  // GH-2990: the map's own named seats (`versus_0`, `versus_1`), to the tile. Entered so that Sarim's table for this map can be keyed by this entry
  // (`SARIM_BY_SEATS`); a map without an entry gets a fresh object from its markers on every call, which nothing can be keyed by. No seat moves.
  wadi_tarfan_l: { friendly: [20, 20], hostile: [75, 75] },
};

/** Where a versus room's two seats stand on `map`: seat 0 on `friendly`,
 *  seat 1 on `hostile`. The measured table first, by the map's own `id`, then
 *  the map's named seats or the sandbox heuristic (`sandboxAnchors`). */
export function versusAnchors(map: { id: string; startFronts?: SandboxAnchors['fronts'] } & Parameters<typeof sandboxAnchors>[0]): SandboxAnchors {
  const seats = Object.hasOwn(VERSUS_SEATS, map.id) ? VERSUS_SEATS[map.id] : sandboxAnchors(map);
  // GH-2031: a map that authors its deployment fronts carries them with the seats; one that does not returns the very object it always did.
  return map.startFronts === undefined ? seats : { ...seats, fronts: map.startFronts };
}
