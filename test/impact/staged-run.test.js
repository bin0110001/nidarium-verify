import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {changedUtil, config, initialUtil, makeRepo, nodeConfig, passingTest} from './helpers.js';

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
  assert.deepEqual(evidence.execution.components[0].tool, {name: 'node', version: process.version, source: 'runtime'});
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/util.js'), 'utf8'), before);
  assert.equal(worktreeStatus(), statusBefore);
  assert.ok(!fs.existsSync(path.join(repo.root, '.nidarium-verify', 'snapshot.json')));

  const human = repo.run(['run', '--staged']);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assert.match(human.stdout, /Tested staged snapshot: sha256:/);

  let verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence-staged.json', '--config', 'nidarium-verify.json', '--format', 'json']);
  assert.equal(verify.status, 0, verify.stdout);
  assert.equal(JSON.parse(verify.stdout).valid, true);
  let doctor = repo.run(['doctor', '--format', 'json']);
  assert.equal(doctor.status, 0, doctor.stderr || doctor.stdout);
  assert.ok(!JSON.parse(doctor.stdout).checks.some((entry) => entry.name === 'stale-staged-evidence'), 'staged evidence is current while the index is unchanged');
  assert.ok(JSON.parse(doctor.stdout).checks.some((entry) => entry.name === 'staged-evidence' && entry.status === 'ok'));

  repo.git('add', 'src/util.js');
  verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence-staged.json', '--config', 'nidarium-verify.json', '--format', 'json']);
  assert.equal(verify.status, 6, verify.stdout);
  assert.match(JSON.parse(verify.stdout).reasons.join(' '), /stale/);
  doctor = repo.run(['doctor', '--format', 'json']);
  const stale = JSON.parse(doctor.stdout).checks.find((entry) => entry.name === 'stale-staged-evidence');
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
  assert.ok(fs.existsSync(path.join(repo.root, '.nidarium-verify', 'evidence-staged.json')));

  for (const scope of [['--staged'], ['--working-tree'], ['--base', 'main'], ['--incremental']]) {
    const rejected = repo.run(['pre-commit', ...scope]);
    assert.equal(rejected.status, 4, rejected.stderr || rejected.stdout);
    assert.match(rejected.stderr, /pre-commit always checks staged content/);
  }
});

test('staged runs and pre-commit keep delivery evidence in evidence.json', (t) => {
  const repo = stagedRepo(t);
  repo.write({
    'src/util.js': 'export const value = 2;\n',
    'tests/util.test.js': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {value} from '../src/util.js';\ntest('util', () => assert.equal(value, 2));\n"
  });
  let run = repo.run(['run', '--base', 'HEAD', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr || run.stdout);
  assert.equal(JSON.parse(run.stdout).scope.delivery, true);
  const deliveryFile = path.join(repo.root, '.nidarium-verify', 'evidence.json');
  const stagedFile = path.join(repo.root, '.nidarium-verify', 'evidence-staged.json');
  const delivery = fs.readFileSync(deliveryFile, 'utf8');

  repo.git('add', 'src/util.js', 'tests/util.test.js');
  run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr || run.stdout);
  assert.equal(JSON.parse(run.stdout).scope.kind, 'staged');
  assert.ok(fs.existsSync(stagedFile));
  assert.equal(JSON.parse(fs.readFileSync(stagedFile, 'utf8')).scope.kind, 'staged');
  assert.equal(fs.readFileSync(deliveryFile, 'utf8'), delivery, 'staged run does not overwrite delivery evidence');

  const human = repo.run(['run', '--staged']);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assert.match(human.stdout, /Evidence: .*evidence-staged\.json/);

  const direct = repo.run(['pre-commit', '--format', 'json']);
  assert.equal(direct.status, 0, direct.stderr || direct.stdout);
  assert.equal(JSON.parse(fs.readFileSync(stagedFile, 'utf8')).command, 'pre-commit');
  assert.equal(fs.readFileSync(deliveryFile, 'utf8'), delivery, 'pre-commit does not overwrite delivery evidence');

  const stagedBefore = fs.readFileSync(stagedFile, 'utf8');
  const custom = repo.run(['run', '--staged', '--report', '.nidarium-verify/custom.json', '--format', 'json']);
  assert.equal(custom.status, 0, custom.stderr || custom.stdout);
  assert.ok(fs.existsSync(path.join(repo.root, '.nidarium-verify', 'custom.json')));
  assert.equal(fs.readFileSync(stagedFile, 'utf8'), stagedBefore, '--report leaves the default staged evidence in place');
  assert.equal(fs.readFileSync(deliveryFile, 'utf8'), delivery);

  let verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence.json', '--config', 'nidarium-verify.json', '--require-delivery', '--format', 'json']);
  assert.equal(verify.status, 0, verify.stdout);
  assert.equal(JSON.parse(verify.stdout).valid, true);
  verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence-staged.json', '--config', 'nidarium-verify.json', '--format', 'json']);
  assert.equal(verify.status, 0, verify.stdout);
  assert.equal(JSON.parse(verify.stdout).valid, true);

  const doctor = repo.run(['doctor', '--format', 'json']);
  assert.equal(doctor.status, 0, doctor.stderr || doctor.stdout);
  const checks = JSON.parse(doctor.stdout).checks;
  assert.ok(checks.some((entry) => entry.name === 'evidence' && entry.status === 'ok'));
  assert.ok(checks.some((entry) => entry.name === 'staged-evidence' && entry.status === 'ok'));
  assert.ok(!checks.some((entry) => entry.name === 'stale-evidence' || entry.name === 'stale-staged-evidence'));
});

