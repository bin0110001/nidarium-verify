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
const body = process.env.FAKE_JUNIT || '<testsuites><testsuite name="fixture" tests="' + tests + '" failures="' + (failed ? 1 : 0) + '" errors="0" skipped="0"><testcase name="positive"/></testsuite></testsuites>';
fs.writeFileSync(path.join(directory, 'results.xml'), body);
if (process.env.FAKE_DUPLICATE) {
  fs.mkdirSync(path.join(directory, 'other'));
  fs.writeFileSync(path.join(directory, 'other', 'results.xml'), body);
}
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

  repo.write({'addons/gdUnit4/bin/GdUnitCmdTool.gd': stubGdUnit.replace(
    '<testcase name="positive"/>', '<testcase name="positive"><error/></testcase>'
  )});
  const failed = repo.run(['run', '--working-tree', '--format', 'json']);
  assert.equal(failed.status, 3, failed.stdout || failed.stderr);
  const componentResult = JSON.parse(failed.stdout).execution.components[0];
  assert.deepEqual(componentResult.failed_tests, ['positive']);
  assert.equal(componentResult.runs[0].exit_code, 0);
});

test('REQ-QA-008 reconciles GdUnit case outcomes and suite counters at exit zero', (t) => {
  const repo = makeRepo(t, {...files, 'nidarium-verify.json': JSON.stringify(godotConfig())});
  repo.write({'src/player.gd': '# Player.\nextends Node\n'});
  const run = (xml, status, extra = {}) => {
    const result = repo.run(['run', '--format', 'json'], {env: {FAKE_JUNIT: xml, ...extra}});
    const evidence = JSON.parse(result.stdout);
    const component = evidence.execution.components[0];
    assert.equal(evidence.verification_status, status, xml);
    assert.equal(component.status, status);
    assert.equal(component.runs[0].status, status);
    return component;
  };
  for (const outcome of ['failure', 'error']) {
    const xml = `<testsuite tests="1" failures="0" errors="0"><testcase classname="player" name="jump"><${outcome}/></testcase></testsuite>`;
    const failure = run(xml, 'failed');
    assert.deepEqual(failure.failed_tests, ['player::jump']);
    assert.equal(failure.counts.failed, 1);
  }
  const good = '<testsuite tests="1"><testcase name="jump"/></testsuite>';
  run(good.replace('tests="1"', 'tests="2"'), 'incomplete');
  run(good.replace('tests="1"', 'tests="-1"'), 'incomplete');
  run(good.replace('</testsuite>', ''), 'incomplete');
  run(good, 'incomplete', {FAKE_DUPLICATE: '1'});
  run(good.replace('tests="1"', 'failures="1"'), 'failed');
  const nested = `<testsuites tests="2"><testsuite tests='2' skipped="1">${good}
    <testcase name="walk"><skipped/></testcase><!-- <error/> -->
    <system-out><![CDATA[<failure/>]]></system-out></testsuite></testsuites>`;
  assert.deepEqual(run(nested, 'passed').counts, {tests: 2, passed: 1, failed: 0, skipped: 1});
});
