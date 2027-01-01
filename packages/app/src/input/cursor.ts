/**
 * Which cursor a resolution means.
 *
 * The cursor is the click decision drawn instead of dispatched, so it reads
 * the same Resolution the click acts on. Anything it decided for itself would
 * be a second opinion, and the failure mode is a cursor that promises an order
 * the click will not issue.
 *
 * No DOM here: this module is pure and its tests run in environment: 'node'.
 */
import type { PlayerIntent, Resolution } from './intents.ts';
import type { RoleBucket } from '../ui/role.ts';
import { ORDER_SIGHT, type SightOrderId } from '../ui/order-sight.ts';
import type { SupportKind } from '@lions/sim';

/** `advance` is the cursor over a hostile, and it was `attack` until WP-P4
 *  (PA-08). The rename is the point: a right-click over an enemy does not
 *  target it. Every plain order is `attackMove` to the TILE, and the sim's
 *  `selectTarget` picks what each unit shoots -- so a clicked AA truck could
 *  read "Engaging: Militia Cell". The sight it draws was always the
 *  attack-move graphic; the key `cursorKey()` reports, and the fire panel's
 *  footer line that reads it (`hud.fire.clickAdvances`), now say the same
 *  thing: advance there and engage. The Stage 4 targeted-fire order (GH-420)
 *  brought a real `attack` back, for that order and only that order: the
 *  resolution contains an `attack` intent, i.e. the click will make at least
 *  one selected unit fire on THIS enemy. A suspected contact, or an enemy
 *  nobody selected can aim at, stays `advance`. `attack` is drawn by the
 *  `advance` art (`CURSOR_ALIAS`): the lead's call was to reuse, not to draw. */
export type CursorName =
  | 'default'
  | 'move'
  | 'moveOnly'
  | 'advance'
  | 'attack'
  | 'rescue'
  | 'blocked'
  | 'costly'
  | 'protected'
  | 'sweep'
  | 'strike'
  | 'garrison'
  | 'demolish'
  | 'charge'
  /** GH-7 S5: a `defuse` team will work THIS found device until it is safe. Drawn by the `charge` art (`CURSOR_ALIAS`): the
   *  satchel under the ground line is the thing being worked, and the lead's rule is reuse, not draw. */
  | 'defuse'
  /** GH-681: foot units will go down the seat's own route. Drawn by the
   *  `garrison` art (`CURSOR_ALIAS`): going inside, as into a building. */
  | 'tunnel-enter'
  /** GH-10 S4: repairers will go and work an own damaged vehicle. Drawn by the `rescue` art (`CURSOR_ALIAS`): no new art, as the tend
   *  reused it, but its own key, so `cursorKey()` and a test tell a repair from a pick-up. */
  | 'repair'
  | 'mount'
  | 'dismount'
  | 'smoke'
  | 'barrage'
  | 'smokeScreen'
  | 'pinned'
  | 'patrol'
  /** GH-859 P1a: a combat formation is armed (R/T/Y). The verb's own sight plus the formation's glyph. */
  | 'formationColumn'
  | 'formationAttack'
  | 'formationAmbush';

/** What the resolution cannot know, because resolvePointer never looks at
 *  enemy positions or tile passability. The caller has both already. */
