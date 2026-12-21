/**
 * Element-wise shape check for a campaign ledger (security review review 559, F4).
 *
 * A ledger is player-editable storage, and an imported save is another
 * player's file. `JSON.parse(...) as LedgerData` is a cast, so `[1, null, {}]`
 * used to arrive as a roster and the first reader to touch `entry.veterancy`
 * threw -- "Something went wrong" on /campaign. This checks every known key's
 * elements, DROPS what is wrong and keeps the rest; it never throws, and a
 * well-formed ledger comes back as the SAME object, so a read that finds
 * nothing to fix writes nothing and moves no hash.
 *
 * Keys it does not know are left exactly as stored: the ledger is open by
 * design (`LedgerData`'s index signature), and a per-key schema for a mission
 * author's future key would be a second validator for one door.
 */
import type { LedgerData } from '@lions/sim';
import { DIFFICULTY_LEDGER_KEY, POSTURE_IDS } from '@lions/data';

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';

/** Keep elements `keep` maps to something; `undefined` drops one. Same array
 *  back when nothing changed. */
function mapArray<T>(arr: readonly unknown[], keep: (e: unknown) => T | undefined): unknown[] {
  const out: unknown[] = [];
  let changed = false;
  for (const e of arr) {
    const k = keep(e);
    if (k === undefined) changed = true;
    else {
      out.push(k);
      if (k !== e) changed = true;
    }
  }
  return changed ? out : (arr as unknown[]);
}

/** A record's entries, kept where `keep` accepts the value; same object back when nothing changed. */
function mapRecord(r: Rec, keep: (v: unknown) => unknown | undefined): Rec {
  const out: Rec = {};
  let changed = false;
  for (const [k, v] of Object.entries(r)) {
    const kept = k === '__proto__' ? undefined : keep(v);
    if (kept === undefined) changed = true;
    else {
      out[k] = kept;
      if (kept !== v) changed = true;
    }
  }
  return changed ? out : r;
}

/** A record with typed fields: drop the whole element if a REQUIRED field is wrong,
 *  and just the field if an OPTIONAL one is. Same object back when nothing changed. */
function shaped(
  e: unknown,
  required: Readonly<Record<string, (v: unknown) => boolean>>,
  optional: Readonly<Record<string, (v: unknown) => boolean>>,
): Rec | undefined {
  if (!isRec(e)) return undefined;
  for (const [k, ok] of Object.entries(required)) if (!ok(e[k])) return undefined;
  let out: Rec = e;
  for (const [k, ok] of Object.entries(optional)) {
    if (e[k] === undefined || ok(e[k])) continue;
    if (out === e) out = { ...e };
    delete out[k];
  }
  return out;
}

const ROSTER_REQUIRED = { type: isStr, veterancy: isNum } as const;
const ROSTER_OPTIONAL = { name: isStr, missions: isNum, kills: isNum, slot: isNum, enlisted: isStr, wounded_in_action: isNum, rescued: isNum } as const;
const LOST_REQUIRED = { slot: isNum, type: isStr, veterancy: isNum, missions: isNum, kills: isNum, missionId: isStr, tick: isNum } as const;
const LOST_OPTIONAL = { name: isStr, cause: isRec } as const;
// GH-1380: a missing man is his roster entry plus the mission that lost him.
const MISSING_REQUIRED = { ...ROSTER_REQUIRED, missionId: isStr } as const;
const RESULT_REQUIRED = { stars: isNum, roe: isNum, ticks: isNum, lost: isNum } as const;
// GH-298 (S11b): an officer's service record (field-commanders design §1.5). `missions` is a count the service patch
// reads, so a fraction, a negative or an unsafe integer is not a count; `out` is a flag, 0 or 1, and nothing else.
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
// `id` and `wounded_in` follow the unit and mission id grammar (`unit.schema.json`, `mission.schema.json`), so a reader
// can index by id without meeting `__proto__` or `constructor`, and the garage never shows another player's free text.
const isId = (v: unknown): v is string => isStr(v) && /^[a-z0-9_]+$/.test(v) && v !== '__proto__' && v !== 'constructor';
const OFFICER_REQUIRED = { id: isId, missions: isCount, out: (v: unknown) => v === 0 || v === 1 } as const;
const OFFICER_OPTIONAL = { wounded_in: isId } as const;

