import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chatFilters } from './chat-filters';
import {
  deviceTypes,
  doctrinePicks,
  doctrines,
  cosmetics,
  formations,
  layouts,
  grades,
  paletteColor,
  paletteTeamColors,
  tutorials,
  units,
  variantAwareResolver,
  vfxEmitters,
  vfxMunitions,
  VFX_MUNITIONS_FILE,
} from './index';
import { maps, missions } from './content';

const DATA_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../data');

/**
 * The vfx sweep generalised (fix wave item 3): reads every `.json` file
 * under `dir` (recursively, since `data/units/` splits into `kdf/` and
 * `enemy/` subdirectories plus one flat file), pulls each one's own `id`
 * field, and returns the sorted list -- the same "read the directory back"
 * technique `vfxEmitters is pinned to the directory it comes from` above
 * uses, so a file that ships without being registered in `index.ts`'s
 * hand-kept import list is a red spec rather than an effect nobody can see.
 * Verified to apply cleanly: every file under `data/maps/`, `data/missions/`,
 * `data/units/` and `data/tutorial/` carries an `id` equal to its own
 * filename (checked by hand before writing this, 2026-09-20) -- unlike
 * `data/campaign/`, which has no such scheme at all (`commander.json` and
 * `names.json` carry no `id`, and `world.json`'s `id` is the campaign's own
 * id, `sahar_basin`, not a match for its filename `world`) and is swept
 * separately below, by filename against `index.ts`'s own import lines.
 */
function idsOnDisk(dir: string): string[] {
  const files = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith('.json'));
  return files.map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')).id as string).sort();
}

// Task 12 fix round 1: `variantAwareResolver` is what closes the gap
// `paletteTeamColors` alone left open -- most of the renderer's team-coloured
// draws (the occlusion silhouette, the HP bar, the objective-zone tint, the
// min-range ring) ask `resolveColor('team.hostile')` by STRING KEY rather
// than reading the `teamColors` tuple, so `main.ts` passing plain
// `paletteColor` as `resolveColor` left every one of them on the default
// palette regardless of the player's setting. These two functions read the
// same palette entry (`teamColorsFor`, index.ts), so a mismatch between them
// is not expressible.
describe('paletteTeamColors', () => {
  it('default returns the plain reserved.team.colors triple', () => {
    expect(paletteTeamColors('default')).toEqual([
      paletteColor('team.kedem'),
      paletteColor('team.hostile'),
      paletteColor('limestone.0'), // VR-04: the civilian slot, not the warning yellow
    ]);
  });

  it('deuteranopia returns the variant triple, distinct from default', () => {
    const [kedem, hostile, civilian] = paletteTeamColors('deuteranopia');
    expect(kedem).toBe('#0072B2');
    expect(hostile).toBe('#D55E00');
    expect(civilian).toBe(paletteColor('limestone.0')); // the same pale in every variant (VR-04)
  });
});

describe('variantAwareResolver', () => {
  it("deuteranopia routes every team.* key through the variant's own entry", () => {
    const resolve = variantAwareResolver('deuteranopia');
    expect(resolve('team.kedem')).toBe('#0072B2');
    expect(resolve('team.hostile')).toBe('#D55E00');
    expect(resolve('team.neutral')).toBe('#F0E442');
    expect(resolve('team.hostile_text')).toBe('#F2A15C');
  });

  it('leaves every non-team key on the plain palette, unaffected by the variant', () => {
    const resolve = variantAwareResolver('deuteranopia');
    expect(resolve('vfx.tracer')).toBe(paletteColor('vfx.tracer'));
    expect(resolve('shadow.1')).toBe(paletteColor('shadow.1'));
    expect(resolve('dust.0')).toBe(paletteColor('dust.0'));
  });

  it('default resolves all four team.* keys identically to paletteColor', () => {
    const resolve = variantAwareResolver('default');
    for (const key of ['team.kedem', 'team.hostile', 'team.neutral', 'team.hostile_text']) {
      expect(resolve(key)).toBe(paletteColor(key));
    }
  });
});