export interface CursorHints {
  hostile: boolean;
  blocked: boolean;
  /** The smoke order is armed on the order row (`main.ts`'s `armedOrder`),
   *  so the next click lays a screen rather than giving the order under the
   *  pointer. Optional: every caller that has no armed order to report
   *  compiles, and reads, unchanged. */
  armedSmoke?: boolean;
  /** The plain Move order is armed (`main.ts`'s `armedOrder === 'move'`):
   *  the next click is a move to the ground, never an attack-move, and the
   *  `Resolution` passed alongside is `resolveMoveOrder`'s, not
   *  `resolvePointer`'s. */
  armedMove?: boolean;
  /** Every id of the order intent is pinned (GH-262): the click will be
   *  accepted and nobody will go, so the cursor says so before the click
   *  rather than the feed after it. Computed in `main.ts` from the order
   *  intent's own ids, never from the whole selection -- a pinned unit
   *  inside a demolish or garrison group is not this cursor's business. */
  pinned?: boolean;
  /** F4: Set rally is armed on a camp's row, and whether the runtime would
   *  take a rally at the point under the pointer (`canSetRally`): `ok` draws
   *  the move sight, `refused` the blocked cursor. Absent: not armed. */
  armedRally?: 'ok' | 'refused';
  /** Patrol is armed (Lane A mock, Q9/Q10), and whether the point under the
   *  pointer may take a waypoint (`patrolPointOk`): `ok` draws the patrol
   *  sight, `refused` the blocked cursor. Absent: not armed. */
  armedPatrol?: 'ok' | 'refused';
  /** A combat formation is armed (GH-859 P1a): the next click spends it. The resolution passed
   *  alongside is `resolveFormationOrder`'s. Absent: none armed. */
  armedFormation?: 'column' | 'attack' | 'ambush';
  /** The Breach button is armed (GH-3031), and whether the click under the pointer would send a breach
   *  (`resolveBreachOrder`, the click's own resolver): `ok` draws the `demolish` cursor (the charge at a wall: reuse,
   *  not a new drawing), `refused` the blocked one. Absent: not armed. */
  armedBreach?: 'ok' | 'refused';
}

/** The cursor each armed formation wears. */
export const FORMATION_CURSOR: Readonly<Record<'column' | 'attack' | 'ambush', 'formationColumn' | 'formationAttack' | 'formationAmbush'>> = {
  column: 'formationColumn',
  attack: 'formationAttack',
  ambush: 'formationAmbush',
};

/** Names that describe the target or the mode, never the actor: nothing
 *  "wins" a badge for these, because a badge would be answering a question
 *  nobody asked. Shared by three callers so they cannot drift the way
 *  `protected-soft` did (Critical 1, final cursor-slice-3 review) --
 *  `badgeFor` refuses to compute a badge for them, `cursorKey` refuses to
 *  compose one even if a caller passes one anyway, and the plugin's
 *  `BADGED_VERBS` is typed so one of these can never appear as a key at
 *  all. One rule, several callers -- the same pattern this milestone
 *  already uses for `zoneContains`, `roleBucket` and `cursorKey` itself. */
export type UnbadgedName =
  | 'default'
  | 'moveOnly'
  | 'blocked'
  | 'costly'
  | 'protected'
  | 'sweep'
  | 'strike'
  | 'barrage'
  | 'smokeScreen'
  | 'pinned'
  | 'patrol'
  | 'formationColumn'
  | 'formationAttack'
  | 'formationAmbush'
  | 'rescue'
  | 'tunnel-enter'
  | 'repair';

export const UNBADGED_NAMES: ReadonlySet<CursorName> = new Set<UnbadgedName>([
  'default',
  // A mode the player chose, not a verb an actor performs: the armed plain
  // move reads the same whoever is selected.
  'moveOnly',
  'blocked',
  'costly',
  'protected',
  'sweep',
  'strike',
  // The other two armed calls (S-F), each with a sight of its own.
  'barrage',
  'smokeScreen',
  // Describes the units' state, not who is acting: a whole order pinned
  // means nobody is, so a role badge would name an actor that does not move.
  'pinned',
  // A mode the player chose (Lane A mock): an armed patrol reads the same whoever walks it.
  'patrol',
  // GH-859 P1a: an armed formation is a mode the player chose too: it reads the same whoever is selected.
  'formationColumn',
  'formationAttack',
  'formationAmbush',
  // GH-707: describes the target (a wounded man), and the only actor is a medic.
  'rescue',
  // GH-681: an alias of the bare `garrison` rule, which has no badged form to
  // answer for it -- and the actors are foot units by construction.
  'tunnel-enter',
  // GH-10 S4: an alias of the unbadged `rescue` rule, so it has no badged form either; it describes the job, not who does it.
  'repair',
]);

