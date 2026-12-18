// REQ-AW-VERIFY consumer exercise for Agents REQ-AW-REVIEW and REQ-AUTO-INDEPENDENCE-001.
// The host records below are synthetic. Nothing here runs in the Verify provider.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {planGatePair, validateGatePair} from '@nidarium/verify/gate-pair/v1';
import fixture from '../examples/gate-evidence.json' with {type: 'json'};

const roles = ['candidate', 'integration'];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const changeLast = id => id.slice(0, -1) + (id.endsWith('0') ? '1' : '0');

function capture({context, policies, proofs}) {
  const current = {
    context, policies, assignment: 'task-1', attempt: 'pair-1', integrationCommit: digest('integration'),
    author: 'author', reviewer: 'reviewer'
  };
  const bytes = {};
  const records = {};
  for (const role of roles) {
    bytes[role] = JSON.stringify(proofs[role]);
    // Simulated protected registry. Its metadata never comes from the submitted bytes.
    records[role] = {
      issuer: 'host', role, assignment: current.assignment, attempt: current.attempt,
      integrationCommit: current.integrationCommit, digest: digest(bytes[role])
    };
  }
  return structuredClone({current, records, bytes});
}

// Test-only host decision. Keep the raw consistency check observable even when
// trust fails, so the negative control detects reliance on Verify alone.
function assess({current, records, bytes}) {
  const observations = {};
  for (const role of roles) {
    if (!bytes[role]) continue;
    try {
      observations[role] = JSON.parse(bytes[role]);
    } catch {
      observations[role] = null;
    }
  }
  const pair = validateGatePair(current.context, current.policies, observations);
  const result = disposition => ({disposition, pair});
  if (!current.author || !current.reviewer) return result('abstain');
  if (current.author.toLowerCase() === current.reviewer.toLowerCase()) return result('reject');
  for (const role of roles) {
    const record = records[role];
    if (record?.issuer !== 'host' || !record.digest || !bytes[role]) return result('abstain');
    if (!observations[role]) return result('abstain');
    if (record.role !== role || record.digest !== digest(bytes[role])) return result('reject');
    for (const key of ['assignment', 'attempt', 'integrationCommit']) {
      if (!current[key] || !record[key]) return result('abstain');
      if (current[key] !== record[key]) return result('reject');
    }
  }
  if (pair.valid) return result('scoped-pass');
  const reasons = roles.flatMap(role => pair[role]?.reasons ?? []);
  return result(reasons.some(reason => reason.startsWith('stale-') ||
    ['failed-case', 'process-failure'].includes(reason)) ? 'reject' : 'abstain');
}

// Also run against a captured disposable Git pair in the offline archive consumer.
export function exercise(label, source) {
  const original = capture(source);
  function scenario(name, change, disposition, valid, reason) {
    test('REQ-AW-VERIFY ' + label + ' ' + name, t => {
      const input = structuredClone(original);
      change(input);
      const result = assess(input);
      assert.equal(result.disposition, disposition);
      assert.equal(result.pair.valid, valid);
      const reasons = roles.map(role => result.pair[role]?.reasons ?? []);
      if (reason) assert.ok([...result.pair.reasons, ...reasons.flat()].includes(reason));
      t.diagnostic('REFERENCE ' + JSON.stringify({label, name, disposition, valid, reasons, pairReasons: result.pair.reasons}));
    });
  }
  scenario('matching control', () => {}, 'scoped-pass', true);
  scenario('untrusted issuer', x => x.records.integration.issuer = 'worker', 'abstain', true);
  scenario('missing integration binding', x => delete x.current.context.integration,
    'abstain', false, 'invalid-policy');
  for (const key of ['candidate', 'integration', 'base']) {
    scenario('current ' + key + ' changed', ({current}) => {
      current.context[key] = changeLast(current.context[key]);
    }, 'reject', false, key === 'base' ? 'stale-base' : 'stale-tree');
  }
  scenario('current plan changed', ({current}) => {
    for (const role of roles) current.policies[role].policy = changeLast(source.policies[role].policy);
  }, 'reject', false, 'stale-policy');

  scenario('candidate only', x => delete x.bytes.integration, 'abstain', false, 'invalid-evidence');
  scenario('missing observation binding', x => {
    const proof = JSON.parse(x.bytes.integration);
    delete proof.binding;
    x.bytes.integration = JSON.stringify(proof);
    x.records.integration.digest = digest(x.bytes.integration);
  }, 'abstain', false, 'invalid-evidence');
  scenario('unreadable evidence', x => x.bytes.integration = '{', 'abstain', false, 'invalid-evidence');
  scenario('mixed attempts', x => x.records.integration.attempt = 'pair-2', 'reject', true);
  scenario('different assignment', x => x.current.assignment = 'task-2', 'reject', true);
  scenario('different integration commit', x => x.current.integrationCommit = digest('other'), 'reject', true);
  scenario('changed bytes', x => x.bytes.candidate += ' ', 'reject', true);
  scenario('same identity', x => x.current.reviewer = 'AUTHOR', 'reject', true);
  scenario('unavailable producer', x => delete x.records.candidate, 'abstain', true);
  scenario('failed mandatory run', x => {
    const proof = JSON.parse(x.bytes.integration);
    const run = proof.runs.find(entry => entry.suite === proof.binding.mandatory[0]);
    run.cases[0].status = 'failed';
    run.counts.pass--;
    run.counts.fail++;
    x.bytes.integration = JSON.stringify(proof);
    x.records.integration.digest = digest(x.bytes.integration);
  }, 'reject', false, 'failed-case');
}

const context = {repository: 'fixture', head: digest('head'), base: digest('base'),
  candidate: digest('candidate'), integration: digest('integration-tree')};
const {base, tree, ...policy} = fixture.expected;
const policies = {candidate: policy, integration: structuredClone(policy)};
const plans = planGatePair(context, policies);
const proofs = Object.fromEntries(roles.map(role => [role, {...fixture.evidence, binding: plans[role]}]));
exercise('synthetic', {context, policies, proofs});