// Minor 18 (final review): `teamColorsFor` indexed `team.variants[variant]`
// and the caller then read `.kedem` off the result. That is an index into JSON
// on disk, not into a type -- a variant the palette has not grown yet reads
// `undefined` and the read throws. Unreachable through the typed path today,
// which is why the cast is deliberate here: the point is what happens when the
// union and the file part company, and the only way to ask that question is to
// widen past the union the way a stale palette would.
describe('an unknown colour-vision variant', () => {
  it('falls back to the default team colours instead of throwing', () => {
    const unknown = 'monochromacy' as Parameters<typeof paletteTeamColors>[0];
    expect(() => paletteTeamColors(unknown)).not.toThrow();
    expect(paletteTeamColors(unknown)).toEqual(paletteTeamColors('default'));
    const resolve = variantAwareResolver(unknown);
    for (const key of ['team.kedem', 'team.hostile', 'team.neutral', 'team.hostile_text']) {
      expect(resolve(key)).toBe(paletteColor(key));
    }
  });
});

describe('formations is pinned to the directory it comes from', () => {
  // GH-859 P1a: the same shape as the vfx pin below. data/formations/*.json is read by nobody but
  // this hand-kept array, so a file that ships without an import line is a formation the sim never
  // compiles: the button would offer it and the order would silently be a plain move.
  const formationsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../data/formations');

  it('carries every formation file on disk, by id', () => {
    const onDisk = readdirSync(formationsDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(path.join(formationsDir, f), 'utf8')).id as string)
      .sort();
    expect(onDisk.length).toBeGreaterThan(0);
    expect(formations.map((f) => f.id).sort()).toEqual(onDisk);
  });

  it('registers each of them exactly once, in sorted order', () => {
    const ids = formations.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([...ids].sort());
    expect(ids).toEqual(['ambush', 'attack', 'column']);
  });
});

describe('cosmetics is pinned to the directory it comes from (GH-1416 C1)', () => {
  // The same shape as the formations pin above: hand-kept, so a cosmetic file that ships without an import line is one the shelf, the avatar
  // ladder and the badge surfaces would silently never offer. Nothing reads `cosmetics` yet (C3 to C6 do), so this is the only thing that would notice.
  const cosmeticsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../data/cosmetics');

  it('carries every cosmetic file on disk, by id', () => {
    const onDisk = readdirSync(cosmeticsDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(path.join(cosmeticsDir, f), 'utf8')).id as string)
      .sort();
    expect(onDisk).toHaveLength(16);
    expect(cosmetics.map((c) => c.id).sort()).toEqual(onDisk);
  });

  it('registers each of them exactly once, in sorted order', () => {
    const ids = cosmetics.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([...ids].sort());
  });
});

describe('doctrinePicks is pinned to data/doctrines/picks (GH-1383 slice 1)', () => {
  // The same shape as the formations pin above: a hand-kept record, so a pick file that ships without an import line
  // is a doctrine no room could ever resolve. The base files (data/doctrines/*.json) are `doctrines`, never picks.
  const picksDir = path.join(DATA_ROOT, 'doctrines', 'picks');

  it('carries every pick file on disk, keyed by its own id', () => {
    const onDisk = readdirSync(picksDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(path.join(picksDir, f), 'utf8')).id as string)
      .sort();
    expect(onDisk.length).toBeGreaterThan(0);
    expect(Object.keys(doctrinePicks).sort()).toEqual(onDisk);
    for (const [key, pick] of Object.entries(doctrinePicks)) expect(pick.id).toBe(key);
  });

  it('is in id order, three to a faction, and none of them is a base', () => {
    const ids = Object.keys(doctrinePicks);
    expect(ids).toEqual([...ids].sort());
    expect(ids).toEqual(['kdf_airmobile', 'kdf_armour', 'kdf_urban', 'sarim_militia', 'sarim_raid', 'sarim_standoff']);
    expect(Object.keys(doctrines).sort()).toEqual(['kdf', 'sarim']);
    for (const id of ids) expect(Object.keys(doctrines)).not.toContain(id);
  });
});