/** How many frames a cursor steps through, and how long each frame holds. */
export interface CursorAnimation {
  frames: number;
  /** Milliseconds each frame holds before the next one shows. */
  intervalMs: number;
}

/** Which approved order sight each wired cursor name draws (Q2). `advance`
 *  is the attackMove sight -- a plain order over a hostile is an attack-move
 *  -- and the other six share their order's own id: G1's move, sweep, strike
 *  and smoke, and S-F's `barrage` and `smokeScreen` (the support-marks mock,
 *  approved 15 Oct; until then the two calls borrowed the strike's and the
 *  smoke order's sights as `CURSOR_ALIAS` names). `attack` (GH-420) is not a
 *  key of its own here: like `moveOnly` it is a `CURSOR_ALIAS` and is drawn by
 *  `advance`'s rule, so the plugin's sight table stays the seven drawn sights. `load`, `unload` and
 *  `halt` are drawn by the plugin but reach no cursor name: halt is instant,
 *  and load/unload come only from the keyboard path, whose result never
 *  reaches the hover ticker. */
const SIGHT_OF: Readonly<Partial<Record<CursorName, SightOrderId>>> = {
  move: 'move',
  advance: 'attackMove',
  sweep: 'sweep',
  strike: 'strike',
  smoke: 'smoke',
  barrage: 'barrage',
  smokeScreen: 'smokeScreen',
  // The Lane A mock's P-B "Beat" (approved 22 Oct): armed patrol, so it reads apart from
  // armed Move and Set rally, which both draw the move sight.
  patrol: 'patrol',
  // GH-859 P1a: an armed formation draws the sight of the verb it rides (column and ambush ride
  // `move`, the attack rides `attackMove`) plus its glyph (`vite-plugin-cursors.ts`).
  formationColumn: 'move',
  formationAttack: 'attackMove',
  formationAmbush: 'move',
  // GH-707: the rescue's own sight (the Lane A mock's R-A "Plus", approved 22 Oct). It was a
  // CURSOR_ALIAS of `advance` until then, which drew a pick-up as an attack.
  rescue: 'rescue',
};

/** One sight's animation, read straight off `ORDER_SIGHT`: as many frames as
 *  it has phases, each held for an equal share of the order's approved
 *  period (Q14). */
const anim = (id: SightOrderId): CursorAnimation => ({
  frames: ORDER_SIGHT[id].phases.length,
  intervalMs: Math.round(ORDER_SIGHT[id].periodMs / ORDER_SIGHT[id].phases.length),
});

