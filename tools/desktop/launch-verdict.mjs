// GH-3193: the pure half of the Windows launch check (launch-check.mjs does the launching). Buffers and plain objects in, a
// buffer or a list of failures out, so tools/src/desktop_launch.test.ts can give every reading an input that fails it.

import { createHash } from 'node:crypto';
import { asarHeaderHash } from './asar-integrity.mjs';
import { ORIGIN } from './policy.mjs';

/** The ways app.asar is changed after packing. Each changed copy must be refused on Windows, in every run (GH-3224). */
export const TAMPER_MODES = Object.freeze(['code', 'header']);

/** The file inside app.asar the two tamper modes aim at: the main process, which every launch must read. */
const TARGET = 'main.mjs';

/**
 * A COPY of `asar` changed after packing. `code` flips the case of one letter inside main.mjs's first comment: the header is
 * untouched and the program would run exactly as before, so only a check of the file's own bytes can stop it. `header`
 * changes one hex digit of main.mjs's recorded hash inside the header: still valid JSON, but the header no longer matches
 * the hash the .exe carries. Throws on an archive it cannot change exactly that way, so a changed copy is never one that
 * was not changed.
 */
export function tamperAsar(asar, mode) {
  if (!TAMPER_MODES.includes(mode)) throw new Error(`tamper: unknown mode ${mode}`);
  if (asar.length < 16 || asar.readUInt32LE(0) !== 4) throw new Error('tamper: not an asar archive');
  const dataStart = 8 + asar.readUInt32LE(4);
  const headerLength = asar.readUInt32LE(12);
  const header = JSON.parse(asar.subarray(16, 16 + headerLength).toString('utf8'));
  const entry = header?.files?.[TARGET];
  if (entry === undefined) throw new Error(`tamper: app.asar has no ${TARGET}`);
  const out = Buffer.from(asar);
  if (mode === 'code') {
    const at = dataStart + Number(entry.offset);
    // `// X...`: the fourth byte is a letter of a comment.
    const lead = out.subarray(at, at + 3).toString('utf8');
    const letter = out[at + 3];
    if (lead !== '// ' || !/[A-Za-z]/.test(String.fromCharCode(letter))) throw new Error(`tamper: ${TARGET} does not start with a comment`);
    out[at + 3] = letter ^ 0x20;
    return out;
  }
  const hash = entry.integrity?.hash;
  if (typeof hash !== 'string' || hash.length === 0) throw new Error(`tamper: ${TARGET} carries no integrity hash`);
  const at = out.subarray(0, 16 + headerLength).indexOf(hash, 16, 'utf8');
  if (at < 0) throw new Error(`tamper: ${TARGET}'s hash is not in the header`);
  out[at] = out[at] === 0x30 ? 0x31 : 0x30;
  return out;
}

/** The four safety readings main.mjs's smoke run makes from inside the page, by the name its `policy` object gives them. */
export const SAFETY_READINGS = Object.freeze(['noNodeInPage', 'permissionsDenied', 'externalOnlyAllowListed', 'navigationRefused']);

/** Failures of one smoke run's RL_SMOKE line. `label` names the run in each message. */
function judgeSmoke(label, r, token, mission) {
  if (r === null || r === undefined) return [`${label}: printed no RL_SMOKE line`];
  const out = [];
  if (r.pass !== true) out.push(`${label}: the smoke run failed${r.reason === undefined ? '' : ` (${r.reason})`}`);
  if (r.webgl2 !== true) out.push(`${label}: WebGL2 is not available`);
  if (typeof r.renderer !== 'string' || r.renderer === '') out.push(`${label}: no WebGL2 driver was read`);
  for (const key of SAFETY_READINGS) if (r.policy?.[key] !== true) out.push(`${label}: safety reading ${key} is not true`);
  if (!Array.isArray(r.networkAttempts) || r.networkAttempts.length !== 0) out.push(`${label}: requests left the bundle: ${JSON.stringify(r.networkAttempts)}`);
  // GH-3198: the whole app's net log, not only the page's requests.
  if (!Array.isArray(r.outsideRequests) || r.outsideRequests.length !== 0) out.push(`${label}: asked for something outside the bundle: ${JSON.stringify(r.outsideRequests ?? r.netLogError ?? null)}`);
  if (r.textInput !== true) out.push(`${label}: text could not be typed into a box`);
  if (!Array.isArray(r.consoleErrors) || r.consoleErrors.length !== 0) out.push(`${label}: console errors: ${JSON.stringify(r.consoleErrors)}`);
  if (r.save?.pass !== true || r.save.value !== token) out.push(`${label}: the save marker read ${JSON.stringify(r.save?.value)}, want ${JSON.stringify(token)}`);
  if (mission) {
    const m = r.mission;
    if (m?.booted !== true || !(m.tickAfter > m.tickBefore) || !(m.units > 0)) out.push(`${label}: the mission did not boot and tick with units: ${JSON.stringify(m ?? null)}`);
  }
  return out;
}

const GAME_TITLE = 'Roaring Lions';

/**
 * GH-3224: why a shipped bundle's RL_DESKTOP_READY line does not show the game; an empty list means it does. The line alone
 * proves little: it is printed for an error page too. `page` is what the page read about itself (main.mjs's `readPage`).
 */
