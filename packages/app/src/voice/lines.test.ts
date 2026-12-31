import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { audioManifest, units } from '@lions/data';
import {
  JEEP_TYPES,
  ORDER_VERBS,
  VOICE_CLASSES,
  ackLineKey,
  allLineKeys,
  announceLineKey,
  deathLineKey,
  languageOf,
  orderLineKey,
  pinnedLineKey,
  rosterLanguages,
  voiceClassOf,
  type VoiceClass,
} from './lines';

const SCHEMA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../data/schemas/unit.schema.json');
const LANGS = { kdf: 'he', ashwar: 'ar', sarim: 'ar', rif: 'ar' };

describe('voiceClassOf (spec §3)', () => {
  // Every shipped unit, written out: a new unit or a role change must be a
  // conscious edit here, not a silent new voice.
  const EXPECTED: Record<string, VoiceClass> = {
    apc_eitan: 'crew', apc_kipod: 'crew', at_team: 'infantry', attack_drone: 'air',
    breach_team: 'infantry', demo_squad: 'engineer', dozer_d9: 'engineer', heli_peten: 'air',
    ifv_namer: 'crew', inf_grenadier: 'infantry', inf_squad: 'infantry', jeep_shoded: 'crew', mbt_lavi: 'crew',
    mortar_team: 'infantry', recon_drone: 'air', scout_shachaf: 'crew', sniper_team: 'infantry',
    yahalom_squad: 'engineer', recon_zikit: 'infantry', heli_peten_gunship: 'air', heli_yanshuf: 'air',
    at_nlos_team: 'infantry', // GH-709 Phase 7: role at_team, a foot team
    atgm_cell: 'infantry', charge_squad: 'infantry', digger_crew: 'engineer', gun_truck: 'crew',
    loiter_drone: 'air', manpad_team: 'infantry', militia_cell: 'infantry', mortar_crew: 'infantry',
    moto_rpg: 'crew', paramotor: 'air', recoilless_team: 'infantry', rocket_battery: 'crew',
    rpg_team: 'infantry', sarim_rifles: 'infantry', technical: 'crew',
    // GH-709: the Te'o Howitzer is role `artillery` (a foot role) with a tracked crew of four,
    // so it carries `voice: "crew"`, the rocket_battery override. The camo Lavi is an mbt.
    spg_long_range: 'crew', mbt_lavi_camo: 'crew',
    // GH-709 Phase 8: the Chadaf recon robot is role `drone`, remotely operated like the
    // recon drone, so the role default (the operator's `air` voice) is right; no override.
    ugv_recon_dog: 'air',
    // GH-709 Phase 7: the Te'o Cluster Howitzer, the Te'o's hull and crew.
    spg_cluster: 'crew',
    // E6 (GH-274) chunk A1: the swarm is role `drone`, so the air voice.
    drone_swarm: 'air',
    // E6 chunk A2: the Remetz Laser Carrier is role `aa` (a crewed truck), so the crew voice by role.
    aa_remetz: 'crew',
    // GH-274: the Shiryonan carrier is role `engineer`, so the engineer voice, as the D9's.
    demo_tzav: 'engineer',
    civilians: 'infantry', // a class, but no language: civilians never speak (languageOf)
    // GH-709: the ambulance is a crewed hull; the medevac is an air carrier whose role is `apc`, so it
    // carries the Yanshuf's `voice: "air"` override or it would speak as a ground crew.
    veh_ambulance: 'crew', air_medevac_heli: 'air',
    inf_medic_squad: 'infantry', // GH-707 P2: the Nemala Medic Team speaks as foot soldiers
    wounded_kdf: 'infantry', wounded_sarim: 'infantry', // role wounded (GH-707 P2): a class by role; nobody orders or voices a casualty
  };

  it('gives every shipped unit the class spec §3 names, overrides first', () => {
    const got = Object.fromEntries(Object.values(units).map((u) => [u.id, voiceClassOf(u)]));
    expect(got).toEqual(EXPECTED);
  });

  it('covers every role the schema offers, eod included (R-15), and refuses one it does not', () => {
    const schema = JSON.parse(readFileSync(SCHEMA, 'utf8')) as { properties: { role: { enum: string[] } } };
    for (const role of schema.properties.role.enum) {
      expect(() => voiceClassOf({ id: 'probe', role })).not.toThrow();
    }
    expect(voiceClassOf({ id: 'probe', role: 'eod' })).toBe('engineer');
    expect(() => voiceClassOf({ id: 'probe', role: 'submarine' })).toThrow(/submarine/);
  });

  it('ignores a voice value that is not a class, and falls back to the role', () => {
    expect(voiceClassOf({ id: 'probe', role: 'mbt', voice: 'tank' })).toBe('crew');
  });
});

