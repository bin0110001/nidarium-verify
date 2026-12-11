import test from 'node:test';
import assert from 'node:assert/strict';
import {config, makeRepo} from './helpers.js';
import {scanRust} from '../../shared/scripts/impact/rust-deps.js';

const fakeCargo = `console.log('test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s');\n`;

const files = {
  'Cargo.toml': '[package]\nname = "fixture"\nversion = "0.1.0"\nedition = "2021"\n',
  'src/lib.rs': 'pub mod price;\npub mod util;\n',
  'src/price.rs': 'use crate::util::helper;\n\npub fn total() -> i32 {\n    helper()\n}\n',
  'src/util.rs': 'pub fn helper() -> i32 {\n    1\n}\n',
  'tests/app.rs': 'use fixture::price;\n\n#[test]\nfn app() {\n    assert!(price::total() > 0);\n}\n',
  'tests/other.rs': 'use fixture::util;\n\n#[test]\nfn other() {\n    assert!(util::helper() > 0);\n}\n',
  'tools/fake-cargo.js': fakeCargo
};

function rustConfig() {
  return config([
    {id: 'app', adapter: 'cargo', source: ['src/**'], tests: ['tests/**/*.rs'], project: 'Cargo.toml'}
  ], {execution: {cargo: [process.execPath, 'tools/fake-cargo.js']}});
}

test('The Rust scanner expands grouped use paths and ignores comments', () => {
  const scanned = scanRust('use crate::{price, util::helper};\nuse fixture::price as p;\n// use crate::comment;\n');
  assert.deepEqual(scanned.uses.map((entry) => entry.segments), [
    ['crate', 'price'],
    ['crate', 'util', 'helper'],
    ['fixture', 'price']
  ]);
});

test('Rust use and mod paths select only dependent tests', (t) => {
  const repo = makeRepo(t, {
    ...files,
    'nidarium-verify.json': `${JSON.stringify(rustConfig(), null, 2)}\n`
  });
  repo.write({'src/price.rs': '// Price.\nuse crate::util::helper;\n\npub fn total() -> i32 {\n    helper() + 1\n}\n'});
  let result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).selection.tests.map((entry) => entry.path), ['tests/app.rs']);

  repo.write({'src/util.rs': 'pub fn helper() -> i32 {\n    2\n}\n'});
  result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const selection = JSON.parse(result.stdout).selection;
  assert.deepEqual(selection.tests.map((entry) => entry.path), ['tests/app.rs', 'tests/other.rs']);
  const app = selection.tests.find((entry) => entry.path === 'tests/app.rs');
  assert.ok(app.reasons.some((reason) => reason.rule === 'transitive-dependency'));
});
