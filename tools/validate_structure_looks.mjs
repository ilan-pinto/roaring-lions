// GH-3002: data/structure-looks.json names structure types by id, and the schema cannot read data/structures.json. A
// misspelt id would be silently inert: the renderer finds no entry and draws the building's collapse. Its own module
// because validate_data.mjs runs its whole sweep at import time, so a test cannot import it.

/**
 * Every look whose key is not a structure type.
 * @param {{ types?: Record<string, unknown> }} catalogue  data/structures.json
 * @param {{ types?: Record<string, unknown> }} looks      data/structure-looks.json
 * @returns {string[]}
 */
export function structureLookFailures(catalogue, looks) {
  const known = catalogue?.types ?? {};
  return Object.keys(looks?.types ?? {})
    .filter((id) => !Object.hasOwn(known, id))
    .map((id) => `data/structure-looks.json: "${id}" is not a structure type in data/structures.json`);
}
