#!/usr/bin/env node
// Roaring Lions — content gate: JSON Schema check on all data-driven content.
//
//     pnpm validate:data
//
// Validates:
//   data/units/**    against data/schemas/unit.schema.json
//   data/missions/** against data/schemas/mission.schema.json
//   data/vfx/**      against data/schemas/vfx_emitter.schema.json, except
//                    data/vfx/munitions.json, against vfx_munitions.schema.json (GH-1197)
//   data/maps/**     against data/schemas/map.schema.json, plus grid
//                    dimensions and marker/zone bounds
//   data/tutorial/** against data/schemas/tutorial.schema.json, plus every predicate's
//                    trigger, objective and unit names in tools/validate_tutorial_refs.mjs (GH-2454)
//   data/doctrines/*.json against data/schemas/doctrine.schema.json, plus the
//                    menu and budget rules in tools/validate_doctrine.mjs (picks/ skipped: it is not a base)
//   data/doctrines/picks/** against data/schemas/doctrine_pick.schema.json (GH-1383), plus P1-P10 in
//                    tools/validate_doctrine.mjs and the cost-curve bar in tools/doctrine_balance.py (python3)
//   data/computer/levels.json against data/schemas/computer_levels.schema.json (GH-1389), plus the
//                    order, per-faction placed-force, superset and no-boost rules in tools/validate_computer_levels.mjs
//   data/versus/modes/** against data/schemas/versus_mode.schema.json (GH-976), plus the camp, zone and
//                    anchor rules in tools/validate_versus_modes.mjs
//   data/versus/*    against data/schemas/versus_rules.schema.json, plus the camp,
//                    zone and one-per-matchup-map rules in tools/validate_versus_rules.mjs
//   data/grades/**   against data/schemas/grade.schema.json, plus the palette-key rules (GH-943 L2)
//   data/cosmetics/** against data/schemas/cosmetic.schema.json, plus the
//                    cross-file rules in tools/validate_cosmetics.mjs (GH-1416 C1)
//   data/formations/** against data/schemas/formation.schema.json, plus the
//                    cross-file rules in tools/validate_formations.mjs (GH-859)
//   data/units/** branched upgrade tiers: B1-B7 and the C1 cap in tools/validate_branches.mjs (GH-1384)
//   data/units/** the `repair` block and the `repair` ability, together or neither, in tools/validate_repair.mjs (GH-10 S1)
//   data/challenges/** against data/schemas/challenge.schema.json, and amendments.json against
//                    amendments.schema.json, plus the cross-file rules in tools/validate_challenges.mjs (GH-1395)
//   data/chat/filter.*.json against data/schemas/chat_filter.schema.json, plus the provenance,
//                    licence and tier rules in tools/validate_chat_filters.mjs (GH-1417 S2)
//   data/release-notes/*.json against data/schemas/release_notes.schema.json, plus the filename and
//                    filter rules (no internal words, refs, hashes or ids) in tools/validate_release_notes.mjs (GH-1622)
//   data/release/deploy-steps.json against data/schemas/deploy_steps.schema.json: the pending production deploy steps
//                    the promotion PR lists first (tools/ci/promotion-pr.mjs)
//   tools/fixtures/units/** against the unit schema (synthetic, but must parse)
//   data/structures.json against data/schemas/structure.schema.json, and its
//                    `color`/`wall_tone` keys against the palette
//   data/palette.json structural sanity (32 locked colours)
//   every vfx palette_ref resolves to a real palette key — raw hex is how
//   one contributor quietly breaks the contrast rule for the whole game.

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname, relative, basename, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import AjvModule from 'ajv/dist/2020.js';
import { elevationFailures } from './validate_map_grid.mjs';
import { townGateFailures } from './validate_world.mjs';
import { regionBiomeFailures } from './validate_biome.mjs';
import { briefingFailures } from './validate_briefing.mjs';
import { videoFailures } from './validate_video.mjs';
import { timeLimitFailures } from './validate_time_limit.mjs';
import { authoredForceToGateFailures } from './validate_force_to_gate.mjs';
import { musterZoneFailures, sealedCompoundFailures } from './validate_muster.mjs';
import { entityBudgetFailures } from './validate_entity_budget.mjs';
import { civFireFailures } from './validate_civ_fire.mjs';
import { triggerZoneFailures } from './validate_trigger_zone.mjs';
import { tutorialPredicateRefFailures } from './validate_tutorial_refs.mjs';
import { abductFailures } from './validate_abduct.mjs';
import { popCapFailures } from './validate_pop_cap.mjs';
import { incomeFailures } from './validate_income.mjs';
import { objectiveFailures, razeZoneFailures } from './validate_objectives.mjs';
import { productionFailures } from './validate_production.mjs';
import { doctrineFailures, doctrinePickFailures } from './validate_doctrine.mjs';
import { spawnSync } from 'node:child_process';
import { computerLevelFailures, placedForcesFromSource, PLACED_FORCE_SOURCES } from './validate_computer_levels.mjs';
import { versusRulesFailures } from './validate_versus_rules.mjs';
import { versusModeFailures } from './validate_versus_modes.mjs';
import { formationFailures } from './validate_formations.mjs';
import { cosmeticFailures } from './validate_cosmetics.mjs';
import { waveFromFailures } from './validate_wave_from.mjs';
import { upgradeTierFailures, validateBranches } from './validate_branches.mjs';
import { chatFilterFailures } from './validate_chat_filters.mjs';
import { releaseNotesFailures } from './validate_release_notes.mjs';
import { symlinkProblems } from './ci/release-notes-md.mjs';
import { challengeFailures } from './validate_challenges.mjs';
import { contentManifestFailures } from './content_manifest.mjs';
import { arenaResultsFailures } from './validate_arena_results.mjs';
import { breachStanceFailures, garrisonStanceFailures, garrisonWeaponFailures } from './validate_garrison.mjs';
import { assaultOrderOwnerFailures, officerIdsOf, officerNamedFailures, officerUnitFailures } from './validate_officers.mjs';
import { sortieFailures } from './validate_sortie.mjs';
import { repairFailures } from './validate_repair.mjs';
import { gateFailures } from './validate_gate.mjs';
import { deviceFailures, deviceTypeFailures } from './validate_devices.mjs';
import {
  buildableOwnerFailures,
  fieldWorksAllowanceFailures,
  fieldWorksCarrierReport,
  bladeWorksCarrierReport,
  footholdOnlyFailures,
  mapStructureCeilingFailures,
  structureBudgetFailures,
  fieldWorksKeyFailures,
  productionPlacementFailures,
  productionTypeFailures,
  tunnelSensorFailures,
  worksSymbolFailures,
} from './validate_works.mjs';
import {
  commanderRankFailures,
  narrativeTextFailures,
  narrativeIdFailures,
  objectiveRepeatFailures,
  challengeOverlayFailures,
  englishCatalogueFailures,
  englishUnitFailures,
  englishChallengeFailures,
  englishCommanderFailures,
  englishPlaceFailures,
  commanderOverlayFailures,
  englishRegionTextFailures,
  regionTextOverlayFailures,
  englishStructureFailures,
  overlayFailures,
  placeOverlayFailures,
  structureOverlayFailures,
  unitOverlayFailures,
  removeTriggerFailures,
  triggerLabelFailures,
} from './validate_narrative.mjs';
import { chromeCatalogueFailures, chromeSourceFailures } from './validate_chrome_catalogue.mjs';
import { shippedLocaleIds, stagingOpts } from './locale_staging.mjs';

const Ajv2020 = AjvModule.default ?? AjvModule;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Roles whose entire purpose is carrying infantry. One of these without
 *  hull.transport_slots is a unit that cannot do the job it is named for. */
const CARRIER_ROLES = new Set(['apc', 'ifv']);
// Mirrors FOOT_ROLES in packages/sim/src/sim.ts, which is what `can_embark`
// defaults from. Duplicated because the gate is plain node with no build step and
// cannot import from the sim package; if the sim's list changes, this must too,
// and the `passengers` check below is what would start disagreeing.
const FOOT_ROLES = new Set(['infantry', 'at_team', 'artillery', 'engineer', 'sniper', 'support']);
// Mirrors PROTECTED_ROE in packages/sim/src/structures.ts — the roe_penalty
// threshold at or above which a demolisher will not level a structure on its
// own initiative. Duplicated for the same reason FOOT_ROLES is: this is plain
// node with no build step and cannot import from the sim package.
const PROTECTED_ROE = 20;

// Resolves a whitelist path like "hull.armor.front" or "weapons[2].accuracy"
// against a unit document. Returns false when any segment along the way is
// missing — the schema's propertyNames.pattern only closes which STRINGS are
// legal keys in a patch; it says nothing about whether the unit this patch
// rides on actually has that field, which is what rule (b) below checks.
function unitHasPath(unit, path) {
  let cur = unit;
  for (const part of path.split('.')) {
    if (cur == null) return false;
    const m = part.match(/^([a-zA-Z_]+)\[(\d+)\]$/);
    if (m) {
      const [, key, idxStr] = m;
      cur = cur[key];
      if (!Array.isArray(cur)) return false;
      cur = cur[Number(idxStr)];
    } else {
      cur = cur[part];
    }
  }
  return cur !== undefined;
}

const ajv = new Ajv2020({ allErrors: true, strict: false });

const failures = [];
const warnings = [];

function loadJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    failures.push(`${rel(path)}: unparseable JSON — ${err.message}`);
    return null;
  }
}

function rel(p) {
  return relative(ROOT, p);
}

// `skipDirs` names sub-directories of `dir` to leave out: data/versus/modes/ holds the win-mode files (GH-976),
// a second kind of document under the rules files' directory, with its own schema and its own sweep below.
function jsonFilesIn(dir, skipDirs = []) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile() && entry.name.endsWith('.json')) {
      if (skipDirs.includes(relative(dir, entry.parentPath).split(sep)[0])) continue;
      out.push(join(entry.parentPath, entry.name));
    }
  }
  return out.sort();
}

// `skipFiles` names files directly under `dir` to leave out: data/vfx/munitions.json is the munition-class table
// (GH-1197), not an emitter, and has its own schema and its own validateFile below.
function validateDir(dir, validate, schemaName, skipDirs = [], skipFiles = []) {
  const files = jsonFilesIn(dir, skipDirs).filter((f) => !skipFiles.includes(relative(dir, f)));
  for (const file of files) {
    const doc = loadJson(file);
    if (doc === null) continue;
    if (!validate(doc)) {
      for (const err of validate.errors ?? []) {
        failures.push(`${rel(file)}: ${err.instancePath || '/'} ${err.message} [${schemaName}]`);
      }
    }
  }
  return files.length;
}

function validateFile(file, validate, schemaName) {
  if (!existsSync(file)) {
    failures.push(`${rel(file)}: missing [${schemaName}]`);
    return 0;
  }
  const doc = loadJson(file);
  if (doc !== null && !validate(doc)) {
    for (const err of validate.errors ?? []) {
      failures.push(`${rel(file)}: ${err.instancePath || '/'} ${err.message} [${schemaName}]`);
    }
  }
  return 1;
}

// --- schema validation ------------------------------------------------------
// Shared $defs (unlock) live in common.schema.json; unit and structure refer to it by relative $ref.
ajv.addSchema(JSON.parse(readFileSync(join(ROOT, 'data/schemas/common.schema.json'), 'utf8')));
// GH-1394: the closed overlay operation set, shared by the difficulty postures and (GH-1395) the amendments.
ajv.addSchema(JSON.parse(readFileSync(join(ROOT, 'data/schemas/overlay_ops.schema.json'), 'utf8')));
const schemas = {
  unit: loadJson(join(ROOT, 'data/schemas/unit.schema.json')),
  mission: loadJson(join(ROOT, 'data/schemas/mission.schema.json')),
  vfx: loadJson(join(ROOT, 'data/schemas/vfx_emitter.schema.json')),
  vfxMunitions: loadJson(join(ROOT, 'data/schemas/vfx_munitions.schema.json')),
  map: loadJson(join(ROOT, 'data/schemas/map.schema.json')),
  tutorial: loadJson(join(ROOT, 'data/schemas/tutorial.schema.json')),
  world: loadJson(join(ROOT, 'data/schemas/world.schema.json')),
  countries: loadJson(join(ROOT, 'data/schemas/countries.schema.json')),
  commander: loadJson(join(ROOT, 'data/schemas/commander.schema.json')),
  names: loadJson(join(ROOT, 'data/schemas/names.schema.json')),
  diorama: loadJson(join(ROOT, 'data/schemas/diorama.schema.json')),
  hints: loadJson(join(ROOT, 'data/schemas/first_use_hints.schema.json')),
  // data/structures.json had a schema and nothing that read it until #643
  // (the T-wall's `wall_tone`/`wall_self_lit`), so every field it named
  // was a comment.
  structure: loadJson(join(ROOT, 'data/schemas/structure.schema.json')),
  // GH-7 S4: explosive device types (data/devices.json), placed by a mission's `devices` block.
  device: loadJson(join(ROOT, 'data/schemas/device.schema.json')),
  doctrine: loadJson(join(ROOT, 'data/schemas/doctrine.schema.json')),
  doctrinePick: loadJson(join(ROOT, 'data/schemas/doctrine_pick.schema.json')),
  versus: loadJson(join(ROOT, 'data/schemas/versus_rules.schema.json')),
  versusMode: loadJson(join(ROOT, 'data/schemas/versus_mode.schema.json')),
  formation: loadJson(join(ROOT, 'data/schemas/formation.schema.json')),
  cosmetic: loadJson(join(ROOT, 'data/schemas/cosmetic.schema.json')),
  grade: loadJson(join(ROOT, 'data/schemas/grade.schema.json')),
  coupons: loadJson(join(ROOT, 'data/schemas/coupons.schema.json')),
  avatarPresets: loadJson(join(ROOT, 'data/schemas/avatar_presets.schema.json')),
  minWin: loadJson(join(ROOT, 'data/schemas/min_win_seconds.schema.json')),
  creditBounds: loadJson(join(ROOT, 'data/schemas/credit_bounds.schema.json')),
  difficulty: loadJson(join(ROOT, 'data/schemas/difficulty.schema.json')),
  computerLevels: loadJson(join(ROOT, 'data/schemas/computer_levels.schema.json')),
  amendments: loadJson(join(ROOT, 'data/schemas/amendments.schema.json')),
  challenge: loadJson(join(ROOT, 'data/schemas/challenge.schema.json')),
  arenaResults: loadJson(join(ROOT, 'data/schemas/arena-results.schema.json')),
  arenaPlayers: loadJson(join(ROOT, 'data/schemas/arena-public-players.schema.json')),
  chatFilter: loadJson(join(ROOT, 'data/schemas/chat_filter.schema.json')),
  releaseNotes: loadJson(join(ROOT, 'data/schemas/release_notes.schema.json')),
  deploySteps: loadJson(join(ROOT, 'data/schemas/deploy_steps.schema.json')),
};

