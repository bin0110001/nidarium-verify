import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {config, makeRepo} from './helpers.js';

const component = {id: 'app', adapter: 'node', source: ['src/**'], tests: ['tests/*.test.js']};

function failingRepo(t) {
  return makeRepo(t, {
    'src/util.js': 'export const value = 1;\n',
    'src/other.js': 'export const other = 1;\n',
    'tests/failing.test.js': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport {value} from "../src/util.js";\ntest("fails", () => assert.equal(value, 2));\n',
    'tests/other.test.js': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport {other} from "../src/other.js";\ntest("other", () => assert.equal(other, 1));\n',
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`
  });
}

test('A recorded full-suite failure runs in later affected selections', (t) => {
  const repo = failingRepo(t);
  let result = repo.run(['run', '--mode', 'full', '--format', 'json']);
  assert.equal(result.status, 3, result.stdout || result.stderr);

  result = repo.run(['regression', 'add', '--test', 'tests/failing.test.js', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const added = JSON.parse(result.stdout);
  assert.equal(added.action, 'added');
  assert.equal(added.case.test, 'tests/failing.test.js');
  assert.equal(added.case.component, 'app');
  assert.match(added.case.reason, /missed by affected selection/);
  assert.equal(added.case.evidence.path, '.nidarium-verify/evidence.json');
  assert.ok(fs.existsSync(path.join(repo.root, '.nidarium-verify', 'regression-cases.json')));

  repo.write({'src/other.js': 'export const other = 2;\n'});
  result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const plan = JSON.parse(result.stdout);
  assert.deepEqual(plan.selection.tests.map((entry) => entry.path), ['tests/failing.test.js', 'tests/other.test.js']);
  const failing = plan.selection.tests.find((entry) => entry.path === 'tests/failing.test.js');
  assert.ok(failing.reasons.some((reason) => reason.rule === 'regression-case'));

  result = repo.run(['regression', 'list', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  assert.equal(JSON.parse(result.stdout).cases.length, 1);

  result = repo.run(['regression', 'remove', '--test', 'tests/failing.test.js', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  result = repo.run(['plan', '--format', 'json']);
  assert.deepEqual(JSON.parse(result.stdout).selection.tests.map((entry) => entry.path), ['tests/other.test.js']);
});

test('explain includes recorded regression cases like plan', (t) => {
  const repo = failingRepo(t);
  let result = repo.run(['run', '--mode', 'full', '--format', 'json']);
  assert.equal(result.status, 3, result.stdout || result.stderr);
  result = repo.run(['regression', 'add', '--test', 'tests/failing.test.js', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);

  result = repo.run(['explain', '--file', 'src/other.js', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const selection = JSON.parse(result.stdout).selection;
  const failing = selection.tests.find((entry) => entry.path === 'tests/failing.test.js');
  assert.ok(failing, 'explain should include the recorded regression case');
  assert.ok(failing.reasons.some((reason) => reason.rule === 'regression-case'));
  assert.ok(selection.tests.some((entry) => entry.path === 'tests/other.test.js'));

  result = repo.run(['explain', '--file', 'src/other.js']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  assert.match(result.stdout, /tests\/failing\.test\.js \[regression-case\]/);
});

test('regression add rejects a passing run and an unknown test', (t) => {
  const repo = makeRepo(t, {
    'src/other.js': 'export const other = 1;\n',
    'tests/other.test.js': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport {other} from "../src/other.js";\ntest("other", () => assert.equal(other, 1));\n',
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`
  });
  let result = repo.run(['run', '--mode', 'full', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);

  result = repo.run(['regression', 'add', '--test', 'tests/other.test.js', '--format', 'json']);
  assert.equal(result.status, 4);
  assert.match(JSON.parse(result.stdout).error, /not failed/);

  result = repo.run(['regression', 'add', '--test', 'tests/missing.test.js', '--format', 'json']);
  assert.equal(result.status, 4);
  assert.match(JSON.parse(result.stdout).error, /not a discovered test/);
});
