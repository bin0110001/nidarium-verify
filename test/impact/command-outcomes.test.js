import test from 'node:test';
import assert from 'node:assert/strict';
import {runSelection} from '../../shared/scripts/impact/runner.js';

function run(script, expected, {pattern = '^PASS$', limit = 100} = {}) {
  const component = {
    id: 'app', adapter: 'command', command: [process.execPath, '-e', script], success_pattern: pattern
  };
  const execution = {timeout_seconds: 30, max_output_bytes: limit};
  const result = runSelection({
    root: process.cwd(), config: {components: [component], execution},
    selection: {tests: [{component: 'app', path: 'example.js'}]},
    env: {...process.env, FIXTURE_SECRET: 'confidential-value'}
  });
  const [group] = result.components;
  assert.equal(result.status, expected);
  assert.equal(group.status, expected);
  assert.equal(group.runs[0].status, expected);
  assert.ok(group.runs[0].output.length <= limit);
  assert.doesNotMatch(JSON.stringify(result), /confidential-value/);
  return group;
}

test('REQ-QA-008 truncating a command log cannot create a success match', () => {
  run('process.stdout.write("NOT PASS")', 'incomplete', {limit: 4});
});

test('REQ-QA-008 truncating a command log cannot erase a success match', () => {
  const group = run('console.log("PASS"); console.log("diagnostics")', 'passed', {pattern: '^PASS\\n', limit: 4});
  assert.equal(group.runs[0].output, 'ics\n');
});

test('REQ-QA-008 command success evidence must come from one stream', () => {
  run('process.stdout.write("PA"); process.stderr.write("SS")', 'incomplete');
  run('console.log("diagnostic"); process.stderr.write("PASS")', 'passed');
  run('process.stdout.write("PASS"); process.exitCode = 1', 'failed');
});

test('REQ-QA-008 redaction cannot manufacture command success evidence', () => {
  const group = run('process.stdout.write(process.env.FIXTURE_SECRET)', 'incomplete', {pattern: 'REDACTED'});
  assert.equal(group.runs[0].output, '[REDACTED]');
});

test('REQ-QA-008 empty command output cannot supply success evidence', () => {
  run('void 0', 'incomplete', {pattern: '.*'});
});

test('REQ-QA-008 command capture overflow invalidates partial success', () => {
  const group = run('process.stdout.write("PASS" + "x".repeat(17 * 1024 * 1024))', 'incomplete', {pattern: 'PASS'});
  assert.match(group.reason, /output limit/);
});
