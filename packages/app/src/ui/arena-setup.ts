/**
 * The DEV-only `/arena` screen (GH-954 W2): set up an AI-vs-AI run and start it, then go and watch it. It talks to
 * `pnpm arena --serve` (`tools/src/net/arena-serve.ts`, `arena-control.ts`) and to nothing else. This module is
 * reached only by a dynamic `import()` inside `import.meta.env.DEV` in `main.ts`, so a production build has no route,
 * API path, key header or setup module (`tools/src/net/arena-build.test.ts` builds the app and pins that).
 *
 * The optional private API token (the lead's amendment of D-W6): a `type=password` field that asks the browser to
 * remember nothing (`autocomplete=new-password`: browsers ignore `off` on a password field). Its
 * value is read once, when Start is pressed, into the body of that one POST; the field is emptied as soon as the
 * server has taken the run. Nothing here keeps it in a variable, storage, a URL, a log or the DOM after that, and
 * leaving the screen empties it too (the disposer). The server holds it in memory for that run only.
 *
 * Every string the screen shows goes through `t()`. Map and player names are data (the catalogue's and the presets
 * file's own words). The disposer removes the poll, aborts what is in flight and removes its own root, never the host's
 * other nodes. The status poll asks one request at a time, each with a deadline, and never paints an older answer (GH-2523).
 */
import { flagSetupFor, flagSetupRoom, matchCapTicksOf, matchupAllowed, MATCHUPS, winModeField, winModesOffered, type Matchup } from '@lions/net';
import { flagBlockOf, versusModes } from '@lions/data';
import { t } from '../i18n/t';
import { pointsExplainer } from './points-explainer';
import { fetchPlayers, fetchStatus, SetupRefused, startRun, stopRun, type PlayerRow, type StartRequest, type StatusView, type UsageView } from '../net/arena-setup-api';
import type { Disposer } from '../shell/router';

export interface ArenaSetupDeps {
  /** The run's key from the URL fragment; null: the page was not opened from the printed link. */
  key: string | null;
  fetch: typeof fetch;
  /** The maps a versus room is offered on (`versusMaps()`), in catalogue order. */
  maps: readonly { id: string; label: string }[];
  /** Go to the watch screen. */
  watch(): void;
  /** GH-954 W3: go to the saved results. Absent: no button. */
  results?(): void;
  /** For a spec. */
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (h: unknown) => void;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (h: unknown) => void;
}

export const STATUS_MS = 1000;
/** GH-2523: how long one status request may take before it is given up; the next tick asks again. */
export const STATUS_DEADLINE_MS = 5000;
export const SETUP_DEFAULTS = { seeds: 1, pace: 60, roundWallMs: 120_000, capTicks: 12_000 } as const;

const MATCHUP_KEY: Readonly<Record<Matchup, string>> = {
  mirror: 'arena.setup.matchup.mirror',
  kdf: 'arena.setup.matchup.kdf',
  sarim: 'arena.setup.matchup.sarim',
};

/** The message key for a server error code. An unknown code is the general one. */
export function errorKey(status: number, code: string | null): string {
  if (status === 409) return 'arena.setup.err.busy';
  if (status === 0) return 'arena.setup.err.noServer';
  if (status === 403 || status === 421) return 'arena.setup.err.refused';
  switch (code) {
    case 'bad_player': return 'arena.setup.err.player';
    case 'bad_judge': return 'arena.setup.err.judge';
    case 'bad_map': case 'map_refused': return 'arena.setup.err.map';
    case 'bad_matchup': return 'arena.setup.err.matchup';
    case 'bad_mode': return 'arena.setup.err.mode';
    case 'bad_number': case 'bad_args': return 'arena.setup.err.number';
    case 'bad_token': return 'arena.setup.err.token';
    default: return 'arena.setup.err.bad';
  }
}

