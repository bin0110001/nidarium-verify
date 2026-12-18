// REQ-QA-008. Feed controlled process results through the real selection adapter.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import test from 'node:test';
import {config, makeRepo} from './helpers.js';
import {runSelection} from '../../shared/scripts/impact/runner.js';

const clean = '# tests 2\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n';
const failed = clean.replace('pass 2', 'pass 1').replace('fail 0', 'fail 1');
const cancelled = clean.replace('pass 2', 'pass 1').replace('cancelled 0', 'cancelled 1');
const empty = clean.replaceAll(' 2', ' 0');

function run(t, ...captures) {
  const component = {id: 'app', adapter: 'node'};
  const execution = {timeout_seconds: 30, max_output_bytes: 200};
  const tests = Array.from({length: 100 * (captures.length - 1) + 1},
    (_, i) => ({component: 'app', path: 'case-' + i + '.test.js'}));
  const stub = t.mock.method(childProcess, 'spawnSync', () => {
    const [stdout, status = 0] = captures.shift();
    return {stdout, status, stderr: ''};
  });
  syncBuiltinESMExports();
  try {
    return runSelection({root: process.cwd(), config: {components: [component], execution},
      selection: {tests, fallbacks: []}});
  } finally {
    stub.mock.restore();
    syncBuiltinESMExports();
  }
}

for (const [name, tap, exit, expected] of [
  ['clean', clean, 0, 'passed'],
  ['counted failure at exit zero', failed, 0, 'failed'],
  ['counted cancellation at exit zero', cancelled, 0, 'failed'],
  ['failure hidden by summary', 'not ok 1 - assertion\n' + clean, 0, 'failed'],
  ['summary missing a counter', clean.replace('# fail 0\n', ''), 0, 'incomplete'],
  ['duplicate pass counter', clean + '# pass 2\n', 0, 'incomplete'],
  ['duplicate TODO', clean + '# todo 0\n', 0, 'incomplete'],
  ['signal after summary', clean, null, 'incomplete'],
  ['total mismatch', clean.replace('tests 2', 'tests 3'), 0, 'incomplete'],
  ['nonzero exit', clean, 1, 'failed'],
  ['incomplete crash', '# tests 2\n', 1, 'incomplete'],
  ['no cases', empty, 0, 'no-tests-discovered'],
  ['optional skip', clean.replace('pass 2', 'pass 1').replace('skipped 0', 'skipped 1'), 0, 'passed'],
  ['expected TODO', 'not ok 1 - planned # TODO\n' + clean.replace('pass 2', 'pass 1').replace('todo 0', 'todo 1'), 0, 'passed']
]) {
  test('REQ-QA-008: Node TAP ' + name, t => {
    const result = run(t, [tap, exit]);
    assert.equal(result.status, expected);
    const [component] = result.components;
    assert.equal(component.status, expected);
    assert.equal(component.runs[0].status, expected);
    if (expected === 'passed') assert.deepEqual(component.failed_tests, []);
  });
}

test('REQ-QA-008: Node chunks cannot hide missing verdicts or later failures', t => {
  for (const [other, expected] of [[empty, 'incomplete'], ['# tests 1\n', 'incomplete'], [failed, 'failed']]) {
    const result = run(t, [clean], [other]);
    assert.equal(result.status, expected);
    assert.equal(result.components[0].runs.length, 2);
  }
});

test('REQ-QA-008: real Node TAP keeps skips and expected TODO failures separate', t => {
  const component = {id: 'app', adapter: 'node', source: ['src/**'], tests: ['tests/*.test.js']};
  const repo = makeRepo(t, {
    'package.json': '{"type":"module"}',
    'tests/example.test.js': `
      import test from 'node:test';
      test('executed', () => {});
      test.skip('optional', () => {});
      test.todo('pending', () => { throw new Error('expected'); });
    `,
    'nidarium-verify.json': JSON.stringify(config([component]))
  });
  const result = repo.run(['run', '--mode', 'full', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const [evidence] = JSON.parse(result.stdout).execution.components;
  assert.equal(evidence.status, 'passed');
  assert.equal(evidence.counts.tests, 3);
  assert.equal(evidence.counts.pass, 1);
  assert.equal(evidence.counts.skipped, 1);
  assert.equal(evidence.counts.todo, 1);
  assert.deepEqual(evidence.failed_tests, []);
});
