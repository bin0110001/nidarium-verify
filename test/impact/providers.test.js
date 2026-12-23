import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {CLI} from './helpers.js';
import {ADAPTERS} from '../../shared/scripts/impact/config.js';
import {
  PROVIDER_SCHEMA,
  assertStagedAdapters,
  listProviders
} from '../../shared/scripts/impact/providers.js';

const FIELDS = [
  'id',
  'version',
  'category',
  'languages',
  'files',
  'tool_commands',
  'tool_modules',
  'file_prerequisites',
  'config',
  'minimum_safe_scope',
  'incremental',
  'fallback',
  'timeout',
  'result_parser',
  'baseline_support',
  'staged'
];

test('providers declare the contract for every existing adapter', () => {
  const providers = listProviders();
  assert.deepEqual(providers.map((provider) => provider.id), ['cargo', 'command', 'configured-static', 'dotnet', 'godot', 'jest', 'node', 'node-syntax', 'playwright', 'pytest', 'vitest']);
  for (const provider of providers) {
    for (const field of FIELDS) assert.ok(field in provider, `${provider.id} should declare ${field}`);
    assert.ok(['test', 'static'].includes(provider.category));
    assert.equal(provider.baseline_support, ['configured-static', 'node-syntax'].includes(provider.id));
    assert.ok(['test-file', 'component', 'file'].includes(provider.minimum_safe_scope));
    assert.equal(typeof provider.incremental, 'boolean');
    assert.ok(Array.isArray(provider.languages));
    assert.ok(Array.isArray(provider.files));
    assert.ok(Array.isArray(provider.tool_commands));
    assert.ok(Array.isArray(provider.tool_modules));
    assert.ok(Array.isArray(provider.file_prerequisites));
    assert.ok(provider.tool_commands.every((entry) => !entry.includes('/')));
    assert.ok(provider.tool_modules.every((entry) => !entry.includes('/')));
    assert.ok(provider.file_prerequisites.every((entry) => entry.includes('/')));
    if (provider.category === 'test') {
      assert.deepEqual(provider.timeout, {
        precedence: ['--timeout', 'component.timeout_seconds', 'execution.timeout_seconds'],
        default_seconds: 900
      });
      assert.equal(provider.fallback.unknown_dependency, 'component');
      assert.equal(provider.fallback.build_or_config_change, 'full-suite');
      assert.equal(provider.fallback.unmapped_file, 'full-suite');
    } else {
      assert.deepEqual(provider.timeout, {precedence: ['--timeout'], default_seconds: 30});
      assert.equal(provider.fallback.missing_tool, 'missing-tool');
      assert.equal(provider.fallback.unsupported_scope, 'unsupported');
      assert.equal(provider.fallback.parser_failure, 'parser-failure');
      assert.equal(provider.fallback.incomplete_scan, 'incomplete');
    }
    assert.ok(Array.isArray(provider.config.required) && Array.isArray(provider.config.optional));
    assert.ok(provider.result_parser);
    assert.deepEqual(Object.keys(provider.staged), ['supported', 'snapshot', 'host']);
    assert.equal(provider.staged.supported, true);
    for (const input of ['snapshot', 'host']) {
      assert.ok(Array.isArray(provider.staged[input]) && provider.staged[input].length > 0, `${provider.id} should declare staged ${input} inputs`);
      assert.ok(provider.staged[input].every((entry) => typeof entry === 'string' && entry.length > 0));
    }
  }
  assert.equal(JSON.stringify(listProviders()), JSON.stringify(providers));
  const byId = Object.fromEntries(providers.map((provider) => [provider.id, provider]));
  assert.deepEqual(byId.pytest.tool_commands, ['python']);
  assert.deepEqual(byId.pytest.tool_modules, ['pytest']);
  assert.deepEqual(byId.pytest.config.optional, ['python_roots']);
  assert.deepEqual(byId.godot.tool_commands, ['godot']);
  assert.deepEqual(byId.godot.file_prerequisites, ['addons/gdUnit4/bin/GdUnitCmdTool.gd']);
  assert.deepEqual(byId.vitest.tool_commands, ['node']);
  assert.deepEqual(byId.vitest.file_prerequisites, ['node_modules/vitest']);
  assert.deepEqual(byId.command.tool_commands, []);
  assert.deepEqual(byId.dotnet.config.required, ['project']);
  assert.deepEqual(byId.command.config.required, ['command', 'success_pattern']);
  assert.equal(byId.cargo.incremental, false);
  assert.equal(byId.node.incremental, true);
  assert.equal(byId['node-syntax'].category, 'static');
  assert.equal(byId['node-syntax'].minimum_safe_scope, 'file');
  assert.deepEqual(byId['node-syntax'].tool_commands, ['node']);
  assert.equal(byId['configured-static'].category, 'static');
  assert.deepEqual(byId['configured-static'].config.required, ['category', 'command', 'files']);
  assert.equal(byId['configured-static'].result_parser, 'location-lines');
  assert.deepEqual(byId['node-syntax'].staged, {
    supported: true,
    snapshot: ['changed_files'],
    host: ['node_runtime', 'baseline']
  });
  assert.deepEqual(byId['configured-static'].staged, {
    supported: true,
    snapshot: ['config', 'changed_files'],
    host: ['executable', 'baseline']
  });
  assert.deepEqual(byId.command.staged.snapshot, ['config', 'source', 'tests', 'graph', 'script']);
  assert.deepEqual(byId.godot.staged.snapshot, ['config', 'source', 'tests', 'graph', 'project']);
  assert.deepEqual(byId.cargo.staged.host, ['cargo']);
  assert.deepEqual(byId.pytest.staged.host, ['python', 'pytest']);
});

test('every configured adapter declares staged support', () => {
  const providers = listProviders();
  const adapters = providers.filter((provider) => provider.category === 'test').map((provider) => provider.id);
  assert.deepEqual([...adapters].sort(), [...ADAPTERS].sort(), 'provider declarations should cover every configured adapter');
  for (const provider of providers.filter((entry) => entry.category === 'test')) {
    for (const input of ['config', 'source', 'tests', 'graph']) {
      assert.ok(provider.staged.snapshot.includes(input), `${provider.id} staged snapshot should include ${input}`);
    }
  }
  assert.doesNotThrow(() => assertStagedAdapters(ADAPTERS));
  assert.throws(
    () => assertStagedAdapters(['node', 'unknown', 'unknown']),
    (error) => error.exitCode === 4 && error.message === 'Staged runs do not support adapter(s): unknown'
  );
});

test('providers command lists declarations without a repository or configuration', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-providers-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  let result = spawnSync(process.execPath, [CLI, 'providers', '--format', 'json'], {cwd: dir, encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.schema, PROVIDER_SCHEMA);
  assert.equal(output.providers.length, 11);
  result = spawnSync(process.execPath, [CLI, 'providers'], {cwd: dir, encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr);
  for (const provider of output.providers) {
    assert.match(result.stdout, new RegExp(`  ${provider.id} \\(${provider.category}\\)`));
    assert.match(result.stdout, new RegExp(`staged ${provider.staged.supported ? 'supported' : 'not supported'}`));
  }
});