describe('JEEP_TYPES (GH-1904)', () => {
  it('names shipped KDF vehicles that speak as a crew, so the jeep line can be asked for', () => {
    expect([...JEEP_TYPES]).toEqual(['jeep_shoded']);
    for (const id of JEEP_TYPES) {
      const u = Object.values(units).find((x) => x.id === id);
      expect(u && voiceClassOf(u), id).toBe('crew');
      expect(u?.faction, id).toBe('kdf');
    }
  });
});

describe('languageOf (spec §3, D10)', () => {
  it('KDF speaks Hebrew, the three doctrines Arabic, civilians nothing', () => {
    expect(languageOf('kdf', LANGS)).toBe('he');
    for (const f of ['ashwar', 'sarim', 'rif']) expect(languageOf(f, LANGS)).toBe('ar');
    expect(languageOf('civilian', LANGS)).toBeNull();
    expect(languageOf('constructor', LANGS)).toBeNull(); // not a prototype walk
  });
});

describe('the key grammar (R-5)', () => {
  // + 3 (pass C2/C4, A1): the broken, immobilised and gun-out calls. + 2 (GH-1904): the helicopter's missile call and the jeep's move.
  // + 1 (GH-3300): the breach.
  it('is twenty-six keys per language, distinct, and ASCII <lang>.<class>.<trigger>', () => {
    const he = allLineKeys(['he']);
    expect(he).toHaveLength(26);
    expect(new Set(he).size).toBe(26);
    for (const k of he) expect(k).toMatch(/^[a-z]{2}\.(infantry|crew|engineer|air|common)\.[a-z]+$/);
    expect(allLineKeys(['he', 'ar', 'he'])).toHaveLength(52);
  });

  it('declares each call once per language', () => {
    expect(allLineKeys(['he'])).toContain('he.air.missile');
    expect(allLineKeys(['he'])).toContain('he.common.breach');
    for (const c of ['pinned', 'broken', 'immobilised', 'gunout']) expect(allLineKeys(['he', 'ar'])).toContain(`ar.common.${c}`);
    expect(allLineKeys(['he', 'ar'])).toContain('ar.common.pinned');
    expect(pinnedLineKey('he')).toBe('he.common.pinned');
  });

  it('engineers have a task and no attack; nobody else has a task', () => {
    const he = new Set(allLineKeys(['he']));
    expect(he.has('he.engineer.task')).toBe(true);
    expect(he.has('he.engineer.attack')).toBe(false);
    for (const c of ['infantry', 'crew', 'air']) expect(he.has(`he.${c}.task`)).toBe(false);
  });

  it('maps a verb to its pool: engineers attack from infantry, demolish is always the engineer task', () => {
    expect(orderLineKey('he', 'crew', 'move')).toBe('he.crew.move');
    expect(orderLineKey('he', 'engineer', 'attack')).toBe('he.infantry.attack');
    expect(orderLineKey('he', 'crew', 'demolish')).toBe('he.engineer.task');
    expect(orderLineKey('he', 'air', 'halt')).toBe('he.common.halt');
    expect(orderLineKey('he', 'infantry', 'charge')).toBe('he.common.charge');
    expect(deathLineKey('ar', 'air')).toBe('ar.air.death');
    expect(ackLineKey('he')).toBe('he.common.ack');
  });

  it('every key the director can ask for is inside the universe the manifest declares', () => {
    const all = new Set(allLineKeys(['he']));
    for (const c of VOICE_CLASSES) {
      for (const v of ORDER_VERBS) expect(all.has(orderLineKey('he', c, v)), `${c} ${v}`).toBe(true);
      expect(all.has(deathLineKey('he', c))).toBe(true);
    }
    expect(all.has(ackLineKey('he'))).toBe(true);
  });
});

