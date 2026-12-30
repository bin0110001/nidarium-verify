// REQ-AW-VERIFY / REQ-VIMP-006 / REQ-VIMP-007. Disposable host, no release authority.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {planGatePair, validateGatePair} from '@nidarium/verify/gate-pair/v1';
import {summarizeNodeSuite} from '@nidarium/verify/node-tap-summary';
import {makeRepo} from './impact/helpers.js';

const roles = ['candidate', 'integration'];
const gates = {selected: ['unit'], mandatory: ['smoke'], requiredCases: {unit: ['positive'], smoke: ['compatible']}};
const checks = {
  unit: "test('positive', () => assert.ok(value > 0))",
  smoke: "test('compatible', () => assert.ok(value >= minimum))"
};
const digest = input => createHash('sha256').update(JSON.stringify(input)).digest('hex');

// Only host definitions run. Tree data enters the child as JSON, never as code.
function observe(binding, input) {
  const runs = [...binding.selected, ...binding.mandatory].map(suite => {
    const script = "const test = require('node:test'), assert = require('node:assert/strict');" +
      "const {value, minimum} = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));" + checks[suite];
    const env = {...process.env};
    delete env.NODE_TEST_CONTEXT;
    const {status, stdout, signal, error} = spawnSync(process.execPath, ['-e', script], {
      input: JSON.stringify(input), env, encoding: 'utf8', timeout: 30000
    });
    assert.ifError(error);
    assert.equal(signal, null);
    const {counts} = summarizeNodeSuite({status, tap: stdout});
    // This fixture has exactly one flat, unconditional TAP case per suite.
    const cases = [...stdout.matchAll(/^(not )?ok 1 - (positive|compatible)\r?$/gm)]
      .map(([, failed, id]) => ({id, status: failed ? 'failed' : 'passed'}));
    assert.equal(cases.length, 1);
    return {suite, exit: status, complete: true, counts, cases};
  });
  return {schema: 'nidarium-verify-gates/v1', binding: structuredClone(binding), runs};
}

test('REQ-AW-VERIFY independent candidate and integration proofs follow the resolved base', t => {
  const repo = makeRepo(t, {'value.json': '0', 'minimum.json': '1'});
  const git = (...args) => repo.git(...args).trim();
  git('switch', '-qc', 'proposal');
  repo.write({'value.json': '1'});
  repo.commit('candidate');
  git('switch', '-q', 'main');

  function resolve() {
    const base = git('rev-parse', 'main');
    const head = git('rev-parse', 'proposal');
    const candidate = git('rev-parse', head + '^{tree}');
    const integration = git('merge-tree', '--write-tree', base, head);
    const context = {repository: 'fixture/local', base, head, candidate, integration};
    const policy = {...gates, policy: digest(checks), runner: process.version,
      environment: digest([process.platform, process.arch])};
    const policies = {candidate: policy, integration: policy};
    return {context, policies, plans: planGatePair(context, policies)};
  }

  function execute() {
    const {plans} = resolve();
    const proofs = {};
    for (const role of roles) {
      const read = key => JSON.parse(git('show', plans[role].tree + ':' + key + '.json'));
      proofs[role] = observe(plans[role], {value: read('value'), minimum: read('minimum')});
    }
    return proofs;
  }

  function check(name, proofs, expectedReasons) {
    const {context, policies, plans} = resolve();
    const pair = validateGatePair(context, policies, proofs);
    const results = roles.map(role => pair[role]);
    assert.equal(pair.valid, expectedReasons.every(list => !list.length), name);
    assert.deepEqual(results.map(result => result.reasons), expectedReasons, name);
    assert.equal(results.every(result => result.valid), expectedReasons.every(list => !list.length), name);
    if (process.env.VERIFY_PAIR_TRACE === '1') t.diagnostic('PAIR ' + JSON.stringify({name, context, policies, plans, proofs, pair}));
    return results;
  }

  const equal = execute();
  assert.equal(equal.candidate.binding.tree, equal.integration.binding.tree);
  check('same tree', equal, [[], []]);
  check('same tree substitution', {...equal, integration: equal.candidate}, [[], ['stale-policy']]);

  repo.write({'note.txt': 'base change'});
  repo.commit('distinct integration tree');
  const first = execute();
  assert.notEqual(first.candidate.binding.tree, first.integration.binding.tree);
  check('clean', first, [[], []]);
  check('substitution', {...first, integration: first.candidate}, [[], ['stale-tree', 'stale-policy']]);
  check('absent', {candidate: first.candidate}, [[], ['invalid-evidence']]);
  const omitted = structuredClone(first);
  omitted.integration.runs.pop();
  const [, missing] = check('missing mandatory', omitted, [[], ['missing-suite']]);
  assert.deepEqual(missing.missing, ['smoke']);
  assert.deepEqual(missing.executed, ['unit']);

  git('commit', '--allow-empty', '-qm', 'move base without changing content');
  check('base moved', first, [['stale-base'], ['stale-base']]);
  check('fresh', execute(), [[], []]);

  repo.write({'minimum.json': '2'});
  repo.commit('incompatible base');
  const broken = execute();
  const [, failure] = check('mandatory failure', broken, [[], ['process-failure', 'failed-case']]);
  assert.deepEqual(failure.executed, ['unit', 'smoke']);
  assert.deepEqual(failure.missing, []);
  assert.deepEqual(broken.integration.runs.map(run => run.exit), [0, 1]);

  // A protected host record prevents re-labelling. A policy hash is not a signature.
  const relabelled = {...broken.candidate, binding: broken.integration.binding};
  const protectedDigest = digest(broken.integration);
  const fromHost = proof => digest(proof) === protectedDigest ? proof : null;
  assert.equal(fromHost(broken.integration), broken.integration);
  assert.equal(fromHost(relabelled), null);
  check('host rejected untrusted replacement', {candidate: broken.candidate, integration: fromHost(relabelled)}, [[], ['invalid-evidence']]);

  git('switch', '-q', 'proposal');
  repo.write({'value.json': '2'});
  repo.commit('repair');
  const repaired = execute();
  check('prior candidate after repair', {...repaired, candidate: broken.candidate}, [['stale-tree', 'stale-policy'], []]);
  check('repaired', repaired, [[], []]);
});
