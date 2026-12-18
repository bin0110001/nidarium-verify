// REQ-VIMP-007 / REQ-QA-008. Exercise the adapter with controlled subprocesses.
import assert from 'node:assert/strict';
import test from 'node:test';
import {runSelection} from '../../shared/scripts/impact/runner.js';

function run(program, size = 1) {
  // The interpreter probe and runner both use Node so these tests need no Python install.
  const component = {id: 'probe', adapter: 'pytest', command: [process.execPath, '-e', program, '--', '{tests}']};
  const execution = {python: [process.execPath, '-e', 'console.log("fixture")', '--'],
    timeout_seconds: 30, max_output_bytes: 200};
  const tests = Array.from({length: size}, (_, i) => ({component: 'probe', path: `case-${i}`}));
  return runSelection({root: process.cwd(), config: {components: [component], execution},
    selection: {tests, fallbacks: []}, env: {...process.env, NIDARIUM_VERIFY_PYTHON: ''}});
}

for (const [name, output, exit, expected, total] of [
  ['quiet summary', '3 passed, 1 skipped in 0.12s', 0, 'passed', 4],
  ['failure despite exit zero', '1 failed in 0.20s', 0, 'failed', 1],
  ['error despite exit zero', '1 error in 0.20s', 0, 'failed', 1],
  ['unrelated text', 'runner error while loading configuration', 0, 'incomplete'],
  ['collection only', 'collected 12 items', 0, 'incomplete'],
  ['empty', 'no tests ran in 0.01s', 5, 'no-tests-discovered', 0],
  ['trailing interruption', '1 passed in 0.02s\nrunner interrupted', 0, 'incomplete'],
  ['zero verdicts', '0 passed in 0.01s', 0, 'incomplete'],
  ['missing verdicts', 'collected 8 items\n1 passed in 0.01s', 0, 'incomplete'],
  ['deselected', 'collected 4 items / 2 deselected / 2 selected\n2 passed, 2 deselected in 0.01s', 0, 'passed', 2],
  ['two summaries', '1 passed in 0.02s\n1 passed in 0.03s', 0, 'incomplete'],
  ['contradictory empty exit', '1 passed in 0.03s', 5, 'incomplete'],
  ['unsupported count', '1 passed, 2 unknown in 0.02s', 0, 'incomplete'],
  ['warnings excluded', '=== 2 passed, 3 warnings in 0.02s ===', 0, 'passed', 2],
  ['expected failures', '1 xfailed, 1 xpassed, 1 skipped in 0.02s', 0, 'passed', 3],
  ['failed process', '1 passed in 0.02s', 1, 'failed'],
  ['hidden failure', 'FAILED tests/a.py::case\n' + 'x'.repeat(300) + '\n1 passed in 0.01s', 0, 'failed'],
  ['duplicate field', '1 passed, 2 passed in 0.01s', 0, 'incomplete'],
  ['earlier failure', '1 failed in 0.02s\n1 passed in 0.03s', 0, 'failed']
]) {
  test('REQ-VIMP-007 pytest ' + name, () => {
    const result = run(`console.log(${JSON.stringify(output)}); process.exitCode = ${exit}`);
    const component = result.components[0];
    assert.equal(result.status, expected);
    assert.equal(component.runs[0].status, expected);
    if (total !== undefined) assert.equal(component.counts.tests, total);
  });
}

test('REQ-VIMP-007 empty chunk cannot hide behind a passing chunk', () => {
  const result = run(`const empty = process.argv.length === 2;
    console.log(empty ? 'no tests ran in 0.01s' : '100 passed in 0.10s');
    process.exitCode = empty ? 5 : 0;`, 101);
  assert.deepEqual(result.components[0].runs.map(r => r.status), ['passed', 'no-tests-discovered']);
  assert.equal(result.status, 'incomplete');
});

test('REQ-VIMP-007 aggregate the actual verdicts across chunks', () => {
  const result = run('console.log("2 passed, 1 skipped in 0.02s")', 101);
  assert.equal(result.status, 'passed');
  assert.equal(result.components[0].counts.tests, 6);
  assert.equal(result.components[0].counts.skipped, 2);
});
