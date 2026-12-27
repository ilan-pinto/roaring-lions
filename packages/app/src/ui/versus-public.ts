// packages/app/src/ui/versus-public.ts
/**
 * Find an opponent (GH-2250, casual queue slice 3; casual queue design §5.1, §5.3, §5.4; the PM design §4): `/versus/public`, one
 * screen in four states (Set up, Searching, Found, Closed) plus the signed-out view.
 *
 * The wire is `@lions/net`'s (`queue-wire.ts`), the server's own shapes: nothing here copies them. The socket is the game's own
 * origin at `QUEUE_WS_PATH`, with NO query string and no id: the member is the session cookie's, read by the Worker at the upgrade.
 *
 * The disposer contract. The screen owns the queue socket and its one interval (the clock of Searching and Found). Each teardown is
 * registered where its thing is made; the disposer sends `leave`, then closes the socket, once. A message is dropped when the screen
 * is gone (`disposed`) or the socket is no longer the screen's current one (a Cancel and a new search). A `matched` hands the room
 * over as a hosted room is handed (`deps.enterRoom`, which parks it for the lobby), under this screen's abort signal.
 *
 * Storage: one key, `lions.versus.public.prefs` (the ticked sides and maps), every access guarded (with site data blocked even the
 * property read throws): a refusal is the defaults. The requeue token and a cooldown's `until` are held in memory only.
 *
 * Every string is `t()` under `versus.public.*`; the display name and public id are the player's own text and reach the DOM through
 * `textContent` only. No label table is resolved at module load: the band, the count and the reasons are accessor functions.
 */
import { CASUAL_MAPS, QUEUE_COOLDOWN_LADDER_MS, QUEUE_COUNT_CAP, QUEUE_SIDES, QUEUE_WS_PATH, matchupAllowed, type CasualMap, type QueueClientMsg, type QueueClosedReason, type QueueServerMsg, type QueueSide, type Seat, type SocketLike } from '@lions/net';
import { t } from '../i18n/t';
import { clockTime } from './clock-time';
import { routes } from '../shell/links';
import type { Disposer } from '../shell/router';
import { confirmDialog, type ConfirmHandle } from './confirm';
import { footBack } from './foot';
import { foundSignal } from './found-signal';
import { factionName } from './versus-faction';
import { mapPicture, splitMapLabel } from './versus-ground';
import { button, frame, messageLine, stamp } from './versus';
import { RoomRefused } from '../net/connect';

/** The one storage key this screen writes. */
export const PREFS_KEY = 'lions.versus.public.prefs';
/** When "Play the computer instead" joins a search (§5.3). The search goes on until it is pressed. */
export const COMPUTER_OFFER_MS = 30_000;
/** The accept window of a `found` (§5.3). The server's `deadline` is on the server's clock; a deadline that reads outside the window on
 *  this clock (a skewed clock) counts the window from the message's arrival instead. */
export const FOUND_WINDOW_MS = 15_000;
const TICK_MS = 1000;

export interface PublicPrefs {
  sides: QueueSide[];
  maps: CasualMap[];
}

/** Both sides and every map of the casual pool. */
export const defaultPrefs = (): PublicPrefs => ({ sides: [...QUEUE_SIDES], maps: [...CASUAL_MAPS] });

/** A non-empty subset of `allowed`, in `allowed`'s order, or null. */
function subsetOf<T extends string>(v: unknown, allowed: readonly T[]): T[] | null {
  if (!Array.isArray(v)) return null;
  const out = allowed.filter((a) => v.includes(a));
  return out.length === 0 ? null : out;
}

/** The ticked sides and maps. `get` is the ACCESS to the store itself (handed in by `main.ts`): with site data blocked the
 *  property read throws, and so may `getItem`. Any refusal, or anything unreadable, is the defaults. */
export function readPrefs(get: () => unknown): PublicPrefs {
  const d = defaultPrefs();
  try {
    const store = get() as Pick<Storage, 'getItem'> | null | undefined;
    const raw = store?.getItem(PREFS_KEY);
    if (typeof raw !== 'string') return d;
    const v = JSON.parse(raw) as { sides?: unknown; maps?: unknown } | null;
    return { sides: subsetOf(v?.sides, QUEUE_SIDES) ?? d.sides, maps: subsetOf(v?.maps, CASUAL_MAPS) ?? d.maps };
  } catch {
    return d;
  }
}

