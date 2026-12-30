import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {config, makeRepo} from './helpers.js';

const fakeVitest = `const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
let output = null;
const files = [];
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index];
  if (arg.startsWith('--outputFile=')) output = arg.slice('--outputFile='.length);
  else if (arg === '--outputFile') output = args[++index];
  else if (!arg.startsWith('-') && arg !== 'run') files.push(arg);
}
const source = fs.readFileSync('src/app.js', 'utf8');
let passed = 0;
let failed = 0;
const results = [];
for (const file of files) {
  const expected = /value = (\\d+)/.exec(fs.readFileSync(file, 'utf8'))?.[1];
  if (expected !== undefined && source.includes(\`value = \${expected}\`)) {
    passed += 1;
    results.push({name: path.resolve(file), assertionResults: [{status: 'passed', title: 'value', fullName: 'value'}]});
  } else {
    failed += 1;
    results.push({name: path.resolve(file), assertionResults: [{status: 'failed', title: 'value', fullName: 'value'}]});
  }
}
fs.writeFileSync(output, JSON.stringify({
  numTotalTests: passed + failed,
  numPassedTests: passed,
  numFailedTests: failed,
  numPendingTests: 0,
  success: failed === 0,
  testResults: results
}));
process.exit(failed ? 1 : 0);
`;

function vitestConfig() {
  return config([{
    id: 'app',
    adapter: 'vitest',
    source: ['src/**'],
    tests: ['tests/*.test.js']
  }]);
}

function vitestRepo(t) {
  const repo = makeRepo(t, {
    '.gitignore': 'node_modules/\n',
    'nidarium-verify.json': `${JSON.stringify(vitestConfig(), null, 2)}\n`,
    'src/app.js': 'export const value = 1;\n',
    'tests/app.test.js': '// value = 1\n'
  });
  repo.write({
    'node_modules/vitest/package.json': `${JSON.stringify({name: 'vitest', version: '1.2.3', bin: {vitest: './cli.js'}})}\n`,
    'node_modules/vitest/cli.js': fakeVitest
  });
  return repo;
}

test('run --staged runs Vitest on staged content with the worktree tool and records snapshot-bound evidence', (t) => {
  const repo = vitestRepo(t);
  repo.write({
    'src/app.js': 'export const value = 2;\n',
    'tests/app.test.js': '// value = 2\n'
  });
  repo.git('add', 'src/app.js', 'tests/app.test.js');
  repo.write({
    'src/app.js': 'export const value = 1;\n',
    'tests/extra.test.js': '// value = 999\n'
  });
  repo.remove('tests/app.test.js');
  const worktreeStatus = () => repo.git('status', '--porcelain')
    .split('\n')
    .filter((line) => line && !line.includes('.nidarium-verify/'))
    .join('\n');
  const statusBefore = worktreeStatus();

  const run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const evidence = JSON.parse(run.stdout);
  assert.equal(evidence.verification_status, 'passed');
  assert.equal(evidence.scope.kind, 'staged');
  assert.equal(evidence.snapshot.kind, 'staged-index');
  assert.equal(evidence.snapshot.files, 4);
  assert.equal(evidence.workspace.content_digest_before, evidence.snapshot.digest);
  assert.equal(evidence.workspace.content_digest, evidence.snapshot.digest);
  assert.deepEqual(evidence.selection.selected.map((entry) => entry.path), ['tests/app.test.js']);
  assert.equal(evidence.execution.components[0].adapter, 'vitest');
  assert.equal(evidence.execution.components[0].status, 'passed');
  assert.equal(evidence.execution.components[0].counts.passed, 1);
  assert.deepEqual(evidence.execution.components[0].tool, {name: 'vitest', version: '1.2.3', source: 'worktree'});
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/app.js'), 'utf8'), 'export const value = 1;\n');
  assert.ok(!fs.existsSync(path.join(repo.root, 'tests/app.test.js')));
  assert.equal(worktreeStatus(), statusBefore, 'staged Vitest run leaves the worktree unchanged');
  assert.ok(!run.stdout.includes('nidarium-verify-staged-'), 'output does not expose the disposable snapshot path');

  const verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence-staged.json', '--config', 'nidarium-verify.json', '--format', 'json']);
  assert.equal(verify.status, 0, verify.stdout);
  assert.equal(JSON.parse(verify.stdout).valid, true);

  const direct = repo.run(['pre-commit', '--format', 'json']);
  assert.equal(direct.status, 0, direct.stderr || direct.stdout);
  const directEvidence = JSON.parse(direct.stdout);
  assert.equal(directEvidence.command, 'pre-commit');
  assert.equal(directEvidence.execution.components[0].adapter, 'vitest');
});

test('staged evidence records the worktree tool version without binding it to the staged index', (t) => {
  const repo = vitestRepo(t);
  repo.write({
    'src/app.js': 'export const value = 2;\n',
    'tests/app.test.js': '// value = 2\n'
  });
  repo.git('add', 'src/app.js', 'tests/app.test.js');
  let run = repo.run(['run', '--staged', '--report', '.nidarium-verify/first.json', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const first = JSON.parse(run.stdout);
  assert.equal(first.snapshot.files, 4, 'node_modules is not part of the staged snapshot');
  assert.deepEqual(first.execution.components[0].tool, {name: 'vitest', version: '1.2.3', source: 'worktree'});

  repo.write({
    'node_modules/vitest/package.json': `${JSON.stringify({name: 'vitest', version: '2.0.0', bin: {vitest: './cli.js'}})}\n`
  });
  run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const second = JSON.parse(run.stdout);
  assert.equal(second.snapshot.digest, first.snapshot.digest, 'the staged digest does not change with node_modules');
  assert.deepEqual(second.execution.components[0].tool, {name: 'vitest', version: '2.0.0', source: 'worktree'});

  for (const file of ['.nidarium-verify/first.json', '.nidarium-verify/evidence-staged.json']) {
    const verify = repo.run(['verify-evidence', '--evidence', file, '--config', 'nidarium-verify.json', '--format', 'json']);
    assert.equal(verify.status, 0, verify.stdout);
    assert.equal(JSON.parse(verify.stdout).valid, true);
  }
});

test('run --staged fails staged Vitest tests even when the worktree passes them', (t) => {
  const repo = vitestRepo(t);
  repo.write({
    'src/app.js': 'export const value = 2;\n',
    'tests/app.test.js': '// value = 3\n'
  });
  repo.git('add', 'src/app.js', 'tests/app.test.js');
  repo.write({'src/app.js': 'export const value = 3;\n'});

  const run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 3, run.stderr || run.stdout);
  const evidence = JSON.parse(run.stdout);
  assert.equal(evidence.verification_status, 'failed');
  assert.equal(evidence.execution.components[0].adapter, 'vitest');
  assert.equal(evidence.execution.components[0].status, 'failed');
  assert.equal(evidence.execution.components[0].counts.failed, 1);
  assert.deepEqual(evidence.execution.components[0].failed_tests, ['tests/app.test.js :: value']);
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/app.js'), 'utf8'), 'export const value = 3;\n');

  const human = repo.run(['run', '--staged']);
  assert.equal(human.status, 3, human.stderr || human.stdout);
  assert.match(human.stdout, /Failed tests:\n  tests\/app\.test\.js :: value/);
  assert.match(human.stdout, /Next step: fix the failure, stage the fix, then run nidarium-verify pre-commit again\./);
});
