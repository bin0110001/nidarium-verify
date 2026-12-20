import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {resolveNodeTool} from '../../shared/scripts/impact/runner.js';
import {findCargo} from '../../shared/scripts/tool-discovery.js';
import {config, makeRepo} from './helpers.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

function realNodeTool(name) {
  const script = resolveNodeTool(ROOT, name);
  if (!script) return `node_modules/${name} was not found`;
  const probe = spawnSync(process.execPath, [script, '--version'], {encoding: 'utf8', timeout: 30000});
  return probe.status === 0 ? null : `node_modules/${name} did not run`;
}

function linkModules(repo) {
  const link = path.join(repo.root, 'node_modules');
  fs.symlinkSync(path.join(ROOT, 'node_modules'), link, process.platform === 'win32' ? 'junction' : 'dir');
  return () => fs.rmSync(link, {recursive: true, force: true});
}

function findPytest() {
  const candidates = [];
  if (process.env.NIDARIUM_VERIFY_PYTHON) candidates.push([process.env.NIDARIUM_VERIFY_PYTHON, []]);
  for (const relative of ['.venv/Scripts/python.exe', '.venv/bin/python', 'venv/Scripts/python.exe', 'venv/bin/python']) {
    const executable = path.join(ROOT, relative);
    if (fs.existsSync(executable)) candidates.push([executable, []]);
  }
  candidates.push(['python3', []], ['python', []], ['py', ['-3']]);
  const tried = [];
  for (const [command, args] of candidates) {
    tried.push([command, ...args].join(' '));
    const probe = spawnSync(command, [...args, '-m', 'pytest', '--version'], {encoding: 'utf8', timeout: 30000});
    if (probe.status === 0) return {prefix: [command, ...args], tried};
  }
  return {prefix: null, tried};
}

function findGdUnit4Addon() {
  const base = process.env.GDUNIT4_ADDON;
  if (!base) return {addon: null, reason: 'GDUNIT4_ADDON is not set'};
  for (const candidate of [base, path.join(base, 'addons', 'gdUnit4')]) {
    if (fs.existsSync(path.join(candidate, 'bin', 'GdUnitCmdTool.gd'))) return {addon: candidate, reason: null};
  }
  return {addon: null, reason: 'GDUNIT4_ADDON does not point to a GdUnit4 checkout or addons/gdUnit4 directory'};
}

function gdUnit4ClassCache(godot, addon) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nidarium-verify-gdunit4-'));
  try {
    fs.mkdirSync(path.join(directory, 'addons'), {recursive: true});
    fs.cpSync(addon, path.join(directory, 'addons', 'gdUnit4'), {recursive: true});
    fs.writeFileSync(path.join(directory, 'project.godot'), 'config_version=5\n\n[application]\n\nconfig/name="fixture"\n');
    const imported = spawnSync(godot, ['--headless', '--path', directory, '--import'], {cwd: directory, encoding: 'utf8', timeout: 120000});
    assert.equal(imported.status, 0, imported.stderr || imported.stdout);
    const cache = path.join(directory, '.godot', 'global_script_class_cache.cfg');
    assert.ok(fs.existsSync(cache), 'Godot did not create .godot/global_script_class_cache.cfg');
    return fs.readFileSync(cache, 'utf8');
  } finally {
    fs.rmSync(directory, {recursive: true, force: true});
  }
}

function assertStagedPass(run, adapter) {
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const evidence = JSON.parse(run.stdout);
  assert.equal(evidence.verification_status, 'passed');
  assert.equal(evidence.scope.kind, 'staged');
  assert.equal(evidence.snapshot.kind, 'staged-index');
  assert.equal(evidence.workspace.content_digest_before, evidence.snapshot.digest);
  assert.equal(evidence.workspace.content_digest, evidence.snapshot.digest);
  assert.equal(evidence.execution.components[0].adapter, adapter);
  assert.ok(evidence.execution.components[0].counts.passed >= 1, `${adapter} reported no passing test`);
}

