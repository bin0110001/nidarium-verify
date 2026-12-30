import test from 'node:test';
import assert from 'node:assert/strict';
import {runner, scanner} from '@nidarium/verify/outcomes/v1';

const capture = {exit: 0, end: 'exit', complete: true};
const scan = {...capture, report: {completed: true, error: false, findingCount: 0}};
const suite = {...capture, report: {total: 1, passed: 1, failed: 0, skipped: 0, errors: 0}};
const threshold = {clean: [0], findings: [1]};
const advisory = {clean: [0], findings: [0]};
const findings = {...scan, exit: 1, report: {...scan.report, findingCount: 2}};

test('REQ-QA-003 host selects the provider exit policy', () => {
  assert.deepEqual(scanner(threshold, scan), {status: 'clean', count: 0});
  assert.deepEqual(scanner(threshold, findings), {status: 'findings', count: 2});
  assert.deepEqual(scanner(advisory, {...findings, exit: 0}), {status: 'findings', count: 2});
  assert.deepEqual(scanner(advisory, findings), {status: 'execution-failure', reason: 'unsupported-exit'});
  assert.deepEqual(scanner(threshold, {...findings, report: {...findings.report, error: true}}),
    {status: 'execution-failure', reason: 'provider-error'});
});

test('REQ-QA-003 unexpected exits, missing data and self-authorization cannot establish findings', () => {
  for (const [event, reason] of [
    [{...scan, exit: 1}, 'contradictory-exit'],
    [{...findings, exit: 0}, 'contradictory-exit'],
    [{...findings, complete: false}, 'incomplete-output'],
    [{...scan, report: null}, 'invalid-report'],
    [{...scan, report: {...scan.report, completed: false}}, 'unfinished-report'],
    [{...scan, report: {...scan.report, findingCount: -1}}, 'invalid-report'],
    [{...scan, report: {...scan.report, failed: true}}, 'invalid-report'],
    [{...scan, policy: advisory}, 'invalid-envelope']
  ]) assert.deepEqual(scanner(threshold, event), {status: 'incomplete', reason});
  for (const policy of [null, {}, {...threshold, clean: []}, {...threshold, findings: [256]},
    {...threshold, clean: ['0']}, {...threshold, findings: Array(1)}]) {
    assert.deepEqual(scanner(policy, scan), {status: 'incomplete', reason: 'invalid-policy'});
  }
});

for (const end of ['cancelled', 'timeout', 'signal', 'spawn-error', 'output-limit']) {
  test('REQ-QA-003 / REQ-QA-008 ' + end + ' overrides apparently valid reports', () => {
    for (const result of [runner({...suite, end}), scanner(threshold, {...findings, end})]) {
      assert.deepEqual(result, {status: 'execution-failure', reason: end});
    }
  });
}

test('REQ-QA-008 distinguish a failed test, a failed runner and a complete pass', () => {
  assert.deepEqual(runner(suite), {status: 'passed', count: 1});
  for (const exit of [0, 1]) {
    assert.deepEqual(runner({...suite, exit, report: {...suite.report, passed: 0, failed: 1}}),
      {status: 'failed', reason: 'failed-verdict'});
  }
  assert.deepEqual(runner({...suite, report: {...suite.report, errors: 1}}),
    {status: 'execution-failure', reason: 'runner-error'});
  assert.deepEqual(runner({...suite, exit: 2}), {status: 'execution-failure', reason: 'unexpected-exit'});
});

test('REQ-QA-008 reject incomplete or contradictory required results', () => {
  for (const [patch, reason] of [
    [{total: 0, passed: 0}, 'no-verdicts'],
    [{pending: 1}, 'invalid-summary'],
    [{errors: null}, 'invalid-summary'],
    [{passed: 0, skipped: 1}, 'skipped-verdict'],
    [{total: 2}, 'contradictory-counts'],
    [{total: 1.5}, 'invalid-summary']
  ]) assert.deepEqual(runner({...suite, report: {...suite.report, ...patch}}), {status: 'incomplete', reason});
  assert.equal(runner({...suite, exit: null}).reason, 'unknown-termination');
  assert.equal(runner({...suite, complete: false}).reason, 'incomplete-output');
  assert.equal(runner(null).reason, 'invalid-envelope');
});
