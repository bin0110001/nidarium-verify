import test from 'node:test';
import assert from 'node:assert/strict';
import fixture from '../examples/gate-evidence.json' with {type: 'json'};
import {planGatePair, validateGatePair} from '@nidarium/verify/gate-pair/v1';

const context = {repository: 'fixture', head: 'revision', base: 'base', candidate: 'a', integration: 'b'};
const {base, tree, ...policy} = fixture.expected;
const policies = {candidate: policy, integration: {...policy, runner: 'other'}};
const plans = planGatePair(context, policies);
const proofs = Object.fromEntries(Object.entries(plans).map(([role, binding]) =>
  [role, {...fixture.evidence, binding}]));

test('REQ-AW-VERIFY recheck both observations on either tree, repository, revision or base change', () => {
  assert.equal(validateGatePair(context, policies, proofs).valid, true);
  for (const field of Object.keys(context)) {
    const result = validateGatePair({...context, [field]: 'changed'}, policies, proofs);
    assert.deepEqual(result.reasons, ['invalid-candidate', 'invalid-integration'], field);
    assert.deepEqual(validateGatePair({...context, [field]: ' '}, policies, proofs).reasons, ['invalid-policy']);
  }
});

test('REQ-AW-VERIFY both roles require independent current gate plans', () => {
  for (const role of ['integration', 'candidate']) {
    for (const change of [{policy: 'new'}, {runner: 'new'}, {environment: 'new'}, {mandatory: ['extra', 'smoke']},
      {selected: ['unit', 'extra']}, {requiredCases: {unit: ['new']}}]) {
      const current = {...policies, [role]: {...policies[role], ...change}};
      const result = validateGatePair(context, current, proofs);
      assert.deepEqual(result.reasons, ['invalid-' + role]);
      assert.equal(result[role].valid, false);
    }
    const bad = {...policies, [role]: {...policy, mandatory: null}};
    assert.equal(planGatePair(context, bad), null);
    assert.equal(validateGatePair(context, bad, proofs).valid, false);
  }
  for (const value of [null, {}, {...proofs, valid: true}, {...proofs, candidate: null}]) {
    assert.equal(validateGatePair(context, policies, value).valid, false);
  }
});

test('REQ-AW-VERIFY planning snapshots the host policy separately for each role', () => {
  const shared = structuredClone(policy);
  const pair = planGatePair(context, {candidate: shared, integration: shared});
  shared.mandatory.pop();
  pair.candidate.requiredCases.unit.pop();
  assert.deepEqual(pair.integration.mandatory, ['smoke']);
  assert.deepEqual(pair.integration.requiredCases.unit, ['sum']);
});

test('REQ-AW-VERIFY reject lossy gate definitions before snapshotting either role', () => {
  for (const role of ['candidate', 'integration']) {
    for (const change of [
      {requiredCases: new Map([['smoke', ['absent']]])},
      {requiredCases: Object.defineProperty({}, 'smoke', {value: ['absent']})},
      {requiredCases: {smoke: Array(1)}},
      {requiredCases: {get smoke() { throw new Error('must not run'); }}},
      {selected: Array(1)}, {mandatory: Array(1)}
    ]) {
      const current = {...policies, [role]: {...policy, ...change}};
      assert.equal(planGatePair(context, current), null);
      assert.deepEqual(validateGatePair(context, current, proofs), {valid: false, reasons: ['invalid-policy']});
    }
  }
});

test('REQ-AW-VERIFY preserve explicit required cases on plain dictionaries', () => {
  const requiredCases = Object.assign(Object.create(null), {smoke: ['absent']});
  const current = {...policies, integration: {...policy, requiredCases}};
  const binding = planGatePair(context, current).integration;
  const result = validateGatePair(context, current, {...proofs, integration: {...proofs.integration, binding}});
  assert.deepEqual(result.integration.reasons, ['missing-case']);
  assert.equal(result.valid, false);
});

test('REQ-AW-VERIFY a missing mandatory record cannot qualify either role through inheritance', () => {
  for (const role of ['candidate','integration']) {
    const pair = structuredClone(proofs);
    pair[role].runs[1] = Object.create(pair[role].runs[1]);
    const result = validateGatePair(context, policies, pair);
    assert.equal(result.valid, false);
    assert.deepEqual(result[role].executed, ['unit']);
    assert.deepEqual(result[role].missing, ['smoke']);
    assert.ok(result[role].reasons.includes('invalid-evidence'));
  }
});

test('REQ-AW-VERIFY reject a hidden or computed pair observation', () => {
  const pair = {...proofs};
  Object.defineProperty(pair, 'candidate', {enumerable:false});
  assert.equal(validateGatePair(context, policies, pair).valid, false);
  Object.defineProperty(pair, 'candidate', {enumerable:true, get() { throw new Error('unexpected read'); }});
  assert.equal(validateGatePair(context, policies, pair).valid, false);
});
