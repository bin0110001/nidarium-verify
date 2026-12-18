// REQ-AW-VERIFY / REQ-VIMP-003 / REQ-VIMP-008. Local trusted fixture only.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {validateGateEvidence} from '@nidarium/verify/gate-evidence/v1';
import {summarizeNodeSuite} from '@nidarium/verify/node-tap-summary';
import {makeRepo, nodeConfig} from './impact/helpers.js';

const smoke = 'mandatory/smoke.test.js';
const unit = 'tests/unit.test.js';
const other = 'tests/other.test.js';
const names = {[unit]: 'unit', [other]: 'other', [smoke]: 'smoke'};

function fixture(t) {
  return makeRepo(t, {
    'nidarium-verify.json': JSON.stringify(nodeConfig()),
    'package.json': '{"type":"module"}',
    'src/value.js': 'export const value = 0;\n',
    [unit]: "import test from 'node:test'; import assert from 'node:assert/strict';\n" +
      "import {value} from '../src/value.js';\ntest('unit', () => assert.equal(value, 1));\n",
    [other]: "import test from 'node:test'; test('other', () => {});\n",
    [smoke]: "import test from 'node:test'; test('smoke', () => {});\n"
  });
}

function current(repo) {
  const base = repo.git('rev-parse', 'HEAD').trim();
  repo.git('add', '-A');
  const tree = repo.git('write-tree').trim();
  const plan = repo.run(['plan', '--working-tree', '--format', 'json']);
  assert.equal(plan.status, 0, plan.stderr);
  const {selection, config} = JSON.parse(plan.stdout);
  const selected = selection.tests.map(entry => entry.path);
  // The host owns the mandatory list, independently of the planner.
  const requiredCases = Object.fromEntries([...selected, smoke].map(file => [file, [names[file]]]));
  return {
    fallbacks: selection.fallbacks.map(item => item.rule),
    expected: {base, tree, policy: config.sha256, runner: process.version,
      environment: process.platform + '-' + process.arch, selected, mandatory: [smoke], requiredCases}
  };
}

// Only the controlled flat, single-case TAP files above are supported here.
function observe(repo, expected) {
  const binding = structuredClone(expected);
  const env = {...process.env};
  delete env.NODE_TEST_CONTEXT;
  const runs = [...binding.selected, ...binding.mandatory].map(suite => {
    const {status, stdout, signal, error} = spawnSync(process.execPath,
      ['--test', '--test-reporter=tap', suite], {cwd: repo.root, encoding: 'utf8', env, timeout: 30000});
    assert.ifError(error);
    assert.equal(signal, null);
    const {counts} = summarizeNodeSuite({status, tap: stdout});
    const cases = [...stdout.matchAll(/^(not )?ok \d+ - (unit|other|smoke)\r?$/gm)]
      .map(([, failed, id]) => ({id, status: failed ? 'failed' : 'passed'}));
    assert.equal(cases.length, 1);
    return {suite, exit: status, complete: true, counts, cases};
  });
  repo.git('add', '-A');
  assert.equal(repo.git('write-tree').trim(), binding.tree);
  return {schema: 'nidarium-verify-gates/v1', binding, runs};
}

test('REQ-AW-VERIFY changing base, integration tree or repaired content requires new runs', t => {
  const repo = fixture(t);
  repo.write({'src/value.js': 'export const value = 1;\n'});
  const candidate = current(repo).expected;
  assert.deepEqual(candidate.selected, [unit]);
  const initial = observe(repo, candidate);
  assert.equal(validateGateEvidence(current(repo).expected, initial).valid, true);

  // Advance the base without changing its tree, then reapply the same candidate.
  repo.git('commit', '--allow-empty', '--only', '-qm', 'Advance base');
  const rebased = current(repo).expected;
  assert.notEqual(rebased.base, candidate.base);
  assert.equal(rebased.tree, candidate.tree);
  assert.deepEqual(validateGateEvidence(rebased, initial).reasons, ['stale-base']);
  const repeated = observe(repo, rebased);
  assert.equal(validateGateEvidence(rebased, repeated).valid, true);

  repo.write({'src/value.js': 'export const value = 2;\n'});
  const integration = current(repo).expected;
  assert.deepEqual(validateGateEvidence(integration, repeated).reasons, ['stale-tree']);
  const failure = observe(repo, integration);
  assert.deepEqual(validateGateEvidence(integration, failure).reasons, ['process-failure', 'failed-case']);

  repo.write({'src/value.js': 'export const value = 1; // repaired\n'});
  const repaired = current(repo).expected;
  assert.deepEqual(validateGateEvidence(repaired, repeated).reasons, ['stale-tree']);
  assert.equal(validateGateEvidence(repaired, observe(repo, repaired)).valid, true);
});

for (const [rule, change] of [
  ['fallback-unknown-impact', {'tools/unknown.js': 'export const x = 1;\n'}],
  ['fallback-unknown-dependency', {'src/value.js': "const name = './dependency.js';\n" +
    "export const value = 1;\nexport function load() { return import(name); }\n"}]
]) {
  test('REQ-AW-VERIFY ' + rule + ' expands selection and preserves mandatory execution', t => {
    const repo = fixture(t);
    repo.write({'src/value.js': 'export const value = 1;\n', ...change});
    const {expected, fallbacks} = current(repo);
    assert.ok(fallbacks.includes(rule));
    assert.deepEqual(expected.selected, [other, unit]);
    const evidence = observe(repo, expected);
    assert.equal(validateGateEvidence(expected, evidence).valid, true);
    const incomplete = {...evidence, runs: evidence.runs.filter(run => run.suite !== smoke)};
    assert.deepEqual(validateGateEvidence(expected, incomplete), {
      valid: false, reasons: ['missing-suite'], selected: [other, unit], mandatory: [smoke],
      executed: [other, unit], missing: [smoke]
    });
  });
}