/** Saves the ticks; a refusal (blocked, quota) keeps them for this visit only. */
export function writePrefs(get: () => unknown, p: PublicPrefs): void {
  try {
    const store = get() as Pick<Storage, 'setItem'> | null | undefined;
    store?.setItem(PREFS_KEY, JSON.stringify({ v: 1, sides: p.sides, maps: p.maps }));
  } catch {
    /* blocked or full: the ticks live for this visit */
  }
}

/** Whether a player who ticked `side` can be seated on `map`: KDF everywhere (the mirror, or against Sarim), Sarim only where KDF meets
 *  Sarim. Never Sarim v Sarim. The one rule is `matchupAllowed`; this list is never kept by hand. */
export function sidePlays(side: QueueSide, map: string): boolean {
  return side === 'kdf' ? matchupAllowed('mirror', map) : matchupAllowed('sarim', map);
}

/** How many of `maps` a side plays on: the reach printed beside its tick. */
export const sideReach = (side: QueueSide, maps: readonly string[]): number => maps.filter((m) => sidePlays(side, m)).length;

/** Whether the ticks hold at least one side and map the player can be seated on: a join with none is never sent. */
export const feasible = (p: PublicPrefs): boolean => p.sides.some((s) => p.maps.some((m) => sidePlays(s, m)));

/** The side and map "Play the computer" preselects: the first ticked side and the first ticked map it plays on; null when none. */
export function computerPick(p: PublicPrefs): { map: CasualMap; side: QueueSide } | null {
  for (const side of p.sides) for (const map of p.maps) if (sidePlays(side, map)) return { map, side };
  return null;
}

/** The queue socket's URL: the page's own origin, `wss` on https, and no query string. */
export function queueUrl(origin: string): string {
  return `${origin.replace(/^http/, 'ws')}${QUEUE_WS_PATH}`;
}

const CLOSED_REASONS: readonly QueueClosedReason[] = ['signin', 'switch', 'new', 'unavailable', 'cap', 'full', 'build', 'cooldown', 'missed', 'daily', 'busy', 'locked', 'idle', 'replaced', 'rate', 'bad'];

const isCount = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= QUEUE_COUNT_CAP;

/** One server text, checked field by field; null for anything else. */
export function parseQueueMsg(data: unknown): QueueServerMsg | null {
  if (typeof data !== 'string') return null;
  let v: unknown;
  try { v = JSON.parse(data); } catch { return null; }
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const str = (x: unknown): x is string => typeof x === 'string' && x !== '';
  switch (o.t) {
    case 'queued':
      if (o.position !== 'few' && o.position !== 'some' && o.position !== 'many') return null;
      return { t: 'queued', position: o.position, ...(isCount(o.others) ? { others: o.others } : {}), ...(str(o.requeue) ? { requeue: o.requeue } : {}) };
    case 'count':
      return isCount(o.others) ? { t: 'count', others: o.others } : null;
    case 'band':
      return o.stage === 0 || o.stage === 1 || o.stage === 2 || o.stage === 3 ? { t: 'band', stage: o.stage } : null;
    case 'found':
      return typeof o.deadline === 'number' && Number.isFinite(o.deadline) ? { t: 'found', deadline: o.deadline } : null;
    case 'matched':
      return str(o.code) && (o.seat === 0 || o.seat === 1) && str(o.ticket) && str(o.requeue) ? { t: 'matched', code: o.code, seat: o.seat, ticket: o.ticket, requeue: o.requeue } : null;
    case 'requeued':
      return { t: 'requeued' };
    case 'closed': {
      const reason = CLOSED_REASONS.find((r) => r === o.reason);
      if (reason === undefined) return null;
      return { t: 'closed', reason, ...(typeof o.until === 'number' && Number.isFinite(o.until) ? { until: o.until } : {}),
        ...(typeof o.ms === 'number' && Number.isFinite(o.ms) && o.ms >= 0 ? { ms: o.ms } : {}) };
    }
    default:
      return null;
  }
}

/** The band stage in words (§5.3): 0 and 1 are the close match, 2 the widened search (the band preference ends at 30 s), 3 anyone. */
export const bandLabel = (stage: 0 | 1 | 2 | 3): string => t(stage <= 1 ? 'versus.public.band.close' : stage === 2 ? 'versus.public.band.widen' : 'versus.public.band.any');
/** How many OTHER players are searching, in words; the wire's count stops at `QUEUE_COUNT_CAP`, which reads "or more". */
export const countLabel = (others: number): string =>
  others === 0 ? t('versus.public.count.alone') : t(others >= QUEUE_COUNT_CAP ? 'versus.public.count.many' : 'versus.public.count.others', { n: others });

