import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {config, makeRepo, nodeConfig} from './helpers.js';

function stagedRepo(t, files = {}) {
  return makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`,
    'src/util.js': 'export const value = 1;\n',
    'src/other.js': 'export const other = 1;\n',
    'tests/util.test.js': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {value} from '../src/util.js';\ntest('util', () => assert.equal(value, 1));\n",
    ...files
  });
}

test('run --staged tests staged content and records snapshot-bound evidence', (t) => {
  const repo = stagedRepo(t);
  repo.write({
    'src/util.js': 'export const value = 2;\n',
    'tests/util.test.js': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {value} from '../src/util.js';\ntest('util', () => assert.equal(value, 2));\n"
  });
  repo.git('add', 'src/util.js', 'tests/util.test.js');
  repo.write({
    'src/util.js': 'export const value = 3;\n',
    'src/untracked.js': 'export const untracked = 1;\n'
  });
  const before = fs.readFileSync(path.join(repo.root, 'src/util.js'), 'utf8');
  const worktreeStatus = () => repo.git('status', '--porcelain')
    .split('\n')
    .filter((line) => line && !line.includes('.nidarium-verify/'))
    .join('\n');
  const statusBefore = worktreeStatus();

  const run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const evidence = JSON.parse(run.stdout);
  assert.equal(evidence.verification_status, 'passed');
  assert.equal(evidence.scope.kind, 'staged');
  assert.equal(evidence.scope.delivery, false);
  assert.equal(evidence.snapshot.kind, 'staged-index');
  assert.match(evidence.snapshot.digest, /^sha256:/);
  assert.equal(evidence.snapshot.files, 4);
  assert.equal(evidence.workspace.content_digest_before, evidence.snapshot.digest);
  assert.equal(evidence.workspace.content_digest, evidence.snapshot.digest);
  assert.equal(evidence.workspace.stable, true);
  assert.equal(evidence.execution.status, 'passed');
  assert.equal(evidence.execution.components[0].adapter, 'node');
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/util.js'), 'utf8'), before);
  assert.equal(worktreeStatus(), statusBefore);
  assert.ok(!fs.existsSync(path.join(repo.root, '.nidarium-verify', 'snapshot.json')));

  const human = repo.run(['run', '--staged']);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assert.match(human.stdout, /Tested staged snapshot: sha256:/);

  let verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence.json', '--config', 'nidarium-verify.json', '--format', 'json']);
  assert.equal(verify.status, 0, verify.stdout);
  assert.equal(JSON.parse(verify.stdout).valid, true);
  let doctor = repo.run(['doctor', '--format', 'json']);
  assert.equal(doctor.status, 0, doctor.stderr || doctor.stdout);
  assert.ok(!JSON.parse(doctor.stdout).checks.some((entry) => entry.name === 'stale-evidence'), 'staged evidence is current while the index is unchanged');

  repo.git('add', 'src/util.js');
  verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence.json', '--config', 'nidarium-verify.json', '--format', 'json']);
  assert.equal(verify.status, 6, verify.stdout);
  assert.match(JSON.parse(verify.stdout).reasons.join(' '), /stale/);
  doctor = repo.run(['doctor', '--format', 'json']);
  const stale = JSON.parse(doctor.stdout).checks.find((entry) => entry.name === 'stale-evidence');
  assert.ok(stale, 'a staged index change makes staged evidence stale');
  assert.match(stale.detail, /staged index changed/);
});

test('run --staged fails staged tests even when the worktree fixes them', (t) => {
  const repo = stagedRepo(t);
  repo.write({
    'tests/util.test.js': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {value} from '../src/util.js';\ntest('util', () => assert.equal(value, 5));\n"
  });
  repo.git('add', 'tests/util.test.js');
  repo.write({'src/util.js': 'export const value = 5;\n'});
  const before = fs.readFileSync(path.join(repo.root, 'src/util.js'), 'utf8');

  const run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 3, run.stderr || run.stdout);
  const evidence = JSON.parse(run.stdout);
  assert.equal(evidence.verification_status, 'failed');
  assert.equal(evidence.scope.kind, 'staged');
  assert.equal(evidence.execution.status, 'failed');
  assert.deepEqual(evidence.execution.components[0].failed_tests, ['tests/util.test.js :: util']);
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/util.js'), 'utf8'), before);
  assert.ok(!fs.existsSync(path.join(repo.root, '.nidarium-verify', 'snapshot.json')));

  const human = repo.run(['run', '--staged']);
  assert.equal(human.status, 3, human.stderr || human.stdout);
  assert.match(human.stdout, /Failed tests:\n  tests\/util\.test\.js :: util/);
  assert.match(human.stdout, /Staged changes: M tests\/util\.test\.js/);
  assert.match(human.stdout, /Next step: fix the failure, stage the fix, then run nidarium-verify pre-commit again\./);

  const direct = repo.run(['pre-commit']);
  assert.equal(direct.status, 3, direct.stderr || direct.stdout);
  assert.match(direct.stdout, /Failed tests:\n  tests\/util\.test\.js :: util/);
});

test('run --staged rejects unsupported adapters', (t) => {
  const cargo = config([
    {
      id: 'app',
      adapter: 'cargo',
      source: ['src/**'],
      tests: ['tests/*.test.js'],
      project: 'Cargo.toml'
    }
  ]);
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(cargo, null, 2)}\n`,
    'Cargo.toml': '[package]\nname = "fixture"\nversion = "0.1.0"\n',
    'src/util.js': 'export const value = 1;\n',
    'tests/placeholder.test.js': "import test from 'node:test';\ntest('placeholder', () => {});\n"
  });
  repo.write({'src/util.js': 'export const value = 2;\n'});
  repo.git('add', 'src/util.js');
  const run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 4, run.stderr || run.stdout);
  assert.match(JSON.parse(run.stdout).error, /only the Node, pytest, command, Vitest, Jest, Playwright and \.NET adapters/);
  assert.match(JSON.parse(run.stdout).error, /app \(cargo\)/);
  assert.ok(!fs.existsSync(path.join(repo.root, '.nidarium-verify', 'evidence.json')));
});

