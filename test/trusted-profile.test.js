import assert from 'node:assert/strict';
import test from 'node:test';
import {profile,verifyProfile} from '@nidarium/verify/trusted-profile/v1';
import {createHash} from 'node:crypto';
test('REQ-AUTO-PROFILE-001 mixed gate authority and stale tree rejection',()=>{
 const manifest='{"scripts":{"test":"node --test"}}';
 const opts={base:'a'.repeat(40),tree:'b'.repeat(40),files:['app.py','package.json'],manifest,
   approved:{gates:['node','python'],manifest:createHash('sha256').update(manifest).digest('hex')},tools:['python','node','npm']};
 const p=profile(opts),receipt={profile:p,passed:['node','python']};
 assert(verifyProfile(p,receipt));
 assert.throws(()=>verifyProfile({...p,tree:opts.base},receipt));
 assert.throws(()=>verifyProfile(p,{profile:p,passed:['node']}));
 assert.throws(()=>profile({...opts,tools:['node','npm']}));
 assert.throws(()=>profile({...opts,manifest:manifest+' '}));
});

const python = {
  base:'a'.repeat(40), tree:'b'.repeat(40), files:['src/main.py'],
  approved:{gates:['python']}, tools:['python']
};

test('REQ-AUTO-PROFILE-001: independent Python profile survives a JSON round trip', () => {
  const expected = profile(python);
  const receipt = JSON.parse(JSON.stringify({profile:expected, passed:['python']}));
  assert.equal(verifyProfile(expected,receipt),true);
  assert.throws(() => verifyProfile(expected,{...receipt,passed:[]}));
});

for (const [name,fields] of Object.entries({
  empty:{mandatory:[]}, missing:{mandatory:undefined}, duplicate:{mandatory:['python','python']},
  unknown:{mandatory:['other']}, malformed:{mandatory:'python'}, unbound:{tree:undefined},
  'missing policy':{policy:''}, 'invalid base':{base:'main'}
})) {
  test('REQ-AUTO-PROFILE-001: matching receipt cannot validate '+name+' profile', () => {
    const expected = {...profile(python),...fields};
    const receipt = structuredClone({profile:expected,passed:expected.mandatory});
    assert.throws(() => verifyProfile(expected,receipt));
  });
}

test('REQ-AUTO-PROFILE-001: available tools must be exact names in a list', () => {
  assert.throws(() => profile({...python,tools:'not-python'}));
});

test('REQ-AUTO-PROFILE-001: ambiguous file paths cannot hide the Node gate', () => {
  for (const path of ['./package.json','dir/../package.json','/package.json','.\\package.json']) {
    assert.throws(() => profile({...python,files:[...python.files,path]}),path);
  }
});

test('REQ-AUTO-PROFILE-001: a matching digest cannot make a missing test script runnable', () => {
  for (const value of [true,{},'   ']) {
    const manifest = JSON.stringify({scripts:{test:value}});
    const approved = {gates:['node'],manifest:createHash('sha256').update(manifest).digest('hex')};
    assert.throws(() => profile({...python,files:['package.json'],tools:['node','npm'],manifest,approved}));
  }
});

test('REQ-AUTO-PROFILE-001: nested manifests and gate declaration order preserve supported profiles', () => {
  const manifest = '{"scripts":{"test":"node --test"}}';
  const hash = createHash('sha256').update(manifest).digest('hex');
  const opts = {...python,manifest,tools:['node','npm','python']};
  for (const [files,gates,mandatory] of [
    [['package.json'],['node'],['node']],
    [['src/main.py','package.json'],['python','node'],['node','python']],
    [['src/main.py','docs/package.json'],['python'],['python']]
  ]) {
    const expected = profile({...opts,files,approved:{gates,manifest:hash}});
    assert.deepEqual(expected.mandatory,mandatory);
    assert(verifyProfile(expected,{profile:structuredClone(expected),passed:mandatory}));
  }
});