/** The day and the time `at` falls on, for a moment inside the next 24 hours: today or tomorrow by the player's own calendar. */
const opensAt = (at: number, now: number): { day: 'today' | 'tomorrow'; time: string } =>
  ({ day: new Date(at).toDateString() === new Date(now).toDateString() ? 'today' : 'tomorrow', time: clockTime(at) });

/** The 24-hour rule and when public matches open for this account. */
export const ageLine = (publicFrom: number, now: number): string => t('versus.public.setup.age', opensAt(publicFrom, now));

/** Why the screen is closed: a server's reason, `unreachable` (the socket closed before it said anything, or dropped mid-search) or
 *  `room` (the matched room could not be opened). */
export type ShownReason = QueueClosedReason | 'unreachable' | 'room';

/** The reason in words. `until` is the server's time a cap, a daily limit or a cooldown ends. */
export function reasonLine(reason: ShownReason, until: number | undefined, now: number): string {
  if (until !== undefined && until > now) {
    if (reason === 'cooldown' || reason === 'locked') return t(`versus.public.closed.${reason}.min`, { n: Math.max(1, Math.ceil((until - now) / 60_000)) });
    if (reason === 'new') return t('versus.public.closed.new.at', opensAt(until, now));
    if (reason === 'cap' || reason === 'daily') return t(`versus.public.closed.${reason}.at`, { time: clockTime(until) });
  }
  return t(`versus.public.closed.${reason}`);
}

/** The reasons after which "Search again" is offered. It always goes back to Set up; a search started there before a held cooldown, cap
 *  or daily limit ends shows Closed again without opening a socket (`heldUntil`). */
const RETRYABLE: ReadonlySet<ShownReason> = new Set<ShownReason>(['idle', 'unreachable', 'unavailable', 'full', 'busy', 'replaced', 'cooldown', 'missed', 'cap', 'daily', 'room']);

export interface PublicMember {
  displayName: string;
  publicId: string;
  showRecord: boolean;
  /** When public matches open for an account under 24 hours old (epoch ms); absent once they have. */
  publicFrom?: number;
}

export interface VersusPublicDeps {
  /** The signed-in member (`GET me`), or null for a guest, a device with no binding, or a failed read. */
  member(): Promise<PublicMember | null>;
  /** Opens the queue socket (`new WebSocket(url)` in the app). */
  openSocket(url: string): SocketLike;
  /** The page's origin (`location.origin`). */
  origin: string;
  /** The build string the app sends to rooms (`__APP_BUILD__+__APP_COMMIT__`). */
  build: string;
  /** The versus map list (`versusMaps()`): the casual maps are drawn with their names from it. */
  maps: readonly { id: string; label: string }[];
  /** The ACCESS to the persistent store (handed in by `main.ts`), which may throw. */
  storage: () => unknown;
  navigate(href: string, opts?: { replace?: boolean }): void;
  /** Opens the matched public room and its lobby (`openPublicRoom`, `ui/versus.ts`). Rejects when the room cannot be opened. */
  enterRoom(m: { code: string; seat: Seat; ticket: string }, signal: AbortSignal): Promise<void>;
  /** Reloads the page ("Reload to update", a `closed{build}`). */
  reload(): void;
  /** Plays the sound of a found opponent (a shipped cue, through the game's one mixer: mute and volume hold). */
  foundSound(): void;
  /** "Find another opponent" brought the player here: search at once, with the ticks they left, instead of drawing Set up. */
  searchNow?: boolean;
  now?: () => number;
  plateUrl?: string;
  saveData?: () => boolean;
}

/** The longest a cooldown the server measured for us (`closed`'s relative `ms`, GH-2723) keeps a search from opening a socket, on
 *  THIS client's clock: the top rung of the server's ladder (`QUEUE_COOLDOWN_LADDER_MS`, 15 minutes), so no rung is cut short.
 *  Measured from when it arrived, it is right whatever this clock says. */
export const HELD_MAX_MS = QUEUE_COOLDOWN_LADDER_MS[QUEUE_COOLDOWN_LADDER_MS.length - 1] ?? 60_000;

