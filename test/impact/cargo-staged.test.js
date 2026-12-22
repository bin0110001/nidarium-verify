import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {config, makeRepo} from './helpers.js';

const fakeCargo = `const fs = require('node:fs');
const source = fs.readFileSync('src/lib.rs', 'utf8');
fs.readFileSync('tests/app.rs', 'utf8');
fs.mkdirSync('target', {recursive: true});
fs.writeFileSync('target/build', 'output');
fs.writeFileSync('Cargo.lock', 'version = 3\\n');
if (source.includes('value = 2')) {
  console.log('test app::positive ... ok');
  console.log('test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s');
  process.exit(0);
}
console.log('test app::positive ... FAILED');
console.log('test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s');
process.exit(101);
`;

function cargoConfig() {
  return config([{
    id: 'app',
    adapter: 'cargo',
    source: ['src/**'],
    tests: ['tests/**/*.rs'],
    project: 'Cargo.toml'
  }], {execution: {cargo: [process.execPath, 'tools/fake-cargo.js']}});
}

function cargoRepo(t) {
  return makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(cargoConfig(), null, 2)}\n`,
    'tools/fake-cargo.js': fakeCargo,
    'Cargo.toml': '[package]\nname = "fixture"\nversion = "0.1.0"\nedition = "2021"\n',
    'src/lib.rs': '// value = 1\npub fn value() -> i32 {\n    1\n}\n',
    'tests/app.rs': '#[test]\nfn positive() {\n    assert!(fixture::value() > 0);\n}\n'
  });
}

test('run --staged runs Cargo on staged content with the configured tool and records snapshot-bound evidence', (t) => {
  const repo = cargoRepo(t);
  repo.write({'src/lib.rs': '// value = 2\npub fn value() -> i32 {\n    2\n}\n'});
  repo.git('add', 'src/lib.rs');
  repo.write({
    'src/lib.rs': '// value = 1\npub fn value() -> i32 {\n    1\n}\n',
    'tools/fake-cargo.js': 'process.exit(2);\n'
  });
  repo.remove('tests/app.rs');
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
  assert.deepEqual(evidence.selection.selected.map((entry) => entry.path), ['tests/app.rs']);
  assert.equal(evidence.execution.components[0].adapter, 'cargo');
  assert.deepEqual(evidence.execution.components[0].tool, {name: 'cargo', version: null, source: 'config'});
  assert.equal(evidence.execution.components[0].status, 'passed');
  assert.equal(evidence.execution.components[0].counts.passed, 1);
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/lib.rs'), 'utf8'), '// value = 1\npub fn value() -> i32 {\n    1\n}\n');
  assert.ok(!fs.existsSync(path.join(repo.root, 'tests/app.rs')));
  assert.ok(!fs.existsSync(path.join(repo.root, 'Cargo.lock')));
  assert.ok(!fs.existsSync(path.join(repo.root, 'target')));
  assert.equal(worktreeStatus(), statusBefore, 'staged Cargo run leaves the worktree unchanged');
  assert.ok(!run.stdout.includes('nidarium-verify-staged-'), 'output does not expose the disposable snapshot path');

  const verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence-staged.json', '--config', 'nidarium-verify.json', '--format', 'json']);
  assert.equal(verify.status, 0, verify.stdout);
  assert.equal(JSON.parse(verify.stdout).valid, true);

  const direct = repo.run(['pre-commit', '--format', 'json']);
  assert.equal(direct.status, 0, direct.stderr || direct.stdout);
  const directEvidence = JSON.parse(direct.stdout);
  assert.equal(directEvidence.command, 'pre-commit');
  assert.equal(directEvidence.execution.components[0].adapter, 'cargo');
});

test('run --staged fails staged Cargo tests even when the worktree passes them', (t) => {
  const repo = cargoRepo(t);
  repo.write({'tests/app.rs': '#[test]\nfn positive() {\n    // staged\n    assert!(fixture::value() > 0);\n}\n'});
  repo.git('add', 'tests/app.rs');
  repo.write({'src/lib.rs': '// value = 2\npub fn value() -> i32 {\n    2\n}\n'});

  const run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 3, run.stderr || run.stdout);
  const evidence = JSON.parse(run.stdout);
  assert.equal(evidence.verification_status, 'failed');
  assert.equal(evidence.execution.components[0].adapter, 'cargo');
  assert.equal(evidence.execution.components[0].status, 'failed');
  assert.equal(evidence.execution.components[0].counts.failed, 1);
  assert.deepEqual(evidence.execution.components[0].failed_tests, ['app::positive']);
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/lib.rs'), 'utf8'), '// value = 2\npub fn value() -> i32 {\n    2\n}\n');

  const human = repo.run(['run', '--staged']);
  assert.equal(human.status, 3, human.stderr || human.stdout);
  assert.match(human.stdout, /Failed tests:\n  app::positive/);
  assert.match(human.stdout, /Next step: fix the failure, stage the fix, then run nidarium-verify pre-commit again\./);
});