let checked = 0;
// GH-1406: a STAGED language (not in LOCALES) may lag the English; its lag is collected here per language and REPORTED at the end, never a failure.
const shippedLocales = shippedLocaleIds(ROOT);
const localeLag = new Map();
const stagingOf = (lang) => stagingOpts(lang, shippedLocales, localeLag);
if (
  schemas.unit && schemas.mission && schemas.vfx && schemas.vfxMunitions && schemas.map && schemas.tutorial &&
  schemas.world && schemas.countries && schemas.commander && schemas.names && schemas.diorama && schemas.hints &&
  schemas.structure && schemas.doctrine && schemas.doctrinePick && schemas.versus && schemas.versusMode && schemas.formation && schemas.cosmetic && schemas.grade && schemas.coupons && schemas.avatarPresets && schemas.minWin && schemas.creditBounds && schemas.difficulty && schemas.computerLevels && schemas.amendments && schemas.challenge && schemas.arenaResults && schemas.arenaPlayers && schemas.chatFilter && schemas.releaseNotes && schemas.deploySteps && schemas.device
) {
  const validators = {
    unit: ajv.compile(schemas.unit),
    mission: ajv.compile(schemas.mission),
    vfx: ajv.compile(schemas.vfx),
    vfxMunitions: ajv.compile(schemas.vfxMunitions),
    map: ajv.compile(schemas.map),
    tutorial: ajv.compile(schemas.tutorial),
    world: ajv.compile(schemas.world),
    countries: ajv.compile(schemas.countries),
    commander: ajv.compile(schemas.commander),
    names: ajv.compile(schemas.names),
    diorama: ajv.compile(schemas.diorama),
    hints: ajv.compile(schemas.hints),
    structure: ajv.compile(schemas.structure),
    doctrine: ajv.compile(schemas.doctrine),
    doctrinePick: ajv.compile(schemas.doctrinePick),
    versus: ajv.compile(schemas.versus),
    versusMode: ajv.compile(schemas.versusMode),
    formation: ajv.compile(schemas.formation),
    cosmetic: ajv.compile(schemas.cosmetic),
    grade: ajv.compile(schemas.grade),
    coupons: ajv.compile(schemas.coupons),
    avatarPresets: ajv.compile(schemas.avatarPresets),
    minWin: ajv.compile(schemas.minWin),
    creditBounds: ajv.compile(schemas.creditBounds),
    difficulty: ajv.compile(schemas.difficulty),
    computerLevels: ajv.compile(schemas.computerLevels),
    amendments: ajv.compile(schemas.amendments),
    challenge: ajv.compile(schemas.challenge),
    arenaResults: ajv.compile(schemas.arenaResults),
    arenaPlayers: ajv.compile(schemas.arenaPlayers),
    chatFilter: ajv.compile(schemas.chatFilter),
    releaseNotes: ajv.compile(schemas.releaseNotes),
    deploySteps: ajv.compile(schemas.deploySteps),
    device: ajv.compile(schemas.device),
  };
  checked += validateDir(join(ROOT, 'data/units'), validators.unit, 'unit.schema');
  checked += validateDir(join(ROOT, 'data/missions'), validators.mission, 'mission.schema');
  checked += validateDir(join(ROOT, 'data/vfx'), validators.vfx, 'vfx_emitter.schema', [], ['munitions.json']);
  checked += validateFile(join(ROOT, 'data/vfx/munitions.json'), validators.vfxMunitions, 'vfx_munitions.schema');
  checked += validateDir(join(ROOT, 'data/maps'), validators.map, 'map.schema');
  checked += validateDir(join(ROOT, 'data/tutorial'), validators.tutorial, 'tutorial.schema');
  // GH-1383: data/doctrines/picks/ holds the doctrine PICKS, a second kind of document under the base files' directory, with
  // its own schema. Walked into the base schema, each pick would read as an extra base doctrine.
  checked += validateDir(join(ROOT, 'data/doctrines'), validators.doctrine, 'doctrine.schema', ['picks']);
  checked += validateDir(join(ROOT, 'data/doctrines/picks'), validators.doctrinePick, 'doctrine_pick.schema');
  checked += validateDir(join(ROOT, 'data/versus'), validators.versus, 'versus_rules.schema', ['modes']);
  checked += validateDir(join(ROOT, 'data/versus/modes'), validators.versusMode, 'versus_mode.schema');
  checked += validateDir(join(ROOT, 'data/formations'), validators.formation, 'formation.schema');
  // GH-1416 C1: the first shelf's cosmetics. The shelf that sold them is gone (GH-2043): the game is sold once.
  checked += validateDir(join(ROOT, 'data/cosmetics'), validators.cosmetic, 'cosmetic.schema');
  // GH-1360 S3a: starting layouts share the schema; their cross-file rules (HUD keys, picker ids) do not apply, they are never registered.
  checked += validateDir(join(ROOT, 'data/layouts'), validators.formation, 'formation.schema');
  checked += validateDir(join(ROOT, 'data/grades'), validators.grade, 'grade.schema');
  // GH-1417 S2: the chat word lists. The pristine upstream copies under data/chat/third_party/ are not JSON and are not walked.
  checked += validateDir(join(ROOT, 'data/chat'), validators.chatFilter, 'chat_filter.schema');
  // GH-1622: the player-facing release notes, next.json and every released v<X.Y.Z>.json.
  checked += validateDir(join(ROOT, 'data/release-notes'), validators.releaseNotes, 'release_notes.schema');
  // The pending production deploy steps the promotion PR lists first (tools/ci/promotion-pr.mjs). Always there; an empty
  // `steps` list is the resting state between promotions.
  checked += validateFile(join(ROOT, 'data/release/deploy-steps.json'), validators.deploySteps, 'deploy_steps.schema');
  checked += validateDir(join(ROOT, 'tools/fixtures/units'), validators.unit, 'unit.schema');
  // data/campaign is a mixed directory: world.json is hand-authored, countries.json
  // is generated geometry, commander.json is hand-authored. Each gets its own schema.
  checked += validateFile(join(ROOT, 'data/campaign/world.json'), validators.world, 'world.schema');
  checked += validateFile(join(ROOT, 'data/campaign/countries.json'), validators.countries, 'countries.schema');
  checked += validateFile(join(ROOT, 'data/campaign/commander.json'), validators.commander, 'commander.schema');
  checked += validateFile(join(ROOT, 'data/campaign/names.json'), validators.names, 'names.schema');
  checked += validateFile(join(ROOT, 'data/front/menu_diorama.json'), validators.diorama, 'diorama.schema');
  checked += validateFile(join(ROOT, 'data/hints/first_use.json'), validators.hints, 'first_use_hints.schema');
  checked += validateFile(join(ROOT, 'data/structures.json'), validators.structure, 'structure.schema');
  checked += validateFile(join(ROOT, 'data/devices.json'), validators.device, 'device.schema');
  checked += validateFile(join(ROOT, 'data/coupons.json'), validators.coupons, 'coupons.schema');
  checked += validateFile(join(ROOT, 'data/avatars/presets.json'), validators.avatarPresets, 'avatar_presets.schema');
  checked += validateFile(join(ROOT, 'data/accounts/min_win_seconds.json'), validators.minWin, 'min_win_seconds.schema');
  checked += validateFile(join(ROOT, 'data/accounts/credit_bounds.json'), validators.creditBounds, 'credit_bounds.schema');
  checked += validateFile(join(ROOT, 'data/difficulty/postures.json'), validators.difficulty, 'difficulty.schema');
  checked += validateFile(join(ROOT, 'data/computer/levels.json'), validators.computerLevels, 'computer_levels.schema');
  // GH-1395: the amendment library, and the per-mission challenge files beside it.
  checked += validateFile(join(ROOT, 'data/challenges/amendments.json'), validators.amendments, 'amendments.schema');
  checked += validateDir(join(ROOT, 'data/challenges'), validators.challenge, 'challenge.schema', [], ['amendments.json']);
  // GH-954 public-arena P2: the publisher's allow-list is always there; results.json exists only once the lead has
  // published (P4), and when it does it must pass its closed schema, its deny scan and its digest (G2, G3, G14).
  checked += validateFile(join(ROOT, 'data/arena/public-players.json'), validators.arenaPlayers, 'arena-public-players.schema');
  const arenaResultsFile = join(ROOT, 'data/arena/results.json');
  if (existsSync(arenaResultsFile)) {
    checked += validateFile(arenaResultsFile, validators.arenaResults, 'arena-results.schema');
    const arenaDoc = loadJson(arenaResultsFile);
    if (arenaDoc !== null) failures.push(...arenaResultsFailures(arenaDoc));
  }
  // The schema cannot see these: a duplicate id makes a coupon unreachable or
  // double-spendable. A hash MAY repeat (one code, several grants: each entry is redeemed
  // once on its own id), but two entries under one hash may not grant the same kind, or the
  // one code would pay twice. The file holds hashes, never a literal code.
  {
    const list = loadJson(join(ROOT, 'data/coupons.json'))?.coupons ?? [];
    const ids = new Set();
    const kinds = new Set();
    for (const c of list) {
      if (ids.has(c.id)) failures.push(`data/coupons.json: duplicate coupon id "${c.id}"`);
      ids.add(c.id);
      for (const kind of ['credits', 'coins']) {
        if (c[kind] === undefined) continue;
        const key = `${c.sha256}/${kind}`;
        if (kinds.has(key)) failures.push(`data/coupons.json: coupon "${c.id}" grants ${kind} under a hash that already grants ${kind}`);
        kinds.add(key);
      }
    }
  }
} else {
  failures.push('schema files missing or unparseable — cannot validate content');
}

// The menu diorama's plate must exist: the scene host (`packages/app/src/ui/
// scene-host.ts`) falls back to it on every path but `live`, and a 404'd
// <img> there is silently removed rather than shown broken -- so a missing
// file fails only a human looking at the menu, never a gate, unless this
// checks it. Same shape as world.json's `art` check above (schema validates
// the JSON's shape; this is the cross-file fact it cannot see). The plate is
// photographed by `pnpm plate:host` (`tools/src/perf/host-plate-capture.ts`).
{
  const dioramaPath = join(ROOT, 'data/front/menu_diorama.json');
  const diorama = loadJson(dioramaPath);
  if (diorama && typeof diorama.plate === 'string') {
    const platePath = join(ROOT, 'assets', diorama.plate);
    if (!existsSync(platePath)) {
      failures.push(`data/front/menu_diorama.json: plate "${diorama.plate}" not found at assets/${diorama.plate}`);
    }
  }
}

// Hoisted above the mission cross-check block below, which needs the symbol ->
// structure-type lookup for the `raze` check. The map-symbol block further
// down (data/structures.json sanity, map row legality) also uses these — do
// not re-declare them there.
const structureCatalogue = loadJson(join(ROOT, 'data/structures.json'));
// GH-7 S4: the explosive device types a mission's `devices` block names (data/devices.json).
const deviceCatalogue = loadJson(join(ROOT, 'data/devices.json'));
const structureSymbols = new Map(
  Object.entries(structureCatalogue?.types ?? {}).map(([id, spec]) => [spec.symbol, id])
);
// The symbols a garrison stance may point at: every catalogue type with a
// slot, read from the catalogue rather than retyped. This was the literal
// '#hawsm' until 2026-10-03 (A3.2 remainder), which silently excluded the
// clinic and the camp and would have rejected the relay hut's `y` on the day
// it was added -- the same drift the symbol check below was refactored to
// prevent.
const garrisonableSymbols = new Set(
  Object.values(structureCatalogue?.types ?? {})
    .filter((spec) => (spec.garrison_slots ?? 0) > 0)
    .map((spec) => spec.symbol)
);