/** The longest a limit WITHOUT `ms` (a cap, a daily limit, a lock, or a server that predates `ms`) keeps a search from opening a
 *  socket, on THIS client's clock. `until` is the server's time, so a client clock running behind would otherwise hold a search
 *  for as long as it is behind (GH-2691). Shorter than a cap or a daily limit on purpose: a search after it opens a socket, and the
 *  server says Closed again, with no harm but one round trip. */
export const HELD_FALLBACK_MS = 60_000;

/** The requeue token (`queued`'s waiting token, `matched`'s room token): sent on the next `join`, so a wait the server owes is kept
 *  (a no-show at the face-off, a `requeued`). Memory only: a reload starts a fresh wait, as the design wants. */
let heldRequeue: string | null = null;
/** A cooldown, a cap or a daily limit the server named: `until` is its end in the server's words (what Closed says), and `holdEnd`
 *  the client time a search before which shows Closed again without a socket (`ms` capped by `HELD_MAX_MS` from when it arrived,
 *  else `until` clamped by `HELD_FALLBACK_MS`). */
let heldUntil: { reason: ShownReason; until: number; holdEnd: number } | null = null;
/** Whose the held token and limit are (the member's public id). A different member, or none (a logout), forgets both: a token
 *  signed for one member must never ride another's `join`, which would tie the two accounts to one device (GH-2691). */
let heldFor: string | null = null;

/** Forgets the in-memory token and limit (a member change, a logout; tests). */
export function resetVersusPublicMemory(): void {
  heldRequeue = null;
  heldUntil = null;
  heldFor = null;
}

/** Keeps the held state only for `m`, the member this screen now has (null: none), keyed on the public id: a display name can be
 *  changed or shared, and keying on it would hand one member's token to another. */
function holdFor(m: PublicMember | null): void {
  const key = m === null ? null : m.publicId;
  if (key !== heldFor) resetVersusPublicMemory();
  heldFor = key;
}

/** The member as the screen may use it: one whose `publicId` is a non-empty string, else none (GH-2714). The server always sends
 *  one; this is defence in depth, since the held token and limit are keyed on it, and two members with no usable id would share
 *  them. */
function usable(m: PublicMember | null): PublicMember | null {
  return m !== null && typeof m.publicId === 'string' && m.publicId !== '' ? m : null;
}

interface Conn {
  s: SocketLike;
  open: boolean;
  shut: boolean;
}

