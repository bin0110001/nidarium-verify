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
