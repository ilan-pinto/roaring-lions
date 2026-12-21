/**
 * The player's local block list (GH-1417 S3, the lead's D5; GH-2249 brought it onto dev from PR 1502): MEMBERS only, by public id. A blocked member's chat lines are never drawn
 * again, in this room or any later one, on this browser. A guest cannot be blocked across matches (a guest's seat token changes every
 * match, so there is nothing to recognise): a guest is muted for the rest of the room instead (`chat-inbox.ts`).
 *
 * Local and private by design: the list never leaves this device (no account sync, no request), and the other player is not told.
 * This module is the ONLY reader and writer of `lions.chat.blocked` (`chat-inbox-guard.test.ts` pins that). Storage is reached through
 * `safeStorage`, so with site data blocked the list lives for the session and nothing throws.
 */
import { safeStorage, type StorageLike } from '../telemetry/identity';
import { PUBLIC_ID_PATTERN } from '../feedback/report';

export const BLOCK_KEY = 'lions.chat.blocked';
/** Oldest entries fall off past this, so the key can never grow without bound. */
export const BLOCK_MAX = 200;
/** A member's public id: 8 Crockford characters (`SeatMember.publicId`), the report's own pattern. Anything else in storage is dropped on read. */
const PUBLIC_ID = PUBLIC_ID_PATTERN;

export interface BlockList {
  has(publicId: string): boolean;
  /** Adds the id; false when it is not a public id (nothing is stored). */
  add(publicId: string): boolean;
  remove(publicId: string): void;
  all(): string[];
  /** Calls `fn` when the list changes; returns the unsubscribe. */
  onChange(fn: () => void): () => void;
}

/** Longer than this is not a list this module wrote (200 ids of 8 characters serialise to about 2.2 KB): read as empty, never walked. */
const BLOCK_RAW_MAX = 64 * 1024;

/** The stored list, or null when the store cannot be read at all (then this page's own copy stands). Duplicates and anything that is
 *  not a public id are dropped, and at most `BLOCK_MAX` of the newest are kept. */
function read(storage: StorageLike | null): string[] | null {
  if (storage === null) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(BLOCK_KEY);
  } catch {
    return null;
  }
  if (raw === null || raw.length > BLOCK_RAW_MAX) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out = new Set<string>();
  for (const v of parsed) if (typeof v === 'string' && PUBLIC_ID.test(v)) out.add(v);
  return [...out].slice(-BLOCK_MAX);
}

/**
 * A block list on `storage`. Every call reads the stored list afresh, so a block made in another tab holds here at once and a write here
 * never drops it (review, GH-2249). When the store cannot be read, this page's own copy is the list.
 */
export function createBlockList(storage: StorageLike | null): BlockList {
  let ids = read(storage) ?? [];
  const listeners = new Set<() => void>();
  const current = (): string[] => {
    ids = read(storage) ?? ids;
    return ids;
  };
  const commit = (next: string[]): void => {
    ids = next;
    try {
      storage?.setItem(BLOCK_KEY, JSON.stringify(ids));
    } catch {
      /* refused: the list holds for this session */
    }
    for (const fn of [...listeners]) fn();
  };
  return {
    has: (id) => current().includes(id),
    add: (id) => {
      if (!PUBLIC_ID.test(id)) return false;
      const now = current();
      if (now.includes(id)) return true;
      commit([...now, id].slice(-BLOCK_MAX));
      return true;
    },
    remove: (id) => {
      const now = current();
      if (!now.includes(id)) return;
      commit(now.filter((x) => x !== id));
    },
    all: () => [...current()],
    onChange: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

let shared: BlockList | null = null;
/** The browser's one list, shared by the lobby and the match so a block made in one holds in the other. */
export function browserBlockList(): BlockList {
  shared ??= createBlockList(safeStorage(() => window.localStorage));
  return shared;
}