test('doctor warns about staged tool drift and verify-evidence --strict-tools rejects it', (t) => {
  const repo = stagedRepo(t, {
    'src/util.js': initialUtil,
    'tests/util.test.js': passingTest()
  });
  repo.write({'src/util.js': changedUtil, 'tests/util.test.js': passingTest()});
  repo.git('add', 'src/util.js', 'tests/util.test.js');

  const run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const evidenceFile = path.join(repo.root, '.nidarium-verify', 'evidence-staged.json');
  const evidence = JSON.parse(fs.readFileSync(evidenceFile, 'utf8'));
  assert.deepEqual(evidence.execution.components[0].tool, {name: 'node', version: process.version, source: 'runtime'});

  let doctor = repo.run(['doctor', '--format', 'json']);
  assert.equal(doctor.status, 0, doctor.stderr || doctor.stdout);
  let checks = JSON.parse(doctor.stdout).checks;
  assert.ok(checks.some((entry) => entry.name === 'tool-drift' && entry.status === 'ok'));

  let verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence-staged.json', '--config', 'nidarium-verify.json', '--strict-tools', '--format', 'json']);
  assert.equal(verify.status, 0, verify.stdout);

  evidence.execution.components[0].tool.version = 'v0.0.0-drift';
  fs.writeFileSync(evidenceFile, JSON.stringify(evidence, null, 2));
  doctor = repo.run(['doctor', '--format', 'json']);
  assert.equal(doctor.status, 0, doctor.stderr || doctor.stdout);
  checks = JSON.parse(doctor.stdout).checks;
  const drift = checks.find((entry) => entry.name === 'tool-drift');
  assert.equal(drift.status, 'warn');
  assert.match(drift.detail, /app: node v0\.0\.0-drift \(runtime\) -> node /);

  verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence-staged.json', '--config', 'nidarium-verify.json', '--strict-tools', '--format', 'json']);
  assert.equal(verify.status, 6, verify.stdout);
  const output = JSON.parse(verify.stdout);
  assert.equal(output.valid, false);
  assert.ok(output.reasons.some((reason) => reason.includes('Resolved tool changed for component app')));

  verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence-staged.json', '--config', 'nidarium-verify.json', '--format', 'json']);
  assert.equal(verify.status, 0, verify.stdout);
  assert.equal(JSON.parse(verify.stdout).valid, true, 'tool drift does not fail the default strictness');
});

test('tool drift checks cover all evidence, source, toolchain Python and removed components', (t) => {
  const repo = stagedRepo(t, {
    'src/util.js': initialUtil,
    'tests/util.test.js': passingTest()
  });
  repo.write({'src/util.js': changedUtil});
  const run = repo.run(['run', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr || run.stdout);

  const evidenceFile = path.join(repo.root, '.nidarium-verify', 'evidence.json');
  const evidence = JSON.parse(fs.readFileSync(evidenceFile, 'utf8'));
  assert.equal(evidence.snapshot?.kind, undefined);
  assert.deepEqual(evidence.execution.components[0].tool, {name: 'node', version: process.version, source: 'runtime'});

  let verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence.json', '--config', 'nidarium-verify.json', '--strict-tools', '--format', 'json']);
  assert.equal(verify.status, 0, verify.stdout);
  let doctor = repo.run(['doctor', '--format', 'json']);
  assert.equal(doctor.status, 0, doctor.stderr || doctor.stdout);
  assert.ok(JSON.parse(doctor.stdout).checks.some((entry) => entry.name === 'tool-drift' && entry.status === 'ok'));

  evidence.execution.components[0].tool.source = 'worktree';
  evidence.toolchain.python = {available: true, command: 'python', args: [], version: '0.0.0-drift', source: 'host'};
  evidence.execution.components.push({component: 'removed', tool: {name: 'cargo', version: '1.0.0', source: 'host'}});
  fs.writeFileSync(evidenceFile, JSON.stringify(evidence, null, 2));

  doctor = repo.run(['doctor', '--format', 'json']);
  assert.equal(doctor.status, 0, doctor.stderr || doctor.stdout);
  const drift = JSON.parse(doctor.stdout).checks.find((entry) => entry.name === 'tool-drift');
  assert.equal(drift.status, 'warn');
  assert.match(drift.detail, /evidence\.json: app: node .* \(worktree\) -> node .* \(runtime\)/);
  assert.match(drift.detail, /evidence\.json: toolchain python: python 0\.0\.0-drift \(host\) -> /);
  assert.ok(drift.detail.includes('removed: recorded cargo 1.0.0 (host) is not in the current configuration'));

  verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence.json', '--config', 'nidarium-verify.json', '--strict-tools', '--format', 'json']);
  assert.equal(verify.status, 6, verify.stdout);
  const reasons = JSON.parse(verify.stdout).reasons;
  assert.ok(reasons.some((reason) => reason.includes('Resolved tool changed for component app')));
  assert.ok(reasons.some((reason) => reason.includes('Resolved toolchain changed for python')));
  assert.ok(reasons.some((reason) => reason.includes('Recorded component removed is not in the current configuration')));

  verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence.json', '--config', 'nidarium-verify.json', '--format', 'json']);
  assert.equal(verify.status, 0, verify.stdout);
  assert.equal(JSON.parse(verify.stdout).valid, true, 'tool drift does not fail the default check');
});