describe('layouts is pinned to its own directory, apart from formations (GH-1360 S3a)', () => {
  const layoutsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../data/layouts');

  it('carries every layout file on disk, by id', () => {
    const onDisk = readdirSync(layoutsDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(path.join(layoutsDir, f), 'utf8')).id as string)
      .sort();
    expect(onDisk).toEqual(['assembly']);
    expect(layouts.map((l) => l.id).sort()).toEqual(onDisk);
  });

  it('never appears among the orderable formations', () => {
    expect(formations.map((f) => f.id)).not.toContain('assembly');
    expect(layouts.map((l) => l.id).filter((id) => formations.some((f) => f.id === id))).toEqual([]);
  });
});

describe('grades is pinned to the directory it comes from', () => {
  // GH-943 L2: the same shape as the formations pin above. data/grades/*.json is read by nobody but this
  // hand-kept array, so a file that ships without an import line is a grade `gradeOf` can never find:
  // `&grade=<id>` would warn "unknown grade" for a file that is sitting right there.
  const gradesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../data/grades');

  it('carries every grade file on disk, by id', () => {
    const onDisk = readdirSync(gradesDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(path.join(gradesDir, f), 'utf8')).id as string)
      .sort();
    expect(onDisk.length).toBeGreaterThan(0);
    expect(grades.map((g) => g.id).sort()).toEqual(onDisk);
  });

  it('registers each of them exactly once, in sorted order, and ships no day grade (day is the identity)', () => {
    const ids = grades.map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([...ids].sort());
    expect(ids).toEqual(['dawn', 'dusk']);
  });
});

describe('chatFilters is pinned to the directory it comes from (GH-1417 S2)', () => {
  // The same shape as the grades pin above. data/chat/filter.*.json is read by nobody but this hand-kept array, so a file that
  // ships without an import line is a language whose chat is never filtered, with a green validate:data. The array lives on the
  // `@lions/data/chat-filters` subpath (`chat-filters.ts`), off the entry chunk; the index carries its type alone.
  const chatDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../data/chat');

  it('carries every filter file on disk, by lang, and each lang is its file name', () => {
    const onDisk = readdirSync(chatDir)
      .filter((f) => f.startsWith('filter.') && f.endsWith('.json'))
      .map((f) => {
        const lang = JSON.parse(readFileSync(path.join(chatDir, f), 'utf8')).lang as string;
        expect(f).toBe(`filter.${lang}.json`);
        return lang;
      })
      .sort();
    expect(onDisk).toContain('en');
    expect(chatFilters.map((c) => c.lang).sort()).toEqual(onDisk);
  });

  it('registers each exactly once, in sorted order, with English and no Chinese (held out, proposal W4)', () => {
    const langs = chatFilters.map((c) => c.lang);
    expect(new Set(langs).size).toBe(langs.length);
    expect(langs).toEqual([...langs].sort());
    expect(langs).toEqual(['de', 'en', 'es-ES', 'fr', 'ru']);
    expect(langs.some((l) => l.startsWith('zh'))).toBe(false);
  });
});

