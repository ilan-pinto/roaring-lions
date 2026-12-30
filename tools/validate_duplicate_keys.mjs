// A key written twice in one JSON object. `JSON.parse` keeps the LAST value and says nothing, so an edit to the first copy of a
// player-facing string changes nothing on screen, and every check that reads the parsed document is blind to it. Two pull requests
// that add the same key in different places merge without a conflict, which is how en.json came to hold five of them.
// validate_data.mjs runs this over the TEXT of every locale file: packages/app/src/i18n/*.json and data/locales/**.

/**
 * Every key a JSON text writes twice in the same object, as `{ path, first, line }`: `path` is the array of keys and array indexes down to
 * the key, `first` and `line` the 1-based lines of its first writing and of the repeat. Keys are compared decoded (`"\u0061"` is `"a"`).
 * The text must parse; `JSON.parse` is asked first and throws its own error if it does not.
 */
export function duplicateKeys(text) {
  JSON.parse(text);
  const out = [];
  // One frame an open container: an object holds the keys seen (key -> line) and the key being read, an array its index.
  const stack = [];
  const path = () => stack.map((f) => (f.keys ? f.key : f.index));
  let line = 1;
  let last = null; // the string just read, a key if a colon follows
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const top = stack.at(-1);
    if (c === '\n') line++;
    else if (c === '"') {
      const start = i;
      for (i++; text[i] !== '"'; i++) if (text[i] === '\\') i++;
      last = JSON.parse(text.slice(start, i + 1));
    } else if (c === ':') {
      top.key = last;
      const first = top.keys.get(last);
      if (first === undefined) top.keys.set(last, line);
      else out.push({ path: path(), first, line });
    } else if (c === '{') stack.push({ keys: new Map(), key: '' });
    else if (c === '[') stack.push({ index: 0 });
    else if (c === '}' || c === ']') stack.pop();
    else if (c === ',' && !top.keys) top.index++;
  }
  return out;
}

/** The failures of one file, by its text. A file that does not parse gives none: the schema gate names it already. */
export function duplicateKeyFailures(file, text) {
  let found;
  try {
    found = duplicateKeys(text);
  } catch {
    return [];
  }
  return found.map(({ path, first, line }) => `${file}:${line}: key ${path.map((k) => JSON.stringify(k)).join(' > ')} is written twice (first on line ${first}); only the last one is read`);
}
