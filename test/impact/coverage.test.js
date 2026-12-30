import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {makeRepo, nodeConfig, passingTest} from './helpers.js';
import {parseLcov} from '../../shared/scripts/impact/coverage.js';

function files(extra = {}) {
  return {
    'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`,
    'src/util.js': 'export const value = 2;\n',
    'src/dynamic.js': 'export const loaded = (name) => import(name);\n',
    'tests/util.test.js': passingTest('util'),
    'tests/dyn.test.js': "import test from 'node:test';\ntest('dyn', () => {});\n",
    ...extra
  };
}

function plan(repo) {
  const result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function writeMap(repo, tests) {
  const dir = path.join(repo.root, '.nidarium-verify');
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, 'coverage-map.json'), JSON.stringify({version: 1, tests}));
}

test('A coverage map adds the test that executed a changed file', (t) => {
  const repo = makeRepo(t, files());
  repo.write({'src/dynamic.js': 'export const loaded = (name) => import(name); // edit\n'});
  const without = plan(repo);
  assert.equal(without.coverage_map, null);
  writeMap(repo, {'tests/dyn.test.js': ['src/dynamic.js']});
  const withMap = plan(repo);
  const entry = withMap.selection.tests.find((candidate) => candidate.path === 'tests/dyn.test.js');
  assert.ok(entry.reasons.some((reason) => reason.rule === 'coverage-map'));
  assert.equal(withMap.coverage_map.tests, 1);
  assert.match(withMap.coverage_map.sha256, /^sha256:/);
});

test('A coverage map never removes a test other rules selected', (t) => {
  const repo = makeRepo(t, files());
  repo.write({'src/util.js': 'export const value = 2; // edit\n'});
  const baseline = plan(repo).selection.tests.map((entry) => entry.path);
  writeMap(repo, {'tests/dyn.test.js': ['src/dynamic.js']});
  const withMap = plan(repo).selection.tests.map((entry) => entry.path);
  for (const test of baseline) assert.ok(withMap.includes(test), `${test} was dropped`);
});

test('A mapped test that is no longer discovered is noted, not selected', (t) => {
  const repo = makeRepo(t, files());
  repo.write({'src/util.js': 'export const value = 2; // edit\n'});
  writeMap(repo, {'tests/gone.test.js': ['src/util.js']});
  const result = plan(repo);
  assert.ok(!result.selection.tests.some((entry) => entry.path === 'tests/gone.test.js'));
  assert.ok(result.selection.notes.some((note) => note.includes('tests/gone.test.js')));
});

test('An invalid coverage map is a configuration error', (t) => {
  const repo = makeRepo(t, files());
  writeMap(repo, {'tests/dyn.test.js': ['../outside.js']});
  assert.equal(repo.run(['plan', '--format', 'json']).status, 4);
});

test('coverage import records the files a test executed and list shows them', (t) => {
  const repo = makeRepo(t, files());
  const lcov = [
    'TN:', 'SF:src/util.js', 'DA:1,3', 'end_of_record',
    'SF:src/dynamic.js', 'DA:1,0', 'end_of_record',
    `SF:${path.join(repo.root, 'src', 'extra.js')}`, 'DA:2,1', 'end_of_record', ''
  ].join('\n');
  repo.write({'cov.info': lcov});
  const imported = JSON.parse(repo.run(['coverage', 'import', '--test', 'tests/util.test.js', '--lcov', 'cov.info', '--format', 'json']).stdout);
  assert.deepEqual(imported.files, ['src/extra.js', 'src/util.js']);
  const listed = JSON.parse(repo.run(['coverage', 'list', '--format', 'json']).stdout);
  assert.deepEqual(listed.tests, [{test: 'tests/util.test.js', files: 2, missing: false}]);
  repo.write({'src/extra.js': 'export const extra = 1;\n'});
  const result = plan(repo);
  assert.ok(result.selection.tests.find((entry) => entry.path === 'tests/util.test.js').reasons.some((reason) => reason.rule === 'coverage-map'));
  assert.equal(repo.run(['coverage', 'remove', '--test', 'tests/util.test.js']).status, 0);
  assert.equal(repo.run(['coverage', 'remove', '--test', 'tests/util.test.js']).status, 4);
});

test('coverage import refuses unknown tests and empty reports', (t) => {
  const repo = makeRepo(t, files());
  repo.write({'cov.info': 'SF:src/util.js\nDA:1,0\nend_of_record\n'});
  assert.equal(repo.run(['coverage', 'import', '--test', 'tests/nope.test.js', '--lcov', 'cov.info']).status, 4);
  assert.equal(repo.run(['coverage', 'import', '--test', 'tests/util.test.js', '--lcov', 'cov.info']).status, 4);
  assert.equal(repo.run(['coverage', 'import', '--test', 'tests/util.test.js']).status, 4);
});

test('parseLcov keeps executed files and entries without line data', () => {
  const text = 'SF:a.js\nDA:1,0\nDA:2,5\nend_of_record\nSF:b.js\nDA:1,0\nend_of_record\nSF:c.js\nend_of_record\nSF:../out.js\nDA:1,1\nend_of_record\n';
  assert.deepEqual(parseLcov(text, '/repo'), ['a.js', 'c.js']);
});