/** The cursor names that animate, and their frame count/rate -- the one
 *  table both the plugin (which draws `frames` distinct SVGs per name, keyed
 *  by a `data-cursor-frame` attribute) and main.ts's frame driver (which
 *  cycles `data-cursor-frame` on a `setInterval` of `intervalMs`) read, so
 *  the two can never disagree on how many frames exist.
 *
 *  WHICH names belong here is now the lead's approval rather than a rule
 *  derived from the sim. G1 round 4 (2026-09-28, "Use more war game
 *  symbols") gave every order cursor the same chevron stadia aim with that
 *  order's APP-6 tactical graphic animated around it, and round 5 ("Can you
 *  add more colors", APPROVED) coloured each by order family and kept round
 *  4's shapes, motion and periods. So the five wired sights -- `move`,
 *  `advance` (the attackMove sight), `sweep`, `strike` and `smoke` -- all
 *  animate, at the frame counts and periods `ORDER_SIGHT` carries, and this
 *  table is DERIVED from it rather than restating a number that could drift.
 *  S-F's two calls with sights of their own, `barrage` and `smokeScreen`,
 *  joined them on the same terms (the support-marks mock, approved).
 *
 *  That reverses two things this comment used to say, and the reversal is
 *  recorded rather than silently dropped. It said a cursor animates only
 *  when the order it previews pins a unit to a spot while a sim timer runs
 *  (`demolish`'s `demolitionTicks`, `charge`'s `tunnelChargeTicks`), and it
 *  recorded `advance` as an admitted exception to that rule. And it recorded
 *  armed support as REJECTED: a targeting mode that covers every tile while
 *  armed, whose motion "would be constant and carry no per-tile information
 *  ... the 'a cursor that always moves is noise' failure". The lead looked
 *  at exactly that -- animated move, sweep and strike, drawn and recorded at
 *  true size in r4 and r5 -- and approved it. The motion is now the order's
 *  identity (what KIND of order the click gives), not a timer's; a still
 *  frame 0 remains the rest pose, the reduced-motion frame and the HUD's
 *  static mark (Q14).
 *
 *  `charge` and `demolish` keep the housing and its motion unchanged (Q1:
 *  G1 drew no sight for them), and their original reason still holds for
 *  them: each pins a unit on the spot while a named sim counter runs.
 *  `demolish`: 4 frames at 300ms -- a bone-white beacon rotates clockwise
 *  over the four corner plates above a core that never moves. `charge`: 4
 *  frames at 200ms -- a spark crawling down the fuse toward a buried
 *  satchel. See vite-plugin-cursors.ts's BEACON_SWEEP/CHARGE_SPARKS tables
 *  for the geometry. The sight rates follow `round(periodMs / frames)`, so
 *  the set now has more than two rates; that was accepted with the periods.
 *
 *  Driven from JS on a plain timer rather than a CSS `@keyframes` animation
 *  on `cursor` itself. What is actually known, restated in 2026-09-02 after a
 *  second session measured it from a new direction and got further than the
 *  first: a `@keyframes` animation with `steps()` timing DOES step the
 *  *computed* `cursor: url(...)` value over time, and so does this timer.
 *  Both were then re-measured against a REMOTE (http) cursor URL with a
 *  request log, and both fetch each frame's image on their own cadence with
 *  zero input events after the initial move. That is NOT the proof it looks
 *  like, and the control is why: an unhovered element's cursor image is
 *  fetched too, at load, with no pointer event ever -- so Blink loads a
 *  cursor image at style-resolution time, and a fetch is evidence of a style
 *  recalc, never of a pointer repaint. **The repaint past the style write
 *  therefore remains unproven for BOTH mechanisms** (macOS blocks
 *  `screencapture` on Screen Recording permission -- "could not create image
 *  from display" -- and CDP screenshots exclude the OS pointer by
 *  construction). Do not re-run the remote-URL probe expecting an answer; it
 *  cannot give one.
 *
 *  So the JS timer is kept for a smaller, honest reason than this comment
 *  used to give. It previously claimed the dataset write "inherits proven
 *  behaviour" from `updateHover`; that overclaims -- `updateHover`'s own
 *  repaint rests on exactly the same unverified step, and the measurement
 *  above shows `@keyframes` is not observably worse. It is kept because it is
 *  the mechanism already shipping, switching buys nothing measured, and the
 *  timer alone can hold the frame index in the DOM where `cursorKey()` and a
 *  test can read it back. If someone ever captures the real pointer and finds
 *  no repaint, the answer is to delete the animation, not to swap mechanisms. */
export const ANIMATED_CURSORS: Readonly<Partial<Record<CursorName, CursorAnimation>>> = {
  move: anim('move'),
  moveOnly: anim('move'),
  advance: anim('attackMove'),
  attack: anim('attackMove'),
  rescue: anim('rescue'),
  repair: anim('rescue'),
  sweep: anim('sweep'),
  strike: anim('strike'),
  barrage: anim('barrage'),
  smokeScreen: anim('smokeScreen'),
  patrol: anim('patrol'),
  formationColumn: anim('move'),
  formationAttack: anim('attackMove'),
  formationAmbush: anim('move'),
  smoke: anim('smoke'),
  charge: { frames: 4, intervalMs: 200 },
  // GH-7 S5: the `charge` art's own cycle (`CURSOR_ALIAS`), so every frame the plugin draws for it is reached.
  defuse: { frames: 4, intervalMs: 200 },
  demolish: { frames: 4, intervalMs: 300 },
};

