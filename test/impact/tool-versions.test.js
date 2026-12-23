import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {versionMatches} from '../../shared/scripts/impact/toolchain.js';
import {makeRepo, nodeConfig, passingTest, writeConfig} from './helpers.js';

const FAKE_PYTHON = `const args = process.argv.slice(2);
if (args.includes('-c')) { console.log('3.12.4'); process.exit(0); }
if (args.includes('--version')) { console.log('pytest 8.3.4'); process.exit(0); }
process.exit(1);
`;

function fixture(t, extra = {}) {
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`,
    'src/util.js': 'export const value = 1;\n',
    'tests/util.test.js': passingTest('util'),
    'fake-python.js': FAKE_PYTHON,
    ...extra
  });
  return repo;
}

test('Expected tool versions match exact and dot-boundary prefix values', () => {
  assert.ok(versionMatches('v22.14.0', '22'));
  assert.ok(versionMatches('v22.14.0', '22.14'));
  assert.ok(versionMatches('v22.14.0', 'v22.14.0'));
  assert.ok(versionMatches('3.12.4', '3.12'));
  assert.ok(versionMatches('1.2.3', '1.2.3'));
  assert.ok(!versionMatches('3.120.0', '3.12'));
  assert.ok(!versionMatches('1.2.30', '1.2.3'));
  assert.ok(!versionMatches(null, '22'));
  assert.ok(!versionMatches('', '22'));
});

test('Matching expected tool versions pass doctor and runs', (t) => {
  const repo = fixture(t);
  writeConfig(repo, nodeConfig({
    execution: {python: [process.execPath, path.join(repo.root, 'fake-python.js')]},
    tool_versions: {node: String(process.version).replace(/^v/, ''), python: '3.12', pytest: '8.3'}
  }));
  repo.commit('configured tool versions');
  repo.write({'src/util.js': 'export const value = 2;\n'});

  const doctor = repo.run(['doctor', '--format', 'json']);
  assert.equal(doctor.status, 0, doctor.stderr || doctor.stdout);
  const check = JSON.parse(doctor.stdout).checks.find((entry) => entry.name === 'tool-versions');
  assert.equal(check.status, 'ok');
  assert.match(check.detail, /3 expected tool version\(s\) match/);

  const run = repo.run(['run', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr || run.stdout);
  assert.equal(JSON.parse(run.stdout).verification_status, 'passed');
});

test('Mismatched expected tool versions warn in doctor and stop runs', (t) => {
  const repo = fixture(t);
  writeConfig(repo, nodeConfig({
    execution: {python: [process.execPath, path.join(repo.root, 'fake-python.js')]},
    tool_versions: {node: '0.0.0', python: '3.11', vitest: '1.0.0'}
  }));
  repo.write({'src/util.js': 'export const value = 2;\n'});

  const doctor = repo.run(['doctor', '--format', 'json']);
  assert.equal(doctor.status, 0, doctor.stderr || doctor.stdout);
  const check = JSON.parse(doctor.stdout).checks.find((entry) => entry.name === 'tool-versions');
  assert.equal(check.status, 'warn');
  assert.match(check.detail, /node expected 0\.0\.0, resolved /);
  assert.match(check.detail, /python expected 3\.11, resolved 3\.12\.4/);
  assert.match(check.detail, /vitest expected 1\.0\.0, resolved not found \(missing\)/);

  const plan = repo.run(['plan', '--format', 'json']);
  assert.equal(plan.status, 0, plan.stderr || plan.stdout);

  const run = repo.run(['run', '--format', 'json']);
  assert.equal(run.status, 4, run.stderr || run.stdout);
  const output = `${run.stdout}${run.stderr}`;
  assert.match(output, /Expected tool versions do not match/);
  assert.match(output, /node expected 0\.0\.0/);
  assert.match(output, /python expected 3\.11, resolved 3\.12\.4/);
  assert.ok(!fs.existsSync(path.join(repo.root, '.nidarium-verify', 'evidence.json')), 'a failed version check writes no evidence');
});

test('Staged runs check expected tool versions from the staged configuration', (t) => {
  const repo = fixture(t);
  repo.write({
    'src/util.js': 'export const value = 2;\n',
    'tests/util.test.js': passingTest('util')
  });
  writeConfig(repo, nodeConfig({tool_versions: {node: '0.0.0'}}));
  repo.git('add', 'src/util.js', 'tests/util.test.js', 'nidarium-verify.json');

  const plan = repo.run(['plan', '--staged', '--format', 'json']);
  assert.equal(plan.status, 0, plan.stderr || plan.stdout);

  const run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 4, run.stderr || run.stdout);
  assert.match(`${run.stdout}${run.stderr}`, /Expected tool versions do not match: node expected 0\.0\.0/);
});
