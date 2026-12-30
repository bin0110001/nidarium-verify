import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {config, makeRepo, nodeConfig, passingTest} from './helpers.js';

function repoFiles() {
  return {
    'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`,
    'src/util.js': 'export const value = 2;\n',
    'tests/util.test.js': passingTest('util')
  };
}

test('Every run appends one history record and earlier records stay unchanged', (t) => {
  const repo = makeRepo(t, repoFiles());
  repo.write({'src/util.js': 'export const value = 2; // changed\n'});
  assert.equal(repo.run(['run', '--format', 'json']).status, 0);
  const file = path.join(repo.root, '.nidarium-verify', 'history.jsonl');
  const first = fs.readFileSync(file, 'utf8');
  assert.equal(first.trim().split('\n').length, 1);

  assert.equal(repo.run(['run', '--mode', 'full', '--format', 'json']).status, 0);
  const second = fs.readFileSync(file, 'utf8');
  assert.ok(second.startsWith(first), 'the first record was rewritten');
  const records = second.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(records.length, 2);
  assert.equal(records[0].status, 'passed');
  assert.equal(records[1].full_suite, true);
  assert.match(records[1].evidence_sha256, /^sha256:[0-9a-f]{64}$/);
  assert.equal(records[1].evidence_path, '.nidarium-verify/evidence.json');
});

test('A failed run and a --no-report run are recorded', (t) => {
  const repo = makeRepo(t, {...repoFiles(), 'src/util.js': 'export const value = 1;\n'});
  assert.equal(repo.run(['run', '--mode', 'full', '--no-report', '--format', 'json']).status, 3);
  const listed = JSON.parse(repo.run(['history', '--format', 'json']).stdout);
  assert.equal(listed.total, 1);
  assert.equal(listed.records[0].status, 'failed');
  assert.equal(listed.records[0].evidence_path, null);
  assert.equal(listed.records[0].evidence_sha256, null);
});

test('history lists the last runs and skips unreadable lines', (t) => {
  const repo = makeRepo(t, repoFiles());
  for (let index = 0; index < 3; index += 1) {
    assert.equal(repo.run(['run', '--mode', 'full', '--format', 'json']).status, 0);
  }
  const file = path.join(repo.root, '.nidarium-verify', 'history.jsonl');
  fs.appendFileSync(file, '{"torn":\n');
  const listed = JSON.parse(repo.run(['history', '--limit', '2', '--format', 'json']).stdout);
  assert.equal(listed.total, 3);
  assert.equal(listed.records.length, 2);
  assert.equal(listed.skipped, 1);
  const human = repo.run(['history']);
  assert.match(human.stdout, /passed/);
  assert.match(human.stdout, /1 unreadable line/);
  assert.equal(repo.run(['history', '--limit', '0']).status, 4);
});

test('plan, evidence and history record selection time', (t) => {
  const repo = makeRepo(t, repoFiles());
  let result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr);
  const plan = JSON.parse(result.stdout);
  assert.ok(Number.isInteger(plan.timing.selection_ms) && plan.timing.selection_ms >= 0);
  assert.match(repo.run(['plan']).stdout, /Selection time: \d+ ms/);

  result = repo.run(['run', '--mode', 'full', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.ok(Number.isInteger(evidence.timing.selection_ms) && evidence.timing.selection_ms >= 0);

  const listed = JSON.parse(repo.run(['history', '--format', 'json']).stdout);
  assert.equal(listed.records[0].selection_ms, evidence.timing.selection_ms);
});

test('history text output lists selection time and marks old records without it', (t) => {
  const repo = makeRepo(t, repoFiles());
  const result = repo.run(['run', '--mode', 'full', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.match(repo.run(['history']).stdout, new RegExp(`${evidence.timing.selection_ms} ms`));

  const file = path.join(repo.root, '.nidarium-verify', 'history.jsonl');
  const legacy = JSON.parse(fs.readFileSync(file, 'utf8').trim());
  delete legacy.selection_ms;
  fs.appendFileSync(file, `${JSON.stringify(legacy)}\n`);
  const human = repo.run(['history']);
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, new RegExp(`${evidence.timing.selection_ms} ms`));
  assert.match(human.stdout, /  -  [0-9a-f]{12}/);
});

test('history text output shows the run mode and marks old records without it', (t) => {
  const repo = makeRepo(t, repoFiles());
  repo.write({'src/util.js': 'export const value = 2; // changed\n'});
  assert.equal(repo.run(['run', '--format', 'json']).status, 0);
  assert.equal(repo.run(['run', '--mode', 'full', '--format', 'json']).status, 0);
  let human = repo.run(['history']);
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /passed  affected  working-tree/);
  assert.match(human.stdout, /passed  full  working-tree/);

  const file = path.join(repo.root, '.nidarium-verify', 'history.jsonl');
  const legacy = JSON.parse(fs.readFileSync(file, 'utf8').trim().split('\n')[0]);
  delete legacy.mode;
  fs.appendFileSync(file, `${JSON.stringify(legacy)}\n`);
  human = repo.run(['history']);
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /passed  -  working-tree/);
});

test('history on a repository with no runs is empty', (t) => {
  const repo = makeRepo(t, {'nidarium-verify.json': `${JSON.stringify(config([]), null, 2)}\n`});
  const listed = JSON.parse(repo.run(['history', '--format', 'json']).stdout);
  assert.deepEqual(listed.records, []);
});
