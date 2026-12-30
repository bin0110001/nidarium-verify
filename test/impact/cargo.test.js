import test from 'node:test';
import assert from 'node:assert/strict';
import {config, makeRepo} from './helpers.js';
import {runSelection} from '../../shared/scripts/impact/runner.js';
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

  // A failed unit target must survive a later passing integration target and empty doctests.
  repo.write({'src/lib.rs': files['src/lib.rs'] + '\n#[test]\nfn broken() { panic!("deliberate"); }\n#[test]\n#[ignore]\nfn deferred() {}\n'});
  const mixed = repo.run(['run', '--mode', 'full', '--format', 'json']);
  assert.equal(mixed.status, 3, mixed.stdout || mixed.stderr);
  const [run] = JSON.parse(mixed.stdout).execution.components;
  assert.equal(run.status, 'failed');
  assert.deepEqual(run.counts, {tests: 3, passed: 1, failed: 1, skipped: 1});
  assert.deepEqual(run.failed_tests, ['broken']);
});

const success = 'test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out';
const failure = 'test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out';
const empty = success.replace('1 passed', '0 passed');

function runCargo(stdout, stderr = '', maxOutput = 512) {
  const component = {id: 'app', adapter: 'cargo', project: 'Cargo.toml'};
  const program = 'process.stdout.write(process.env.CASE_OUT); process.stderr.write(process.env.CASE_ERR);';
  const execution = {cargo: [process.execPath, '-e', program, '--'], timeout_seconds: 30, max_output_bytes: maxOutput};
  return runSelection({root: process.cwd(), config: {components: [component], execution},
    selection: {tests: [{component: 'app', path: 'tests/app.rs'}], fallbacks: []},
    env: {...process.env, CASE_OUT: stdout, CASE_ERR: stderr, CASE_TOKEN: 'private_case'}});
}

for (const [name, stdout, expected] of [
  ['explicit failure', success.replace('ok.', 'FAILED.'), 'failed'],
  ['failed case despite clean summary', 'test broken ... FAILED\n' + success, 'failed'],
  ['counted failure despite ok label', failure.replace('FAILED.', 'ok.'), 'failed'],
  ['missing final summary', success + '\nrunning 1 test\ntest next ... ok\n', 'incomplete'],
  ['ignored case counted as passing', 'test later ... ignored\n' + success, 'incomplete'],
  ['duplicate case lines', 'test first ... ok\ntest next ... ok\n' + success, 'incomplete'],
  ['wrong target count', 'running 2 tests\n' + success, 'incomplete'],
  ['partial later summary', success + '\ntest result: ok. 2 passed;', 'incomplete'],
  ['embedded diagnostic', 'example: ' + success, 'incomplete'],
  ['unsafe total', success.replace('1 passed', Number.MAX_SAFE_INTEGER + ' passed') + '\n' + success, 'incomplete'],
  ['empty target', empty, 'no-tests-discovered'],
  ['valid empty doctests', 'running 1 test\r\n' + success + '\r\nrunning 0 tests\r\n' + empty, 'passed']
]) {
  test('REQ-QA-008: Cargo exit zero with ' + name, () => {
    const result = runCargo(stdout);
    assert.equal(result.status, expected);
    assert.equal(result.components[0].runs[0].status, expected);
  });
}

test('REQ-QA-008: Cargo checks every target before redaction and display truncation', () => {
  const result = runCargo('test private_case ... FAILED\n' + failure + '\n' + 'x'.repeat(1024) + '\n' + success, '', 100);
  const [component] = result.components;
  assert.equal(result.status, 'failed');
  assert.deepEqual(component.counts, {tests: 2, passed: 1, failed: 1, skipped: 0});
  assert.deepEqual(component.failed_tests, ['[REDACTED]']);
  assert.ok(!JSON.stringify(result).includes('private_case'));
  assert.equal(component.runs[0].output.length, 100);
});

test('REQ-QA-008: Cargo diagnostics cannot substitute for stdout verdicts', () => {
  assert.equal(runCargo('', success).status, 'incomplete');
  assert.equal(runCargo(success, 'error: test failed, to rerun pass --lib').status, 'failed');
});
