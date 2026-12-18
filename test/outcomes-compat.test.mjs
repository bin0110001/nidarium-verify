import test from 'node:test';
import assert from 'node:assert/strict';
import {runner,scanner} from '@nidarium/verify/outcomes/v1';
const event={exit:0,end:'exit',complete:true};
const scan={...event,report:{completed:true,error:false,findingCount:0}};
const suite={...event,report:{total:1,passed:1,failed:0,skipped:0,errors:0}};
const threshold={clean:[0],findings:[1]};
const advisory={clean:[0],findings:[0]};
const provider=(n,exit)=>({...scan,exit,report:{...scan.report,findingCount:n}});
for(const [name,policy,result,expected] of [
 ['clean',threshold,scan,'clean'],
 ['finding on nonzero',threshold,provider(2,1),'findings'],
 ['finding on zero',advisory,provider(2,0),'findings'],
 ['same exit has different provider semantics',advisory,provider(2,1),'unsupported-exit'],
 ['nonzero with empty report',threshold,provider(0,1),'contradictory-exit'],
 ['unexpected zero with findings',threshold,provider(1,0),'contradictory-exit'],
 ['partial finding list',threshold,{...provider(1,1),complete:false},'incomplete-output'],
 ['provider error',threshold,{...scan,report:{...scan.report,error:true}},'provider-error'],
 ['no report',threshold,{...scan,report:null},'invalid-report'],
 ['unfinished',threshold,{...scan,report:{...scan.report,completed:false}},'unfinished-report'],
 ['negative count',threshold,provider(-1,1),'invalid-report'],
 ['unknown failure flag',threshold,{...scan,report:{...scan.report,failed:true}},'invalid-report'],
 ['absent policy',null,scan,'invalid-policy'],
 ['provider supplies exit policy',threshold,{...scan,policy:advisory},'invalid-envelope']
])test('REQ-QA-003 '+name,()=>{const r=scanner(policy,result);assert.equal(r.reason??r.status,expected);});
for(const end of ['cancelled','timeout','signal','spawn-error','output-limit']){
 test('REQ-QA-003/008 '+end+' overrides a positive summary',()=>{
   for(const r of [runner({...suite,end}),scanner(threshold,{...scan,end})])
     assert.deepEqual(r,{status:'execution-failure',reason:end});
 });
}
for(const [name,patch,reason] of [
 ['clean',{},'passed'],
 ['hidden failure',{passed:0,failed:1},'failed-verdict'],
 ['error despite passing cases',{errors:1},'runner-error'],
 ['zero cases',{total:0,passed:0},'no-verdicts'],
 ['unknown category',{pending:1},'invalid-summary'],
 ['skipped',{passed:0,skipped:1},'skipped-verdict'],
 ['truncated counts',{total:2},'contradictory-counts']
])test('REQ-QA-008 '+name,()=>{
 const r=runner({...suite,report:{...suite.report,...patch}});
 assert.equal(r.reason??r.status,reason);
});
test('REQ-QA-008 nonzero exit overrides a passing summary',()=>{
 assert.equal(runner({...suite,exit:2}).reason,'unexpected-exit');
});
