/**
 * GH-3424: what a mission does at load for the units standing on it, so the first time the camera finds them costs nothing extra.
 * On `milh_flats_l` the first full zoom-out took 116 ms: 16 unit pictures went to the graphics card inside that frame, and programs
 * compiled at load (`warmScenePrograms`) got their first use there.
 */

/** A unit type with somebody on the field: which side, and the template that side draws with. */
export interface FieldUnit {
  readonly key: string;
  readonly typeId: string;
  readonly side: number;
}

/**
 * The one list of what to warm for the field: each (type, side) with a living unit among the first `count`, in the order first met.
 * The picture upload reads all of it (`ThreeRenderer.uploadFieldPictures`). GH-3167's vehicle warm-up keeps its own "on the field"
 * set (the viewer's only) to count its memory budget; it should take BOTH sides from here, since their pictures are all on the card.
 */
export function unitsOnField(
  state: { readonly alive: ArrayLike<number>; readonly side: ArrayLike<number>; readonly typeIdx: ArrayLike<number> },
  count: number,
  typeIdOf: (typeIdx: number) => string,
  keyOf: (typeId: string, side: number) => string
): FieldUnit[] {
  const out = new Map<string, FieldUnit>();
  for (let i = 0; i < count; i++) {
    if (state.alive[i] === 0) continue;
    const typeId = typeIdOf(state.typeIdx[i]);
    const side = state.side[i];
    const seen = `${side}:${typeId}`;
    if (!out.has(seen)) out.set(seen, { key: keyOf(typeId, side), typeId, side });
  }
  return [...out.values()];
}

/** The three calls of a `WebGLProgram` that the first use makes. */
export interface LinkingProgram {
  isReady(): boolean | null;
  getUniforms(): unknown;
  getAttributes(): unknown;
}

/**
 * Gives each program its first use (`getUniforms`, `getAttributes`: three's error check and reflection, a synchronous round trip to
 * the GPU process) once its link has ended, and never before, which would block on the link. A program three draws is used by that
 * draw in the same frame, so what this finds waiting is what was compiled ahead and not yet drawn.
 */
export class LinkedFirstUse {
  private readonly used = new WeakSet<LinkingProgram>();

  step(programs: readonly LinkingProgram[]): void {
    for (const p of programs) {
      if (this.used.has(p) || p.isReady() !== true) continue;
      this.used.add(p);
      p.getUniforms();
      p.getAttributes();
    }
  }
}