const fmtInt = (n: number): string => Math.round(n).toLocaleString('en');
const fmtOpt = (n: number | null): string => (n === null ? t('arena.setup.unknown') : fmtInt(n));
const fmtCost = (n: number | null): string => (n === null ? t('arena.setup.unknown') : t('arena.setup.cost', { usd: n.toFixed(4) }));

/** One game's verdict in words. The winner's name is the player's own. */
export function resultText(g: { outcome: string; by: string; players: readonly [string, string] }): string {
  if (g.outcome === 'seat0' || g.outcome === 'seat1') return t('arena.setup.result.won', { name: g.players[g.outcome === 'seat0' ? 0 : 1], by: g.by });
  return g.outcome === 'draw' ? t('arena.setup.result.draw', { by: g.by }) : t('arena.setup.result.void', { by: g.by });
}

/** Both players' spend in one game, as one cell each; null: that player said nothing. */
export function usageCells(u: UsageView | null): [string, string, string] {
  if (u === null) return [t('arena.setup.unknown'), t('arena.setup.unknown'), t('arena.setup.unknown')];
  return [
    t('arena.setup.tokens', { input: fmtInt(u.inputTokens), output: fmtInt(u.outputTokens) }),
    t('arena.setup.cache', { written: fmtOpt(u.cacheCreationInputTokens), read: fmtOpt(u.cacheReadInputTokens) }),
    fmtCost(u.costUsd),
  ];
}

let nextId = 0;