/** Cursor names that are drawn by ANOTHER name's rule. The armed plain Move
 *  (`moveOnly`, L1 reopened) shows the approved move sight -- no new art was
 *  signed off for it -- but reads its own key, so a test, a tool or a player's
 *  bug report can tell "Move is armed" from "hovering open ground". The same
 *  goes for `attack` (GH-420): it draws as `advance`, badges included
 *  (`attack-soft` is `advance-soft`'s image), and reads its own key so a
 *  targeted order is told from an attack-move to the tile. The plugin answers
 *  both keys with one rule (`vite-plugin-cursors.ts`). */
export const CURSOR_ALIAS: Readonly<{ moveOnly: 'move'; attack: 'advance'; 'tunnel-enter': 'garrison'; defuse: 'charge'; repair: 'rescue' }> = {
  moveOnly: 'move',
  attack: 'advance',
  // GH-681: no new art -- going below reads as going inside (the lead's
  // reuse-not-draw rule, as for `attack`). Its own key, so `cursorKey()` and
  // a test tell "enter the tunnel" from "garrison the building".
  'tunnel-enter': 'garrison',
  // GH-7 S5: the same rule for the defuse order -- working a device reads as the charge's satchel under the ground line.
  defuse: 'charge',
  repair: 'rescue',
};

export { SIGHT_OF };

/** The heaviest thing this click will cause, or null if it is a plain order.
 *
 *  One click can emit demolish, garrison and attack-move at once -- there is
 *  one cursor, so it names the worst outcome. The cost, stated: it hides that
 *  the other two groups are also acting. Ranking by the resolver's dispatch
 *  order instead would key the cursor to an implementation detail.
 *
 *  Deliberately has no `move` rung: a bare order must never win this
 *  ranking, or cursorFor's `costly` and `blocked` checks below it would
 *  never be reached for a hostile-free plain move. cursorFor names `move`
 *  itself, in its own final fallback -- and badgeFor no longer asks this
 *  function what the verb is at all; it matches the name cursorFor already
 *  chose against `intentVerb` instead, which does know about `move`. See
 *  that function's comment for why the two no longer share one ranking. */
export function winningVerb(res: Resolution, hints: CursorHints): CursorName | null {
  const has = (kind: string): boolean => res.intents.some((i) => i.kind === kind);
  if (has('demolish')) return 'demolish';
  if (has('chargeTunnel')) return 'charge';
  if (has('defuse')) return 'defuse';
  if (has('enterTunnel')) return 'tunnel-enter';
  if (has('rescue') || has('tend')) return 'rescue'; // GH-1946: a tend draws the rescue's sight (no new art)
  if (has('repair')) return 'repair'; // GH-10 S4: the rescue's sight too, under its own key
  // GH-420: a targeted order names the cursor over an attack-move to the tile.
  if (has('attack')) return 'attack';
  if (has('order') && hints.hostile) return 'advance';
  if (has('garrison')) return 'garrison';
  if (has('mount')) return 'mount';
  if (has('dismount')) return 'dismount';
  if (has('smoke')) return 'smoke';
  return null;
}

/** The armed cursor of each support kind. A LOCAL table, not `SUPPORT[k].cursor`:
 *  this module is in vite.config.ts's import chain, which Node loads natively,
 *  and `ui/support-kinds.ts` value-imports `@lions/sim` -- extensionless
 *  source Node cannot resolve (`tools/src/vite_config_native.test.ts`). The
 *  `import type` above is erased. `cursor.test.ts` pins this against `SUPPORT`. */
