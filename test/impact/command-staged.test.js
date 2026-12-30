import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {config, makeRepo} from './helpers.js';

const checkTool = `import fs from 'node:fs';
const source = fs.readFileSync('src/app.js', 'utf8');
const tests = process.argv.slice(2);
let ok = tests.length > 0;
for (const file of tests) {
  const expected = fs.readFileSync(file, 'utf8').trim();
  if (!source.includes(expected)) ok = false;
}
console.log(ok ? 'CHECK_OK' : 'CHECK_FAIL');
process.exit(ok ? 0 : 1);
`;

function commandConfig() {
  return config([{
    id: 'app',
    adapter: 'command',
    source: ['src/**'],
    tests: ['tests/*.test.js'],
    command: [process.execPath, 'tools/check.mjs', '{tests}'],
    success_pattern: 'CHECK_OK'
  }]);
}

function commandRepo(t) {
  return makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(commandConfig(), null, 2)}\n`,
    'tools/check.mjs': checkTool,
    'src/app.js': 'export const value = 1;\n',
    'tests/check.test.js': 'const value = 1;\n'
  });
}

test('run --staged runs a configured command on staged content and records snapshot-bound evidence', (t) => {
  const repo = commandRepo(t);
  repo.write({
    'src/app.js': 'export const value = 2;\n',
    'tests/check.test.js': 'const value = 2;\n'
  });
  repo.git('add', 'src/app.js', 'tests/check.test.js');
  repo.write({
    'src/app.js': 'export const value = 1;\n',
    'tests/extra.test.js': 'const value = 999;\n'
  });
  repo.remove('tests/check.test.js');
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
  assert.deepEqual(evidence.selection.selected.map((entry) => entry.path), ['tests/check.test.js']);
  assert.equal(evidence.execution.components[0].adapter, 'command');
  assert.deepEqual(evidence.execution.components[0].tool, {name: 'command', version: process.version.replace(/^v/, ''), source: 'config'});
  assert.equal(evidence.execution.components[0].status, 'passed');
  assert.equal(evidence.execution.components[0].runs[0].exit_code, 0);
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/app.js'), 'utf8'), 'export const value = 1;\n');
  assert.ok(!fs.existsSync(path.join(repo.root, 'tests/check.test.js')));
  assert.equal(worktreeStatus(), statusBefore, 'staged command run leaves the worktree unchanged');
  assert.ok(!run.stdout.includes('nidarium-verify-staged-'), 'output does not expose the disposable snapshot path');

  const verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence-staged.json', '--config', 'nidarium-verify.json', '--format', 'json']);
  assert.equal(verify.status, 0, verify.stdout);
  assert.equal(JSON.parse(verify.stdout).valid, true);

  const direct = repo.run(['pre-commit', '--format', 'json']);
  assert.equal(direct.status, 0, direct.stderr || direct.stdout);
  const directEvidence = JSON.parse(direct.stdout);
  assert.equal(directEvidence.command, 'pre-commit');
  assert.equal(directEvidence.execution.components[0].adapter, 'command');
});

test('run --staged fails a configured command on staged content even when the worktree passes', (t) => {
  const repo = commandRepo(t);
  repo.write({
    'src/app.js': 'export const value = 2;\n',
    'tests/check.test.js': 'const value = 3;\n'
  });
  repo.git('add', 'src/app.js', 'tests/check.test.js');
  repo.write({'src/app.js': 'export const value = 3;\n'});

  const run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 3, run.stderr || run.stdout);
  const evidence = JSON.parse(run.stdout);
  assert.equal(evidence.verification_status, 'failed');
  assert.equal(evidence.execution.components[0].adapter, 'command');
  assert.equal(evidence.execution.components[0].status, 'failed');
  assert.equal(evidence.execution.components[0].reason, 'Configured command exited nonzero');
  assert.deepEqual(evidence.execution.components[0].failed_tests, []);
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/app.js'), 'utf8'), 'export const value = 3;\n');

  const human = repo.run(['run', '--staged']);
  assert.equal(human.status, 3, human.stderr || human.stdout);
  assert.match(human.stdout, /Failed components: app/);
  assert.match(human.stdout, /Next step: fix the failure, stage the fix, then run nidarium-verify pre-commit again\./);
});
