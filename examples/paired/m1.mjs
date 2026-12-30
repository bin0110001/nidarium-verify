// Only this fixture's own constant sources are executed. No external checkout or role authority.
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {planGatePair,validateGatePair} from '@nidarium/verify/gate-pair/v1';
import {summarizeNodeSuite} from '@nidarium/verify/node-tap-summary';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const source='src/reconciled-delivery.js', test='test/reviewed-scope.test.js';
const oldSource='exports.matches = (a,b) => a.base === b.base;\n';
const fixedSource='exports.matches = (a,b) => a.base === b.base && a.tree === b.tree;\n';
const regression=`const {matches}=require('../src/reconciled-delivery.js');
require('node:test')('reviewed-scope',()=>require('node:assert/strict').equal(
  matches({base:'same',tree:'original'},{base:'same',tree:'different'}),false));
`;
const hostTest=`const {matches}=require('./src/reconciled-delivery.js');
require('node:test')('exact-tree',()=>require('node:assert/strict').equal(
  matches({base:'b',tree:'1'},{base:'b',tree:'2'}),false));
`;
const root=mkdtempSync(join(tmpdir(),'verify-m1-'));
const env={...process.env};
for(const key of Object.keys(env)) if(key.startsWith('GIT_')||['NODE_OPTIONS','NODE_TEST_CONTEXT'].includes(key)) delete env[key];
const git=(...args)=>execFileSync('git',['-c','core.hooksPath=.git/no-hooks',...args],{cwd:root,encoding:'utf8',env});
function write(dir,file,text) {
  mkdirSync(join(dir,dirname(file)),{recursive:true});
  writeFileSync(join(dir,file),text);
}
function commit(name) {
  git('add','-A');git('commit','-qm',name);
  return git('rev-parse','HEAD').trim();
}
function run(dir,suite,args) {
  const {status,signal,stdout,error}=spawnSync(process.execPath,args,{cwd:dir,encoding:'utf8',timeout:30000,env});
  assert.ifError(error); assert.equal(signal,null);
  const {counts}=summarizeNodeSuite({status,tap:stdout});
  const cases=[...stdout.matchAll(/^(not )?ok 1 - (reviewed-scope|exact-tree|generated-inventory)\r?$/gm)]
    .map(([,failed,id])=>({id,status:failed?'failed':'passed'}));
  assert.equal(cases.length,1);
  return {suite,exit:status,complete:true,counts,cases};
}
function capture(base,head,{scope=[source,test],inventory}={}) {
  // Host-only synthetic check: compare the regenerated source inventory to
  // the supplied baseline. No inventory file is added to the candidate.
  const inventoryTest = `const hash=require('node:crypto').createHash('sha256')
    .update(require('node:fs').readFileSync('${source}')).digest('hex');
    require('node:test')('generated-inventory',()=>require('node:assert/strict')
    .deepEqual([['${source}',hash]],${JSON.stringify(inventory)}));`;
  const candidate=git('rev-parse',head+'^{tree}').trim();
  const integration=git('merge-tree','--write-tree',base,head).trim();
  const context={repository:'fixture/m1',base,head,candidate,integration};
  const changed=git('diff','--name-only',base,integration).trim().split('\n');
  const policy={policy:sha(JSON.stringify([hostTest,regression,scope,inventory && inventoryTest])),runner:process.version,
    environment:sha(process.platform+process.arch),selected:['selected'],mandatory:['host'],
    requiredCases:{selected:['reviewed-scope'],host:['exact-tree']}};
  if (inventory) {
    policy.mandatory.push('inventory');
    policy.requiredCases.inventory=['generated-inventory'];
  }
  const policies={candidate:policy,integration:structuredClone(policy)};
  const plans=planGatePair(context,policies),proofs={},digests={};
  for(const role of ['candidate','integration']) {
    const dir=mkdtempSync(join(root,'run-'));
    const tree=context[role];
    for(const path of git('ls-tree','--name-only','-r',tree).trim().split('\n')) {
      assert([source,test,'base.txt'].includes(path));
      write(dir,path,git('show',tree+':'+path));
    }
    const runs=[run(dir,'selected',['--test','--test-reporter=tap',test]),
      run(dir,'host',['--input-type=commonjs','-e',hostTest])];
    if (inventory) runs.push(run(dir,'inventory',['--input-type=commonjs','-e',inventoryTest]));
    proofs[role]={schema:'nidarium-verify-gates/v1',binding:plans[role],runs};
    digests[role]=sha(JSON.stringify(proofs[role]));
  }
  return {pair_id:randomUUID(),scope,context,policies,changed,digests,proofs,verdict:validateGatePair(context,policies,proofs)};
}
try {
  git('init','-q','-b','main');git('config','user.name','Offline fixture');
  git('config','user.email','fixture@example.invalid');git('config','commit.gpgSign','false');git('config','core.autocrlf','false');
  write(root,source,oldSource);
  const parent=commit('initial');
  write(root,'base.txt','fixed base\n');
  const base=commit('fixed integration base');
  git('switch','-qc','test-only',parent);
  write(root,test,regression);const red=commit('regression only');
  git('switch','-qc','two-files');
  write(root,source,fixedSource);const green=commit('include fix');
  const failed=capture(base,red),clean=capture(base,green);
  assert.deepEqual(failed.changed,[test]);assert.deepEqual(clean.changed,[source,test]);
  assert.equal(clean.verdict.valid,true);assert.equal(failed.verdict.valid,false);
  assert.equal(clean.context.base,failed.context.base);
  assert.deepEqual(clean.policies,failed.policies);
  assert.equal(git('rev-parse','main').trim(),base);
  const stale=validateGatePair(failed.context,failed.policies,clean.proofs);
  const reverse=validateGatePair(clean.context,clean.policies,failed.proofs);
  const mixed=validateGatePair(clean.context,clean.policies,{candidate:clean.proofs.candidate,integration:failed.proofs.integration});
  assert(!mixed.valid && mixed.candidate.valid && !mixed.integration.valid);
  for(const role of ['candidate','integration']) {
    assert.deepEqual(failed.proofs[role].runs.map(r=>r.exit),[1,1]);
    assert.deepEqual(clean.proofs[role].runs.map(r=>r.exit),[0,0]);
    assert(stale[role].reasons.includes('stale-tree') && reverse[role].reasons.includes('stale-tree'));
    assert.deepEqual(failed.verdict[role].missing,[]);
  }
  const narrow=capture(base,red,{scope:[test]});
  const scopeChange=validateGatePair(failed.context,failed.policies,narrow.proofs);
  assert.deepEqual(narrow.context,failed.context);
  assert.notEqual(narrow.pair_id,failed.pair_id);
  // Re-resolve the scope after narrowing it. At a fixed clean head the host
  // must reject paths outside its scope, even for fresh passing observations.
  const narrowedPolicy=structuredClone(clean.policies);
  for (const role of ['candidate','integration']) narrowedPolicy[role].policy=narrow.policies[role].policy;
  const narrowedSuccess=validateGatePair(clean.context,narrowedPolicy,clean.proofs);
  assert.equal(narrowedSuccess.valid,false);
  assert(clean.changed.some(path=>!narrow.scope.includes(path)));
  for (const role of ['candidate','integration']) assert.deepEqual(narrowedSuccess[role].reasons,['stale-policy']);
  const inventoryFailure=capture(base,green,{inventory:[[source,sha(oldSource)]]});
  assert.deepEqual(inventoryFailure.context,clean.context);
  assert.equal(inventoryFailure.verdict.valid,false);
  const oldSuccess=validateGatePair(inventoryFailure.context,inventoryFailure.policies,clean.proofs);
  for (const role of ['candidate','integration']) {
    assert(scopeChange[role].reasons.includes('stale-policy'));
    assert.deepEqual(inventoryFailure.proofs[role].runs.map(r=>r.exit),[0,0,1]);
    assert.deepEqual(inventoryFailure.verdict[role].reasons,['process-failure','failed-case']);
    assert.deepEqual(oldSuccess[role].missing,['inventory']);
  }
  console.log(JSON.stringify({clean,failed,stale,reverse,mixed,narrow,scopeChange,narrowedSuccess,inventoryFailure,oldSuccess},null,2));
} finally {rmSync(root,{recursive:true,force:true});}