describe('vfxEmitters is pinned to the directory it comes from', () => {
  // WHY THIS EXISTS, and it is the `SPRITE_MAP` failure in a second place.
  // `data/vfx/catastrophic_kill.json` shipped, validated against the schema,
  // and was read by name from `ThreeRenderer` -- and was never imported here,
  // so `emitterLibrary.byName('catastrophic_kill')` answered null in the real
  // app and the blast's light, screen shake and hit-stop were all silent
  // no-ops on every vehicle kill. Nothing caught it: `validate:data` walks the
  // FILES, the renderer's own suite calls `useEmitters` with the JSON
  // directly, and this array is a hand-kept list of exactly the kind CLAUDE.md
  // warns about. A hand-kept list stays correct only if something reads the
  // directory back.
  //
  // The directory is read at TEST TIME rather than at build time on purpose:
  // an import glob would make the array derive from the directory and this
  // check vacuous, and the array is a deliberate declaration (each entry's
  // lookup contract is documented beside it). This asserts the two agree.
  const vfxDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../data/vfx');

  it('carries every emitter file on disk, by id', () => {
    const onDisk = readdirSync(vfxDir)
      .filter((f) => f.endsWith('.json') && f !== VFX_MUNITIONS_FILE)
      .map((f) => JSON.parse(readFileSync(path.join(vfxDir, f), 'utf8')).id as string)
      .sort();
    expect(onDisk.length).toBeGreaterThan(0);
    const registered = vfxEmitters.map((e) => (e as { id: string }).id).sort();
    expect(registered).toEqual(onDisk);
  });

  it('registers each of them exactly once', () => {
    const ids = vfxEmitters.map((e) => (e as { id: string }).id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  // GH-1197: the munition table lives here too, and is the ONE file without an emitter `id`. Without this,
  // a second non-emitter file (or an emitter that lost its id) would drop out of the sweep above silently.
  it('has exactly one non-emitter file, the munition table, registered as vfxMunitions', () => {
    const idless = readdirSync(vfxDir)
      .filter((f) => f.endsWith('.json'))
      .filter((f) => typeof JSON.parse(readFileSync(path.join(vfxDir, f), 'utf8')).id !== 'string');
    expect(idless).toEqual([VFX_MUNITIONS_FILE]);
    const onDisk = JSON.parse(readFileSync(path.join(vfxDir, VFX_MUNITIONS_FILE), 'utf8'));
    expect(vfxMunitions).toEqual(onDisk);
    expect(Object.keys(onDisk.classes).length).toBeGreaterThan(0);
    expect(Object.keys(onDisk.weapons).length).toBeGreaterThan(0);
  });

  it('carries vehicle_mud (GH-871 P4): the rain`s spray, by name, with the plan`s numbers', () => {
    // The renderer swaps `vehicle_dust` for it BY NAME under rain; nothing
    // dispatches by the `vehicle_move` trigger, so an unregistered file is inert.
    const mud = vfxEmitters.find((e) => (e as { id: string }).id === 'vehicle_mud') as
      | { trigger: string; layer: string; particles: Record<string, unknown>[] }
      | undefined;
    expect(mud).toBeDefined();
    expect(mud?.trigger).toBe('vehicle_move');
    expect(mud?.layer).toBe('below_units');
    expect(mud?.particles).toHaveLength(1);
    expect(mud?.particles[0]).toMatchObject({
      count: [2, 3],
      lifetime_ms: [225, 350],
      emit_over_ms: 250,
      speed_tiles_s: [0.2, 0.5],
      cone_deg: 35,
      drag: 0.9,
      size_px: [3, 5],
      size_over_life: [0.6, 0.8, 0.9],
      color_over_life: ['mud.2', 'mud.2', 'mud.3'],
      alpha_over_life: [0.5, 0.3, 0],
    });
  });

  it('carries the blast emitter with the three blocks the blast reads', () => {
    // Named rather than left to the sweep above: these three fields are what
    // `blastLightSpec`, `blastShake` and `blastHitStopMs` scale, and each of
    // those returns null/0 for a missing block -- so an emitter registered but
    // stripped of them would be the same silent failure with a green sweep.
    const blast = vfxEmitters.find((e) => (e as { id: string }).id === 'catastrophic_kill') as
      | { light?: unknown; screen_shake?: unknown; hit_stop_ms?: unknown }
      | undefined;
    expect(blast).toBeDefined();
    expect(blast?.light).toBeDefined();
    expect(blast?.screen_shake).toBeDefined();
    expect(blast?.hit_stop_ms).toBeDefined();
  });
});

// GH-7 S4: the device catalogue is one file, like data/structures.json, and the array a world registers in order
// (`Sim.addDeviceType`: a placed device's type is an index into it). Pinned to the file the way `vfxEmitters` is to its
// directory: the registered list is read back against the file on disk, entry for entry and in order, so a type the
// file gains and the export drops (or a re-ordered table, which would re-index every saved device) is red.
describe('deviceTypes is pinned to data/devices.json', () => {
  const onDisk = JSON.parse(readFileSync(path.join(DATA_ROOT, 'devices.json'), 'utf8')) as {
    types: Record<string, { id: string }>;
  };

  it('carries every type in the file, in the file`s order, each keyed by its own id', () => {
    expect(Object.keys(onDisk.types).length).toBeGreaterThan(0);
    expect(deviceTypes.map((t) => t.id)).toEqual(Object.keys(onDisk.types));
    expect(deviceTypes).toEqual(Object.values(onDisk.types));
  });

  it('ships roadside_charge on the charge squad vest`s numbers (the design, section 3.1)', () => {
    expect(deviceTypes.find((t) => t.id === 'roadside_charge')).toEqual({
      id: 'roadside_charge',
      trigger_radius_tiles: 0.75,
      splash_tiles: 1.6,
      damage: 420,
      penetration: 120,
      suppression: 90,
      signature: 0.15,
      munition: 'demolition',
    });
  });
});

// Fix wave item 3: the vfx sweep above generalised to every other hand-kept
// import list in this file. `maps`/`missions`/`units`/`tutorials` are all
// shaped as an object KEYED BY id, unlike `vfxEmitters`'s array of objects
// each carrying its own `.id` -- so each sweep below compares
// `Object.keys(...)` against the directory instead of mapping `.id` off the
// registered values, but the underlying question and the directory-read
// technique are identical.

describe('maps is pinned to the directory it comes from', () => {
  const mapsDir = path.join(DATA_ROOT, 'maps');

  it('carries every map file on disk, by id', () => {
    const onDisk = idsOnDisk(mapsDir);
    expect(onDisk.length).toBeGreaterThan(0);
    expect(Object.keys(maps).sort()).toEqual(onDisk);
  });
});

describe('missions is pinned to the directory it comes from', () => {
  const missionsDir = path.join(DATA_ROOT, 'missions');

  it('carries every mission file on disk, by id', () => {
    const onDisk = idsOnDisk(missionsDir);
    expect(onDisk.length).toBeGreaterThan(0);
    expect(Object.keys(missions).sort()).toEqual(onDisk);
  });

  it('shows mission 0 as "Working Up", with its id unchanged (PA-30, lead 2026-10-09)', () => {
    // The id is what ledgers, saves, telemetry and URLs key on; only the shown name changed.
    expect(missions['beit_sahwan_0_tutorial']?.name).toBe('Working Up');
  });
});

describe('units is pinned to the directory it comes from', () => {
  const unitsDir = path.join(DATA_ROOT, 'units');

  it('carries every unit file on disk, by id, including the kdf/ and enemy/ subdirectories', () => {
    const onDisk = idsOnDisk(unitsDir);
    expect(onDisk.length).toBeGreaterThan(0);
    expect(Object.keys(units).sort()).toEqual(onDisk);
  });

  // The sort above pins no ORDER, and a type's place in `units` is its type index in every world: a type inserted before an
  // older one moves them all. The next unit goes after these, and this literal follows it.
  it('ends with the four officers, in order (GH-298, S9b), after demo_tzav', () => {
    expect(Object.keys(units).slice(-5)).toEqual(['demo_tzav', 'officer_infantry', 'officer_fires', 'officer_armour', 'officer_engineer']);
  });
});

describe('tutorials is pinned to the directory it comes from', () => {
  const tutorialDir = path.join(DATA_ROOT, 'tutorial');

  it('carries every tutorial file on disk, by id', () => {
    const onDisk = idsOnDisk(tutorialDir);
    expect(onDisk.length).toBeGreaterThan(0);
    expect(Object.keys(tutorials).sort()).toEqual(onDisk);
  });
});

describe('campaign data files are all imported by index.ts', () => {
  // `data/campaign/` is not a single id-keyed collection like the four
  // sweeps above -- `world`/`countries`/`commander`/`names` are four
  // independent named exports, one per file, and there is no shared id
  // scheme to compare against: `commander.json` and `names.json` carry no
  // `id` field at all, and `world.json`'s own `id` ("sahar_basin") names the
  // campaign, not the file. So this sweep asks the one question that still
  // generalises -- is every file physically on disk referenced by an import
  // in `index.ts` -- the same failure mode (a file that ships but is never
  // wired in, exactly how `catastrophic_kill.json` shipped unregistered) the
  // other four sweeps catch by id instead.
  const campaignDir = path.join(DATA_ROOT, 'campaign');
  const indexSrc = readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'index.ts'),
    'utf8'
  );

  it('imports every campaign JSON file on disk', () => {
    const onDisk = readdirSync(campaignDir).filter((f) => f.endsWith('.json'));
    expect(onDisk.length).toBeGreaterThan(0);
    for (const f of onDisk) {
      expect(indexSrc, `index.ts imports data/campaign/${f}`).toContain(`data/campaign/${f}`);
    }
  });
});

// `data/front/` is the same shape of hazard as `data/campaign/`: a lone file
// per named export rather than an id-keyed collection (today, exactly one --
// the menu diorama), so it is swept the same way -- is every file on disk
// referenced by an import in index.ts -- rather than by id. This is the check
// CLAUDE.md's own note for this task asks for: `catastrophic_kill.json`
// shipped, validated, and was never imported here, so it was unregistered in
// the running app despite passing `validate:data` -- the failure mode this
// sweep exists to catch a second time.
describe('front data files are all imported by index.ts', () => {
  const frontDir = path.join(DATA_ROOT, 'front');
  const indexSrc = readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'index.ts'),
    'utf8'
  );

  it('imports every front JSON file on disk', () => {
    const onDisk = readdirSync(frontDir).filter((f) => f.endsWith('.json'));
    expect(onDisk.length).toBeGreaterThan(0);
    for (const f of onDisk) {
      expect(indexSrc, `index.ts imports data/front/${f}`).toContain(`data/front/${f}`);
    }
  });
});