export const ARMED_CURSOR: Readonly<Record<SupportKind, CursorName>> = {
  smoke_screen: 'smokeScreen',
  mortar_barrage: 'barrage',
  drone_sweep: 'sweep',
  air_strike: 'strike',
};

export function cursorFor(res: Resolution, hints: CursorHints): CursorName {
  // Armed support outranks everything: it is what the pointer means, and it
  // fires with an empty selection, which is how pointerup always calls it.
  // The cursor names the call itself (Q3): sweep and strike draw different
  // sights, and res.armed already carries which one it is.
  if (res.armed) return ARMED_CURSOR[res.armed];
  // F4: an armed rally owns the click the same way (arming one disarms
  // support and orders, so at most one of these is ever set). The point is
  // ground for the camp's new units to walk to: the move sight where the
  // runtime would take it, blocked where it would refuse -- a building, a
  // rock wall, off the map.
  if (hints.armedRally !== undefined) return hints.armedRally === 'ok' ? 'move' : 'blocked';
  // An armed patrol owns the click the same way (arming it disarms the rest): the next click is
  // a waypoint, whatever is under the pointer -- the patrol sight where one may go, blocked where
  // `patrolPointOk` refuses (rock, a wall, off the map).
  if (hints.armedPatrol !== undefined) return hints.armedPatrol === 'ok' ? 'patrol' : 'blocked';
  // The armed Breach button (GH-3031) owns the click the same way: the next left click is a breach or nothing,
  // whatever a right-click would have meant here.
  if (hints.armedBreach !== undefined) return hints.armedBreach === 'ok' ? 'demolish' : 'blocked';
  // An armed formation (GH-859 P1a) is the armed Move's argument again: the resolution is
  // `resolveFormationOrder`'s, so it already carries the refused ground, the empty selection and
  // (in a versus room) the no-order answer; what is under the pointer is irrelevant to a march.
  if (hints.armedFormation !== undefined) {
    if (res.groundRefused) return 'blocked';
    if (res.intents.length === 0) return 'default';
    return hints.pinned === true ? 'pinned' : FORMATION_CURSOR[hints.armedFormation];
  }
  // An armed smoke order is the same argument one rung down (Q2): the next
  // click lays a screen whatever is under the pointer. Below armed support,
  // because only one of the two can spend the click and a support call is
  // armed from the production bar, deliberately.
  if (hints.armedSmoke) return 'smoke';
  // The armed plain Move (L1 reopened): the resolution is `resolveMoveOrder`'s,
  // so it already carries the K-08 refusal and the empty-selection case. What
  // is under the pointer -- an enemy, a house, a flagged zone -- is
  // irrelevant to a move, so it does not reach `advance`, `costly` or
  // `protected`; the only things that still read are a refused tile and a
  // whole order that is pinned.
  if (hints.armedMove) {
    if (res.groundRefused) return 'blocked';
    if (res.intents.length === 0) return 'default';
    return hints.pinned === true ? 'pinned' : 'moveOnly';
  }
  // GH-707: a rescue names the click (the rest of a mixed selection attack-moves to the
  // casualty's tile to cover it, but the pick-up is what the click is for), and what the ground
  // under a wounded man is -- a flagged zone, a wall -- does not change it.
  if (res.intents.some((i) => i.kind === 'rescue' || i.kind === 'tend')) return 'rescue';
  // GH-10 S4: a repair names the click the same way, whatever ground the hull stands on.
  if (res.intents.some((i) => i.kind === 'repair')) return 'repair';
  // A protected structure gated the whole selection and the player has not
  // held Alt to override it: `intents` is empty here too, but for a second,
  // distinct reason from "nothing selected" -- this rung must come before
  // the empty-intents rung below, or the refusal reads as "nothing selected"
  // and the X never appears for the one case it exists to warn about. It is
  // the protected-site rung ONLY: the other two refusals (`cantPenetrate`,
  // `groundRefused`) have flags and cursors of their own.
  if (res.refused) return 'protected';
  // GH-420 (R-17): the enemy the click picked cannot be hurt by anybody
  // selected. The dim X, the same look as K-08 below -- `protected` is the
  // protected-site cursor and would tell the player to hold Alt.
  if (res.cantPenetrate) return 'blocked';
  // GH-3282: the enemy the click picked gets no fire and nobody walks at it: everyone selected who could have aimed at it is
  // out of rounds. The same dim X. (`intents` holds their stay-put halt, so this must sit above the empty-intents rung.)
  if (res.outOfRounds === 'all') return 'blocked';
  // GH-3451: only vehicles with no weapon were picked out to go at this enemy, and they stay. The same dim X.
  if (res.unarmedHeld) return 'blocked';
  // GH-681: an own route end nobody selected can go down (all wheeled or
  // airborne): the click is refused, and the cursor says so before it.
  if (res.tunnelRefused) return 'blocked';
  // K-08: ground nobody selected can enter reads `blocked`, rock or map edge.
  if (res.groundRefused) return 'blocked';
  // Nothing selected means nothing will happen. Warning about rules of
  // engagement over a click that cannot fire would be a lie.
  if (res.intents.length === 0) return 'default';
  if (res.roe === 'protected') return 'protected';
  // The verb outranks costly: a house is a blocked tile with a non-zero
  // roe_penalty, so without this a dozer over a house would read "costly"
  // instead of "demolish" -- true, milder, and useless beside "you are about
  // to level this." This also reaches a hostile plain order: winningVerb
  // resolves that to 'advance' too (ordering decision 2), so 'advance' now
  // outranks costly and blocked as well, not only the six new verbs --
  // a click over impassable ground with a hostile hint reads 'advance', not
  // 'blocked'. Deliberate, and the reason cursor.test.ts's two
  // costly/blocked-vs-advance cases changed expectations in this same slice.
  const verb = winningVerb(res, hints);
  // Pinned (GH-262) replaces only the plain order's own names -- `advance`
  // here and `move` at the bottom -- because the hint speaks only for the
  // order intent's ids. Every rung above still outranks it, and so do
  // costly and blocked below, which describe the target rather than the
  // order. The order-intent check is belt and braces: `winningVerb` names
  // `advance` only for an order, and the final fallback is reached with one.
  // A targeted order (GH-420) goes nowhere either when its shooters are pinned.
  const wholeOrderPinned = hints.pinned === true && res.intents.some((i) => i.kind === 'order' || i.kind === 'attack');
  if ((verb === 'advance' || verb === 'attack') && wholeOrderPinned) return 'pinned';
  if (verb) return verb;
  if (res.roe === 'costly') return 'costly';
  if (hints.blocked) return 'blocked';
  if (wholeOrderPinned) return 'pinned';
  // winningVerb already returns 'advance' for a hostile plain order, so this
  // line is only reached when there are no intents of any ranked kind --
  // kept anyway, because an unranked future intent kind would otherwise fall
  // through to 'move' over a hostile.
  return hints.hostile ? 'advance' : 'move';
}