type KeyRule = (v: unknown) => unknown | undefined;
const stringList: KeyRule = (v) => (Array.isArray(v) ? mapArray(v, (e) => (isStr(e) ? e : undefined)) : undefined);
const numberRecord: KeyRule = (v) => (isRec(v) ? mapRecord(v, (x) => (isNum(x) ? x : undefined)) : undefined);
const rows = (required: Readonly<Record<string, (v: unknown) => boolean>>, optional: Readonly<Record<string, (v: unknown) => boolean>>): KeyRule =>
  (v) => (Array.isArray(v) ? mapArray(v, (e) => shaped(e, required, optional)) : undefined);
/** `roster.officers`: one record per officer id. A second record for an id already seen is dropped (the first stands),
 *  so no reader has to choose between two service counts for one man. */
const officerRows: KeyRule = (v) => {
  if (!Array.isArray(v)) return undefined;
  const seen = new Set<string>();
  return mapArray(v, (e) => {
    const r = shaped(e, OFFICER_REQUIRED, OFFICER_OPTIONAL);
    if (r === undefined || seen.has(r.id as string)) return undefined;
    seen.add(r.id as string);
    return r;
  });
};

const RULES: Readonly<Record<string, KeyRule>> = {
  'roster.surviving_units': rows(ROSTER_REQUIRED, ROSTER_OPTIONAL),
  'roster.reserve': rows(ROSTER_REQUIRED, ROSTER_OPTIONAL),
  'roster.lost': rows(LOST_REQUIRED, LOST_OPTIONAL),
  'roster.missing': rows(MISSING_REQUIRED, ROSTER_OPTIONAL),
  'roster.officers': officerRows,
  'campaign.completed_missions': stringList,
  'intel.marked_positions': stringList,
  'roe.mission_ratings': numberRecord,
  'civ.hostages_recovered': numberRecord,
  // GH-18: prisoners taken, a count by mission id (best-of in the runtime): a fraction or a negative is not a count.
  'prisoners.taken': (v) => (isRec(v) ? mapRecord(v, (x) => (isCount(x) ? x : undefined)) : undefined),
  'campaign.names_issued': numberRecord,
  'campaign.mission_results': (v) =>
    isRec(v) ? mapRecord(v, (x) => shaped(x, RESULT_REQUIRED, {})) : undefined,
  'roe.cumulative_rating': (v) => (isNum(v) ? v : undefined),
  'civ.settlements_evacuated': (v) => (isNum(v) ? v : undefined),
  'campaign.slots_issued': (v) => (Number.isInteger(v) ? v : undefined),
  // GH-1394: the campaign's difficulty posture. Anything but one of the three ids is dropped, and an absent key reads
  // as Standard (`postureOf`), so a hand-edited or newer save can never name a posture this build does not have.
  [DIFFICULTY_LEDGER_KEY]: (v) => (isStr(v) && (POSTURE_IDS as readonly string[]).includes(v) ? v : undefined),
};

/** `ledger` with every known key's elements checked; wrong ones dropped, a wrong
 *  container removed outright (a missing key is the shape an old save has). */
export function sanitiseLedger<L extends LedgerData>(ledger: L): L {
  if (!isRec(ledger)) return {} as L;
  let out: Rec = ledger;
  for (const [key, rule] of Object.entries(RULES)) {
    if (!Object.hasOwn(ledger, key) || ledger[key] === undefined) continue;
    const kept = rule(ledger[key]);
    if (kept === ledger[key]) continue;
    if (out === ledger) out = { ...ledger };
    if (kept === undefined) delete out[key];
    else out[key] = kept;
  }
  return out as L;
}