test('run --staged runs real Vitest on staged content', (t) => {
  const problem = realNodeTool('vitest');
  if (problem) return t.skip(`real vitest is not available (${problem}); install it with "npm install -D vitest"`);
  const component = {id: 'app', adapter: 'vitest', source: ['src/**'], tests: ['tests/*.test.js']};
  const repo = makeRepo(t, {
    'package.json': '{"name":"real-vitest-staged","private":true,"type":"module"}\n',
    '.gitignore': 'node_modules/\n',
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`,
    'src/app.js': 'export const value = 1;\n',
    'tests/app.test.js': 'import {test, expect} from "vitest";\nimport {value} from "../src/app.js";\ntest("value", () => expect(value).toBe(1));\n'
  });
  repo.write({
    'src/app.js': 'export const value = 2;\n',
    'tests/app.test.js': 'import {test, expect} from "vitest";\nimport {value} from "../src/app.js";\ntest("value", () => expect(value).toBe(2));\n'
  });
  repo.git('add', 'src/app.js', 'tests/app.test.js');
  repo.write({'src/app.js': 'export const value = 1;\n'});
  const unlink = linkModules(repo);
  try {
    assertStagedPass(repo.run(['run', '--staged', '--format', 'json']), 'vitest');
    assert.equal(fs.readFileSync(path.join(repo.root, 'src/app.js'), 'utf8'), 'export const value = 1;\n');
  } finally {
    unlink();
  }
});

test('run --staged runs real Jest on staged content', (t) => {
  const problem = realNodeTool('jest');
  if (problem) return t.skip(`real jest is not available (${problem}); install it with "npm install -D jest"`);
  const component = {id: 'app', adapter: 'jest', source: ['src/**'], tests: ['tests/*.test.js']};
  const repo = makeRepo(t, {
    'package.json': '{"name":"real-jest-staged","private":true}\n',
    '.gitignore': 'node_modules/\n',
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`,
    'src/app.js': 'module.exports = {value: 1};\n',
    'tests/app.test.js': 'const {value} = require("../src/app.js");\ntest("value", () => expect(value).toBe(1));\n'
  });
  repo.write({
    'src/app.js': 'module.exports = {value: 2};\n',
    'tests/app.test.js': 'const {value} = require("../src/app.js");\ntest("value", () => expect(value).toBe(2));\n'
  });
  repo.git('add', 'src/app.js', 'tests/app.test.js');
  repo.write({'src/app.js': 'module.exports = {value: 1};\n'});
  const unlink = linkModules(repo);
  try {
    assertStagedPass(repo.run(['run', '--staged', '--format', 'json']), 'jest');
    assert.equal(fs.readFileSync(path.join(repo.root, 'src/app.js'), 'utf8'), 'module.exports = {value: 1};\n');
  } finally {
    unlink();
  }
});

test('run --staged runs real Playwright on staged content', (t) => {
  const problem = realNodeTool('@playwright/test');
  if (problem) return t.skip(`real playwright is not available (${problem}); install it with "npm install -D @playwright/test"`);
  const component = {id: 'app', adapter: 'playwright', source: ['src/**'], tests: ['tests/*.test.js']};
  const repo = makeRepo(t, {
    'package.json': '{"name":"real-playwright-staged","private":true}\n',
    '.gitignore': 'node_modules/\ntest-results/\n',
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`,
    'src/app.js': 'module.exports = {value: 1};\n',
    'tests/app.test.js': 'const {test, expect} = require("@playwright/test");\nconst {value} = require("../src/app.js");\ntest("value", () => expect(value).toBe(1));\n'
  });
  repo.write({
    'src/app.js': 'module.exports = {value: 2};\n',
    'tests/app.test.js': 'const {test, expect} = require("@playwright/test");\nconst {value} = require("../src/app.js");\ntest("value", () => expect(value).toBe(2));\n'
  });
  repo.git('add', 'src/app.js', 'tests/app.test.js');
  repo.write({'src/app.js': 'module.exports = {value: 1};\n'});
  const unlink = linkModules(repo);
  try {
    assertStagedPass(repo.run(['run', '--staged', '--format', 'json']), 'playwright');
    assert.equal(fs.readFileSync(path.join(repo.root, 'src/app.js'), 'utf8'), 'module.exports = {value: 1};\n');
  } finally {
    unlink();
  }
});

test('run --staged runs real pytest on staged content', (t) => {
  const {prefix, tried} = findPytest();
  if (!prefix) {
    return t.skip(`real pytest is not available (tried: ${tried.join(', ')}); set NIDARIUM_VERIFY_PYTHON to an interpreter with pytest`);
  }
  const component = {
    id: 'backend',
    adapter: 'pytest',
    source: ['src/**'],
    tests: ['tests/**/test_*.py'],
    python_roots: ['src']
  };
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(config([component], {execution: {python: prefix}}), null, 2)}\n`,
    'conftest.py': "import sys\nfrom pathlib import Path\nsys.path.insert(0, str(Path(__file__).parent / 'src'))\n",
    'src/shop/pricing.py': 'def total(prices):\n    return sum(prices) + 1\n',
    'tests/test_pricing.py': 'from shop.pricing import total\n\ndef test_total():\n    assert total([1, 1]) == 2\n'
  });
  repo.write({'src/shop/pricing.py': 'def total(prices):\n    return sum(prices)\n'});
  repo.git('add', 'src/shop/pricing.py');
  repo.write({'src/shop/pricing.py': 'def total(prices):\n    return sum(prices) + 1\n'});
  assertStagedPass(repo.run(['run', '--staged', '--format', 'json']), 'pytest');
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/shop/pricing.py'), 'utf8'), 'def total(prices):\n    return sum(prices) + 1\n');
});