/** Whichever id field this intent's kind carries. Written explicitly rather
 *  than cast, because the variants genuinely differ -- `ids` for most kinds,
 *  `riders` for mount, `carriers` for dismount -- and a cast would silently
 *  return undefined for the two that don't have `ids`. */
export function idsOf(intent: PlayerIntent): number[] {
  switch (intent.kind) {
    case 'select':
    case 'order':
    case 'attack':
    case 'rescue':
    case 'tend':
    case 'repair':
    case 'garrison':
    case 'demolish':
    case 'chargeTunnel':
    case 'defuse':
    case 'enterTunnel':
    case 'vent':
    case 'smoke':
    case 'halt':
    case 'patrol':
      return intent.ids;
    case 'mount':
      return intent.riders;
    case 'dismount':
      return intent.carriers;
    case 'group':
    case 'overlay':
    case 'support':
      return [];
  }
}

/** The name one intent alone would earn. Used by badgeFor to find which
 *  intent produced the name cursorFor already resolved -- including
 *  'move', which winningVerb deliberately has no rung for. The two
 *  functions now serve different jobs rather than mirroring one mapping:
 *  winningVerb ranks *across* intents, to decide what cursorFor's ranking
 *  shows; intentVerb names *one* intent, to decide which group badgeFor
 *  badges. 'move' only needs the latter -- a badge still has to find the
 *  mover even though winningVerb never lets 'move' win the ranking. */
