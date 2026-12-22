// GH-2410: the listener census's classifier, on literal source strings. Every expected site is written out.
import { describe, expect, it } from 'vitest';
import { classifySource, report } from './listener-census';

const sites = (src: string) => classifySource('x.ts', src).map(({ line, target, event, handler, verdict, note }) => ({ line, target, event, handler, verdict, note }));

describe('classifySource', () => {
  it('pairs an add with a remove of the same target, event and handler in the same file', () => {
    const src = [
      'const onKey = () => {};',
      "window.addEventListener('keydown', onKey);",
      'export const off = () => {',
      "  window.removeEventListener('keydown', onKey);",
      '};',
    ].join('\n');
    expect(sites(src)).toEqual([{ line: 2, target: 'window', event: "'keydown'", handler: 'onKey', verdict: 'removed', note: 'line 4' }]);
  });

  it('does not pair a remove of another handler, another event or another target', () => {
    const src = [
      "window.addEventListener('keydown', onKey);",
      "window.removeEventListener('keydown', onOther);",
      "window.removeEventListener('keyup', onKey);",
      "document.removeEventListener('keydown', onKey);",
    ].join('\n');
    expect(sites(src)).toEqual([
      { line: 1, target: 'window', event: "'keydown'", handler: 'onKey', verdict: 'unmatched', note: 'no removal in this file' },
    ]);
  });

  it('reads a capture-phase add removed without its capture flag as unmatched, and with it as removed', () => {
    const src = [
      "window.addEventListener('keydown', onCaptureKey, true);",
      "window.removeEventListener('keydown', onCaptureKey);",
      "document.addEventListener('keydown', guard, { capture: true });",
      "document.removeEventListener('keydown', guard, true);",
    ].join('\n');
    expect(sites(src)).toEqual([
      { line: 1, target: 'window', event: "'keydown'", handler: 'onCaptureKey', verdict: 'unmatched', note: 'removed at line 2 with a different capture flag' },
      { line: 3, target: 'document', event: "'keydown'", handler: 'guard', verdict: 'removed', note: 'line 4' },
    ]);
  });

  it('takes an AbortSignal option as matched', () => {
    const src = [
      "window.addEventListener('resize', onResize, { signal: ac.signal });",
      "document.addEventListener('keydown', onKey, { signal });",
    ].join('\n');
    expect(sites(src).map((s) => s.verdict)).toEqual(['signal', 'signal']);
  });

  it('takes once: true as matched, and once: false as not', () => {
    const src = [
      "window.addEventListener('pointerdown', dismiss, { once: true });",
      "window.addEventListener('pointerup', dismiss, { once: false });",
    ].join('\n');
    expect(sites(src)).toEqual([
      { line: 1, target: 'window', event: "'pointerdown'", handler: 'dismiss', verdict: 'once', note: '' },
      { line: 2, target: 'window', event: "'pointerup'", handler: 'dismiss', verdict: 'unmatched', note: 'no removal in this file' },
    ]);
  });

  it('lists an unmatched add on window, document and document.body, an inline handler included', () => {
    const src = [
      "window.addEventListener('pagehide', (e) => save(e));",
      "document.addEventListener('visibilitychange', onVis);",
      "document.body.addEventListener('click', onClick);",
    ].join('\n');
    expect(sites(src)).toEqual([
      { line: 1, target: 'window', event: "'pagehide'", handler: '(e) => save(e)', verdict: 'unmatched', note: 'no removal in this file' },
      { line: 2, target: 'document', event: "'visibilitychange'", handler: 'onVis', verdict: 'unmatched', note: 'no removal in this file' },
      { line: 3, target: 'document.body', event: "'click'", handler: 'onClick', verdict: 'unmatched', note: 'no removal in this file' },
    ]);
  });

  it('does not count a listener on an element', () => {
    const src = [
      "canvas.addEventListener('pointerdown', onDown);",
      "el.querySelector('button')?.addEventListener('click', go);",
      "this.root.addEventListener('keydown', onKey);",
    ].join('\n');
    expect(sites(src)).toEqual([]);
  });

  it('takes a disposer helper call as matched, on its target, in a file that declares the helper', () => {
    const src = [
      'const onWindow = (t: string, f: () => void): void => {};',
      "onWindow('resize', onResize);",
      "onWindow('keydown', onKey, { capture: true });",
    ].join('\n');
    expect(sites(src)).toEqual([
      { line: 2, target: 'window', event: "'resize'", handler: 'onResize', verdict: 'helper', note: 'onWindow' },
      { line: 3, target: 'window', event: "'keydown'", handler: 'onKey', verdict: 'helper', note: 'onWindow' },
    ]);
  });

  it('does not take a call of an onWindow this file does not declare for the helper', () => {
    expect(sites("import { onWindow } from './other';\nonWindow(el, 'click', go);")).toEqual([]);
  });

  it('counts a target this file types or initialises as a window or a document', () => {
    const src = [
      'type Win = Pick<Window, "addEventListener">;',
      'export function a(win: Window, w2: Win, d: Pick<Document, "addEventListener">, el: HTMLElement): void {',
      '  const doc = win.document;',
      '  const w3 = window;',
      "  win.addEventListener('keydown', k, true);",
      "  w2.addEventListener('error', e);",
      "  d.addEventListener('copy', c);",
      "  doc.addEventListener('focusin', f);",
      "  w3.addEventListener('blur', b);",
      "  el.addEventListener('click', c);",
      "  win.removeEventListener('keydown', k, true);",
      '}',
    ].join('\n');
    expect(sites(src).map((s) => [s.line, s.target, s.verdict])).toEqual([
      [5, 'win', 'removed'],
      [6, 'w2', 'unmatched'],
      [7, 'd', 'unmatched'],
      [8, 'doc', 'unmatched'],
      [9, 'w3', 'unmatched'],
    ]);
  });

  it('does not count a target typed only by an interface of its own, or untyped', () => {
    const src = [
      'interface ErrorTarget { addEventListener(t: string, f: () => void): void }',
      'export function a(target: ErrorTarget, t2): void {',
      "  target.addEventListener('error', e);",
      "  t2.addEventListener('error', e);",
      '}',
    ].join('\n');
    expect(sites(src)).toEqual([]);
  });

  it('reads a spread options object as an unknown capture, an undefined one as none, and signal: undefined as no signal', () => {
    const src = [
      "window.addEventListener('keydown', a, { ...opts });",
      "window.removeEventListener('keydown', a, true);",
      "window.addEventListener('keydown', b, true);",
      "window.removeEventListener('keydown', b, undefined);",
      "window.addEventListener('resize', c, { signal: undefined });",
    ].join('\n');
    expect(sites(src).map((s) => [s.line, s.verdict])).toEqual([
      [1, 'removed'],
      [3, 'unmatched'],
      [5, 'unmatched'],
    ]);
  });

  it('parses a .tsx file as TSX', () => {
    // Parsed as plain TS, the call inside the JSX expression is lost.
    const src = "const v = <div title=\"a\">\n  {window.addEventListener('keydown', onKey)}\n</div>;";
    expect(classifySource('x.tsx', src).map((s) => [s.line, s.event, s.verdict])).toEqual([[2, "'keydown'", 'unmatched']]);
  });
});

describe('report', () => {
  it('prints per-file counts, each unmatched site with its line, and the totals', () => {
    const text = report([
      { file: 'a.ts', sites: classifySource('a.ts', "window.addEventListener('keydown', k);\nwindow.removeEventListener('keydown', k);") },
      { file: 'b.ts', sites: classifySource('b.ts', "\ndocument.addEventListener('copy', c);") },
      { file: 'c.ts', sites: [] },
    ]);
    const lines = text.split('\n');
    expect(lines).toContain('a.ts: 1 matched, 0 unmatched');
    expect(lines).toContain('b.ts: 0 matched, 1 unmatched');
    expect(lines).toContain("  unmatched b.ts:2  document 'copy' c  (no removal in this file)");
    expect(lines.some((l) => l.startsWith('c.ts'))).toBe(false);
    expect(lines[lines.length - 1]).toBe('totals: 2 files, 2 listeners, 1 matched (removed 1, signal 0, once 0, helper 0), 1 unmatched');
    expect(text).toMatch(/^limits: one file at a time/m);
  });
});