test('run --staged runs real .NET on staged content', (t) => {
  const probe = spawnSync(process.env.NIDARIUM_VERIFY_DOTNET || 'dotnet', ['--version'], {encoding: 'utf8', timeout: 60000});
  if (probe.status !== 0) {
    return t.skip('real .NET SDK is not available (dotnet --version did not run); install the .NET SDK or set NIDARIUM_VERIFY_DOTNET');
  }
  const major = Number(String(probe.stdout).trim().split('.')[0]);
  const framework = `net${Number.isSafeInteger(major) && major > 0 ? major : 8}.0`;
  const project = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>${framework}</TargetFramework>
    <IsPackable>false</IsPackable>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.14.1" />
    <PackageReference Include="xunit" Version="2.9.3" />
    <PackageReference Include="xunit.runner.visualstudio" Version="3.1.4" />
  </ItemGroup>
</Project>
`;
  const component = {id: 'app', adapter: 'dotnet', source: ['src/**'], tests: ['tests/**/*.cs'], project: 'Fixture.csproj'};
  const repo = makeRepo(t, {
    'Fixture.csproj': project,
    '.gitignore': 'bin/\nobj/\n',
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`,
    'src/Calculator.cs': 'namespace Fixture;\npublic static class Calculator { public static int Add(int a, int b) => a + b + 1; }\n',
    'tests/CalculatorTests.cs': 'using Xunit;\nnamespace Fixture;\npublic class CalculatorTests {\n    [Fact]\n    public void Adds() { Assert.Equal(2, Calculator.Add(1, 1)); }\n}\n'
  });
  repo.write({'src/Calculator.cs': 'namespace Fixture;\npublic static class Calculator { public static int Add(int a, int b) => a + b; }\n'});
  repo.git('add', 'src/Calculator.cs');
  repo.write({'src/Calculator.cs': 'namespace Fixture;\npublic static class Calculator { public static int Add(int a, int b) => a + b + 1; }\n'});
  assertStagedPass(repo.run(['run', '--staged', '--format', 'json']), 'dotnet');
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/Calculator.cs'), 'utf8'), 'namespace Fixture;\npublic static class Calculator { public static int Add(int a, int b) => a + b + 1; }\n');
  assert.ok(!fs.existsSync(path.join(repo.root, 'bin')));
  assert.ok(!fs.existsSync(path.join(repo.root, 'obj')));
});

test('run --staged runs real Cargo on staged content', (t) => {
  const cargo = findCargo();
  if (!cargo) return t.skip('real cargo is not available (cargo --version did not run); install Rust or set CARGO');
  const component = {id: 'app', adapter: 'cargo', source: ['src/**'], tests: ['tests/**/*.rs'], project: 'Cargo.toml'};
  const repo = makeRepo(t, {
    '.gitignore': 'target/\nCargo.lock\n',
    'Cargo.toml': '[package]\nname = "fixture"\nversion = "0.1.0"\nedition = "2021"\n',
    'nidarium-verify.json': `${JSON.stringify(config([component], {execution: {cargo: [cargo]}}), null, 2)}\n`,
    'src/lib.rs': 'pub fn value() -> i32 {\n    1\n}\n',
    'tests/app.rs': '#[test]\nfn positive() {\n    assert_eq!(fixture::value(), 2);\n}\n'
  });
  repo.write({'src/lib.rs': 'pub fn value() -> i32 {\n    2\n}\n'});
  repo.git('add', 'src/lib.rs');
  repo.write({'src/lib.rs': 'pub fn value() -> i32 {\n    1\n}\n'});
  assertStagedPass(repo.run(['run', '--staged', '--format', 'json']), 'cargo');
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/lib.rs'), 'utf8'), 'pub fn value() -> i32 {\n    1\n}\n');
  assert.ok(!fs.existsSync(path.join(repo.root, 'target')));
  assert.ok(!fs.existsSync(path.join(repo.root, 'Cargo.lock')));
});

