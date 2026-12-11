import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {config, makeRepo} from './helpers.js';

const fakeGodot = `const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const project = args[args.indexOf('--path') + 1];
const report = args[args.indexOf('-rd') + 1];
const directory = report.startsWith('res://') ? path.resolve(project, report.slice('res://'.length)) : report;
fs.mkdirSync(directory, {recursive: true});
const failed = process.env.FAKE_GODOT_FAILED === '1';
const tests = failed ? 2 : 1;
const body = '<testsuites><testsuite name="fixture" tests="' + tests + '" failures="' + (failed ? 1 : 0) + '" errors="0" skipped="0"><testcase name="positive"/></testsuite></testsuites>';
fs.writeFileSync(path.join(directory, 'results.xml'), body);
process.exit(failed ? 100 : 0);
`;

const stubGdUnit = `extends SceneTree

func _init():
	var args := OS.get_cmdline_args()
	var directory := ""
	for index in range(args.size()):
		if args[index] == "-rd" and index + 1 < args.size():
			directory = args[index + 1]
	if directory.begins_with("res://"):
		directory = ProjectSettings.globalize_path(directory)
	DirAccess.make_dir_recursive_absolute(directory)
	var file := FileAccess.open(directory.path_join("results.xml"), FileAccess.WRITE)
	file.store_string('<?xml version="1.0" encoding="UTF-8"?><testsuites><testsuite name="fixture" tests="1" failures="0" errors="0" skipped="0"><testcase name="positive"/></testsuite></testsuites>')
	file.close()
	quit(0)
`;

const files = {
  'project.godot': 'config_version=5\n\n[application]\n\nconfig/name="fixture"\n',
  'src/player.gd': 'extends Node\n',
  'tests/app_test.gd': 'extends Node\n',
  'tools/fake-godot.js': fakeGodot
};

function godotConfig(execution = {godot: [process.execPath, 'tools/fake-godot.js']}) {
  return config([
    {id: 'app', adapter: 'godot', source: ['src/**'], tests: ['tests/**/*.gd'], project: 'project.godot'}
  ], {execution});
}

test('The godot adapter reads a passing JUnit report', (t) => {
  const repo = makeRepo(t, {
    ...files,
    'nidarium-verify.json': `${JSON.stringify(godotConfig(), null, 2)}\n`
  });
  repo.write({'src/player.gd': '# Player.\nextends Node\n'});
  const result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'passed');
  assert.equal(evidence.execution.components[0].adapter, 'godot');
  assert.equal(evidence.execution.components[0].counts.passed, 1);
  assert.equal(evidence.execution.components[0].counts.tests, 1);
});

test('The godot adapter reports failed JUnit results', (t) => {
  const repo = makeRepo(t, {
    ...files,
    'nidarium-verify.json': `${JSON.stringify(godotConfig(), null, 2)}\n`
  });
  repo.write({'src/player.gd': '# Player.\nextends Node\n'});
  const result = repo.run(['run', '--format', 'json'], {env: {FAKE_GODOT_FAILED: '1'}});
  assert.equal(result.status, 3, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'failed');
  assert.equal(evidence.execution.components[0].counts.failed, 1);
});

test('A missing godot command reports incomplete execution', (t) => {
  const repo = makeRepo(t, {
    ...files,
    'nidarium-verify.json': `${JSON.stringify(godotConfig({godot: ['definitely-missing-godot-command']}), null, 2)}\n`
  });
  repo.write({'src/player.gd': '# Player.\nextends Node\n'});
  const result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 5, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'incomplete');
  assert.match(evidence.execution.components[0].reason, /godot command was not found/);
});

test('The godot adapter runs a real Godot install', (t) => {
  const command = process.env.GODOT || 'godot';
  const probe = spawnSync(command, ['--version'], {encoding: 'utf8', timeout: 60000});
  if (probe.status !== 0) {
    return t.skip('real Godot is not available (godot --version did not run); install Godot 4 or set GODOT');
  }
  const component = {id: 'app', adapter: 'godot', source: ['src/**'], tests: ['tests/**/*.gd'], project: 'project.godot'};
  const repo = makeRepo(t, {
    ...files,
    '.gitignore': '.godot/\n',
    'addons/gdUnit4/bin/GdUnitCmdTool.gd': stubGdUnit,
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`
  });
  repo.write({'src/player.gd': '# Player.\nextends Node\n'});
  const result = repo.run(['run', '--working-tree', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'passed');
  assert.equal(evidence.execution.components[0].adapter, 'godot');
  assert.equal(evidence.execution.components[0].counts.passed, 1);
  assert.equal(evidence.execution.components[0].runs[0].exit_code, 0);
});