describe('the unit voice field (WP-AU1 §3)', () => {
  const declared = (): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const u of Object.values(units)) {
      // Read through a plain shape: before the field exists no JSON module type
      // declares it, and `'voice' in u` would narrow to `never`.
      const rec = u as { id: string; voice?: unknown };
      if (rec.voice !== undefined) out[rec.id] = rec.voice;
    }
    return out;
  };

  // Role alone is wrong three times (spec §3), the trap `mobility.wheeled`
  // already records: a truck under `artillery`, a foot team under `aa` (#247
  // tracks the same unit's sim bug), a paraglider under `support`. A fourth
  // since GH-698: the UH-60 Yanshuf is an air carrier under `apc`, which would
  // voice it as a ground crew, and a fifth since GH-709: the Nachlieli medevac is
  // the same thing (an air carrier under `apc`). A sixth since GH-709: the Te'o
  // Howitzer is a tracked crew under `artillery`, the rocket battery's case, and a
  // seventh since Phase 7: the Te'o Cluster Howitzer, the same hull and crew.
  // Nothing else may override, or the role default stops being the rule.
  it('is declared by exactly the seven units whose role would voice them wrongly', () => {
    expect(declared()).toEqual({
      air_medevac_heli: 'air',
      heli_yanshuf: 'air',
      manpad_team: 'infantry',
      paramotor: 'air',
      rocket_battery: 'crew',
      spg_cluster: 'crew',
      spg_long_range: 'crew',
    });
  });

  it('the schema offers exactly the four classes, and the field stays optional', () => {
    const schema = JSON.parse(readFileSync(path.join(DATA_ROOT, 'schemas/unit.schema.json'), 'utf8')) as {
      required: string[];
      properties: Record<string, { enum?: string[] } | undefined>;
    };
    expect(schema.properties.voice?.enum).toEqual(['infantry', 'crew', 'engineer', 'air']);
    expect(schema.required).not.toContain('voice');
  });
});