test('run --staged reports stale evidence when the index changes during execution', (t) => {
  const repo = stagedRepo(t);
  repo.write({
    'tests/util.test.js': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {execFileSync} from 'node:child_process';\nimport {value} from '../src/util.js';\ntest('util', () => {\n  execFileSync('git', ['-C', process.env.STAGED_RUN_REPO, 'add', 'src/other.js']);\n  assert.equal(value, 2);\n});\n",
    'src/util.js': 'export const value = 2;\n'
  });
  repo.git('add', 'src/util.js', 'tests/util.test.js');
  repo.write({'src/other.js': 'export const other = 2;\n'});

  const run = repo.run(['run', '--staged', '--format', 'json'], {env: {STAGED_RUN_REPO: repo.root}});
  assert.equal(run.status, 6, run.stderr || run.stdout);
  const evidence = JSON.parse(run.stdout);
  assert.equal(evidence.verification_status, 'stale-workspace');
  assert.equal(evidence.workspace.stable, false);
  assert.notEqual(evidence.workspace.content_digest, evidence.snapshot.digest);
  assert.ok(!fs.existsSync(path.join(repo.root, '.nidarium-verify', 'snapshot.json')));
});

test('run --staged with no selected tests writes snapshot-bound no-tests-required evidence', (t) => {
  const repo = stagedRepo(t, {'docs/guide.md': '# Guide\n'});
  repo.write({'docs/guide.md': '# Changed\n'});
  repo.git('add', 'docs/guide.md');
  const run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const evidence = JSON.parse(run.stdout);
  assert.equal(evidence.verification_status, 'no-tests-required');
  assert.equal(evidence.snapshot.kind, 'staged-index');
  assert.match(evidence.snapshot.digest, /^sha256:/);
  assert.equal(evidence.snapshot.files, 5);
  assert.deepEqual(evidence.execution.components, []);
});

test('pre-commit runs the staged check directly and rejects scope flags', (t) => {
  const repo = stagedRepo(t);
  repo.write({
    'src/util.js': 'export const value = 2;\n',
    'tests/util.test.js': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {value} from '../src/util.js';\ntest('util', () => assert.equal(value, 2));\n"
  });
  repo.git('add', 'src/util.js', 'tests/util.test.js');
  repo.write({'src/util.js': 'export const value = 3;\n'});
  const before = fs.readFileSync(path.join(repo.root, 'src/util.js'), 'utf8');

  const run = repo.run(['pre-commit', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const evidence = JSON.parse(run.stdout);
  assert.equal(evidence.command, 'pre-commit');
  assert.equal(evidence.verification_status, 'passed');
  assert.equal(evidence.scope.kind, 'staged');
  assert.equal(evidence.snapshot.kind, 'staged-index');
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/util.js'), 'utf8'), before);
  assert.ok(fs.existsSync(path.join(repo.root, '.nidarium-verify', 'evidence.json')));

  for (const scope of [['--staged'], ['--working-tree'], ['--base', 'main'], ['--incremental']]) {
    const rejected = repo.run(['pre-commit', ...scope]);
    assert.equal(rejected.status, 4, rejected.stderr || rejected.stdout);
    assert.match(rejected.stderr, /pre-commit always checks staged content/);
  }
});