export function pageFailures(ready) {
  if (ready === null) return ['printed no RL_DESKTOP_READY line'];
  const page = ready.page ?? null;
  if (page === null) return ['the loaded page could not be read'];
  const out = [];
  if (page.href !== `${ORIGIN}/`) out.push(`loaded ${JSON.stringify(page.href)}, not the game's own page`);
  if (page.title !== GAME_TITLE) out.push(`the page's title is ${JSON.stringify(page.title)}`);
  if (page.menu !== true) out.push('the game did not draw its menu');
  return out;
}

/** The SHA-256 (hex) of the part `mode` changed, as it is now in `asar`: what Electron computes and prints when it refuses. */
export function changedHash(asar, mode) {
  if (mode === 'header') return asarHeaderHash(asar);
  const entry = JSON.parse(asar.subarray(16, 16 + asar.readUInt32LE(12)).toString('utf8')).files[TARGET];
  const at = 8 + asar.readUInt32LE(4) + Number(entry.offset);
  return createHash('sha256').update(asar.subarray(at, at + entry.size)).digest('hex');
}

/**
 * GH-3224: was a spoiled copy of the shipped bundle refused, and FOR THE REASON IT WAS SPOILED? `why` says it in words either
 * way. A copy that hangs, cannot be started or ends for another cause also shows no game, and is not a refusal.
 *
 * `web` (its web files are gone) must have started, and its page must have said that it is not the game's. `code` and `header`
 * must have ended by themselves, naming an integrity failure with the hash of exactly the part that was changed (`copy.hash`).
 */
export function refusalOf(kind, copy) {
  if (copy === undefined) return { refused: false, why: 'it was never started' };
  const { ready, ended } = copy;
  if (kind === 'web') {
    if (ready === null) return { refused: false, why: `NOT PROVEN: it printed no ready line (${ended}), so its page was never read` };
    const wrong = pageFailures(ready).join('; ');
    if (wrong === '') return { refused: false, why: 'IT PASSED AS THE GAME' };
    if (!ready.page || ready.page.title === GAME_TITLE) return { refused: false, why: `NOT PROVEN: ${wrong}, which does not come from the missing files` };
    return { refused: true, why: `it printed its ready line, but ${wrong}` };
  }
  if (ready !== null) return { refused: false, why: 'THE CHANGED PACKAGE STARTED: the integrity check did not stop it' };
  const { refusal, hash } = copy;
  if (!ended.startsWith('exit ')) return { refused: false, why: `NOT PROVEN: it did not end by itself (${ended})` };
  if (refusal === null) return { refused: false, why: `NOT PROVEN: it ended (${ended}), but nothing in its output names integrity` };
  if (!refusal.includes(hash)) return { refused: false, why: `NOT PROVEN: it ended (${ended}) on an integrity failure that does not name the changed ${kind} (${hash}): ${refusal}` };
  return { refused: true, why: `it ended (${ended}): ${refusal}` };
}

/**
 * Every reason the run is red; an empty list is the only green.
 *
 * reading: { platform, ready, shippedPrintedSmoke, ended: {shipped, write, read}, integrity: [{label, error}], write, read,
 * startLog: {write, read: {outside, error}}, saveFiles, spoiled: {web, code, header: {ready, ended, refusal, hash}}, leftovers,
 * token }
 */
export function judge(reading) {
  const out = pageFailures(reading.ready).map((f) => `the shipped bundle: ${f}`);
  if (reading.ready !== null && reading.ready.smoke !== false) out.push('the shipped bundle reported itself as a smoke bundle');
  if (reading.shippedPrintedSmoke) out.push('the shipped bundle ran the smoke check its environment asked for');
  for (const { label, error } of reading.integrity) if (error !== null) out.push(`${label}: ${error}`);
  out.push(...judgeSmoke('first run', reading.write, reading.token, true));
  out.push(...judgeSmoke('after restart', reading.read, reading.token, false));
  for (const [label, key] of [['first run', 'write'], ['after restart', 'read']]) {
    const log = reading.startLog[key];
    if (!Array.isArray(log?.outside) || log.outside.length !== 0) out.push(`${label}: the log from the program's first moment: ${JSON.stringify(log?.outside ?? log?.error ?? null)}`);
    if (reading.ended[key] !== 'exit 0') out.push(`${label}: the program did not end by itself with exit 0 (${reading.ended[key] ?? 'never started'})`);
  }
  if (!(reading.saveFiles > 0)) out.push('the save folder holds no local storage files after the first run');
  // Electron checks app.asar on Windows and macOS only, so the two changed copies are made on Windows alone.
  for (const kind of ['web', ...(reading.platform.startsWith('win32') ? TAMPER_MODES : [])]) {
    const { refused, why } = refusalOf(kind, reading.spoiled[kind]);
    if (!refused) out.push(`the copy with spoiled ${kind}: ${why}`);
  }
  if (reading.leftovers.length !== 0) out.push(`processes left behind: ${reading.leftovers.join(', ')}`);
  return out;
}

/** The line of Electron's output that names an integrity failure, the one holding `hash` first, or null. */
export function refusalLine(text, hash) {
  const lines = text.split('\n').filter((l) => /integrity/i.test(l));
  const line = lines.find((l) => l.includes(hash)) ?? lines[0];
  return line === undefined ? null : line.trim().slice(0, 500);
}