export function showVersusPublic(stage: HTMLElement, deps: VersusPublicDeps): Disposer {
  let disposed = false;
  const leaving = new AbortController();
  const now = deps.now ?? (() => Date.now());
  const { wrap, body, footStart } = frame(deps, t('versus.public.title'));
  footStart.appendChild(footBack(t('versus.online.title'), routes.versus()));

  let prefs = readPrefs(deps.storage);
  let member: PublicMember | null = null;
  /** The queue socket the screen holds now; null when none. A message from any other is stale. */
  let conn: Conn | null = null;
  let ticker: ReturnType<typeof setInterval> | null = null;
  let dialog: ConfirmHandle | null = null;
  /** The sound and the tab title of a found opponent. Every other state goes through `show`, which ends it. */
  const signal = foundSignal(document, deps.foundSound);
  /** When this search began on this screen (a `requeued` keeps it, as the server keeps the wait). */
  let searchStart = 0;
  let stageWords = bandLabel(0);
  let countWords = '';
  /** What Searching and Found repaint each tick, or null. */
  let onTick: (() => void) | null = null;
  /** Searching's repaint of the band and count lines, or null when Searching is not on screen. */
  let paintSearch: (() => void) | null = null;

  const stopTicker = (): void => {
    if (ticker !== null) clearInterval(ticker);
    ticker = null;
    onTick = null;
  };
  const startTicker = (fn: () => void): void => {
    stopTicker();
    onTick = fn;
    fn();
    ticker = setInterval(() => {
      if (!disposed) onTick?.();
    }, TICK_MS);
  };
  const closeDialog = (): void => {
    dialog?.close();
    dialog = null;
  };
  const send = (c: Conn, msg: QueueClientMsg): void => {
    if (!c.open || c.shut) return;
    try {
      c.s.send(JSON.stringify(msg));
    } catch {
      /* a socket already gone: the server reads its close as a leave */
    }
  };
  /** Says `leave` (when asked and open) and closes `c`, once. Does not change which socket the screen holds. */
  const shut = (c: Conn, sayLeave: boolean): void => {
    if (c.shut) return;
    if (sayLeave) send(c, { t: 'leave' });
    c.shut = true;
    try {
      c.s.close();
    } catch {
      /* already closed */
    }
  };
  /** Leaves the search: `leave`, the socket closed, and the screen holds none. */
  const drop = (sayLeave: boolean): void => {
    const c = conn;
    conn = null;
    if (c !== null) shut(c, sayLeave);
  };

  const show = (...els: HTMLElement[]): void => {
    closeDialog();
    signal.off();
    body.replaceChildren(...els);
  };
  const line = (text: string, className: string): HTMLParagraphElement => {
    const p = document.createElement('p');
    p.className = className;
    p.textContent = text;
    return p;
  };
  const link = (text: string, href: string, className: string): HTMLAnchorElement => {
    const a = document.createElement('a');
    a.className = `rl-btn ${className}`;
    a.href = href;
    a.textContent = text;
    return a;
  };
  const actions = (...els: HTMLElement[]): HTMLElement => {
    const row = document.createElement('div');
    row.className = 'rl-versus__public-actions';
    row.append(...els);
    return row;
  };

  /** "Play the computer": the queue socket is CLOSED, then the skirmish opens with the ticked side and one ticked map. */
  const playComputer = (): void => {
    if (disposed) return;
    stopTicker();
    drop(true);
    const pick = computerPick(prefs);
    deps.navigate(routes.skirmish(pick ?? {}));
  };
  const computerButton = (key: string): HTMLButtonElement => {
    const b = button(t(key), 'rl-versus__public-cpu');
    b.addEventListener('click', playComputer);
    return b;
  };

  // --- signed out ---------------------------------------------------------------------------------------------------------------
  const signedOut = (): void => {
    stopTicker();
    drop(false);
    show(
      line(t('versus.public.signedOut.lead'), 'rl-versus__public-lead'),
      actions(
        link(t('versus.public.signedOut.signIn'), routes.profile(), 'rl-versus__public-signin'),
        link(t('versus.public.cpu'), routes.skirmish(), 'rl-versus__public-cpu'),
        link(t('versus.public.friend'), routes.versus(), 'rl-versus__public-friend'),
      ),
    );
  };

  // --- Set up -------------------------------------------------------------------------------------------------------------------
  const setup = (m: PublicMember): void => {
    stopTicker();
    const seen = document.createElement('section');
    seen.className = 'rl-versus__public-seen';
    seen.appendChild(line(t('versus.public.setup.seen', { record: String(m.showRecord) }), 'rl-versus__public-lead'));
    const dl = document.createElement('dl');
    dl.className = 'rl-versus__public-who';
    for (const [key, value, cls] of [['versus.public.setup.name', m.displayName, 'rl-versus__public-name'], ['versus.public.setup.id', m.publicId, 'rl-versus__public-id']] as const) {
      const dt = document.createElement('dt');
      dt.textContent = t(key);
      const dd = document.createElement('dd');
      dd.className = cls;
      // The member's own text: a text node, never markup.
      dd.textContent = value;
      dl.append(dt, dd);
    }
    seen.append(dl, link(t('versus.public.setup.profile'), routes.profile(), 'rl-versus__public-profile'));

    const sides = document.createElement('fieldset');
    sides.className = 'rl-versus__sides rl-versus__public-sides';
    const sidesLegend = document.createElement('legend');
    sidesLegend.className = 'rl-versus__label';
    sidesLegend.textContent = t('versus.public.setup.sides');
    sides.appendChild(sidesLegend);
    const sideBoxes = new Map<QueueSide, HTMLInputElement>();
    for (const side of QUEUE_SIDES) {
      const label = document.createElement('label');
      label.className = 'rl-versus__side';
      label.dataset.side = side;
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'rl-versus__side-radio';
      box.value = side;
      box.checked = prefs.sides.includes(side);
      box.addEventListener('change', () => {
        prefs = { ...prefs, sides: QUEUE_SIDES.filter((s) => sideBoxes.get(s)?.checked === true) };
        changed();
      });
      sideBoxes.set(side, box);
      const name = document.createElement('span');
      name.className = 'rl-versus__side-name';
      name.textContent = factionName(side);
      const reach = document.createElement('span');
      reach.className = 'rl-versus__public-reach';
      reach.textContent = t('versus.public.side.reach', { side: factionName(side), n: sideReach(side, CASUAL_MAPS) });
      label.append(box, name, reach);
      sides.appendChild(label);
    }

    const maps = document.createElement('fieldset');
    maps.className = 'rl-versus__maps rl-versus__public-maps';
    const mapsLegend = document.createElement('legend');
    mapsLegend.className = 'rl-versus__label';
    mapsLegend.textContent = t('versus.public.setup.maps');
    maps.appendChild(mapsLegend);
    const mapBoxes = new Map<CasualMap, HTMLInputElement>();
    for (const id of CASUAL_MAPS) {
      const label = document.createElement('label');
      label.className = 'rl-versus__tile';
      label.dataset.map = id;
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'rl-versus__map-radio';
      box.value = id;
      box.checked = prefs.maps.includes(id);
      box.addEventListener('change', () => {
        prefs = { ...prefs, maps: CASUAL_MAPS.filter((x) => mapBoxes.get(x)?.checked === true) };
        changed();
      });
      mapBoxes.set(id, box);
      const text = document.createElement('span');
      text.className = 'rl-versus__tile-text';
      const name = document.createElement('span');
      name.className = 'rl-versus__tile-name';
      // The map's name is data (`map.name`, the locale overlay's when one ships), as on the host screen.
      name.textContent = splitMapLabel(deps.maps.find((x) => x.id === id)?.label ?? id).name;
      const sub = document.createElement('span');
      sub.className = 'rl-versus__tile-sub';
      sub.textContent = t('versus.lobby.map.pairing', { both: String(sidePlays('sarim', id)) });
      text.append(name, sub);
      label.append(box, mapPicture(id, 'rl-versus__pic--thumb', null), text);
      maps.appendChild(label);
    }

    const notice = line(t('versus.public.notice'), 'rl-versus__public-notice');
    const go = stamp(t('versus.public.search'), 'rl-versus__public-search');
    const why = messageLine('rl-versus__public-why');
    // An account under 24 hours old is told so BEFORE the button, with the time public matches open for it; until then the button would
    // only fetch the server's refusal. It comes alive by itself at that time, and the server still decides.
    const opens = m.publicFrom;
    const tooNew = (): boolean => opens !== undefined && now() < opens;
    const age = line('', 'rl-versus__public-age');
    const paint = (): void => {
      const ok = feasible(prefs);
      go.disabled = !ok || tooNew();
      why.textContent = ok ? '' : t('versus.public.setup.none');
      age.hidden = !tooNew();
      if (opens !== undefined && tooNew()) age.textContent = ageLine(opens, now());
    };
    const changed = (): void => {
      writePrefs(deps.storage, prefs);
      paint();
    };
    go.addEventListener('click', () => {
      if (feasible(prefs)) search();
    });
    show(seen, sides, maps, notice, age, actions(go, computerButton('versus.public.cpu')), why);
    if (tooNew()) startTicker(() => { paint(); if (!tooNew()) stopTicker(); });
    else paint();
  };

  // --- Searching ----------------------------------------------------------------------------------------------------------------
  const searching = (): void => {
    const title = line(t('versus.public.search.title'), 'rl-versus__public-lead');
    const waited = line('', 'rl-versus__public-waited');
    const band = line(stageWords, 'rl-versus__public-band');
    const count = line(countWords, 'rl-versus__public-count');
    const cancel = button(t('versus.public.search.cancel'), 'rl-versus__public-cancel');
    cancel.addEventListener('click', () => {
      stopTicker();
      drop(true);
      if (member !== null) setup(member);
    });
    const cpu = computerButton('versus.public.search.cpu');
    cpu.hidden = true;
    show(title, waited, band, count, actions(cancel, cpu));
    paintSearch = (): void => {
      band.textContent = stageWords;
      count.textContent = countWords;
    };
    startTicker(() => {
      const s = Math.max(0, Math.floor((now() - searchStart) / 1000));
      waited.textContent = s < 60 ? t('versus.public.search.waited.s', { s }) : t('versus.public.search.waited.m', { m: Math.floor(s / 60), s: s % 60 });
      if (now() - searchStart >= COMPUTER_OFFER_MS) cpu.hidden = false;
    });
  };

  // --- Found --------------------------------------------------------------------------------------------------------------------
  const found = (c: Conn, deadline: number): void => {
    paintSearch = null;
    const at = now();
    const left = deadline - at;
    const ends = at + (left > 0 && left <= FOUND_WINDOW_MS ? left : FOUND_WINDOW_MS);
    const title = line(t('versus.public.found.title'), 'rl-versus__public-lead');
    const countdown = line('', 'rl-versus__public-countdown');
    const accept = stamp(t('versus.public.found.accept'), 'rl-versus__public-accept');
    const decline = button(t('versus.public.found.decline'), 'rl-versus__public-decline');
    const status = messageLine('rl-versus__public-status');
    accept.addEventListener('click', () => {
      if (conn !== c) return;
      send(c, { t: 'accept' });
      signal.off();
      accept.disabled = true;
      decline.disabled = true;
      status.textContent = t('versus.public.found.accepted');
    });
    decline.addEventListener('click', () => {
      if (conn !== c || dialog !== null) return;
      const d = confirmDialog(stage, {
        title: t('versus.public.found.decline.title'),
        body: t('versus.public.found.decline.body'),
        confirm: t('versus.public.found.decline.confirm'),
        danger: true,
      });
      dialog = d;
      void d.answer.then((yes) => {
        if (dialog === d) dialog = null;
        if (!yes || disposed || conn !== c) return;
        send(c, { t: 'decline' });
        signal.off();
        accept.disabled = true;
        decline.disabled = true;
      });
    });
    show(title, countdown, actions(accept, decline), status);
    signal.on(t('versus.public.found.tab'));
    startTicker(() => {
      const s = Math.max(0, Math.ceil((ends - now()) / 1000));
      countdown.textContent = s > 0 ? t('versus.public.found.countdown', { s }) : t('versus.public.found.lapsed');
      if (s === 0) {
        signal.off();
        accept.disabled = true;
        decline.disabled = true;
      }
    });
  };

  // --- Closed -------------------------------------------------------------------------------------------------------------------
  /** `fromHold`: Closed drawn again from a held limit, which keeps its first hold rather than starting another. */
  const closed = (reason: ShownReason, until?: number, fromHold = false, ms?: number): void => {
    stopTicker();
    paintSearch = null;
    drop(false);
    if (reason === 'signin') { holdFor(null); signedOut(); return; }
    if (!fromHold && until !== undefined && (reason === 'cooldown' || reason === 'cap' || reason === 'daily' || reason === 'locked')) {
      heldUntil = { reason, until, holdEnd: ms !== undefined ? now() + Math.min(ms, HELD_MAX_MS) : Math.min(until, now() + HELD_FALLBACK_MS) };
    }
    // "Search again keeps nothing" after the ceiling (§5.3).
    if (reason === 'idle') heldRequeue = null;
    const els: HTMLElement[] = [];
    if (RETRYABLE.has(reason) && member !== null) {
      const again = button(t('versus.public.closed.again'), 'rl-versus__public-again');
      const who = member;
      again.addEventListener('click', () => setup(who));
      els.push(again);
    }
    if (reason === 'build') {
      const reload = button(t('versus.public.closed.reload'), 'rl-versus__public-reload');
      reload.addEventListener('click', () => deps.reload());
      els.push(reload);
    } else {
      els.push(computerButton('versus.public.cpu'));
    }
    els.push(link(t('versus.public.friend'), routes.versus(), 'rl-versus__public-friend'));
    // A cooldown's minutes are counted to the hold's end on this clock, so the words and the next socket agree on a skewed clock;
    // a cap's or a daily limit's time of day is the server's own (`clockTime`) and needs no clamp. A long `locked` keeps its until.
    const shownUntil = reason === 'cooldown' && until !== undefined && heldUntil !== null ? heldUntil.holdEnd : until;
    const why = line(reasonLine(reason, shownUntil, now()), 'rl-versus__public-reason');
    why.dataset.reason = reason;
    // After a free miss a search is open to the player at once, so the title "No public match right now" is not said.
    show(...(reason === 'missed' ? [] : [line(t('versus.public.closed.title'), 'rl-versus__public-lead')]), why, actions(...els));
  };

  // --- the socket -------------------------------------------------------------------------------------------------------------
  const onMessage = (c: Conn, m: QueueServerMsg): void => {
    switch (m.t) {
      case 'queued':
        heldRequeue = m.requeue ?? null;
        countWords = m.others === undefined ? '' : countLabel(m.others);
        paintSearch?.();
        return;
      case 'count':
        countWords = countLabel(m.others);
        paintSearch?.();
        return;
      case 'band':
        stageWords = bandLabel(m.stage);
        paintSearch?.();
        return;
      case 'found':
        found(c, m.deadline);
        return;
      case 'requeued':
        searching();
        return;
      case 'matched': {
        heldRequeue = m.requeue;
        stopTicker();
        paintSearch = null;
        // The server has closed the entry: nothing to say, the socket just goes.
        drop(false);
        show(line(t('versus.public.matched'), 'rl-versus__public-lead'));
        deps.enterRoom({ code: m.code, seat: m.seat, ticket: m.ticket }, leaving.signal).catch((err: unknown) => {
          // A room that refuses this build is an update, said as the queue's own `build` is: "Reload to update".
          if (!disposed) closed(err instanceof RoomRefused && err.reason === 'build' ? 'build' : 'room');
        });
        return;
      }
      case 'closed':
        closed(m.reason, m.until, false, m.ms);
        return;
    }
  };

  /** True while `search` re-reads the member: a second press then does nothing. */
  let rereading = false;
  /** Search pressed: the member is read again before any join (GH-2714). An account change in another tab swaps the cookie under
   *  this screen, and the held token and limit are the old member's: they must never ride the new member's join (the server refuses
   *  it anyway). A different member goes back to Set up, drawn for them; none (or a failed read) is signed out; the same one joins,
   *  if the ticks are still feasible: Set up stays live while the read is out, and a join with no feasible pairing is never sent. */
  const search = (): void => {
    if (disposed || conn !== null || member === null || rereading) return;
    const was = member;
    rereading = true;
    deps.member().then(usable, () => null).then((m) => {
      rereading = false;
      if (disposed) return;
      holdFor(m);
      member = m;
      if (m === null) signedOut();
      else if (m.publicId !== was.publicId) setup(m);
      else if (feasible(prefs)) join();
    });
  };

  const join = (): void => {
    if (heldUntil !== null && heldUntil.holdEnd > now()) { closed(heldUntil.reason, heldUntil.until, true); return; }
    heldUntil = null;
    const msg: QueueClientMsg = { t: 'join', build: deps.build, sides: [...prefs.sides], maps: [...prefs.maps], ...(heldRequeue === null ? {} : { requeue: heldRequeue }) };
    const c: Conn = { s: deps.openSocket(queueUrl(deps.origin)), open: false, shut: false };
    conn = c;
    c.s.onopen = () => {
      if (disposed || conn !== c) return;
      c.open = true;
      send(c, msg);
    };
    c.s.onmessage = (ev) => {
      // A message after the screen is gone, or from a socket it no longer holds, is dropped: a late `matched` opens no room.
      if (disposed) return;
      if (conn !== c) return;
      const m = parseQueueMsg(ev.data);
      if (m !== null) onMessage(c, m);
    };
    c.s.onclose = () => {
      if (disposed || conn !== c) return;
      conn = null;
      c.shut = true;
      // Closed before any word, or dropped mid-search with no `closed`: the matchmaker could not be reached.
      closed('unreachable');
    };
    searchStart = now();
    stageWords = bandLabel(0);
    countWords = '';
    searching();
  };

  // --- mount ----------------------------------------------------------------------------------------------------------------------
  show(line(t('versus.public.checking'), 'rl-versus__public-lead'));
  deps.member().then(
    (read) => {
      if (disposed) return;
      const m = usable(read);
      member = m;
      holdFor(m);
      if (m === null) signedOut();
      // The member was read this moment, so this search needs no second read. A held cooldown or limit still shows Closed (`join`).
      else if (deps.searchNow === true && feasible(prefs)) join();
      else setup(m);
    },
    () => {
      if (disposed) return;
      holdFor(null);
      signedOut();
    },
  );

  stage.appendChild(wrap);
  return () => {
    if (disposed) return;
    disposed = true;
    leaving.abort();
    stopTicker();
    closeDialog();
    signal.off();
    // `leave`, then the socket closed. The screen's `conn` is left as it was: a message already on its way consults `disposed`.
    if (conn !== null) shut(conn, true);
    wrap.remove();
  };
}
