import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {changedUtil, makeRepo, nodeConfig, passingTest} from './helpers.js';

function nodeFiles(extra = {}) {
  return {
    'package.json': '{"name":"fixture"}\n',
    'src/util.js': 'export const value = 1;\n',
    'tests/util.test.js': passingTest('util'),
    ...extra
  };
}

test('init writes a conservative Node configuration that plan can use', (t) => {
  const repo = makeRepo(t, nodeFiles());
  let result = repo.run(['init', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr);
  const created = JSON.parse(result.stdout);
  assert.equal(created.config_path, 'nidarium-verify.json');
  assert.deepEqual(created.config.components.map((component) => component.id), ['node']);
  assert.ok(fs.existsSync(path.join(repo.root, 'nidarium-verify.json')));

  repo.git('add', 'nidarium-verify.json');
  repo.commit('configuration');
  repo.write({'src/util.js': 'export const value = 2;\n'});
  result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr);
  const plan = JSON.parse(result.stdout);
  assert.ok(plan.selection.tests.some((entry) => entry.path === 'tests/util.test.js'));
});

test('init refuses to replace an existing configuration without --force', (t) => {
  const repo = makeRepo(t, nodeFiles());
  let result = repo.run(['init']);
  assert.equal(result.status, 0, result.stderr);
  const file = path.join(repo.root, 'nidarium-verify.json');
  const content = fs.readFileSync(file, 'utf8');

  result = repo.run(['init', '--format', 'json']);
  assert.equal(result.status, 4);
  assert.match(JSON.parse(result.stdout).error, /already exists/);
  assert.equal(fs.readFileSync(file, 'utf8'), content);

  result = repo.run(['init', '--force', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).config_path, 'nidarium-verify.json');
});

test('init refuses a repository with no supported tests and writes nothing', (t) => {
  const repo = makeRepo(t, {'README.md': '# Fixture\n'});
  const result = repo.run(['init', '--format', 'json']);
  assert.equal(result.status, 4);
  assert.match(JSON.parse(result.stdout).error, /no supported Node or Python tests/);
  assert.ok(!fs.existsSync(path.join(repo.root, 'nidarium-verify.json')));
});

test('init detects a Python component and its import roots', (t) => {
  const repo = makeRepo(t, {
    'pyproject.toml': '[project]\nname = "fixture"\n',
    'app/db.py': 'def load():\n    return 1\n',
    'tests/test_db.py': 'def test_db():\n    assert True\n'
  });
  const result = repo.run(['init', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr);
  const component = JSON.parse(result.stdout).config.components[0];
  assert.equal(component.id, 'python');
  assert.equal(component.adapter, 'pytest');
  assert.deepEqual(component.python_roots, ['app']);
  assert.ok(component.tests.includes('tests/**/test_*.py'));
});

test('init uses the listed test runner adapter instead of node --test', (t) => {
  for (const tool of ['vitest', 'jest']) {
    const repo = makeRepo(t, nodeFiles({
      'package.json': JSON.stringify({name: 'fixture', devDependencies: {[tool]: '^1.0.0'}, scripts: {test: `${tool} run`}})
    }));
    const result = repo.run(['init', '--format', 'json']);
    assert.equal(result.status, 0, result.stderr);
    const created = JSON.parse(result.stdout);
    assert.equal(created.config.components[0].id, tool);
    assert.equal(created.config.components[0].adapter, tool);
    assert.ok(created.warnings.some((warning) => warning.includes('Review it before the first run')));
  }
});

test('init limits vitest and jest globs to test-file names', (t) => {
  for (const tool of ['vitest', 'jest']) {
    const repo = makeRepo(t, nodeFiles({
      'package.json': JSON.stringify({name: 'fixture', devDependencies: {[tool]: '^1.0.0'}}),
      'tests/helper.js': 'export function helper() {\n  return 1;\n}\n'
    }));
    const result = repo.run(['init', '--format', 'json']);
    assert.equal(result.status, 0, result.stderr);
    const component = JSON.parse(result.stdout).config.components[0];
    assert.equal(component.adapter, tool);
    assert.deepEqual(component.tests, ['tests/**/*.spec.js', 'tests/**/*.test.js']);
  }
  const nodeRepo = makeRepo(t, {
    'package.json': '{"name":"fixture"}\n',
    'src/util.js': 'export const value = 1;\n',
    'tests/helper.js': 'export function helper() {\n  return 1;\n}\n'
  });
  const nodeResult = nodeRepo.run(['init', '--format', 'json']);
  assert.equal(nodeResult.status, 0, nodeResult.stderr);
  assert.deepEqual(JSON.parse(nodeResult.stdout).config.components[0].tests, ['tests/**/*.js']);
});

test('init does not run commands from the repository', (t) => {
  const repo = makeRepo(t, nodeFiles({
    'package.json': JSON.stringify({name: 'fixture', scripts: {test: 'node -e "require(\'fs\').writeFileSync(\'sentinel\', \'x\')"'}})
  }));
  const result = repo.run(['init']);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!fs.existsSync(path.join(repo.root, 'sentinel')));
});