test('run --staged runs real Godot on staged content with a stub GdUnit script', (t) => {
  const command = process.env.GODOT || 'godot';
  const probe = spawnSync(command, ['--version'], {encoding: 'utf8', timeout: 60000});
  if (probe.status !== 0) {
    return t.skip('real Godot is not available (godot --version did not run); install Godot 4 or set GODOT');
  }
  const stubGdUnit = `extends SceneTree

func _init():
\tvar args := OS.get_cmdline_args()
\tvar directory := ""
\tfor index in range(args.size()):
\t\tif args[index] == "-rd" and index + 1 < args.size():
\t\t\tdirectory = args[index + 1]
\tif directory.begins_with("res://"):
\t\tdirectory = ProjectSettings.globalize_path(directory)
\tDirAccess.make_dir_recursive_absolute(directory)
\tvar file := FileAccess.open(directory.path_join("results.xml"), FileAccess.WRITE)
\tfile.store_string('<?xml version="1.0" encoding="UTF-8"?><testsuites><testsuite name="fixture" tests="1" failures="0" errors="0" skipped="0"><testcase name="positive"/></testsuite></testsuites>')
\tfile.close()
\tquit(0)
`;
  const component = {id: 'app', adapter: 'godot', source: ['src/**'], tests: ['tests/**/*.gd'], project: 'project.godot'};
  const repo = makeRepo(t, {
    'project.godot': 'config_version=5\n\n[application]\n\nconfig/name="fixture"\n',
    'addons/gdUnit4/bin/GdUnitCmdTool.gd': stubGdUnit,
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`,
    'src/player.gd': '# value = 1\nextends Node\n',
    'tests/app_test.gd': 'extends GdUnitTestSuite\n\nconst Player = preload("res://src/player.gd")\n\nfunc test_positive() -> void:\n\tassert_bool(true).is_true()\n'
  });
  repo.write({'src/player.gd': '# value = 2\nextends Node\n'});
  repo.git('add', 'src/player.gd');
  repo.write({'src/player.gd': '# value = 1\nextends Node\n'});
  assertStagedPass(repo.run(['run', '--staged', '--format', 'json']), 'godot');
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/player.gd'), 'utf8'), '# value = 1\nextends Node\n');
  assert.ok(!fs.existsSync(path.join(repo.root, '.godot')));
});

test('run --staged runs real Godot on staged content with the real GdUnit4 addon', (t) => {
  const command = process.env.GODOT || 'godot';
  const probe = spawnSync(command, ['--version'], {encoding: 'utf8', timeout: 60000});
  if (probe.status !== 0) {
    return t.skip('real Godot is not available (godot --version did not run); install Godot 4 or set GODOT');
  }
  const {addon, reason} = findGdUnit4Addon();
  if (!addon) {
    return t.skip(`real GdUnit4 addon is not available (${reason}); set GDUNIT4_ADDON to a GdUnit4 checkout or addons/gdUnit4 directory`);
  }
  const component = {id: 'app', adapter: 'godot', source: ['src/**'], tests: ['tests/**/*.gd'], project: 'project.godot'};
  const repo = makeRepo(t, {
    '.gitignore': '.godot/\n',
    'project.godot': 'config_version=5\n\n[application]\n\nconfig/name="fixture"\n',
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`,
    'src/player.gd': 'extends Node\nconst VALUE := 1\n',
    'tests/player_test.gd': 'extends GdUnitTestSuite\n\nconst Player = preload("res://src/player.gd")\n\nfunc test_positive() -> void:\n\tassert_int(Player.VALUE).is_equal(1)\n'
  });
  fs.mkdirSync(path.join(repo.root, 'addons'), {recursive: true});
  fs.cpSync(addon, path.join(repo.root, 'addons', 'gdUnit4'), {recursive: true});
  repo.write({'.godot/global_script_class_cache.cfg': gdUnit4ClassCache(command, addon)});
  repo.git('add', '-f', '.godot/global_script_class_cache.cfg');
  repo.commit('add real GdUnit4 addon');
  repo.write({
    'src/player.gd': 'extends Node\nconst VALUE := 2\n',
    'tests/player_test.gd': 'extends GdUnitTestSuite\n\nconst Player = preload("res://src/player.gd")\n\nfunc test_positive() -> void:\n\tassert_int(Player.VALUE).is_equal(2)\n'
  });
  repo.git('add', 'src/player.gd', 'tests/player_test.gd');
  repo.write({'src/player.gd': 'extends Node\nconst VALUE := 1\n'});
  assertStagedPass(repo.run(['run', '--staged', '--format', 'json']), 'godot');
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/player.gd'), 'utf8'), 'extends Node\nconst VALUE := 1\n');
  assert.deepEqual(fs.readdirSync(path.join(repo.root, '.godot')), ['global_script_class_cache.cfg']);
});
