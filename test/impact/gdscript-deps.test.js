import test from 'node:test';
import assert from 'node:assert/strict';
import {config, makeRepo} from './helpers.js';
import {scanGdscript} from '../../shared/scripts/impact/gdscript-deps.js';

const files = {
  'project.godot': 'config_version=5\n',
  'scripts/util.gd': 'class_name Util\nextends Node\n\nstatic func helper() -> int:\n\treturn 1\n',
  'scripts/base.gd': 'class_name Base\nextends Node\n',
  'scripts/shop.gd': 'class_name Shop\nextends Node\n',
  'test/test_base.gd': 'extends Base\n\nfunc test_base() -> void:\n\tpass\n',
  'test/test_shop.gd': 'extends "res://scripts/shop.gd"\n\nfunc test_shop() -> void:\n\tpass\n',
  'scripts/price.gd': 'class_name Price\nextends Node\n\nconst Util = preload("res://scripts/util.gd")\n\nfunc total() -> int:\n\treturn Util.helper()\n',
  'test/test_price.gd': 'extends GdUnitTestSuite\n\nconst Price = preload("res://scripts/price.gd")\n\nfunc test_total() -> void:\n\tassert_int(Price.new().total()).is_equal(1)\n',
  'test/test_util.gd': 'extends GdUnitTestSuite\n\nfunc test_helper() -> void:\n\tassert_int(Util.helper()).is_equal(1)\n'
};

function godotConfig() {
  return config([
    {id: 'game', adapter: 'godot', source: ['scripts/**'], tests: ['test/**/*.gd'], project: 'project.godot'}
  ]);
}

test('The GDScript scanner reads preload, load, class_name and extends', () => {
  const scanned = scanGdscript([
    'class_name Price extends Node',
    'const Util = preload("res://scripts/util.gd")',
    "const Scene = load('res://scenes/shop.tscn')",
    '# load("res://commented.gd")',
    'func total() -> Util:',
    '\treturn Util.new()',
    ''
  ].join('\n'));
  assert.deepEqual(scanned.classNames, ['Price']);
  assert.deepEqual(scanned.paths, ['res://scripts/util.gd', 'res://scenes/shop.tscn']);
  assert.ok(scanned.extended.includes('Node'));
  assert.ok(scanned.referenced.includes('Util'));
});

test('A Godot project in a subfolder resolves res:// and class_name inside it', (t) => {
  const repo = makeRepo(t, {
    'game/project.godot': 'config_version=5\n',
    'game/scripts/util.gd': 'class_name Util\nextends Node\n\nstatic func helper() -> int:\n\treturn 1\n',
    'game/scripts/other.gd': 'class_name Other\nextends Node\n',
    'game/test/test_util.gd': 'extends GdUnitTestSuite\n\nconst Util = preload("res://scripts/util.gd")\n\nfunc test_helper() -> void:\n\tassert_int(Util.helper()).is_equal(1)\n',
    'game/test/test_other.gd': 'extends Other\n\nfunc test_other() -> void:\n\tpass\n',
    'nidarium-verify.json': `${JSON.stringify(config([
      {id: 'game', adapter: 'godot', source: ['game/scripts/**'], tests: ['game/test/**/*.gd'], project: 'game/project.godot'}
    ]), null, 2)}\n`
  });
  repo.write({'game/scripts/util.gd': 'class_name Util\nextends Node\n\nstatic func helper() -> int:\n\treturn 2\n'});
  let result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).selection.tests.map((entry) => entry.path), ['game/test/test_util.gd']);

  repo.write({
    'game/scripts/util.gd': 'class_name Util\nextends Node\n\nstatic func helper() -> int:\n\treturn 1\n',
    'game/scripts/other.gd': 'class_name Other\nextends Node\n\nfunc label() -> String:\n\treturn "other"\n'
  });
  result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).selection.tests.map((entry) => entry.path), ['game/test/test_other.gd']);
});

test('Two Godot projects keep their class_name lookups apart', (t) => {
  const repo = makeRepo(t, {
    'project.godot': 'config_version=5\n',
    'scripts/shared.gd': 'class_name Shared\nextends Node\n',
    'test/test_shared.gd': 'extends Shared\n\nfunc test_shared() -> void:\n\tpass\n',
    'game/project.godot': 'config_version=5\n',
    'game/scripts/shared.gd': 'class_name Shared\nextends Node\n',
    'game/test/test_shared.gd': 'extends Shared\n\nfunc test_shared() -> void:\n\tpass\n',
    'game/test/test_plain.gd': 'extends GdUnitTestSuite\n\nfunc test_plain() -> void:\n\tpass\n',
    'nidarium-verify.json': `${JSON.stringify(config([
      {id: 'root', adapter: 'godot', source: ['scripts/**'], tests: ['test/**/*.gd'], project: 'project.godot'},
      {id: 'game', adapter: 'godot', source: ['game/scripts/**'], tests: ['game/test/**/*.gd'], project: 'game/project.godot'}
    ]), null, 2)}\n`
  });
  repo.write({'game/scripts/shared.gd': 'class_name Shared\nextends Node\n\nfunc label() -> String:\n\treturn "game"\n'});
  const result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).selection.tests.map((entry) => entry.path), ['game/test/test_shared.gd']);
});

test('GDScript preload, class_name and extends paths select only dependent tests', (t) => {
  const repo = makeRepo(t, {
    ...files,
    'nidarium-verify.json': `${JSON.stringify(godotConfig(), null, 2)}\n`
  });
  repo.write({'scripts/price.gd': 'class_name Price\nextends Node\n\nconst Util = preload("res://scripts/util.gd")\n\nfunc total() -> int:\n\treturn Util.helper() + 1\n'});
  let result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).selection.tests.map((entry) => entry.path), ['test/test_price.gd']);

  repo.write({'scripts/util.gd': 'class_name Util\nextends Node\n\nstatic func helper() -> int:\n\treturn 2\n'});
  result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const selection = JSON.parse(result.stdout).selection;
  assert.deepEqual(selection.tests.map((entry) => entry.path), ['test/test_price.gd', 'test/test_util.gd']);
  const price = selection.tests.find((entry) => entry.path === 'test/test_price.gd');
  assert.ok(price.reasons.some((reason) => reason.rule === 'transitive-dependency'));

  repo.write({
    'scripts/price.gd': files['scripts/price.gd'],
    'scripts/util.gd': files['scripts/util.gd'],
    'scripts/base.gd': 'class_name Base\nextends Node\n\nfunc label() -> String:\n\treturn "base"\n'
  });
  result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).selection.tests.map((entry) => entry.path), ['test/test_base.gd']);

  repo.write({
    'scripts/base.gd': files['scripts/base.gd'],
    'scripts/shop.gd': 'class_name Shop\nextends Node\n\nfunc label() -> String:\n\treturn "shop"\n'
  });
  result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).selection.tests.map((entry) => entry.path), ['test/test_shop.gd']);
});
