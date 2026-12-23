import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {config, makeRepo} from './helpers.js';
import {sha256Text} from '../../shared/scripts/impact/util.js';

function twoTestConfig(testGlob) {
  return `${JSON.stringify(config([
    {id: 'app', adapter: 'node', source: ['src/**'], tests: [testGlob]}
  ]), null, 2)}\n`;
}

const baseConfig = twoTestConfig('tests/util.test.js');
const otherConfig = twoTestConfig('tests/other.test.js');

function sourceRepo(t) {
  return makeRepo(t, {
    'nidarium-verify.json': baseConfig,
    'src/util.js': 'export const value = 1;\n',
    'src/other.js': 'export const other = 1;\n',
    'tests/util.test.js': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {value} from '../src/util.js';\ntest('util', () => assert.equal(value, 1));\n"
  });
}

// Stage a config that selects tests/other.test.js, a new test that imports
// src/other.js, and a change to src/other.js. Then remove or revert those files
// in the worktree so the staged and worktree views disagree.
function stageDifferentView(repo, {failing = false} = {}) {
  repo.write({
    'nidarium-verify.json': otherConfig,
    'src/other.js': 'export const other = 2;\n',
    'tests/other.test.js': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {other} from '../src/other.js';\ntest('other', () => assert.equal(other, ${failing ? 5 : 2}));\n`
  });
  repo.git('add', 'nidarium-verify.json', 'src/other.js', 'tests/other.test.js');
  repo.write({
    'nidarium-verify.json': baseConfig,
    'tests/extra.test.js': "import test from 'node:test';\ntest('extra', () => {});\n"
  });
  repo.remove('tests/other.test.js');
}

test('plan --staged reads configuration, tests and graph from the staged index', (t) => {
  const repo = sourceRepo(t);
  stageDifferentView(repo);
  const worktreeStatus = () => repo.git('status', '--porcelain').split('\n').filter(Boolean).join('\n');
  const statusBefore = worktreeStatus();

  const plan = repo.run(['plan', '--staged', '--format', 'json']);
  assert.equal(plan.status, 0, plan.stderr || plan.stdout);
  const output = JSON.parse(plan.stdout);
  assert.equal(output.scope.kind, 'staged');
  assert.deepEqual(output.changes.map((change) => change.path), ['nidarium-verify.json', 'src/other.js', 'tests/other.test.js']);
  assert.deepEqual(output.selection.tests.map((entry) => entry.path), ['tests/other.test.js']);
  assert.equal(output.config.path, path.join(repo.root, 'nidarium-verify.json'));
  assert.equal(output.config.sha256, sha256Text(otherConfig));
  assert.ok(!plan.stdout.includes('nidarium-verify-staged-'), 'the plan does not expose the disposable snapshot path');
  assert.equal(fs.readFileSync(path.join(repo.root, 'nidarium-verify.json'), 'utf8'), baseConfig);
  assert.equal(worktreeStatus(), statusBefore, 'plan --staged leaves the worktree unchanged');
});

test('run --staged selects and runs staged tests from the staged configuration and graph', (t) => {
  const repo = sourceRepo(t);
  stageDifferentView(repo, {failing: true});

  const run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 3, run.stderr || run.stdout);
  const evidence = JSON.parse(run.stdout);
  assert.equal(evidence.verification_status, 'failed');
  assert.equal(evidence.scope.kind, 'staged');
  assert.equal(evidence.config.path, path.join(repo.root, 'nidarium-verify.json'));
  assert.equal(evidence.config.sha256, sha256Text(otherConfig));
  assert.deepEqual(evidence.selection.selected.map((entry) => entry.path), ['tests/other.test.js']);
  assert.deepEqual(evidence.execution.components[0].failed_tests, ['tests/other.test.js :: other']);
  assert.ok(!fs.existsSync(path.join(repo.root, 'tests/other.test.js')), 'the staged test is absent from the worktree');
});

test('staged evidence stays valid when the worktree configuration differs from the staged configuration', (t) => {
  const repo = makeRepo(t, {
    'nidarium-verify.json': baseConfig,
    'src/util.js': 'export const value = 1;\n',
    'tests/util.test.js': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {value} from '../src/util.js';\ntest('util', () => assert.equal(value, 2));\n"
  });
  repo.write({
    'src/util.js': 'export const value = 2;\n',
    'tests/util.test.js': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {value} from '../src/util.js';\ntest('util', () => assert.equal(value, 2));\n"
  });
  repo.git('add', 'src/util.js', 'tests/util.test.js');
  repo.write({
    'nidarium-verify.json': `${JSON.stringify({
      version: 1,
      components: [{id: 'app', adapter: 'node', source: ['src/**'], tests: ['tests/util.test.js']}],
      selection: {default_mode: 'full'}
    }, null, 2)}\n`
  });

  const run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const evidence = JSON.parse(run.stdout);
  assert.equal(evidence.config.sha256, sha256Text(baseConfig));
  assert.equal(evidence.verification_status, 'passed');

  const verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence-staged.json', '--config', 'nidarium-verify.json', '--format', 'json']);
  assert.equal(verify.status, 0, verify.stdout);
  assert.equal(JSON.parse(verify.stdout).valid, true);

  repo.remove('nidarium-verify.json');
  const noWorktreeConfig = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence-staged.json', '--format', 'json']);
  assert.equal(noWorktreeConfig.status, 0, noWorktreeConfig.stdout);
  assert.equal(JSON.parse(noWorktreeConfig.stdout).valid, true, 'staged evidence is checked against the staged configuration');
  const strict = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence-staged.json', '--strict-tools', '--format', 'json']);
  assert.equal(strict.status, 0, strict.stdout);
  assert.equal(JSON.parse(strict.stdout).valid, true, 'strict tool check uses the staged configuration when the worktree configuration is absent');
});

test('plan --staged reports a missing staged configuration with the repository path', (t) => {
  const repo = makeRepo(t, {
    'src/util.js': 'export const value = 1;\n',
    'tests/util.test.js': "import test from 'node:test';\ntest('util', () => {});\n"
  });
  repo.write({'nidarium-verify.json': baseConfig});

  const plan = repo.run(['plan', '--staged', '--format', 'json']);
  assert.equal(plan.status, 4, plan.stderr || plan.stdout);
  const output = JSON.parse(plan.stdout);
  assert.match(output.error, /No impact configuration found/);
  assert.ok(!output.error.includes('nidarium-verify-staged-'), 'the error does not expose the disposable snapshot path');
  assert.ok(output.error.includes(repo.root));
});

test('staged planning and runs ignore worktree local selection state', (t) => {
  const testConfig = `${JSON.stringify(config([
    {id: 'app', adapter: 'node', source: ['src/**'], tests: ['tests/*.test.js']}
  ]), null, 2)}\n`;
  const utilTest = (value) => `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {value} from '../src/util.js';\ntest('util', () => assert.equal(value, ${value}));\n`;
  const repo = makeRepo(t, {
    'nidarium-verify.json': testConfig,
    'src/util.js': 'export const value = 1;\n',
    'tests/util.test.js': utilTest(1),
    'tests/other.test.js': "import test from 'node:test';\ntest('other', () => {});\n"
  });
  repo.write({
    'src/util.js': 'export const value = 2;\n',
    'tests/util.test.js': utilTest(2)
  });
  repo.git('add', 'src/util.js', 'tests/util.test.js');
  const stateDir = path.join(repo.root, '.nidarium-verify');
  fs.mkdirSync(stateDir, {recursive: true});
  fs.writeFileSync(path.join(stateDir, 'regression-cases.json'), JSON.stringify({version: 1, cases: [{test: 'tests/other.test.js'}]}));
  fs.writeFileSync(path.join(stateDir, 'coverage-map.json'), JSON.stringify({version: 1, tests: {'tests/other.test.js': ['src/util.js']}}));
  fs.writeFileSync(path.join(stateDir, 'graphify-edges.json'), JSON.stringify({version: 1, edges: [{from: 'tests/other.test.js', to: 'src/util.js'}]}));

  const working = repo.run(['plan', '--format', 'json']);
  assert.equal(working.status, 0, working.stderr || working.stdout);
  const workingPlan = JSON.parse(working.stdout);
  assert.ok(workingPlan.selection.tests.some((entry) => entry.path === 'tests/other.test.js'), 'working-tree scope uses local selection state');
  assert.ok(workingPlan.coverage_map && workingPlan.graphify);

  const stagedPlan = repo.run(['plan', '--staged', '--format', 'json']);
  assert.equal(stagedPlan.status, 0, stagedPlan.stderr || stagedPlan.stdout);
  const plan = JSON.parse(stagedPlan.stdout);
  assert.deepEqual(plan.selection.tests.map((entry) => entry.path), ['tests/util.test.js']);
  assert.equal(plan.coverage_map, null);
  assert.equal(plan.graphify, null);
  assert.ok(plan.selection.notes.some((note) => note.includes('ignores worktree local selection state')));

  const stagedRun = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(stagedRun.status, 0, stagedRun.stderr || stagedRun.stdout);
  const evidence = JSON.parse(stagedRun.stdout);
  assert.deepEqual(evidence.selection.selected.map((entry) => entry.path), ['tests/util.test.js']);
  assert.ok(evidence.selection.notes.some((note) => note.includes('ignores worktree local selection state')));
});
