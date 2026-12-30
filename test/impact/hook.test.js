import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {makeRepo, nodeConfig} from './helpers.js';

function stagedRepo(t, files = {}) {
  return makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`,
    'src/util.js': 'export const value = 1;\n',
    'tests/util.test.js': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {value} from '../src/util.js';\ntest('util', () => assert.equal(value, 1));\n",
    ...files
  });
}

test('hook install, status and remove manage only the nidarium-verify hook', (t) => {
  const repo = makeRepo(t, {'docs/guide.md': '# Guide\n'});
  let result = repo.run(['hook', 'status', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  let output = JSON.parse(result.stdout);
  assert.equal(output.schema, 'nidarium-verify-hook/v1');
  assert.equal(output.state, 'absent');
  assert.equal(output.installed, false);
  assert.equal(path.basename(output.path), 'pre-commit');

  result = repo.run(['hook', 'install', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.action, 'installed');
  assert.equal(output.state, 'installed');
  const content = fs.readFileSync(output.path, 'utf8');
  assert.match(content, /nidarium-verify pre-commit hook v1/);
  assert.match(content, /nidarium-verify\.js' pre-commit/);
  assert.match(content, /git commit --no-verify/);
  if (process.platform !== 'win32') assert.ok((fs.statSync(output.path).mode & 0o111) !== 0, 'the hook is executable');

  const human = repo.run(['hook', 'status']);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assert.match(human.stdout, /installed at /);
  assert.match(human.stdout, /not a merge gate/);

  result = repo.run(['hook', 'remove', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(JSON.parse(result.stdout).removed, true);
  assert.ok(!fs.existsSync(output.path));
  result = repo.run(['hook', 'remove', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(JSON.parse(result.stdout).removed, false);

  const missing = repo.run(['hook']);
  assert.equal(missing.status, 4);
  assert.match(missing.stderr, /hook needs install, remove or status/);
  const scoped = repo.run(['hook', 'status', '--working-tree']);
  assert.equal(scoped.status, 4);
  assert.match(scoped.stderr, /hook manages the Git hook only/);

  repo.git('config', 'core.hooksPath', '.githooks');
  result = repo.run(['hook', 'install', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.path, path.join(repo.root, '.githooks', 'pre-commit'));
  assert.ok(fs.existsSync(output.path));
  result = repo.run(['hook', 'remove', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(JSON.parse(result.stdout).removed, true);
});

test('hook commands refuse to replace or remove another pre-commit hook', (t) => {
  const repo = makeRepo(t, {'docs/guide.md': '# Guide\n'});
  const hooks = path.join(repo.root, '.git', 'hooks');
  fs.mkdirSync(hooks, {recursive: true});
  const file = path.join(hooks, 'pre-commit');
  fs.writeFileSync(file, '#!/bin/sh\nexit 0\n', 'utf8');

  let result = repo.run(['hook', 'status', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(JSON.parse(result.stdout).state, 'foreign');

  result = repo.run(['hook', 'install', '--format', 'json']);
  assert.equal(result.status, 4, result.stderr || result.stdout);
  assert.match(JSON.parse(result.stdout).error, /not installed by nidarium-verify/);
  assert.equal(fs.readFileSync(file, 'utf8'), '#!/bin/sh\nexit 0\n');

  result = repo.run(['hook', 'remove', '--format', 'json']);
  assert.equal(result.status, 4, result.stderr || result.stdout);
  assert.match(JSON.parse(result.stdout).error, /left unchanged/);
  assert.equal(fs.readFileSync(file, 'utf8'), '#!/bin/sh\nexit 0\n');
});

test('the installed hook runs the direct staged check and can be bypassed', (t) => {
  const repo = stagedRepo(t);
  repo.write({
    'tests/util.test.js': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {value} from '../src/util.js';\ntest('util', () => assert.equal(value, 5));\n"
  });
  repo.git('add', 'tests/util.test.js');
  let result = repo.run(['hook', 'install']);
  assert.equal(result.status, 0, result.stderr || result.stdout);

  const blocked = spawnSync('git', ['commit', '-m', 'blocked'], {cwd: repo.root, encoding: 'utf8'});
  assert.notEqual(blocked.status, 0, blocked.stdout + blocked.stderr);
  const evidenceFile = path.join(repo.root, '.nidarium-verify', 'evidence-staged.json');
  assert.ok(fs.existsSync(evidenceFile), 'the hook wrote staged evidence');
  const evidence = JSON.parse(fs.readFileSync(evidenceFile, 'utf8'));
  assert.equal(evidence.verification_status, 'failed');
  assert.equal(evidence.command, 'pre-commit');
  assert.equal(evidence.scope.kind, 'staged');

  const bypassed = spawnSync('git', ['commit', '--no-verify', '-m', 'bypassed'], {cwd: repo.root, encoding: 'utf8'});
  assert.equal(bypassed.status, 0, bypassed.stdout + bypassed.stderr);
  assert.match(repo.git('log', '-1', '--pretty=%s'), /bypassed/);
});
