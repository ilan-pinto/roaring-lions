// Field works (GH-277), Task 10: the placement preview, as pure data.
//
// No DOM and no three here. `main.ts` (Task 11) reads the cursor tile, asks the
// runtime `constructReason`, and hands the answer to `worksPreview`, which says
// what the renderer draws: a gridded flat footprint pad (valid or not), the
// aura rings, and the cursor tooltip's catalogue key. Treatment B (spec §6):
// the pad is an outline and a grid, the rings are dashed or dotted with NO
// fill, so neither type carries a fill field and a test holds it.

import type { MissionEvent, SealAnchorKind, StructureType, WorksRefusal } from '@lions/sim';
import { CONTEST_RADIUS_SQ, DOMAIN_FOOT, DOMAIN_VEHICLE, REGEN_FRAC, fx, worksRefund } from '@lions/sim';
import type { AuraRingView, PlacementPreview } from '@lions/render';
import { t } from '../i18n/t';
import { escapeHtml } from './escape-html';
import type { Tone } from './hud-model';

/** What a preview needs of a structure type, in tiles (not Q16.16). */
export interface WorksShape {
  fw: number;
  fh: number;
  area: readonly { radius: number }[];
  sensor: { sight: number; tunnelRadius: number } | null;
  /** GH-277 forward camp: the radius, in tiles, inside which an enemy ground unit pauses this work's production line
   *  (the sim's contest radius), or null for a type that opens no line. */
  contest: number | null;
}

/**
 * The parsed sim type in tiles. Radii are stored squared, so they are rooted
 * here, once, at the app's float boundary; the integers authored in
 * `data/structures.json` (4, 10, 10) round-trip exactly. A type with no
 * `buildable` block has no footprint and reads 1x1.
 */
export function worksShapeOf(type: StructureType): WorksShape {
  const root = (sq: number): number => Math.round(Math.sqrt(fx.toNumber(sq)) * 1000) / 1000;
  const aura = type.aura;
  return {
    fw: type.buildable?.fw ?? 1,
    fh: type.buildable?.fh ?? 1,
    area: aura === null ? [] : aura.area.map((a) => ({ radius: root(a.radiusSq) })),
    sensor: aura?.sensor == null ? null : { sight: fx.toNumber(aura.sensor.sight), tunnelRadius: root(aura.sensor.tunnelRadiusSq) },
    contest: type.production == null ? null : root(CONTEST_RADIUS_SQ),
  };
}

export interface WorksPreview {
  pad: PlacementPreview;
  rings: AuraRingView[];
  /** `works.refuse.<code>` for the cursor tooltip, or null when the pad is valid. */
  tooltipKey: string | null;
}

/** `works.refuse.<code>`: every refusal the runtime can return has a line. */
export function refusalKey(r: WorksRefusal | 'no_site_slot' | 'no_builder' | 'no_structure_slot'): string {
  return `works.refuse.${r}`;
}

/** GH-73 (B3): the line for refusal `r` at a placement, naming the ground a seal would wall off when `sealKind` (asked
 *  only for `seals_passage`) gives one: `kindOf` is the runtime's `sealCutKind` for that placement. Never a wave: the
 *  runtime answers null for the enemy's approach, and the line is the plain seal one. */
export function placementRefusalKey(r: WorksRefusal, kindOf: () => SealAnchorKind | null): string {
  if (r !== 'seals_passage') return refusalKey(r);
  const kind = kindOf();
  return kind === null ? refusalKey(r) : `works.refuse.seal.${kind}`;
}

/**
 * The preview for a works type at tile (`tx`, `ty`), its top-left tile. Rings
 * are centred on the footprint. Equal area radii draw once (the workshop's
 * repair and accuracy areas share one circle). The intel centre draws its sight
 * ring dashed and its tunnel ring dotted, both at their authored radius; the
 * renderer sets the dotted one a few screen pixels outside where they coincide.
 */
export function worksPreview(type: WorksShape, tx: number, ty: number, reason: WorksRefusal | null): WorksPreview {
  return {
    pad: { x: tx, y: ty, w: type.fw, h: type.fh, valid: reason === null },
    rings: worksRings(type, tx + type.fw / 2, ty + type.fh / 2),
    tooltipKey: reason === null ? null : refusalKey(reason),
  };
}

/** The rings of a works type centred on (`cx`, `cy`) in tiles: the same set whether the works
 *  is being placed or already stands (hover / selection). Equal area radii draw once. */