test('doctor reports a missing configuration as an error', (t) => {
  const repo = makeRepo(t, {'src/util.js': 'export const value = 1;\n'});
  const result = repo.run(['doctor', '--format', 'json']);
  assert.equal(result.status, 4);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, 'error');
  const names = report.checks.map((entry) => entry.name);
  assert.ok(names.includes('repository'));
  assert.equal(report.checks.find((entry) => entry.name === 'repository').status, 'ok');
  assert.equal(report.checks.find((entry) => entry.name === 'configuration').status, 'error');
});

test('doctor reports a usable setup as ok', (t) => {
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`,
    'src/util.js': 'export const value = 1;\n',
    'tests/util.test.js': passingTest('util')
  });
  const result = repo.run(['doctor', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, 'ok');
  assert.equal(report.errors, 0);
  assert.ok(report.checks.some((entry) => entry.name === 'component:app' && entry.status === 'ok'));
  assert.ok(report.checks.some((entry) => entry.name === 'staged-adapters' && entry.status === 'ok'));
});

test('doctor warns when adapter output is not ignored', (t) => {
  const config = {
    version: 1,
    components: [
      {id: 'rust', adapter: 'cargo', source: ['src/**'], tests: ['tests/**/*.rs'], project: 'Cargo.toml'},
      {id: 'game', adapter: 'godot', source: ['scripts/**'], tests: ['test/**/*.gd'], project: 'project.godot'}
    ]
  };
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(config, null, 2)}\n`,
    'Cargo.toml': '[package]\nname = "fixture"\nversion = "0.1.0"\n',
    'src/lib.rs': 'pub fn value() -> i32 {\n    1\n}\n',
    'tests/app.rs': '#[test]\nfn app() {\n    assert_eq!(1, 1);\n}\n',
    'project.godot': 'config_version=5\n',
    'addons/gdUnit4/bin/GdUnitCmdTool.gd': 'extends SceneTree\n',
    'scripts/game.gd': 'extends Node\n',
    'test/test_game.gd': 'extends GdUnitTestSuite\n'
  });
  let result = repo.run(['doctor', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  let report = JSON.parse(result.stdout);
  assert.equal(report.status, 'warnings');
  const rust = report.checks.find((entry) => entry.name === 'ignore:rust');
  assert.equal(rust.status, 'warn');
  assert.match(rust.detail, /Cargo\.lock, target\//);
  const game = report.checks.find((entry) => entry.name === 'ignore:game');
  assert.equal(game.status, 'warn');
  assert.match(game.detail, /\.godot\//);

  repo.write({'.gitignore': 'Cargo.lock\ntarget/\n.godot/\n'});
  result = repo.run(['doctor', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  report = JSON.parse(result.stdout);
  assert.ok(report.checks.every((entry) => !entry.name.startsWith('ignore:')), JSON.stringify(report.checks.filter((entry) => entry.name.startsWith('ignore:'))));
});

test('doctor warns when a component matches no tests', (t) => {
  const config = {
    version: 1,
    components: [{id: 'app', adapter: 'node', source: ['src/**'], tests: ['missing/*.test.js']}]
  };
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(config, null, 2)}\n`,
    'src/util.js': 'export const value = 1;\n'
  });
  const result = repo.run(['doctor', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, 'warnings');
  assert.ok(report.checks.some((entry) => entry.name === 'component:app' && entry.status === 'warn'));
});

test('doctor reports a stale or held run lock and still exits 0', (t) => {
  const repo = makeRepo(t, nodeFiles({'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`}));
  const lock = '.nidarium-verify/run.lock';

  // A lock whose process has exited is what a crash leaves behind.
  const exited = spawnSync(process.execPath, ['-e', ''], {encoding: 'utf8'});
  repo.write({[lock]: `${JSON.stringify({pid: exited.pid, started_at: new Date().toISOString()})}\n`});
  let result = repo.run(['doctor', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  let report = JSON.parse(result.stdout);
  assert.equal(report.errors, 0);
  let entry = report.checks.find((item) => item.name === 'run-lock');
  assert.equal(entry.status, 'warn');
  assert.match(entry.detail, /is stale/);
  assert.match(entry.detail, new RegExp(`pid ${exited.pid}`));
  assert.match(entry.detail, /the next run reclaims it/);
  assert.ok(fs.existsSync(path.join(repo.root, lock)));

  // An empty lock has no readable holder.
  repo.write({[lock]: ''});
  result = repo.run(['doctor', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  report = JSON.parse(result.stdout);
  entry = report.checks.find((item) => item.name === 'run-lock');
  assert.equal(entry.status, 'warn');
  assert.match(entry.detail, /no readable content/);

  // A live holder is the case that blocks the next run.
  repo.write({[lock]: `${JSON.stringify({pid: process.pid, started_at: new Date().toISOString()})}\n`});
  result = repo.run(['doctor', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  report = JSON.parse(result.stdout);
  entry = report.checks.find((item) => item.name === 'run-lock');
  assert.equal(entry.status, 'ok');
  assert.match(entry.detail, /is held/);
  assert.match(entry.detail, new RegExp(`pid ${process.pid}`));
  assert.match(entry.detail, /exit code 6/);
  assert.ok(fs.existsSync(path.join(repo.root, lock)));
});

test('doctor reports local state counts and warns on invalid files', (t) => {
  const repo = makeRepo(t, nodeFiles({
    'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`,
    'src/util.js': changedUtil
  }));
  const dir = path.join(repo.root, '.nidarium-verify');
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, 'coverage-map.json'), JSON.stringify({version: 1, tests: {'tests/util.test.js': ['src/util.js']}}));
  fs.writeFileSync(path.join(dir, 'graphify-edges.json'), JSON.stringify({version: 1, edges: [{from: 'tests/util.test.js', to: 'src/util.js'}]}));
  fs.writeFileSync(path.join(dir, 'regression-cases.json'), JSON.stringify({version: 1, cases: [{test: 'tests/util.test.js'}]}));

  const stateChecks = [
    ['coverage-map', /1 test\(s\)/],
    ['graphify', /1 edge\(s\)/],
    ['regression', /1 case\(s\)/]
  ];
  let result = repo.run(['doctor', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  let report = JSON.parse(result.stdout);
  for (const [name, pattern] of stateChecks) {
    const entry = report.checks.find((item) => item.name === name);
    assert.equal(entry.status, 'ok');
    assert.match(entry.detail, pattern);
  }

  for (const [file] of [['coverage-map.json'], ['graphify-edges.json'], ['regression-cases.json']]) {
    fs.writeFileSync(path.join(dir, file), 'not json\n');
  }
  result = repo.run(['doctor', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  report = JSON.parse(result.stdout);
  assert.equal(report.errors, 0);
  for (const [name] of stateChecks) {
    const entry = report.checks.find((item) => item.name === name);
    assert.equal(entry.status, 'warn');
    assert.match(entry.detail, /not valid JSON/);
  }
});

test('doctor reports history state and warns on unreadable lines', (t) => {
  const repo = makeRepo(t, nodeFiles({
    'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`,
    'src/util.js': changedUtil
  }));
  let result = repo.run(['run', '--mode', 'full', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);

  result = repo.run(['doctor', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  let entry = JSON.parse(result.stdout).checks.find((item) => item.name === 'history');
  assert.equal(entry.status, 'ok');
  assert.match(entry.detail, /1 run\(s\)/);

  fs.appendFileSync(path.join(repo.root, '.nidarium-verify', 'history.jsonl'), 'not json\n');
  result = repo.run(['doctor', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.errors, 0);
  entry = report.checks.find((item) => item.name === 'history');
  assert.equal(entry.status, 'warn');
  assert.match(entry.detail, /unreadable line\(s\) skipped/);
});

test('doctor reports stale evidence and still exits 0', (t) => {
  const repo = makeRepo(t, nodeFiles({
    'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`,
    'src/util.js': changedUtil
  }));
  let result = repo.run(['run', '--mode', 'full', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);

  result = repo.run(['doctor', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  assert.ok(!JSON.parse(result.stdout).checks.some((item) => item.name === 'stale-evidence'));

  repo.write({'src/util.js': 'export const value = 3;\n'});
  result = repo.run(['doctor', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.errors, 0);
  const entry = report.checks.find((item) => item.name === 'stale-evidence');
  assert.equal(entry.status, 'warn');
  assert.match(entry.detail, /is stale/);
  assert.match(entry.detail, /workspace changed/);
});
