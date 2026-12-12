import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {parseCargo, parseJUnit, parsePytest, parseTrxReport} from '../../shared/scripts/impact/runner.js';
import {config, makeRepo} from './helpers.js';

function pythonPrefix() {
  for (const [command, args] of [['py', ['-3']], ['python3', []], ['python', []]]) {
    const probe = spawnSync(command, [...args, '-c', 'import sys'], {encoding: 'utf8'});
    if (probe.status === 0) return [command, ...args];
  }
  return null;
}

test('pytest summaries are parsed without depending on exit status alone', () => {
  const parsed = parsePytest('3 passed, 1 skipped in 0.12s');
  assert.deepEqual(parsed.counts, {passed: 3, skipped: 1});
  assert.equal(parsed.found, true);
  assert.equal(parsePytest('no tests ran').found, true);
  assert.equal(parsePytest('random output').found, false);
});

test('Report parsers name the failed cases', () => {
  const trx = parseTrxReport('<UnitTestResult testName="App.Tests.Price" outcome="Failed" /><UnitTestResult testName="App.Tests.Total" outcome="Passed" />');
  assert.deepEqual(trx.counts, {tests: 2, passed: 1, failed: 1, skipped: 0});
  assert.deepEqual(trx.failed, ['App.Tests.Price']);

  const cargo = parseCargo('test price::total ... FAILED\ntest result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out');
  assert.deepEqual(cargo.failed, ['price::total']);

  const junit = parseJUnit('<testsuite tests="2" failures="1"><testcase classname="res://test/price.gd" name="total"><failure message="bad" /></testcase><testcase classname="res://test/price.gd" name="zero" /></testsuite>');
  assert.deepEqual(junit.failed, ['res://test/price.gd::total']);
});

test('A Node run without a complete TAP summary is incomplete, not failed', (t) => {
  const component = {id: 'app', adapter: 'node', source: ['src/**'], tests: ['tests/*.test.js']};
  const repo = makeRepo(t, {
    'src/util.js': 'export const value = 1;\n',
    'tests/crash.test.js': 'import test from "node:test";\ntest("kills the runner", () => {\n  process.kill(process.ppid, "SIGKILL");\n});\n',
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`
  });
  const result = repo.run(['run', '--mode', 'full', '--format', 'json']);
  assert.equal(result.status, 5, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'incomplete');
  assert.equal(evidence.execution.components[0].status, 'incomplete');
});

test('The pytest adapter uses a configured command and selected files', (t) => {
  const prefix = pythonPrefix();
  if (!prefix) return t.skip('Python is not available');
  const component = {
    id: 'backend',
    adapter: 'pytest',
    source: ['app/**'],
    tests: ['tests/test_*.py'],
    command: [...prefix, '-c', "print('1 passed in 0.01s')"]
  };
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`,
    'app/db.py': 'def get():\n    return 1\n',
    'tests/test_db.py': 'from app.db import get\n\ndef test_value():\n    assert get() == 1\n'
  });
  repo.write({'app/db.py': 'def get():\n    return 2\n'});
  const result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'passed');
  assert.equal(evidence.execution.components[0].adapter, 'pytest');
  assert.equal(evidence.execution.components[0].counts.passed, 1);
  assert.equal(evidence.selection.selected_count, 1);
});

test('A generic command group needs its configured success evidence', (t) => {
  const component = {
    id: 'app',
    adapter: 'command',
    source: ['src/**'],
    tests: ['tests/*.js'],
    command: [process.execPath, '-e', 'console.log("PASS")'],
    success_pattern: 'PASS'
  };
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`,
    'src/util.js': 'export const value = 1;\n',
    'tests/placeholder.js': 'process.exit(0);\n'
  });
  repo.write({'src/util.js': 'export const value = 2;\n'});
  const result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'passed');
  assert.equal(evidence.execution.components[0].adapter, 'command');
  assert.equal(evidence.execution.components[0].runs[0].exit_code, 0);
});