describe('rosterLanguages (N16)', () => {
  const FACTION: Record<string, string> = { inf_squad: 'kdf', sarim_rifles: 'sarim', technical: 'rif', civilians: 'civilian' };
  const factionOf = (id: string): string | undefined => FACTION[id];

  it('names each spoken language once, sorted, and nothing for civilians or unknown ids', () => {
    expect(rosterLanguages(['inf_squad', 'civilians'], factionOf, LANGS)).toEqual(['he']);
    expect(rosterLanguages(['sarim_rifles', 'inf_squad', 'technical'], factionOf, LANGS)).toEqual(['ar', 'he']);
    expect(rosterLanguages(['nope'], factionOf, LANGS)).toEqual([]);
  });
});

/** Announcer events whose voice slot is declared in data/audio.json before the take is recorded. */
const ANNOUNCER_SLOTS_AWAITING_TAKES: readonly string[] = ['medic'];

describe('data/audio.json declares the director’s whole vocabulary (spec §6, R-6)', () => {
  const voices = (audioManifest as {
    voices?: {
      gain?: number;
      languages?: Record<string, string>;
      lines?: Record<string, unknown>;
      announcements?: { events: Record<string, { audio: string }> };
    };
  }).voices;

  it('maps the four fighting factions and leaves civilians silent (D10)', () => {
    expect(voices?.languages).toEqual({ kdf: 'he', ashwar: 'ar', sarim: 'ar', rif: 'ar' });
  });

  it('declares every key the director can ask for, plus the announcer lines the announcement table names, and nothing else', () => {
    const langs = Object.values(voices?.languages ?? {});
    const announced = Object.entries(voices?.announcements?.events ?? {})
      .filter(([, e]) => e.audio !== '')
      .map(([event, e]) => {
        // An announcer line is named for its event in the net's language.
        expect(e.audio, event).toBe(announceLineKey('he', event));
        return e.audio;
      });
    // GH-753: an announcer slot may be declared before its recording lands (an empty `variants` list plays
    // nothing). Each is listed here, so a stray empty line is still caught.
    const reserved = ANNOUNCER_SLOTS_AWAITING_TAKES.map((event) => announceLineKey('he', event));
    expect(Object.keys(voices?.lines ?? {}).sort()).toEqual([...allLineKeys(langs), ...announced, ...reserved.filter((k) => !announced.includes(k))].sort());
  });

  it('a reserved announcer slot is empty until its event names it, and then both at once (GH-753)', () => {
    for (const event of ANNOUNCER_SLOTS_AWAITING_TAKES) {
      const key = announceLineKey('he', event);
      const takes = (voices?.lines?.[key] as { variants: unknown[] } | undefined)?.variants;
      expect(takes, key).toBeDefined();
      const named = voices?.announcements?.events[event]?.audio;
      // recorded <=> named: an empty slot with a name is a promise nothing keeps; a take with no name never plays.
      expect(named === key, `${event}: audio ${JSON.stringify(named)}`).toBe((takes ?? []).length > 0);
    }
  });

  it('carries N11’s line gain', () => {
    expect(voices?.gain).toBe(0.8);
  });
});