// --- mission cross-checks ----------------------------------------------------
// A mission's map.file must be a real map, and its markers/zones/units must
// resolve — a typo here is a broken mission a contributor ships blind.
{
  const mapsById = new Map();
  for (const file of jsonFilesIn(join(ROOT, 'data/maps'))) {
    const m = loadJson(file);
    if (m?.id) mapsById.set(m.id, m);
  }
  const unitIds = new Set();
  const unitsById = new Map();
  const enemyUnitsById = new Map(); // data/units/enemy/ only (F4 Task 7: no mirrored tech trees)
  for (const file of jsonFilesIn(join(ROOT, 'data/units'))) {
    const u = loadJson(file);
    if (u?.id && rel(file).startsWith('data/units/enemy/')) enemyUnitsById.set(u.id, u);
    if (u?.id) {
      unitIds.add(u.id);
      unitsById.set(u.id, u);
    }
    // G4: indirect fire on a unit that can garrison must hold fire inside.
    if (u) failures.push(...garrisonWeaponFailures(u, rel(file)));
    // GH-57 S1: fixed-wing flight and sortie blocks, which the schema cannot hold to the rest of the file.
    if (u) failures.push(...sortieFailures(u, rel(file)));
    // GH-10 S1: the `repair` block and the `repair` ability come together, or not at all.
    if (u) failures.push(...repairFailures(u, rel(file)));
    // A carrier that cannot carry is a contradiction the schema cannot see.
    // The sim, the input layer and the unit plate all support transport, so a
    // vehicle whose whole role is carrying infantry but which declares no
    // slots leaves the player pressing `g` at a unit that silently refuses.
    if (u && CARRIER_ROLES.has(u.role) && !(u.hull?.transport_slots > 0)) {
      failures.push(
        `${rel(file)}: role "${u.role}" carries infantry but declares no ` +
          `hull.transport_slots — the player cannot load anyone into it`
      );
    }
    // Per-unit unlock checks: bought flag and price faction restriction.
    if (u && 'bought' in (u.unlock ?? {})) {
      failures.push(
        `${rel(file)}: unlock.bought is resolved from the brigade account and cannot be authored`
      );
    }
    if (u && u.unlock?.price !== undefined && u.faction !== 'kdf') {
      failures.push(
        `${rel(file)}: unlock.price is only valid on faction 'kdf' units`
      );
    }
    // Per-unit upgrades checks (step 3, spec 2026-09-15 §4.3): faction gate,
    // patch paths must resolve on the unit they ride on, and tiers must be
    // monotone. The schema's propertyNames.pattern already closes which
    // paths are legal STRINGS; these three cannot be expressed there.
    if (u && u.upgrades) {
      if (u.faction !== 'kdf') {
        failures.push(
          `${rel(file)}: upgrades are only valid on faction 'kdf' units`
        );
      }
      failures.push(...upgradeTierFailures(rel(file), u, unitHasPath));
    }
  }
  // GH-7 S4: the device catalogue's own rules: the id is the key, the munition class exists, and every defuse carrier
  // stops short of every type's trigger radius (tools/validate_devices.mjs, rule T3: GH-7 S3's note 1).
  if (deviceCatalogue) {
    const munitionClasses = new Set(Object.keys(loadJson(join(ROOT, 'data/vfx/munitions.json'))?.classes ?? {}));
    failures.push(...deviceTypeFailures(deviceCatalogue, unitsById.values(), munitionClasses, 'data/devices.json'));
  }
  for (const file of jsonFilesIn(join(ROOT, 'data/missions'))) {
    const mi = loadJson(file);
    if (!mi) continue;
    // GH-1360 S3b: every shipped mission says how its starting force stands (D1), and an assembly says which way
    // it faces (D2). The schema leaves both optional so the sim's fixtures keep today's spread byte for byte.
    if (mi.start_layout === undefined) {
      failures.push(`${rel(file)}: no start_layout -- a shipped mission declares "assembly" or "authored" (GH-1360)`);
    } else if (mi.start_layout === 'assembly' && mi.start_front === undefined) {
      failures.push(`${rel(file)}: start_layout "assembly" with no start_front -- an assembly faces an authored front (GH-1360 D2)`);
    }
    const map = mapsById.get(mi.map?.file);
    if (!map) {
      failures.push(`${rel(file)}: map.file "${mi.map?.file}" is not a map in data/maps`);
      continue;
    }
    const markerNames = new Set(Object.keys(map.markers ?? {}));
    const zoneNames = new Set(Object.keys(map.zones ?? {}));
    const tunnelsById = new Map((map.tunnels ?? []).map((t) => [t.id, t]));
    const hasAbility = (unitId, ability) =>
      (unitsById.get(unitId)?.abilities ?? []).includes(ability);

    // Side-aware placement lists. The walkPlacements sweep further down sees
    // every placement but not whose it is; the tunnel checks need to know who
    // fields what -- burial is enemy/civilian-only, and whether anything can
    // ever dig or charge a route decides whether buried bodies can enter play.
    const flatten = (list, out) => {
      for (const p of list ?? []) {
        out.push(p);
        flatten(p.passengers, out);
      }
    };
    const enemyPlacements = [];
    const playerPlacements = [];
    const civPlacements = [];
    flatten(mi.enemy?.garrison, enemyPlacements);
    for (const w of mi.enemy?.waves ?? []) flatten(w.units, enemyPlacements);
    flatten(mi.starting_force, playerPlacements);
    for (const t of mi.triggers ?? []) {
      if (t.do?.kind === 'spawn') flatten(t.do.units, enemyPlacements);
      if (t.do?.kind === 'reinforce') flatten(t.do.units, playerPlacements);
    }
    flatten(mi.civilians?.groups, civPlacements);

    // Digger assignment HAS a declarative form: a placement's `digs` names the
    // route it excavates, and spawnPlacement's assignDigger call on it is the
    // only production path to a dig. The rules here keep the key honest --
    // a fifth, digs on an in_tunnel placement, lives with the other burial
    // exclusivity checks below -- and each one is an error the runtime would
    // swallow silently: assignDigger is unit-blind, replaces without
    // complaint, and a finished route just skips stepDigging, so every one
    // of these ships as a mission that quietly never starts.
    const allPlacements = [...enemyPlacements, ...playerPlacements, ...civPlacements];
    const digsByRoute = new Map(); // route id -> the placements that dig it
    for (const p of allPlacements) {
      if (p.digs === undefined) continue;
      const list = digsByRoute.get(p.digs) ?? [];
      list.push(p);
      digsByRoute.set(p.digs, list);
      const route = tunnelsById.get(p.digs);
      if (!route) {
        failures.push(
          `${rel(file)}: placement "${p.unit}" declares digs "${p.digs}", ` +
            `which map "${mi.map.file}" does not declare`
        );
      } else if (route.pre_dug === true) {
        failures.push(
          `${rel(file)}: "${p.unit}" digs "${p.digs}", but that route is pre_dug — ` +
            `there is nothing left to excavate, so the assignment does nothing`
        );
      }
      if (!hasAbility(p.unit, 'dig_tunnel')) {
        failures.push(
          `${rel(file)}: "${p.unit}" declares digs "${p.digs}" without the dig_tunnel ` +
            `ability — assignDigger is unit-blind at runtime, so the ability list is ` +
            `the only place "digger" means anything`
        );
      }
      if (p.count !== 1) {
        failures.push(
          `${rel(file)}: "${p.unit}" digs "${p.digs}" with count ${p.count} — one digger ` +
            `works one route, and every body past the first silently displaces the ` +
            `previous assignment`
        );
      }
    }
    for (const [routeId, list] of digsByRoute) {
      if (list.length > 1) {
        failures.push(
          `${rel(file)}: route "${routeId}" is dug by ${list.length} placements ` +
            `(${list.map((p) => `"${p.unit}"`).join(', ')}) — one digger works one route, ` +
            `and the runtime keeps only the last assignment`
        );
      }
    }


    // Can the player ever field a unit that works a tunnel charge? Fielded
    // units are visible; a mission with an economy (resources + player_start)
    // can also BUILD -- the production bar offers every kdf unit, gated only
    // by campaign unlock state the validator cannot see, so an economy counts
    // as capability rather than false-failing missions a veteran can win.
    let chargeCapable = playerPlacements.some((p) => hasAbility(p.unit, 'tunnel_charge'));
    if (!chargeCapable && mi.resources && mi.map?.player_start) {
      chargeCapable = [...unitsById.values()].some(
        (u) => u.faction === 'kdf' && (u.abilities ?? []).includes('tunnel_charge')
      );
    }

    // Player-side burial is refused outright. starting_force's inline schema
    // already rejects the key; reinforce triggers use the shared placement
    // $def, so this is the check that closes the other player-side spawn path.
    // A buried player unit can never be ordered or surface, and its living
    // body holds off the wipe-loss check -- an unlosable, unplayable state.
    for (const p of playerPlacements) {
      if (p.in_tunnel !== undefined) {
        failures.push(
          `${rel(file)}: "${p.unit}" is player-side and declares in_tunnel "${p.in_tunnel}" — ` +
            `a buried player unit can never be ordered or surface, and its living body ` +
            `blocks the wipe-loss check`
        );
      }
    }

    // A buried enemy is alive, untargetable, and reachable only by collapsing
    // its route. destroy_all counts it; eliminate_hvt counts it when it carries
    // the objective's tag. Neither objective type can fail, so if the player
    // can never field a charge the mission is unwinnable and unlosable at once
    // -- the same checkEnd trap the raze deadline exists to close, except these
    // types have no deadline mechanism, so the lever has to be authoring-time.
    const buriedEnemy = enemyPlacements.filter((p) => p.in_tunnel !== undefined);
    if (buriedEnemy.length > 0 && !chargeCapable) {
      for (const o of mi.objectives ?? []) {
        if (!o.primary) continue;
        if (o.type === 'destroy_all') {
          failures.push(
            `${rel(file)}: destroy_all "${o.id}" is primary, the enemy fields ` +
              `${buriedEnemy.length} in_tunnel placement(s), and no player unit can work a ` +
              `tunnel charge — buried units count as alive and only a collapse reaches them, ` +
              `so the mission would be unwinnable and unlosable at once`
          );
        }
        if (o.type === 'eliminate_hvt' && buriedEnemy.some((p) => p.tag === o.target)) {
          failures.push(
            `${rel(file)}: eliminate_hvt "${o.id}" targets tag "${o.target}" on an in_tunnel ` +
              `placement, and no player unit can work a tunnel charge — the HVT is alive ` +
              `underground and only a collapse reaches it, so the mission would be ` +
              `unwinnable and unlosable at once`
          );
        }
      }
    }
    const wantMarker = (name, where) => {
      if (name && !markerNames.has(name)) failures.push(`${rel(file)}: ${where} references unknown marker "${name}"`);
    };
    const wantUnit = (name, where) => {
      if (name && !unitIds.has(name)) failures.push(`${rel(file)}: ${where} references unknown unit "${name}"`);
    };
    for (const p of mi.starting_force ?? []) {
      wantUnit(p.unit, 'starting_force');
      // The schema's own if/then already refuses this shape, but the message there is a
      // bare "must have required property" -- this one says WHY: gate_only means nothing
      // without a gate to be closed on, and upgrades_to is the only thing that names one.
      if (p.gate_only === true && p.upgrades_to === undefined) {
        failures.push(
          `${rel(file)}: ${p.unit} sets gate_only with no upgrades_to -- gate_only only ` +
            `makes sense on a placement resolveUpgrades can drop, which requires upgrades_to`
        );
      }
      if (p.upgrades_to !== undefined) {
        if (p.from_ledger === true) {
          failures.push(
            `${rel(file)}: ${p.unit} upgrades_to ${p.upgrades_to} on a from_ledger placement -- ` +
              `a survivor cannot change type`
          );
        }
        // F7(a): a placement upgrading to its own base type is not an upgrade at
        // all -- almost certainly a copy-paste of the wrong id.
        if (p.upgrades_to === p.unit) {
          failures.push(
            `${rel(file)}: ${p.unit} upgrades_to ${p.upgrades_to}, its own base type -- ` +
              `an upgrade must name a different unit`
          );
        }
        const target = unitsById.get(p.upgrades_to);
        if (!target || target.faction !== 'kdf') {
          failures.push(
            `${rel(file)}: ${p.unit} upgrades_to ${p.upgrades_to}, which is not a KDF unit id`
          );
        } else if (target.unlock === undefined) {
          failures.push(
            `${rel(file)}: ${p.unit} upgrades_to ${p.upgrades_to}, which has no unlock -- ` +
              `an upgrade with no gate is a free unit`
          );
        } else if (Object.keys(target.unlock).length === 0) {
          // F7(b): `unlock: {}` is schema-legal (every gate field is optional) and
          // `unlockReason` treats an absent field as already cleared, so an empty
          // object is always open -- the same free-unit problem as no `unlock` key
          // at all, just spelled differently.
          failures.push(
            `${rel(file)}: ${p.unit} upgrades_to ${p.upgrades_to}, whose unlock is an empty ` +
              `object -- schema-legal and always open, the same free-unit problem as no unlock at all`
          );
        } else {
          // F7(c): a foot base becoming a wheeled target is the one domain change
          // `mobility.wheeled` can name -- resolved with the SAME default the sim
          // applies (sim.ts's `json.mobility.wheeled ?? !FOOT_ROLES.has(role)`),
          // reusing the `FOOT_ROLES` mirror already declared above (the can_embark
          // check's own) rather than a second hand-copy of the same set.
          const base = unitsById.get(p.unit);
          const wheeledOf = (u) => u.mobility?.wheeled ?? !FOOT_ROLES.has(u.role ?? '');
          if (base && !wheeledOf(base) && wheeledOf(target)) {
            failures.push(
              `${rel(file)}: ${p.unit} upgrades_to ${p.upgrades_to}, a foot base becoming a ` +
                `wheeled target -- an upgrade must never cross that domain`
            );
          }
        }
      }
    }
    for (const p of mi.enemy?.garrison ?? []) {
      wantUnit(p.unit, 'garrison');
      wantMarker(p.marker, 'garrison');
      // A garrison stance must point at an actual building on this map --
      // either baked into the map's own rows, or raised by this mission's own
      // `structures[]`. MissionRuntime.raiseMissionStructures runs before any
      // garrison spawns (mission.ts start()), so the runtime already treats a
      // mission-placed structure exactly like a map one; until this fix (2026-
      // 09-07, Qarn Hadid II's revetment) only the static rows were checked
      // here, so garrisoning a mission-placed building failed this gate even
      // though the mission plays correctly.
      if (p.stance?.kind === 'garrison') {
        const b = p.stance.building;
        let sym = b && map.rows?.[Math.floor(b[1])]?.[Math.floor(b[0])];
        if ((!sym || !garrisonableSymbols.has(sym)) && b) {
          const [bx, by] = b;
          const placed = (mi.structures ?? []).find((s) => {
            if (!s?.type || !Array.isArray(s.at)) return false;
            const [px, py] = s.at;
            const [pw, ph] = s.size ?? [1, 1];
            return bx >= px && bx < px + pw && by >= py && by < py + ph;
          });
          const placedSym = placed && structureCatalogue.types[placed.type]?.symbol;
          if (placedSym) sym = placedSym;
        }
        if (!sym || !garrisonableSymbols.has(sym)) {
          failures.push(
            `${rel(file)}: ${p.unit} garrison stance points at (${b?.join(',')}) which is not a building`
          );
        }
      }
    }
    for (const w of mi.enemy?.waves ?? []) {
      wantMarker(w.to, 'wave');
      for (const u of w.units ?? []) {
        wantUnit(u.unit, 'wave');
      }
    }
    // GH-2277: `from` is a spawn marker; a tunnel id is refused by name (tools/validate_wave_from.mjs).
    failures.push(...waveFromFailures(mi.enemy?.waves, markerNames, new Set(tunnelsById.keys()), rel(file)));
    for (const t of mi.triggers ?? []) {
      wantMarker(t.do?.to, 'trigger');
      if (t.on?.zone && !zoneNames.has(t.on.zone)) {
        failures.push(`${rel(file)}: trigger references unknown zone "${t.on.zone}"`);
      }
      for (const u of t.do?.units ?? []) wantUnit(u.unit, 'trigger spawn');
    }
    for (const o of mi.objectives ?? []) {
      failures.push(...objectiveFailures(o, mi, map, rel(file)));
      if ((o.type === 'capture' || o.type === 'hold_for') && o.target) {
        if (!zoneNames.has(o.target)) {
          failures.push(`${rel(file)}: objective "${o.id}" references unknown zone "${o.target}"`);
        } else {
          // ...and that at least one tile of it can hold a living unit
          // (2026-09-07, Khan Rafid design G9). Both types complete on
          // `livingIn(zone, side) > 0`, so a zone drawn tightly round a walled
          // compound -- every tile a building or a `^` ridge -- is unreachable
          // by anyone, which makes the objective unwinnable AND, since neither
          // type can fail, unlosable: `checkEnd` never reaches an end
          // condition. Exactly the trap the raze check above exists to stop,
          // in the other direction, and found by an author nearly shipping a
          // `store` zone drawn round a warehouse.
          //
          // `b` and `d` are passable here on purpose: they are open ground on
          // foot and only a wall to wheels and tracks, so a zone of boulders
          // is takeable by infantry and is not this defect.
          const rect = map.zones?.[o.target];
          if (rect) {
            const [zx, zy, zw, zh] = rect;
            let passable = 0;
            for (let y = zy; y < zy + zh; y++) {
              for (let x = zx; x < zx + zw; x++) {
                const sym = map.rows?.[y]?.[x];
                if (sym === undefined) continue;
                if (sym === '^' || structureSymbols.has(sym)) continue;
                passable += 1;
              }
            }
            // Mission-placed bodies stand on ground the rows still call open
            // -- `raiseMissionStructures` again -- so a zone whose only open
            // tiles are covered by a placed wall or fence is the same defect.
            for (const placed of mi.structures ?? []) {
              if (!placed?.type || !Array.isArray(placed.at)) continue;
              const [px, py] = placed.at;
              const [pw, ph] = placed.size ?? [1, 1];
              for (let y = Math.max(py, zy); y < Math.min(py + ph, zy + zh); y++) {
                for (let x = Math.max(px, zx); x < Math.min(px + pw, zx + zw); x++) {
                  const sym = map.rows?.[y]?.[x];
                  if (sym !== undefined && sym !== '^' && !structureSymbols.has(sym)) passable -= 1;
                }
              }
            }
            if (passable <= 0) {
              failures.push(
                `${rel(file)}: ${o.type} "${o.id}" zone "${o.target}" has no tile a unit can stand on ` +
                  `-- every tile is a building, a "^" ridge or a mission-placed structure. ` +
                  `Both types complete on a living unit inside the zone and neither can fail, so this ` +
                  `objective is unwinnable and unlosable at once.`
              );
            }
          }
        }
      }
      // stepDemolition (sim.ts:2914-2919) consults `roePenalty` and `lowProfile` only
      // when a demolisher is picking a target on its own initiative -- `per_tile`
      // appears nowhere in sim.ts. The two are independent booleans in
      // structure.schema.json and only coincide today because `wall` happens to be
      // both, so each is checked here separately rather than merged into one test.
      // `per_tile` is checked too, but for an unrelated reason: it is not a refusal
      // at all, just a click-count trap (every tile is its own structure).
      if (o.type === 'raze') {
        // A primary raze with no deadline is a softlock generator. The only way a
        // player levels an unoccupied building is the `demolish` order, so losing
        // every unit with the ability makes the objective permanently impossible --
        // and with no way to fail it, `checkEnd` reaches no end condition and the
        // mission is unwinnable and unlosable at once. `seconds` gives the runtime
        // something to fail on. A secondary needs none: one that quietly never
        // completes costs the player nothing.
        if (o.primary && o.seconds === undefined) {
          failures.push(
            `${rel(file)}: raze "${o.id}" is primary but declares no "seconds" deadline. ` +
              `Losing every demolisher would make it impossible with no way to fail it, ` +
              `leaving the mission unwinnable and unlosable at once.`
          );
        }
        failures.push(...razeZoneFailures(o, mi, map, structureCatalogue, structureSymbols, PROTECTED_ROE, rel(file)));
      }
      if (o.type === 'collapse') {
        // A primary collapse needs a deadline for the same reason a primary
        // raze does (see above): the only way a route comes down is a charge
        // worked by a unit with the ability, so losing every such unit makes
        // it permanently impossible -- and with no way to fail it, checkEnd
        // reaches no end condition and the mission is unwinnable and
        // unlosable at once.
        if (o.primary && o.seconds === undefined) {
          failures.push(
            `${rel(file)}: collapse "${o.id}" is primary but declares no "seconds" deadline. ` +
              `Losing every unit that can work a tunnel charge would make it impossible ` +
              `with no way to fail it, leaving the mission unwinnable and unlosable at once.`
          );
        }
        const rect = map.zones?.[o.target];
        if (!rect) {
          failures.push(
            `${rel(file)}: collapse "${o.id}" names zone "${o.target}", which map "${mi.map.file}" does not declare`
          );
        } else {
          const [zx, zy, zw, zh] = rect;
          // Membership is by MOUTH, matching the runtime: a route that merely
          // passes under the zone belongs to someone else's mission.
          const inZone = (map.tunnels ?? []).filter(
            (t) => t.mouth[0] >= zx && t.mouth[0] < zx + zw && t.mouth[1] >= zy && t.mouth[1] < zy + zh
          );
          if (inZone.length === 0) {
            failures.push(
              `${rel(file)}: collapse "${o.id}" zone "${o.target}" contains no tunnel mouths, ` +
                `so it can never complete. The runtime's targets.length guard keeps an empty ` +
                `set from instant-winning, so this would sit active until its deadline fails it.`
            );
          }
        }
      }
    }
    for (const p of mi.civilians?.groups ?? []) {
      wantUnit(p.unit, 'civilians');
      wantMarker(p.marker, 'civilians');
    }
    wantMarker(mi.civilians?.refuge, 'civilians.refuge');
    for (const z of mi.roe?.flagged_zones ?? []) {
      if (!zoneNames.has(z)) failures.push(`${rel(file)}: roe.flagged_zones references unknown zone "${z}"`);
    }

    // Mounted delivery. JSON Schema cannot do any of this: capacity needs the
    // carrier's transport_slots from unit data, and whether a passenger can ride
    // needs its role. Left to runtime these throw mid-mission, which means the
    // failure surfaces in a playtest rather than in CI.
    const declaredGroups = new Set();
    const declaredTags = new Set();
    const walkPlacements = (node, visit) => {
      if (Array.isArray(node)) {
        for (const v of node) walkPlacements(v, visit);
      } else if (node && typeof node === 'object') {
        if (typeof node.unit === 'string') visit(node);
        for (const v of Object.values(node)) walkPlacements(v, visit);
      }
    };
    walkPlacements(mi, (pl) => {
      if (pl.group) declaredGroups.add(pl.group);
      if (pl.tag) declaredTags.add(pl.tag);
      if (pl.in_tunnel !== undefined) {
        const route = tunnelsById.get(pl.in_tunnel);
        if (!route) {
          failures.push(
            `${rel(file)}: placement "${pl.unit}" declares in_tunnel "${pl.in_tunnel}", ` +
              `which map "${mi.map.file}" does not declare`
          );
        }
        // A unit cannot be underground and in a building at once. The runtime
        // does not throw: the command filter silently swallows the garrison
        // walk-in, so the authored intent evaporates without a trace.
        if (pl.stance?.kind === 'garrison') {
          failures.push(
            `${rel(file)}: "${pl.unit}" declares in_tunnel "${pl.in_tunnel}" AND a garrison ` +
              `stance — a unit cannot be underground and garrisoned at once, and the runtime ` +
              `silently drops the stance`
          );
        }
        // A tag on a buried body is intent the runtime must ignore: pre-marked
        // recon carry-over would identify a unit through three metres of earth,
        // and locate/eliminate_hvt would act on a unit nobody can see or reach.
        if (pl.tag !== undefined) {
          failures.push(
            `${rel(file)}: "${pl.unit}" declares in_tunnel "${pl.in_tunnel}" AND tag ` +
              `"${pl.tag}" — a tag on a buried unit is either silently ignored (recon ` +
              `pre-marking) or acts through the earth (locate/eliminate_hvt)`
          );
        }
        // Mirrors the runtime's load-time throw, so it fails in CI instead.
        if (pl.passengers) {
          failures.push(
            `${rel(file)}: "${pl.unit}" declares in_tunnel "${pl.in_tunnel}" AND passengers — ` +
              `a placement is either in_tunnel or loaded, never both`
          );
        }
        // Both roles at once. The runtime honours both keys without complaint
        // -- putInTunnel buries the body, assignDigger makes it the digger --
        // and stepDigging never asks where the digger is standing, so a unit
        // would work a surface dig site from underground, possibly on a route
        // other than the one entombing it.
        if (pl.digs !== undefined) {
          failures.push(
            `${rel(file)}: "${pl.unit}" declares digs "${pl.digs}" AND in_tunnel ` +
              `"${pl.in_tunnel}" — the runtime would bury the body and make it a digger ` +
              `at once, working the dig from below ground; a placement is either the ` +
              `digger or the buried garrison, never both`
          );
        }
        // Authored routes start undug with the vent shut, and a placement's
        // `digs` is the only production path to a dig. So the named route
        // must be openable from this mission's own data: authored pre_dug,
        // or dug by a `digs` placement in this same file. Anything else --
        // most often a mistyped route id -- is a garrison that sits
        // underground forever: findable (mark_tunnel) and collapsible (a
        // charge needs the route identified, not dug), but never surfacing
        // and never fighting. If entombed collapse-fodder is ever wanted on
        // purpose, it should cost an explicit schema key, not survive as an
        // accident of validator coarseness.
        if (route && route.pre_dug !== true && !digsByRoute.has(pl.in_tunnel)) {
          failures.push(
            `${rel(file)}: "${pl.unit}" is in_tunnel "${pl.in_tunnel}", but that route is ` +
              `not pre_dug and no placement digs it, so its vent can never open and the ` +
              `garrison can never surface or fight — author the route pre_dug, or give ` +
              `this mission a digs placement naming it`
          );
        }
      }
      if (!pl.passengers) return;
      const carrier = unitsById.get(pl.unit);
      const slots = carrier?.hull?.transport_slots ?? 0;
      let seats = 0;
      for (const q of pl.passengers) {
        seats += q.count ?? 1;
        if (q.passengers) {
          failures.push(
            `${rel(file)}: "${q.unit}" is a passenger and cannot carry passengers itself`
          );
        }
        // Aboard and underground at once: spawnPlacement would bury the body,
        // then embarkAtSpawn would seat it — two containers, one unit.
        if (q.in_tunnel !== undefined) {
          failures.push(
            `${rel(file)}: "${q.unit}" is a passenger and cannot also start in_tunnel ` +
              `"${q.in_tunnel}" — aboard and underground at once`
          );
        }
        const pu = unitsById.get(q.unit);
        if (!pu) continue; // the unknown-unit check above already reports this
        const canEmbark = pu.hull?.can_embark ?? FOOT_ROLES.has(pu.role ?? '');
        if (!canEmbark) {
          failures.push(
            `${rel(file)}: "${q.unit}" (role "${pu.role}") cannot ride in "${pl.unit}" — ` +
              `only dismounted elements embark`
          );
        }
      }
      if (slots === 0) {
        failures.push(
          `${rel(file)}: "${pl.unit}" is given passengers but declares no ` +
            `hull.transport_slots`
        );
      } else if (seats > slots) {
        failures.push(
          `${rel(file)}: "${pl.unit}" carries ${seats} passenger(s) into ${slots} seat(s) — ` +
            `each carrier in a count>1 placement gets the whole load, not a share`
        );
      }
    });
    // A mission that declares it consumes intel but tags nothing is a no-op: the
    // requirement reads a list that can never match anything it spawns. Invisible in
    // play, which is the whole failure the carry-over spine exists to remove.
    const consumesIntel = (mi.ledger?.requires ?? []).includes('intel.marked_positions');
    const producesIntel = (mi.ledger?.produces ?? []).includes('intel.marked_positions');
    if ((consumesIntel || producesIntel) && declaredTags.size === 0) {
      failures.push(
        `${rel(file)}: declares intel.marked_positions in its ledger contract but no ` +
          `placement carries a "tag" — nothing can be marked or matched`
      );
    }
    // The grade is written only where the contract asks for it (`checkEnd`'s produce
    // loop), so a campaign mission that omits the key is ungraded forever and the
    // board's stars read 0 with every test green -- exactly how this shipped. The rule
    // keys off the contract rather than a name list: the tutorial produces nothing at
    // all and is exempt by its own `produces: []`, and any future mission that joins
    // the campaign chain has to grade the moment it carries anything forward.
    const produces = mi.ledger?.produces ?? [];
    if (produces.length > 0 && !produces.includes('campaign.mission_results')) {
      failures.push(
        `${rel(file)}: carries ledger keys forward but does not produce ` +
          `campaign.mission_results — the mission would never be graded`
      );
    }

    for (const t of mi.triggers ?? []) {
      const kind = t.do?.kind;
      const name = t.id ?? '(unnamed)';
      // GH-912: a `group_in_zone` condition watches a group, and one no placement declares
      // never exists at runtime, so the trigger could never fire. (Its zone is checked with
      // every other trigger zone, above.)
      // GH-1438 E7: `group_fired` the same: a group nobody declares never fires, so its cue never plays.
      if ((t.on?.kind === 'group_in_zone' || t.on?.kind === 'group_fired') && !declaredGroups.has(t.on.group)) {
        failures.push(
          `${rel(file)}: ${t.on.kind} trigger "${name}" watches group "${t.on.group}", which no placement declares`
        );
      }
      // GH-298 (officers S2, design rule 6): a `tag_killed` watching a tag no placement declares waits on an empty tag
      // for ever, so the enemy leader's fall never plays.
      if (t.on?.kind === 'tag_killed' && !declaredTags.has(t.on.tag)) {
        failures.push(`${rel(file)}: tag_killed trigger "${name}" watches tag "${t.on.tag}", which no placement declares`);
      }
      // The trigger reads the tag as it stands when evaluated, so a tag carried by a placement there at the start AND by
      // one that arrives later (a wave, a `spawn`, a `reinforce`) fires once the first batch is dead, before the later
      // one exists; and a tag spanning sides mixes a leader with someone else's men. Both are authoring mistakes: refuse.
      if (t.on?.kind === 'tag_killed' && declaredTags.has(t.on.tag)) {
        const use = tagKilledUse(mi, t.on.tag);
        if (use.times.size > 1) {
          failures.push(`${rel(file)}: tag_killed trigger "${name}" watches tag "${t.on.tag}", carried both by placements present at the start and by ones that arrive later -- it would fire before the later ones exist`);
        }
        if (use.sides.size > 1) {
          failures.push(`${rel(file)}: tag_killed trigger "${name}" watches tag "${t.on.tag}", carried on more than one side (${[...use.sides].sort().join(', ')})`);
        }
      }
      // A commit or withdraw_to with no destination is a silent no-op: the
      // runtime only queues the order when `to` is present, so the trigger
      // fires, latches, and moves nobody. Verified in play — the breach's
      // infiltrators sat at their tunnels all mission. Fail here, by name.
      if ((kind === 'commit' || kind === 'withdraw_to' || kind === 'abduct') && !t.do.to) {
        failures.push(
          `${rel(file)}: ${kind} trigger "${name}" has no "to" — it would fire and move nobody`
        );
      }
      // Same silent-no-op family: these three act on a group, and a group no
      // placement declares filters to an empty id list at runtime.
      // GH-1438 E8: an abduct's captives, escort side, `to`-in-zone, start gap and reachability are tools/validate_abduct.mjs
      // (called below, once per mission).
      if (kind !== 'commit' && kind !== 'withdraw_to' && kind !== 'dismount' && kind !== 'abduct') continue;
      if (!t.do.group) {
        failures.push(`${rel(file)}: a ${kind} trigger needs "group"`);
      } else if (!declaredGroups.has(t.do.group)) {
        failures.push(
          `${rel(file)}: ${kind} trigger "${name}" names group "${t.do.group}", which no placement declares`
        );
      }
    }

    // The narrative layer (2026-09-03 spec): `remove` trigger guards and the
    // story voice's 240-character ceiling. Pure functions in
    // validate_narrative.mjs, so they have their own direct fixture tests.
    failures.push(...removeTriggerFailures(mi, rel(file)));
    failures.push(...narrativeTextFailures(mi, rel(file)));
    // GH-2075: no objective says the same phrase twice (three shipped with their timer doubled).
    failures.push(...objectiveRepeatFailures(mi, rel(file)));
    // Shell upgrade Phase 0, Task 1: no developer id reaches the battlefield.
    // Every trigger a player can see fire (i.e. not `remove`) must carry a
    // human label. T1-a: `(mission, file)`, matching removeTriggerFailures/
    // narrativeTextFailures above -- this call had the two reversed.
    failures.push(...triggerLabelFailures(mi, rel(file)));
    // GH-2455: a labelled or speaking trigger has an id, and objective and trigger ids are unique, or the locale
    // catalogue (keyed by id) silently drops or merges the line.
    failures.push(...narrativeIdFailures(mi, rel(file)));
    // #540: the time limit, twice the target and clear of every primary deadline.
    failures.push(...timeLimitFailures(mi, rel(file)));
    // GH-1438 E10: at most 160 authored entities, so the sim's 256 lifetime slots keep 96 for runtime spawns.
    failures.push(...entityBudgetFailures(mi, rel(file)));
    // GH-1438 E6: `fires_on_civilians` on an enemy placement only.
    failures.push(...civFireFailures(mi, rel(file)));
    // GH-1438 E5: `do.zone` only where the runtime reads it, and only naming a zone the map has.
    failures.push(...triggerZoneFailures(mi, map, rel(file)));
    // GH-1438 E8: an abduct's captives are civilians, its escort is an enemy group, its `to` is inside its zone and
    // reachable, and its captives start inside the release; a route across an evacuation zone is a warning.
    {
      const report = abductFailures(mi, map, new Set(structureSymbols.keys()), rel(file));
      failures.push(...report.failures);
      warnings.push(...report.warnings);
    }
    // F3 (GH-183): the population cap is off in the campaign (lead, G3 Q4).
    failures.push(...popCapFailures(mi, rel(file)));
    // F2 (GH-183): income zones and the convoy entry resolve against this mission's map.
    failures.push(...incomeFailures(mi, map, rel(file)));
    // F4 (GH-183): the enemy camp, its menu and the per-side production bound.
    failures.push(...productionFailures(mi, map, structureCatalogue, enemyUnitsById, rel(file)));
    // B2: a garrison stance on a unit without the ability is silently refused at runtime.
    failures.push(...garrisonStanceFailures(mi, unitsById, rel(file)));
    // GH-1907: a breach stance is for a ground unit of enemy.garrison only.
    failures.push(...breachStanceFailures(mi, unitsById, rel(file)));
    // GH-1438 E13 (b): no ground side-0 unit starts within 4.5 tiles of a civilian, a muster marker or a gate
    // centre. This is the AUTHORED spread; the laid-out reading is tools/src/validate_force_to_gate.test.ts.
    failures.push(...authoredForceToGateFailures(mi, map, structureCatalogue?.types, unitsById, rel(file)));
    // GH-7 S4: a mission's explosive devices: a known type on an open tile inside the map, clear of the start, a defuse
    // carrier fielded, at most 16, and a tag of their own. tools/validate_devices.mjs.
    failures.push(...deviceFailures(mi, map, structureCatalogue?.types, deviceCatalogue?.types, unitsById, rel(file)));
    // GH-1438 E13 (a): a civilian muster is outside every evacuate_before zone. (c): on a mission with a gate, a muster's
    // crowd cannot walk to the refuge with every gate shut. tools/validate_muster.mjs.
    failures.push(...musterZoneFailures(mi, map, rel(file)));
    failures.push(...sealedCompoundFailures(mi, map, structureCatalogue?.types, rel(file)));
    // Field works (#277 Task 8): rules 2-4.
    failures.push(...fieldWorksKeyFailures(mi, structureCatalogue, rel(file)));
    {
      const report = fieldWorksCarrierReport(mi, unitsById, rel(file));
      failures.push(...report.failures);
      warnings.push(...report.warnings);
      // GH-73 (B4): rule 10, blade work (the berm) needs a blade builder (the D9).
      const blade = bladeWorksCarrierReport(mi, structureCatalogue, unitsById, rel(file));
      failures.push(...blade.failures);
      warnings.push(...blade.warnings);
    }
    failures.push(...tunnelSensorFailures(mi, structureCatalogue, rel(file)));
    // GH-73 (B3): rules 6-7, the tile allowance and the structure-id budget it spends.
    failures.push(...fieldWorksAllowanceFailures(mi, structureCatalogue, rel(file)));
    failures.push(...structureBudgetFailures(mi, map, structureCatalogue, rel(file)));
    failures.push(...footholdOnlyFailures(mi, rel(file)));
    // GH-277 follow-on: a production work is raised by the player, never placed.
    failures.push(...productionPlacementFailures(mi, structureCatalogue, rel(file)));
  }
}