describe('the ATGM emitters (GH-250, spec N9-N16)', () => {
  const byId = (id: string): { particles: Record<string, unknown>[]; [k: string]: unknown } => {
    const em = vfxEmitters.find((e) => (e as { id: string }).id === id);
    if (em === undefined) throw new Error(`no emitter ${id}`);
    return em as { particles: Record<string, unknown>[]; [k: string]: unknown };
  };

  it('fire_missile throws an ignition flash, a rear backblast cone and a ground ring (N11, N12)', () => {
    const em = byId('fire_missile');
    // Intensity 1.0, not 2.0, since polish VR-22: with `rpg_backblast`'s 0.8 a
    // tube shot is 1.8, under a Grad landing's 1.89 (`fx-ladder.test.ts`).
    expect(em.light).toEqual({ color: 'vfx.fire', intensity: 1.0, radius_tiles: 3.0, decay_ms: 180 });
    const [flash, blast, ring] = em.particles;
    expect(flash.additive).toBe(true);
    expect(flash.count).toEqual([3, 4]);
    expect(blast.direction_offset_deg).toBe(180);
    expect(blast.cone_deg).toBe(30);
    expect(blast.count).toEqual([8, 12]);
    expect(ring.cone_deg).toBe(360);
    expect(ring.count).toEqual([6, 9]);
  });

  it('missile_trail carries one layer per role: core, halo, smoke (P-3)', () => {
    const em = byId('missile_trail');
    expect(em.trigger).toBe('projectile_trail');
    expect(em.particles.filter((p) => p.additive === true)).toHaveLength(1);
    expect(em.particles.filter((p) => p.sprite === 'smoke_puff')).toHaveLength(1);
    expect(em.particles).toHaveLength(3);
  });

  it('missile_impact is a HEAT hit, not a mortar bomb: burst, spall, light and shake, and no hit-stop (N13, N15, N16)', () => {
    const em = byId('missile_impact');
    expect(em.trigger).toBe('impact_armor');
    expect(em.hit_stop_ms).toBeUndefined();
    expect(em.screen_shake).toEqual({ amplitude_px: 2, duration_ms: 140, falloff_tiles: 8 });
    expect(em.light).toEqual({ color: 'vfx.fire', intensity: 2.6, radius_tiles: 3.5, decay_ms: 200 });
    expect(em.particles.filter((p) => p.mesh_burst === true)).toHaveLength(1);
    const spall = em.particles.find((p) => p.sprite === 'shard');
    expect(spall?.cone_deg).toBe(70);
    expect(em.particles.some((p) => p.mesh_plume === true)).toBe(false);
  });
});

describe('paletteColor reads only own members and plain-digit ramp indices (GH-2600)', () => {
  const MAGENTA = '#FF00FF';
  it('a shipped ramp index and a shipped reserved name resolve as before', () => {
    expect(paletteColor('dust.2')).toBe('#C29455');
    expect(paletteColor('vfx.fire')).toBe('#FFB43C');
  });
  it.each([
    ['constructor.0', 'an inherited band (was a TypeError)'],
    ['team.constructor', 'an inherited colour name (was a function)'],
    ['vfx.__proto__', 'the prototype accessor'],
    ['dust.', 'an empty index (was dust[0])'],
    ['dust.1e0', 'a non-digit index (was dust[1])'],
    ['dust. 2', 'a padded index (was dust[2])'],
    ['dust', 'no dot'],
  ])('%s is magenta: %s', (key) => {
    expect(paletteColor(key)).toBe(MAGENTA);
  });
});
