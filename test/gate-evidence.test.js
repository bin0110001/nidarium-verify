import test from 'node:test';
import assert from 'node:assert/strict';
import fixture from '../examples/gate-evidence.json' with {type: 'json'};
import {validateGateEvidence} from '@nidarium/verify/gate-evidence/v1';

test('REQ-AW-VERIFY only a complete matching run is reusable', () => {
  const {expected, evidence} = structuredClone(fixture);
  const pass = {valid: true, reasons: [], selected: ['unit'], mandatory: ['smoke'],
    executed: ['unit', 'smoke'], missing: []};
  assert.deepEqual(validateGateEvidence(expected, evidence), pass);
  for (const key of ['tree', 'base', 'policy', 'runner', 'environment']) {
    const current = {...expected, [key]: 'changed'};
    assert.deepEqual(validateGateEvidence(current, evidence).reasons, ['stale-' + key]);
    assert.deepEqual(validateGateEvidence(current, {...evidence, binding: current}), pass);
  }
  for (const key of ['selected', 'mandatory', 'requiredCases']) {
    const binding = {...expected, [key]: key === 'requiredCases' ? {} : []};
    assert.deepEqual(validateGateEvidence(expected, {...evidence, binding}).reasons, ['stale-gates']);
  }
});

test('REQ-AW-VERIFY affected selection cannot suppress mandatory checks', () => {
  const {expected, evidence} = structuredClone(fixture);
  evidence.runs.pop();
  assert.deepEqual(validateGateEvidence(expected, evidence), {
    valid: false, reasons: ['missing-suite'], selected: ['unit'], mandatory: ['smoke'],
    executed: ['unit'], missing: ['smoke']
  });
  assert.deepEqual(validateGateEvidence(expected, null).missing, ['unit', 'smoke']);
  assert.equal(validateGateEvidence({}, evidence).valid, false);
});

for (const [reason, change] of [
  ['no-verdicts', run => run.cases = []],
  ['failed-case', run => run.cases.push({id: 'hidden', status: 'failed'})],
  ['skipped-case', run => run.cases[0].status = 'skipped'],
  ['cancelled-case', run => run.cases[0].status = 'cancelled'],
  ['invalid-case', run => run.cases[0].status = 'unknown'],
  ['missing-case', run => run.cases[0].id = 'sum-extra'],
  ['duplicate-case', run => run.cases.push(run.cases[0])],
  ['incomplete-output', run => run.complete = false],
  ['incomplete-summary', run => delete run.counts.pass],
  ['contradictory-summary', run => run.counts.tests++],
  ['contradictory-summary', run => run.counts.fail++],
  ['process-failure', run => run.exit = 1],
  ['duplicate-suite', (run, runs) => runs.push(run)],
  ['unexpected-suite', run => run.suite = 'other']
]) {
  test('REQ-AW-VERIFY rejects ' + reason, () => {
    const {expected, evidence} = structuredClone(fixture);
    change(evidence.runs[0], evidence.runs);
    const result = validateGateEvidence(expected, evidence);
    assert.equal(result.valid, false);
    assert.ok(result.reasons.includes(reason), JSON.stringify(result));
  });
}
test('REQ-AW-VERIFY rejects unrecognized failure indicators and malformed plans', () => {
  const {expected, evidence} = structuredClone(fixture);
  evidence.runs[0].counts.todo = 1;
  assert.deepEqual(validateGateEvidence(expected, evidence).reasons, ['invalid-evidence']);
  for (const plan of [null, {...expected, mandatory: null}, {...expected, mandatory: ['smoke', 'smoke']},
    {...expected, requiredCases: {other: ['launch']}}, {...expected, environment: ''}]) {
    assert.deepEqual(validateGateEvidence(plan, evidence).reasons, ['invalid-policy']);
  }
});

test('REQ-AW-VERIFY malformed required cases cannot silently drop a mandatory verdict', () => {
  for (const requiredCases of [
    new Map([['smoke', ['absent']]]),
    Object.create({smoke: ['absent']}),
    Object.defineProperty({}, 'smoke', {value: ['absent']}),
    {smoke: Array(1)},
    {smoke: Object.assign([], {extra: 'absent'})}
  ]) {
    const expected = {...fixture.expected, requiredCases};
    const observation = {...fixture.evidence, binding: expected};
    assert.deepEqual(validateGateEvidence(expected, observation).reasons, ['invalid-policy']);
  }
});

test('REQ-AW-VERIFY mandatory execution evidence must survive serialization', () => {
  for (const change of [
    e => e.binding = Object.create(e.binding),
    e => e.runs[1] = Object.create(e.runs[1]),
    e => e.runs[1].counts = Object.create(e.runs[1].counts),
    e => e.runs[1].cases[0] = Object.create(e.runs[1].cases[0]),
    e => Object.defineProperty(e.runs[1], 'complete', {enumerable:false}),
    e => Object.defineProperty(e.runs[1].cases[0], 'status', {enumerable:false}),
    e => Object.defineProperty(e.runs[1].counts, 'errors', {value:1}),
    e => e.runs[1].cases.failure = true,
    e => e.runs[1].counts = new Proxy(e.runs[1].counts, {}),
    e => e.runs.extra = 'failed'
  ]) {
    const {expected, evidence} = structuredClone(fixture);
    change(evidence);
    assert.equal(validateGateEvidence(expected, evidence).valid, false);
  }
});

test('REQ-AW-VERIFY reject computed evidence without invoking getters', () => {
  for (const [select, key] of [
    [e => e, 'runs'], [e => e.binding, 'policy'], [e => e.binding.requiredCases, 'unit'],
    [e => e.runs, '1'], [e => e.runs[1], 'suite'], [e => e.runs[1].counts, 'fail'],
    [e => e.runs[1].cases, '0'], [e => e.runs[1].cases[0], 'status']
  ]) {
    const {expected, evidence} = structuredClone(fixture);
    Object.defineProperty(select(evidence), key, {get() { throw new Error('unexpected read: ' + key); }});
    assert.equal(validateGateEvidence(expected, evidence).valid, false, key);
  }
});

test('REQ-AW-VERIFY explicit null-prototype result records remain portable', () => {
  const {expected, evidence} = structuredClone(fixture);
  const run = evidence.runs[1];
  for (const value of [evidence, run, run.counts, run.cases[0]]) Object.setPrototypeOf(value, null);
  const result = validateGateEvidence(expected, evidence);
  assert.equal(result.valid, true);
  assert.deepEqual(validateGateEvidence(expected, JSON.parse(JSON.stringify(evidence))), result);
});