// --- tutorial cross-checks ---------------------------------------------------
// A tutorial step list's `mission` must name a real mission, and every
// focus.marker / focus.zone it points the camera at must exist on that
// mission's map — a typo here is a tutorial step that silently points at
// nothing, same failure shape as the mission->map check above. GH-2454: and every
// predicate's trigger, objective and unit names resolve (tools/validate_tutorial_refs.mjs),
// since an unsatisfied step does not advance and a typo there stalls the tutorial.
{
  const tutorialUnitIds = new Set();
  for (const file of jsonFilesIn(join(ROOT, 'data/units'))) {
    const u = loadJson(file);
    if (typeof u?.id === 'string') tutorialUnitIds.add(u.id);
  }
  const missionsById = new Map();
  for (const file of jsonFilesIn(join(ROOT, 'data/missions'))) {
    const mi = loadJson(file);
    if (mi?.id) missionsById.set(mi.id, mi);
  }
  const mapsById = new Map();
  for (const file of jsonFilesIn(join(ROOT, 'data/maps'))) {
    const m = loadJson(file);
    if (m?.id) mapsById.set(m.id, m);
  }
  for (const file of jsonFilesIn(join(ROOT, 'data/tutorial'))) {
    const tu = loadJson(file);
    if (!tu) continue;
    const mission = missionsById.get(tu.mission);
    if (!mission) {
      failures.push(`${rel(file)}: mission "${tu.mission}" is not a mission in data/missions`);
      continue;
    }
    failures.push(...tutorialPredicateRefFailures(tu, mission, tutorialUnitIds, rel(file)));
    const map = mapsById.get(mission.map?.file);
    if (!map) continue; // already reported by the mission cross-check above
    const markerNames = new Set(Object.keys(map.markers ?? {}));
    const zoneNames = new Set(Object.keys(map.zones ?? {}));
    for (const step of tu.steps ?? []) {
      const marker = step.focus?.marker;
      if (marker && !markerNames.has(marker)) {
        failures.push(`${rel(file)}: step "${step.id}" focus.marker "${marker}" is not a marker on "${mission.map?.file}"`);
      }
      const zone = step.focus?.zone;
      if (zone && !zoneNames.has(zone)) {
        failures.push(`${rel(file)}: step "${step.id}" focus.zone "${zone}" is not a zone on "${mission.map?.file}"`);
      }
    }
  }
}

