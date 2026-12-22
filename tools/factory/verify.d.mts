// Type declaration for verify.mjs, so tools/src/factory/verify.test.ts (strict TypeScript) can import the plain Node
// module. Same arrangement as labels.d.mts.
export interface GateDef { cmd: string; cost: number; where: 'any' | 'mac'; needs?: string; colocated?: boolean; readers?: boolean }
export interface MatrixRow { glob: string; gates: string[]; why: string }
export interface SkillRow { glob: string; skills: string[]; why?: string }
export interface ReviewRow { glob: string; reviewers: string[]; why?: string }
export interface Matrix { gates: Record<string, GateDef>; rows: MatrixRow[]; skills?: SkillRow[]; reviews?: ReviewRow[] }
export interface PlannedGate { id: string; cmd: string; cost: number; where: 'any' | 'mac'; needs?: string; argv?: string[]; paths: string[] }
export interface MatrixIo { rootScripts: readonly string[]; toolsScripts: readonly string[]; exists: (path: string) => boolean }
export const MATRIX_PATH: URL;
export const FORBIDDEN_IN_CMD: readonly string[];
export function globToRegExp(glob: string): RegExp;
export function globMatch(glob: string, path: string): boolean;
export function changedPaths(diffNameOnly: string, porcelain: string): string[];
export function addedPaths(diffAdded: string, porcelain: string): string[];
export function planGates(paths: readonly string[], matrix: Matrix, exists?: (path: string) => boolean, readersOf?: (path: string) => readonly string[]): PlannedGate[];
export function matrixProblems(matrix: Matrix, io: MatrixIo): string[];
export function releaseNoteProblem(paths: readonly string[], commitMessages: readonly string[], nextJsonChanged: boolean): string | null;
export function falsificationProblem(addedPaths: readonly string[], commitMessages: readonly string[]): string | null;
export function main(argv: string[]): number;
export function skillsFor(paths: readonly string[], matrix: Matrix): { skill: string; paths: string[] }[];
export function reviewsFor(paths: readonly string[], matrix: Matrix): { reviewer: string; paths: string[] }[];
export function shellQuote(s: string): string;
export function baseProblem(base: string, runGit: (args: string[]) => { status: number | null }): string | null;
export function skippedCodeReaders(paths: readonly string[], readersOf: (path: string) => readonly string[]): { paths: string[]; tests: string[] };
export function emptyProblem(paths: readonly string[], allowEmpty: boolean): string | null;
/** `spawn` defaults to node's spawnSync; its parameters are typed `never` so any concrete spawner (spawnSync, execFileSync, a test double) fits. */
export function runGate<R = { status: number | null }>(g: { cmd: string; argv?: string[] }, spawn?: (cmd: string, ...rest: never[]) => R): R;