export function showArenaSetup(host: HTMLElement, deps: ArenaSetupDeps): Disposer {
  const setIv = deps.setInterval ?? ((fn: () => void, ms: number): unknown => setInterval(fn, ms));
  const clearIv = deps.clearInterval ?? ((h: unknown): void => { clearInterval(h as ReturnType<typeof setInterval>); });
  const setTo = deps.setTimeout ?? ((fn: () => void, ms: number): unknown => setTimeout(fn, ms));
  const clearTo = deps.clearTimeout ?? ((h: unknown): void => { clearTimeout(h as ReturnType<typeof setTimeout>); });
  const ac = new AbortController();
  let disposed = false;
  let timer: unknown = null;
  let busy = false;
  /** The players have been read: before that there is nothing to start. */
  let loaded = false;
  let players: PlayerRow[] = [];
  let status: StatusView | null = null;

  const root = document.createElement('section');
  root.className = 'rl-arena-setup';
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const title = el('h1', 'rl-arena-setup__title', t('arena.setup.title'));
  const blurb = el('p', 'rl-arena-setup__blurb', t('arena.setup.blurb'));
  const message = el('p', 'rl-arena-setup__message');
  message.setAttribute('role', 'status');
  message.setAttribute('aria-live', 'polite');
  const say = (text: string, bad = false): void => {
    message.textContent = text;
    message.classList.toggle('rl-bad', bad);
  };
  root.append(title, blurb, message);
  host.appendChild(root);

  if (deps.key === null) {
    say(t('arena.setup.noKey'), true);
    // GH-2523: its own root only, never the host's other nodes (a newer screen's, on the router's stale path).
    return () => { if (!disposed) { disposed = true; root.remove(); } };
  }
  const key = deps.key;
  const api = { fetch: deps.fetch, key, signal: ac.signal };

  // --- the form ----------------------------------------------------------------------------------------------
  const grid = el('div', 'rl-arena-setup__grid');
  const field = (label: string, control: HTMLElement, hint?: string): HTMLElement => {
    const wrap = el('div', 'rl-arena-setup__field');
    const id = `rl-arena-setup-${nextId++}`;
    control.id = id;
    const lab = el('label', 'rl-arena-setup__label', label);
    lab.htmlFor = id;
    wrap.append(lab, control);
    if (hint !== undefined) {
      const h = el('span', 'rl-arena-setup__hint', hint);
      control.setAttribute('aria-describedby', `${id}-hint`);
      h.id = `${id}-hint`;
      wrap.appendChild(h);
    }
    return wrap;
  };
  const select = (): HTMLSelectElement => el('select', 'rl-arena-setup__control');
  const option = (value: string, text: string): HTMLOptionElement => {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = text;
    return o;
  };
  const number = (min: number, max: number, value: number, step = 1): HTMLInputElement => {
    const i = el('input', 'rl-arena-setup__control');
    i.type = 'number';
    i.min = String(min);
    i.max = String(max);
    i.step = String(step);
    i.value = String(value);
    return i;
  };

  const mapSel = select();
  for (const m of deps.maps) mapSel.appendChild(option(m.id, m.label));
  if (deps.maps.some((m) => m.id === 'tel_marum')) mapSel.value = 'tel_marum';
  const matchupSel = select();
  // GH-976 P3: how the match is won. Only the modes the lobby offers on this map and matchup (`winModesOffered`) are in the
  // list at all, and the server asks the Worker's own question again (`refusalOf`), so a stale pick is dropped, not sent.
  const modeSel = select();
  const aSel = select();
  const bSel = select();
  const judgeSel = select();
  const seeds = number(1, 200, SETUP_DEFAULTS.seeds);
  const pace = number(20, 1200, SETUP_DEFAULTS.pace);
  const wall = number(1000, 600_000, SETUP_DEFAULTS.roundWallMs, 1000);
  /** The cap of the room this form would open (GH-976 R0.8): the map's, or 30 minutes in a flag room that plays the set-up rules. */
  const capOf = (): number => {
    const winMode = winModeField(modeSel.value);
    return matchCapTicksOf({ map: mapSel.value, winMode, flagSetup: flagSetupFor(mapSel.value, winMode) });
  };
  const cap = number(1, capOf(), SETUP_DEFAULTS.capTicks);
  /** The cap follows the mode until the person types in it: a win mode's game runs longer than the 12,000-tick default. */
  let capEdited = false;
  cap.addEventListener('input', () => { capEdited = true; });
  // The private API token. Never a hidden field, never remembered: see the file header.
  const token = el('input', 'rl-arena-setup__control rl-arena-setup__token');
  token.type = 'password';
  // `off` is ignored on a password field by the browsers that offer to save it; `new-password` is the value they honour.
  token.autocomplete = 'new-password';
  token.spellcheck = false;
  token.maxLength = 512;
  token.setAttribute('autocapitalize', 'off');

  const fillMatchups = (): void => {
    const keep = matchupSel.value;
    matchupSel.replaceChildren();
    for (const m of MATCHUPS) if (matchupAllowed(m, mapSel.value)) matchupSel.appendChild(option(m, t(MATCHUP_KEY[m])));
    if ([...matchupSel.options].some((o) => o.value === keep)) matchupSel.value = keep;
    cap.max = String(capOf());
    if (Number(cap.value) > capOf()) cap.value = String(capOf());
  };
  const modeHint = el('span', 'rl-arena-setup__hint');
  const fillModes = (): void => {
    const keep = modeSel.value;
    const offered = winModesOffered(mapSel.value, (matchupSel.value || 'mirror') as Matchup);
    modeSel.replaceChildren(option('annihilation', t('versus.win.annihilation')), ...offered.map((m) => option(m, t(`versus.win.${m}`))));
    modeSel.value = [...modeSel.options].some((o) => o.value === keep) ? keep : 'annihilation';
    // Nothing offered here: the control is not drawn (the lobby's rule), the run is annihilation.
    modeField.hidden = offered.length === 0;
    const file = versusModes[mapSel.value];
    // GH-976 R0.22: the hold comes through the one reader, for the rules a room on this map would play.
    const hold = file !== undefined && file.modes.flag !== undefined ? flagBlockOf(file, flagSetupRoom({ winMode: 'flag', flagSetup: flagSetupFor(mapSel.value, 'flag') })).holdS : 0;
    const pointsRules = modeSel.value === 'points' ? file?.modes.points : undefined;
    modeHint.textContent = pointsRules !== undefined ? pointsExplainer(pointsRules) : t(`versus.win.${modeSel.value}.hint`, { target: file?.modes.points?.target ?? 0, hold });
    cap.max = String(capOf());
    if (!capEdited) cap.value = String(modeSel.value === 'annihilation' ? Math.min(SETUP_DEFAULTS.capTicks, capOf()) : capOf());
    // A typed cap is left alone, but never above the new maximum (GH-1079): a mode change can lower it, as a map change can.
    else if (Number(cap.value) > capOf()) cap.value = String(capOf());
  };
  mapSel.addEventListener('change', () => { fillMatchups(); fillModes(); });
  matchupSel.addEventListener('change', fillModes);
  modeSel.addEventListener('change', fillModes);
  fillMatchups();

  const fillPlayers = (): void => {
    const keepA = aSel.value;
    const keepB = bSel.value;
    const keepJ = judgeSel.value;
    for (const s of [aSel, bSel, judgeSel]) s.replaceChildren();
    judgeSel.appendChild(option('', t('arena.setup.judge.none')));
    for (const p of players) {
      if (p.kind !== 'judge') { aSel.appendChild(option(p.id, p.label)); bSel.appendChild(option(p.id, p.label)); }
      if (p.kind === 'judge' || p.kind === 'model_judge') judgeSel.appendChild(option(p.id, p.label));
    }
    const has = (s: HTMLSelectElement, v: string): boolean => [...s.options].some((o) => o.value === v);
    aSel.value = has(aSel, keepA) ? keepA : has(aSel, 'rush') ? 'rush' : (aSel.options[0]?.value ?? '');
    bSel.value = has(bSel, keepB) ? keepB : has(bSel, 'passive') ? 'passive' : (bSel.options[0]?.value ?? '');
    judgeSel.value = has(judgeSel, keepJ) ? keepJ : '';
  };

  const modeField = field(t('arena.setup.mode'), modeSel);
  modeField.appendChild(modeHint);
  fillModes();
  grid.append(
    field(t('arena.setup.map'), mapSel),
    field(t('arena.setup.matchup'), matchupSel),
    modeField,
    field(t('arena.setup.playerA'), aSel),
    field(t('arena.setup.playerB'), bSel),
    field(t('arena.setup.seeds'), seeds, t('arena.setup.seeds.hint')),
    field(t('arena.setup.pace'), pace, t('arena.setup.pace.hint')),
    field(t('arena.setup.wall'), wall, t('arena.setup.wall.hint')),
    field(t('arena.setup.cap'), cap, t('arena.setup.cap.hint')),
    field(t('arena.setup.judge'), judgeSel, t('arena.setup.judge.hint')),
    field(t('arena.setup.token'), token, t('arena.setup.token.hint')),
  );

  const actions = el('div', 'rl-arena-setup__actions');
  const startBtn = el('button', 'rl-arena-setup__start', t('arena.setup.start'));
  startBtn.type = 'button';
  const stopBtn = el('button', 'rl-arena-setup__stop', t('arena.setup.stop'));
  stopBtn.type = 'button';
  const watchBtn = el('button', 'rl-arena-setup__watch', t('arena.setup.watch'));
  watchBtn.type = 'button';
  const resultsBtn = el('button', 'rl-arena-setup__watch', t('arena.setup.results'));
  resultsBtn.type = 'button';
  resultsBtn.hidden = deps.results === undefined;
  resultsBtn.addEventListener('click', () => { if (!disposed) deps.results?.(); });
  actions.append(startBtn, watchBtn, stopBtn, resultsBtn);
  root.append(grid, actions);

  // --- the status ----------------------------------------------------------------------------------------------
  const panel = el('div', 'rl-arena-setup__status');
  panel.hidden = true;
  const stateLine = el('p', 'rl-arena-setup__state');
  const runLine = el('p', 'rl-arena-setup__run');
  const errorLine = el('p', 'rl-arena-setup__error rl-bad');
  const table = el('table', 'rl-arena-setup__table');
  const totalsTable = el('table', 'rl-arena-setup__table rl-arena-setup__totals');
  panel.append(stateLine, runLine, errorLine, table, totalsTable);
  root.appendChild(panel);

  const head = (cells: string[]): HTMLTableRowElement => {
    const tr = document.createElement('tr');
    for (const c of cells) tr.appendChild(el('th', '', c));
    return tr;
  };
  const row = (cells: string[]): HTMLTableRowElement => {
    const tr = document.createElement('tr');
    for (const c of cells) tr.appendChild(el('td', '', c));
    return tr;
  };

  const paint = (): void => {
    const s = status;
    const running = s !== null && (s.state === 'running' || s.state === 'stopping');
    startBtn.disabled = !loaded || busy || running;
    stopBtn.disabled = busy || !running || s?.state === 'stopping';
    watchBtn.hidden = !running;
    for (const c of [mapSel, matchupSel, modeSel, aSel, bSel, judgeSel, seeds, pace, wall, cap, token]) c.disabled = running;
    panel.hidden = s === null || s.state === 'idle';
    if (s === null || s.state === 'idle') return;
    stateLine.textContent = t('arena.setup.state', { state: s.state });
    runLine.textContent = s.run === null ? '' : t('arena.setup.run', { a: s.run.a, b: s.run.b, map: s.run.map, seeds: s.run.seeds }) + (s.game === null ? '' : ` ${t('arena.setup.game', { n: s.game.n, of: s.game.of })}`);
    errorLine.textContent = s.error ?? '';
    errorLine.hidden = s.error === null;
    table.replaceChildren();
    if (s.games.length > 0) {
      table.appendChild(head([t('arena.setup.col.game'), t('arena.setup.col.players'), t('arena.setup.col.result'), t('arena.setup.col.tokens'), t('arena.setup.col.cache'), t('arena.setup.col.cost')]));
      for (const g of s.games) {
        // One row per player: what each said it spent in that game. A scripted player says nothing.
        for (const seat of [0, 1] as const) {
          const [tok, cache, cost] = usageCells(g.usage[seat]);
          table.appendChild(row([seat === 0 ? String(g.n) : '', g.players[seat], seat === 0 ? resultText(g) : '', tok, cache, cost]));
        }
      }
    }
    totalsTable.replaceChildren();
    const totals = s.totals;
    if (totals !== null) {
      totalsTable.appendChild(head([t('arena.setup.col.runTotal'), t('arena.setup.col.tokens'), t('arena.setup.col.cache'), t('arena.setup.col.cost')]));
      for (const p of totals.players) totalsTable.appendChild(row([p.player, ...usageCells(p.usage)]));
      if (totals.judge !== null) totalsTable.appendChild(row([t('arena.setup.judgeRow'), ...usageCells(totals.judge)]));
      if (totals.all !== null) totalsTable.appendChild(row([t('arena.setup.allRow'), ...usageCells(totals.all)]));
    }
  };

  const refused = (err: unknown): void => {
    if (err instanceof SetupRefused) say(t(errorKey(err.status, err.code)), true);
    else say(t('arena.setup.err.noServer'), true);
  };

  // GH-2523: one status request at a time, each with a deadline, and never an older answer painted. A tick while a request is out
  // is skipped (on a slow server they used to pile up and answer out of order). `floor` is the oldest request whose answer may
  // still paint: it moves past each answer painted, and past every request asked before a Stop or a refused Start, whose answer
  // would describe the run as it was (a stale "running" re-enabled Stop).
  let asked = 0;
  let floor = 1;
  let out: { seq: number; ac: AbortController; deadline: unknown } | null = null;
  const poll = async (force = false): Promise<void> => {
    if (disposed) return;
    if (out !== null) {
      if (!force) return;
      out.ac.abort();
    }
    const seq = ++asked;
    const req = new AbortController();
    const mine: { seq: number; ac: AbortController; deadline: unknown } = { seq, ac: req, deadline: null };
    out = mine;
    // Past the deadline the request is given up, as a server that did not answer is (the same words), its answer may no longer
    // paint, and the next tick may ask again even if a fetch ignores the abort.
    mine.deadline = setTo(() => {
      if (out !== mine) return;
      out = null;
      floor = Math.max(floor, seq + 1);
      req.abort();
      if (!disposed) say(t('arena.setup.err.noServer'), true);
    }, STATUS_DEADLINE_MS);
    try {
      const s = await fetchStatus({ ...api, signal: req.signal });
      if (disposed || seq < floor) return;
      floor = seq + 1;
      status = s;
      paint();
    } catch (err) {
      // A request the page dropped says nothing: a stale one (asked before a Stop, a refused Start or the answer painted after it,
      // or given up at its deadline, which says so itself) is below `floor`, and the page that left is `disposed`. `call()` turns
      // an abort into a SetupRefused, never a DOMException, so `floor` is what keeps "no server" off the page here.
      if (!disposed && seq >= floor && !(err instanceof DOMException)) refused(err);
    } finally {
      clearTo(mine.deadline);
      if (out === mine) out = null;
    }
  };
  /** Every request asked so far describes the run as it was: none of their answers may paint. */
  const staleSoFar = (): void => { floor = asked + 1; };

  startBtn.addEventListener('click', () => {
    if (disposed || busy) return;
    const n = (i: HTMLInputElement): number => (/^\d+$/.test(i.value.trim()) ? Number(i.value.trim()) : Number.NaN);
    const body: StartRequest = {
      a: aSel.value, b: bSel.value, map: mapSel.value, matchup: matchupSel.value as Matchup,
      ...(modeSel.value === 'annihilation' ? {} : { mode: modeSel.value }),
      seeds: n(seeds), pace: n(pace), roundWallMs: n(wall), capTicks: n(cap),
      ...(judgeSel.value === '' ? {} : { judge: judgeSel.value }),
      // Read here, once, for this one request. An empty field sends no token at all.
      ...(token.value === '' ? {} : { token: token.value }),
    };
    if (![body.seeds, body.pace, body.roundWallMs, body.capTicks].every(Number.isInteger)) { say(t('arena.setup.err.number'), true); return; }
    busy = true;
    say(t('arena.setup.starting'));
    paint();
    startRun(api, body).then(() => {
      // The server has the run (and its token, if any, in its own memory): the field is emptied at once.
      token.value = '';
      busy = false;
      if (!disposed) deps.watch();
    }, (err: unknown) => {
      busy = false;
      if (disposed) return;
      refused(err);
      staleSoFar();
      void poll(true);
    });
  });
  stopBtn.addEventListener('click', () => {
    if (disposed || busy) return;
    busy = true;
    say(t('arena.setup.stopping'));
    paint();
    stopRun(api).then(() => { busy = false; say(''); staleSoFar(); void poll(true); }, (err: unknown) => { busy = false; if (!disposed) { refused(err); staleSoFar(); void poll(true); } });
  });
  watchBtn.addEventListener('click', () => { if (!disposed) deps.watch(); });

  // --- first load ----------------------------------------------------------------------------------------------
  say(t('arena.setup.loading'));
  startBtn.disabled = true;
  fetchPlayers(api).then((rows) => {
    if (disposed) return;
    players = rows;
    fillPlayers();
    loaded = true;
    say('');
    paint();
    void poll();
  }, (err: unknown) => {
    if (disposed || (err instanceof DOMException)) return;
    refused(err);
  });
  timer = setIv(() => { void poll(); }, STATUS_MS);

  return () => {
    if (disposed) return;
    disposed = true;
    clearIv(timer);
    ac.abort();
    if (out !== null) { clearTo(out.deadline); out.ac.abort(); }
    // The token is never left in a page that is gone.
    token.value = '';
    // GH-2523: its own root only, never the host's other nodes.
    root.remove();
  };
}