// --- tutorial text keys ---------------------------------------------------------
// A step carries no words (tutorial.schema.json refuses a raw title/teach/nudge);
// they are en.json keys derived from the ids: tutorial.<id>.<step>.title|teach and,
// when nudge_after_s is set, .nudge. A step whose key is missing would paint the key
// itself at the player; a key with no step is a lesson cut without its words.
{
  const catalogue = loadJson(join(ROOT, 'packages/app/src/i18n/en.json')) ?? {};
  for (const file of jsonFilesIn(join(ROOT, 'data/tutorial'))) {
    const tu = loadJson(file);
    if (!tu) continue;
    const want = new Set();
    for (const step of tu.steps ?? []) {
      const fields = ['title', 'teach', ...(step.nudge_after_s !== undefined ? ['nudge'] : [])];
      for (const f of fields) {
        const key = `tutorial.${tu.id}.${step.id}.${f}`;
        want.add(key);
        if (typeof catalogue[key] !== 'string' || catalogue[key].trim() === '') {
          failures.push(`${rel(file)}: step "${step.id}" has no catalogue text for "${key}" in packages/app/src/i18n/en.json`);
        } else if (catalogue[key].length > { title: 60, teach: 240, nudge: 160 }[f]) {
          // The caps the schema carried before the text moved out of it.
          failures.push(`en.json "${key}" is ${catalogue[key].length} characters, over its ${{ title: 60, teach: 240, nudge: 160 }[f]} cap`);
        }
      }
    }
    const prefix = `tutorial.${tu.id}.`;
    for (const key of Object.keys(catalogue)) {
      if (key.startsWith(prefix) && !want.has(key)) {
        failures.push(`packages/app/src/i18n/en.json: "${key}" belongs to no step of ${rel(file)} (or a nudge with no nudge_after_s)`);
      }
    }
  }
}

// --- first-use hint cross-checks ----------------------------------------------
// A rule naming a mission or unit type that does not exist is a hint that can
// never fire, with no error anywhere. Ids must also be unique: the id is the
// per-profile memory key.
{
  const missionIds = new Set();
  for (const file of jsonFilesIn(join(ROOT, 'data/missions'))) {
    const mi = loadJson(file);
    if (mi?.id) missionIds.add(mi.id);
  }
  const unitIds = new Set();
  for (const file of jsonFilesIn(join(ROOT, 'data/units'))) {
    const u = loadJson(file);
    if (u?.id) unitIds.add(u.id);
  }
  const hintsFile = join(ROOT, 'data/hints/first_use.json');
  const hints = loadJson(hintsFile);
  const seenIds = new Set();
  for (const r of hints?.rules ?? []) {
    if (seenIds.has(r.id)) failures.push(`${rel(hintsFile)}: duplicate rule id "${r.id}"`);
    seenIds.add(r.id);
    for (const m of r.mission ?? []) {
      if (!missionIds.has(m)) failures.push(`${rel(hintsFile)}: rule "${r.id}" mission "${m}" is not a mission`);
    }
    for (const u of r.selected_type ?? []) {
      if (!unitIds.has(u)) failures.push(`${rel(hintsFile)}: rule "${r.id}" selected_type "${u}" is not a unit`);
    }
  }
}

// --- mission-text locale overlays -------------------------------------------
// data/locales/<lang>/missions.json (data/locales/README.md states the
// shape; `en` is the source and never ships one of these) may only point at
// mission, objective and trigger ids that are real, and a translated
// trigger label may not overflow the same 48-character cap the source label
// is held to above. `en` is the exception that proves the rule: its file is the
// GENERATED template (GH-1406 part 2, `pnpm locales:en`), checked for exact parity below.
{
  const missionsById = new Map();
  for (const file of jsonFilesIn(join(ROOT, 'data/missions'))) {
    const mi = loadJson(file);
    if (mi?.id) missionsById.set(mi.id, mi);
  }
  for (const file of jsonFilesIn(join(ROOT, 'data/locales'))) {
    if (!file.endsWith('missions.json')) continue;
    const overlay = loadJson(file);
    if (!overlay) continue;
    {
      const lang = basename(dirname(file));
      failures.push(...overlayFailures(rel(file), overlay, missionsById, stagingOf(lang)));
    }
    // GH-1406 part 2: the `en` file is the GENERATED template, so it must match the mission files exactly.
    if (basename(dirname(file)) === 'en') failures.push(...englishCatalogueFailures(rel(file), overlay, [...missionsById.values()]));
    checked += 1;
  }
  // ...and it must exist: a deleted file is one failure, not a silent pass.
  if (!existsSync(join(ROOT, 'data/locales/en/missions.json'))) {
    failures.push(...englishCatalogueFailures('data/locales/en/missions.json', null, []));
  }
}

