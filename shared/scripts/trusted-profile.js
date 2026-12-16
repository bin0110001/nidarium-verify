// REQ-AUTO-PROFILE-001. This module selects trusted gate IDs, never shell input.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

export function profile({base,tree,files,manifest,approved,tools}){
  for(const ref of [base,tree])assert.match(ref,/^[a-f0-9]{40}$/);
  const mandatory=[];
  if(files.includes('package.json')){
    assert(tools.includes('node')&&tools.includes('npm'));
    assert.equal(createHash('sha256').update(manifest).digest('hex'),approved.manifest);
    assert(JSON.parse(manifest).scripts?.test);
    mandatory.push('node');
  }
  if(files.some(p=>p.endsWith('.py'))){
    assert(tools.includes('python'));
    mandatory.push('python');
  }
  assert(mandatory.length&&approved.gates.length===mandatory.length);
  assert(mandatory.every(id=>approved.gates.includes(id)));
  return {base,tree,mandatory,policy:createHash('sha256').update(JSON.stringify(approved)).digest('hex')};
}

export function verifyProfile(expected,receipt){
  assert.deepEqual(receipt.profile,expected);
  assert.deepEqual(receipt.passed,expected.mandatory);
  return true;
}
