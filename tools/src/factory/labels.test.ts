// The code factory's label list and its sync plan (docs/superpowers/specs/2026-11-24-code-factory-design.md, §4).
//
// The fixtures are literals written by hand for each case; the expected plans are written out, never computed by the
// module under test. The last block reads the real files: the label list, and the issue form that applies one of its
// labels and offers the risk classes.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APPROVED, SIM_GUARD } from '../../factory/gatekeeper.mjs';
import { FACTORY_STATES, LABELS_PATH, RISK_CLASSES, STATUS_LABELS, planLabelSync, problemsOf } from '../../factory/labels.mjs';

const FORM = new URL('../../../.github/ISSUE_TEMPLATE/factory-feature.yml', import.meta.url);

describe('planLabelSync', () => {
  it('creates a missing label and leaves a current one alone', () => {
    const plan = planLabelSync(
      [{ name: 'factory:intake', color: 'c5def5', description: 'S1' }],
      [
        { name: 'factory:intake', color: 'c5def5', description: 'S1' },
        { name: 'factory:triaged', color: 'bfd4f2', description: 'S1 done' },
      ],
    );
    expect(plan).toEqual({ create: [{ name: 'factory:triaged', color: 'bfd4f2', description: 'S1 done' }], update: [] });
  });

  it('updates colour, description and the case of a name, matching names without case', () => {
    const plan = planLabelSync(
      [
        { name: 'Factory:Blocked', color: 'B60205', description: 'blocked' },
        { name: 'prio:p0', color: 'ffffff', description: 'first' },
        { name: 'risk:R0-docs', color: 'ededed', description: null },
      ],
      [
        { name: 'factory:blocked', color: 'b60205', description: 'blocked' },
        { name: 'prio:p0', color: 'b60205', description: 'first' },
        { name: 'risk:R0-docs', color: 'ededed', description: 'docs' },
      ],
    );
    expect(plan).toEqual({
      create: [],
      update: [
        { from: 'Factory:Blocked', name: 'factory:blocked', color: 'b60205', description: 'blocked' },
        { from: 'prio:p0', name: 'prio:p0', color: 'b60205', description: 'first' },
        { from: 'risk:R0-docs', name: 'risk:R0-docs', color: 'ededed', description: 'docs' },
      ],
    });
  });

  it('never deletes and never touches a label it does not own', () => {
    const plan = planLabelSync(
      [
        { name: 'parked', color: '000000', description: 'not ours' },
        { name: 'lane:A', color: '111111', description: 'not ours either' },
      ],
      [{ name: 'factory:intake', color: 'c5def5', description: 'S1' }],
    );
    expect(plan).toEqual({ create: [{ name: 'factory:intake', color: 'c5def5', description: 'S1' }], update: [] });
    expect(Object.keys(plan).sort()).toEqual(['create', 'update']);
  });
});

describe('problemsOf', () => {
  const allStates = [
    'factory:intake', 'factory:triaged', 'factory:designing', 'factory:awaiting-ruling', 'factory:ruled',
    'factory:ready-to-build', 'factory:building', 'factory:verifying', 'factory:in-review', 'factory:approved',
    'factory:on-train', 'factory:blocked',
  ].map((name) => ({ name, color: 'c5def5', description: 'a state' }));
  const allRisks = ['risk:R0-docs', 'risk:R1-app', 'risk:R2-render', 'risk:R3-content', 'risk:R4-sim', 'risk:R5-server', 'risk:R6-art', 'risk:R7-ci']
    .map((name) => ({ name, color: 'ededed', description: 'a risk class' }));
  const allStatuses = ['status:in-progress', 'status:in-dev', 'status:done'].map((name) => ({ name, color: 'fbca04', description: 'an issue status' }));

  it('passes a complete, well-formed list', () => {
    expect(problemsOf({ labels: [...allStates, ...allRisks, ...allStatuses] })).toEqual([]);
  });

  it('names a missing issue status and a stray one (the lead\'s status rule, 27 Nov)', () => {
    const labels = [...allStates, ...allRisks, allStatuses[0], allStatuses[1], { name: 'status:shipped', color: 'fbca04', description: 'not a status' }];
    expect(problemsOf({ labels })).toEqual(['the issue status "status:done" has no label', '"status:shipped" is not one of the issue statuses']);
  });

  it('names a missing state, a missing risk class, a stray factory label and a duplicate', () => {
    const labels = [
      ...allStates.filter((l) => l.name !== 'factory:verifying'),
      ...allRisks.filter((l) => l.name !== 'risk:R5-server'),
      { name: 'factory:shipped', color: 'c5def5', description: 'not a state' },
      { name: 'Risk:R0-docs', color: 'ededed', description: 'a duplicate in another case' },
      ...allStatuses,
    ];
    expect(problemsOf({ labels })).toEqual([
      'labels[19].name "Risk:R0-docs" appears twice (names are case-insensitive)',
      'the factory state "factory:verifying" has no label',
      '"factory:shipped" is not one of the factory states',
      'the risk class R5 has no label',
    ]);
  });

  it('refuses a bad colour, an over-long description and an empty name', () => {
    const labels = [
      ...allStates,
      ...allRisks,
      { name: 'prio:p0', color: '#b60205', description: 'hash sign' },
      { name: 'prio:p1', color: 'd93f0b', description: 'x'.repeat(101) },
      { name: '', color: 'fbca04', description: 'no name' },
      ...allStatuses,
    ];
    expect(problemsOf({ labels })).toEqual([
      'labels[20].color must be six lower-case hex digits, no leading hash',
      'labels[21].description must be 1 to 100 characters',
      'labels[22].name must be 1 to 50 characters with no outer spaces',
    ]);
  });

  it('refuses a file with no labels', () => {
    expect(problemsOf({})).toEqual(['the file has no "labels" array']);
    expect(problemsOf({ labels: [] })).toEqual(['the "labels" array is empty']);
  });
});

describe('the shipped files', () => {
  const doc = JSON.parse(readFileSync(LABELS_PATH, 'utf8')) as { labels: { name: string }[] };
  const names = new Set(doc.labels.map((l) => l.name));

  it('the label list has no problems', () => {
    expect(problemsOf(doc)).toEqual([]);
  });

  it('the module lists the twelve states and eight risk classes of the design, and the three issue statuses', () => {
    expect(STATUS_LABELS).toEqual(['status:in-progress', 'status:in-dev', 'status:done']);
    for (const s of STATUS_LABELS) expect(names.has(s), s).toBe(true);
    expect(FACTORY_STATES.length).toBe(12);
    expect(RISK_CLASSES).toEqual(['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7']);
  });

  it('every label the gatekeeper reads exists in the list', () => {
    expect(names.has(APPROVED)).toBe(true);
    expect(names.has(SIM_GUARD)).toBe(true);
  });

  it('the issue form applies a label that exists and offers every risk class once', () => {
    const form = readFileSync(FORM, 'utf8');
    const applied = /^labels:\s*\[(.*)\]\s*$/m.exec(form)?.[1] ?? '';
    const appliedNames = applied.split(',').map((s) => s.trim().replace(/^"|"$/g, '')).filter(Boolean);
    expect(appliedNames).toEqual(['factory:intake']);
    for (const name of appliedNames) expect(names.has(name)).toBe(true);
    const offered = [...form.matchAll(/^\s+- (R\d) /gm)].map((m) => m[1]);
    expect(offered).toEqual(['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7']);
  });
});