// --- unit-text locale overlays (GH-1406) ------------------------------------
// data/locales/<lang>/units.json: `name` and `blurb` per unit id, every id a real unit, every translated text carrying the hash of the
// English it was translated from (`unitOverlayFailures`). `en` is the GENERATED template, held to exact parity like the mission one.
{
  const unitsById = new Map();
  for (const file of jsonFilesIn(join(ROOT, 'data/units'))) {
    const u = loadJson(file);
    if (u?.id) unitsById.set(u.id, u);
  }
  for (const file of jsonFilesIn(join(ROOT, 'data/locales'))) {
    if (!file.endsWith('units.json')) continue;
    const overlay = loadJson(file);
    if (!overlay) continue;
    {
      const lang = basename(dirname(file));
      failures.push(...unitOverlayFailures(rel(file), overlay, unitsById, stagingOf(lang)));
    }
    if (basename(dirname(file)) === 'en') failures.push(...englishUnitFailures(rel(file), overlay, [...unitsById.values()]));
    checked += 1;
  }
  if (!existsSync(join(ROOT, 'data/locales/en/units.json'))) {
    failures.push(...englishUnitFailures('data/locales/en/units.json', null, []));
  }
}

// --- structure-name locale overlays (GH-1406) --------------------------------
// data/locales/<lang>/structures.json: one `name` per structure type id, every id a real type, every name a trimmed string of at most 48
// characters, every translated name carrying the hash of the English it was translated from (`structureOverlayFailures`; a stale or missing
// hash is LAG for a staged language and a failure for a shipped one). `en` is the GENERATED template, held to exact parity. A language with
// no structures.json simply plays its structure names in English.
{
  const typesById = new Map(Object.values(structureCatalogue?.types ?? {}).filter((st) => typeof st?.id === 'string').map((st) => [st.id, st]));
  for (const file of jsonFilesIn(join(ROOT, 'data/locales'))) {
    if (!file.endsWith('structures.json')) continue;
    const overlay = loadJson(file);
    if (!overlay) continue;
    const lang = basename(dirname(file));
    failures.push(...structureOverlayFailures(rel(file), overlay, typesById, stagingOf(lang)));
    if (lang === 'en') failures.push(...englishStructureFailures(rel(file), overlay, [...typesById.values()]));
    checked += 1;
  }
  if (!existsSync(join(ROOT, 'data/locales/en/structures.json'))) {
    failures.push(...englishStructureFailures('data/locales/en/structures.json', null, []));
  }
}

// --- challenge and amendment text locale overlays (GH-1406) -------------------
// data/locales/<lang>/challenges.json: the label and blurb of each amendment (the library's and every mission's own) and of each mission's named
// challenge. Every id a real one, every text a trimmed string within its schema cap (32 and 160), every translated text carrying the hash of the
// English it was translated from (`challengeOverlayFailures`; a stale or missing hash is LAG for a staged language and a failure for a shipped
// one). `en` is the GENERATED template, held to exact parity. A language with no challenges.json plays its challenge text in English.
{
  const library = loadJson(join(ROOT, 'data/challenges/amendments.json'));
  const challengeMissions = jsonFilesIn(join(ROOT, 'data/challenges'))
    .filter((f) => !f.endsWith('amendments.json'))
    .sort()
    .map((f) => loadJson(f))
    .filter((m) => m !== null && m !== undefined);
  if (library) {
    for (const file of jsonFilesIn(join(ROOT, 'data/locales'))) {
      if (!file.endsWith('challenges.json')) continue;
      const overlay = loadJson(file);
      if (!overlay) continue;
      const lang = basename(dirname(file));
      failures.push(...challengeOverlayFailures(rel(file), overlay, library, challengeMissions, stagingOf(lang)));
      if (lang === 'en') failures.push(...englishChallengeFailures(rel(file), overlay, library, challengeMissions));
      checked += 1;
    }
    if (!existsSync(join(ROOT, 'data/locales/en/challenges.json'))) {
      failures.push(...englishChallengeFailures('data/locales/en/challenges.json', null, library, []));
    }
  }
}

// --- commander text locale overlays (GH-1406) --------------------------------
// data/locales/<lang>/commander.json: each rank's title and promotion line (by star count) and each villain's three card lines (by region id),
// from data/campaign/commander.json. Every key a real one, every text a trimmed string within its cap (a rank 32, a line 240), every translated text
// carrying the hash of the English it was translated from (`commanderOverlayFailures`; a stale or missing hash is LAG for a staged language and a
// failure for a shipped one). `en` is the GENERATED template, held to exact parity. A language with no commander.json plays the text in English.
{
  const commanderJson = loadJson(join(ROOT, 'data/campaign/commander.json'));
  if (commanderJson) {
    for (const file of jsonFilesIn(join(ROOT, 'data/locales'))) {
      if (!file.endsWith('commander.json')) continue;
      const overlay = loadJson(file);
      if (!overlay) continue;
      const lang = basename(dirname(file));
      failures.push(...commanderOverlayFailures(rel(file), overlay, commanderJson, stagingOf(lang)));
      if (lang === 'en') failures.push(...englishCommanderFailures(rel(file), overlay, commanderJson));
      checked += 1;
    }
    if (!existsSync(join(ROOT, 'data/locales/en/commander.json'))) {
      failures.push(...englishCommanderFailures('data/locales/en/commander.json', null, commanderJson));
    }
  }
}

// --- region faction and doctrine locale overlays (GH-1406) --------------------
// data/locales/<lang>/regions.json: each campaign region's faction and doctrine (data/campaign/world.json), the card's one line. Every id a real
// region, every text a trimmed string within its cap (32 and 80), every translated text carrying the hash of the English it was translated from
// (`regionTextOverlayFailures`; a stale or missing hash is LAG for a staged language and a failure for a shipped one). `en` is the GENERATED
// template, held to exact parity. A language with no regions.json plays the card's line in English.
{
  const campaignWorld = loadJson(join(ROOT, 'data/campaign/world.json'));
  if (campaignWorld) {
    for (const file of jsonFilesIn(join(ROOT, 'data/locales'))) {
      if (!file.endsWith('regions.json')) continue;
      const overlay = loadJson(file);
      if (!overlay) continue;
      const lang = basename(dirname(file));
      failures.push(...regionTextOverlayFailures(rel(file), overlay, campaignWorld, stagingOf(lang)));
      if (lang === 'en') failures.push(...englishRegionTextFailures(rel(file), overlay, campaignWorld));
      checked += 1;
    }
    if (!existsSync(join(ROOT, 'data/locales/en/regions.json'))) {
      failures.push(...englishRegionTextFailures('data/locales/en/regions.json', null, campaignWorld));
    }
  }
}

// --- place-name locale overlays (GH-1406) ------------------------------------
// data/locales/<lang>/places.json: the world's name, each region's, each town's and each map's. Every id a real one, every name a trimmed
// string of at most 48 characters, every translated name carrying the hash of the English it was translated from (`placeOverlayFailures`;
// a stale or missing hash is LAG for a staged language and a failure for a shipped one). `en` is the GENERATED template, held to exact
// parity. A language with no places.json simply plays its place names in English.
{
  const worldJson = loadJson(join(ROOT, 'data/campaign/world.json'));
  const mapsById = new Map();
  for (const file of jsonFilesIn(join(ROOT, 'data/maps'))) {
    const m = loadJson(file);
    if (m?.id) mapsById.set(m.id, m);
  }
  if (worldJson) {
    for (const file of jsonFilesIn(join(ROOT, 'data/locales'))) {
      if (!file.endsWith('places.json')) continue;
      const overlay = loadJson(file);
      if (!overlay) continue;
      const lang = basename(dirname(file));
      failures.push(...placeOverlayFailures(rel(file), overlay, worldJson, mapsById, stagingOf(lang)));
      if (lang === 'en') failures.push(...englishPlaceFailures(rel(file), overlay, worldJson, [...mapsById.values()]));
      checked += 1;
    }
    if (!existsSync(join(ROOT, 'data/locales/en/places.json'))) {
      failures.push(...englishPlaceFailures('data/locales/en/places.json', null, worldJson, []));
    }
  }
}

// --- chrome catalogues (GH-1406) --------------------------------------------
// packages/app/src/i18n/<id>.json beside en.json: every key of en.json and nothing else, the same {placeholders} and ICU shape in every
// value (`chromeCatalogueFailures`). A locale with no file ships none and plays in English.
{
  const i18nDir = join(ROOT, 'packages/app/src/i18n');
  const en = loadJson(join(i18nDir, 'en.json'));
  if (en) {
    for (const entry of readdirSync(i18nDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name === 'en.json') continue;
      const file = join(i18nDir, entry.name);
      const tr = loadJson(file);
      if (!tr) continue;
      const id = entry.name.slice(0, -'.json'.length);
      failures.push(...chromeCatalogueFailures(rel(file), en, tr, { locale: id, ...stagingOf(id) }));
      // The stale-translation guard: data/locales/<id>/chrome.src.json carries the hash of the English each string was translated from.
      const srcFile = join(ROOT, 'data/locales', id, 'chrome.src.json');
      if (!existsSync(srcFile)) failures.push(`${rel(file)}: has no source-hash sidecar ${rel(srcFile)} (run \`pnpm locales:chrome-src -- ${id} --write\`)`);
      else failures.push(...chromeSourceFailures(rel(srcFile), en, tr, loadJson(srcFile), stagingOf(id)));
      checked += 1;
    }
  }
}

// --- the campaign world -----------------------------------------------------
// JSON Schema validates world.json's shape; these four checks are the cross-file
// facts it cannot see. Each one is a failure that would otherwise be invisible:
// a menu entry that starts nothing, a mission nothing can reach, a progression
// that locks itself, or a region with no shape on the map.
{
  const worldPath = join(ROOT, 'data/campaign/world.json');
  const world = loadJson(worldPath);
  if (world) {
    const missionIds = new Set(
      readdirSync(join(ROOT, 'data/missions')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
    );
    const listed = new Map();          // mission id -> town that lists it
    const regionOrder = [];            // region ids, in campaign order
    for (const region of world.regions) {
      regionOrder.push(region.id);
      for (const town of region.towns) {
        for (const m of town.missions) {
          if (!missionIds.has(m)) {
            failures.push(`data/campaign/world.json: town "${town.id}" lists mission "${m}", which has no file in data/missions/`);
          }
          const already = listed.get(m);
          if (already !== undefined) {
            failures.push(`data/campaign/world.json: mission "${m}" is listed by both "${already}" and "${town.id}" — a mission belongs to exactly one town`);
          }
          listed.set(m, town.id);
        }
      }
    }

    // A briefing video is a file the deploy screen will ask for by URL; a
    // missing one is a dead <video> element in front of the player with no
    // error anyone reads. Same shape as the world-art check above.
    for (const m of missionIds) {
      const mission = loadJson(join(ROOT, 'data/missions', `${m}.json`));
      if (mission && typeof mission.briefing_video === 'string') {
        const videoPath = join(ROOT, 'assets', mission.briefing_video);
        if (!existsSync(videoPath)) {
          failures.push(`data/missions/${m}.json: briefing_video "${mission.briefing_video}" not found at assets/${mission.briefing_video}`);
        }
      }
      // Named sections must still spell the briefing, and every image they or
      // the mission name must be on disk (GH-119; validate_briefing.mjs).
      failures.push(...briefingFailures(m, mission, (p) => existsSync(join(ROOT, 'assets', p))));
    }

    // Every mission must be reachable from the map, or it is unplayable content. The
    // tutorial is the one exception: it is deliberately not on the map, because it
    // teaches the mouse rather than the war.
    const OFF_MAP = new Set(['beit_sahwan_0_tutorial']);
    for (const m of missionIds) {
      if (!listed.has(m) && !OFF_MAP.has(m)) {
        failures.push(`data/missions/${m}.json: no town in world.json lists it, so nothing can start it`);
      }
    }

    // A region's maps declare the region's biome (GH-322): a Sur map with no
    // `terrain: highland` draws the Marj desert on the northern front, and
    // nothing at runtime would ever say so -- see validate_biome.mjs.
    {
      const missionsById = new Map();
      for (const m of missionIds) missionsById.set(m, loadJson(join(ROOT, 'data/missions', `${m}.json`)));
      const mapsById = new Map();
      for (const file of jsonFilesIn(join(ROOT, 'data/maps'))) {
        const mp = loadJson(file);
        if (mp?.id) mapsById.set(mp.id, mp);
      }
      failures.push(...regionBiomeFailures(world, missionsById, mapsById));
    }

    // An unlock may name an unauthored mission -- the campaign is authored front to
    // back -- but if that mission exists it must sit in an EARLIER region, or the
    // progression contains a cycle and locks itself permanently.
    for (let i = 0; i < world.regions.length; i++) {
      const after = world.regions[i].unlock?.after_mission;
      if (after === undefined || !listed.has(after)) continue;
      const ownerRegion = world.regions.findIndex((r) => r.towns.some((t) => t.missions.includes(after)));
      if (ownerRegion >= i) {
        failures.push(
          `data/campaign/world.json: region "${world.regions[i].id}" unlocks after "${after}", which is in ` +
            `"${world.regions[ownerRegion].id}" — that region is not earlier, so the progression cannot advance`
        );
      }
    }

    // A town's own gate (GH-912 G1): the mission must be listed, not the town's own, not in a
    // later region, and the chain of town gates must not close on itself.
    failures.push(...townGateFailures(world));

    // The art must exist, every region must have a country shape in the generated
    // geometry, and every town must actually sit INSIDE its region's country --
    // a containment check the old SVG art could not express. A town outside its
    // outline hovers the wrong ground and glows the wrong border.
    const artPath = join(ROOT, 'assets', world.art);
    if (!existsSync(artPath)) {
      failures.push(`data/campaign/world.json: art "${world.art}" not found at assets/${world.art}`);
    }
    const countriesDoc = loadJson(join(ROOT, 'data/campaign/countries.json'));
    if (countriesDoc) {
      const byId = new Map(countriesDoc.countries.map((c) => [c.id, c]));
      const inside = (x, y, poly) => {
        let odd = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
          const [xi, yi] = poly[i];
          const [xj, yj] = poly[j];
          if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
        }
        return odd;
      };
      if (![...byId.values()].some((c) => c.home)) {
        failures.push('data/campaign/countries.json: no home country');
      }
      for (const region of world.regions) {
        const country = byId.get(region.id);
        if (!country) {
          failures.push(`data/campaign/countries.json: no country with id "${region.id}" for region "${region.name}"`);
          continue;
        }
        for (const town of region.towns) {
          if (!inside(town.at[0], town.at[1], country.outline)) {
            failures.push(
              `data/campaign/world.json: town "${town.id}" at [${town.at}] is outside country "${region.id}"'s outline`
            );
          }
        }
      }
    }

    // The commander's ranks must reference real missions, in this same
    // campaign order -- schema validation alone cannot see world.json.
    const commanderPath = join(ROOT, 'data/campaign/commander.json');
    const commanderDoc = loadJson(commanderPath);
    if (commanderDoc) {
      failures.push(...commanderRankFailures(commanderDoc, world, rel(commanderPath)));
    }
  }
}

