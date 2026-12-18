// REQ-AUTO-PROFILE-001. This module selects trusted gate IDs, never shell input.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

function checkRefs(base, tree) {
  for (const ref of [base, tree]) assert.match(ref, /^[a-f0-9]{40}$/);
}

function checkList(values) {
  assert(Array.isArray(values) && values.length > 0);
  for (const value of values) assert(typeof value === 'string' && value.trim().length > 0);
}

function checkGates(gates) {
  checkList(gates);
  assert.equal(new Set(gates).size, gates.length);
  for (const gate of gates) assert(gate === 'node' || gate === 'python');
}

export function profile({base, tree, files, manifest, approved, tools}) {
  checkRefs(base, tree);
  checkList(files);
  checkList(tools);
  checkGates(approved.gates);
  // Require Git tree paths. Normalizing ambiguous input could change gate selection.
  for (const file of files) {
    assert(!/[\\\0]|^[A-Za-z]:/.test(file));
    assert(file.split('/').every(part => part && part !== '.' && part !== '..'));
  }
  const mandatory = [];
  if (files.includes('package.json')) {
    assert(tools.includes('node') && tools.includes('npm'));
    assert.equal(createHash('sha256').update(manifest).digest('hex'), approved.manifest);
    const script = JSON.parse(manifest).scripts?.test;
    assert(typeof script === 'string' && script.trim().length > 0);
    mandatory.push('node');
  }
  if (files.some(file => file.endsWith('.py'))) {
    assert(tools.includes('python'));
    mandatory.push('python');
  }
  assert.equal(approved.gates.length, mandatory.length);
  assert(mandatory.every(id => approved.gates.includes(id)));
  return {base, tree, mandatory, policy:createHash('sha256').update(JSON.stringify(approved)).digest('hex')};
}

export function verifyProfile(expected, receipt) {
  checkRefs(expected.base, expected.tree);
  assert.match(expected.policy, /^[a-f0-9]{64}$/);
  checkGates(expected.mandatory);
  assert.deepEqual(receipt.profile, expected);
  assert.deepEqual(receipt.passed, expected.mandatory);
  return true;
}
