import test from 'node:test';
import assert from 'node:assert/strict';
import {config, makeRepo} from './helpers.js';
import {findCargo} from '../../shared/scripts/tool-discovery.js';

const fakeCargo = `const passed = process.env.FAKE_CARGO_PASSED || '1';
const failed = process.env.FAKE_CARGO_FAILED || '0';
const ignored = process.env.FAKE_CARGO_IGNORED || '0';
const status = failed === '0' ? 'ok' : 'FAILED';
console.log('test result: ' + status + '. ' + passed + ' passed; ' + failed + ' failed; ' + ignored + ' ignored; 0 measured; 0 filtered out; finished in 0.00s');
process.exit(failed === '0' ? 0 : 101);
`;

const files = {
  'Cargo.toml': '[package]\nname = "fixture"\nversion = "0.1.0"\nedition = "2021"\n',
  'src/lib.rs': 'pub fn value() -> i32 {\n    1\n}\n',
  'tests/app.rs': '#[test]\nfn positive() {\n    assert!(fixture::value() > 0);\n}\n',
  'tools/fake-cargo.js': fakeCargo
};

function cargoConfig(execution = {cargo: [process.execPath, 'tools/fake-cargo.js']}) {
  return config([
    {id: 'app', adapter: 'cargo', source: ['src/**'], tests: ['tests/**/*.rs'], project: 'Cargo.toml'}
  ], {execution});
}

test('The cargo adapter reads a passing result summary', (t) => {
  const repo = makeRepo(t, {
    ...files,
    'nidarium-verify.json': `${JSON.stringify(cargoConfig(), null, 2)}\n`
  });
  repo.write({'src/lib.rs': '// Value helpers.\npub fn value() -> i32 {\n    2\n}\n'});
  const result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'passed');
  assert.equal(evidence.execution.components[0].adapter, 'cargo');
  assert.equal(evidence.execution.components[0].counts.passed, 1);
  assert.equal(evidence.execution.components[0].counts.tests, 1);
});

test('The cargo adapter reports failed and ignored results', (t) => {
  const repo = makeRepo(t, {
    ...files,
    'nidarium-verify.json': `${JSON.stringify(cargoConfig(), null, 2)}\n`
  });
  repo.write({'src/lib.rs': '// Value helpers.\npub fn value() -> i32 {\n    2\n}\n'});
  const result = repo.run(['run', '--format', 'json'], {env: {FAKE_CARGO_PASSED: '1', FAKE_CARGO_FAILED: '1', FAKE_CARGO_IGNORED: '2'}});
  assert.equal(result.status, 3, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'failed');
  assert.equal(evidence.execution.components[0].counts.failed, 1);
  assert.equal(evidence.execution.components[0].counts.skipped, 2);
  assert.equal(evidence.execution.components[0].counts.tests, 4);
});

test('A missing cargo command reports incomplete execution', (t) => {
  const repo = makeRepo(t, {
    ...files,
    'nidarium-verify.json': `${JSON.stringify(cargoConfig({cargo: ['definitely-missing-cargo-command']}), null, 2)}\n`
  });
  repo.write({'src/lib.rs': '// Value helpers.\npub fn value() -> i32 {\n    2\n}\n'});
  const result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 5, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'incomplete');
  assert.match(evidence.execution.components[0].reason, /cargo command was not found/);
});

test('The cargo adapter passes against a real installed cargo', (t) => {
  const cargo = findCargo();
  if (!cargo) {
    return t.skip('real cargo is not available (cargo --version did not run); install Rust or set CARGO');
  }
  const component = {id: 'app', adapter: 'cargo', source: ['src/**'], tests: ['tests/**/*.rs'], project: 'Cargo.toml'};
  const repo = makeRepo(t, {
    ...files,
    '.gitignore': 'target/\nCargo.lock\n',
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`
  });
  repo.write({'src/lib.rs': '// Value helpers.\npub fn value() -> i32 {\n    2\n}\n'});
  const result = repo.run(['run', '--working-tree', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'passed');
  assert.equal(evidence.execution.components[0].adapter, 'cargo');
  assert.equal(evidence.execution.components[0].counts.passed, 1);
  assert.equal(evidence.execution.components[0].runs[0].exit_code, 0);
});
