import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {config, makeRepo} from './helpers.js';

const fakeGodot = `const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const project = args[args.indexOf('--path') + 1];
if (args.includes('--import')) {
  fs.mkdirSync(path.join(project, '.godot'), {recursive: true});
  fs.writeFileSync(path.join(project, '.godot', 'imported'), 'ready');
  process.exit(0);
}
if (!fs.existsSync(path.join(project, '.godot', 'imported'))) process.exit(2);
const report = args[args.indexOf('-rd') + 1];
const directory = report.startsWith('res://') ? path.resolve(project, report.slice('res://'.length)) : report;
fs.mkdirSync(directory, {recursive: true});
fs.mkdirSync(path.join(project, '.godot'), {recursive: true});
fs.writeFileSync(path.join(project, '.godot', 'cache'), 'cache');
const source = fs.readFileSync(path.join(project, 'src/player.gd'), 'utf8');
fs.readFileSync(path.join(project, 'tests/app_test.gd'), 'utf8');
const passed = source.includes('value = 2');
const body = '<testsuites><testsuite name="fixture" tests="1" failures="' + (passed ? 0 : 1) + '" errors="0" skipped="0"><testcase name="positive">' + (passed ? '' : '<failure message="failed"/>') + '</testcase></testsuite></testsuites>';
fs.writeFileSync(path.join(directory, 'results.xml'), body);
process.exit(passed ? 0 : 100);
`;

function godotConfig() {
  return config([{
    id: 'app',
    adapter: 'godot',
    source: ['src/**'],
    tests: ['tests/**/*.gd'],
    project: 'project.godot'
  }], {execution: {godot: [process.execPath, 'tools/fake-godot.js']}});
}

function godotRepo(t) {
  return makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(godotConfig(), null, 2)}\n`,
    'tools/fake-godot.js': fakeGodot,
    'project.godot': 'config_version=5\n\n[application]\n\nconfig/name="fixture"\n',
    'src/player.gd': '# value = 1\nextends Node\n',
    'tests/app_test.gd': 'extends GdUnitTestSuite\n\nconst Player = preload("res://src/player.gd")\n\nfunc test_positive() -> void:\n\tassert_bool(true).is_true()\n'
  });
}

test('run --staged runs Godot on staged content with the configured tool and records snapshot-bound evidence', (t) => {
  const repo = godotRepo(t);
  repo.write({'src/player.gd': '# value = 2\nextends Node\n'});
  repo.git('add', 'src/player.gd');
  repo.write({
    'src/player.gd': '# value = 1\nextends Node\n',
    'tools/fake-godot.js': 'process.exit(2);\n'
  });
  repo.remove('tests/app_test.gd');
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
  assert.equal(evidence.snapshot.kind, 'staged-index');
  assert.equal(evidence.snapshot.files, 5);
  assert.equal(evidence.workspace.content_digest_before, evidence.snapshot.digest);
  assert.equal(evidence.workspace.content_digest, evidence.snapshot.digest);
  assert.deepEqual(evidence.selection.selected.map((entry) => entry.path), ['tests/app_test.gd']);
  assert.equal(evidence.execution.components[0].adapter, 'godot');
  assert.deepEqual(evidence.execution.components[0].tool, {name: 'godot', version: null, source: 'config'});
  assert.equal(evidence.execution.components[0].status, 'passed');
  assert.equal(evidence.execution.components[0].counts.passed, 1);
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/player.gd'), 'utf8'), '# value = 1\nextends Node\n');
  assert.ok(!fs.existsSync(path.join(repo.root, 'tests/app_test.gd')));
  assert.ok(!fs.existsSync(path.join(repo.root, '.godot')));
  assert.equal(worktreeStatus(), statusBefore, 'staged Godot run leaves the worktree unchanged');
  assert.ok(!run.stdout.includes('nidarium-verify-staged-'), 'output does not expose the disposable snapshot path');

  const verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence-staged.json', '--config', 'nidarium-verify.json', '--format', 'json']);
  assert.equal(verify.status, 0, verify.stdout);
  assert.equal(JSON.parse(verify.stdout).valid, true);

  const direct = repo.run(['pre-commit', '--format', 'json']);
  assert.equal(direct.status, 0, direct.stderr || direct.stdout);
  const directEvidence = JSON.parse(direct.stdout);
  assert.equal(directEvidence.command, 'pre-commit');
  assert.equal(directEvidence.execution.components[0].adapter, 'godot');
});

test('run --staged fails staged Godot tests even when the worktree passes them', (t) => {
  const repo = godotRepo(t);
  repo.write({'tests/app_test.gd': 'extends GdUnitTestSuite\n\nconst Player = preload("res://src/player.gd")\n\nfunc test_positive() -> void:\n\t# staged\n\tassert_bool(true).is_true()\n'});
  repo.git('add', 'tests/app_test.gd');
  repo.write({'src/player.gd': '# value = 2\nextends Node\n'});

  const run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 3, run.stderr || run.stdout);
  const evidence = JSON.parse(run.stdout);
  assert.equal(evidence.verification_status, 'failed');
  assert.equal(evidence.execution.components[0].adapter, 'godot');
  assert.equal(evidence.execution.components[0].status, 'failed');
  assert.equal(evidence.execution.components[0].counts.failed, 1);
  assert.deepEqual(evidence.execution.components[0].failed_tests, ['positive']);
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/player.gd'), 'utf8'), '# value = 2\nextends Node\n');

  const human = repo.run(['run', '--staged']);
  assert.equal(human.status, 3, human.stderr || human.stdout);
  assert.match(human.stdout, /Failed tests:\n  positive/);
  assert.match(human.stdout, /Next step: fix the failure, stage the fix, then run nidarium-verify pre-commit again\./);
});

test('run --staged reports incomplete when the Godot project import fails', (t) => {
  const repo = godotRepo(t);
  repo.write({
    'src/player.gd': '# value = 2\nextends Node\n',
    'tools/fake-godot.js': "const args = process.argv.slice(2);\nprocess.exit(args.includes('--import') ? 4 : 0);\n"
  });
  repo.git('add', 'src/player.gd', 'tools/fake-godot.js');

  const run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 5, run.stderr || run.stdout);
  const evidence = JSON.parse(run.stdout);
  assert.equal(evidence.verification_status, 'incomplete');
  assert.equal(evidence.execution.components[0].adapter, 'godot');
  assert.equal(evidence.execution.components[0].status, 'incomplete');
  assert.equal(evidence.execution.components[0].reason, 'Godot project import failed (exit code 4)');
});
