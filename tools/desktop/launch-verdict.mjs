// GH-3193: the pure half of the Windows launch check (launch-check.mjs does the launching). Buffers and plain objects in, a
// buffer or a list of failures out, so tools/src/desktop_launch.test.ts can give every reading an input that fails it.

/** What `--tamper` can do to app.asar after packing. `none` is the normal run. */
export const TAMPER_MODES = Object.freeze(['none', 'code', 'header']);

/** The file inside app.asar the two tamper modes aim at: the main process, which every launch must read. */
const TARGET = 'main.mjs';

/**
 * A COPY of `asar` changed after packing. `code` flips the case of one letter inside main.mjs's first comment: the header is
 * untouched and the program would run exactly as before, so only a check of the file's own bytes can stop it. `header`
 * changes one hex digit of main.mjs's recorded hash inside the header: still valid JSON, but the header no longer matches
 * the hash the .exe carries. Throws on an archive it cannot change exactly that way, so a tamper run never passes by
 * changing nothing.
 */
export function tamperAsar(asar, mode) {
  if (mode !== 'code' && mode !== 'header') throw new Error(`tamper: unknown mode ${mode}`);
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

/**
 * The one line a tamper run ends on. A refusal is claimed only when the program ENDED by itself and said why: a hang, a
 * program that could not be started or a silent exit also leaves no ready line, and none of them shows the check working.
 */
function judgeTamper({ tamper, ready, refusal, ended }) {
  if (ready !== null) return `tamper=${tamper}: THE CHANGED PACKAGE STARTED. The integrity check did not stop it.`;
  const how = ended.shipped ?? 'never started';
  if (refusal !== null && how.startsWith('exit ')) return `tamper=${tamper}: the changed package did not start (${how}), as it must not: ${refusal}`;
  return `tamper=${tamper}: NOT PROVEN. No ready line (${how}), but ${refusal === null ? 'nothing in the output names integrity' : 'the program did not end by itself'}: read the output above.`;
}

/**
 * Every reason the run is red; an empty list is the only green. A tamper run is ALWAYS red: either Electron refused the
 * changed package (what the run is for) or it started it (worse), and the message says which.
 *
 * reading: { tamper, platform, ready, shippedPrintedSmoke, refusal, ended: {shipped, write, read},
 * integrity: [{label, error}], write, read, saveFiles, leftovers, token }
 */
export function judge(reading) {
  if (reading.tamper !== 'none') return [judgeTamper(reading)];
  const out = [];
  if (reading.ready === null) out.push('the shipped bundle printed no RL_DESKTOP_READY line');
  else if (reading.ready.smoke !== false) out.push('the shipped bundle reported itself as a smoke bundle');
  if (reading.shippedPrintedSmoke) out.push('the shipped bundle ran the smoke check its environment asked for');
  for (const { label, error } of reading.integrity) if (error !== null) out.push(`${label}: ${error}`);
  out.push(...judgeSmoke('first run', reading.write, reading.token, true));
  out.push(...judgeSmoke('after restart', reading.read, reading.token, false));
  for (const [label, key] of [['first run', 'write'], ['after restart', 'read']]) {
    if (reading.ended[key] !== 'exit 0') out.push(`${label}: the program did not end by itself with exit 0 (${reading.ended[key] ?? 'never started'})`);
  }
  if (!(reading.saveFiles > 0)) out.push('the save folder holds no local storage files after the first run');
  if (reading.leftovers.length !== 0) out.push(`processes left behind: ${reading.leftovers.join(', ')}`);
  return out;
}

/** The line of Electron's output that names an integrity failure, or null. */
export function refusalLine(text) {
  const line = text.split('\n').find((l) => /integrity/i.test(l));
  return line === undefined ? null : line.trim().slice(0, 300);
}
