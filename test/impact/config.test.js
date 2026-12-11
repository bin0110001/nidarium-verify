import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {validateConfig, loadConfig} from '../../src/impact/config.js';
import {parseYaml} from '../../src/impact/yaml.js';
import {globToRegExp, matchesAny} from '../../src/impact/glob.js';
import {makeRepo} from './helpers.js';

test('YAML subset parses the documented configuration shape', () => {
  const parsed = parseYaml(`version: 1
selection:
  default_mode: affected
  unknown_impact: component_or_full
  granularity: test_file
  mandatory_smoke:
    - tests/smoke.test.js
components:
  - id: backend
    source:
      - webapp/**
    tests:
      - tests/test_*.py
    adapter: pytest
  - id: browser
    source: [webapp/static/**, webapp/templates/**]
    tests: ['tests/*-ui-test.js']
    adapter: command
    command: [node, run-ui.js, '{tests}']
    success_pattern: 'UI passed'
mappings:
  - changed: [webapp/db.py]
    include: [tests/test_database*.py]
full_suite_triggers:
  - package-lock.json
regression:
  schedule: daily
  before_stable_release: full
`);
  assert.equal(parsed.version, 1);
  assert.equal(parsed.components[1].source.length, 2);
  assert.equal(parsed.components[1].command[2], '{tests}');
  const config = validateConfig(parsed);
  assert.equal(config.selection.unknown_impact, 'component_or_full');
  assert.equal(config.components[0].adapter, 'pytest');
  assert.equal(config.regression.schedule, 'daily');
});

test('YAML rejects duplicates, tabs and unsupported constructs', () => {
  assert.throws(() => parseYaml('version: 1\nversion: 2\n'), /Duplicate key/);
  assert.throws(() => parseYaml('version: 1\n\tcomponents: []\n'), /Tabs/);
  assert.throws(() => parseYaml('version: 1\ncomponents: &anchor []\n'), /Unsupported/);
});

test('Glob matching is deterministic and supports recursive patterns', () => {
  const pattern = globToRegExp('webapp/**');
  assert.ok(pattern.test('webapp/db.py'));
  assert.ok(pattern.test('webapp/static/app.js'));
  assert.ok(!pattern.test('other/webapp/db.py'));
  assert.ok(matchesAny('tests/test_api.py', ['tests/test_*.py']));
  assert.ok(matchesAny('tests/ui/check.test.js', ['tests/**/*.test.js']));
  assert.ok(!matchesAny('src/app.js', ['tests/*.js']));
});

test('Configuration rejects malformed values instead of skipping tests', () => {
  const base = {version: 1, components: [{id: 'app', adapter: 'node', source: ['src/**'], tests: ['tests/*.js']}]};
  assert.throws(() => validateConfig({...base, version: 2}), /version must be 1/);
  assert.throws(() => validateConfig({...base, unsupported: true}), /unknown key/);
  assert.throws(() => validateConfig({version: 1, components: []}), /non-empty/);
  assert.throws(() => validateConfig({version: 1, components: [{id: 'a', adapter: 'node', source: [], tests: ['t.js']}]}), /source must not be empty/);
  assert.throws(() => validateConfig({version: 1, components: [{id: 'a', adapter: 'command', source: ['src/**'], tests: ['t.js'], command: ['true']}]}), /success_pattern is required/);
  assert.throws(() => validateConfig({version: 1, components: [{id: 'a', adapter: 'mocha', source: ['src/**'], tests: ['t.js']}]}), /adapter must be/);
  assert.throws(() => validateConfig({version: 1, components: [{id: 'a', adapter: 'node', source: ['../src/**'], tests: ['t.js']}]}), /repository-relative/);
  assert.throws(() => validateConfig({version: 1, components: [{id: 'a', adapter: 'node', source: ['/src/**'], tests: ['t.js']}]}), /repository-relative/);
  assert.throws(() => validateConfig({version: 1, components: [{id: 'a', adapter: 'node', source: ['src/**'], tests: ['t.js']}, {id: 'a', adapter: 'node', source: ['src/**'], tests: ['t.js']}]}), /duplicated/);
});

test('Loading a missing or invalid file fails with a configuration error', (t) => {
  const repo = makeRepo(t);
  assert.throws(() => loadConfig(repo.root), /No impact configuration found/);
  repo.write({'bad.yaml': 'version: 1\ncomponents: [\n'});
  assert.throws(() => loadConfig(repo.root, path.join(repo.root, 'bad.yaml')), /Unclosed flow value/);
});
