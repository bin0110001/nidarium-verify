import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {writeJsonAtomic} from '../../shared/scripts/impact/util.js';
import {makeRepo, nodeConfig, passingTest} from './helpers.js';

function files() {
  return {
    'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`,
    'src/util.js': 'export const value = 1;\n',
    'tests/util.test.js': passingTest('util')
  };
}

test('A failed JSON write keeps the previous file valid and leaves no temporary file', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-atomic-'));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  const file = path.join(directory, 'evidence.json');
  writeJsonAtomic(file, {version: 1});
  const rename = fs.renameSync;
  fs.renameSync = () => {
    throw Object.assign(new Error('simulated crash'), {code: 'EIO'});
  };
  try {
    assert.throws(() => writeJsonAtomic(file, {version: 2}), /simulated crash/);
  } finally {
    fs.renameSync = rename;
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {version: 1});
  assert.deepEqual(fs.readdirSync(directory), ['evidence.json']);

  // A good write after the failure must replace the old file, on Windows too.
  writeJsonAtomic(file, {version: 3});
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {version: 3});
  assert.deepEqual(fs.readdirSync(directory), ['evidence.json']);
});

test('A second run stops while the lock is held and leaves the evidence unchanged', (t) => {
  const repo = makeRepo(t, files());
  repo.write({'src/util.js': 'export const value = 2;\n'});
  let result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const stateDirectory = path.join(repo.root, '.nidarium-verify');
  const evidence = fs.readFileSync(path.join(stateDirectory, 'evidence.json'), 'utf8');
  const lock = path.join(stateDirectory, 'run.lock');

  // The test process is alive, so the lock looks held by a running command.
  repo.write({'.nidarium-verify/run.lock': `${JSON.stringify({pid: process.pid, started_at: new Date().toISOString()})}\n`});
  result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 6, result.stdout || result.stderr);
  assert.equal(JSON.parse(result.stdout).exit_code, 6);
  assert.match(JSON.parse(result.stdout).error, /run lock/);
  assert.equal(fs.readFileSync(path.join(stateDirectory, 'evidence.json'), 'utf8'), evidence);
  assert.ok(fs.existsSync(lock));

  // An empty lock is what a crash during the lock write leaves behind.
  repo.write({'.nidarium-verify/run.lock': ''});
  result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.ok(!fs.existsSync(lock));

  // A lock whose process is gone is what a crash leaves behind.
  const dead = spawnSync(process.execPath, ['-e', ''], {encoding: 'utf8'});
  repo.write({'.nidarium-verify/run.lock': `${JSON.stringify({pid: dead.pid, started_at: new Date().toISOString()})}\n`});
  result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.ok(!fs.existsSync(lock));
});
