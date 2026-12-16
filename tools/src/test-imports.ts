/**
 * GH-2411: no source file may import a test file. A test file that exports a helper registers its
 * `describe`s again in every importer, so its tests run once per importer (decor-heights ran three
 * times). Shared readers live in a plain module that registers nothing (`glb-readers.ts`).
 *
 * A pure function over (path, text) pairs; `no-test-imports.test.ts` walks the tracked tree with it
 * and pins it to literal fixtures. It parses with the TypeScript AST rather than a regex, so a
 * comment or a string that spells an import (the fixtures themselves) is never read as one, and a
 * multi-line import is one node like any other.
 */
import ts from 'typescript';

/** A specifier whose last segment ends `.test`, or `.test` plus a script extension. `foo.test-helper`,
 *  `foo.test-support`, `contest` and `vitest` stay legal. */
const TEST_SPECIFIER = /\.test(\.(ts|mts|cts|js|mjs|cjs|tsx|jsx))?$/;

export function namesTestFile(specifier: string): boolean {
  return TEST_SPECIFIER.test(specifier);
}

export type TestImportKind = 'import' | 'import type' | 'export from' | 'import()' | 'typeof import()';

export interface TestImport {
  path: string;
  /** 1-based line of the statement or call that names the test file. */
  line: number;
  kind: TestImportKind;
  specifier: string;
}

/** Every import, re-export or dynamic import in `files` whose specifier names a test file. */
export function findTestImports(files: readonly { path: string; text: string }[]): TestImport[] {
  const out: TestImport[] = [];
  for (const { path, text } of files) {
    // Cheap superset first: a test specifier ends `.test[.ext]` right before its closing quote.
    if (!/\.test(\.[a-z]+)?['"`]/.test(text)) continue;
    const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, scriptKind(path));
    const hit = (node: ts.Node, kind: TestImportKind, spec: ts.Expression | undefined): void => {
      if (!spec || !ts.isStringLiteralLike(spec) || !namesTestFile(spec.text)) return;
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      out.push({ path, line, kind, specifier: spec.text });
    };
    const visit = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node)) {
        hit(node, node.importClause?.isTypeOnly ? 'import type' : 'import', node.moduleSpecifier);
      } else if (ts.isExportDeclaration(node)) {
        hit(node, 'export from', node.moduleSpecifier);
      } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        hit(node, 'import()', node.arguments[0]);
      } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
        hit(node, 'typeof import()', node.argument.literal);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return out;
}

function scriptKind(path: string): ts.ScriptKind {
  if (/\.[mc]?js$/.test(path)) return ts.ScriptKind.JS;
  if (/\.[jt]sx$/.test(path)) return ts.ScriptKind.TSX;
  return ts.ScriptKind.TS;
}

export function formatTestImport(t: TestImport): string {
  return `${t.path}:${t.line}: ${t.kind} '${t.specifier}' names a test file; move the shared code to a plain module`;
}
