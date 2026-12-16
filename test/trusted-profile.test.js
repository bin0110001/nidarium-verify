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