function intentVerb(intent: PlayerIntent, hints: CursorHints): CursorName | null {
  switch (intent.kind) {
    case 'demolish':
      return 'demolish';
    case 'chargeTunnel':
      return 'charge';
    case 'defuse':
      return 'defuse';
    case 'enterTunnel':
      return 'tunnel-enter';
    case 'order':
      return hints.hostile ? 'advance' : 'move';
    case 'attack':
      return 'attack';
    case 'rescue':
    case 'tend':
      return 'rescue';
    case 'repair':
      return 'repair';
    case 'garrison':
      return 'garrison';
    case 'mount':
      return 'mount';
    case 'dismount':
      return 'dismount';
    case 'smoke':
      return 'smoke';
    default:
      return null;
  }
}

/** How the caller turns a unit id into its display bucket. A port, so this
 *  module needs no sim import and a test can describe a selection. */
export interface BadgeHints {
  bucketOf(id: number): RoleBucket;
}

/** The bucket of the group behind `name` -- the CursorName `cursorFor`
 *  already resolved, not a second, independent guess. Two functions each
 *  computing "what verb is this" is how Critical 1 and Critical 2 shipped:
 *  `cursorFor` decided `protected` (the roe rung fires before the verb
 *  rung), while a second, independent `winningVerb` call still found a
 *  demolish intent underneath and badged it -- composing `protected-armour`,
 *  a key the plugin never generates a rule for, so the ROE warning silently
 *  fell back to the OS arrow. And `winningVerb` has no `move` rung at all
 *  (see its own comment), so a badge for a plain move was impossible by
 *  construction, even though the spec's whole coverage argument for
 *  ability-less units depends on one. There is now one decision, made once
 *  by `cursorFor`, and badgeFor only asks which intent produced it.
 *
 *  Null for the unbadged set (`UNBADGED_NAMES`) -- those describe the
 *  target or the mode, not the actor -- and null when no intent's
 *  `intentVerb` matches `name`, when the matched intent has no ids, or when
 *  the matched group spans buckets. A badge asserts "this kind of unit is
 *  doing this"; when it is not one kind, saying nothing beats picking one. */
export function badgeFor(
  res: Resolution,
  hints: CursorHints,
  badges: BadgeHints,
  name: CursorName
): RoleBucket | null {
  // Armed support always vetoes a badge on its own account -- not merely
  // because 'sweep' and 'strike' are in UNBADGED_NAMES below, but so this stays true
  // even if a future caller passes a name that disagrees with res.armed.
  if (res.armed) return null;
  if (UNBADGED_NAMES.has(name)) return null;
  const winner = res.intents.find((i) => intentVerb(i, hints) === name);
  const ids = winner ? idsOf(winner) : [];
  if (ids.length === 0) return null;
  const first = badges.bucketOf(ids[0]);
  return ids.every((id) => badges.bucketOf(id) === first) ? first : null;
}

/** `name` alone, or `name-badge`. The plugin generates a rule per key, and a
 *  test asserts both sides agree -- a mismatch here is silent, which is how
 *  slice 2 shipped a cursor that could never appear. Suppresses a badge on
 *  `UNBADGED_NAMES` even if a caller passes one anyway -- the same
 *  one-rule-two-callers guard `badgeFor` applies, kept here too because
 *  this is the last stop before a key reaches the DOM. */
export function cursorKey(name: CursorName, badge: RoleBucket | null): string {
  return badge && !UNBADGED_NAMES.has(name) ? `${name}-${badge}` : name;
}
