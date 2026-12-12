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

test('regression add infers a Node test file from the TAP location', (t) => {
  const repo = failingRepo(t);
  let result = repo.run(['run', '--mode', 'full', '--format', 'json']);
  assert.equal(result.status, 3, result.stdout || result.stderr);
  const failed = JSON.parse(result.stdout).execution.components[0].failed_tests;
  assert.ok(failed.some((name) => name.startsWith('tests/failing.test.js :: ')), failed.join(', '));

  result = repo.run(['regression', 'add', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const added = JSON.parse(result.stdout).case;
  assert.equal(added.test, 'tests/failing.test.js');
  assert.ok(added.evidence.failed_tests.some((name) => name.startsWith('tests/failing.test.js :: ')));
});

test('A Node failure thrown in a helper is attributed to the test file', (t) => {
  const repo = makeRepo(t, {
    'src/util.js': 'export const value = 1;\n',
    'tests/helper.js': 'export function check(value) {\n  if (value !== 2) throw new Error("bad");\n}\n',
    'tests/helper.test.js': 'import test from "node:test";\nimport {check} from "./helper.js";\ntest("helper_fails", () => check(1));\n',
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`
  });
  const result = repo.run(['run', '--mode', 'full', '--format', 'json']);
  assert.equal(result.status, 3, result.stdout || result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).execution.components[0].failed_tests, ['tests/helper.test.js :: helper_fails']);
});

test('regression add infers the failed test file from a file-qualified name', (t) => {
  const repo = failingRepo(t);
  let result = repo.run(['run', '--mode', 'full', '--format', 'json']);
  assert.equal(result.status, 3, result.stdout || result.stderr);

  // A pytest, Playwright, Vitest or Jest report names the file with the test.
  const evidenceFile = path.join(repo.root, '.nidarium-verify', 'evidence.json');
  const evidence = JSON.parse(fs.readFileSync(evidenceFile, 'utf8'));
  evidence.execution.components[0].failed_tests = ['tests/failing.test.js::test_fails'];
  fs.writeFileSync(evidenceFile, `${JSON.stringify(evidence, null, 2)}\n`);

  result = repo.run(['regression', 'add', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const added = JSON.parse(result.stdout).case;
  assert.equal(added.test, 'tests/failing.test.js');
  assert.deepEqual(added.evidence.failed_tests, ['tests/failing.test.js::test_fails']);
});

test('A regression case whose test was deleted is noted, not a config error', (t) => {
  const repo = failingRepo(t);
  let result = repo.run(['run', '--mode', 'full', '--format', 'json']);
  assert.equal(result.status, 3, result.stdout || result.stderr);
  result = repo.run(['regression', 'add', '--test', 'tests/failing.test.js', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);

  repo.remove('tests/failing.test.js');
  repo.write({'src/other.js': 'export const other = 2;\n'});
  result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const plan = JSON.parse(result.stdout);
  assert.deepEqual(plan.selection.tests.map((entry) => entry.path), ['tests/other.test.js']);
  assert.ok(plan.selection.notes.some((note) => note.includes('tests/failing.test.js')), JSON.stringify(plan.selection.notes));

  result = repo.run(['regression', 'list', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const cases = JSON.parse(result.stdout).cases;
  assert.equal(cases.length, 1);
  assert.equal(cases[0].missing, true);

  result = repo.run(['regression', 'list']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  assert.match(result.stdout, /missing test/);
});

test('A regression case records a review date, and confirm moves it', (t) => {
  const repo = failingRepo(t);
  let result = repo.run(['run', '--mode', 'full', '--format', 'json']);
  assert.equal(result.status, 3, result.stdout || result.stderr);
  result = repo.run(['regression', 'add', '--test', 'tests/failing.test.js', '--days', '1', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  assert.equal(JSON.parse(result.stdout).case.review_after, new Date(Date.now() + 86400000).toISOString().slice(0, 10));

  const casesFile = path.join(repo.root, '.nidarium-verify', 'regression-cases.json');
  const stored = JSON.parse(fs.readFileSync(casesFile, 'utf8'));
  stored.cases[0].review_after = '2020-01-01';
  fs.writeFileSync(casesFile, JSON.stringify(stored));
  repo.write({'src/other.js': 'export const other = 2;\n'});
  result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  assert.ok(JSON.parse(result.stdout).selection.notes.some((note) => /due for review/.test(note)));

  result = repo.run(['regression', 'list', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  assert.equal(JSON.parse(result.stdout).cases[0].review_due, true);

  result = repo.run(['regression', 'confirm', '--test', 'tests/failing.test.js', '--days', '30', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  assert.ok(JSON.parse(result.stdout).case.review_after > '2020-01-01');
  result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  assert.ok(!JSON.parse(result.stdout).selection.notes.some((note) => /due for review/.test(note)));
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
