import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {config, makeRepo} from './helpers.js';

const fakeDotnet = `const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const directory = args[args.indexOf('--results-directory') + 1];
fs.mkdirSync(directory, {recursive: true});
const expected = /value = (\\d+)/.exec(fs.readFileSync('tests/CalculatorTests.cs', 'utf8'))?.[1];
const source = fs.readFileSync('src/Calculator.cs', 'utf8');
const passed = expected !== undefined && source.includes(\`value = \${expected}\`);
fs.writeFileSync(path.join(directory, 'report.trx'), '<?xml version="1.0" encoding="utf-8"?><TestRun><Results><UnitTestResult testName="Fixture.CalculatorTests.Adds" outcome="' + (passed ? 'Passed' : 'Failed') + '" /></Results></TestRun>');
process.exit(passed ? 0 : 1);
`;

function dotnetConfig() {
  return config([{
    id: 'app',
    adapter: 'dotnet',
    source: ['src/**'],
    tests: ['tests/**/*.cs'],
    project: 'Fixture.csproj'
  }], {execution: {dotnet: [process.execPath, 'tools/fake-dotnet.js']}});
}

function dotnetRepo(t) {
  return makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(dotnetConfig(), null, 2)}\n`,
    'tools/fake-dotnet.js': fakeDotnet,
    'Fixture.csproj': '<Project Sdk="Microsoft.NET.Sdk" />\n',
    'src/Calculator.cs': '// value = 1\n',
    'tests/CalculatorTests.cs': '// value = 1\n'
  });
}

test('run --staged runs .NET on staged content with the configured tool and records snapshot-bound evidence', (t) => {
  const repo = dotnetRepo(t);
  repo.write({
    'src/Calculator.cs': '// value = 2\n',
    'tests/CalculatorTests.cs': '// value = 2\n'
  });
  repo.git('add', 'src/Calculator.cs', 'tests/CalculatorTests.cs');
  repo.write({
    'src/Calculator.cs': '// value = 1\n',
    'tools/fake-dotnet.js': 'process.exit(2);\n'
  });
  repo.remove('tests/CalculatorTests.cs');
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
  assert.equal(evidence.snapshot.files, 5);
  assert.equal(evidence.workspace.content_digest_before, evidence.snapshot.digest);
  assert.equal(evidence.workspace.content_digest, evidence.snapshot.digest);
  assert.deepEqual(evidence.selection.selected.map((entry) => entry.path), ['tests/CalculatorTests.cs']);
  assert.equal(evidence.execution.components[0].adapter, 'dotnet');
  assert.deepEqual(evidence.execution.components[0].tool, {name: 'dotnet', version: null, source: 'config'});
  assert.equal(evidence.execution.components[0].status, 'passed');
  assert.equal(evidence.execution.components[0].counts.passed, 1);
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/Calculator.cs'), 'utf8'), '// value = 1\n');
  assert.ok(!fs.existsSync(path.join(repo.root, 'tests/CalculatorTests.cs')));
  assert.equal(worktreeStatus(), statusBefore, 'staged .NET run leaves the worktree unchanged');
  assert.ok(!run.stdout.includes('nidarium-verify-staged-'), 'output does not expose the disposable snapshot path');

  const verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence-staged.json', '--config', 'nidarium-verify.json', '--format', 'json']);
  assert.equal(verify.status, 0, verify.stdout);
  assert.equal(JSON.parse(verify.stdout).valid, true);

  const direct = repo.run(['pre-commit', '--format', 'json']);
  assert.equal(direct.status, 0, direct.stderr || direct.stdout);
  const directEvidence = JSON.parse(direct.stdout);
  assert.equal(directEvidence.command, 'pre-commit');
  assert.equal(directEvidence.execution.components[0].adapter, 'dotnet');
});

test('run --staged fails staged .NET tests even when the worktree passes them', (t) => {
  const repo = dotnetRepo(t);
  repo.write({
    'src/Calculator.cs': '// value = 2\n',
    'tests/CalculatorTests.cs': '// value = 3\n'
  });
  repo.git('add', 'src/Calculator.cs', 'tests/CalculatorTests.cs');
  repo.write({'src/Calculator.cs': '// value = 3\n'});

  const run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 3, run.stderr || run.stdout);
  const evidence = JSON.parse(run.stdout);
  assert.equal(evidence.verification_status, 'failed');
  assert.equal(evidence.execution.components[0].adapter, 'dotnet');
  assert.equal(evidence.execution.components[0].status, 'failed');
  assert.equal(evidence.execution.components[0].counts.failed, 1);
  assert.deepEqual(evidence.execution.components[0].failed_tests, ['Fixture.CalculatorTests.Adds']);
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/Calculator.cs'), 'utf8'), '// value = 3\n');

  const human = repo.run(['run', '--staged']);
  assert.equal(human.status, 3, human.stderr || human.stdout);
  assert.match(human.stdout, /Failed tests:\n  Fixture\.CalculatorTests\.Adds/);
  assert.match(human.stdout, /Next step: fix the failure, stage the fix, then run nidarium-verify pre-commit again\./);
});