// --- the campaign name table -------------------------------------------------
// names.json's `kinds` block decides a unit's name kind (task/vehicle/squad) from
// its role or id. JSON Schema can check the table's own shape but not whether
// those roles and ids mean anything -- a typo here would silently name a
// bulldozer "Sela" (or worse, never fire at all) with every gate green.
{
  const namesPath = join(ROOT, 'data/campaign/names.json');
  const namesDoc = loadJson(namesPath);
  if (namesDoc?.kinds) {
    const kdfRoles = new Set();
    const kdfIds = new Set();
    for (const file of jsonFilesIn(join(ROOT, 'data/units/kdf'))) {
      const u = loadJson(file);
      if (!u) continue;
      if (u.id) kdfIds.add(u.id);
      if (u.role) kdfRoles.add(u.role);
    }
    for (const role of namesDoc.kinds.task_roles ?? []) {
      if (!kdfRoles.has(role)) {
        failures.push(
          `${rel(namesPath)}: kinds.task_roles "${role}" is not a role any unit in data/units/kdf declares`
        );
      }
    }
    for (const role of namesDoc.kinds.vehicle_roles ?? []) {
      if (!kdfRoles.has(role)) {
        failures.push(
          `${rel(namesPath)}: kinds.vehicle_roles "${role}" is not a role any unit in data/units/kdf declares`
        );
      }
    }
    for (const id of namesDoc.kinds.vehicle_ids ?? []) {
      if (!kdfIds.has(id)) {
        failures.push(
          `${rel(namesPath)}: kinds.vehicle_ids "${id}" is not a unit id in data/units/kdf`
        );
      }
    }
  }
}

// --- skirmish doctrines (N3 prep, LD2/LD3) ------------------------------------
// A menu id is a unit of the doctrine's own side, no menu builds loiter_drone, and
// Sarim starts with 1.6x the KDF's purse (G3 Q7). The menu-equals-VERSUS_SARIM
// cross-check needs app code: tools/src/validate_doctrine.test.ts.
{
  const doctrineUnits = new Map();
  for (const file of jsonFilesIn(join(ROOT, 'data/units'))) {
    const u = loadJson(file);
    if (u?.id) doctrineUnits.set(u.id, u);
  }
  // `picks` skipped: a pick is not a base doctrine, and the base rules ("a doctrine's id IS its faction, exactly one per
  // faction") would refuse every one of them (GH-1383).
  const doctrines = jsonFilesIn(join(ROOT, 'data/doctrines'), ['picks']).map((file) => ({ file: rel(file), doc: loadJson(file) }));
  failures.push(...doctrineFailures(doctrines, doctrineUnits));
  // GH-1383 slice 1: the doctrine picks, P1-P10 (tools/validate_doctrine.mjs).
  const picks = jsonFilesIn(join(ROOT, 'data/doctrines/picks')).map((file) => ({ file: rel(file), doc: loadJson(file) }));
  const pickEn = loadJson(join(ROOT, 'packages/app/src/i18n/en.json')) ?? {};
  const formationIds = jsonFilesIn(join(ROOT, 'data/formations')).map((file) => loadJson(file)?.id).filter((id) => typeof id === 'string');
  failures.push(...doctrinePickFailures(picks, doctrines, doctrineUnits, pickEn, formationIds));
  // ...and the cost-curve half of the bar (the lead's Q6): |delta| <= 0.005 on the frozen base fit and every priced unit
  // inside +/-18%, KDF picks again at max tier per branch. Python, because the curve is validate_balance.py's and is
  // called, not copied. K = 0.02 is the value docs/campaign/economy/upgrades.md section 5 records, as ci.yml passes it.
  const bal = spawnSync('python3', ['tools/doctrine_balance.py', '--upgrade-cost-factor', '0.02', '--json'], { cwd: ROOT, encoding: 'utf8' });
  let balance;
  try {
    balance = JSON.parse(bal.stdout);
  } catch {
    balance = null;
  }
  if (bal.error || balance === null || !Array.isArray(balance.failures)) {
    failures.push(
      `tools/doctrine_balance.py: did not run (${bal.error?.message ?? `exit ${bal.status}: ${(bal.stderr || '').trim().split('\n').pop()}`}) -- ` +
        'the doctrine cost-curve gate needs python3 on PATH'
    );
  } else {
    if (balance.picks.length !== picks.length) {
      failures.push(`tools/doctrine_balance.py: scored ${balance.picks.length} picks of ${picks.length} in data/doctrines/picks`);
    }
    for (const f of balance.failures) failures.push(`doctrine cost curve (T4): ${f}`);
  }
  // GH-1389: the computer levels -- per faction, units of that faction's placed force and no more than it fields, each level
  // withholding at least what the one above does, strictly ordered by the force they field; no income or vision key.
  const levelsFile = join(ROOT, 'data/computer/levels.json');
  let placed = null;
  try {
    placed = placedForcesFromSource(PLACED_FORCE_SOURCES.map((p) => readFileSync(join(ROOT, p), 'utf8')));
  } catch (e) {
    failures.push(`${rel(levelsFile)}: ${e instanceof Error ? e.message : String(e)}`);
  }
  failures.push(...computerLevelFailures({ file: rel(levelsFile), doc: loadJson(levelsFile) }, doctrineUnits, placed));
}

// --- versus rules files (N3 Task 1) -------------------------------------------
// Camps on open ground near their end's anchor, income zones the map declares, one file per
// faction-matchup map. The anchors-equal-versusAnchors cross-check needs app code:
// tools/src/validate_versus_rules.test.ts.
{
  const mapsById = new Map();
  for (const file of jsonFilesIn(join(ROOT, 'data/maps'))) {
    const m = loadJson(file);
    if (m?.id) mapsById.set(m.id, m);
  }
  const rulesFiles = jsonFilesIn(join(ROOT, 'data/versus'), ['modes']).map((file) => ({ file: rel(file), doc: loadJson(file) }));
  failures.push(...versusRulesFailures(rulesFiles, mapsById));
  // GH-976: the win-mode files (data/versus/modes/), their own cross-file rules.
  const modeFiles = jsonFilesIn(join(ROOT, 'data/versus/modes')).map((file) => ({ file: rel(file), doc: loadJson(file) }));
  failures.push(...versusModeFailures(modeFiles, mapsById));
}

// --- challenges (GH-1395): the rules amendments.schema.json and challenge.schema.json cannot see ---
{
  const missionsById = {};
  for (const f of jsonFilesIn(join(ROOT, 'data/missions'))) {
    const m = loadJson(f);
    if (m && typeof m.id === 'string') missionsById[m.id] = m;
  }
  const files = jsonFilesIn(join(ROOT, 'data/challenges'))
    .filter((f) => basename(f) !== 'amendments.json')
    .map((file) => ({ file: rel(file), doc: loadJson(file) }))
    .filter((x) => x.doc !== null);
  failures.push(...challengeFailures({ library: loadJson(join(ROOT, 'data/challenges/amendments.json')), files, missions: missionsById }));
}

// --- formations (GH-859): the rules formation.schema.json cannot see ---------
{
  const en = loadJson(join(ROOT, 'packages/app/src/i18n/en.json')) ?? {};
  const formationFiles = jsonFilesIn(join(ROOT, 'data/formations')).map((file) => ({ file: rel(file), doc: loadJson(file) }));
  failures.push(...formationFailures(formationFiles, en));
}

// --- cosmetics (GH-1416 C1): the rules the schema cannot see ---------
{
  const en = loadJson(join(ROOT, 'packages/app/src/i18n/en.json')) ?? {};
  const cosmetics = jsonFilesIn(join(ROOT, 'data/cosmetics')).map((file) => ({ file: rel(file), doc: loadJson(file) }));
  failures.push(...cosmeticFailures({ cosmetics, en }));
}

// --- branched upgrade tiers (GH-1384): B1-B7 per branched track, and the C1 cap ------------
{
  const en = loadJson(join(ROOT, 'packages/app/src/i18n/en.json')) ?? {};
  const unitFiles = jsonFilesIn(join(ROOT, 'data/units')).map((file) => ({ file: rel(file), doc: loadJson(file) }));
  failures.push(...validateBranches(unitFiles, { en }));
}

/** GH-298 (officers S2): when (`start` or `later`) and on which side (0 player, 1 enemy, 2 civilian) the placements
 *  carrying `tag` spawn, by the section each sits in. A carrier's `passengers` inherit their carrier's section. */
function tagKilledUse(mi, tag) {
  const times = new Set();
  const sides = new Set();
  const walk = (node, time, side) => {
    if (Array.isArray(node)) {
      for (const v of node) walk(v, time, side);
    } else if (node && typeof node === 'object') {
      if (typeof node.unit === 'string' && node.tag === tag) {
        times.add(time);
        sides.add(side);
      }
      for (const v of Object.values(node)) walk(v, time, side);
    }
  };
  walk(mi.starting_force, 'start', 0);
  walk(mi.enemy?.garrison, 'start', 1);
  walk(mi.civilians?.groups, 'start', 2);
  walk(mi.enemy?.waves, 'later', 1);
  for (const t of mi.triggers ?? []) {
    if (t.do?.kind === 'spawn') walk(t.do.units, 'later', 1);
    if (t.do?.kind === 'reinforce') walk(t.do.units, 'later', 0);
  }
  return { times, sides };
}

// --- field commanders (GH-298, build plan GH-2796 S1): the rules the unit schema cannot hold -------
// Until the officer types land in data/units (plan S9) no shipped unit is an officer, so rules 1-3 find nothing
// here; tools/src/officers_staged.test.ts runs the same functions over the staged officers. The non-officer
// rules (no orders, service or officer aura fields without an `officer` block) apply to every shipped unit now.
{
  const unitDocs = jsonFilesIn(join(ROOT, 'data/units')).map((file) => ({ file: rel(file), doc: loadJson(file) }));
  for (const { file, doc } of unitDocs) failures.push(...officerUnitFailures(doc, file));
  failures.push(...assaultOrderOwnerFailures(unitDocs));
  const officerIds = officerIdsOf(unitDocs.map((u) => u.doc));
  for (const dir of ['data/missions', 'data/doctrines', 'data/versus']) {
    for (const file of jsonFilesIn(join(ROOT, dir))) failures.push(...officerNamedFailures(loadJson(file), officerIds, rel(file)));
  }
}

// --- chat word lists (GH-1417 S2): provenance, licence record and tiers -------
// The schema sees one file; these rules read the pristine upstream copy beside it. A language whose hide tier waits for a native
// reader is a WARNING, printed every run, so the gate never reads as full coverage.
{
  const chatDir = join(ROOT, 'data/chat');
  const chatFiles = jsonFilesIn(chatDir).map((file) => ({ file: rel(file), doc: loadJson(file) }));
  if (chatFiles.length === 0) failures.push('data/chat: no filter.<lang>.json, and the English list is required (GH-1417 S2)');
  const chat = chatFilterFailures(chatFiles, chatDir);
  failures.push(...chat.failures);
  warnings.push(...chat.warnings);
}

// --- release notes (GH-1622): the filename rule and the filter gate -----------
// Shown to players and published as the GitHub release, so every entry is plain player English: no internal word, no
// PR or issue ref, no git hash, no snake_case id. Drafting guide: docs/agent-notes/release-notes.md.
{
  const notesFiles = jsonFilesIn(join(ROOT, 'data/release-notes')).map((file) => ({ file: rel(file), doc: loadJson(file) }));
  failures.push(...releaseNotesFailures(notesFiles));
  // A Dirent listing skips a symlink without a word, so refuse one by name (next.json and everything in next.d).
  failures.push(...symlinkProblems(join(ROOT, 'data/release-notes')).map((m) => `release-notes: ${m}`));
}

// --- the synchronous content manifest (B6-6) ----------------------------------
// packages/data/src/content-manifest.ts is GENERATED from the map and mission files (tools/content_manifest.mjs): the
// app's entry chunk reads it instead of the JSON. Regenerated here and compared byte for byte, so a map or a mission
// edited without `pnpm content:manifest -- --write` fails, and so does a hand-edit of the manifest.
failures.push(...contentManifestFailures(ROOT));