export function worksRings(type: WorksShape, cx: number, cy: number): AuraRingView[] {
  const rings: AuraRingView[] = [];
  const seen = new Set<number>();
  for (const a of type.area) {
    if (a.radius <= 0 || seen.has(a.radius)) continue;
    seen.add(a.radius);
    rings.push({ cx, cy, radius: a.radius, style: 'dashed' });
  }
  if (type.sensor !== null) {
    if (type.sensor.sight > 0 && !seen.has(type.sensor.sight)) rings.push({ cx, cy, radius: type.sensor.sight, style: 'dashed' });
    if (type.sensor.tunnelRadius > 0) rings.push({ cx, cy, radius: type.sensor.tunnelRadius, style: 'dotted' });
  }
  // A production work also shows how close an enemy must come to stop its line (treatment B: dashed, no fill). The line
  // measures from the work's exit, a tile or two off the footprint centre; the ring is the footprint's, which is where
  // the player is deciding.
  if (type.contest !== null && type.contest > 0 && !seen.has(type.contest)) rings.push({ cx, cy, radius: type.contest, style: 'dashed' });
  return rings;
}

/** The sight and tunnel rings coincide at the approved 10/10; while an intel centre is being
 *  placed the cursor tooltip names both. Catalogue keys, in the order drawn. */
export function worksLegendKeys(type: WorksShape): string[] {
  const keys: string[] = [];
  if (type.sensor !== null) {
    if (type.sensor.sight > 0) keys.push('dock.works.legend.sight');
    if (type.sensor.tunnelRadius > 0) keys.push('dock.works.legend.tunnel');
  }
  // A production work's ring is the one the legend must name: it is the only dashed ring that is not an aura.
  if (type.contest !== null) keys.push('dock.works.legend.contest');
  return keys;
}

/** What the own-unit card says an aura is doing for this unit right now: the medic chip for a
 *  foot unit healed above the field-regen floor while hurt, the workshop chip for a vehicle
 *  repaired (hit points above the floor while hurt, or a killed component in a repair area). */
export interface AuraChipInput {
  domain: number;
  healRate: number;
  hp: number;
  maxHp: number;
  compAt: number;
  componentKilled: boolean;
}

export function auraChipKey(c: AuraChipInput): 'hud.card.chip.medic' | 'hud.card.chip.workshop' | null {
  const healed = c.healRate > REGEN_FRAC && c.hp < c.maxHp;
  if (c.domain === DOMAIN_FOOT) return healed ? 'hud.card.chip.medic' : null;
  if (c.domain === DOMAIN_VEHICLE) return healed || (c.compAt > 0 && c.componentKilled) ? 'hud.card.chip.workshop' : null;
  return null;
}

/** The works card: what the HUD prints for a selected own works. A complete works has no
 *  card (rings only, §0: no sell), so this is null for one. */
export interface WorksCardModel {
  name: string;
  percent: number;
  /** Whole logistics a cancel gives back now. */
  refund: number;
  /** GH-73 (B2): a run's tiles finished and its length, or null for a footprint work. */
  tiles: { built: number; total: number } | null;
}

/** The works selection is one number: a structure row (>= 0), nothing (-1), or an UNSTAKED site
 *  (no structure row yet), encoded as `-2 - site` so the card can still cancel it. */
export function siteSelection(site: number): number {
  return -2 - site;
}

/** The site row a selection encodes, or -1 when it is a structure row or nothing. */
export function siteOfSelection(selection: number): number {
  return selection <= -2 ? -2 - selection : -1;
}

/** The card for a work at Q16.16 `progress` (of `one`) that cost `logistics`. A run tile (GH-73 B2) passes `run`: the run's
 *  length, its tiles finished and what a cancel of the whole run gives back now (the runtime's `worksAt`); its percent is
 *  the whole run's, the cursor tile's progress counted as a fraction of a tile. */
export function worksCardModel(
  name: string,
  progress: number,
  one: number,
  logistics: number,
  run: { tiles: number; built: number; refund: number } | null = null
): WorksCardModel {
  if (run === null) return { name, percent: Math.min(100, Math.floor((progress * 100) / one)), refund: worksRefund(logistics, progress), tiles: null };
  const done = run.built * one + progress;
  return {
    name,
    percent: Math.min(100, Math.floor((done * 100) / (run.tiles * one))),
    refund: run.refund,
    tiles: { built: run.built, total: run.tiles },
  };
}

/** The card's progress line: "N% built", or for a run "B of N tiles built". */
export function worksCardProgressText(card: WorksCardModel): string {
  return card.tiles === null
    ? t('hud.works.progress', { n: card.percent })
    : t('hud.works.tiles', { built: card.tiles.built, n: card.tiles.total });
}

/** The feed line for a `works` mission event, or null. The type's display name is data and is
 *  escaped before it reaches `t()` (the feed sets innerHTML). */
export function worksEventNotice(e: Extract<MissionEvent, { kind: 'works' }>, name: string): [string, Tone] | null {
  const n = escapeHtml(name);
  switch (e.phase) {
    case 'started':
      return [t('feed.works.started', { name: n }), 'info'];
    case 'complete':
      return [t('feed.works.complete', { name: n }), 'good'];
    case 'destroyed':
      return [t('feed.works.destroyed', { name: n }), 'bad'];
    case 'cancelled':
      return [t('feed.works.cancelled', { name: n }), 'info'];
    case 'refused':
      return [t('feed.works.refused', { name: n, reason: t(refusalKey(e.reason ?? 'no_builder')) }), 'bad'];
  }
}