// --- map grid + bounds checks (beyond what JSON Schema can express) ---------
//
// Map symbols used to be listed in map.schema.json's row pattern, which meant the
// legal set was hardcoded in three places -- the regex, packages/data/src/map.ts,
// and the `symbol` field in data/structures.json that nothing read. A regex cannot
// know what the catalogue declares, so it silently accepted symbols the loader
// would reject. This cross-checks against the catalogue instead, the same shape of
// check already done below for vfx palette_refs.
//
// Terrain symbols are duplicated here on purpose: they live in map.ts's
// TERRAIN_LEGEND, which is TypeScript this Node script does not load. The two
// lists agreeing is asserted by tools/src/terrain_symbols.test.ts, which reads
// this file's source text and regexes out the TERRAIN_SYMBOLS literal below,
// rather than trusting a comment to keep them in sync.
const TERRAIN_SYMBOLS = new Set(['.', '1', '2', '3', 'r', 'o', 'n', '^', 'b', 'd', '~']);
// Symbols legal on one theme only (twin of map.ts's THEME_SYMBOLS, held equal by
// tools/src/terrain_symbols.test.ts, which regexes this literal out of this file).
const THEME_SYMBOLS = { '~': 'wetland' };
for (const [sym, id] of structureSymbols) {
  if (TERRAIN_SYMBOLS.has(sym)) {
    failures.push(
      `data/structures.json: type "${id}" claims symbol "${sym}", which is a terrain symbol`
    );
  }
}
{
  const seen = new Map();
  for (const [id, spec] of Object.entries(structureCatalogue?.types ?? {})) {
    if (seen.has(spec.symbol)) {
      failures.push(
        `data/structures.json: "${id}" and "${seen.get(spec.symbol)}" both claim symbol "${spec.symbol}"`
      );
    }
    seen.set(spec.symbol, id);
  }
}

// Field works (#277 Task 8): rule 1 (buildable needs owner 0) and rule 5 (a work's symbol is
// neither terrain nor drawn into any shipped map).
failures.push(...buildableOwnerFailures(structureCatalogue, 'data/structures.json'));
// GH-277 follow-on: the production works (a `production` block). `kdfRoles`: the roles of the units the start lines can build.
{
  const kdfRoles = new Set();
  for (const file of jsonFilesIn(join(ROOT, 'data/units'))) {
    const u = loadJson(file);
    if (u?.role && rel(file).startsWith('data/units/kdf/')) kdfRoles.add(u.role);
  }
  failures.push(...productionTypeFailures(structureCatalogue, kdfRoles, 'data/structures.json'));
}
failures.push(
  ...worksSymbolFailures(
    structureCatalogue,
    jsonFilesIn(join(ROOT, 'data/maps')).map((file) => ({ file: rel(file), rows: loadJson(file)?.rows ?? [] })),
    TERRAIN_SYMBOLS
  )
);
// GH-73 (B3): rule 8, the lead's per-map ceiling on authored structures (GH-66 Q9).
for (const file of jsonFilesIn(join(ROOT, 'data/maps'))) {
  const m = loadJson(file);
  if (m) failures.push(...mapStructureCeilingFailures(m, structureCatalogue, rel(file)));
}

// GH-1438 E1: the compound gate. One structure, 2x1 or 1x2, never on a map with a versus rules file
// (validate_gate.mjs). Nothing ships a gate type yet, so today this checks nothing; it is the gate's own fence.
failures.push(
  ...gateFailures(
    structureCatalogue,
    jsonFilesIn(join(ROOT, 'data/maps')).map((file) => {
      const m = loadJson(file);
      return { id: m?.id, file: rel(file), rows: m?.rows ?? [] };
    }),
    jsonFilesIn(join(ROOT, 'data/missions')).map((file) => ({ file: rel(file), mission: loadJson(file) })),
    new Set(jsonFilesIn(join(ROOT, 'data/versus'), ['modes']).map((file) => loadJson(file)?.map ?? basename(file, '.json')))
  )
);

for (const file of jsonFilesIn(join(ROOT, 'data/maps'))) {
  const m = loadJson(file);
  if (!m) continue;
  if (Array.isArray(m.rows)) {
    const bad = new Map();
    m.rows.forEach((row, y) => {
      if (typeof row !== 'string') return;
      for (let x = 0; x < row.length; x++) {
        const ch = row[x];
        if (TERRAIN_SYMBOLS.has(ch) || structureSymbols.has(ch)) continue;
        if (!bad.has(ch)) bad.set(ch, `(${x},${y})`);
      }
    });
    for (const [ch, where] of bad) {
      failures.push(
        `${rel(file)}: unknown symbol "${ch}" first at ${where} — not a terrain symbol ` +
          `(${[...TERRAIN_SYMBOLS].join(' ')}) and not declared in data/structures.json ` +
          `(${[...structureSymbols.keys()].join(' ')})`
      );
    }
  }
  if (Array.isArray(m.rows)) {
    const theme = m.terrain ?? 'arid';
    for (const [sym, only] of Object.entries(THEME_SYMBOLS)) {
      if (theme === only) continue;
      let first = null;
      m.rows.forEach((row, y) => {
        if (first === null && typeof row === 'string' && row.includes(sym)) first = `(${row.indexOf(sym)},${y})`;
      });
      if (first !== null) {
        failures.push(
          `${rel(file)}: symbol "${sym}" is legal on terrain "${only}" only, first at ${first}, ` +
            `but this map's terrain is "${theme}"`
        );
      }
    }
    if (m.rows.length !== m.height) {
      failures.push(`${rel(file)}: ${m.rows.length} rows but declared height ${m.height}`);
    }
    m.rows.forEach((row, y) => {
      if (typeof row === 'string' && row.length !== m.width) {
        failures.push(`${rel(file)}: row ${y} has ${row.length} tiles but declared width ${m.width}`);
      }
    });
  }
  failures.push(...elevationFailures(m, rel(file)));
  for (const [name, pt] of Object.entries(m.markers ?? {})) {
    if (pt[0] >= m.width || pt[1] >= m.height) {
      failures.push(`${rel(file)}: marker "${name}" (${pt[0]},${pt[1]}) out of bounds`);
    }
  }
  for (const [name, z] of Object.entries(m.zones ?? {})) {
    if (z[0] + z[2] > m.width || z[1] + z[3] > m.height || z[2] <= 0 || z[3] <= 0) {
      failures.push(`${rel(file)}: zone "${name}" [${z.join(',')}] out of bounds`);
    }
  }
}

// --- palette sanity ---------------------------------------------------------
const palettePath = join(ROOT, 'data/palette.json');
const palette = loadJson(palettePath);
const paletteKeys = new Set();
if (palette) {
  let count = 0;
  for (const [ramp, spec] of Object.entries(palette.ramps ?? {})) {
    (spec.colors ?? []).forEach((_, i) => paletteKeys.add(`${ramp}.${i}`));
    count += (spec.colors ?? []).length;
  }
  for (const [band, spec] of Object.entries(palette.reserved ?? {})) {
    Object.keys(spec.colors ?? {}).forEach((name) => paletteKeys.add(`${band}.${name}`));
    count += Object.keys(spec.colors ?? {}).length;
    // CVD variants (e.g. reserved.team.variants.deuteranopia.kedem) are a
    // second full set of colours per band, keyed by variant kind rather than
    // by ramp index -- declared colour SLOTS, same as `colors` above, so they
    // count here too. Not added under the plain `${band}.${name}` key a vfx
    // palette_ref could match: nothing authors VFX against a CVD variant,
    // and doing so would silently accept "vfx.tracer" resolving to whichever
    // variant a stray name collision produced.
    for (const [variant, colors] of Object.entries(spec.variants ?? {})) {
      Object.keys(colors ?? {}).forEach((name) => paletteKeys.add(`${band}.variants.${variant}.${name}`));
      count += Object.keys(colors ?? {}).length;
    }
  }
  // `brand` (a third party's fixed colours) is outside total_colors and outside every palette_ref: it only has to be well-formed.
  for (const [owner, spec] of Object.entries(palette.brand ?? {})) {
    for (const [name, hex] of Object.entries(spec.colors ?? {})) {
      if (!/^#[0-9A-Fa-f]{6}$/.test(hex)) failures.push(`${rel(palettePath)}: brand.${owner}.${name} is not a #RRGGBB hex`);
    }
  }
  if (count !== palette.total_colors) {
    failures.push(
      `${rel(palettePath)}: declares total_colors=${palette.total_colors} but defines ${count}`
    );
  }
  checked += 1;
}

// --- vfx palette_ref cross-check -------------------------------------------
function collectPaletteRefs(node, path, out) {
  if (typeof node === 'string') {
    if (/^[a-z_]+\.[a-z0-9_]+$/.test(node)) out.push({ ref: node, path });
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((v, i) => collectPaletteRefs(v, `${path}[${i}]`, out));
    return;
  }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      // `inner_color`/`outer_color`: the munition rings (data/vfx/munitions.json, GH-1197).
      if (k === 'color' || k === 'color_over_life' || k.endsWith('_color')) collectPaletteRefs(v, `${path}.${k}`, out);
      else if (typeof v === 'object') collectPaletteRefs(v, `${path}.${k}`, out);
    }
  }
}

if (palette) {
  for (const file of jsonFilesIn(join(ROOT, 'data/vfx'))) {
    const doc = loadJson(file);
    if (!doc) continue;
    const refs = [];
    collectPaletteRefs(doc, '', refs);
    for (const { ref, path } of refs) {
      if (!paletteKeys.has(ref)) {
        failures.push(`${rel(file)}: ${path} references unknown palette key "${ref}"`);
      }
    }
  }
}

// --- grade palette keys (look uplift L2, GH-943) ------------------------------
// Every `tint` in data/grades/*.json is a palette key, and a ramp key must name a step that exists:
// the renderer resolves it at boot (`paletteHex` throws on an unknown key). The reserved vfx and team
// bands are runtime-only, so a grade may not lean on one either. The filename is the id.
if (palette) {
  const gradeIds = new Set();
  for (const file of jsonFilesIn(join(ROOT, 'data/grades'))) {
    const doc = loadJson(file);
    if (!doc) continue;
    const walk = (node, at) => {
      if (Array.isArray(node)) return node.forEach((v, i) => walk(v, `${at}[${i}]`));
      if (node && typeof node === 'object') {
        for (const [k, v] of Object.entries(node)) {
          if (k === 'tint' && typeof v === 'string') {
            if (!paletteKeys.has(v)) failures.push(`${rel(file)}: ${at}.${k} names unknown palette key "${v}"`);
            else if (/^(vfx|team|group)\./.test(v)) failures.push(`${rel(file)}: ${at}.${k} "${v}" is a runtime-only reserved band; a grade is built from the ramps`);
          } else walk(v, `${at}.${k}`);
        }
      }
    };
    walk(doc, '');
    if (`${doc.id}.json` !== basename(file)) failures.push(`${rel(file)}: id "${doc.id}" must match the filename`);
    if (doc.id === 'day') failures.push(`${rel(file)}: day is the identity grade and ships no file`);
    if (gradeIds.has(doc.id)) failures.push(`${rel(file)}: duplicate grade id "${doc.id}"`);
    gradeIds.add(doc.id);
  }
  // A mission's `map.grade` must name a shipped grade.
  for (const file of jsonFilesIn(join(ROOT, 'data/missions'))) {
    const doc = loadJson(file);
    const g = doc?.map?.grade;
    if (g !== undefined && !gradeIds.has(g)) failures.push(`${rel(file)}: map.grade "${g}" is not a file in data/grades/`);
  }
}

// --- structure palette keys --------------------------------------------------
// A structure's `color` and `wall_tone` are palette keys, and a ramp key must
// name a step that exists: `wall_tone` is drawn EXACTLY (#643), so
// "gunmetal.4" would be a renderer throw at mission load, not a fallback.
if (palette && structureCatalogue) {
  const structuresPath = join(ROOT, 'data/structures.json');
  for (const [id, spec] of Object.entries(structureCatalogue.types ?? {})) {
    for (const field of ['color', 'wall_tone']) {
      const key = spec[field];
      if (key !== undefined && !paletteKeys.has(key)) {
        failures.push(`${rel(structuresPath)}: ${id}.${field} names unknown palette key "${key}"`);
      }
    }
  }
}

// --- video provenance and size (tools/validate_video.mjs) -------------------
// Every file under assets/video/ needs an entry in data/video.json saying who
// made it, with what, under which terms, and whether it may ship in a sold
// build; `--commercial` fails every entry that may not. Size budgets live in
// validate_video.mjs. docs/cinematics/README.md has the workflow.
{
  const COMMERCIAL = process.argv.includes('--commercial');
  const videoDir = join(ROOT, 'assets/video');
  const onDisk = existsSync(videoDir)
    ? readdirSync(videoDir)
        .filter((f) => !f.startsWith('.'))
        .map((f) => ({ path: `video/${f}`, bytes: statSync(join(videoDir, f)).size }))
    : [];
  const referenced = [];
  for (const f of readdirSync(join(ROOT, 'data/missions')).filter((x) => x.endsWith('.json'))) {
    const m = loadJson(join(ROOT, 'data/missions', f));
    if (m && typeof m.briefing_video === 'string') referenced.push(m.briefing_video);
  }
  const manifestPath = join(ROOT, 'data/video.json');
  const manifest = existsSync(manifestPath) ? loadJson(manifestPath) : null;
  if (manifest === null && onDisk.length > 0) failures.push('data/video.json: missing, and assets/video/ has files');
  else if (manifest !== null) {
    failures.push(...videoFailures(manifest, onDisk, referenced, { commercial: COMMERCIAL }));
    checked++;
  }
}

// --- verdict ----------------------------------------------------------------
for (const w of warnings) console.warn(`  warning: ${w}`);
if (failures.length > 0) {
  console.error(`\nDATA GATE FAILED — ${failures.length} issue(s):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
// A staged language that lags the English is REPORTED (the translator's worklist is `pnpm locales:pending -- <lang>`), and passes.
for (const [lang, lines] of localeLag) {
  if (lines.length === 0) continue;
  console.log(`locale ${lang} (staged, not in LOCALES) lags the English by ${lines.length} item(s); report only, nothing here fails. Worklist: pnpm locales:pending -- ${lang}`);
  for (const l of lines.slice(0, 10)) console.log(`    ${l}`);
  if (lines.length > 10) console.log(`    ... and ${lines.length - 10} more`);
}
console.log(`data gate passed: ${checked} file(s) validated, palette keys resolved`);
